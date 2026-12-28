"use strict";

// Run with node scripts/demo-cycle.cjs after building the engine.
// Only the host is simulated. All decisions, transforms and checks use the real agent.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { createServiceAgent } = require("../release/engine/serviceAgent.cjs");

const input = " a \na\nb\n a ";
const rows = text => JSON.stringify(text.split("\n"));
const ops = design => design.steps.map(step => step.op);
let stage = "创建模块";

async function waitFor(check, timeoutMs, intervalMs) {
  const deadline = performance.now() + timeoutMs;
  do {
    await delay(intervalMs);
    const result = await check();
    if (result) return result;
  } while (performance.now() < deadline);
  throw new Error("timeout");
}

async function demo(agent) {
  // The persistent flag simulates a saved preference. Nothing is read from disk.
  const profile = {
    persistent: true, paused: false, level: 4, research: false,
    actions: { flow: { accepted: 4, dismissed: 0, failed: 0, days: 4 } }
  };
  const events = [];
  const host = {
    guard() {}, blocked: () => false, foreground: () => true,
    sensitive: () => false, id: randomUUID, read: async () => ({}),
    async feedback(request) {
      events.push(request.event);
      return { enabled: true, items: [], platform: structuredClone(profile) };
    }
  };
  const taskId = randomUUID();
  const send = (event, args = {}) => agent.handle({ action: "platform", taskId, event, ...args }, host);
  const argsFor = design => ({ version: design.version, inputs: { [design.fields[0].id]: input } });
  async function run(design) {
    const reply = await send("run", argsFor(design));
    assert.equal(reply.verified, true);
    return { ...reply, output: reply.outputs[design.steps.at(-1).id] };
  }

  console.log("DongBean V3 · 离线演示 | 合成输入与授权记录 | 仅在内存中运行");
  const { design } = await send("design", { goal: "按行拆分" });
  assert.deepEqual(ops(design), ["local.split"]);
  console.log("1  按行拆分，输入为 " + rows(input));

  stage = "提前试算与首轮复用";
  // Acknowledgement only means queued. Wait for the preview's permission read
  // without sending foreground calls that would interrupt the scheduler.
  const before = events.length;
  const preview = await send("precompute", argsFor(design));
  assert.equal(preview.accepted, true);
  assert.equal(preview.outputs, undefined);
  await waitFor(() => events.length > before, 3000, 20);
  assert.ok(events.slice(before).every(event => event === "read"));
  const first = await run(design);
  assert.equal(first.cycle.matched, 1);
  assert.equal(first.cycle.reused, 1);
  assert.equal(first.cycle.firstResultKind, "complete");
  assert.equal(first.cycle.workflowTrials, 0);
  assert.ok(!first.cycle.canStudy);
  assert.equal(first.output, input);
  console.log("2  试算不发布结果。首轮复用 " + first.cycle.reused + " 步，研究未授权。");

  stage = "授权与工作流合成";
  // A separate aggregate represents four days inside the consent window.
  profile.research = true;
  profile.researchSample = { accepted: 4, dismissed: 0, failed: 0, days: 4 };
  const authorized = await run(design);
  assert.equal(authorized.cycle.canStudy, true);
  assert.equal(authorized.cycle.workflowTrials, 0);
  // Only a new foreground run can surface an offer. Leave idle turns between runs.
  const offer = await waitFor(async () => {
    const result = await run(design);
    assert.deepEqual(result.outputs, first.outputs);
    return result.cycle.workflowChecks && result.suggestion?.label.startsWith("组合整理") && result;
  }, 5000, 100);
  const { workflowTrials, workflowChecks } = offer.cycle;
  assert.equal(workflowTrials, 6);
  assert.equal(workflowChecks, 5);
  console.log("3  模拟授权后试验 " + workflowTrials + " 种组合，通过 " + workflowChecks + " 个独立样例。");
  console.log("   建议" + offer.suggestion.label + "，原输出保持不变。");

  stage = "手动采纳";
  const { design: adopted } = await send("next", {
    version: design.version, suggestionId: offer.suggestion.id
  });
  assert.deepEqual(ops(adopted), ["local.split", "local.trim", "local.unique"]);
  const cleaned = await run(adopted);
  assert.equal(cleaned.cycle.evaluation.goalVersion, design.version);
  assert.equal(cleaned.output, "a\nb");
  console.log("4  模拟点击采纳，重新运行得到 " + rows(cleaned.output) + "，仍按原目标评估。");

  stage = "撤销与重新运行";
  const { design: restored } = await send("undo", { version: adopted.version });
  assert.deepEqual(restored.steps, design.steps);
  const last = await run(restored);
  assert.equal(last.output, first.output);
  console.log("5  撤销后仅保留按行拆分，重新运行得到 " + rows(last.output));

  stage = "运行后研究";
  assert.equal(last.cycle.canStudy, true);
  const ticket = { version: restored.version, runId: last.cycle.runId };
  const { study } = await send("study", ticket);
  assert.equal(study.state, "running");
  const report = await waitFor(async () => {
    const { study } = await send("studyStatus", ticket);
    return study.state !== "running" && study;
  }, 13000, 60);
  assert.equal(report.state, "finished");
  const areas = new Set(report.findings.map(item => item.engine));
  assert.equal(areas.size, 9);
  assert.equal(report.findings.find(item => item.engine === "RE1")?.verdict, "blocked");
  assert.ok(report.verified.length > 0 && !report.verified.includes("RE1"));
  assert.ok(report.verified.includes("RE4"));
  console.log("6  研究已完成，" + areas.size + " 个方向中有 " + report.verified.length +
    " 个通过合成样例验证。训练未启用。");

  stage = "研究回流与交付确认";
  const returned = await run(restored);
  const verdict = returned.cycle.researchReturn?.workflow;
  assert.ok(verdict === "retained" || verdict === "admitted");
  assert.equal(returned.output, first.output);
  const repeated = await run(restored);
  assert.equal(repeated.cycle.researchReturn, undefined);
  assert.equal(repeated.output, first.output);
  const feedback = await send("satisfied", { version: restored.version, runId: repeated.cycle.runId });
  assert.equal(feedback.cycle.outcome, "met");
  assert.equal(feedback.mode, "silent");
  assert.equal((await send("leave")).ok, true);
  console.log("7  研究候选经复验，" + (verdict === "retained" ? "保留同等原方案" : "可供采纳") +
    "。没有自动修改设计或重复导入。确认满意后静默并退出。");
}

const agent = createServiceAgent();
demo(agent).catch(error => {
  // Keep request identifiers and raw replies out of logs, including on failure.
  const cause = error.message === "timeout" ? "等待超时" : "未通过检查";
  console.error("演示失败，" + stage + cause + "。");
  process.exitCode = 1;
}).finally(() => agent.reset());
