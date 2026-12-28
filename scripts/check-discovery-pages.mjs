// Manual field check. Only visit the fixed public sample below, never URLs
// from browser state. Report counts and classifications, never page content.
import { pathToFileURL } from "node:url";
import { countListedLinks, labelledEntry, readCohort, recordFailure, summarize } from "./discovery-cohort.mjs";
import { hostKey } from "../server/lib/cn-filter.mjs";
import { probeDiscoveryPage, isDiscoveryUrl } from "../server/lib/discoveryProbe.mjs";
import { crawlNetworkPaused, withCrawlNetwork } from "../server/lib/crawlLookup.mjs";
import { mineHub } from "../server/lib/hubMining.mjs";
import { findDeepEntry, isDeepEntryUrl } from "../server/lib/deepEntry.mjs";
import { screenDiscoveryPage } from "../server/lib/localSiteModel.mjs";

const directories = [
  "https://vip.jokerps.com/links",
  "https://hao.uisdc.com/",
  "https://w3to.dev/",
  "https://webstack.cc/cn/",
  "https://www.hao123.com/",
  "https://hao.360.com/",
  "https://123.sogou.com/",
  "https://www.util.cn/ai/",
  "https://aistool.org/",
  "https://www.myutopia.cn/ai/"
];
const products = [
  "https://www.typescriptlang.org/",
  "https://www.rust-lang.org/",
  "https://go.dev/",
  "https://kotlinlang.org/",
  "https://dart.dev/",
  "https://svelte.dev/",
  "https://vuejs.org/",
  "https://react.dev/",
  "https://d3js.org/",
  "https://mermaid.js.org/",
  "https://echarts.apache.org/",
  "https://www.chartjs.org/",
  "https://www.highcharts.com/",
  "https://threejs.org/",
  "https://www.geogebra.org/",
  "https://www.desmos.com/",
  "https://www.photopea.com/",
  "https://www.canva.com/",
  "https://www.fotor.com/",
  "https://www.pixlr.com/"
];

// The list is already deduplicated and sorted by the production selector.
// Only exact matches are counted. No candidate URL is saved to the report.
export function rankDiagnostics(hrefs, entries) {
  const listed = new Set(entries);
  const result = { eligibleCandidates: hrefs.length, eligibleListed: 0, topTwoListed: 0, firstListedRank: 0 };
  for (const [i, href] of hrefs.entries()) {
    if (!listed.has(href)) continue;
    result.eligibleListed++;
    if (i < 2) result.topTwoListed++;
    if (!result.firstListedRank) result.firstListedRank = i + 1;
  }
  return result;
}

async function check(url, directory, entries) {
  const row = { url, kind: directory ? "directory" : "product", status: "unavailable" };
  const started = performance.now();
  const timeout = AbortSignal.timeout(28_000);
  try {
    await withCrawlNetwork(timeout, async signal => {
      const onSite = next => isDiscoveryUrl(next) && hostKey(next) === hostKey(url);
      if (!onSite(url)) { row.status = "ineligible"; return; }
      const options = { signal, desktop: true, allowRedirect: onSite };
      const page = await probeDiscoveryPage(url, options);
      if (!onSite(page.href)) { row.status = "redirect"; return; }
      const { textLength, links, adScripts, ctaCount } = page.discovery;
      Object.assign(row, { textLength, contentLength: page.discovery.contentLength, links: links.length, adScripts, ctaCount,
        restricted: page.frameRestricted, iframeRestricted: page.iframeRestricted });
      if (directory) {
        const results = mineHub(page, [], isDiscoveryUrl, stats => { row.layout = stats; });
        row.status = results?.length ? "recognized" : results ? "no_eligible_candidate" : "miss";
        row.candidates = results?.length ?? 0;
        return;
      }
      if (page.frameRestricted) { row.status = "restricted"; return; }
      row.attempts = 0;
      row.children = [];
      const allowChild = dest => onSite(dest) && isDeepEntryUrl(dest, page.href);
      let previous;
      const child = await findDeepEntry(page, {
        allowed: onSite, signal,
        onRanked: entries ? hrefs => Object.assign(row, rankDiagnostics(hrefs, entries)) : undefined,
        onReject: issue => { row.children.at(-1).status = issue; },
        probe: async href => {
          const attempt = { status: "entry_rejected" };
          if (href === previous) attempt.retry = true;
          previous = href;
          if (entries) attempt.candidateIndex = entries.indexOf(href);
          const childStarted = performance.now();
          row.attempts++;
          row.children.push(attempt);
          try {
            const next = await probeDiscoveryPage(href, { ...options, allowRedirect: allowChild });
            attempt.iframeRestricted = next.iframeRestricted;
            attempt.contentLength = next.discovery.contentLength;
            attempt.hasToolControl = next.discovery.hasToolControl === true;
            if (!allowChild(next.href)) attempt.status = "redirect";
            else if (next.frameRestricted) attempt.status = "restricted";
            else {
              const score = screenDiscoveryPage({ ...next, host: hostKey(next.href) }, "", 0.5);
              if (score) {
                // Keep the static benchmark separate from feed thresholds.
                attempt.qualityScore = score.qualityScore;
                attempt.loadMs = next.loadMs;
                return next;
              }
              attempt.status = "quality";
            }
          } catch (error) {
            recordFailure(attempt, error);
            throw error;
          } finally {
            attempt.elapsedMs = Math.round(performance.now() - childStarted);
          }
          return null;
        }
      });
      if (child) row.children.at(-1).status = "direct";
      if (entries) {
        row.entryIndex = labelledEntry(child, entries);
        // Diagnostics only. Answers must never seed or reorder probes.
        row.listedLinks = countListedLinks(links, entries);
      }
      row.status = child ? "direct" : row.attempts ? "no_verified_entry" : "no_safe_link";
    });
  } catch (error) {
    recordFailure(row, error);
  }
  row.elapsedMs = Math.round(performance.now() - started);
  return row;
}

async function main() {
  const cohort = process.argv.includes("--labelled") ? readCohort() : null;
  if (!process.argv.includes("--live")) {
    console.log("No network requests. Pass --live for the original sample or --labelled --live for the fixed entry check.");
    return;
  }
  if (crawlNetworkPaused()) throw Error("Crawling is paused");
  const urls = cohort ? [...cohort.directories, ...cohort.products].map(item => item.url) : [...directories, ...products];
  const results = [];
  let cursor = 0;
  async function worker() {
    while (cursor < urls.length) {
      const i = cursor++;
      results[i] = await check(urls[i], i < directories.length, cohort?.products[i - directories.length]?.entries);
    }
  }
  await Promise.all([worker(), worker()]);
  const count = status => results.filter(row => row.status === status).length;
  const report = { cohort: cohort ? "M6.2-20261218" : "M6-20261218", pinnedDohOptIn: process.env.BROWSE_CRAWL_PINNED_DOH === "1",
    directories: directories.length, recognized: count("recognized"), products: products.length, direct: count("direct"), results };
  if (cohort) report.labels = summarize(results, cohort);
  console.log(JSON.stringify(report));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
