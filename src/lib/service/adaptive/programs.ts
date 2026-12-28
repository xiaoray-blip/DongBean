import {cleaningSteps,isRuleSet,compareTables,summarizeComparison,type Card,type CleanStep,type ComparedRow} from "../../serviceDesk";
import {comparisonSource,executeService,heading,passageCard,study,type ExecutionSteps,type StudyStages,type VerifiedRun} from "../execution";
import {decodeRecipe,encodeRecipe,labels,transform,verifyRows,type ListStages} from "../listTool";
import {check,type Payload,type Runnable} from "../protocol";
import {measuredTrial,type Program,type Recipe,type Stage} from "./assessment";

type Metrics={checks:number;quality:number;work:number};
type Worker={
  instructions:string;
  compile:(p:Program,packAt?:number)=>ExecutionSteps;
  measure:(p:Program)=>Metrics;
};
function fields(value:unknown,names:string[]):Record<string,unknown>{
  check(value&&typeof value==="object"&&!Array.isArray(value)&&
    Object.keys(value).length===names.length&&names.every(k=>Object.hasOwn(value,k)));
  return value as Record<string,unknown>;
}
function positive(n:unknown,max:number):n is number{
  return typeof n==="number"&&Number.isInteger(n)&&n>=1&&n<=max;
}

// An acyclic, bounded data-flow language. Fusing line transforms in one pass
// changes the amount of work without changing any selected rule. No callbacks,
// expressions, paths or code from a model are ever evaluated.
const natural=new Intl.Collator("zh",{numeric:true});
function activeGroups(groups:string[][],rules:CleanStep[]){
  return groups.map(group=>group.filter(op=>rules.some(rule=>op===rule ||
    (rule==="trim"&&(op==="left"||op==="right"))))).filter(group=>group.length);
}
export function listProgram(p:Program,rules:CleanStep[],packAt=0,meter?:{slots:number}):ListStages{
  const result:ListStages={};
  if(p.prepare!==undefined){
    check(Array.isArray(p.prepare)&&p.prepare.length<=4&&p.prepare.every(group=>
      Array.isArray(group)&&group.length>=1&&group.length<=4&&group.every(op=>typeof op==="string")));
    const groups:string[][]=p.prepare;
    const sequence=groups.flat();
    check(["trim,compact,unique","left,right,compact,unique","right,left,compact,unique"].includes(sequence.join(","))&&
      sequence.every(x=>!x.includes(",")));
    const selected=activeGroups(groups,rules);
    check(selected.length);
    result.prepare=rows=>{
      for(const group of selected){
        const seen=group.includes("unique")?new Set<string>():undefined;
        // transform() has already filtered into a private array. A write
        // cursor never goes past the current read position. Keep the source
        // untouched for verifyRows(), including when all rows are duplicates.
        const packed=packAt>0&&rows.length>=packAt;
        const out=packed?rows:[];
        let written=0;
        for(let line of rows){
          let retain=true;
          for(const op of group){
            if(op==="compact")line=line.replace(/[ \t　]+/g," ");
            else if(op==="unique"&&seen){
              retain=!seen.has(line);
              seen.add(line);
            }else{
              if(op==="trim")line=line.trim();
              if(op==="left")line=line.trimStart();
              if(op==="right")line=line.trimEnd();
            }
          }
          if(retain)out[written++]=line;
        }
        if(packed)out.length=written;
        else if(meter)meter.slots+=written;
        rows=out;
      }
      return rows;
    };
  }
  if(p.finish!==undefined){
    const ops=p.finish;
    check(Array.isArray(ops)&&ops.length===2&&ops[0]==="sort"&&(ops[1]==="number"||ops[1]==="index"));
    check(rules.includes("sort")||rules.includes("number"));
    result.finish=rows=>{
      for(const op of ops){
        if(op==="sort"){
          if(rules.includes("sort"))rows.sort(natural.compare);
        }else if(rules.includes("number")){
          if(op==="index")rows=Array.from(rows,(line,i)=>String(i+1)+". "+line);
          else for(let i=0;i<rows.length;i++)rows[i]=(i+1)+". "+rows[i];
        }
      }
      return rows;
    };
  }
  return result;
}
const dataSets=[
  ["x12","x3","  ","x3","X3","x1"],
  ["  一   二","一\t二","一　二","  一   二","一  二  "],
  ["a","a "," a "," a","", "b  c","b  c"]
];
const listInstructions="为任意清单设计通用整理程序。prepare 是非空分组数组，每组含一个或多个操作名，以单次遍历依次执行。按顺序覆盖 trim、compact、unique 各一次，可将 trim 分解为 left 和 right 各一次。尽量合并遍历。finish 是先 sort 后 number（或 index）的操作数组。每步只在本机启用对应规则时执行。";

