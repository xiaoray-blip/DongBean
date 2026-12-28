"use strict";
const path=require("node:path"),assert=require("node:assert/strict"),os=require("node:os"),fs=require("node:fs");
const {openEngine}=require(path.resolve(process.argv[2]||"release/engine","engine.cjs"));
const samples=[
 ["给我一个下雨天可以做的活动","画一幅窗景"],["周末怎么放松","散步十分钟"],["我想学习外语","读一个简短故事"],
 ["如何养成理财的习惯","记一笔支出"],["如何与朋友保持联系","分享最近的趣事"],["怎么培养观察能力","找三片不同形状的叶子"]
].map(([question,a])=>({question,answer:"今天可以试试："+a+"。"}));
const anchors=[
 ["如何锻炼观察力","记下三种云的形状"],["推荐简单的放松方式","听一首短曲"]
].map(([question,a])=>({question,answer:"今天可以试试："+a+"。"}));
async function main(){
  const adapterDir=fs.mkdtempSync(path.join(os.tmpdir(),"dongbean-tune-"));
  const engine=openEngine({adapterDir});
  const run=(op,req={})=>engine.dispatch({op,...req});
  async function approve(op,req){
    const next=await run(op,req);
    assert.equal(next.kind,op);
    return run("confirm",{token:next.token});
  }
  try{
    await assert.rejects(run("train",{samples,anchors,private:true}));
    await assert.rejects(run("train",{samples}),/独立验收/);
    const status=await approve("train",{samples,anchors});
    console.log(status.message);
    assert.equal(status.selected,"");
    assert.equal(status.versions.length,1);
    const v=status.versions[0];
    if(!v.approved){
      await assert.rejects(approve("selectModel",{id:v.id}));
      console.log("REJECTED, original preserved");return;
    }
    assert.equal((await approve("selectModel",{id:v.id})).selected,v.id);
    const response=await run("ask",{text:"请用一句话建议一项周末活动。"});
    assert(response.response.length>0);
    const runtime=await run("runtime");
    console.log("candidate",runtime.model,response.response.slice(0,80));
    assert.match(runtime.model,/LoRA/);
    assert.equal((await approve("selectModel",{id:""})).selected,"");
    const pixels=Buffer.alloc(256*256*4);
    for(let i=0;i<pixels.length;i+=4){pixels[i+2]=255;pixels[i+3]=255}
    const vision=await run("vision",{width:256,height:256,bgra:pixels.toString("base64"),question:"这幅图主要是什么颜色？请仅回答颜色。"});
    console.log("vision",vision.text);
    assert.match(vision.text,/红|red/i);
    await run("ask",{text:"请用一个字回答 1 加 1 等于几。"});
    const base=await run("runtime");
    assert(!base.model.includes("LoRA"));console.log("PASS returned to",base.model);
  }finally{
    engine.close();
    // Only the known files created in this test's own fresh temporary directory.
    for(const name of fs.readdirSync(adapterDir)){
      if(name==="active.txt"){fs.unlinkSync(path.join(adapterDir,name));continue}
      if(!/^[\da-f-]{36}$/.test(name))continue;
      const folder=path.join(adapterDir,name);
      if(fs.lstatSync(folder).isSymbolicLink())continue;
      for(const filename of ["report.json","adapter_config.json","adapter_model.safetensors"]){
        const f=path.join(folder,filename);if(fs.existsSync(f))fs.unlinkSync(f);
      }
      fs.rmdirSync(folder);
    }
    fs.rmdirSync(adapterDir);
  }
}
main().catch(e=>{console.error(e);process.exitCode=1});
