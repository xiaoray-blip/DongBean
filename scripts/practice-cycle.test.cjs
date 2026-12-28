"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const source=buildSync({entryPoints:[resolve(__dirname,"../src/lib/practiceCycle.ts")],
  write:false,bundle:true,platform:"node",format:"cjs"}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",source)(mod,require);
const {makePractice}=mod.exports;
const skills=["ratio","average","percent"];
const levels=["hint","solo","transfer"];
const inputs=q=>q.prompt.match(/\d+/g).map(Number);
function solve(skill,level,numbers){
  const [a,b,c,d]=numbers;
  if(skill==="ratio")return level==="transfer"?a+(c-a)*d/b:b*c/a;
  if(skill==="average")return level==="transfer"?(a*b+c*d)/(a+c):numbers.reduce((s,n)=>s+n,0)/numbers.length;
  if(level!=="transfer")return a*b/100;
  const reduced=a-a*b/100;
  return reduced>=c?reduced-d:reduced;
}
test("private checker does not expose an answer, hints apply only to the first round",()=>{
 for(const skill of skills){
   for(const level of levels){
     const q=makePractice(level,skill,7);
     assert.equal(typeof q.check,"function");
     const visible=JSON.parse(JSON.stringify(q));
     assert.deepEqual(Object.keys(visible).sort(),level==="hint"?["hint","prompt"]:["prompt"]);
     assert.match(q.prompt,/[\u4e00-\u9fff]/);
     if(level==="hint")assert.doesNotMatch(q.hint,/\d|答案/);
     assert.equal(q.prompt,makePractice(level,skill,7).prompt);
   }
   assert.notDeepEqual(inputs(makePractice("hint",skill,8)),inputs(makePractice("solo",skill,8)));
 }
});
test("published operands suffice to verify all three levels across seeds",()=>{
 for(const skill of skills)for(const level of levels){
   for(const seed of [...Array.from({length:100},(_,i)=>i),-73,Number.MIN_SAFE_INTEGER,Number.MAX_SAFE_INTEGER]){
     const q=makePractice(level,skill,seed);
     const expected=solve(skill,level,inputs(q));
     assert.ok(Number.isSafeInteger(expected*2));
     assert.equal(q.check(String(expected)).correct,true);
     assert.equal(q.check(expected.toFixed(3)).correct,true);
     const wrong=q.check(String(expected+1));
     assert.equal(wrong.correct,false);
     assert.match(wrong.explanation,/[\u4e00-\u9fff]/);
     assert.ok(wrong.explanation.includes(String(expected)));
   }
 }
});
test("transfer detects fixed fees, unequal groups and eligibility after a discount",()=>{
 const cases=new Set();
 for(let seed=0;seed<24;seed++){
   const ratio=makePractice("transfer","ratio",seed);
   const [,minutes,paid,duration]=inputs(ratio);
   assert.equal(ratio.check((paid*duration/minutes).toFixed(3)).correct,false);
   const mean=makePractice("transfer","average",seed);
   const [,first,,second]=inputs(mean);
   assert.equal(mean.check(String((first+second)/2)).correct,false);
   const discount=makePractice("transfer","percent",seed);
   const [price,rate,threshold,voucher]=inputs(discount);
   const reduced=price-price*rate/100;
   cases.add(Math.sign(reduced-threshold));
   assert.equal(discount.check(String(reduced>=threshold?reduced:reduced-voucher)).correct,false);
 }
 assert.deepEqual([...cases].sort(),[-1,0,1]);
});
test("the checker accepts short decimal text only, no executable syntax or misleading precision",()=>{
 const check=makePractice("solo","average",2).check;
 for(const value of [""," ","1+1","=1+1","1e2","1_000","0x10","NaN","Infinity","2\n","2%","3.00001",
    "2\u202e","1.5;throw Error()",2,null,[],{},false,"1".repeat(50000)])
    assert.throws(()=>check(value));
 assert.equal(check("-1.5").correct,false);
 for(const seed of ["42",1.5,NaN,undefined,Number.MAX_SAFE_INTEGER+1])assert.throws(()=>makePractice("hint","ratio",seed));
 assert.throws(()=>makePractice("finish","ratio",0));
 assert.throws(()=>makePractice("hint","__proto__",0));
});
