import {sceneRequest,type Preset} from "./world/intent";
import {inferService} from "../lib/serviceIntent";
import {fileAccept} from "../lib/serviceDesk";
import type {WorldTask} from "../lib/worldNeeds";
import type {Allocation} from "./adaptive/evidence";
import {agentPlan} from "./serviceAgent";

export const acceptWorldFiles=[...Object.values(fileAccept),".png,.jpg,.jpeg,.webp"].join(",");
export const unsupportedFiles="请带入一份文档、影音或工具卡，最多 12 张图片（每张不超过 12 MB），或一至两张 CSV / TSV 表。不同类型请分开带入。";
export {fileTask} from "./help/intake";
export type Request={allocation?:Allocation;kind:WorldTask;scene?:Preset;files?:File[];goal?:string;resourceTopic?:string;lesson?:boolean;minutes?:number};
export function deliver(request:Request){
  window.dispatchEvent(new CustomEvent<Request>("dongbean:serve",{detail:request}));
}

const compact=(text:string)=>text.normalize("NFKC").replace(/\s+/g,"").replace(/[。!]+$/,"");
const question=/(?:怎么|如何|为什么|是什么|什么意思|请问|解释|请教|几点|多久|何时|区别|原理|[?？]|吗$|呢$)/;
// Classify the surrounding request, never execute a date or imperative inside
// quoted material. The original text still goes to the ordinary answer route.
// Attached files and explicit scheduling always retain their own checks.
export function wordingRequest(text:string){
  if(!text||text.length>4000)return false;
  const line=compact(text).replace(/“[^”]+”|「[^」]+」|『[^』]+』|‘[^’]+’|"[^"]+"|'[^']+'/gu,"◇")
    .replace(/^(?:请|麻烦)?(?:你)?(?:帮我|给我)?/u,"");
  if(/提醒我|设置提醒|(?:排进|加入|添加到|放进|列入|记入)(?:我的)?(?:日程|日历|计划)|(?:并|再|然后|同时)(?:帮我)?(?:安排|发送|打开|运行|保存|预约)/u.test(line))
    return false;
  if(/^(?:翻译|译成|译为|润色|改写|校对|转述|复述|概括|缩写|重写)(?!工具|软件|模块|应用|任务|计划)/u.test(line))return true;
  if(/^从◇(?:中|里)?(?:提取|找出|摘出|选出)/u.test(line))return true;
  return /^(?:把|将)◇(?:这(?:个词|句话|段话|段文字))?(?:翻译|译成|译为|润色|改写|校对|转述|概括|缩写|重写|改成一(?:句|段|封|条))/u.test(line);
}
export function restRequest(text:string){
  return /^(?:我(?:想要?|要)?|想|请|咱们|我们|让我)?(?:先|现在)?(?:休息|放空|静一静|歇|歇歇|放松|暂停|进入休息模式|别打扰我|免打扰)(?:一会儿?|一下|会儿?|片刻)?(?:吧|啦|了|哦)?$/.test(compact(text));
}
// A date can describe an immediate goal, but never override a future time,
// a reminder, a refusal or a compound request. The host checks the duration.
export async function focusToday(text:string):Promise<Request|undefined>{
  const goal=compact(text);
  if(!/^(?:我)?(?:今天(?:我)?(?:想要?|要)?|(?:想要?|要)今天)(?:现在)?专注[0-9一二三四五六七八九十百两零半个]+(?:分钟?|小时|刻钟)$/.test(goal))return;
  const plan=await agentPlan(text,"focus");
  if(plan?.kind==="focus"&&plan.minutes)return {kind:"focus",allocation:plan.allocation,goal:text,minutes:plan.minutes};
}
export function scheduleRequest(text:string):"schedule"|"choose"|"now"{
  if(wordingRequest(text))return "now";
  const line=compact(text);
  if(/(?:不想|不要|不用|先别|取消|别再|停止|无需)(?:帮我)?(?:安排|规划|定时|提醒|预约)/.test(line)||question.test(line))return "now";
  // A timestamp alone can be a playhead, a race result or a line in a log.
  if(/^(?:请|麻烦)?(?:你)?(?:帮我|给我|我想要?|我要|想要?)?(?:安排|规划|定时|预约|提醒我|设(?:置|个)?提醒|制定计划|排(?:个|一下)?日程)/.test(line)||
    /(?:加入|放进|记入|列入|添加到|排进)(?:我的)?(?:日程|计划|日历)|(?:每天|明天|周末|工作日|每周).{0,18}提醒我/.test(line))return "schedule";
  return /今天|明天|后天|今晚|明晚|每天|每日|工作日|周末|每[周月年]|下周|(?:周|星期)[一二三四五六日天]|(?:早上|晚上|上午|下午|中午|凌晨|傍晚)|\d{1,2}月\d{1,2}[日号]|(?:\d{1,2}|[一二三四五六七八九十两]{1,3})点(?:钟|半|整|\d+分)?|日程/.test(line)||
    /^(?:我想|我要|请)?(?:在)?\d{1,2}:\d{2}(?!:)/.test(line)&&!/(?:视频|影片|音频|剪辑|片段|时间轴|播放)/.test(line)?"choose":"now";
}
export class RequestIssue extends Error {
  constructor(message:string,readonly tool=false){super(message)}
}
export async function planRequest(text:string,source?:WorldTask,owner?:AbortSignal):Promise<Request|undefined>{
  owner?.throwIfAborted();
  if(!source&&wordingRequest(text))return;
  const line=compact(text);
  const scene=!source&&sceneRequest(text);
  if(scene)return {kind:"board",scene};
  const inferred=inferService(text);
  if(!source&&!inferred?.resourceTopic&&question.test(line)&&!/(?:想|要)学(?:习)?(?:如何|怎么)/.test(line))return;
  const local=inferred?.kind;
  const tool=local==="create"||/(?:做|制作|开发|创建|生成|设计).{0,32}(?:工具|软件)|(?:清单|名单|列表).{0,20}(?:去重|排序|编号)/.test(line);
  if(source&&text.length>650)throw new RequestIssue("带入文件时，请把目标缩短到 650 字以内，或清空文字直接打开。");
  let planned;
  try{
    planned=text?await agentPlan(text,source,owner):null;
  }catch(err){
    owner?.throwIfAborted();
    // An unrecognized conversational prompt is still a question. Never replace
    // a rejected service with a less specific task guessed from its keywords.
    if(!source&&!local&&!tool)return;
    const reason=err instanceof Error?err.message:"这次无法确认要做的事。";
    throw new RequestIssue(reason+(source?" 可以换一种说法，或清空文字直接打开文件。":""),tool);
  }
  const intent=planned?.kind??local??(/^(?:我想|想|请|帮我|我要|打开)?(?:画画|画一幅画|画板|绘画|整理图片|看图)$/.test(line)?"board":undefined);
  if(source&&text&&source!==intent)throw new RequestIssue("我还不能确认怎样用这些文件完成目标。可以换一种说法，或清空文字直接打开。");
  const kind=source??intent;
  if(!kind)return;
  return {kind,allocation:planned?.allocation,goal:text||undefined,resourceTopic:planned?.resourceTopic||inferred?.resourceTopic,minutes:planned?.minutes,
    lesson:kind==="media"&&(planned?.lesson??/学.*(?:视频剪辑|剪辑|剪视频|剪片|编辑视频)/.test(line))};
}
