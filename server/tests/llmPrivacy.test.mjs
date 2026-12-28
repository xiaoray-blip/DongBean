import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chatEndpoint, configureLlmStore, getEffectiveLlmConfig, setLlmConfig } from "../lib/llmConfigStore.mjs";
import { callLlmJson } from "../lib/llmClient.mjs";
import { runLlmRecommend } from "../lib/llmRecommend.mjs";

const a = "https://one.example.invalid/v1";
const b = "https://two.example.invalid/v1";
const local = "http://127.0.0.1:11434/v1";
const sample = { system: "fixture", user: "hello" };

function setup(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "llm-test-"));
  const env = { ...process.env };
  for (const k of Object.keys(process.env)) if (k.startsWith("OPENAI_COMPAT_")) delete process.env[k];
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, ...options });
    return Response.json({ choices: [{ message: { content: '{"ok":true}' } }] });
  });
  t.after(() => {
    for (const k of Object.keys(process.env)) if (k.startsWith("OPENAI_COMPAT_")) delete process.env[k];
    for (const [k,v] of Object.entries(env)) if (k.startsWith("OPENAI_COMPAT_")) process.env[k] = v;
    configureLlmStore();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });
  configureLlmStore({ dataDir });
  return { dataDir, requests };
}

test("Changing only the model at the same API retains credentials", async (t) => {
  const { dataDir, requests } = setup(t);
  setLlmConfig({ baseUrl: a, model: "first", apiKey: "demo-a", extraHeaders: { "X-Test": "value" } });
  setLlmConfig({ baseUrl: a + "/chat/completions/", model: "second" });
  configureLlmStore({ dataDir });
  assert.equal((await callLlmJson(sample)).ok, true);
  assert.equal(requests.length, 1);
  assert.equal(requests[0].url, a + "/chat/completions");
  assert.equal(requests[0].headers.Authorization, "Bearer demo-a");
  assert.equal(requests[0].headers["X-Test"], "value");
  assert.equal(requests[0].redirect, "error");
  assert.equal(JSON.parse(requests[0].body).model, "second");
});

test("Test and save cannot inherit credentials across hosts, paths or ports", async (t) => {
  const { requests } = setup(t);
  setLlmConfig({ baseUrl: a, model: "first", apiKey: "demo-a", extraHeaders: { "X-Test": "value" } });
  for (const baseUrl of [b, a + "/alt", "https://one.example.invalid:8443/v1", ""]) {
    const result = await callLlmJson({ ...sample, override: { baseUrl } });
    assert.equal(result.ok, false);
  }
  assert.equal(requests.length, 0);
  await callLlmJson({ ...sample, override: { baseUrl: b, apiKey: "demo-b" } });
  assert.equal(requests[0].headers.Authorization, "Bearer demo-b");
  assert.equal(requests[0].headers["X-Test"], undefined);
  setLlmConfig({ baseUrl: local });
  await callLlmJson(sample);
  assert.equal(requests[1].headers.Authorization, undefined);
  assert.equal(requests[1].headers["X-Test"], undefined);
  setLlmConfig({ baseUrl: b });
  assert.equal(getEffectiveLlmConfig().usable, false);
});

test("An explicit clear also disables environment fallback after restart", (t) => {
  const { dataDir } = setup(t);
  process.env.OPENAI_COMPAT_BASE_URL = a;
  process.env.OPENAI_COMPAT_API_KEY = "demo-env";
  assert.equal(getEffectiveLlmConfig().apiKey, "demo-env");
  setLlmConfig({ baseUrl: b });
  assert.equal(getEffectiveLlmConfig().apiKey, "");
  setLlmConfig({ baseUrl: a, extraHeaders: { "X-Test": "value" } });
  setLlmConfig({ apiKey: "__CLEAR__" });
  configureLlmStore({ dataDir });
  assert.equal(getEffectiveLlmConfig().apiKey, "");
  assert.deepEqual(getEffectiveLlmConfig().extraHeaders, {});
});

test("Unscoped legacy credentials stay disabled and invalid URLs are rejected", (t) => {
  const { dataDir } = setup(t);
  fs.writeFileSync(path.join(dataDir, "llm-config.json"), JSON.stringify({ baseUrl: a, apiKey: "old", extraHeaders: { "X-Test": "old" } }));
  const cfg = getEffectiveLlmConfig();
  assert.equal(cfg.apiKey, "");
  assert.deepEqual(cfg.extraHeaders, {});
  for (const url of [a + "?key=test", a + "#bad", "file:///invalid", "https://demo@example.invalid/", "http://example.invalid"]) {
    assert.equal(chatEndpoint(url), "");
  }
});

test("Only loopback models can receive personalized recommendation input", async (t) => {
  const { requests } = setup(t);
  const req = {
    candidates: [{ kind: "browse", id: "test", title: "fixture" }],
    contextSummary: { memoryProfile: { summary: "demo-profile", recentSearches: ["demo-search"] } },
    feedbackSignals: { themeAffinity: { "demo-theme": 0.5 } }
  };
  await runLlmRecommend(req);
  setLlmConfig({ baseUrl: local, model: "local" });
  await runLlmRecommend(req);
  assert.equal(requests.length, 1);
  assert.match(requests[0].body, /demo-search/);
  assert.match(requests[0].body, /demo-theme/);
  setLlmConfig({ baseUrl: a, apiKey: "demo-a", model: "remote" });
  await runLlmRecommend(req);
  await runLlmRecommend({ ...req, candidates: [{ kind: "browse", id: "other", title: "fixture" }] });
  assert.equal(requests.length, 1);
});
