// Run after npm run build:desktop. No downloads, installers, signing or cleanup.
// node scripts/pack-engine.cjs --out release/m22-engine [--model C:\Build\model] [--audio C:\Build\audio-runtime] [--whisper C:\Build\snapshot]
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { finished } = require("node:stream/promises");
const { execFileSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const app = require("../package.json");
const runtime = path.join(root, "node_modules/electron/dist");
const skip = /^(?:\.|__pycache__$|private(?:[._-]|$)|credentials?(?:[._-]|$)|secrets?(?:[._-]|$))|\.(?:download|pyc|log|pem|key|pfx|p12|tmp)(?:\.|$)/i;

function checkedSource(file, directory = false) {
  const stat = fs.lstatSync(file, {throwIfNoEntry:false});
  if (!stat || stat.isSymbolicLink() ||
      (directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) ||
      path.relative(file, fs.realpathSync.native(file)) !== "") {
    throw Error("打包来源必须是独立的普通文件或目录，不能使用链接。");
  }
  return stat;
}

// Resolve fixed source names, never enumerate an optional user-supplied
// resource directory. Hashes bind every audio dependency to the release lock.
function optionalFiles(kind, source, lock = require("./assets23.json")) {
  if (!path.isAbsolute(source) || /^[/\\]{2}/.test(source)) throw Error("请选择本机绝对目录。");
  checkedSource(source, true);
  const list = new Set();
  function take(name, optional = false) {
    if (typeof name !== "string" || !name.split("/").every(part => /^[a-zA-Z0-9_+.-]+$/.test(part) && !/^\.+$/.test(part))) {
      throw Error("资源清单中包含无效名称。");
    }
    const file = path.join(source, name);
    if (optional && !fs.lstatSync(file, {throwIfNoEntry:false})) return;
    const stat = checkedSource(file);
    list.add(name);
    return stat;
  }
  if (kind === "audio") {
    const prefix = "companion/audio-runtime/";
    const {digest} = require("../electron/runtime23.cjs");
    for (const [key, expected] of Object.entries(lock)) {
      if (!key.startsWith(prefix)) continue;
      const name = key.slice(prefix.length);
      if (!/^[0-9a-f]{64}$/.test(expected) || /\.(?:exe|bat|cmd|ps1|pth|pyc)$/i.test(name)) throw Error("音频资源清单无效。");
      take(name);
      if (digest(path.join(source, name)) !== expected) throw Error("音频依赖与发行清单不符。");
    }
    if (!list.size) throw Error("缺少音频依赖清单。");
    return [...list];
  }
  if (kind !== "model" && kind !== "whisper") throw Error("无效的资源类型。");
  for (const name of ["LICENSE", "LICENSE.md", "LICENSE.txt", "NOTICE", "NOTICE.txt"]) take(name, true);
  for (const name of ["config.json", "tokenizer.json"]) take(name);
  if (kind === "whisper") {
    take("model.bin");
    for (const name of ["vocabulary.txt", "vocabulary.json"]) take(name, true);
    return [...list];
  }
  take("tokenizer_config.json");
  for (const name of ["preprocessor_config.json", "video_preprocessor_config.json", "generation_config.json",
    "chat_template.jinja", "merges.txt", "special_tokens_map.json", "tokenizer.model", "vocab.json", "added_tokens.json"]) {
    take(name, true);
  }
  const index = "model.safetensors.index.json";
  const stat = take(index, true);
  if (stat) {
    if (stat.size > 16 * 1024 * 1024) throw Error("模型索引过大。");
    const data = JSON.parse(fs.readFileSync(path.join(source,index),"utf8"));
    const weights = data?.weight_map;
    if (!weights || typeof weights !== "object" || Array.isArray(weights) || !Object.keys(weights).length)
      throw Error("模型索引缺少权重。");
    for (const shard of new Set(Object.values(weights))) {
      if (typeof shard !== "string" || !/^model(?:(?:\.safetensors)?-\d{5}-of-\d{5})?\.safetensors$/.test(shard)) {
        throw Error("模型索引包含不受支持的权重文件。");
      }
      take(shard);
    }
  } else {
    take("model.safetensors");
  }
  return [...list];
}

// Only build-owned directories are traversed. A symlink, junction or hard
// link cannot turn a selected release file into data from another directory.
function files(base, allow = () => true, descend = () => true) {
  const result = [];
  function walk(prefix) {
    const folder = path.join(base, prefix);
    checkedSource(folder, true);
    for (const entry of fs.readdirSync(folder, {withFileTypes:true})) {
      if (skip.test(entry.name)) continue;
      const rel = prefix ? prefix + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (descend(rel)) walk(rel);
      } else if (allow(rel)) {
        checkedSource(path.join(base, rel));
        result.push(rel);
      }
    }
  }
  walk("");
  return result.sort();
}

