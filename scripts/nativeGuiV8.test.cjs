"use strict";
const {test,before,after}=require("node:test"),assert=require("node:assert/strict");
const path=require("node:path"),fs=require("node:fs"),os=require("node:os"),{createHash}=require("node:crypto");
const {spawnSync}=require("node:child_process"),{compile}=require("./compile-engine.cjs");
const {validateGui,describeNative}=require("../electron/nativeBuildV7.cjs");
const host=describeNative(),native=(title,fn)=>test(title,{skip:!host.available&&host.reason},fn);
const base=fs.realpathSync.native(os.tmpdir()),folder=fs.mkdtempSync(path.join(base,"dongbean-gui-test-"));
const root=path.join(folder,"engine");
let api;
before(async()=>{await compile(root);api=require(path.join(root,"nativeBuildV7.cjs"))});
after(()=>{
  assert.equal(path.dirname(folder),base);assert.equal(fs.realpathSync.native(folder),folder);
  assert.match(path.basename(folder),/^dongbean-gui-test-[\w-]{6}$/);
  fs.rmSync(folder,{recursive:true,maxRetries:5});
});
const gui={title:"试算",theme:"green",layout:"columns",separator:"|",fields:[
  {kind:"number",label:"单价",min:0,max:100},{kind:"number",label:"数量",min:1,max:200},
  {kind:"choice",label:"税费",options:["含税","未税"]},{kind:"check",label:"八折",value:"1"}
]};
function app(steps,tests,stateful=false){
  return {v:1,version:1,name:"测试应用",stateful,steps:steps.map(k=>typeof k==="string"?{kind:k}:k),tests};
}
const bill=app([{kind:"js",code:"const [a,b,t,d]=input.split('|'); return (Number(a)*Number(b)*(t==='含税'?1.1:1)*(d==='1'?0.8:1)).toFixed(2);"}],
  [{input:"12.5|2|含税|1",expected:"22.00"},{input:"20|3|未税|0",expected:"60.00"}]);
