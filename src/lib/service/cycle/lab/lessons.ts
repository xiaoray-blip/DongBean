import type {Evaluation} from "../../platform/contract";
import {classify,type Aggregate,type CheckResult,type Goal} from "../research/filter";
import {takeCorrection} from "../research/decisionEvidence";
import {takeReview} from "../research/trainingReview";
import {takeSystemView} from "../library";
import {areas,type Area,type Score} from "./trials";
import {takeObservation,type Attribution} from "./observation";
import {compareChecks,type Comparison} from "./paired";

// Produced by the service after user consent. This record is never an IPC
// input. The current aggregate must independently support the chosen question.
export type StudyContext={
  sample:Aggregate;version:number;goalVersion:number;origin:Evaluation["origin"];
  execution:Evaluation["execution"];expectedViews:number;deliveredViews:number;
  elapsedMs:number;firstMs:number;finishMs:number;available:number;load:number;
  firstResultMs?:number;firstWithinBudget?:boolean;finishWithinBudget?:boolean;
  competition?:"rejected"|"opportunity";
};
type Verdict="passed"|"declined"|"no-gain"|"blocked"|"retry"|"isolated";
export type Finding={engine:Area;round:1|2;verdict:Verdict;dev?:Score;test?:Score;ms:number};
type Lesson="verified-method"|"verification-gap"|"no-gain";
export type Factor=Lesson|Attribution|"coverage"|"many-views"|"large-catalog"|"first-response"|"over-budget"|"limited-tools"|
  "pressure"|"revision"|"reuse"|"rejected"|"opportunity"|"live-match"|"live-failure"|"column-binding"|
  "adapter-gain"|"adapter-regression"|"prepared-route"|"admitted-method";

const fields=["sample","version","goalVersion","origin","execution","expectedViews","deliveredViews",
  "elapsedMs","firstMs","finishMs","available","load"] as const;
