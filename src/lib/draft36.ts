import {blankPersonal,hear,clock,normalizeHours,stopGuide,cautious,secrets,topics} from "./dayV2";
import {panels,kinds,type Kind} from "./living";
import type {CanvasKind22} from "./canvas22";
export type Step36={cell?:string;kind:Kind|"";label:string};
export type Flow36={board?:string;title:string;at:string;day:number;level:number;mode:CanvasKind22;steps:Step36[]};
export const emptyFlow36=():Flow36=>({title:"",at:"",day:0,level:-1,mode:"grid",steps:[{kind:"",label:""}]});
const when=/工作日|平日|周一到周五|周末|周六|周日|每天|假期|今天|早晨|清晨|上午|早上|白天|中午|午休|下午|晚上|下班后|夜里|傍晚|睡前|[一二两三四五六七八九十零\d]+(?:[:：点时])(?:半|\d{1,2}分?)?/g;
const specific:[RegExp,Kind][]=[
  [/实验记录|跑实验|记实验|实验结果/,"record"],[/数据|统计|表格|对账|报表|趋势|分析结果/,"data"],
  [/代码|编程|运行脚本|开发|调试|python/i,"dev"],[/论文|文献|看书|读书|阅读|读文|学习/,"library"],
  [/待办|清单|列计划/,"todo"],[/听歌|听音乐|播放|电影|视频/,"player"],[/笔记|记录|写作|写稿|写文章|日记/,"pad"],
  [/讨论|聊天|一起聊/,"talk"],[/画图|绘画|建模/,"board"],[/游戏制作|开发游戏/,"dev"],
  [/四子|下棋|打游戏/,"game"],[/记账|账本/,"records"],[/网页|网站|搜索|查资料/,"web"],
  [/终端/,"terminal"],[/换算|造工具|小程序/,"forge"]
];
export function step36(label:string):Step36{
  const kind=specific.find(([r])=>r.test(label))?.[1]||kinds.find(k=>panels[k][0]===label)||"";
  return {kind,label:label.trim().slice(0,34)};
}
function repeat(s:string){
  if(/工作日|周一到周五|平日/.test(s))return 1;
  if(/周末|周六|周日/.test(s))return 2;
  if(/今天/.test(s))return 3;
  if(/假期/.test(s))return 4;
  if(/每天/.test(s))return 0;
}
export function timeReply36(input:string){
  const value=normalizeHours(input.trim().normalize("NFKC"));
  const loose=/^(?:时间)?(?:没有固定时间|不固定|随时|看情况|没规律)[。!！]?$/.test(value);
  if(!loose&&(!value.match(when)||value.replace(when,"").replace(/时间|改到|挪到|放在|改成|通常|大概|一般|左右|[在是就吧约。!！,\s]/g,"")))return;
  const at=clock(value),day=repeat(value);
  if(!at&&!loose&&(!day&&day!==0||/\d/.test(value)))return;
  return {...(day===undefined?{}:{day}),...(loose||at?{at}:{})};
}
export function asDraft36(input:string){
  const value=normalizeHours(input.trim().normalize("NFKC"));
  const p=hear(blankPersonal(),value);
  const flows:Flow36[]=[];
  const result={flows,level:p.level,plain:p.plain,question:"还有一件常做的事，想单独给它留个位置吗？"};
  if(!value||cautious(value)||secrets(value)||stopGuide(value))
    return {...result,question:"这段先不记录。可以自己排步骤，也可以从空白开始。"};
  if(/^(?:我也?)?(?:不太确定|不确定|不知道|没想好|随便|没头绪|有什么功能|没规律|不固定)[呢啊。！？?]*$/.test(value))
    return {...result,question:"可以想想昨天刚坐到电脑前那一刻。第一件小事是什么？不用有固定的时间。"};
  let day=0,flow:Flow36|undefined,prefix="";
  for(const raw of value.split(/[。；，,;\n]|然后|接着|最后|再去|之后|→|接下来/)){
    const s=prefix+raw.trim();
    prefix="";
    if(!s||/(?:不想(?!被打扰)|去掉|不需要|不要(?!打扰)|不再|不打游戏|不玩|不喜欢|取消)/.test(s))continue;
    day=repeat(s)??day;
    if(timeReply36(s)&&s.match(when)){prefix=s;continue}
    const moment=hear(blankPersonal(),s).moments[0];
    const time=!!s.match(when);
    const label=s.replace(when,"").replace(/^(?:我|一般|经常|平时|要|想|会|先|再|通常|习惯|喜欢|在|是|打开电脑|用来|打算|主要|\s)+/,"").trim().slice(0,34);
    if(!label||/^(?:保持|请|希望|你|让)*(?:安静|少打扰|别打扰|不用提醒|隐藏角色|主动一点|不要角色|勿扰|只整理|偶尔提醒|只给入口|一起动手)$|^(?:希望|请|让我|让你|你|保持)*(?:安静一点|安静些|别打扰我|隐藏形象)/.test(label))continue;
    const step=step36(label);
    if(!step.kind&&moment&&moment.topic!=="other")step.kind=topics[moment.topic].parts[0];
    if(!flow||time||flow.steps.length>=32){
      flow={title:label,at:moment?.at||clock(s),day,level:moment?.level??-1,mode:"grid",steps:[]};
      flows.push(flow);
    }
    flow.steps.push(step);
  }
  result.flows=flows;
  if(!result.flows.length&&(p.level!==2||p.plain))result.question="陪伴方式已在草稿里调整。你想先给哪件事留点空间？";
  else if(!result.flows.length)result.question="你愿意从哪件具体的小事开始？想到了再加也可以。";
  else if(result.flows.some(f=>f.steps.some(s=>!s.kind)))result.question="有些步骤我还不知道该用什么，先保留你的原话。你想用什么来完成它？";
  else if(result.flows.length===1&&!result.flows[0].at)result.question="「"+result.flows[0].title+"」一般在什么时候？时间不固定也可以，或者接着说下一步。";
  else if(result.flows.length===1)result.question="做完「"+result.flows[0].steps.at(-1)!.label+"」后，通常还会做什么？";
  return result;
}
