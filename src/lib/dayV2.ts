import {type World,type Kind,boardFrom,newCell,arrange,recipe,panels} from "./living";
import {type Workspace,byId} from "./workspace";
import {profile22} from "./profile22";
import {readStart22} from "./start22";

export const levels=["完全安静","只整理","给我入口","轻提示","主动聊聊","一起动手"];
export const days=["每天","工作日","周末","仅今天","假期"];
type Entry={label:string;match:RegExp;parts:Kind[];links:string[];idea:string};
export const topics={
  code:{label:"编程与开发",match:/编程|写代码|程序|开发|写脚本|调试|python|javascript|coding|vscode/i,parts:["dev","pad","terminal","library"],links:["code","study"],idea:"把正在写的脚本做成一个能反复使用的小工具"},
  read:{label:"阅读与学习",match:/(?:读|看)(?:书|资料|文章|文档)|(?:阅读|学习)(?!(?:一(?:篇|份))?(?:论文|文献))|考试|上课|背词|课程|小说/,parts:["library","pad","todo","talk"],links:["study","home"],idea:"从一份材料中挑个问题，先给出自己的答案，再一起核对"},
  papers:{label:"资料与实验记录",match:/(?:查阅|阅读|学习|研读|读|看|整理)(?:一(?:篇|份))?(?:论文|文献)|做实验|跑实验|记录实验|实验记录|测量记录|研究记录/,parts:["library","record","data"],links:["study","lab"],idea:"整理材料并记下结果，核对差异"},
  work:{label:"办公与写作",match:/办公|工作|开会|会议|写作|文档|上班|邮件|汇报|写稿|表格|报表|写文章|写点东西/i,parts:["pad","todo","data","library"],links:["home","study"],idea:"把会议笔记里的行动项提出来，留一份可核对的待办清单"},
  art:{label:"画室与创作",match:/画画|绘画|画图|摄影|写歌|作曲|创作|建模|做游戏|游戏制作|设计|剪辑|创意|做动画|创造/,parts:["board","pad","player","library"],links:["studio","media"],idea:"从一幅画或一段旋律开始，试做一个小作品"},
  game:{label:"一起玩",match:/打游|玩游|玩一会|玩耍|下棋|打牌|娱乐|游戏(?!制作)|打几局|打两局|steam/i,parts:["game","player"],links:["play","media"],idea:"下一盘四子棋，留个棋局快照，看看哪里能换一种走法"},
  media:{label:"影音时光",match:/视频|追剧|看剧|看片|电影|听歌|听音乐|动漫|音乐|番剧|刷剧|看电视|放松|播客/,parts:["player","pad"],links:["media"],idea:"播放一段喜欢的内容，给值得重看的片段留个时间标记"},
  browse:{label:"查找资料",match:/网页|网站|上网|资讯|新闻|看网页|逛逛|浏览|搜索|冲浪|查资料|刷一刷|社交/,parts:["web","library","pad"],links:["study"],idea:"按任务查找资料，把来源和摘录放在一起"},
  life:{label:"生活与计划",match:/日程|生活|日历|日记|清单|笔记|记账|待办|提醒|计划|安排|旅行|健身/,parts:["life","todo","pad","records"],links:["home"],idea:"排一排今天几件要紧的事，给自己留一段自由时间"},
  other:{label:"自由空间",match:/$^/,parts:["pad","library","launch"],links:["home"],idea:"先写下一点想法，再一起选几个用得上的工具"}
} satisfies Record<string,Entry>;
export type Topic=keyof typeof topics;
export const names=Object.keys(topics) as Topic[];
export type Moment={topic:Topic;title:string;at:string;day:number;level:number;id:string;date:string};
export type Personal={version:2;status:"skip"|"pause"|"ready";moments:Moment[];level:number;holiday:boolean;hide:string[];timeStart:boolean;plain:boolean;focus:string};
export function blankPersonal():Personal{return {version:2,status:"skip",moments:[],level:2,holiday:false,hide:[],timeStart:false,plain:false,focus:""}}
export function today(d:Date){
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}
export function moment(topic:Topic,at="",day=0):Moment{
  return {topic,title:topics[topic].label,at,day,level:-1,id:"",date:today(new Date())};
}
export function isTime(s:string){return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s)}
const valid=(n:number,min:number,max:number)=>Number.isInteger(n)&&n>=min&&n<=max;
const label=(s:unknown,n=42)=>typeof s==="string"?s.replace(/[\x00-\x1f\u202a-\u202e]/g," ").trim().slice(0,n):"";
export function personal(raw:unknown):Personal|undefined{
  if(raw==null)return;
  const v=raw as Personal;
  if(v.version!==2||!["skip","pause","ready"].includes(v.status)||!Array.isArray(v.moments)||v.moments.length>24
    ||!valid(v.level,0,5)||!Array.isArray(v.hide))throw Error("个人安排格式不兼容。");
  const moments=v.moments.map(m=>{
    if(!m||!names.includes(m.topic)||!label(m.title)||typeof m.at!=="string"||m.at&&!isTime(m.at)||!valid(m.level,-1,5)||!valid(m.day,0,4)
      ||typeof m.id!=="string"||!/^[a-z\d_-]{0,86}$/i.test(m.id)||typeof m.date!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(m.date))throw Error("请检查活动名称和时间。");
    return {topic:m.topic,title:label(m.title),at:m.at,day:m.day,level:m.level,id:m.id,date:m.date};
  });
  return {version:2,status:v.status,moments,level:v.level,holiday:v.holiday===true,plain:v.plain===true,
    timeStart:v.timeStart===true,hide:v.hide.slice(-50).map(s=>label(s,100)).filter(Boolean),focus:label(v.focus,100)};
}
export function scheduled(p:Personal,d=new Date()){
  if(p.status!=="ready")return [];
  const weekend=[0,6].includes(d.getDay());
  return p.moments.filter(m=>m.at&&(m.day===0||m.day===3&&m.date===today(d)||p.holiday&&m.day===4||
    !p.holiday&&m.day===(weekend?2:1))).sort((a,b)=>a.at.localeCompare(b.at)||a.day-b.day);
}
export function activeMoments(p:Personal,d=new Date()){
  const ts=d.toTimeString().slice(0,5);
  const rows=scheduled(p,d).filter(m=>m.at<=ts);
  return rows.filter(m=>m.at===rows.at(-1)?.at);
}
export function nowSlot(p:Personal,d=new Date()){
  return activeMoments(p,d).at(-1);
}
export function volume(p:Personal|undefined,d=new Date()){
  if(!p||p.status!=="ready")return 2;
  const levels=activeMoments(p,d).map(m=>m.level).filter(n=>n>=0);
  return Math.min(p.level,...levels);
}
export function normalizeHours(s:string){
  return s.replace(/[零一二两三四五六七八九十]{1,3}(?=[点时分])/g,t=>{
    const n=(a:string)=>"零一二三四五六七八九".indexOf(a.replace("两","二"));
    if(!t.includes("十"))return t.split("").map(n).join("");
    const [a,b]=t.split("十");return String((a?n(a):1)*10+(b?n(b):0));
  });
}
export function clock(s:string){
  if(/不固定|没规律|不一定|不确定|没有固定|有空再|随时/.test(s))return "";
  const match=s.match(/(?:^|\D)([01]?\d|2[0-3])(?:[:：]([0-5]?\d)|[点时](半|[0-5]?\d)?)(?!\d)/);
  if(match){
    let h=+match[1];
    if(/下午|晚上|傍晚|夜里|晚间|中午/.test(s)&&h>0&&h<12)h+=12;
    if(h===12&&/凌晨|午夜/.test(s))h=0;
    return String(h).padStart(2,"0")+":"+String(match[2]||(match[3]==="半"?30:match[3]||0)).padStart(2,"0");
  }
  if(/\d+[:：点时]/.test(s))return "";
  for(const [re,t] of [[/清晨|早上|每天早|一早|早晨/,"08:00"],[/上午|白天/,"09:00"],[/中午|午休/,"12:00"],[/下午/,"14:00"],[/下班后|傍晚/,"18:00"],[/晚上|晚间|夜里/,"20:00"],[/睡前/,"22:00"]] as const)if(re.test(s))return t;
  return "";
}
export const cautious=(s:string)=>/为什么.{0,5}问|隐私|不想说|不告诉|不回答|别问|不要问|不想回答|你管|不方便说|别打听|不想聊|不聊了|(?:不要|别|不想)(?:你|被)?(?:记住|保存|记录|收集)/.test(s);
export const stopGuide=(s:string)=>/^(直接进|跳过|略过|先不|算了|以后再|不要引导|停止|直接用|先用用|先试试|先看看吧)/.test(s);
export const secrets=(s:string)=>/密码|密钥|身份证|助记词|验证码|口令|api.?key|bearer\s+|token\s*[=:]|sk-[\da-z_-]{10,}/i.test(s);
const quietWords=/安静|勿扰|不要打扰|少打扰|别打扰|别出声|别说话|不打扰|不想被打扰|只在我.{0,5}时/;
const uncertain=/不知|不会用|能做什么|有什么功能|带我|没想好|不确定|不知道从哪|没头绪/;
const looseTime=/不固定|不一定|没规律|没有固定|没有规律|随时|看情况/;
const normalizeTopic=(s:string)=>s.replace(/工作日|工作时间|工作周/g,"")
  .replace(/(做游戏|游戏制作)/g,"创作")
  .replace(/(?:偶尔|不要|不想|不用|别|少|只在.{0,8})?(?:提醒我|提醒一下)|偶尔提醒|计划一下|安排一下/g,"");
