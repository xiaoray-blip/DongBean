// Run with node --test scripts/desk-consent.test.cjs. The production stores
// and discovery controller see only in-memory windows, timers and fake IPC.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {buildSync} = require("esbuild");
const code = buildSync({
  stdin:{
    resolveDir:path.join(__dirname, "../src"),
    contents:[
      'export * from "./lib/store";',
      'export * from "./lib/sessionDrafts";',
      'export * from "./lib/profileAccess";',
      'export * from "./platform/canvas/tasks";',
      'export {changeCrawler, changeProxy} from "./lib/networkConsent";',
      'export * from "./space/resourceFeedback";',
      'export * from "./space/discoverySession";'
    ].join("\n")
  },
  write:false, bundle:true, platform:"node", format:"cjs", define:{"import.meta.env":"{}"}
}).outputFiles[0].text;

function storage() {
  const values = new Map();
  return {
    get length() {return values.size;},
    key:i=>[...values.keys()][i] ?? null,
    getItem:k=>values.get(k) ?? null,
    setItem:(k,v)=>values.set(k,String(v)),
    removeItem:k=>values.delete(k)
  };
}

function fixture(localStorage=storage()) {
  const window=new EventTarget(), document=new EventTarget(), sessionStorage=storage();
  const timers=new Map();
  window.setTimeout=fn=>{const id=Symbol();timers.set(id,fn);return id;};
  window.clearTimeout=id=>timers.delete(id);
  const module={exports:{}};
  new Function("module","require","window","document","localStorage","sessionStorage",code)(
    module,require,window,document,localStorage,sessionStorage
  );
  const api=module.exports;
  if(!localStorage.length)api.saveState(api.freshState());
  function storageEvent(){
    const key=api.PLAYMATE_USER_STORAGE_KEY;
    window.dispatchEvent(Object.assign(new Event("storage"),{key,newValue:localStorage.getItem(key)}));
  }
  function network(enabled) {
    const user=api.loadState(),prefs=user.realtimeCrawlerPrefs;
    api.saveState({...user,realtimeCrawlerPrefs:api.changeCrawler(prefs,{...prefs,enabled})});
  }
  function privacy(enabled) {
    const user=api.loadState();
    api.saveState({...user,privacyMode:enabled,privacyRevision:(user.privacyRevision??0)+1});
  }
  function startTimers() {
    const pending=[...timers.values()];
    timers.clear();
    for(const fn of pending)fn();
  }
  return {...api,localStorage,sessionStorage,storageEvent,network,privacy,startTimers};
}

for(const type of ["pocket","station"]) {
  test(type+" reset removes only editor drafts and rejects delayed flushes in both windows",()=>{
    const first=fixture(),second=fixture(first.localStorage);
    const handles=[first,second].map(env=>{
      const draft=env.openSessionDraft(type,"scratch");
      assert.equal(draft.write("before"),true);
      assert.equal(env.openSessionDraft(type,"scratch").read(),"before");
      env.sessionStorage.setItem("db-"+type+"-v1:old","old");
      env.sessionStorage.setItem("unrelated","ok");
      return draft;
    });
    first.resetUserProfile();
    assert.equal(handles[1].write("late"),false);
    second.storageEvent();
    for(const [i,env] of [first,second].entries()){
      assert.equal(env.sessionStorage.length,1);
      assert.equal(env.sessionStorage.getItem("unrelated"),"ok");
      assert.equal(handles[i].read(),null);
      assert.equal(handles[i].write("late"),false);
      const fresh=env.openSessionDraft(type,"scratch");
      assert.equal(fresh.read(),null);
      assert.equal(fresh.write("new"),true);
      assert.equal(handles[i].write(null),false);
      assert.equal(fresh.read(),"new");
      assert.equal(fresh.write(null),true);
      assert.equal(fresh.read(),null);
    }
  });
}
test("a private visit cannot access drafts or restore an editor's old permission",()=>{
  const env=fixture(),old=env.openSessionDraft("pocket","note:sample");
  assert.equal(old.write("public"),true);
  env.privacy(true);
  const temporary=env.openSessionDraft("pocket","note:sample");
  assert.equal(temporary.enabled,false);
  assert.equal(temporary.read(),null);
  assert.equal(temporary.write("private"),false);
  env.privacy(false);
  assert.equal(old.write("late"),false);
  assert.equal(temporary.write("late"),false);
  assert.equal(env.openSessionDraft("pocket","note:sample").read(),"public");
});

function pending() {
  let resolve,reject;
  const promise=new Promise((done,fail)=>{resolve=done;reject=fail;});
  return {promise,resolve,reject};
}

