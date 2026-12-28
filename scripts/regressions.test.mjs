import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import https from "node:https";
import { Readable } from "node:stream";
import { mkdtempSync, readFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));

test("disabled crawl sessions send no requests or feedback and cancel active requests", async (t) => {
  const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  t.after(() => vite.close());
  const load = (name) => vite.ssrLoadModule("/src/lib/" + name + ".ts");
  const policy = await load("crawlClientPolicy");
  const { setServerConfig } = await load("serverConfig");
  await setServerConfig({ serverMode: "remote", remoteBaseUrl: "http://127.0.0.1:1" });
  const { recommendThemeSite } = await load("themeSiteRecommend");
  const { requestRealtimeCrawl } = await load("browsePoolService");
  const { reactToSignal, defaultRealtimeCrawlerPrefs } = await load("realtimeCrawler");
  let writes = 0;
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => writes++ } });
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { playmateDesktop: { isDesktop: true } }
  });
  t.after(() => {
    if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage);
    else delete globalThis.localStorage;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else delete globalThis.window;
  });
  const fetchMock = t.mock.method(globalThis, "fetch", (_url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  }));
  reactToSignal("learn", "like", defaultRealtimeCrawlerPrefs());
  assert.equal(writes, 0);
  assert.equal(await requestRealtimeCrawl(), null);
  assert.equal(await recommendThemeSite("learn", []), null);
  assert.equal(fetchMock.mock.callCount(), 0);
  policy.setRealtimeCrawlerClientEnabled(true);
  const first = requestRealtimeCrawl();
  const second = recommendThemeSite("learn", []);
  assert.equal(fetchMock.mock.callCount(), 2);
  policy.setRealtimeCrawlerClientEnabled(false);
  assert.deepEqual(await Promise.all([first, second]), [null, null]);
  policy.setRealtimeCrawlerClientEnabled(true);
  assert.equal(policy.realtimeCrawlSignal().aborted, false);
  policy.setRealtimeCrawlerClientEnabled(false);
});

test("pool and plugin HTTP routes honor server policy and validate model output", { timeout: 15000 }, async (t) => {
  let requests = 0;
  let user;
  let code = "\x60\x60\x60javascript\nreturn 'done';\n\x60\x60\x60";
  const model = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    user = JSON.parse(JSON.parse(Buffer.concat(chunks)).messages[1].content);
    requests++;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ code }) } }] }));
  });
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  t.after(() => model.close());
  const child = spawn(process.execPath, [path.join(root, "server/server.mjs")], {
    env: {
      ...process.env, PORT: "0", BROWSE_BIND_HOST: "127.0.0.1", BROWSE_API_KEY: "local-test",
      BROWSE_DATA_DIR: mkdtempSync(path.join(os.tmpdir(), "dongni-test-")),
      BROWSE_REALTIME_CRAWL: "0", BROWSE_CRAWL_ON_START: "0", BROWSE_DAILY_CRAWL: "0",
      OPENAI_COMPAT_API_KEY: "synthetic", OPENAI_COMPAT_BASE_URL: "http://127.0.0.1:" + model.address().port
    }, windowsHide: true, stdio: ["ignore", "pipe", "inherit"]
  });
  t.after(() => child.kill());
  let output = "";
  let base;
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    output += chunk;
    const match = /listening on :(\d+)/.exec(output);
    if (match) { base = "http://127.0.0.1:" + match[1]; break; }
  }
  assert.ok(base, "server started");
  const post = async (route, body, auth = true) => fetch(base + "/api/v1/" + route, {
    method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: "Bearer local-test" } : {}) },
    body: JSON.stringify(body)
  });
  assert.deepEqual((await (await fetch(base + "/api/v1/browse/sites")).json()).sites, []);
  assert.equal((await (await post("browse/realtime-crawl", {})).json()).reason, "realtime_disabled");
  assert.equal((await (await post("llm/theme-site", { theme: "learn" })).json()).reason, "realtime_disabled");
  assert.equal((await post("browse/assist-discover", {}, false)).status, 401);
  assert.equal(requests, 0);
  const plug = { need: "test", skeleton: "<main></main>" };
  assert.equal((await (await post("llm/plugin", plug)).json()).code, "return 'done';");
  assert.equal(user.bodyText, undefined);
  assert.equal((await (await post("llm/plugin", { ...plug, bodyText: "x".repeat(2500) })).json()).ok, true);
  assert.equal(user.bodyText.length, 2000);
  code = "return (";
  assert.equal((await (await post("llm/plugin", plug)).json()).error, "invalid_javascript");
});

