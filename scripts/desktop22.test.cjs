const assert=require("node:assert/strict");
const {test}=require("node:test");
const path=require("node:path");
const {buildSync}=require("esbuild");

function load(name,document){
  const {outputFiles}=buildSync({
    entryPoints:[path.resolve(__dirname,"../src/lib/"+name+".ts")],
    bundle:true,platform:"node",format:"cjs",write:false
  });
  const mod={exports:{}};
  new Function("module","document","crypto",outputFiles[0].text)(mod,document,require("node:crypto"));
  return mod.exports;
}
const json=JSON.stringify;
const edges=load("edges22"),profile=load("profile22"),start=load("start22"),life=load("life22");

test("edge settings preserve known triggers, ignore executable-looking values and reject incompatible imports",()=>{
  const cfg=edges.defaultEdges22();
  assert.deepEqual(edges.readEdges22(json(cfg)),cfg);
  cfg.enabled="true";cfg.delay=7;cfg.items.extra={};
  Object.assign(cfg.items.partner,{action:"https://example.org",side:"constructor",pin:1,at:102,command:"unknown"});
  Object.assign(cfg.items.west,{action:"__proto__",at:-30,enabled:"false"});
  const data=JSON.parse(edges.cleanEdges22(json(cfg)));
  assert.equal(data.enabled,false);
  assert.equal(data.delay,125);
  assert.equal(data.items.extra,undefined);
  assert.deepEqual(data.items.partner,{action:"chat",side:"bottom",pin:false,enabled:true,at:99});
  assert.deepEqual(data.items.west,{action:"resources",side:"left",pin:false,enabled:false,at:1});
  for(const raw of ["null","[]",json({...cfg,v:2}),json({...cfg,items:[]}),json({...cfg,long:"x".repeat(4000)})])
    assert.throws(()=>edges.cleanEdges22(raw));
});

test("edge drags snap to each side and collisions stay in bounds without changing saved positions",()=>{
  for(const [x,y,side,at] of [[1,100,"left",20],[999,400,"right",80],[600,1,"top",60],[250,499,"bottom",25]])
    assert.deepEqual(edges.snap22({x,y},1000,500),{side,at});
  const cfg=edges.defaultEdges22();
  for(const item of Object.values(cfg.items))Object.assign(item,{side:"top",at:99});
  cfg.items.east.enabled=false;
  const before=json(cfg);
  for(const w of [360,1024]){
    const pos=edges.positions22(cfg,w,600),xs=Object.values(pos).sort((a,b)=>a-b);
    assert.equal(pos.east,undefined);
    assert.equal(xs.length,6);
    assert.ok(xs.every((x,i)=>x>0&&x<w&&(!i||x-xs[i-1]>=54)));
  }
  assert.equal(json(cfg),before);
});

test("only explicit recurring instructions set a preference, which preserves other panels and leaves the original layout intact",()=>{
  assert.equal(profile.rule22("论文旁边放笔记"),null);
  assert.equal(profile.rule22("以后阅读论文右侧放笔记"),"book");
  assert.equal(profile.rule22("默认写代码配数据表格"),"code");
  assert.equal(profile.rule22("忘掉默认布局"),"manual");
  const d={cells:["todo","pad","library"].map(kind=>({id:kind,kind,size:3}))};
  const before=json(d);
  assert.equal(profile.tune22(d,{rule:"code"}),d);
  assert.equal(profile.tune22(d,{rule:"manual"}),d);
  const tuned=profile.tune22(d,{rule:"book"});
  assert.deepEqual(tuned.cells.map(c=>[c.kind,c.size]),[["library",8],["pad",4],["todo",3]]);
  assert.equal(json(d),before);
  const code=profile.tune22({cells:[{kind:"dev",id:"one"}]},{rule:"code"});
  assert.deepEqual(profile.tune22(code,{rule:"code"}).cells.map(c=>c.kind),["dev","data"]);
});

test("preference cleaning bounds free text and favorites and rejects non-boolean permissions",()=>{
  const source={goal:"研".repeat(240),model:"toString",rule:"constructor",combo:"Ctrl+Alt+Delete",global:1,minimal:"yes",
    hidden:["todo","todo","not-a-panel"],favorites:[false,"x".repeat(121),...Array(321).fill("demo")],extra:"drop"};
  const data=JSON.parse(profile.cleanProfile22(json(source)));
  assert.deepEqual(data,{...profile.profile22(),goal:"研".repeat(220),hidden:["todo"],favorites:Array(320).fill("demo")});
  const explicit={...data,model:"lite",combo:"Alt+Q",rule:"code",interests:"仿真",global:true};
  assert.deepEqual(profile.profile22(json(explicit)),explicit);
  const summary=profile.preferenceSummary(explicit,{boards:[]});
  assert.match(summary,/兴趣 仿真/);
  assert.match(summary,/尽量避免 行动清单/);
});

