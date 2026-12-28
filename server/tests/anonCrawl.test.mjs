import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { setImmediate as nextTurn } from "node:timers/promises";
import { clearRobotsCache } from "../lib/robots.mjs";
import { setCrawlProxyRequired } from "../lib/crawlLookup.mjs";
import { fetchAnonymous, publicArticleUrl } from "../lib/anonCrawl.mjs";

const good = "https://docs.example.org/articles/intro";
const html = "<html><title>Public guide</title><article><h1>Guide</h1><p>" + "公开文档的内容。".repeat(50) + "</p></article></html>";
const allow = "User-agent: *\nAllow: /";
const refusal = error => error instanceof Error && !/example|private|html|secret|articles|token/i.test(error.message);

// Only intercept the final HTTPS transport. Exercise the real M5 network
// policy, robots parser and cancellation. Never create a network connection.
function simulate(t, respond = () => ({}), hold = false) {
  clearRobotsCache();
  t.after(clearRobotsCache);
  const calls = [], waits = [];
  const original = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (fn, ms, ...args) => {
    if (ms >= 1900 && ms <= 8000) {
      waits.push(ms);
      if (!hold) queueMicrotask(() => fn(...args));
      return { unref() {} };
    }
    return original(fn, ms, ...args);
  });
  t.mock.method(https, "get", (href, options, receive) => {
    const url = new URL(href);
    const rules = url.pathname === "/robots.txt";
    const req = new EventEmitter();
    const row = { href, options, req, rules };
    calls.push(row);
    req.destroy = () => { row.destroyed = true; row.stream?.destroy(); req.emit("close"); };
    options.signal.addEventListener("abort", () => req.emit("error", Error("secret network failure")), {once:true});
    const reply = respond(url, rules) ?? {};
    if (reply.hold) return req;
    const body = reply.body ?? (rules ? allow : html);
    const response = Readable.from([Buffer.from(body)]);
    row.stream = response;
    response.statusCode = reply.status ?? 200;
    response.complete = !reply.incomplete;
    response.trailers = reply.trailers ?? {};
    response.headers = { "content-type":rules ? "text/plain" : "text/html; charset=utf-8", ...reply.headers };
    queueMicrotask(() => receive(response));
    return req;
  });
  return { calls, waits };
}

test("public URL admission rejects sensitive domains, ambiguous paths, secrets and non-web destinations before robots", async t => {
  const { calls } = simulate(t);
  assert.equal(publicArticleUrl(good), true);
  assert.equal(publicArticleUrl("https://docs.example.org/articles/%E6%96%87%E6%A1%A3.html"), true);
  for (const host of [
    "mail.qq.com", "webmail.example.org", "mail.163.com", "outlook.live.com", "www.icbc.com.cn",
    "mybank.example.org", "ebank.example.org", "www.cmbchina.com", "pay.example.org", "cashier.alipay.com",
    "wallet.example.org", "www.haodf.com", "patient.hospital.example.org", "www.health.example.org",
    "www.gov.cn", "www.tax.gov.uk", "pan.baidu.com", "www.alipan.com", "drive.example.org", "www.123pan.com",
    "im.example.org", "dm.example.org", "messages.example.org", "passport.example.org", "mail-blog.example.org"
  ]) assert.equal(publicArticleUrl("https://" + host + "/articles/intro"), false, host);
  for (const value of [
    null, 3, "http://docs.example.org/", "https://u:p@docs.example.org/hello",
    "https://@docs.example.org/", "https://docs.example.org:443/story", "https://127.0.0.1/",
    "https://0x7f000001/", "https://[::1]/", "https://8.8.8.8/", "https://machine.local/",
    "https://host.internal/", "https://corp.lan/", "https://google.com/",
    ...["?token=private", "?", "#", "#frag", "/sign-in", "/oauth2/consent", "/api/v1",
      "/reset_password", "/user/profile", "/accounts", "/patient", "/chat", "/messages/1",
      "/付款", "/我的私信", "/%E7%99%BB%E5%BD%95", "/%6cogin", "/safe%252flogin",
      "/foo%2Fbar", "/login/../intro", "/../hello", "/./index", "/%2e%2e/a", "/%zz",
      "/file.pdf", "/foo;sessionid=xx", "/Bob%40example.com", "/123456789012345678",
      "/9d269185-92c2-4695-ba38-0c879cd4e12b", "/" + "abc123".repeat(4), "/" + "a".repeat(2050)
    ].map(path => "https://docs.example.org" + path)
  ]) {
    assert.equal(publicArticleUrl(value), false, String(value));
    await assert.rejects(fetchAnonymous(value), refusal);
  }
  assert.equal(publicArticleUrl(good, [" EXAMPLE.org. "]), false);
  assert.equal(publicArticleUrl(good, ["ample.org"]), true);
  for (const denied of [["example.org"], ["https://example.org"], "example.org", [42], null])
    await assert.rejects(fetchAnonymous(good, {denyHosts:denied}), refusal);
  assert.equal(calls.length, 0);
});

