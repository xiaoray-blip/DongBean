import {cleaningSteps,type CleanStep} from "../../serviceDesk";
import type {VerifiedRun} from "../execution";
import {labels,runListTool} from "../listTool";
import {workTopic} from "../resourceCatalog";
import type {Runnable} from "../protocol";

export type Kind=Runnable|"media";
export type Topic="first"|"subtitle"|"clip"|"resources";
export type Action=Topic|"list"|"save"|"review"|"changes"|"practice"|"excerpt";
export type Offer={
  action:Action;title:string;detail:string;label:string;verified:true;
  rules?:CleanStep[];index?:number;checks?:number;
};
export type Candidate={
  offer:Offer;
  goal:"immediate"|"experience"|"discovery";
  urgency:number;
  savedSteps:number;
  learning:number;
  repeatable:boolean;
};
export type Prepared={
  candidates:Candidate[];
  // Only bounded indexes. No document, answer, table, label, or hash of
  // these values remains in the session after this local check.
  anchors:number[];
};
function option(offer:Omit<Offer,"verified">,urgency:number,savedSteps:number,learning:number,
  goal:Candidate["goal"]="immediate",repeatable=false):Candidate{
  return {offer:{...offer,verified:true},urgency,savedSteps,learning,goal,repeatable};
}

export function resources(kind:Kind):Candidate|undefined{
  const cell={study:"library",compare:"data",media:"player",create:"forge"}[kind];
  const topic=workTopic(cell,kind==="media"?"视频剪辑教程":"");
  if(!topic.sites.length)return;
  return option({action:"resources",title:"需要参考资料吗？",
    detail:"本机目录有 "+topic.sites.length+" 个与「"+topic.query+"」相关的入口。打开列表后再选择来源。",
    label:"看相关资料"},2,2,4,"discovery");
}

export function starting(kind:Kind,topic?:Topic):Prepared{
  const candidates:Candidate[]=[];
  const info=resources(kind);
  if(info)candidates.push(info);
  if(kind==="media"&&topic!=="resources"){
    if(topic==="subtitle"){
      candidates.unshift(option({action:"subtitle",title:"给选段配字幕",label:"定位字幕批注",
        detail:"在编辑区选中一个片段，把字幕写进该段的批注。先核对时间轴预览，再导出 VTT 字幕文件。"},5,4,5));
    }else if(topic==="clip"){
      candidates.unshift(option({action:"clip",title:"先定下要保留的片段",label:"定位选段工具",
        detail:"把播放头移到开始位置并标记起点，再移到结束位置标记终点。回放这一段，检查是否截断了动作或说话。"},5,3,4));
    }else{
      candidates.unshift(option({action:"first",title:"从一个短镜头开始",label:"一起做第一段",
        detail:"先选一个短镜头，标出起点和终点。回放确认，再写一句字幕批注，最后核对导出内容。保留已有选段。"},5,4,5));
    }
  }
  return {candidates,anchors:[]};
}

function review(result:Extract<VerifiedRun,{kind:"compare"}>["result"]){
  const options:Candidate[]=[];
  const index=result.rows.findIndex(row=>row.status!=="equal"&&row.status!=="different");
  if(index>=0){
    const reason=result.rows[index].reason;
    const operation=reason==="仅左表"||reason==="仅右表"?"核对两张表中的项目名和缺项，别把缺项当成零。":
      reason==="重名项目"?"先检查同名项目是否应分开，不直接相加。":
      reason==="检查数值"?"先核对数字格式和空值，确认两侧是否可以比较。":
      "先核对两侧的单位和量纲，不把不同单位的原值直接相减。";
    options.push(option({action:"review",title:"有 "+result.review+" 项需要人工核对",label:"定位第一项",
      detail:"先看第 "+(index+1)+" 项的左右来源行。"+operation,index},5,5,4));
  }
  const changed=result.rows.findIndex(row=>row.status==="different");
  if(changed>=0){
    options.push(option({action:"changes",title:"先查看 "+result.changed+" 项数值差异",label:"看差异",
      detail:"从第 "+(changed+1)+" 项开始对照两侧数值和来源行。可随时切回全部项目。",index:changed},3,3,2,"experience"));
  }
  return options;
}

