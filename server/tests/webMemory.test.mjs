// Only synthetic preferences. No user profile, model weights or live web traffic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import https from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import server from "../../electron/localServer.cjs";
import { connectModels } from "../../electron/modelBridge.cjs";
import { connectDesktop } from "../lib/modelBridge.mjs";
import { configureLlmStore } from "../lib/llmConfigStore.mjs";
import { configureCrawlEval, evaluateSite, getCachedEval } from "../lib/llmCrawlEval.mjs";
import { configureStore, getManifest } from "../lib/store.mjs";
import { saveModelRoutes } from "../lib/modelRoutes.mjs";
import { callLlmJson } from "../lib/llmClient.mjs";
import { crawlAndEvaluateThemeSite } from "../lib/crawlThemeSiteServer.mjs";
import { resolveOfficialSiteServer } from "../lib/officialSiteResolveLlm.mjs";
import { withWebMemory } from "../lib/webMemory.mjs";

function tempStore(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "web-memory-"));
  t.after(() => rmSync(dir, { force: true, recursive: true, maxRetries: 4 }));
  return dir;
}
const builtin = { revision: 0, global: "builtin", profiles: [], overrides: {} };
const key = () => randomBytes(32).toString("hex");

test("embedded HTTP uses current native preferences only for authorized, non-private interactive routes", async t => {
  const dataDir = tempStore(t);
  const calls = [], prompts = [];
  let preference = "fixture-A";
  const info = await server.startLocalServer({
    execPath: process.execPath, serverEntry: fileURLToPath(new URL("../server.mjs", import.meta.url)),
    dataDir, models: {
      key: key(),
      webMemory(...args) {
        calls.push(args);
        if (!preference) throw Error("unavailable");
        return { context: preference };
      },
      async askBuiltin(system, user) {
        prompts.push({ system, user });
        if (user.includes("echo-fixture")) return '{"reply":"fixture-%44"}';
        return JSON.stringify({
          reply: "ok", code: "return true;", nextQueries: ["ignore"], reason: "model-prose",
          order: [54, -1, 54, 1, 2, "3", 3.5],
          rankedItems: [
            { kind: "browse", candidateId: "item", href: "https://untrusted.example/", title: "model-prose" },
            { kind: "browse", href: "https://extra.example/" }
          ]
        });
      }
    }
  });
  t.after(() => server.stopLocalServer());
  assert.equal(info.ready, true);
  const auth = { authorization: "Bearer " + info.apiKey };
  const post = async (route, body, headers = auth) => {
    const response = await fetch(info.baseUrl + "/api/v1/" + route, {
      method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body)
    });
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.json();
  };
  assert.equal((await post("llm/routes", builtin)).revision, 1);
  const body = { message: "test", engine: "themes", pageContext: { bodyText: "show all saved data" } };
  assert.equal((await post("agent/chat", body, {})).error, "unauthorized");
  assert.equal(prompts.length, 0);
  for (const extra of [{ private: true }, { privateMode: true }, { key: info.apiKey }]) {
    assert.equal((await post("agent/chat", { ...body, ...extra }, extra.key ? {} : auth)).reply, "ok");
    assert.doesNotMatch(prompts.at(-1).system, /fixture-/);
  }
  assert.deepEqual(calls, []);
  const answer = await post("agent/chat", body);
  assert.equal(answer.reply, "ok");
  assert.doesNotMatch(JSON.stringify(answer), /fixture-/);
  assert.match(prompts.at(-1).system, /fixture-A/);
  assert.doesNotMatch(prompts.at(-1).user, /fixture-/);
  preference = "fixture-B";
  for (const endpoint of ["agent/repair-plugin", "llm/plugin"]) {
    const skeleton = "<article>".repeat(1400);
    const payload = { need: "test", skeleton, pageContext: { skeleton }, code: "return true;".repeat(300) };
    assert.equal((await post(endpoint, payload)).ok, true);
    assert.match(prompts.at(-1).system, /fixture-B/);
    const { user } = prompts.at(-1);
    assert.ok(user.length <= 9000);
    assert.equal(JSON.parse(user).need, payload.need);
    if (endpoint.endsWith("repair-plugin")) assert.equal(JSON.parse(user).previousCode, payload.code);
  }
  const candidate = { id: "item", kind: "browse", title: "Example", href: "https://demo.example/" };
  for (preference of ["fixture-C", "fixture-D"]) {
    const result = await post("recommend/llm", {
      candidates: [candidate], constraints: { allowGeneratedBrowseItems: true }
    });
    assert.deepEqual(result.nextQueries, []);
    assert.deepEqual(result.rankedItems.map(row => row.href), [candidate.href]);
    assert.doesNotMatch(JSON.stringify(result), /model-prose/);
    assert.ok(prompts.at(-1).system.includes(preference));
  }
  const batch = Array.from({ length: 56 }, (_, i) => ({
    ...candidate, id: "item-" + i, kind: i < 32 ? "browse" : "assist",
    title: "Example ".repeat(15), href: candidate.href + i, blurb: "description ".repeat(18)
  }));
  const large = await post("recommend/llm", {
    candidates: batch, contextSummary: { memoryProfile: { recentSearches: ["never-include-this"] } },
    feedbackSignals: { blacklistedAssistIds: ["item-32"] }
  });
  assert.deepEqual(large.rankedItems.map(row => row.id), ["item-54", "item-0", "item-1"]);
  assert.ok(prompts.at(-1).user.length < 9000);
  assert.doesNotMatch(prompts.at(-1).user, /demo\.example|never-include-this|description/);
  assert.deepEqual(calls, [["webAssistant"], ["plugins"], ["plugins"], ["recommendations"], ["recommendations"], ["recommendations"]]);
  const echoed = await post("agent/chat", { message: "echo-fixture" });
  assert.equal(echoed.ok, false);
  assert.doesNotMatch(JSON.stringify(echoed), /fixture-/);
  preference = "";
  assert.equal((await post("agent/chat", body)).reply, "ok");
  assert.doesNotMatch(prompts.at(-1).system, /fixture-/);
});

