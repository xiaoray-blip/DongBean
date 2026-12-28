import type {Measurement,Program,Stage} from "./assessment";
import {compareCached,refused,retain,signature,type Checks,type Choice} from "./selection";

export const supported="list-pass-1";
export type Policy={packAt:number;completion:number;cadence:number};
export const control:Readonly<Policy>=Object.freeze({packAt:0,completion:0,cadence:3});

// Never suppress a due review, a signal of change or confirmation of a win.
export function due(uses:number,quiet:number,deadline:number,now:number,cadence=3){
  return now>=deadline||uses>=(quiet>=2?cadence:3);
}

// The admitted shortcut can only *avoid* a local retry. Require the exact
// fused/in-place implementation, a partial model proposal, both permitted
// stages and a new independent check against the same tool and constraints.
export function complete(mode:number,checks:Checks,winner:Choice,enabled:Stage[],test:Measurement,
  preferReuse:boolean,rejected:ReadonlySet<string>,degraded?:ReadonlySet<string>){
  const set=checks.capability;
  if((mode!==1&&mode!==2)||set?.revision!==supported||winner.native||winner.evidence.source!=="local"||
    enabled.length!==2||test.prepare!==2||test.finish!==2)return;
  const stage=winner.program.prepare===undefined?"prepare":"finish";
  if(winner.program[stage]!==undefined||mode===1&&stage==="prepare")return;
  const step=set.steps.find(x=>x.stage===stage);
  if(!step)return;
  const program:Program={...winner.program,[stage]:step.value};
  const key=signature(program);
  if(key!==signature({prepare:[["trim","compact","unique"]],finish:["sort","number"]})||
    degraded?.has(key)||refused(program,rejected))return;
  const candidate:Choice={...winner,program,native:{stage,revision:set.revision},alternatives:undefined,
    evidence:{...winner.evidence,votes:{accepted:0,rejected:0}}};
  const best=compareCached(checks,[candidate],enabled,rejected,preferReuse,test);
  if(!best||best.sample.quality!==100||best.sample.work>=winner.sample.work)return;
  return retain(best,[winner,...(winner.alternatives??[])]);
}
