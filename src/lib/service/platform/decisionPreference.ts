import type {Host} from "../access";
import type {Aggregate} from "../cycle/research/filter";
import type {Capability} from "./contract";
import {defaultSignal,type Signal} from "./improve";

export type DecisionPreference="familiar"|"minimize"|"recheck";
type Reading={profile:Signal;preference?:DecisionPreference;continuation?:()=>boolean};
function field(value:unknown,key:string){
  if(!value||typeof value!=="object"||Object.getPrototypeOf(value)!==Object.prototype)return;
  const descriptor=Object.getOwnPropertyDescriptor(value,key);
  return descriptor?.enumerable&&"value" in descriptor?descriptor.value as unknown:undefined;
}

// A platform-memory grant is separate from a research or training grant.
// The trusted host looks up exactly this capability, purpose and pair of
// ports. Never sum behavior by display name, domain, or a shared operation.
export async function decisionPreference(host:Host,cap:Capability,active:()=>boolean,
  checkUse?:(read:()=>Aggregate|undefined)=>(()=>boolean)|undefined):Promise<Reading|undefined>{
  const reply=await host.feedback({action:"platformSignals",agent:true,event:"read",
    domain:cap.domain,capability:cap.id,code:cap.op,input:cap.input,output:cap.output});
  const signal=field(reply,"platform");
  if(!signal)return;
  const paused=field(signal,"paused"),level=field(signal,"level");
  const authorized=field(reply,"enabled")===true&&field(signal,"persistent")===true;
  // A saved pause must still be respected even for a legacy profile.
  const profile:Signal={...defaultSignal(),persistent:authorized&&typeof paused==="boolean",paused:paused===true};
  if(typeof level==="number"&&Number.isInteger(level)&&level>=0&&level<=5)profile.level=level;
  else return {profile};
  if(!authorized||paused!==false)return {profile};
  profile.research=field(signal,"research")===true;
  if(!active())return {profile};
  const actions=field(signal,"actions");
  const row=field(actions,cap.op);
  if(!actions||!row||typeof actions!=="object"||typeof row!=="object"||
    Reflect.ownKeys(actions).length!==1||Reflect.ownKeys(row).length!==4)return {profile};
  const counts=["accepted","dismissed","failed","days"].map(key=>field(row,key));
  if(!counts.every((n):n is number=>typeof n==="number"&&Number.isSafeInteger(n)&&!Object.is(n,-0)&&n>=0&&n<=30))
    return {profile};
  const [accepted,dismissed,failed,days]=counts;
  if(accepted+dismissed+failed!==days||days<2)return {profile};
  const preference:DecisionPreference|undefined=failed*2>days?"recheck":dismissed*2>days?"minimize":
    accepted>=3&&accepted*4>=days*3?"familiar":undefined;
  // No counts are needed for selection or shared with a draft provider.
  const reading:Reading={profile,preference};
  if(checkUse&&profile.research&&accepted===days&&active()){
    const confirmed=checkUse(()=>field(signal,"researchSample") as Aggregate|undefined);
    if(confirmed)reading.continuation=confirmed;
  }
  return reading;
}
