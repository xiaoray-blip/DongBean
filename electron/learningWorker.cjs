"use strict";
const path=require("node:path");
const {Worker}=require("node:worker_threads");

function runWorker(lib,file,input,signal) {
  return new Promise(resolve=>{
    if(signal.aborted)return resolve(null);
    const worker=new Worker(path.join(lib,file),{
      workerData:input,resourceLimits:{maxOldGenerationSizeMb:256,stackSizeMb:4}
    });
    const cancel=()=>finish(null);
    let done=false;
    function finish(reply){
      if(done)return;
      done=true;
      clearTimeout(timer);
      signal.removeEventListener("abort",cancel);
      void worker.terminate().catch(()=>{});
      resolve(reply);
    }
    const timer=setTimeout(cancel,15000);
    signal.addEventListener("abort",cancel,{once:true});
    worker.once("message",finish);
    worker.once("error",cancel);
    worker.once("exit",cancel);
  });
}

module.exports={runWorker};
