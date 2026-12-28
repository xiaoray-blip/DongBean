"use strict";
const serviceExperience=require("./serviceExperience.cjs");

// Inputs are trusted *receipts* from the local coordinator, after consent and
// successful confirmation. Never persist source objects, text, labels, URLs,
// prompts, board/trial IDs, exact timestamps, or an event log. Only closed categories
// and counters can enter rows. All training text is rendered from those rows.
const apps={
  study:"阅读资料",code:"编写代码",home:"整理笔记与待办",lab:"记录实验",physics:"分析数据",
  room:"讨论问题",studio:"绘图创作",media:"观看影音",play:"下棋",browse:"浏览网页"
};
const replies={study:"看资料",code:"写代码",home:"做笔记",lab:"记录实验",physics:"做表格",
  room:"聊一聊",studio:"画画",media:"看视频",play:"下棋",browse:"查资料"};
const panels={terminal:"code",life:"home",records:"home",library:"study",pad:"home",todo:"home",
  web:"browse",dev:"code",data:"physics",record:"lab",forge:"code",board:"studio",game:"play",
  player:"media",talk:"room",launch:"home"};
const topics={papers:"study",code:"code",read:"study",work:"home",art:"studio",game:"play",
  media:"media",browse:"browse",life:"home"};
const modes={grid:"把相关窗口并排，方便对照",single:"一次只展示当前一步，减少干扰",
  cards:"把步骤拆成卡片，按自己的节奏查看",float:"让窗口自由浮动，方便随手调整",
  plane:"把工具放在可平移的画布上",swipe:"上下滑动切换内容",desktop:"采用传统桌面布局"};
const periods={morning:"上午",afternoon:"下午",evening:"晚上",night:"深夜或凌晨"};
const themes={video:"视频",music:"音乐",game:"游戏",read:"阅读",learn:"学习",tool:"实用工具",
  design:"设计",photography:"摄影",science:"科普",weather:"天气",travel:"旅行",sports:"运动",food:"美食"};
const fixes={layout:"保留进度和内容，先询问是否想换一种布局",interrupt:"减少主动打扰，等我需要时再提供帮助",
  missing:"先核对缺少了哪一步，再让我确认要补充的工具",readability:"先询问文字大小和间距是否合适"};
const rules={book:"阅读资料时，在右侧保留笔记区，方便边读边记录",
  code:"编写代码时，把数据表放在右侧，方便对照结果"};
const voice={brief:"先给重点，尽量使用简短的句子",steps:"把操作分成小步骤，每步说清楚具体动作",
  example:"先举一个贴近日常的例子，再回到我的问题"};
const personality={warm:"先理解我的感受，再温和地给出有依据的建议",bright:"语气轻快自然，避免夸张",
  precise:"直接说明事实，明确区分推测和待核实的部分",curious:"遇到影响结论的疑点时，先问一个关键问题"};
const methods={
  compare:{read:"分别概括两份材料，再指出需要核实的地方",align:"先按同一项目对齐两份材料，再找出差异",
    units:"比较数值前先检查单位，把无法直接比较的项目单独列出"},
  learn:{hint:"先给一个小提示，让我完成余下步骤",solo:"先让我独立作答，再解释解法",
    transfer:"换一个生活场景出应用题，让我练习迁移"},
  rest:{quiet:"休息时减少主动提示，等我准备好再继续",bookmark:"先询问是否保留阅读位置，回来后方便继续",
    choose:"回来时让我自己选择是否继续上次的内容"},
  layout:modes
};
const aims={compare:"对照两份资料",learn:"安排练习",rest:"准备休息",layout:"调整工作区"};
const actions={
  ask:"讨论",study:"对照资料",search:"搜索资料",read:"阅读",document:"提取文档",resource:"保存资料",
  vision:"识别图片",exchange:"转换格式",design:"设计空间",plan:"制定计划",finish:"完成步骤",flow:"运行流程",
  agenda:"整理日程",table:"整理表格",compose:"创作",bench:"模拟实验",calculate:"计算",experiment:"开展实验",
  tool:"制作工具",use:"使用工具",softwareBrief:"拟定验收样例",invent:"制作软件",useSoftware:"使用个人软件"
};
const benefits={easier:"减少操作步骤",clearer:"让过程更清晰","fewer-interruptions":"减少打扰",
  quality:"提高结果质量",independence:"让我更独立地完成任务"};
