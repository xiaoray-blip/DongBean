"use strict";
const {test, before} = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {build} = require("./engine-build.cjs");

const root = path.resolve(__dirname, "..");
async function load(name) {
  const mod = {exports: {}};
  const source = await build(path.resolve(root, "src/lib", name + ".ts"));
  new Function("module", "require", source)(mod, require);
  return mod.exports;
}
let forge, dev;
before(async () => { [forge, dev] = await Promise.all([load("forge22"), load("dev22")]); });

test("构建入口拒绝相对路径、项目外路径和主进程文件", async () => {
  for (const value of ["src/lib/dev22.ts", path.resolve(root, "../external.ts"), __filename,
    path.resolve(root, "electron/main.cjs"), path.resolve(root, "src/lib/dev22.ts:other.ts")]) {
    await assert.rejects(build(value), /入口/);
  }
});

test("无页面运行工具自测与真实指标比对，用户输入原样传到来宾环境", async () => {
  const value = forge.seedTool22("目标与实测对比");
  const report = await forge.checkGenerated22(value);
  assert.ok(report.pass && report.results.length > 0);
  assert.equal(await forge.runTool22(value, "延迟,100,105"), "延迟 · +5.00% · 通过");
  const input = '引用");throw Error("仍是数据");';
  const tool = {...forge.describeTool22(forge.seedTool22("文本")),
    code: "return [input, typeof process, typeof require, typeof fetch, typeof self, typeof parentPort].join('|')"};
  assert.equal(await forge.tryTool22(tool, [input]), input + "|undefined".repeat(5));
});

test("显式选择 8 周期仿真示例，波形交给项目 JS 分析，错误预期会失败", async () => {
  const value = dev.createDev22("rtl");
  const csv = await dev.runDev22(value, "");
  assert.match(csv, /^param,cycle,rst,en,a,b,sum,odd/);
  const program = dev.saveDev22({...dev.readDev22(value), entry:"check.js"});
  assert.deepEqual(JSON.parse(await dev.runDev22(program, csv)), {samples: 8, max: 65088});
  await assert.rejects(dev.runDev22(value, "rst,en,a,b,expect_sum\n0,1,1,2,1"), /应为 1，实际 2/);
});

test("项目内模块与参数扫描可用，宿主模块不可用", async () => {
  const value = dev.createDev22("js");
  assert.match(await dev.runDev22(value, "1,2,3"), /param = 4\n[^=]*"mean": 8/);
  const project = dev.readDev22(value);
  project.files[0].text = "return require('node:fs')";
  await assert.rejects(dev.runDev22(dev.saveDev22(project), ""), /仅可读取项目内/);
});

test("来宾死循环触发时限，正在执行的任务可取消并且不影响后续运行", async () => {
  const tool = {...forge.describeTool22(forge.seedTool22("文本")),code:"while(true){}"};
  await assert.rejects(forge.tryTool22(tool, [""]), /250 ms|运行超时/);
  const controller = new AbortController();
  const pending = forge.tryTool22(tool, [""], controller.signal);
  const timer = setTimeout(() => controller.abort(), 15);
  try { await assert.rejects(pending, /已停止/); } finally { clearTimeout(timer); }
  assert.equal(await forge.tryTool22({...tool, code: "return input.toUpperCase()"}, ["ok"]), "OK");
});
