import type { Prepared } from "./preparation";

export type AdaptiveKind = "create" | "study" | "compare" | "board" | "plan" | "resources";
export type Engine = "tools" | "study" | "workflow" | "design" | "planning" | "needs" | "recommendations";
export type Mode = "tool" | "hybrid" | "model";
export type Source = "none" | "builtin" | "local" | "cloud";
export type Stage = "prepare" | "finish";
export const stages: readonly Stage[] = ["prepare", "finish"];
export type Challenge = {name:string; easy:[string,unknown]; hard:[string,unknown]};
export type Suite = {engine:Engine; prepare:Challenge; finish:Challenge};
export type Program = {prepare?:unknown; finish?:unknown};
// Only bundled recipes contribute local alternatives. They are public
// parameter values for existing validators, never tools supplied over IPC.
export type CapabilitySet={
  revision:string;
  steps:readonly {stage:Stage;value:unknown}[];
};
export type Sample={checks:number;quality:number;work:number};
type Benchmark=(program:Program)=>Sample;
type Trial=(candidate:Program)=>number;
const verifiedTrials=new WeakMap<Trial,Benchmark>();
// Bundled exact validators return checks and measurements in the same pass.
// Independent validators (or an overridden trial) must run separately.
export function measuredTrial(measure:Benchmark) {
  const trial=(p:Program)=>measure(p).checks;
  verifiedTrials.set(trial,measure);
  return trial;
}
export const jointTrial=(trial:Trial,measure:Benchmark)=>verifiedTrials.get(trial)===measure;
export type Recipe<T> = {
  capability?:CapabilitySet;
  key:string;
  activeStages?:readonly Stage[];
  candidateStages?:readonly Stage[];
  stageLabels?:Partial<Record<Stage,string>>;
  toolOnly?:boolean;
  instructions:string;
  trial:Trial;
  benchmark?:Benchmark;
  // A compiler closes over public parameters only. It gets no request,
  // receipt, host, or function with authority to execute a task.
  compile?:(candidate:Program,packAt?:number)=>Prepared;
  execute:(candidate:Program,packAt?:number,prepared?:Prepared)=>T;
};
export type PublicRecipe=Omit<Recipe<unknown>,"execute">;
export type Endpoint = {
  identity:string;
  // Trusted local metadata only. Never serialize the file reader or its token.
  base?:{slot:string;version:string;read:()=>string|undefined};
  source:Exclude<Source,"none">;
  budget:number;
  // Passive evidence only. Does not authorise inference or a new trial.
  mayRead?:()=>boolean;
  authorize?:(signal:AbortSignal)=>Promise<boolean>;
  ask:(system:string,user:string,signal:AbortSignal)=>Promise<string>;
  current:(signal:AbortSignal)=>Promise<boolean>;
};
export type Assess = (engine:Engine,signal:AbortSignal)=>Promise<Endpoint|undefined>;
export type Observation = {accepted:number;rejected:number};
export type ValueEvidence={
  qualityGain:number;waitPenalty:number;changePenalty:number;
  workBenefit:number;callPenalty:number;confidence:number;feedbackCredit:number;
};
export type ReviewEvidence={
  families:Array<"incumbent"|"model"|"hybrid"|"workflow">;
  inspected:number;qualified:number;
  result:"retain"|"conditional"|"leading"|"prepared";
  prepared:number;
};
export type Allocation = {
  historyOnly?:true;
  mode:Mode;source:Source;reason:string;
  steps:Array<{name:string;mode:Mode;passed:number;total:number;ms:number;verified:boolean;fallback?:string;observed?:Observation}>;
  calls:number;budget:number;reused:boolean;alternative?:string;candidateId?:string;
  feedbackId?:string;
  experiment?:import("./lab").LabReport;avoidedRetry?:boolean;
  precomputed?:"P3"|"P4";review?:ReviewEvidence;
  execution?:import("./delivery").ExecutionEvidence;
  boardComparison?:import("./boardComparison").BoardResult;
  valueEvidence?:ValueEvidence;
};
export type Measurement = {prepare:number;finish:number;ms:number;total:number};
export const unmeasured = ():Measurement=>({prepare:0,finish:0,total:0,ms:0});

