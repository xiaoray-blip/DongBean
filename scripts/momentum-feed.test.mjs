import {test,after} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "vite";
const vite=await createServer({configFile:false,server:{middlewareMode:true,ws:false,hmr:false},appType:"custom"});
after(()=>vite.close());
const load=name=>vite.ssrLoadModule("/src/lib/"+name+".ts");
const {defaultHomeBrowsePrefs}=await load("homeBrowsePrefs");
const {independentCandidates, chooseReadyBrowseIndex, reserveExploration, injectBrowseCandidates}=await load("homeBrowseFeed");
const prefs={...defaultHomeBrowsePrefs(),themeAffinity:{dev:0.95}};
const make=(name,theme="food",q=0.87,options={})=>({id:name,href:"https://"+name+".example/",title:name,theme,
  origin:"pool",source:"pool-"+name,qualityScore:q,blurb:"",query:name,...options});
const core=make("code","dev");
const adjacent=make("learn","learn");
const outside=make("travel");
const plan=band=>({band,independent:false,state:"flow"});
test("ready selection applies the requested mode before a higher score in another band",()=>{
  const pool=[core,adjacent,outside];
  for(const [i,band] of ["core","adjacent","explore"].entries()){
    assert.equal(chooseReadyBrowseIndex(pool,[0,1,2],prefs,{plan:plan(band)}),i);
  }
  assert.equal(chooseReadyBrowseIndex(pool,[1],prefs,{plan:plan("core")}),1);
  assert.equal(chooseReadyBrowseIndex(pool,[0],prefs,{plan:plan("core"),blockedThemes:new Set(["dev"])}),null);
});
test("independent order never trusts model insertions or follows their ranking",()=>{
  const best=make("best","travel",0.92);
  const repeat=make("repeat","food",0.99);
  const model=make("suggestion","travel",1,{origin:undefined,source:"llm-suggestion"});
  const original=[core,adjacent,outside,best,repeat,model,make("live","food",1,{origin:"live"}),
      make("poor","food",0.79),make("unknown","food",null),make("slow","food",0.98,{performance:{avgLoadMs:4900}})];
  const profile={...prefs,hostLastAt:{"repeat.example":Date.now()}};
  const pool=independentCandidates(original,profile);
  assert.deepEqual(pool,[best,outside]);
  const late=make("late","food",1);
  assert.deepEqual(reserveExploration([late,adjacent,core,outside],pool,original.concat(late),0).map(s=>s.id),["best","late","learn","code","travel"]);
  assert.equal(reserveExploration([core],pool,[core],0)[0],core);
  assert.deepEqual(independentCandidates(original,profile,{blockedThemes:new Set(["food","travel"])}),[]);
  assert.deepEqual(independentCandidates(original,profile,{allowedThemes:new Set(["dev"])}),[]);
});
test("reserve one independent slot without sacrificing the next regular position",()=>{
  assert.deepEqual(reserveExploration([outside,core],[outside,adjacent],[core,adjacent,outside],1),[outside,adjacent,core]);
  assert.deepEqual(reserveExploration([core,adjacent],[outside],[core,adjacent,outside],1),[core,outside,adjacent]);
  assert.deepEqual(reserveExploration([core,adjacent],[outside],[core,adjacent,outside],-1),[core,adjacent]);
  assert.deepEqual(reserveExploration([core,outside],[outside],[core,outside],0),[outside,core]);
});
test("a flow schedule reaches free tail slots without moving an already warm prefix",()=>{
  const slides=[outside,adjacent,make("dev1","dev"),make("dev2","dev"),make("other","travel")];
  const result=injectBrowseCandidates(slides,[],prefs,1,{schedule:()=>plan("core")});
  assert.equal(result[0],outside);
  assert.deepEqual(result.slice(1,3).map(s=>s.theme),["dev","dev"]);
});

test("a thousand decisions use the actual eligible pool, with model-only shortages counted",async()=>{
  const {MomentumState}=await load("momentumState");
  const {planReady}=await load("homeMomentum");
  const m=new MomentumState();
  const original=[core,adjacent,outside];
  const synthetic=make("fake","food",1,{origin:undefined,source:"llm-fiction"});
  const displayed=[synthetic,adjacent,outside,core];
  const available=independentCandidates(original,prefs);
  let taken=0;
  for(let n=1;n<=1000;n++){
    const next=planReady(displayed,[0,1,2,3],prefs,{},available,m.plan());
    if(n%10===0){assert.equal(next.independent,true);assert.equal(displayed[next.index],outside);}
    if(next.independent)taken++;
    m.shown(String(n),next.independent);
    assert.equal(m.shown(String(n),true),false);
  }
  assert.equal(taken,100);
  for(let n=1;n<=9;n++)m.shown("tail"+n,false);
  const miss=planReady(displayed,[0,1,3],prefs,{},available,m.plan());
  assert.equal(miss.independent,false);
  m.shown("shortage",false);
  assert.equal(m.stats().missed,1);
  assert.equal(planReady(displayed,[2],prefs,{blockedThemes:new Set(["food"])},available,m.plan()).index,null);
  assert.equal(planReady(displayed,[2],prefs,{},available,m.plan()).independent,true);
});

test("one ticket cannot renew its deadline and sustained added delay trips a session-only cutoff",async()=>{
  const {WaitBudget}=await load("homeMomentum");
  const budget=new WaitBudget();
  const ticket=Symbol();
  assert.equal(budget.remaining(ticket,100,2500),2500);
  assert.equal(budget.remaining(ticket,1900,2500),700);
  assert.equal(budget.remaining(ticket,2600,2500),0);
  budget.end(ticket,2600);
  assert.equal(budget.remaining(ticket,2700,2500),0);
  for(let i=0;i<19;i++){
    const t=Symbol();
    budget.remaining(t,100,2500);
    budget.end(t,i===2?500:110);
  }
  assert.equal(budget.remaining(Symbol(),100,2500),0);
  assert.equal(new WaitBudget().remaining(Symbol(),100,2500),2500);
});

test("a confirmed pending hero can justify a hold, then the newly ready strong page wins",async()=>{
  const {recommendedHold,planReady}=await load("homeMomentum");
  const weak=make("tired","food",0.72);
  const strong=make("useful","dev",0.93,{performance:{avgLoadMs:420,okRate:1}});
  const pool=[weak,strong];
  const profile={...prefs,hostLastAt:{"tired.example":Date.now()},themeAffinity:{dev:0.95,food:0.30}};
  const frame={isPreloadReady:url=>url===weak.href,preloadProgress:()=>0.75};
  assert.equal(recommendedHold(frame,pool,profile,{}),2500);
  assert.equal(recommendedHold(frame,pool,profile,{blockedThemes:new Set(["dev"])}),0);
  assert.equal(recommendedHold({...frame,preloadProgress:()=>null},pool,profile,{}),0);
  assert.equal(recommendedHold({...frame,isPreloadReady:()=>true},pool,profile,{}),0);
  assert.equal(planReady(pool,[0,1],profile,{},[],plan("explore"),true).index,1);
});
