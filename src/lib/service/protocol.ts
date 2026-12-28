import type { WorldTask } from "../worldNeeds";

export type Payload = Record<string, unknown>;
export type Runnable = "compare" | "study" | "create";
export type Command = Payload & (
  | { action:"prepareBase";event:"queue"|"status"|"stop" }
  | import("./platform/contract").Request
  | import("./ongoing/ongoing").Command
  | { action: "canvas"; event:"begin"|"finish"|"cancel";template:number;operationId?:string }
  | { action: "plan" }
  | { action: "capabilities" }
  | { action: "discardCandidate";candidateId?:string; kind: import("./adaptive/assessment").AdaptiveKind }
  | { action: "composeBoard";operationId?:string }
  | { action: "cancelBoard";operationId:string }
  | { action: "home" }
  | { action: "resources" }
  | { action: "resourceOutcome" }
  | { action: "adaptiveOutcome";kind:import("./adaptive/effects").DecisionKind;receipt:string }
  | { action: "detail"; kind: Runnable; event:"change"|"keep"|"undo"|"active"|"finish" }
  | { action: "execute"; kind: Runnable }
  | { action: "outcome"; kind: WorldTask }
);

export class ValidationError extends Error {}

export function check(ok: unknown, message = "请检查本次服务的选项。"): asserts ok {
  if (!ok) throw new ValidationError(message);
}

// A plan can name a destination even when it has no executable worker.
const steps: Record<WorldTask, string[]> = {
  compare: ["读取两份表格", "按项目对齐并换算单位", "核对来源行和数量"],
  study: ["分段并去重", "提取段落提要", "生成并核对填空练习"],
  create: ["检查现有工具", "组合整理步骤", "测试并核对结果"],
  media: ["选择本地素材", "播放或选取片段"],
  board: ["打开画布"],
  focus: ["收起干扰", "保留当前工作"]
};

export function isTask(value: unknown): value is WorldTask {
  return typeof value === "string" && Object.hasOwn(steps, value);
}

export function route(kind: WorldTask) {
  return steps[kind].slice();
}

const controls = ["private", "quiet", "demo", "restored"];
const envelope = ["op", "action", ...controls];

function fieldsFor({ action, kind, artifact, event, method }: Payload): string[] {
  switch (action) {
    case "prepareBase":
      check(event==="queue"||event==="status"||event==="stop");
      return ["event"];
    case "platform": return ["event","taskId","version","goal","source","inputs","rows","design","moduleId","suggestionId","runId","progressId","board","active","cells","allowLocalModel","allowPartial","effort"];
    case "assist": return ["kind","event","assistId","offerId","topic","index"];
    case "canvas": return ["event","template","operationId"];
    case "plan": return ["kind", "text"];
    case "capabilities": return [];
    case "composeBoard": return ["preset", "recipe", "operationId"];
    case "cancelBoard": return ["operationId"];
    case "discardCandidate":
      check(isTask(kind)&&kind!=="media"&&kind!=="focus"||kind==="plan"||kind==="resources");
      return ["kind", "candidateId"];
    case "home": return ["selected", "manual", "scene"];
    case "resources": return ["key", "kind", "text", "apps", "network", "networkConsent", "refresh", "excludeHosts","catalogOnly"];
    case "resourceOutcome": return ["session", "id", "event", "webContentsId"];
    case "adaptiveOutcome":
      check(kind==="board"||kind==="resources"||kind==="plan");
      return ["kind","receipt"];
    case "outcome":
      check(isTask(kind));
      check(artifact===undefined||kind==="create"&&event==="export"&&method==="list"&&artifact==="tool");
      return ["kind", "event", "session", "method","snapshot","artifact"];
    case "detail":
      check(kind==="study"||kind==="compare"||kind==="create");
      return ["kind","session","event","choices","rules"];
    case "execute":
      switch (kind) {
        case "compare": return ["kind", "left", "right","choices","baselineChoices","explicit","assist"];
        case "study": return ["kind", "text","choices","baselineChoices","explicit","assist"];
        case "create": return ["kind", "text", "rules","baselineRules","explicit","assist","appliedOfferId"];
      }
  }
  throw Error("请检查本次服务的选项。");
}

// Reject unknown fields at the IPC boundary. A renderer cannot select journal
// internals (agent, recipeV1) or submit an arbitrary service operation.
export function validateRequest(req: Payload): asserts req is Command {
  check(req && typeof req === "object" && !Array.isArray(req));
  check(req.op === undefined || req.op === "serviceAgent");
  for (const key of controls) {
    check(req[key] === undefined || typeof req[key] === "boolean");
  }
  if(req.action==="canvas"){
    check(req.event==="begin"||req.event==="finish"||req.event==="cancel");
    check(typeof req.template==="number"&&Number.isInteger(req.template)&&req.template>=1&&req.template<=4);
    check(req.event==="begin"?req.operationId===undefined:typeof req.operationId==="string");
  }
  if(req.action==="cancelBoard"||req.operationId!==undefined)
    check(typeof req.operationId==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.operationId));
  if(req.candidateId!==undefined)
    check(typeof req.candidateId==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.candidateId));
  if(req.action==="adaptiveOutcome")
    check(typeof req.receipt==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.receipt));
  check(req.assist===undefined||typeof req.assist==="boolean");
  if(req.appliedOfferId!==undefined)check(req.assist===true&&typeof req.appliedOfferId==="string"&&/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(req.appliedOfferId));
  const fields = fieldsFor(req);
  check(Object.keys(req).every(key => envelope.includes(key) || fields.includes(key)));
}

export function choices(value: unknown): WorldTask[] | undefined {
  if (value === undefined) return;
  check(Array.isArray(value) && value.length <= Object.keys(steps).length && value.every(isTask));
  return value;
}
