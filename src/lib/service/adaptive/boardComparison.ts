import type {Measurement,Program,PublicRecipe} from "./assessment";
import {interval} from "./competition";
import {standard,type BoardSpec} from "./geometry";
import type {Candidate} from "./proposal";
import {deliveryValue,refused,signature} from "./selection";

type Preset=BoardSpec["preset"];
export type BoardClock={ready:boolean;elapsedMs:number;firstMs:number;finishMs:number};
type Evidence={preset:Preset;load:number;authority:symbol;exam:Measurement;program:Program;compiler:symbol;
  conditions:string;until:number;expires:number;budget:number;baseline:number;
  parts:number;quality:number;elapsedMs:number;firstMs:number;finishMs:number};
export type Burden="easier"|"harder";
type Check={expected:number;delivered:number;qualityGain:number;firstMs:number;finishMs:number};
export type BoardResult={previous:Check;current:Check;effort?:Burden;
  extraWaitMs:number;changePenalty:number;selection:"history"|"tool"};
const live=(e:Evidence)=>performance.now()<e.until&&Date.now()<e.expires;
const compilers=new WeakMap<NonNullable<PublicRecipe["compile"]>,symbol>();
const summary=(e:Evidence):Check=>({expected:e.parts,delivered:e.parts,
  qualityGain:e.quality-e.baseline,firstMs:e.elapsedMs,finishMs:e.elapsedMs});

// Only consecutive versions of one fixed, public composition. An observed
// preview is a single atomic result, with no partial result or user editing
// in its service interval. No scene, model identity or account is stored.
export class BoardComparison{
  // A random id already issued for this program can still withdraw it
  // while it occupies the single rollback slot. It never authorizes a vote.
  private readonly ids=new WeakMap<Program,string>();
  identify(slot:Candidate){
    if(slot.stable&&slot.candidateId)this.ids.set(slot.stable.program,slot.candidateId);
  }
  identifies(program:Program,id:string){return this.ids.get(program)===id}
  private previous?:Evidence;
  private offered?:Evidence;
  private recovery?:{prior:Evidence;result:BoardResult};
  private requested=false;

  reset(){this.previous=undefined;this.offered=undefined;this.recovery=undefined;this.requested=false}
  begin(preset:Preset,load:number){
    this.offered=undefined;
    const known=this.recovery?.prior??this.previous;
    if(this.requested||known&&(!live(known)||preset!==known.preset||load!==known.load))this.reset();
    this.requested=!!this.recovery;
    return !!this.recovery;
  }

  delivered(preset:Preset,load:number,parts:number,clock:BoardClock,slot:Candidate,
    authority:symbol,exam:Measurement,expires:number,budget:number){
    const cycle=slot.cycle,choice=slot.stable;
    const ready=slot.ready?.find(r=>r.exam===exam&&r.origin==="P4");
    if(!cycle||!choice||!ready||cycle.exam!==exam||cycle.losses||slot.rollback||slot.refresh||
      !Number.isFinite(load)||load<0||load>1||!clock.ready||clock.elapsedMs<0||
      !Number.isSafeInteger(clock.elapsedMs)||!Number.isSafeInteger(budget))return;
    const verified=standard(choice.sample,preset),tool=standard(choice.tool,preset);
    if(!verified||!tool||verified.expected!==parts||tool.expected!==parts)return;
    const now=Date.now();
    const compiler=compilers.get(ready.compiler)??Symbol();
    compilers.set(ready.compiler,compiler);
    this.offered={preset,load,authority,exam,compiler,program:choice.program,conditions:cycle.conditions,
      expires:Math.min(now+interval,expires),until:performance.now()+Math.min(interval,expires-now),
      budget,baseline:tool.quality,parts,quality:verified.quality,
      elapsedMs:clock.elapsedMs,firstMs:clock.firstMs,finishMs:clock.finishMs};
  }

  comparable(slot:Candidate){
    const a=this.previous,b=this.offered;
    if(!a||!b||!live(a)||!live(b)||a.authority!==b.authority||a.exam!==b.exam||
      a.program===b.program||a.compiler!==b.compiler||a.preset!==b.preset||a.load!==b.load||a.parts!==b.parts||
      a.conditions!==b.conditions||a.budget!==b.budget||a.baseline!==b.baseline||
      a.firstMs!==b.firstMs||a.finishMs!==b.finishMs||slot.stable?.program!==b.program||
      slot.history?.program!==a.program||slot.cycle?.exam!==b.exam||
      slot.degraded?.has(signature(a.program))||refused(a.program,slot.rejected))return false;
    return true;
  }

  answer(slot:Candidate,accepted:boolean,regressing:boolean,effort?:Burden){
    const a=this.previous,b=this.offered,prior=slot.history;
    const matched=this.comparable(slot);
    this.reset();
    if(accepted){
      if(b&&live(b)&&slot.stable?.program===b.program)this.previous=b;
      return;
    }
    // The current version has already lost under the original X24 rule.
    // Decide only whether its previously approved predecessor still earns
    // restoration over the verified tool. This cannot trigger a regression.
    if(!regressing||!matched||!a||!b||!prior||
      prior.evidence.votes.accepted<=prior.evidence.votes.rejected)return;
    const extraWaitMs=Math.max(0,a.elapsedMs-b.elapsedMs);
    const score=deliveryValue(prior,a.quality,a.baseline,a.parts,extraWaitMs,effort==="easier");
    const selection=score&&Number.isFinite(score.rank)&&score.rank>0?"history":"tool";
    const result:BoardResult={previous:summary(a),current:summary(b),...(effort?{effort}:{}),
      extraWaitMs,changePenalty:score?.value.changePenalty??0,selection};
    this.recovery={prior:a,result};
  }

  // One new request only, before a fresh execution. Rechecking permission,
  // identity, rejection, tool revision and physical eligibility is mandatory.
  take(slot:Candidate,authority:symbol|undefined,exam:Measurement,conditions:string,budget:number,
    compile:PublicRecipe["compile"]){
    const pending=this.recovery;
    this.recovery=undefined;
    if(!pending||!this.requested||!compile)return;
    this.requested=false;
    const {prior:a,result}=pending;
    if(!slot.rollback||slot.stable?.program!==a.program||!live(a)||a.authority!==authority||
      a.exam!==exam||a.conditions!==conditions||a.budget!==budget||a.compiler!==compilers.get(compile)||
      slot.degraded?.has(signature(a.program))||refused(a.program,slot.rejected))return;
    return result;
  }
}
