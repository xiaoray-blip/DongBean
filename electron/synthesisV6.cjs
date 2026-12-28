"use strict";
// Search only host-defined operations on confirmed examples. No dynamic
// evaluation here. Numeric coefficients are finite numbers, never input code.
// The final example is not used for search, even to break ties.
const decimal=/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/;
const finite=v=>decimal.test(v.trim())&&Number.isFinite(Number(v));
const base={
  sum:[a=>a.reduce((s,x)=>s+x,0),"a.reduce((s,x)=>s+x,0)"],
  mean:[a=>a.reduce((s,x)=>s+x,0)/a.length,"a.reduce((s,x)=>s+x,0)/a.length"],
  min:[a=>Math.min(...a),"Math.min(...a)"],
  max:[a=>Math.max(...a),"Math.max(...a)"],
  range:[a=>Math.max(...a)-Math.min(...a),"Math.max(...a)-Math.min(...a)"],
  median:[a=>{const b=a.slice().sort((x,y)=>x-y);return (b[(b.length-1)>>1]+b[b.length>>1])/2},
    "(a.sort((x,y)=>x-y),(a[(a.length-1)>>1]+a[a.length>>1])/2)"],
  product:[a=>a.reduce((s,x)=>s*x,1),"a.reduce((s,x)=>s*x,1)"],
  difference:[a=>a[0]-a[1],"a[0]-a[1]",2],
  quotient:[a=>a[0]/a[1],"a[0]/a[1]",2],
  relative:[a=>(a[1]-a[0])/a[0],"(a[1]-a[0])/a[0]",2]
};
function render(value,digits){return digits===null?String(value):value.toFixed(digits)}
function discoverNumbers(examples){
  const candidates=[];
  const sep=[",",";","，","\t","\n"].find(s=>examples.some(t=>t.input.includes(s)))||"";
  const split=text=>sep?text.split(sep):[text];
  const percent=examples.every(t=>t.expected.endsWith("%"));
  const rows=examples.map(t=>({fields:split(t.input),out:split(percent?t.expected.slice(0,-1):t.expected)}));
  if(!rows.every(r=>r.fields.every(finite)&&r.out.every(finite)))return;
  const known=rows.map(r=>({a:r.fields.map(Number),out:r.out}));
  function candidate(rule,compute,expression,each=false,n=0){
    const results=known.map(({a})=>each?a.map(compute):[compute(a)]);
    if(!results.flat().every(Number.isFinite))return;
    const digits=[null,0,1,2,3,4,5,6].find(d=>known.every(({out},i)=>
      out.length===results[i].length&&out.every((s,j)=>render(results[i][j],d)===s)));
    if(digits===undefined)return;
    const input=sep?"input.split("+JSON.stringify(sep)+")":"[input]";
    const code=[
      "const fields="+input+".map(s=>s.trim());",
      "if(fields.length>256||fields.some(s=>!"+decimal.toString()+".test(s)))return '输入无效';",
      "const a=fields.map(Number);",
      "if(!a.every(Number.isFinite)"+(n?"||a.length!=="+n:"")+")return '输入无效';",
      "const values="+(each?"a.map(x=>"+expression+")":"["+expression+"]")+";",
      "if(!values.every(Number.isFinite))return '输入无效';",
      "return values.map(x=>"+(digits===null?"String(x)":"x.toFixed("+digits+")")+").join("+JSON.stringify(sep)+")"+(percent?"+'%'":"")+";"
    ].join("\n");
    candidates.push({rule,digits,steps:[{kind:"js",code}]});
  }
  if(sep&&known.every(r=>r.out.length===1&&r.a.length>1)){
    for(const [name,[compute,expression,arity]] of Object.entries(base)){
      if(arity&&!known.every(r=>r.a.length===arity))continue;
      const scale=percent?100:1;
      candidate(name,a=>compute(a)*scale,"("+expression+")*"+scale,false,arity);
    }
  }else if(!percent&&known.every(r=>r.a.length===r.out.length)){
    const pairs=known.flatMap(r=>r.a.map((x,i)=>[x,Number(r.out[i])]));
    const [x,y]=pairs[0],other=pairs.find(([v])=>v!==x);
    if(!other)return;
    const factor=Number(((other[1]-y)/(other[0]-x)).toPrecision(13)),offset=Number((y-factor*x).toPrecision(13));
    if(!Number.isFinite(factor)||!factor||!Number.isFinite(offset))return;
    candidate("affine",v=>v*factor+offset,"x*("+factor+")+("+offset+")",true);
  }
  if(candidates.length===1)return candidates[0];
  if(candidates.length>1)throw Error("多个计算规则都符合示范，请再给一组能区分它们的示范。");
}
function discoverText(examples,apply){
  // Breadth first, shortest pipelines first. Deduplicate equivalent observed
  // states, limit both depth and queue size independently of the example size.
  const first=examples.map(t=>t.input);
  let queue=[{values:first,steps:[]}];
  const seen=new Set([JSON.stringify(first)]);
  const transforms=["trim","clean","lower","upper","unique","sort","reverse","count"];
  for(let i=0;i<queue.length&&i<500;i++){
    const {values,steps}=queue[i];
    if(steps.length===5)continue;
    for(const op of transforms){
      const output=values.map(v=>apply(v,[op])),key=JSON.stringify(output);
      if(seen.has(key))continue;
      seen.add(key);
      const next=[...steps,{kind:op}];
      if(output.every((v,j)=>v===examples[j].expected))return {rule:"text",steps:next};
      if(queue.length<500)queue.push({values:output,steps:next});
    }
  }
}
function synthesize(samples,apply){
  const examples=samples.slice(0,-1);
  if(examples.length<2||new Set(examples.map(t=>t.expected)).size<2)throw Error("需要两组不同结果和独立的验收示范。");
  const found=discoverNumbers(examples)??discoverText(examples,apply);
  if(!found)throw Error("未找到匹配的本机规则，请增加有代表性的示范。");
  return found;
}
module.exports={synthesize};
