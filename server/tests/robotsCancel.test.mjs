import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { EventEmitter, getEventListeners } from "node:events";
import { PassThrough, Readable } from "node:stream";
import { gzipSync } from "node:zlib";
import { setImmediate as nextTurn } from "node:timers/promises";
import { politeFetchText } from "../lib/browseCrawler.mjs";
import { checkRobotsForUrl, clearRobotsCache, readSitemapHints } from "../lib/robots.mjs";

function holdRequests(t) {
  clearRobotsCache();
  t.after(clearRobotsCache);
  const held = [];
  t.mock.method(https, "get", (url, { signal, timeout, agent, lookup, rejectUnauthorized, headers }, receive) => {
    const req = new EventEmitter();
    req.destroy = () => req.emit("close");
    const task = {
      url, signal, timeout, agent, lookup, rejectUnauthorized, headers, receive, late: false,
      fail(error) { req.emit("error", error); },
      respond(text, statusCode = 200, headers = {}) {
        const stream = Readable.from([Buffer.from(text)]);
        Object.assign(stream, { statusCode, headers });
        receive(stream);
      }
    };
    signal.addEventListener("abort", () => {
      if (!task.late) req.emit("error", signal.reason);
    }, { once: true });
    held.push(task);
    return req;
  });
  return held;
}

const check = (url, client = new AbortController()) => checkRobotsForUrl(url, { required: true, signal: client.signal });

async function cancelled(pending, client) {
  const result = pending.then(() => "resolved", error => error);
  client.abort(Error("blocked by reader"));
  assert.equal(await Promise.race([result, nextTurn("still waiting")]), client.signal.reason);
  assert.equal(getEventListeners(client.signal, "abort").length, 0);
}

test("one reader cancels immediately while another still receives and caches the shared rules", async t => {
  const held = holdRequests(t);
  const left = new AbortController(), right = new AbortController();
  const first = check("https://shared.example/public", left);
  const second = check("https://shared.example/private", right);
  assert.equal(held.length, 1);
  await cancelled(first, left);
  assert.equal(held[0].signal.aborted, false);
  held[0].respond("User-agent: *\nDisallow: /private");
  assert.equal((await second).reason, "robots_disallow");
  assert.equal(getEventListeners(right.signal, "abort").length, 0);
  assert.equal((await check("https://shared.example/public", right)).allowed, true);
  assert.equal(held.length, 1);
});

test("cancellation leaves a concurrent sitemap reader attached even without a client signal", async t => {
  const held = holdRequests(t);
  const reader = new AbortController();
  const url = "https://sitemap.example/";
  const first = check(url, reader);
  const hints = readSitemapHints(url);
  await cancelled(first, reader);
  assert.equal(held[0].signal.aborted, false);
  held[0].respond("Sitemap: https://sitemap.example/entries.xml");
  assert.deepEqual(await hints, [url + "entries.xml"]);
  assert.equal(held.length, 1);
});

test("the last cancellation stops the request and never caches the transport error", async t => {
  const held = holdRequests(t);
  const first = new AbortController(), second = new AbortController();
  const url = "https://stopped.example/";
  const a = check(url, first);
  const b = check(url, second);
  await cancelled(a, first);
  await cancelled(b, second);
  assert.equal(held[0].signal.aborted, true);
  await nextTurn();
  const retry = check(url, new AbortController());
  assert.equal(held.length, 2);
  held[1].respond("");
  assert.equal((await retry).allowed, true);
});

test("a late response from a cancelled request cannot overwrite the retry", async t => {
  const held = holdRequests(t);
  const url = "https://late.example/";
  const reader = new AbortController();
  const pending = check(url, reader);
  held[0].late = true;
  const aborted = cancelled(pending, reader);
  const retry = check(url, new AbortController());
  await aborted;
  assert.equal(held.length, 2);
  assert.equal(held[0].signal.aborted, true);
  held[1].respond("User-agent: *\nDisallow: /");
  assert.equal((await retry).allowed, false);
  held[0].respond("");
  await nextTurn();
  assert.equal((await check(url, new AbortController())).allowed, false);
  assert.equal(held.length, 2);
});

