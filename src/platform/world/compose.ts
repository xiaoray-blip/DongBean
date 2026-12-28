import {buildBoard,verifyBoard,type BoardSpec,type Part} from "../../lib/service/adaptive/geometry";
import {hasLocalDesktopEngine,invokeBackendEngine,taskSignal} from "../engineGateway";
import {feedbackHost} from "../../lib/unifiedFeedback";
import {isAllocation,type Allocation} from "../adaptive/evidence";

type Response={ok:boolean;allocation?:Allocation;result?:{parts:Part[]}};

// Only the finite descriptor goes to the host. Imported geometry, filenames,
// drafts, positions, paint and user-entered text are never planning inputs.
export async function compose(spec:BoardSpec,quiet:boolean,owner:AbortSignal){
  const signal=taskSignal(owner);
  signal.throwIfAborted();
  if(!hasLocalDesktopEngine()){
    const parts=buildBoard(spec);
    verifyBoard(parts,spec);
    return {parts,allocation:undefined};
  }
  if(!feedbackHost())throw Error("当前隐私设置下无法创作布景。");
  const operationId=crypto.randomUUID();
  // A fast tool result may leave a model assessment in flight. Keep the
  // cancellation alive for the entire preview, including after a response.
  signal.addEventListener("abort",()=>{
    void invokeBackendEngine("serviceAgent",{action:"cancelBoard",operationId});
  },{once:true});
  const result=await invokeBackendEngine<Response>("serviceAgent",{
    action:"composeBoard",operationId,preset:spec.preset,...(spec.recipe?{recipe:spec.recipe}:{}),...(quiet?{quiet:true}:{})
  },{signal});
  if(signal.aborted||!feedbackHost())throw Error("创作已停止。");
  if(!result?.ok||!result.result)throw Error("未取得可核验的布景。可以重新生成，或导入已保存的布景。");
  const {parts}=result.result;
  verifyBoard(parts,spec);
  return {parts,allocation:isAllocation(result.allocation)?result.allocation:undefined};
}
