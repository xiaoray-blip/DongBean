// Only synthetic DNS packets and a stubbed HTTPS transport. No live DNS or external requests.
import { test } from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { createDohResolver } from "../lib/dohResolve.mjs";

const name = "news.example";
const v4 = "8.8.8.8", v6 = "2606:4700:4700::1111";
const expected = [{ address: v4, family: 4 }, { address: v6, family: 6 }];
const isPublic = row => expected.some(x => row.family === x.family && row.address === x.address);
const packet = (host, kind, ttl = 120) => {
  const type = kind === "A" ? 1 : 28;
  return { Status: 0, TC: false, Question: [{ name: host + ".", type }],
    Answer: [{ name: host + ".", type, TTL: ttl, data: type === 1 ? v4 : v6 }] };
};

test("coalesces lookups, follows only the queried CNAME chain and caps TTL", async () => {
  let now = 100, queries = 0, ttl = 8;
  const config = { isPublic, now: () => now, query: async (_, host, kind) => {
    queries++;
    const doc = packet(host, kind, 3600);
    doc.Answer[0].name = "cdn.example.";
    doc.Answer.push({ name: host, type: 5, data: "CDN.EXAMPLE.", TTL: ttl });
    return doc;
  } };
  const resolve = createDohResolver(config);
  const [first, second] = await Promise.all([resolve("NEWS.EXAMPLE."), resolve(name)]);
  assert.deepEqual(first, expected);
  first[0].address = "127.0.0.1";
  assert.deepEqual(second, expected);
  now += 7999;
  assert.deepEqual(await resolve(name), expected);
  assert.equal(queries, 2);
  ttl = 3600;
  now += 1;
  await resolve(name);
  now += 599999;
  await resolve(name);
  assert.equal(queries, 4);
  now += 1;
  ttl = 0;
  await resolve(name);
  await resolve(name);
  assert.equal(queries, 8);
  await createDohResolver(config)(name);
  assert.equal(queries, 10);
});

test("a transport error retries both families on the same next provider, never merges providers", async () => {
  const calls = [];
  const resolve = createDohResolver({ isPublic, query: (provider, host, kind) => {
    calls.push([provider, kind]);
    if (provider === calls[0][0] && kind === "AAAA") throw new Error("timeout");
    const doc = packet(host, kind);
    if (kind === "A") delete doc.Answer; // valid NOERROR/NODATA
    return doc;
  } });
  assert.deepEqual(await resolve(name), [expected[1]]);
  assert.deepEqual(calls.map(row => row[1]), ["A", "AAAA", "A", "AAAA"]);
  assert.notEqual(calls[0][0], calls[2][0]);
  const offline = createDohResolver({ isPublic, query: async () => { throw new Error("timeout"); } });
  await assert.rejects(offline(name), /unavailable/);
});

test("rejects private and malformed names without calling an upstream", async () => {
  let calls = 0;
  const resolve = createDohResolver({ isPublic, query: () => { calls++; } });
  for (const host of ["foo.lan", "bar.localhost.", "bad.internal", "127.0.0.1", "1234", "bad.example..",
    "item.example/part", "a.example:443", "", "a..example", "user@a.example"]) {
    await assert.rejects(resolve(host), /hostname/);
  }
  assert.equal(calls, 0);
});

test("invalid packets and private results are terminal, including a simultaneous timeout", async () => {
  for (const change of [
    doc => { doc.Status = 3; },
    doc => { doc.TC = true; },
    doc => { doc.Question[0].name = "wrong.example"; },
    doc => { doc.Question.push({ ...doc.Question[0] }); },
    doc => { doc.Question[0].type = 28; },
    doc => { doc.Answer[0].type = 28; },
    doc => { doc.Answer[0].name = "unrelated.example"; },
    doc => { doc.Answer[0].TTL = -1; },
    doc => { doc.Answer[0].data = v6; },
    doc => { doc.Answer.push({ ...doc.Answer[0], data: "169.254.169.254" }); },
    doc => { doc.Answer.push({ type: 5, name, data: "bad.local", TTL: 2 }); },
    doc => { doc.Answer.push({ type: 5, name: "unrelated.example", data: name, TTL: 2 }); },
    doc => { doc.Answer = [{ type: 5, name, data: name, TTL: 10 }]; },
    doc => { doc.Answer = null; }
  ]) {
    let calls = 0;
    const resolve = createDohResolver({ isPublic, query: async (_, host, kind) => {
      calls++;
      if (kind === "AAAA") throw new Error("timeout");
      const doc = packet(host, kind);
      change(doc);
      return doc;
    } });
    await assert.rejects(resolve(name), /invalid|non-public/, String(change));
    assert.equal(calls, 2, String(change));
  }
});

