"use strict";
const path = require("node:path");
const fs = require("node:fs");
const {spawn} = require("node:child_process");
const {createInterface} = require("node:readline");

// Called only by companion's authenticated main-frame IPC. No renderer-supplied path,
// process argument, duration, permission flag or file is accepted.
function createVoice22({app,dialog,root}) {
  let current=null;
  function close() {
    if(!current)return;
    const prior=current;
    current=null;
    prior.finish?.(Error("已取消语音输入。"));
  }
  async function call(win,payload,{signal,prompt=show=>show()}={}) {
    signal?.throwIfAborted();
    if(!win||win.isDestroyed())throw Error("语音窗口已关闭。");
    if(payload==="status")return current?.state||"idle";
    if(payload==="cancel"){close();return ""}
    if(payload==="stop"){
      if(current?.state==="recording"){
        current.state="transcribing";
        current.proc.stdin.write("s");
      }
      return "";
    }
    if(payload!=="start")throw Error("无效的语音请求。");
    if(current)throw Error("已有语音输入任务。");
    if(process.platform!=="win32")throw Error("本机录音目前仅支持 Windows。");
    const bundle=app.isPackaged?require(path.join(process.resourcesPath,"engine","runtime23.cjs")).layout(path.join(process.resourcesPath,"engine")):null;
    const py=bundle?.py||process.env.DONGBEAN_DOC_PYTHON ||
      path.join(process.env.LOCALAPPDATA||"","Programs","Python","Python311","python.exe");
    const script=path.join(root,"voice22.py");
    if(!path.isAbsolute(py)||py.startsWith("\\\\")||!fs.existsSync(py)||!fs.existsSync(script))
      throw Error("未找到本地语音环境。");
    const job=current={state:"confirm"};
    const navigation=(_e,_url,isInPlace,isMain)=>{if(isMain&&!isInPlace)stop()};
    const stop=()=>{if(current===job)close()};
    signal?.addEventListener("abort",stop,{once:true});
    const wc=win.webContents;
    win.once("closed",stop);
    win.once("hide",stop);
    win.once("minimize",stop);
    wc.on("did-start-navigation",navigation);
    wc.once("render-process-gone",stop);
    app.once("will-quit",stop);
    try {
      const answer=await prompt(()=>dialog.showMessageBox(win,{
        ...(signal?{signal}:{}),
        type:"question",buttons:["取消","开始本次录音"],cancelId:0,defaultId:0,noLink:true,
        title:"咚豆 · 本机语音输入",
        message:"允许咚豆使用默认麦克风录音一次吗？",
        detail:"确认后立即开始，最长 8 秒。仅在本机内存中识别，不保存音频。识别文字需你核对后再发送。"
      }));
      signal?.throwIfAborted();
      if(current!==job||answer.response!==1||win.isDestroyed()||!win.isVisible()||win.isMinimized())
        return "";
      job.state="starting";
      return await new Promise((resolve,reject)=>{
        const proc=job.proc=spawn(py,["-I","-B",...(bundle?["-X","utf8"]:[]),script],{
          windowsHide:true,cwd:root,stdio:["pipe","pipe","ignore"],
          env:bundle?require("./runtime23.cjs").cleanEnv(process.env):{...process.env,HF_HUB_OFFLINE:"1",HF_HUB_DISABLE_TELEMETRY:"1"}
        });
        let ended=false;
        const lines=createInterface({input:proc.stdout,crlfDelay:Infinity});
        let timer;
        const finish=job.finish=(error,text)=>{
          if(ended)return;
          ended=true;
          clearTimeout(timer);
          lines.close();
          if(!proc.killed&&proc.exitCode===null)proc.kill();
          if(error)reject(error);else resolve(text);
        };
        function deadline(ms){
          clearTimeout(timer);
          timer=setTimeout(()=>finish(Error("本机语音输入超时，已停止。")),ms);
        }
        deadline(12000);
        proc.once("error",()=>finish(Error("无法启动本机语音组件。")));
        proc.once("close",()=>finish(Error("本机语音进程已退出。")));
        proc.stdin.on("error",()=>finish(Error("语音控制连接已关闭。")));
        lines.on("line",s=>{
          if(ended)return;
          try{
            const msg=JSON.parse(s);
            if(msg.state==="recording"&&job.state==="starting"){
              job.state="recording";deadline(9200);
            }else if(msg.state==="transcribing"){
              job.state="transcribing";deadline(60000);
            }else if(msg.error)finish(Error(String(msg.error).slice(0,200)));
            else if(typeof msg.text==="string"&&msg.text.trim())finish(null,msg.text.trim().slice(0,600));
            else finish(Error("语音识别未返回有效内容。"));
          }catch{finish(Error("语音识别结果无效。"))}
        });
        proc.stdin.write("1");
      });
    }finally{
      signal?.removeEventListener("abort",stop);
      if(current===job)current=null;
      win.removeListener("closed",stop);
      win.removeListener("hide",stop);
      win.removeListener("minimize",stop);
      wc.removeListener("did-start-navigation",navigation);
      wc.removeListener("render-process-gone",stop);
      app.removeListener("will-quit",stop);
    }
  }
  return {call,close};
}
module.exports={createVoice22};
