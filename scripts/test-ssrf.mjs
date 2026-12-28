import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { isPrivateOrLocalHost } from "../server/lib/cn-filter.mjs";
import * as policy from "../server/lib/crawlLookup.mjs";
import { politeFetchText } from "../server/lib/browseCrawler.mjs";
import * as robots from "../server/lib/robots.mjs";

test("only DNS names on public HTTPS with no credentials are eligible", () => {
  for (const host of ["intranet", "printer.lan.", "box.localhost", "a.home.arpa", "app.internal",
      "a..example", "host.example..", "-bad.example", "x".repeat(64) + ".com",
      "127.0.0.1", "2130706433", "0177.0.0.1", "[::1]", "user@host.example", "host.example:8443"]) {
    assert.equal(isPrivateOrLocalHost("https://" + host + "/"), true, host);
  }
  assert.equal(isPrivateOrLocalHost("http://docs.example/"), true);
  assert.equal(isPrivateOrLocalHost("https://docs.example./"), false);
  assert.equal(isPrivateOrLocalHost("https://www.中文.com/"), false);
});

const v4 = address => ({ address, family: 4 });
const v6 = address => ({ address, family: 6 });
const pub = v4("1.1.1.1");
const ipv6 = v6("2606:4700:4700::1111");
const fake = v4("198.18.2.4");
function lookup(fn, options = { all: true }, host = "demo.example") {
  return new Promise((resolve, reject) => fn(host, options, (err, result, family) =>
    err ? reject(err) : resolve(options.all ? result : { address: result, family })));
}

test("socket resolution checks both families before honoring family or hints", async t => {
  const calls = [];
  let answers = [pub, ipv6];
  t.mock.method(dns, "lookup", (host, opts, done) => {
    calls.push([host, opts]);
    done(null, answers);
  });
  assert.deepEqual(await lookup(policy.crawlLookup, { family: 6, hints: 32 }), ipv6);
  assert.deepEqual(calls, [["demo.example", { all: true, family: 0, hints: 0 }]]);
  answers = [pub, v6("fd00::3")];
  await assert.rejects(lookup(policy.crawlLookup, { family: 4 }), /non-public/);
  answers = [pub];
  await assert.rejects(lookup(policy.crawlLookup, { family: 6 }));
  for (const host of ["a.local", "broken..site", "10.0.0.5"]) await assert.rejects(lookup(policy.crawlLookup, {}, host));
  assert.equal(calls.length, 3);
});

test("malformed, empty, mixed, local, test and mapped results are rejected", async () => {
  let answers;
  const fn = policy.createCrawlLookup({ lookup: async () => answers });
  for (answers of [null, {}, [], [null], Array(3), [v4("::1")], [v4(null)], [v4("10.0.0.5")],
    [v4("169.254.169.254")], [v4("100.64.1.2")], [v4("127.0.0.1")], [fake],
    [v6("::ffff:8.8.8.8")], [v6("fe80::1")], [v6("2606:4700:4700::1111%lo")],
    [v6("2001:db8::1")], [v6("2002::2")], [v6("3fff::1")], [v4("224.0.0.1")], [pub, fake]]) {
    await assert.rejects(lookup(fn));
  }
});

test("compatibility is off by default, requires unanimous fake answers and positive controls", async () => {
  let detected = 0, resolved = 0;
  let active = false, answers = [fake];
  const opts = {
    lookup: async () => answers,
    detect: async () => { detected++; return active; },
    resolve: async () => { resolved++; return [pub]; }
  };
  await assert.rejects(lookup(policy.createCrawlLookup(opts)));
  assert.equal(detected, 0);
  const fn = policy.createCrawlLookup({ ...opts, compatibility: true });
  await assert.rejects(lookup(fn));
  active = true;
  answers = [fake, pub];
  await assert.rejects(lookup(fn));
  assert.equal(detected, 1);
  assert.equal(resolved, 0);
  answers = [fake, v4("198.19.255.254")];
  assert.deepEqual(await lookup(fn), [pub]);
  assert.equal(resolved, 1);
  answers = [ipv6];
  assert.deepEqual(await lookup(fn), [ipv6]);
  assert.equal(resolved, 1);
});