test("rejects empty answers, conflicting aliases and mixed public/private families", async () => {
  for (const issue of ["empty", "different", "private"]) {
    let calls = 0;
    const resolve = createDohResolver({ isPublic, query: (_, host, kind) => {
      calls++;
      const doc = packet(host, kind);
      if (issue === "empty") doc.Answer = [];
      if (kind === "AAAA" && issue === "different") {
        doc.Answer[0].name = "cdn.example";
        doc.Answer.push({ type: 5, name, data: "cdn.example", TTL: 8 });
      }
      if (kind === "AAAA" && issue === "private") doc.Answer[0].data = "::1";
      return doc;
    } });
    await assert.rejects(resolve(name));
    assert.equal(calls, 2);
  }
});

test("bounded cache evicts the oldest name and expired records", async () => {
  let count = 0;
  const resolve = createDohResolver({ isPublic, query: (_, host, kind) => {
    count++;
    return packet(host, kind);
  } });
  for (let i = 0; i < 257; i++) await resolve("host-" + i + ".example");
  await resolve("host-0.example");
  assert.equal(count, 2 * 258);
});

test("HTTPS uses fixed addresses, verified names and no redirects or response overflows", async t => {
  let mode = "ok";
  const calls = [];
  t.mock.method(https, "get", (options, handle) => {
    if (options.hostname === "223.5.5.5") throw Error("simulate first provider transport failure");
    calls.push(options);
    const kind = new URL(options.path, "https://lookup.example").searchParams.get("type");
    const body = mode === "large" ? " ".repeat(70000)
      : mode === "broken" ? "{" : JSON.stringify(packet(name, kind));
    const stream = Readable.from([Buffer.from(body)]);
    stream.statusCode = mode === "redirect" ? 302 : 200;
    stream.headers = { "content-type": "application/dns-json", location: "https://other.example/" };
    queueMicrotask(() => handle(stream));
    return new EventEmitter();
  });
  assert.deepEqual(await createDohResolver({ isPublic })(name), expected);
  for (mode of ["redirect", "large", "broken"]) {
    await assert.rejects(createDohResolver({ isPublic })(name));
  }
  assert.equal(calls.length, 8);
  for (const opts of calls) {
    assert.ok(["1.1.1.1", "8.8.8.8"].includes(opts.hostname));
    assert.equal(opts.servername, opts.headers.Host);
    assert.equal(opts.rejectUnauthorized, true);
    assert.equal(opts.agent, false);
    assert.ok(opts.signal instanceof AbortSignal);
  }
});

test("cancelling a network generation stops both requests and forbids fallback or cache reuse", async () => {
  const controller = new AbortController();
  const calls = [];
  const resolve = createDohResolver({
    isPublic,
    signal: controller.signal,
    query: (provider, host, kind, signal) => {
      calls.push(kind);
      if (host !== name) return packet(host, kind);
      return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
    }
  });
  const cached = "cached.example";
  await resolve(cached);
  const first = resolve(name);
  const duplicate = resolve(name);
  controller.abort();
  for (const result of [first, duplicate, resolve(cached)]) await assert.rejects(result, { name: "AbortError" });
  assert.deepEqual(calls, ["A", "AAAA", "A", "AAAA"]);
});

test("a slow companion query may consume the shortest TTL and NODATA never extends it", async () => {
  let time = 0, calls = 0;
  const resolve = createDohResolver({
    isPublic, now: () => time,
    query: (_, host, kind) => {
      calls++;
      const doc = packet(host, kind, 1);
      if (kind === "AAAA") {
        if (host === name) time += 1200;
        else delete doc.Answer;
      }
      return doc;
    }
  });
  for (const host of [name, "nodata.example"]) {
    await resolve(host);
    await resolve(host);
  }
  assert.equal(calls, 8);
});

