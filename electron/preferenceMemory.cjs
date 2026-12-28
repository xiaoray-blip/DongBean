"use strict";

// Pure projection over confirmed category counters. Never send a saved question,
// user text, item identifier or transcript to either the model or the trainer.
const signals=require("./feedbackSignals.cjs");
const apps={
  study:"阅读资料|阅读材料|阅读文档|看资料|读资料|看书|读书|阅读|读文档|看文档|读论文|看论文|研读|读材料|看材料",
  code:"编写代码|写代码|编程|写程序|代码|开发|敲代码",
  home:"做笔记|记笔记|写笔记|整理笔记|笔记|整理待办|待办",
  lab:"记录实验|实验记录|实验",physics:"做表格|制作表格|整理表格|制表|表格|数据表|分析数据|数据分析",
  room:"讨论问题|聊天|讨论|聊一聊",studio:"绘图创作|绘图|画画|画图|绘画",
  media:"看视频|观看影音|看电影|看影片|视频|影音|观影",play:"下棋|棋局",
  browse:"查资料|查找资料|搜索资料|搜资料|检索资料|浏览网页|上网|网页|搜索|检索"
};
const periods={morning:"上午|早上|早晨",afternoon:"下午|午后",evening:"晚上|晚间",night:"深夜或凌晨"};
const days={weekday:"工作日|周一到周五|平日",weekend:"周末|双休日|周六周日"};
const modes={
  grid:"并排|并排显示|并列|网格|平铺|分屏|左右对照",single:"单步|单窗|单窗口|单个窗口|一步一步|一次一步|一次只看一步|一次只展示当前一步|单屏",
  cards:"卡片|卡片式",float:"浮动|自由浮动|自由窗口",plane:"画布|自由画布",swipe:"滑动|上下滑动",desktop:"传统桌面|桌面"
};
const voice={brief:"简短|简洁|简明|精简|短句|先给重点|重点",steps:"分步骤|分步|按步骤|一步一步|步骤",example:"先举例|举例|例子|示例"};
const personality={warm:"温和|温柔|暖心",precise:"严谨|精确|精准|直接",bright:"轻快|轻松",curious:"好奇|先提问|先问"};
const theme={video:"视频",music:"音乐",game:"游戏",read:"阅读",learn:"学习",tool:"实用工具",design:"设计",
  photography:"摄影",science:"科普",weather:"天气",travel:"旅行",sports:"运动",food:"美食"};
const label=(dict,id)=>dict[id].split("|")[0];
const match=(dict,q)=>Object.keys(dict).filter(id=>dict[id].split("|").some(term=>q.includes(term)));
const unique=items=>[...new Set(items)];
const appList=parts=>parts.map(id=>label(apps,id));
const ordered=items=>"先"+items.join("，再");
const scoped=new Set(["sequence","time","calendar","visit","layout","rate","quiet","failed"]);

