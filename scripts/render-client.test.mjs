import { test, beforeEach, after, afterEach } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { setImmediate as turn } from "node:timers/promises";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const vite = await createServer({ root, configFile: false, server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom" });
after(() => vite.close());
const load = name => vite.ssrLoadModule("/src/lib/" + name + ".ts");
const baseUrl = "http://127.0.0.1:40987";
const embedded = { baseUrl, port:40987, apiKey:"7a".repeat(32), ready:true };
let active, next, handler, sent, sessions;
const desktop = {
  isDesktop:true, getServerConfig:async () => ({ serverMode:"local" }),
  getLocalServer:async () => active,
  setServerConfig:async () => ({ ok:true }),
  setRenderSession:async enabled => { sessions.push(enabled); return enabled ? next : null; }
};
globalThis.window = Object.assign(new EventTarget(), { playmateDesktop:desktop, location:{ href:"file:///test.html" } });
active = embedded;
const config = await load("serverConfig");
await config.initServerConfig();
const client = await load("renderQuality");
const { defaultHomeBrowsePrefs } = await load("homeBrowsePrefs");
const { isBrowseSlideEligible, chooseReadyBrowseIndex } = await load("homeBrowseFeed");
const { browseRanker } = await load("browseScoring");
const sample = { host:"studio.example", carrier:"webview", outcome:"ready",
  eventId:"11caa03b-d2d8-4a55-8a2b-50e2d7bf1102", textLen:450, hasMedia:true, fcpMs:920 };
const slide = { id:"item", title:"Studio", href:"https://studio.example/", theme:"dev", qualityScore:0.8 };
const result = (overrides={}) => Response.json({ ok:true, host:sample.host, carrier:sample.carrier, revision:1,
  grade:null, cooldownUntil:0, ...overrides });
const get = () => client.renderSnapshot().epoch;
const start = async () => { client.startRenderQuality(true,true,false); await turn(); return get(); };
beforeEach(async t => {
  active=embedded;
  next="ab".repeat(16);
  sent=[]; sessions=[];
  await config.setServerConfig({serverMode:"local"});
  handler=async () => result();
  t.mock.method(globalThis,"fetch",async (url,init) => {
    sent.push({url,init,body:JSON.parse(init.body)});
    return handler(init);
  });
});
afterEach(() => client.stopRenderQuality());

test("only an authenticated embedded session sends the exact field whitelist", async () => {
  await client.sendRenderReport(next,sample);
  assert.equal(sent.length,0);
  const epoch=await start();
  assert.equal(epoch,next);
  await client.sendRenderReport(epoch,{...sample, href:"https://private.example/secret", title:"private",body:"ignore"});
  assert.equal(sent.length,1);
  const {url,init,body}=sent[0];
  assert.equal(url,baseUrl+"/api/v1/browse/render-report");
  assert.deepEqual(body,{epoch,...sample});
  assert.equal(init.headers.Authorization,"Bearer "+embedded.apiKey);
  assert.deepEqual([init.method,init.credentials,init.cache,init.redirect,init.referrerPolicy],
    ["POST","omit","no-store","error","no-referrer"]);
  assert.deepEqual(sessions,[true]);
});

test("a remote configuration cannot opt in even at loopback and credential drift stops delivery", async () => {
  await config.setServerConfig({serverMode:"remote",remoteBaseUrl:baseUrl, adminKey:embedded.apiKey});
  assert.ok(!await start());
  assert.ok(!sessions.includes(true));
  await config.setServerConfig({serverMode:"local"});
  await turn();
  assert.equal(get(),next);
  active={...embedded,apiKey:"35".repeat(32)};
  await client.sendRenderReport(next,sample);
  assert.equal(sent.length,0);
  assert.ok(!get());
  assert.equal(sessions.at(-1),false);
});

test("changing privacy or server mode invalidates pending work, stale responses and the old epoch", async () => {
  const epoch=await start();
  let finish;
  handler=() => new Promise(resolve=>{finish=resolve;});
  const pending=client.sendRenderReport(epoch,sample);
  await turn();
  assert.equal(sent.length,1);
  client.stopRenderQuality();
  assert.equal(sent[0].init.signal.aborted,true);
  assert.deepEqual(sessions,[true,false]);
  next="ba".repeat(16);
  await start();
  finish(result({grade:"D"}));
  await pending;
  await client.sendRenderReport(epoch,sample);
  assert.equal(sent.length,1);
  assert.equal(client.renderBlocked(sample.host),false);
  await config.setServerConfig({serverMode:"remote",remoteBaseUrl:baseUrl});
  assert.ok(!get());
  assert.equal(sessions.at(-1),false);
});

test("a late IPC grant cannot re-enable a disabled session", async t => {
  let grant;
  t.mock.method(desktop,"setRenderSession",async on=>on?new Promise(resolve=>{grant=resolve;}):null);
  assert.ok(!await start());
  client.stopRenderQuality();
  grant(next);
  await turn();
  assert.ok(!get());
  await client.sendRenderReport(next,sample);
  assert.equal(sent.length,0);
});

test("invalid pages, local addresses, bad timing and non-UUID events never leave the renderer",async () => {
  const epoch=await start();
  for(const bad of [{host:"localhost"},{host:"127.0.0.1"},{host:"a.local"},{host:"name.example/path"},
    {host:"a.example?token=x"},{host:"id@secret.example"},{eventId:"bogus"},{carrier:"remote"},
    {outcome:"pending"},{textLen:1e9},{hasMedia:"yes"},{fcpMs:Infinity},{fcpMs:0}]) {
    await client.sendRenderReport(epoch,{...sample,...bad});
  }
  assert.equal(sent.length,0);
});

test("demotion and six-hour cooldown are hard filters even on warm pages, without poisoning other carriers",async () => {
  const epoch=await start();
  const prefs=defaultHomeBrowsePrefs();
  handler=async()=>result({grade:"D"});
  assert.equal(chooseReadyBrowseIndex([slide],[0],prefs),0);
  await client.sendRenderReport(epoch,sample);
  assert.equal(client.renderBlocked(sample.host,"iframe"),false);
  assert.equal(isBrowseSlideEligible(slide,prefs),false);
  assert.equal(chooseReadyBrowseIndex([slide],[0],prefs),null);
  const until=Date.now()+6*3600000;
  handler=async()=>result({revision:2,cooldownUntil:until});
  await client.sendRenderReport(epoch,{...sample,eventId:crypto.randomUUID()});
  assert.equal(client.renderBlocked(sample.host,"webview",until-1),true);
  assert.equal(client.renderBlocked(sample.host,"webview",until),false);
  assert.equal(chooseReadyBrowseIndex([slide],[0],prefs),null);
  client.stopRenderQuality();
  assert.equal(chooseReadyBrowseIndex([slide],[0],prefs),0);
});

test("validated promotion affects ranking but cannot erase blocks, bad static quality or a newer decision", async()=>{
  const epoch=await start();
  const prefs=defaultHomeBrowsePrefs();
  const assess=entry=>browseRanker(prefs).assess(entry,"dev",sample.host,
    {loading:80,loadingEstimated:false,unavailable:false,lastAt:0},true);
  handler=async()=>result({revision:3,grade:"S"});
  await client.sendRenderReport(epoch,sample);
  assert.equal(assess(slide).grade,"S");
  assert.equal(assess({...slide,qualityScore:0.44}).eligible,false);
  assert.equal(isBrowseSlideEligible(slide,prefs,{blockedThemes:new Set(["dev"])}),false);
  handler=async()=>result({revision:2,grade:"D"});
  await client.sendRenderReport(epoch,{...sample,eventId:crypto.randomUUID()});
  assert.equal(assess(slide).grade,"S");
});

test("ignore malformed replies and isolate network failures",async()=>{
  const epoch=await start();
  for(const bad of [{host:"other.example"},{revision:-1},{carrier:"iframe"},{cooldownUntil:-50},{ok:false}]){
    handler=async()=>result({grade:"D",...bad});
    await client.sendRenderReport(epoch,{...sample,eventId:crypto.randomUUID()});
    assert.equal(client.renderBlocked(sample.host),false);
  }
  handler=async()=>{throw Error("offline")};
  await client.sendRenderReport(epoch,sample);
  assert.equal(client.renderBlocked(sample.host),false);
});

test("events for one host reach the server in navigation order", async()=>{
  const epoch=await start();
  let finish;
  handler=async()=>new Promise(resolve=>{finish=resolve;});
  const pending=client.sendRenderReport(epoch,{...sample,outcome:"login"});
  const second=client.sendRenderReport(epoch,{...sample,eventId:crypto.randomUUID()});
  await turn();
  assert.equal(sent.length,1);
  handler=async()=>result({revision:2});
  finish(result());
  await Promise.all([pending,second]);
  assert.deepEqual(sent.map(r=>r.body.outcome),["login","ready"]);
});

test("loss of embedded authorization drops cached decisions and queued events", async()=>{
  const epoch=await start();
  handler=async()=>result({grade:"D"});
  await client.sendRenderReport(epoch,sample);
  assert.ok(client.renderBlocked(sample.host));
  handler=async()=>new Response(null,{status:403});
  await Promise.all([1,2].map(()=>client.sendRenderReport(epoch,{...sample,eventId:crypto.randomUUID()})));
  assert.equal(sent.length,2);
  assert.equal(client.renderBlocked(sample.host),false);
  assert.ok(!get());
});

test("a stalled host cannot grow the queue without bound",async()=>{
  const epoch=await start();
  let finish;
  handler=async()=>new Promise(resolve=>{finish=resolve;});
  const work=Array.from({length:50},()=>client.sendRenderReport(epoch,{...sample,eventId:crypto.randomUUID()}));
  await turn();
  handler=async()=>result();
  finish(result());
  await Promise.all(work);
  assert.equal(sent.length,32);
  await client.sendRenderReport(epoch,sample);
  assert.equal(sent.length,33);
});

test("www aliases receive the canonical host decision",async()=>{
  const epoch=await start();
  handler=async()=>result({grade:"D"});
  await client.sendRenderReport(epoch,{...sample,host:"www."+sample.host});
  assert.equal(sent[0].body.host,sample.host);
  assert.equal(client.renderBlocked("www."+sample.host),true);
});

test("unconfirmed network, disabled crawler and private browsing each revoke and prevent a grant",async()=>{
  for(const args of [[false,true,false],[true,false,false],[true,true,true]]){
    const epoch=await start();
    assert.ok(epoch);
    client.startRenderQuality(...args);
    assert.ok(!get());
    await turn();
    assert.equal(sessions.at(-1),false);
    await client.sendRenderReport(epoch,sample);
  }
  assert.equal(sent.length,0);
});
