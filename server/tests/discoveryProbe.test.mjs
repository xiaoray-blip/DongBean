import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { clearRobotsCache } from "../lib/robots.mjs";
import { isDiscoveryUrl, probeDiscoveryPage } from "../lib/discoveryProbe.mjs";
import { findDeepEntry, isDeepEntryUrl } from "../lib/deepEntry.mjs";
import { screenDiscoveryPage } from "../lib/localSiteModel.mjs";

const article = "<title>开源编程 开发文档 Next.js 示例</title><main>" +
  "学习开源软件的前端代码开发、架构和算法实践。".repeat(25) + "</main>";

// Only replace the final HTTPS transport. Keep URL filters, robots checks,
// redirect policy, response headers, static analysis and scoring together.
function simulate(t, response) {
  clearRobotsCache();
  t.after(clearRobotsCache);
  let now = Date.now();
  t.mock.method(Date, "now", () => (now += 3000));
  const visits = [];
  t.mock.method(https, "get", (href, options, receive) => {
    const url = new URL(href);
    visits.push(href);
    assert.equal(options.agent, false);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(typeof options.lookup, "function");
    const isRules = url.pathname === "/robots.txt";
    const { status = 200, body = isRules ? "User-agent: *\nAllow: /" : article, headers = {} } = response(url) ?? {};
    const stream = Readable.from([Buffer.from(body)]);
    stream.statusCode = status;
    stream.headers = { "content-type": isRules ? "text/plain" : "text/html", ...headers };
    const req = new EventEmitter();
    req.destroy = () => { stream.destroy(); req.emit("close"); };
    queueMicrotask(() => receive(stream));
    return req;
  });
  return visits;
}

test("frame restrictions remain binding for public embeds and observable for desktop top-level pages", async t => {
  const headers = {
    "/deny": { "x-frame-options": "DENY" },
    "/same": { "x-frame-options": "SAMEORIGIN" },
    "/csp": { "content-security-policy": "default-src 'self'; frame-ancestors 'none'" }
  };
  const visits = simulate(t, url => ({ headers: headers[url.pathname] }));
  const host = "frame.example";
  for (const path of Object.keys(headers)) {
    const href = "https://" + host + path;
    const embed = await probeDiscoveryPage(href);
    assert.equal(embed.frameRestricted, true);
    assert.equal(embed.iframeRestricted, true);
    assert.equal(screenDiscoveryPage({ ...embed, host }, "dev", 0.5), null);
    const desktop = await probeDiscoveryPage(href, { desktop: true });
    assert.equal(desktop.frameRestricted, false);
    assert.equal(desktop.iframeRestricted, true);
    assert.ok(desktop.discovery.textLength >= 300);
    assert.ok(screenDiscoveryPage({ ...desktop, host }, "dev", 0.5));
  }
  const open = await probeDiscoveryPage("https://frame.example/open");
  assert.equal(open.frameRestricted, false);
  assert.equal(open.iframeRestricted, false);
  assert.equal(visits.filter(v => v.endsWith("/robots.txt")).length, 1);
});

test("neither public nor desktop probes contact ineligible URLs, even for robots", async t => {
  const visits = simulate(t, () => {});
  assert.equal(isDiscoveryUrl("https://catalog.example/examples"), true);
  for (const value of [
    "http://catalog.example/", "https://user:pw@catalog.example/", "https://catalog.example:8443/",
    "https://127.0.0.1/", "https://[::1]/", "https://box.lan/", "https://machine.internal/",
    "https://docs.example/login", "https://docs.example/signin", "https://docs.example/archive.pdf",
    "https://docs.example/play?%74oken=secret", "https://docs.example/?api_key=secret",
    "https://cn.bing.com/search", "https://www.baidu.com/s", "https://casino.example/",
    "https://docs.example/" + "a".repeat(2048)
  ]) {
    assert.equal(isDiscoveryUrl(value), false);
    for (const desktop of [false, true]) {
      await assert.rejects(probeDiscoveryPage(value, { desktop }), /invalid discovery URL/);
    }
  }
  assert.deepEqual(visits, []);
});

test("every redirect repeats eligibility and caller scope checks before the next robots or page request", async t => {
  const root = "https://scope.example";
  const targets = {
    "/first": "/second", "/second": "https://outside.example/demo", "/private": "https://127.0.0.1/",
    "/signed": "/demo?session=secret", "/excluded": "/blocked", "/canonical": "/examples",
    "/rules-hop": "/disallowed"
  };
  const visits = simulate(t, url => {
    if (url.pathname === "/robots.txt") return { body: "User-agent: *\nDisallow: /disallowed" };
    if (targets[url.pathname]) return { status: 302, headers: { location: targets[url.pathname] } };
  });
  for (const desktop of [false, true]) {
    for (const path of ["/first", "/private", "/signed"]) {
      await assert.rejects(probeDiscoveryPage(root + path, { desktop }), /redirect refused/);
    }
    await assert.rejects(probeDiscoveryPage(root + "/second", { desktop, allowRedirect: () => true }), /redirect refused/);
    await assert.rejects(probeDiscoveryPage(root + "/excluded", {
      desktop, allowRedirect: next => !next.endsWith("/blocked")
    }), /redirect refused/);
    await assert.rejects(probeDiscoveryPage(root + "/rules-hop", { desktop }), /robots_disallow/);
    const page = await probeDiscoveryPage(root + "/canonical", { desktop });
    assert.equal(page.href, root + "/examples");
  }
  assert.ok(!visits.includes(root + "/disallowed"));
  assert.equal(visits.filter(href => href === root + "/second").length, 4);
  assert.ok(visits.every(href => new URL(href).origin === root && !href.includes("secret") && !href.endsWith("/blocked")));
});

