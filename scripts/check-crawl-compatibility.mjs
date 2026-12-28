// Manual DNS + authenticated TLS probes. No page requests, profile data, user URLs or credentials.
import tls from "node:tls";
import dns from "node:dns";
import { BlockList } from "node:net";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { isPrivateOrLocalHost, isBlockedHost } from "../server/lib/cn-filter.mjs";
import { createTunDetector } from "../server/lib/tunDetect.mjs";
import { createCrawlLookup, crawlNetworkPaused, isFakeCrawlAddress } from "../server/lib/crawlLookup.mjs";

const controls = ["example.com", "wikipedia.org", "cloudflare.com"];
const sampleDigest = "eaea9fdd1122c09655a758c1d12d4a9efbe4959bf6ae9eb6b6520d95a4c1cc68";

export function sampleHosts() {
  const file = new URL("./fixtures/crawl-hosts-v1.json", import.meta.url);
  const hosts = JSON.parse(readFileSync(file, "utf8"));
  if (hosts.length !== 100 || new Set(hosts).size !== hosts.length ||
      createHash("sha256").update(hosts.join("\n")).digest("hex") !== sampleDigest ||
      hosts.some(h => isPrivateOrLocalHost("https://" + h) || isBlockedHost("https://" + h))) {
    throw Error("Frozen crawl sample has changed or is no longer eligible");
  }
  return hosts;
}

export function assessSample(results, simulated) {
  if (simulated) return "ineligible";
  const hosts = sampleHosts();
  if (results.length !== hosts.length ||
      results.some((r, i) => r.host !== hosts[i] || r.status === "network_changed")) return "ineligible";
  return results.filter(row => row.status === "verified").length >= 98 ? "passed" : "failed";
}

function failure(error) {
  switch (error.message) {
    case "network changed":
    case "unverified crawl network": return "network_changed";
    case "non-public DoH address":
    case "non-public crawl address": return "non_public";
    case "invalid DoH hostname":
    case "invalid DoH response": return "invalid_answer";
    case "DoH unavailable": return "doh_unavailable";
    case "crawl lookup timeout": return "lookup_timeout";
    default: return error.code ?? "failed";
  }
}

async function probe(host, lookup) {
  const allowed = new BlockList();
  const start = performance.now();
  let phase = "dns";
  const client = new AbortController();
  const status = await new Promise(resolve => {
    const socket = tls.connect({
      host, port: 443, servername: host, rejectUnauthorized: true,
      lookup(name, options, callback) {
        lookup(name, options, (error, value, family) => {
          if (!error) {
            phase = "tcp";
            const rows = options.all ? value : [{ address: value, family }];
            for (const row of rows) allowed.addAddress(row.address, row.family === 6 ? "ipv6" : "ipv4");
          }
          callback(error, value, family);
        }, client.signal);
      }
    });
    const timer = setTimeout(() => finish("timeout"), 10000);
    function finish(state) {
      clearTimeout(timer);
      client.abort();
      socket.destroy();
      resolve(state);
    }
    socket.once("connect", () => { phase = "tls"; });
    socket.once("error", error => finish(failure(error)));
    socket.once("secureConnect", () => {
      const family = socket.remoteFamily === "IPv6" ? "ipv6" : "ipv4";
      finish(socket.authorized && allowed.check(socket.remoteAddress, family) ? "verified" : "rejected");
    });
  });
  return { host, status, phase, ms: Math.round(performance.now() - start) };
}

async function run(args) {
  if (!args.includes("--live")) {
    console.log("Use --live for three control probes, --live --sample for the frozen 100-host TUN check.");
    return 0;
  }
  const fixture = args.includes("--fixture-dns");
  const sample = args.includes("--sample");
  if (fixture && sample) throw Error("The 100-host sample requires real system DNS");
  if (crawlNetworkPaused()) throw Error("Automatic network access paused");
  const domains = sample ? sampleHosts() : controls;
  const systemAnswers = async host => {
    if (!controls.includes(host) && !domains.includes(host)) throw Error("Unknown probe host");
    return fixture ? [{ family: 4, address: "198.18.0.10" }]
      : dns.promises.lookup(host, { all: true, family: 0, hints: 0 });
  };
  const detect = createTunDetector({ isFake: isFakeCrawlAddress, lookup: systemAnswers });
  if (!await detect()) {
    console.log("No unanimous Fake-IP controls. Compatibility test skipped.");
    return 2;
  }
  const lookup = createCrawlLookup({
    compatibility: true, detect,
    async lookup(host) {
      const rows = await systemAnswers(host);
      if (!rows.length || !rows.every(isFakeCrawlAddress)) throw Error("network changed");
      return rows;
    }
  });
  const results = [];
  for (const host of domains) {
    const row = await probe(host, lookup);
    results.push(row);
    if (row.status === "network_changed") break;
  }
  const verified = results.filter(r => r.status === "verified").length;
  const assessment = sample ? assessSample(results, fixture) : "ineligible";
  console.log(JSON.stringify({ systemDns: fixture ? "simulated" : "live", sample: sample ? sampleDigest : null,
    assessment, verified, attempted: results.length, total: domains.length, results }));
  if (sample) return assessment === "ineligible" ? 2 : assessment === "passed" ? 0 : 1;
  return verified === domains.length ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2));
}
