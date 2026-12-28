import dns from "node:dns";
import { isIPv4 } from "node:net";
import os from "node:os";

const CONTROLS = ["example.com", "wikipedia.org", "cloudflare.com"];

const ACTIVE_MS = 600_000;
const INCONCLUSIVE_MS = 30_000;

// Compare network configuration locally. Do not retain interface hardware IDs.
export function systemNetworkKey() {
  const servers = dns.getServers();
  const routes = [];
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const item of addresses ?? []) {
      if (!item.internal && item.address) {
        routes.push(JSON.stringify([name, item.address, item.netmask, item.scopeid]));
      }
    }
  }
  if (!servers.length || !routes.length) return "";
  return JSON.stringify([servers, routes.sort()]);
}

// An active result only selects the alternate resolver. It never authorizes a
// connection to an address in the benchmark range.
export function createTunDetector({
  isFake,
  lookup = host => dns.promises.lookup(host, { all: true }),
  now = Date.now,
  networkKey = systemNetworkKey,
  timeoutMs = 1500
}) {
  async function probe() {
    let timer;
    try {
      const deadline = new Promise(resolve => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      });
      const replies = await Promise.race([Promise.all(CONTROLS.map(host => lookup(host))), deadline]);
      if (!replies) return false;
      for (const list of replies) {
        if (!Array.isArray(list) || !list.length) return false;
        for (const item of list) {
          if (item?.family !== 4 || !isIPv4(item.address) || isFake(item) !== true) return false;
        }
      }
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  let current;
  return async function detect() {
    let key;
    try {
      key = networkKey();
    } catch {
      current = undefined;
      return false;
    }
    if (!key) {
      current = undefined;
      return false;
    }
    const time = now();
    if (current?.key === key && time >= current.at && time < current.expires) return current.result;

    const entry = { key, at: time, expires: Infinity };
    current = entry;
    entry.result = probe().then(value => {
      // Entry identity matters even if the network changed away and back.
      if (current !== entry) return false;
      try {
        if (networkKey() !== entry.key || now() < entry.at) {
          current = undefined;
          return false;
        }
      } catch {
        current = undefined;
        return false;
      }
      entry.expires = time + (value ? ACTIVE_MS : INCONCLUSIVE_MS);
      return value;
    });
    return entry.result;
  };
}
