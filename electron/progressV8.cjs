"use strict";
// Blind generation checks run outside the assistant router. The only model
// inputs passed out of this module are questions. Never put a reference answer,
// prompt or model response in a progress report or an exception message.
const {createHash}=require("node:crypto");
const hash=text=>createHash("sha256").update(text,"utf8").digest("hex");
const must=(ok,message="盲测数据无效。")=>{if(!ok)throw Error(message)};
const clean=(text,n=512)=>typeof text==="string"&&text.length<=n&&text.isWellFormed()&&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\p{Cf}]|<\||\|>|密钥|密码|身份证|私钥|口令|助记词|验证码|token\s*[:=]|bearer\s+|api.?key|password|secret|sk-[a-z0-9_-]{10,}/iu.test(text);
const validId=id=>typeof id==="string"&&/^[a-zA-Z0-9_-]{0,96}$/.test(id);
// Complement the Python lineage check for older, already retired examples.
// The trainer still checks its own full Unicode case folding independently.
const key=text=>text.normalize("NFKC").toLowerCase().replaceAll("ß","ss").replaceAll("ς","σ").replace(/[\s\p{C}\p{P}]/gu,"");
const allowed=new Set(["question","answer","mode","tolerance","prefix","suffix","group"]);
function fields(row){
  must(row&&typeof row==="object"&&[Object.prototype,null].includes(Object.getPrototypeOf(row))&&
    Reflect.ownKeys(row).every(name=>allowed.has(name)&&Object.hasOwn(Object.getOwnPropertyDescriptor(row,name),"value"))&&
    Object.hasOwn(row,"question")&&Object.hasOwn(row,"answer"),"盲测题仅接受问题、参考答案和约定的评分字段。");
}
function array(xs,n){
  return Array.isArray(xs)&&xs.length<=n&&Object.keys(xs).length===xs.length&&
    Array.from({length:xs.length},(_,i)=>Object.hasOwn(xs,i)&&Object.hasOwn(Object.getOwnPropertyDescriptor(xs,i),"value")).every(Boolean);
}

// Decimal arithmetic avoids both floating-point boundary drift and accidental
// exact matches from rounding two distinct large integers to the same Number.
function decimal(text){
  if(typeof text!=="string"||text.length>96)return;
  const parts=/^([+-]?)(\d+(?:\.\d*)?|\.\d+)(?:e([+-]?\d{1,3}))?$/i.exec(text);
  if(!parts||Math.abs(Number(parts[3]||0))>308||!Number.isFinite(Number(text)))return;
  const [whole,fraction=""]=parts[2].split(".");
  return {coefficient:BigInt((parts[1]==="-"?"-":"")+(whole||"0")+fraction),
    exponent:Number(parts[3]||0)-fraction.length};
}
function within(got,expected,tolerance){
  const x=decimal(got),y=decimal(expected),t=decimal(String(tolerance));
  if(!x||!y||!t)return false;
  const e=Math.min(x.exponent,y.exponent,t.exponent);
  const integer=d=>d.coefficient*10n**BigInt(d.exponent-e);
  const diff=integer(x)-integer(y);
  return (diff<0n?-diff:diff)<=integer(t);
}
function numericPart(row,text){
  if(row.mode==="number")return text.trim();
  const {prefix="",suffix=""}=row;
  if(!text.startsWith(prefix)||!text.endsWith(suffix)||text.length<=prefix.length+suffix.length)return;
  return text.slice(prefix.length,text.length-suffix.length);
}
function correct(row,output){
  if(row.mode==="exact")return row.answer===output;
  return within(numericPart(row,output),numericPart(row,row.answer),row.tolerance??0);
}