test("anonymous HTML uses M5 HTTPS, honors the first robots delay and performs no script or resource requests", async t => {
  const article = html + "<script>globalThis.unsafeScriptRan = true</script><img src='/photo.jpg'>";
  const { calls, waits } = simulate(t, (_url, rules) => rules
    ? { body:allow + "\nCrawl-delay: 3" } : { body:article });
  assert.equal(await fetchAnonymous(good), article);
  assert.equal(globalThis.unsafeScriptRan, undefined);
  assert.deepEqual(calls.map(c => c.href), ["https://docs.example.org/robots.txt", good]);
  assert.deepEqual(waits, [3000]);
  for (const { options } of calls) {
    assert.equal(options.agent, false);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(typeof options.lookup, "function");
    assert.ok(options.signal instanceof AbortSignal);
    assert.ok(options.timeout > 0 && options.timeout <= 9000);
    assert.deepEqual(Object.keys(options.headers).sort(), ["Accept","User-Agent"]);
    assert.match(options.headers["User-Agent"], /DongniBrowsePool/);
  }
});

test("robots cannot be disabled by settings, and an excessive delay, error or private path blocks the article", async t => {
  const old = process.env.BROWSE_RESPECT_ROBOTS;
  process.env.BROWSE_RESPECT_ROBOTS = "0";
  t.after(() => { if (old == null) delete process.env.BROWSE_RESPECT_ROBOTS; else process.env.BROWSE_RESPECT_ROBOTS = old; });
  const policies = [{ body:"User-agent: *\nDisallow: /articles" }, { status:500 },
    { body:allow + "\nCrawl-delay: 99999999" }, { body:"<html>error</html>" }];
  const { calls } = simulate(t, url => policies[Number(url.hostname[1])]);
  for (let i=0; i<policies.length; i++) await assert.rejects(fetchAnonymous("https://r"+i+".example.org/articles/intro"), refusal);
  assert.equal(calls.length, policies.length);
  assert.ok(calls.every(c => c.rules));
});

test("redirects, authentication, private caching and extraction directives cannot escape the article gate", async t => {
  const cases = [
    { status:301, headers:{ location:"https://docs.example.org/articles/intro" } },
    { status:302, headers:{ location:"https://127.0.0.1/" } }, { status:204 }, { status:206 },
    { status:401 }, { status:403 }, { status:429 },
    { trailers:{ "x-robots-tag":"noindex" } }, { headers:{ trailer:"Set-Cookie" } },
    ...[["location","/login"], ["refresh","0; url=/signin"], ["set-cookie",["private=x"]], ["www-authenticate","Basic"],
      ["cache-control","max-age=10, PRIVATE"], ["cache-control","no-store"], ["pragma","no-cache"],
      ["vary","Accept-Encoding, Cookie"], ["vary","Authorization"], ["vary","*"], ["content-disposition","attachment"],
      ["x-robots-tag","none"], ["x-robots-tag","otherbot: noindex"], ["x-robots-tag","noai"],
      ["x-ai-training","disallow"], ["x-robots-tag","noai"], ["content-signal","search=yes, ai-train=no"], ["tdm-reservation","1"], ["content-type","application/json"],
      ["content-type","text/html; charset=gbk"], ["content-encoding","gzip"], ["content-range","bytes 0-10/10"]
    ].map(([name, value]) => ({headers:{ [name]:value }}))
  ];
  const { calls } = simulate(t, (url, rules) => rules ? {} : cases[Number(url.hostname.slice(1).split(".")[0])]);
  for (let i=0; i<cases.length; i++) await assert.rejects(fetchAnonymous("https://h"+i+".example.org/a"), refusal, JSON.stringify(cases[i]));
  assert.equal(calls.length, 2 * cases.length);
});

