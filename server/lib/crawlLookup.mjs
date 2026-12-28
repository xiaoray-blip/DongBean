import dns from "node:dns";
import https from "node:https";
import { AsyncLocalStorage } from "node:async_hooks";
import { setMaxListeners } from "node:events";
import { isCrawlHostname, isBlockedHost, isPrivateOrLocalHost } from "./cn-filter.mjs";
import { createTunDetector, systemNetworkKey } from "./tunDetect.mjs";
import { createDohResolver } from "./dohResolve.mjs";
import { BlockList, isIP } from "node:net";

// Keep the address check in the socket's own lookup so the connection uses the
// vetted answers. URL screening rejects IP literals before this hook is reached.
const reserved = new BlockList();
for (const [network, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24],
  ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 3]
]) reserved.addSubnet(network, bits);
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
for (const [network, bits] of [["2001::", 23], ["2001:db8::", 32], ["2002::", 16], ["3fff::", 20]]) {
  reserved.addSubnet(network, bits, "ipv6");
}

const fake = new BlockList();
fake.addSubnet("198.18.0.0", 15);

export function isFakeCrawlAddress(row) {
  return row?.family === 4 && isIP(row.address) === 4 && fake.check(row.address);
}

function publicAddress(row) {
  if (!row || typeof row.address !== "string" || row.address.includes("%")) return false;
  const { address, family } = row;
  if (family !== isIP(address)) return false;
  if (family === 4) return !reserved.check(address);
  return family === 6 && globalV6.check(address, "ipv6") && !reserved.check(address, "ipv6");
}

function systemLookup(hostname) {
  return new Promise((resolve, reject) => {
    // Do not allow a family hint to hide a private answer in the other family.
    dns.lookup(hostname, { all: true, family: 0, hints: 0 }, (err, rows) => err ? reject(err) : resolve(rows));
  });
}

function snapshot(rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 128) throw Error("non-public crawl address");
  return Array.from(rows, row => ({ address: row?.address, family: row?.family }));
}

// Only the opt-in resolver has persistent transport and cached DNS state.
// Dropping the entire generation also separates same-host requests in flight.
function trackResolverNetwork(signal, detect, resolve) {
  let current;
  function retire() {
    const stale = current;
    current = undefined;
    stale?.controller.abort(Error(signal?.aborted ? "crawl lookup cancelled" : "network changed"));
  }
  signal?.addEventListener("abort", retire, { once: true });
  return () => {
    let key;
    try { key = systemNetworkKey(); } catch { /* no trustworthy network snapshot */ }
    if (current && current.key !== key) retire();
    if (!key || signal?.aborted) return;
    if (!current) {
      const controller = new AbortController();
      setMaxListeners(0, controller.signal);
      current = {
        key, controller,
        detect: detect ?? createTunDetector({ isFake: isFakeCrawlAddress }),
        resolve: resolve ?? createDohResolver({ isPublic: publicAddress, signal: controller.signal, reuseTransport: true })
      };
    }
    return current;
  };
}

// The detector never authorizes a connection. Only a complete set of independently
// verified public addresses may be handed to Node's socket lookup callback.
export function createCrawlLookup({
  lookup = systemLookup, compatibility = false, detect, resolve, timeoutMs = 6500, signal
} = {}) {
  const observe = compatibility ? trackResolverNetwork(signal, detect, resolve) : undefined;
  async function checked(hostname, family, deadline, scope) {
    function confirmNetwork() {
      deadline.throwIfAborted();
      signal?.throwIfAborted();
      if (scope && observe() !== scope) throw Error("network changed");
    }
    if (!isCrawlHostname(hostname)) throw Error("invalid crawl hostname");
    signal?.throwIfAborted();
    let rows = snapshot(await lookup(hostname));
    if (compatibility && rows.every(isFakeCrawlAddress)) {
      confirmNetwork();
      if (!scope || await scope.detect() !== true) throw Error("unverified crawl network");
      confirmNetwork();
      rows = snapshot(await scope.resolve(hostname, deadline));
    }
    // A single pending request must notice a switch without a second caller.
    confirmNetwork();
    if (!rows.every(publicAddress)) throw Error("non-public crawl address");
    const selected = family ? rows.filter(r => r.family === family) : rows;
    if (!selected.length) throw Error("no crawl address for requested family");
    return selected;
  }
  return (hostname, opts, done, client) => {
    if (client?.aborted) return done(client.reason);
    if (signal?.aborted) return done(signal.reason);
    const scope = observe?.();
    const generation = scope?.controller.signal;
    const deadline = new AbortController();
    const timeout = setTimeout(() => deadline.abort(Error("crawl lookup timeout")), timeoutMs);
    let finished = false;
    function complete(error, rows) {
      if (finished) return;
      finished = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", cancel);
      client?.removeEventListener("abort", cancel);
      generation?.removeEventListener("abort", changed);
      if (error) return done(error);
      if (opts?.all) return done(null, rows);
      done(null, rows[0].address, rows[0].family);
    }
    const cancel = () => deadline.abort(Error("crawl lookup cancelled"));
    const changed = () => deadline.abort(generation.reason);
    generation?.addEventListener("abort", changed, { once: true });
    client?.addEventListener("abort", cancel, { once: true });
    signal?.addEventListener("abort", cancel, { once: true });
    deadline.signal.addEventListener("abort", () => complete(deadline.signal.reason), { once: true });
    checked(hostname, typeof opts === "number" ? opts : opts?.family, deadline.signal, scope)
      .then(rows => complete(null, rows), err => complete(err || Error("crawl resolution failed")));
  };
}