function overlap(cases,examples=[],lineage=[]){
  must(array(cases,32)&&array(examples,512)&&array(lineage,512));
  const questions=new Set(),answers=new Set();
  for(const item of cases){
    must(clean(item?.question)&&clean(item?.answer));
    questions.add(key(item.question));answers.add(key(item.answer));
  }
  const numeric=cases.filter(row=>row.mode==="number"||row.mode==="template");
  for(const item of examples){
    must(typeof item?.question==="string"&&typeof item.answer==="string");
    // "12.30", "1.23e1" and an answer inside a pre-agreed error interval
    // could otherwise pass by repeating a known training label verbatim.
    if(questions.has(key(item.question))||answers.has(key(item.answer))||
      numeric.some(row=>correct(row,item.answer)))return true;
  }
  for(const r of lineage){
    must(validId(r?.id)&&r.id&&[r.trainKeys,r.answerKeys,r.reviewKeys,r.reviewAnswerKeys].every(xs=>
      array(xs,64)&&xs.every(x=>typeof x==="string"&&/^[a-f0-9]{64}$/.test(x))),"无法核对既往训练和留出记录。");
    const knownQ=new Set([...r.trainKeys,...r.reviewKeys]),knownA=new Set([...r.answerKeys,...r.reviewAnswerKeys]);
    for(const q of questions)if(knownQ.has(hash(r.id+"\0"+q)))return true;
    for(const a of answers)if(knownA.has(hash(r.id+"\0"+a)))return true;
  }
  return false;
}
function validateSuite(cases,examples=[],lineage=[]){
  must(array(cases,32)&&cases.length>=2,"盲测需要 2 至 32 道独立问题。");
  const seen=new Set();
  const normalized=cases.map(raw=>{
    fields(raw);
    const {question,answer,mode="exact",group="默认"}=raw;
    must(clean(question)&&clean(answer)&&answer.trim()&&clean(group,32)&&/^[\p{L}\p{N} _.-]+$/u.test(group)&&group.trim(),
      "请检查问题、答案和分组，不允许凭证或控制标记。");
    const id=key(question);
    must(id&&!seen.has(id),"盲测不能重复问题或使用空问题。");
    seen.add(id);
    const row={question:question.trim(),answer,mode,group:group.trim()};
    must(["exact","number","template"].includes(mode),"未知的盲测评分方式。");
    if(mode==="template"){
      const {prefix="",suffix=""}=raw;
      must(clean(prefix,128)&&clean(suffix,128)&&(prefix+suffix).trim(),"模板必须有明确的前缀或后缀。");
      Object.assign(row,{prefix,suffix});
    }else must(!Object.hasOwn(raw,"prefix")&&!Object.hasOwn(raw,"suffix"),"非模板题不能指定前后缀。");
    if(mode!=="exact"){
      const {tolerance=0}=raw;
      must(typeof tolerance==="number"&&Number.isFinite(tolerance)&&tolerance>=0&&decimal(String(tolerance)),
        "容差应是有效的非负数。");
      row.tolerance=tolerance;
      must(decimal(numericPart(row,answer)),"数值或带格式的参考答案无效。");
    }else must(!Object.hasOwn(raw,"tolerance"),"严格文本题不接受容差。");
    return row;
  });
  must(!overlap(normalized,examples,lineage),"盲测题或参考答案与训练、回归材料重合。");
  return normalized;
}
function compare(items,control){
  let gained=0,lost=0,retained=0,missed=0;
  for(const row of items){
    if(row[control])row.candidate?retained++:lost++;
    else row.candidate?gained++:missed++;
  }
  // Exact two-sided paired sign test. Descriptive only on a small, selected
  // or reused suite. Never use this as an independent certification.
  const discordant=gained+lost;
  let term=1,sum=1;
  for(let i=1;i<=Math.min(gained,lost);i++){term=term*(discordant-i+1)/i;sum+=term}
  return {gained,lost,retained,missed,delta:gained-lost,pairedExactP:Math.min(1,2*sum/2**discordant)};
}
function verdict(vsParent,vsBase){
  if(vsParent.lost||vsBase.lost)return vsParent.gained?"mixed":"regression";
  return vsParent.gained&&vsBase.gained?"gain":"flat";
}
const stamp=(items,which)=>items.map(item=>Number(item[which])).join("");
function trend(report,history=[]){
  must(Array.isArray(history),"历史评估记录无效。");
  const prior=history.filter(row=>row&&row.suiteId===report.suiteId&&row.base?.id===report.base.id);
  const chain=[report],visited=new Set([report.candidate.id]);
  let consistent=true,complete=true;
  // Historical re-evaluations of a given version count as replications,
  // never as extra generations. The vector must agree, not just its sum.
  const valid=row=>row.parent&&row.candidate&&Array.isArray(row.items)&&row.items.length===report.total&&
    row.items.every(item=>["base","candidate","parent"].every(k=>typeof item?.[k]==="boolean"));
  function agrees(row,again){
    return valid(again)&&row.parent.id===again.parent.id&&["base","candidate","parent"].every(k=>
      stamp(row.items,k)===stamp(again.items,k));
  }
  if(prior.some(r=>r.candidate?.id===report.candidate.id&&!agrees(report,r)))consistent=false;
  const baseVector=stamp(report.items,"base");
  while(chain[0].parent.id!==report.base.id){
    const newer=chain[0];
    const matches=prior.filter(row=>row.candidate?.id===newer.parent.id);
    if(!matches.length||visited.has(newer.parent.id)){complete=false;break}
    const entry=matches[0];
    if(!valid(entry)){complete=false;consistent=false;break}
    if(matches.some(r=>!agrees(entry,r))||stamp(entry.items,"base")!==baseVector||
      stamp(entry.items,"candidate")!==stamp(newer.items,"parent"))consistent=false;
    chain.unshift(entry);
    visited.add(entry.candidate.id);
  }
  const correct=[report.base.correct,...(!complete?[chain[0].parent.correct]:[]),...chain.map(row=>row.candidate.correct)];
  const strictGrowth=complete&&consistent&&chain.length>=2&&chain.every(row=>row.pass===true)&&
    correct.every((v,i)=>!i||v>correct[i-1]);
  return {rounds:chain.length,correct,consistent,complete,strictGrowth,reused:prior.length>0,
    retests:prior.filter(r=>r.candidate?.id===report.candidate.id).length,
    notice:!consistent?"同一版本复测结果有变化，无法确认进步。":!complete?"当前题组缺少连续的父版本记录。":
      strictGrowth?"在这组题上连续提升。重复测量会产生选择偏差，请另用新题复验。":"未观察到至少两轮连续且无退步的提升。"};
}
function ids(base,parent,candidate){
  must(validId(base)&&validId(parent)&&validId(candidate)&&candidate&&candidate!==base&&candidate!==parent,
    "盲测需要基座、父版本和不同的候选版本。");
  return [...new Set([base,parent,candidate])];
}
function score({cases,examples=[],lineage=[],base="",parent=base,candidate,outputs,history=[]}){
  const rows=validateSuite(cases,examples,lineage),total=rows.length;
  const unique=ids(base,parent,candidate);
  must(outputs instanceof Map&&outputs.size===unique.length,"缺少对应版本的独立回答。");
  const answers=new Map();
  for(const id of unique){
    const list=outputs.get(id);
    must(array(list,total)&&list.length===total&&list.every(value=>typeof value==="string"&&value.isWellFormed()&&
      value.length<=8192&&value.trim()&&!value.includes("\0")),"仅接受每题一条完整的原始模型回答。");
    answers.set(id,rows.map((row,i)=>correct(row,list[i])));
  }
  const summary=id=>{
    const correct=answers.get(id).filter(Boolean).length;
    return {id,total,correct,accuracy:correct/total};
  };
  const items=rows.map(({mode,group},i)=>({index:i+1,group,mode,
    base:answers.get(base)[i],parent:answers.get(parent)[i],candidate:answers.get(candidate)[i]}));
  const groups=[...new Set(items.map(row=>row.group))].map(group=>{
    const part=items.filter(item=>item.group===group);
    return {group,total:part.length,base:part.filter(x=>x.base).length,parent:part.filter(x=>x.parent).length,
      candidate:part.filter(x=>x.candidate).length,vsParent:compare(part,"parent"),vsBase:compare(part,"base")};
  });
  const vsParent=compare(items,"parent"),vsBase=compare(items,"base");
  const result=verdict(vsParent,vsBase);
  const report={suiteId:hash(JSON.stringify(rows)),total,base:summary(base),parent:summary(parent),candidate:summary(candidate),
    pass:result==="gain",verdict:result,recovery:!!(vsParent.gained&&!vsParent.lost&&!vsBase.lost&&!vsBase.gained),
    vsParent,vsBase,items,groups,limits:"仅反映当前题组的实际回答。小样本、重复使用同一题组和依据成绩选择版本，均不足以证明总体能力持续提升。"};
  report.trend=trend(report,history);
  if(!report.trend.consistent)report.pass=false;
  return report;
}
async function evaluate({cases,examples=[],lineage=[],base="",parent=base,candidate,infer,inferBatch,history=[],signal=new AbortController().signal}){
  signal.throwIfAborted();
  const rows=validateSuite(cases,examples,lineage),outputs=new Map();
  must((typeof infer==="function")!==(typeof inferBatch==="function"),"需要唯一的原始模型推理函数。");
  for(const id of ids(base,parent,candidate)){
    signal.throwIfAborted();
    const responses=[];
    if(typeof inferBatch==="function"){
      const batch=await inferBatch(id,rows.map(r=>r.question),signal);
      must(array(batch,rows.length));
      responses.push(...batch);
    }else for(const row of rows){
      signal.throwIfAborted();
      responses.push(await infer(id,row.question,signal));
    }
    signal.throwIfAborted();outputs.set(id,responses);
  }
  return score({cases:rows,base,parent,candidate,outputs,history});
}
// Use the same version-scoped equality checks as the training lineage.
// These are private metadata, not anonymous data or a public proof.
function blindKeys(id,cases){
  return cases.flatMap(row=>[row.question,row.answer].map(text=>hash(id+"\0"+key(text))));
}
module.exports={validateSuite,overlap,score,evaluate,trend,key,blindKeys};
