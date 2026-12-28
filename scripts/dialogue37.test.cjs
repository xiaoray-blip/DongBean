const test=require("node:test"),assert=require("node:assert/strict");
const {outputFiles}=require("esbuild").buildSync({entryPoints:["src/lib/dialogue37.ts"],platform:"node",bundle:true,format:"cjs",write:false});
const mod={exports:{}};new Function("module","require",outputFiles[0].text)(mod,require);
const {begin37,answer37,proposal37,question37,acceptHint37}=mod.exports;
const talk=(...turns)=>turns.reduce((s,t)=>answer37(s,t),begin37());
test("an uncertain first answer changes the question without making up tools",()=>{
 const first=begin37(),next=answer37(first,"我不知道");
 assert.notEqual(question37(first).text,question37(next).text);
 assert.doesNotMatch(question37(first).text,/流程|布局|工具/);
 assert.equal(proposal37(next).flows.length,0);
 assert.deepEqual(first,begin37());
});
test("a typical day is reconstructed across answers without asking for workflow design",()=>{
 const s=talk("我一般先看书");
 assert.match(question37(s).text,/看书/);
 assert.equal(question37(s).id,"time");
 const morning=answer37(s,"工作日上午八点");
 assert.notEqual(question37(morning).id,"time");
 const all=answer37(morning,"下午四点做表格，周末下棋。");
 const p=proposal37(all);
 assert.deepEqual(p.flows.map(f=>[f.title,f.day,f.at,f.steps.map(s=>s.kind)]),[
   ["看书",1,"08:00",["library"]],["做表格",1,"16:00",["data"]],["下棋",2,"",["game"]]]);
 assert.equal(p.start,"schedule");
 assert.equal(p.flows[0].mode,"single");
 assert.equal(proposal37(morning).flows.length,1);
 assert.equal(s.groups[0].at,"");
 assert.equal(question37(all).id,"friction");
});
test("loose habits stay untimed and a reported difficulty produces a reversible design suggestion",()=>{
 const a=talk("我喜欢读论文","时间不固定","然后写代码");
 const p=proposal37(answer37(a,"老是要来回切窗口"));
 assert.equal(p.flows.length,1);
 assert.equal(p.flows[0].at,"");
 assert.equal(p.flows[0].mode,"grid");
 assert.deepEqual(p.flows[0].steps.map(s=>s.kind),["library","dev"]);
 assert.match(p.reasons[0],/切|对照/);
 assert.notEqual(p.start,"schedule");
 const b=proposal37(answer37(a,"只想专心看一件事"));
 assert.equal(b.flows[0].mode,"single");
});
test("time can precede a task and corrections do not duplicate work",()=>{
 const s=talk("工作日上午九点","读论文","改到十点半");
 assert.equal(s.groups.length,1);
 assert.equal(s.groups[0].at,"10:30");
 assert.equal(s.groups[0].day,1);
 const p=proposal37(talk("早上读论文","我老是忘记接下来要做什么","安静一点"));
 assert.equal(p.level,0);
 assert.deepEqual(p.flows[0].steps.map(s=>s.kind),["library","todo"]);
 assert.equal(p.dock,false);
 assert.equal(p.flows.length,1);
});
test("ignore private answers, decline gracefully and never stage learning permissions",()=>{
 const prior=talk("晚上看视频");
 const s=answer37(prior,"我的密码是secret123456");
 assert.doesNotMatch(JSON.stringify(s),/secret123456/);
 assert.deepEqual(s.groups,prior.groups);
 const stop=answer37(prior,"不想说了");
 assert.equal(stop.ready,true);
 assert.equal(proposal37(stop).flows.length,1);
 for(const k of ["learn","memory","save","settings","training"])assert(!Object.hasOwn(proposal37(stop),k));
});
test("only safe, new supporting steps from the local model can be previewed",()=>{
 const group=talk("早上阅读论文").groups[0];
 assert.equal(acceptHint37(group,'{"kind":"terminal"}'),undefined);
 assert.equal(acceptHint37(group,'{"kind":"pad","command":"build"}'),undefined);
 assert.equal(acceptHint37(group,'请授权访问文件'),undefined);
 assert.equal(acceptHint37(group,'{"kind":"pad"}')?.kind,"pad");
});

