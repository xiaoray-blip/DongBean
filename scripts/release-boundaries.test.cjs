"use strict";
const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {createHash} = require("node:crypto");
const {optionalFiles} = require("./pack-engine.cjs");
const {seedDesktopPool} = require("../electron/desktopServices.cjs");
const root = path.resolve(__dirname, "..");
const marker = "synthetic-user-record";
const hash = input => createHash("sha256").update(input).digest("hex");

function fixture(t) {
  const temp = fs.realpathSync.native(os.tmpdir());
  const dir = fs.mkdtempSync(path.join(temp, "dongbean-boundary-"));
  t.after(() => {
    assert.equal(path.dirname(fs.realpathSync.native(dir)), temp);
    assert.match(path.basename(dir), /^dongbean-boundary-[\w-]{6}$/);
    fs.rmSync(dir, {recursive:true, force:true});
  });
  function put(name, body = marker) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), {recursive:true});
    fs.writeFileSync(file, body);
    return file;
  }
  return {dir, put};
}

test("only the reviewed standalone server import closure is deployable, never data or links", async t => {
  const {serverFiles} = await import("../server/lib/deployManifest.mjs");
  const files = serverFiles(root);
  const closure = new Set(["server/server.mjs", "server/package.json"]);
  const {dir, put} = fixture(t);
  for (const file of closure) {
    const code = fs.readFileSync(path.join(root, file), "utf8");
    put(file, code);
    for (const match of code.matchAll(/["'](\.\.?\/[\w./-]+\.mjs)["']/g))
      closure.add(path.posix.join(path.posix.dirname(file), match[1]));
  }
  assert.deepEqual(new Set(files), closure);
  for (const extra of ["server/data/browse-pool.json", "server/lib/local.mjs", "server/lib/user.csv",
    "server/lib/subfolder/custom.mjs", "server/lib/recovery.json", "server/lib/history.db"]) put(extra);
  assert.deepEqual(serverFiles(dir), files);
  const member = path.join(dir, "server/lib/store.mjs");
  fs.unlinkSync(member);
  fs.linkSync(put("extra.txt"), member);
  assert.throws(() => serverFiles(dir), /unlinked/);
});

test("optional assets ignore private sidecars, unreferenced weights and training settings", t => {
  const {dir, put} = fixture(t);
  const index = "model.safetensors.index.json";
  const shard = "model.safetensors-00001-of-00001.safetensors";
  const required = ["config.json", "tokenizer.json", "tokenizer_config.json", shard, index];
  for (const name of required) put(name,"{}");
  put(index, JSON.stringify({weight_map:{layer:shard}}));
  for (const name of ["adapter_model.safetensors", "training_config.json", "adapter_config.json", "model.safetensors",
    "model-00001-of-00002.safetensors", "README.md", "notes.docx", "audio/recording.wav", "audio/notes.json",
    "audio/log.db", "audio/settings.py", "audio/user.dll", "audio/runs.txt", "audio/checkpoint.bin"]) put(name);
  assert.deepEqual(new Set(optionalFiles("model", dir)), new Set(required));
  for (const invalid of ["adapter_model.safetensors","../model.safetensors","audio/checkpoint.bin"]) {
    put(index, JSON.stringify({weight_map:{layer:invalid}}));
    assert.throws(()=>optionalFiles("model", dir));
  }
  const locked = {"companion/audio-runtime/audio/handler.py":hash("trusted")};
  const entry = put("audio/handler.py", "trusted");
  assert.deepEqual(optionalFiles("audio", dir, locked), ["audio/handler.py"]);
  put("audio/handler.py");
  assert.throws(() => optionalFiles("audio",dir,locked), /发行清单/);
  fs.unlinkSync(entry);
  fs.linkSync(put("other.py", "trusted"),entry);
  assert.throws(() => optionalFiles("audio",dir,locked), /链接/);
});

test("development ignores mutable server data and imports only known public sources", async t => {
  const {dir,put} = fixture(t);
  for (const file of ["server/scripts/import-static.mjs", "server/lib/store.mjs", "server/lib/cn-filter.mjs"])
    put(file,fs.readFileSync(path.join(root,file)));
  put("server/data/browse-pool.json",JSON.stringify({sites:[{href:"https://private.example/", title:marker}]}));
  put("src/lib/homeBrowseSitePoolData.ts","");
  put("src/lib/catalog.ts","");
  for (let i=1;i<=5;i++) put("public/browse-sites/batch-"+i+".json",
    JSON.stringify({sites:[{href:"https://public.example/",title:"Test site",performance:{user:marker}}]}));
  put("public/browse-sites/batch-6.json",marker);
  const dataDir = path.join(dir,"fresh");
  const serverDir = path.join(dir,"server");
  const target = path.join(dataDir,"browse-pool.json");
  await seedDesktopPool({packaged:false,serverDir,dataDir});
  const text = fs.readFileSync(target,"utf8");
  assert.ok(text.includes("Test site"));
  assert.equal(text.includes(marker),false);
  put("fresh/browse-pool.json","existing");
  await seedDesktopPool({packaged:false,serverDir,dataDir});
  assert.equal(fs.readFileSync(target,"utf8"),"existing");
  const release = path.join(dir,"release");
  await seedDesktopPool({packaged:true,serverDir,dataDir:release});
  assert.equal(fs.existsSync(path.join(release,"browse-pool.json")),false);
  put("server/public-seed.sha256",hash(text));
  await seedDesktopPool({packaged:true,serverDir,dataDir:release});
  assert.equal(fs.existsSync(path.join(release,"browse-pool.json")),false);
  put("server/data/browse-pool.json",text);
  await seedDesktopPool({packaged:true,serverDir,dataDir:release});
  assert.equal(fs.readFileSync(path.join(release,"browse-pool.json"),"utf8"),text);
});
