"use strict";

// This module only projects the consent-checked, time-filtered summary.
// No row text, question, task id, model identifier or file is a prompt token.
const {overridesMemory,overridesService,serviceInstruction}=require("./preferenceMemory.cjs");
const fields={
  study:{
    width:["阅读区宽度",{narrow:"窄栏",standard:"标准宽度",wide:"宽栏"},/宽度|宽栏|窄栏|版面|排版/],
    hints:["阅读提示和笔记栏",{shown:"显示",hidden:"隐藏"},/提示|笔记栏|侧栏/]
  },
  compare:{
    order:["核对顺序",{original:"原始顺序",difference:"先看不同项，再看待复核项，最后看相同项",name:"按项目名排列"},/顺序|排序|排列|先看|项目名/],
    view:["核对范围",{all:"显示全部条目",changes:"仅显示变化与待核对项"},/范围|视图|显示|全部|差异项/]
  },
  create:Object.fromEntries(Object.entries({
    trim:["去除首尾空白",/首尾|空白/],compact:["合并连续空格",/连续空格|空格/],
    unique:["去重",/去重|重复/],sort:["自然排序",/排序|排列/],number:["添加序号",/编号|序号/]
  }).map(([id,[name,pattern]])=>[id,[name,{on:"开启",off:"关闭"},pattern]]))
};
const tasks={
  study:["阅读资料","learning",/读书|看书|阅读|研读|读材料|读资料|读文档|看资料|读课文/],
  compare:["核对表格","study",/(?:核对|比对|比较|对照|对比|核查).{0,8}(?:表|明细|台账|清册|记录)|(?:表格|两张表|明细|台账).{0,8}(?:核对|比对|对照|差异)/],
  create:["整理清单","tools",/清单|整理列表|多行文本/]
};
const supported=new Set(["companion","needs","planning","study","learning","tools","workflow","projects","research","design","personalization"]);
const owns=(table,k)=>typeof k==="string"&&Object.hasOwn(table,k);
function eligible(row){
  if(!row||!owns(fields,row.kind)||!owns(fields[row.kind],row.dimension)||
    row.key!=="detail:"+row.kind+":"+row.dimension||
    !["tool","hybrid","model","manual"].includes(row.source)||
    !["default","preference","user","candidate"].includes(row.origin))return false;
  const values=fields[row.kind][row.dimension][1],o=row.observed,i=row.inference;
  if(!owns(values,row.from)||!owns(values,row.value)||!o||!i||
    !["none","brief","engaged","sustained"].includes(o.active)||
    !["stable","explicit"].includes(i.level)||i.value!==row.value)return false;
  for(const k of ["changes","keeps","undos","failures","completed","reuseDays","days"]){
    if(!Number.isSafeInteger(o[k])||o[k]<0||o[k]>365)return false;
  }
  return (o.undos===0||o.restored===true)&&o.failures===0&&o.reuseDays<=o.days&&o.days<=o.completed&&
    (o.changes>0||o.keeps>0)&&
    (i.level==="explicit"?o.keeps>0:o.days>=3&&o.reuseDays>=2&&o.changes>0);
}
function facts(details){
  if(!Array.isArray(details))return [];
  const counts=new Map();
  for(const row of details)if(typeof row?.key==="string")counts.set(row.key,(counts.get(row.key)||0)+1);
  return details.filter(r=>eligible(r)&&counts.get(r.key)===1)
    .sort((a,b)=>Number(b.inference.level==="explicit")-Number(a.inference.level==="explicit")||
      b.observed.reuseDays-a.observed.reuseDays||b.observed.completed-a.observed.completed);
}
function recall(details,{engine,question}={}){
  const empty={context:"",keys:[]};
  if(!supported.has(engine)||typeof question!=="string"||question.length>512)return empty;
  const request=question.normalize("NFKC").replace(/\s+/g,"");
  const q=serviceInstruction(request);
  // A contemporaneous instruction always wins. Do not infer a task just
  // from the engine name, a document, or an unrelated question.
  if(!q||overridesMemory(request)||/本次|这次|这回|今天|不要|别用|不再|不用|改为|改成|取消|忽略|不参考|忘记|清除|删除|重置|临时|不按|默认值|https?:|[{}\[\]]/i.test(q))return empty;
  if(/(?:请|想|希望|需要|改|换|设置|指定|始终|只想|只要|只看|用|调|切|选|采取|采用|按照|缩|放|变).{0,10}(?:宽栏|窄栏|标准宽度|显示|隐藏|差异|全部|项目名|排序|编号|去重|空格|空白)|(?:开启|关闭|禁用|启用|只保留|去掉|移除|不要|不加|不做|按原)/.test(q))return empty;
  const matched=Object.keys(tasks).filter(k=>tasks[k][2].test(q));
  if(matched.length!==1)return empty;
  const kind=matched[0];
  if(overridesService(q,kind))return empty;
  const specific=Object.keys(fields[kind]).filter(d=>fields[kind][d][2].test(q));
  const rows=facts(details).filter(r=>r.kind===kind&&(!specific.length||specific.includes(r.dimension)));
  if(!rows.length)return empty;
  const keys=[];
  let context="仅供"+tasks[kind][0]+"参考，本次明确要求优先，不能据此授权操作。";
  for(const r of rows){
    const [dimension,values]=fields[kind][r.dimension],o=r.observed;
    const change=r.from!==r.value&&o.changes?"由"+values[r.from]+"改为"+values[r.value]:values[r.value];
    const outcome=o.completed?"，有完成记录":"";
    const reuse=o.reuseDays>=2?"，多日复用":"";
    const summary="观察："+dimension+change+(o.keeps?"，已保留":"")+outcome+reuse+"。"+
      (r.inference.level==="explicit"?"明确选择：":"推断：可优先考虑")+dimension+"为"+values[r.value]+"。";
    if(context.length+summary.length>210)continue;
    keys.push(r.key);context+=summary;
    if(keys.length===3)break;
  }
  return keys.length?{context,keys}:empty;
}

function trainingRows(details){
  return facts(details).flatMap(row=>{
    const {kind,dimension,key,value,observed:o}=row;
    // Saving is sufficient for explicit recall, never for training alone.
    if(o.days<3||o.reuseDays<2||o.completed<3)return [];
    const [name,engine]=tasks[kind],[label,options]=fields[kind][dimension];
    return [{key,engine,question:"按以往实际使用情况，"+name+"时怎样设置"+label+"？",
      answer:name+"时，可以优先将"+label+"设为"+options[value]+"。如有新的要求，以本次选择为准。",
      confidence:row.inference.level==="explicit"?0.98:0.9,count:o.completed}];
  });
}
module.exports={recall,trainingRows};
