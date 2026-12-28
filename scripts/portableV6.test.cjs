"use strict";
const assert=require("node:assert/strict"),{test}=require("node:test");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const cp=require("node:child_process");
const {createPortable,portableActions}=require("../electron/portableV6.cjs");
const {createPrograms}=require("../electron/programsV4.cjs");
const {createConnectors}=require("../electron/connectorsV5.cjs");
const sample=(name,text)=>({name,base64:Buffer.from(text).toString("base64")});
const documents=["md","tsv","ics","ris","bib"].map(ext=>sample("示例."+ext,"sample\n"));
const [installed]=createPrograms(["archive"]).describe();
const windows={skip:process.platform!=="win32"&&"此测试只使用 Windows 格式的安装路径"};
const live={skip:!installed.available&&"需本机安装已收录的 7-Zip"};
function fixture(t){
  const dir=fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()),"dongbean-fixture-"));
  const created=[];
  t.after(()=>{
    for(const file of created)fs.unlinkSync(file);
    fs.rmdirSync(dir);
  });
  return (name,data)=>{
    const file=path.join(dir,name);
    if(data===undefined)fs.copyFileSync(path.join(path.dirname(installed.binary),name),file,fs.constants.COPYFILE_EXCL);
    else fs.writeFileSync(file,data,{flag:"wx"});
    created.push(file);
    return file;
  };
}
function observe(t){
  const spawn=cp.spawn,calls=[];
  t.mock.method(cp,"spawn",(binary,args,opts)=>{
    const root=path.dirname(binary);
    calls.push({binary,root,args,opts,entries:fs.readdirSync(root)});
    return spawn(binary,args,opts);
  });
  return calls;
}
test("只接受宿主选择的本机路径，禁止从动作或输入传入命令、参数、证书、散列或新的程序类型",async()=>{
  assert.ok(Object.isFrozen(portableActions));
  assert.deepEqual(portableActions,["syntax","diff","archive","chart","movie","audio","waveform"]);
  for(const node of [0,null,[],"node.exe","C:node.exe","/bin/node.exe","C:/node.bat","C:/node.exe:ads",
    "C:/node.exe --eval","C:/a/../node.exe","C:/a. /node.exe","C:/a ./node.exe","C://node.exe",
    "C:/a\u202e/node.exe","C:/a\n/node.exe","//host/share/node.exe","\\\\?\\C:\\node.exe","C:/git.exe"]){
    assert.throws(()=>createPortable({node}));
  }
  for(const config of [null,[],false,"node",new Map(),{command:"node.exe"},{__proto__:{node:"C:/node.exe"}},
    {args:[]},{publisher:"OpenJS Foundation"},{sha256:"a".repeat(64)},JSON.parse('{"__proto__":{}}'),
    {node:{binary:"C:/node.exe"}},{[Symbol("k")]:true}]){
    assert.throws(()=>createPortable(config));
  }
  let read=false;
  assert.throws(()=>createPortable({get node(){read=true;return "C:/node.exe"}}));
  assert.equal(read,false);
  const forged={resolve:()=>({binary:"C:/node.exe"}),run:()=>1};
  assert.throws(()=>createPrograms(["syntax"],forged));
  assert.throws(()=>createConnectors(["audio"],forged));
  const p=createPortable(),native=createPrograms([],p);
  assert.ok(Object.isFrozen(p));
  assert.equal(p.resolve("syntax"),null);
  await assert.rejects(p.probe("syntax",native),/授权/);
  await assert.rejects(p.probe("shell",native),/不支持/);
  await assert.rejects(p.probe("syntax",native,AbortSignal.abort()),/abort/i);
});
test("自选程序丢失时拒绝，不悄悄回退到固定安装，未选择族沿用旧接口",()=>{
  const selections={node:"C:/DongBeanMissing/for-test/node.exe",ffmpeg:"C:/DongBeanMissing/for-test/ffmpeg.exe"};
  const p=createPortable(selections);
  selections.node="C:/Program Files/nodejs/node.exe";
  const native=createPrograms(["syntax","archive"],p),media=createConnectors(["chart","movie","waveform","audio"],p);
  assert.deepEqual(native.describe("archive"),[installed]);
  for(const desc of [...native.describe("syntax"),...media.describe()]){
    assert.equal(desc.available,false);assert.equal(desc.custom,true);
    assert.match(desc.binary,/DongBeanMissing/);
    assert.equal(desc.fingerprint,"");
  }
  assert.throws(()=>native.plan("syntax",[sample("x.js","1")]),/程序版本/);
  assert.throws(()=>media.plan("chart",[sample("a.txt","1,2")]),/版本/);
  assert.throws(()=>native.plan("syntax",[{...sample("x.js","1"),args:["--eval"]}]),/允许/);
});
test("仅名称相同的假安装不会执行，也不启动外部验签进程或网络查询",windows,t=>{
  const calls=observe(t),file=fixture(t);
  const exec=t.mock.method(cp,"execFileSync",()=>{throw Error()});
  const portable=createPortable({node:file("node.exe","not-an-exe"),sevenZip:file("7za.exe","not-an-exe"),
    ffmpeg:file("ffmpeg.exe","not-an-exe"),git:file("git.exe","not-an-exe")});
  for(const action of portableActions)assert.equal(portable.resolve(action).available,false);
  assert.equal(calls.length,0);
  assert.equal(exec.mock.callCount(),0);
});
test("选择安装时核验 DLL 组合，隔离运行合成任务后才打包资料，每一步只拷贝信任的程序和 DLL",live,async t=>{
  const file=fixture(t),binary=file("7z.exe");
  file("7z.dll");file("unlisted.dll","ignored");file("7z.exe.manifest","ignored");
  const calls=observe(t),portable=createPortable({sevenZip:binary}),app=createPrograms(["archive"],portable);
  const [desc]=app.describe();
  assert.ok(desc.custom&&desc.available&&!desc.probed);
  assert.equal(desc.dependencies,1);assert.equal(desc.trust,"catalog");
  assert.equal(desc.publisher,null);
  const p=app.plan("archive",documents);
  assert.ok(Object.isFrozen(p));
  await assert.rejects(app.run({...p,binary:installed.binary}),/无效/);
  await assert.rejects(createPrograms(["archive"],portable).run(p),/无效/);
  assert.equal(calls.length,0);
  const result=await app.run(p);
  assert.equal(result.format,"zip");
  assert.equal(app.describe()[0].probed,true);
  assert.equal(calls.length,6);
  assert.ok(calls[0].args.includes("01.txt")&&!calls[0].args.includes("01.md"));
  assert.ok(calls[3].args.includes("01.md")&&calls[3].args.includes("03.ics")&&calls[3].args.includes("04.ris")&&calls[3].args.includes("05.bib"));
  await assert.rejects(app.run(p),/无效/);
  await app.run(app.plan("archive",documents));
  assert.equal(calls.length,9);
  for(const call of calls){
    assert.notEqual(call.binary,binary);
    assert.match(path.basename(call.root),/^dongbean-portable-[a-z0-9_-]{6}$/i);
    assert.deepEqual(call.entries.sort(),["7z.dll","7z.exe"]);
    assert.equal(call.opts.shell,false);
    assert.equal(call.opts.windowsHide,true);
    assert.notEqual(call.opts.cwd,call.root);
    assert.equal(fs.existsSync(call.opts.cwd),false);
    assert.equal(fs.existsSync(call.root),false);
  }
});
test("取消或过期计划不可重放，合成验证失败时不触碰目标输入",live,async t=>{
  const portable=createPortable({sevenZip:installed.binary}),app=createPrograms(["archive"],portable);
  const generate=()=>app.plan("archive",documents);
  const observed=[];
  t.mock.method(cp,"spawn",(bin,args,opts)=>{
    observed.push({dir:path.dirname(bin),files:fs.readdirSync(opts.cwd)});
    throw Error("模拟启动失败");
  });
  const p=generate();
  await assert.rejects(app.run(p,AbortSignal.abort()));
  await assert.rejects(app.run(p),/无效/);
  const expired=generate();
  const clock=t.mock.method(Date,"now",()=>expired.until);
  await assert.rejects(app.run(expired),/无效/);
  clock.mock.restore();
  assert.equal(observed.length,0);
  await assert.rejects(app.run(generate()),/模拟启动失败/);
  assert.equal(observed.length,1);
  assert.deepEqual(observed[0].files.sort(),["01.txt","02.txt","manifest.json"]);
  assert.equal(fs.existsSync(observed[0].dir),false);
  assert.equal(app.describe()[0].probed,false);
});
test("更换安装文件、DLL 或文件身份后立即失效，恢复内容也须由宿主重新授权",live,async t=>{
  const file=fixture(t),binary=file("7z.exe"),dll=file("7z.dll"),calls=observe(t);
  for(const changed of [dll,binary]){
    const make=()=>createPrograms(["archive"],createPortable({sevenZip:binary}));
    const app=make(),p=app.plan("archive",documents);
    const orig=fs.readFileSync(changed);
    const replacement=Buffer.from(orig);replacement[80]^=1;
    fs.writeFileSync(changed,replacement);
    await assert.rejects(app.run(p),/依赖已改变/);
    assert.equal(make().describe()[0].available,false);
    fs.writeFileSync(changed,orig);
    assert.equal(app.describe()[0].available,false);
    const another=make(),pending=another.plan("archive",documents);
    fs.utimesSync(changed,946684800,946684800);
    await assert.rejects(another.run(pending),/依赖已改变/);
  }
  assert.equal(calls.length,0);
});

