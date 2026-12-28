import {useEffect,useRef,useState} from "react";
import {feedbackHost} from "../lib/unifiedFeedback";

const labels={confirm:"等待授权",starting:"准备录音",recording:"正在录音",transcribing:"本机识别中"};
type Phase=keyof typeof labels;

// The voice bridge holds the start request until the transcript is ready.
// Keep cancellation independent of the ordinary serial service queue.
export function useDictation(open:boolean,append:(text:string)=>void,report:(error:string)=>void){
  const [phase,change]=useState<Phase>();
  const job=useRef<AbortController>();
  function cancel(){
    job.current?.abort();
    job.current=undefined;
    change(undefined);
  }
  useEffect(()=>{
    if(!open){cancel();return}
    const interrupt=()=>cancel();
    const off=window.dongBeanEngine?.onInterrupted?.(interrupt);
    document.addEventListener("visibilitychange",interrupt);
    window.addEventListener("pagehide",interrupt);
    return ()=>{
      job.current?.abort();job.current=undefined;
      off?.();document.removeEventListener("visibilitychange",interrupt);
      window.removeEventListener("pagehide",interrupt);
    };
  },[open]);
  async function start(){
    const engine=window.dongBeanEngine;
    if(!open||job.current||!engine||!feedbackHost()||document.hidden)return;
    const control=new AbortController();
    job.current=control;change("confirm");report("");
    const send=(action:string)=>engine.dispatch({op:"voice",action});
    // Another workspace can own a microphone request. Never cancel its recording.
    let idle=false;
    try{idle=(await send("status"))==="idle"}catch{/* no local voice bridge */}
    if(control.signal.aborted)return;
    if(!idle||!feedbackHost()||document.hidden){
      job.current=undefined;change(undefined);
      report("语音输入正在使用或暂不可用。请稍后再试。");return;
    }
    let polling=false;
    const timer=window.setInterval(async()=>{
      if(!feedbackHost()||document.hidden){cancel();return}
      if(polling)return;
      polling=true;
      try{
        const state=await send("status");
        if(!control.signal.aborted&&typeof state==="string"&&Object.hasOwn(labels,state))change(state as Phase);
      }catch{if(!control.signal.aborted){cancel();report("语音连接中断，已取消录音。")}}
      finally{polling=false}
    },360);
    control.signal.addEventListener("abort",()=>{clearInterval(timer);void send("cancel").catch(()=>{})},{once:true});
    try{
      const text=await send("start");
      if(control.signal.aborted||!feedbackHost()||document.hidden)return;
      if(typeof text==="string"&&text.trim())append(text.trim());
      else report("没有识别到文字，请再试一次或直接输入。");
    }catch{
      if(!control.signal.aborted){cancel();report("无法使用语音，请检查麦克风权限和本机语音模型。")}
    }finally{
      clearInterval(timer);
      if(job.current===control){job.current=undefined;change(undefined)}
    }
  }
  function stop(){
    if(phase!=="recording"||!job.current)return;
    const token=job.current;
    change("transcribing");
    void window.dongBeanEngine?.dispatch({op:"voice",action:"stop"}).catch(()=>{
      if(token===job.current){cancel();report("语音连接中断，已取消录音。")}
    });
  }
  return {label:phase&&labels[phase],recording:phase==="recording",start,stop,cancel};
}
