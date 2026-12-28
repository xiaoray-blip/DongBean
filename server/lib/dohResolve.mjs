import https from "node:https";
import { encodeDnsQuery, decodeDnsMessage } from "./dnsMessage.mjs";
import { isIP } from "node:net";
import { isCrawlHostname } from "./cn-filter.mjs";

// Fixed bootstraps only. The system resolver must not be used to reach DoH.
const providers = [
  { address: "223.5.5.5", name: "dns.alidns.com", path: "/dns-query", wire: true },
  { address: "1.1.1.1", name: "cloudflare-dns.com", path: "/dns-query" },
  { address: "8.8.8.8", name: "dns.google", path: "/resolve" }
];
const TYPES = { A: 1, AAAA: 28 };
const FAMILY_KEYS = Object.keys(TYPES);
const MAX_BYTES = 64 * 1024;
const MAX_CACHE = 256;
const MAX_TTL = 600;
// Per-provider ceiling. The shared lookup deadline and the caller can stop
// all remaining attempts, including during the TLS handshake.
const PROVIDER_TIMEOUT_MS = 3000;

class InvalidAnswer extends Error {
  constructor(message = "invalid DoH response") { super(message); }
}

function check(ok) {
  if (!ok) throw new InvalidAnswer();
}

function queryHttps(provider, host, type, signal, agent = false) {
  return new Promise((resolve, reject) => {
    const accept = provider.wire ? "application/dns-message" : "application/dns-json";
    const params = provider.wire
      ? new URLSearchParams({ dns: encodeDnsQuery(host, type).toString("base64url") })
      : new URLSearchParams({ name: host, type });
    const request = https.get({
      hostname: provider.address,
      servername: provider.name,
      path: provider.path + "?" + params,
      headers: { Host: provider.name, Accept: accept },
      agent,
      rejectUnauthorized: true,
      signal
    }, response => {
      const invalid = () => {
        reject(new InvalidAnswer());
        response.destroy();
      };
      response.on("error", reject);
      const mime = response.headers["content-type"]?.split(";")[0].trim().toLowerCase();
      const expected = mime === accept || (!provider.wire && mime === "application/json");
      if (response.statusCode !== 200 || !expected) {
        invalid();
        return;
      }
      const chunks = [];
      let length = 0;
      response.on("data", part => {
        length += part.length;
        if (length > MAX_BYTES) return invalid();
        chunks.push(part);
      });
      response.on("end", () => {
        try {
          const payload = Buffer.concat(chunks);
          resolve(provider.wire ? decodeDnsMessage(payload, host, type)
            : JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(payload)));
        } catch { reject(new InvalidAnswer()); }
      });
    });
    request.on("error", reject);
  });
}

// Reuse TLS only for the fixed DoH endpoints, never for page requests.
// Scope every agent to one provider and one resolver generation. A client
// abort cancels its own requests, a network abort also destroys idle sockets.
function pooledQuery(network) {
  const agents = new Map();
  network?.addEventListener("abort", () => {
    for (const agent of agents.values()) agent.destroy();
    agents.clear();
  }, { once: true });

  return (provider, host, type, signal) => {
    network?.throwIfAborted();
    signal.throwIfAborted();
    let agent = agents.get(provider);
    if (!agent) {
      agent = new https.Agent({
        keepAlive: true,
        maxSockets: 4, // Two concurrent hosts, each with A and AAAA.
        maxFreeSockets: 2,
        timeout: 10_000,
        maxCachedSessions: 0
      });
      agents.set(provider, agent);
    }
    return queryHttps(provider, host, type, signal, agent);
  };
}

function normalize(name) {
  if (typeof name !== "string" || !isCrawlHostname(name)) throw new InvalidAnswer("invalid DoH hostname");
  return name.toLowerCase().replace(/\.$/, "");
}

