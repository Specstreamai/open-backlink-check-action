// Pure helpers for the SpecStream backlink check action: input parsing, API calls and Markdown output.
// No dependencies: Node's own fetch and fs.

export const API = "https://api.specstream.ai";
export const MAX_FREE_DOMAINS = 50;
export const MAX_KEYED_DOMAINS = 100;
const UTM = "utm_source=github_action&utm_medium=open_backlink_check";

const DOMAIN = /^(?=.{3,253}$)(?!-)[a-z0-9-]{1,63}(?:\.(?!-)[a-z0-9-]{1,63})+$/;

// "https://www.Stripe.com/pricing" -> "stripe.com"; anything that is not a public host name -> "".
export function normalizeDomain(raw) {
  let text = String(raw ?? "").trim().toLowerCase();
  if (!text || text.startsWith("#")) return "";
  text = text.replace(/^[a-z][a-z0-9+.-]*:\/\//, "");
  text = text.split(/[/?#]/)[0].replace(/:\d+$/, "").replace(/\.$/, "");
  if (text.startsWith("www.")) text = text.slice(4);
  return DOMAIN.test(text) ? text : "";
}

// Commas, spaces and new lines all separate; duplicates and comments drop out; order is kept.
export function parseDomains(...sources) {
  const seen = new Set();
  const out = [];
  const invalid = [];
  for (const source of sources) {
    for (const line of String(source ?? "").split(/\r?\n/)) {
      const body = line.replace(/#.*$/, "");
      for (const piece of body.split(/[,\s;]+/)) {
        if (!piece) continue;
        const domain = normalizeDomain(piece);
        if (!domain) {
          if (!/^(domain|domains|site|sites|url|website)$/i.test(piece)) invalid.push(piece);
        } else if (!seen.has(domain)) {
          seen.add(domain);
          out.push(domain);
        }
      }
    }
  }
  return { domains: out, invalid };
}

// A file gives one domain per line, in its first column, so a CSV with a name column reads cleanly.
export function firstColumn(text) {
  return String(text ?? "")
    .split(/\r?\n/)
    .map((line) => line.replace(/#.*$/, "").split(/[,;\t]/)[0].trim().replace(/^"|"$/g, ""))
    .join("\n");
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = "", signupUrl = "" } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.signupUrl = signupUrl;
  }
}

async function call(fetchImpl, url, { method = "GET", body, apiKey } = {}) {
  const headers = { accept: "application/json", "user-agent": "specstream-open-backlink-check-action/1" };
  if (body) headers["content-type"] = "application/json";
  if (apiKey) headers.authorization = `Bearer ${apiKey}`;
  let response;
  try {
    response = await fetchImpl(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch (error) {
    throw new ApiError(`Could not reach ${new URL(url).host}: ${error.message}`, { code: "network" });
  }
  let doc = null;
  try {
    doc = await response.json();
  } catch {
    doc = null;
  }
  const failed = !response.ok || (doc && doc.ok === false);
  if (failed) {
    const error = (doc && (doc.error || doc.detail)) || {};
    const message = typeof error === "string" ? error : error.message || `HTTP ${response.status}`;
    const signup = error.signup_url ? new URL(error.signup_url, "https://specstream.ai").href : "";
    throw new ApiError(message, { status: response.status, code: error.code || "", signupUrl: signup });
  }
  return doc;
}

// Authority, rank, referring domains and outbound hosts for every domain.
// Free: POST /v1/public/tools/authority, up to 50 domains, no key.
// With a key: GET /v1/authority, up to 100 domains, $0.50 per 1,000 calls of 1 to 10 domains.
export async function fetchAuthority(domains, { apiKey = "", base = API, fetchImpl = fetch } = {}) {
  if (apiKey) {
    const url = `${base}/v1/authority?domains=${encodeURIComponent(domains.join(","))}`;
    // The metered API answers {"data": {...}}.
    const doc = (await call(fetchImpl, url, { apiKey })).data || {};
    return { results: doc.results || [], authoritySites: Number(doc.authority_sites || 0), remaining: null };
  }
  const doc = await call(fetchImpl, `${base}/v1/public/tools/authority`, { method: "POST", body: { domains } });
  const data = doc.data || {};
  return {
    results: data.results || [],
    authoritySites: Number(data.authority_sites || 0),
    remaining: data.remaining ?? null,
  };
}

// The top referring domains of one domain, highest authority first.
// Free: POST /v1/public/tools/backlinks. With a key: GET /v1/backlinks, $4 per 1,000 calls.
export async function fetchReferrers(domain, limit, { apiKey = "", base = API, fetchImpl = fetch } = {}) {
  if (apiKey) {
    const url = `${base}/v1/backlinks?target=${encodeURIComponent(domain)}&mode=domains&limit=${limit}&sort=authority`;
    const doc = (await call(fetchImpl, url, { apiKey })).data || {};
    return {
      domain,
      referringDomains: Number(doc.counts?.referring_domains || 0),
      rows: (doc.referring_domains || []).slice(0, limit),
    };
  }
  const doc = await call(fetchImpl, `${base}/v1/public/tools/backlinks`, { method: "POST", body: { domain } });
  const data = doc.data || {};
  return {
    domain,
    referringDomains: Number(data.referring_sites || 0),
    rows: (data.referring_domains || []).slice(0, limit),
  };
}

const whole = (n) => Number(n || 0).toLocaleString("en-US");

// The index counts a site's outbound hosts up to 5,000.
export const OUTBOUND_CAP = 5000;
export const outbound = (n) => (Number(n || 0) >= OUTBOUND_CAP ? `${whole(OUTBOUND_CAP)}+` : whole(n));

// Rank 1,234 of 223.9M domains -> "top 0.0006%".
export function rankShare(rank, total) {
  if (!rank || !total) return "";
  const pct = (100 * rank) / total;
  const digits = pct >= 10 ? 0 : pct >= 1 ? 1 : Math.min(10, 1 - Math.floor(Math.log10(pct)));
  return `top ${pct.toFixed(digits)}%`;
}

export function indexSize(total) {
  if (!total) return "";
  return total >= 1e6 ? `${(total / 1e6).toFixed(1)}M` : whole(total);
}

export function badgeMarkdown(domain) {
  const img = `${API}/v1/badge/authority?domain=${encodeURIComponent(domain)}`;
  return `[![SpecStream Authority for ${domain}](${img})](https://specstream.ai/tools/backlink-checker?${UTM})`;
}

// One row per asked domain, in the order asked; a domain the index does not hold says so.
export function authorityRows(domains, results) {
  const byDomain = new Map();
  for (const item of results) byDomain.set(String(item.domain || "").toLowerCase(), item);
  return domains.map((domain) => {
    const item = byDomain.get(domain);
    const known = Boolean(item && item.known !== false && item.authority_raw !== null);
    return {
      domain,
      known,
      authority: known ? Number(item.domain_authority || 0) : null,
      globalRank: known && item.global_rank ? Number(item.global_rank) : null,
      referringDomains: item ? Number(item.referring_domains || 0) : 0,
      outboundHosts: item ? Number(item.outbound_hosts || 0) : 0,
    };
  });
}

const cell = (value) => String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");

export function summaryMarkdown({ rows, authoritySites, referrers = [], invalid = [], keyed = false, minAuthority = 0, note = "" }) {
  const size = indexSize(authoritySites);
  const lines = [];
  lines.push("## Domain authority by SpecStream");
  lines.push("");
  lines.push(
    `Scored on SpecStream's open web link graph${size ? ` of ${size} domains` : ""}. Authority runs from 0 to 100.`
  );
  lines.push("");
  lines.push("| Domain | Authority | Global rank | Share of the web | Referring domains | Outbound hosts |");
  lines.push("| --- | ---: | ---: | ---: | ---: | ---: |");
  for (const row of rows) {
    if (!row.known) {
      lines.push(`| ${cell(row.domain)} | not in the graph yet | | | ${whole(row.referringDomains)} | ${outbound(row.outboundHosts)} |`);
      continue;
    }
    const flag = minAuthority > 0 && row.authority < minAuthority ? " ⚠️" : "";
    lines.push(
      `| ${cell(row.domain)} | **${row.authority.toFixed(1)}**${flag} | ${row.globalRank ? whole(row.globalRank) : ""} | ${rankShare(row.globalRank, authoritySites)} | ${whole(row.referringDomains)} | ${outbound(row.outboundHosts)} |`
    );
  }
  lines.push("");
  if (minAuthority > 0) {
    const below = rows.filter((row) => row.known && row.authority < minAuthority).map((row) => row.domain);
    lines.push(
      below.length
        ? `⚠️ Below the minimum authority of ${minAuthority}: ${below.join(", ")}.`
        : `✅ Every scored domain meets the minimum authority of ${minAuthority}.`
    );
    lines.push("");
  }
  for (const ref of referrers) {
    lines.push(`### Top referring domains for ${ref.domain}`);
    lines.push("");
    if (!ref.rows.length) {
      lines.push("No referring domains in the graph yet.");
      lines.push("");
      continue;
    }
    lines.push(`${whole(ref.referringDomains)} referring domains in all. The strongest:`);
    lines.push("");
    lines.push("| Referring domain | Authority | Pages linking |");
    lines.push("| --- | ---: | ---: |");
    for (const item of ref.rows) {
      lines.push(`| ${cell(item.domain)} | ${Number(item.domain_authority || 0).toFixed(1)} | ${whole(item.pages_to_target || 1)} |`);
    }
    lines.push("");
  }
  if (invalid.length) {
    lines.push(`Skipped, not a domain name: ${invalid.map((item) => `\`${cell(item)}\``).join(", ")}.`);
    lines.push("");
  }
  if (note) {
    lines.push(note);
    lines.push("");
  }
  const first = rows.find((row) => row.known);
  if (first) {
    lines.push("<details><summary>Authority badge for your README</summary>");
    lines.push("");
    lines.push("```markdown");
    lines.push(badgeMarkdown(first.domain));
    lines.push("```");
    lines.push("");
    lines.push("</details>");
    lines.push("");
  }
  lines.push(
    keyed
      ? `Data from the [SpecStream Link Graph API](https://specstream.ai/backlinks-api?${UTM}).`
      : `Free check, no key. For more domains, backlinks, anchor texts and site intel on every run, add an \`api-key\` from the [SpecStream Link Graph API](https://specstream.ai/backlinks-api?${UTM}): $0.50 per 1,000 authority calls.`
  );
  return lines.join("\n") + "\n";
}
