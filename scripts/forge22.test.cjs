const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");

function bundled(file) {
  return buildSync({entryPoints:[path.resolve(__dirname,"../src",file)], write:false,
    format:"cjs",platform:"node",bundle:true,external:["*?worker&inline"]}).outputFiles[0].text;
}
const mod={exports:{}};
new Function("module",bundled("lib/forge22.ts"))(mod);
const {describeTool22,seedTool22,cleanTool22,parseTool22,reviseTool22,validateTool22,compileJob22,modelDraft22}=mod.exports;
const guest={};
new Function("self","require","__dirname","__filename",bundled("components/labCodeWorker.ts"))(guest,require,__dirname,__filename);
async function run(tool,first,...others){
  const fields=others.length?[first,...others]:[first,...tool.fields.slice(1).map(f=>f.value)];
  const data=compileJob22(tool,fields);
  let result;
  guest.postMessage=msg=>{result=msg};
  await guest.onmessage({data});
  if(!result.ok)throw Error(result.text);
  return result.text;
}
const preset=q=>describeTool22(seedTool22(q));

test("所有内置工具的用例在实际 QuickJS 子环境中成立",async()=>{
  const names=new Set();
  for(const name of ["指标偏差","CSV 清洗","单位换算","预算","统计","未识别任务"]){
    const t=preset(name);
    names.add(t.name);
    assert(t.tests.length>0);
    for(const c of t.tests)assert.equal(await run(t,c.input),c.expected,t.name);
  }
  assert.equal(names.size,6);
});
test("目标与实测对比检验容差边界、负基准和表头",async()=>{
  const tool=preset("目标与实测对比");
  assert.equal(await run(tool,"性能,100,105"),"性能 · +5.00% · 通过");
  assert.equal(await run(tool,"指标，目标值，实测值\n信号,-100,-120"),"信号 · -20.00% · 复查");
  await assert.rejects(run(tool,"A,,2"),/检查/);
});
test("运行参数独立作为数据传递，禁止注入宿主全局与越界输入",async()=>{
  const tool={...preset("文本"),code:"return [typeof document, typeof process, typeof fetch, typeof require,input].join('|')"};
  const value='");throw Error("data only");';
  assert.equal(await run(tool,value),"undefined|undefined|undefined|undefined|"+value);
  assert.throws(()=>compileJob22(tool,["a".repeat(13000)]));
  const hostile={...tool,code:"while(true){}"};
  await assert.rejects(run(hostile,"x"),/250 ms|停止/);
});
test("单位换算检查数值和量纲，CSV 保留单元格内换行并拒绝未闭引号",async()=>{
  const unit=preset("单位换算");
  assert.equal(await run(unit,"2","μs","ns"),"2000 ns");
  await assert.rejects(run(unit,"not a number","s","ms"),/数字/);
  await assert.rejects(run(unit,"1","kg","m"),/量纲/);
  assert.equal(await run(preset("清洗"),'"hello\nthere", x'),'"hello\nthere",x');
  await assert.rejects(run(preset("清洗"),'"ab,c'),/闭合/);
});
test("模型草稿解析函数和测试，允许不同输入，拒绝不受支持的模型输出",async()=>{
  const code='{"name":"计算圆面积","label":"半径","sample":"5","expected":"78.54"}\nfunction transform(input) {\n const r=parseFloat(input); return (Math.PI*r*r).toFixed(2);\n}';
  const t=modelDraft22(code);
  assert.equal(await run(t,"5"),"78.54");
  assert.equal(await run(t,"2"),"12.57");
  assert.equal(await run(modelDraft22(code.replace("transform","calc")),"1"),"3.14");
  assert.throws(()=>modelDraft22(code.replace("parseFloat(input)","document.querySelector(input)")));
  assert.throws(()=>modelDraft22("HTML"));
  assert.throws(()=>modelDraft22('{"name":"bad"}\nfunction a(input){let i=0}'));
});
test("版本回溯最多六次，可加载旧版，新版取消额外属性，载入不会运行代码",()=>{
  const tool=preset("统计");
  const v=reviseTool22("",{...tool,code:"throw new Error('do not run')",hostAccess:true});
  assert.equal(JSON.stringify(parseTool22(v)),v);
  assert(!v.includes("hostAccess"));
  let current=v;
  for(let i=0;i<12;i++)current=reviseTool22(current,{...tool,name:"修订"+i});
  const previous=parseTool22(current).versions;
  assert.equal(previous.length,6);
  assert.equal(previous[0].tool.name,"修订10");
  const restored=reviseTool22(current,previous[4].tool);
  assert.equal(parseTool22(restored).versions[0].tool.name,"修订11");
  assert.equal(reviseTool22(restored,previous[4].tool),restored);
  assert.equal(cleanTool22(restored),restored);
  assert.equal(cleanTool22(""),"");
});
test("严格校验输入模式、测试上限和存档边界",()=>{
  const t=preset("统计");
  for(const patch of [
    {fields:[{kind:"script",value:"x",label:"执行"}]},
    {fields:[]},{code:"x".repeat(5501)},{name:"x\nx"},
    {tests:Array(6).fill({input:"",expected:""})}
  ])assert.throws(()=>validateTool22({...t,...patch}));
  for(const s of ["null", "abc", "a".repeat(100001), '{"v":2}'])assert.throws(()=>cleanTool22(s));
});
test("仅请求本机模型，旧版测试不得被生成稿删改，不执行返回的脚本",async()=>{
  let listener,closed=0;
  const sent=[];
  const api={
    listen:fn=>{listener=fn;return ()=>closed++},
    call:async(action,data)=>{
      sent.push({action,data});
      assert.equal(action,"ask");
      const text='{"name":"新版","label":"输入","sample":"17","expected":"2"}\nfunction transform(input){throw Error("must not execute");return input;}';
      queueMicrotask(()=>{
        listener({id:"wrong",type:"chunk",text:"ignored"});
        listener({id:data.id,type:"chunk",text});
        listener({id:data.id,type:"done"});
      });
      return true;
    }
  };
  const mod={exports:{}};
  new Function("module","window",bundled("lib/forge22.ts"))(mod,{dongBeanLab:api});
  const before=seedTool22("单位换算");
  const result=await mod.exports.generateTool22("改进结果显示",true,undefined,before);
  const after=parseTool22(result);
  assert.match(after.tool.code,/must not execute/);
  assert.deepEqual(after.tool.tests.slice(0,2),describeTool22(before).tests);
  assert.equal(after.tool.fields[1].label,"从");
  assert.equal(sent.length,1);
  assert.equal(sent[0].data.privateMode,true);
  assert.equal(closed,1);
});
test("无验证用例无法进入工作流，未保存版拒绝执行",async()=>{
  const empty=reviseTool22("",{...preset("统计"),tests:[]});
  assert.deepEqual(await mod.exports.checkGenerated22(empty),{pass:false,results:[]});
  await assert.rejects(mod.exports.runTool22("","123"),/保存工具/);
});
