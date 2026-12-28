// Never infer a completed save from the click. The desktop bridge reports a
// terminal state for the matching local object URL without exposing a path.
type SaveState="saved"|"cancelled"|"failed"|"unknown";
export function downloadLocal(blob:Blob,name:string,done:(state:SaveState)=>void){
  const url=URL.createObjectURL(blob);
  const bridge=window.dongBeanEngine?.onLocalDownload;
  const a=document.createElement("a");
  let settled=false,off:(()=>void)|undefined;
  const timeout=window.setTimeout(()=>finish("unknown"),bridge?300000:30000);
  function finish(state:SaveState){
    if(settled)return;
    settled=true;
    clearTimeout(timeout);off?.();URL.revokeObjectURL(url);
    done(state);
  }
  try{
    if(bridge)off=bridge((id,state)=>{if(id===url)finish(state)});
    a.href=url;a.download=name;document.body.appendChild(a);a.click();
  }catch{finish("failed")}finally{a.remove()}
}
