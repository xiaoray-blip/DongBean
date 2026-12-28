import {arrange,panels,type Cell} from "../../../living";
import {fitLine} from "../../../labBench";
import {transform,verifyRows,decodeRecipe,encodeRecipe,runListTool} from "../../listTool";
import {table} from "../../platform/tabular";
import {development,lessons,observations,type Engine,type Round,type Samples} from "./development";

export type Check=()=>void;
export type Score={before:number;after:number;total:number};

// RE1. Binary margin perceptron over a fixed vocabulary. Positive means
// numeric summary, negative means list editing. A tie abstains.
const terms=["汇总","均值","去重","排序","平均","统计","总和","中位数","极差",
  "编号","空行","去空格","重复项","顺序","序号"];
const initial=terms.map((_,i)=>i<2?1:i<4?-1:0);
const dot=(weights:readonly number[],text:string)=>terms.reduce((sum,term,i)=>sum+(text.includes(term)?weights[i]:0),0);
// The training grant covers synthetic data only. Distil fixed, public
// operation descriptions inside that round. No service text or weights
// are transferred between the two consent domains.
export function classifyOperations(weights:readonly number[]){
  const examples=[
    ["local.describe","对整列数字求平均",1],["local.number","逐行编号",-1],
    ["local.trim","过滤空行并清理首尾空白",-1],["local.unique","清单按行去重",-1],["local.sort","自然排序",-1]
  ] as const;
  const predicted:Record<string,1|-1>={};
  let improved=false;
  for(const [id,text,expected] of examples){
    const kind=Math.sign(dot(weights,text));
    if(kind!==expected)return;
    if(kind!==Math.sign(dot(initial,text)))improved=true;
    predicted[id]=kind;
  }
  if(improved)return Object.freeze(predicted);
}
function train(round:Round,check:Check){
  const weights=initial.slice();
  for(let epoch=0;epoch<4;epoch++){
    let corrections=0;
    for(const [text,label] of lessons[round]){
      check();
      if(label*dot(weights,text)>0)continue;
      terms.forEach((term,i)=>{if(text.includes(term))weights[i]+=label});
      corrections++;
    }
    if(!corrections)break;
  }
  return weights;
}

// RE2. One fixed ReLU network predicts a pressure score on a 0..16
// resource grid. Every group of four numbers is [x, y, bias, output].
const dense=[2,0,-2,1, 1,0,-1,1, 0,1,-2,2, 0,3,-6,1, 1,1,-5,1, 2,2,-10,1, -1,-1,-1,4];
export function infer(nodes:readonly number[],cpu:number,memory:number){
  let output=0;
  for(let i=0;i<nodes.length;i+=4)
    output+=Math.max(0,nodes[i]*cpu+nodes[i+1]*memory+nodes[i+2])*nodes[i+3];
  return output;
}
export const referencePressure=(cpu:number,memory:number)=>infer(dense,cpu,memory);
export const referenceUnits=dense.length/4;
function gcd(x:number,y:number):number{return y===0?Math.abs(x):gcd(y,x%y)}
function prune(round:Round,check:Check){
  const compact:number[]=[];
  for(let i=0;i<dense.length;i+=4){
    check();
    const [a,b,bias,out]=dense.slice(i,i+4);
    if(Math.max(0,a)*16+Math.max(0,b)*16+bias<=0)continue;
    if(!round){compact.push(a,b,bias,out);continue}
    // ReLU(k*x) = k*ReLU(x) only for positive k.
    const k=gcd(gcd(a,b),bias)||1;
    const j=compact.findIndex((x,p)=>p%4===0&&x===a/k&&compact[p+1]===b/k&&compact[p+2]===bias/k);
    if(j<0)compact.push(a/k,b/k,bias/k,out*k);
    else compact[j+3]+=out*k;
  }
  return compact;
}

// RE3. An executable recipe is a bit mask in the existing five-operation
// list-tool format. No source text, callbacks, paths or optional model stage.
function tool(mask:number,input:string,verification:boolean){
  const rules=decodeRecipe(mask)!;
  if(verification)return runListTool(input,rules).result.output;
  const lines=input.split(/\r\n?|\n/),result=transform(lines,rules);
  verifyRows(lines,rules,result);
  return result.join("\n");
}

// RE6. Observe the bundled TSV serializer with synthetic two-byte ASCII
// cells. Model candidates must discover the dependency on the two axes.
function size(rows:number,columns:number){
  const cells=Array.from({length:rows},(_,i)=>Array.from({length:columns},(_,j)=>
    String.fromCharCode(65+i,65+j)));
  return new TextEncoder().encode(table(cells)).byteLength;
}
const feature=(i:number,r:number,c:number)=>[r,c,r+c,r*c][i];
export function tableBytes(values:readonly number[],rows:number,columns:number){
  return Math.round((feature(values[0],rows,columns)*values[1]+values[2])/1000);
}
function laws(round:Round,check:Check){
  const points=new Map<string,[number,number,number]>();
  for(const [r,c] of observations[round]){
    check();
    if(![r,c].every(n=>Number.isSafeInteger(n)&&n>0&&n<=16)||points.has(r+","+c))continue;
    const length=size(r,c);
    if(Number.isSafeInteger(length)&&length>0&&length<=1024)points.set(r+","+c,[r,c,length]);
  }
  if(points.size<4)throw Error("观测不足");
  const cases=Array.from(points.values());
  return (round?[0,1,2,3]:[0,1]).map(index=>{
    check();
    const fit=fitLine(cases.map(([r,c,length])=>feature(index,r,c)+","+length).join("\n"));
    return [index,Math.round(fit.slope*1000),Math.round(fit.offset*1000)];
  });
}