// Use the original question for holdout/lineage checks. Make the target
// independently meaningful even if several routines have the same layout.
// Votes are evidence about a category, never about a proposed technique.
function target(row,type,parts,value){
  const task=scoped.has(type)?appList(parts).join("、"):"";
  switch(type){
    case "sequence":return parts.length>1?ordered(appList(parts))+"。":task+"的安排曾有帮助。";
    case "time":return task+"通常安排在"+label(periods,value)+"。";
    case "calendar":return task+"通常安排在"+label(days,value)+"。";
    case "visit":return "常在"+label(periods,value)+"使用"+task+"的工具。";
    case "layout":return task+"时用"+label(modes,value)+"布局。";
    case "quiet":return task+"时保持安静，等我求助。";
    case "failed":{
      const issue={interrupt:"打扰过多",layout:"布局不合适",missing:"步骤不完整"}[value];
      return task+"时曾反馈"+issue+"。"+row.answer;
    }
    case "rate":return (value==="up"?"倾向保留":"倾向减少推荐")+task+"的入口。";
    case "theme":return (value==="up"?"偏好":"不太喜欢")+theme[parts[0]]+"类推荐。";
    case "engine":{
      const scope=row.question.match(/我想(.+?)时可以/)?.[1];
      if(scope)return scope+"时，我对以往帮助的评价"+(value==="up"?"较好":"偏负面")+"。";
      return row.answer;
    }
    case "scene":return row.answer.replace("可以沿用之前保留的选择，","");
    case "cycle":return row.answer.replace("可以先试试这个办法。","");
    default:return row.answer;
  }
}
function facts(state){
  const data={rows:Array.isArray(state?.rows)?state.rows.filter(r=>r&&typeof r.key==="string"&&r.key.length<=128):[]};
  const typed=new Map();
  for(const row of data.rows)typed.set(row.key,typed.has(row.key)?null:row);
  data.rows=data.rows.filter(r=>typed.get(r.key));
  const result=[];
  // Keep only one interpretation of a slot. An ambiguous old entry should
  // never be selected just because its counter is larger.
  const seen=new Set(),conflicts=new Set();
  for(const row of signals.candidates(data)){
    const [type,...parts]=row.key.split(":");
    const source=typed.get(row.key);
    const value=type==="theme"||type==="engine"?(source.up>source.down?"up":"down"):source.value;
    const scope=scoped.has(type)?[type,...parts.slice().sort()].join(":"):row.key;
    if(seen.has(scope))conflicts.add(scope);
    seen.add(scope);
    result.push({...row,answer:target(row,type,parts,value),type,parts,value,scope});
  }
  return result.filter(r=>!conflicts.has(r.scope));
}
function trainingRows(state){
  const questions=new Set(),answers=new Set(),out=[];
  for(const {key,engine,question,answer,confidence,count} of facts(state)){
    if(questions.has(question)||answers.has(answer))continue;
    questions.add(question);answers.add(answer);
    out.push({key,engine,question,answer,confidence,count});
  }
  return out;
}