test("a theme swap only pools verified pages and counts new hosts once", async (t) => {
  const { configureStore, getManifest } = await import("../server/lib/store.mjs");
  const { configureLlmStore, setLlmConfig } = await import("../server/lib/llmConfigStore.mjs");
  const { configureCrawlEval } = await import("../server/lib/llmCrawlEval.mjs");
  const { crawlAndEvaluateThemeSite } = await import("../server/lib/crawlThemeSiteServer.mjs");
  const { checkRobotsForUrl, clearRobotsCache } = await import("../server/lib/robots.mjs");
  const dataDir = mkdtempSync(path.join(os.tmpdir(), "dongni-quality-"));
  configureStore({ dataDir });
  configureLlmStore({ dataDir });
  configureCrawlEval({ dataDir });
  setLlmConfig({ baseUrl: "http://127.0.0.1:1", apiKey: "fixture", qualityMin: 0.6, crawlEvalEnabled: true });
  const policy = process.env.BROWSE_RESPECT_ROBOTS;
  process.env.BROWSE_RESPECT_ROBOTS = "1";
  t.after(() => {
    if (policy === undefined) delete process.env.BROWSE_RESPECT_ROBOTS;
    else process.env.BROWSE_RESPECT_ROBOTS = policy;
    clearRobotsCache();
  });
  const hosts = ["course-a.example", "course-low.example", "course-framed.example"];
  const serp = hosts.map((host) => '<h2><a href="https://' + host + '/courses">Learning courses</a></h2><p>Courses</p>').join("") + "</main>";
  const probed = [];
  t.mock.method(https, "get", (href, _opts, callback) => {
    const url = new URL(href);
    const robots = url.pathname === "/robots.txt";
    const body = robots ? "User-agent: *\nDisallow: /\nUser-agent: DongniBrowsePool\nAllow: /\nDisallow: /private/*\nAllow: /private/public$"
      : url.hostname === "cn.bing.com" ? serp : "<title>Learning courses</title><main>Course lessons.</main>";
    if (!robots) probed.push(url.hostname);
    const response = Readable.from([Buffer.from(body)]);
    response.statusCode = 200;
    response.headers = { "content-type": robots ? "text/plain" : "text/html", ...(url.hostname === hosts[2] ? { "x-frame-options": "DENY" } : {}) };
    queueMicrotask(() => callback(response));
    return new EventEmitter();
  });
  const judged = [];
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const input = JSON.parse(JSON.parse(init.body).messages[1].content);
    if (input.host) judged.push(input.host);
    const reply = input.candidates ? { host: hosts[1] } : {
      themeId: "learn", qualityScore: input.host === hosts[0] ? 0.9 : 0.1, suitableForSwipe: true, embeddable: true
    };
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(reply) } }] }));
  });
  assert.equal((await checkRobotsForUrl("https://course-a.example/private/closed")).allowed, false);
  assert.equal((await checkRobotsForUrl("https://course-a.example/private/public")).allowed, true);
  assert.equal((await checkRobotsForUrl("https://course-a.example/private/public/details")).allowed, false);
  const result = await crawlAndEvaluateThemeSite("learn", [], "");
  assert.equal(result.href, "https://course-a.example/courses");
  assert.equal(result.added, 1);
  assert.equal(getManifest().totalSites, 1);
  assert.deepEqual(judged.sort(), hosts.slice(0, 2).sort());
  assert.equal((await crawlAndEvaluateThemeSite("learn", [hosts[0]], "")).ok, false);
  assert.equal(getManifest().totalSites, 1);
  assert.ok(probed.includes(hosts[2]));
});

test("switching locales selects the matching catalog and preserves discovered sites", async (t) => {
  const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  t.after(() => vite.close());
  const { setAppLocale, browseManifestPath } = await vite.ssrLoadModule("/src/lib/appLocale.ts");
  const { browseThemeLabel } = await vite.ssrLoadModule("/src/lib/regionBundle.ts");
  const removed = [];
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: () => null, setItem: () => {}, removeItem: (key) => removed.push(key)
  } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else delete globalThis.localStorage;
  });
  setAppLocale("en-US");
  assert.equal(browseThemeLabel("music"), "Music");
  for (const locale of ["en-US", "zh-CN"]) {
    setAppLocale(locale);
    const manifest = JSON.parse(readFileSync(path.join(root, "public", browseManifestPath()), "utf8"));
    for (const batch of manifest.batches) {
      const data = JSON.parse(readFileSync(path.join(root, "public", batch.path), "utf8"));
      assert.ok(data.sites.length);
    }
  }
  assert.notEqual(browseThemeLabel("music"), "Music");
  assert.deepEqual(removed, []);
});

