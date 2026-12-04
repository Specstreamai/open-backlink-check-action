# SpecStream Backlink and Authority Check

[![test](https://github.com/Specstreamai/open-backlink-check-action/actions/workflows/test.yml/badge.svg)](https://github.com/Specstreamai/open-backlink-check-action/actions/workflows/test.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Domain authority (0 to 100), global rank and top referring domains for up to 50 domains in one call, written to your workflow's Step Summary. Free, with no key and no sign up.

The scores come from SpecStream's own open web link graph of 223.9M domains, the same index behind the free [Backlink Checker](https://specstream.ai/tools/backlink-checker?utm_source=github_action&utm_medium=open_backlink_check) and the [Link Graph API](https://specstream.ai/backlinks-api?utm_source=github_action&utm_medium=open_backlink_check).

## Quick start

```yaml
name: Domain authority
on:
  schedule:
    - cron: "0 7 * * 1"
  workflow_dispatch:

jobs:
  authority:
    runs-on: ubuntu-latest
    steps:
      - uses: Specstreamai/open-backlink-check-action@v1
        with:
          domains: yourcompany.com, competitor-one.com, competitor-two.com
```

For stripe.com, notion.so and github.com on December 3, 2026, the run page showed:

| Domain | Authority | Global rank | Share of the web | Referring domains | Outbound hosts |
| --- | ---: | ---: | ---: | ---: | ---: |
| stripe.com | **71.0** | 265 | top 0.00012% | 110,834 | 5,000+ |
| notion.so | **68.6** | 422 | top 0.00019% | 38,464 | 5,000+ |
| github.com | **84.7** | 19 | top 0.0000085% | 837,550 | 5,000+ |

followed by the strongest referring domains of the first domain (for stripe.com: google.com 92.8, wordpress.org 88.6, microsoft.com 86.7) and a badge you can paste into a README.

## Inputs

| Input | Default | What it does |
| --- | --- | --- |
| `domains` | | Domains separated by commas, spaces or new lines. URLs work too: `https://www.stripe.com/pricing` reads as `stripe.com`. |
| `domains-file` | | A text file with one domain per line. Lines starting with `#` are skipped. |
| `api-key` | | Your SpecStream API key. Leave it empty for the free check. |
| `referrers-for` | `1` | How many domains get a top referring domains table, in the order given. `0` turns it off. |
| `referrers-limit` | `10` | Referring domains listed for each, up to 25. |
| `min-authority` | `0` | Fail the step when a scored domain falls below this authority. `0` never fails. |
| `output-file` | | Write the full JSON report to this path, for an artifact or a later step. |
| `fail-on-error` | `false` | Fail the step when SpecStream does not answer or the free limit is reached. |

## Outputs

| Output | What it holds |
| --- | --- |
| `checked` | Number of domains checked. |
| `lowest-authority` | Lowest authority among the scored domains. |
| `json` | The full report as JSON. |
| `summary` | The Step Summary as Markdown, ready to post as a pull request comment. |
| `badge-markdown` | A live SpecStream Authority badge for the first scored domain. |
| `report-file` | Path of the JSON report when `output-file` is set. |

## Recipes

### Guard a link building or SEO target

```yaml
      - uses: Specstreamai/open-backlink-check-action@v1
        with:
          domains-file: seo/target-sites.txt
          min-authority: 40
          referrers-for: 0
```

The step fails when a site on your list scores below 40, so a weak placement never ships unnoticed.

### Comment the table on a pull request

```yaml
      - id: authority
        uses: Specstreamai/open-backlink-check-action@v1
        with:
          domains: ${{ vars.TRACKED_DOMAINS }}
      - uses: actions/github-script@v9
        env:
          SUMMARY: ${{ steps.authority.outputs.summary }}
        with:
          script: |
            await github.rest.issues.createComment({
              ...context.repo,
              issue_number: context.issue.number,
              body: process.env.SUMMARY,
            });
```

### Keep a history

```yaml
      - uses: Specstreamai/open-backlink-check-action@v1
        with:
          domains: yourcompany.com
          output-file: authority/report.json
      - uses: actions/upload-artifact@v7
        with:
          name: authority-${{ github.run_id }}
          path: authority/report.json
```

### Add the badge to your README

```markdown
[![SpecStream Authority for yourcompany.com](https://api.specstream.ai/v1/badge/authority?domain=yourcompany.com)](https://specstream.ai/tools/backlink-checker)
```

The badge is a live SVG, free and with no key.

## Free check and API key

Without a key the action calls SpecStream's free public endpoint. It answers up to 50 domains in one call and allows 10 calls a day per address, and GitHub's hosted runners share addresses, so a busy day can reach the limit. When it does, the step writes a warning and a sign up link and passes, unless `fail-on-error` is on.

With a key the action calls the [Link Graph API](https://specstream.ai/backlinks-api?utm_source=github_action&utm_medium=open_backlink_check): up to 100 domains per call, $0.50 per 1,000 authority calls of 1 to 10 domains, $2 per 1,000 calls of 11 to 100, and $4 per 1,000 referring domain lists. New accounts get $2 of credit with no card, which covers thousands of runs.

1. [Sign up](https://specstream.ai/signup?src=github_action) and create a key under **Agents & API**.
2. Save it as a repository secret named `SPECSTREAM_API_KEY`.
3. Pass it in:

```yaml
      - uses: Specstreamai/open-backlink-check-action@v1
        with:
          domains: yourcompany.com
          api-key: ${{ secrets.SPECSTREAM_API_KEY }}
```

The key is masked in logs and only sent to `api.specstream.ai`.

## How the score works

Authority is computed from the link graph of SpecStream's own web index, which scores 223.9M domains. A domain linked from many strong, independent sites scores high. Global rank is the domain's position among all scored domains, and the share column shows that rank as a fraction of the whole graph. A domain the graph has not reached yet shows "not in the graph yet" rather than a zero.

## More from SpecStream

* [Backlink Checker](https://specstream.ai/tools/backlink-checker?utm_source=github_action&utm_medium=open_backlink_check): the same data in your browser.
* [open-backlink-checker](https://github.com/Specstreamai/open-backlink-checker): a zero dependency CLI for Python and Node.js.
* [Open Web Authority](https://github.com/Specstreamai/open-web-authority): the 100,000 most linked commercial domains as an open dataset.
* [DORA Subprocessor Check](https://github.com/Specstreamai/dora-subprocessor-check-action): the companion action for EU DORA fourth party mapping.

SpecStream is the live web data engine: search, extraction, structured data, signals and monitors from the live web, with a source for every value. [specstream.ai](https://specstream.ai/?utm_source=github_action&utm_medium=open_backlink_check)

## Related data and plans

* Link graph on the same key: [Backlinks API](https://specstream.ai/backlinks-api)
* Open samples with DOIs: [Open Web Authority 100K](https://zenodo.org/records/24798026) and [Open Web Authority 10K](https://zenodo.org/records/24770306)
* API reference, quickstarts and the MCP server: [specstream.ai/docs](https://specstream.ai/docs)
* Every request ready to run in Postman: [SpecStream API collection](https://www.postman.com/specstream-9463290/specstream/collection/b1o0cmn/specstream-api)
* Ready datasets searched in plain words: [dataset finder](https://specstream.ai/tools/dataset-finder)
* Current offers: [specstream.ai/deals](https://specstream.ai/deals)
* Monthly plans: Starter $49, Growth $199 and Scale $499, each fee paid back as API credit; Enterprise from $2,500 a month. Every new account starts with $2 of credit, no card: [specstream.ai/pricing](https://specstream.ai/pricing)

## License

MIT
