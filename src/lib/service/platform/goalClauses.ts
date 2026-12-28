import type {Design} from "./contract";

// Work on the planner's normalized text. Offsets stay tied to the request,
// even when binding a table column replaces an earlier keyword match.
export type Clause={start:number;end:number;text:string};
const boundary=/[,、;。!?]|然后|接着|随后|之后|同时|此外|另外|还要|最后|并且|以及|(?<!合|一|归)并|(?<!不|别)再|(?<!求|总|之|综|饱|汇总)和|后(?=用|把|将|按|去|转|翻译|导|发送|上传|压缩|统计|计算|求|生成|显示)/g;
export function clauses(q:string){
  const result:Clause[]=[];
  let start=0;
  const close=(end:number)=>{
    if(end>start)result.push({start,end,text:q.slice(start,end)});
  };
  for(const hit of q.matchAll(boundary)){
    close(hit.index);
    start=hit.index+hit[0].length;
  }
  close(q.length);
  return result;
}

const refusal=/^(?:也|且|请|但|而|还是|先)*(?:不要|不能|不用|不想|无需|禁止|停止|跳过|取消|不做|不再|别)/;
const format=/^(?:请|能|可以|支持)?(?:导出(?:为)?(?:表格|csv|文本)|保留原(?:文|始数据|表格|始清单)|前后对照|反复使用|长期使用|复用|沿用)$/;
const preference=/^(?:请|尽快|立刻|立即|马上|越快越好|质量优先|充分比较|紧急|速度优先|赶时间|快速|不用等|教我|跟着学|一步步|带我|本机模型|请用本机模型|请内置模型|不着急|不赶时间|不急|不紧急|仔细|认真|慢慢来|(?:可以|愿意)多?等(?:一会儿?)?|(?:立即|直接)给我?结果)+$/;
const wrapper=/^(?:我想|帮我|给我|请|我需要|做|建|创建|制作|搭|新建|工作台|工作模块).*(?:工作模块|工作台|表单|工具|模块|登记表)$/;
const unsupported=/翻译|译成|转(?:换)?(?:成|为)?拼音|上传|转发|发送|群发|发给|压缩成|发邮件|中位数|标准差|方差|众数|百分位/;
// A form name is a declaration only at the start and immediately before
// a field list. Never drop an arbitrary clause just because it ends in 表.
// Keep spaces in the actual labels and remove the title before extracting
// fields, so that e.g. 登记簿 and 记录卡 do not produce fields 簿 and 卡.
export function formBody(goal:string){
  const raw=goal.normalize("NFKC");
  const heading=/^([^,、;。:\n]{1,64})[,;。:\n]\s*(?=字段|输入项|记录|录入|登记|填写|每条|每次|包含|包括|需要)/.exec(raw);
  if(!heading)return;
  const title=heading[1].replace(/\s+/g,"");
  if(!/^(?:我想|我需要|请|帮我|给我|麻烦)*(?:新建|创建|建立|建|搭建|制作|做|生成|设计)(?:一?[个张份本套])?.{0,32}(?:表格|表|单|簿|册|卡|台账|记录本)$/.test(title)||
     clauses(title).length!==1||unsupported.test(title))return;
  return raw.slice(heading[0].length);
}
export function uncovered(parts:Clause[],claims:{pos:number;op:string}[],labels:string[],denied:string[]){
  const seen=new Set<string>();
  let followingSummary=false;
  for(const part of parts){
    const {start,end,text}=part;
    if(refusal.test(text)||denied.includes(text)||preference.test(text)||format.test(text))continue;
    if(unsupported.test(text))return true;
    if(/^(?:请|再)?(?:去掉|移除|删除)/.test(text)&&denied.some(alias=>text.endsWith(alias)))continue;
    const here=claims.filter(hit=>hit.pos>=start&&hit.pos<end);
    if(here.length){
      followingSummary=here.at(-1)?.op==="local.describe";
      for(const {op} of here){
        if(seen.has(op))return true; // no implicit reuse across distinct commands
        seen.add(op);
      }
      continue;
    }
    // A field list may itself contain several punctuation-separated items.
    if(labels.includes(text)||labels.some(label=>text.includes(label))&&/(?:字段|记录|设定|设置|登记|录入|填写|需要|输入|包括|包含|每条|每次)/.test(text))continue;
    if(!seen.size&&wrapper.test(text))continue;
    // The single numeric summary returns ALL these measures, including
    // enumerations such as “求均值、极差和总和”. Do not reuse a summary
    // across distinct targets or across a transformation.
    if(followingSummary&&/^(?:和|及|求|计算|给出|的)*(?:平均值?|均值|最[大小]值|总和|合计|求和|极差)$/.test(text))continue;
    return true;
  }
  return false;
}

