import assert from "node:assert/strict";
import { runLlmRecommend } from "../lib/llmRecommend.mjs";

process.env.OPENAI_COMPAT_API_KEY = "";

const sample = {
  surface: "home",
  requestId: "check-llm-recommend",
  locale: "zh-CN",
  contextSummary: {
    currentSlide: {
      id: "slide-1",
      title: "示例网页",
      host: "example.com",
      theme: "learn",
      themeLabel: "学习",
      href: "https://example.com"
    }
  },
  feedbackSignals: {
    scene: "none",
    themeAffinity: {},
    topHostAffinity: [],
    blockedHosts: [],
    lovedAssistIds: [],
    blacklistedAssistIds: []
  },
  constraints: {
    maxBrowseItems: 4,
    maxAssistItems: 2,
    allowGeneratedBrowseItems: true,
    allowGeneratedAssistItems: true
  },
  candidates: [
    {
      id: "slide-1",
      kind: "browse",
      title: "示例网页",
      blurb: "用于验证推荐代理的本地候选。",
      href: "https://example.com",
      linkLabel: "浏览",
      theme: "learn",
      host: "example.com"
    }
  ]
};

const unconfigured = await runLlmRecommend(sample);
assert.equal(unconfigured.ok, false);
assert.equal(unconfigured.error, "llm_not_configured");
assert.equal(unconfigured.fallbackHint, "use_local_recommendations");

const empty = await runLlmRecommend({ ...sample, candidates: [] });
assert.equal(empty.ok, false);
assert.equal(empty.error, "empty_candidates");

console.log("llm recommend checks passed");
