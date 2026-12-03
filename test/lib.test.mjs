import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ApiError,
  authorityRows,
  badgeMarkdown,
  fetchAuthority,
  fetchReferrers,
  firstColumn,
  normalizeDomain,
  parseDomains,
  rankShare,
  summaryMarkdown,
} from "../src/lib.mjs";

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const fakeFetch = (doc, status = 200, seen = []) => async (url, init) => {
  seen.push({ url, init });
  return { ok: status < 400, status, json: async () => doc };
};

test("normalizeDomain strips scheme, www, path and port", () => {
  assert.equal(normalizeDomain("https://www.Stripe.com/pricing?x=1"), "stripe.com");
  assert.equal(normalizeDomain("notion.so:443"), "notion.so");
  assert.equal(normalizeDomain("not a domain"), "");
  assert.equal(normalizeDomain("localhost"), "");
});

test("parseDomains splits commas, spaces and lines, drops duplicates and comments", () => {
  const { domains, invalid } = parseDomains("stripe.com, notion.so\nstripe.com # dup\n# comment", "https://github.com/x ???");
  assert.deepEqual(domains, ["stripe.com", "notion.so", "github.com"]);
  assert.deepEqual(invalid, ["???"]);
});

test("rankShare reads a rank as a share of the graph", () => {
  assert.equal(rankShare(412, 223912345), "top 0.00018%");
  assert.equal(rankShare(5_000_000, 223912345), "top 2.2%");
  assert.equal(rankShare(null, 223912345), "");
});

test("free authority call posts every domain in one request", async () => {
  const seen = [];
  const got = await fetchAuthority(["stripe.com", "notion.so"], { fetchImpl: fakeFetch(fixture("authority"), 200, seen) });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].url, "https://api.specstream.ai/v1/public/tools/authority");
  assert.deepEqual(JSON.parse(seen[0].init.body), { domains: ["stripe.com", "notion.so"] });
  assert.equal(seen[0].init.headers.authorization, undefined);
  assert.equal(got.authoritySites, 223912345);
  assert.equal(got.remaining, 9);
});

test("keyed authority call uses the metered API with a bearer key", async () => {
  const seen = [];
  const keyed = { data: { request_id: "r1", count: 1, authority_sites: 223912345, results: fixture("authority").data.results.slice(0, 1), price_usd: 0.0005 } };
  const got = await fetchAuthority(["stripe.com"], { apiKey: "sk_test", fetchImpl: fakeFetch(keyed, 200, seen) });
  assert.equal(seen[0].url, "https://api.specstream.ai/v1/authority?domains=stripe.com");
  assert.equal(seen[0].init.headers.authorization, "Bearer sk_test");
  assert.equal(got.results[0].domain, "stripe.com");
  assert.equal(got.authoritySites, 223912345);
});

test("keyed referrers read the metered API's data envelope", async () => {
  const seen = [];
  const keyed = { data: { target: "stripe.com", counts: { referring_domains: 110834 }, referring_domains: fixture("backlinks").data.referring_domains } };
  const got = await fetchReferrers("stripe.com", 2, { apiKey: "sk_test", fetchImpl: fakeFetch(keyed, 200, seen) });
  assert.equal(seen[0].url, "https://api.specstream.ai/v1/backlinks?target=stripe.com&mode=domains&limit=2&sort=authority");
  assert.equal(got.referringDomains, 110834);
  assert.deepEqual(got.rows.map((row) => row.domain), ["github.com", "wikipedia.org"]);
});

test("a domains file is read by its first column", () => {
  const file = "domain,name,parent\nstripe.com,Stripe,payments.example.com\n\"notion.so\",Notion,\n";
  assert.deepEqual(parseDomains("", firstColumn(file)), { domains: ["stripe.com", "notion.so"], invalid: [] });
});

test("rate limit becomes an ApiError with the sign up link", async () => {
  await assert.rejects(
    fetchAuthority(["stripe.com"], { fetchImpl: fakeFetch(fixture("rate_limited"), 429) }),
    (error) => error instanceof ApiError && error.code === "rate_limited" && error.signupUrl === "https://specstream.ai/signup?src=tools-limit"
  );
});

test("referrers come back strongest first, cut to the limit", async () => {
  const got = await fetchReferrers("stripe.com", 2, { fetchImpl: fakeFetch(fixture("backlinks")) });
  assert.equal(got.referringDomains, 1204551);
  assert.deepEqual(got.rows.map((row) => row.domain), ["github.com", "wikipedia.org"]);
});

test("authorityRows keeps the asked order and marks unknown domains", () => {
  const rows = authorityRows(["notion.so", "stripe.com", "unseen-example-domain.com", "missing.dev"], fixture("authority").data.results);
  assert.deepEqual(rows.map((row) => [row.domain, row.known]), [
    ["notion.so", true],
    ["stripe.com", true],
    ["unseen-example-domain.com", false],
    ["missing.dev", false],
  ]);
  assert.equal(rows[1].authority, 88.82);
});

test("summary has the table, the threshold line, referrers and the badge, with no dashes in prose", async () => {
  const data = fixture("authority").data;
  const rows = authorityRows(["stripe.com", "notion.so", "unseen-example-domain.com"], data.results);
  const referrers = [await fetchReferrers("stripe.com", 3, { fetchImpl: fakeFetch(fixture("backlinks")) })];
  const md = summaryMarkdown({ rows, authoritySites: data.authority_sites, referrers, minAuthority: 80 });
  assert.match(md, /\| stripe\.com \| \*\*88\.8\*\* \| 412 \| top 0\.00018% \| 1,204,551 \| 3,120 \|/);
  assert.match(md, /\| notion\.so \| \*\*79\.4\*\* ⚠️/);
  assert.match(md, /Below the minimum authority of 80: notion\.so/);
  assert.match(md, /of 223\.9M domains/);
  assert.match(md, /### Top referring domains for stripe\.com/);
  assert.ok(md.includes(badgeMarkdown("stripe.com")));
  const prose = md.split("\n").filter((line) => !line.startsWith("|") && !line.includes("](") && !line.startsWith("[!["));
  for (const line of prose) assert.doesNotMatch(line, /\s[-–—]\s|–|—/, line);
});
