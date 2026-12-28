import type {Design,Request,Step} from "../platform/contract";
import type {Complete} from "../platform/execute";
import type {Catalog} from "../platform/schema";
import {independentViews,trustedStep} from "./delivery";
import {WaitExpired} from "./limits";
import {confirmedCall,type Confirming} from "./commit";
import {route,type TimingPolicy} from "./routes";

const monotonic=()=>performance.now();

// A controlled pause is neither a failed capability nor a completed run.
// No task material is copied into the diagnostic or the feedback journal.
export class DeliveryPause extends Error {
  constructor(readonly remaining:number,readonly partial?:Complete,unconfirmed=false){
    super(unconfirmed?"宿主操作的结果未确认，已停止等待。请先检查操作状态，不会自动重试。":(partial?"已保留可独立核验的部分。":"本次尚未得到可独立交付的结果。")+
      "剩余 "+remaining+" 步，时间不足。可减少输入或拆分任务后重试。");
  }
}

// Exclude ancestors of *every* unfinished branch, not just the next step.
// Reuse the ordinary failure path's view types, permissions and trust checks.
function independent(d:Design,request:Request,catalog:Catalog,remaining:Step[],
  checks:Complete["checks"],outputs:Complete["outputs"]):Complete|undefined{
  let eligible=checks;
  for(const pending of remaining){
    const visible=independentViews(d,request,catalog,pending,checks,outputs);
    if(!visible)return;
    const ids=new Set(visible.checks.map(check=>check.id));
    eligible=eligible.filter(check=>ids.has(check.id));
    if(!eligible.length)return;
  }
  return {verified:true,checks:eligible,outputs:Object.fromEntries(eligible.map(({id})=>[id,outputs[id]]))};
}

// D10, D15-D19. Bound to one foreground run. Never execute a step from here,
// retry a side effect, short-circuit validation, or extend the original budget.
export class ExecutionWindow {
  private began?:number;
  private sent=false;
  private selected:{schedule:"declared"|"branch";compared:number;early:boolean}=
    {schedule:"declared",compared:1,early:false};

  choose(d:Design,req:Request,catalog:Catalog,source:Record<string,string>,hits:ReadonlySet<string>){
    if(!this.policy)return d;
    const {design,...info}=route(d,req,catalog,source,hits,this.policy,()=>this.now()<this.firstBy);
    this.selected=info;
    return design;
  }
  report(){return {schedule:this.selected.schedule,compared:this.selected.compared}}

  // One early delivery at most, while this run still has time for its tail.
  // All currently unfinished branches must be independent of visible results.
  stage(d:Design,request:Request,catalog:Catalog,checks:Complete["checks"],outputs:Complete["outputs"]){
    if(this.sent||!checks.length||checks.length>=d.steps.length||request.allowPartial!==true||
       !request.progressId||request.event!=="run"||request.version!==d.version)return;
    const current=this.now();
    if(current>=this.finishBy)return;
    if(!this.selected.early&&current<this.firstBy){
      // Reconsider at each verified boundary. Waiting until the first
      // deadline has passed makes an on-time stage impossible. Use only
      // this run's working time, never human confirmation or a new budget.
      const elapsed=Math.max(0,current-(this.began??current));
      const predicted=elapsed*(d.steps.length-checks.length)/checks.length;
      if(this.policy?.depth==="reuse"||current+predicted+16<this.firstBy)return;
    }
    const ready=independent(d,request,catalog,d.steps.slice(checks.length),checks,outputs);
    if(!ready)return;
    const copy=structuredClone(ready);
    if(this.now()>=this.finishBy)return;
    this.sent=true;
    return copy;
  }
  private human=0;
  get confirmationMs(){return this.human}
  private now(){return this.clock()-this.human}
  constructor(private readonly firstBy:number,private readonly finishBy:number,
    private readonly clock=monotonic,private readonly policy?:TimingPolicy){}

  // A host is allowed to ignore cancellation. Account for the call once,
  // never treat a late response as new evidence, and never replay it.
  async invoke<T>(parent:AbortSignal,remaining:number,run:(signal:AbortSignal,confirming:Confirming)=>Promise<T>|T){
    let started=false;
    const left=this.finishBy-this.now();
    if(left<=0)throw new DeliveryPause(remaining);
    try{
      const result=await confirmedCall(parent,performance.now()+left,()=>parent.throwIfAborted(),async(token,confirming)=>{
        if(this.now()>=this.finishBy)throw new WaitExpired();
        started=true;
        return run(token,confirming);
      },ms=>{this.human+=ms});
      if(this.now()>this.finishBy)throw new WaitExpired();
      return result;
    }catch(error){
      if(error instanceof WaitExpired)throw new DeliveryPause(remaining,undefined,started);
      throw error;
    }
  }

  before(d:Design,request:Request,catalog:Catalog,step:Step,checks:Complete["checks"],
    outputs:Complete["outputs"],hit:boolean){
    const current=this.now();
    this.began??=current;
    if(hit||request.event!=="run"||request.version!==d.version)return;
    if(current<this.firstBy)return;
    const remaining=d.steps.slice(checks.length);
    if(remaining[0]!==step)return;
    const left=this.finishBy-current;
    if(!checks.length||request.private||request.quiet||!d.steps.every(s=>trustedStep(s,catalog.get(s.op)))){
      // Never start another host invocation past the deadline. An already
      // completed operation may still need local validation of its output.
      if(left<=0&&(catalog.get(step.op)?.capability.permission==="sandbox"||
        !d.steps.slice(0,checks.length).some(s=>catalog.get(s.op)?.capability.permission==="sandbox")))
        throw new DeliveryPause(remaining.length);
      return;
    }
    // A slow outlier must not force retries of a short tail. Only anticipate
    // a miss at the end of the budget, and only for an authorized split.
    const estimate=Math.min(8,(current-this.began)/checks.length/4)*remaining.length;
    if(left>0&&(request.allowPartial!==true||left>=estimate))return;
    const partial=request.allowPartial===true?
      independent(d,request,catalog,remaining,checks,outputs):undefined;
    if(left<=0||partial)throw new DeliveryPause(remaining.length,partial);
  }
}

// D8-D12. The real execution has already passed all its checks. Compare
// advisory proposals only, using the same units as their final rank.
export class ComparisonWindow {
  private costMs?:number;
  constructor(private readonly deadline:number,private readonly scale:number,
    private readonly now=monotonic){}

  // Even a perfect trial must improve upon the actual incumbent. Reserve
  // one millisecond to validate and publish it within the original deadline.
  worthTrying(ceiling:number,incumbent:number,chars:number){
    const cost=Math.max(1+Math.floor(chars/6000),this.costMs??0);
    const left=this.deadline-this.now();
    return Number.isFinite(ceiling)&&left>cost+1&&ceiling-incumbent>cost/(4*this.scale);
  }
  measured(start:number){
    const cost=Math.max(0,this.now()-start);
    this.costMs=this.costMs===undefined?cost:(this.costMs+cost)/2;
  }
}
