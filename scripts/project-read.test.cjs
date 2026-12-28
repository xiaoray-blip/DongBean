const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createReader } = require("../electron/projectRead.cjs");

function fixture(t) {
  const base = path.resolve(os.tmpdir());
  const temp = fs.mkdtempSync(path.join(base, "dongbean-project-test-"));
  t.after(() => {
    assert.equal(path.dirname(temp), base);
    assert.match(path.basename(temp), /^dongbean-project-test-\w+$/);
    fs.rmSync(temp, { recursive: true, force: true });
  });
  const root = path.join(temp, "demo");
  fs.mkdirSync(root);
  const dialog = {
    async showOpenDialog(_win, options) {
      assert.ok(options.properties.includes("openDirectory"));
      return { canceled: false, filePaths: [root] };
    }
  };
  function put(name, content = "example") {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
    return file;
  }
  return { reader: createReader(dialog), dialog, root, put };
}
test("目录登记未交接时不会消耗其他面板的目录配额",async t=>{
  const {reader,put}=fixture(t);
  put("demo.js");
  const first=await reader.pick(null);
  for(let i=0;i<21;i++)await assert.rejects(reader.pick(null,()=>{throw Error("停止")}));
  const next=await reader.pick(null);
  assert.ok(reader.close(next.sessionId));
  assert.ok(reader.close(first.sessionId));
});
test("目录授权等待或文件读取失效时只终止本次工作，不生成迟到的观察记录",async t=>{
  const {reader,put}=fixture(t);
  put("sample.ts");
  const a=new AbortController(),b=new AbortController();
  const records=[];
  const observe=event=>records.push(event);
  const pick=reader.pick({},observe,{signal:a.signal});
  a.abort();
  await assert.rejects(pick);
  const {sessionId}=await reader.pick({},observe);
  assert.equal(records.length,1);
  const read=reader.read(sessionId,["sample.ts"],observe,{signal:b.signal});
  b.abort();
  await assert.rejects(read);
  assert.equal(records.length,1);
  assert.match((await reader.read(sessionId,["sample.ts"],observe)).text,/example/);
  assert.equal(records.length,2);
  reader.reset();
});

test("选目录只列相对路径和字节数，排除敏感文件、隐藏项和构建依赖", async t => {
  const { reader, put } = fixture(t);
  put("README.md", "你好");
  put("src/main.tsx");
  put("hardware/memory.sv");
  for (const name of [
    ".env", ".env.local", ".git/HEAD.txt", "src/.hidden/memo.txt", "src/.secret.txt",
    "secret.ts", "private/memo.txt", "config.py", "src/app.config.ts", "config/README.md",
    "key.txt", "password.txt", "credentials.json", "src/service-account.ts", "accessToken.ts",
    "settings.json", "id_rsa", "key.pem", "tool.exe", "dependency.zip", "dist/main.js", "bundle.min.js",
    "node_modules/p/lib.ts", "Vendor/module.js", "build/README.txt", "src/target/app.js"
  ]) put(name);
  put("oversized.txt", "a".repeat(512 * 1024 + 1));
  put("empty.py", "");
  const { files, label } = await reader.pick({});
  assert.equal(label, "demo");
  assert.deepEqual(files.map(f => f.name).sort(), ["README.md", "hardware/memory.sv", "src/main.tsx"]);
  assert.deepEqual(files.find(f => f.name === "README.md"), { name: "README.md", size: 6 });
});

test("仅导入显式勾选的内容，保持顺序和相对路径标题", async t => {
  const { reader, put } = fixture(t);
  put("docs/说明.md", "第一份\n补充");
  put("src/main.py", "print(6)");
  put("src/other.ts", "not selected");
  const { sessionId } = await reader.pick({});
  const answer = await reader.read(sessionId, ["src/main.py", "docs/说明.md"]);
  assert.equal(answer.name, "demo · 2 个文件");
  assert.equal(answer.text, "── src/main.py ──\nprint(6)\n\n── docs/说明.md ──\n第一份\n补充");
});

