import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { EventEmitter } from "node:events";
import { PassThrough, Readable } from "node:stream";
import { TLSSocket } from "node:tls";
import { gzipSync } from "node:zlib";
import { clearRobotsCache } from "../lib/robots.mjs";
import { probeDiscoveryPage } from "../lib/discoveryProbe.mjs";

const prefix = "<html><title>工具示例</title><body><main>可用正文</main><!--";
const suffix = '--><a href="/editor">Open editor</a></body></html>';
function article(bytes) {
  return Buffer.from(prefix + "a".repeat(bytes - Buffer.byteLength(prefix + suffix)) + suffix);
}

// Replace only the outgoing socket. Payloads cross chunk boundaries, including
// the gzip header, so a partial first chunk is not a valid coding decision.
function simulate(t, page) {
  clearRobotsCache();
  t.after(clearRobotsCache);
  let now = Date.now();
  t.mock.method(Date, "now", () => (now += 3000));
  const visits = [];
  t.mock.method(https, "get", (href, options, receive) => {
    const url = new URL(href);
    const rules = url.pathname === "/robots.txt";
    const headers = Object.fromEntries(Object.entries(options.headers).map(([k, v]) => [k.toLowerCase(), v]));
    visits.push([url.pathname, headers["accept-encoding"]]);
    const req = new EventEmitter();
    const { body, encoding, stream, dispatch, status = 200, location } = rules ?
      { body: Buffer.from("User-agent: *\nAllow: /") } : page(url.pathname, req);
    const res = stream ?? Readable.from([body.subarray(0, 1), body.subarray(1, 19), body.subarray(19)]);
    res.statusCode = status;
    res.headers = { "content-type": rules ? "text/plain" : "text/html; charset=UTF-8" };
    if (encoding) res.headers["content-encoding"] = encoding;
    if (location) res.headers.location = location;
    req.destroy = () => { res.destroy(); req.emit("close"); };
    options.signal.addEventListener("abort", () => {
      req.emit("error", options.signal.reason);
      req.destroy();
    }, { once: true });
    queueMicrotask(() => dispatch ? dispatch(() => receive(res)) : receive(res));
    return req;
  });
  return visits;
}

// Use real TLS sockets without a network peer. Deliver the request events in
// a fixed order so both sides of the handshake boundary are covered offline.
function resetConnection(req, path, receive, cancel) {
  const code = path === "/certificate" ? "CERT_HAS_EXPIRED" : "ECONNRESET";
  const failure = Object.freeze(Object.assign(Error("connection failed"), { code }));
  const socket = path === "/plain" ? new EventEmitter() : new TLSSocket();
  req.reusedSocket = path === "/reused";
  req.emit("socket", socket);
  if (path !== "/connecting") socket.emit("connect");
  if (path === "/secure") socket.emit("secureConnect");
  if (path === "/timeout") req.emit("timeout");
  if (path === "/headers") receive();
  if (path === "/cancel") cancel();
  req.emit("error", failure);
  req.destroy();
  socket.destroy?.();
}

test("only a first-hop desktop reset between TCP and secureConnect is marked, without a transport retry", async t => {
  const visits = simulate(t, (path, req) => {
    if (path === "/redirect") return { status: 302, location: "/second-hop", body: Buffer.alloc(0) };
    return { stream: new PassThrough(), dispatch: () => resetConnection(req, path) };
  });
  const root = "https://handshake.example";
  await assert.rejects(probeDiscoveryPage(root + "/reset", { desktop: true }), error => {
    assert.equal(error.code, "ECONNRESET");
    assert.equal(error.crawlPhase, "tls_handshake");
    assert.equal(error.cause.code, "ECONNRESET");
    return true;
  });
  assert.deepEqual(visits.map(([pathname]) => pathname), ["/robots.txt", "/reset"]);
  for (const path of ["/connecting", "/secure", "/certificate", "/reused", "/plain", "/redirect", "/browser"]) {
    await assert.rejects(probeDiscoveryPage(root + path, { desktop: path !== "/browser" }), error => {
      assert.equal(error.crawlPhase, undefined, path);
      assert.equal(error.code, path === "/certificate" ? "CERT_HAS_EXPIRED" : "ECONNRESET", path);
      return true;
    });
  }
  assert.equal(visits.filter(([path]) => path === "/second-hop").length, 1);
});