test("pre-cancelled readers do not start requests or consume cached results", async t => {
  const held = holdRequests(t);
  const url = "https://cancelled.example/";
  const reader = new AbortController();
  reader.abort();
  await assert.rejects(check(url, reader), { name: "AbortError" });
  assert.equal(held.length, 0);
  const first = check(url, new AbortController());
  held[0].respond("");
  assert.equal((await first).allowed, true);
  await assert.rejects(check(url, reader), { name: "AbortError" });
  assert.equal(held.length, 1);
});

test("cancelling a discovery fetch during robots checks stops before any page request", async t => {
  const held = holdRequests(t);
  const reader = new AbortController();
  const pending = politeFetchText("https://discover.example/article", 0, {
    signal: reader.signal, requireRobots: true, retries: 0
  });
  assert.equal(held.length, 1);
  reader.abort();
  assert.equal(held[0].signal.aborted, true);
  await assert.rejects(pending, { name: "AbortError" });
  await nextTurn();
  assert.deepEqual(held.map(row => row.url), ["https://discover.example/robots.txt"]);
});

function denied(kind) {
  return { allowed: false, reason: "robots_fetch_failed", failureKind: kind };
}

test("three same-origin robots redirects share one deadline, transport policy and cached rules", async t => {
  const held = holdRequests(t);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const href = "https://chain.example/private";
  const reader = check(href);
  const hints = readSitemapHints(href);
  const redirects = [[301, "/static/robots.txt"], [307, "robots.txt/"], [308, "?v=3"]];
  for (const [index, [status, location]] of redirects.entries()) {
    now += 2000;
    held[index].respond("", status, { location });
    await nextTurn();
    assert.equal(held.length, index + 2);
  }
  assert.deepEqual(held.map(r => r.timeout), [9000, 7000, 5000, 3000]);
  assert.ok(held.every(r => typeof r.lookup === "function" && r.rejectUnauthorized && !r.agent));
  assert.equal(held[3].url, "https://chain.example/static/robots.txt/?v=3");
  held[3].respond("User-agent: *\nDisallow: /private\nSitemap: https://chain.example/data.xml");
  assert.equal((await reader).reason, "robots_disallow");
  assert.deepEqual(await hints, ["https://chain.example/data.xml"]);
  assert.equal((await check("https://chain.example/public")).allowed, true);
  assert.equal(held.length, 4);
});

test("untrusted, looping or excessive robots redirects are rejected before another request", async t => {
  const held = holdRequests(t);
  for (const [i, location] of [
    undefined, "http://red1.example/robots.txt", "https://elsewhere.example/robots.txt",
    "https://user:pw@red3.example/robots.txt", "/robots.txt?token=private", "//127.0.0.1/robots.txt",
    "/robots.txt", "/login", "/policy/robots.txt?%73ession=private", "/robots.txt?v=1&key=secret",
    "https://red10.example:8888/robots.txt", "/robots.txt#fragment", "/robots.txt?redirect=/robots.txt",
    "https://[invalid", "/%3Ftoken=abc/robots.txt"
  ].entries()) {
    const pending = check("https://red" + i + ".example/");
    held[i].respond("", 302, { location });
    await nextTurn();
    assert.equal(held.length, i + 1);
    assert.deepEqual(await pending, denied("redirect"));
  }
  const count = held.length;
  const pending = check("https://limit.example/");
  for (let i = 0; i < 4; i++) {
    held[count + i].respond("", 303, { location: "/dir" + i + "/robots.txt" });
    await nextTurn();
  }
  assert.equal(held.length, count + 4);
  assert.deepEqual(await pending, denied("redirect"));
});