function verify(program,fn){
  const exe=Buffer.from(program.base64,"base64");
  assert(program.checks.includes("win32-gui"));
  assert.equal(exe.readUInt16LE(exe.readUInt32LE(60)+92),2);
  const file=path.join(folder,"synthetic.exe");
  fs.writeFileSync(file,exe,{flag:"wx"});
  try{
    fn((fields,state,ok=true)=>{
      assert.deepEqual(fs.readdirSync(folder).sort(),["engine","synthetic.exe"]);
      assert.equal(fs.realpathSync.native(file),file);
      assert.equal(createHash("sha256").update(fs.readFileSync(file)).digest("hex"),program.sha256);
      const p=spawnSync(file,["--fields"],{encoding:"utf8",input:JSON.stringify({fields,state}),
        shell:false,windowsHide:true,timeout:6000,cwd:folder,env:{SystemRoot:"C:\\Windows"}});
      assert.equal(p.status,ok?0:2);
      if(ok)return JSON.parse(p.stdout);
      assert.equal(p.stdout,"");
    });
  }finally{fs.unlinkSync(file)}
}
test("声明式窗口严格校验并稳定规范化",()=>{
  const value=validateGui(gui);
  assert.deepEqual(value,validateGui(structuredClone(value)));
  assert.equal(value.action,"计算");
  assert.equal(value.fields[2].value,"含税");
  for(const item of [{exe:"program.exe"},{callback:"void"},{layout:"custom"},{theme:"url"},{separator:"\\"},
    {auto:1},{title:"管理员"},{title:"\u202ehide"},{action:"执行"},{action:"确定"},{fields:new Array(2)},
    {description:null},{action:"重置记录"},{action:"选中结果"},{result:"计算"},
    {fields:[]},{fields:[gui.fields[0],gui.fields[0]]},{fields:Array.from({length:9},(_,i)=>({label:String(i),kind:"text"}))}]){
    assert.throws(()=>validateGui({...gui,...item}));
  }
  for(const item of [{min:1,max:0},{min:NaN},{max:Infinity},{min:5e-324},{value:"1e500"},{value:"3x"},{required:null},
    {kind:"script"},{kind:"choice",options:["invalid","invalid"]},{kind:"check",value:"false"},
    {kind:"text",value:"\0"},{label:"口令"},{name:"file"},{onClick:"test"},{label:"计算"}]){
    assert.throws(()=>validateGui({...gui,fields:[{kind:"number",label:"内容",...item}]}));
  }
  let ran=false;
  assert.throws(()=>validateGui({...gui,get action(){ran=true;return "计算"}}));
  assert.equal(ran,false);
});
test("禁止未审批、外部路径、任意参数、已中止的窗口启动",async()=>{
  const options={gui,expectedSha256:"1".repeat(64)};
  for(const item of [{gui},{expectedSha256:options.expectedSha256},{...options,exe:"program.exe"},
    {...options,args:["--gui"]},{...options,expectedSha256:""}]){
    await assert.rejects(api.openGui(bill,undefined,item));
  }
  await assert.rejects(api.openGui(bill,AbortSignal.abort(),options),{name:"AbortError"});
});
native("原生表单数字、下拉、复选及必填字段经窗口同一验证路径计算",async()=>{
  const first=await api.buildNative(bill,undefined,{gui,inputs:["2|4|未税|0"]});
  assert.equal(first.guiPassed,2);assert(first.checks.includes("native-fields"));
  assert.deepEqual(first.outputs,["8.00"]);
  const pinned=await api.buildNative(bill,undefined,{gui:first.gui,expectedSha256:first.sha256});
  assert.equal(pinned.sha256,first.sha256);
  verify(first,run=>{
    assert.deepEqual(run([" 12.5 ","2","含税","1"]),{text:"22.00",state:""});
    assert.equal(run(["+2e1","3","未税","0"]).text,"60.00");
    for(const fields of [["","3","含税","1"],["12x","3","含税","1"],["-1","2","未税","0"],
      ["12","201","含税","1"],["12","2","外部","0"],["12","2","含税","yes"],["12","2","含税"],[3,2,1,0]]){
      run(fields,undefined,false);
    }
    run(["12","2","含税","1"],"ignored",false);
  });
  await assert.rejects(api.openGui(bill,undefined,{gui:{...gui,theme:"rose"},expectedSha256:first.sha256}),/程序摘要不一致/);
});
native("逐项表单验收，已声明的非法输入可由控件提前拦截，必须有成功用例",async()=>{
  const panel={title:"距离",fields:[{kind:"number",label:"公里",min:0}]};
  const steps=[{kind:"js",code:"return Number(input)>=0?String(Number(input)*1000):'输入无效';"}];
  const bad={input:"-1",expected:"输入无效"},good={input:"2",expected:"2000"};
  const passed=await api.buildNative(app(steps,[good,bad]),undefined,{gui:panel});
  assert.equal(passed.guiPassed,1);
  await assert.rejects(api.buildNative(app(steps,[bad]),undefined,{gui:panel}),/至少一项/);
  await assert.rejects(api.buildNative(app(steps,[good]),undefined,{gui}),/无法表达/);
});
native("多行文本、筛选去重、可选字段与隔离的窗口文字",async()=>{
  const label='"); #include "x" //';
  const panel={title:"整理",layout:"split",theme:"rose",auto:true,separator:";",
    fields:[{label,kind:"multiline",value:"b\r\na"},{label:"说明",kind:"text",required:false}]};
  const tool=app([{kind:"js",code:"return input.split(';')[0];"},"clean","unique","sort"],[{input:"b\na\nb;备注",expected:"a\nb"}]);
  const p=await api.buildNative(tool,undefined,{gui:panel});
  assert.equal(p.source.includes(label),false);
  verify(p,run=>{
    assert.equal(run([" 龙 \r\n云\r龙",""]).text,"云\n龙");
    run(["x;y",""],undefined,false);
    run(["b","foo\nbar"],undefined,false);
    run(["a".repeat(4000),"b"],undefined,false);
  });
});
native("有状态计算隔离输入，不能隐式重算",async()=>{
  const panel={title:"累计",fields:[{label:"增量",kind:"number"}]};
  const cost=app(["accumulate"],[{input:"3",state:"4",expected:"7",expectedState:"7"}],true);
  await assert.rejects(api.buildNative(cost,undefined,{gui:{...panel,auto:true}}),/手动/);
  const built=await api.buildNative(cost,undefined,{gui:panel});
  verify(built,run=>{
    assert.deepEqual(run(["5"],"2"),{text:"7",state:"7"});
    assert.deepEqual(run(["1.25"]),{text:"1.25",state:"1.25"});
  });
});
native("窗口模板被替换时停止构建",async()=>{
  const file=path.join(root,"nativeGuiV8.c");
  fs.appendFileSync(file,"\n/*tampered*/");
  await assert.rejects(api.buildNative(bill,undefined,{gui}),/已变化/);
});
