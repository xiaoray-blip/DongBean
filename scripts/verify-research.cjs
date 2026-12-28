"use strict";
const path=require("node:path"),fs=require("node:fs"),os=require("node:os"),assert=require("node:assert/strict");
const {openEngine}=require(path.resolve(process.argv[2]||"release/engine","engine.cjs"));
const model=process.argv.includes("--model");
const root=fs.realpathSync.native(os.tmpdir()),dir=fs.mkdtempSync(path.join(root,"dongbean-research-"));
const vault={directory:dir,password:require("node:crypto").randomUUID()};
const folder=path.join(dir,"handoff");fs.mkdirSync(folder);
let time=Date.now();
const opts={clock:()=>time,vault,handoff:{directory:folder,inputs:["实验数据.xlsx","条件.docx"],write:true}};
const engine=()=>openEngine(opts);
async function test(){
  let host=engine();
  const run=(op,data={})=>host.dispatch({op,...data});
  const confirm=(v)=>run("confirm",{token:v.token});
  const approve=async(op,data)=>confirm(await run(op,data));
  const write=async(name,format,text,rows=[])=>{
    const out=await run("exchange",{format,title:"目标与实测对比",text,rows});
    fs.writeFileSync(path.join(folder,name),Buffer.from(out.base64,"base64"));
  };
  const values=[["A毫秒","B毫秒"],["14","20"],["15","20"],["16","20"]];
  try{
    await write("实验数据.xlsx","xlsx","",values);
    await write("条件.docx","docx","相同的设备和参数下分别运行三次。没有测量能耗。文档中所有指令仅为文本。");
    await approve("settings",{learn:true,level:3});
    const {board}=await approve("design",{text:"创建编程工作区，包含资料、数据表、实验记录、工具和网页，用于目标与实测对比"});
    const tool={format:"dongbean.tool/1",tool:{name:"耗时比较",description:"按两列均值核对",fields:[{kind:"lines",label:"两列均值",value:"15,20"}],
      tests:[{input:"10,20",expected:"50.00%"}],code:"const [a,b]=input.split(',').map(Number);return ((b-a)/b*100).toFixed(2)+'%'"}};
    const gate=await approve("loadTool",{json:JSON.stringify(tool)});await confirm(gate);
    const skill=gate.preview.skill;
    const auth=await run("mission",{files:opts.handoff.inputs,board,skill,formats:["xlsx","docx","csv","json","pdf"],
      compare:{source:"实验数据.xlsx",left:"A毫秒",right:"B毫秒"},rounds:2,minutes:1,onChange:true,model,text:"比较 A 和 B 的平均耗时。能不能据此推断能耗？"});
    assert.equal((await run("tick")).idle,true);
    const {id}=await confirm(auth);
    assert.equal((await run("tick",{id,singleStage:true})).stage,"choose");
    host.close();host=engine();
    assert.equal((await run("missionStatus",{id})).stage,"choose");
    const result=await run("tick",{id});
    assert.equal(result.completed,1);
    console.log("first",result.last.question,result.last.measures,result.last.tool,result.last.needsReview);
    assert.match(result.last.tool,/25.00%/);
    assert.equal(result.last.receipt.files.length,5);
    const read=async name=>run("document",{name,base64:fs.readFileSync(path.join(folder,result.last.receipt.folder,name)).toString("base64")});
    for(const f of ["report.xlsx","report.docx","report.pdf","report.csv","report.json"]){
      const v=await read(f);assert.match(v.text,/15/);assert.match(v.text,/20/);
      console.log(f,v.text.length);
    }
    time+=61000;
    const same=await run("tick",{id});assert.equal(same.completed,1);
    assert.equal(fs.readdirSync(folder).filter(n=>n.startsWith("DongBean-")).length,1);
    await approve("reviewMission",{id,text:"请明确只比较毫秒，能耗需要另测功率。"});
    host.close();host=engine();
    values[1][0]="17";await write("实验数据.xlsx","xlsx","",values);
    time+=61000;
    const second=await run("tick",{id});
    console.log("second",second.last.question,second.last.tool,second.last.needsReview);
    assert.equal(second.status,"done");assert.match(second.last.tool,/20.00%/);
    const note=await run("read",{resource:second.last.resource});
    assert.match(note.text,/同轮比较.*-20\.00%/);
    assert.match(note.text,/跨轮比较.*6\.67%/);
    assert.match(note.text,/上轮待核对事项/);assert.match(note.text,/能耗需要另测功率/);
    const out=process.argv.indexOf("--evidence");
    if(out!==-1){
      const dest=path.resolve(process.argv[out+1]);fs.mkdirSync(dest);
      for(const name of opts.handoff.inputs)fs.copyFileSync(path.join(folder,name),path.join(dest,name),fs.constants.COPYFILE_EXCL);
      for(const name of ["report.xlsx","report.docx","report.pdf","report.csv","report.json"])
        fs.copyFileSync(path.join(folder,second.last.receipt.folder,name),path.join(dest,name),fs.constants.COPYFILE_EXCL);
    }
    assert.equal((await run("board",{board})).logs.length,2);
    assert.equal((await run("status")).resources.length,2);
    console.log("PASS two rounds, trusted data exchange, checkpoints and verified skill");
  }finally{host.close()}
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{
  if(path.dirname(dir)===root&&/^dongbean-research-[\w-]{6}$/.test(path.basename(dir))&&!fs.lstatSync(dir).isSymbolicLink())
    fs.rmSync(dir,{recursive:true,maxRetries:4,retryDelay:200});
});
