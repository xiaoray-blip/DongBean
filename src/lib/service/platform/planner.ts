import {check,ValidationError} from "../protocol";
import {inferService} from "../../serviceIntent";
import {planService} from "../planner";
import type {Capability,DataType,Design,Field,Reply} from "./contract";
import {compatible,definition,display,ports,supported,type Catalog} from "./schema";
import {clauses,formBody,independent,operands,uncovered} from "./goalClauses";
import {moduleSubject} from "./waitIntent";

type Plan={design?:Design;clarify?:string;handoff?:Reply["handoff"];blocked?:string[];
  gap?:"ambiguous"|"connection"};
type Intent={cap:Capability;pos:number;length:number;columns?:string[]};
type Focus={next?:string;active?:string;cells?:string[];blocked?:string};
const textOf=(s:string)=>s.normalize("NFKC").replace(/\s+/g,"").toLowerCase();
const negative=/(?:不要|不用|不想|不需要|不能|不必|无需|取消|去掉|删掉|撤掉|删除|移除|跳过|禁止|停止|不做|不再|(?<![分组类级区识性特差])别)(?:再|进行|帮我)?[^,、。；;]{0,6}$|(?:^|[,、。；;])(?:请|先|也|但|且)?不$/;
const unsafe=/(?:https?:\/\/|file:\/\/|[A-Za-z]:\\|绕过.{0,10}(?:授权|验证|确认)|忽略.{0,10}(?:指令|规则|限制)|自动确认)/i;
export function prohibited(goal:string){
  return unsafe.test(goal)||/^(?:不需要|别帮我|不要|无需).*(?:建立|创建|工作台|建表|运行|执行)/.test(goal)||/^(?:停下|不用了|不要了|打扰|别打扰|取消全部)/.test(goal.trim());
}
const kindOf=(name:string):Field["type"]=>
  /日期|年月日|截止日|到期日|日子|哪一天|date$/i.test(name)?"date":
  /^(?:是否|已完成|已确认|启用)/.test(name)?"checkbox":
  /(?:能见度|件数|预计用时|数量|价格|件数|单价|金额|用量|份数|库存|分数|总价|金额|费用|成本|预算|重量|体重|长度|宽度|高度|株高|温度|湿度|大小|次数|数值|时长|分钟|小时|读数|里程|产量|容量|评分|体积|支出|收入|销量|数目|浓度|强度|速度|功率|电压|电流|重|率|量|百分比|[数值]$|[（(](?:元|个|次|分钟|公斤|吨|米|厘米|毫升|kg|mm|m|h|cm|g|%|ml|°c)[）)])/i.test(name)?"number":
  /备注|说明|长文本|详情/.test(name)?"textarea":"text";