test("abort of the last subscriber stops both queries and prevents fallback and caching", async () => {
  const pending = [];
  const resolve = createDohResolver({ isPublic, query: (_, host, type, signal) =>
    new Promise(done => pending.push({ signal, answer: () => done(packet(host, type)) })) });
  const a = new AbortController();
  const b = new AbortController();
  const first = resolve(name, a.signal);
  const second = resolve(name, b.signal);
  assert.equal(pending.length, 2);
  a.abort();
  assert.equal(pending[0].signal.aborted, false);
  b.abort();
  assert.ok(pending.every(row => row.signal.aborted));
  pending.forEach(row => row.answer());
  await Promise.all([assert.rejects(first), assert.rejects(second)]);
  const fresh = resolve(name);
  assert.equal(pending.length, 4);
  pending.slice(2).forEach(row => row.answer());
  assert.deepEqual(await fresh, expected);
});

test("slow verified dual-stack answer is usable within the socket budget", async () => {
  const calls = [];
  const resolve = createDohResolver({ isPublic, query: async (provider, host, kind, signal) => {
    calls.push([provider.name, kind]);
    await new Promise((done, reject) => {
      const timer = setTimeout(done, 2250);
      signal.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(signal.reason);
      }, { once: true });
    });
    return packet(host, kind);
  } });
  assert.deepEqual(await resolve(name), expected);
  assert.equal(calls.length, 2);
});

test("binary DoH is pinned, only accepts bound questions and never retries unusable data", async t => {
  let mode = "ok";
  const providers = [];
  t.mock.method(https, "get", (opts, handle) => {
    providers.push(opts.hostname);
    assert.equal(opts.hostname, "223.5.5.5");
    assert.equal(opts.servername, "dns.alidns.com");
    assert.equal(opts.headers.Host, opts.servername);
    assert.equal(opts.headers.Accept, "application/dns-message");
    assert.equal(opts.agent, false);
    assert.equal(opts.rejectUnauthorized, true);
    const param = new URL(opts.path, "https://dns.example").searchParams.get("dns");
    const query = Buffer.from(param, "base64url");
    const type = query.readUInt16BE(query.length - 4);
    const answer = Buffer.from(query);
    answer.writeUInt16BE(0x8180, 2);
    if (mode === "mismatch") answer[13] = 115;
    if (type === 1) answer.writeUInt16BE(1, 6);
    const record = Buffer.from("c00c00010001000000780004" + (mode === "private" ? "7f000001" : "08080808"), "hex");
    const body = type === 1 ? Buffer.concat([answer, record]) : answer;
    const res = Readable.from([body]);
    res.statusCode = 200;
    res.headers = { "content-type": mode === "mime" ? "text/html" : "application/dns-message" };
    queueMicrotask(() => handle(res));
    return new EventEmitter();
  });
  assert.deepEqual(await createDohResolver({ isPublic })(name), [expected[0]]);
  for (mode of ["private", "mismatch", "mime"]) {
    await assert.rejects(createDohResolver({ isPublic })(name), /invalid|non-public/);
  }
  assert.deepEqual(providers, Array(8).fill("223.5.5.5"));
});

test("a CNAME without a terminal address never supplies a cache lifetime for that family", async () => {
  for (const missing of ["A", "AAAA"]) {
    const calls = [];
    const resolve = createDohResolver({ isPublic, query: (_, host, type) => {
      calls.push(type);
      const doc = packet(host, type);
      doc.Answer[0].name = "edge.example";
      if (type === missing) {
        if (calls.length <= 2) doc.Answer = [];
        else doc.Answer[0].data = type === "A" ? "127.0.0.1" : "::1";
      }
      doc.Answer.push({ name: host, type: 5, data: "edge.example", TTL: 300 });
      return doc;
    } });
    assert.deepEqual(await resolve(name), [expected[missing === "A" ? 1 : 0]]);
    await assert.rejects(resolve(name), /non-public/);
    assert.deepEqual(calls, ["A", "AAAA", "A", "AAAA"]);
  }
});

