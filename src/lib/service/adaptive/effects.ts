import type {Host,ServiceAccess} from "../access";
import {waitUntil} from "../cycle/limits";
import type {sceneTime} from "../cycle/sceneTime";
import {resourceMemory} from "../cycle/memory";
import type {Allocator} from "./allocator";
import type {AdaptiveKind,Allocation} from "./assessment";
import type {Burden} from "./boardComparison";
import type {BoardSpec} from "./geometry";

export type DecisionKind="board"|"resources"|"plan";
export type Rating="accepted"|"rejected";
export type Answer=Rating|{rating:"rejected";effort:Burden};
type Resource={session:string;version:number};
type View={kind:DecisionKind;controller:AbortController;signal:AbortSignal;permission?:Promise<boolean>;
  token?:string;resource?:Resource;until?:number;busy?:boolean};
const ignored={ok:true,recorded:false};
const visible=(host:Host,access:ServiceAccess)=>!access.restricted()&&host.foreground?.()===true;
type Timing=Pick<ReturnType<typeof sceneTime>,"load"|"acknowledgementBy">;
const permissionBy=(timing:Timing)=>Math.min(timing.acknowledgementBy(),performance.now()+45);

// A rating describes a delivered decision, never the completion of the user's
// goal. Keep one short-lived, non-transferable opportunity per scene. No host,
// material, proposed program or model identity is retained here.
export class DecisionReceipts {
  private readonly latest=new Map<DecisionKind,View>();
  constructor(private readonly allocator:Allocator){}

  reset(){
    for(const view of this.latest.values())view.controller.abort();
    this.latest.clear();
  }

  revoke(kind:AdaptiveKind,token?:string){
    if(!token||kind!=="resources"&&kind!=="board"&&kind!=="plan")return;
    const view=this.latest.get(kind);
    if(view?.token!==token)return;
    view.controller.abort();
    this.latest.delete(kind);
  }

  begin(kind:DecisionKind,owner:AbortSignal){
    this.latest.get(kind)?.controller.abort();
    const controller=new AbortController();
    const view:View={kind,controller,signal:AbortSignal.any([owner,controller.signal])};
    this.latest.set(kind,view);
    return view;
  }

  boardGate(view:View,preset:BoardSpec["preset"],timing:Timing,host:Host,access:ServiceAccess){
    const board=this.allocator.board;
    const live=()=>this.latest.get("board")===view&&!view.signal.aborted&&visible(host,access);
    if(!host.rateDecision||!live()){board.reset();return}
    if(!board.begin(preset,timing.load))return;
    // Move the existing permission read into discovery only for an actual
    // pending recovery. Never add a wait to the execution path.
    let allowed=false;
    view.permission=access.suggestions({signal:view.signal,until:permissionBy(timing)})
      .then(memory=>allowed=memory.enabled&&live()).catch(()=>false);
    return ()=>allowed&&live();
  }

  // The capability report keeps the original allocation, without this id.
  // A receipt is offered only alongside the actual, still current delivery.
  async offer(view:View,allocation:Allocation,host:Host,access:ServiceAccess,timing:Timing,resource?:Resource){
    const {kind,signal}=view;
    if(!allocation.candidateId||allocation.mode==="tool"||allocation.source==="cloud"||
      !host.rateDecision||!visible(host,access)||signal.aborted)return allocation;
    // READY may have shortened the delivery window since board discovery.
    // Reuse a pending read, but do not wait past the current acknowledgement budget.
    const until=permissionBy(timing);
    const allowed=kind==="resources"?!!resource&&Number.isSafeInteger(resource.version):
      view.permission?await waitUntil(signal,until,()=>view.permission!).catch(()=>false):
      (await access.suggestions({signal,until})).enabled;
    access.guard();
    if(kind==="board"&&!allowed&&this.latest.get(kind)===view)this.allocator.board.reset();
    if(!allowed||signal.aborted||!visible(host,access)||this.latest.get(kind)!==view||performance.now()>=until)return allocation;
    const token=crypto.randomUUID();
    const ttl=this.allocator.issued(kind,token,allocation);
    if(!ttl||ttl<=0)return allocation;
    view.token=token;
    view.resource=resource;
    view.until=performance.now()+ttl;
    return {...allocation,feedbackId:token};
  }

  async rate(kind:DecisionKind,token:string,host:Host,access:ServiceAccess,holds:(session:string)=>boolean){
    const view=this.latest.get(kind);
    if(!view||view.token!==token||!view.until||view.busy||!host.rateDecision)return ignored;
    const {resource,signal,until}=view;
    const live=()=>{
      access.guard();
      return !signal.aborted&&view.token===token&&this.latest.get(kind)===view&&visible(host,access)&&
        performance.now()<until&&(kind!=="resources"||!!resource&&holds(resource.session));
    };
    const valid=async()=>{
      if(!live())return false;
      const by=Math.min(until,performance.now()+55);
      if(resource){
        const state=await waitUntil(signal,by,async()=>resourceMemory(await host.feedback({action:"resourceSignals"})))
          .catch(()=>undefined);
        if(state?.version!==resource.version)return false;
      }else if(!(await access.suggestions({signal,until:by})).enabled){
        if(kind==="board"&&this.latest.get(kind)===view)this.allocator.board.reset();
        return false;
      }
      return live()&&await this.allocator.currentDecision(kind,token,host,signal,until)&&live();
    };
    view.busy=true;
    try{
      if(!await valid()||!live())return ignored;
      // Only the trusted main window may supply a choice. Time spent in the
      // native dialog grants neither model time nor permission for inference.
      const compare=kind==="board"&&this.allocator.boardComparable(token);
      const result=await waitUntil(signal,Math.min(until,performance.now()+120000),
        owner=>host.rateDecision!(kind,owner,compare)).catch(()=>undefined);
      if(!live())return ignored;
      const rating=typeof result==="object"?result?.rating:result;
      const effort=typeof result==="object"?result?.effort:undefined;
      if(typeof result==="object"&&(!compare||rating!=="rejected"||effort!=="easier"&&effort!=="harder"))return ignored;
      if(rating!=="accepted"&&rating!=="rejected")return {...ignored,cancelled:true};
      if(!await valid()||!live())return ignored;
      if(effort&&!this.allocator.boardComparable(token))return ignored;
      if(!this.allocator.outcome(kind,token,rating==="accepted"?"keep":"failed",until,effort))return ignored;
      delete view.token;
      return {ok:true,recorded:true,rating};
    }finally{view.busy=false}
  }
}
