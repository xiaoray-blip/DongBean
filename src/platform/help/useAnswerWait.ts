import {useEffect,useRef,useState} from "react";
import {QuestionStopped} from "../answerQueue";

// These are waiting notices, never a first result or proof of delivery.
export function useAnswerWait(){
  const ticket=useRef<AbortController>();
  const [message,setMessage]=useState("");
  useEffect(()=>()=>{const old=ticket.current;ticket.current=undefined;old?.abort()},[]);
  const cancel=()=>ticket.current?.abort();
  async function run<T>(ask:(signal:AbortSignal)=>Promise<T>){
    cancel();
    const job=new AbortController();
    ticket.current=job;
    const show=(text:string)=>{if(ticket.current===job)setMessage(text)};
    show("正在等待答复。");
    const timers=[
      setTimeout(()=>show("还没有完整答复。可以先继续其他工作。"),330),
      setTimeout(()=>show("这次用时较长。你可以继续等待，或停止并保留问题。"),1080)
    ];
    try{
      const result=await ask(job.signal);
      if(job.signal.aborted)throw new QuestionStopped("cancel");
      return result;
    }catch(error){
      if(job.signal.aborted)throw new QuestionStopped("cancel");
      throw error;
    }finally{
      timers.forEach(clearTimeout);
      if(ticket.current===job){ticket.current=undefined;setMessage("")}
    }
  }
  return {message,cancel,run};
}
