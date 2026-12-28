import {capability39} from "./capabilities39";
import {listen37} from "./listen37";

type Option={op:string;domain:string;label:string};
type Input={goal:string;feedback?:string;recent:Option[];preferred?:string[];available:Option[]};
type Advice={ops:string[];why:string;aim?:"rest"|"layout"|"compare"|"learn";
  skill?:"ratio"|"average"|"percent";minutes?:number;quiet?:boolean};

// The host supplies a capability list for this workspace. Neither a model
// response nor the user's words may supply parameters, grants or a decision.
function valid(op:unknown):op is string{
  return typeof op==="string"&&capability39(op)?.kind==="action";
}

export function parseAdvice39(output:string,available:string[]):string[]{
  if(typeof output!=="string"||output.length>1024||!Array.isArray(available))return [];
  // A strict grammar also rejects duplicate keys, which JSON.parse alone loses.
  if(!/^\s*\{\s*"ops"\s*:\s*\[\s*"[a-zA-Z][\w-]{0,63}"(?:\s*,\s*"[a-zA-Z][\w-]{0,63}"){0,4}\s*\]\s*\}\s*$/.test(output))return [];
  try{
    const ops:string[]=JSON.parse(output).ops;
    return new Set(ops).size===ops.length&&ops.every(op=>valid(op)&&available.includes(op))?ops:[];
  }catch{return []}
}

// Each phrase contributes candidates in the order expressed. This vocabulary
// maps common tasks to existing entry points. Catalog labels and approved
// transitions can supply additional methods without an edit here.
const phrases:[RegExp,string[]][]=[
  [/搜索|检索|查找|搜一下|搜资料|搜论文|找.{0,6}(?:文献|资料|论文|文件)|找不到|不好找|search/i,["search"]],
  [/导入.{0,5}(?:文档|文件|资料)|pdf|文档解析|解析文件/i,["document"]],
  [/截图|看图|识图|图片识别|识别图片|ocr/i,["vision"]],
  [/运行已保存的窗口流程|复用窗口流程/,["runWindowRoute"]],
  [/运行已有跨应用流程|复用跨应用流程/,["runDeskRecipe"]],
  [/添加资料|保存资料|收集材料|新建笔记/,["resource"]],
  [/读(?:书|文|一|两|论文|资料)|阅读|看(?:文章|资料|论文)|读入数据|\bread\b/i,["read"]],
  [/长期研究|自主研究|持续研究|跟踪.{0,4}(?:课题|论文)|研究任务|文献追踪|定期研究/,["study"]],
  [/研究|综述|研读|总结|学习资料|整理资料|分析资料|research/i,["study"]],
  [/抛体|斜抛|拟合|物理实验|物理模拟/,["bench"]],
  [/算一下|计算(?!器)|数值|数据分析|算出|python/i,["calculate"]],
  [/代码|编程|编译|开发项目|调试|运行脚本|运行程序|跑测试|运行仿真|javascript/i,["experiment"]],
  [/数据表|表格|分组|统计|记账|记录实验|实验记录|csv|tsv/i,["table"]],
  [/日程|提醒|日历|待办|备忘|约会|会议安排|忘了提醒/,["agenda"]],
  [/计划|任务顺序|常用组合|安排步骤/,["plan"]],
  [/工作流|自动化|重复操作|一遍又一遍|每次都要/,["flow"]],
  [/(?<!带)界面|桌面布局|布局|工作区|工作空间|分屏|并排|切来切去|窗口太多/,["design"]],
  [/游戏|下棋|四子|连珠|陪我玩|一起玩|来一局|play a game/i,["play"]],
  [/绘图|画画|画图|绘画|矢量图|美术|图形创作|svg/i,["compose"]],
  [/讨论|问一下|聊聊|交流|解释|讲解|陪我聊|帮我理解|答疑/,["ask"]],
  [/记忆里|回想|回忆|还记得/,["recall"]],
  [/记住|记下来|帮我记着/,["remember"]],
  [/原生(?:应用|软件|程序)|桌面(?:应用|程序|软件)|带界面|带gui/i,["inventNative"]],
  [/构建原生|打包软件|生成可执行|打包应用/,["nativeBuild"]],
  [/创造软件|开发软件|写个软件|自制软件|做.{0,4}(?:软件|应用)|新软件/,["softwareBrief","invent"]],
  [/创建工具|自制工具|写.{0,6}工具|做.{0,6}工具|制作工具|换算工具|计算器/,["tool"]],
  [/使用工具|调用工具|运行工具|用已有工具/,["use"]],
  [/运行软件|使用软件|运行应用|打开应用/,["useSoftware"]],
  [/修复软件|改进工具|完善软件|工具出错/,["challengeChange","trialChange"]],
  [/跨应用|跨软件|跨程序|跨窗口|软件之间|来回复制|来回粘贴/,["assistTransfer"]],
  [/窗口操作|操作窗口|操作软件|控制软件|控制窗口|第三方软件/,["assistWindow"]],
  [/第三方程序|本地程序|外部程序|格式转换|解压缩|转码|git diff/i,["program"]],
  [/转换文档|导出报告|生成报告|生成文档|输出文件|导出表格/,["exchange"]],
  [/换电脑|跨设备|同步/,["syncNow"]],
  [/检查进步|模型评估|能力评估|验收模型|模型进步|能力提升/,["progressCheck"]],
  [/语音|说给我听/,["voice"]],
  [/验算回答|核对答案|核验回答/,["checkAnswer"]],
  [/训练模型|模型训练|训练权重|微调模型/,["trainNext","progressCheck"]],
  [/重复.{0,4}(?:窗口|软件)操作|窗口流程/,["assistWindow","windowSequence"]],
  [/测试兼容|兼容性/,["probeProgram"]],
  [/读项目文件|浏览项目文件|查看项目文件/,["readFiles"]],
  [/应用设计|需求引导|引导对话|初次规划/,["needStart"]],
  [/练习方法|演示操作|演示步骤|示范步骤|演示流程|教你操作/,["showWork"]],
  [/练习流程|模仿操作|练习操作/,["tryPractice"]]
];