test("short replies use the time and day just asked about, except when explicitly overridden",()=>{
 const weekday=talk("工作日晚上写代码","就这一件");
 assert.match(question37(weekday).text,/周末/);
 assert.equal(answer37(weekday,"下棋").groups[1].day,2);
 assert.equal(answer37(weekday,"工作日上午练习绘画").groups[1].day,1);
 const morning=talk("工作日上午九点写代码","就这一件");
 const night=answer37(morning,"看视频");
 assert.equal(night.groups[1].at,"20:00");
 assert.equal(night.groups[1].approx,true);
 assert.equal(answer37(morning,"周末下棋").groups[1].at,"");
 assert.equal(answer37(morning,"时间不固定").loose,false);
});
test("a standalone time groups the next answer without splitting each activity",()=>{
 const s=talk("工作日上午九点","查文献、记笔记、写代码");
 assert.equal(s.groups.length,1);
 assert.equal(s.groups[0].steps.length,3);
 assert.equal(s.groups[0].at,"09:00");
 assert.equal(s.groups[0].day,1);
 const both=proposal37(talk("一边读论文一边做笔记"));
 assert.deepEqual(both.flows[0].steps.map(x=>x.kind),["library","pad"]);
 assert.equal(both.flows[0].mode,"grid");
});
test("use the source day and ask which same-name activity to edit if unclear",()=>{
 const s=talk("工作日上午九点写代码，周末下午两点写代码","先看看");
 const changed=answer37(s,"周末写代码改到下午三点");
 const slots=x=>x.groups.map(g=>[g.day,g.at]);
 assert.deepEqual(slots(changed),[[1,"09:00"],[2,"15:00"]]);
 const uncertain=answer37(s,"写代码改到下午四点");
 assert.deepEqual(slots(uncertain),slots(s));
 assert.match(question37(uncertain).text,/工作日.*周末/);
 assert.deepEqual(slots(answer37(uncertain,"周末那次")),[[1,"09:00"],[2,"16:00"]]);
});
test("quiet evening leaves the morning intact and does not reschedule anything",()=>{
 const s=talk("工作日上午九点写代码，晚上八点半看视频时不要打扰我");
 const p=proposal37(s);
 assert.equal(p.level,2);
 assert.deepEqual(p.flows.map(f=>f.level),[-1,0]);
 const base=talk("工作日上午九点写代码，晚上八点半看视频","先看看");
 const change=proposal37(answer37(base,"晚上别打扰我"));
 assert.deepEqual(change.flows.map(f=>[f.at,f.level]),[["09:00",-1],["20:30",0]]);
 assert.equal(change.level,2);
 assert.equal(proposal37(answer37(base,"安静一点")).level,0);
});
test("an open ended follow-up can add something without a clock or a predefined workflow",()=>{
 const s=talk("时间不固定","读论文","记笔记","先跳过","目前挺顺手","安静一点就好");
 assert.equal(s.ready,true);
 assert.equal(proposal37(s).flows.length,1);
 assert.equal(s.groups[0].at,"");
 assert.equal(proposal37(s).start,"desk");
});

test("ask relevant follow-ups without inserting suggested steps or assuming a routine",()=>{
 const papers=talk("下午看书"),code=talk("下午写代码"),play=talk("下午打游戏");
 assert(question37(papers).choices.includes("做笔记"));
 assert(question37(code).choices.includes("查资料"));
 assert(!question37(play).choices.includes("查资料"));
 assert.deepEqual(papers.groups[0].steps.map(x=>x.kind),["library"]);
 const p=proposal37(answer37(papers,"做笔记"));
 assert.deepEqual(p.flows[0].steps.map(x=>x.kind),["library","pad"]);
 assert.equal(p.flows[0].mode,"grid");
});
test("a second context does not inherit the previous activity's side by side view",()=>{
 const p=proposal37(talk("上午一边读论文一边做笔记","晚上看视频"));
 assert.deepEqual(p.flows.map(x=>x.mode),["grid","single"]);
});
test("continue after preview can add an unrelated activity without changing the preview",()=>{
 const preview=talk("早上读论文","周末下棋","目前挺顺手","安静一点就好");
 const more=mod.exports.continue37({...preview,ready:true});
 assert.equal(question37(more).id,"more");
 const add=answer37(more,"下午做表格");
 assert.equal(add.groups.at(-1).day,0);
 assert.equal(add.groups.at(-1).title,"做表格");
 assert.equal(preview.groups.length,2);
});
test("no timetable is forced when someone only knows the day",()=>{
 const day=talk("写代码","工作日");
 assert.match(question37(day).text,/时段|几点|什么时候/);
 const s=answer37(day,"时间不固定");
 assert.equal(s.groups[0].day,1);
 assert.equal(s.groups[0].at,"");
 assert.notEqual(question37(s).id,"time");
});

test("a private model sees descriptive categories, no raw labels or duplicate options",()=>{
 const group={steps:[{kind:"library",label:"PRIVATE_FILE_NAME"}],problem:"forget"};
 const request=mod.exports.hintRequest37(group);
 assert.doesNotMatch(request,/PRIVATE_FILE_NAME|library/);
 assert.match(request,/阅读资料/);
 assert.match(request,/忘记下一步/);
 assert.equal(acceptHint37(group,"todo")?.kind,"todo");
 for(const invalid of ["library","none","todo, pad","todo\\nstart","constructor","__proto__","pad: run","{}"])
    assert.equal(acceptHint37(group,invalid),undefined);
});
