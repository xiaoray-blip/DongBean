import {listen37} from "./listen37";
import type {Kind} from "./living";
import type {Flow36,Step36} from "./draft36";
import type {Scene36} from "./scenes36";
import {days} from "./dayV2";

type Parsed=ReturnType<typeof listen37>;
type Friction=NonNullable<Parsed["friction"]>;
type Layout=NonNullable<Parsed["layout"]>;
type Question="edit"|"more"|"begin"|"recall"|"time"|"next"|"other"|"friction"|"style"|"clarify"|"ready";
type Prompt={id:Question;text:string;choices:string[];context?:{day:number;at?:string}};
export type Routine37={
  title:string;day:number;at:string;approx:boolean;flexible:boolean;steps:Step36[];
  mode?:Flow36["mode"];hint?:Step36;omitHint?:boolean;quiet?:boolean;problem?:Friction;
};
export type Dialogue37={
  edit?:{candidates:number[];at:string;approx:boolean;ready:boolean};more?:boolean;
  groups:Routine37[]; focus:number; pending?:Pick<Routine37,"day"|"at"|"approx"|"flexible">;
  answered:Question[]; uncertain:number; rounds:number; ready:boolean; note:string;
  quiet?:boolean;hidden?:boolean;layout?:Layout;loose:boolean;problem?:Friction;plain:boolean;
};
export function begin37():Dialogue37{
  return {groups:[],focus:0,answered:[],uncertain:0,rounds:0,ready:false,note:"",loose:false,plain:false};
}
function when(s:Pick<Routine37,"day"|"at"|"approx">){
  return [s.day?days[s.day]:"",s.at?(s.approx?"大约 ":"")+s.at:""].filter(Boolean).join(" ");
}
function prompt(id:Question,text:string,...choices:string[]):Prompt{return {id,text,choices}}
// Suggestions describe adjacent actions. They stay outside the draft until the person chooses one.
const nearby:Partial<Record<Kind,string[]>>={
  library:["做笔记","对照数据"],dev:["查资料","记录实验结果"],record:["整理数据","查文献"],
  data:["写总结","看资料"],records:["做表格","列个清单"],pad:["查资料","列个清单"],
  board:["看资料","做笔记"],talk:["记待办","做笔记"],player:["做笔记","和咚豆讨论"],
  web:["做笔记","看视频"],life:["列个清单","做个记录"],todo:["写总结","看资料"]
};
function nextQuestion(s:Dialogue37):Prompt{
  const g=s.groups[s.focus],all=s.groups;
  if(s.edit){
    const labels=s.edit.candidates.map(i=>when(all[i])||all[i].title);
    return prompt("edit","你想把哪一次改到 "+s.edit.at+"？"+labels.join("，还是 ")+"？",...labels,"先不改了");
  }
  if(s.more)return prompt("more","还有哪些时候你会用到电脑？刚才没提到的事，也可以说给我听。","时间不固定","就这些");
  if(s.ready)return prompt("ready",g?"我先把刚才聊到的事排给你看。哪里不合适，直接告诉我就好。":"先给你留一张空白桌面。以后想聊的时候，我还在这里。");
  if(g&&s.pending)return prompt("other","到了"+when(s.pending)+"，你一般在忙什么？","记不清了","先跳过");
  if(!g){
    if(s.pending)return prompt("begin","那就从"+(when(s.pending)||"有空的时候")+"说起。你会先打开什么，或者做点什么？","记不清了");
    if(s.uncertain===1)return prompt("recall","没关系。还记得上次关电脑前，最后看了什么吗？","一篇文章","一段视频","一份表格","还是想不起来");
    if(s.uncertain>1)return prompt("recall","我们也可以从现在聊起。今天有空坐一会儿，你更想做点什么？","看看新鲜事","学点东西","随便放松一下","先不聊了");
    if(s.loose)return prompt("recall","那就不按钟点来。最近一次打开电脑时，你碰巧在做什么？","看一段视频","写点东西","查资料","记不清了");
    return prompt("begin","平时打开电脑，你会先做点什么呀？","记不太清了","每天都不一样");
  }
  const last=g.steps.at(-1)!;
  if(!last.kind&&!s.answered.includes("clarify"))return prompt("clarify","说到「"+last.label+"」，在电脑上你通常怎么做这件事？","查资料","做个记录","只想留个提醒","先跳过");
  if(!g.at&&!g.flexible&&!s.loose&&!s.answered.includes("time")&&all.length===1)
    return g.day?prompt("time",days[g.day]+"一般哪个时段会"+g.title+"？没有固定时间也可以。","上午","午休时","晚上","时间不固定"):
      prompt("time","你通常在什么时候"+g.title+"？说个大概就行。","工作日上午","午休时","晚上","时间不固定");
  const day=when(g);
  if(g.steps.length===1&&all.length===1&&!s.answered.includes("next"))
    return prompt("next",(day?day+"，":"")+"你会"+last.label+"。还会顺手做点什么吗？",
      ...(last.kind&&nearby[last.kind]||[]),"就这一件","暂时想不起来");
  if(!s.answered.includes("other")&&all.length<3&&!(all.some(x=>x.day===2)&&all.length>1)){
    if(s.loose)return prompt("other","换个情境聊聊。除了「"+g.title+"」，你还常用电脑做什么？","偶尔看视频","写写东西","没有别的了");
    if(all.length===1&&g.at&&g.at<"17:00")return {
      ...prompt("other","等到傍晚或晚上，再打开电脑时你会做些什么？","晚上看视频","晚上继续做这件事","晚上很少用","时间不固定"),
      context:{day:g.day,at:"20:00"}
    };
    return g.day===2?
      {...prompt("other","换到工作日呢，通常会做些什么？","和平时一样","工作日查资料","工作日很少用"),context:{day:1}}:
      {...prompt("other","周末或休息的时候，用电脑的方式会有什么不同？","和平时一样","周末听音乐","周末看看视频","周末很少用"),context:{day:2}};
  }
  if(!s.problem&&!s.answered.includes("friction"))
    return prompt("friction","做这些事的时候，哪一步最让你觉得麻烦？","经常来回切窗口","总在找资料","容易忘了下一步","目前挺顺手");
  if(s.quiet===undefined&&!s.layout&&!s.answered.includes("style"))
    return prompt("style","忙起来的时候，你喜欢怎样的桌面？","一次只看一件事","需要的东西并排放","下次接着上次","安静一点就好");
  return prompt("ready","我有个想法。先按你说的安排摆一摆，看看用起来顺不顺手。");
}
export function question37(s:Dialogue37):Prompt{
  const p=nextQuestion(s);
  return s.note?{...p,text:s.note+" "+p.text}:p;
}
function group(day=0,at="",approx=false,flexible=false):Routine37{
  return {title:"",day,at,approx,flexible,steps:[]};
}
const editTime=/改到|改成|改为|挪到|调整到|换到|调到|移到/;
function matches37(s:Dialogue37,source:string,indices=s.groups.map((_,i)=>i)){
  // Match the original slot. The destination after “改到” must never select the source.
  const parsed=listen37(source);
  const day=parsed.day??parsed.events[0]?.day;
  const at=parsed.at??parsed.events[0]?.at;
  const band=(time:string)=>time<"12:00"?0:time<"17:00"?1:2;
  const approx=parsed.approx??parsed.events[0]?.approx;
  const byTitle=indices.filter(i=>source.includes(s.groups[i].title));
  let slots=byTitle.length?byTitle:indices;
  if(day!==undefined)slots=slots.filter(i=>s.groups[i].day===day);
  if(at)slots=slots.filter(i=>{
    const time=s.groups[i].at;
    return time&&(approx?band(time)===band(at):time===at);
  });
  return byTitle.length||at||day!==undefined?slots:[];
}
export function continue37(s:Dialogue37):Dialogue37{
  return {...s,ready:false,more:!!s.groups.length,edit:undefined,pending:undefined,note:"",rounds:0,uncertain:0};
}
const uncertain=/记不太?清|想不起|不太?知道|不知道|没想好|不太?确定|说不上|想不到/;
const nothing=/^(?:先跳过|没有|没有了|没有别的了?|没别的|就这一件|就这些|就这样|和平时一样|没什么不同|没啥区别|(?:晚上|周末|工作日)?(?:很少用|不用电脑|不开电脑)|先这样吧?)[啊啦呢。！!]*$/;
const flex=/每天都不一样|没准儿|随缘|时间不固定|没规律/;
const wantsPreview=/^(?:先|请|你|帮我|就)?(?:看看方案|给我看看|先看看|预览|就这些|够了|不用再问了|先这样吧?|先不聊了|你来安排|就按这个来)[。！!]*$/;
export function answer37(before:Dialogue37,raw:string):Dialogue37{
  const input=raw.trim().slice(0,650),r=listen37(input);
  if(!input)return before;
  if(r.sensitive)return {...before,note:"这段可能包含私人信息，我没有放进草稿。"};
  const s=structuredClone(before),asked=question37(before),q=asked.id;
  s.more=false;
  s.rounds++;s.note="";
  if(r.decline||wantsPreview.test(input)){delete s.edit;s.ready=true;return s}
  if(s.edit){
    const edit=s.edit;
    if(!/先跳过|先不改了|取消|不用改/.test(input)){
      const pick=asked.choices.indexOf(input);
      const hits=pick>=0?[edit.candidates[pick]]:matches37(s,input,edit.candidates);
      if(hits.length!==1){s.note="还没改动原来的安排。";return s}
      s.focus=hits[0];
      Object.assign(s.groups[s.focus],{at:edit.at,approx:edit.approx,flexible:false});
    }
    s.ready=edit.ready;delete s.edit;return s;
  }
  const skip=nothing.test(input),unknown=r.uncertain||uncertain.test(input);
  const loose=r.loose||flex.test(input);
  const patchTime=editTime.test(input);
  const correcting=s.ready||patchTime;
  const source=input.split(editTime)[0];
  const matches=matches37(s,source);
  const atEdit=r.at??r.events[0]?.at;
  if(patchTime&&matches.length>1&&atEdit){
    s.edit={candidates:matches,at:atEdit,approx:!!(r.approx??r.events[0]?.approx),ready:s.ready};
    s.ready=false;return s;
  }
  if(correcting&&matches.length===1)s.focus=matches[0];
  const target=s.groups[s.focus];
  if(r.hidden!==undefined)s.hidden=r.hidden;
  const localQuiet=r.events.some(e=>e.quiet!==undefined);
  if(r.quiet!==undefined&&!r.events.length&&(r.day!==undefined||r.at||/这条|这次/.test(input))){
    const hits=/这条|这次/.test(input)&&target?[s.focus]:matches;
    if(!hits.length){s.note="这个时段还没有安排，我先保留其他时间的设置。";return s}
    for(const i of hits)s.groups[i].quiet=r.quiet;
    s.note="只改了这段时间的陪伴方式。";return s;
  }
  if(r.quiet!==undefined&&!localQuiet)s.quiet=r.quiet;
  const layout=r.layout??(/一次只看一件事|只想专心|只看一个|单页/.test(input)?"focus":/并排|分屏/.test(input)?"side":/接着上次/.test(input)?"last":undefined);
  const localLayout=layout==="side"&&r.events.length>1&&!r.events.some(e=>e.separate);
  if(layout&&!localLayout){
    if(target&&correcting&&["side","cards","focus"].includes(layout)&&!/都|所有/.test(input))target.mode=modeFor(layout);
    else s.layout=layout;
  }
  if(/简洁|简单点|清爽|极简|静态|不喜欢动画/.test(input))s.plain=true;
  const problem=r.friction??(/忘了下一步/.test(input)?"forget":/来回切/.test(input)?"switch":/总在找资料/.test(input)?"find":/挺顺手/.test(input)?"none":undefined);
  if(problem&&!(localQuiet&&problem==="interrupt")&&!(problem==="none"&&q!=="friction")){
    if(target&&(correcting||s.groups.length===1))target.problem=problem;
    s.problem=problem;
  }
  if(target&&/不要.{0,5}(?:清单|笔记|手记|提醒|建议)|只保留我说的|别加|取消建议/.test(input)){
    target.omitHint=true;delete target.hint;
    s.note="好，我把补充的步骤收起来。";return s;
  }
  if(correcting&&target&&(/这条(?:先)?不要|不要这条|删掉这条|取消这条|去掉这条|这条删掉/.test(input)||/取消|删掉|去掉|不再|不要了/.test(input)&&s.groups.some(g=>input.includes(g.title)))){
    s.groups.splice(s.focus,1);s.focus=Math.max(0,s.groups.length-1);s.ready=!!s.groups.length;
    s.note="已经从草稿里拿掉「"+target.title+"」。";return s;
  }
  if(unknown)s.uncertain++;
  if(skip||unknown)s.pending=undefined;
  const onlyPrefs=(!!problem||!!layout||r.quiet!==undefined||s.plain!==before.plain)&&!r.events.length;
  const same=/继续做这件事|和平时一样|跟平时一样/.test(input);
  const events=skip||same||onlyPrefs||unknown&&!r.events.some(e=>e.kind)?[]:r.events;
  if(loose&&!events.length){
    if(!target||q==="time")s.loose=true;
    if(target&&(q==="time"||correcting)){target.at="";target.approx=false;target.flexible=true}
  }
  const timeOnly=!events.length&&(r.day!==undefined||r.at!==undefined)&&!loose&&!skip&&!same&&!onlyPrefs&&!unknown;
  if(timeOnly){
    if(!target){
      const old=s.pending;
      s.pending={day:r.day??old?.day??0,at:r.at??old?.at??"",approx:!!r.approx,flexible:false};
    }else if(q==="other"&&!patchTime&&!s.ready){
      s.pending={day:r.day??s.pending?.day??asked.context?.day??target.day,at:r.at??s.pending?.at??"",approx:!!r.approx,flexible:false};
      s.note="这个时段我还不清楚你会做什么。";
    }else{
      target.at=r.at??target.at;target.day=r.day??target.day;target.approx=r.approx??false;target.flexible=false;
    }
  }
  if(same&&target&&/晚上继续/.test(input)){
    const copy=structuredClone(target);copy.at="20:00";copy.approx=true;
    if(s.groups.length<24){s.groups.push(copy);s.focus=s.groups.length-1}
  }
  if(events.length&&patchTime&&target&&events.every(e=>target.steps.some(step=>e.label.includes(step.label)||step.label.includes(e.label)))){
    const first=events[0];target.at=first.at??target.at;target.day=first.day??target.day;target.approx=!!first.approx;
  }else if(events.length){
    const baseline=s.pending;s.pending=undefined;
    let current=target;
    for(const [i,event] of events.entries()){
      const label=event.label.replace(/[\p{Cc}\p{Cf}<>]/gu,"").trim().slice(0,34);
      if(!label)continue;
      const responding=i===0&&(q==="other"||q==="more")&&!baseline;
      const context=responding&&!loose&&event.day===undefined?asked.context:undefined;
      const day=event.day??(i===0?baseline?.day??context?.day:undefined)??(q==="more"&&i===0?0:current?.day??0);
      const at=event.at??(i===0?baseline?.at||context?.at:undefined);
      const separate=!current||i===0&&!!baseline||event.separate||responding||
        day!==current.day||!!at&&at!==current.at||i===0&&/另外|另一件|单独|另开/.test(input);
      if(separate){
        if(s.groups.length===24){s.note="最多可以安排 24 段，后面的先留到下一次。";break}
        current=group(day,at??"",event.at?!!event.approx:i===0&&!!(baseline?.approx||context?.at),!at&&(loose||s.loose));
        current.title=label;s.groups.push(current);s.focus=s.groups.length-1;
      }
      if(localLayout)current.mode="grid";
      if(event.quiet!==undefined)current.quiet=event.quiet;
      if(current.steps.length===32){s.note="这一段已经有 32 步了。";break}
      if(q==="clarify"&&i===0&&current.steps.at(-1)?.kind===""){
        const prev=current.steps.at(-1)!;prev.kind=event.kind||"todo";
        continue;
      }
      if(!current.steps.some(step=>step.kind===event.kind&&step.label===label))
        current.steps.push({kind:event.kind,label});
    }
  }
  const dayWithoutTime=q==="time"&&timeOnly&&!r.at&&r.day!==undefined;
  if(q!=="begin"&&q!=="recall"&&!dayWithoutTime&&(!timeOnly||!s.pending)&&!s.answered.includes(q))s.answered.push(q);
  if(s.groups.length&&s.pending)s.note="";
  if(!s.groups.length&&!s.pending&&!loose&&!s.uncertain&&!s.note)s.uncertain=1;
  if(!s.groups.length&&s.uncertain>2)s.note="不用勉强想，可以先用空白桌面。";
  if(s.groups.length&&(nextQuestion(s).id==="ready"||s.rounds>=9))s.ready=true;
  return s;
}

