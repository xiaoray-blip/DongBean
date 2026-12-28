import type {Projection} from "./admission";
import type {CheckResult} from "./filter";

// Internal comparisons use only closed, already projected method data.
// No per-call results, reasons, scores, user input or revision numbers.
// The key must be invariant under issuance of a fresh release number.
function identity(method:Projection){
  switch(method.engine){
    case "RE2":return "2:"+method.nodes.join(",");
    case "RE3":return "3:"+method.steps.join(",");
    case "RE4":return "4:"+method.steps.join(",");
    case "RE6":return "6:"+method.law.join(",");
    case "RE7":{
      const {intent,exact,continuity}=method.policy;
      return [7,intent,exact,continuity].join(":");
    }
  }
}

export type Allowed=(method:Projection)=>boolean;

// A single fixed study scope has a finite search space. Its owner replaces
// the entire object when the task, version, data window or permission ends.
export class Isolation{
  private readonly failed=new Set<string>();
  readonly allows:Allowed=method=>{
    const key=identity(method);
    return key===undefined||!this.failed.has(key);
  };
  reject(method:Projection,check:CheckResult){
    if(check.result!=="failed"||check.engine!==method.engine)return;
    const key=identity(method);
    if(key!==undefined)this.failed.add(key);
  }
}
