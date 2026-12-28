import type { Host, ServiceAccess } from "./access";
import type { ServiceScheduler } from "./cycle/scheduler";
import { matchesPublic, preparePublic, publicScope, type PreparedPublic, type PublicScope } from "./resourcePlan";
import type {ForecastScope} from "./flowForecast";

const key="resources:public";
const successorKey="resources:successor";
const lifetime=5*60_000;
type Ready={seed:PreparedPublic;until:number};
type Successor=Ready&{scope:ForecastScope};
type Ticket={id:symbol;prior?:Ready;future?:Successor;generation:symbol;predicted?:true};

function permitted(foreground:Host["foreground"],access:Pick<ServiceAccess,"guard"|"restricted">){
  try{
    access.guard();
    return foreground?.()===true&&!access.restricted();
  }catch{return false}
}

// One current projection plus at most one conditional successor. Claim both
// before awaiting a goal, so a superseded request cannot revive either one.
export class ResourcePreparation {
  private current?:symbol;
  private ready?:Ready;
  private future?:Successor;
  private generation=Symbol();
  constructor(private readonly scheduler:ServiceScheduler,private readonly now=()=>performance.now()){}

  withdrawForecast(){
    this.generation=Symbol();
    this.future=undefined;
    this.scheduler.cancel(successorKey);
  }
  reset(){
    this.current=undefined;
    this.ready=undefined;
    this.scheduler.cancel(key);
    this.withdrawForecast();
  }
  begin():Ticket{
    const prior=this.ready,future=this.future;
    this.reset();
    this.current=Symbol();
    return {id:this.current,prior,future,generation:this.generation};
  }
  match(ticket:Ticket,scope:PublicScope,host:Host,access:ServiceAccess,live?:ForecastScope,home=false){
    const {prior,future}=ticket;
    ticket.prior=undefined;
    ticket.future=undefined;
    if(!prior&&!future||!permitted(host.foreground,access)||this.current!==ticket.id)return;
    const path=future?.scope.path,next=path?.following;
    if(future&&path&&next&&live&&ticket.generation===this.generation&&this.now()<future.until&&
       [path.task,next.task].every(task=>future.scope.allowed(task)&&live.allowed(task))){
      if(live.path.stamp===next.stamp&&live.path.task===next.task&&matchesPublic(scope,future.seed)){
        // Home may refresh between finishing the earlier step and opening
        // resources. Keep the guard and original expiry until actual use.
        if(home)this.future=future;
        ticket.predicted=true;
        return future.seed;
      }
      if(path.stamp===live.path.stamp&&matchesPublic(scope,prior?.seed))this.future=future;
    }
    if(!prior||!matchesPublic(scope,prior.seed)||this.now()>=prior.until)return;
    this.ready=prior; // A hit does not renew its original expiry.
    return prior.seed;
  }

  private forecast(id:symbol,generation:symbol,scope:ForecastScope,foreground:Host["foreground"],
    gate:Pick<ServiceAccess,"guard"|"restricted">,until:number){
    const {path,allowed}=scope;
    const next=path.following;
    if(!next||this.future||generation!==this.generation||!allowed(path.task)||!allowed(next.task)||
       this.current!==id||this.now()>=until)return;
    if(!permitted(foreground,gate)||this.current!==id)return;
    this.scheduler.defer(successorKey,3,(signal,current=()=>!signal.aborted)=>{
      // Share the home deadline. Never displace the present need or spend
      // an extra read/permission to infer whether a transition has happened.
      const live=()=>!signal.aborted&&permitted(foreground,gate)&&this.current===id&&this.now()<until&&
        generation===this.generation&&!!this.ready&&this.ready.until>this.now()&&current()&&allowed(path.task)&&allowed(next.task);
      if(!live())return;
      const target=publicScope(next.task),seed=preparePublic(target);
      if(matchesPublic(target,seed)&&live())this.future={scope,seed,until:this.ready!.until};
    },until);
  }

  // Home can resolve an anticipated category. After a cold explicit request
  // the foreground has already paid for classification, so only publish that
  // immutable public subset. Never schedule a second host read or a model.
  stage(ticket:Ticket,scope:PublicScope,host:Host,access:ServiceAccess,until:number,seed?:PreparedPublic,
    forecast?:ForecastScope){
    const {id,generation}=ticket;
    if(this.current!==id||this.now()>=until)return;
    const {kind,topic}=scope;
    const {guard,restricted}=access;
    const foreground=host.foreground;
    const gate={guard,restricted};
    if(!permitted(foreground,gate)||this.current!==id)return;
    // Only enqueue a successor after the current subset has been published.
    // Even at full queue capacity it cannot evict the user's primary task.
    const next=()=>{if(forecast)this.forecast(id,generation,forecast,foreground,gate,until)};
    if(this.ready)return next();
    const target={kind,topic};
    this.scheduler.defer(key,3,(signal,current=()=>!signal.aborted)=>{
      const live=()=>permitted(foreground,gate)&&this.current===id&&this.now()<until&&current();
      if(!live())return;
      const prepared=seed??preparePublic(target);
      if(matchesPublic(target,prepared)&&live()){
        this.ready={seed:prepared,until:this.now()+lifetime};
        next();
      }
    },until);
  }
}