test("only a direct 404 or 410 means robots is absent, redirected errors and non-rules deny access", async t => {
  const held = holdRequests(t);
  for (const status of [404, 410]) {
    const initial = check("https://missing" + status + ".example/");
    held.at(-1).respond("", status);
    assert.equal((await initial).allowed, true);
  }
  for (const [i, [status, text, kind]] of [
    [404, "", "http_404"], [410, "", "http_410"], [204, "", "http_204"],
    [200, "", "invalid_rules"], [200, "<html>Login</html>", "invalid_rules"],
    [200, "Sign in to continue", "invalid_rules"]
  ].entries()) {
    const href = "https://redirected" + i + ".example/";
    const pending = check(href);
    held.at(-1).respond("", 302, { location: "/rules/robots.txt" });
    await nextTurn();
    held.at(-1).respond(text, status);
    assert.deepEqual(await pending, denied(kind));
    assert.deepEqual(await check(href), denied(kind));
  }
});

test("failure diagnostics expose only a category, never request details or a raw exception", async t => {
  const held = holdRequests(t);
  const cases = [
    ["timeout", task => task.fail(Error("crawl lookup timeout"))],
    ["timeout", task => task.fail(Object.assign(Error("deadline"), { code: "ABORT_ERR" }))],
    ["dns_policy", task => task.fail(Error("non-public DoH address"))],
    ["dns_policy", task => task.fail(Error("non-public crawl address"))],
    ["transport", task => task.fail(Object.assign(Error("https://private.example/path"), { code: "private" }))],
    ["http_503", task => task.respond("secret HTML", 503)],
    ["too_large", task => task.respond("a".repeat(256001))]
  ];
  for (const [i, [kind, send]] of cases.entries()) {
    const href = "https://diagnose" + i + ".example/private";
    const pending = check(href);
    send(held[i]);
    assert.deepEqual(await pending, denied(kind));
    assert.deepEqual(await check(href), denied(kind));
  }
  assert.equal(held.length, cases.length);
});

test("the robots deadline cannot restart on a redirect and cancellation stops a later hop", async t => {
  const held = holdRequests(t);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const pending = check("https://budget.example/");
  now = 9001;
  held[0].respond("", 301, { location: "/static/robots.txt" });
  await nextTurn();
  assert.equal(held.length, 1);
  assert.deepEqual(await pending, denied("timeout"));

  const reader = new AbortController();
  const redirected = check("https://abort-hop.example/", reader);
  held[1].respond("", 301, { location: "/static/robots.txt" });
  await nextTurn();
  assert.equal(held.length, 3);
  await cancelled(redirected, reader);
  assert.equal(held[2].signal.aborted, true);
});

test("HTML, incomplete status codes and unrecognizable content cannot stand in for robots rules", async t => {
  const held = holdRequests(t);
  const cases = [
    [200, "text/html; charset=UTF-8", "<!doctype html><title>Home</title>", "invalid_rules"],
    [200, "text/html", "", "invalid_rules"],
    [200, "text/html", "User-agent: *\nAllow: /", "invalid_rules"],
    [202, "text/html", "Challenge pending!", "http_202"],
    [206, "text/plain", "User-agent: *\nAllow: /", "http_206"],
    [200, "text/plain", "<html>\nUser-agent: *\n</html>", "invalid_rules"],
    [200, "text/plain", "Please verify", "invalid_rules"],
    [200, "text/plain", "User-agent: # empty\nDisallow: /", "invalid_rules"],
    [200, "text/plain", "User-agent: *\nDisallow /", "invalid_rules"],
    [200, "text/plain", Buffer.from([0xff, 0x00]), "invalid_rules"]
  ];
  for (const [i, [status, type, body, kind]] of cases.entries()) {
    const pending = check("https://not-rules" + i + ".example/");
    held[i].respond(body, status, { "content-type": type });
    assert.deepEqual(await pending, denied(kind));
  }
  const valid = check("https://valid-rules.example/path");
  held.at(-1).respond("# metadata\rUser-agent: *\rDisallow: /", 200, { "content-type": "Text/Plain; charset=UTF-8" });
  assert.equal((await valid).reason, "robots_disallow");
});

