"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {spawn}=require("node:child_process");

// Exactly one fixed interpreter and one bundled script. User inputs travel only on stdin.
function createCalc({root,py}){
  const script=path.join(root,"calc_v2.py");
  let active=null;
  function stop(){if(active)active.abort()}
  function busy(){return active!==null}
  async function run(payload){
    if(busy())throw Error("请先停止当前数值计算。");
    if(!payload||Array.isArray(payload)||Object.keys(payload).length!==2||
      !Object.hasOwn(payload,"code")||!Object.hasOwn(payload,"data")||
      typeof payload.code!=="string"||!payload.code.trim()||payload.code.length>4096||
      typeof payload.data!=="string"||payload.data.length>24000)throw Error("代码或数据无效，最多 4096 字代码、24000 字数据。");
    const request=JSON.stringify({code:payload.code,data:payload.data});
    if(Buffer.byteLength(request)>180000)throw Error("输入过长。");
    if(typeof py!=="string"||![py,script].every(f=>path.isAbsolute(f)&&!/^[/\\]{2}/.test(f)&&
      fs.existsSync(f)&&fs.lstatSync(f).isFile()))throw Error("未找到本机数值计算环境。");
    const env={};
    for(const name of ["SystemRoot","WINDIR","SYSTEMDRIVE"]){
      if(process.env[name])env[name]=process.env[name];
    }
    return new Promise((resolve,reject)=>{
      const proc=spawn(py,["-I","-S","-B",script],{cwd:root,env,stdio:["pipe","pipe","ignore"],windowsHide:true,shell:false});
      let done=false,response="";
      const task=active={abort:()=>finish("已停止本次计算。")};
      const timer=setTimeout(()=>finish("计算超过 3 秒，已停止。"),3000);
      function finish(error,text){
        if(done)return;
        done=true;
        clearTimeout(timer);
        if(active===task)active=null;
        if(proc.exitCode===null&&!proc.killed)proc.kill();
        if(error)reject(Error(error));else resolve(text);
      }
      proc.once("error",()=>finish("无法启动本机计算进程。"));
      proc.stdin.on("error",()=>finish("计算进程已中止。"));
      proc.stdout.on("data",chunk=>{
        if(done)return;
        response+=chunk.toString("ascii");
        if(response.length>80000)finish("输出过长，已停止。");
      });
      proc.once("close",code=>{
        if(done)return;
        if(code!==0){finish("本机数值解释器已退出。");return}
        try{
          const result=JSON.parse(response);
          if(typeof result?.error==="string")finish(result.error.slice(0,220));
          else if(typeof result?.text==="string"&&result.text.length<=12000)finish("",result.text);
          else finish("结果超出计算台限制。");
        }catch{finish("计算响应无效。")}
      });
      proc.stdin.end(request,"utf8");
    });
  }
  return {run,stop,busy};
}
module.exports={createCalc};
