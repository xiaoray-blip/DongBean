"use strict";
const assert=require("node:assert/strict");
const {test}=require("node:test");
const cp=require("node:child_process");
const path=require("node:path"),fs=require("node:fs"),os=require("node:os");
const {randomBytes,createHash}=require("node:crypto");
const {EventEmitter,getEventListeners}=require("node:events");
const {PassThrough}=require("node:stream");
const {createPrograms}=require("../electron/programsV4.cjs");
const hash=b=>createHash("sha256").update(b).digest("hex");
const doc=(name,text)=>({name,base64:Buffer.from(text).toString("base64")});
const pair=[doc("实验甲.sv","module demo;\nassign y = 1;\nendmodule\n"),
  doc("实验乙.sv","module demo;\nassign y = 0;\nendmodule\n")];
const enabled=createPrograms(["diff","archive","syntax"]).describe();
const available=key=>enabled.some(action=>action.action===key&&action.available);
const live=(...keys)=>({skip:keys.every(available)?false:"没有相应的已核验程序版本"});
const temp=fs.realpathSync.native(os.tmpdir());
function inspectLaunch(t){
  const spawn=cp.spawn;
  const all=[];
  t.mock.method(cp,"spawn",(binary,args,opts)=>{
    all.push({binary,args,opts});
    return spawn(binary,args,opts);
  });
  return all;
}
function verifyLaunch(all){
  for(const {binary,args,opts} of all){
    assert(enabled.some(row=>row.available&&row.binary===binary));
    assert.equal(opts.windowsHide,true);
    assert.equal(opts.shell,false);
    assert.equal(opts.stdio[0],args.includes("--check")?"pipe":"ignore");
    assert.equal(path.dirname(opts.cwd),temp);
    assert.match(path.basename(opts.cwd),/^dongbean-program-[\w-]{6}$/);
    assert(!fs.existsSync(opts.cwd));
    assert(!args.some(x=>/实验|\.sv|\.py|预算|PROJECT/.test(x)));
    assert.equal(opts.env.TEMP,opts.cwd);
    assert(!opts.env.GIT_EXTERNAL_DIFF&&!opts.env.DONGBEAN_MODEL&&!opts.env.NODE_OPTIONS);
    assert.equal(opts.env.GIT_CONFIG_NOSYSTEM,"1");
    assert.equal(opts.env.GIT_CEILING_DIRECTORIES,temp);
  }
}

