"use strict";
// Real service, compiled recipes, foreground leases and canvas gateway. All
// documents are synthetic. The stalled sandbox never executes supplied code.
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {readFileSync}=require("node:fs");
const path=require("node:path");
const {buildSync,transformSync}=require("esbuild");
const code=buildSync({stdin:{resolveDir:path.join(__dirname,"../src/lib/service"),contents:[
  'export {createServiceAgent} from "../serviceAgent";',
  'export {Allocator} from "./adaptive/allocator";',
  'export {suites} from "./adaptive/assessment";',
  'export {createMinimalEnvironment,listLayoutComponentIds,replaceSlotInLayout,DEFAULT_SPEEDUP_TOOL,RTL_VARIANTS} from "../../platform/protocol";',
  'export {validateTool22} from "../forge22";',
  'export {interruptible} from "./cycle/limits";',
  'export {executeService,heading} from "./execution";',
  'export {makeServiceRecipe} from "./adaptive/programs";',
  'export {readPassages,compareTables,makeCard} from "../serviceDesk";',
  'export {withCanvasService} from "../../platform/canvas/service";'
].join("\n")},bundle:true,format:"cjs",platform:"node",write:false,external:["*?worker&inline"]}).outputFiles[0].text;
const gateway=transformSync(readFileSync(path.join(__dirname,"../src/platform/engineGateway.ts"),"utf8"),
  {format:"cjs",loader:"ts"}).code;
