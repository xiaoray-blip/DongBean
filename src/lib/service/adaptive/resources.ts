import { check } from "../protocol";
import { rankResources, type CandidateRule, type Signals } from "../resourcePlan";
import type { Program, Recipe, Suite } from "./assessment";

export const suite:Suite={
  engine:"recommendations",
  prepare:{
    name:"资料适用性",
    easy:['给表格工作台选一项可直接核对数值的资料。候选 ["小说","统计数据","歌曲"]，返回从 0 开始的序号。',1],
    hard:['为绘图任务选择示例或工具，排除已忽略项目。候选 [["示例",false],["工具",true],["词典",false],["工具",false]]，第二项表示忽略，按原序返回从 0 开始的序号数组。',[0,3]]
  },
  finish:{
    name:"同分候选排序",
    easy:['保持本次指定的 X 在首位，再按分数从高到低排序。候选 [["A",7],["X",4],["B",9]]，返回标识数组。',["X","B","A"]],
    hard:['同分候选 [["A","书"],["B","书"],["C","图"],["D","表"],["E","图"]]。保留首项，每类先取一个再按原序补余项。返回标识数组。',["A","C","D","B","E"]]
  }
};

type Pool=ReadonlyMap<string,CandidateRule>;
type Ranked=ReturnType<typeof rankResources>;
const fields=["read","build","audit","play"] as const;
type Field=typeof fields[number];
const roles=["guide","practice","reference","data","example","tool","media"];
const contexts:Record<string,Field>={
  library:"read",pad:"read",talk:"read",web:"read",dev:"build",board:"build",terminal:"build",
  forge:"build",launch:"build",game:"build",data:"audit",records:"audit",record:"audit",player:"play"
};
const instructions=[
  "为本机同分资料排序生成通用方案。不能新增、删除或修改候选。",
  "prepare 是以 read、build、audit、play 为键的对象，分别对应阅读、制作、核对数据、影音。",
  "每个值为恰好三个不同角色的数组，按最适合任务的顺序列出。角色可选 guide、practice、reference、data、example、tool、media。",
  "finish 是 2 至 5 的整数，表示希望前几位优先展示不同类别。"
].join("\n");

function groupsFor(ranked:Ranked,pool:Pool) {
  const groups=new Map<string,{field:Field;slots:number[];seen:Set<string>}>();
  let firstPublic=true;
  for (const [i,item] of ranked.entries()) {
    const row=pool.get(item.id)!;
    const [kind,source,type]=row.bucket.split("/");
    const seed=source==="public" && firstPublic;
    if (source==="public") firstPublic=false;
    // Keep the top-32 set and every protected slot. Never let a tie-break
    // cross an explicit match, a signal, an application or a score tier.
    if (!Object.hasOwn(contexts,kind) || !roles.includes(type) || row.exact || row.fit ||
        item.source==="app" || item.kept || item.useful || item.observed || item.dismissed) continue;
    const id=[kind,source,row.base].join("/");
    let group=groups.get(id);
    if (!group) {
      group={field:contexts[kind],slots:[],seen:new Set<string>()};
      groups.set(id,group);
    }
    if (seed) group.seen.add(type);
    else group.slots.push(i);
  }
  return groups;
}

export function acceptsResources(pool:Pool,signals:Signals) {
  if (pool.size<2) return false;
  const ranked=rankResources(pool,signals);
  for (const {slots} of groupsFor(ranked,pool).values()) {
    if (new Set(slots.map(i=>pool.get(ranked[i].id)!.bucket)).size>1) return true;
  }
  return false;
}

