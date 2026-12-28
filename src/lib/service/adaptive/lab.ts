import {measure,type Axis,type Metric,type Suite} from "./labBench";
import {control,supported,type Policy} from "./labRoutes";
import {verify} from "./labVerify";

type Trial={value:number;measurement:Metric;status:"regression"|"plateau"|"improved"};
type RecordOfRun={axis:Axis;baseline:Metric;trials:Trial[];control?:ReturnType<typeof verify>;
  status:"admitted"|"rejected"|"plateau"};
export type LabReport={revision:string;policy:Policy;results:RecordOfRun[];packedDisabled?:boolean};

function development():Suite{
  return {
    lines:[[" a","a ","b"],["a10","a2","b\tb"],["清  单"," 清 单 ","清　单",""],[" x "]],
    masks:[3,5,7,15,23,31],
    requests:[{prepare:[["trim","compact","unique"]]},{finish:["sort","number"]},
      {prepare:[["trim"],["compact"],["unique"]]},{prepare:[["trim","compact","unique"]],finish:["sort","number"]}],
    traces:[Array(30).fill(0),Array.from({length:35},(_,i)=>i===19?1:0)]
  };
}

// One bounded run per session and capability revision. The only argument
// is a cancellation token. No host, recipe, model answer or user evidence.
export async function studySynthetic(signal:AbortSignal):Promise<LabReport|undefined>{
  const policy:Policy={...control},results:RecordOfRun[]=[];
  const options:Record<Axis,number[]>={packAt:[16,4,1],completion:[1,2],cadence:[4,8,6]};
  for(const axis of ["packAt","completion","cadence"] as const){
    if(signal.aborted)return;
    const baseline=measure(axis,control[axis],development());
    let minimum=baseline.cost,best=control[axis];
    const trials:Trial[]=[];
    for(const value of options[axis]){
      const measurement=measure(axis,value,development());
      const status=measurement.failures?"regression":measurement.cost>=minimum?"plateau":"improved";
      trials.push({value,measurement,status});
      if(status==="improved"){minimum=measurement.cost;best=value}
      if(!minimum)break;
    }
    // Yield between questions. The owning P4 job and its timeout remain live.
    await new Promise<void>(resume=>setTimeout(resume,0));
    if(signal.aborted)return;
    const gate=best!==control[axis]?verify(axis,best):undefined;
    if(gate?.admitted)policy[axis]=best;
    results.push({axis,baseline,trials,control:gate,status:gate?.admitted?"admitted":gate?"rejected":"plateau"});
  }
  return {revision:supported,policy,results};
}