// Negative phrases are checked before any use of history. A new, concrete
// request after a rejection is allowed to replace it.
const decline=/不(?:需要|想|必|用|要|再|喜欢|同意|愿意|合适|行|满意|方便|好用|继续|做|玩|看|读|写|学|改|练|算|聊|接受|认可|保存|保留)|(?<!识|区|特|分|类)别(?:再)?|拒绝|取消|撤销|到此为止|先不|算了|停止|没(?:用|有?帮助|有?改善)|无效|失败|跳过|以后再|保持原样|不要了|^dismiss$|^reject$|^failed$|^later$|\b(?:no|do not|don't|never|stop|cancel|reject)\b/i;
const change=/改成|换成|只想|只要|只需要|改为|换个|换一个|转而|只做|只用|仅用|只看|只读|只玩|只写|只聊|instead/i;
const resume=/继续|接着|沿用|照旧|照上次|按原来|按之前|还是原样|下一步|接下来|怎么办|有什么建议|resume|next step|continue/i;
const suppressQuiet=/(?:不(?:用|要|想|再|必|需要?|愿)?|别|取消|关闭|结束|停止|退出|无需)(?:再|现在|继续|开启|进入|那么|这么|太|一直|保持|要|我|刻意|让|处于|的|想)*(?:安静|勿扰|休息|静默|放松|睡觉|免打扰)|恢复(?:主动)?(?:提醒|建议|提示)|可以打扰|do(?:n't| not) (?:rest|stay quiet)/i;
const halt=/^(?:请|先|还是|现在|那|暂时|今天|我|你)*(?:不要了?|拒绝|不用了?|停止|算了|取消|撤销|暂停|停下|别继续|不想继续|不用继续|不要继续|保持原样|先别|没必要|暂不需要|就这样|不必了|不合适|不满意|不认可|没有帮助|到此为止|no|cancel|stop|reject|dismiss)(?:吧|了|啦|啊|这次|一下|操作|建议|再说|全部|所有)*$/i;
const quietWords=/安静|勿扰|免打扰|静默|想静静|想静一静|想一个人待|休息|放松|睡觉|别催|不要催|不.{0,4}催我|(?:别|停止|少|不|取消|暂停|关闭|避免)(?:用|要|再|想|被|来|总是|一直|出|主动|给我|推送|催|太多|你|任何|收到|这些|频繁|新的|的)*(?:打扰|打断|说话|出声|提醒|建议|通知|插话)|别烦|闭嘴|打扰我了|太吵|总被打断|通知太多|^interrupt$|\b(?:quiet|rest|do not disturb)\b/i;
function duration(text:string){
  if(/半(?:个)?小时/.test(text))return 30;
  if(/一刻钟/.test(text))return 15;
  const m=text.match(/(?:^|[^\d.-])(\d+|[零一二两三四五六七八九十]{1,3})\s*(分钟?|个?小时|minutes?|hours?)/i);
  if(!m)return;
  const n=m[1].replace(/两/g,"二");
  const digit=(s:string)=>"零一二三四五六七八九".indexOf(s);
  const [a,b]=n.split("十");
  const value=/^\d+$/.test(n)?Number(n):b===undefined?digit(a):(a?digit(a):1)*10+(b?digit(b):0);
  const minutes=value*(/小时|hour/i.test(m[2])?60:1);
  return minutes>0&&minutes<=240?minutes:undefined;
}
function target(text:string):Pick<Advice,"aim"|"skill">{
  if(/并排|布局|分屏|字号|字太小|字体太小|看不清|排版|窗口太多|切来切去|全屏|卡片|^layout$/i.test(text))return {aim:"layout"};
  if(/对比|对照|比较|比对|核对.{0,5}(?:数据|单位)|单位换算|换算单位|^readability$|\bcompare\b/i.test(text))return {aim:"compare"};
  if(/练习|出题|自测|教我|学(?:习|会)?|考考|复习|quiz|practice/i.test(text)){
    if(/百分|百分率|percent|%/i.test(text))return {aim:"learn",skill:"percent"};
    if(/平均|均值|average/i.test(text))return {aim:"learn",skill:"average"};
    if(/比例|比值|ratio/i.test(text))return {aim:"learn",skill:"ratio"};
  }
  return {};
}
function match(text:string,menu:Option[]){
  const hits:{index:number;ops:string[]}[]=[];
  for(const [pattern,ops] of phrases){
    const index=text.search(pattern);
    if(index>=0)hits.push({index,ops});
  }
  for(const item of menu){
    if(item.label.length<2||item.label.length>60)continue;
    const index=text.indexOf(item.label);
    if(index>=0)hits.push({index,ops:[item.op]});
  }
  return hits.sort((a,b)=>a.index-b.index).flatMap(hit=>hit.ops);
}

// Count actual adjacent transitions in this scope. There is no persistent
// state here, and unconfirmed history can only inform a requested suggestion.
function follow(recent:string[]){
  const last=recent.at(-1),counts=new Map<string,number>();
  for(let i=recent.length-2;i>=0;i--){
    const next=recent[i+1];
    if(recent[i]===last&&next!==last)counts.set(next,(counts.get(next)??0)+1);
  }
  return [...counts].filter(([,n])=>n>=2).sort((a,b)=>b[1]-a[1])[0]?.[0];
}

export function advise39(input:Input):Advice{
  const skip=(why:string):Advice=>({ops:[],why});
  const {goal,feedback=""}=input;
  if(typeof goal!=="string"||typeof feedback!=="string"||goal.length>1400||feedback.length>1400)
    return skip("请只选眼下的一件事。");
  const normalize=(s:string)=>s.normalize("NFKC").replace(/\p{Cf}/gu,"").trim();
  const original=normalize(goal),update=normalize(feedback);
  if([original,update].some(s=>listen37(s).sensitive))return skip("请先去掉私人信息，再决定是否继续。");
  const menu=input.available.filter(item=>valid(item.op));
  const source=update||original;
  const parts=(text:string)=>text.split(/[,，。.!！?？、;；\n]|(?:然后|再来|但是|不过|而是)|(?=只想|只要|只看|只读|只写|改成|换成|改为)/).map(s=>s.trim()).filter(Boolean);
  const clauses=parts(source),avoid=new Set<string>();
  const next:string[]=[];
  let declined=false;
  for(const clause of clauses){
    if(halt.test(clause)){
      next.length=0;
      declined=true;
      continue;
    }
    if(!suppressQuiet.test(clause)&&quietWords.test(clause)){
      const minutes=duration(source);
      return {ops:[],quiet:true,aim:"rest",...(minutes?{minutes}:{}),why:"先留一段安静时间。需要时再叫我。"};
    }
    if(decline.test(clause)||suppressQuiet.test(clause)){
      declined=true;
      for(const op of match(clause,menu))avoid.add(op);
    }else next.push(clause);
  }
  const explicit=next.join("，");
  const friction=listen37(explicit).friction;
  if(friction==="interrupt"&&!declined)return {ops:[],aim:"rest",quiet:true,why:"可以只暂缓主动建议，保留你设置的提醒。"};
  const candidates=next.flatMap(clause=>match(clause,menu));
  const recent=input.recent.slice(-96).map(item=>item.op);
  const domain=capability39(recent.at(-1))?.domain;
  // A concrete obstacle can suggest a different mechanism even when a person
  // cannot name the feature. Never replay a failing operation as a solution.
  if(!candidates.length&&!declined){
    if(/missing|缺少.{0,6}(?:工具|能力|功能)|没有合适.{0,3}工具|功能不够用/i.test(explicit))
      candidates.push(domain==="software"||domain==="native"?"softwareBrief":"tool");
    else if(/核对结果|结果不对|验收没过|答案不对|结果有问题/.test(explicit)){
      if(domain==="software"||domain==="repair"||domain==="native")candidates.push("challengeChange");
      else if(domain==="model"||domain==="companion")candidates.push("checkAnswer");
      else if(domain==="lab"||domain==="data")candidates.push("calculate");
    }else if(/没头绪|有什么功能|不知道怎么开始|没想好/.test(explicit))
      candidates.push("needStart");
  }
  if(friction==="find")candidates.unshift("search");
  if(friction==="repeat")candidates.unshift(domain==="desktop"?"assistWindow":domain==="handoff"?"assistTransfer":"flow");
  if(friction==="forget")candidates.unshift("agenda");
  const aim=target(explicit);
  if(friction==="switch"&&!aim.aim)aim.aim="layout";
  if(aim.aim==="layout"&&!candidates.includes("design"))candidates.unshift("design");
  const allowed=new Set(menu.map(m=>m.op).filter(op=>!avoid.has(op)));
  const choose=(items:string[])=>[...new Set(items.filter(op=>allowed.has(op)))].slice(0,5);
  const direct=choose(candidates);
  const preferred=choose(input.preferred??[]);
  const continuing=resume.test(explicit);
  const replace=change.test(source)||declined||update!=="";
  if(direct.length||aim.aim){
    // Explicit wording and order outrank habits. If the current request only
    // names an approved task, suggest its remaining steps on "continue".
    if(continuing&&!replace&&direct.length===1&&preferred.includes(direct[0])){
      const ops=preferred.slice(preferred.indexOf(direct[0]));
      return {...aim,ops,why:"这次可以从你点名的步骤接着做。"};
    }
    return {...aim,ops:direct,why:replace?"按你刚才的意思换个方法，先看看是否合适。":"按这次的目标安排，下一步由你选。"};
  }
  if(declined||change.test(source))return skip("先保持现状。");
  if(!source&&!preferred.length){
    // The host polls on a completed action, never because of idle time.
    // Restrict passive suggestions to the repeated next action, excluding
    // software, desktop, transfer, sync, training and persistence operations.
    const likely=follow(recent);
    if(likely&&allowed.has(likely)&&["read","search","study","experiment","calculate","bench","ask","play","compose","table"].includes(likely))
      return {ops:[likely],why:"这几次你常这样接着做，可按需选用。"};
  }
  if(!continuing||candidates.length)return skip("暂时没有合适的步骤。");
  const last=recent.at(-1);
  if(preferred.length){
    const start=last?preferred.indexOf(last)+1:0;
    const ops=preferred.slice(start);
    return ops.length?{ops,why:"上次你认可过这个顺序，可以从这里接着做。"}:skip("上次认可的步骤已经走完。");
  }
  const likely=follow(recent);
  if(likely&&allowed.has(likely))return {ops:[likely],why:"之前有几次你在这一步之后这样做，可以先试一次。"};
  return skip("还没有足够依据替你选下一步。");
}
