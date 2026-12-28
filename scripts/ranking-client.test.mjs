import {test,after} from "node:test";
import assert from "node:assert/strict";
import {createServer} from "vite";
const vite=await createServer({configFile:false,server:{middlewareMode:true,ws:false,hmr:false},appType:"custom"});
after(()=>{delete globalThis.window;return vite.close()});
const {rankingTicket,finishRanking}=await vite.ssrLoadModule("/src/lib/rankingClient.ts");

test("use only the presented score and final label, send hashes instead of titles and URLs",async()=>{
  const sent=[];
  let allowed=false;
  const event={sid:crypto.randomUUID(),eventId:crypto.randomUUID(),ts:Date.now(),pExpose:0.5,
    theme:"dev",host:"docs.example.org",band:"adjacent",score:46,state:"balanced",origin:"pool"};
  const slide={theme:"dev",source:"pool",title:"rust reference",tags:["memory"],href:"https://docs.example.org/",
    blurb:"sensitive@example.org"};
  const rating={eligible:true,score:46,band:"adjacent",hostNorm:0.25,interest:36,quality:77,intent:60,loading:30,
    freshness:100,exploration:15,negative:10,fatigue:0,liveBoost:0};
  const read=()=>rankingTicket(event,slide,rating,["memory"]);
  globalThis.window={};
  assert.equal(read(),undefined);
  window.playmateDesktop={rankPermit:async ts=>allowed && ts===event.ts,offerRanking:async s=>sent.push(s)};
  assert.equal(await read(),undefined);
  allowed=true;
  assert.equal(rankingTicket({...event,origin:"llm"},slide,rating,[]),undefined);
  const ticket=read();
  slide.title="changed";
  rating.intent=0;
  const captured=await ticket;
  assert.equal(captured.features.intent,60);
  assert.ok(captured.features.anchorMatch>0);
  finishRanking(ticket,"noise");
  finishRanking(ticket,"neutral");
  finishRanking(ticket,"weak_pos");
  finishRanking(ticket,"strong_neg");
  await Promise.resolve();
  assert.equal(sent.length,1);
  assert.equal(sent[0].label,"strong_neg");
  assert.equal(sent[0].pExpose,0.5);
  assert.ok(sent[0].anchors.every(s=>/^[0-9a-f]{16}$/.test(s)));
  assert.doesNotMatch(JSON.stringify(sent),/rust|memory|sensitive|changed|https:/);
});

test("only a gated policy reranks ready candidates, respecting hard blocks and independent slots",async()=>{
  const {chooseReadyBrowseIndex}=await vite.ssrLoadModule("/src/lib/homeBrowseFeed.ts");
  const {defaultHomeBrowsePrefs}=await vite.ssrLoadModule("/src/lib/homeBrowsePrefs.ts");
  const prefs={...defaultHomeBrowsePrefs(),themeAffinity:{dev:0.9}};
  const slides=["first","second","third"].map(id=>({
    id,href:"https://"+id+".example.org/",theme:"dev",source:"pool",origin:"pool",
    title:"Guide",qualityScore:0.85,blurb:"",query:""
  }));
  const weights=Array(20).fill(0);
  weights[11]=12;
  const plan={state:"flow",band:"core",independent:false};
  const candidate={model:{version:1,weights},previousAlpha:0,eligible:true,g4Passed:true,hour:9,
    anchorMatch:host=>host.startsWith("second")?1:0};
  const pick=(decision,options={})=>chooseReadyBrowseIndex(slides,[0,1,2],prefs,{plan,candidate:decision,...options});
  assert.equal(pick(undefined),0);
  assert.equal(pick({...candidate,g4Passed:false,anchorMatch:()=>{throw Error("inactive")}}),0);
  assert.equal(pick({...candidate,eligible:false}),0);
  assert.equal(pick(candidate),1);
  assert.equal(pick(candidate,{plan:{...plan,independent:true}}),0);
  prefs.hostBlockedAt["second.example.org"]=Date.now();
  assert.equal(pick(candidate),0);
});