test("manual stop suppresses stale canvas errors, results and completion after restart",async()=>{
  const env=fixture(),activity=[],results=[],errors=[],signals=[];
  const tasks=env.createCanvasTasks(kind=>activity.push(kind));
  const run=(kind,request)=>tasks.run(kind,signal=>{
    signals.push(signal);
    return request.promise;
  },v=>results.push(v),error=>errors.push(error));
  const file=pending(),simulation=pending(),question=pending();
  const first=run("import",file);
  const second=run("replay",simulation);
  tasks.cancel();
  assert.equal(tasks.busy(),false);
  assert.ok(signals.every(s=>s.aborted));
  const stopped=tasks.checkpoint();
  const third=run("ask",question);
  assert.equal(stopped(),false);
  file.reject(Error("late read error"));
  simulation.resolve("late output");
  await Promise.all([first,second]);
  assert.equal(tasks.busy(),true);
  assert.equal(activity.at(-1),"ask");
  question.resolve("new reply");
  await third;
  assert.equal(tasks.busy(),false);
  assert.deepEqual(results,["new reply"]);
  assert.deepEqual(errors,[]);
});

const settled=()=>new Promise(resolve=>setImmediate(resolve));
function lookup(env) {
  const proxy=pending(),response=pending(),sent=[],left=[],published=[];
  const stop=env.startDiscovery({
    profile:env.profileAccess(),
    confirmProxy:()=>proxy.promise,
    discover:key=>{sent.push(key);return response.promise;},
    leave:async key=>{left.push(key);}
  },v=>published.push(v),()=>{});
  env.startTimers();
  return {proxy,response,sent,left,published,stop};
}

test("a late proxy acknowledgement cannot re-enable revoked discovery",async()=>{
  const env=fixture();
  env.network(true);
  const run=lookup(env);
  env.network(false);
  env.network(true);
  run.proxy.resolve(true);
  await settled();
  assert.deepEqual(run.sent,[]);
  run.stop();
});

for(const change of ["privacy","network","proxy","reset","cross-window"]) {
  test(change+" invalidates the active lease synchronously and drops late results",async()=>{
    const env=fixture();
    env.network(true);
    const run=lookup(env);
    run.proxy.resolve(true);
    await settled();
    assert.equal(run.sent.length,1);
    if(change==="privacy")env.privacy(true);
    if(change==="network")env.network(false);
    if(change==="reset")env.resetUserProfile();
    if(change==="proxy"){
      const user=env.loadState(),prefs=user.webProxyPrefs;
      env.saveState({...user,webProxyPrefs:env.changeProxy(prefs,{...prefs,enabled:true,proxyRules:"proxy.invalid"})});
    }
    if(change==="cross-window"){
      fixture(env.localStorage).network(false);
      env.storageEvent();
    }
    assert.deepEqual(run.left,run.sent);
    run.response.resolve("late");
    await settled();
    assert.deepEqual(run.published,[]);
    run.stop();
    assert.equal(run.left.length,1);
  });
}
test("a permitted visit publishes its own result and releases the lease once",async()=>{
  const env=fixture();
  env.network(true);
  const run=lookup(env);
  run.proxy.resolve(true);
  run.response.resolve("current");
  await settled();
  assert.deepEqual(run.published,["current"]);
  run.stop();
  run.stop();
  assert.equal(run.left.length,1);
});


test("a session-only resource never starts a use timer",()=>{
  const env=fixture(),calls=[];
  for(const scope of [undefined,"session"]){
    assert.equal(env.observeUse(scope,()=>calls.push(scope)),undefined);
  }
  env.startTimers();
  assert.deepEqual(calls,[]);
  assert.ok(env.observeUse("local",()=>calls.push("local")));
  env.startTimers();
  assert.deepEqual(calls,["local"]);
});

test("only a complete reordered batch with the same session and memory scope can refresh resources",()=>{
  const env=fixture();
  const plan={session:"one",scope:"session",items:[{id:"a"},{id:"b"},{id:"c"}]};
  const reply={...plan,ok:true,items:[{id:"c",kept:true},{id:"b"},{id:"a",dismissed:true}]};
  assert.equal(env.matchesBatch(plan,reply),true);
  for(const invalid of [
    {session:"other"},{scope:"local"},{ok:false},{items:undefined},{items:[]},
    {items:[{id:"c"},{id:"c"},{id:"b"}]},{items:[{id:"d"},{id:"a"},{id:"b"}]}
  ])assert.equal(env.matchesBatch(plan,{...reply,...invalid}),false);
});
