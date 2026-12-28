// Fixed public labels are an answer key, never extra destinations or
// ranking input. Only the matching position is recorded for a successful probe.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

export const digest = "a6c392a6a622ac4919fffc82d33ee3bf94d370483e6945320ae4f5fe02885dbf";

function address(value) {
  const u = new URL(value);
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.href !== value) {
    throw Error("Invalid public sample address");
  }
  return u;
}

export function readCohort() {
  const data = JSON.parse(readFileSync(new URL("../docs/personalization-m6.2-cohort.json", import.meta.url), "utf8"));
  return verifyCohort(data);
}

export function verifyCohort(data) {
  const { directories, products } = data;
  if (directories.length !== 10 || products.length !== 20) throw Error("Incomplete discovery sample");
  const seen = new Set();
  for (const item of [...directories, ...products]) {
    const url = address(item.url);
    const host = url.hostname.replace(/^www\./, "");
    if (seen.has(host) || !item.note?.trim() || url.hash || url.search) throw Error("Invalid or duplicate sample");
    seen.add(host);
  }
  for (const {url, entries} of products) {
    if (!Array.isArray(entries) || !entries.length || new Set(entries).size !== entries.length ||
        entries.some(v => address(v).href === url)) throw Error("Invalid discovery labels");
  }
  const actual = createHash("sha256").update(JSON.stringify(data)).digest("hex");
  if (actual !== digest) throw Error("Frozen discovery sample changed");
  return data;
}

// Match the fragment-free addresses used to select probes. This does not
// change how the final destination earns credit.
export function countListedLinks(links, entries) {
  const present = new Set(links.filter(l => !l.auxiliary).map(l => l.href.split("#", 1)[0]));
  return entries.filter(href => present.has(href)).length;
}

export function labelledEntry(child, entries) {
  // Require the verified final URL. No prefix, substring, title, or domain-only matches.
  return child ? entries.indexOf(new URL(child.href).href) : -1;
}

export function summarize(rows, cohort) {
  const input = [...cohort.directories, ...cohort.products];
  if (rows.length !== input.length || input.some((item, i) => item.url !== rows[i]?.url ||
      rows[i].kind !== (i < cohort.directories.length ? "directory" : "product"))) {
    throw Error("Missing or reordered results");
  }
  const directories = rows.slice(0, cohort.directories.length);
  const products = rows.slice(cohort.directories.length);
  const withCandidates = directories.filter(r => r.status === "recognized" && r.candidates > 0).length;
  const matched = products.filter((r, i) => r.status === "direct" &&
    Number.isInteger(r.entryIndex) && r.entryIndex >= 0 && r.entryIndex < cohort.products[i].entries.length).length;
  const offList = products.filter(r => r.status === "direct").length - matched;
  return { sha256: digest, withCandidates, matched, offList,
    targetMet: withCandidates >= 8 && matched >= 12 };
}

// Never forward raw network errors, redirect locations or page text to the report.
export function recordFailure(target, error) {
  const detail = String(error?.message);
  if (detail === "robots_fetch_failed") {
    target.status = "robots_fetch_failed";
    const kind = error.failureKind;
    target.failureKind = typeof kind === "string" &&
      /^(?:http_[1-5]\d\d|timeout|dns_policy|transport|redirect|invalid_rules|too_large|cancelled)$/.test(kind)
      ? kind : "unknown";
  } else if (detail === "robots_disallow") target.status = "robots_disallow";
  else if (/abort|timeout|timed out/i.test(detail) || error?.code === "ETIMEDOUT") target.status = "timeout";
  else if (error?.code === "ECONNRESET" && error.crawlPhase === "tls_handshake") target.status = "tls_reset";
  else if (detail === "network changed") target.status = "network_changed";
  else if (["non-public crawl address", "non-public DoH address", "unverified crawl network",
    "invalid crawl hostname", "invalid DoH response", "invalid DoH hostname",
    "no crawl address for requested family"].includes(detail)) target.status = "dns_policy";
  else if (/large/.test(detail)) target.status = "size";
  else if (/redirect/.test(detail)) target.status = "redirect";
  else if (detail === "not an HTML page") target.status = "not_html";
  else if (detail === "unsupported content encoding" || detail === "invalid gzip body") target.status = "encoding";
  else if (detail === "incomplete response") target.status = "incomplete";
  else if (detail === "crawl delay exceeds request budget") target.status = "crawl_delay";
  else target.status = /^HTTP [1-5]\d\d$/.test(detail) ? detail : "transport";
}