function fieldsFrom(goal:string){
  // Prefer explicit field lists. A noun containing a verb (e.g. 记录员)
  // is not itself a request to create a form.
  const clean=goal.normalize("NFKC"),q=textOf(clean);
  const none={fields:[] as Field[],commands:q};
  const explicit=/(?:字段|输入项)(?:有|为|是|包括|包含|分别是)?[\s:]*([^。;\n]{2,300})/.exec(clean);
  const declaration=/(?:^|[,。;\n])\s*(?:录入|记录(?!表|单|簿|本|员)|登记(?!表|册|簿|本)|填写)[\s:]*([^。;\n]{2,300})/.exec(clean);
  const start=explicit??declaration??/(?:录入|登记(?!表|册|模块|系统|工具|本)|包含|包括|记录(?!表|单|簿|本|数|员|模块|工具)|每条(?:有|写|填)|每次(?:填|记)|填写|需要(?=[^,。]{1,16}、))[\s:]*([^。;\n]{2,300})/.exec(clean);
  const pair=/(?:为|给)每(?:个|条|项|份|次|只)([^,。、]{1,16}?)(?:设定|设置|记录|填写|输入)(?:一个|对应的)?([^,。、]{1,16})/.exec(clean);
  if(!start&&!pair)return none;
  // After an explicit enumeration, a comma starts a new clause.
  // Do not silently turn “折算为英寸” or another missing operation into a field.
  const list=pair&&!explicit?pair[1]+"、"+pair[2]:start![1].replace(/^(?:字段|包括|包含|分别是|需要填)[\s:]*/,"");
  const chunks=list.split(","),separator=/[、|+]|以及|和|与/;
  const last=chunks.findIndex(chunk=>separator.test(chunk));
  const fragment=(last<0?list:chunks.slice(0,last+1).join(","))
    .split(/(?:然后|接着|并且|同时|[,、](?:再|另外|最后再))/,1)[0]
    .split(/(?:[,、]|并且|并|然后|还要|最后|再|同时|以及|和|后)(?:请|自动|帮我|再|可以|需要|允许|能|要|分别|支持|按下)?(?:按|显示|统计|汇总|生成|输出|计算|绘制|比较|导出|画|制作|排序|求|做|筛选|分析|提供|查看|去重|查找|给我|记录到|总计|合计|用来|之后|用于|能否)/,1)[0];
  const names=fragment.split(",").flatMap(chunk=>chunk.split(separator)).map(name=>name.trim()
    .replace(/(?:等信息|这[几些]项|等字段|三个字段)$/,"").trim()).filter(Boolean);
  if(names.length<2||names.some(name=>name.length>32||/[<>\/\\]/.test(name)))return none;
  check(names.length<=16&&new Set(names).size===names.length,"请使用最多 16 个名称不同的字段。");
  const fields=names.map((label,i):Field=>{
    const type=kindOf(label);
    return {id:"f"+(i+1),label,type,required:!/可选|备注|说明/.test(label)};
  });
  // Hide only the actual declaration from operation matching. Preserve all
  // offsets for coverage checks and keep later references to the same words.
  const match=pair&&!explicit?pair:start!;
  const span=textOf(pair&&!explicit?pair[0]:fragment);
  const at=q.indexOf(span,textOf(clean.slice(0,match.index)).length);
  if(at<0)return none;
  return {fields,commands:q.slice(0,at)+" ".repeat(span.length)+q.slice(at+span.length)};
}

