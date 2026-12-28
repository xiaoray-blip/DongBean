"use strict";
// node --test scripts/workDirectory.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const directory = path.resolve(__dirname, path.basename(__dirname) === "scripts" ? "../electron" : "electron", "workDirectory.cjs");
const literature = ["学术论文", "引文检索"];
const programming = ["编程开发", "开源项目"];
const arxiv = "https://arxiv.org/list/cs/recent";
const mdn = "https://developer.mozilla.org/zh-CN/docs/Web";
const paper = (id, title) => "<dt><a href ='/abs/" + id + "'>arXiv:" + id +
  "</a></dt><dd><div class='list-title mathjax'><span>Title:</span>" + title + "</div></dd>";
const articles = "<dl>" + paper("2512.00001", "Example article A") +
  paper("2512.00002", "Example article B") + paper("2512.00003", "Example article C") +
  paper("2512.00004", "Example article D") + "</dl>";
const mdnLinks = [
  { href: "https://external.example/zh-CN/docs/Web/JavaScript", text: "External guide" },
  { href: mdn + "/JavaScript", text: "JavaScript" },
  { href: mdn + "/CSS", text: "CSS" }
];

function fixture(t, fetchPage = url => url === arxiv ? articles : "<main>Web</main>") {
  // Give each case a fresh module-local cache. Never touch a persistent site pool.
  delete require.cache[directory];
  const unexpected = [];
  for (const [obj, key] of [[globalThis, "fetch"], [require("node:https"), "get"],
    [require("node:net").Socket.prototype, "connect"], [require("node:dns"), "lookup"]]) {
    t.mock.method(obj, key, () => { unexpected.push(key); throw Error("offline test"); });
  }
  t.after(() => assert.deepEqual(unexpected, []));
  const { directoryResults } = require(directory);
  const requests = [];
  const services = {
    async politeFetchText(url, attempt, options) {
      requests.push({ url, attempt, options });
      return fetchPage(url, options);
    },
    analyzeDiscoveryHtml(html, url) {
      return { links: url === mdn && html.includes("Web") ? mdnLinks.map(link => ({ ...link })) : [] };
    },
    // Both external and directory URLs pass this service. The directory itself
    // must still enforce its stronger same-origin restriction.
    isDiscoveryUrl(href) { return typeof href === "string" && href.startsWith("https://"); }
  };
  function run(anchors, excludeHosts = [], signal = new AbortController().signal) {
    return directoryResults({ anchors, excludeHosts, signal }, services);
  }
  return { requests, run };
}

function verifyFetch(requests, expected) {
  assert.deepEqual(requests.map(r => r.url), [expected]);
  const { attempt, options } = requests[0];
  assert.equal(attempt, 0);
  assert.equal(options.requireRobots, true);
  assert.ok(options.signal instanceof AbortSignal);
  assert.equal(typeof options.allowRedirect, "function");
  for (const target of ["https://external.example/list", expected.replace("https:", "http:"),
    expected.replace(".org/", ".org.external.example/")]) {
    assert.equal(Boolean(options.allowRedirect(target)), false, target);
  }
}

test("only the exact public topics can initiate a request", async t => {
  const { requests, run } = fixture(t);
  for (const anchors of [[], ["公司内部项目"], ["学术论文"], ["编程开发", "私密文档"],
    [...literature, "附加私密信息"], ["https://external.example/"], ["学术论文", "引文检索2025"]]) {
    assert.deepEqual(await run(anchors), []);
  }
  assert.deepEqual(await run(literature, ["arxiv.org"]), []);
  assert.deepEqual(await run(programming, ["developer.mozilla.org"]), []);
  assert.deepEqual(await run(programming, ["mozilla.org"]), []);
  assert.equal(requests.length, 0);
});

test("arXiv pairs abstract links with titles and returns at most three papers", async t => {
  const { requests, run } = fixture(t);
  const rows = await run(literature);
  verifyFetch(requests, arxiv);
  assert.equal(rows.length, 3);
  assert.equal(rows[0].href, "https://arxiv.org/abs/2512.00001");
  assert.equal(rows[0].title, "Example article A");
  assert.equal(new Set(rows.map(row => row.href)).size, 3);
  for (const row of rows) {
    assert.match(row.href, /^https:\/\/arxiv\.org\/abs\/2512\.0000[1-4]$/);
    assert.ok(row.title && typeof row.blurb === "string");
    assert.doesNotMatch(row.title, /Title:|<[^>]+>/i);
  }
});

test("MDN uses analyzed links and omits external pages", async t => {
  const { requests, run } = fixture(t);
  const rows = await run(programming);
  verifyFetch(requests, mdn);
  assert.ok(rows.some(row => row.href === mdn + "/JavaScript" && row.title === "JavaScript"));
  assert.ok(rows.length <= 3 && rows.every(row => new URL(row.href).origin === new URL(mdn).origin));
});

test("cached responses respect exclusions and cancellation, then expire after five minutes", async t => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const { requests, run } = fixture(t);
  const rows = await run(literature);
  assert.ok(rows.length > 0);
  now += 299_000;
  assert.deepEqual(await run([...literature]), rows);
  assert.deepEqual(await run(literature, ["arxiv.org"]), []);
  assert.deepEqual(await run(literature, [], AbortSignal.abort()), []);
  assert.equal(requests.length, 1);
  now += 2_000;
  assert.deepEqual(await run(literature), rows);
  assert.deepEqual(requests.map(r => r.url), [arxiv, arxiv]);
});

test("an aborted request cannot publish or cache a late response", { timeout: 3000 }, async t => {
  let start, finish;
  const started = new Promise(resolve => { start = resolve; });
  const pending = new Promise(resolve => { finish = resolve; });
  const { requests, run } = fixture(t, (_url, options) => {
    start(options.signal);
    return pending;
  });
  assert.deepEqual(await run(literature, [], AbortSignal.abort()), []);
  assert.equal(requests.length, 0);
  const controller = new AbortController();
  const result = run(literature, [], controller.signal);
  const transport = await started;
  controller.abort();
  finish(articles);
  assert.deepEqual(await result, []);
  assert.equal(transport.aborted, true);
  assert.ok((await run(literature)).length > 0);
  assert.equal(requests.length, 2);
});
