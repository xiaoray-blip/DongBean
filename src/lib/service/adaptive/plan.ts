import { planService } from "../planner";
import { check, type Payload } from "../protocol";
import type { Program, Recipe, Suite } from "./assessment";

export const suite:Suite={
  engine:"planning",
  prepare:{
    name:"单一意图识别",
    easy:['“请精读讲义”要处理的是 text、audio 或 chart 中的哪一种？只返回英文类别。',"text"],
    hard:['逐条判断能否作为单个即时请求处理。拒绝否定、预约和多目标。输入 ["先别看","核验两份明细","明天听","看完再发给别人"]，返回布尔数组。',[false,true,false,false]]
  },
  finish:{
    name:"工作台分流",
    easy:['将“对照两张报表”分配到 study、compare、media、board 之一。返回英文标识。',"compare"],
    hard:['从 study、compare、media、board 中选择工作台。已指定不同工作台且发生冲突时，返回 null。输入 [["播放歌曲",null],["分析两张表的差异","board"],["在纸上画图",null]]，返回数组。',["media",null,"board"]]
  }
};

// Only these closed, affirmative phrases can extend the local planner. No
// user substring, model-authored pattern or partial match becomes a command.
const domains = {
  read:  {verbs:["研读","通读","精读"], objects:["讲义","课文","篇章"], task:"study"},
  audit: {verbs:["比照","核验","对照"], objects:["两版明细","两组记录","两份台账"], task:"compare"},
  play:  {verbs:["试听","重听","复听"], objects:["音轨","声轨","曲目"], task:"media"},
  draw:  {verbs:["勾勒","描绘","绘制"], objects:["草图","线稿","简图"], task:"board"}
} as const;
type Lane=keyof typeof domains;
const lanes=Object.keys(domains) as Lane[];
const instructions=[
  "为明确的肯定式短语建立两步本机分流表。只使用给定词，不要编造文本。",
  "prepare 是以 read、audit、play、draw 为键的对象。按阅读、核对两份资料、播放音频、绘画分别分组，每组至少两个同义动作，值为字符串数组。",
  "待分组动作：勾勒、重听、比照、通读、试听、描绘、核验、研读、对照、复听、绘制、精读。尽量覆盖全部。",
  "finish 是使用相同四个键的对象。每个值为最合适的一个目标工作台：board、compare、media、study。"
].join("\n");

function table(value:unknown) {
  check(value && typeof value==="object" && !Array.isArray(value) &&
    Object.keys(value).length===lanes.length && lanes.every(key=>Object.hasOwn(value,key)));
  return value as Record<Lane,unknown>;
}

function phrase(req:Payload) {
  if (typeof req.text!=="string" || req.text.length>64 || /[\p{C}]/u.test(req.text)) return "";
  return req.text.normalize("NFKC").trim()
    .replace(/^(?:请(?:帮我)?|帮我|我想|我要)/,"").replace(/[。!]$/,"");
}

// This is only an eligibility gate. Neither ordinary chat nor a rejected
// compound instruction justifies an extra assessment or generation call.
export function acceptsPlan(req:Payload) {
  const value=phrase(req);
  return value!=="" && lanes.some(lane=>{
    const {task,verbs,objects}=domains[lane];
    return (req.kind===undefined || req.kind===task) &&
      verbs.some(verb=>objects.some(object=>verb+object===value));
  });
}

function compile({prepare,finish}:Program,lookup?:()=>void) {
  const words=prepare===undefined ? undefined : table(prepare);
  const destinations=finish===undefined ? undefined : table(finish);
  const phrases=new Map<string,()=>string>();
  for (const lane of lanes) {
    const domain=domains[lane];
    if (destinations) check(destinations[lane]===domain.task);
    // A certified destination compiles to a direct dispatch. Otherwise use
    // the local lane resolver each time the phrase is matched.
    const destination=destinations?.[lane];
    const resolve=typeof destination==="string" ? ()=>destination : ()=>{
      lookup?.();
      return domains[lane].task;
    };
    const verbs=words ? words[lane] : [domain.verbs[0]];
    check(Array.isArray(verbs) && verbs.length>=(words?2:1) && verbs.length<=domain.verbs.length &&
      new Set(verbs).size===verbs.length);
    for (const verb of verbs) {
      check(domain.verbs.some(word=>word===verb));
      for (const object of domain.objects) phrases.set(verb+object,resolve);
    }
  }
  return (req:Payload)=>{
    // A successful native plan owns *all* of its parameters. A refusal can
    // only be reconsidered for a full match to an isolated safe synonym.
    try { return planService(req); }
    catch (error) {
      lookup?.();
      const resolve=phrases.get(phrase(req));
      if (!resolve) throw error;
      const task=resolve();
      if (req.kind!==undefined && req.kind!==task) throw error;
      return planService({kind:task});
    }
  };
}

function benchmark(program:Program) {
  const active=program.prepare!==undefined || program.finish!==undefined;
  let lookups=0;
  const run=active ? compile(program,()=>{lookups++}) : planService;
  let correct=0,checks=0;
  function probe(text:string,expected:string) {
    checks++;
    try { if (run({text}).kind===expected) correct++; }
    catch { /* A safe abstention still missed this positive example. */ }
  }
  for (const lane of lanes) {
    const {verbs,objects,task}=domains[lane];
    for (const [i,verb] of verbs.entries()) probe("请帮我"+verb+objects[i],task);
  }
  probe("阅读资料","study");
  probe("比较两张表格","compare");
  probe("播放音乐","media");
  probe("打开画板","board");
  // Count local dispatches plus the extra normalization lookups.
  return {checks,quality:100*correct/checks,work:checks+lookups};
}

const compileResolver=(program:Program)=>({kind:"plan" as const,resolve:compile(program)});
export function makePlanRecipe(req:Payload):Recipe<ReturnType<typeof planService>> {
  return {
    key:"route-phrases-v1",instructions,benchmark,
    capability:{revision:"known-phrases-1",steps:[
      {stage:"prepare",value:Object.fromEntries(lanes.map(k=>[k,[...domains[k].verbs]]))},
      {stage:"finish",value:Object.fromEntries(lanes.map(k=>[k,domains[k].task]))}
    ]},
    trial(program) {
      const run=compile(program);
      // The prompts include neither these combinations nor the expected routes.
      const examples=[
        ["请研读篇章","study"],["我想比照两组记录","compare"],
        ["试听声轨。","media"],["帮我勾勒简图","board"]
      ];
      for (const [text,task] of examples) check(run({text}).kind===task);
      const focus=run({text:"专注二十分钟"});
      check(focus.kind==="focus" && focus.minutes===20);
      return examples.length+1;
    },
    compile:compileResolver,
    execute(program,_packAt,prepared) {
      if (program.prepare===undefined && program.finish===undefined) return planService(req);
      return (prepared?.kind==="plan"?prepared.resolve:compile(program))(req);
    }
  };
}