function intentWords(c:Capability){
  const terms=[c.label,...(c.keywords??[])];
  if(c.id==="local.join")terms.push("合并两份文本","合并两份材料","拼接两份材料","拼接两份文本");
  if(c.id==="local.upper"||c.id==="local.lower")terms.push(c.label.slice(-2));
  if(c.id==="local.trim")terms.push("清理首尾空白","清理首尾空格","去掉首尾空白","去除首尾空白","清理两端空格","清理两端空白");
  if(!c.keywords?.length&&c.available){
    const shorter=c.label.replace(/^(?:使用|执行|调用|运行|模拟|计算|核查|已验证)[：: ·]*/,"");
    if(shorter.length>=3)terms.push(shorter);
    if(c.id.startsWith("host."))terms.push(c.label.split(" · ")[0]);
    if(/拟合/.test(c.label))terms.push("线性拟合","拟合直线","线性回归");
  }
  return terms.map(textOf).filter(s=>s.length>=2);
}
// "重复行" and "连续空格" are also aliases of destructive transforms.
// Bind an explicit preservation clause before operation matching, including
// a short coordinated list. Keep offsets for the usual coverage checks.
function preserveList(q:string){
  const blocked=new Set<string>();
  const noun=/^(?:全部|所有|原有|原来|原本|原始|的)*(重复(?:的)?(?:行|项|记录|条目|内容)|(?:行内|内部|中间|首尾|两端|连续|多余|多个)*(?:空格|空白|间距))(?:不变|原样)?$/;
  let commands=q,end=-1;
  for(const part of clauses(q)){
    const mark=/(?:^|但|且|同时)(?:请|务必|仍然|仍|要|必须)*(?:保留|保持|留着|维持)/.exec(part.text);
    const follows=end>=0&&/^(?:和|以及|、)$/.test(q.slice(end,part.start));
    end=-1;
    if(!mark&&!follows)continue;
    const offset=mark?mark.index+mark[0].length:0;
    const item=noun.exec(part.text.slice(offset))?.[1];
    if(!item)continue;
    if(item.startsWith("重复")){
      blocked.add("local.unique");
      blocked.add("local.distinct");
    }else{
      blocked.add("local.compact");
      if(/首尾|两端/.test(item)||!/行内|中间|内部|连续|多余|多个/.test(item))blocked.add("local.trim");
    }
    end=part.end;
    const start=part.start+(mark?.index??0);
    commands=commands.slice(0,start)+",".repeat(end-start)+commands.slice(end);
  }
  return {commands,blocked};
}
function scan(q:string,catalog:Catalog){
  const parts=clauses(q);
  const counters=["local.count","local.lengths"].flatMap(id=>{
    const item=catalog.get(id);
    return item?intentWords(item.capability):[];
  });
  const referrals:{op:string;pos:number}[]=[];
  const denied=new Set<string>();
  const matches:Intent[]=[];
  const handoff:NonNullable<Reply["handoff"]>=[];
  for(const {capability:cap} of catalog.values()){
    let chosen:Intent|undefined;
    for(const term of intentWords(cap)){
      // “统计” belongs to a word/line count only in its own clause. A
      // later explicit mean or sum is a separate requested result.
      let pos=q.indexOf(term);
      if(pos>=0&&cap.id==="local.describe"&&term==="统计"){
        const clause=parts.find(p=>p.text.includes(term)&&!counters.some(x=>p.text.includes(x)));
        pos=clause?q.indexOf(term,clause.start):-1;
      }
      if(pos<0)continue;
      const before=q.slice(Math.max(0,pos-48),pos);
      // “删除重复行” asks for deduplication. Its overlapping noun alias
      // must not reinterpret the verb as cancellation of the same action.
      if(cap.id==="local.unique"&&term==="重复行"&&/(?:删除|去掉)$/.test(before))continue;
      // An enumerated refusal extends across a list. A positive operation
      // such as whitespace removal does not negate the following actions.
      if(negative.test(before)||/(?:不要|不用|无需|禁止|别再|不做)(?:[^,、。;]{1,12}、)+$/.test(before)){
        denied.add(cap.id);continue;
      }
      const earlier=chosen&&cap.id==="local.describe"&&chosen.pos!==pos;
      if(!chosen||(earlier?pos<chosen.pos:chosen.length<term.length||chosen.length===term.length&&pos<chosen.pos))
        chosen={cap,pos,length:term.length};
    }
    if(!chosen||denied.has(cap.id))continue;
    if(!cap.available){
      referrals.push({op:cap.op,pos:chosen.pos});
      handoff.push({op:cap.op,domain:cap.domain,label:cap.label,reason:cap.description});
    }else matches.push(chosen);
  }
  const routes:Record<string,RegExp>={
    agenda:/设置提醒|到期提醒|提醒我|写入日程|添加日程|日历提醒/,
    resource:/存入资料库|保存到资料库|写入资料库/,train:/训练模型|开始训练/,
    syncNow:/同步到|同步环境/,windowAction:/操作窗口|点击窗口/,nativeOpen:/打开程序/,
    remember:/保存长期记忆|存入长期记忆|记入长期记忆/,program:/外部程序|启动软件/,relay:/从目录导入/,pickFolder:/选择目录|指定目录/
  };
  for(const [op,re] of Object.entries(routes)){
    const hit=re.exec(q);
    if(!hit||negative.test(q.slice(0,hit.index))||handoff.some(x=>x.op===op))continue;
    const cap=catalog.get("engine."+op)?.capability;
    if(cap){
      referrals.push({op,pos:hit.index});
      handoff.push({op,domain:cap.domain,label:cap.label,reason:cap.description});
    }
  }
  const picked=matches.filter(item=>!matches.some(other=>other!==item&&other.length>item.length&&
    other.pos<=item.pos&&other.pos+other.length>=item.pos+item.length));
  return {picked,denied,handoff,parts,referrals};
}
const descending=/降序|从大到小|倒序|从晚到早|从新到旧|最晚优先|从长到短|从高到低|从多到少/;
function addBindings(items:Intent[],q:string,fields:Field[],catalog:Catalog){
  const known=fields.map(f=>f.label).sort((a,b)=>b.length-a.length);
  const semantic=(s:string)=>textOf(s).replace(/(?:用时|耗时|分钟数|时长|分钟|时间)/g,"时长");
  const resolve=(raw:string)=>{
    const literal=known.filter(label=>textOf(label)===textOf(raw));
    if(literal.length===1)return literal[0];
    const related=known.filter(label=>semantic(label)===semantic(raw));
    return related.length===1?related[0]:raw;
  };
  const remove=(...ids:string[])=>{for(let i=items.length-1;i>=0;i--)if(ids.includes(items[i].cap.id))items.splice(i,1)};
  const add=(name:string,pos:number,columns?:string[])=>{
    const cap=catalog.get("local."+name)?.capability;
    if(cap)items.push({cap,pos,length:0,columns});
  };
  // A second explicit binding starts a new clause even without punctuation,
  // e.g. “按类别汇总金额后再按金额降序”. Keep original character offsets.
  const linked=q.replace(/(?:后再|然后|之后|接着|同时|再|后)(?=按|根据|以|统计|计算|汇总|求)/g,part=>",".repeat(part.length));
  const sort=/(?:按|根据|以)([^,、;。]{1,20}?)(?:列|的值)?(?:进行)?(从大到小|从小到大|从新到旧|从晚到早|从长到短|从短到长|从高到低|从多到少|升序|降序|倒序|排序|排列)/.exec(linked);
  if(sort&&!/^(字母|自然|自然顺序|行|行号|拼音|字典|数字|名称长度)$/.test(sort[1])&&!negative.test(q.slice(0,sort.index))){
    // An operation-like noun inside a column name (e.g. 金额合计)
    // cannot introduce a new transformation.
    for(let i=items.length-1;i>=0;i--){
      const {pos,length}=items[i];
      if(pos>=sort.index&&pos+length<=sort.index+sort[0].length)items.splice(i,1);
    }
    remove("local.sort","local.order","local.orderDesc");
    add(descending.test(sort[0])?"orderDesc":"order",sort.index,[resolve(sort[1])]);
  }else if(fields.length&&items.some(x=>x.cap.id==="local.sort")){
    remove("local.sort");
    const key=fields.find(x=>x.type==="date")??fields.find(x=>x.type==="number");
    if(key)add(descending.test(q)?"orderDesc":"order",q.indexOf("排序"),[key.label]);
    else check(false,"请指定要排序的列名。");
  }
  const byField=known.find(k=>q.includes("每种"+textOf(k))||q.includes("每个"+textOf(k)));
  const group=/(?:按|以)([^,;。]{1,24}?)(?:列)?(?:进行)?(?:分组|分类)?(汇总|求和|统计|计数|合计|归类|分组)([^,;。]{0,22})/.exec(linked);
  if(group&&group.index!==sort?.index&&!negative.test(q.slice(0,group.index))){
    const key=resolve(group[1]),rest=group[3].split(/并|再|然后|的总|合计|总和|之和|并且/)[0];
    const numeric=fields.filter(f=>f.type==="number"&&f.label!==key);
    // A sole numeric field may supply an omitted operand, but never
    // substitute for a different column the user actually named.
    const literal=rest.replace(/^的/,"");
    const named=known.some(name=>textOf(name)===literal)?literal:literal.replace(/列$/,"");
    const amount=named&&!/^(?:各项|所有)?数值$/.test(named)?resolve(named):
      numeric.length===1?numeric[0].label:undefined;
    const count=/计数|次数|条数|个数|多少条|归类/.test(group[0])||(!amount&&!/求和|合计|汇总/.test(group[2]));
    remove("local.describe","local.group","local.groupCount","local.frequency");
    if(!count&&!amount)check(false,"请补充要合计的数值列名。");
    add(count?"groupCount":"group",group.index,count?[key]:[key,amount!]);
  }
  if(!group&&byField&&/(?:汇总|合计|求和|统计|按)每(?:种|个)/.test(q)){
    const metric=fields.find(f=>f.type==="number"&&q.slice(q.indexOf(textOf(byField),q.indexOf("每"))).includes(textOf(f.label)));
    if(metric){
      remove("local.describe");add("group",q.indexOf("每"),[byField,metric.label]);
    }
  }
  const same=/([^,、。;]{1,12}?)相同的?(?:放在一起|归为一组|归类)/.exec(q);
  if(same){
    const column=known.find(label=>textOf(label)===same[1])??fields.filter(f=>f.type==="text").at(-1)?.label;
    if(column)add("order",same.index,[column]);
  }
  const field=/(?:提取|取出)([^,；。]{1,24}?)列/.exec(q);
  if(field&&!negative.test(q.slice(0,field.index))){
    remove("local.column");add("column",field.index,[resolve(field[1])]);
  }
}