test("robots wildcard matching preserves literal punctuation, boundary anchors and ordered nonoverlapping segments", async t => {
  const held = holdRequests(t);
  const root = "https://rules.example";
  const pending = check(root + "/");
  held[0].respond([
    "User-agent: *", "Disallow:", "Disallow: /static/",
    "Disallow: /release$", "Disallow: /bundle/**a*b**c.js$",
    "Disallow: /too*oo$", "Disallow: /over*lap*apt$",
    "Disallow: /cost$5", "Disallow: /file+(2).js$", "Disallow: /*?private=*",
    "Disallow: *.pdf$", "Disallow: /draft*$"
  ].join("\n"));
  assert.equal((await pending).allowed, true);
  for (const path of [
    "/static/img", "/release", "/bundle/abc.js", "/bundle/a-xb--c.js", "/toooo", "/overlapapt",
    "/cost$5more", "/file+(2).js", "/x?private=true", "/book.pdf", "/draft", "/draft/1"
  ]) assert.equal((await check(root + path)).allowed, false, path);
  for (const path of [
    "/x/static/img", "/release/", "/release?q=1", "/bundle/bac.js", "/bundle/abc.jsx",
    "/too", "/overlapt", "/cost5", "/filee2xjs", "/x?public=true", "/book.pdf?open"
  ]) assert.equal((await check(root + path)).allowed, true, path);
  assert.equal(held.length, 1);
});

test("longest literal length wins, with Allow winning equal lengths regardless of stars or end anchors", async t => {
  const held = holdRequests(t);
  const root = "https://ties.example";
  const pending = check(root + "/");
  held[0].respond([
    "User-agent: *", "Disallow: *", "Allow: /news", "Disallow: /n***ews$",
    "Disallow: /news/hidden", "Allow: /news/*preview$", "Disallow: /news/h*preview$"
  ].join("\n"));
  assert.equal((await pending).allowed, false);
  assert.equal((await check(root + "/news")).allowed, true);
  assert.equal((await check(root + "/news/hidden")).allowed, false);
  assert.equal((await check(root + "/news/xpreview")).allowed, true);
  assert.equal((await check(root + "/news/hpreview")).allowed, false);
});

test("remote wildcard rules are matched without constructing a regular expression", async t => {
  const held = holdRequests(t);
  const root = "https://wildcards.example";
  const pending = check(root + "/");
  held[0].respond("User-agent: *\nDisallow: /archive" + "*ab".repeat(64) + "*end$");
  await pending;
  // A regression should fail immediately, without running a backtracking matcher.
  const guard = t.mock.method(globalThis, "RegExp", function () {
    throw Error("unexpected dynamic expression");
  });
  try {
    const stem = root + "/archive/" + "abc/".repeat(100);
    assert.equal((await check(stem + "end")).allowed, false);
    assert.equal((await check(stem + "ending")).allowed, true);
  } finally {
    guard.mock.restore();
  }
});

const gzipHeaders = { "content-encoding": "gzip", "content-type": "text/plain; charset=utf-8" };

function rulesBytes(size) {
  const prefix = Buffer.from("User-agent: *\nDisallow: /private\n# 规则\n# ");
  return Buffer.concat([prefix, Buffer.alloc(size - prefix.length, 97)]);
}

test("unsolicited compressed robots retain directives, filters, and the original request headers", async t => {
  const held = holdRequests(t);
  const href = "https://encoded-rules.example/";
  const first = check(href + "private");
  const hints = readSitemapHints(href);
  held[0].respond("", 301, { location: "/static/robots.txt" });
  await nextTurn();
  const doc = "User-agent: *\nCrawl-delay: 2\nDisallow: /private\nSitemap: " + href + "index.xml";
  held[1].respond(gzipSync(doc), 200, { ...gzipHeaders, "content-encoding": " GZip " });
  assert.equal((await first).reason, "robots_disallow");
  assert.deepEqual(await hints, [href + "index.xml"]);
  assert.equal((await check(href + "public")).crawlDelayMs, 2000);
  assert.equal(held.length, 2);
  assert.ok(held.every(row => !Object.keys(row.headers).some(k => k.toLowerCase() === "accept-encoding")));
});