const has=(dict,key)=>typeof key==="string"&&Object.hasOwn(dict,key);
const period=h=>h>=6&&h<12?"morning":h>=12&&h<18?"afternoon":h>=18&&h<23?"evening":"night";
const assistance=[
  "保持安静，等我主动求助","只在需要时帮我整理，不主动打扰",
  "只给一个可用入口，让我自己决定何时打开","必要时给一句简短提示，让我决定是否继续",
  "合适时可以主动问一句，确认我是否需要帮助","先和我商量下一步，再一起完成，具体操作仍需授权"
];
const appearance={
  tone:["工作区的配色",{lake:"清新的湖色",linen:"柔和的亚麻色",ink:"低亮度的墨色"}],
  scale:["界面的显示比例",{"0.9":"略小的字号和控件","1":"原始大小","1.15":"稍大的字号和控件","1.3":"更大的字号和控件"}],
  motion:["窗口切换动效",{on:"保留动效",off:"尽量减少动效"}],
  dense:["界面信息密度",{on:"紧凑排列，方便同时查看多项内容",off:"宽松排列，留出阅读间距"}]
};
const lastScene=new WeakMap();
const dayMs=86400000;
const LIMIT=256;
const threshold=.8;
const rows=state=>Array.isArray(state?.rows)?state.rows:[];
const find=(state,key)=>rows(state).find(r=>r.key===key);

function forget(state,key){
  const list=rows(state);
  const i=list.findIndex(row=>row.key===key);
  if(i<0)return false;
  list.splice(i,1);
  return true;
}
function appChain(steps){
  if(!Array.isArray(steps)||!steps.length||steps.length>32)return;
  const chain=Array.from(steps,step=>has(panels,step?.kind)?panels[step.kind]:step?.app?.id);
  if(chain.every(app=>has(apps,app)))return chain.slice(0,4);
}
function fromTrial(id){
  if(typeof id!=="string"||id.length>160)return;
  const [kind,...chain]=id.split("@",1)[0].split(":");
  if(["plan","design","tool","study"].includes(kind)&&chain.length&&chain.length<=4&&chain.every(app=>has(apps,app)))return chain;
}
function methodKey(steps){
  if(!Array.isArray(steps)||!steps.length||steps.length>6)return;
  const ops=Array.from(steps,s=>s?.op);
  if(ops.every(op=>has(actions,op))&&new Set(ops).size===ops.length)return "method:"+ops.join(":");
}

