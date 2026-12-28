import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSample, curatePairs, compatiblePair, pairWeight, pairId, pairGroup, splitForGroup } from "../lib/curator.mjs";

const now = 1_830_000_000_000, day = 86_400_000;
const uuid = id => "00000000-0000-4000-8000-" + String(id).padStart(12,"0");
const hash = n => n.toString(16).padStart(16,"0");
const anchors = (...values) => values.map(hash);
const features = {
  score:72, interest:75, intent:50, quality:80, loading:90, freshness:35,
  exploration:25, negative:0, fatigue:2.125, liveBoost:8, hostNorm:0.6, anchorMatch:0.45,
  band:"adjacent", state:"flow", hour:15
};
function sample(id, plus = {}) {
  return {
    eventId:uuid(id), sid:uuid(500000), ts:now-100000+id,
    host:"a.example.org", theme:"dev", ready:true, anchors:anchors(1,2,3,4), label:"pos",
    pExpose:0.25, features:{...features}, ...plus
  };
}
const win = (id, extra) => sample(id, extra);
const lose = (id, extra) => sample(id, {host:"b.example.org",label:"strong_neg",...extra});
const pairs = items => curatePairs(items,now);

test("normalize a verified display, copy only allowed dimensions and strip site content", () => {
  const raw = win(1,{host:" WWW.A.Example.Org. ", anchors:anchors(4,2,1,3), title:"secret", url:"https://a.example.org/private",
    prompt:"secret",features:{...features,raw:"secret"}});
  const clean = normalizeSample(raw,now);
  assert.deepEqual(clean,win(1));
  raw.anchors.length = 0;
  raw.features.intent = 1;
  assert.deepEqual(clean,win(1));
  assert.ok(!JSON.stringify(pairs([win(1,{profile:"secret"}),lose(2)])).includes("secret"));
  for (const change of [
    {eventId:"invalid"}, {sid:null}, {ts:now+1}, {ts:0.1}, {ts:-1}, {ready:1}, {ready:false},
    {theme:"Dev"}, {theme:"会话"}, {theme:"private/topic"}, {label:"neutral"}, {label:"weak_pos"},
    {host:"https://docs.example.org/path"}, {host:"me@a.example.org"}, {host:"192.168.9.1"}, {host:"a.localhost"},
    {host:"mail.example.org"}, {host:"bank.example.org"}, {host:"example.org?q=secret"}, {host:"a.example.org:443"},
    {anchors:[]}, {anchors:anchors(1,1)}, {anchors:Array.from({length:9},(_,i)=>hash(i))}, {anchors:["readable keyword"]},
    {anchors:["DEADBEEFDEADBEEF"]}, {anchors:[42]}, {anchors:null},
    {pExpose:0}, {pExpose:-1}, {pExpose:"1"}, {pExpose:Infinity}, {pExpose:1.01}, {features:null}
  ]) assert.equal(normalizeSample(win(1,change),now),null,JSON.stringify(change));
  for (const change of [{hour:1.5},{hour:24},{state:"fast"},{band:"other"},{quality:101},{liveBoost:-1},
    {hostNorm:1.02},{anchorMatch:null},{negative:NaN},{exploration:undefined},{interest:"5"}]) {
    assert.equal(normalizeSample(win(1,{features:{...features,...change}}),now),null,JSON.stringify(change));
  }
  assert.equal(normalizeSample(null,now),null);
  assert.equal(normalizeSample(win(1),NaN),null);
});

test("same session, theme, distinct hosts and inclusive 0.30 Jaccard are mandatory", () => {
  const a=win(1,{anchors:anchors(1,2,3,4,5,6)});
  const b=lose(2,{anchors:anchors(1,2,3,7,8,9,10)});
  const [pair] = pairs([b,a]);
  assert.ok(compatiblePair(a,b));
  assert.equal(pair.ts,b.ts);
  assert.equal(pair.status,"active");
  assert.equal(pair.sid,a.sid);
  assert.equal(pair.theme,"dev");
  assert.deepEqual(pair.a,a);
  assert.deepEqual(pair.b,b);
  assert.equal(pair.weight,1.4);
  assert.equal(pair.id,pairId(a,b));
  assert.equal(pair.group,pairGroup(a.host,b.host));
  assert.equal(pair.split,splitForGroup(pair.group));
  assert.match(pair.id,/^[0-9a-f]{64}$/);
  assert.match(pair.group,/^[0-9a-f]{64}$/);
  for(const bad of [{host:"www.a.example.org"},{sid:uuid(99)},{theme:"music"},{ready:false},
    {eventId:a.eventId},{label:"pos"},{anchors:anchors(1,2,3,7,8,9,10,11)}])
    assert.deepEqual(pairs([a,{...b,...bad}]),[],JSON.stringify(bad));
  assert.deepEqual(pairs([a,b,a,b]),[pair]);
  assert.deepEqual(pairs([a,b,{...a,host:"other.example.org"}]),[]);
  assert.deepEqual(pairs([a,b,{...a,host:"other.example.org"}].reverse()),[]);
});

test("clip inverse propensity weighting once using the winner, irrespective of the loser", () => {
  for (const [label,p,weight] of [["pos",1,0.7],["pos",0.25,1.4],["strong_pos",0.25,2],["strong_pos",0.0000001,3]]) {
    const winner=win(1,{label,pExpose:p});
    assert.equal(pairWeight(winner),weight);
    assert.equal(pairs([winner,lose(2,{pExpose:0.002})])[0].weight,weight);
  }
});

