import type {Host} from "../access";
import {waitUntil} from "../cycle/limits";
import {assistanceMemory} from "../cycle/memory";
import type {ServiceScheduler} from "../cycle/scheduler";
import {improvement,type Candidate,type ListProof} from "./offers";

type View=Pick<Host,"guard"|"blocked"|"foreground"|"feedback">;
const key="ongoing:create";
const now=()=>performance.now();

// One slot per window, never a replay queue. The scheduler owns only the
// revocable handle below. No closure over the execute call or its host.
export class ListPreparation {
  private pending?:{proof:ListProof;view:View;until:number};
  private expiry?:ReturnType<typeof setTimeout>;
  private verified?:Candidate;
  private queued=false;

  constructor(private readonly scheduler:ServiceScheduler){}

  stage(proof:ListProof,host:Host,deadline:number,automatic:boolean){
    const until=Math.min(deadline,now()+240);
    if(!(until>now()))return;
    const {guard,blocked,foreground,feedback}=host;
    this.pending={proof,view:{guard,blocked,foreground,feedback},until};
    // A manual request may arrive immediately, even when P3 is disabled.
    // Retain no material beyond the original deadline in either case.
    this.expiry=setTimeout(this.stop,Math.max(0,until-now()));
    if(!this.live(until,false))return this.stop();
    if(!automatic||!foreground||proof.text.length>8192||this.scheduler.load()>=0.8)return;
    this.queued=this.scheduler.defer(key,3,this.idle,until,this.discard);
    if(!this.queued)this.discard();
  }

  private live(until:number,idle:boolean){
    try{
      const view=this.pending?.view;
      if(!view||now()>=until)return false;
      view.guard();
      return !view.blocked()&&(view.foreground?view.foreground()===true:!idle)&&now()<until;
    }catch{return false}
  }
  private discard=()=>{
    clearTimeout(this.expiry);
    this.pending=undefined;
    this.queued=false;
  };
  stop=()=>{
    const queued=this.queued;
    this.discard();
    if(queued)this.scheduler.cancel(key);
  };

  // Completion stops proactive work. It does not revoke an immediate
  // explicit request. A detached draft keeps only its original expiry.
  manual(){
    if(!this.queued||!this.pending)return;
    const draft=this.pending;
    this.stop();
    if(draft.until<=now())return;
    this.pending=draft;
    this.expiry=setTimeout(this.stop,draft.until-now());
  }

  private idle=async(signal:AbortSignal,current=()=>!signal.aborted)=>{
    // Current host policy, no learning write and no fresh model invocation.
    // Bound the entire idle unit including an uncooperative settings read.
    const until=Math.min(this.pending?.until??0,now()+22);
    if(!this.live(until,true))return this.discard();
    try{
      const raw=await waitUntil(signal,until,()=>this.pending!.view.feedback(
        {action:"assistSignals",agent:true,service:"create",event:"read"}));
      const profile=assistanceMemory(raw,"create")?.profile;
      if(!profile||profile.paused||!this.live(until,true))return this.discard();
      if(profile.level>0&&!profile.actions.list?.dismissed)this.compute(until,signal,current);
      else this.queued=false;
    }catch{
      // If P1 just interrupted P3, it can claim this still-live draft.
      // A reset, leave or pause has already dropped the authority above.
      if(signal.aborted)this.queued=false;
      else this.discard();
    }
  };

  private compute(until:number,signal?:AbortSignal,current?:()=>boolean){
    const live=()=>!signal?.aborted&&this.live(until,!!signal)&&(!current||current());
    try{
      if(!this.pending||!live())return;
      const result=improvement(this.pending.proof,live);
      if(result&&live())this.verified=result;
    }catch{
      // A partial or failed comparison cannot become a verified option.
    }finally{
      if(signal)this.discard();
      else this.stop();
    }
  }
  take(asked:boolean,automatic:boolean){
    if(this.pending&&(asked||automatic&&this.queued&&this.scheduler.load()<0.25)){
      this.compute(Math.min(this.pending.until,now()+(asked?18:5)));
    }
    return this.verified;
  }
}
