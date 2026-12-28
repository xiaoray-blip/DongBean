"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {pickBatch}=require("../electron/preferenceBatch.cjs");

const kinds=["time","sequence","layout","calendar","quiet","failed","rate","visit"];
const task=(app,count)=>kinds.slice(0,count).map((kind,i)=>({
  preferenceKey:kind+":"+(i%2?"home:"+app:app+":home")
}));
const manual=n=>Array.from({length:n},(_,id)=>({id}));

test("no budget spent on a six-row batch made from two inseparable groups",()=>{
  const a=task("study",3),b=task("code",3),c=task("browse",3);
  assert.deepEqual(pickBatch([...a,...b],6),[]);
  assert.deepEqual(pickBatch([...a,...b,...c],6),[]);
  assert.deepEqual(pickBatch([...a,...b,...c],9),[...a,...b,...c]);
  assert.deepEqual(pickBatch([...a,...b,...c]),[...a,...b,...c]);
  const d=task("studio",2),e=task("media",1);
  const free=Object.freeze([...a,...b,...c,...d,...e]);
  const selected=pickBatch(free,6);
  assert.deepEqual(selected,[...a,...d,...e]);
  assert.ok(selected.every(row=>free.includes(row)));
  assert.deepEqual(free.filter(row=>!selected.includes(row)),[...b,...c]);
});

test("scan the entire pool and preserve task boundaries across the cap",()=>{
  const groups=Array.from({length:8},(_,i)=>task("app"+i,3));
  const extra=[...task("science",2),...task("sports",1)];
  assert.deepEqual(pickBatch([...groups.flat(),...extra],6),[...groups[0],...extra]);
  const a=task("study",4),m=manual(23);
  const input=[a[0],...m,...a.slice(1)];
  assert.deepEqual(pickBatch(input,24),[a[0],...m.slice(0,20),...a.slice(1)]);
});

test("manual corrections retain their existing order, cap and minimum",()=>{
  const rows=manual(32);
  for(const n of [6,8,12,24])assert.deepEqual(pickBatch(rows,n),rows.slice(0,n));
  assert.deepEqual(pickBatch(rows),rows.slice(0,24));
  for(const n of [5,6.5,25,null])assert.deepEqual(pickBatch(rows,n),[]);
  assert.deepEqual(pickBatch(manual(5)),[]);
  assert.deepEqual(pickBatch(manual(6),7),[]);
  assert.deepEqual(pickBatch([...rows,...task("app",3)],6),rows.slice(0,6));
});

test("manual preview can propose a smaller whole batch, scheduled grants cannot",()=>{
  const a=task("code",5),b=task("study",2),c=task("play",2);
  const rows=[...a,...b,...c];
  assert.deepEqual(pickBatch(rows,6),[]);
  assert.deepEqual(pickBatch(rows,9),rows);
  const pool=Array.from({length:5},(_,i)=>task("app"+i,5)).flat();
  assert.deepEqual(pickBatch(pool),pool.slice(0,20));
  assert.deepEqual(pickBatch(pool,24),[]);
});

test("non-task keys stay independent and forged source keys fail closed",()=>{
  const rows=["level","voice","scene:scale","scene:tone","engine:study","theme:learn"].map(preferenceKey=>({preferenceKey}));
  assert.deepEqual(pickBatch(rows,6),rows);
  for(const preferenceKey of ["level","time:study:","app/path",123])
    assert.deepEqual(pickBatch([...rows.slice(0,-1),{preferenceKey}],6),[]);
  assert.deepEqual(pickBatch([...manual(5),{preferenceKey:null}],6),[]);
});
