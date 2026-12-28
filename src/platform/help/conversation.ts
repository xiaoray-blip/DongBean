import {loadState} from "../../lib/store";
import {invokeBackendEngine} from "../engineGateway";

export type Turn={memory?:string;localOnly?:boolean;role:"user"|"assistant";content:string;attached?:boolean;reviewId?:string};
export const pages:Record<string,string>={
 haven:"咚豆小岛",compare:"对照表格",create:"制作工具",media:"影音剪辑",focus:"专注",welcome:"搭建小岛",platform:"自由探索",all:"工作台",home:"应用与空间",island:"我的小岛",workspace:"工作区",
 needs:"安排日常",journey:"一起做事",cycle:"试用与反馈",partner:"伙伴与记忆",flows:"工作流",design:"设计空间",files:"资料库",
 projects:"项目与识图",study:"书房",lab:"实验与计算",forge:"工坊",tools:"工具管理",practice:"练习方法",
 desk:"跨软件协作",desktop:"窗口流程",programs:"外部程序",growth:"成长与评估",settings:"偏好与安全",archives:"空间管理",sync:"同步",
 guide:"个性化引导",models:"模型管理",library:"阅读与摘录",pad:"笔记",todo:"待办",dev:"编程",board:"画板",web:"内嵌资料",
 data:"数据分析",record:"实验记录",records:"表格与记录",player:"影音",game:"游戏",life:"日常安排",terminal:"命令行",launch:"应用",talk:"对话"
};
export const hints:Record<string,string>={
 haven:"比如“我想学视频剪辑”。也可以把手头的文件拖到这里。",
 compare:"两份表都按项目、数值、单位排列。可以选择只看变化，也能导出核对结果。",
 board:"把图片拖到画室，或在空白画布上试几笔。导出 PNG 可保留当前作品。",
 create:"先选一种处理方法，试运行后可以导出工具卡。下次把卡片拖回小岛就能再用。",
 media:"选一份本机影音，设好起止时间，预览后再保存标记或录出片段。",
 focus:"先选一段时间。随时可以暂停或取消，不会改变系统设置。",
 welcome:"说一件你想做的事，或选一个感兴趣的活动。确认安排后，我会把用得到的物件放上岛。",
 island:"点物件或它的名字就能开始。找不到工具时，点右下角的「完整布局」看看。",
 workspace:"点窗口标题旁的「应用与网页」，可以找这台电脑上的软件和相关资料。",
 library:"选中一段摘录再叫我，我可以解释术语、整理观点，也可以帮你列出要核对的证据。",
 dev:"选中代码或粘贴报错，我可以逐步解释、找出问题，再给出修改建议。",
 pad:"可以把选中的段落交给我，整理成提纲，或改成容易执行的步骤。",
 todo:"告诉我目标和可用时间，我可以帮你拆成几件小事。",
 web:"可以把要讨论的文字粘贴到这里。我不会自动读取打开的网页。",
 player:"点站点名能切换来源。想选别的工具，可以打开「应用与网页」。",
 settings:"告诉我想调整什么。我可以解释选项，由你决定是否修改。",
 all:"从工作台选择一个工具。告诉我你的目标，我也可以帮你判断从哪一步开始。"
};

type AnswerFlags = {via?: string; memoryUsed?: boolean; used?: unknown; localOnly?: boolean};
type DisplayTurn = Turn & {clipped?: boolean; used?: number};

// used contains notebook IDs on older hosts. memoryUsed describes feedback
// preferences separately. Neither the answer nor its question can be replayed.
export function isLocalTurn(result: AnswerFlags, isPrivate: boolean, excerpt: string): boolean {
  return isPrivate || !!excerpt || !!result.localOnly || !!result.memoryUsed ||
    result.via === "calculation" || result.via === "correction" || result.via === "software" ||
    (result.used !== undefined && (!Array.isArray(result.used) || result.used.length > 0));
}

export function conversationHistory(previous: readonly DisplayTurn[], limit: 220 | 480 | 650) {
  const restricted = (m: DisplayTurn) => m.localOnly || m.attached || m.clipped || m.memory || m.used;
  return previous.filter((m, i) => {
    if (restricted(m)) return false;
    // Older displays sometimes marked just the excerpt or just the answer.
    const other = previous[i + (m.role === "user" ? 1 : -1)];
    return !other || other.role === m.role || !restricted(other);
  }).slice(-6).map(({role, content}) => ({role, content: content.slice(0, limit)}));
}

// Never send a file, a DOM selection or raw page text. A confirmed excerpt
// is scoped to this turn. Private replies and corrections stay out of history.
export async function askQuestion(kind: string, previous: Turn[], query: Turn, clip: string, signal?:AbortSignal): Promise<Turn[]> {
  const context = pages[kind] ? "咚豆界面 · " + pages[kind] + "。" + (hints[kind] || "") : "";
  const isPrivate = loadState().privacyMode || !!query.localOnly;
  const history = isPrivate ? [] : conversationHistory(previous, clip ? 220 : 480);
  const result = await invokeBackendEngine<AnswerFlags & {response?: string; reviewId?: string}>("ask", {
    text: query.content, excerpt: [context, clip].filter(Boolean).join("\n"), history, private: isPrivate
  },{signal,reportQuestionStop:true});
  signal?.throwIfAborted();
  const answer = result?.response?.trim();
  if (!answer || !result) throw Error();
  const localOnly = !!query.attached || isLocalTurn(result, isPrivate, clip);
  const reply: Turn = {
    role: "assistant", content: answer, localOnly,
    memory: result?.memoryUsed ? (result.via === "preference" ? "来自本机偏好" : "已参考本机偏好") : undefined,
    reviewId: !isPrivate && window.dongBeanEngine && result?.via!=="calculation" && result?.via!=="localTool" ? (result?.reviewId ?? crypto.randomUUID()) : undefined
  };
  return [...previous.slice(-18), {...query, localOnly}, reply];
}
