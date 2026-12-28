"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { build: { extraResources } } = require("../package.json");
const root = path.resolve(__dirname, "..");
const sources = {
  engine: ["release/engine", /^(?:[\w-]+\.(?:cjs|c|exe|sha256|ps1)|companion\/[\w-]+\.py)$/],
  companion: ["tools/companion", /^[\w-]+\.py$/],
  scripts: ["electron/scripts", /^[\w-]+\.ps1$/]
};

// Explicit file names only. The build tree may contain unrelated old
// versions, private model assets or test-only Python modules.
function resourceFiles(target) {
  const item = extraResources.find(rule => rule.to === target);
  const [from, allowed] = sources[target];
  if (item?.from !== from || !Array.isArray(item.filter) || !item.filter.length ||
      new Set(item.filter).size !== item.filter.length ||
      item.filter.some(name => !allowed.test(name) || /(?:^|\/)test_/.test(name))) {
    throw Error("请检查打包清单：" + target);
  }
  return { from: path.join(root, from), names: new Set(item.filter) };
}

async function compile(out) {
  const { build } = require("./engine-build.cjs");
  const { names } = resourceFiles("engine");
  const generated = new Map([["core.cjs", "coreV2.ts"], ["serviceAgent.cjs", "serviceAgent.ts"]]);
  fs.mkdirSync(path.join(out, "companion"), { recursive: true });
  for (const [name, source] of generated) {
    if (!names.delete(name)) throw Error("引擎入口不在打包清单：" + name);
    const code = await build(path.join(root, "src/lib", source));
    fs.writeFileSync(path.join(out, name), code);
  }
  for (const name of ["windowsV5.exe", "windowsV5.sha256"]) {
    if (!names.delete(name)) throw Error("缺少本机组件清单：" + name);
  }
  for (const name of names) {
    const source = name === "engine.cjs" ? "scripts" : name.startsWith("companion/") ? "tools" : "electron";
    const file = path.join(root, source, name);
    if (!fs.lstatSync(file).isFile()) throw Error("引擎源文件无效：" + name);
    fs.copyFileSync(file, path.join(out, name));
  }
  require("../electron/buildWindowsV5.cjs").buildWindows(out);
}

if (require.main === module) {
  compile(path.resolve(process.argv[2] || "release/engine")).catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
module.exports = { compile, resourceFiles };