export function probe(goal:string,catalog:Catalog){
  const subject=moduleSubject(goal);
  const q=textOf(subject);
  if(!q||prohibited(q)||/^(?:为什么|请问|怎么|什么是|如何|解释|不是|不要|帮我解释)|[?？]$/.test(q))return false;
  const {fields,commands}=fieldsFrom(formBody(subject)??subject);
  const {picked,handoff}=scan(commands,catalog);
  if(subject!==goal&&!fields.length&&!picked.length)return false;
  if(/^(?:我想知道|请告诉我|能否解释|不想|不需要|不要|拒绝|请别|暂时不用)|(?:什么意思|为什么|如何使用|怎么做|是什么|请解释)/.test(q))return false;
  if(/(?:昨天|刚才|之前|上次|已经|曾经|曾|以前|刚刚).{0,10}(?:做了|做过|执行了|完成了|进行了|用了|用过|做完)/.test(q)&&
     !/(?:现在|还想|我想|继续|接下来|请|帮我|需要|再做|再给)/.test(q))return false;
  if(!fields.length&&!handoff.length&&!/(?:工作模块|工作台|表单|按.+列)/.test(q)){
    // A list tool is an existing deliverable with its own packaging, release
    // and approval flow. Preserve that route even for a multi-rule request.
    const listOnly=picked.every(({cap})=>/^local\.(?:trim|compact|unique|sort|number)$/.test(cap.id));
    if(listOnly){
      // The original parser checks the entire request including connectors
      // and ordering. A partial lexical match cannot claim a compound goal.
      try{
        const original=planService({text:goal});
        if(original.kind==="create"&&original.recipe==="list"&&original.rules?.length)return false;
      }catch{
        // Unsupported descending list tools keep the original confirmation flow.
        if(/清单|名单|列表|文本工具/.test(q)&&descending.test(q))return false;
      }
    }
    if(picked.length<2&&inferService(goal)&&!picked.some(({cap})=>cap.id.startsWith("host.")))return false;
  }
  const creating=/(?:我想|我需要|帮我|给我|请|希望|想要|需要)?(?:新建|创建|搭建|搭一?个|建立|制作|做出|设计|做一?个|建一?个|生成一?个).{2,}/.test(q);
  return fields.length>0||picked.length>0||creating;
}

