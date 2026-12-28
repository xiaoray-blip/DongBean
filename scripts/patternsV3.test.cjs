"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {buildSync}=require("esbuild");
const built=buildSync({entryPoints:[path.resolve(__dirname,"../src/lib/patternsV3.ts")],
  bundle:true,platform:"node",format:"cjs",write:false});
const mod={exports:{}};
new Function("module",built.outputFiles[0].text)(mod);
const {blankPatterns,readPatterns,interruptPatterns,forgetPattern,observe,rate,predict}=mod.exports;
// Calendar arithmetic keeps 09:00 local time when a daylight saving boundary intervenes.
const t=(day,h=9,m=0)=>new Date(2025,0,6+day,h,m,37,123).getTime();
const visit=(p,day,ids,h=9)=>ids.reduce((state,id,i)=>observe(state,id,t(day,h,i*5)),p);
const roundTrip=p=>readPatterns(JSON.parse(JSON.stringify(p)));

test("按工作日、周末、具体星期和时段区分长期偏好，读档保持预测",()=>{
  let p=blankPatterns();
  for(let day=0;day<91;day++){
    p=observe(p,day%7===0?"lab":day%7<5?"study":"play",t(day));
    p=observe(p,day%7<5?"code":"media",t(day,19));
    if(day%7===6)p=roundTrip(p);
  }
  for(const [day,morning,evening] of [[91,"lab","code"],[92,"study","code"],[96,"play","media"]]){
    const forecast=predict(p,t(day));
    assert.equal(forecast.ranked[0].id,morning);
    assert.equal(predict(p,t(day,19)).ranked[0].id,evening);
    assert.ok(forecast.confidence>0&&forecast.confidence<=1);
    assert.equal(forecast.days,91);
    assert.deepEqual(forecast,predict(roundTrip(p),t(day)));
  }
  assert.match(predict(p,t(91)).ranked[0].reason,/13 周.*周一/);
});
test("偶发变化不改写长期偏好，连续两周新习惯超过先前十周",()=>{
  let p=blankPatterns();
  for(let day=0;day<70;day++)p=observe(p,"study",t(day));
  for(let i=0;i<500;i++)p=observe(p,"play",t(70));
  assert.equal(predict(p,t(71)).ranked[0].id,"study");
  for(let day=71;day<85;day++)p=observe(p,"code",t(day));
  assert.equal(predict(p,t(85)).ranked[0].id,"code");
  assert.ok(!predict(p,t(85)).ranked.some(row=>row.id==="play"));
  assert.deepEqual(predict(p,t(265)),predict(blankPatterns(),t(265)));
});
test("120 天合成回放先预测再更新，和同一时刻可用的累计频次基准比较",tctx=>{
  let p=blankPatterns(),hits=0,baselineHits=0,total=0;
  const frequencies=new Map();
  for(let day=0;day<120;day++){
    const morning=day%7===0?"lab":day%7<5?"study":"play";
    const evening=day%7<5?"code":"media";
    for(const [h,usual] of [[9,morning],[19,evening]]){
      // An unrelated activity replaces every thirteenth usual choice.
      const actual=(2*day+Number(h===19))%13===0?"studio":usual;
      if(day>=14){
        const guess=predict(p,t(day,h)).ranked[0]?.id;
        const baseline=[...frequencies].sort((a,b)=>b[1]-a[1])[0]?.[0];
        hits+=Number(guess===actual);baselineHits+=Number(baseline===actual);total++;
      }
      p=observe(p,actual,t(day,h));
      frequencies.set(actual,(frequencies.get(actual)??0)+1);
    }
  }
  tctx.diagnostic("合成任务首选命中 "+hits+"/"+total+"，累计频次基准 "+baselineHits+"/"+total);
  assert.equal(total,212);
  assert.ok(hits>baselineHits&&hits/total>.8);
});
test("只推荐不同日期真实连续进行的活动，短时重复切换与断点不会产生流程",()=>{
  const chain=["study","code","lab"];
  let p=blankPatterns();
  for(let i=0;i<100;i++)p=visit(p,0,chain);
  assert.deepEqual(predict(p,t(0,10)).sequence,[]);
  for(let day=1;day<35;day++)p=visit(p,day,chain);
  const prediction=predict(observe(p,"study",t(35)),t(35,9,2));
  assert.deepEqual(prediction.sequence,chain);
  assert.equal(prediction.ranked[0].id,"code");
  assert.match(prediction.ranked[0].reason,/当前应用/);
  for(const cut of [interruptPatterns,v=>observe(v,"browse",t(v.days.length-1,9,5)),
    v=>observe(v,"file:///private",t(v.days.length-1,9,5))]){
    let separate=blankPatterns();
    for(let day=0;day<3;day++)
      separate=observe(cut(observe(separate,"study",t(day))),"code",t(day,9,10));
    assert.deepEqual(predict(separate,t(3)).sequence,[]);
  }
  let gap=blankPatterns();
  for(let day=0;day<3;day++){
    gap=observe(gap,"study",t(day));
    gap=observe(gap,"code",t(day,9,45));
  }
  assert.deepEqual(predict(gap,t(3)).sequence,[]);
  let returning=blankPatterns();
  for(let day=0;day<3;day++){
    returning=visit(returning,day,["study","code"]);
    returning=observe(returning,"code",t(day,9,20));
    returning=observe(returning,"lab",t(day,9,35));
  }
  assert.deepEqual(predict(returning,t(3)).sequence,chain);
  const separated=forgetPattern(p,"code");
  assert.deepEqual(predict(separated,t(35)).sequence,[]);
  assert.ok(!JSON.stringify(separated).includes("code"));
  assert.deepEqual(predict(p,t(35)).sequence,chain);
});
test("负反馈压低排序并屏蔽整条关联，正反馈可解除，旧快照可恢复",()=>{
  let p=blankPatterns();
  for(let day=0;day<84;day++)p=visit(p,day,["study","code","lab"]);
  const original=JSON.stringify(p);
  const negative=roundTrip(rate(p,"code",false,t(84)));
  const forecast=predict(negative,t(97));
  assert.deepEqual(forecast.muted,["code"]);
  assert.ok(!forecast.ranked.some(v=>v.id==="code"));
  assert.deepEqual(forecast.sequence,[]);
  assert.deepEqual(predict(negative,t(98)).muted,[]);
  const accepted=rate(negative,"code",true,t(85));
  assert.deepEqual(predict(accepted,t(85)).muted,[]);
  assert.equal(predict(accepted,t(85)).ranked[0].id,"code");
  assert.equal(JSON.stringify(p),original);
  assert.equal(predict(rate(blankPatterns(),"play",true,t(0)),t(0)).ranked[0].id,"play");
});
test("按小时去重，拒绝路径、链接、任意标题和时间越界，导入过滤未知字段",()=>{
  const clean=blankPatterns(),at=t(0);
  for(const id of ["","研究文档","https://example.org","C:/project/file.py","__proto__","constructor",123,null]){
    assert.deepEqual(observe(clean,id,at),clean);
    assert.deepEqual(rate(clean,id,true,at),clean);
  }
  for(const bad of [NaN,Infinity,-1,8.64e15+1,"123",true]){
    assert.deepEqual(observe(clean,"study",bad),clean);
    assert.deepEqual(rate(clean,"study",false,bad),clean);
    assert.deepEqual(predict(clean,bad),predict(clean,at));
  }
  const p=visit(clean,0,["study","code"]);
  const tainted=structuredClone(p);
  tainted.title="private";
  tainted.tail.note="private";
  tainted.days[0].hours.private=5;
  tainted.days[0].links.push({ids:["study","private","code"],hour:9});
  tainted.days[0].links.push({ids:[,"code"],hour:9});
  tainted.feedback.push({id:"private",day:tainted.days[0].day,positive:true});
  assert.deepEqual(readPatterns(tainted),p);
  assert.deepEqual(readPatterns({version:3,days:Array(181).fill(p.days[0]),feedback:[]}),clean);
  assert.ok(!JSON.stringify(p).includes(String(at)));
  assert.equal(observe(p,"code",t(0,9,10)),p);
  assert.deepEqual(observe(blankPatterns(),"study",t(0)),observe(blankPatterns(),"study",t(0,9,14)));
});
test("高频跨年使用仍有容量限制，到期压缩，不把浏览活动拼接为本地计划",()=>{
  let p=blankPatterns();
  const ids=["code","lab","home","studio","room","play","physics","study","media","browse"];
  for(let day=0;day<400;day++){
    p=visit(p,day,ids);
    p=visit(p,day,[...ids].reverse(),11);
  }
  assert.equal(p.days.length,180);
  assert.ok(p.days.every(d=>d.links.length<=24));
  assert.ok(JSON.stringify(p).length<400000);
  assert.deepEqual(roundTrip(p),p);
  assert.ok(!predict(p,t(400)).sequence.includes("browse"));
  assert.equal(predict(p,t(400)).ranked.length,6);
  assert.equal(observe(p,"home",t(589)).days.length,1);
});
