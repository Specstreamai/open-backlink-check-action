// GitHub Action entry: reads the inputs, calls SpecStream, writes the Step Summary and the outputs.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import {
  ApiError,
  MAX_FREE_DOMAINS,
  MAX_KEYED_DOMAINS,
  authorityRows,
  badgeMarkdown,
  fetchAuthority,
  firstColumn,
  fetchReferrers,
  parseDomains,
  summaryMarkdown,
} from "./lib.mjs";

const input = (name, fallback = "") => {
  const value = process.env[`INPUT_${name.replace(/ /g, "_").toUpperCase()}`];
  return value === undefined || value.trim() === "" ? fallback : value.trim();
};
const flag = (name, fallback) => /^(1|true|yes|on)$/i.test(input(name, String(fallback)));

function setOutput(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  const text = String(value);
  if (!file) return console.log(`${name}=${text}`);
  const mark = `ghadelimiter_${Math.random().toString(36).slice(2)}`;
  appendFileSync(file, `${name}<<${mark}\n${text}\n${mark}\n`);
}

function writeSummary(markdown) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, markdown);
  else console.log(markdown);
}

async function main() {
  const apiKey = input("api-key");
  if (apiKey) console.log(`::add-mask::${apiKey}`);
  let fileText = "";
  const file = input("domains-file");
  if (file) fileText = readFileSync(resolve(process.env.GITHUB_WORKSPACE || ".", file), "utf8");
  const { domains, invalid } = parseDomains(input("domains"), firstColumn(fileText));
  if (!domains.length) throw new Error("Give at least one domain in `domains` or `domains-file`, for example stripe.com.");

  const cap = apiKey ? MAX_KEYED_DOMAINS : MAX_FREE_DOMAINS;
  let note = "";
  let asked = domains;
  if (domains.length > cap) {
    asked = domains.slice(0, cap);
    note = `Checked the first ${cap} of ${domains.length} domains.${apiKey ? "" : " Add an `api-key` to check up to 100 in one call."}`;
  }
  const referrersFor = Math.max(0, Math.min(Number(input("referrers-for", "1")) || 0, asked.length));
  const referrersLimit = Math.max(1, Math.min(Number(input("referrers-limit", "10")) || 10, 25));
  const minAuthority = Math.max(0, Math.min(Number(input("min-authority", "0")) || 0, 100));
  const failOnError = flag("fail-on-error", false);

  let authority;
  try {
    authority = await fetchAuthority(asked, { apiKey });
  } catch (error) {
    if (!(error instanceof ApiError) || failOnError) throw error;
    const signup = error.signupUrl || "https://specstream.ai/signup?src=github_action";
    const message =
      error.code === "rate_limited"
        ? `The free check reached its daily limit on this runner's address. Add an \`api-key\` ([free sign up, $2 of credit](${signup})) to run it on every build.`
        : `SpecStream did not answer: ${error.message}`;
    console.log(`::warning title=SpecStream backlink check::${message.replace(/\[|\]\([^)]*\)|`/g, "")}`);
    writeSummary(`## Domain authority by SpecStream\n\n${message}\n`);
    setOutput("checked", "0");
    return;
  }

  const rows = authorityRows(asked, authority.results);
  const referrers = [];
  for (const row of rows.filter((item) => item.known).slice(0, referrersFor)) {
    try {
      referrers.push(await fetchReferrers(row.domain, referrersLimit, { apiKey }));
    } catch (error) {
      if (!(error instanceof ApiError) || failOnError) throw error;
      console.log(`::warning title=SpecStream backlink check::Referring domains for ${row.domain}: ${error.message}`);
      break;
    }
  }

  const markdown = summaryMarkdown({
    rows,
    authoritySites: authority.authoritySites,
    referrers,
    invalid,
    keyed: Boolean(apiKey),
    minAuthority,
    note,
  });
  writeSummary(markdown);

  const report = {
    checked_at: new Date().toISOString(),
    authority_sites: authority.authoritySites,
    domains: rows,
    referrers,
  };
  const out = input("output-file");
  if (out) {
    const path = resolve(process.env.GITHUB_WORKSPACE || ".", out);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(report, null, 2) + "\n");
    setOutput("report-file", path);
  }
  const known = rows.filter((row) => row.known);
  const lowest = known.length ? Math.min(...known.map((row) => row.authority)) : "";
  setOutput("checked", String(rows.length));
  setOutput("lowest-authority", String(lowest));
  setOutput("json", JSON.stringify(report));
  setOutput("summary", markdown);
  if (known.length) setOutput("badge-markdown", badgeMarkdown(known[0].domain));
  for (const row of rows) {
    console.log(`${row.domain}: ${row.known ? `authority ${row.authority.toFixed(1)}, rank ${row.globalRank ?? "n/a"}, ${row.referringDomains} referring domains` : "not in the graph yet"}`);
  }

  const below = known.filter((row) => minAuthority > 0 && row.authority < minAuthority);
  if (below.length) {
    process.exitCode = 1;
    console.log(`::error title=SpecStream backlink check::Below the minimum authority of ${minAuthority}: ${below.map((row) => row.domain).join(", ")}`);
  }
}

main().catch((error) => {
  console.log(`::error title=SpecStream backlink check::${error.message}`);
  process.exitCode = 1;
});
