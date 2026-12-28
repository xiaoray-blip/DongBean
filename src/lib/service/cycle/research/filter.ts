// platformMemory settles at most one outcome per day and port over 30 days.
// Snapshots can overlap. Never sum them, or infer a user's preference from a
// single day. Only a direction of inquiry passes to the experiment.
export type Aggregate={accepted:number;dismissed:number;failed:number;days:number};
export type Goal="intent"|"exact"|"continuity";
const fields=["accepted","dismissed","failed","days"] as const;

export function qualifyData(authorized:boolean,input:Aggregate){
  if(authorized!==true)return;
  if(!input||typeof input!=="object"||Object.getPrototypeOf(input)!==Object.prototype||
    Reflect.ownKeys(input).length!==fields.length)return;
  const counts:number[]=[];
  for(const key of fields){
    const descriptor=Object.getOwnPropertyDescriptor(input,key);
    if(!descriptor?.enumerable||!("value" in descriptor))return;
    const n=descriptor.value;
    if(!Number.isSafeInteger(n)||Object.is(n,-0)||n<0||n>30)return;
    counts.push(n);
  }
  const [accepted,dismissed,failed,days]=counts;
  if(days<2||accepted+dismissed+failed!==days)return;
  // Dismissals suggest testing the explicit next step, failures the input
  // contract, repeated successes a same-domain continuation. Ties abstain.
  const goal:Goal|undefined=failed*2>days?"exact":dismissed*2>days?"intent":
    accepted*2>days?"continuity":undefined;
  if(!goal)return;
  const priority=(goal==="exact"?2:goal==="intent"?1:0)*31+days;
  // B8. An order-changing tool requires at least three concordant days.
  // This is a decision rule, not a statistical confidence interval.
  const support=Math.max(accepted,dismissed,failed);
  const strength=support>=3&&4*support>=3*days?"repeated":"limited";
  return Object.freeze({key:(accepted*31+dismissed)*31+failed,goal,priority,strength});
}

// Existing callers already enforce authorization before accessing the journal.
export function classify(input:Aggregate){return qualifyData(true,input)}

// Q7 / TECH → B0. An operator declining a suggestion, a missing input or
// an exhausted budget is never a failed verification. No free text or
// inference labels can enter this channel, even from the trusted consumer.
export type CheckResult={engine:"RE2"|"RE3"|"RE4"|"RE6"|"RE7";version:number;result:"matched"|"failed"};
export function qualifyCheck(authorized:boolean,raw:unknown):CheckResult|undefined{
  if(authorized!==true||!raw||typeof raw!=="object"||Object.getPrototypeOf(raw)!==Object.prototype||
    Reflect.ownKeys(raw).length!==3)return;
  const value=(key:string)=>{
    const field=Object.getOwnPropertyDescriptor(raw,key);
    return field?.enumerable&&"value" in field?field.value:undefined;
  };
  const engine=value("engine"),version=value("version"),result=value("result");
  if(!["RE2","RE3","RE4","RE6","RE7"].includes(engine)||!Number.isSafeInteger(version)||version<1||
    ((engine==="RE4"||engine==="RE7")&&result!=="failed")||
    (result!=="matched"&&result!=="failed"))return;
  return {engine,version,result};
}

// Each host creates its own temporary index for just one approved batch.
// Only ordinal equality classes reach the shared screening rules.
export function trainingLabels(){
  const labels=new Map<string,number>();
  return (value:string)=>{
    const normalized=value.normalize("NFKC").toLowerCase().replaceAll("ß","ss").replaceAll("ς","σ")
      .replace(/[\s\p{C}\p{P}]/gu,"");
    if(!normalized)return 0;
    if(!labels.has(normalized))labels.set(normalized,labels.size+1);
    return labels.get(normalized)!;
  };
}

// DATA → RE1. Never convert a journal aggregate or the synthetic classifier
// grant to model examples. The host assigns fresh integers to equal strings
// within this batch. No text, stable identifiers or vault keys cross over.
type TrainingRow={role:"learn"|"anchor";question:number;answer:number;allowed:boolean;manualOnly:boolean};
export function qualifyTrainingBatch(route:"train"|"trainNext"|"learningPolicy",authorized:boolean,
  expected:number,describe:()=>TrainingRow[]){
  if(authorized!==true||(route!=="train"&&route!=="trainNext"&&route!=="learningPolicy")||
     !Number.isSafeInteger(expected)||expected<6||expected>24)return;
  const rows=describe();
  if(!Array.isArray(rows)||Object.getPrototypeOf(rows)!==Array.prototype||
     rows.length<expected+2||rows.length>expected+24||Reflect.ownKeys(rows).length!==rows.length+1)return;
  const questions=new Set<number>(),learned=new Set<number>(),anchors=new Set<number>();
  const learn:number[]=[],review:number[]=[];
  const fields=["role","question","answer","allowed","manualOnly"];
  for(let i=0;i<rows.length;i++){
    const row:TrainingRow=Object.getOwnPropertyDescriptor(rows,i)?.value;
    if(!row||typeof row!=="object"||Object.getPrototypeOf(row)!==Object.prototype||
       Reflect.ownKeys(row).length!==fields.length||fields.some(key=>{
         const field=Object.getOwnPropertyDescriptor(row,key);
         return !field?.enumerable||!("value" in field);
       }))return;
    const {role,question,answer,allowed,manualOnly}=row;
    if(allowed!==true||typeof manualOnly!=="boolean"||manualOnly&&route!=="trainNext"||
       ![question,answer].every(n=>Number.isSafeInteger(n)&&n>0&&n<=2*rows.length)||
       questions.has(question))return;
    questions.add(question);
    if(role==="learn"){
      if(learned.has(answer)||anchors.has(answer))return;
      learned.add(answer);learn.push(i);
    }else if(role==="anchor"){
      if(learned.has(answer))return;
      anchors.add(answer);review.push(i);
    }else return;
  }
  if(learn.length!==expected||review.length<2||review.length>24)return;
  return Object.freeze({learn:Object.freeze(learn),review:Object.freeze(review)});
}

export class Evidence {
  private readonly seen=new Set<number>();
  private readonly pending=new Map<Goal,number>();
  get size(){return this.seen.size}

  add(input:Aggregate){
    if(this.size>=32)return;
    const sample=classify(input);
    if(!sample||this.seen.has(sample.key))return;
    const {key,goal,priority}=sample;
    this.seen.add(key);
    this.pending.set(goal,Math.max(priority,this.pending.get(goal)??0));
  }

  goals(){return [...this.pending].sort((a,b)=>b[1]-a[1]).map(([goal])=>goal)}
  settle(goal:Goal){this.pending.delete(goal)}
}