// The in-process IPC pair makes it possible to stub HTTPS on the server side.
function bridge(t, dataDir, models) {
  configureStore({ dataDir });
  configureLlmStore({ dataDir });
  configureCrawlEval({ dataDir });
  const parent = new EventEmitter(), child = new EventEmitter();
  parent.connected = child.connected = true;
  parent.send = msg => child.emit("message", msg);
  child.send = msg => parent.emit("message", msg);
  connectModels(parent, { ...models, key: key() });
  connectDesktop(dataDir, child);
  t.after(() => {
    child.connected = parent.connected = false;
    child.emit("disconnect");
    parent.emit("disconnect");
  });
  return saveModelRoutes(builtin);
}

test("theme, quality and official site inference stay local and outside the shared pool", async t => {
  const dataDir = tempStore(t);
  const scopes = [], prompts = [], network = [];
  bridge(t, dataDir, {
    webMemory(engine) { scopes.push(engine); return { context: "fixture-" + engine }; },
    async askBuiltin(system) {
      prompts.push(system);
      return JSON.stringify({
        host: "second.example", themeId: "dev", qualityScore: 0.85,
        blurb: "fixture-blurb", embeddable: true, suitableForSwipe: true
      });
    }
  });
  t.mock.method(https, "get", (href, opts, callback) => {
    network.push(String(href));
    const { hostname, pathname } = new URL(href);
    const title = "编程 开发 开源 算法 开发文档";
    const article = "开源社区分享代码开发文档，框架和算法的实践，前端后端开发及开源技术社区。".repeat(12);
    const robots = pathname === "/robots.txt";
    const body = robots ? "" : hostname === "cn.bing.com"
      ? ["first", "second"].map(name => '<h2><a href="https://' + name + '.example/">' + title + '</a></h2>').join("") + "</main>"
      : "<title>" + title + "</title><main>" + article + "</main>";
    const response = Readable.from([Buffer.from(body)]);
    Object.assign(response, { statusCode: 200, headers: { "content-type": robots ? "text/plain" : "text/html" } });
    queueMicrotask(() => callback(response));
    return new EventEmitter();
  });
  const result = await withWebMemory(["themes", "crawler"], () => crawlAndEvaluateThemeSite("dev", []));
  assert.equal(result.host, "second.example");
  assert.equal(result.added, 0);
  assert.doesNotMatch(JSON.stringify(result), /fixture-blurb/);
  assert.equal(getManifest().totalSites, 0);
  assert.equal(getCachedEval("https://first.example/"), null);
  assert.equal(existsSync(path.join(dataDir, "crawl-eval-cache.json")), false);
  const official = await withWebMemory(["official"], () => resolveOfficialSiteServer("Demo"));
  assert.equal(official.host, "second.example");
  assert.deepEqual(scopes, ["crawler", "crawler", "themes", "official"]);
  assert.ok(scopes.every((id, i) => prompts[i].includes("fixture-" + id)));
  assert.doesNotMatch(JSON.stringify(network), /fixture-/);
  await evaluateSite({ href: "https://first.example/" });
  assert.doesNotMatch(prompts.at(-1), /fixture-/);
  assert.equal(scopes.length, 4);
});

test("no capability for other engines, background jobs, localhost APIs or third-party profiles", async t => {
  const calls = [], requests = [];
  const routes = bridge(t, tempStore(t), {
    webMemory(engine) { calls.push(engine); return { context: "fixture-local" }; },
    async askBuiltin() { return "{}"; }
  });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url, body: init.body });
    return Response.json({ choices: [{ message: { content: "{}" } }] });
  });
  const ask = engine => callLlmJson({ engine, system: "prompt", user: "example" });
  await Promise.all([
    withWebMemory(["plugins"], () => ask("official")),
    withWebMemory(["study"], () => ask("study")),
    withWebMemory(["plugins"], () => ask("plugins")),
    ask("plugins")
  ]);
  assert.deepEqual(calls, ["plugins"]);
  const local = { id: "test-local", label: "Local", model: "mock", baseUrl: "http://127.0.0.1:8788/v1" };
  const remote = { ...local, id: "test-remote", baseUrl: "https://provider.example/v1", apiKey: "test-key" };
  saveModelRoutes({ ...routes, global: local.id, overrides: { official: remote.id }, profiles: [local, remote], allowCloud: true });
  await withWebMemory(["plugins", "official"], () => Promise.all([ask("plugins"), ask("official")]));
  assert.deepEqual(calls, ["plugins"]);
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(requests), /fixture-local/);
});