function detect(s:string){
  const body=normalizeTopic(s);
  return names.filter(k=>k!=="other"&&topics[k].match.test(body))
    .sort((a,b)=>body.search(topics[a].match)-body.search(topics[b].match));
}
// Group adjacent day and hour words. "周末晚上八点" is one context,
// while "周末阅读工作日下午编程" includes two independent activities.
function clauses(words:string){
  const pieces:string[]=[];
  for(const chunk of words.split(/[。；，,;\n]|然后|接着|再去/)){
    let part="";
    for(const seg of chunk.split(/(?=早上|上午|下午|中午|晚上|睡前|周末|周六|周日|工作日|平日|假期|每天|今天|(?<!\d)\d{1,2}[:点时])/)){
      if(part&&detect(part).length&&!/(?:改到|改成|换成|换到|挪到|移到|调整到|放在|放到|一般在|通常在)(?:早上|上午|中午|下午|晚上|睡前)?$/.test(part)){
        pieces.push(part);part="";
      }
      part+=seg;
    }
    if(part.trim())pieces.push(part);
  }
  return pieces;
}
export function hear(prev:Personal,text:string):Personal{
  const s=text.trim().normalize("NFKC");
  if(!s||cautious(s)||secrets(s)||stopGuide(s))return prev;
  let p={...prev,moments:prev.moments.map(m=>({...m}))};
  const quiet=quietWords.test(s.replace(/(?:不必|不用|不要|不想)(?:再|这么|保持)?安静/g,""));
  const dayParts=/上午|早上|中午|下午|晚上|睡前|[零一二三四五六七八九十两\d][:点时]/.test(s);
  if(quiet&&(!dayParts||/(?:^|[。；，,;])\s*(?:我)?(?:希望|喜欢|请|想让你)?(?:保持)?(?:安静|少打扰|勿扰|别打扰|不要打扰)/.test(s)))p.level=0;
  else if(!quiet){
    if(/不想.{0,3}主动|别主动|不要主动|不(?:用|要)提醒|只在.{0,5}问/.test(s))p.level=0;
    else if(/一起动手|一起操作|共同动手/.test(s))p.level=5;
    else if(/主动聊|主动一点|主动点/.test(s))p.level=4;
    else if(/偶尔.{0,5}(建议|提醒|提示)|轻提示/.test(s))p.level=3;
    else if(/只给入口|给我入口/.test(s))p.level=2;
    else if(/只整理/.test(s))p.level=1;
  }
  if(/不要角色|隐藏角色|纯工具|不喜欢拟人/.test(s))p.plain=true;
  if(/显示角色|喜欢角色/.test(s))p.plain=false;
  let day=0,scopedDay=false;
  const words=normalizeHours(s);
  for(const seg of clauses(words)){
    if(/周末|周六|周日|星期天|工作日|周一到周五|平日|假期|放假|今天|每天/.test(seg))scopedDay=true;
    if(/周末|周六|周日|星期天/.test(seg))day=2;
    else if(/工作日|周一到周五|平日/.test(seg))day=1;
    else if(/假期|放假/.test(seg))day=4;
    else if(/今天/.test(seg))day=3;
    else if(/每天/.test(seg))day=0;
    const at=clock(seg);
    const detected=detect(seg);
    const negative=/不喜欢|不需要|不想(?!被打扰)|去掉|取消|不要再|不玩|不打游戏|不要(?!打扰)|不再/.test(seg);
    const adjust=/改到|改成|换成|换到|挪到|移到|调整到|放在|放到/.test(seg);
    const matches=p.moments.filter(m=>!scopedDay||m.day===day);
    if(!at&&/\d+[:点时]/.test(seg))continue;
    for(const k of detected){
      if(negative){p.moments=p.moments.filter(m=>m.topic!==k||!!at&&m.at!==at||scopedDay&&m.day!==day);continue}
      const existing=matches.filter(m=>m.topic===k);
      const move=adjust&&existing.length===1;
      const found=move?existing[0]:existing.find(m=>m.day===day&&m.at===at)??existing.find(m=>!m.at&&m.day===day)
        ??(!at?existing[0]:undefined);
      const item=found||moment(k,at,day);
      if(at){item.at=at;if(!move||scopedDay)item.day=day}
      if(looseTime.test(seg))item.at="";
      if(/恢复提示|可以提醒|正常提醒|不用安静|不用勿扰/.test(seg))item.level=-1;
      else if(quietWords.test(seg))item.level=0;
      if(!found&&p.moments.length<24)p.moments.push(item);
    }
    if(at&&!detected.length&&!negative){
      const eligible=p.moments.filter(m=>(adjust||!m.at)&&(!scopedDay||m.day===day||!m.day&&!m.at));
      if(eligible.length===1){
        eligible[0].at=at;if(scopedDay)eligible[0].day=day;
      }
      if(quietWords.test(seg))for(const m of matches)if(m.at===at)m.level=0;
    }
  }
  return p;
}
export function reply(p:Personal,text:string,turns:number){
  if(cautious(text))return "我只想帮你把常用的东西摆顺手。我们就聊到这里，你随时可以直接用。";
  if(secrets(text))return "这条可能含有私人信息，已经跳过了。我们可以直接看看桌面。";
  if(stopGuide(text))return "好，先自己逛逛吧。";
  if(p.level===0)return "好，我会保持安静。等你想一起做点什么时再叫我。";
  if(uncertain.test(text)){
    const active=p.moments.at(-1);
    if(active)return "不用着急安排时间。要不要先试试"+topics[active.topic].idea+"？";
    if(turns>1)return "没关系，我们先从桌面上的小工具开始。想聊的时候再叫我。";
    return /不会用|带我/.test(text)?"我们可以从一件小事开始。要不要先打开手记，写下今天的第一件事？":
      "可以从手边的一份资料开始，也可以先放松一会儿。现在更想试试哪一种？";
  }
  if(!p.moments.length)return "可以直接打开一个应用，或说说现在想做的事。";
  if(looseTime.test(text))return "好，时间先留空。";
  if(turns>=3||p.level!==2)return "先这样试一试。以后想换个节奏，随时告诉我。";
  const unscheduled=p.moments.filter(m=>!m.at);
  if(unscheduled.length){
    if(/\d+[:点时]/.test(text)&&!detect(text).length)
      return "这个时间是留给哪件事的？可以把时间和事情一起告诉我。";
    const m=unscheduled[0];
    return "「"+m.title+"」里可以"+topics[m.topic].idea+"。需要指定时间吗？也可以留空。";
  }
  if(p.moments.length===1&&turns===1)return "给「"+p.moments[0].title+"」留好了位置。还有想放松或做点别的事情的时段吗？";
  return "你忙的时候，更希望我保持安静，还是偶尔给点建议？";
}
export function parseHint(raw:string){
  const x=JSON.parse(raw.slice(raw.indexOf("{"),raw.lastIndexOf("}")+1));
  if(!x||Object.keys(x).some(k=>!["question","topics"].includes(k))||typeof x.question!=="string"||!Array.isArray(x.topics))throw Error();
  const q=label(x.question,86);
  if(!/^[^?？]{5,84}[?？]$/.test(q)||secrets(q)||/身份|姓名|年龄|地址|哪里人|电话|收入|邮箱|身体|住址|你是谁|职业|学校|家庭|公司|几岁|住在|我发现|访问了|看到你|我知道|已为|已帮|我会记录|我会保存|[<>/]/.test(q))throw Error();
  return {question:q,topics:names.filter(t=>t!=="other"&&x.topics.includes(t)).slice(0,3)};
}
export function designDay(original:World,desktop:Workspace,p:Personal,theme:Workspace["theme"],learn:boolean,customize=true){
  const boards=original.boards.slice();
  const next=personal(p)!;
  const ids:string[]=[];
  const added=new Map<string,string>();
  const links:string[]=[];
  for(const m of next.moments){
    const topic=topics[m.topic];
    const old=boards.find(b=>b.id===m.id);
    if(old){added.set(m.topic+" "+m.title,old.id);ids.push(old.id);links.push(...topic.links);continue}
    const key=m.topic+" "+m.title;
    const reused=added.get(key);
    if(reused){m.id=reused;continue}
    if(boards.length>=48)throw Error("空间已满，请先整理或减少活动。");
    const parts:Kind[]=[...topic.parts];
    const cells=arrange(parts.map(k=>newCell(k)),0);
    const b=boardFrom({title:m.title,goal:m.title,cells,steps:recipe(cells),
      style:theme==="night"?"ink":theme==="linen"?"clay":"pine",at:Date.now(),label:"一起布置"});
    m.id=b.id;added.set(key,b.id);ids.push(b.id);boards.push(b);links.push(...topic.links);
  }
  const prof=profile22(original.profile);
  const start={...readStart22(original.start||"")};
  if(customize){
    start.theme="inherit";
  }
  if(next.timeStart)start.target="default";
  return {world:{...original,personal:next,boards,last:original.last||ids[0]||"",adaptive:learn&&original.adaptive,
    start:JSON.stringify(start),profile:JSON.stringify(prof)},
    desktop:{...desktop,theme,learn,shortcuts:!customize||!links.length?desktop.shortcuts:[...new Set([...links,...desktop.shortcuts].filter(k=>!!byId(k)))].slice(0,7)}};
}
export const description=(k:Topic)=>topics[k].parts.map(key=>panels[key][0]).join(" · ");