test("preloaded small model, layered memory, seamless LLM ranking, and frictionless browsing work together", async (t) => {
  const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  t.after(() => vite.close());
  const load = (name) => vite.ssrLoadModule("/src/lib/" + name + ".ts");

  const storage = new Map();
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    }
  });
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { playmateDesktop: { isDesktop: true } }
  });
  t.after(() => {
    if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage);
    else delete globalThis.localStorage;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else delete globalThis.window;
  });

  const smallModel = await load("localSmallModel");
  const memory = await load("agentMemory");
  const matching = await load("webFrameMatching");
  const restraint = await load("restraintPrefs");
  const memProfile = await load("llmMemoryProfile");
  const { defaultHomeBrowsePrefs } = await load("homeBrowsePrefs");
  const localSiteModel = await import("../server/lib/localSiteModel.mjs");

  smallModel.resetLocalSmallModel();
  memory.clearAgentMemory();

  // 1) Local small model: semantic theme prediction & online training
  const preds = smallModel.predictThemeWithSmallModel({
    title: "GitHub 开源编程开发文档与代码仓库",
    host: "github.com"
  });
  assert.equal(preds[0].theme, "dev");
  assert.ok(smallModel.getSmallModelStatus().ready);
  const beforeUpdates = smallModel.getSmallModelStatus().updates;
  smallModel.trainSmallModelFromFeedback({ sessionSim: 0.9, themeAff: 0.8 }, 1);
  assert.equal(smallModel.getSmallModelStatus().updates, beforeUpdates + 1);

  // 2) Agentic memory: privacyMode isolation + working/episodic/semantic consolidation
  memory.recordAgentMemoryEvent({
    kind: "like",
    theme: "dev",
    host: "secret.example",
    title: "Secret dev page",
    timeOfDay: "evening",
    scene: "win_work",
    privacyMode: true
  });
  assert.equal(memory.buildAgentMemorySnapshot().episodeCount, 0);

  memory.recordAgentMemoryEvent({
    kind: "like",
    theme: "dev",
    host: "developer.mozilla.org",
    title: "MDN Web Docs 前端开发文档",
    dwellMs: 22000,
    engaged: true,
    timeOfDay: "evening",
    scene: "win_work",
    privacyMode: false
  });
  memory.recordAgentMemoryEvent({
    kind: "dislike",
    theme: "livestream",
    host: "noisy-live.example",
    title: "嘈杂秀场直播间",
    dwellMs: 900,
    timeOfDay: "evening",
    scene: "win_work",
    privacyMode: false
  });
  const devSig = memory.computeCandidateMemorySignals({
    title: "TypeScript 开源框架开发文档",
    host: "typescriptlang.org",
    theme: "dev"
  });
  const liveSig = memory.computeCandidateMemorySignals({
    title: "热门秀场直播间",
    host: "other-live.example",
    theme: "livestream"
  });
  assert.ok(devSig.sessionSim > liveSig.sessionSim);
  assert.ok(liveSig.memoryRepel > 0);
  const profile = memProfile.buildLlmMemoryProfile({
    homeBrowsePrefs: defaultHomeBrowsePrefs(),
    scene: "win_work",
    privacyMode: false
  });
  assert.ok(profile.sessionIntent?.activeThemes.includes("dev"));
  assert.ok((profile.episodicHighlights?.length ?? 0) >= 1);

  // 3) Redirect-safe webview URL matching & seamless LLM tail-merge
  assert.equal(matching.pageLoadedMatchesTarget("https://www.bilibili.com/", "https://bilibili.com/"), true);
  assert.equal(matching.pageLoadedMatchesTarget("https://music.163.com/#/discover", "https://music.163.com/"), true);
  assert.equal(matching.pageLoadedMatchesTarget("chrome-error://chromewebdata/", "https://bilibili.com/"), false);
  assert.equal(matching.pageLoadedMatchesTarget("https://evil.example/", "https://bilibili.com/"), false);

  const sampleSlides = [0, 1, 2, 3, 4].map((i) => ({
    id: `s-${i}`,
    title: `Site ${i}`,
    blurb: `Blurb ${i}`,
    href: `https://site${i}.example/`,
    linkLabel: "Browse",
    query: `Site ${i}`,
    queryLabel: "Tech",
    source: "pool",
    theme: "dev",
    themeLabel: "编程技术"
  }));
  const merged = matching.applySeamlessLlmRanking(
    sampleSlides,
    1,
    {
      ok: true,
      requestId: "r1",
      rankedItems: [
        { id: "llm-s-4", kind: "browse", candidateId: "s-4" },
        { id: "llm-s-3", kind: "browse", candidateId: "s-3" },
        { id: "llm-s-0", kind: "browse", candidateId: "s-0" }
      ]
    },
    new Set(["s-2"])
  );
  // 0..activeIndex(1) and ready preloaded s-2 must stay locked in place; tail reordered to s-4, s-3
  assert.deepEqual(merged.map((s) => s.id), ["s-0", "s-1", "s-2", "s-4", "s-3"]);

  // A later result must preserve the actual displayed prefix, even after an earlier reordering.
  const moved = [sampleSlides[0], sampleSlides[3], sampleSlides[2], sampleSlides[1], sampleSlides[4]];
  const reranked = matching.applySeamlessLlmRanking(sampleSlides, 1, {
    ok: true, requestId: "r2", rankedItems: [{ kind: "browse", candidateId: "s-4", id: "top" }]
  }, new Set(["s-2", "s-1"]), moved);
  assert.deepEqual(reranked.map(s => s.id), moved.map(s => s.id));
  // Losing the ranking must not replace the current slide or a reserved preload.
  for (const empty of [null, { ok: true, rankedItems: [] }]) {
    const timedOut = matching.applySeamlessLlmRanking(sampleSlides, 2, empty, new Set(), moved);
    assert.deepEqual(timedOut.map(s => s.id), moved.map(s => s.id));
    const reserved = matching.applySeamlessLlmRanking(sampleSlides, 0, empty, new Set(["s-2"]), moved);
    assert.deepEqual(reserved.map(s => s.id), moved.map(s => s.id));
  }

  const { SwipePace } = await load("swipePerformance");
  const pace = new SwipePace();
  assert.equal(pace.parallelism(1, 0, true, false, 500), 1);
  assert.equal(pace.parallelism(6, 6, true, false, 500), 0);
  pace.promoted(1000);
  pace.promoted(1500);
  pace.promoted(2000);
  pace.loaded(2600);
  assert.ok(pace.parallelism(6, 1, false, false, 2100) >= 4);
  assert.ok(pace.parallelism(6, 1, false, false, 9000) < 4);
  assert.equal(pace.parallelism(2, 1, false, false, 2100), 1);

  // A slow s-1 remains eligible when s-3 opens first, even after refill or a URL replacement.
  const viewed = [sampleSlides[0], sampleSlides[3]];
  const nextOrder = matching.retainSwipePrefix(sampleSlides, viewed);
  assert.deepEqual(nextOrder.map(s => s.id), ["s-0", "s-3", "s-1", "s-2", "s-4"]);
  const replaced = { ...sampleSlides[1], href: "https://replacement.example/" };
  const appended = { ...sampleSlides[4], href: "https://last.example/", id: "s-5" };
  const reordered = matching.retainSwipePrefix([sampleSlides[4], replaced, ...viewed, appended], viewed);
  assert.deepEqual(reordered.map(s => s.id), ["s-0", "s-3", "s-4", "s-1", "s-5"]);
  assert.equal(reordered[3].href, replaced.href);
  assert.deepEqual(sampleSlides.map(s => s.id), ["s-0", "s-1", "s-2", "s-3", "s-4"]);

  // 4) Restraint friction removed: never blocks or locks
  const strictPrefs = { ...restraint.defaultRestraintPrefs(), hardness: "strict", perSessionThreshold: 5, dailyCap: 10 };
  for (let i = 0; i < 15; i++) {
    const tick = restraint.tickRestraint(strictPrefs);
    const ux = restraint.resolveRestraintUx(strictPrefs, tick);
    assert.equal(ux.blockAdvance, false);
    assert.equal(ux.showMidCard, false);
    assert.equal(ux.showSoftHint, false);
    assert.equal(ux.strictLockedUntil, 0);
  }

  // 5) Server local small model pre-screening & priority frontier scoring
  const loginWall = localSiteModel.preScreenSiteLocally({
    host: "wall.example",
    href: "https://wall.example/login",
    title: "请先登录 - Verify you are human",
    bodyText: "Cloudflare captcha",
    loadMs: 500,
    frameRestricted: false
  });
  assert.equal(loginWall.passPreScreen, false);
  const cleanSite = localSiteModel.preScreenSiteLocally({
    host: "docs.example",
    href: "https://docs.example/",
    title: "编程开发技术文档",
    bodyText: "欢迎阅读开源软件开发指南与 API 教程。",
    loadMs: 600,
    frameRestricted: false,
    hintTheme: "dev"
  });
  assert.equal(cleanSite.passPreScreen, true);
  assert.equal(cleanSite.themeId, "dev");
  const rootScore = localSiteModel.scoreDiscoveryCandidate({ href: "https://github.com/", title: "GitHub 开源代码开发" }, ["dev"]);
  const deepScore = localSiteModel.scoreDiscoveryCandidate({ href: "https://random.example/a/b/c/d?x=1&y=2&z=3", title: "random" }, ["dev"]);
  assert.ok(rootScore > deepScore);
});

