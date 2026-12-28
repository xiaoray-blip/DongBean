"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const {resolve}=require("node:path");
const {buildSync}=require("esbuild");
const source=buildSync({entryPoints:[resolve(__dirname,"../src/lib/comparisonCycle.ts")],
  write:false,bundle:true,platform:"node",format:"cjs"}).outputFiles[0].text;
const mod={exports:{}};
new Function("module","require",source)(mod,require);
const {compareForCycle:compare}=mod.exports;

const a='\uFEFF项目,值,单位\r\n"峰值, A",0.1,W\r\n\r\n延迟,50,ns\r\n频率,2.4,GHz';
const b='项目\t值\t单位\n延迟\t0.06\tµs\n峰值, A\t100\tmW\n频率\t2400\tMHz';

test("read keeps unmodified excerpts, physical line numbers and order, never implied matches",()=>{
 const out=compare(a,b,"read");
 assert.equal(out.headers.left.raw,"项目,值,单位");
 assert.equal(out.rows.length,3);
 assert.deepEqual(out.rows[0].left,[{raw:'"峰值, A",0.1,W',line:2,key:"峰值, A",value:"0.1",unit:"W"}]);
 assert.equal(out.rows[0].right[0].key,"延迟");
 assert.equal(out.rows[1].left[0].line,4);
 assert.equal(out.stats.matched,0);
 assert(out.rows.every(row=>row.status==="read"&&!row.normalized));
});
test("align keeps both sources, never guesses on duplicate or missing keys",()=>{
 const out=compare(a+'\n延迟,0,ns\n功率,9,W',b+'\n时间\t0.1\ts',"align");
 assert.deepEqual(out.rows.map(row=>row.status),["matched","duplicate","matched","missing","missing"]);
 assert.deepEqual(out.rows[1].left.map(row=>row.line),[4,6]);
 assert.equal(out.rows[0].right[0].line,3);
 assert.equal(out.stats.duplicates,1);
 assert.equal(out.stats.missing,2);
 assert.equal(out.stats.review,3);
 assert.equal(out.stats.matched,2);
 assert.equal(out.stats.leftRows,5);
 assert.equal(out.stats.rightRows,4);
 assert(out.rows.every(row=>!row.normalized));
});
test("units uses exact decimal conversion and a signed right minus left delta",()=>{
 const out=compare(a,b,"units");
 assert.deepEqual(out.rows.map(row=>row.status),["equal","different","equal"]);
 assert.deepEqual(out.rows[1].normalized,{unit:"s",left:"0.00000005",right:"0.00000006",delta:"0.00000001"});
 assert.equal(out.rows[1].left[0].raw,"延迟,50,ns");
 assert.equal(out.rows[1].right[0].raw,"延迟\t0.06\tµs");
 assert.deepEqual(out.stats,{leftRows:3,rightRows:3,matched:3,duplicates:0,missing:0,review:0,equal:2,different:1,converted:3});
 assert.deepEqual(out,compare(a,b,"units"));
});
test("zero, negative and high-precision values never round through binary numbers",()=>{
 const out=compare("k,v,u\nx,9007199254740992,V\ny,-1e-3,A\nz,-0,V",
  "k,v,u\nx,9007199254740993,V\ny,-2,mA\nz,+0,mV","units");
 assert.deepEqual(out.rows.map(row=>row.normalized.delta),["1","-0.001","0"]);
 assert.equal(out.stats.equal,1);
});
test("missing, unknown, incompatible or malformed measurements always require review",()=>{
 const out=compare("k,v,u\na,1,MW\nb,1,ns\nc,1,\nd,NaN,V\ne,1e900,V\nf,1,watts\ng,,A",
  "k,v,u\na,1,mw\nb,1,m\nc,1,\nd,1,V\ne,1,V\nf,1,watts\ng,0,A","units");
 assert.equal(out.stats.review,7);
 assert.equal(out.stats.equal+out.stats.different,0);
 assert(out.rows.every(row=>row.status==="review"&&row.reason&&!row.normalized));
 assert.equal(compare("k,v\nx,1","k,v\nx,1","units").stats.review,1);
});
test("quoted keys, repeated names, punctuation and prototype-like keys stay plain data",()=>{
 const csv='k,v,u\n"A""B",1,ms\n__proto__,2,ms\nconstructor,3,ms';
 const out=compare(csv,csv,"align");
 assert.deepEqual(out.rows.map(row=>row.key),['A"B',"__proto__","constructor"]);
 assert.equal(out.stats.matched,3);
 assert.equal(compare("k,v\nA,1","k,v\na,1","align").stats.missing,2);
});
test("hostile, oversized and malformed data or unsupported levels cannot reach any processing stage",()=>{
 for(const bad of [null,{},"x,y","x,y\nz","x,x\nx,y","x,y\n,1","x,y\nx,y,z","a,b\n\"a,b\nx\",2",
   'a,b\n"bad"fn,2','a,b\n"a,2','a,b\nx,  =1+1','a,b\nx," @t"','a,b\nx,＋SUM(1)','a,b\n-1+2,1',
   "a,b\nx,<script>","a,b\nx,\u202eabc","a,b\nx,\u0000","a,b\nx,"+"z".repeat(257),
   "a,b\n"+"a,1\n".repeat(257),"a,b\nx,"+"x".repeat(66000)]){
   assert.throws(()=>compare(bad,b,"read"));
   assert.throws(()=>compare(a,bad,"units"));
 }
 assert.throws(()=>compare(a,b,"run"));
});