test("取消或关闭后立即撤回，拒绝绝对路径、越界、未知或重复名称", async t => {
  const { reader, put, dialog } = fixture(t);
  const full = put("start.js");
  await assert.rejects(reader.read(["start.js"]));
  const { sessionId } = await reader.pick({});
  put("new.js");
  for (const bad of [null, [], ["start.js","start.js"], [123], ["../start.js"], ["new.js"], [full], ["./start.js"]])
    await assert.rejects(reader.read(sessionId, bad));
  const pending = reader.read(sessionId, ["start.js"]);
  reader.reset();
  await assert.rejects(pending);
  await assert.rejects(reader.read(sessionId, ["start.js"]));
  const fresh = await reader.pick({});
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  assert.equal(await reader.pick({}), null);
  await assert.rejects(reader.read(["start.js"]));
  assert.ok((await reader.read(fresh.sessionId,["start.js"])).text.includes("example"));
  assert.equal(reader.close(fresh.sessionId),true);
  await assert.rejects(reader.read(fresh.sessionId,["start.js"]));
});

test("选完后替换文件、二进制和非法编码均拒绝", async t => {
  const { reader, put } = fixture(t);
  put("bad.txt", Buffer.from([0xff, 0x10]));
  put("binary.md", "test\0data");
  put("valid.ts", "a");
  const { files, sessionId } = await reader.pick({});
  assert.equal(files.length, 3);
  put("valid.ts", "changed");
  for (const f of files) await assert.rejects(reader.read(sessionId,[f.name]));
});

test("目录链接与硬链接排除，选择后将目录换成链接也不能读取", async t => {
  const { reader, put, root } = fixture(t);
  const external = put("../elsewhere/note.md", "unselected");
  fs.linkSync(external, path.join(root, "copy.md"));
  const link = (from, to) => fs.symlinkSync(from, to, process.platform === "win32" ? "junction" : "dir");
  link(path.dirname(external), path.join(root, "linked"));
  put("src/note.md", "selected");
  const { files, sessionId } = await reader.pick({});
  assert.deepEqual(files.map(f => f.name), ["src/note.md"]);
  fs.renameSync(path.join(root, "src"), path.join(root, "old"));
  link(path.dirname(external), path.join(root, "src"));
  await assert.rejects(reader.read(sessionId,["src/note.md"]));
});

test("限制勾选 8 个，总量 8 万字；长文件取节选并保留每个标题", async t => {
  const { reader, put } = fixture(t);
  const names = Array.from({ length: 9 }, (_, i) => "page" + i + ".md");
  for (const name of names) put(name, "🍃".repeat(20000));
  const { sessionId } = await reader.pick({});
  await assert.rejects(reader.read(sessionId,names));
  const report = await reader.read(sessionId,names.slice(0, 8));
  assert.ok(report.text.length <= 80000);
  for (const name of names.slice(0, 8)) assert.ok(report.text.includes(name));
  assert.ok(report.text.includes("仅导入前段"));
  assert.equal(Buffer.from(report.text).toString("utf8"), report.text);
});

test("多面板授权各自绑定目录，同名文件不会串读，关闭仅撤销对应会话",async t=>{
  const { reader, put, dialog } = fixture(t);
  put("main.ts","alpha");
  const alt=path.dirname(put("../second/main.ts","beta"));
  const first=await reader.pick({});
  dialog.showOpenDialog=async()=>({canceled:false,filePaths:[alt]});
  const second=await reader.pick({});
  assert.notEqual(first.sessionId,second.sessionId);
  for(const id of [null,"",undefined,first.label,[first.sessionId],"missing"]){
    assert.equal(reader.close(id),false);
    await assert.rejects(reader.read(id,["main.ts"]),/授权/);
  }
  assert.equal((await reader.read(first.sessionId,["main.ts"])).text,"── main.ts ──\nalpha");
  const pending=reader.read(first.sessionId,["main.ts"]);
  assert.equal(reader.close(first.sessionId),true);
  await assert.rejects(pending);
  assert.equal(reader.close(first.sessionId),false);
  await assert.rejects(reader.read(first.sessionId,["main.ts"]));
  assert.equal((await reader.read(second.sessionId,["main.ts"])).text,"── main.ts ──\nbeta");
});

test("过期授权失效；全局撤回同时废弃未完成的目录选择",async t=>{
  const {dialog,put}=fixture(t);
  put("main.ts");
  let now=100;
  const reader=createReader(dialog,()=>now);
  const a=await reader.pick({});
  now+=15*60*1000;
  await assert.rejects(reader.read(a.sessionId,["main.ts"]),/过期/);
  const b=await reader.pick({});
  assert.notEqual(a.sessionId,b.sessionId);
  const pending=reader.pick({});
  reader.reset();
  assert.equal(await pending,null);
  await assert.rejects(reader.read(b.sessionId,["main.ts"]),/授权/);
});