test("implicit behavior engine, plugin harness, and AI assistant agent API work end-to-end", { timeout: 15000 }, async (t) => {
  const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  t.after(() => vite.close());
  const load = (name) => vite.ssrLoadModule("/src/lib/" + name + ".ts");

  const storage = new Map();
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    }
  });
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { playmateDesktop: { isDesktop: true } }
  });
  t.after(() => {
    if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage);
    else delete globalThis.localStorage;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else delete globalThis.window;
  });

  const implicit = await load("implicitBehavior");
  const harness = await load("pluginHarness");

  // 1) Only an explicit action can become a like or a block.
  const session = new implicit.ReadingSession();
  const input = { healthy: true, focused: true, activeMs: 200, scrollDepth: 0, clicks: 0, navigations: 0, revisits: 0 };
  assert.equal(session.reaction(implicit.gradeSignal(input), "news"), null);
  const fast = implicit.gradeSignal({ ...input, activeMs: 1800 });
  assert.equal(session.reaction(fast, "news"), null);
  assert.equal(session.reaction(fast, "news"), "glance");
  const article = implicit.gradeSignal({ ...input, activeMs: 22000, scrollDepth: 0.72, clicks: 3, navigations: 1 });
  assert.equal(article, "weak_pos");
  assert.equal(session.reaction(article, "news"), "linger");

  // 2) Plugin harness persistence + host/global autoApply matching
  assert.ok(harness.BUILTIN_HARNESS_PLUGINS.length >= 6);
  harness.saveHarnessPlugin({
    id: "custom-clean",
    name: "Clean",
    description: "Hide sidebar",
    scope: "host",
    hostPattern: "news.example",
    autoApply: true,
    code: "return 'ok';",
    createdAt: Date.now()
  });
  assert.equal(harness.getAutoApplyPluginsForHost("www.news.example").length, 1);
  assert.equal(harness.getAutoApplyPluginsForHost("other.example").length, 0);
  assert.ok(harness.wrapHarnessApplyCode("custom-clean", "return 'ok';").includes("data-dongbean-plugin"));

  // 3) Live server /api/v1/agent/chat & /api/v1/agent/repair-plugin with synthetic LLM
  let turn = 0;
  const model = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    turn += 1;
    res.setHeader("Content-Type", "application/json");
    if (turn === 1) {
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  reply: "已为你总结并清理页面干扰。",
                  actions: [
                    {
                      type: "transform_page",
                      name: "去侧栏",
                      description: "隐藏侧栏",
                      scope: "page",
                      code: "```js\ndocument.body.dataset.cleaned='1'; return '已清理';\n```"
                    },
                    {
                      type: "find_sites",
                      query: "前端开发",
                      theme: "dev",
                      sites: [{ title: "MDN", href: "https://developer.mozilla.org/", blurb: "权威文档" }]
                    }
                  ]
                })
              }
            }
          ]
        })
      );
      return;
    }
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                code: "document.body.style.background='#111'; return '已修复生效';",
                note: "改用根样式"
              })
            }
          }
        ]
      })
    );
  });
  model.listen(0, "127.0.0.1");
  await once(model, "listening");
  t.after(() => model.close());

  const child = spawn(process.execPath, [path.join(root, "server/server.mjs")], {
    env: {
      ...process.env,
      PORT: "0",
      BROWSE_BIND_HOST: "127.0.0.1",
      BROWSE_API_KEY: "agent-test",
      BROWSE_DATA_DIR: mkdtempSync(path.join(os.tmpdir(), "dongni-agent-")),
      BROWSE_REALTIME_CRAWL: "0",
      BROWSE_CRAWL_ON_START: "0",
      BROWSE_DAILY_CRAWL: "0",
      OPENAI_COMPAT_API_KEY: "synthetic",
      OPENAI_COMPAT_BASE_URL: "http://127.0.0.1:" + model.address().port
    },
    windowsHide: true,
    stdio: ["ignore", "pipe", "inherit"]
  });
  t.after(() => child.kill());

  let output = "";
  let base;
  for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
    output += chunk;
    const match = /listening on :(\d+)/.exec(output);
    if (match) {
      base = "http://127.0.0.1:" + match[1];
      break;
    }
  }
  assert.ok(base, "agent test server started");

  const chatRes = await (
    await fetch(base + "/api/v1/agent/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer agent-test" },
      body: JSON.stringify({
        message: "帮我总结并清理侧栏，再推荐前端站",
        pageContext: { url: "https://example.com/", title: "Example", bodyText: "Hello" }
      })
    })
  ).json();
  assert.equal(chatRes.ok, true);
  assert.equal(chatRes.actions.length, 2);
  assert.equal(chatRes.actions[0].type, "transform_page");
  assert.equal(chatRes.actions[0].code, "document.body.dataset.cleaned='1'; return '已清理';");

  const repairRes = await (
    await fetch(base + "/api/v1/agent/repair-plugin", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer agent-test" },
      body: JSON.stringify({
        need: "改成深色",
        code: "bad()",
        error: "bad is not defined",
        pageContext: { url: "https://example.com/", title: "Example", skeleton: "<body></body>" }
      })
    })
  ).json();
  assert.equal(repairRes.ok, true);
  assert.ok(repairRes.code.includes("background='#111'"));
});