test("timeout, cancellation and response headers close the handshake reset window", async t => {
  const controller = new AbortController();
  simulate(t, (path, req) => ({
    stream: new PassThrough(),
    dispatch: receive => resetConnection(req, path, receive, () => controller.abort())
  }));
  for (const path of ["/timeout", "/headers", "/cancel"]) {
    const options = { desktop: true, signal: controller.signal };
    await assert.rejects(probeDiscoveryPage("https://late-reset.example" + path, options), error => {
      assert.equal(error.crawlPhase, undefined, path);
      if (path === "/timeout") assert.equal(error.message, "timeout");
      if (path === "/headers") assert.equal(error.code, "ECONNRESET");
      if (path === "/cancel") assert.equal(error.name, "AbortError");
      return true;
    });
  }
});

test("only desktop discovery pages advertise gzip, including after a safe redirect", async t => {
  const visits = simulate(t, path => {
    if (path === "/") return { body: Buffer.alloc(0), status: 301, location: "/start" };
    if (path === "/browser") return { body: article(500), encoding: "identity" };
    return { body: gzipSync(article(500)), encoding: "gzip" };
  });
  const base = "https://coding.example";
  const browser = await probeDiscoveryPage(base + "/browser");
  const desktop = await probeDiscoveryPage(base + "/", { desktop: true });
  assert.deepEqual(visits, [["/robots.txt", undefined], ["/browser", undefined], ["/", "gzip"], ["/start", "gzip"]]);
  assert.equal(desktop.title, browser.title);
  assert.equal(desktop.bodyText, "可用正文 Open editor");
  assert.equal((await probeDiscoveryPage(base + "/browser", { desktop: true })).bodyText, desktop.bodyText);
  assert.deepEqual(desktop.discovery.links, [{ href: base + "/editor", text: "Open editor" }]);
});

test("compressed HTML is scanned to its decoded byte limit, even for links near the end", async t => {
  const body = gzipSync(article(1_300_000));
  assert.ok(body.length < 650_000);
  simulate(t, () => ({ body, encoding: "gzip" }));
  const page = await probeDiscoveryPage("https://expanded.example/", { desktop: true });
  assert.equal(page.title, "工具示例");
  assert.match(page.bodyText, /可用正文/);
  assert.equal(page.discovery.links.at(-1)?.href, "https://expanded.example/editor");
});

test("one byte over the decoded budget fails, even with a small response on the wire", async t => {
  // The decoded string is below 1,300,000 characters. The limit is in bytes.
  const body = gzipSync(article(1_300_001));
  assert.ok(body.length < 650_000);
  simulate(t, () => ({ body, encoding: "gzip" }));
  await assert.rejects(probeDiscoveryPage("https://inflated.example/", { desktop: true }));
});

test("wire limit applies to compressed and plain desktop responses and to regular browser probes", async t => {
  const plain = article(650_000);
  const stored = gzipSync(plain, { level: 0 });
  assert.ok(stored.length > 650_000);
  simulate(t, path => {
    if (path === "/stored") return { body: stored, encoding: "gzip" };
    return { body: path === "/limit" ? plain : article(650_001), encoding: "identity" };
  });
  const base = "https://wire.example";
  for (const desktop of [false, true]) {
    assert.equal((await probeDiscoveryPage(base + "/limit", { desktop })).title, "工具示例");
    await assert.rejects(probeDiscoveryPage(base + "/overflow", { desktop }));
  }
  await assert.rejects(probeDiscoveryPage(base + "/stored", { desktop: true }));
});

