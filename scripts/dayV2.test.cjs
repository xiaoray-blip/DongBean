const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
function load(entry){
  const code=require("esbuild").buildSync({entryPoints:[path.resolve(__dirname,"../src/lib",entry+".ts")],
    bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
  const mod={exports:{}};
  new Function("module","require",code)(mod,require);
  return mod.exports;
}
const {hear,reply,blankPersonal,personal,scheduled,volume,parseHint,designDay}=load("dayV2");
const {blankWorld}=load("living");
const {initial}=load("workspace");
const question="工作日上午十点下棋，下午三点记录实验，晚上七点写代码。周末听音乐。";
test("自然安排不会把工作日当作上班，也不会从标点推断需求",()=>{
  const p=hear(blankPersonal(),question);
  assert.deepEqual(p.moments.map(v=>[v.topic,v.at,v.day]),[["game","10:00",1],["papers","15:00",1],["code","19:00",1],["media","",2]]);
  assert.deepEqual(hear(p,question),p);
  assert.equal(hear(p,"不要下棋").moments.length,3);
  assert.equal(hear(p,"看看书，也写点东西").moments.length,6);
  assert.equal(hear(p,"早上八点半读书").moments.at(-1).at,"08:30");
});
test("不同时间的安静设置只缩小参与程度，单日计划到期失效",()=>{
  const p=hear(hear(blankPersonal(),"偶尔提建议"),"工作日上午九点学习，晚上八点打游戏时别打扰我，周末十一点写代码，假期下午三点看书，今天零点记账");
  p.status="ready";
  const day=new Date(2026,11,23,10);
  for(const m of p.moments)if(m.day===3)m.date="2026-12-23";
  assert.equal(volume(p,day),3);
  assert.equal(volume(p,new Date(2026,11,23,21)),0);
  assert.deepEqual(scheduled(p,day).map(v=>v.topic),["life","read","game"]);
  assert.deepEqual(scheduled(p,new Date(2026,11,26)).map(v=>v.topic),["code"]);
  assert.deepEqual(scheduled({...p,holiday:true},new Date(2026,11,26)).map(v=>v.topic),["read"]);
  assert.equal(volume({...p,level:0},day),0);
});
test("拒答、隐私和越权提议不创建资料",()=>{
  const p=blankPersonal();
  for(const raw of ["先不聊","我不想说我的工作","为什么要问我的生活","阅读 密码 2356"])assert.equal(hear(p,raw),p);
  assert(!reply(p,"不想说",1).includes("？"));
  assert.throws(()=>parseHint('{"topics":["code"],"question":"你住在哪里呀？"}'));
  assert.throws(()=>parseHint('{"topics":[],"question":"今天想做什么？","exec":"x"}'));
  assert.throws(()=>personal({...p,level:8}));
  assert.throws(()=>personal({...p,moments:[{topic:"bad"}]}));
  assert.throws(()=>personal({...p,moments:[{...hear(p,"阅读").moments[0],at:"25:90"}]}));
});
test("同一课题复用空间，确认安排不会打开权限或改动已有数据",()=>{
  const day=hear(blankPersonal(),"上午记录实验，下午记录实验。");
  day.status="ready";
  const {world,desktop}=designDay(blankWorld(),initial(),day,"lake",false);
  assert.equal(world.boards.length,1);assert.match(world.boards[0].design.goal,/实验/);
  assert.equal(desktop.learn,false);
  world.boards[0].source="keep";
  const again=designDay(world,desktop,hear(world.personal,"晚上记录实验"),"night",false);
  assert.deepEqual(again.world.boards,world.boards);
});
test("拒绝无效图像和超界尺寸",()=>{
  const {header}=require("../electron/visionV2.cjs");
  assert.equal(header(Buffer.alloc(19)),false);
  const jpg=Buffer.alloc(24);
  jpg.set([255,216,255,192,0,12,8,1,0,2,0,1]);
  assert.equal(header(jpg),true);
  jpg.writeUInt16BE(1025,7);assert.equal(header(jpg),false);
});
test("同一个主题按日期分别安排、改期和撤销，句中时间不会拆成重复活动",()=>{
  const original=hear(blankPersonal(),"工作日早上九点十五分阅读资料周末晚上八点阅读资料");
  assert.deepEqual(original.moments.map(v=>[v.topic,v.at,v.day]),[["read","09:15",1],["read","20:00",2]]);
  const update=hear(original,"把周末的阅读资料改到晚上九点半");
  assert.deepEqual(update.moments.map(v=>v.at),["09:15","21:30"]);
  assert.deepEqual(hear(update,"取消周末阅读资料").moments.map(v=>v.day),[1]);
  assert.deepEqual(hear(original,"周末晚上25:70阅读资料"),original);
});
test("只在唯一待安排的事项上补充时段，多项歧义时询问，非固定时间不强行安排",()=>{
  const p=hear(blankPersonal(),"看书，写代码");
  assert.deepEqual(hear(p,"晚上九点半"),p);
  assert.deepEqual(hear(hear(p,"早上八点看书"),"晚上九点半").moments.map(v=>v.at),["08:00","21:30"]);
  assert.equal(hear(blankPersonal(),"晚上写代码，时间不固定").moments.length,1);
  assert.equal(hear(blankPersonal(),"晚上写代码时间不固定").moments[0].at,"");
  assert.ok(!reply(p,"时间不固定",1).includes("？"));
});
test("引导给出当前活动的实际例子，避免连续追问和对安静用户的打扰",()=>{
  const p=blankPersonal();
  assert.notEqual(reply(p,"不知道",1),reply(p,"不知道",2));
  assert.match(reply(hear(p,"记录实验"),"能帮我做什么",1),/实验/);
  assert.match(reply(hear(p,"写代码"),"能做什么",1),/脚本/);
  assert.equal(hear(p,"请不要记录我的资料").moments.length,0);
  const quiet=hear(p,"白天写代码，晚上看书，喜欢安静一点");
  assert.equal(quiet.level,0);
  assert.ok(!reply(quiet,"我不知道",1).includes("？"));
  assert.equal(hear(quiet,"偶尔提醒我").level,3);
  assert.deepEqual(hear(quiet,"偶尔提醒我").moments,quiet.moments);
});
test("同一时段多个事项取更安静的偏好",()=>{
  const p=hear(hear(blankPersonal(),"主动一点"),"早上九点写代码时别打扰我，早上九点阅读资料，中午下棋");
  p.status="ready";
  assert.equal(volume(p,new Date(2026,11,24,10)),0);
  assert.equal(volume(p,new Date(2026,11,24,13)),4);
});