function listWorker(rules:CleanStep[]):Worker {
  return {
    instructions:listInstructions,
    compile:(program,packAt)=>({list:listProgram(program,rules,packAt)}),
    measure(program){
      const steps=listProgram(program,rules);
      const groups=program.prepare as string[][]|undefined;
      const passes=groups?activeGroups(groups,rules).length:rules.filter(x=>x!=="sort"&&x!=="number").length;
      let work=0,checks=0;
      for(const lines of dataSets){
        const result=transform(lines,rules,steps);
        verifyRows(lines,rules,result);
        checks++;
        // Count row visits and intermediate output slots for these rules only.
        // Duplicates are removed in the last selected preparation pass.
        const n=lines.filter(line=>line.trim()).length;
        if(passes){
          work+=2*n*(passes-1)+n+result.length;
          if(rules.includes("trim")&&groups?.some(group=>group.includes("left")))work+=n;
        }
        if(rules.includes("sort"))work+=result.length;
        if(rules.includes("number")){
          const inPlace=(program.finish as string[]|undefined)?.[1]==="number";
          work+=result.length*(inPlace?1:2);
        }
      }
      // Exact equality is mandatory for this task. A failed comparison throws.
      return {checks,work,quality:100};
    }
  };
}

// Static public implementations for the 31 nonempty rule masks. No request
// or saved preference is captured by these workers.
const lists=Array.from({length:31},(_,i)=>listWorker(decodeRecipe(i+1)!));
function listRecipe(request:Payload,saved?:CleanStep[]) {
  const selected=request.rules??saved??["trim","unique"];
  check(isRuleSet(selected),"整理步骤无效或重复。");
  const rules=cleaningSteps.filter(rule=>selected.includes(rule));
  const prepare=rules.filter(key=>key!=="sort"&&key!=="number");
  const finish=rules.filter(key=>key==="sort"||key==="number");
  const activeStages:Stage[]=[];
  const stageLabels:Partial<Record<Stage,string>>={};
  if(prepare.length){
    activeStages.push("prepare");
    stageLabels.prepare=prepare.map(key=>labels[key]).join("、");
  }
  if(finish.length){
    activeStages.push("finish");
    stageLabels.finish=finish.map(key=>labels[key]).join("、");
  }
  // This schema can fuse cleanup passes and number rows in place. If neither
  // is requested no proposal can beat the local implementation. The mask is
  // used only in the local cache. The provider sees identical instructions.
  const candidateStages=activeStages.filter(step=>step==="prepare"?prepare.length>=2:rules.includes("number"));
  const mask=encodeRecipe(rules);
  return {worker:lists[mask-1],key:"create-v2-"+mask,activeStages,stageLabels,
    candidateStages,toolOnly:candidateStages.length===0};
}