type Start=Scene36["start"];
function modeFor(layout?:Layout):Flow36["mode"]{
  return layout==="focus"?"single":layout==="cards"?"cards":"grid";
}
const supports={pad:"随手记下要点",todo:"把下一步留在清单里",library:"让常用资料留在手边",data:"对照数据",record:"记录实验结果"} as const;
type Support=keyof typeof supports;
function suggested(g:Routine37,problem?:Friction):Step36|undefined{
  if(g.omitHint||g.steps.length>=32)return;
  if(g.hint)return g.hint;
  const types=g.steps.map(s=>s.kind);
  if(types.every(k=>k==="player"||k==="game"))return;
  const extra:Support|undefined=problem==="find"?"library":problem==="forget"?"todo":problem==="repeat"?"todo":undefined;
  if(extra&&!types.includes(extra))return {kind:extra,label:supports[extra]};
}
const tasks37:Partial<Record<Kind,string>>={
  library:"阅读资料",dev:"写代码",data:"分析表格",record:"做实验记录",pad:"写文档",
  board:"绘制图像",records:"管理数据",game:"玩游戏",player:"观看影音",web:"浏览网页",
  life:"安排日程",todo:"整理待办",talk:"讨论问题",terminal:"使用终端",forge:"创建工具"
};
const difficulty37:Record<Friction,string>={
  forget:"容易忘记下一步",find:"经常找不到资料",switch:"经常需要切换窗口",
  interrupt:"不想被打扰",repeat:"经常需要重复操作",none:"目前用得顺手"
};
export function hintRequest37(g:Routine37,problem=g.problem){
  // Local category names only. No interview text, file names, times or profile data.
  const active=g.steps.map(s=>s.kind);
  const tasks=active.map(k=>k&&tasks37[k]||"其他活动");
  const choices=(Object.keys(supports) as Support[]).filter(k=>!active.includes(k))
    .map(k=>k+" "+supports[k]);
  return "请为正在使用电脑的人选一个能少走一步的小工具。正在做的事是"+tasks.join("、")+
    "，"+(problem?difficulty37[problem]:"想找一个有用的配套工具")+
    "。只从下列工具中选最合适的一项，返回唯一的英文代号，不要解释。可选 "+choices.join("、")+"。";
}
export function acceptHint37(g:Routine37,reply:string):Step36|undefined{
  if(reply.length>180)return;
  try{
    const code=reply.trim();
    const r=Object.hasOwn(supports,code)?{kind:code}:JSON.parse(code);
    if(!r||typeof r!=="object"||Object.keys(r).length!==1||typeof r.kind!=="string"||!Object.hasOwn(supports,r.kind))return;
    const kind=r.kind as Support;
    if(g.steps.some(s=>s.kind===kind))return;
    return {kind,label:supports[kind]};
  }catch{return}
}
export function proposal37(s:Dialogue37){
  const reasons:string[]=[];
  const flows:Flow36[]=s.groups.map(g=>{
    const problem=g.problem??s.problem;
    const extra=suggested(g,problem);
    const steps=g.steps.map(v=>v.kind?{...v}:{kind:"todo" as Kind,label:v.label});
    if(extra)steps.push(extra);
    const mode=g.mode??(s.layout&&["focus","side","cards"].includes(s.layout)?modeFor(s.layout):
      steps.length===1||s.quiet&&problem!=="switch"?"single":steps.length>3?"cards":"grid");
    const why=mode==="grid"?(problem==="switch"?"把经常切换的内容并排，省去来回切窗口。":"把相关的步骤放在一起，方便随时对照。"):
      mode==="single"?(steps.length>1?"每次只看当前一步，做完再切换。":"只留下这一件事，给它整块屏幕。"):mode==="cards"?"每一步做成一张卡，按自己的节奏来。":"按你选的方式排列。";
    const source=g.approx?"时间先按大概填了，可以改。":"";
    const addition=extra?"我建议加一步「"+extra.label+"」。":"";
    const uncertain=g.steps.some(e=>!e.kind)?"我还不确定怎样做这件事，先建议用一条待办。":
      g.steps.some(e=>e.kind==="talk"&&!/一起讨论|和咚豆/.test(e.label))?"这里能和我一起准备内容，外部消息仍由你处理。":
      g.steps.some(e=>e.kind==="game")?"这里可以一起玩四子连珠。":"";
    reasons.push([source,g.quiet?"这个时段我会保持安静。":"",addition,uncertain,why].join(""));
    return {title:g.title,at:g.at,day:g.day,mode,level:g.quiet===true?0:-1,steps};
  });
  const timed=flows.filter(f=>f.at);
  const start:Start=s.layout==="last"?"last":((s.layout==="timed"&&timed.length>0)||(timed.length>1&&!s.loose))?"schedule":"desk";
  const level=s.quiet||s.problem==="interrupt"?0:s.quiet===false?3:2;
  return {flows,reasons,level,start:start as Start,dock:false,hidden:s.hidden,motion:!(s.plain||level===0)};
}
