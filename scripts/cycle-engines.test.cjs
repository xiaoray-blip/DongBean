"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {resolve} = require("node:path");
const {buildSync} = require("esbuild");

// Each instance has its own fixtures and clock. Build entirely in memory so
// exercising the lab never writes over the packaged service.
const source = buildSync({
  stdin: {
    resolveDir: resolve(__dirname,"../src/lib/service/cycle/lab"),
    contents: [
      'export * from "./engines";',
      'export {development,lessons,observations} from "./development";',
      'export {holdout} from "./holdout";',
      'export {decodeRecipe,runListTool} from "../../listTool";',
      'export {table} from "../../platform/tabular";',
      'export {arrange} from "../../../living";'
    ].join("\n")
  },
  write:false, bundle:true, platform:"node", format:"cjs"
}).outputFiles[0].text;

function create(clock={now:()=>0}){
  const mod={exports:{}};
  new Function("module","require","performance",source)(mod,require,clock);
  return mod.exports;
}
const signal = new AbortController().signal;
const scores = {
  RE1:[[4,8,8],[5,8,8],[1,8,8],[2,9,10]],
  RE2:[[2,2,6],[2,2,6],[2,6,6],[2,8,8]],
  RE3:[[1,4,6],[1,4,6],[1,6,6],[2,7,7]],
  RE6:[[1,1,6],[1,1,6],[1,6,6],[2,8,8]],
  RE8:[[2,2,6],[2,2,6],[2,7,7],[2,8,8]]
};
const score=({before,after,total})=>[before,after,total];

test("training, development and holdout inputs stay disjoint across both rounds",()=>{
  const {lessons,observations,development,holdout}=create();
  for(const id of Object.keys(scores)){
    const key = row=>JSON.stringify(row.slice(0,id==="RE1"||id==="RE3"?1:id==="RE2"?2:row.length));
    const extra = id==="RE1"?lessons.flat():id==="RE6"?observations.flat():[];
    const seen = new Set(extra.map(key));
    for(const fixtures of [...development,...holdout]){
      for(const row of fixtures[id]){
        assert.ok(!seen.has(key(row)),id+" repeats an input");
        seen.add(key(row));
      }
    }
  }
});

for(const [id,expected] of Object.entries(scores)){
  test(id+" reports real ties or gains and replays an inert candidate twice",()=>{
    const {experiment,verifyExperiment}=create();
    for(const round of [0,1]){
      const train=id==="RE1";
      const trial=experiment(id,round,signal,train);
      assert.deepEqual(score(trial),expected[round*2]);
      const {candidate}=trial;
      assert.deepEqual(Object.keys(candidate).sort(),["engine","round","values"]);
      assert.ok(candidate.values.every(Number.isSafeInteger));
      const payload=JSON.stringify(candidate);
      assert.ok(Buffer.byteLength(payload)<300);
      assert.deepEqual(JSON.parse(payload),candidate);
      const first=verifyExperiment(id,structuredClone(candidate),signal,train);
      assert.deepEqual(score(first),expected[round*2+1]);
      assert.deepEqual(verifyExperiment(id,JSON.parse(payload),signal,train),first);
      const altered=structuredClone(candidate);
      altered.values[0]++;
      assert.equal(verifyExperiment(id,altered,signal,train),undefined);
      assert.deepEqual(experiment(id,round,signal,train),trial);
    }
  });
}

test("training needs fresh permission and actually depends on the lessons",()=>{
  const {lessons,experiment,verifyExperiment}=create();
  const trial=experiment("RE1",1,signal,true);
  for(const denied of [false,undefined,"true",1,{}]){
    assert.equal(experiment("RE1",1,signal,denied),undefined);
    assert.equal(verifyExperiment("RE1",trial.candidate,signal,denied),undefined);
  }
  lessons[1].length=0;
  const untrained=experiment("RE1",1,signal,true);
  assert.equal(untrained.before,untrained.after);
  assert.notDeepEqual(untrained.candidate,trial.candidate);
  assert.equal(verifyExperiment("RE1",trial.candidate,signal,true),undefined);
});

test("changing unseen labels changes the replay score only",()=>{
  const {holdout,experiment,verifyExperiment}=create();
  const trial=experiment("RE1",1,signal,true);
  holdout[1].RE1[1][1]=-1;
  assert.deepEqual(experiment("RE1",1,signal,true),trial);
  assert.deepEqual(score(verifyExperiment("RE1",trial.candidate,signal,true)),[2,8,10]);
});