// Explicit local deployment setting only. A request body cannot enable it.
const usePinnedDoh = process.env.BROWSE_CRAWL_PINNED_DOH === "1";
let networkLookup;
// Keep the vetted lookup callback on the socket. Bind even a default system
// lookup to that request's lifetime, independently of concurrent requests.
const lookupOwner = new AsyncLocalStorage();
export function crawlLookup(hostname, options, done, client = lookupOwner.getStore()) {
  if (network.signal.aborted) return done(network.signal.reason);
  networkLookup ??= createCrawlLookup({ compatibility: usePinnedDoh, signal: network.signal });
  return networkLookup(hostname, options, done, client);
}

// The browser's explicit proxy cannot prove the destination of a Node socket.
// Pause the automatic crawlers instead of silently bypassing the user's proxy.
let network = new AbortController();
setMaxListeners(0, network.signal);

export function setCrawlProxyRequired(required) {
  if (required || process.env.BROWSE_CRAWL_PROXY) {
    network.abort(Error("crawl proxy cannot verify destination"));
    networkLookup = undefined;
  } else if (network.signal.aborted) {
    network = new AbortController();
    setMaxListeners(0, network.signal);
  }
}

setCrawlProxyRequired(process.env.BROWSE_EMBEDDED_PROXY_PENDING === "1");

export function crawlNetworkPaused() {
  return network.signal.aborted;
}

// A caller keeps the same signal across robots, delays, retries and redirects.
// An explicitly cancelled generation cannot resume when the proxy is disabled.
export async function withCrawlNetwork(signal, work) {
  const current = network.signal;
  current.throwIfAborted();
  signal?.throwIfAborted();
  if (!signal || signal === current) return work(current);
  const combined = new AbortController();
  const cancel = () => combined.abort();
  signal.addEventListener("abort", cancel, { once: true });
  current.addEventListener("abort", cancel, { once: true });
  try {
    return await work(combined.signal);
  } finally {
    signal.removeEventListener("abort", cancel);
    current.removeEventListener("abort", cancel);
  }
}

// Accept no caller-provided agents, authentication, proxy headers or TLS settings.
export function crawlGet(url, { timeout, signal, headers, acceptGzip = false }, receive) {
  if (isPrivateOrLocalHost(url) || isBlockedHost(url)) throw Error("invalid crawl destination");
  network.signal.throwIfAborted();
  signal.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, timeout);
  timer.unref();
  signal.addEventListener("abort", abort, { once: true });
  const cleanup = () => {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  };
  try {
    const req = lookupOwner.run(controller.signal, () => https.get(url, {
      agent: false, rejectUnauthorized: true,
      lookup: usePinnedDoh
        ? (name, options, done) => crawlLookup(name, options, done, controller.signal)
        : crawlLookup,
      timeout, signal: controller.signal,
      headers: {
        "User-Agent": headers["User-Agent"], Accept: headers.Accept,
        ...(headers["Accept-Language"] ? { "Accept-Language": headers["Accept-Language"] } : {}),
        ...(acceptGzip === true ? { "Accept-Encoding": "gzip" } : {})
      }
    }, response => {
      if (controller.signal.aborted || signal.aborted || network.signal.aborted) {
        cleanup();
        response.destroy();
        return;
      }
      response.once("close", cleanup);
      receive(response);
    }));
    req.once("close", cleanup);
    req.once("error", cleanup);
    return req;
  } catch (error) {
    cleanup();
    throw error;
  }
}