const night={from:"22:00",until:"07:30",min:640,max:1600,target:"board_22"};
const day={from:"00:00",until:"00:00",min:0,max:0,target:"desktop"};
test("explicit startup wins, then first local time and window match including midnight and exact width limits",()=>{
  const cfg={...start.defaultStart22(),rules:[night,day]};
  const pick=(h,m,w)=>start.chooseStart22(json(cfg),new Date(2026,11,23,h,m),w);
  assert.equal(pick(22,0,640),"board_22");
  assert.equal(pick(7,29,1600),"board_22");
  assert.equal(pick(7,30,1600),"desktop");
  assert.equal(pick(0,0,639),"desktop");
  assert.equal(pick(0,0,1601),"desktop");
  cfg.target="last";
  assert.equal(pick(0,1,720),"last");
  assert.equal(start.chooseStart22(""),"default");
});

test("invalid startup imports fail closed while damaged local values have safe defaults",()=>{
  const cfg=start.defaultStart22();
  for(const patch of [{from:"24:00"},{until:"12:60"},{min:-1},{max:32001},{min:1000,max:900},
    {max:5.5},{target:"file:///foo"},{target:"__proto__"}]){
    const value=json({...cfg,rules:[{...night,...patch}]});
    assert.throws(()=>start.cleanStart22(value));
    assert.deepEqual(start.readStart22(value),cfg);
  }
  assert.throws(()=>start.cleanStart22(json({...cfg,rules:Array(13).fill(day)})));
  assert.deepEqual(JSON.parse(start.cleanStart22(json({...cfg,theme:"url(x)",font:"constructor",ai:"always",command:"x"}))),cfg);
});

test("preview styles only set whitelisted document attributes and fully restore the previous theme",()=>{
  const attrs=new Map([["data-start22-theme","lake"],["lang","zh-CN"]]);
  const before=new Map(attrs);
  const doc={documentElement:{getAttribute:k=>attrs.get(k)??null,setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k)}};
  const styles={theme:"night",font:"mono",scale:"larger",density:"tight",motion:"still"};
  const restore=load("start22",doc).applyStyle22(json({...start.defaultStart22(),...styles,ai:"manual"}));
  for(const [k,v] of Object.entries(styles))assert.equal(attrs.get("data-start22-"+k),v);
  assert.equal(attrs.has("data-start22-ai"),false);
  restore();
  assert.deepEqual(attrs,before);
});

const appointment={id:"a",when:"2028-02-29T09:15",title:"  复现实验  ",note:"",done:false,seen:false,notify:true};
const calendar=(...events)=>json({version:1,enabled:true,events});
test("local calendar validates leap days, Monday-aligned grids and bounded, uniquely identified appointments",()=>{
  const days=life.month22("2028-02-10");
  assert.equal(days.length%7,0);
  assert.equal(days[1],"2028-02-01");
  assert.equal(days.filter(Boolean).length,29);
  const b={...appointment,when:"2028-02-28T20:00",id:"b",command:"unknown"};
  const data=JSON.parse(life.cleanLife22(calendar(appointment,b)));
  assert.deepEqual(data.events.map(e=>e.id),["b","a"]);
  assert.equal(data.events[0].command,undefined);
  assert.equal(data.events[1].title,"复现实验");
  assert.throws(()=>life.parseLife22(calendar(appointment,appointment)));
  for(const patch of [{id:"../file"},{when:"2027-02-29T09:15"},{when:"2028-02-29T24:00"},{notify:1},
    {title:"  "},{title:"x".repeat(101)},{note:"\0"},{note:"x".repeat(801)}])
    assert.throws(()=>life.parseLife22(calendar({...appointment,...patch})));
});

test("alerts are confined to the scheduled local minute and honor all opt-outs",()=>{
  const current=life.parseLife22(calendar(appointment));
  const at=seconds=>new Date(2028,1,29,9,15,seconds);
  assert.equal(life.localMinute22(at(59)),appointment.when);
  assert.deepEqual([-1,0,59,60].map(s=>life.due22(current,at(s)).length),[0,1,1,0]);
  assert.deepEqual(life.due22({...current,enabled:false},at(10)),[]);
  for(const p of [{seen:true},{done:true},{notify:false}])
    assert.deepEqual(life.due22({...current,events:[{...appointment,...p}]},at(10)),[]);
});