test("assistant prefs, cross-session freshness rotation, and mode-aware agent prompts work cleanly", async (t) => {
  const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  t.after(() => vite.close());
  const store = new Map();
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    }
  });
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { playmateDesktop: { isDesktop: true } }
  });
  t.after(() => {
    if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage);
    else delete globalThis.localStorage;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else delete globalThis.window;
  });

  const { loadAssistantPrefs, saveAssistantPrefs, getAssistantModeMeta } = await vite.ssrLoadModule("/src/lib/assistantPrefs.ts");
  assert.equal(loadAssistantPrefs().mode, "auto");
  saveAssistantPrefs({ mode: "creator", autoApplyPlugins: false, customStyle: "简洁极客风", version: 1 });
  const reloaded = loadAssistantPrefs();
  assert.equal(reloaded.mode, "creator");
  assert.equal(reloaded.autoApplyPlugins, false);
  assert.equal(reloaded.customStyle, "简洁极客风");
  assert.equal(getAssistantModeMeta("creator").shortLabel, "改造");

  const pool = await vite.ssrLoadModule("/src/lib/homeBrowseSitePool.ts");
  const { buildHomeBrowseSlides } = await vite.ssrLoadModule("/src/lib/homeBrowseFeed.ts");
  const { defaultHomeBrowsePrefs } = await vite.ssrLoadModule("/src/lib/homeBrowsePrefs.ts");
  pool.clearRecentShownHosts();
  const firstRun = buildHomeBrowseSlides(1001, defaultHomeBrowsePrefs(), { mode: "normal" });
  assert.ok(firstRun.length >= 4);
  for (const s of firstRun) pool.markBrowseHostShown(s.href);
  const firstHosts = new Set(firstRun.map((s) => pool.hostKeyFromHref(s.href)));
  const secondRun = buildHomeBrowseSlides(1002, defaultHomeBrowsePrefs(), { mode: "normal" });
  const overlap = secondRun.filter((s) => firstHosts.has(pool.hostKeyFromHref(s.href))).length;
  assert.ok(overlap < firstRun.length, "second launch should rotate fresh hosts instead of repeating all opening sites");
  pool.clearRecentShownHosts();
});

