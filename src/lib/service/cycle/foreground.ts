import {waitUntil,WaitExpired} from "./limits";
import {check,type Command} from "../protocol";
import type {Host,ServiceAccess} from "../access";
import type {ServiceScheduler} from "./scheduler";
import {sceneTime} from "./sceneTime";
import {acquire,arrivalTime,type Arrival,type ServiceEvent} from "./ingress";
import {bindTurn} from "./command";

type Canvas=Extract<Command,{action:"canvas"}>;
type Build={
  id:string;template:number;epoch:number;expires:number;timing:ReturnType<typeof sceneTime>;
  timer:ReturnType<typeof setTimeout>;release:()=>void;
};

// The sandbox runs in a different process. Hold P1 from admission through
// verification, with a hard ceiling for a renderer that never replies.
// This receipt neither attests to test results nor grants tool permissions.
export class ForegroundScenes {
  private build?:Build;
  private turn=0;
  private pending?:AbortController;
  private owner?:string;
  private readonly issued=new Set<string>();
  cancelAnswer(id:string){
    if(!id||id!==this.owner||!this.pending||this.pending.signal.aborted)return false;
    this.turn++;
    this.pending.abort(Error("问答已停止。"));
    return true;
  }
  constructor(private readonly scheduler:ServiceScheduler){}

  reset(){
    this.turn++;
    this.pending?.abort(Error("问答已停止。"));
    this.pending=undefined;
    this.owner=undefined;
    this.clear();
  }
  private clear(){
    const job=this.build;
    if(!job)return;
    this.build=undefined;
    clearTimeout(job.timer);
    job.release();
  }
  canvas(req:Canvas,observed:ServiceEvent,access:ServiceAccess,host:Host){
    const active=this.build;
    const live=()=>!access.restricted()&&host.foreground?.()===true;
    if(req.event==="begin"){
      check(live(),"请在当前窗口创建工具。");
      const id=host.id();
      this.clear();
      const expires=observed.entered+30000;
      const release=this.scheduler.enter();
      const timer=setTimeout(()=>{if(this.build?.id===id)this.clear()},Math.max(0,expires-performance.now()));
      this.build={id,template:req.template,epoch:observed.epoch,expires,timer,release,
        timing:sceneTime("canvas",observed,this.scheduler)};
      return {ok:true,operationId:id};
    }
    if(!active||active.id!==req.operationId||active.template!==req.template||active.epoch!==observed.epoch)
      return {ok:false};
    this.clear();
    if(req.event==="cancel")return {ok:true};
    check(live()&&performance.now()<active.expires,"工具验证已失效。");
    return {ok:true,operationId:active.id,serviceTurn:active.timing.report()};
  }

  // Internal adapter only. The trusted host provides a closed operation, not
  // a renderer-selected operation name, tool, provider or authorization.
  async answer(run:(signal:AbortSignal)=>Promise<unknown>,guard:()=>void,epoch:number,restricted:boolean,
    mode:"short"|"conversation"="short",
    receive?:(time:ReturnType<ReturnType<typeof sceneTime>["report"]>,event:ServiceEvent)=>void,id?:string,
    arrival?:Arrival){
    const {entered,at}=arrivalTime(arrival);
    guard();
    if(id!==undefined){
      check(typeof id==="string"&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)&&
        !this.issued.has(id),"本次问答标识已失效。");
      this.issued.add(id);
      if(this.issued.size>128)this.issued.delete(this.issued.values().next().value!);
    }
    const revision=++this.turn;
    this.pending?.abort(Error("问答已停止。"));
    const pending=this.pending=new AbortController();
    this.owner=id;
    const event:ServiceEvent=Object.freeze({family:"ask",scope:"scene",phase:"request",
      at,entered,revision,epoch,restricted});
    const release=acquire(event,this.scheduler);
    try{
      const timing=sceneTime("ask",event,this.scheduler);
      const checkTurn=()=>{guard();check(revision===this.turn,"问答已停止。")};
      checkTurn();
      // Open-ended generation retains its existing host limit. Keep the
      // short-response indicators unchanged for both kinds of operation.
      const until=mode==="conversation"?entered+210_000:timing.finishBy;
      const command=bindTurn(event,checkTurn,()=>waitUntil(pending.signal,until,run));
      const value=await command.invoke().catch(error=>{
        if(error instanceof WaitExpired)throw Error("已达到本次问答时限，已停止等待，未重复发送。");
        throw error;
      });
      checkTurn();
      check(value&&typeof value==="object"&&!Array.isArray(value),"没有可交付的答复。");
      const answer=(value as {response?:unknown}).response;
      check(typeof answer==="string"&&answer.trim()&&!answer.includes("\0"),"没有可交付的答复。");
      // The model host owns its execution deadline. A missed target here
      // cannot justify calling another provider or replaying this prompt.
      const report=timing.report();
      if(!restricted)receive?.(report,event);
      return {...value,serviceTurn:{revision,...report}};
    }finally{
      if(this.pending===pending){this.pending=undefined;this.owner=undefined}
      release?.();
    }
  }
}