test("blocked HTML includes login forms, meta policies, private pages, paywalls and client-only skeletons", async t => {
  const blocked = [
    "<title>Sign in</title>", "<form action='/login'><input type='password'></form>",
    "<input TYPE = pass&#119;ord>", "<h1>请先登录</h1>", "登录后查看全文", "Log in to continue",
    "Subscribe to read the full article", "Verify you are human", "此内容仅本人可见",
    "<meta http-equiv=refresh content='0;url=/'>", "<meta content='noarchive' name='robots'>",
    "<meta name=robots content=noindex>", "<meta NAME='robots' content='no&#105;ndex'>",
    "<h1>请登录</h1>", "<form action='/sso'>", "<meta name='robots' content='no-llm'>",
    "<meta http-equiv='Cache-Control' content='private'>", "<meta name='robots' content='nosnippet'>"
  ].map(marker => marker + html);
  blocked.push("", "<html><script>run()</script></html>", "<article></article>",
    "<main id='app'></main><script>render()</script>", "<title>Title</title><article></article>",
    "<html><!--<article>commented</article>--></html>", "<script>const demo='<p>template</p>';</script>");
  simulate(t, (url, rules) => rules ? {} : {body:blocked[Number(url.hostname.slice(1).split(".")[0])]});
  for (let i=0; i<blocked.length; i++) await assert.rejects(fetchAnonymous("https://b"+i+".example.org/a"), refusal, blocked[i].slice(0, 32));
});

test("body, reported lengths, UTF-8 and premature termination are checked", async t => {
  const large = html + "a".repeat(650001 - Buffer.byteLength(html));
  const cases = [{ body:large }, { headers:{"content-length":"650001"} }, {headers:{"content-length":"87"}},
    {headers:{"content-length":"3.5"}}, {body:Buffer.concat([Buffer.from(html), Buffer.of(255)])},
    {body:html + "\x00"}, {incomplete:true}];
  simulate(t, (url, rules) => rules ? {} : cases[Number(url.hostname[1])]);
  for (let i=0; i<cases.length; i++) await assert.rejects(fetchAnonymous("https://l"+i+".example.org/intro"), refusal);
});

test("cancel before start, during host delay or during fetch; proxy pause terminates the old generation", async t => {
  const { calls, waits } = simulate(t, (_url, rules) => rules ? {} : {hold:true}, true);
  await assert.rejects(fetchAnonymous(good, {signal:AbortSignal.abort(Error("secret"))}), refusal);
  assert.equal(calls.length, 0);
  const source = new AbortController();
  const pending = fetchAnonymous("https://wait.example.org/read", { signal:source.signal });
  await nextTurn();
  assert.deepEqual(waits, [2000]);
  source.abort();
  await assert.rejects(pending, refusal);
  assert.equal(calls.length, 1);
  setCrawlProxyRequired(true);
  try { await assert.rejects(fetchAnonymous(good), refusal); }
  finally { setCrawlProxyRequired(false); }
  assert.equal(calls.length, 1);
});

test("request error, timeout, caller abort and M5 pause discard responses without leaking details", async t => {
  const { calls } = simulate(t, (_url, rules) => rules ? {} : {hold:true});
  for (const [i, action] of [
    (_controller, req) => req.emit("error",Error("secret: docs.example.org")),
    (_controller, req) => req.emit("timeout"),
    controller => controller.abort(Error("secret")),
    () => setCrawlProxyRequired(true)
  ].entries()) {
    const controller = new AbortController();
    const result = fetchAnonymous("https://slow"+i+".example.org/read", {signal:controller.signal});
    await nextTurn();
    const pending = calls.at(-1);
    assert.equal(pending.rules, false);
    try {
      action(controller, pending.req);
      await assert.rejects(result, refusal);
      assert.equal(pending.destroyed, true);
    } finally { setCrawlProxyRequired(false); }
  }
});

test("an allowed size-limit response and parallel callers respect the same host reservation", async t => {
  const exact = html + " ".repeat(650000 - Buffer.byteLength(html));
  const { calls, waits } = simulate(t, (_url, rules) => rules ? {} : {
    body:exact, headers:{ "content-length":"650000", "x-robots-tag":"index, follow", vary:"Accept-Encoding" }
  });
  const [a, b] = await Promise.all([
    fetchAnonymous("https://parallel.example.org/first"),
    fetchAnonymous("https://parallel.example.org/second")
  ]);
  assert.ok(a === exact && b === exact);
  assert.equal(calls.filter(call => call.rules).length, 1);
  assert.equal(waits[0], 2000);
  assert.ok(waits[1] > 3000 && waits[1] <= 4000);
});