const integer=(n:number,low:number,high=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=low&&n<=high;

// Reject extra properties and accessors before reading even a single value.
// Every input is reduced to fixed labels before reaching the priority policy.
function record(value:unknown,required:readonly string[],optional:readonly string[]=[]){
  if(!value||typeof value!=="object"||Object.getPrototypeOf(value)!==Object.prototype)return false;
  const keys=Reflect.ownKeys(value);
  return required.every(k=>keys.includes(k))&&keys.every(k=>{
    if(typeof k!=="string"||![...required,...optional].includes(k))return false;
    const descriptor=Object.getOwnPropertyDescriptor(value,k);
    return descriptor?.enumerable&&"value" in descriptor;
  });
}
const timing=["firstResultMs","firstWithinBudget","finishWithinBudget"] as const;
function service(c:StudyContext,goal:Goal){
  if(!record(c,fields,["competition",...timing])||classify(c.sample)?.goal!==goal||
    !integer(c.version,1)||!integer(c.goalVersion,1,c.version)||
    !["design","load","inspect","revise","next","undo"].includes(c.origin)||
    !integer(c.expectedViews,1,12)||!integer(c.deliveredViews,0,c.expectedViews)||
    !["verified","partial","failed"].includes(c.execution)||
    (c.execution==="verified"&&c.deliveredViews!==c.expectedViews)||
    (c.execution==="failed"&&c.deliveredViews!==0)||(c.execution==="partial"&&!c.deliveredViews)||
    !integer(c.elapsedMs,0)||!integer(c.firstMs,1,600)||!integer(c.finishMs,c.firstMs+1,9100)||
    !integer(c.available,0,4096)||!Number.isFinite(c.load)||c.load<0||c.load>1||
    (c.competition!==undefined&&c.competition!=="rejected"&&c.competition!=="opportunity"))return;
  // A displayed, rounded duration may equal a target on either side of
  // the deadline. Accept the original comparison only if consistent.
  if(timing.some(key=>Object.hasOwn(c,key))){
    const first=c.firstResultMs;
    const agrees=(within:unknown,elapsed:number,limit:number)=>typeof within==="boolean"&&
      (within?elapsed<=limit:elapsed>=limit);
    if(first===undefined||!integer(first,0,c.elapsedMs)||
       !agrees(c.firstWithinBudget,first,c.firstMs)||!agrees(c.finishWithinBudget,c.elapsedMs,c.finishMs))return;
  }
  const factors:Factor[]=[];
  if(c.execution!=="verified"||c.deliveredViews<c.expectedViews)factors.push("coverage");
  else if(c.deliveredViews>=3)factors.push("many-views");
  if(c.finishWithinBudget===false||c.elapsedMs>c.finishMs)factors.push("over-budget");
  else if(c.firstWithinBudget===false||(c.firstResultMs??c.elapsedMs)>c.firstMs)factors.push("first-response");
  if(c.load>=0.55)factors.push("pressure");
  if(c.available<4)factors.push("limited-tools");
  else if(c.available>=40)factors.push("large-catalog");
  if(c.origin==="revise"||c.origin==="undo")factors.push("revision");
  if(c.origin==="load"||c.origin==="next")factors.push("reuse");
  if(c.competition)factors.push(c.competition);
  const system=takeSystemView(c);
  if(system?.route)factors.push("prepared-route");
  if(system?.method)factors.push("admitted-method");
  if(takeCorrection(c))factors.push("column-binding");
  const review=takeReview(c);
  if(review)factors.push(review==="gain"?"adapter-gain":"adapter-regression");
  return factors;
}

function score(s?:Score):s is Score{
  return !!s&&record(s,["total","before","after"])&&integer(s.total,1,1_000_000)&&
    integer(s.before,0,s.total)&&integer(s.after,0,s.total);
}
const improves=(s:Score)=>(s.after-s.before)/s.total>=0.05;

// No example, score, trained weight or executable crosses into the next
// search. A denied training request or an unavailable trial is not a failure.
function lesson(f:Finding):Lesson|undefined{
  if(!record(f,["engine","verdict","round","ms"],["dev","test"])||
    !areas.includes(f.engine)||f.engine==="RE1"||!integer(f.round,1,2)||!integer(f.ms,0,32)||
    !score(f.dev)||f.test!==undefined&&!score(f.test))return;
  if(f.verdict==="passed"&&improves(f.dev)&&f.test&&improves(f.test))return "verified-method";
  if(f.verdict==="declined"&&improves(f.dev))return "verification-gap";
  if(f.verdict==="no-gain"&&!improves(f.dev)&&!f.test)return "no-gain";
}

// A successful method suggests a complementary test, e.g. a generated tool
// can be followed by a workflow study. No method is installed by these links.
const complement:Partial<Record<Area,Area>>={
  RE2:"RE9",RE3:"RE4",RE4:"RE8",RE5:"RE3",RE6:"RE5",RE7:"RE8",RE8:"RE7",RE9:"RE2"
};

export class Lessons{
  private scope?:{version:number;goalVersion:number;goal:Goal;day:string;key:number};
  private readonly methods=new Map<Area,Lesson>();
  private readonly serving=new Map<Area,CheckResult["result"]>();
  private explore=false;
  private pending?:Comparison;
  private paired=false;

  clear(){
    this.scope=undefined;this.methods.clear();this.serving.clear();
    this.explore=false;this.pending=undefined;this.paired=false;
  }

  // A failed check dominates any earlier match in this version. Repeated
  // probes do not add votes. No automatic retry against held-out inputs.
  review({engine,result}:CheckResult){
    if(this.scope&&this.serving.get(engine)!=="failed")this.serving.set(engine,result);
    if(engine==="RE3"&&result==="failed")this.paired=false;
  }

  plan(goal:Goal,context:StudyContext,order:readonly Area[],day:string){
    const factors=service(context,goal);
    if(!factors){this.clear();return}
    const data=classify(context.sample);
    if(!data||data.goal!==goal){this.clear();return}
    const s=this.scope;
    if(!s||s.day!==day||s.goal!==goal||s.version!==context.version||s.goalVersion!==context.goalVersion||s.key!==data.key){
      this.clear();
      this.scope={version:context.version,goalVersion:context.goalVersion,goal,day,key:data.key};
    }
    const observation=takeObservation(context);
    this.pending=undefined;
    this.explore=false;
    if(observation){
      factors.push(...observation.causes);
      if(observation.eligible&&this.serving.get("RE3")!=="failed"){
        this.explore=!this.paired;
        factors.push(this.paired?"combined-check":"list-comparison");
      }
    }
    const priority=new Map<Area,number>();
    const lift=(area:Area,weight:number)=>{
      if(goal==="intent"&&area==="RE4")return;
      priority.set(area,(priority.get(area)??0)+weight);
    };
    for(const factor of factors){
      switch(factor){
        // A proven delivery gap outranks the mere presence of many views.
        case "partial-retry":lift("RE6",25);lift("RE8",6);break;
        case "failed-retry":lift("RE9",24);break;
        case "requested-change":lift("RE7",10);break;
        case "higher-effort":lift("RE8",18);break;
        // A manual wait is not a cost-model failure. Equal or lower
        // reported effort does not establish a new efficiency problem.
        case "approval-delay":case "same-effort":case "lower-effort":break;
        case "list-comparison":lift("RE5",10);lift("RE9",11);break;
        case "combined-check":lift("RE3",21);break;
        case "coverage":lift("RE3",18);lift("RE6",8);break;
        case "many-views":lift("RE8",13);break;
        case "large-catalog":lift("RE9",11);break;
        case "over-budget":lift("RE2",15);lift("RE5",10);break;
        case "first-response":lift("RE5",11);break;
        case "pressure":lift("RE2",12);break;
        case "limited-tools":lift("RE3",12);break;
        case "revision":lift("RE7",10);break;
        case "reuse":lift("RE4",9);break;
        case "rejected":lift("RE9",16);break;
        case "opportunity":lift("RE6",13);break;
        // Check whether the prepared alternative can work with another
        // component. When methods are already available, check the policy
        // choosing between them before expanding this local library.
        case "prepared-route":lift("RE4",9);lift("RE5",3);break;
        case "admitted-method":lift("RE9",10);lift("RE7",4);break;
        case "column-binding":lift("RE6",22);lift("RE9",6);break;
        // Compare the cost of the inference path or tighten verification.
        // Neither direction can schedule a model update.
        case "adapter-gain":lift("RE2",20);break;
        case "adapter-regression":lift("RE9",20);break;
      }
    }
    for(const [engine,result] of this.methods){
      // A failed real check invalidates the earlier fixture benefit and
      // must not continue promoting that method's complementary study.
      if(this.serving.get(engine)==="failed")continue;
      if(!factors.includes(result))factors.push(result);
      if(result==="verified-method"){
        lift(engine,-3);
        const related=complement[engine];
        if(related)lift(related,5);
      }else if(result==="verification-gap"){
        lift("RE9",12);
        lift(engine,-6);
      }else{
        lift("RE6",10);
        lift(engine,-4);
      }
    }
    for(const [engine,result] of this.serving){
      const factor=result==="failed"?"live-failure":"live-match";
      if(!factors.includes(factor))factors.push(factor);
      if(result==="failed"){
        lift(engine,-8);
        lift("RE9",16);
      }else{
        const related=complement[engine];
        if(related)lift(related,4);
      }
    }
    // A stable tie preserves the authorized question's original order.
    const rank=(engine:Area)=>(priority.get(engine)??0)-order.indexOf(engine);
    return {priority:[...order].sort((a,b)=>rank(b)-rank(a)),factors};
  }

  // Only a finished round can replace prior knowledge. Keep one validated
  // outcome per method. Repeated reports cannot multiply their effect.
  settle(findings:readonly Finding[],comparison?:Comparison){
    if(!this.scope)return;
    this.methods.clear();
    this.serving.clear();
    for(const f of findings){
      const result=lesson(f);
      if(result)this.methods.set(f.engine,result);
    }
    this.paired=(this.paired||!!comparison&&comparison===this.pending)&&
      this.methods.get("RE5")==="verified-method"&&this.methods.get("RE9")==="verified-method";
    this.pending=undefined;
    this.explore=false;
  }

  compare(reuse:unknown,order:unknown,live:()=>boolean){
    if(!this.scope||!this.explore)return;
    this.explore=false;
    const scope=this.scope;
    const result=compareChecks(reuse,order,live);
    if(result&&live()&&this.scope===scope)return this.pending=result;
  }
}
