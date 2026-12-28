const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");

function compile(file, imports = {}) {
  const source = fs.readFileSync(path.join(__dirname, "../src", file), "utf8");
  const compiled = ts.transpileModule(source, {
    fileName: file,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
    }
  });
  const exports = {};
  vm.runInNewContext(compiled.outputText, { exports, require: id => {
    if (!Object.hasOwn(imports, id)) throw new Error("Unexpected dependency " + id);
    return imports[id];
  } }, { codeGeneration: { strings: false, wasm: false } });
  return exports;
}
const { useTools } = compile("lib/labTools.ts");
const run = (mode, q, text = "") => useTools(mode, q, text)[0]?.result;

test("四则运算处理中文意图、负数、优先级和括号", () => {
  assert.match(run("auto", "帮我算一下（12加3）× 4 ÷ 2 等于多少？"), /= 30$/);
  assert.match(run("auto", "5-2*3"), /= -1$/);
  assert.match(run("calc", " -(.5 - 2) / -2 "), /= -0.75$/);
  assert.match(run("auto", "计算 2乘以3加上4减去5"), /= 5$/);
  assert.match(run("auto", "计算：１２＋３"), /= 15$/);
  assert.match(run("calc", "0.1 + 0.2"), /0\.3$/);
});

test("只解析四则算式，拒绝异常输入或猜测日期", () => {
  assert.match(run("calc", "1/(3-3)"), /零/);
  for (const expr of ["", "1 2 + 4", "2(3+4)", "2+2=6", "2²+2", "1..2 + 2", "2+foo()", "1;throw 3", "Math.random()"]) {
    assert.match(run("calc", expr), /完整/);
  }
  assert.match(run("calc", "1".repeat(4000)), /过长/);
  assert.match(run("calc", "9007199254740992+1"), /过大/);
  assert.equal(run("auto", "2026-12-22"), undefined);
  assert.equal(run("auto", "明天讨论第2-4章"), undefined);
  assert.equal(run("off", "1+1", "样本"), undefined);
});

test("证据选段按词语覆盖排序，保留原始行号及长行的尾部命中", () => {
  const text = "蓝桉计划\r\n\r\n" + "x".repeat(1000) + "蓝桉计划将于周六发版。\r\n无关记录";
  assert.match(run("auto", "请查找蓝桉计划发版时间", text), /^第 3 行 .*蓝桉计划将于周六发版/);
  assert.match(run("find", "火星探测", text), /没有匹配/);
  assert.match(run("find", "时间", ""), /资料/);
  assert.match(run("find", "DONGbean", "abc\ndongBean"), /第 2 行/);
});

test("自动待办提取过滤关闭项与已完成框，显式选择优先", () => {
  const text = "- [ ] 提交资料\n- [x] 已整理\nTODO: 复测\n待办：开会\n✅ TODO: 合并\n暂无待办\n请带电脑\n已完成任务";
  const r = run("auto", "帮我整理行动项", text);
  for (const n of [1, 3, 4, 7]) assert.ok(r.includes("第 " + n + " 行"));
  for (const n of [2, 5, 6, 8]) assert.ok(!r.includes("第 " + n + " 行"));
  assert.match(run("todo", "8+2", "记录完成"), /未找到/);
  assert.match(run("find", "TODO", text), /合并/);
});

test("工具结果总长有上限，摘要尽量覆盖首尾", () => {
  const text = Array.from({ length: 1000 }, (_, i) => "TODO: 记录 " + i + " 内容".repeat(120)).join("\n");
  for (const q of ["帮我提取待办", "记录", "2 + 3", "总结材料"]) {
    const results = useTools("auto", q, text);
    assert.ok(results.map(r => r.result).join("").length <= 2000);
  }
  assert.match(run("auto", "总结材料", text), /第 1000 行/);
});

const { trajectory, fitLine, benchV2 } = compile("lib/labBench.ts");

test("同高无阻力发射满足解析结果，互余角等射程", () => {
  const p = { speed: 20, angle: 45, gravity: 9.81, drag: 0 };
  const f = trajectory(p);
  assert.ok(Math.abs(f.range - 400 / 9.81) < 1e-9);
  assert.ok(Math.abs(f.peak.y - 100 / 9.81) < 1e-9);
  assert.ok(Math.abs(f.time - 20 * Math.SQRT2 / 9.81) < 1e-9);
  const a = trajectory({ ...p, angle: 25 }), b = trajectory({ ...p, angle: 65 });
  assert.ok(Math.abs(a.range - b.range) < 1e-9);
});

test("线性阻力缩短射程并压低轨迹，覆盖界面极值", () => {
  for (const angle of [5, 30, 85]) for (const speed of [1, 60]) for (const gravity of [1, 25]) {
    const still = trajectory({ speed, angle, gravity, drag: 0 });
    for (const drag of [.01, .15, 1]) {
      const f = trajectory({ speed, angle, gravity, drag });
      assert.ok(f.range > 0 && f.range < still.range);
      assert.ok(f.peak.y > 0 && f.peak.y < still.peak.y);
      assert.ok(f.at(f.time - .0001).y > 0 && f.at(f.time).y < 1e-8);
      assert.ok(f.points.every(p => Number.isFinite(p.x + p.y) && p.y >= 0));
    }
  }
});

test("线性模型使用输入重新拟合、计算误差、预测，拒绝奇异或错误数据", () => {
  const a = fitLine("1, 5\n2, 8\n3, 11");
  assert.equal(a.slope, 3);
  assert.equal(a.offset, 2);
  assert.equal(a.predict(4), 14);
  assert.equal(a.rmse, 0);
  assert.equal(a.r2, 1);
  const b = fitLine("-1，1；0 2；1 1");
  assert.equal(b.slope, 0);
  assert.ok(Math.abs(b.rmse - Math.sqrt(2 / 9)) < 1e-10);
  assert.equal(b.r2, 0);
  assert.equal(fitLine("0,1;1,1").r2, null);
  for (const raw of ["", "0,1", "1 1;1 2", "2,3;0,", "x y", "1,2,3;0,2", "NaN,0;1,2"]) assert.throws(() => fitLine(raw));
});

test("无界面轨迹可序列化，近零阻力连续，无效输入不会产生伪结果", () => {
  const input = {kind: "trajectory", speed: 20, angle: 45, gravity: 9.81, drag: 1e-15};
  const f = benchV2(input);
  assert.equal(f.points.length, 97);
  assert.ok(Math.abs(f.range - 400 / 9.81) < 1e-9);
  assert.ok(!("at" in f));
  assert.equal(JSON.parse(JSON.stringify(f)).peak.y, f.peak.y);
  assert.match(f.summary, /同高起落.*射程/);
  for (const bad of [{speed:0}, {gravity:0}, {angle:100}, {drag:-.01}, {speed:Infinity}, {gravity:"10"}])
    assert.throws(() => benchV2({...input,...bad}));
});

test("拟合接口给出可保存的预测结果，并区分插值、外推和未提供目标", () => {
  const spec = {kind: "fit", data: "1,5;2,8;3,11"};
  const model = benchV2({...spec, x:4});
  assert.equal(model.prediction.y, 14);
  assert.equal(model.prediction.outside, true);
  assert.match(model.summary, /外推/);
  assert.ok(!("predict" in model));
  assert.equal(benchV2(spec).prediction, null);
  assert.equal(benchV2({...spec, x:1.5}).prediction.outside, false);
  assert.throws(() => benchV2({...spec, x:NaN}));
  assert.throws(() => benchV2({...spec, kind:"unknown"}));
});
