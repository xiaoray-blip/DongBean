// A question can be dropped before it starts. It never authorizes an
// operation, replays a prompt, or releases another mutation's queue ticket.
export type Enqueue<T>=(work:()=>Promise<T>,waiting:AbortSignal)=>Promise<T>;
type Stop=(answerId:string)=>Promise<unknown>;
export class QuestionStopped extends Error {
  constructor(public readonly causeCode:"cancel"|"queue"|"host"){
    super(causeCode==="cancel"?"已停止本次问答，问题已保留。":
      causeCode==="queue"?"上一项操作仍在进行，本次问题没有发送。":"未收到有效答复，已停止等待，问题没有重复发送。");
  }
}

export function queueQuestion<T>(enqueue:Enqueue<T>,send:(id:string)=>Promise<T>,
  stop:Stop,owner?:AbortSignal){
  const started=performance.now();
  const deadline=started+210_500;
  return new Promise<T>((resolve,reject)=>{
    if(owner?.aborted){reject(new QuestionStopped("cancel"));return}
    const controller=new AbortController();
    const id=crypto.randomUUID();
    let admitted=false,closed=false;
    let cancelled:()=>void;
    const acknowledged=new Promise<never>((_,fail)=>{cancelled=()=>fail(new QuestionStopped("cancel"))});
    const close=()=>{
      clearTimeout(alarm);
      owner?.removeEventListener("abort",cancel);
      closed=true;
    };
    const interrupt=(code:QuestionStopped["causeCode"])=>{
      if(closed)return;
      close();
      controller.abort();
      reject(new QuestionStopped(code));
      if(admitted)void (async()=>{
        try{
          const result=await stop(id) as {cancelled?:boolean}|undefined;
          // The native side must positively revoke this very turn before
          // writes behind it can run. Otherwise wait for actual completion.
          if(result?.cancelled===true)cancelled();
        }catch{ /* The original queue position remains occupied. */ }
      })();
    };
    const cancel=()=>interrupt("cancel");
    let alarm=setTimeout(()=>interrupt("queue"),330);
    owner?.addEventListener("abort",cancel,{once:true});
    const work=async()=>{
      controller.signal.throwIfAborted();
      if(performance.now()-started>=330){
        interrupt("queue");throw new QuestionStopped("queue");
      }
      admitted=true;
      clearTimeout(alarm);
      // A broken IPC bridge cannot strand the visible question. The host
      // has its own shorter bound, and remains authoritative over execution.
      alarm=setTimeout(()=>interrupt("host"),Math.max(0,deadline-performance.now()));
      const result=await Promise.race([send(id),acknowledged]);
      controller.signal.throwIfAborted();
      // A busy renderer can run this continuation before an overdue timer.
      // The host has already settled, so don't issue a redundant cancellation.
      if(performance.now()>deadline)throw new QuestionStopped("host");
      return result;
    };
    void enqueue(work,controller.signal).then(value=>{if(!closed){close();resolve(value)}},
      error=>{if(!closed){close();reject(error)}});
  });
}
