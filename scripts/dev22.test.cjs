const {test}=require("node:test");
const assert=require("node:assert/strict");
const {buildSync}=require("esbuild");
const {getQuickJS}=require("quickjs-emscripten");
const path=require("node:path");
function read(name) {
  const {outputFiles}=buildSync({entryPoints:[path.resolve(__dirname,"../src/lib/"+name+".ts")],
    platform:"node",bundle:true,external:["*?worker&inline"],format:"cjs",write:false});
  const mod={exports:{}};
  new Function("module",outputFiles[0].text)(mod);
  return mod.exports;
}
const {simulate22}=read("rtl22");
const {runJob22}=read("dev22Engine");
const {cleanDev22,readDev22,createDev22,saveDev22,prepareDev22,describeDev22}=read("dev22");
const store=(mode="js")=>readDev22(createDev22(mode));
const run=(project,input="")=>runJob22(prepareDev22(project,input),getQuickJS);
function js(script,params="1"){
  const p=store();
  p.files[0].text=script;p.params=params;
  return run(p);
}
test("new projects open an empty JavaScript file without sample inputs", () => {
  for (const p of [readDev22(createDev22()), readDev22("")]) {
    assert.equal(p.entry, "main.js");
    assert.deepEqual(p.files, [{name: "main.js", text: ""}]);
    assert.equal(p.data, "");
    assert.equal(p.params, "");
  }
});

test("explicit simulation example checks overflow, reset, hold and CSV handoff",async()=>{
  const f=store("rtl");
  const healthy=await run(f);
  assert.equal(healthy.ok,true);
  assert.equal(healthy.wave.checks,8);
  assert.deepEqual(healthy.wave.rows.map(r=>r[6]),[0,6,21,21,63,65088,64,0]);
  assert.match(healthy.text,/^param,cycle,rst,en,a,b,sum,odd/);
  const analysis=await run({...f,entry:"check.js"},healthy.text);
  assert.deepEqual(JSON.parse(analysis.text),{samples:8,max:65088});
  const bad=await run(f,"rst,en,a,b,expect_sum\n0,1,1,2,1");
  assert.equal(bad.ok,false);assert.match(bad.text,/应为 1，实际 2/);
});
test("RTL simultaneous register update, ternary, bitwise, parameter sweep and per-run reset",()=>{
  const code=[
    "input en:1", "reg a:4 = 0", "reg b:4 = 0", "next a = en ? a + param : a", "next b = a",
    "wire sh:4 = b << 1", "out delayed:4 = b", "out plus:4 = sh | 1", "out same:1 = (a == b) || 0"
  ].join("\n");
  const wave=simulate22(code,"en\n1\n1\n0",[1,2]);
  assert.deepEqual(wave.rows.map(r=>r.slice(3)),[[0,1,0],[1,3,0],[2,5,1],[0,1,0],[2,5,0],[4,9,1]]);
});
test("RTL grammar rejects invalid signal references, bit widths, malformed vectors and oversized workloads",()=>{
  const base="input x:1\nout y:1 = ";
  for(const t of ["notDefined","globalThis.process","Math.random()","1/0","x ? 0","x ||","x ** 2","(".repeat(100)+"x"+")".repeat(100)]){
    assert.throws(()=>simulate22(base+t,"x\n1",[1]));
  }
  for(const csv of ["z\n0","x\n-1","x\n2","x,x\n1,0","x\n1,2","x\n"+"1\n".repeat(257)]){
    assert.throws(()=>simulate22(base+"x",csv,[1]));
  }
  assert.throws(()=>simulate22("input x:0\nout y:1 = x","x\n1",[1]));
  assert.equal(simulate22(base+"x && (1/0)","x\n0",[1]).rows[0][3],0);
});
test("JS multiple modules, assert, override, guest output, isolated parameters",async()=>{
  const data=await run(store(),"1,2,3");
  assert.match(data.text,/param = 4\n[^=]*"mean": 8/);
  const value=await js("globalThis.k=(globalThis.k||0)+1;print(k);return param*3","2,3");
  assert.equal(value.text,"param = 2\n1\n6\n\nparam = 3\n1\n9");
  await assert.rejects(js("assert(false,'expected failure')"),/expected failure/);
  const p=store();p.params="1";
  p.files.push({name:"a.json",text:'{"n":7}'});
  p.files[0].text="return require('./a.json').n";
  assert.equal((await run(p)).text,"7");
});
test("JS cannot reach host, filesystem, remote dependencies or sibling runtime",async()=>{
  const v=await js("return [typeof process,typeof document,typeof fetch,typeof window,typeof postMessage,typeof dongBeanLab]");
  assert.deepEqual(JSON.parse(v.text),Array(6).fill("undefined"));
  for (const spec of ["node:fs","../stats.js","./../stats.js","https://example.org/thing.js"]) {
    await assert.rejects(js("return require("+JSON.stringify(spec)+")"),/仅可读取/);
  }
});
test("JS bounded output and deadline, then a fresh job still succeeds",async()=>{
  await assert.rejects(js("return 'a'.repeat(15000)"),/输出过长/);
  await assert.rejects(js("while(true){}"),/时间限制/);
  assert.equal((await js("return 6*7")).text,"42");
});
test("import schema rejects path tricks and arbitrary entry, strips extra fields, never executes",()=>{
  const p=store();
  const forged={...p,files:[{name:"main.js",text:"while(true){}",exec:"evil"}],exec:"evil"};
  assert.doesNotMatch(cleanDev22(JSON.stringify(forged)),/evil/);
  for(const name of ["../main.js",".env","C:/main.js","//host/script.js","dir/../../file.js","x\u0000.js"]){
    assert.throws(()=>cleanDev22(JSON.stringify({...p,entry:name,files:[{name,text:""}]})));
  }
  for(const params of ["","-Infinity","1,1","abc","1,2,3,4,5,6,7,8,9,10,11,12,13"]){
    assert.throws(()=>prepareDev22({...p,params},""));
  }
  assert.throws(()=>cleanDev22(JSON.stringify({...p,files:[...p.files,p.files[0]]})));
  assert.throws(()=>cleanDev22(JSON.stringify({...p,entry:"elsewhere.js"})));
  assert.throws(()=>cleanDev22(JSON.stringify({...p,history:[{at:1,ok:true,project:null,excerpt:""}]})));
});
test("preview shows runnable data and modules, bounded history retains restorable snapshots",()=>{
  const preview=describeDev22(createDev22("js"));
  for(const f of store().files)assert(preview.includes(f.name)&&preview.includes(f.text));
  let p=store();
  for(let i=0;i<12;i++){
    p.data="input "+i;p=readDev22(saveDev22(p,{ok:true,text:"result"}));
  }
  assert.equal(p.history.length,8);
  assert.equal(p.history.at(-1).project.data,"input 4");
  p.files[0].text="x".repeat(40000);
  for(let i=0;i<9;i++)p=readDev22(saveDev22(p,{ok:true,text:"a".repeat(2000)}));
  assert.equal(p.history[0].excerpt.length,800);
  assert(cleanDev22(JSON.stringify(p)).length<=196000);
});