test("browse history persistence, favorites/frequent dock ranking, and rapid-swipe feed buffer work", async (t) => {
  const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  t.after(() => vite.close());
  const store = new Map();
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    }
  });
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { playmateDesktop: { isDesktop: true } }
  });
  t.after(() => {
    if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage);
    else delete globalThis.localStorage;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else delete globalThis.window;
  });

  const feed = await vite.ssrLoadModule("/src/lib/homeBrowseFeed.ts");
  assert.ok(feed.HOME_BROWSE_INITIAL_COUNT >= 16, "initial buffer must be large enough for rapid downward swiping");

  const hist = await vite.ssrLoadModule("/src/lib/browseHistory.ts");
  const { defaultHomeBrowsePrefs } = await vite.ssrLoadModule("/src/lib/homeBrowsePrefs.ts");
  hist.clearBrowseHistory();
  hist.recordBrowseHistoryVisit({ title: "DeepSeek", href: "https://chat.deepseek.com/", themeLabel: "AI" });
  hist.recordBrowseHistoryVisit({ title: "GitHub Explore", href: "https://github.com/explore", themeLabel: "编程" });
  const list = hist.loadBrowseHistory();
  assert.equal(list.length, 2);
  assert.equal(list[0].host, "github.com");

  const dock = hist.buildDockFavoriteAndFrequentSites(
    {
      version: 1,
      items: [{ kind: "favorite", host: "sspai.com", theme: "tech", href: "https://sspai.com/", title: "少数派", addedAt: Date.now() }]
    },
    list,
    defaultHomeBrowsePrefs(),
    8
  );
  assert.equal(dock.length, 1, "dock should strictly show only bookmarked favorite sites");
  assert.equal(dock[0].host, "sspai.com", "bookmarked favorite should appear in bottom dock");
  assert.equal(dock[0].kind, "favorite");
  hist.clearBrowseHistory();

  const net = await vite.ssrLoadModule("/src/lib/networkStatus.ts");
  assert.equal(net.isErrorPageContent("403 Forbidden", "403 Forbidden", 13), true);
  assert.equal(net.isErrorPageContent("", "403 Forbidden\nnginx", 19), true);
  assert.equal(net.isErrorPageContent("关于 HTTP 状态码", "这是一篇很长的技术文章".repeat(40) + " 403 Forbidden", 500), false);

  const app = await vite.ssrLoadModule("/src/lib/appearancePrefs.ts");
  assert.equal(app.loadAppearancePrefs().theme, "obsidian");
  app.saveAppearancePrefs({ theme: "porcelain", accent: "blue", frameStyle: "card", density: "compact", fontScale: "lg", version: 1 });
  const savedApp = app.loadAppearancePrefs();
  assert.equal(savedApp.theme, "porcelain");
  assert.equal(savedApp.accent, "blue");
  assert.equal(savedApp.frameStyle, "card");
  assert.equal(savedApp.density, "compact");
  assert.equal(savedApp.fontScale, "lg");

  const threads = await vite.ssrLoadModule("/src/lib/assistantThreads.ts");
  const t1 = threads.createNewAssistantThread({ title: "GitHub", href: "https://github.com/" });
  t1.messages.push(
    { id: "u1", role: "user", content: "为什么网页打开很慢怎么解决", createdAt: 100 },
    { id: "a1", role: "assistant", content: "关闭后台节点节流即可显著提速。", createdAt: 101 }
  );
  t1.updatedAt = 200;
  const t2 = threads.createNewAssistantThread({ title: "Bilibili", href: "https://bilibili.com/" });
  t2.messages.push(
    { id: "u2", role: "user", content: "帮我改成深色护眼主题", createdAt: 300 },
    { id: "err2", role: "assistant", isError: true, content: "timeout", createdAt: 301 },
    { id: "a2", role: "assistant", content: "已为你切换暗黑护眼模式。", createdAt: 302 }
  );
  t2.updatedAt = 400;
  let savedThreads = threads.upsertAssistantThread([], t1);
  savedThreads = threads.upsertAssistantThread(savedThreads, t2);
  assert.equal(savedThreads.length, 2);
  const compact = threads.buildCompactLlmHistory(t2.messages);
  assert.deepEqual(
    compact.map((x) => x.content),
    ["帮我改成深色护眼主题", "已为你切换暗黑护眼模式。"],
    "welcome and error turns must be excluded from model context"
  );
  const hits = threads.searchAssistantThreads(savedThreads, "提速");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].thread.id, t1.id);
  assert.equal(hits[0].matchedMessageId, "a1");

  // Quality gate: blank / 404 nginx / login-wall / meaningless pages must be rejected while real/canvas apps pass
  assert.equal(net.isLowValueOrGatePage("https://example.com/x", "404 Not Found", "404 Not Found nginx", 19, { hasMedia: false }), true);
  assert.equal(net.isLowValueOrGatePage("https://example.com/x", "", "404 Not Found nginx", 19, { hasMedia: false }), true);
  assert.equal(net.isLowValueOrGatePage("https://example.com/login", "登录", "请先登录查看内容", 20, { hasMedia: false }), true);
  assert.equal(net.isLowValueOrGatePage("https://example.com/", "Loading", "", 0, { hasMedia: false }), true);
  assert.equal(net.isLowValueOrGatePage("https://slowroads.io/", "Slow Roads", "Play", 4, { hasMedia: true }), false);
  assert.equal(net.isLowValueOrGatePage("https://sspai.com/", "少数派", "一篇深度效率指南".repeat(20), 200, { hasMedia: true }), false);

  // Endless non-exhausting & zero-duplicate pool guarantees
  const feedMod = await vite.ssrLoadModule("/src/lib/homeBrowseFeed.ts");
  const allSlides = feedMod.buildHomeBrowseSlides(77, defaultHomeBrowsePrefs(), { mode: "normal" });
  const hosts = allSlides.map((s) => feedMod.slideHostKey(s));
  assert.equal(new Set(hosts).size, hosts.length, "initial feed must never contain duplicate hosts");
  const appended = await feedMod.appendMoreHomeBrowseSlidesAsync(allSlides, 1, defaultHomeBrowsePrefs(), {
    mode: "normal",
    seenHosts: new Set(hosts),
    seenHrefs: new Set(allSlides.map((s) => s.href))
  });
  assert.equal(appended.exhausted, false, "feed must never exhaust");
  assert.ok(appended.slides.length >= 10, "append batch must stay rich");
  for (const s of appended.slides) {
    assert.ok(!hosts.includes(feedMod.slideHostKey(s)), "appended batch must not repeat already shown hosts");
  }
});