const engineDefaults={
  companion:[],needs:["sequence","time","calendar","quiet","rate"],personalization:["rate","visit","level","scene"],
  design:["rule","layout","scene","cycle:layout"],study:["cycle:compare","study"],learning:["cycle:learn","study"],
  workflow:["method","sequence","quiet"],planning:["time","calendar","sequence"],projects:["method","sequence","time"],
  research:["cycle:compare","study","browse"],software:["code","method"],tools:["rate","method"],
  refine:["failed","method"],vision:["studio","cycle:compare"],webAssistant:[],plugins:[],crawler:[],official:[],
  themes:["theme"],recommendations:["theme"]
};
const generalStyle=new Set(["voice","personality","level"]);
const web=new Set(["webAssistant","plugins","crawler","themes","official","recommendations"]);
const topicTests={
  voice:/回答(?!选项|问题|编号|字母|原文|甲|乙)|答复|表达方式|说话方式|组织语言|措辞|详略|讲解|解释方式|回复|答题风格/,
  personality:/语气|口吻|性格|态度|说话风格/,
  layout:/摆放|布局|排布|排列|安排窗口|窗口.{0,5}(摆|安排|放|排)|分屏|并排|卡片|平铺|单窗|网格/,
  quiet:/打扰|安静|免打扰|主动.{0,3}(提示|提醒|介入)|提醒.{0,3}(方式|频率)/,
  level:/参与|介入|主动性|帮忙程度|协助程度|打扰|主动.{0,3}(帮忙|提示|提醒)/,
  time:/时段|时间段|什么时候|何时|哪个时间|什么时间|几点|早上|上午|下午|中午|晚上|凌晨|傍晚|清晨|晚间|午后/,
  calendar:/日子|哪些天|哪几天|哪类日|哪种日|工作日.{0,6}周末|周末.{0,6}工作日/,
  visit:/常用|常打开|打开|访问|使用|用.{0,4}(应用|工具|软件)|去哪个/,
  sequence:/顺序|先后|依次|第[一二三四1-4](步|个|项|件|道|位|环)|优先|首先|先.{0,8}(做|干|看|用|完成|开始|哪|是|选|读|打开|写|查|记)|最后|开头|起步|起手|接着|之后|然后|下一步|排在前|在前面|更靠前|从哪|开场|谁先|哪.{0,3}(先|在前)/,
  rate:/入口|推荐.{0,4}(软件|应用|工具)|喜欢.{0,4}(应用|工具|软件)/,
  theme:/主题|兴趣|爱好|感兴趣|推荐内容|内容推荐|喜欢.{0,6}(内容|类别)|偏爱.{0,6}(内容|类别)/,
  rule:/排列规则|工具.{0,3}规则|右侧|左侧|右边|左边/,
  failed:/不合适|失败|不顺手|不合用/,
  "scene:tone":/配色|界面颜色|色调|主题色/,"scene:scale":/显示比例|字号|字体大小|缩放/,
  "scene:motion":/动画|动效/,"scene:dense":/密度|间距|疏密|紧凑|宽松/,
  "cycle:rest":/休息|暂停/,"cycle:learn":/练习|做题|答题方法/,"cycle:compare":/比较|比对|对照|对比/
};
function topics(q){
  return Object.keys(topicTests).filter(k=>topicTests[k].test(q));
}
function matches(row,keys){
  return keys.includes(row.type)||keys.includes(row.key);
}
function relevant(rows,engine,q,hits,tags){
  const defaults=engineDefaults[engine];
  const themes=match(theme,q);
  const overview=engine==="companion"&&/我.{0,4}(哪些|什么).{0,4}(偏好|习惯)|我的.{0,4}(偏好|习惯).{0,4}(有哪些|是什么)/.test(q);
  // Do not fill a task-specific request with unrelated high-confidence
  // service memories just because those tasks share an engine.
  const matchesGoal={compare:/对照|比对|比较|差异|表格|核对/,study:/学习|阅读|练习|笔记|研读/,
    media:/视频|影音|选段|播放/,create:/制作|工具|创作|清单/,focus:/专注|安静|不打扰/};
  const requested=Object.keys(matchesGoal).filter(kind=>matchesGoal[kind].test(q));
  function priority(r){
    if(r.type==="engine")return r.engine===engine?5:0;
    if(r.type==="theme")return defaults.includes("theme")||tags.includes("theme")?themes.includes(r.parts[0])?8:4:0;
    if(web.has(engine)&&!generalStyle.has(r.type))return 0;
    if(r.type==="service"){
      const kind=r.parts[0];
      if(requested.length)return requested.includes(kind)?7:0;
      return r.engine===engine||engine==="needs"||overview?2:0;
    }
    // Corrections about this exact task must survive the four-item prompt
    // cap, ahead of timing, calendar, layout and other routine suggestions.
    if(r.type==="failed"&&hits.length&&hits.every(id=>r.parts.includes(id)))
      return new Set(r.parts).size===hits.length?12:11;
    if(matches(r,tags)&&(!scoped.has(r.type)||hits.length&&hits.every(id=>r.parts.includes(id))))return 10;
    if(generalStyle.has(r.type))return 5;
    if(scoped.has(r.type)){
      if(hits.length)return hits.every(id=>r.parts.includes(id))?8:0;
      if(r.parts.some(id=>defaults.includes(id)))return 2;
    }
    return matches(r,defaults)?3:overview?1:0;
  }
  return rows.map(row=>({row,rank:priority(row)})).filter(x=>x.rank)
    .sort((a,b)=>b.rank-a.rank).map(x=>x.row);
}
function pack(rows,answer){
  const keys=[],sentences=[];
  const intro="过往偏好仅供参考，以本次要求为准，不代表操作授权。";
  let size=intro.length;
  for(const r of rows){
    const prefix={voice:"回答方式",personality:"语气",level:"参与程度",cycle:"认可的方法",scene:"显示设置"}[r.type];
    const text=(prefix?prefix+"为":"")+r.answer;
    if(size+text.length>180)continue;
    keys.push(r.key);sentences.push(text);
    size+=text.length;
    if(keys.length===4)break;
  }
  return {context:keys.length?intro+sentences.join(""):"",keys,...(answer?{answer}:{})};
}

