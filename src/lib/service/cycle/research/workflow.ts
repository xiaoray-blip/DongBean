import type {Goal} from "./filter";

// This small language contains data, never executable source. A question is
// selected from *filtered* aggregate evidence. All experiments use synthetic
// fixtures. The foreground planner alone can see user inputs and live ports.
const operations=["trim","compact","unique"] as const;
type Op=typeof operations[number];
export type Question=Exclude<Goal,"intent">;
export type Recipe=readonly [Op,Op];
type Example=readonly [string,string];

const training:Record<Question,Example[]>={
  continuity:[[" A\nA \nB","A\nB"],["2\n2\n 1","2\n1"],[" x  y\nx  y","x  y"]],
  exact:[[" a   b \n b","a b\nb"],["  a\tb\n a b ","a b\na b"],[" a\n a","a\na"]]
};
const holdout:Record<Question,Example[]>={
  continuity:[["  甲 \n乙\n甲","甲\n乙"],["Z\nZ\nz\n z","Z\nz"],["\t7\t\n7\n07","7\n07"],
    [" q  v \nq v","q  v\nq v"],["🍃\n  🍃 ","🍃"]],
  exact:[["  月　　亮 \n月 亮","月 亮\n月 亮"],[" z   y  \n  k\tm","z y\nk m"],
    ["　q  \nq","q\nq"],[" 7\t \t8","7 8"],["🌱　　🌱 ","🌱 🌱"]]
};

// Sandbox interpreter. The planner later checks the real implementation
// separately. Neither evaluation stage calls arbitrary tools.
function simulate(program:readonly Op[],text:string){
  let rows=text.split(/\r?\n/).filter(x=>x.trim());
  for(const op of program){
    if(op==="trim")rows=rows.map(x=>x.trim());
    if(op==="compact")rows=rows.map(x=>x.replace(/[ \t　]+/g," "));
    if(op==="unique")rows=Array.from(new Set(rows));
  }
  return rows.join("\n");
}
function measure(program:readonly Op[],examples:Example[]){
  return examples.filter(([x,target])=>simulate(program,x)===target).length;
}

// A stronger candidate must beat the best single-step control. This is a
// fixture comparison only. There is no user benefit claim or automatic edit.
function control(cases:Example[]){
  return Math.max(...operations.map(op=>measure([op],cases)));
}
function valid(raw:unknown):raw is Recipe{
  if(!Array.isArray(raw)||Object.getPrototypeOf(raw)!==Array.prototype||
     raw.length!==2||Reflect.ownKeys(raw).length!==3)return false;
  const [a,b]=[0,1].map(i=>Object.getOwnPropertyDescriptor(raw,i)?.value);
  return operations.includes(a)&&operations.includes(b)&&a!==b;
}

const admitted=new WeakSet<object>();
export function admitRecipe(question:Question,raw:unknown){
  if((question!=="continuity"&&question!=="exact")||!valid(raw))return;
  const program:Recipe=Object.freeze([raw[0],raw[1]]);
  const cases=holdout[question],before=control(cases),after=measure(program,cases);
  if(after!==cases.length||after<=before)return;
  for(const [x,target] of cases){
    if(simulate(program,x)!==target||simulate(program,target)!==target)return;
  }
  const result=Object.freeze({question,program,before,after,checks:cases.length,revision:1});
  admitted.add(result);
  return result;
}
export type AdmittedRecipe=NonNullable<ReturnType<typeof admitRecipe>>;
export function isAdmitted(value:AdmittedRecipe){return admitted.has(value)}

// Candidate construction never consults the holdout. The automatic route
// and the formal study each submit the same development winner separately.
export function developRecipe(question:Question,signal:AbortSignal){
  const cases=training[question],before=control(cases);
  let best=before,attempts=0,winner:Recipe|undefined;
  for(const a of operations)for(const b of operations){
    if(signal.aborted)return;
    if(a===b)continue;
    const candidate:Recipe=[a,b],score=measure(candidate,cases);
    attempts++;
    if(score>best){best=score;winner=candidate}
  }
  return {attempts,before,after:best,total:cases.length,candidate:best===cases.length?winner:undefined};
}

export function discover(question:Question,signal:AbortSignal){
  const result=developRecipe(question,signal);
  if(!result||signal.aborted)return;
  const {attempts,before,after,candidate}=result;
  const approved=candidate&&admitRecipe(question,candidate);
  return {attempts,before,after,approved};
}

// Independent postcondition for a proposed local composition. This does not
// return the expected text or retain it for future research.
export function matches(recipe:AdmittedRecipe,value:string,actual:string){
  if(!isAdmitted(recipe)||value.length>limits.maxChars||!actual.trim()||actual===value)return false;
  const lines=value.replace(/^\uFEFF/,"").split(/\r\n?|\n/).map(x=>x.trim()).filter(Boolean);
  const wanted=recipe.question==="continuity"
    ?Array.from(new Set(lines)):lines.map(x=>x.split(/[\t 　]+/).join(" "));
  return wanted.join("\n")===actual&&recipe.program.every(op=>simulate([op],value)!==actual);
}

