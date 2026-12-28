const assert = require("node:assert/strict");
const { test } = require("node:test");
const { buildSync } = require("esbuild");
const path = require("node:path");

const { outputFiles } = buildSync({
  entryPoints: [path.resolve(__dirname, "../src/lib/workflows.ts")],
  bundle: true, platform: "node", format: "cjs", write: false
});
const loaded = { exports: {} };
new Function("module", "crypto", outputFiles[0].text)(loaded, require("node:crypto"));
const {
  localApps, defaults, parseShelf, site, siteUrl, unique, step, finishStep, resumeStep, moveStep
} = loaded.exports;
const snapshot = data => JSON.parse(JSON.stringify(data));

function exampleShelf() {
  const data = defaults();
  data.flows.push(defaults().flows[0]);
  for (const flow of data.flows) {
    flow.steps = ["起草", "核对", "交付"].map(goal => step(localApps[0], goal, 5));
  }
  return data;
}

test("首次使用只创建一个空计划，不预选步骤或应用", () => {
  const first = parseShelf(null);
  assert.equal(first.version, 1);
  assert.equal(first.focus, first.flows[0].id);
  assert.equal(first.flows.length, 1);
  assert.equal(first.flows[0].name, "我的计划");
  assert.deepEqual(first.flows[0].steps, []);
  assert.deepEqual(first.pinned, []);
  assert.deepEqual(parseShelf(snapshot(first)), first);
});

test("每个计划和步骤都有独立标识", () => {
  const first = exampleShelf();
  assert.ok(first.flows.every(flow => flow.steps.length && flow.steps.every(s => !s.done)));
  const ids = [first, defaults()].flatMap(a => a.flows.flatMap(f => [f.id, ...f.steps.map(s => s.key)]));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(parseShelf(snapshot(first)), first);
});

test("读档拒绝不兼容版本、坏计划、异常时间、伪造应用和无效网址", () => {
  for (const invalid of [undefined, {}, { ...defaults(), version: 2 }, { ...defaults(), flows: [] },
    { ...defaults(), pinned: [{ id: "unknown" }] }]) assert.throws(() => parseShelf(invalid));
  for (const damage of [
    f => { f.area = "unknown"; }, f => { f.id = 1; }, f => { f.steps = {}; },
    f => { f.steps[0].minutes = Infinity; }, f => { f.steps[0].goal = null; },
    f => { f.steps[0].key = 0; }, f => { f.steps[0].app = { id: "missing" }; },
    f => { f.steps[0].app = { id: "home", name: "假应用", url: "file:///x" }; }
  ]) {
    const data = snapshot(exampleShelf());
    damage(data.flows[0]);
    assert.throws(() => parseShelf(data));
  }
});

test("拒绝重复的计划 id、同一计划内重复的步骤 key 和非布尔完成状态", () => {
  for (const damage of [
    flows => { flows[1].id = flows[0].id; },
    flows => { flows[0].steps[1].key = flows[0].steps[0].key; },
    flows => { flows[0].steps[0].done = "false"; }
  ]) {
    const data = snapshot(exampleShelf());
    damage(data.flows);
    assert.throws(() => parseShelf(data));
  }
});

test("手动添加网页仅保留 HTTPS 和本机 HTTP，拒绝含凭据、密钥和过长的网址", () => {
  assert.equal(siteUrl("  https://EXAMPLE.org:443/topic?id=42  "), "https://example.org/topic?id=42");
  for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
    const url = "http://" + host + ":8888/doc";
    assert.equal(siteUrl(url), url);
  }
  for (const raw of ["", "example.org", "file:///x", "data:text/html,test", "javascript:void(0)",
    "http://example.org/", "http://localhost.example.org/", "https://user:pass@example.org/",
    "https://example.org/?ToKen=1", "https://example.org/?api_key=1",
    "https://example.org/?api-key=1", "https://example.org/#access_token=1",
    "https://example.org/?code=1", "https://example.org/" + "x".repeat(2048)]) {
    assert.equal(siteUrl(raw), "", raw.slice(0, 50));
    assert.equal(site("网页", raw), null);
  }
});

