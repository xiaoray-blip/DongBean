import type {Mode} from "../ongoing/policy";

export type DataType="text"|"lines"|"table"|"numbers"|"number"|"date"|"tasks"|"metrics"|"chart"|"code"|"none";
export type Port={label:string;type:DataType};
export type Capability={
  id:string;op:string;label:string;domain:string;
  input:DataType;output:DataType;ports?:Port[];
  permission:"local"|"sandbox"|"confirm"|"unavailable";
  available:boolean;description:string;keywords?:string[];
};
export type Adapter={
  capability:Capability;
  run?:(values:string[],signal:AbortSignal,confirming?:import("../cycle/commit").Confirming)=>Promise<string>|string;
  verify?:(text:string,values:string[])=>boolean;
};
export type Field={
  id:string;label:string;type:"text"|"textarea"|"number"|"date"|"select"|"checkbox";
  required:boolean;options?:string[];
};
export type Step={id:string;label:string;op:string;from:string[];columns?:string[]};
export type View={id:string;label:string;type:"text"|"table"|"list"|"chart"|"metrics";from:string};
export type Design={repeat?:boolean;version:number;title:string;summary:string;fields:Field[];steps:Step[];views:View[]};
export type WorkModule=Design;
export type ModuleRef={id:string;title:string;summary:string};
export type Goal="immediate"|"experience"|"discovery";
export type Suggestion={id:string;label:string;detail:string;goal:Goal;mode:Mode};
export type EventName="probe"|"catalog"|"design"|"revise"|"undo"|"run"|"save"|"list"|"load"|"forget"|
  "leave"|"inspect"|"dismiss"|"next"|"complete"|"satisfied"|"unsatisfied"|"pause"|"resume"|"status"|"precompute"|"discard"|
  "study"|"studyTrain"|"studyStatus"|"studyStop";
export type Request={
  action:"platform";event:EventName;taskId:string;runId?:string;progressId?:string;goal?:string;source?:string;board?:string;
  version?:number;design?:Design;inputs?:Record<string,string>;rows?:Record<string,string>[];moduleId?:string;suggestionId?:string;
  active?:string;cells?:string[];allowPartial?:boolean;allowLocalModel?:boolean;private?:boolean;quiet?:boolean;
  effort?:Effort;
};
export type Effort="easier"|"same"|"harder";
// This transient summary is issued by the service, never accepted from a caller.
// The enclosing reply supplies the task id and the receipt supplies the plan version.
export type Evaluation={
  goalVersion:number;goalAt:number;startedAt:number;evaluatedAt:number;answeredAt?:number;
  origin:"design"|"load"|"inspect"|"revise"|"next"|"undo";
  attempt:number;reason:"first"|"repeat"|"retry"|"correction";material:"fields"|"rows"|"none";
  expectedViews:number;deliveredViews:number;withinBudget:boolean;
  execution:"verified"|"partial"|"failed";
  feedback:"pending"|"unavailable"|"met"|"unmet";
  effort?:Effort;recovered?:"partial"|"failed";
  attention:"observe"|"quiet"|"adjust"|"retry";
};
export type CycleReceipt={
  canCompareEffort?:true;
  inventory?:import("../cycle/library").Inventory;
  versionAdvice?:"review-previous";
  runId?:string;evaluation?:Evaluation;workflowTrials?:number;workflowChecks?:number;canStudy?:boolean;
  researchReturn?:{workflow?:"admitted"|"retained";ranking?:"admitted"|"retained"};
  researchUse?:import("../cycle/research/runtime").Application;
  depth:"reuse"|"light"|"compare"|"deep";
  outcome:"unknown"|"met"|"unmet"|"stopped";
  elapsedMs:number;firstMs:number;finishMs:number;
  confirmationMs?:number;wallMs?:number;wallFirstMs?:number;wallFinishWithinBudget?:boolean;wallFirstWithinBudget?:boolean;
  selection?:"reuse"|"delta"|"compute";matched?:number;
  schedule?:"declared"|"branch";compared?:number;finishWithinBudget?:boolean;
  journalIncomplete?:true;
  firstResultMs?:number;firstWithinBudget?:boolean;firstResultKind?:"stage"|"partial"|"complete";
  reused:number;version:number;researchVersion:number;experiments:number;prepared:boolean;
};
export type Reply={
  goalVersion?:number;
  feedbackUnconfirmed?:true;
  cycle?:CycleReceipt;partial?:boolean;study?:import("../cycle/lab/program").StudyReport;
  selection?:import("./selection").Selection;
  ok:boolean;taskId:string;accepted?:boolean;mode?:Mode;reason?:string;error?:string;clarify?:string;
  handoff?:{op:string;domain:string;label:string;reason:string}[];
  catalog?:Capability[];design?:Design;outputs?:Record<string,string>;verified?:boolean;
  checks?:{id:string;label:string;verified:boolean}[];suggestion?:Suggestion;
  assessment?:{score:number;dimensions:Record<string,number>;weights:Record<string,number>};
  moduleId?:string;modules?:ModuleRef[];scope?:"session"|"local";paused?:boolean;blockedDomains?:string[];level?:number;
};
export type Progress={taskId:string;version:number;progressId:string;
  checks:NonNullable<Reply["checks"]>;outputs:NonNullable<Reply["outputs"]>};
export type PlatformRequest=Request;
export type PlatformReply=Reply;