function compile({prepare,finish}:Program) {
  const priorities=new Map<Field,string[]>();
  if (prepare!==undefined) {
    check(prepare && typeof prepare==="object" && !Array.isArray(prepare) && Object.keys(prepare).length===fields.length);
    for (const key of fields) {
      check(Object.hasOwn(prepare,key));
      const order=(prepare as Record<Field,unknown>)[key];
      check(Array.isArray(order) && order.length===3 && new Set(order).size===3 && order.every(x=>roles.includes(x)));
      priorities.set(key,order.slice());
    }
  }
  const breadth=finish===undefined?0:finish;
  if (finish!==undefined) check(typeof finish==="number" && Number.isInteger(finish) && finish>=2 && finish<=5);
  check(typeof breadth==="number");

  return (pool:Pool,signals:Signals)=>{
    const ranked=rankResources(pool,signals);
    const groups=groupsFor(ranked,pool);
    const role=(item:Ranked[number])=>pool.get(item.id)!.bucket.split("/")[2];
    for (const {field,slots,seen} of groups.values()) {
      const preference=priorities.get(field)||[];
      const priority=(item:Ranked[number])=>{
        const i=preference.indexOf(role(item));
        return i<0 ? preference.length : i;
      };
      const queue=slots.map(i=>ranked[i]).sort((a,b)=>priority(a)-priority(b));
      for (const slot of slots) {
        const next=seen.size<breadth ? queue.findIndex(item=>!seen.has(role(item))) : 0;
        const [item]=queue.splice(Math.max(0,next),1);
        seen.add(role(item));
        ranked[slot]=item;
      }
    }
    return ranked;
  };
}

// Compare the same untouched tool result, stage subsets and full recipe.
function benchmark(program:Program) {
  const rank=compile(program);
  let hits=0,checks=0,work=0;
  for (const [kind,targets] of [
    ["library",["reference","practice","guide"]],["dev",["example","tool","guide"]],
    ["data",["data","example","tool"]],["player",["media","practice","guide"]]
  ] as const) {
    const others=roles.filter(role=>!targets.some(x=>x===role));
    for (const types of [
      [others[0],others[0],others[1],...targets],
      [targets[0],targets[0],targets[0],...targets.slice(1),others[1]],
      [others[2],others[3],...targets,...targets]
    ]) {
      const pool=new Map<string,CandidateRule>();
      for (const [order,type] of types.entries()) {
        const id=String(order);
        pool.set(id,{bucket:kind+"/public/"+type,base:7,order,fit:false,exact:false,
          item:{title:id,detail:"",reason:"",source:"public"}});
      }
      const top=rank(pool,{}).slice(0,3).map(item=>types[Number(item.id)]);
      hits+=Number(targets.some(x=>x===top[1]))+Number(targets.some(x=>x===top[2]))+
        Number(new Set(top).size===3);
      checks+=3;
      // A candidate visit is one work unit per local ranking pass.
      work+=types.length*(1+Number(program.prepare!==undefined)+Number(program.finish!==undefined));
    }
  }
  return {checks,quality:100*hits/checks,work};
}

function trial(program:Program) {
  const rank=compile(program);
  const cases:[string,string[]][]=[
    ["library",["guide","reference","practice"]],["dev",["example","tool","guide"]],
    ["data",["data","example","tool"]],["player",["media","practice","guide"]]
  ];
  for (const [kind,valid] of cases) {
    const distractor=kind==="player"?"data":"media";
    const pool=new Map<string,CandidateRule>();
    const types=[distractor,distractor,...valid,valid[0]];
    for (const [i,type] of types.entries()) {
      const id=String(i);
      pool.set(id,{bucket:[kind,"public",type].join("/"),base:7,order:i,fit:false,exact:false,
        item:{title:id,detail:"",reason:"",source:"public"}});
    }
    const result=rank(pool,{});
    check(result[0].id==="0" && valid.includes(types[Number(result[1].id)]) &&
      result.length===pool.size && new Set(result.map(row=>row.id)).size===pool.size);
    const held=pool.get("2")!;
    held.exact=true;
    check(rank(pool,{})[0].id==="2");
  }
  return cases.length*2;
}

const compileRanker=(program:Program)=>({kind:"resources" as const,rank:compile(program)});
export function makeResourceRecipe(pool:Pool,signals:Signals):Recipe<Ranked> {
  return {
    key:"resource-ties-v1",instructions,trial,benchmark,
    capability:{revision:"tie-breadth-1",steps:[{stage:"finish",value:3},{stage:"finish",value:4}]},
    compile:compileRanker,
    execute:(program,_packAt,prepared)=>(prepared?.kind==="resources"?prepared.rank:compile(program))(pool,signals)
  };
}