test("only validated real addresses reach the socket, never the placeholder", async () => {
  const options = { compatibility: true, lookup: async () => [fake], detect: async () => true };
  for (const answers of [[], [fake], [v4("10.0.0.5")], [pub, v4("169.254.169.254")], [ipv6, v6("::1")]]) {
    await assert.rejects(lookup(policy.createCrawlLookup({ ...options, resolve: async () => answers })));
  }
  await assert.rejects(lookup(policy.createCrawlLookup({ ...options, resolve: async () => { throw Error("DoH unavailable"); } })));
  await assert.rejects(lookup(policy.createCrawlLookup({ ...options, resolve: () => new Promise(() => {}), timeoutMs: 20 })), /timeout/);
  assert.deepEqual(await lookup(policy.createCrawlLookup({ ...options, resolve: async () => [pub, ipv6] }), {}), pub);
});

function simulate(t, answer) {
  const visits = [];
  const old = process.env.BROWSE_RESPECT_ROBOTS;
  process.env.BROWSE_RESPECT_ROBOTS = "1";
  robots.clearRobotsCache();
  t.after(() => {
    robots.clearRobotsCache();
    if (old == null) delete process.env.BROWSE_RESPECT_ROBOTS;
    else process.env.BROWSE_RESPECT_ROBOTS = old;
  });
  t.mock.method(https, "get", (href, opts, done) => {
    const url = new URL(href);
    visits.push({ host: url.hostname, path: url.pathname, opts });
    const req = new EventEmitter();
    req.destroy = error => { if (error) req.emit("error", error); req.emit("close"); };
    opts.signal?.addEventListener("abort", () => req.destroy(Error("cancelled")), { once: true });
    const record = answer(url);
    if (record) queueMicrotask(() => {
      const [statusCode, text, location] = record;
      const res = Readable.from([Buffer.from(text)]);
      Object.assign(res, { statusCode, headers: { location } });
      done(res);
    });
    return req;
  });
  return visits;
}

test("redirects repeat robots and URL checks and never use ambient agents or credentials", async t => {
  const visits = simulate(t, u => {
    if (u.pathname === "/robots.txt") return [200,"User-agent: *\nDisallow: /private"];
    if (u.hostname === "first.example") return [302, "", "https://second.example/ok"];
    if (u.pathname === "/denied") return [302, "", "https://third.example/private"];
    return [200,"ok"];
  });
  assert.equal(await politeFetchText("https://first.example/"), "ok");
  assert.deepEqual(visits.map(r => r.host + r.path), ["first.example/robots.txt", "first.example/", "second.example/robots.txt", "second.example/ok"]);
  await assert.rejects(politeFetchText("https://next.example/denied"), /robots_disallow/);
  assert.equal(visits.at(-1).path, "/robots.txt");
  for (const { opts } of visits) {
    assert.equal(opts.lookup, policy.crawlLookup);
    assert.equal(opts.agent, false);
    assert.equal(opts.rejectUnauthorized, true);
    assert.ok(!Object.keys(opts.headers).some(h => /cookie|authorization/i.test(h)));
  }
});

test("redirects refuse non-public URLs, off-scope hosts and excessive hops before another request", async t => {
  let next;
  const visits = simulate(t, u => u.pathname === "/robots.txt" ? [404,""] : [302,"",next]);
  for (const [i, target] of ["http://192.168.1.1/", "https://[::1]/", "https://another.example/"].entries()) {
    next = target;
    await assert.rejects(politeFetchText("https://case" + i + ".example/", 0, {
      allowRedirect: href => !href.includes("another")
    }), /redirect refused/);
    assert.equal(visits.length, 2 * (i + 1));
  }
  next = "https://next.example/";
  await assert.rejects(politeFetchText("https://excessive.example/", 0, { redirects: 5 }), /redirect refused/);
  assert.equal(visits.length, 8);
});

