const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { buildSync } = require("esbuild");

const MIN = 60_000, DAY = MIN * 1440;
const now = new Date(2026, 10, 20, 9, 40).getTime();
class Clock extends Date { static now() { return now; } }
const loaded = { exports: {} };
const built = buildSync({
  entryPoints: [path.resolve(__dirname, "../src/lib/habits.ts")],
  bundle: true, platform: "node", format: "cjs", write: false
});
new Function("module", "Date", built.outputFiles[0].text)(loaded, Clock);
const { emptyHabits, restoreHabits, learn, forget, recommend, suggestFlow } = loaded.exports;
const visit = (ids, start, spacing = MIN, habits = emptyHabits()) =>
  ids.reduce((h, id, i) => learn(h, id, start + i * spacing), habits);
const copy = value => JSON.parse(JSON.stringify(value));

test("无使用记录时不编造推荐，错误版本和损坏的存档回到空状态", () => {
  for (const value of [null, undefined, 1, {}, { version: 2, events: [] }, { version: 1, events: "?" }]) {
    const h = restoreHabits(value);
    assert.deepEqual(h, emptyHabits());
    assert.deepEqual(recommend(h), []);
    assert.deepEqual(suggestFlow(h), []);
  }
});

test("仅记录内置应用和规范来源地址，拒绝路径、参数、凭据、任意文字或非本机 HTTP", () => {
  const base = emptyHabits();
  for (const id of ["", null, "私人文件标题", "menu", "__proto__", "constructor",
    "http://example.org", "site:https://example.org", "https://example.org/",
    "https://example.org/my-project", "https://example.org?q=secret", "https://example.org#code",
    "https://user:pass@example.org", "file:///folder", "javascript:void(0)", "https://bad host"]) {
    assert.equal(learn(base, id, now), base);
  }
  const ids = ["home", "study", "code", "lab", "physics", "room", "studio", "media", "play",
    "https://example.org", "https://example.org:8001", "http://localhost:8080", "http://[::1]"];
  const h = visit(ids, now - ids.length * MIN);
  assert.deepEqual(h.events.map(e => e.id), ids);
  assert.deepEqual(restoreHabits(copy(h)), h);
  assert.deepEqual(base, emptyHabits());
});

test("读档只保留可信字段，拒绝未来时间和过期记录，坏记录不能拼接出新关联", () => {
  const restored = restoreHabits({ version: 1, title: "private", events: [
    { id: "study", at: now - 31 * DAY }, { id: "home", at: now - 2 * MIN, url: "secret" },
    null, { id: "https://example.org/path", at: now - MIN },
    { id: "code", at: now - 123, linked: true, query: "secret" },
    { id: "lab", at: now + DAY }, { id: "study", at: "invalid" }
  ] });
  assert.deepEqual(restored.events, [
    { id: "home", at: now - 2 * MIN, linked: false },
    { id: "code", at: now - 1000, linked: false }
  ]);
  assert.equal(JSON.stringify(restored).includes("secret"), false);
  assert.equal(JSON.stringify(restored).includes("private"), false);
});

test("忽略重复打开、不到五秒的切换和无效时间，短时间来回切换不形成计划", () => {
  const start = now - MIN;
  const base = learn(emptyHabits(), "study", start);
  for (const t of [NaN, Infinity, -1, start - 5_000, start, start + 4_999]) {
    assert.equal(learn(base, "code", t), base);
  }
  assert.equal(learn(base, "study", now), base);
  const h = visit(["study", "code", "study", "code", "study", "code"], start, 5_000);
  assert.deepEqual(suggestFlow(h), []);
  assert.equal(learn(base, "code", start + 5_000).events.length, 2);
});

test("近期少量新习惯会超过陈旧高频记录，推荐随当地时段变化", () => {
  const old = visit(Array(8).fill("play"), now - 29 * DAY, 60 * MIN);
  const fresh = learn(old, "study", now - 10 * MIN);
  assert.equal(recommend(fresh)[0].id, "study");
  let h = emptyHabits();
  for (let day = 3; day > 0; day--) {
    h = learn(h, "home", now - day * DAY);
    h = learn(h, "media", now - day * DAY + 10 * 60 * MIN);
  }
  assert.deepEqual(recommend(h)[0], { id: "home", reason: "这个时段常用" });
  assert.deepEqual(recommend(visit(["study", "code"], now - 40 * DAY)), []);
});

test("优先建议当前应用的常见下一步，推荐不包含自身或重复项", () => {
  let h = visit(["play", "play", "play"], now - 4 * 60 * MIN, 60 * MIN);
  h = visit(["study", "code", "study", "code"], now - 10 * MIN, MIN, h);
  const rows = recommend(h, "study");
  assert.equal(rows[0].id, "code");
  assert.match(rows[0].reason, /当前应用/);
  assert.deepEqual(rows.map(x => x.id), ["code", "play"]);
});

test("工作流要有两次实际连续操作，优先完整链，不跨长时间间隔拼接", () => {
  const ids = ["study", "https://example.org", "code", "lab"];
  const first = visit(ids, now - DAY);
  assert.deepEqual(suggestFlow(first), []);
  const repeat = visit(ids, now - 10 * MIN, MIN, first);
  assert.deepEqual(suggestFlow(restoreHabits(copy(repeat))), ids);
  assert.deepEqual(suggestFlow(visit([...ids, ...ids], now - DAY, 60 * MIN)), []);
  assert.deepEqual(suggestFlow(visit([...ids, ...ids], now - 35 * DAY)), []);
});

test("删除中间应用或末项后不会虚构前后关系，原记录不变", () => {
  const ids = ["study", "home", "code"];
  const original = visit([...ids, ...ids], now - 10 * MIN);
  const before = copy(original);
  const reduced = forget(original, "home");
  assert.deepEqual(original, before);
  assert.ok(reduced.events.every(v => v.id !== "home"));
  assert.ok(recommend(reduced, "study").every(v => !v.reason.includes("当前应用")));
  assert.deepEqual(suggestFlow(reduced), []);
  const interrupted = forget(visit(["study", "home"], now - 4 * MIN), "home");
  const continued = learn(restoreHabits(copy(interrupted)), "code", now);
  assert.equal(continued.events.at(-1).linked, false);
  const revisited = forget(visit(["study", "home", "study"], now - 4 * MIN), "home");
  assert.deepEqual(restoreHabits(copy(revisited)), revisited);
  assert.deepEqual(learn(interrupted, "study", now - 2 * MIN), revisited);
  assert.deepEqual(forget(continued, "not-present"), continued);
  assert.deepEqual(forget(forget(continued, "study"), "code"), emptyHabits());
});

test("保留最近 120 次，过期记录在下次使用时清理，推荐最多六项", () => {
  const ids = ["home", "study", "lab", "physics", "studio", "code", "play", "room"];
  const h = visit(Array.from({ length: 160 }, (_, i) => ids[i % ids.length]), now - 160 * MIN);
  assert.equal(h.events.length, 120);
  assert.equal(h.events[0].at, now - 120 * MIN);
  assert.equal(h.events[0].linked, false);
  assert.equal(recommend(h).length, 6);
  assert.deepEqual(restoreHabits(copy(h)), h);
  assert.deepEqual(learn(h, "media", now + 31 * DAY), learn(emptyHabits(), "media", now + 31 * DAY));
});