function load(window={}){
  const mod={exports:{}};
  new Function("module","exports","require","window",code)(mod,mod.exports,require,window);
  return mod.exports;
}
const {createServiceAgent,executeService,heading,makeServiceRecipe,readPassages,compareTables,makeCard}=load();
function fixture(t){
  const agent=createServiceAgent(()=>0);
  t.after(()=>agent.reset());
  const host={guard(){},foreground:()=>true,blocked:()=>false,sensitive:()=>false,id:randomUUID,
    read:async()=>({}),feedback:async()=>({enabled:false,items:[]})};
  return {agent,host,send:q=>agent.handle(q,host)};
}
const lesson={prepare:{unique:"seen",heading:"first"},finish:{prefer:"longest",length:3}};
const table={prepare:{chunk:2},finish:["review","equal","different"]};
test("H1 研读切分遇空格时真实服务、候选和预编译均保留逐字原文",async t=>{
  const {send}=fixture(t);
  for(const text of ["alpha beta ".repeat(75),"中文 演示 ".repeat(132),"word ".repeat(153),"🪴 水 木 ".repeat(134)]){
    const request={action:"execute",kind:"study",text};
    const recipe=makeServiceRecipe(request);
    const passages=readPassages(text);
    assert.equal(passages.join(""),text.trim());
    for(const row of [await send(request),recipe.execute(lesson),recipe.execute(lesson,undefined,recipe.compile(lesson))]){
      assert.equal(row.verified,true);
      assert.deepEqual(row.result.blocks,passages);
      for(const card of row.result.cards){
        assert.ok(passages.includes(card.excerpt));
        assert.equal(card.front,card.excerpt.split(card.key).join("____"));
      }
      if(!text.startsWith("word"))assert.equal(row.result.cards.length,2);
    }
  }
  assert.equal(makeCard("  alpha beta  "," beta ").excerpt,"alpha beta");
  const repeated=await send({action:"execute",kind:"study",text:"单\n单\n单"});
  assert.equal(repeated.result.removed,2);
  assert.deepEqual(repeated.result.cards,[]);
});
test("H1 研读内部故障不能通过改写、重排、删去原文或虚构提纲与练习获取验证标记",()=>{
  const req={kind:"study",text:"first sample\nsecond sample\nfirst sample"};
  const pack=blocks=>({blocks,outline:blocks.map(heading)});
  for(const program of [
    {prepare:()=>pack(["UNRELATED"]),finish:()=>[]},
    {prepare:source=>pack(source.splice(0,1))},
    {prepare:source=>pack(source.slice(0,2).reverse())},
    {prepare:source=>({blocks:source.slice(0,2),outline:["other","another"]})},
    {finish:blocks=>{blocks[0]="other";return [makeCard("other sample","other")]}},
    {finish:blocks=>[makeCard(blocks[0],"first"),makeCard(blocks[0],"first")]},
    {finish:blocks=>[makeCard(blocks[1],"second"),makeCard(blocks[0],"first")]},
    {finish:()=>[]},
    {finish:()=>Array(2)}
  ])assert.throws(()=>executeService(req,undefined,{study:program}),/原文/);
});
test("H1 清单故障阶段不得改写使用者已选择的规则或由它们验证自己的输出",()=>{
  for(const step of ["prepare","finish"]){
    const rules=step==="prepare"?["trim","unique"]:["sort","number"];
    const req={kind:"create",text:"  b\na\na",rules};
    const program={[step]:(rows,selected)=>{selected.length=0;return rows}};
    assert.throws(()=>executeService(req,undefined,{list:program}),/规则/);
    assert.deepEqual(executeService(req).result.rules,rules);
  }
});
test("H1 对照保留单位、缺项、重名及行号，内部计数恰好平衡也必须逐项符合原表",async t=>{
  const req={action:"execute",kind:"compare",left:"名称,值,单位\n甲,1,kg\n乙,1,g\n丙,4,g\n丙,5,g",
    right:"名称,值,单位\n甲,1000,g\n乙,2,g\n丁,3,L"};
  const expected=compareTables(req.left,req.right),recipe=makeServiceRecipe(req);
  for(const row of [await fixture(t).send(req),recipe.execute(table),recipe.execute(table,undefined,recipe.compile(table))]){
    assert.equal(row.verified,true);
    assert.deepEqual(row.result,expected);
  }
  for(const mutate of [
    r=>r.rows[0].name="UNRELATED",r=>r.rows[0].linesA="88",r=>r.rows[0].linesB="99",
    r=>r.rows[0].a="3 kg",r=>r.rows[0].b="0 g",r=>r.rows[0].reason="错误",
    r=>{r.rows[1].status="equal";r.changed--;r.equal++},
    r=>{r.equal++;r.changed--},r=>{r.review+=0.5;r.changed-=0.5},
    r=>r.converted=0,r=>r.literal=true,r=>r.rows.reverse(),r=>{r.rows.pop();r.review--},
    r=>delete r.rows[0]
  ])assert.throws(()=>executeService(req,undefined,{compare:()=>{
    const broken=structuredClone(expected);mutate(broken);return broken;
  }}),/完整对齐/);
});
function desktop(dispatch,tryTool22){
  const window={dongBeanEngine:{dispatch}};
  const mod={exports:{}};
  const imports={"./canvas/service":load(window),"../lib/forge22":{tryTool22,validateTool22:x=>x}};
  new Function("module","exports","require","window",gateway)(mod,mod.exports,id=>imports[id]??{},window);
  return mod.exports;
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const example=(tool,fields)=>tool.tests.find(x=>x.input===JSON.stringify(fields))?.expected;
for(const stuck of ["begin","sandbox","finish"]){
  test("Canvas "+stuck+" 不回应时撤销立即结束，迟到结果释放一次宿主占用且不交付",async t=>{
    const {send,agent}=fixture(t);
    const owner=new AbortController(),gate=Promise.withResolvers(),entered=Promise.withResolvers();
    const events=[];let token,trials=0;
    const app=desktop(async req=>{
      events.push(req.event);
      if(req.event===stuck){
        const result=req.event==="begin"?await send(req):undefined;
        entered.resolve();await gate.promise;
        return result??{ok:true,operationId:req.operationId};
      }
      return send(req);
    },async(tool,fields,signal)=>{
      trials++;token=signal;
      if(stuck==="sandbox"){entered.resolve();await gate.promise}
      return example(tool,fields)??"233.15 K  |  -40.00 °F";
    });
    const work=app.createAndVerifySandboxedTool("温度换算",owner.signal).then(()=>"delivered",e=>e.name);
    await entered.promise;
    assert.equal(agent.canStartBackground(),false);
    if(stuck==="finish")app.cancelPlatformTasks();else owner.abort();
    const state=await Promise.race([work,flush().then(()=>"pending")]);
    gate.resolve();await flush();
    assert.equal(state,"AbortError");
    if(token)assert.equal(token.aborted,true);
    assert.equal(await work,"AbortError");
    assert.equal(trials,stuck==="begin"?0:stuck==="sandbox"?1:4);
    assert.deepEqual(events,stuck==="finish"?["begin","finish","cancel"]:["begin","cancel"]);
    assert.equal(agent.canStartBackground(),true);
  });
}
test("Canvas 目标校验失败立即撤销，后续正常任务可再次验证",async t=>{
  const {send,agent}=fixture(t);
  const events=[];let correct=false;
  const app=desktop(q=>{events.push(q.event);return send(q)},
    async(tool,fields)=>example(tool,fields)??(correct?"233.15 K  |  -40.00 °F":"wrong"));
  await assert.rejects(app.createAndVerifySandboxedTool("温度换算"),/未满足/);
  assert.equal(agent.canStartBackground(),true);
  correct=true;
  const row=await app.createAndVerifySandboxedTool("温度换算");
  assert.equal(row.passedCases,row.totalCases);
  assert.deepEqual(events,["begin","cancel","begin","finish"]);
  assert.equal(agent.canStartBackground(),true);
});
test("Canvas 整轮沿用 30 秒上限，同步耗时越界不得交付或续期",async t=>{
  let now=0;
  t.mock.method(performance,"now",()=>now);
  const events=[];
  const {withCanvasService}=load({dongBeanEngine:{dispatch:async q=>{
    events.push(q.event);if(q.event==="begin")now+=18000;
    return {ok:true,operationId:"test"};
  }}});
  await assert.rejects(withCanvasService(undefined,async()=>{now+=12001;return true},2),/到期|超时/);
  assert.deepEqual(events,["begin","cancel"]);
});
test("H2 故障候选未通过原表核验，只可继续纯执行，取消后不得重试或交付",async t=>{
  const {Allocator,suites}=load();
  const req={kind:"compare",left:"项目,值\nfixture-a,1\nb,2",right:"项目,值\nfixture-a,2\nb,2"};
  for(const stop of [false,true]){
    const recipe=makeServiceRecipe(req),allocator=new Allocator();
    t.after(()=>allocator.reset());
    const suite=suites.compare,controller=new AbortController(),tried=[],calls=[];
    const host={blocked:()=>false,assess:async()=>({identity:"fixture",budget:2,source:"local",current:async()=>true,
      authorize:async()=>true,ask:async(_,raw)=>{
        assert.doesNotMatch(raw,/fixture-a/);
        const q=JSON.parse(raw);calls.push(q.phase);
        return JSON.stringify(q.phase==="program"?table:Object.fromEntries(["prepare","finish"].map(k=>
          [k,[suite[k].easy[1],suite[k].hard[1]]])));
      }})};
    const work=allocator.run("compare",suite,{...recipe,execute(p,...args){
      tried.push(Object.keys(p).length);
      if(!Object.keys(p).length)return recipe.execute(p,...args);
      if(stop)controller.abort();
      return executeService(req,undefined,{compare:()=>{
        const wrong=compareTables(req.left,req.right);
        wrong.rows[0].linesA="77";
        return wrong;
      }});
    }},{host,signal:controller.signal,guard(){},restricted:()=>false});
    if(stop){
      await assert.rejects(work,/取消|停止|aborted/i);
      assert.equal(tried.length,1);
    }else{
      const delivered=await work;
      assert.equal(delivered.allocation.mode,"tool");
      assert.ok(tried.length>=2);
      assert.equal(tried.at(-1),0);
      assert.equal(delivered.value.verified,true);
      assert.deepEqual(delivered.value.result,compareTables(req.left,req.right));
    }
    assert.equal(calls.length,2);
  }
});
test("Canvas 沙箱挂起触发总时限，真实校验接到中止且迟到结果不再触发下一项",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  t.mock.method(performance,"now",()=>0);
  const events=[],gate=Promise.withResolvers(),entered=Promise.withResolvers();
  const app=desktop(async q=>{events.push(q.event);return {ok:true,operationId:"test"}},async(tool,fields,signal)=>{
    entered.resolve(signal);await gate.promise;
    return example(tool,fields);
  });
  const result=app.createAndVerifySandboxedTool("温度换算").then(()=>"delivered",e=>e.message);
  const token=await entered.promise;
  t.mock.timers.tick(29999);
  assert.equal(token.aborted,false);
  t.mock.timers.tick(1);
  const state=await Promise.race([result,flush().then(()=>"pending")]);
  gate.resolve();await flush();
  assert.match(state,/到期|超时/);
  assert.equal(token.aborted,true);
  assert.deepEqual(events,["begin","cancel"]);
});
test("H2 无可验证结果时真实服务拒绝交付，不开回执，不保留之前的成功状态",async t=>{
  const f=fixture(t),events=[];
  f.host.feedback=async q=>{events.push(q.event);return {enabled:true,changed:true,items:[]}};
  for(const [kind,good,bad,error] of [
    ["study",{text:"first sample"},{text:"   "},/可读文字/],
    ["create",{text:"first\nsecond"},{text:" \n "},/整理的行/],
    ["compare",{left:"名称,值\na,1",right:"名称,值\na,2"},{left:"缺少表头"},/表头|列/]
  ]){
    const request={kind,action:"execute",...good};
    const delivered=await f.send(request);
    assert.equal(delivered.verified,true);
    const last=()=>f.agent.activity().find(r=>r.scene===kind);
    assert.equal(last()?.execution,"verified");
    assert.equal(last()?.outcome,"unknown");
    assert.ok(events.includes("open"));
    events.length=0;
    await assert.rejects(f.send({...request,...bad}),error);
    assert.equal(last(),undefined);
    assert.ok(!events.includes("open"));
    assert.equal(f.agent.canStartBackground(),true);
  }
});

