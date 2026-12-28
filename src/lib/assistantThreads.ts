/**
 * 小助手多话题持久化与历史解决方案检索：
 * 1. 每个独立问题可单独开新对话（+ 新对话），彻底隔离无关上下文；
 * 2. 发给模型的上下文严格裁剪为当前对话最近几轮精简内容，避免长上下文变慢或串台；
 * 3. 支持按关键词秒搜全部历史对话的提问、回答与方案，一键直达定位解决气泡。
 */

import { tr } from "../en/tr";
import type { AgentChatTurn, AgentSiteSuggestion } from "./assistantAgent";
import { hostKeyFromHref } from "./browseSiteIdentity";
import { shareableMessages } from "./assistantHistory";

export type AppliedPluginTag = {
  id: string;
  name: string;
  description: string;
  code: string;
  revertCode?: string;
  host: string;
  repaired?: boolean;
  saved?: boolean;
  reverted?: boolean;
};

export type AssistantChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  createdAt?: number;
  sites?: AgentSiteSuggestion[];
  appliedPlugin?: AppliedPluginTag;
  needsApiConfig?: boolean;
  localOnly?: boolean;
  memoryUsed?: boolean;
  isWelcome?: boolean;
  isError?: boolean;
};

export type AssistantThread = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  pageTitle?: string;
  pageHref?: string;
  pageHost?: string;
  messages: AssistantChatMessage[];
};

export type ThreadSearchHit = {
  thread: AssistantThread;
  matchedMessageId: string;
  snippet: string;
  matchedRole: "user" | "assistant";
  score: number;
};

const THREADS_STORAGE_KEY = "dongbean-assistant-threads-v1";
const ACTIVE_THREAD_STORAGE_KEY = "dongbean-assistant-active-thread-v1";
const MAX_THREADS = 60;
const MAX_MESSAGES_PER_THREAD = 80;
export const AGENT_HISTORY_TURN_LIMIT = 6;
export const AGENT_HISTORY_CHAR_BUDGET = 1800;

export function createWelcomeMessage(): AssistantChatMessage {
  return {
    id: "welcome",
    role: "assistant",
    isWelcome: true,
    createdAt: Date.now(),
    content: tr(
      "你好！我是你的随身网页小助手。你可以让我总结当前网页、帮你找想看的网站，或者直接说出你想怎么改造这个页面。\n\n换一个无关新问题时，点右上角「+ 新对话」就能隔离上下文，响应更快更准。",
      "Hi! I'm your browsing assistant. Ask me to summarize this page, find sites, or transform the layout. Click '+' anytime to start a fresh topic with clean context."
    )
  };
}