test("openEngine 只在宿主授权和用户确认后试运行，复用相同指纹的联调结果",async t=>{
  const base=fs.realpathSync.native(os.tmpdir()),root=fs.mkdtempSync(path.join(base,"dongbean-access-"));
  t.after(()=>{
    const real=fs.realpathSync.native(root);
    assert.equal(real,root);assert.equal(path.dirname(real),base);
    assert.match(path.basename(real),/^dongbean-access-[A-Za-z0-9_-]{6}$/);
    fs.rmSync(real,{recursive:true,maxRetries:5,retryDelay:160});
  });
  await require("./compile-engine.cjs").compile(root);
  const {openEngine}=require(path.join(root,"engine.cjs"));
  const host=(sub,options)=>{
    const session=openEngine(options);
    sub.after(()=>session.close());
    const run=(op,extra={})=>session.dispatch({op,...extra});
    const confirm=proposal=>run("confirm",{token:proposal.token});
    return {run,confirm,probe:(action="archive",extra={})=>run("probeProgram",{action,...extra})};
  };
  await t.test("授权不可通过管道请求添加，不接受隐私调用、文件、命令和自选参数",async sub=>{
    assert.throws(()=>openEngine({programs:["archive"],portable:{sevenZip:"7z.exe"}}));
    const disabled=host(sub,{portable:{sevenZip:"C:/Denied/7z.exe"}});
    await assert.rejects(disabled.probe(),/授权/);
    assert.deepEqual(await disabled.run("programs"),[]);
    const calls=observe(sub),engine=host(sub,{programs:["archive","sheet"]});
    for(const action of ["sheet","diff","toString","__proto__","shell"])await assert.rejects(engine.probe(action),/授权/);
    for(const extra of [{args:["--version"]},{binary:"C:/Node/node.exe"},{files:[]},{input:"abc"},
      {private:true},{portable:{}},{programs:["syntax"]},{inputs:[documents[0]]},{write:true}]){
      await assert.rejects(engine.probe("archive",extra));
    }
    assert.equal(calls.length,0);
  });
  await t.test("缺省版本也能试运行，预览、撤销、停止、拒绝审批和错误令牌都不启动进程",live,async sub=>{
    let allowed=false;
    const decisions=[],calls=observe(sub);
    const engine=host(sub,{programs:["archive"],approveDesktop:async(kind,preview)=>{
      decisions.push({kind,preview});
      return allowed;
    }});
    const discarded=await engine.probe();
    assert.equal(discarded.kind,"probeProgram");
    assert.match(discarded.preview.notice,/合成/);
    await engine.run("discard");
    await assert.rejects(engine.confirm(discarded));
    const stopped=await engine.probe();
    await engine.run("stop");
    await assert.rejects(engine.confirm(stopped));
    const rejected=await engine.probe();
    await assert.rejects(engine.confirm({token:rejected.token+"-forged"}));
    await assert.rejects(engine.confirm(rejected),/取消/);
    await assert.rejects(engine.confirm(rejected));
    assert.equal(calls.length,0);assert.equal(decisions.length,1);
    allowed=true;
    const proposal=await engine.probe("archive",{request:"check-test"});
    proposal.preview.binary="C:/Fake/7z.exe";proposal.preview.action="syntax";
    const receipt=await engine.confirm(proposal);
    assert.equal(receipt.custom,false);assert.equal(receipt.passed,true);
    assert.equal(receipt.fingerprint,installed.fingerprint);
    assert.equal(decisions.at(-1).kind,"probeProgram");
    assert.equal(decisions.at(-1).preview.binary,installed.binary);
    assert.equal(calls.length,3);
    assert.ok(calls.every(({binary})=>binary===installed.binary));
    await assert.rejects(engine.confirm(proposal));
    assert.equal(calls.length,3);
  });
  await t.test("宿主审批过程中篡改 DLL 即刻取消，禁止使用缺省安装兜底",live,async sub=>{
    const file=fixture(sub),sevenZip=file("7z.exe"),dll=file("7z.dll"),calls=observe(sub);
    const engine=host(sub,{programs:["archive"],portable:{sevenZip},
      approveDesktop:async()=>{fs.appendFileSync(dll,"changed");return true}});
    const proposal=await engine.probe();
    assert.ok(proposal.preview.custom);
    await assert.rejects(engine.confirm(proposal),/未授权|匹配|改变/);
    assert.equal((await engine.run("programs"))[0].available,false);
    await assert.rejects(engine.probe(),/未授权|匹配|改变/);
    assert.equal(calls.length,0);
  });
  await t.test("试运行不读取交接文件，真实工作重查内容，报告归档受写入许可限制",live,async sub=>{
    const folder=fs.mkdtempSync(path.join(root,"material-"));
    const names=documents.map(d=>d.name);
    const file=fixture(sub),sevenZip=file("7z.exe");file("7z.dll");
    const calls=observe(sub),approvals=[];
    const engine=host(sub,{programs:["archive"],portable:{sevenZip},
      handoff:{directory:folder,inputs:names,write:false},
      approveDesktop:async(kind,preview)=>{approvals.push({kind,preview});return true}});
    const initial=(await engine.run("programs"))[0];
    assert.equal(initial.probed,false);
    const proof=await engine.confirm(await engine.probe());
    assert.deepEqual(proof.checks,["pack","verify-archive","verify-manifest"]);
    assert.ok(proof.custom&&proof.passed);
    assert.equal(proof.fingerprint,initial.fingerprint);
    assert.equal((await engine.run("programs"))[0].probed,true);
    assert.deepEqual(fs.readdirSync(folder),[]);
    assert.equal(calls.length,3);
    for(const doc of documents)fs.writeFileSync(path.join(folder,doc.name),Buffer.from(doc.base64,"base64"));
    const act=(extra={})=>engine.run("program",{action:"archive",files:names,...extra});
    await assert.rejects(act({args:["--help"]}));
    await assert.rejects(act({files:["other.md"]}));
    await assert.rejects(act({write:true}));
    const changed=await act();
    fs.appendFileSync(path.join(folder,names[0]),"changed");
    await assert.rejects(engine.confirm(changed),/改变/);
    assert.equal(calls.length,3);
    const result=await engine.confirm(await act());
    assert.equal(result.format,"zip");assert.equal(result.receipt,null);
    assert.ok(Buffer.from(result.base64,"base64").includes("manifest.json"));
    assert.equal(calls.length,6);
    assert.ok(calls.every(({binary})=>binary!==sevenZip&&binary!==installed.binary));
    assert.deepEqual(approvals.map(p=>p.kind),["probeProgram","program"]);
    assert.equal(approvals[1].preview.inputs.length,names.length);
    assert.equal(approvals[1].preview.fingerprint,proof.fingerprint);
    assert.deepEqual(fs.readdirSync(folder).sort(),[...names].sort());
  });
  await t.test("由主引擎把同一份合成论文记录转成五种软件的格式，交给自选 7-Zip 验证并归档",live,async sub=>{
    const formats=["ris","bibtex","csl","table","markdown"];
    const engine=host(sub,{programs:["archive",...formats],portable:{sevenZip:installed.binary}});
    const text=JSON.stringify([{title:"合成图书记录",author:"Example, A",year:2026,doi:"10.1000/a.1"}]);
    const draft=await engine.run("desktopTransfer",{source:{text},programs:formats,archive:true});
    assert.equal(draft.preview.archive.custom,true);
    assert.equal(draft.preview.archive.probed,false);
    const {files}=await engine.confirm(draft);
    assert.deepEqual(files.map(f=>f.format),["ris","bib","json","tsv","md","zip"]);
    assert.ok(Buffer.from(files.at(-1).base64,"base64").includes("manifest.json"));
    assert.equal((await engine.run("programs")).find(a=>a.action==="archive").probed,true);
    await assert.rejects(engine.confirm(draft));
  });
});