test("从浏览页添加时清除片段、追踪参数和登录信息，保留定位文章所需的参数", () => {
  const source = "https://example.org/doc?id=1&utm_source=xx&page=2&session=secret&q=ok&v=5#private";
  const expected = "https://example.org/doc?id=1&page=2&q=ok&v=5";
  const app = site(" ", source, true);
  assert.equal(app.url, expected);
  assert.equal(app.id, "site:" + expected);
  assert.equal(app.name, "example.org");
  assert.equal(siteUrl("https://user@example.org/", true), "");
  assert.equal(site("文".repeat(60), source, true).name.length, 48);
  assert.deepEqual(unique([null, app, localApps[0], site(" ", expected)]), [app, localApps[0]]);
});

test("步骤时长只取 0 到 600 的整数，目标限制为一百字", () => {
  for (const [minutes, expected] of [[-1, 0], [NaN, 0], [15.75, 15], [680, 600]]) {
    const item = step(localApps[0], "读".repeat(110), minutes);
    assert.equal(item.minutes, expected);
    assert.equal(item.goal.length, 100);
    assert.equal(item.done, false);
  }
});

test("重复打开相同应用按独立步骤跟踪，完成中间一步后向后查找再回绕", () => {
  const [a, b, c] = ["起草", "核对", "交付"].map(goal => step(localApps[0], goal, 5));
  const original = { ...defaults().flows[0], steps: [a, b, c], resume: b.key };
  assert.equal(resumeStep(original).key, b.key);
  const checked = finishStep(original, b.key);
  assert.deepEqual(original.steps.map(s => s.done), [false, false, false]);
  assert.deepEqual(checked.steps.map(s => s.done), [false, true, false]);
  assert.equal(resumeStep(checked).key, c.key);
  const wrapped = finishStep(checked, c.key);
  assert.equal(resumeStep(wrapped).key, a.key);
  const complete = finishStep(wrapped, a.key);
  assert.equal(complete.resume, undefined);
  assert.ok(complete.steps.every(s => s.done));
  assert.equal(resumeStep(complete).key, a.key);
  assert.equal(resumeStep({ ...complete, steps: [] }), undefined);
});

test("重新读档后保留焦点、进度、网址和继续位置，失效的焦点和已完成的步骤会回退", () => {
  const data = exampleShelf();
  const flow = data.flows[1];
  data.focus = flow.id;
  data.pinned = [localApps[0], site("文档", "https://example.org/doc?id=2")];
  data.flows[1] = finishStep(flow, flow.steps[1].key);
  const restored = parseShelf(snapshot(data));
  assert.deepEqual(restored, data);
  assert.equal(resumeStep(restored.flows[1]).key, flow.steps[2].key);
  for (const resume of ["removed", flow.steps[1].key]) {
    assert.equal(resumeStep({ ...restored.flows[1], resume }).key, flow.steps[0].key);
  }
  const stale = snapshot(data);
  stale.focus = "deleted";
  stale.pinned[0].name = "被修改的名称";
  const recovered = parseShelf(stale);
  assert.equal(recovered.focus, data.flows[0].id);
  assert.deepEqual(recovered.pinned[0], localApps[0]);
});

test("上下移动步骤不改变原数组、进度或继续目标，越界操作无效", () => {
  const flow = exampleShelf().flows[0];
  const checked = finishStep(flow, flow.steps[0].key);
  const original = Object.freeze(checked.steps);
  const moved = moveStep(original, 1, 1);
  assert.deepEqual(moved, [original[0], original[2], original[1], ...original.slice(3)]);
  assert.equal(moved[0].done, true);
  assert.equal(resumeStep({ ...checked, steps: moved }).key, original[1].key);
  assert.deepEqual(moveStep(moved, 2, -1), original);
  for (const [i, delta] of [[-1, 1], [0, -1], [original.length - 1, 1], [original.length, -1]]) {
    assert.deepEqual(moveStep(original, i, delta), original);
  }
});