function observe(state,req,result,nowMs=Date.now()){
  if(!state||!req||req.private||!result||result.private||result.token||result.applied===false||
    result.ok===false||result.failed||result.canceled||result.cancelled||result.skipped||result.error)return false;
  const now=new Date(nowMs);
  if(!Number.isFinite(now.getTime()))return false;
  const day=Math.floor((now.getTime()-now.getTimezoneOffset()*60000)/dayMs);
  const op=req.op,p=req.preview??{};
  let changed=false;
  const remove=key=>{if(forget(state,key))changed=true};
  function put(row){
    remove(row.key);
    if(!Array.isArray(state.rows))state.rows=[];
    // A saved recipe can remain in use after the user pins another service.
    if(state.rows.length>=LIMIT)state.rows.splice(state.rows.findIndex(item=>!item.kept&&!item.recipeV1),1);
    state.rows.push(row);
    changed=true;
  }
  // One vote per local day for each context. Reversing a choice immediately
  // retires the previous answer. A long gap starts a new run of evidence.
  function add(key,value,verified=false){
    const prev=find(state,key);
    if(prev&&prev.last>day)return;
    // A revised order for the same task set replaces the older answer. Keep
    // independent contexts separate and never feed two targets for one prompt.
    if(key.startsWith("sequence:")||key.startsWith("method:")){
      const [family,...parts]=key.split(":"),scope=parts.sort().join(":");
      for(const prior of [...rows(state)]){
        if(prior.key!==key&&prior.key.startsWith(family+":")&&prior.key.split(":").slice(1).sort().join(":")===scope)remove(prior.key);
      }
    }
    const same=prev&&prev.value===value&&day-prev.last<=45;
    if(same&&!prev.muted&&prev.last===day&&(!verified||prev.verified))return;
    const count=same?Math.min(365,prev.count+(prev.last!==day?1:0)):1;
    put({key,value,last:day,count,verified:!!(verified||same&&prev.verified)});
  }
  function arrangement(flow){
    const chain=appChain(flow?.steps);
    if(!chain||flow.day===3)return; // "Only today" is not a routine.
    const context=chain.join(":");
    if(new Set(chain).size>1&&find(state,"failed:"+context)?.value!=="missing")add("sequence:"+context,"adopted");
    if(flow.day===1||flow.day===2)add("calendar:"+context,flow.day===1?"weekday":"weekend");
    else if(flow.day===0||flow.day===4)remove("calendar:"+context);
    if(chain.length>1&&has(modes,flow.mode))add("layout:"+context,flow.mode);
    if(flow.level===0||flow.level===-1&&p.level===0)add("quiet:"+context,"quiet");
    else if(Number.isInteger(flow.level))remove("quiet:"+context);
    time(context,flow);
  }
  function time(context,flow){
    if(typeof flow.at==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(flow.at)){
      add("time:"+context,period(Number(flow.at.slice(0,2))));
    }else if(flow.at==="")remove("time:"+context);
  }
  if(op==="spaceWrite"&&result.saved===true&&req.space?.version===1){
    // A save also occurs on ordinary navigation. Defaults and unchanged
    // snapshots do not establish a preference. Only retain an actual change,
    // then wait for the setting to survive into another day's usage.
    const before=lastScene.get(state),next={};
    for(const [field,[,options]] of Object.entries(appearance)){
      const raw=req.space[field];
      const value=typeof raw==="boolean"?(raw?"on":"off"):typeof raw==="number"?String(raw):raw;
      if(!has(options,value))continue;
      next[field]=value;
      const key="scene:"+field;
      if(find(state,key)||before?.[field]&&before[field]!==value)add(key,value);
    }
    lastScene.set(state,next);
  }else if(op==="themeFeedback"||op==="engineOutcome"){
    // The coordinator deduplicates items and forwards only category + change.
    const {vote,previous}=req,engine=op==="engineOutcome",topic=engine?req.engine:req.theme;
    if(!has(engine?intentions:themes,topic)||!["up","down","undo"].includes(vote)||vote===previous||
      previous!==undefined&&!["up","down"].includes(previous))return false;
    const key=(engine?"engine:":"theme:")+topic,prev=find(state,key);
    if(vote==="undo"&&(!previous||!prev?.[previous]))return false;
    const up=Math.max(0,(prev?.up??0)-(previous==="up"?1:0))+(vote==="up"?1:0);
    const down=Math.max(0,(prev?.down??0)-(previous==="down"?1:0))+(vote==="down"?1:0);
    if(!up&&!down)remove(key);
    else if(!engine)put({key,up,down});
    else{
      // Discard day support after a reversal. No item IDs are needed to undo.
      const same=!previous&&prev&&day>=prev.last&&day-prev.last<=45&&
        (vote==="up"?prev.up>prev.down:prev.down>prev.up);
      const days=vote==="undo"?0:same?Math.min(365,prev.days+Number(prev.last!==day)):1;
      put({key,up,down,last:day,days});
    }
  }else if(op==="visit"&&result.recorded===true&&has(apps,req.app)){
    const key="visit:"+req.app,old=find(state,key);
    if(old?.last>=day||find(state,"rate:"+req.app)?.value==="down")return false;
    const value=period(now.getHours());
    add(key,value);
  }else if(op==="needFeedback"){
    const chain=fromTrial(req.id);
    if(!chain||!["helped","failed","dismiss"].includes(req.outcome))return false;
    const context=chain.join(":"),failed="failed:"+context;
    if(req.outcome==="helped"){
      remove(failed);
      // IDs encode categories only, not layout or time. Never credit a
      // different board's settings merely because its tools overlap.
      add("sequence:"+context,"adopted",true);
    }else if(req.outcome==="dismiss"){
      // Declining a suggestion suppresses that context without manufacturing
      // a failure or erasing the independently approved settings.
      for(const type of ["sequence","layout","quiet","time","calendar","failed"]){
        const prior=find(state,type+":"+context);
        if(prior&&!prior.muted)put({...prior,muted:true});
      }
    }else if(has(fixes,req.reason)){
      if(req.reason==="layout")remove("layout:"+context);
      if(req.reason==="missing")remove("sequence:"+context);
      add(failed,req.reason);
    }
  }else if(result.applied===true){
    if(["needApply","needTry","setup36"].includes(op)){
      if(Array.isArray(p.flows))for(const flow of p.flows.slice(0,24))arrangement(flow);
      else if(op==="needTry"){
        const chain=fromTrial(result.trial);
        if(chain)add("sequence:"+chain.join(":"),"adopted");
      }
    }else if(op==="guide"&&Array.isArray(p.personal?.moments)){
      for(const m of p.personal.moments.slice(0,24)){
        if(!has(topics,m?.topic)||m.day===3)continue;
        const app=topics[m.topic];
        time(app,m);
        if(m.level===0)add("quiet:"+app,"quiet");
      }
    }else if(op==="plan"||op==="finish"){
      const chain=appChain(p.steps);
      if(chain&&new Set(chain).size>1&&(op==="plan"||p.steps.every(s=>s.done===true))){
        const context=chain.join(":");
        if(find(state,"failed:"+context)?.value!=="missing")add("sequence:"+context,"adopted");
      }
    }else if(op==="rate"&&has(apps,p.app)&&typeof p.positive==="boolean"){
      add("rate:"+p.app,p.positive?"up":"down");
      if(!p.positive)remove("visit:"+p.app);
    }else if(op==="preference"){
      if(p.rule==="manual")remove("rule");
      else if(has(rules,p.rule))add("rule",p.rule,true);
    }else if(op==="settings"&&Number.isInteger(req.level)&&req.level===p.level&&assistance[p.level]){
      add("level",p.level,true);
    }else if(op==="identity"){
      if(has(voice,p.voice)&&req.identity?.voice===p.voice)add("voice",p.voice,true);
      if(has(personality,p.personality)&&req.identity?.personality===p.personality)add("personality",p.personality,true);
    }else if(["humanReview","cycleDecide"].includes(op)&&result.retained===true){
      if(has(methods,p.aim)&&has(methods[p.aim],p.method))add("cycle:"+p.aim,p.method,true);
      else{
        const key=methodKey(p.steps),before=methodKey(p.before);
        if(before&&before!==key)remove(before);
        if(key&&has(benefits,p.benefit))add(key,p.benefit,true);
      }
    }else if(["cycleForget","cycleUndo"].includes(op)&&has(methods,p.aim)){
      remove("cycle:"+p.aim);
    }else if(["humanForget","humanUndo"].includes(op)){
      const key=methodKey(p.steps);
      if(key)remove(key);
    }
  }
  return changed;
}