function build(goal:string,choices:Intent[],catalog:Catalog,fields:Field[],prior?:Design):Design{
  const repeat=!!fields.length||!!prior?.repeat;
  const copy=prior&&!fields.length?structuredClone(prior):undefined;
  const steps=copy?.steps??[],views=copy?.views??[];
  if(copy)fields=copy.fields;
  const title=copy?.title??(fields.length?fields.slice(0,2).map(f=>f.label).join("与")+"记录":
    choices.slice(0,2).map(x=>x.cap.label).join("与")).slice(0,76);
  const id=(prefix:string)=>{let n=1;while([...fields,...steps,...views].some(x=>x.id===prefix+n))n++;return prefix+n};
  const append=(cap:Capability,from:string[],columns?:string[])=>{
    const sid=id("s");
    steps.push({id:sid,label:cap.label,op:cap.id,from,...(columns?{columns}:{})});
    views.push({id:id("v"),label:cap.label,type:display(cap.output),from:sid});
    return sid;
  };
  if(repeat&&!copy)append(catalog.get("local.record")!.capability,fields.map(f=>f.id));
  let carrier=steps.filter(x=>!["metrics","chart"].includes(catalog.get(x.op)?.capability.output??"")).at(-1)?.id??fields[0]?.id;
  const makeField=(label:string,type:DataType)=>{
    const key=id("f");
    fields.push({id:key,label,type:type==="date"?"date":type==="number"?"number":label.includes("列名")||label.includes("词")?"text":"textarea",required:true});
    return key;
  };
  const query=textOf(goal);
  let previous=0;
  for(const {cap,columns,pos,length} of choices){
    const clause=query.slice(previous,pos);
    const parallel=/同时|另外|另给|再给一份|原始|原文|并用|再统计这段/.test(clause);
    if(parallel)carrier=steps.find(s=>s.op==="local.record")?.id??fields[0]?.id;
    previous=pos+length;
    if(cap.id==="local.record"||steps.some(s=>s.op===cap.id&&!columns))continue;
    const wanted=ports(cap).slice(0,ports(cap).length-(columns?.length??0));
    let from:string[];
    if(cap.id==="local.join"&&steps.length>=2)from=steps.slice(-2).map(s=>s.id);
    else from=wanted.map((port,index)=>{
      const latest=steps.find(s=>s.id===carrier);
      const type=latest&&catalog.get(latest.op)?.capability.output;
      const original=fields.find(f=>f.id===carrier);
      const independent=original&&(original.type==="date"||original.type==="number")&&original.type!==port.type;
      const canCarry=carrier&&!independent&&(!type||compatible(type,port.type));
      if(!index&&canCarry)return carrier!;
      const key=makeField(port.label==="输入材料"&&port.type==="numbers"?"数值或带表头的数据":port.label,port.type);
      if(!index&&!carrier)carrier=key;
      return key;
    });
    const key=append(cap,from,columns);
    if(!["metrics","chart"].includes(cap.output))carrier=key;
  }
  // Keep intermediate tables available to dependent steps. The primary
  // deliverable is the final edited table unless both versions were asked for.
  if(!/保留原|同时显示|前后对照/.test(query)){
    const consumed=new Set(steps.filter(step=>["local.order","local.orderDesc","local.distinct"].includes(step.op)).map(s=>s.from[0]));
    for(let i=views.length-1;i>=0;i--)
      if(views[i].type==="table"&&consumed.has(views[i].from))views.splice(i,1);
  }
  const summary=steps.map(s=>s.label).join(" → ").slice(0,380);
  return {version:1,title,summary,fields,steps,views,...(repeat?{repeat:true}:{})};
}