test("robots only contributes eligible sitemap hints, sharing its cache", async t => {
  const visits = simulate(t, () => [200, "Sitemap: https://maps.example/list.xml\nSitemap: https://127.0.0.1/x\nSitemap: :bad"]);
  assert.deepEqual(await robots.readSitemapHints("https://maps.example/"), ["https://maps.example/list.xml"]);
  assert.equal((await robots.checkRobotsForUrl("https://maps.example/")).allowed, true);
  assert.equal(visits.length, 1);
});

test("an explicit unverified proxy blocks queued and active work without redirecting traffic", async t => {
  let started;
  const ready = new Promise(resolve => { started = resolve; });
  const visits = simulate(t, url => {
    if (url.pathname === "/robots.txt") return [404, ""];
    started();
    return null;
  });
  t.after(() => policy.setCrawlProxyRequired(false));
  assert.equal(typeof policy.setCrawlProxyRequired, "function");
  const pending = politeFetchText("https://active.example/");
  await ready;
  const queued = politeFetchText("https://active.example/more", 0, { hostIntervalMs: 250 });
  policy.setCrawlProxyRequired(true);
  await assert.rejects(pending);
  const refused = assert.rejects(queued);
  await assert.rejects(politeFetchText("https://new.example/"));
  policy.setCrawlProxyRequired(false);
  await refused;
  assert.equal(visits.length, 2);
});