// Invitations only. Neither a vote nor a learned answer grants a capability,
// selects a model, publishes a result or authorizes a background operation.
const intentions={
  companion:["和咚豆商量事情","先问清想达到的目标，再给一个能马上试的小建议"],
  needs:["搭建个人空间","先从一件常做的事问起，再让我预览安排"],
  personalization:["调整个人偏好","从最近一次不顺手的地方问起，每次只改一项"],
  design:["调整布局","先给一份布局预览，留出调整窗口位置的机会"],
  study:["整理学习资料","先列要点，再把尚未核实的问题单独放在一起"],
  workflow:["完成一组任务","把正在做的步骤和下一步放在一起，方便接着做"],
  tools:["挑选工具","从具体任务出发，先介绍一个合适工具的用途"],
  planning:["制定计划","先确定最重要的一步，再和我核对时间安排"],
  research:["开展研究","先区分已知证据和待验证的问题，再讨论查证办法"],
  software:["制作小软件","先用一个输入和预期结果核对需求，再讨论实现"],
  refine:["改进现有方案","先指出影响最大的一个问题，再展示修改前后的差别"],
  learning:["安排学习","先问想练习哪一点，再准备一道能独立检查的练习"],
  projects:["推进项目","先看当前进度，再核对下一项交付内容"],
  vision:["理解图片","先描述能看清的内容，标出无法辨认之处"],
  webAssistant:["理解网页","先问我想弄清哪个问题，再帮我归纳页面要点"],
  plugins:["使用插件","先说明插件能解决什么问题和需要哪些权限"],
  crawler:["查找网页资料","先确认查找范围，再核对候选来源的相关性"],
  themes:["发现新主题","先给一个可探索的方向，让我决定是否继续"],
  official:["寻找官方网站","先说明候选网站与目标的关系和可核实的依据"],
  recommendations:["选择推荐内容","先告诉我推荐理由，再让我决定是否打开"]
};
function describe(row){
  if(typeof row?.key!=="string")return;
  if(row.key.startsWith("service:"))return serviceExperience.describe(row);
  const {key,value}=row,[type,...parts]=key.split(":"),a=parts[0];
  let count=row.count,confidence=row.verified===true ? .98 : count>=2 ? .86 : .5;
  const pair=(engine,question,answer)=>({key,engine,question,answer,count,confidence});
  if(type==="theme"||type==="engine"){
    if(parts.length!==1||![row.up,row.down].every(n=>Number.isSafeInteger(n)&&n>=0))return;
    count=row.up+row.down;
    if(!count)return;
    const up=row.up>row.down,share=Math.max(row.up,row.down)/count;
    const qualified=share>=.75&&Math.max(row.up,row.down)>=3;
    confidence=qualified&&(type==="theme"||row.days>=3) ? .88 : .45;
    if(row.up===row.down){
      const label=type==="theme"&&has(themes,a)?themes[a]:type==="engine"&&has(intentions,a)?intentions[a][0]:null;
      if(label)return pair(type==="theme"?"recommendations":a,"关于"+label+"，我目前的倾向如何？","正反反馈相当，还没有稳定偏好。");
      return;
    }
    if(type==="theme"&&has(themes,a))return pair("recommendations","推荐内容时，怎样考虑我对"+themes[a]+"的反馈？",
      up?"可以适当增加"+themes[a]+"方向的候选，保留其他选择。":"减少重复推荐"+themes[a]+"内容，等我主动选择。");
    if(type==="engine"&&has(intentions,a)){
      const [task,offer]=intentions[a];
      return pair(a,"根据之前的反馈，我想"+task+"时可以怎样提供帮助？",up?
        "可以先问我是否需要帮助。如果需要，"+offer+"。":
        "我对之前的帮助有保留。先问我在"+task+"时哪里不合适，等我说明再调整。");
    }
    return;
  }
  if(!Number.isInteger(count)||count<1)return;
  if(key==="level"&&Number.isInteger(value)&&assistance[value])return pair("personalization","平时咚豆应该怎样参与我的工作？",assistance[value]+"。");
  if(type==="scene"&&parts.length===1&&has(appearance,a)&&has(appearance[a][1],value)){
    const [field,options]=appearance[a];
    return pair("design","我偏好怎样设置"+field+"？","可以沿用之前保留的选择，"+options[value]+"。");
  }
  if(key==="rule"&&has(rules,value))return pair("design","我明确设定过怎样的工具排列规则？",rules[value]+"。");
  if(key==="voice"&&has(voice,value))return pair("companion","我偏好怎样组织回答内容？",voice[value]+"。");
  if(key==="personality"&&has(personality,value))return pair("companion","和我讨论问题时，我希望咚豆用怎样的语气？",personality[value]+"。");
  if(type==="cycle"&&parts.length===1&&has(methods,a)&&has(methods[a],value)){
    const engine={compare:"study",learn:"learning",rest:"personalization",layout:"design"}[a];
    return pair(engine,"我在"+aims[a]+"时认可过什么办法？","可以先试试这个办法。"+methods[a][value]+"。");
  }
  if(type==="method"&&parts.length&&parts.length<=6&&parts.every(op=>has(actions,op))&&has(benefits,value)){
    const scope=parts.slice().sort().map(op=>actions[op]).join("、");
    return pair("workflow","处理涉及"+scope+"的任务时，哪种做法得到了我的认可？",
      "可以提议按这个顺序进行，"+parts.map(op=>actions[op]).join("，然后")+"。这样有助于"+benefits[value]+"，执行前仍要逐步确认。");
  }
  if(!parts.length||parts.length>4||!parts.every(app=>has(apps,app)))return;
  const task=parts.map(app=>apps[app]).join("、");
  switch(type){
    case "sequence":
      if(value!=="adopted")return;
      if(parts.length===1)return pair("needs","我对"+task+"的工作安排反馈如何？",
        "涉及"+task+"的安排曾经有帮助。下次可以先问我是否想再次尝试。");
      return pair("needs","当任务包括"+parts.slice().sort().map(app=>apps[app]).join("、")+"时，我认可过怎样的顺序？",
        "可以先"+parts.map(app=>apps[app]).join("，接着")+"。先让我预览这组安排。");
    case "layout":
      if(has(modes,value))return pair("design","我做"+task+"时，怎样安排窗口比较顺手？","在"+task+"时，"+modes[value]+"。调整前先给我看预览。");
      break;
    case "quiet":
      if(value==="quiet")return pair("needs","在我"+task+"期间，怎样配合比较合适？","在我"+task+"时优先保持安静，等我主动求助再回应。");
      break;
    case "calendar":
      if(value==="weekday"||value==="weekend")return pair("planning","我习惯在哪些日子安排"+task+"？",
        (value==="weekday"?"工作日":"周末")+"安排"+task+"。");
      break;
    case "time":
      if(has(periods,value))return pair("needs","我习惯把"+task+"安排在什么时段？",
        "可以先问我是否想在"+periods[value]+task+"，具体时间由我确认。");
      break;
    case "failed":
      if(has(fixes,value))return pair("needs","上次"+task+"的安排不合用，再试时该先调整什么？",fixes[value]+"。");
      break;
    case "rate":
      if(["up","down"].includes(value))return pair("personalization","如何根据我的反馈调整"+task+"的入口？",
        value==="up"?"可以把"+task+"作为常用入口的候选，先让我确认。":"减少主动推荐"+task+"，我需要时仍能自己打开。");
      break;
    case "visit":
      confidence=count>=4 ? .84 : .45;
      if(has(periods,value))return pair("personalization","我通常在哪个时段使用"+task+"的工具？",
        "我多次在"+periods[value]+task+"。可以在这个时段提供入口，无需自动打开。");
  }
}

function preferences(state){
  return rows(state).map(describe).filter(Boolean).sort((a,b)=>b.confidence-a.confidence||b.count-a.count);
}
function candidates(state){
  const list=preferences(state);
  const declined=new Set(list.filter(r=>r.key.startsWith("rate:")&&find(state,r.key).value==="down").map(r=>r.key.split(":")[1]));
  return list.filter(row=>{
    if(row.confidence<threshold||find(state,row.key)?.muted)return false;
    const [type,...chain]=row.key.split(":");
    return !["sequence","layout","time","calendar","quiet","visit"].includes(type)||!chain.some(app=>declined.has(app));
  });
}
function suggestedReplies(state){
  const result=new Set();
  for(const row of candidates(state)){
    const [type,app]=row.key.split(":");
    if(["sequence","visit","time"].includes(type)||type==="rate"&&find(state,row.key).value==="up")result.add(replies[app]);
    if(result.size===3)break;
  }
  return [...result];
}
module.exports={limit:LIMIT,observe,fromTrial,preferences,candidates,forget,suggestedReplies};