const ordinal=/第([一二三四五六七八九十\d]+)份(?:材料|文本|数据|清单|内容)?/g;
const integer=(s:string)=>Number(s)||["一","二","三","四"].indexOf(s)+1;
const prefix=/^(?:帮我|给我|请|先|将|对|把|分别|同时|另外|再|另|和|并|[,、;。])*$/;
// undefined means ordinary single-goal grammar. [] means the user specified
// independent material, but its operands cannot be assigned unambiguously.
export function operands(q:string):string[]|undefined{
  const each=/([两一二三四五六七八九十\d]+)份(?:材料|文本|数据|清单|内容)?(?:分别|各自|各)/.exec(q)??
    /分别(?:给|对|把|将)?([两一二三四五六七八九十\d]+)份(?:材料|文本|数据|清单|内容)?/.exec(q);
  const hits=[...q.matchAll(ordinal)];
  if(each){
    const count=each[1]==="两"?2:integer(each[1]);
    const action=q.slice(each.index+each[0].length);
    if(hits.length||count<2||count>4||!prefix.test(q.slice(0,each.index))||!action||
       /份|(?<!求|总|之)和|与|分别|各自|、|,(?!再|然后|接着|最后)/.test(action))return [];
    return Array.from({length:count},()=>action);
  }
  if(!hits.length){
    // A two-input built-in already has typed ports. Other plurals need
    // an explicit “分别” or numbered instructions before we can bind them.
    const rest=q.replace(/核对两份数据|(?:合并|拼接)两份(?:材料|文本)/g,"");
    return /(?:另一份|另取一份|另外一份|分别处理|分别对.{0,4}份|[两二三四五六七八九十2-9\d]+份(?:材料|文本|清单|内容|数据))/.test(rest)?[]:undefined;
  }
  if(hits.length>4||!prefix.test(q.slice(0,hits[0].index)))return [];
  const result:string[]=[];
  for(const [i,hit] of hits.entries()){
    if(integer(hit[1])!==i+1)return [];
    const action=q.slice(hit.index+hit[0].length,hits[i+1]?.index);
    const step=hits[i+1]?action.replace(/[,、;。]?(?:同时|另外|并|另|再|(?<!求|总|之)和)?(?:将|对|把)?$/,""):action;
    if(!step||/另一份|另取一份|另外一份|(?:分别|各自)/.test(step))return [];
    result.push(step);
  }
  return result;
}

// Every sub-plan has a single input. Copy only its own local edges,
// assigning fresh identities before validating the combined design.
export function independent(plans:Design[]):Design{
  const combined:Design={version:1,title:plans.length+" 份材料分别处理",summary:"",fields:[],steps:[],views:[]};
  for(const [i,d] of plans.entries()){
    const name=(label:string)=>("第 "+(i+1)+" 份 · "+label).slice(0,64);
    const field=d.fields[0],id="f"+(i+1);
    const links=new Map([[field.id,id]]);
    combined.fields.push({...field,id,label:name(field.label)});
    for(const step of d.steps){
      const sid="s"+(combined.steps.length+1);
      combined.steps.push({...step,id:sid,label:name(step.label),from:step.from.map(key=>links.get(key)!)});
      links.set(step.id,sid);
    }
    for(const v of d.views)combined.views.push({...v,id:"v"+(combined.views.length+1),label:name(v.label),from:links.get(v.from)!});
  }
  combined.summary=combined.steps.map(s=>s.label).join(" · ").slice(0,380);
  return combined;
}
