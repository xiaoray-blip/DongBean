// All provider traffic is intercepted. Each test uses an empty temporary store.
import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { configureLlmStore } from "../lib/llmConfigStore.mjs";
import { configureModelRoutes, getModelRoutes, saveModelRoutes } from "../lib/modelRoutes.mjs";
import { callLlmJson, callModelText, registerBuiltin } from "../lib/llmClient.mjs";
import { runAgentChat, runPluginRepair } from "../lib/llmAgent.mjs";
import { runLlmRecommend } from "../lib/llmRecommend.mjs";
import { configureCrawlEval, evaluateSite } from "../lib/llmCrawlEval.mjs";
import { recommendThemeSiteServer } from "../lib/llmThemeRecommend.mjs";

const loop = {
  id: "local-test", provider: "ollama", baseUrl: "http://127.0.0.1:11434/v1",
  model: "local-test", label: "Local", jsonMode: "off", vision: false
};
const cloud = {
  id: "cloud-test", provider: "custom", baseUrl: "https://mock.example.invalid/v1",
  model: "cloud-test", label: "Remote", apiKey: "fixture-key", jsonMode: "auto", vision: true
};
const prompt = { system: "fixture-system", user: "fixture-instruction" };
const recommendation = {
  candidates: [{ kind: "browse", id: "fixture", title: "Fixture" }],
  contextSummary: { memoryProfile: { recentSearches: ["demo-personal-context"] } }
};

function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "model-routing-"));
  configureLlmStore({ dataDir });
  configureCrawlEval({ dataDir });
  configureModelRoutes({ dataDir, builtinAvailable: true });
  t.after(() => {
    registerBuiltin(null);
    fs.rmSync(dataDir, { force: true, recursive: true });
  });

  const requests = [];
  const transport = t.mock.method(globalThis, "fetch", async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, ...init, body });
    const content = JSON.stringify({
      reply: body.model, code: 'return "fixture plugin successfully applied";',
      host: "demo.example", themeId: "learn", qualityScore: 0.7, embeddable: true, suitableForSwipe: true
    });
    return Response.json({ choices: [{ message: { content } }] });
  });
  const save = (overrides = {}, options = {}) => saveModelRoutes({
    revision: getModelRoutes().revision, profiles: [loop, cloud], global: loop.id,
    allowCloud: true, allowPersonalCloud: false, overrides, ...options
  });
  return { requests, transport, save };
}

test("Chat follows the default, distinct plugin/theme/official routes use only their selected profile", async t => {
  const { requests, save } = setup(t);
  save({ plugins: cloud.id, themes: cloud.id, official: cloud.id });
  const answer = await runAgentChat({ message: "test", engine: "plugins", model: cloud.model });
  assert.equal(answer.reply, loop.model);
  const repair = await runPluginRepair({ need: "test" });
  assert.equal(repair.ok, true);
  const theme = await recommendThemeSiteServer("learn", [], "", undefined, [{ host: "demo.example" }]);
  assert.equal(theme.ok, true);
  assert.equal((await callLlmJson({ ...prompt, engine: "official" })).model, cloud.model);
  assert.equal(requests.length, 4);
  assert.equal(requests[0].headers.Authorization, undefined);
  for (const req of requests.slice(1)) {
    assert.equal(req.url, cloud.baseUrl + "/chat/completions");
    assert.equal(req.headers.Authorization, "Bearer " + cloud.apiKey);
    assert.equal(req.body.model, cloud.model);
    assert.equal(req.redirect, "error");
  }
  save({}, { global: cloud.id });
  assert.equal((await runAgentChat({ message: "test" })).reply, cloud.model);
  save({ webAssistant: loop.id }, { global: cloud.id });
  assert.equal((await runAgentChat({ message: "test" })).reply, loop.model);
  assert.equal(requests.at(-1).headers.Authorization, undefined);
});

test("Personal recommendations require separate consent, including on a cache hit", async t => {
  const { requests, save } = setup(t);
  const assignment = { recommendations: cloud.id };
  save(assignment);
  await runLlmRecommend(recommendation);
  assert.equal(requests.some(r => r.body.model === cloud.model), false);
  save(assignment, { allowPersonalCloud: true });
  const result = await runLlmRecommend(recommendation);
  assert.equal(result.ok, true);
  assert.equal(requests.at(-1).body.model, cloud.model);
  assert.match(JSON.stringify(requests.at(-1).body.messages), /demo-personal-context/);
  const before = requests.length;
  save(assignment);
  await runLlmRecommend(recommendation);
  assert.equal(requests.slice(before).some(r => r.body.model === cloud.model), false);
});