// Load the production workspace and commands against deterministic React
// lifetimes. A frame event is independent of a React route transition.
const noop=()=>{};
function canvasModule(file,imports,window,document){
  const src=readFileSync(path.join(__dirname,"../src/platform/canvas",file),"utf8");
  const js=transformSync(src,{format:"cjs",loader:file.endsWith("x")?"tsx":"ts",jsx:"automatic"}).code;
  const mod={exports:{}};
  new Function("module","exports","require","window","document",js)(mod,mod.exports,
    id=>id==="react/jsx-runtime"?require(id):imports[id]??{},window,document);
  return mod.exports;
}
function canvasFixture(gateway){
  const imports={"../engineGateway":gateway,"../protocol":load(),
    "../CompanionAndLoop":{proposalIntent:/布局/,restIntent:/休息/,EmbodiedCompanion:noop,SovereigntyDrawer:noop,PositiveLoopTrialBar:noop},
    "../DirectInteraction":{DemonstrationTeachingBar:noop,ProposalSwipeBanner:noop,SelectionInteractionPopover:noop},
    "../DynamicLayout":{DynamicLayout:noop},"../Valley":{Mark:noop,Sprout:noop},"./CanvasResources":{CanvasResources:noop}};
  const window=Object.assign(new EventTarget(),{clearTimeout,setTimeout});
  const document=Object.assign(new EventTarget(),{hidden:false,visibilityState:"visible"});
  imports["../../lib/service/cycle/limits"]=imports["../protocol"];
  imports["./tasks"]=canvasModule("tasks.ts",imports,window,document);
  imports["./commands"]=canvasModule("commands.ts",imports,window,document);
  return {imports,window,document};
}
test("Canvas 历史滑动页索引失效或目标为空时不挂载、不新增快照或试用记录",async()=>{
  const attempts=[];
  const {imports}=canvasFixture({createAndVerifySandboxedTool:async()=>{
    attempts.push(1);
    return {tool:{name:"test"},passedCases:3,totalCases:3};
  }});
  const {createMinimalEnvironment,listLayoutComponentIds}=imports["../protocol"];
  for(const [kind,activeIndex] of [["swipe",9],["swipe",-1],["free",0],["swipe",0]]){
    const env=createMinimalEnvironment(),previous=env.layout.componentId;
    env.layout=kind==="swipe"?{type:"swipe",id:"old",activeIndex,itemIds:[previous]}:
      {type:"free",id:"old",cards:[]};
    const ok=kind==="swipe"&&activeIndex===0;
    const commits=[],trials=[],history=[],errors=[];
    const command=imports["./commands"].canvasCommands({tasks:imports["./tasks"].createCanvasTasks(noop),env,displayedEnv:env,
      pushRevision:x=>history.push(x),setEnv:x=>commits.push(x),setProposals:noop,setExclusiveMode:noop,
      setFocusedComponentId:noop,setCompanionReply:noop,sendCompanionToVisit:noop,setActiveTrial:x=>trials.push(x),
      showNotice:x=>errors.push(x)});
    await command.handleCreateAndMountApplet("温度换算");
    assert.deepEqual([commits.length,trials.length,history.length],ok?[1,1,1]:[0,0,0]);
    if(ok)assert.ok(listLayoutComponentIds(commits[0].layout).includes(trials[0].targetSlotComponentId));
    else assert.match(errors[0],/位置|布局/);
  }
  assert.equal(attempts.length,1);
});
function workspace(gateway){
  const {imports,window,document}=canvasFixture(gateway);
  const effects=[],trials=[],state=[],cleanups=[];
  let step=0,effect=0,tasks;
  const runState=(initial)=>{
    const index=step++;
    if(!(index in state))state[index]=typeof initial==="function"?initial():initial;
    return [state[index],x=>state[index]=typeof x==="function"?x(state[index]):x];
  };
  const react={forwardRef:f=>f,useState:runState,useRef:initial=>runState({current:initial})[0],
    useCallback:f=>f,useMemo:f=>f(),useEffect:noop,useImperativeHandle:noop,
    useLayoutEffect(fn,deps){
      const index=effect++,prior=effects[index];
      if(!prior||deps.some((dep,i)=>dep!==prior[i])){
        cleanups[index]?.();
        effects[index]=deps;cleanups[index]=fn();
      }
    }};
  Object.assign(imports,{react,"./imports":{canvasImports:()=>({})},"../personalSpace":{presentIdentity:()=>({})},
    "./useCanvasTrials":{useCanvasTrials:()=>({versionHistory:[],setActiveTrial:x=>trials.push(x),setCompanionReply:noop,pushRevision:noop})},
    "./useDemonstration":{useDemonstration:args=>{tasks=args.tasks;return {setDemoRecording:noop}}}});
  const Canvas=canvasModule("CanvasWorkspace.tsx",imports,window,document).default;
  function render(active=true,toolOpen=false){
    step=effect=0;
    return Canvas({active,toolOpen,session:{appearance:{},identity:{}}});
  }
  function find(node){
    if(Array.isArray(node)){for(const item of node){const value=find(item);if(value)return value}return}
    if(node?.props?.onSendIntent)return node.props.onSendIntent;
    return node?.props&&find(node.props.children);
  }
  return {render,window,document,trials,send:()=>find(render()),busy:()=>tasks.busy(),unmount:()=>cleanups.forEach(f=>f?.())};
}
for(const event of ["pagehide","visibilitychange","island","overlay","unmount"]){
  test("CanvasWorkspace "+event+" 离开后不接受迟到的沙箱结果",async t=>{
    const {send,agent}=fixture(t),events=[];
    const gate=Promise.withResolvers(),entered=Promise.withResolvers();
    const ui=workspace(desktop(q=>{events.push(q.event);return send(q)},async(tool,fields,signal)=>{
      entered.resolve(signal);
      await gate.promise;
      return example(tool,fields)??"233.15 K  |  -40.00 °F";
    }));
    const invoke=ui.send();
    invoke("做个温度换算工具");
    const signal=await entered.promise;
    assert.equal(ui.busy(),true);
    if(event==="pagehide")ui.window.dispatchEvent(new Event("pagehide"));
    if(event==="visibilitychange"){
      ui.document.hidden=true;
      ui.document.visibilityState="hidden";
      ui.document.dispatchEvent(new Event(event));
    }
    if(event==="island")ui.render(false,true);
    if(event==="overlay")ui.render(true,true);
    if(event==="unmount")ui.unmount();
    const aborted=signal.aborted;
    gate.resolve();await flush();
    assert.equal(aborted,true);
    invoke("做个温度换算工具");
    await flush();
    assert.equal(ui.busy(),false);
    assert.deepEqual(ui.trials,[]);
    assert.deepEqual(events,["begin","cancel"]);
    assert.equal(agent.canStartBackground(),true);
    if(event!=="unmount"){
      ui.document.hidden=false;
      ui.document.visibilityState="visible";
      ui.window.dispatchEvent(new Event("pageshow"));
      ui.document.dispatchEvent(new Event("visibilitychange"));
      ui.send()("做个温度换算工具");await flush();
      assert.equal(ui.trials.length,1);
      assert.deepEqual(events,["begin","cancel","begin","finish"]);
      ui.unmount();
    }
  });
}
// Component inputs, outputs and callbacks belong to this mount. Keep the
// hooks in order and run cleanups on replacement, as the renderer does.
function panelHarness(){
  const values=[],deps=[],cleanups=[];
  let index=0;
  function useState(initial){
    const i=index++;
    if(!(i in values))values[i]=typeof initial==="function"?initial():initial;
    return [values[i],next=>values[i]=typeof next==="function"?next(values[i]):next];
  }
  function effect(fn,keys){
    const i=index++,before=deps[i];
    if(!before||keys.some((key,j)=>before[j]!==key)){
      cleanups[i]?.();deps[i]=keys;cleanups[i]=fn();
    }
  }
  return {react:{useState,useRef:v=>useState({current:v})[0],useMemo:f=>f(),useEffect:effect,useLayoutEffect:effect},
    render(component,props){index=0;return component(props)},
    close(){cleanups.forEach(end=>end?.())}};
}
function nodeIn(view,filter){
  if(Array.isArray(view)){for(const child of view){const match=nodeIn(child,filter);if(match)return match}return}
  if(!view?.props)return;
  if(filter(view.props))return view.props;
  return nodeIn(view.props.children,filter);
}
function loadPanel(file,gateway,ui){
  const {imports,window,document}=canvasFixture(gateway);
  Object.assign(imports,{react:ui.react,"../../lib/forge22":imports["../protocol"]});
  return canvasModule(file,imports,window,document);
}
test("Canvas 仅本轮通过独立目标验证的工具显示通过记录，存档、换版与紧急停止不能复用",async()=>{
  const gateway=desktop(async()=>({ok:true,operationId:"test"}),
    async(tool,fields)=>example(tool,fields)??"233.15 K  |  -40.00 °F");
  const result=await gateway.createAndVerifySandboxedTool("温度换算");
  const ui=panelHarness(),panel=loadPanel("Applet.tsx",gateway,ui);
  const show=tool=>{
    const instance={id:"same",kind:"dynamic-applet",config:{...result,tool}};
    const element=panel.default({instance,cb:{onRecordDemoStep:noop}});
    const rendered=ui.render(element.type,element.props);
    return {label:nodeIn(rendered,p=>p.className==="pf-sandbox-badge").children,
      log:!!nodeIn(rendered,p=>p.className==="pf-applet-trace")};
  };
  const verified=show(result.tool);
  assert.match(verified.label,/3\/3 通过/);
  assert.equal(verified.log,true);
  for(const tool of [structuredClone(result.tool),{...result.tool,code:"return 1;"}]){
    assert.deepEqual(show(tool),{label:"QuickJS 隔离运行",log:false});
  }
  gateway.cancelPlatformTasks();
  assert.deepEqual(show(result.tool),{label:"QuickJS 隔离运行",log:false});
  ui.close();
});
for(const kind of ["applet","code"]){
  for(const mode of ["hidden","version"]){
    test("Canvas 直跑 "+kind+" "+mode+" 拒绝旧版本迟到的输出、波形和录制事件",async()=>{
      const signals=[],records=[],gate=Promise.withResolvers(),ui=panelHarness();
      const gateway={taskSignal:s=>s,canvasVerification:()=>undefined,
        runSandboxSimulation:async q=>{signals.push(q.signal);return gate.promise},
        runSandboxedTool:async(_t,_v,signal)=>{signals.push(signal);return gate.promise}};
      const {imports}=canvasFixture(gateway);
      const tasks=imports["./tasks"].createCanvasTasks(noop);
      const cb={canvasSignal:()=>tasks.canvasSignal(),onRecordDemoStep:(...args)=>records.push(args),
        onEmitWave:wave=>records.push(wave),onClearWave:noop};
      const component=kind==="applet"?loadPanel("Applet.tsx",gateway,ui).DynamicAppletCard:
        loadPanel("CodeWorkbench.tsx",gateway,ui).default;
      const original=imports["../protocol"].DEFAULT_SPEEDUP_TOOL;
      const options=tool=>kind==="applet"?{tool,componentId:"unit",cb}:
        {instance:{id:"unit",title:"calc.js",config:{code:tool.code}},cb};
      const render=props=>ui.render(component,props);
      const before=options(original),after=options({...original,code:"return 1;"});
      const button=tree=>nodeIn(tree,p=>p.className==="pf-btn-primary");
      const first=render(before);
      assert.equal(signals.length,0);
      button(first).onClick();
      assert.equal(signals.length,1);
      if(mode==="hidden")tasks.setVisible(false);else render(after);
      const cancelled=signals[0].aborted;
      gate.resolve(kind==="applet"?"STALE":{ok:true,text:"STALE",wave:{checks:1,rows:[1],failures:[]}});
      await flush();
      assert.equal(cancelled,true);
      assert.deepEqual(records,[]);
      tasks.setVisible(true);
      const current=render(mode==="hidden"?before:after);
      assert.equal(button(current).disabled,false);
      assert.doesNotMatch(JSON.stringify(current),/STALE/);
      ui.close();
    });
  }
}
test("Canvas 取消时不合作的导入、问答、回放也能解除等待，迟到结果不提交",async()=>{
  const {imports}=canvasFixture({});
  for(const kind of ["import","ask","replay"]){
    const tasks=imports["./tasks"].createCanvasTasks(noop),gate=Promise.withResolvers(),seen=[];
    const pending=tasks.run(kind,()=>gate.promise,x=>seen.push(x),e=>seen.push(e)).then(()=>"done");
    tasks.cancel();
    const state=await Promise.race([pending,flush().then(()=>"pending")]);
    gate.reject(Error("late"));await flush();
    assert.equal(state,"done");
    assert.deepEqual(seen,[]);
  }
});
test("Canvas 真实 QuickJS 自检与目标验证绑定同一工具，副本无标记且中断撤销旧证据",async()=>{
  const entry=path.resolve(__dirname,"../src/platform/engineGateway.ts");
  const code=await require("./engine-build.cjs").build(entry);
  const mod={exports:{}};
  new Function("module","require",code)(mod,require);
  const app=mod.exports;
  const result=await app.createAndVerifySandboxedTool("摄氏温度换算");
  assert.equal((await app.runSandboxedTool(result.tool,["-40"])),"233.15 K  |  -40.00 °F");
  assert.equal(app.canvasVerification(result.tool).passedCases,3);
  assert.match(app.canvasVerification(result.tool).stepsLog.at(-1),/目标核验通过/);
  assert.throws(()=>{result.tool.fields[0].value="1"},TypeError);
  assert.throws(()=>{result.tool.tests[0].expected="other"},TypeError);
  assert.throws(()=>{result.tool.code="return 1;"},TypeError);
  const saved=structuredClone(result.tool);
  assert.equal(app.canvasVerification(saved),undefined);
  assert.equal(await app.runSandboxedTool(saved,["0"]),"273.15 K  |  32.00 °F");
  app.cancelPlatformTasks();
  assert.equal(app.canvasVerification(result.tool),undefined);
});