// RE8. Plain indices reference an allowlist of local panels. The synthetic
// board is never committed. Its spans and heights come from the real layout.
const kinds=["library","pad","data","record"] as const;
const minimum=[550,280,650,340];
export function boardFor([variant,...order]:readonly number[]){
  const cells:Cell[]=order.map(i=>({id:"p"+i,kind:kinds[i],title:panels[kinds[i]][0],size:6,height:460}));
  return arrange(cells,variant);
}
function layout(values:number[]){
  const board=boardFor(values),order=values.slice(1);
  const positions=order.map((_,i)=>order.indexOf(i));
  return ([main,partner,width,height]:Samples["RE8"][number])=>{
    const i=positions[main],first=i-i%2;
    if(partner!==-1&&positions[partner]!==first+1-i%2)return false;
    let bottom=0;
    for(let j=0;j<=first;j+=2){
      if(board[j].size+board[j+1].size!==12)return false;
      bottom+=Math.max(board[j].height,board[j+1].height)+(j?16:0);
    }
    const fits=(p:number)=>Math.floor((width-16)*board[positions[p]].size/12)>=minimum[p];
    return bottom<=height&&fits(main)&&(partner===-1||fits(partner));
  };
}
function* orders(prefix:number[],rest:number[]):Generator<number[]>{
  if(!rest.length){yield prefix;return}
  for(const next of rest)yield* orders([...prefix,next],rest.filter(i=>i!==next));
}

function passes(engine:Engine,values:number[],data:Samples,check:Check,verification=false){
  switch(engine){
    case "RE1":return data.RE1.map(([text,label])=>{check();return Math.sign(dot(values,text))===label});
    case "RE2":return data.RE2.map(([cpu,memory,limit])=>{
      check();
      const exact=infer(values,cpu,memory)===infer(dense,cpu,memory);
      return exact&&values.length/4<=limit;
    });
    case "RE3":return data.RE3.map(([input,target])=>{check();return tool(values[0],input,verification)===target});
    case "RE6":return data.RE6.map(([r,c])=>{
      check();
      const predicted=tableBytes(values,r,c);
      return predicted===size(r,c);
    });
    case "RE8":{
      const fits=layout(values);
      return data.RE8.map(task=>{check();return fits(task)});
    }
  }
}

function baseline(engine:Engine){
  switch(engine){
    case "RE1":return initial;
    case "RE2":return dense;
    case "RE3":return [encodeRecipe(["trim","unique"])];
    case "RE6":{
      // Reference extrapolation assumes all tables have three columns.
      const row=size(2,3)-size(1,3);
      return [0,row*1000,(size(1,3)-row)*1000];
    }
    case "RE8":return [1,0,1,2,3];
  }
}

function* search(engine:Engine,round:Round,check:Check):Generator<number[]>{
  switch(engine){
    case "RE1":yield train(round,check);return;
    case "RE2":yield prune(round,check);return;
    case "RE3":
      for(let mask=1;mask<32;mask++)if(decodeRecipe(mask)!.length<=(round?5:3))yield [mask];
      return;
    case "RE6":yield* laws(round,check);return;
    case "RE8":
      for(const order of orders([],[0,1,2,3])){
        for(let variant=0;variant<3;variant++)yield [variant,...order];
        if(!round)break;
      }
  }
}

const count=(results:boolean[])=>results.filter(Boolean).length;
const loses=(old:boolean[],next:boolean[])=>old.some((ok,i)=>ok&&!next[i]);

export function develop(engine:Engine,round:Round,check:Check){
  const data=development[round],control=baseline(engine);
  const current=passes(engine,control,data,check);
  const before=count(current);
  let values=control,after=before;
  for(const option of search(engine,round,check)){
    check();
    const results=passes(engine,option,data,check),score=count(results);
    if(loses(current,results))continue;
    if(score>after||score===after&&engine==="RE2"&&option.length<values.length){
      values=option;after=score;
    }
  }
  return {values,score:{before,after,total:current.length}};
}

export function evaluate(engine:Engine,values:number[],unseen:Samples,check:Check):Score|undefined{
  // Structural compression must preserve all outputs, including those where
  // both implementations missed a cost limit on the individual examples.
  if(engine==="RE2")for(let x=0;x<=16;x++)for(let y=0;y<=16;y++){
    check();
    if(infer(values,x,y)!==infer(dense,x,y))return;
  }
  const prior=passes(engine,baseline(engine),unseen,check,true);
  const now=passes(engine,values,unseen,check,true);
  if(loses(prior,now))return;
  return {before:count(prior),after:count(now),total:prior.length};
}