// A missing list transform is built only for the lifetime of its admitted
// question. No material, graph identifiers or live adapters enter this index.
type Gap="spacing"|"edges-and-spacing";
type Shape=Gap|"trimmed";
const fixtures:Record<Shape,{dev:Example[];test:Example[]}>={
  // Only non-empty, already edge-trimmed rows are in scope here.
  trimmed:{
    dev:[["p   q\np q\nr","p q\nr"],["行　 一\n行 一","行 一"]],
    test:[["y  z\nx\ny z","y z\nx"],["01   2\n1 2\n01 2","01 2\n1 2"],
      ["A　　b\na b\nA b","A b\na b"],["甲  🍃\n甲 🍃\n甲🍃","甲 🍃\n甲🍃"],["甲\n乙","甲\n乙"]]
  },
  spacing:{
    dev:[["a  b\na b\nc","a b\nc"],["1  2\n1   2","1 2"]],
    test:[["甲　　乙\n甲 乙\n甲乙","甲 乙\n甲乙"],["A  B\na b\nA B","A B\na b"],
      ["07  8\n7 8\n07 8","07 8\n7 8"],["🍃  1\n🍃 1","🍃 1"],["x\ny","x\ny"]]
  },
  "edges-and-spacing":{
    dev:[[" a  b\na b\nc ","a b\nc"],["1  2 \n 1   2","1 2"]],
    test:[[" 甲　　乙\n甲 乙\n甲乙","甲 乙\n甲乙"],["A  B \na b\nA B","A B\na b"],
      [" 07  8\n7 8\n07 8","07 8\n7 8"],["🍃  1\n 🍃 1","🍃 1"],[" x \ny","x\ny"]]
  }
};
export const limits=Object.freeze({source:"local.split",maxChars:8192,maxRows:4096,maxSteps:12});
const trimmed=Object.freeze({...limits,source:"local.trim"});
type Scope=typeof limits|typeof trimmed;
const programs:Op[][]=[];
for(const a of operations){
  programs.push([a]);
  for(const b of operations)if(b!==a){
    programs.push([a,b], [a,b,...operations.filter(x=>x!==a&&x!==b)]);
  }
}
programs.sort((a,b)=>a.length-b.length);

type Build=Readonly<{gap:Gap;revision:2|3;scope:Scope;program:readonly Op[];before:number;checks:number}>;
const library=new WeakMap<AdmittedRecipe,Map<Shape,Build>>();
export function buildMissing(root:AdmittedRecipe,gap:Gap,signal:AbortSignal,source:string=limits.source){
  if(signal.aborted||!isAdmitted(root)||root.question!=="continuity"||
     (gap!=="spacing"&&gap!=="edges-and-spacing"))return;
  const scope=source===limits.source?limits:source===trimmed.source&&gap==="spacing"?trimmed:undefined;
  if(!scope)return;
  const key=scope===trimmed?"trimmed":gap;
  const index=library.get(root)??new Map<Shape,Build>();
  const prior=index.get(key);
  if(prior)return prior;
  const {dev,test}=fixtures[key];
  // The shortest perfect development result gets one independent check.
  // Failure never feeds the holdout back into selection.
  const winner=programs.find(p=>measure(p,dev)===dev.length);
  if(!winner||winner.length<2||scope===trimmed&&winner.includes("trim"))return;
  const shorter=programs.filter(p=>p.length<winner.length);
  const before=Math.max(...shorter.map(p=>measure(p,test)));
  if(before>=test.length||test.some(([x,y])=>simulate(winner,x)!==y||simulate(winner,y)!==y)||
     signal.aborted)return;
  const result:Build=Object.freeze({gap,revision:scope===trimmed?3:2,scope,
    program:Object.freeze([...winner]),before,checks:test.length});
  index.set(key,result);
  library.set(root,index);
  return result;
}

// Read-only proof for an already proposed workflow. Never discover or
// authorize a new gap merely because someone supplied a list of steps.
export function registeredWorkflow(root:AdmittedRecipe,ids:readonly string[],source:string=limits.source){
  if(!isAdmitted(root))return;
  const same=(steps:readonly Op[])=>steps.length===ids.length&&steps.every((op,i)=>ids[i]==="local."+op);
  if(source===limits.source&&same(root.program))return root;
  for(const build of library.get(root)?.values()??[])if(build.scope.source===source&&same(build.program))return build;
}

// Foreground only. Detect additional duplicates without exporting the rows.
// A working primary plan wins. Ignore potential tabular material.
export function spacingGap(text:string,unique:(rows:string[])=>string[]=rows=>[...new Set(rows)]):Gap|undefined{
  if(text.length>limits.maxChars||/[\t\r\0]/.test(text))return;
  const rows=text.split("\n");
  if(rows.length>limits.maxRows||rows.some(x=>!x.trim()))return;
  const clean=rows.map(x=>x.trim());
  const edges=clean.some((x,i)=>x!==rows[i]);
  const count=unique(clean).length;
  if(edges&&count<rows.length)return;
  if(unique(clean.map(x=>x.split(/[ 　]+/).join(" "))).length>=count)return;
  return edges?"edges-and-spacing":"spacing";
}

export function matchesBuild(root:AdmittedRecipe,build:Build,text:string,actual:string,source:string=limits.source){
  if(!isAdmitted(root)||build.scope.source!==source||
     library.get(root)?.get(build.scope===trimmed?"trimmed":build.gap)!==build||
     spacingGap(text)!==build.gap||!actual.trim())return false;
  const expected=new Set<string>();
  for(const row of text.split("\n"))expected.add(row.trim().split(/[ 　]+/).join(" "));
  return [...expected].join("\n")===actual&&
    !programs.some(p=>p.length<build.program.length&&simulate(p,text)===actual);
}