// A result may be shortened to an explicitly offered alternative, never to
// arbitrary text copied from the request. Reject conflicting or missing labels.
const shortForm=/(?:只|仅)(?:需|要|能|用|允许)?(?:回答|回复|写出|给出|输出|返回|选择|说出|填入|答|写|说|选|填|给)/;
const choiceLabel=/([A-Fa-f甲乙丙丁戊己1-6])(?:代表|表示|是|为|指|[.、:=()】])/g;
// Alternatives may be before or after the formatting instruction. Keep
// them separate from aliases appearing in the description of the task.
function alternatives(q){
  const suffix=q.includes("?")?q.slice(q.indexOf("?")+1):q;
  const quotes=[...suffix.matchAll(/[“「『"']([^”」』"'\n]{1,32})[”」』"']/g)];
  if(quotes.length>=2)return quotes.map(m=>m[1]);
  const tail=suffix.split(shortForm).join("。");
  for(const part of tail.split(/[。?!;；\n]|如果|没有依据|否则|无依据|若/).reverse()){
    if(!/还是|或|[、/|]/.test(part))continue;
    const terms=part.replace(/^(?:选项|候选项)?[:：]/,"").split(/还是|或者?|[、,，/|]/);
    return terms.map(x=>x.replace(/^[“「『"'(【:]+|[”」』"')】]+$/g,""));
  }
}
function choose(q,dict,value,standard,orderedIds){
  const labels=[...q.matchAll(choiceLabel)].filter(m=>!/[甲乙丙丁A-F]、[甲乙丙丁A-F]/.test(q.slice(m.index,m.index+3)));
  const [body,tail=""]=q.split(shortForm);
  const options=tail.split(/[。.?！!;；\n]|如果|没有|否则|无依据|若|不确定|不知道/)[0];
  if(labels.length>=2){
    const choices=labels.map((entry,i)=>{
      const start=entry.index+entry[0].length,end=labels[i+1]?.index??q.length;
      const part=q.slice(start,end).split(shortForm)[0].split("。")[0];
      const ids=match(dict,part).sort((a,b)=>position(dict,a,part)-position(dict,b,part));
      return {label:entry[1],ids,term:part.replace(/^[“「『"']+|[”」』"',、;；]+$/g,"")};
    });
    if(unique(choices.map(x=>x.label)).length!==choices.length||choices.some(x=>!x.ids.length))return;
    const found=choices.filter(x=>x.ids.length>1?
      orderedIds&&x.ids.join(":")===orderedIds.join(":"):x.ids[0]===value);
    if(found.length!==1)return;
    if(/原文|原词|原样/.test(options))return dict[value]?.split("|").find(t=>t===found[0].term);
    return found[0].label;
  }
  if(labels.length||/(?:字母|编号|序号|[甲乙丙丁A-F].{0,3}[甲乙丙丁A-F])/.test(options))return;
  const terms=alternatives(q);
  if(terms){
    const selected=dict[value]?.split("|").filter(t=>terms.includes(t))||[];
    if(selected.length===1)return selected[0];
    return;
  }
  if(value&&(/选项|原文|原词|原字|原样/.test(options)||body.includes("还是"))){
    const aliases=dict[value].split("|").filter(term=>body.includes(term));
    const exact=aliases.filter(t=>!aliases.some(other=>other!==t&&other.includes(t)));
    if(exact.length===1)return exact[0];
    return;
  }
  return standard;
}
function position(dict,id,text){
  return Math.min(...dict[id].split("|").map(term=>text.indexOf(term)).filter(i=>i>=0));
}
function sequenceSlot(body,parts,hits){
  if(/顺序|先后|依次/.test(body)&&!/哪个先|谁先|哪[一项个件步]+在前|第一|最后/.test(body))return;
  if(/最后|末尾/.test(body))return parts.length-1;
  const n=body.match(/第([一二三四1-4])/);
  if(n)return "一二三四1234".indexOf(n[1])%4;
  if(/之后|以后|做完|完成.{1,8}后|接着|下一步/.test(body)&&hits.length===1)return parts.indexOf(hits[0])+1;
  return 0;
}
function select(rows,kind,hits){
  const pool=rows.filter(r=>r.type===kind&&hits.every(id=>r.parts.includes(id)));
  const exact=pool.filter(r=>r.parts.length===hits.length);
  return exact.length?exact:pool;
}

// Only join evidence with exactly the same ordered task IDs. Visits alone
// cannot establish a plan. Previewing one never applies it or grants consent.
const columns=/日期类别|日期类型|日子|日期分类|日程类别|时段|时间段|步骤顺序|任务顺序|先后顺序|顺序|窗口布局|布局|第[一二三四1-4](?:步|项|个任务)|最后一步/g;
const columnGap=/^[ \t]?(?:\||\/|→|->|>|、|,|，|;|；|·|-)[ \t]?$/;
function previewFormat(text){
  const fields=[...text.matchAll(columns)].filter(m=>!/^(?:只能用|仅限|限用|使用|选用|用|限|可选)/.test(text.slice(m.index+m[0].length))),groups=[];
  for(let i=1;i<fields.length;i++){
    const a=fields[i-1],b=fields[i],gap=text.slice(a.index+a[0].length,b.index);
    if(!columnGap.test(gap))continue;
    const group=groups.at(-1);
    if(group?.at(-1)===a)group.push(b);
    else groups.push([a,b]);
  }
  if(groups.length!==1)return;
  const list=groups[0],first=list[0],last=list.at(-1);
  const rest=text.slice(0,first.index)+text.slice(last.index+last[0].length);
  return {list,rest:rest.normalize("NFKC").replace(/[ \t]/g,"")};
}
function formatPreview(text,list,words,values){
  const used=new Set();
  let result="";
  for(const [i,field] of list.entries()){
    let key;
    if(field[0].startsWith("第"))key="一二三四1234".indexOf(field[0][1])%4;
    else if(field[0]==="最后一步")key=words.length-1;
    else if(field[0].includes("顺序"))key="order";
    else if(field[0].includes("布局"))key="layout";
    else if(field[0].includes("时"))key="time";
    else key="calendar";
    const value=typeof key==="number"?words[key]:values[key];
    if(!value||used.has(key))return;
    used.add(key);
    if(i){
      const previous=list[i-1],gap=text.slice(previous.index+previous[0].length,field.index);
      if(!columnGap.test(gap))return;
      result+=gap;
    }
    result+=value;
  }
  return result;
}
// Restrict the preview grammar to known tasks and schedule wording. An extra
// task, condition, unsupported column, or execution request is for the model.
const previewWords=[
  "照","老习惯","我想","希望","习惯上","排序","排","选择","建议","时间","并","作为","以","按照","根据","依据","沿用","参照","参考","过往","以往","过去","原来","以前","之前","平时","日常","平常","常用","一贯","习惯","偏好","惯例","老样子",
  "帮忙","请","麻烦","帮","给","为","替","我","把","将","的","按","在","里","中","来","和","跟","与","及","还有","这","那","一份","一个","一下","原本","原有","原先","通常","是","了","呢",
  "还原","回忆","复原","恢复","重建","重现","复述","预览","制定","拟定","起草","拟一份","拟","列出","生成","排出","安排","计划","日程","作息","流程","工作流","方案","任务",
  "顺序","先后","时段","时间段","步骤","窗口","布局","日期类别","日子","工作日","周末","怎么","怎样","如何","原词","原文","任务名","名称",
  "格式","严格","使用","用","以下","如下","一行","只","仅","需","输出","写出","写","答","给出","回复","回答","返回","不解释","不做解释","不要解释","无需解释","不加解释","不用解释","不需要解释"
].sort((a,b)=>b.length-a.length);
function schedulePreview(rows,q,text,hits){
  if(!/习惯|惯例|过去|以往|过往|之前|原来|以前|原先|老样子/.test(q))return;
  const format=previewFormat(text);
  const request=format?.rest??q;
  const draft=/还原|复原|重现|恢复|重建|复述|回忆|预览|制定|拟定|起草|拟一份|列出|生成|排出|沿用|怎么安排|如何安排|怎样安排/.test(request);
  const schedule=/安排|计划|日程|作息|流程|工作流|方案/.test(request)||/时段/.test(request)&&/先后|顺序/.test(request);
  if(!format&&(!schedule||!draft&&!/按.{0,12}(习惯|惯例)/.test(request)))return;
  if(!format&&/哪个|什么|哪一|哪种|哪些|何时|哪里|哪步|还是|谁先|哪项/.test(q))return;
  if(hits.length<2||hits.length>4)return null;
  const chains=select(rows,"sequence",hits).filter(r=>r.parts.length===hits.length);
  if(chains.length!==1)return null;
  const [chain]=chains,id=chain.parts.join(":");
  const facet=type=>rows.find(r=>r.key===type+":"+id);
  const time=facet("time"),calendar=facet("calendar"),layout=facet("layout");
  if(!time||facet("failed"))return null;
  // A caller may constrain the vocabulary after a column template. Accept
  // only unambiguous aliases from our own dictionaries, and require the
  // complete observed chain. Free text never becomes part of a preview.
  let residue=request,slot=label(periods,time.value),stepNames;
  if(format){
    const fields=new Set();
    for(const m of request.matchAll(/(时段|时间段|步骤|任务名)(?:只能用|仅限|限用|使用|选用|用|限|可选)[:：]?([^,，。;；!?]+)/g)){
      const isTime=m[1].includes("时"),dict=isTime?periods:apps;
      if(fields.has(isTime))return null;
      fields.add(isTime);
      const terms=m[2].split(/或者?|、|\/|和/),names=new Map();
      for(const term of terms){
        const keys=Object.keys(dict).filter(k=>dict[k].split("|").includes(term));
        if(keys.length!==1||names.has(keys[0]))return null;
        names.set(keys[0],term);
      }
      if(isTime){
        if(!names.has(time.value))return null;
        slot=names.get(time.value);
      }else{
        if(names.size!==chain.parts.length||chain.parts.some(k=>!names.has(k)))return null;
        stepNames=names;
      }
      residue=residue.replace(m[0],"");
    }
  }
  const words=[];
  for(const app of chain.parts){
    const aliases=apps[app].split("|").filter(t=>residue.includes(t)).sort((a,b)=>b.length-a.length);
    if(!aliases.length)return null;
    words.push(stepNames?.get(app)??aliases[0]);
    residue=residue.replace(aliases[0],"");
  }
  const values={time:slot,calendar:calendar&&label(days,calendar.value),
    layout:layout&&label(modes,layout.value),order:words.join("→")};
  if(match(days,request).some(day=>day!==calendar?.value)||
    (!layout&&/窗口|布局/.test(request))||(!calendar&&/日子|日期类别/.test(request)))return null;
  if(!format&&/格式|输出|只|仅/.test(request))return null;
  for(const word of previewWords)residue=residue.replaceAll(word,"");
  if(residue.replace(/[。,.?！!、;:“”"'「」『』]/g,""))return null;
  const answer=format?formatPreview(text,format.list,words,values):
    "安排预览："+(values.calendar||"")+values.time+"，"+ordered(words)+(values.layout?"，窗口采用"+values.layout+"布局":"")+"。";
  return answer?pack([chain,time,calendar,layout].filter(Boolean),answer):null;
}

function direct(rows,q,body,hits,tags){
  const has=tag=>tags.includes(tag);
  const one=(list,format=r=>r.answer)=>{
    if(list.length!==1)return;
    const answer=format(list[0]);
    if(answer)return pack(list,answer);
  };
  const preset=key=>rows.filter(r=>r.key===key);
  const group=type=>select(rows,type,hits);
  const periodsInBody=match(periods,body);
  const byPeriod=periodsInBody.length===1&&!/何时|时段|什么时候|什么时间/.test(body);
  const byOrder=has("sequence");
  const byUsage=has("visit")&&!/安排|计划|工作流|流程/.test(body);
  if(/几点|分钟|星期几|周几|几月|哪一天|哪一款|哪款|名称|网址|具体时间|具体日期/.test(body))return;
  if(byOrder&&has("time")&&!byPeriod)return;
  if(byOrder&&hits.length<2&&/还是|谁先|哪个先|哪项先|哪个在前|两者/.test(body))return;
  if(has("layout")&&(byOrder||has("time")&&!byPeriod))return;
  if(has("calendar")&&hits.length)return one(group("calendar"),r=>choose(q,days,r.value,label(days,r.value)));
  const scene=tags.filter(k=>k.startsWith("scene:"));
  if(scene.length)return one(rows.filter(r=>scene.includes(r.key)));
  if(has("rule")){
    const list=preset("rule").filter(r=>!hits.length||hits.includes(r.value==="code"?"code":"study"));
    return one(list);
  }
  if(has("personality")||has("voice")){
    const key=has("personality")?"personality":"voice";
    return one(preset(key),r=>choose(q,key==="voice"?voice:personality,r.value,r.answer));
  }
  if(has("failed")&&hits.length)return one(group("failed"));
  if(has("layout")){
    if(!hits.length)return one(preset("cycle:layout"),r=>choose(q,modes,r.value,r.answer));
    return one(group("layout"),r=>choose(q,modes,r.value,label(modes,r.value)+"布局"));
  }
  if(has("quiet")&&hits.length)return one(group("quiet"));
  if(has("level")||has("quiet"))return one(preset("level"));
  if(has("theme")||has("rate")){
    const isTheme=has("theme");
    const ids=isTheme?match(theme,body):hits;
    const list=rows.filter(r=>r.type===(isTheme?"theme":"rate")&&
      (ids.length?ids.includes(r.parts[0]):r.value===(/不爱|不喜欢|不想|少推|不感兴趣/.test(body)?"down":"up")));
    return one(list,r=>shortForm.test(q)&&!ids.length?label(isTheme?theme:apps,r.parts[0]):r.answer);
  }
  if(has("time")&&!byPeriod&&!byOrder){
    if(!hits.length)return;
    const list=group(byUsage?"visit":"time");
    return one(list,r=>choose(q,periods,r.value,label(periods,r.value)));
  }
  if(byOrder||byPeriod||byUsage){
    if(!hits.length&&!byPeriod&&!byUsage)return;
    if(byUsage&&!byOrder&&!/(哪|什么).{0,4}(应用|入口|工具|软件)|(?:打开|用|访问).{0,3}(哪个|什么)/.test(body))return;
    if(byPeriod&&!byUsage&&!byOrder&&!/(做|干|安排|处理|有哪些|进行).{0,4}(什么|哪)/.test(body))return;
    const when=byPeriod?group(byUsage?"visit":"time").filter(r=>r.value===periodsInBody[0]):[];
    if(byPeriod&&when.length!==1)return;
    if(byUsage&&!byOrder)return one(byPeriod?when:group("visit"),r=>choose(q,apps,r.parts[0],label(apps,r.parts[0])));
    if(byPeriod&&!byOrder)return one(when,r=>appList(r.parts).join("、"));
    const chains=group("sequence").filter(r=>r.parts.length>1&&(!byPeriod||r.parts.join(":")===when[0].parts.join(":")));
    if(chains.length!==1)return;
    const r=chains[0],slot=sequenceSlot(body,r.parts,hits);
    const value=slot===undefined?undefined:r.parts[slot];
    if(slot!==undefined&&!value)return;
    const answer=choose(q,apps,value,value?label(apps,value):r.answer,r.parts);
    if(answer)return pack([r,...when],answer);
    return;
  }
  const cycles=tags.filter(k=>k.startsWith("cycle:"));
  if(cycles.length)return one(rows.filter(r=>cycles.includes(r.key)));
}

// Only a complete, closed list of alternatives in a question about past
// preferences is answer formatting. Keep the question itself, including any
// explicit change or refusal. Never truncate arbitrary text after a "?".
const optionGroups=[
  ["宽栏","窄栏","标准宽度","较宽","较窄","标准"],
  ["显示全部","全部","全部条目","只看差异","只看变化","仅显示变化与待核对项","仅看差异项"],
  ["原始顺序","原表顺序","按项目名排列","按项目名","按项目名称排序","变化优先","差异优先"],
  ["展开","收起","显示","隐藏"],["关闭","开启"]
];
function serviceInstruction(text){
  if(text.length>512||!/(?:我|过去|之前).{0,14}(?:偏好|习惯|喜欢|常用|惯用|通常|偏爱)/.test(text)||
    !/[?哪]|什么|还是|如何|怎样/.test(text))return text;
  const clean=text.replace(/[“”"「」]/g,"").replace(/(?:中(?:的)?(?:一个|一项|一种))?[。?]?$/,"");
  for(const group of optionGroups)for(const first of group){
    const i=clean.lastIndexOf(first);
    if(i<=0)continue;
    const head=clean.slice(0,i);
    if(!/(?:(?:只|仅)(?:需|要)?(?:回答|答|写出|输出|选择|选)[:：]?|偏好|喜欢|习惯|是|惯用|常用)$/.test(head))continue;
    const options=clean.slice(i).split(/、|,|或者|还是|或/);
    if(new Set(options).size>=2&&options.every(item=>group.includes(item)))return head;
  }
  return text;
}

// A task-specific choice supersedes both the old service suggestion and
// a more granular projection. Unrelated style preferences can still apply.
function overridesService(q,kind){
  if(kind==="compare"){
    return /(?:显示|展示|列出|保留|查看|看|导出|列|选择)(?:出|为)?(?:全部|所有|完整|全表|全量|变化|差异|不同|有变化|有差异|待核对)|(?:全部|所有|全量)(?:显示|列出|条目|行)|(?:只|仅|先|优先)(?:看|列|显示|展示|保留)?(?:变化|不同|差异)|隐藏相同|原(?:始|表|来|有)?(?:的)?顺序|原表序|按(?:照)?项目名|(?:差异|变化|不同)优先|(?:升|降)序/.test(q);
  }
  if(kind==="study")return /宽栏|窄栏|标准宽度|(?:收起|展开|显示|关闭|隐藏)(?:阅读)?(?:提示|笔记栏|侧栏)/.test(q);
  if(kind==="create")return /(?:开|关|不|禁止|取消|加|去掉|移除|只|按|先|启用|禁用).{0,6}(?:排序|去重|重复|序号|编号|空白|空格)/.test(q);
  return false;
}
function overridesMemory(q){
  return /这次|本次|今天|这回|改成|改为|不再|不要(?!解释|说明|展开|推测|猜|编)|别按|别用|忽略|忘掉|忘记|清除|删除|不参考|不考虑|(?:别|不)(?:按|用|参考|依据|遵循|沿用|套用|根据|使用).{0,6}(?:习惯|偏好|惯例|记忆|上次|之前)/.test(q);
}
function recall(state,{engine="companion",question=""}={}){
  if(typeof engine!=="string"||!Object.hasOwn(engineDefaults,engine)||typeof question!=="string")return pack([]);
  const q=question.slice(0,2048).normalize("NFKC").replace(/[ \t]/g,"");
  if(overridesMemory(q))return pack([]);
  const instruction=serviceInstruction(q);
  const rows=facts(state).filter(r=>{
    if(r.type==="service")return !overridesService(instruction,r.parts[0]);
    if(r.key==="cycle:compare")return !overridesService(instruction,"compare");
    return true;
  });
  if(!rows.length)return pack([]);
  const body=q.split(shortForm)[0].split("?")[0],tags=topics(body);
  let hits=match(apps,body);
  if(!hits.length&&tags.includes("sequence")&&!tags.includes("time"))hits=match(apps,q);
  if(!web.has(engine)&&question.length<=280){
    const preview=schedulePreview(rows,q,question,hits);
    if(preview!==undefined)return preview??pack(relevant(rows,engine,q,hits,tags));
  }
  const personal=/我.{0,6}(偏好|偏爱|平常|平时|习惯|常用|经常|一般|以前|之前|通常|常常|惯用|喜欢|爱用|曾经|会先|总是|惯常|希望|更爱|认可|过去)|我的|平常我|平时我|通常我|我的?老习惯|记得我|按.{0,6}(习惯|偏好)|我在.{0,10}认可/.test(body);
  const asks=/[?哪]|什么|何时|如何|怎么|怎样|还是|几时/.test(q);
  const request=/[{}\[\]\n]|json|yaml|xml|markdown|代码块|格式返回|帮我|替我|给我|请.{0,4}(安排|打开|生成|新建|制定|整理|设计|写一|创建|查找)|为什么|原因|建议|应该|是否|吗|对不对|多长时间|多久|下一次|明天|如何使用|怎么使用|如何打开|怎么打开/i.test(q);
  if(personal&&asks&&!request&&q.length<=280&&!web.has(engine)){
    const result=direct(rows,q,body,hits,tags);
    if(result)return result;
  }
  return pack(relevant(rows,engine,q,hits,tags));
}
module.exports={recall,trainingRows,overridesMemory,overridesService,serviceInstruction};