test("Crawl evaluations are reused only for the same model", async t => {
  const { requests, save } = setup(t);
  const site = { href: "https://demo.example/", title: "Demo" };
  save();
  assert.equal((await evaluateSite(site)).themeId, "learn");
  await evaluateSite(site);
  assert.equal(requests.length, 1);
  save({ crawler: cloud.id });
  assert.equal((await evaluateSite(site)).themeId, "learn");
  assert.deepEqual(requests.map(r => r.body.model), [loop.model, cloud.model]);
});

test("Builtin inference is local, cancellable and never falls through to an API", async t => {
  const { requests, save } = setup(t);
  save({ webAssistant: "builtin" }, { global: cloud.id });
  registerBuiltin(async args => {
    assert.deepEqual(Object.keys(args).sort(), ["signal", "system", "user"]);
    return '{"reply":"offline answer"}';
  });
  assert.equal((await runAgentChat({ message: "test" })).reply, "offline answer");
  const job = new AbortController();
  let received;
  registerBuiltin(({ signal }) => {
    received = signal;
    return new Promise(() => {});
  });
  const pending = callLlmJson({ ...prompt, engine: "webAssistant", signal: job.signal });
  job.abort();
  assert.equal((await pending).error, "llm_cancelled");
  assert.equal(received.aborted, true);
  registerBuiltin(null);
  assert.equal((await callLlmJson({ ...prompt, engine: "webAssistant" })).error, "llm_builtin_unavailable");
  assert.equal(requests.length, 0);
});

test("Images require vision capability and are sent as inline data to the selected provider", async t => {
  const { requests, save } = setup(t);
  save();
  const imageUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/w8AAwMCAO+aXmQAAAAASUVORK5CYII=";
  await assert.rejects(callModelText({ ...prompt, engine: "webAssistant", imageUrl }), /vision_unsupported/);
  save({ vision: cloud.id });
  await assert.rejects(callModelText({ ...prompt, engine: "vision", imageUrl: "https://demo.example" }), /invalid_image/);
  await callModelText({ ...prompt, engine: "vision", imageUrl });
  assert.equal(requests.length, 1);
  const { body } = requests[0];
  assert.equal(body.model, cloud.model);
  assert.equal(body.response_format, undefined);
  assert.deepEqual(body.messages[1].content, [
    { type: "text", text: prompt.user }, { type: "image_url", image_url: { url: imageUrl } }
  ]);
});

test("No request after cancellation, no unmanaged overrides, no upstream secrets in errors", async t => {
  const { requests, transport, save } = setup(t);
  save({}, { global: cloud.id });
  const params = { ...prompt, engine: "official" };
  assert.equal((await callLlmJson({ ...params, override: { baseUrl: loop.baseUrl } })).ok, false);
  assert.equal((await callLlmJson({ ...params, signal: AbortSignal.abort() })).ok, false);
  await assert.rejects(callModelText({ ...params, signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.equal(requests.length, 0);
  transport.mock.mockImplementation(async () => Response.json({ error: { message: cloud.apiKey } }, { status: 401 }));
  assert.equal((await callLlmJson(params)).error, "llm_http_401");
  await assert.rejects(callModelText(params), { message: "llm_http_401" });
});

test("Switching the global model while waiting blocks stale retries and late answers", async t => {
  const { save, transport } = setup(t);
  save({}, { global: cloud.id });
  const opts = { ...prompt, engine: "webAssistant" };
  let attempts = 0;
  transport.mock.mockImplementation(async () => {
    attempts++;
    save();
    return Response.json({}, { status: 400 });
  });
  assert.equal((await callLlmJson(opts)).error, "llm_route_changed");
  assert.equal(attempts, 1);
  transport.mock.mockImplementation(async () => {
    save({}, { global: cloud.id });
    return Response.json({ choices: [{ message: { content: "old output" } }] });
  });
  await assert.rejects(callModelText(opts), { message: "llm_route_changed" });
});