function lessonProgram(p:Program):StudyStages{
  const result:StudyStages={};
  if(p.prepare!==undefined){
    const {unique,heading:method}=fields(p.prepare,["unique","heading"]);
    check((unique==="map"||unique==="seen")&&method==="first");
    result.prepare=source=>{
      const blocks:string[]=[],outline:string[]=[];
      if(unique==="map"){
        const index=new Map<string,string>();
        for(const passage of source)if(!index.has(passage))index.set(passage,heading(passage));
        for(const [passage,title] of index){blocks.push(passage);outline.push(title)}
      }else{
        const seen=new Set<string>();
        for(const passage of source)if(!seen.has(passage)){
          seen.add(passage);blocks.push(passage);outline.push(heading(passage));
        }
      }
      return {blocks,outline};
    };
  }
  if(p.finish!==undefined){
    const {prefer,length}=fields(p.finish,["prefer","length"]);
    check((prefer==="first"||prefer==="longest")&&positive(length,6));
    const words=new Intl.Segmenter("zh",{granularity:"word"});
    result.finish=blocks=>{
      const cards:Card[]=[];
      for(const block of blocks.slice(0,160)){
        if(cards.length===12)break;
        let count=0,first="",best="";
        for(const part of words.segment(block)){
          const word=part.segment;
          if(!part.isWordLike||word.length>32)continue;
          count++;
          first ||= word;
          if(word.length<length||/^(?:以及|可以|因为|所以|一个|这个|没有|我们|the|and|that|this|with)$/i.test(word))continue;
          if(!best||prefer==="longest"&&word.length>best.length)best=word;
        }
        const key=best||first;
        if(count>=2&&/[\p{L}\p{N}]/u.test(block.split(key).join("")))cards.push(passageCard(block,key));
      }
      return cards;
    };
  }
  return result;
}
// Unseen excerpts have multiple acceptable concepts. A valid reversible gap
// can still be unhelpful ("in", "a" or a connective). Score the selected
// word against the independently annotated concepts, not its raw length.
const passages:[string,string[]][][]=[
  [["月球绕地球运动。月面明暗变化。",["月球","地球","月面"]],
   ["月球反射太阳光。",["月球","太阳光","反射"]],
   ["蒸发使液态水变为水蒸气。",["蒸发","液态水","水蒸气"]]],
  [["An asteroid orbits the Sun.",["asteroid","sun","orbits"]],
   ["In winter lakes freeze.",["winter","lakes","freeze"]],
   ["Water changes state.",["water","state"]]],
  [["A magnet attracts iron.",["magnet","iron"]],
   ["Ice floats on water.",["ice","water","floats"]],
   ["At noon shadows shorten.",["noon","shadows","shorten"]]]
];
const lesson:Worker={
  instructions:'生成通用研读算法。prepare 是对象，unique 为 "seen"（单次扫描）或 "map"（索引），heading 为 "first"。finish 是对象，prefer 为 "first" 或 "longest"，length 是候选词最短长度（整数 1 到 6），保留原文，最多 12 道题。优先选择有意义的词，少选单字、冠词或介词。',
  compile:program=>({study:lessonProgram(program)}),
  measure(program){
    const stages=lessonProgram(program);
    const words=new Intl.Segmenter("zh",{granularity:"word"});
    let checks=0,work=0,matched=0,questions=0;
    for(const sample of passages){
      const source=sample.map(([quote])=>quote);
      const text=[...source,source[0]].join("\n");
      const reference=study(text),result=study(text,stages);
      check(JSON.stringify(result.blocks)===JSON.stringify(reference.blocks)&&
        JSON.stringify(result.outline)===JSON.stringify(reference.outline)&&result.cards.length===reference.cards.length);
      checks+=result.cards.length+2;
      // Seen fuses segment grouping and heading extraction. Map and the
      // original Set also traverse the collection of unique blocks.
      work+=source.length+1;
      if((program.prepare as {unique?:string})?.unique!=="seen")work+=result.blocks.length;
      for(const [excerpt,targets] of sample){
        const card=result.cards.find(c=>c.excerpt===excerpt);
        check(card);
        questions++;
        if(targets.includes(card.key.toLowerCase()))matched++;
        // Both implementations visit each segment. The array-based original
        // also traverses the materialized array to filter word-like entries.
        work+=Array.from(words.segment(excerpt)).length*(program.finish?1:2);
      }
    }
    return {checks,quality:100*matched/questions,work};
  }
};