test("unrecognized, stacked, corrupt and truncated codings never return a partial page", async t => {
  const plain = article(500);
  const compressed = gzipSync(plain);
  const damaged = Buffer.from(compressed);
  damaged[damaged.length - 8] ^= 1;
  const samples = {
    "/unknown": { body: plain, encoding: "br" },
    "/stacked": { body: compressed, encoding: "gzip, gzip" },
    "/mislabeled": { body: plain, encoding: "gzip" },
    "/checksum": { body: damaged, encoding: "gzip" },
    "/truncated": { body: compressed.subarray(0, -5), encoding: "gzip" }
  };
  const visits = simulate(t, path => samples[path]);
  for (const path of Object.keys(samples)) {
    await assert.rejects(probeDiscoveryPage("https://invalid.example" + path, { desktop: true }), path);
  }
  assert.equal(visits.length, 1 + Object.keys(samples).length);
});

test("cancelling while the gzip body is pending closes it and returns no page", { timeout: 3000 }, async t => {
  const stream = new PassThrough();
  const controller = new AbortController();
  simulate(t, () => ({ stream, encoding: "gzip" }));
  const receiving = new Promise(resolve => stream.once("resume", resolve));
  const result = probeDiscoveryPage("https://cancel.example/", { desktop: true, signal: controller.signal });
  await receiving;
  stream.write(gzipSync(article(500)).subarray(0, 18));
  controller.abort();
  await assert.rejects(result);
  assert.ok(stream.destroyed);
});

test("a slow redirect closes before following and cannot override the next response", { timeout: 3000 }, async t => {
  const initial = new PassThrough();
  const next = new PassThrough();
  let firstRequest, closedAtFollow;
  const visits = simulate(t, (path, req) => {
    if (path === "/") {
      firstRequest = req;
      return { stream: initial, status: 302, location: "/editor" };
    }
    closedAtFollow = initial.destroyed;
    return { stream: next, encoding: "gzip" };
  });
  const ready = new Promise(resolve => next.once("resume", resolve));
  const result = probeDiscoveryPage("https://jump.example/", { desktop: true });
  await ready;
  firstRequest.emit("error", Error("late socket failure"));
  firstRequest.emit("timeout");
  next.end(gzipSync(article(500)));
  assert.equal((await result).href, "https://jump.example/editor");
  assert.equal(closedAtFollow, true);
  assert.deepEqual(visits.map(row => row[0]), ["/robots.txt", "/", "/editor"]);
});

test("blocked redirects and error responses discard a pending body without draining it", async t => {
  const redirect = new PassThrough(), error = new PassThrough();
  const visits = simulate(t, path => path === "/offsite"
    ? { stream: redirect, status: 302, location: "https://outside.example/" }
    : { stream: error, status: 403 });
  const base = "https://discard.example";
  await assert.rejects(probeDiscoveryPage(base + "/offsite", { desktop: true }), /redirect refused/);
  await assert.rejects(probeDiscoveryPage(base + "/error", { desktop: true }), /HTTP 403/);
  assert.ok(redirect.destroyed && error.destroyed);
  assert.deepEqual(visits.map(row => row[0]), ["/robots.txt", "/offsite", "/error"]);
});

test("a long footer cannot supply the content missing from an empty tool page", async t => {
  const html = "<html><head><title>Web editor</title></head><body><main>Loading</main>" +
    "<footer>" + "Examples and product documentation. ".repeat(30) +
    '<a href="/examples">Examples</a></footer></body></html>';
  simulate(t, () => ({ body: gzipSync(html), encoding: "gzip" }));
  const page = await probeDiscoveryPage("https://footnote.example/editor", { desktop: true });
  assert.equal(page.bodyText, "Loading");
  assert.equal(page.discovery.contentLength, 7);
  assert.deepEqual(page.links, []);
});

test("compressed HTML keeps a document title beyond the metadata prefix", async t => {
  const html = "<html><head><style>" + ".item{color:blue}".repeat(5000) +
    "</style><title>Browser IDE</title></head><body>Run examples</body></html>";
  simulate(t, () => ({ body: gzipSync(html), encoding: "gzip" }));
  const page = await probeDiscoveryPage("https://style.example/editor", { desktop: true });
  assert.equal(page.title, "Browser IDE");
  assert.equal(page.bodyText, "Run examples");
});
