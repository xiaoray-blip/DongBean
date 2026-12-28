import type { Host, Memory } from "../access";
import type { Payload } from "../protocol";
import { WaitExpired, waitUntil } from "./limits";

// A blocked event loop can outlast a deadline before the timer fires.
// Keep this check local to the trusted host, outside the journal payload.
export function feedbackGuard(signal:AbortSignal,until:number,current?:()=>void) {
  return ()=>{
    signal.throwIfAborted();
    current?.();
    if(!Number.isFinite(until)||performance.now()>=until)throw new WaitExpired();
  };
}

// All reads and writes on one response share a deadline. A missing ACK
// cannot prove a write failed. Do not issue a duplicate write, consult an
// old profile, or start new work with an expired read.
export function acknowledgement(host: Host, signal: AbortSignal, entered: number) {
  const until=entered+100;
  let unknown=false;
  const feedback=async (request: Payload,current?:()=>void): Promise<Memory> => {
    try {
      return await waitUntil(signal,until,token=>host.feedback(request,feedbackGuard(token,until,current)));
    } catch (error) {
      if (error instanceof WaitExpired) unknown=true;
      throw error;
    }
  };
  return {
    scoped: Object.create(host,{feedback:{value:feedback}}) as Host,
    expired:()=>unknown
  };
}
