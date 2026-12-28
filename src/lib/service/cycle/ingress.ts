import type {Command} from "../protocol";
import {check,isTask} from "../protocol";
import type {ServiceScheduler} from "./scheduler";

// One request-local envelope. The command with its material stays in the
// service dispatcher. No raw operation, UUID or field name enters this header.
export type Application="native"|"voice"|"readFiles"|"pickFolder";
export type Arrival=Readonly<{entered:number;at:number}>;

// This separate argument belongs to the host, never the request payload.
// The Electron main process and service share a performance time origin.
export function arrivalTime(arrival?:Arrival):Arrival{
  const now=performance.now();
  if(!arrival)return {entered:now,at:Date.now()};
  const {entered,at}=arrival;
  check(Number.isFinite(entered)&&entered>=0&&entered<=now&&Number.isSafeInteger(at)&&at>=0,
    "无效的服务起始时间。");
  return {entered,at};
}
export type ServiceEvent={
  readonly family:Command["action"]|"ask"|Application;
  readonly scope:"window"|"scene"|"module";
  readonly revision?:number;
  readonly phase:"control"|"request"|"evidence"|"prepare"|"poll";
  readonly entered:number;
  readonly at:number;
  readonly restricted:boolean;
  readonly epoch:number;
};

// The renderer may send these independent controls past a busy model call.
// Privacy flags on a data request never turn it into a privileged command.
export function isServiceControl(action:unknown,event:unknown):boolean{
  return action==="cancelBoard"||action==="discardCandidate"||action==="prepareBase"&&event==="stop"||
    action==="canvas"&&event==="cancel"||
    action==="platform"&&(event==="leave"||event==="studyStop"||event==="discard"||event==="pause"||event==="forget")||
    action==="assist"&&(event==="leave"||event==="pause"||event==="forget");
}

export function eventOf(command:Command,epoch:number,blocked:boolean,entered:number,at:number):ServiceEvent{
  const module=command.action==="platform";
  const event=command.event;
  const scopedLeave=module&&event==="leave";
  const restricted=!scopedLeave&&(command.private===true||command.quiet===true||blocked);
  const control=restricted||isServiceControl(command.action,event);
  const evidence=command.action==="detail"||command.action==="outcome"||command.action==="resourceOutcome"||
    command.action==="adaptiveOutcome"||
    module&&(event==="satisfied"||event==="unsatisfied"||event==="dismiss");
  const phase=control?"control":command.action==="prepareBase"?(event==="status"?"poll":"prepare"):
    evidence?"evidence":module&&event==="precompute"?"prepare":
    module&&event==="studyStatus"?"poll":"request";
  const scene=command.action==="canvas"||command.action==="resources"||command.action==="resourceOutcome"||
    command.action==="adaptiveOutcome"||
    command.action==="composeBoard"||command.action==="cancelBoard"||isTask(command.kind);
  return Object.freeze({family:command.action,phase,scope:module?"module":scene?"scene":"window",
    ...(module&&Number.isSafeInteger(command.version)&&Number(command.version)>0?{revision:command.version}:{}),
    entered,at,restricted,epoch});
}

// P0 invalidation is immediate and scoped. Only foreground work holds a
// queue lease. P3 admission and status reads must not preempt their own job.
export function acquire(event:ServiceEvent,scheduler:Pick<ServiceScheduler,"enter">){
  // A sandbox build owns a single lease across begin and finish.
  if(event.family==="canvas")return;
  return event.phase==="request"||event.phase==="evidence"?scheduler.enter():undefined;
}