async function main() {
  const asar = require("@electron/asar");
  const { values: args } = parseArgs({
    options: { out: { type: "string" }, model: { type: "string" }, audio: { type: "string" }, whisper: { type: "string" } }
  });
  if (!args.out) throw Error("请用 --out 指定尚未创建的输出目录。");
  const out = path.resolve(args.out);
  if (fs.existsSync(out)) throw Error("输出目录已存在，请指定新路径：" + out);
  const dist = files(path.join(root, "dist"));
  if (!dist.includes("index.html")) throw Error("请先运行 npm run build:desktop。");
  const modules = app.build.files.filter(file => file !== "dist/**/*");
  if (!modules.includes(app.main) || modules.some(f => !/^electron\/[\w.-]+\.cjs$/.test(f))) {
    throw Error("请核对 package.json 的 build.files，除了 dist 只允许显式列出的 electron/*.cjs。");
  }
  const input = ["package.json", ...modules, ...dist.map(file => "dist/" + file)].map(file => path.join(root, file));
  const metadata = {};
  for (const filename of input) {
    const stat = checkedSource(filename);
    metadata[filename] = { type: "file", stat };
  }

  const copies = new Map();
  function include(source, target, list, rename = {}) {
    for (const name of list) {
      const dest = path.join(out, target, Object.hasOwn(rename, name) ? rename[name] : name);
      if (copies.has(dest)) throw Error("输出文件重复：" + dest);
      copies.set(dest, path.join(source, name));
    }
    return list;
  }
  include(runtime, "", files(runtime, name => !name.startsWith("resources/") && name !== "version"),
    { "electron.exe": "DongBean.exe", LICENSE: "LICENSE.electron.txt" });
  // Both desktop distributors and the compiler use package.json as the
  // single allowlist. Tests, local data and stale build files stay outside.
  const { resourceFiles } = require("./compile-engine.cjs");
  for (const target of ["scripts", "engine", "companion"]) {
    const { from, names } = resourceFiles(target);
    const list = [...names];
    for (const name of list) checkedSource(path.join(from, name));
    include(from, "resources/" + target, list);
  }
  const serverRules = app.build.extraResources.find(rule => rule.to === "server");
  const serverRoot = path.join(root, serverRules.from);
  include(serverRoot, "resources/server", files(serverRoot,
    name => serverRules.filter.some(pattern => path.matchesGlob(name, pattern)),
    folder => /^(lib|scripts)(?:\/|$)/.test(folder)));

  const notices = new Map([["LICENSE", "LICENSE.dongbean.txt"], ["LICENSES", "LICENSES"],
    ["THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md"]]);
  for (const [from, name] of notices) {
    const rule = app.build.extraResources.find(item => item.from === from);
    if (rule?.to !== name) throw Error("缺少许可清单：" + from);
    const source = path.join(root, from);
    if (from === "LICENSES") {
      const list = include(source, "resources/" + name, files(source, file => /^[\w.-]+\.(?:txt|md)$/.test(file)));
      if (!list.length) throw Error("缺少第三方许可证。");
    } else {
      const dest = path.join(out, "resources", name);
      if (copies.has(dest) || !fs.lstatSync(source).isFile()) throw Error("许可文件无效：" + from);
      copies.set(dest, source);
    }
  }

  for (const [key, directory] of [["model", "model"], ["audio", "audio-runtime"], ["whisper", "whisper-base"]]) {
    const source = args[key];
    if (source === undefined) continue;
    include(source, "resources/companion/" + directory, optionalFiles(key,source));
  }
  for (const name of ["DongBean.exe", "resources/server/server.mjs",
    "resources/companion/engine.py", "resources/companion/worker.py"]) {
    if (!copies.has(path.join(out, name))) throw Error("缺少所需文件：" + name);
  }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.mkdirSync(out); // Fail atomically even if another build just took the target.
  for (const [dest, source] of copies) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    checkedSource(source);
    fs.copyFileSync(source, dest, fs.constants.COPYFILE_EXCL);
  }
  // Build a fresh pool from versioned public sources. A developer's server/data may contain personal data.
  const seed = path.join(out, "resources/server/data");
  execFileSync(process.execPath, [path.join(root, "server/scripts/import-static.mjs")], {
    cwd: root, env: { ...process.env, BROWSE_DATA_DIR: seed }, windowsHide: true
  });
  if (!fs.existsSync(path.join(seed,"browse-pool.json"))) throw Error("未创建公开站点池");
  const hash = require("node:crypto").createHash("sha256").update(fs.readFileSync(path.join(seed,"browse-pool.json"))).digest("hex");
  fs.writeFileSync(path.join(seed, "..", "public-seed.sha256"), hash + "\n", {flag:"wx"});
  const archive = path.join(out, "resources/app.asar");
  await finished(await asar.createPackageFromFiles(root, archive, input, metadata));
  for (const file of [app.main, "dist/index.html"]) asar.statFile(archive, file);
  console.log("DongBean " + app.version + " · " + input.length + " 个归档文件，" + copies.size + " 个外部文件");
  console.log(path.join(out, "DongBean.exe"));
}

module.exports = {optionalFiles, checkedSource};
if (require.main === module) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
