import type {DetailRow} from "./serviceDetails";
import { loadState } from "./store";

// Desktop-only. No URL, page excerpt, thread, negative answer or free-form
// "metadata" is accepted here. The main process verifies consent on every write.
export const feedbackEngines = {
  needs:"需求与引导", personalization:"偏好访谈", companion:"咚豆问答", design:"空间设计",
  study:"资料研读", workflow:"流程执行", tools:"工具生成", planning:"行动规划",
  research:"自动研究", software:"软件构建", refine:"迭代优化", learning:"自学习推理与练习",
  projects:"项目工程", vision:"视觉识别", webAssistant:"网页助手", plugins:"插件生成与修复",
  crawler:"网页质检", themes:"主题发现", official:"官网识别", recommendations:"个性推荐"
} as const;
export type FeedbackEngine = keyof typeof feedbackEngines;
export type Vote = "up" | "down" | "undo";
type Permission = { enabled:boolean; habits:boolean };
export type FeedbackOptions = Permission & { memory:boolean; resourceMemory:boolean; detailMemory:boolean; assistMemory:boolean; platformMemory:boolean; platformResearch:boolean; includePreferences:boolean };
export type FeedbackState = FeedbackOptions & {
  hasStoredFeedback?:boolean;
  details?:DetailRow[];
  platformPreferences?:Array<{key:string;domain:string;paused:boolean;accepted:number;dismissed:number;failed:number}>;
  assistance?:Array<{key:string;kind:"study"|"compare"|"create"|"media";paused:boolean;accepted:number;dismissed:number}>;
  persistence:boolean;
  learningAllowed:boolean;
  needsAllowed:boolean;
  ratings:Partial<Record<FeedbackEngine,{up:number;down:number}>>;
  usage?:Partial<Record<FeedbackEngine,number>>;
  preferences:{key:string;engine:FeedbackEngine;question:string;answer:string;count:number;confidence:number}[];
  ready:number;
  corrections:number;
};
type ShortRequest = {action:"available"} |
  {action:"rate"; engine:FeedbackEngine; itemId:string; vote:Vote; theme?:string};
export type FeedbackRequest = {action:"status"|"clear"} |
  ({action:"configure"} & FeedbackOptions) |
  {action:"forget";key:string} |
  {action:"correct";engine:FeedbackEngine;question:string;answer:string};

export function feedbackHost() {
  return typeof window !== "undefined" && !!window.dongBeanEngine && !loadState().privacyMode;
}

export function feedback(request:ShortRequest):Promise<Permission>;
export function feedback(request:FeedbackRequest):Promise<FeedbackState>;
export async function feedback(request:ShortRequest|FeedbackRequest):Promise<Permission|FeedbackState> {
  if (!feedbackHost()) throw Error("请在桌面版的非私密会话中操作。");
  const result = await window.dongBeanEngine!.dispatch({op:"feedbackCenter",...request})
    .catch(()=>null) as {ok?:boolean;error?:string;feedback?:FeedbackState|Permission}|null;
  if (!result?.ok || !result.feedback) throw Error(result?.error || "暂时无法连接本机反馈。请稍后重试。");
  return result.feedback;
}

// Correspondence lasts only as long as the item in this view. Never hash
// or persist a site or plugin identifier to correlate separate sessions.
const voteIds = new WeakMap<object,string>();
const publicThemes = new Set(["video","music","game","read","learn","tool","design",
  "photography","science","weather","travel","sports","food"]);
export function webVote(isPrivate:boolean, engine:"recommendations"|"plugins", item:object, vote:Vote, theme?:string) {
  if (isPrivate || !feedbackHost()) return;
  let id = voteIds.get(item);
  if (vote==="undo" && !id) return;
  if (!id) voteIds.set(item,id=crypto.randomUUID());
  const itemId = id;
  void feedback({action:"available"}).then(({enabled,habits})=>{
    if (!enabled) return;
    return feedback({action:"rate",engine,itemId,vote,
      ...(habits && engine==="recommendations" && theme && publicThemes.has(theme) ? {theme} : {})});
  }).catch(()=>{ /* Feedback must never block local browsing or queue a retry after revocation. */ });
}