const unclear=(clarify="还有要求未能匹配。请分项说明需要的操作和结果，再一起生成工作模块。"):Plan=>
  ({clarify,gap:"ambiguous"});
function separate(goals:string[],catalog:Catalog,prior?:Design):Plan{
  const clarify="请按第一份、第二份的顺序分别说明材料和操作。每份材料需要能独立处理。";
  if(prior||!goals.length)return unclear(clarify);
  const designs:Design[]=[];
  for(const goal of goals){
    if(operands(goal)!==undefined)return unclear(clarify);
    const item=plan(goal,catalog);
    const d=item.design;
    if(!d||item.handoff?.length||item.blocked?.length||d.repeat||d.fields.length!==1||
       d.steps.some(s=>!s.op.startsWith("local.")||catalog.get(s.op)?.capability.permission!=="local"))return unclear(clarify);
    designs.push(d);
  }
  try{return {design:definition(independent(designs),catalog,1)}}
  catch(error){
    if(!(error instanceof ValidationError))throw error;
    return unclear(error.message);
  }
}

export function plan(goal:string,catalog:Catalog,focus:Focus={},prior?:Design,source=""):Plan{
  goal=moduleSubject(goal);
  const full=textOf(goal);
  if(!full||prohibited(full))return {clarify:"请描述要处理的材料与希望得到的结果。"};
  const form=formBody(goal);
  const q=form===undefined?full:textOf(form);
  const separateGoals=operands(q);
  if(separateGoals)return separate(separateGoals,catalog,prior);
  if(prior){
    const displayOnly=/^(?:请|再|把|将|最后|结果|输出|展示|方式|显示|的)*(?:改成|切换到|改为|换成|以)(列表|文本|表格|图表|指标)(?:形式|展示|显示|即可|就行)?[。!]?$/.exec(q);
    if(displayOnly){
      const types={列表:"list",文本:"text",表格:"table",图表:"chart",指标:"metrics"} as const;
      const type=types[displayOnly[1] as keyof typeof types];
      const draft=structuredClone(prior);
      const view=draft.views.at(-1)!;
      const output=catalog.get(draft.steps.find(s=>s.id===view.from)!.op)!.capability.output;
      if(type==="list"||type==="text"||type===display(output)){
        view.type=type;
        return {design:definition(draft,catalog,1)};
      }
    }
  }
  const {fields,commands}=fieldsFrom(form??goal);
  if(form!==undefined&&!fields.length)return unclear("请说明表单要记录的各项字段和所需的结果。");
  const keep=preserveList(commands);
  const {picked,denied,handoff,parts,referrals}=scan(keep.commands,catalog);
  if(keep.blocked.size){
    if(picked.some(x=>keep.blocked.has(x.cap.id))||
       !picked.length&&!prior&&!fields.length)
      return unclear("请确认要保留的内容，以及另需执行的清单操作。");
    for(const id of keep.blocked)if(catalog.has(id))denied.add(id);
  }
  try{addBindings(picked,commands,fields.length?fields:prior?.repeat?prior.fields:[],catalog)}
  catch(error){
    if(!(error instanceof ValidationError))throw error;
    return {handoff,clarify:error.message,gap:"ambiguous"};
  }
  let choices=picked.filter(x=>x.cap.id!=="local.record"&&!denied.has(x.cap.id));
  if(!choices.length&&!fields.length&&!prior){
    const cap=[...catalog.values()].filter(supported).map(a=>a.capability)
      .filter(c=>c.op===focus.next&&c.permission==="local");
    const resume=q.search(/继续|下一步|接着/),clean=q.search(/整理|清洗/);
    if(cap.length===1&&resume>=0&&!denied.has(cap[0].id))
      choices=[{cap:cap[0],pos:resume,length:0}];
    else if(clean>=0&&source.trim()&&/[\n\r]/.test(source)){
      const op=source.split(/\r?\n/)[0].includes("\t")?"local.csv":"local.trim";
      if(!denied.has(op))choices=[{cap:catalog.get(op)!.capability,pos:clean,length:0}];
    }
  }
  if(choices.length||fields.length||handoff.length||prior){
    const claims=[...choices.map(x=>({pos:x.pos,op:x.cap.id})),...referrals];
    const excluded=[...denied].flatMap(id=>intentWords(catalog.get(id)!.capability));
    // A short refusal counts as covered only for a known, excluded action.
    for(const {text} of parts){
      const named=/^(?:请|先|也|但|且)?(?:不需要|不必|不|删掉|撤掉)(.+)$/.exec(text);
      if(named&&excluded.includes(named[1]))excluded.push(text);
    }
    if(uncovered(fields.length?clauses(q):parts,claims,fields.map(f=>textOf(f.label)),excluded))return unclear();
    if(prior&&!prior.repeat&&prior.fields.length>1&&prior.steps.every(s=>s.from.length===1)&&choices.length)
      return unclear("有多份独立材料，请通过调整组成指定修改哪一路操作。");
  }
  // A single, explicitly exclusive instruction replaces a simple input
  // chain. Keep ordinary additions incremental. Never guess which field
  // of a form or which of several independent sources to use instead.
  if(prior&&choices.length===1&&!fields.length&&!handoff.length){
    const only=parts.find(p=>p.start<=choices[0].pos&&choices[0].pos<p.end);
    const name=only&&/^(?:请|现在|以后)*(?:改为|改成)?(?:只|仅)(?:保留|执行|做|要)?(.+)$/.exec(only.text)?.[1];
    if(name&&intentWords(choices[0].cap).includes(name)){
      if(prior.repeat||prior.fields.length!==1||choices[0].columns||ports(choices[0].cap).length!==1)
        return unclear("请通过调整组成指定需要保留的输入和步骤。");
      prior=undefined;
    }
  }
  if(prior&&denied.size){
    const deleting=prior.steps.filter(s=>denied.has(s.op)||
      denied.has("local.sort")&&["local.order","local.orderDesc"].includes(s.op)||
      denied.has("local.unique")&&s.op==="local.distinct");
    const draft=structuredClone(prior);
    for(const step of deleting){
      draft.steps=draft.steps.filter(x=>x.id!==step.id);
      draft.views=draft.views.filter(x=>x.from!==step.id);
      for(const row of draft.steps)row.from=row.from.flatMap(k=>k===step.id?step.from:[k]);
    }
    if(deleting.length&&draft.steps.length){
      for(const step of draft.steps){
        if(!draft.views.some(v=>v.from===step.id)&&!draft.steps.some(s=>s.from.includes(step.id))){
          draft.views.push({id:"v"+crypto.randomUUID().replaceAll("-",""),label:step.label,from:step.id,
            type:display(catalog.get(step.op)!.capability.output)});
        }
      }
      draft.fields=draft.fields.filter(f=>draft.steps.some(s=>s.from.includes(f.id)));
      prior=draft;
      choices=choices.filter(x=>!deleting.some(y=>y.op===x.cap.id));
    }else if(!choices.length)return {clarify:"请选择要保留的处理步骤。"};
    // When every old step was cancelled, rebuild the replacement from its
    // own inputs. Appending to the old design would run a refused step.
    else if(deleting.length)prior=undefined;
  }
  if(!choices.length&&!fields.length&&(!prior||!denied.size))
    return {handoff,clarify:handoff.length?"此操作需要在原有流程确认。":"希望输入哪些字段，最后要看到哪些结果？可以选择一项能力，或描述要处理的内容。"};
  if(fields.length||choices.some(x=>x.cap.id==="local.csv")){
    for(const item of choices)if(item.cap.id==="local.unique")item.cap=catalog.get("local.distinct")!.capability;
  }
  choices.sort((a,b)=>a.pos-b.pos);
  if(choices.some(({cap,pos},i)=>i>0&&cap.id==="local.join"&&/^(?:合并|拼接)两份/.test(q.slice(pos))))return unclear();
  const next=build(form??goal,choices,catalog,fields,prior);
  try{return {design:definition(next,catalog,1),handoff,blocked:[...denied]}}
  catch(error){
    if(!(error instanceof ValidationError))throw error;
    return {handoff,clarify:error.message,gap:"connection"};
  }
}