export const suites:Record<"create"|"study"|"compare"|"board",Suite>={
  create:{engine:"tools",
    prepare:{name:"清理与去重",
      easy:['去掉每行首尾空格并保留首个不同的行。输入 [" a","b ","a"]，返回字符串数组。',["a","b"]],
      hard:['先去空行，再把连续空格合并成一个，然后去重，保留大小写。输入 ["A  B"," ","A B","a b"]，返回字符串数组。',["A B","a b"]]},
    finish:{name:"排序与编号",
      easy:['升序排列数字 [3,1,2]，返回数字数组。',[1,2,3]],
      hard:['自然排序 ["p10","p2","p1"]，再从 1 编号，格式为“1. 名称”。返回字符串数组。',["1. p1","2. p2","3. p10"]]}
  },
  study:{engine:"study",
    prepare:{name:"段落与提要",
      easy:['["风","雨","风"] 保留首次出现的各段，返回字符串数组。',["风","雨"]],
      hard:['从每段提取第一句并去除开头的标题标记和句号。输入 ["## 甲。乙。","丙。丁。"]。返回字符串数组。',["甲","丙"]]},
    finish:{name:"练习与答案",
      easy:['“木星绕太阳运行”中“木星”替换为四个下划线。返回字符串。',"____绕太阳运行"],
      hard:['“星光照着星光”中每个“星光”替换为四个下划线。返回 [题面,原答案]。',["____照着____","星光"]]}
  },
  compare:{engine:"workflow",
    prepare:{name:"逐项对齐",
      easy:['左表键 ["a","b"]，右表键 ["b","c"]，返回 [仅左的键,仅右的键]，元素为字符串。',["a","c"]],
      hard:['同名项不直接相加。左侧 [a,a,b,c]，右侧 [a,b,d]，返回 [重复键数,仅左键数,仅右键数]。',[1,1,1]]},
    finish:{name:"差值与复核",
      easy:["右值 9 减左值 4，返回数字。",5],
      hard:["三行左右值依次为 1 kg 与 1000 g、2 m 与 250 cm、1 L 与 1 g。返回 [相等行数,可比但不同行数,待复核行数]。",[1,1,1]]}
  },
  board:{engine:"design",
    prepare:{name:"部件构造",
      easy:["边长为 2 的立方体三轴尺寸是多少？返回数字数组。",[2,2,2]],
      hard:["圆柱底面直径 4 高 3，y 朝上。按宽、高、深返回数字数组。",[4,3,4]]},
    finish:{name:"支撑与布局",
      easy:["高 6 的直立柱子底面在 y=0，返回中心 y 数值。",3],
      hard:["从 y=0 依次堆叠高度 2、4、1 的三个盒子，返回三个中心 y 的数字数组。",[1,4,6.5]]}
  }
};

// Expected answers stay in the evaluator. No task material is interpolated.
export function exam(kind:AdaptiveKind,suite:Suite) {
  const questions=(q:Challenge)=>[q.easy[0],q.hard[0]];
  return JSON.stringify({version:1,phase:"assessment",kind,prepare:questions(suite.prepare),finish:questions(suite.finish)});
}
export const examSystem="完成两组独立小题。只输出一个 JSON 对象，每个数组依次放基础题、进阶题的答案。格式为 {\"prepare\":[答案1,答案2],\"finish\":[答案3,答案4]}。禁止解释和代码。";
export const programSystem="只输出 JSON 对象，包含 prepare 与 finish 两个字段。只按提供的约束组合数据，不输出代码、网址、命令或说明。";

export function readProgram(text:string):Program {
  if(typeof text!=="string"||text.length>6000)throw Error("无效方案");
  const parsed=JSON.parse(text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i,"$1"));
  if(!parsed || Array.isArray(parsed) || typeof parsed!=="object" ||
    Object.keys(parsed).some(key=>key!=="prepare"&&key!=="finish"))throw Error("未知步骤");
  return parsed;
}
export function grade(suite:Suite,text:string,ms:number):Measurement {
  const answers=readProgram(text);
  function score(key:Stage) {
    const pair=answers[key];
    if(!Array.isArray(pair)||pair.length!==2)return 0;
    const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
    // An advanced guess never clears the foundational gate.
    return same(pair[0],suite[key].easy[1]) ? (same(pair[1],suite[key].hard[1])?2:1) : 0;
  }
  return {prepare:score("prepare"),finish:score("finish"),total:2,ms};
}
