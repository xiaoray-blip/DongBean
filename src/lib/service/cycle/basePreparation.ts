import type {Host,ServiceAccess} from "../access";
import type {ServiceScheduler} from "./scheduler";
import {waitUntil} from "./limits";

// No material, model name, file path or provider is part of this protocol.
// The trusted window owns the sole operation and the prompt to allow it.
export interface BaseHost {
  available():boolean;
  confirm(signal:AbortSignal):Promise<boolean>;
  prepare(signal:AbortSignal):Promise<boolean>;
  ready():boolean;
}

type State="idle"|"confirming"|"queued"|"preparing"|"ready"|"deferred";
const key="prepare:base";
export class BasePreparation {
  private state:State="idle";
  private owner?:AbortController;
  constructor(private readonly scheduler:ServiceScheduler){}

  reset(){
    this.owner?.abort();
    this.owner=undefined;
    this.scheduler.cancel(key);
    this.state="idle";
  }
  async handle(event:"queue"|"status"|"stop",host:Host,access:ServiceAccess){
    const answer=(accepted=false)=>({ok:true,state:this.state,accepted});
    if(event==="stop"){this.reset();return answer()}
    const base=host.base;
    const allowed=()=>!access.restricted()&&host.foreground?.()===true&&base?.available()===true;
    if(!base||!allowed()){
      this.reset();
      return {...answer(),available:false};
    }
    if(this.state==="ready"&&!base.ready())this.reset();
    if(event==="status"||this.state==="ready")return {...answer(),available:true};
    if(this.state!=="idle"&&this.state!=="deferred")return answer();
    const owner=this.owner=new AbortController();
    const valid=()=>this.owner===owner&&!owner.signal.aborted;
    this.state="confirming";
    const confirmed=await waitUntil(owner.signal,performance.now()+120_000,
      signal=>base.confirm(signal)).catch(()=>false);
    access.guard();
    if(!valid())return answer();
    if(confirmed!==true||!allowed()){
      this.reset();
      return answer();
    }
    const defer=()=>{if(valid())this.state="deferred"};
    this.state="queued";
    const accepted=this.scheduler.defer(key,3,async (signal,current=()=>!signal.aborted)=>{
      const token=AbortSignal.any([signal,owner.signal]);
      token.addEventListener("abort",defer,{once:true});
      try{
        access.guard();
        if(!valid()||token.aborted||!allowed()||!current())return;
        this.state="preparing";
        const ok=await base.prepare(token);
        access.guard();
        if(valid()&&!token.aborted&&ok===true&&allowed()&&base.ready()&&current()&&valid())this.state="ready";
      }finally{
        token.removeEventListener("abort",defer);
        if(valid()&&this.state!=="ready")defer();
      }
    },performance.now()+30_000,defer);
    if(!accepted)defer();
    return answer(accepted);
  }
}