test("robots enforce both byte limits exactly, including compressed wire overhead", async t => {
  const held = holdRequests(t);
  const limit = rulesBytes(256_000);
  const over = rulesBytes(256_001);
  const stored = gzipSync(limit, { level: 0 });
  assert.ok(stored.length > 256_000 && gzipSync(over).length < 256_000);
  for (const [i, [body, encoding, fits]] of [
    [limit, "identity", true], [gzipSync(limit), "gzip", true],
    [over, "identity", false], [gzipSync(over), "gzip", false], [stored, "gzip", false]
  ].entries()) {
    const href = "https://limits" + i + ".example/";
    const reader = check(href);
    held[i].respond(body, 200, { ...gzipHeaders, "content-encoding": encoding });
    const result = await reader;
    if (fits) {
      assert.equal(result.allowed, true);
      assert.equal((await check(href + "private")).reason, "robots_disallow");
    } else {
      assert.deepEqual(result, denied("too_large"));
    }
  }
});

test("encoding labels, corrupt payloads and incomplete UTF-8 cannot substitute for rules", async t => {
  const held = holdRequests(t);
  const plain = rulesBytes(100);
  const compressed = gzipSync(plain);
  const damaged = Buffer.from(compressed);
  damaged[damaged.length - 8] ^= 1;
  for (const [i, [body, encoding, type = "text/plain"]] of [
    [plain, "gzip"], [plain, "br"], [plain, "gzip, gzip"], [compressed, "gzip, identity"],
    [compressed.subarray(0, -2), "gzip"], [damaged, "gzip"], [compressed, "gzip", "text/html"],
    [gzipSync(Buffer.concat([plain, Buffer.from([0xc3])])), "gzip"], [gzipSync("<html></html>"), "gzip"]
  ].entries()) {
    const href = "https://broken" + i + ".example/";
    const pending = check(href);
    held[i].respond(body, 200, { "content-type": type, "content-encoding": encoding });
    assert.deepEqual(await pending, denied("invalid_rules"));
    assert.deepEqual(await check(href), denied("invalid_rules"));
  }
});

test("incomplete or abandoned robots never deliver a partial rule set", { timeout: 2000 }, async t => {
  const held = holdRequests(t);
  for (const type of ["identity", "gzip"]) {
    for (const ending of ["end", "aborted", "close"]) {
      const pending = check("https://" + type + "-" + ending + ".example/");
      const stream = new PassThrough();
      const payload = rulesBytes(100);
      held.at(-1).receive(Object.assign(stream, {
        statusCode: 200, complete: false, headers: { ...gzipHeaders, "content-encoding": type }
      }));
      stream.write(type === "gzip" ? gzipSync(payload) : payload);
      if (ending === "end") stream.end();
      else if (ending === "close") stream.destroy();
      else stream.emit("aborted");
      assert.deepEqual(await pending, denied("transport"));
      assert.ok(stream.destroyed);
    }
  }
});

test("cancellation during a compressed rules request keeps a new reader independent", async t => {
  const held = holdRequests(t);
  const href = "https://cancel-gzip.example/";
  const controller = new AbortController();
  const first = check(href, controller);
  const stream = new PassThrough();
  held[0].receive(Object.assign(stream, { statusCode: 200, headers: gzipHeaders }));
  const bytes = gzipSync("User-agent: *\nAllow: /");
  stream.write(bytes.subarray(0, 6));
  await cancelled(first, controller);
  const second = check(href);
  assert.equal(held.length, 2);
  held[1].respond(gzipSync("User-agent: *\nDisallow: /"), 200, gzipHeaders);
  assert.equal((await second).reason, "robots_disallow");
  stream.end(bytes.subarray(6));
  await nextTurn();
  assert.equal((await check(href)).reason, "robots_disallow");
  assert.equal(held.length, 2);
});

test("robots decompression stays inside the same total deadline", async t => {
  const held = holdRequests(t);
  let now = 0;
  t.mock.method(performance, "now", () => now);
  const pending = check("https://deadline-gzip.example/");
  held[0].respond(gzipSync(rulesBytes(500)), 200, gzipHeaders);
  now = 9001;
  assert.deepEqual(await pending, denied("timeout"));
  assert.equal(held.length, 1);
});

