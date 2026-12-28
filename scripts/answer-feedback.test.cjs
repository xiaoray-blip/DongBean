const {test}=require("node:test");
const assert=require("node:assert/strict");
const path=require("node:path");
const {createAnswerFeedback}=require("../electron/answerFeedback.cjs");
const lib=path.resolve(__dirname,"../server/lib");
function setup(){
  const rows=[];
  let signal,owner;
  const controller={
    capture(ts){return ts>100 && ts<=Date.now()?signal:null;},
    read(s){assert.equal(s,signal);return [...rows]},
    replace(s,data){assert.equal(s,signal);rows.splice(0,rows.length,...data)}
  };
  return {rows,feedback:createAnswerFeedback({lib,controller}),
    enable(){owner=new AbortController();signal=owner.signal;},
    revoke(){owner.abort();signal=null;}};
}
const edit={ts:101,host:"docs.example.org",prompt:"Explain the seasons",
  rejected:"The seasons are caused by the orbit length.",
  chosen:"Seasons arise from Earth's axial tilt.",confirmed:true};
test("only explicit, current edits survive the desktop consent boundary",async()=>{
  const f=setup();
  assert.equal(await f.feedback(edit,async()=>true),false);
  f.enable();
  for(const change of [{ts:100},{confirmed:false},{chosen:edit.rejected+" "},{prompt:"my@email.test"},
      {host:"mail.example.org"},{chosen:"private token eyJ0123456789012345678901234"},
      {chosen:"https://example.org/a?q=3"},{chosen:"<script>unsafe()</script>"},{host:"127.0.0.1"}]){
    assert.equal(await f.feedback({...edit,...change},async()=>assert.fail("invalid input triggered dialog")),false);
  }
  assert.equal(await f.feedback(edit,async()=>false),false);
  assert.deepEqual(f.rows,[]);
  assert.ok(await f.feedback({...edit,html:"secret marker",source:"model"},async()=>true));
  assert.equal(f.rows[0].data.source,"user_edit");
  assert.equal(f.rows[0].data.confirmed,true);
  assert.deepEqual(f.rows[0].hosts,["docs.example.org"]);
  assert.equal(JSON.stringify(f.rows).includes("secret marker"),false);
  assert.equal(await f.feedback(edit,async()=>true),false);
  assert.equal(f.rows.length,1);
});
test("revocation during the native dialog prevents a stale save under a fresh grant",async()=>{
  const f=setup();f.enable();
  assert.equal(await f.feedback(edit,async()=>{f.revoke();f.enable();return true;}),false);
  assert.deepEqual(f.rows,[]);
});