test("9. Assistant LLM client: base URL normalization, 402 error formatting, and plain-text fallback", async (t) => {
  const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  t.after(() => vite.close());
  const { normalizeChatBaseUrl, callLlmJson } = await import("../server/lib/llmClient.mjs");
  const agentMod = await vite.ssrLoadModule("/src/lib/assistantAgent.ts");

  assert.equal(normalizeChatBaseUrl("https://api.deepseek.com/v1/"), "https://api.deepseek.com/v1");
  assert.equal(
    normalizeChatBaseUrl("https://api.deepseek.com/v1/chat/completions"),
    "https://api.deepseek.com/v1"
  );
  assert.match(agentMod.formatAssistantLlmError("llm_http_402: Insufficient Balance"), /余额不足/);
  assert.match(agentMod.formatAssistantLlmError("llm_http_401: Invalid API key"), /API Key 无效/);

  // Mock fetch to verify plain-text fallback & error detail preservation without real network
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: { message: "Insufficient Balance" } }), {
        status: 402,
        headers: { "Content-Type": "application/json" }
      });
    const r402 = await callLlmJson({
      system: "sys",
      user: "hi",
      override: { baseUrl: "https://mock.local/v1/chat/completions", apiKey: "sk-test", model: "deepseek-chat" }
    });
    assert.equal(r402.ok, false);
    assert.match(r402.error, /llm_http_402: Insufficient Balance/);

    globalThis.fetch = async () =>
      new Response(
        JSON.stringify({ choices: [{ message: { content: "这是普通中文回答，不是 JSON。" } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    const rText = await callLlmJson({
      system: "sys",
      user: "hi",
      allowPlainTextFallback: true,
      override: { baseUrl: "https://mock.local/v1", apiKey: "sk-test", model: "deepseek-chat" }
    });
    assert.equal(rText.ok, true);
    assert.equal(rText.fallbackText, true);
    assert.equal(rText.rawContent, "这是普通中文回答，不是 JSON。");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("10. Strict zero-repeat across sessions, tag-affinity focus, disliked theme exclusion, and fresh-topic mix", async (t) => {
  const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  t.after(() => vite.close());
  const store = new Map();
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    }
  });
  const oldWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { playmateDesktop: { isDesktop: true } }
  });
  t.after(() => {
    if (oldStorage) Object.defineProperty(globalThis, "localStorage", oldStorage);
    else delete globalThis.localStorage;
    if (oldWindow) Object.defineProperty(globalThis, "window", oldWindow);
    else delete globalThis.window;
  });

  const poolMod = await vite.ssrLoadModule("/src/lib/homeBrowseSitePool.ts");
  const feedMod = await vite.ssrLoadModule("/src/lib/homeBrowseFeed.ts");
  const { defaultHomeBrowsePrefs } = await vite.ssrLoadModule("/src/lib/homeBrowsePrefs.ts");

  const prefs = defaultHomeBrowsePrefs();
  prefs.themeAffinity = {
    ...prefs.themeAffinity,
    dev: 0.9,
    ai: 0.82,
    finance: 0.12
  };
  const blockedThemes = new Set(["shop"]);

  // Session 1: build initial feed
  const batch1 = feedMod.buildHomeBrowseSlides(101, prefs, { blockedThemes });
  assert.ok(batch1.length >= 8);
  const themes1 = batch1.map((s) => feedMod.slideTheme(s));
  assert.equal(themes1.includes("shop"), false, "blocked theme must never appear");
  assert.equal(themes1.includes("finance"), false, "disliked theme (aff < 0.28) must never appear");
  const top12Themes = themes1.slice(0, 12);
  const favCountTop12 = top12Themes.filter((x) => x === "dev" || x === "ai").length;
  const freshCount1 = themes1.filter((x) => x !== "dev" && x !== "ai").length;
  assert.ok(favCountTop12 >= 6, `favorite tags should dominate initial swipe window (got ${favCountTop12}/12)`);
  assert.ok(freshCount1 >= 1, "fresh non-disliked topics should be injected for novelty");

  // Record every site from Session 1 as shown/recommended
  const hosts1 = new Set();
  for (const s of batch1) {
    const h = feedMod.slideHostKey(s);
    hosts1.add(h);
    poolMod.markBrowseHostShown(s.href);
  }

  // Session 2 (restart): rebuild feed — MUST NOT repeat ANY host from Session 1!
  const batch2 = feedMod.buildHomeBrowseSlides(202, prefs, { blockedThemes });
  assert.ok(batch2.length >= 8);
  for (const s of batch2) {
    const h = feedMod.slideHostKey(s);
    assert.equal(hosts1.has(h), false, `host ${h} from Session 1 must not repeat in Session 2`);
  }
});
