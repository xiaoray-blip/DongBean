"use strict";
const path=require("node:path"),assert=require("node:assert/strict");
const h=require(path.resolve(process.argv[2]||"release/engine","engine.cjs")).openEngine();
const run=(op,args={})=>h.dispatch({op,...args});
const approve=p=>{assert(p.token);return run("confirm",{token:p.token})};
const accept=async(op,args)=>approve(await run(op,args));
async function test(){
  const {board}=await accept("design",{text:"文献资料和手记"});
  await accept("softwarePolicy",{enabled:true});
  const inputs=["AB\nAB\ncd\n"," hi \n\nhi\nagain"," 123\n 456\n 123"];
  for(const text of inputs){
    const pending=await accept("flow",{text,board,steps:["trim","unique","publish"]});
    await approve(pending);
  }
  const {draft,passed}=await run("tick");
  assert(draft&&passed===3);
  const software=await run("software");
  assert.equal(software.apps.length,0);
  assert.equal(software.drafts.length,1);
  const p=await run("acceptDraft",{id:draft});
  assert.equal(p.preview.proof.pass,true);
  const {id}=await approve(p);
  const output=await accept("useSoftware",{id,text:" 甲\n\n甲\n 乙 \n甲"});
  assert.equal(output.text,"甲\n乙");
  assert.equal((await run("tick")).idle,true);
  console.log("PASS autonomous proposal",p.preview.app.name,p.preview.app.steps.map(v=>v.kind),p.preview.proof,JSON.stringify(output.text));
  const brief=await run("softwareBrief",{text:"创建一个文本工具，把输入的英文字母全部转成大写，保留空格、数字和标点，只返回转换后的文本。"});
  const tests=brief.preview.tests;
  assert(tests.every(t=>t.expected===t.input.toUpperCase()));
  const generated=await approve(brief);
  const installed=await approve(generated);
  const r=await accept("useSoftware",{id:installed.id,text:"test-42. ok!"});
  assert.equal(r.text,"TEST-42. OK!");
  console.log("PASS natural language request, reviewed examples",tests.length,"held-out result",r.text);
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(h.close);