test("explicit DoH reuse is bounded and isolated by provider and network generation", async t => {
  const requests = [];
  t.mock.method(https, "get", (opts, handle) => {
    requests.push(opts);
    if (opts.hostname === "223.5.5.5") throw Error("first provider offline");
    const params = new URL(opts.path, "https://dns.example").searchParams;
    const doc = packet(params.get("name"), params.get("type"));
    const res = Readable.from([Buffer.from(JSON.stringify(doc))]);
    res.statusCode = 200;
    res.headers = { "content-type": "application/dns-json" };
    queueMicrotask(() => handle(res));
    return new EventEmitter();
  });
  const first = new AbortController(), second = new AbortController();
  const resolver = network => createDohResolver({ isPublic, reuseTransport: true, signal: network.signal });
  const a = resolver(first), b = resolver(second);
  assert.deepEqual(await a(name), expected);
  assert.deepEqual(await a("cdn.example"), expected);
  assert.deepEqual(await b(name), expected);
  assert.equal(requests.length, 12);
  for (const [i, opts] of requests.entries()) {
    const primary = i % 4 < 2;
    assert.equal(opts.hostname, primary ? "223.5.5.5" : "1.1.1.1");
    assert.equal(opts.servername, primary ? "dns.alidns.com" : "cloudflare-dns.com");
    assert.equal(opts.headers.Host, opts.servername);
    assert.equal(opts.rejectUnauthorized, true);
    assert.ok(opts.signal instanceof AbortSignal);
    assert.ok(opts.agent instanceof https.Agent);
    assert.notEqual(opts.agent, https.globalAgent);
    assert.equal(opts.agent.keepAlive, true);
    assert.equal(opts.agent.maxSockets, 4);
    assert.equal(opts.agent.maxFreeSockets, 2);
    assert.equal(opts.agent.options.timeout, 10000);
    assert.equal(opts.agent.maxCachedSessions, 0);
    assert.equal(opts.agent, requests[(i < 8 ? 0 : 8) + (primary ? 0 : 2)].agent);
  }
  const agents = [...new Set(requests.map(row => row.agent))];
  assert.equal(agents.length, 4);
  const close = agents.map(agent => t.mock.method(agent, "destroy"));
  first.abort();
  assert.deepEqual(close.map(fn => fn.mock.callCount()), [1, 1, 0, 0]);
  await assert.rejects(a(name), { name: "AbortError" });
  assert.deepEqual(await b(name), expected);
  assert.equal(requests.length, 12);
  second.abort();
  assert.deepEqual(close.map(fn => fn.mock.callCount()), [1, 1, 1, 1]);
});

test("pooled DoH still cancels both families, closes on network change and rejects invalid answers", async t => {
  const network = new AbortController();
  const requests = [];
  let bad = false;
  t.mock.method(https, "get", (opts, handle) => {
    requests.push(opts);
    const req = new EventEmitter();
    opts.signal.addEventListener("abort", () => req.emit("error", opts.signal.reason), { once: true });
    if (bad) {
      const res = Readable.from([]);
      res.statusCode = 302;
      res.headers = { location: "https://other.example/" };
      queueMicrotask(() => handle(res));
    }
    return req;
  });
  const resolve = createDohResolver({ isPublic, reuseTransport: true, signal: network.signal });
  const client = new AbortController();
  const first = resolve(name, client.signal);
  const agent = requests[0].agent;
  const close = agent instanceof https.Agent ? t.mock.method(agent, "destroy") : null;
  client.abort();
  await assert.rejects(first, { name: "AbortError" });
  assert.ok(close);
  assert.ok(requests.every(r => r.signal.aborted));
  assert.equal(close.mock.callCount(), 0);
  bad = true;
  await assert.rejects(resolve(name), /invalid DoH/);
  assert.equal(requests.length, 4);
  bad = false;
  const last = resolve("new.example");
  network.abort();
  await assert.rejects(last, { name: "AbortError" });
  assert.equal(requests.length, 6);
  assert.ok(requests.every(r => r.agent === agent));
  assert.ok(requests.slice(-2).every(r => r.signal.aborted));
  assert.equal(close.mock.callCount(), 1);
});
