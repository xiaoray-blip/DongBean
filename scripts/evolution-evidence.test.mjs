import {test} from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {syntheticKnowledge} from "../tools/eval/knowledge.mjs";
import {planEvidence,weekEvidence,holdoutEvidence,withTrainingBundle} from "../server/lib/evolutionEvidence.mjs";
const day=86400000;

test("use fixed confirmed sources, actual timed exposures and supplied safety records only",()=>{
  const {rows,questions,now}=syntheticKnowledge();
  const start=now+day;
  assert.throws(()=>planEvidence({rows,start,priorThemes:[],now}));
  for(const q of questions.slice(0,3)){
    rows.push({kind:"eval",data:{type:"knowledge",question:q.question,corpusId:q.id,confirmed:true,confirmedAt:now-1}});
  }
  const plan=planEvidence({rows,start,priorThemes:["dev"],now});
  assert.equal(Object.keys(plan.questions).length,3);
  const registration={registrationId:"a".repeat(64),registeredAt:now,baseline:"rank-v0",plan};
  const event={eventId:randomUUID(),sid:randomUUID(),arm:"A",theme:"dev",ts:start+500,host:"not-for-report.example.org",
    experiment:true,independent:false,policy:"draft-v1",outcome:{label:"pos",waitMs:50}};
  const options={registration,number:1,rows,now:start+7*day,safetyEvents:0,exposures:[event]};
  const result=weekEvidence(options);
  assert.equal(result.exposures[0].waitMs,50);
  assert.equal(result.corpus,24);
  assert.equal(Object.keys(result.retrieved).length,3);
  assert.doesNotMatch(JSON.stringify(result),/not-for-report|https:/);
  assert.throws(()=>weekEvidence({...options,safetyEvents:undefined}));
  assert.throws(()=>weekEvidence({...options,now:start+21*day}));
  assert.throws(()=>weekEvidence({...options,rows:rows.slice(0,24)}));
  delete event.outcome.waitMs;
  assert.throws(()=>weekEvidence(options));
});

test("encrypted row projection never exports held-out examples and refuses missing gates or withdrawal",async()=>{
  const now=Date.now()-5000,rows=[];
  for(let i=0;i<3000;i++){
    const sid=randomUUID();
    for(const win of [true,false]){
      const host=(win?"blue":"red")+i+".example.org";
      const sample={host,sid,eventId:randomUUID(),ts:now+i,ready:true,theme:"dev",anchors:["0123456789abcdef"],
        pExpose:1,label:win?"strong_pos":"strong_neg",features:{score:win?50:70,interest:i/40,intent:50,quality:90,
          loading:70,freshness:50,exploration:10,negative:0,fatigue:0,liveBoost:0,hostNorm:0.5,anchorMatch:0,
          band:"core",state:"flow",hour:15}};
      rows.push({kind:"sample",hosts:[host],data:{type:"rank14",sample}});
    }
  }
  rows.push({kind:"sample",hosts:["docs.example.org"],data:{type:"answer15",confirmed:true,
    prompt:"Why do leaves fall?",chosen:"Trees conserve resources.",rejected:"Gravity changes.",
    source:"user_edit",ts:now,confirmedAt:now+1}});
  const {holdout,trainGroups}=holdoutEvidence(rows);
  const training=new Set(trainGroups);
  assert.ok(holdout.length>=200);
  assert.ok(holdout.every(p=>!training.has(p.group)));
  const owner=new AbortController();
  const controller={capture:()=>owner.signal,read:()=>rows};
  const no=()=>assert.fail("failed gate must not build or deliver any training text");
  const opts={controller,review:()=>({g3:false}),confirm:()=>true,consume:no};
  assert.equal(await withTrainingBundle({...opts,confirm:()=>false,review:no}),false);
  assert.equal(await withTrainingBundle(opts),false);
  const pass=()=>({g3:true,holdout:holdout.length,checks:{rotation:true,holdout:true}});
  const forbidden=new Set(holdout.map(p=>Number(p.a.host.match(/\d+/)[0])/40));
  assert.ok(await withTrainingBundle({...opts,review:pass,consume:(bundle,signal)=>{
    assert.equal(signal,owner.signal);
    assert.equal(bundle.dpo.length,1);
    assert.ok(bundle.counts.rank>0);
    for (const row of bundle.sft){
      const q=row.conversations[0].value;
      if(q.startsWith("Which item"))assert.equal(forbidden.has(JSON.parse(q.split("\n")[1]).A.interest),false);
    }
    assert.doesNotMatch(JSON.stringify(bundle),/example\.org/);
    return true;
  }}));
  assert.equal(await withTrainingBundle({...opts,review:()=>{owner.abort();return pass();}}),false);
});
