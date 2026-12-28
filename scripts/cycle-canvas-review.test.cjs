"use strict";
const {test, before} = require("node:test");
const assert = require("node:assert/strict");
const {randomUUID} = require("node:crypto");
const path = require("node:path");
const {build} = require("./engine-build.cjs");

async function bundled(file) {
  const mod = {exports: {}};
  const code = await build(path.resolve(__dirname, "../src/platform", file));
  new Function("module", "require", code)(mod, require);
  return mod.exports;
}

let create, run, call;
before(async () => {
  ({createAndVerifySandboxedTool: create, runSandboxedTool: run, invokeBackendEngine: call} = await bundled("engineGateway.ts"));
});

function desktop(t, dispatch) {
  const previous = globalThis.window;
  globalThis.window = {dongBeanEngine: {dispatch}};
  t.after(() => {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  });
}

test("画布不把不明目标、否定、跨工具组合或逆向换算交付为已验证组件", async () => {
  for (const goal of [
    "做个波形仿真工具", "做个实验工具", "做个列表去重工具", "做个电压换算工具",
    "不要做个温度换算工具", "做个温度换算并导出表格的工具", "做个功耗和平均值计算工具",
    "做个华氏转摄氏工具", "做个加权标准差工具", "做个温度预测工具"
  ]) await assert.rejects(create(goal), /暂未匹配/, goal);
});

test("标准差以真实 QuickJS 输出验收，区分样本和总体，单值不会伪造样本值", async () => {
  const {tool, passedCases, totalCases} = await create("做个标准差计算工具");
  assert.equal(passedCases, totalCases);
  assert.equal(totalCases, tool.tests.length);
  const out = await run(tool, ["2,4,4,4,5,5,7,9"]);
  assert.match(out, /总体标准差 2\.00/);
  assert.match(out, /样本标准差 2\.14/);
  assert.match(await run(tool, ["5"]), /样本标准差 .*至少/);
  assert.match(await run(tool, ["3，3，3"]), /样本标准差 0\.00/);
  assert.match(await run(tool, ["3,xx"]), /有效的数字序列/);
});

test("默认画布描述、温度与动态功耗各自通过独立目标核验", async () => {
  for (const [goal, input, expected] of [
    ["把右下角换成一个用时对比计算器", ["30","15"], "提升倍数 2.00x · 节省率 50.0%"],
    ["把右下角换成温度换算工具", ["25"], "298.15 K  |  77.00 °F"],
    ["请帮我做一个动态功耗估算工具", ["1250","0.85","6.12"], "预估功耗 3.67 mW"]
  ]) {
    const result = await create(goal);
    assert.equal(result.passedCases, 3);
    assert.match(result.stepsLog.join(" "), /目标核验通过/);
    assert.ok((await run(result.tool, input)).includes(expected));
  }
});

test("任务已撤销时不交付画布工具", async () => {
  const owner = new AbortController();
  const pending = create("做个温度换算工具", owner.signal);
  owner.abort();
  await assert.rejects(pending, /停止|aborted/i);
});

test("慢请求期间独立控制立即送达，普通调用、恢复及带隐私标记的数据仍按序调度", async t => {
  const sent = [];
  let unblock;
  const pending = new Promise(resolve => {unblock = resolve});
  desktop(t, request => {
    sent.push(request);
    return request.op === "ask" ? pending : Promise.resolve({ok: true});
  });
  const immediate = [
    {action: "cancelBoard"}, {action: "discardCandidate"}, {action: "canvas", event: "cancel"},
    ...["leave", "pause", "forget"].map(event => ({action: "assist", event})),
    ...["pause", "forget", "leave", "studyStop", "discard", "precompute"].map(event => ({action: "platform", event})),
    {action: "composeBoard"}
  ].map(request => ({...request, op: "serviceAgent"}));
  const queued = [
    {op: "serviceAgent", action: "platform", event: "resume"},
    {op: "serviceAgent", action: "execute", private: true},
    {op: "other", action: "platform", event: "leave"}
  ];
  const slow = call("ask",{text:"队列顺序测试"});
  await new Promise(resolve => setImmediate(resolve));
  const replies = [...queued, ...immediate].map(({op, ...args}) => call(op, args));
  const aborted = call("serviceAgent", {action: "cancelBoard"}, {signal: AbortSignal.abort()});
  await new Promise(resolve => setImmediate(resolve));
  const snapshot = sent.slice();
  unblock({ok: true});
  await Promise.all([slow, ...replies]);
  assert.equal(await aborted, null);
  const answerId=snapshot[0]?.answerId;
  assert.match(answerId,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual(snapshot, [{op:"ask",text:"队列顺序测试",answerId}, ...immediate]);
  assert.deepEqual(sent, [...snapshot, ...queued]);
});

test("桌面只传公开模板与操作编号，宿主不再确认本次任务时拒绝交付", async t => {
  const messages = [];
  const operationId = randomUUID();
  desktop(t, async request => {
    messages.push(request);
    return {ok: true, operationId: request.event === "finish" ? randomUUID() : operationId};
  });
  await assert.rejects(create("做个波形仿真工具"), /暂未匹配/);
  assert.deepEqual(messages, []);
  await assert.rejects(create("做个温度换算工具"), /失效/);
  const base = {op: "serviceAgent", action: "canvas", template: 2};
  assert.deepEqual(messages, [
    {...base, event: "begin"},
    {...base, event: "finish", operationId},
    {...base, event: "cancel", operationId}
  ]);
});

test("自由画布对话与替换入口一致，未知目标不挂载，已核验工具才发起试用", async t => {
  const [{canvasCommands}, {createCanvasTasks}, {createMinimalEnvironment}, {createServiceAgent}] = await Promise.all([
    bundled("canvas/commands.ts"), bundled("canvas/tasks.ts"), bundled("protocol.ts"), bundled("../lib/serviceAgent.ts")
  ]);
  const agent = createServiceAgent();
  t.after(() => agent.reset());
  const messages = [];
  const host = {guard() {}, blocked: () => false, foreground: () => true, id: randomUUID,
    sensitive: () => false, read: async () => ({}), feedback: async () => ({enabled: false, items: []})};
  desktop(t, async request => {
    messages.push(request);
    return agent.handle(request, host);
  });
  const env = createMinimalEnvironment(), commits = [], trials = [], errors = [];
  const noop = () => {};
  const commands = canvasCommands({
    env, displayedEnv: env, tasks: createCanvasTasks(noop),
    pushRevision: noop, setEnv: next => commits.push(next), setProposals: noop,
    setExclusiveMode: noop, setFocusedComponentId: noop, setCompanionReply: noop,
    sendCompanionToVisit: noop, setActiveTrial: trial => trials.push(trial),
    showNotice: message => errors.push(message)
  });
  await commands.handleCompanionIntent("做个波形仿真工具");
  await commands.handleCreateAndMountApplet("把右下角换成列表去重工具");
  assert.equal(errors.length, 2);
  assert.equal(commits.length + trials.length + messages.length, 0);
  await commands.handleCompanionIntent("做一个样本标准差计算工具");
  assert.deepEqual(messages.map(({event, template}) => [event, template]), [["begin", 3], ["finish", 3]]);
  assert.equal(trials.length, 1);
  assert.equal(commits.length, 1);
  const next = commits[0], component = next.components[next.layout.componentId];
  assert.equal(trials[0].targetSlotComponentId, component.id);
  assert.equal(component.kind, "dynamic-applet");
  assert.match(await run(component.config.tool, ["1, 2, 3"]), /样本标准差 1\.00/);
});