test("weak negatives need a distinct corroborating exposure to that loser in the same cluster", () => {
  const a=win(10), b=lose(9,{label:"weak_neg"}), c=lose(11,{label:"weak_neg"});
  for(const other of [b,{...c,ready:false},{...c,sid:uuid(10)},{...c,theme:"travel"},
      {...c,host:"other.example.org"},{...c,anchors:anchors(6,7,8)}])
    assert.deepEqual(pairs([a,b,other]),[]);
  // Both negatives match different parts of the winner but not each other.
  assert.deepEqual(pairs([a,{...b,anchors:anchors(1,2)},{...c,anchors:anchors(3,4)}]),[]);
  const [confirmed]=pairs([c,a,b,b]);
  assert.equal(confirmed.b.eventId,c.eventId);
  assert.equal(confirmed.ts,c.ts);
  assert.deepEqual(pairs([a,b,c]),[confirmed]);
  assert.equal(pairs([b,c,{...a,ts:now}]).length,1);
});

test("exclusive attribution and one undirected pair per session even across topics", () => {
  const inputs=[win(1),lose(2),win(3,{theme:"music"}),lose(4,{theme:"music"}),
    win(5,{host:"b.example.org"}),lose(6,{host:"a.example.org"})];
  const result=pairs(inputs);
  assert.equal(result.length,1);
  assert.deepEqual(result,pairs(inputs.reverse()));
  const multi=pairs([win(7),lose(8),lose(9,{host:"other.example.org"})]);
  assert.equal(multi.length,1);
  const many = pairs(Array.from({length:2000},(_,i)=>sample(i+1,{
    label:i%2?"strong_neg":"pos", host:"site"+i+".example.org"
  })));
  assert.equal(many.length,1000);
  assert.deepEqual(pairs([win(1),lose(2),...Array(1999).fill(null)]),[]);
  assert.equal(new Set(many.flatMap(p=>[p.a.eventId,p.b.eventId])).size,2*many.length);
});

function evidence(i, age, flip = false, extra = {}) {
  const sid=uuid(600000+i), ts=now-age;
  return [
    win(2*i,{sid,ts:ts-1,host:flip?"b.example.org":"a.example.org",...extra}),
    lose(2*i+1,{sid,ts,host:flip?"a.example.org":"b.example.org",...extra})
  ];
}
test("only sufficient recent reversal evidence supersedes an older local preference", () => {
  const old=[...evidence(1,30*day),...evidence(2,24*day)];
  const flip=evidence(3,14*day,true);
  const another=evidence(4,day,true);
  for(const insufficient of [flip,[...flip,...flip],[...another,...evidence(3,14*day+1,true)],
      [...another,...evidence(3,day,true,{theme:"music"})],[...another,...evidence(3,day,true,{anchors:anchors(9,11)})]]) {
    assert.ok(pairs([...old,...insufficient]).every(p=>p.status==="active"));
  }
  const result=pairs([...old,...flip,...another]);
  assert.equal(result.length,4);
  assert.equal(result.filter(p=>p.status==="superseded").length,2);
  assert.ok(result.every(p=>(p.a.host==="a.example.org") === (p.status==="superseded")));
  assert.deepEqual(result,pairs([...another,...old,...flip].reverse()));
  assert.ok(pairs([...evidence(8,day),...evidence(9,day,true)]).every(p=>p.status==="active"));
});

test("10,000 independent unordered groups keep 10% ±1% permanently isolated", () => {
  const training = new Set(), held = new Set();
  for (let batch=0; batch<10; batch++) {
    const inputs = [];
    for (let j=0; j<1000; j++) {
      const i=batch*1000+j, sid=uuid(1000000+i);
      inputs.push(win(2*i,{sid,host:"site"+i+".example.org"}),lose(2*i+1,{sid,host:"ref"+i+".example.org"}));
    }
    const output = pairs(inputs);
    assert.equal(output.length,1000);
    for (const {group,split,a,b} of output) {
      assert.equal(pairGroup(b.host,"WWW."+a.host.toUpperCase()+"."),group);
      assert.equal(splitForGroup(group),split);
      assert.ok(split==="train" || split==="holdout");
      (split==="holdout"?held:training).add(group);
    }
  }
  assert.equal(held.size+training.size,10000);
  assert.ok([...held].every(key=>!training.has(key)));
  const holdout=held.size;
  assert.ok(holdout>=900 && holdout<=1100,String(holdout));
  const result = pairs([...evidence(10,2*day),...evidence(11,day,true,{theme:"music"}),...evidence(12,0)]);
  assert.equal(result.length,3);
  assert.equal(new Set(result.map(p=>p.group)).size,1);
  assert.equal(new Set(result.map(p=>p.split)).size,1);
  assert.equal(new Set(result.map(p=>p.id)).size,3);
  console.log("Independent holdout groups " + holdout + "/10000");
});

test("previously paired exposures and weak witnesses cannot drift across partitions or revive",()=>{
  const a=win(1),b=lose(2),c=lose(3,{label:"weak_neg"}),d=lose(4,{label:"weak_neg"});
  const [{split}]=pairs([a,b]);
  const history=new Map();
  history.set(a.eventId,{split,retired:true});
  assert.equal(curatePairs([a,b],now,history)[0].status,"superseded");
  const other=split==="train"?"holdout":"train";
  history.set(a.eventId,{split:other});
  assert.deepEqual(curatePairs([a,b],now,history),[]);
  history.clear();
  history.set(c.eventId,{split:other});
  assert.deepEqual(curatePairs([a,c,d],now,history),[]);
});