test("desktop server stays paused until the parent confirms and follows later proxy changes", { timeout: 15000 }, async t => {
  const { default: server } = await import("../electron/localServer.cjs");
  assert.equal(typeof server.setCrawlProxyRequired, "function");
  const { mkdtempSync, rmSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const { join } = await import("node:path");
  const { tmpdir } = await import("node:os");
  const { setTimeout: wait } = await import("node:timers/promises");
  const tmp = mkdtempSync(join(tmpdir(), "dongbean-policy-test-"));
  t.after(() => {
    server.stopLocalServer();
    rmSync(tmp, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  });
  const info = await server.startLocalServer({
    // Opt in so this case exercises the independent proxy gate, never a remote query.
    execPath: process.execPath, dataDir: tmp, realtimeCrawl: true,
    serverEntry: fileURLToPath(new URL("../server/server.mjs", import.meta.url))
  });
  assert.ok(info.ready);
  const probe = async expected => {
    let error;
    for (let i = 0; i < 30; i++) {
      // An empty query never attempts discovery, even if the policy fails.
      const r = await fetch(info.baseUrl + "/api/v1/browse/assist-discover", {
        method: "POST", headers: { "x-browse-key": info.apiKey }, body: "{}", redirect: "error"
      });
      error = (await r.json()).error;
      if (error === expected) return;
      await wait(40);
    }
    assert.equal(error, expected);
  };
  await probe("crawl_proxy_unverified");
  server.setCrawlProxyRequired(false);
  await probe("no_queries");
  server.setCrawlProxyRequired(true);
  await probe("crawl_proxy_unverified");
  server.setCrawlProxyRequired(false);
  await probe("no_queries");
});

test("cancelling a robots probe does not cache a site failure on the next network", async t => {
  let n = 0;
  simulate(t, () => ++n === 1 ? null : [200, "User-agent: *\nAllow: /"]);
  const check = () => robots.checkRobotsForUrl("https://retry.example/post");
  const pending = check();
  policy.setCrawlProxyRequired(true);
  policy.setCrawlProxyRequired(false);
  const again = check();
  assert.equal((await pending).allowed, false);
  assert.equal((await again).allowed, true);
  assert.equal(n, 2);
});

test("partial proxy changes cannot resume crawlers before both sessions confirm system mode", async () => {
  const { default: createProxyController } = await import("../electron/crawlProxy.cjs");
  const states = [], events = [];
  let release;
  const sessions = [0, 1].map(i => ({
    async setProxy({ mode }) {
      if (mode === "fixed_servers") {
        if (!i) throw Error("fixture partial application");
        await new Promise(done => { release = done; });
      }
      events.push([i, mode]);
    }
  }));
  const apply = createProxyController(() => sessions, paused => states.push(paused));
  assert.deepEqual(states, [true]);
  assert.ok((await apply({ enabled: false })).ok);
  assert.equal(states.at(-1), false);
  const failed = apply({ enabled: true, proxyRules: "proxy.example:3128" });
  const recover = apply({ enabled: false });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(states.at(-1), true);
  release();
  assert.equal((await failed).ok, false);
  assert.equal((await recover).ok, true);
  assert.deepEqual(events.slice(-3), [[1,"fixed_servers"], [0,"system"], [1,"system"]]);
  assert.equal(states.at(-1), false);
  const applied = apply({ enabled: true, proxyRules: "" });
  assert.equal((await applied).ok, false);
  assert.equal(states.at(-1), true);
});

test("server opt-in pins the returned public set and discards it when proxy policy changes", async t => {
  const { default: os } = await import("node:os");
  const previous = process.env.BROWSE_CRAWL_PINNED_DOH;
  t.after(() => {
    if (previous === undefined) delete process.env.BROWSE_CRAWL_PINNED_DOH;
    else process.env.BROWSE_CRAWL_PINNED_DOH = previous;
  });
  let queries = 0;
  t.mock.method(os, "networkInterfaces", () => ({ fixture: [{ address: "192.0.2.1", internal: false }] }));
  t.mock.method(dns, "getServers", () => ["192.0.2.2"]);
  t.mock.method(dns, "lookup", (_, opts, done) => done(null, [fake]));
  t.mock.method(dns.promises, "lookup", async () => [fake]);
  t.mock.method(https, "get", (opts, callback) => {
    if (opts.hostname === "223.5.5.5") throw Error("simulate first provider transport failure");
    queries++;
    const query = new URL(opts.path, "https://dns.example").searchParams;
    const name = query.get("name");
    const type = query.get("type") === "A" ? 1 : 28;
    const data = type === 1 ? pub.address : ipv6.address;
    const res = Readable.from([Buffer.from(JSON.stringify({
      Status: 0, TC: false, Question: [{ name, type }], Answer: [{ name, type, data, TTL: 120 }]
    }))]);
    res.statusCode = 200;
    res.headers = { "content-type":"application/dns-json" };
    queueMicrotask(() => callback(res));
    return new EventEmitter();
  });
  delete process.env.BROWSE_CRAWL_PINNED_DOH;
  const normal = await import("../server/lib/crawlLookup.mjs?default");
  await assert.rejects(lookup(normal.crawlLookup));
  assert.equal(queries, 0);
  process.env.BROWSE_CRAWL_PINNED_DOH = "1";
  const pinned = await import("../server/lib/crawlLookup.mjs?opt-in");
  assert.deepEqual(await lookup(pinned.crawlLookup), [pub, ipv6]);
  assert.deepEqual(await lookup(pinned.crawlLookup), [pub, ipv6]);
  assert.equal(queries, 2);
  pinned.setCrawlProxyRequired(true);
  await assert.rejects(lookup(pinned.crawlLookup));
  pinned.setCrawlProxyRequired(false);
  assert.deepEqual(await lookup(pinned.crawlLookup), [pub, ipv6]);
  assert.equal(queries, 4);
});

test("a cancelled socket cannot start DoH after a delayed DNS reply", async () => {
  let release, calls = 0;
  const fn = policy.createCrawlLookup({ compatibility: true, detect: async () => true,
    lookup: () => new Promise(done => { release = done; }),
    resolve: async () => { calls++; return [pub]; } });
  const socket = new AbortController();
  const result = new Promise((ok, fail) => fn("slow.example", {}, err => err ? fail(err) : ok(), socket.signal));
  socket.abort();
  release([fake]);
  await assert.rejects(result);
  await new Promise(done => setImmediate(done));
  assert.equal(calls, 0);
});

test("a public A plus a special-use AAAA rejects the whole wire answer even for IPv4", async t => {
  const requested = [];
  t.mock.method(https, "get", (opts, handle) => {
    requested.push(opts.hostname);
    const param = new URL(opts.path, "https://dns.example").searchParams.get("dns");
    const response = Buffer.from(param, "base64url");
    const kind = response.readUInt16BE(response.length - 4);
    response.writeUInt16BE(0x8180, 2);
    response.writeUInt16BE(1, 6);
    const record = kind === 1 ? "c00c0001000100000078000401010101"
      : "c00c001c000100000078001020010000000000000000000000000001";
    const stream = Readable.from([Buffer.concat([response, Buffer.from(record, "hex")])]);
    stream.statusCode = 200;
    stream.headers = { "content-type": "application/dns-message" };
    queueMicrotask(() => handle(stream));
    return new EventEmitter();
  });
  const fn = policy.createCrawlLookup({ compatibility: true, detect: async () => true, lookup: async () => [fake] });
  await assert.rejects(lookup(fn, { family: 4 }), /non-public DoH address/);
  assert.deepEqual(requested, ["223.5.5.5", "223.5.5.5"]);
});

test("a connectivity result requires a complete frozen live sample, never fixtures or controls", async () => {
  const { sampleHosts, assessSample } = await import("./check-crawl-compatibility.mjs");
  const hosts = sampleHosts();
  assert.equal(new Set(hosts).size, 100);
  const rows = hosts.map(host => ({ host, status: "verified" }));
  const grade = (results, simulated = false) => assessSample(results, simulated);
  assert.equal(grade(rows), "passed");
  assert.equal(grade(rows, true), "ineligible");
  assert.equal(grade(rows.slice(0, 3)), "ineligible");
  assert.equal(grade([...rows.slice(0, 99), rows[0]]), "ineligible");
  for (const i of [0, 1]) rows[i].status = "timeout";
  assert.equal(grade(rows), "passed");
  rows[2].status = "rejected";
  assert.equal(grade(rows), "failed");
  rows[2].status = "network_changed";
  assert.equal(grade(rows), "ineligible");
});

// Use real lookup, dual-family validation and connection agents. Only the
// interface snapshot, the three controls and the HTTPS socket are simulated.
async function changingNetwork(t) {
  const { default: os } = await import("node:os");
  const state = {
    ip: "192.0.2.1", dns: "192.0.2.2", address: "08080808", hold: false,
    calls: [], queued: [], destroyed: new Set(), controls: 0
  };
  t.mock.method(os, "networkInterfaces", () => {
    if (!state.ip) throw Error("interface unavailable");
    return { mock: [{ address: state.ip, internal: false }] };
  });
  t.mock.method(dns, "getServers", () => state.dns ? [state.dns] : []);
  t.mock.method(dns.promises, "lookup", async () => {
    state.controls++;
    return [fake];
  });
  t.mock.method(https, "get", (opts, handle) => {
    assert.equal(opts.hostname, "223.5.5.5");
    assert.equal(opts.rejectUnauthorized, true);
    assert.ok(opts.agent instanceof https.Agent);
    if (!state.calls.some(call => call.agent === opts.agent)) {
      const destroy = opts.agent.destroy.bind(opts.agent);
      t.mock.method(opts.agent, "destroy", () => {
        state.destroyed.add(opts.agent);
        destroy();
      });
    }
    state.calls.push(opts);
    const param = new URL(opts.path, "https://dns.example").searchParams.get("dns");
    const response = Buffer.from(param, "base64url");
    const kind = response.readUInt16BE(response.length - 4);
    response.writeUInt16BE(0x8180, 2);
    response.writeUInt16BE(1, 6);
    const record = kind === 1 ? "c00c00010001000000780004" + state.address
      : "c00c001c000100000078001020014860486000000000000000008888";
    const send = () => {
      const res = Readable.from([Buffer.concat([response, Buffer.from(record, "hex")])]);
      res.statusCode = 200;
      res.headers = { "content-type": "application/dns-message" };
      handle(res);
    };
    if (state.hold) state.queued.push(send);
    else queueMicrotask(send);
    return new EventEmitter();
  });
  const network = new AbortController();
  t.after(() => network.abort());
  const fn = policy.createCrawlLookup({ compatibility: true, signal: network.signal, lookup: async () => [fake] });
  state.read = () => lookup(fn, { family: 4 });
  return state;
}

test("interface and DNS changes retire the previous resolver, cached answers and private pool", async t => {
  const s = await changingNetwork(t);
  assert.deepEqual(await s.read(), v4("8.8.8.8"));
  assert.deepEqual(await s.read(), v4("8.8.8.8"));
  assert.equal(s.calls.length, 2);
  assert.equal(s.controls, 3);
  for (const [field, value, address, expected] of [
    ["ip", "192.0.2.3", "01010101", "1.1.1.1"],
    ["dns", "192.0.2.4", "09090909", "9.9.9.9"]
  ]) {
    const previous = s.calls.at(-1).agent;
    s[field] = value;
    s.address = address;
    assert.deepEqual(await s.read(), v4(expected));
    assert.ok(s.destroyed.has(previous));
    assert.notEqual(s.calls.at(-1).agent, previous);
  }
  assert.equal(s.calls.length, 6);
  assert.equal(s.controls, 9);
});

test("new subscribers on another network cannot join a stale dual-stack request", async t => {
  const s = await changingNetwork(t);
  s.hold = true;
  const old = assert.rejects(s.read(), /network changed/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.queued.length, 2);
  s.dns = "192.0.2.9";
  s.address = "01010101";
  s.hold = false;
  const fresh = s.read();
  await new Promise(resolve => setImmediate(resolve));
  for (const send of s.queued) send();
  await old;
  assert.ok(s.calls.slice(0, 2).every(call => call.signal.aborted));
  assert.ok(s.destroyed.has(s.calls[0].agent));
  assert.deepEqual(await fresh, pub);
  assert.deepEqual(await s.read(), pub);
  assert.equal(s.calls.length, 4);
});

test("a lone late lookup rechecks the network before accepting or caching its addresses", async t => {
  const s = await changingNetwork(t);
  s.hold = true;
  const old = assert.rejects(s.read(), /network changed/);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(s.queued.length, 2);
  s.ip = "192.0.2.11";
  for (const send of s.queued) send();
  await old;
  assert.ok(s.destroyed.has(s.calls[0].agent));
  s.hold = false;
  s.address = "01010101";
  assert.deepEqual(await s.read(), pub);
  assert.equal(s.calls.length, 4);
});

test("losing the network key fails closed and returning to the same key starts fresh", async t => {
  const s = await changingNetwork(t);
  await s.read();
  for (const field of ["ip", "dns"]) {
    const original = s[field];
    const count = s.calls.length;
    s[field] = "";
    await assert.rejects(s.read(), /unverified crawl network/);
    assert.equal(s.calls.length, count);
    assert.ok(s.destroyed.has(s.calls.at(-1).agent));
    s[field] = original;
    await s.read();
    assert.equal(s.calls.length, count + 2);
  }
  assert.equal(s.controls, 9);
});

test("only opt-in compatibility tracks network generations, even for injected detectors and resolvers", async t => {
  const { default: os } = await import("node:os");
  let reads = 0, ip = "192.0.2.1", calls = 0, resolverSignal;
  t.mock.method(os, "networkInterfaces", () => {
    reads++;
    return { mock: [{ address: ip, internal: false }] };
  });
  t.mock.method(dns, "getServers", () => ["192.0.2.2"]);
  const hooks = {
    detect: async () => true,
    resolve: async (name, signal) => {
      assert.equal(name, "demo.example");
      calls++;
      resolverSignal = signal;
      if (calls === 1) ip = "192.0.2.3";
      return [pub];
    }
  };
  const basic = policy.createCrawlLookup({ ...hooks, lookup: async () => [pub] });
  assert.deepEqual(await lookup(basic), [pub]);
  assert.equal(reads, 0);
  const fn = policy.createCrawlLookup({ ...hooks, lookup: async () => [fake], compatibility: true });
  await assert.rejects(lookup(fn), /network changed/);
  assert.ok(resolverSignal.aborted);
  assert.deepEqual(await lookup(fn), [pub]);
  assert.equal(calls, 2);
});