test("plain Unicode rules and UTF-8 escapes match both forms of the same path or query", async t => {
  const held = holdRequests(t);
  const root = "https://unicode.example";
  const first = check(root + "/私有/记录");
  held[0].respond([
    "User-agent: *",
    "Disallow: /私有/",
    "Allow: /私有/公开/",
    "Disallow: /%e5%b7%A5%E5%85%b7/",
    "Disallow: /search?类型=音乐$",
    "Disallow: /📚/",
    "Disallow: /错误/�$",
    "Disallow: /space here"
  ].join("\n"));
  assert.equal((await first).reason, "robots_disallow");
  for (const path of ["/%E7%A7%81%E6%9c%89/docs", "/工具/计时器", "/%E5%B7%A5%E5%85%B7/docs",
    "/search?类型=音乐", "/search?%E7%B1%BB%E5%9E%8B=%E9%9F%B3%E4%B9%90",
    "/📚/guide", "/错误/\ud800", "/space%20here"]) {
    assert.equal((await check(root + path)).reason, "robots_disallow", path);
  }
  assert.equal((await check(root + "/私有/公开/示例")).allowed, true);
  assert.equal((await check(root + "/search?类型=绘画")).allowed, true);
  assert.equal(held.length, 1);
});

test("unreserved escapes compare literally and rule priority uses the normalized form", async t => {
  const held = holdRequests(t);
  const root = "https://labels.example";
  const first = check(root + "/~docs/Other");
  held[0].respond([
    "User-agent: *", "Disallow: /%7ed%6F%63%73/", "Allow: /~docs/API/",
    "Disallow: /~docs/API/内部", "Allow: /~docs/API/内部/示例$",
    "Disallow: /Name-_.~1/", "Disallow: /%61*end$", "Allow: /a*end$"
  ].join("\n"));
  assert.equal((await first).reason, "robots_disallow");
  for (const path of ["/%7Edocs/API/%e5%86%85%e9%83%a8", "/%4eame%2d%5f%2E%7e%31/a",
    "/~docs/API/内部/示例/extra"]) {
    assert.equal((await check(root + path)).allowed, false, path);
  }
  for (const path of ["/~docs/API/reference", "/%7edocs/API/内部/示例", "/a-end", "/name-_.~1/a"]) {
    assert.equal((await check(root + path)).allowed, true, path);
  }
  assert.equal(held.length, 1);
});

test("encoded separators, wildcards, end markers and nested escapes remain literal", async t => {
  const held = holdRequests(t);
  const root = "https://literal.example";
  const first = check(root + "/encoded%2Fsegment");
  held[0].respond([
    "User-agent: *", "Disallow: /encoded%2fsegment$", "Disallow: /literal%2Astar$",
    "Disallow: /end%24", "Disallow: /second%252Flevel$", "Disallow: /plain/test$",
    "Disallow: /wild%252Acard$", "Disallow: /encoded%3fquery$"
  ].join("\n"));
  assert.equal((await first).reason, "robots_disallow");
  for (const path of ["/literal%2astar", "/end%24", "/end%24suffix", "/second%252Flevel",
    "/wild%252Acard", "/plain/test", "/encoded%3Fquery"]) {
    assert.equal((await check(root + path)).allowed, false, path);
  }
  for (const path of ["/encoded/segment", "/encoded%252Fsegment", "/literal*star", "/literal-any-star",
    "/end", "/end$", "/second%2Flevel", "/second/level", "/wild%2Acard", "/wild*card",
    "/plain%2Ftest", "/encoded?query"]) {
    assert.equal((await check(root + path)).allowed, true, path);
  }
  assert.equal(held.length, 1);
});