function comparisonProgram(p:Program):NonNullable<ExecutionSteps["compare"]>{
  let batch=0;
  if(p.prepare!==undefined){
    const {chunk}=fields(p.prepare,["chunk"]);
    check(positive(chunk,128));batch=chunk;
  }
  let order:string[]|undefined;
  if(p.finish!==undefined){
    check(Array.isArray(p.finish)&&p.finish.length===3&&["equal","different","review"].every(x=>(p.finish as unknown[]).includes(x)));
    order=p.finish;
  }
  return (left,right,matched=comparisonSource(left,right))=>{
    const {literal,converted}=matched;
    const rows:ComparedRow[]=[];
    const counts={equal:0,different:0,review:0};
    function emit(row:ComparedRow){
      rows.push(row);
      if(order){
        const label=order.find(x=>x===row.status);
        if(label==="equal")counts.equal++;
        else if(label==="different")counts.different++;
        else counts.review++;
      }
    }
    if(batch){
      for(let start=0;start<matched.rows.length;start+=batch){
        for(let i=start;i<Math.min(start+batch,matched.rows.length);i++)emit(matched.rows[i]);
      }
    }else matched.rows.forEach(emit);
    if(!order)return summarizeComparison(rows,literal,converted);
    check(rows.length===matched.rows.length&&counts.equal+counts.different+counts.review===rows.length);
    return {rows,literal,changed:counts.different,equal:counts.equal,review:counts.review,converted};
  };
}
const comparison:Worker={
  instructions:'为逐行比对提供批次与归类规则。prepare 是 {"chunk":每组对齐行的正整数数量}，最多 128。finish 是标签判定优先级数组，包含 "equal"、"different"、"review" 各一次，同次遍历计数，不能遗漏复核项。',
  compile:program=>({compare:comparisonProgram(program)}),
  measure(program){
    const compare=comparisonProgram(program);
    let work=0,checks=0;
    for(const [a,b] of [
      ["项目,值,单位\n甲,1,kg\n乙,2,m","项目,值,单位\n甲,1000,g\n乙,3,m"],
      ["项目,值\n甲,7\n乙,4","项目,值\n甲,7\n丙,3"],
      ["项目,值,单位\n甲,2,g\n甲,4,g\n乙,2,L","项目,值,单位\n甲,6,g\n乙,2,g"]
    ]){
      const expected=compareTables(a,b),actual=compare(a,b);
      check(JSON.stringify(actual)===JSON.stringify(expected));
      checks+=actual.rows.length+1;
      work+=actual.rows.length*(program.finish?1:3);
      work+=program.prepare?Math.ceil(actual.rows.length/(program.prepare as {chunk:number}).chunk):actual.rows.length;
    }
    return {checks,quality:100,work};
  }
};

type Compiler=NonNullable<Recipe<VerifiedRun>["compile"]>;
const compilers=new WeakMap<Worker,Compiler>();
function publicCompiler(worker:Worker):Compiler {
  let compile=compilers.get(worker);
  if(!compile){
    compile=(program,packAt)=>({kind:"service",steps:worker.compile(program,packAt)});
    compilers.set(worker,compile);
  }
  return compile;
}

export function makeServiceRecipe(req:Payload&{kind:Runnable},saved?:CleanStep[]):Recipe<VerifiedRun>{
  const {worker,...profile}=req.kind==="create"?listRecipe(req,saved):
    {worker:req.kind==="study"?lesson:comparison,key:req.kind+"-v1"};
  return {
    ...profile,instructions:worker.instructions,benchmark:worker.measure,
    capability:req.kind==="create"?{revision:"list-pass-1",steps:[
      {stage:"prepare",value:[["trim","compact","unique"]]},
      {stage:"finish",value:["sort","number"]}
    ]}:req.kind==="study"?{revision:"lesson-scan-1",steps:[
      {stage:"prepare",value:{unique:"seen",heading:"first"}},
      {stage:"finish",value:{prefer:"first",length:3}}
    ]}:{revision:"table-batch-1",steps:[
      {stage:"prepare",value:{chunk:128}},
      {stage:"finish",value:["equal","different","review"]}
    ]},
    trial:measuredTrial(worker.measure),compile:publicCompiler(worker),
    execute:(program,packAt,prepared)=>executeService(req,saved,program.prepare===undefined&&program.finish===undefined?{}:
      prepared?.kind==="service"?prepared.steps:worker.compile(program,packAt))
  };
}