test("robots denials and failure categories survive the probe without contacting a restricted page", async t => {
  const previous = process.env.BROWSE_RESPECT_ROBOTS;
  process.env.BROWSE_RESPECT_ROBOTS = "0";
  t.after(() => {
    if (previous === undefined) delete process.env.BROWSE_RESPECT_ROBOTS;
    else process.env.BROWSE_RESPECT_ROBOTS = previous;
  });
  const visits = simulate(t, url => {
    if (url.hostname === "refused.example") return { body: "User-agent: *\nDisallow: /" };
    if (url.hostname === "html.example") return { headers: { "content-type": "text/html" }, body: "<title>Home</title>" };
    return { status: 503, body: "unavailable" };
  });
  for (const desktop of [false, true]) {
    await assert.rejects(probeDiscoveryPage("https://refused.example/demo", { desktop }), /robots_disallow/);
    for (const [host, kind] of [["html.example", "invalid_rules"], ["offline.example", "http_503"]]) {
      await assert.rejects(probeDiscoveryPage("https://" + host + "/demo", { desktop }), {
        message: "robots_fetch_failed", failureKind: kind
      });
    }
  }
  assert.equal(visits.length, 3);
  assert.ok(visits.every(url => url.endsWith("/robots.txt")));
});

test("a Next.js examples page needs visible article text even on the desktop", async t => {
  const visits = simulate(t, url => {
    if (url.pathname === "/robots.txt") return;
    if (url.pathname === "/") return { body: article + '<a href="/examples">Next.js examples</a>' };
    const bootstrap = '<script id="__NEXT_DATA__" type="application/json">' + JSON.stringify({ data: article }) + "</script>";
    return {
      headers: { "x-frame-options": "SAMEORIGIN" },
      body: bootstrap + (url.hostname === "visible.example" ? article : "<main>Loading</main>")
    };
  });
  for (const host of ["visible.example", "empty.example"]) {
    const parent = await probeDiscoveryPage("https://" + host + "/", { desktop: true });
    const allowed = href => isDiscoveryUrl(href) && isDeepEntryUrl(href, parent.href);
    const child = await findDeepEntry(parent, {
      allowed, probe: href => probeDiscoveryPage(href, { desktop: true, allowRedirect: allowed })
    });
    assert.ok(visits.includes(parent.href + "examples"));
    if (host === "empty.example") assert.equal(child, null);
    else {
      assert.equal(child.href, parent.href + "examples");
      assert.equal(child.iframeRestricted, true);
      assert.ok(screenDiscoveryPage({ ...child, host }, "dev", 0.5));
    }
  }
});

test("desktop headings follow visible content after hidden help and template headings", async t => {
  const markup = '<title>SQL Workbench</title><script>let t="<h1>About</h1>"</script>' +
    '<dialog><h1>Sign in</h1></dialog><aside><h1>Get help</h1></aside>' +
    '<div class="panel hidden"><h1>About</h1></div><div class="d-none"><h1>Register</h1></div>' +
    '<main><h1>SQL <span>Workbench</span> &amp; Tools</h1><textarea></textarea>' +
    'Choose a query and inspect the output in this workspace. '.repeat(12) + '</main>';
  simulate(t, u => u.pathname === "/robots.txt" ? undefined :
    { body: u.pathname === "/locked" ? '<dialog open><h1>Login required</h1></dialog>' + markup : markup });
  const host = "https://headings.example";
  const page = await probeDiscoveryPage(host + "/editor", { desktop: true });
  assert.equal(page.meta.h1, "SQL Workbench & Tools");
  assert.doesNotMatch(page.bodyText, /About|Sign in|Register/);
  const locked = await probeDiscoveryPage(host + "/locked", { desktop: true });
  assert.equal(locked.meta.h1, "Login required");
  const parent = { href: host + "/", discovery: { links: [{ href: page.href, text: "Editor" }], textLength: 500, ctaCount: 0 } };
  const allowed = () => true;
  assert.equal(await findDeepEntry(parent, { allowed, probe: async () => locked }), null);
  assert.equal((await findDeepEntry(parent, { allowed, probe: async () => page }))?.href, page.href);
});