function parse(packet, host, type, isPublic) {
  check(packet?.Status === 0 && packet.TC === false);
  check(Array.isArray(packet.Question) && packet.Question.length === 1);
  const [question] = packet.Question;
  check(question?.type === TYPES[type] && normalize(question.name) === host);

  const { Answer: records = [] } = packet;
  check(Array.isArray(records) && records.length <= 128);
  const aliases = new Map();
  const addresses = [];
  let ttl = MAX_TTL;
  for (const record of records) {
    check(Number.isInteger(record?.TTL) && record.TTL >= 0 && record.TTL <= 0x7fffffff);
    ttl = Math.min(ttl, record.TTL);
    const owner = normalize(record.name);
    if (record.type === 5) {
      check(!aliases.has(owner) && aliases.size < 8);
      aliases.set(owner, normalize(record.data));
    } else {
      const family = type === "A" ? 4 : 6;
      const address = record.data;
      check(record.type === TYPES[type] && typeof address === "string" &&
        !address.includes("%") && isIP(address) === family);
      if (!isPublic({ address, family })) throw new InvalidAnswer("non-public DoH address");
      addresses.push({ owner, address, family });
    }
  }

  // DNS answers need not be in wire order. Require one complete chain and
  // forbid address records for unrelated names or for intermediate aliases.
  const chain = [host];
  let last = host;
  while (aliases.has(last)) {
    last = aliases.get(last);
    check(!chain.includes(last));
    chain.push(last);
  }
  check(chain.length === aliases.size + 1 && addresses.every(row => row.owner === last));
  // A CNAME alone does not establish a cache lifetime for missing addresses.
  return { chain: chain.join("/"), addresses: addresses.map(({ address, family }) => ({ address, family })),
    ttl: addresses.length ? ttl : 0 };
}

export function createDohResolver({ isPublic, now = Date.now, query = queryHttps, signal, reuseTransport = false }) {
  const send = reuseTransport === true && query === queryHttps ? pooledQuery(signal) : query;
  const cache = new Map();
  const inFlight = new Map();

  async function request(host, lifetime) {
    for (const provider of providers) {
      signal?.throwIfAborted();
      lifetime.throwIfAborted();
      const started = now();
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal?.addEventListener("abort", cancel, { once: true });
      lifetime.addEventListener("abort", cancel, { once: true });
      const timer = setTimeout(cancel, PROVIDER_TIMEOUT_MS);
      let results;
      try {
        const aborted = new Promise((_, reject) => {
          controller.signal.addEventListener("abort", () => reject(controller.signal.reason), { once: true });
        });
        results = await Promise.allSettled(FAMILY_KEYS.map(async type => {
          const answer = send(provider, host, type, controller.signal);
          return Promise.race([answer, aborted]);
        }));
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
        lifetime.removeEventListener("abort", cancel);
      }
      signal?.throwIfAborted();
      lifetime.throwIfAborted();
      // Only network failures may rotate providers. A private response from
      // either family still rejects the lookup if its sibling timed out.
      for (const result of results) {
        if (result.status === "rejected" && result.reason instanceof InvalidAnswer) throw result.reason;
      }
      const answers = results.map((result, i) => result.status === "fulfilled"
        ? parse(result.value, host, FAMILY_KEYS[i], isPublic) : undefined);
      if (answers.includes(undefined)) continue;
      const [a, aaaa] = answers;
      const rows = [...a.addresses, ...aaaa.addresses];
      check(a.chain === aaaa.chain && rows.length > 0);
      const expires = started + Math.min(a.ttl, aaaa.ttl) * 1000;
      if (expires > now()) {
        if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value);
        cache.set(host, { rows, expires });
      }
      return rows;
    }
    throw new Error("DoH unavailable");
  }

  return async function resolve(hostname, client) {
    client?.throwIfAborted();
    signal?.throwIfAborted();
    const host = normalize(hostname);
    const hit = cache.get(host);
    if (hit && hit.expires > now()) return hit.rows.map(row => ({ ...row }));
    cache.delete(host);
    let job = inFlight.get(host);
    if (!job) {
      job = { lifetime: new AbortController(), subscribers: 0 };
      inFlight.set(host, job);
      job.promise = request(host, job.lifetime.signal).finally(() => {
        if (inFlight.get(host) === job) inFlight.delete(host);
      });
    }
    job.subscribers++;
    return new Promise((accept, reject) => {
      const cancel = () => {
        if (--job.subscribers === 0) {
          if (inFlight.get(host) === job) inFlight.delete(host);
          job.lifetime.abort();
        }
        reject(client.reason);
      };
      client?.addEventListener("abort", cancel, { once: true });
      job.promise.then(
        rows => { client?.removeEventListener("abort", cancel); accept(rows.map(row => ({ ...row }))); },
        error => { client?.removeEventListener("abort", cancel); reject(error); }
      );
    });
  };
}