test("未授权不探测程序，任意命令、路径、参数与其他实例的提议均不可执行",async t=>{
  const blank=createPrograms();
  assert.deepEqual(blank.describe(),[]);
  const launch=inspectLaunch(t);
  for(const item of [true,null,{},["archive","archive"],["__proto__"],["powershell"],[{action:"diff"}],new Array(1)])
    assert.throws(()=>createPrograms(item),/宿主/);
  for(const item of ["archive","diff","syntax","constructor","__proto__","other"])assert.throws(()=>blank.plan(item,pair),/未授权/);
  const names=["diff"],p=createPrograms(names);names.push("archive");
  assert.deepEqual(p.describe("archive"),[]);
  assert.deepEqual(p.describe("__proto__"),[]);
  assert.deepEqual(p.describe("diff").map(row=>row.action),["diff"]);
  assert.throws(()=>p.plan("archive",pair),/未授权/);
  for(const forged of [null,{}, {action:"diff",args:[],binary:"program.exe"},...enabled])await assert.rejects(p.run(forged),/无效/);
  assert.equal(launch.length,0);
});
test("仅接受有限普通文档或文本，拒绝带路径、参数、混入控制指令或数量超限的材料",t=>{
  const p=createPrograms(["diff","archive","syntax"]),launch=inspectLaunch(t);
  for(const name of ["file.exe","/absolute.txt","../材料.json","C:\\private.txt","\\a.txt","@list.md","-o.txt",
    "ftp://example.com/a.pdf","密码.txt","data\u202e.exe.txt","A\nB.md","x.txt:ads","CON.csv","file.pptm"]){
    assert.throws(()=>p.plan("archive",[doc(name,"测试")]));
  }
  for(const item of [null,[],[null],new Array(1),Array(13).fill(pair[0]),[doc("a.txt","")],
    [doc("a.pdf",Buffer.alloc(7*1024*1024+1))],[doc("a.py","\0ab")],[doc("a.js",Buffer.from([0xc3,0x28]))],
    [{...pair[0],args:["-mmt=16"]}],[{...pair[0],path:"test"}],[{...pair[0],hash:"invalid"}],
    [{...pair[0],base64:"AA"}]])assert.throws(()=>p.plan("archive",item));
  for(const item of [[],[pair[0]],[...pair,pair[0]],[doc("a.docx","abc"),pair[1]],
    [doc("a.ts",Buffer.alloc(256*1024+1)),pair[0]]])assert.throws(()=>p.plan("diff",item));
  for(const item of [[],pair,[doc("a.ts","x")],[doc("a.cjs","x")],[doc("--check.js","x")],
    [doc("b.js",Buffer.alloc(256*1024+1))],[{...doc("a.js","x"),args:["--eval"]}]])assert.throws(()=>p.plan("syntax",item));
  assert.equal(launch.length,0);
});
test("仅原实例可执行未过期的只读计划，取消、已执行、过期均不可重放",live("diff"),async t=>{
  const p=createPrograms(["diff"]),other=createPrograms(["diff"]);
  const proposal=p.plan("diff",pair);
  assert(Object.isFrozen(proposal)&&Object.isFrozen(proposal.inputs)&&Object.isFrozen(proposal.inputs[0]));
  assert.equal(proposal.inputs[0].hash,hash(Buffer.from(pair[0].base64,"base64")));
  assert(!JSON.stringify(proposal).includes(pair[0].base64));
  const launches=inspectLaunch(t);
  await assert.rejects(p.run(structuredClone(proposal)));
  await assert.rejects(other.run(proposal));
  await assert.rejects(p.run(proposal,AbortSignal.abort()));
  await assert.rejects(p.run(proposal));
  const old=p.plan("diff",pair);
  t.mock.method(Date,"now",()=>old.until);
  await assert.rejects(p.run(old),/无效/);
  assert.equal(launches.length,0);
});
test("Git 实际比较两份 HDL 代码和相同文本，只使用固定文件，原输入改动不影响已审阅副本",live("diff"),async t=>{
  const calls=inspectLaunch(t),p=createPrograms(["diff"]);
  const src=structuredClone(pair);
  const plan=p.plan("diff",src);
  src[0].base64=src[1].base64;
  const r=await p.run(plan);
  assert.equal(r.changed,true);assert.equal(r.format,"txt");assert.equal(r.name,"changes.txt");
  assert.match(r.text,/-assign y = 1;\r?\n\+assign y = 0;/);
  assert.doesNotMatch(r.text,/实验|AppData|Program Files|\.sv/);
  assert.equal(Buffer.from(r.base64,"base64").toString("utf8"),r.text);
  await assert.rejects(p.run(plan));
  const equal=await p.run(p.plan("diff",[doc("a.v","相同\n"),doc("b.py","相同\n")]));
  assert.equal(equal.changed,false);
  assert.equal(calls.length,2);
  for(const {args} of calls){
    for(const arg of ["--no-index","--no-textconv","--no-ext-diff","--no-pager","--no-color"])assert(args.includes(arg));
    assert.deepEqual(args.slice(-3),["--","before.txt","after.txt"]);
  }
  verifyLaunch(calls);
});
test("Node 实际语法检查只用管道，不读取依赖、不求值，也不回显错误行的源码",live("syntax"),async t=>{
  const p=createPrograms(["syntax"]);
  const seen=[];
  const spawn=cp.spawn;
  t.mock.method(cp,"spawn",(binary,args,opts)=>{
    seen.push({binary,args,opts});
    assert.deepEqual(args,["--check","--input-type=module"]);
    assert.deepEqual(fs.readdirSync(opts.cwd),[]);
    return spawn(binary,args,opts);
  });
  const good=await p.run(p.plan("syntax",[doc("tool.js","import {missing} from './absent.mjs'; throw new Error('应当只解析');")]));
  assert.equal(good.name,"syntax.txt");assert.equal(good.valid,true);assert.equal(good.format,"txt");
  const bad=await p.run(p.plan("syntax",[doc("tool.mjs","export const a=0;\nconst privateValue = ;")]));
  assert.equal(bad.valid,false);
  assert.match(bad.text,/第 2 行/);
  assert(!bad.text.includes("privateValue"));
  assert.equal(Buffer.from(bad.base64,"base64").toString("utf8").trim(),bad.text);
  assert.equal(seen.length,2);
  verifyLaunch(seen);
});
test("7-Zip 实测打包、完整性测试、目录逐项核对、确定性重放，用独立 ZIP 读取器核验内容",live("archive"),async t=>{
  const calls=inspectLaunch(t),p=createPrograms(["archive"]);
  const inputs=[...pair,doc("预算.csv","楼层,电量\n2,110\n"),doc("复现.json",'{"ok":true}'),doc("材料.pdf",randomBytes(4096))];
  const a=p.plan("archive",inputs);
  assert.deepEqual(a.inputs.map(f=>f.file),["01.txt","02.txt","03.csv","04.json","05.pdf"]);
  const result=await p.run(a);
  assert.equal(result.name,"bundle.zip");assert.equal(result.format,"zip");
  assert.match(result.text,/校验 5/);
  assert.equal(result.base64,(await p.run(p.plan("archive",inputs))).base64);
  assert.deepEqual(calls.map(c=>c.args[0]),["a","t","l","a","t","l"]);
  assert.notEqual(calls[0].opts.cwd,calls[3].opts.cwd);
  verifyLaunch(calls);
  const py=process.env.DONGBEAN_DOC_PYTHON||path.join(process.env.LOCALAPPDATA||"", "Programs/Python/Python311/python.exe");
  if(!fs.existsSync(py)){t.diagnostic("另行回读需要 Python 3.11，本次只使用 7-Zip 校验");return}
  const list=JSON.parse(cp.execFileSync(py,["-B","-I","-c",[
    "import io, zipfile, sys, hashlib, json",
    "z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))",
    "assert z.testzip() is None",
    "meta = json.loads(z.read('manifest.json'))",
    "assert len(z.namelist()) == len(meta['files']) + 1",
    "for f in meta['files']:",
    "  data = z.read(f['file'])",
    "  assert f['hash'] == hashlib.sha256(data).hexdigest() and len(data) == f['bytes']",
    "print(json.dumps(meta['files']))"
  ].join("\n")],{shell:false,windowsHide:true,input:Buffer.from(result.base64,"base64"),timeout:10000}));
  assert.deepEqual(list,a.inputs);
});
test("实际中断后无重放，无临时文件或信号监听器残留",live("archive"),async t=>{
  const calls=inspectLaunch(t),p=createPrograms(["archive"]);
  const proposal=p.plan("archive",[doc("报告.pdf",randomBytes(1024**2))]),controller=new AbortController();
  const run=p.run(proposal,controller.signal);
  controller.abort();
  await assert.rejects(run,/停止/);
  await assert.rejects(p.run(proposal),/无效/);
  assert.equal(getEventListeners(controller.signal,"abort").length,0);
  assert.equal(calls.length,1);
  verifyLaunch(calls);
});
test("安装文件在计划与运行之间改变时停止，不运行替换程序",live("diff"),async t=>{
  const calls=inspectLaunch(t),p=createPrograms(["diff"]),proposal=p.plan("diff",pair);
  const original=fs.readSync;
  t.mock.method(fs,"readSync",(...args)=>{
    const n=original(...args);
    if(n>0&&Buffer.isBuffer(args[1]))args[1][0]^=1;
    return n;
  });
  await assert.rejects(p.run(proposal),/版本/);
  assert.equal(calls.length,0);
});
test("磁盘结果不匹配、进程输出过大、超时和失败都不发布",live("diff","archive"),async t=>{
  const p=createPrograms(["diff","archive"]);
  const folders=[];
  let mode;
  const timer=global.setTimeout;
  t.mock.method(global,"setTimeout",(fn,ms,...args)=>timer(fn,ms===12000?5:ms,...args));
  t.mock.method(cp,"spawn",(_exe,args,opts)=>{
    folders.push(opts.cwd);
    const child=Object.assign(new EventEmitter(),{stdout:new PassThrough(),stderr:new PassThrough(),
      kill(){queueMicrotask(()=>child.emit("close",null))}});
    queueMicrotask(()=>{
      if(mode==="stage"){
        assert.equal(args[0],"a");
        child.emit("close",0);
      }else if(mode==="fail")child.emit("close",2);
      else if(mode==="size")child.stdout.write(Buffer.alloc(1024**2+1));
    });
    return child;
  });
  for(const what of ["stage","fail","size","hang"]){
    mode=what;
    await assert.rejects(p.run(p.plan(what==="stage"?"archive":"diff",pair)),
      {stage:/清单/,fail:/未能完成/,size:/过大/,hang:/超时/}[what]);
  }
  assert(folders.every(f=>!fs.existsSync(f)));
});