export function createNewAssistantThread(page?: { title?: string; href?: string }): AssistantThread {
  const now = Date.now();
  const href = page?.href?.trim() || undefined;
  const host = href ? hostKeyFromHref(href) || undefined : undefined;
  return {
    id: `th-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: tr("新对话", "New Chat"),
    createdAt: now,
    updatedAt: now,
    pageTitle: page?.title?.trim() || undefined,
    pageHref: href,
    pageHost: host,
    messages: [createWelcomeMessage()]
  };
}

export function deriveThreadTitle(messages: AssistantChatMessage[]): string {
  const firstUser = shareableMessages(messages).find((m) => m.role === "user" && !m.isWelcome && m.content.trim());
  if (!firstUser) return tr("新对话", "New Chat");
  const clean = firstUser.content.trim().replace(/\s+/g, " ");
  return clean.length > 26 ? `${clean.slice(0, 26)}…` : clean;
}

export function isThreadBlankDraft(thread: AssistantThread): boolean {
  return !thread.messages.some((m) => m.role === "user" && !m.isWelcome);
}

/** 从当前对话裁剪出干净紧凑的模型上下文：剔除欢迎语/报错，限制轮数与总字符，防止上下文膨胀拖慢 */
export function buildCompactLlmHistory(messages: AssistantChatMessage[]): AgentChatTurn[] {
  const usable = shareableMessages(messages).filter((m) => !m.isWelcome && !m.isError && m.content.trim().length > 0);
  const picked: AgentChatTurn[] = [];
  let chars = 0;
  for (let i = usable.length - 1; i >= 0 && picked.length < AGENT_HISTORY_TURN_LIMIT; i -= 1) {
    const m = usable[i]!;
    const snippet = m.content.trim().slice(0, 520);
    if (picked.length > 0 && chars + snippet.length > AGENT_HISTORY_CHAR_BUDGET) break;
    picked.unshift({ role: m.role, content: snippet });
    chars += snippet.length;
  }
  return picked;
}

function storedThreads(threads: AssistantThread[]): AssistantThread[] {
  return threads.map(thread => {
    const messages = shareableMessages(thread.messages);
    return {...thread, messages, title: deriveThreadTitle(messages)};
  }).filter(thread => !isThreadBlankDraft(thread));
}

function recentMessages(messages: AssistantChatMessage[]): AssistantChatMessage[] {
  if (messages.length <= MAX_MESSAGES_PER_THREAD) return messages.slice();
  // Never separate the remaining reply from a local-only question at the cap.
  let start = messages.length - MAX_MESSAGES_PER_THREAD;
  while (start < messages.length && messages[start].role !== "user") start++;
  return messages.slice(start);
}

export function loadAssistantThreads(): AssistantThread[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(THREADS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return storedThreads(parsed
      .filter((t): t is AssistantThread =>
        Boolean(
          t &&
            typeof t === "object" &&
            typeof (t as AssistantThread).id === "string" &&
            Array.isArray((t as AssistantThread).messages)
        )
      )
      .slice(0, MAX_THREADS));
  } catch {
    return [];
  }
}

export function saveAssistantThreads(threads: AssistantThread[]): AssistantThread[] {
  const persistable = threads
    .filter((t) => !isThreadBlankDraft(t))
    .map((t) => ({
      ...t,
      title: deriveThreadTitle(t.messages),
      messages: recentMessages(t.messages)
    }))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_THREADS);

  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(storedThreads(persistable)));
    } catch {
      /* ignore quota error */
    }
  }
  return persistable;
}

export function loadActiveAssistantThreadId(): string | null {
  if (typeof localStorage === "undefined") return null;
  try {
    return localStorage.getItem(ACTIVE_THREAD_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function saveActiveAssistantThreadId(threadId: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(ACTIVE_THREAD_STORAGE_KEY, threadId);
  } catch {
    /* ignore */
  }
}

export function upsertAssistantThread(
  list: AssistantThread[],
  thread: AssistantThread
): AssistantThread[] {
  const nextTitle = deriveThreadTitle(thread.messages);
  const normalized: AssistantThread = {
    ...thread,
    title: nextTitle,
    messages: recentMessages(thread.messages)
  };
  const rest = list.filter((t) => t.id !== normalized.id);
  const next = [normalized, ...rest].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, MAX_THREADS);
  if (!isThreadBlankDraft(normalized)) {
    saveAssistantThreads(next);
  }
  return next;
}

export function removeAssistantThread(list: AssistantThread[], threadId: string): AssistantThread[] {
  const next = list.filter((t) => t.id !== threadId);
  saveAssistantThreads(next);
  return next;
}

function buildExcerpt(text: string, tokens: string[]): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  const lower = flat.toLowerCase();
  let firstPos = -1;
  for (const tok of tokens) {
    const p = lower.indexOf(tok);
    if (p >= 0 && (firstPos < 0 || p < firstPos)) firstPos = p;
  }
  if (firstPos < 0 || flat.length <= 76) return flat.slice(0, 76) + (flat.length > 76 ? "…" : "");
  const start = Math.max(0, firstPos - 18);
  const end = Math.min(flat.length, start + 76);
  return `${start > 0 ? "…" : ""}${flat.slice(start, end)}${end < flat.length ? "…" : ""}`;
}

function messageSearchHaystack(m: AssistantChatMessage): string {
  const parts = [m.content];
  if (m.appliedPlugin) {
    parts.push(m.appliedPlugin.name, m.appliedPlugin.description);
  }
  if (m.sites?.length) {
    for (const s of m.sites) {
      parts.push(s.title, s.blurb ?? "", s.href);
    }
  }
  return parts.join(" ").toLowerCase();
}

/**
 * 检索历史对话中的问题与解决办法（支持多关键词、优先定位助手解答气泡）
 */
export function searchAssistantThreads(
  threads: AssistantThread[],
  rawQuery: string
): ThreadSearchHit[] {
  const realThreads = threads.filter((t) => !isThreadBlankDraft(t));
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return realThreads.map((thread) => {
      const lastAssist = [...thread.messages]
        .reverse()
        .find((m) => m.role === "assistant" && !m.isWelcome && !m.isError);
      const fallback = thread.messages[thread.messages.length - 1] ?? thread.messages[0]!;
      const msg = lastAssist ?? fallback;
      const snippet = buildExcerpt(msg?.content || "", []);
      return {
        thread,
        matchedMessageId: msg?.id || "welcome",
        snippet,
        matchedRole: msg?.role || "assistant",
        score: thread.updatedAt
      };
    });
  }

  const tokens = q.split(/\s+/).filter(Boolean);
  const hits: ThreadSearchHit[] = [];

  for (const thread of realThreads) {
    let bestScore = 0;
    let bestMsg: AssistantChatMessage | null = null;
    let bestText = "";

    const titleHay = `${thread.title} ${thread.pageTitle ?? ""} ${thread.pageHost ?? ""}`.toLowerCase();
    const titleMatchedAll = tokens.every((tok) => titleHay.includes(tok));
    if (titleMatchedAll) {
      bestScore += 6;
    }

    for (const m of thread.messages) {
      if (m.isWelcome) continue;
      const hay = messageSearchHaystack(m);
      const matchedCount = tokens.filter((tok) => hay.includes(tok)).length;
      if (matchedCount === 0) continue;
      const allInMsg = matchedCount === tokens.length;
      let score = matchedCount * 4 + (allInMsg ? 8 : 0);
      // 解决办法（助手回复 / 插件 / 推荐站点）优先级略高，方便直接看到解决方案
      if (m.role === "assistant" && !m.isError) score += 2;
      if (m.appliedPlugin) score += 2;
      if (score > bestScore || !bestMsg) {
        bestScore = score;
        bestMsg = m;
        bestText =
          m.content ||
          (m.appliedPlugin ? `${m.appliedPlugin.name}：${m.appliedPlugin.description}` : "") ||
          (m.sites?.[0]?.title ?? "");
      }
    }

    // 也支持“问句在 title / 答案在某条回复”的跨消息合集命中
    if (!bestMsg && titleMatchedAll) {
      const firstAns =
        thread.messages.find((m) => m.role === "assistant" && !m.isWelcome && !m.isError) ??
        thread.messages.find((m) => !m.isWelcome);
      if (firstAns) {
        bestMsg = firstAns;
        bestText = firstAns.content;
      }
    } else if (bestMsg && !tokens.every((tok) => messageSearchHaystack(bestMsg!).includes(tok))) {
      const wholeThreadHay = `${titleHay} ${thread.messages.map(messageSearchHaystack).join(" ")}`;
      if (!tokens.every((tok) => wholeThreadHay.includes(tok))) continue;
    }

    if (!bestMsg) continue;
    hits.push({
      thread,
      matchedMessageId: bestMsg.id,
      snippet: buildExcerpt(bestText, tokens),
      matchedRole: bestMsg.role,
      score: bestScore
    });
  }

  return hits.sort((a, b) => b.score - a.score || b.thread.updatedAt - a.thread.updatedAt);
}

export function formatThreadTimeLabel(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts);
  if (diff < 60_000) return tr("刚刚", "Just now");
  if (diff < 3_600_000) return tr(`${Math.floor(diff / 60_000)} 分钟前`, `${Math.floor(diff / 60_000)}m ago`);
  const d = new Date(ts);
  const cur = new Date(now);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  if (d.toDateString() === cur.toDateString()) return `${hh}:${mm}`;
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}