test("a grouped extension ban still permits ordinary pages and keeps standard rules intact", async t => {
  const held = holdRequests(t);
  const root = "https://suffix.example";
  const pending = check(root + "/");
  held[0].respond([
    "User-agent: *", "Crawl-delay: 2", "Disallow: /private", "Allow: /private/open/",
    "Disallow: .pDf$ # archived documents", "Disallow: .MP4$", "Allow: /private/open/video.mp4$",
    "Disallow: *.zip$", "Allow: /ok.zip$", "Sitemap: " + root + "/map.xml"
  ].join("\n"));
  assert.equal((await pending).allowed, true);
  for (const path of ["/目录", "/private/open/index.html", "/list?type=pdf", "/ok.zip", "/file.zip?open", "/file.ZIP"]) {
    const result = await check(root + path);
    assert.equal(result.allowed, true, path);
    assert.equal(result.crawlDelayMs, 2000);
  }
  for (const path of ["/private/closed", "/private/open/video.mp4", "/file.pdf", "/file.zip"]) {
    assert.equal((await check(root + path)).reason, "robots_disallow", path);
  }
  assert.deepEqual(await readSitemapHints(root), [root + "/map.xml"]);
  assert.equal(held.length, 1);
});

test("extension bans apply across path segments and query values, failing closed on ambiguous encoding", async t => {
  const held = holdRequests(t);
  const root = "https://variants.example";
  const first = check(root + "/");
  held[0].respond("User-agent: *\nDisallow: .zip$\nAllow: /archive.zip$");
  assert.equal((await first).allowed, true);
  for (const path of [
    "/archive.zip", "/archive.ZiP?v=2", "/archive.zip/view", "/archive.zip;v=1", "/archive.zip.bak",
    "/archive.zipx", "/get?file=a.zip&mode=read", "/get?file=a%2EZ%49p%2Fview",
    "/abc%2e%7a%69%70", "/abc%252ezip", "/abc%25252Ezip", "/abc.z%00ip", "/abc.z%20ip",
    "/abc．Ｚｉｐ", "/abc.%zz", "/abc.%FF", "/abc.z\u200Bip", "/other%25bad",
    "/abc.zip\u0301", "/abc.z\uFE0Fip", "/abc.z%CC%81ip", "/get?file=abc.z+ip"
  ]) assert.equal((await check(root + path)).reason, "robots_disallow", path);
  await assert.rejects(politeFetchText(root + "/archive.zip", 0, { requireRobots: true }), /robots_disallow/);
  assert.deepEqual(held.map(request => request.url), [root + "/robots.txt"]);
});

test("an extension ban closes the agent list and cannot be relaxed by a different group", async t => {
  const held = holdRequests(t);
  const root = "https://groups.example";
  const pending = check(root + "/");
  held[0].respond([
    "User-agent: *", "Disallow: .z$", "User-agent: Other", "Disallow: /",
    "User-agent: DongniBrowsePool", "Disallow: /secret", "Disallow: .q12345678901$",
    "Allow: /okay.z$", "User-agent: DongniBrowsePool", "Disallow: .abc$",
    "User-agent: Unrelated", "Disallow: /okay"
  ].join("\n"));
  assert.equal((await pending).allowed, true);
  assert.equal((await check(root + "/okay")).allowed, true);
  for (const path of ["/secret", "/okay.z", "/file.q12345678901", "/test.abc"]) {
    assert.equal((await check(root + path)).reason, "robots_disallow", path);
  }
  assert.equal(held.length, 1);
});

test("only an explicit agent and a short literal extension Disallow qualify for the exception", async t => {
  const held = holdRequests(t);
  const rules = [
    "Disallow: .zip$", "Allow: /\nDisallow: .zip$", "Crawl-delay: 1\nDisallow: .zip$",
    "User-agent: \nDisallow: .zip$", "User-agent: Bad Agent\nDisallow: .zip$",
    "User-agent: *\nAllow: .zip$", "User-agent: *\nDisallow: .zip$\nAllow: .txt$",
    ...[".$", ".zip", "zip$", ".9z$", ".a123456789012$", ".文件$", ".tar.gz$", ".z ip$",
      ".zip$$", ".zip?$", ".zip/$", ".z*$", ".a_b$", ".%7aip$", ".zip$ extra", "\\.zip$"]
      .map(value => "User-agent: *\nDisallow: " + value)
  ];
  for (const [i, body] of rules.entries()) {
    const pending = check("https://invalid-suffix" + i + ".example/");
    held[i].respond(body);
    assert.deepEqual(await pending, denied("invalid_rules"), body);
  }
});