test("a lost control case disqualifies a candidate despite an aggregate gain",()=>{
  const {holdout,experiment,verifyExperiment}=create();
  const trial=experiment("RE3",1,signal,false);
  assert.deepEqual(score(verifyExperiment("RE3",trial.candidate,signal,false)),[2,7,7]);
  holdout[1].RE3.push(["Z\nA","Z\nA"]);
  assert.deepEqual(experiment("RE3",1,signal,false),trial);
  assert.equal(verifyExperiment("RE3",trial.candidate,signal,false),undefined);
});

test("compression preserves all grid scores and reduces real hidden units",()=>{
  const {experiment}=create();
  for(const round of [0,1]){
    const nodes=experiment("RE2",round,signal,false).candidate.values;
    assert.equal(nodes.length/4,round?3:6);
    for(let x=0;x<=16;x++)for(let y=0;y<=16;y++){
      let actual=0;
      for(let i=0;i<nodes.length;i+=4)
        actual+=Math.max(0,nodes[i]*x+nodes[i+1]*y+nodes[i+2])*nodes[i+3];
      const reference=3*Math.max(0,x-1)+5*Math.max(0,y-2)+3*Math.max(0,x+y-5);
      assert.equal(actual,reference);
    }
  }
});

test("the recipe runs unchanged in the existing list tool on another input",()=>{
  const {experiment,runListTool,decodeRecipe}=create();
  const [mask]=experiment("RE3",1,signal,false).candidate.values;
  const result=runListTool(" item12\nitem2  \n item2\n",decodeRecipe(mask));
  assert.equal(result.result.output,"item2\nitem12");
});

test("the table law fits a new two-byte grid and fails closed without evidence",()=>{
  const {experiment,table,observations}=create();
  const law=experiment("RE6",1,signal,false).candidate.values;
  const [index,scale,offset]=law;
  assert.equal(index,3);
  const bytes=(cell)=>Buffer.byteLength(table(Array.from({length:13},()=>Array(7).fill(cell))));
  const predicted=(13*7*scale+offset)/1000;
  assert.equal(predicted,bytes("XY"));
  assert.notEqual(predicted,bytes("林"));
  observations[1]=[[1,2],[1,2],[1,3],[0,9],[2.5,4],[17,2]];
  assert.equal(experiment("RE6",1,signal,false),undefined);
});

test("the arrangement yields a usable editor and data pair on another viewport",()=>{
  const {experiment,arrange}=create();
  const [variant,...order]=experiment("RE8",1,signal,false).candidate.values;
  assert.deepEqual(order.slice().sort(),[0,1,2,3]);
  const kinds=["library","pad","data","record"];
  const board=arrange(order.map(i=>({id:"p"+i,kind:kinds[i],size:6,height:460})),variant);
  const pair=board.slice(0,2);
  assert.deepEqual(pair.map(c=>c.kind).sort(),["data","pad"]);
  assert.equal(pair[0].size+pair[1].size,12);
  for(const cell of pair){
    assert.ok((1170-16)*cell.size/12>=(cell.kind==="data"?650:280));
    assert.ok(cell.height<=600);
  }
});

test("cancellation and time limits apply to both search and replay",()=>{
  const lab=create();
  const stop=new AbortController();
  stop.abort();
  const interrupt=()=>{
    let checks=0;
    return {get aborted(){return ++checks>4}};
  };
  let tick=0;
  const slow=create({now:()=>tick+=8});
  for(const id of Object.keys(scores)){
    const {candidate}=lab.experiment(id,1,signal,true);
    for(const api of [lab,slow]){
      for(const token of api===lab?[()=>stop.signal,interrupt]:[()=>signal]){
        assert.equal(api.experiment(id,1,token(),true),undefined);
        assert.equal(api.verifyExperiment(id,candidate,token(),true),undefined);
      }
    }
  }
});

test("invalid rounds, fields, arrays and accessors are rejected without evaluation",()=>{
  const {experiment,verifyExperiment}=create();
  assert.equal(experiment("RE0",0,signal,true),undefined);
  for(const round of [2,-0,NaN,"1"])assert.equal(experiment("RE3",round,signal,true),undefined);
  const {candidate:c}=experiment("RE3",1,signal,false);
  let called=false;
  const getter={enumerable:true,get(){called=true;return c.values[0]}};
  for(const item of [
    null,{...c,engine:"RE6"},{...c,round:0},{...c,extra:true},{...c,values:[]},
    {...c,values:[NaN]},{...c,values:[-0]},{...c,values:Array(29).fill(1)},
    {...c,values:new Array(1)},Object.defineProperty({...c},"values",getter),
    {...c,values:Object.defineProperty([],"0",getter)}
  ])assert.equal(verifyExperiment("RE3",item,signal,false),undefined);
  assert.equal(called,false);
});
