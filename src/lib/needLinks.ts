import type {Routine37} from "./dialogue37";

type Named={id:string;name:string};
type Plan=Named&{board?:string;steps?:readonly {kind?:string;label?:string;goal?:string}[]};
export type NeedStatus={
  boards:readonly (Named&{cells?:readonly string[]})[];
  plans:readonly Plan[];
  skills:readonly Named[];
  resources:readonly (Named&{type?:string})[];
};
export type NeedLink={
  index:number;boards:string[];plans:string[];skills:string[];resources:string[];capabilities:string[];
};

// Keep project names intact. A verb, a common file type, a panel or a time of day
// on its own is not evidence of a shared subject. Never inspect resource bodies.
const lead=/^(?:请|帮我|我想|打开|查看|查阅|搜索|检索|阅读|学习|复习|参考|查找|处理|创建|使用|整理|分析|比较|对比|对照|核对|运行|记录|编写|继续|进行|开发|制作|研究|复现|验证|关于|相关|一下|一份|一篇|两篇|几篇|多篇|我的|一个|这个|一些|看看|读|看|写|查|用|跑|做|的)+/;
const suffix=/(?:工作空间|工作台|工作流|工作区|实验室|资料库|小工具|小程序|工作日|周末|每天|上午|下午|晚上|今天|项目|空间|计划|方案|工具|文献|论文|阅读|文档|资料|材料|文件|笔记|手记|总结|代码|源码|程序|实验|仿真|复现|记录|数据|表格|分析|对比|对照|结果|报告|测试|相关|问题|任务|清单|待办|网页|网站|视频|游戏|工作|生活|娱乐|模式|东西|的)$/;
const common=/^(?:a|an|the|of|my|for|and|data|pdf|txt|csv|md|docx?|xlsx?|code|notes?|papers?|study|lab|read|project|test|tools?|report|files?|实验|学习|研究|课程|文章|软件|应用|操作|开发|资料|查找|整理|办公|日常|换算|文档|随便|日程|阅读|提醒|创作)$/;
function normalized(value:string){
  return value.slice(0,160).normalize("NFKC").toLowerCase().trim();
}
function subject(label:string){
  // Only strip trailing artifact terms. “材料力学” must not match “量子力学”.
  let text=normalized(label).replace(lead,"").trim();
  while(suffix.test(text))text=text.replace(suffix,"").trim();
  return (text.match(/[\p{Script=Han}]+|[a-z0-9]+(?:[-+][a-z0-9]+)*/gu)??[])
    .filter(word=>word.length>=2&&!common.test(word)&&!/^\d+$/.test(word));
}
function contains(name:string,word:string){
  if(/^[a-z0-9]/.test(word))return name.match(/[a-z0-9]+(?:[-+][a-z0-9]+)*/g)?.includes(word)??false;
  return name.includes(word);
}
function valid(id:string){
  return typeof id==="string"&&/^[\w-]{1,86}$/.test(id)&&!Object.hasOwn(Object.prototype,id);
}
function ranked<T extends Named>(items:readonly T[],score:(item:T)=>number){
  const entries=items.filter(item=>valid(item.id)).map(item=>({id:item.id,score:score(item)}))
    .filter(item=>item.score>0).sort((a,b)=>b.score-a.score);
  return [...new Set(entries.map(item=>item.id))].slice(0,3);
}

// These are references for a preview, not requests. No inferred next step,
// permissions, arguments or user-supplied operation names cross this boundary.
export function needLinks(groups:readonly Routine37[],status:NeedStatus):NeedLink[]{
  return groups.map(({title,steps},index)=>{
    const labels=[...new Set([title,...steps.map(step=>step.label)].map(normalized))];
    const topics=labels.map(subject).filter(words=>words.length);
    const kinds=new Set<string>(steps.map(step=>step.kind).filter(Boolean));
    const score=(value:string)=>{
      const name=normalized(value);
      if(!topics.some(words=>words.every(word=>contains(name,word))))return 0;
      return labels.includes(name)?4:2;
    };
    const plans=ranked(status.plans,p=>{
      const match=Math.max(score(p.name),...(p.steps??[]).slice(0,32).map(s=>score(s.label||s.goal||"")));
      return match&&match+Number(p.steps?.some(s=>s.kind&&kinds.has(s.kind))??false);
    });
    const linked=new Set(status.plans.filter(p=>plans.includes(p.id)).map(p=>p.board));
    const boards=ranked(status.boards,b=>{
      const match=score(b.name);
      return linked.has(b.id)?8:match&&match+Number(b.cells?.some(k=>kinds.has(k))??false);
    });
    const skills=ranked(status.skills,s=>score(s.name));
    const reading=steps.filter(s=>s.kind==="library"||/论文|文献|研读/.test(s.label))
      .map(s=>subject(s.label)).filter(words=>words.length);
    const document=(type?:string)=>!type||["文档","笔记","网页摘录","数据"].includes(type);
    const resources=ranked(status.resources,r=>{
      const match=score(r.name);
      const aboutReading=document(r.type)&&reading.some(words=>words.every(w=>contains(normalized(r.name),w)));
      return aboutReading?match+4:match;
    });
    const capabilities:string[]=[];
    if(boards.length)capabilities.push("board");
    if(skills.length)capabilities.push("use");
    if(resources.length)capabilities.push("read");
    if(reading.length){
      const docs=status.resources.filter(r=>resources.includes(r.id)&&document(r.type));
      // Reading A and B is not evidence of two sources about A.
      const pair=reading.some(words=>{
        const related=docs.filter(r=>words.every(w=>contains(normalized(r.name),w)));
        return new Set(related.map(r=>r.id)).size>=2;
      });
      if(pair)capabilities.push("study");
    }
    if(labels.some(s=>/抛体|平抛|斜抛|直线拟合|(?<!非)线性拟合|跑实验|做实验(?!记录)/.test(s)))capabilities.push("bench");
    if(kinds.has("dev"))capabilities.push("dev");
    if(kinds.has("forge")&&!skills.length)capabilities.push("tool");
    if(kinds.has("game")&&labels.some(s=>/四子连珠/.test(s)))capabilities.push("play");
    if(kinds.has("talk")&&labels.some(s=>/咚豆|一起讨论/.test(s)))capabilities.push("ask");
    return {index,boards,plans,skills,resources,capabilities};
  });
}