// Keep only the two strings the real verifier needs and closed rule names.
// Never retain the request, allocation, result object or arbitrary flags.
export function listProof(run:VerifiedRun,text:unknown,explicit:unknown){
  if(run.kind!=="create"||typeof text!=="string")return;
  const {rules,output,removed}=run.result;
  const locked=cleaningSteps.filter(k=>Array.isArray(explicit)&&explicit.includes(k));
  if(["trim","compact","unique","number"].every(k=>[...rules,...locked].some(step=>step===k)))return;
  return {text,output,removed,rules:[...rules],locked};
}
export type ListProof=NonNullable<ReturnType<typeof listProof>>;

// Bounded exploration uses the same exact checks as user execution. A gain
// must be demonstrated on this task; a plausible-looking label is not a test.
export function improvement({text,rules,output,removed:previous,locked}:ListProof,live:()=>boolean){
  const variants:CleanStep[][]=[["trim","compact","unique"],["unique"],["compact"],["number"]];
  let best=0,found:Candidate|undefined;
  const tested=new Set<string>();
  for(const additions of variants){
    const next=cleaningSteps.filter(k=>rules.includes(k)||additions.includes(k)&&!locked.includes(k));
    const delta=next.filter(k=>!rules.includes(k));
    if(!delta.length||tested.has(next.join()))continue;
    tested.add(next.join());
    if(!live())return;
    const job=runListTool(text,next).result;
    if(!live())return;
    if(job.output===output)continue;
    const removed=job.removed-previous;
    const numbered=delta.includes("number");
    const rows=job.output.split("\n").length;
    if(numbered&&(rows<2||/^\d+[.、)]\s*/.test(output)))continue;
    // Prefer a smaller set when it produces the same observable result.
    const gain=(removed>0?10+removed:numbered?1:4)-delta.length/10;
    if(gain<=best)continue;
    best=gain;
    const effect=removed>0?"可再去掉 "+removed+" 行重复内容":numbered?"可给 "+rows+" 行添加序号":"可统一多余的空白";
    found=option({action:"list",title:effect,label:"填入整理步骤",
      detail:"增加「"+delta.map(k=>labels[k]).join("、")+"」，已通过 "+job.tests+
        " 项样例和原文核验。先预览步骤，确认后再整理。",
      rules:next,checks:job.tests},removed>0?5:numbered?1:3,Math.min(5,delta.length+2),2,"experience",true);
  }
  return found;
}

export function prepare(run:VerifiedRun):Prepared{
  const result=starting(run.kind);
  if(run.kind==="compare")result.candidates.unshift(...review(run.result));
  if(run.kind==="study"){
    const {blocks,cards}=run.result;
    result.anchors=cards.map(card=>blocks.indexOf(card.excerpt));
    if(cards.length&&result.anchors.every(i=>i>=0)){
      result.candidates.unshift(option({action:"practice",title:"试一道原文填空",label:"打开练习",
        detail:"已从 "+blocks.length+" 段材料核对 "+cards.length+" 道练习。先自己回答，需要时再对照原文。",index:0},2,2,5,"experience"));
    }
    if(blocks.length)result.candidates.push(option({action:"excerpt",title:"先读一段原文",label:"回到原文",
      detail:"从第 1 段开始，试着用一句话概括，再和提要对照。",index:0},1,1,4));
  }
  if(run.kind==="create"){
    const {tests,rules}=run.result;
    if(tests>=4)result.candidates.unshift(option({action:"save",title:"把这套整理步骤留给下次",label:"定位保存工具",
      detail:"这套 "+rules.length+" 步清单工具已通过 "+tests+" 项核验。保存后可用新材料直接复用，当前内容不会写进工具。",
      checks:tests},1,4,2,"discovery",true));
  }
  return result;
}

export function practice(prepared:Prepared,index:number,attempts:number){
  const anchor=prepared.anchors[index];
  if(!Number.isInteger(anchor)||anchor<0)return;
  if(attempts>=2)return option({action:"excerpt",title:"回到出题的那一段",label:"看原文位置",index:anchor,
    detail:"第 "+(index+1)+" 题来自第 "+(anchor+1)+" 段。先看空格前后的关系，再用自己的话复述。"},5,4,5);
  return option({action:"practice",title:"先找前后线索",label:"再试这道题",index,
    detail:"第 "+(index+1)+" 题先读空格前后的词，判断缺的是名称还是动作。仍有困难时可回到原文。"},4,2,5);
}
