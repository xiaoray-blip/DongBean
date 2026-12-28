import { clearSessionDrafts } from "./draftStorage";
import { profileAllowsExternalSnapshot, type SnapshotPermission } from "./snapshotPermission";
export { profileAllowsExternalSnapshot };
import type { Moment } from "./catalog";
import {
  defaultAssistFeaturePrefs,
  normalizeAssistFeaturePrefs,
  type AssistFeaturePrefs
} from "./assistFeaturePrefs";
import {
  defaultSearchEnginePrefs,
  normalizeSearchEnginePrefs,
  type SearchEnginePrefs
} from "./searchEnginePrefs";
import {
  defaultUsageSignals,
  effectiveAppAxes,
  mergeUsageSignals,
  normalizeUsageSignals,
  type UsageAxisKey
} from "./usageAxes";
import {
  defaultHomeBrowsePrefs,
  normalizeHomeBrowsePrefs,
  type HomeBrowsePrefs
} from "./homeBrowsePrefs";
import {
  defaultHomeBrowseLibrary,
  normalizeHomeBrowseLibrary,
  type HomeBrowseLibrary
} from "./homeBrowseLibrary";
import {
  defaultHomeBrowseRules,
  normalizeHomeBrowseRules,
  type HomeBrowseRules
} from "./homeBrowseRules";
import {
  defaultRestraintPrefs,
  normalizeRestraintPrefs,
  type RestraintPrefs
} from "./restraintPrefs";
import {
  defaultOnboardingState,
  normalizeOnboardingState,
  type OnboardingState
} from "./onboarding";
import {
  defaultMoyuPrefs,
  normalizeMoyuPrefs,
  type MoyuPrefs
} from "./moyuPrefs";
import {
  defaultMonthlyReviewState,
  normalizeMonthlyReviewState,
  type MonthlyReviewState
} from "./monthlyReview";
import {
  defaultDeepFocusPrefs,
  normalizeDeepFocusPrefs,
  type DeepFocusPrefs
} from "./deepFocusSession";
import {
  defaultRealtimeCrawlerPrefs, defaultWebProxyPrefs, normalizeNetworkSettings, mergeNetworkSettings,
  type RealtimeCrawlerPrefs, type WebProxyPrefs
} from "./networkConsent";
export { defaultWebProxyPrefs, normalizeWebProxyPrefs, type WebProxyPrefs } from "./networkConsent";

export type Reaction = "love" | "like" | "skip" | "hide";

/** Windows 本机情境：办公 / 休息 —— 仅影响本机重排 */
export type SceneHint = "none" | "win_work" | "win_relax";

export type HistoryEntry = {
  id: string;
  at: number;
  reaction: Reaction;
  /** 按下反馈时侧栏/OS 推断的情境 */
  scene?: SceneHint;
  /** 卡片展示到此反馈的停留毫秒（上限在写入时截断） */
  dwellMs?: number;
  /** 写入时该卡主导气质 key，避免 catalog 变更后旧记录统计漂移 */
  dominantTagKey?: string;
};

/** Electron 主进程经 WMI + 前台窗口采集的本机快照（不落云） */
export type WindowsSnapshot = {
  at: number;
  osCaption: string;
  osBuild: string;
  cpuModel: string;
  logicalProcessors: number;
  totalMemoryMb: number;
  locale: string;
  foregroundProcess?: string;
  /** 前台进程主模块路径（用于路径启发式推断情境） */
  foregroundExePath?: string;
  /** 可执行文件版本资源里的产品名（用于匹配「扩展当前应用」的网页工具） */
  foregroundProductName?: string;
  /** 前台窗口标题（浏览器里常含站点/页面名，用于网页能力扩展匹配） */
  foregroundWindowTitle?: string;
  /** 自上次开机起的秒数（本机） */
  sessionUptimeSeconds?: number;
  /** 0–100；台式机或无电池时常缺失 */
  batteryPercent?: number;
  /** 来自 SystemInformation.PowerStatus */
  powerLineStatus?: "Online" | "Offline" | "Unknown";
  /** 主显示适配器名称（摘要） */
  videoAdapterName?: string;
  inferredScene: SceneHint;
};

import type { AppLocale } from "./appLocale";

export type { AppLocale };

export type UserState = {
  prefs: Record<string, number>;
  recent: { id: string; at: number }[];
  history: HistoryEntry[];
  explore: number;
  /** 本机「App 品类画像」：由停留+反馈 + 手动纠偏更新；类比抖音停留/完播，但仅限本页数据 */
  usageSignals: Record<UsageAxisKey, number>;
  /** 隐私模式：少打扰、界面更克制；数据仍仅存本机 */
  privacyMode: boolean;
  /** Monotone within a profile, so an older debounced save cannot undo a privacy change. */
  privacyRevision?: number;
  /** 用户声明不感兴趣的兴趣方向 key（与 interestVector 中 key 对齐） */
  dislikedDirections: string[];
  /** Windows 情境 hint，仅影响本机重排 */
  scene: SceneHint;
  /** 桌面版：按前台进程启发式同步情境（可关） */
  sceneFromOs: boolean;
  /** 桌面版：把推断情境微量混入软件品类画像 */
  windowsSignalsInBlend: boolean;
  /** 最近一次本机采集结果（展示与调试） */
  windowsSnapshot?: WindowsSnapshot;
  /** DongBean 在前台时沿用的「外部」前台快照（主窗/小窗共享，供情境推荐） */
  lastExternalSnapshot?: WindowsSnapshot;
  /** 辅助功能：超爱排序、不喜欢黑名单 */
  assistFeaturePrefs: AssistFeaturePrefs;
  /** 搜索弹窗：启用的内置引擎与自定义搜索引擎 */
  searchEnginePrefs: SearchEnginePrefs;
  /** 主页面刷站个性化：主题偏好 + 域名黑名单（仅本机） */
  homeBrowsePrefs: HomeBrowsePrefs;
  /** 主页面收藏/稍后看（仅本机） */
  homeBrowseLibrary: HomeBrowseLibrary;
  /** 主页面个性化规则（仅本机） */
  homeBrowseRules: HomeBrowseRules;
  /** 克制偏好（柔/中/严 + 每日封顶；仅本机） */
  restraintPrefs: RestraintPrefs;
  /** 首次引导：角色 + 是否已问过 3 个问题 */
  onboarding: OnboardingState;
  /** 摸鱼模式：默认时长 / 每日上限 / 老板键 / 伪装图 */
  moyuPrefs: MoyuPrefs;
  /** 月度回顾：记最近一次弹出的月份键，避免重复弹 */
  monthlyReview: MonthlyReviewState;
  /** 晚间深耕：推荐时段 / 是否含收藏 / 一次目标条数 */
  deepFocusPrefs: DeepFocusPrefs;
  /** 实时爬虫：根据反馈触发服务端针对性爬取 */
  realtimeCrawlerPrefs: RealtimeCrawlerPrefs;
  /** 桌面版主页 webview 代理加速设置（仅本机） */
  webProxyPrefs: WebProxyPrefs;
  /** 每次「清空重来」递增，用于多窗口同步时整表替换旧画像 */
  profileEpoch: number;
  /** 界面语言：默认中文；英文使用国际站池与英文文案附加模块 */
  uiLocale: AppLocale;
  /** 首次引导选定的语言不可再改（清空重来后可重选） */
  uiLocaleLocked: boolean;
  version: 5;
};

export const PROFILE_ACCESS_EVENT = "playmate:profile-access";
export const PLAYMATE_USER_STORAGE_KEY = "playmate_user_v3";
const KEY = PLAYMATE_USER_STORAGE_KEY;
const LEGACY_KEY_V2 = "playmate_user_v2";

/** 避免 localStorage 原型污染键影响后续对象展开 */
function parseJsonRecord(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    return Object.assign(Object.create(null), parsed as Record<string, unknown>);
  } catch {
    return null;
  }
}

/** 落盘时不保存窗口标题与完整 exe 路径（运行时内存仍保留，推荐逻辑不变） */
export function sanitizeWindowsSnapshotForPersistence(
  snap: WindowsSnapshot
): WindowsSnapshot {
  return {
    at: snap.at,
    osCaption: snap.osCaption,
    osBuild: snap.osBuild,
    cpuModel: snap.cpuModel,
    logicalProcessors: snap.logicalProcessors,
    totalMemoryMb: snap.totalMemoryMb,
    locale: snap.locale,
    foregroundProcess: snap.foregroundProcess,
    sessionUptimeSeconds: snap.sessionUptimeSeconds,
    batteryPercent: snap.batteryPercent,
    powerLineStatus: snap.powerLineStatus,
    videoAdapterName: snap.videoAdapterName,
    inferredScene: snap.inferredScene
  };
}

/** 仅保留外部应用产品名，标题和路径只在授权会话内使用。 */
export function sanitizeLastExternalForPersistence(
  snap: WindowsSnapshot
): WindowsSnapshot {
  const base = sanitizeWindowsSnapshotForPersistence(snap);
  return {
    ...base,
    foregroundProductName: snap.foregroundProductName
  };
}

const defaultPrefs = (): Record<string, number> => ({
  calm: 0.5,
  energy: 0.5,
  social: 0.5,
  create: 0.5,
  body: 0.5,
  mind: 0.5,
  play: 0.5,
  nature: 0.5,
  routine: 0.5
});

type UserStateV1 = {
  version: 1;
  prefs: Record<string, number>;
  recent: { id: string; at: number }[];
  history: HistoryEntry[];
  explore: number;
};

function migrateV1(raw: string): UserState | null {
  try {
    const u = JSON.parse(raw) as UserStateV1;
    if (u.version !== 1) return null;
    return {
      prefs: { ...defaultPrefs(), ...u.prefs },
      recent: Array.isArray(u.recent) ? u.recent.slice(-40) : [],
      history: normalizeHistory(u.history),
      explore:
        typeof u.explore === "number" && u.explore >= 0.05 && u.explore <= 0.45
          ? u.explore
          : 0.18,
      usageSignals: defaultUsageSignals(),
      privacyMode: false,
      dislikedDirections: [],
      scene: "none",
      sceneFromOs: false,
      windowsSignalsInBlend: false,
      assistFeaturePrefs: defaultAssistFeaturePrefs(),
      searchEnginePrefs: defaultSearchEnginePrefs(),
      homeBrowsePrefs: defaultHomeBrowsePrefs(),
      homeBrowseLibrary: defaultHomeBrowseLibrary(),
      homeBrowseRules: defaultHomeBrowseRules(),
      restraintPrefs: defaultRestraintPrefs(),
      onboarding: defaultOnboardingState(),
      moyuPrefs: defaultMoyuPrefs(),
      monthlyReview: defaultMonthlyReviewState(),
      deepFocusPrefs: defaultDeepFocusPrefs(),
      realtimeCrawlerPrefs: defaultRealtimeCrawlerPrefs(),
      webProxyPrefs: defaultWebProxyPrefs(),
      profileEpoch: 0,
      uiLocale: "zh-CN",
      uiLocaleLocked: false,
      version: 5
    };
  } catch {
    return null;
  }
}

/** v2 存档无 usageSignals，升 v5 时冷启动画像 */
function coerceV2Payload(p: UserState & { usageSignals?: UserState["usageSignals"] }): UserState {
  return {
    ...p,
    usageSignals: defaultUsageSignals(),
    sceneFromOs: false,
    windowsSignalsInBlend: false,
    assistFeaturePrefs: defaultAssistFeaturePrefs(),
    searchEnginePrefs: defaultSearchEnginePrefs(),
    homeBrowsePrefs: defaultHomeBrowsePrefs(),
    homeBrowseLibrary: defaultHomeBrowseLibrary(),
    homeBrowseRules: defaultHomeBrowseRules(),
    restraintPrefs: defaultRestraintPrefs(),
    onboarding: defaultOnboardingState(),
    moyuPrefs: defaultMoyuPrefs(),
    monthlyReview: defaultMonthlyReviewState(),
    deepFocusPrefs: defaultDeepFocusPrefs(),
    realtimeCrawlerPrefs: defaultRealtimeCrawlerPrefs(),
    webProxyPrefs: defaultWebProxyPrefs(),
    profileEpoch: 0,
    version: 5
  };
}

const VALID_SCENES = new Set<string>(["none", "win_work", "win_relax"]);

function dominantTagKeyFromMoment(moment: Moment): string | undefined {
  const entries = Object.entries(moment.tags);
  if (!entries.length) return undefined;
  entries.sort((a, b) => b[1] - a[1]);
  return entries[0]![0];
}

function normalizeHistoryEntry(raw: unknown): HistoryEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.id !== "string" || typeof o.at !== "number") return null;
  const reaction = o.reaction;
  if (reaction !== "love" && reaction !== "like" && reaction !== "skip" && reaction !== "hide") return null;
  const entry: HistoryEntry = { id: o.id, at: o.at, reaction };
  if (typeof o.dwellMs === "number" && Number.isFinite(o.dwellMs) && o.dwellMs >= 0 && o.dwellMs <= 600_000) {
    entry.dwellMs = Math.round(o.dwellMs);
  }
  if (typeof o.dominantTagKey === "string" && o.dominantTagKey.length > 0 && o.dominantTagKey.length < 64) {
    entry.dominantTagKey = o.dominantTagKey;
  }
  if (typeof o.scene === "string") {
    const scene = o.scene === "win_game" ? "win_relax" : o.scene;
    if (VALID_SCENES.has(scene)) entry.scene = scene as SceneHint;
  }
  return entry;
}

function normalizeHistory(arr: unknown): HistoryEntry[] {
  if (!Array.isArray(arr)) return [];
  const out: HistoryEntry[] = [];
  for (const item of arr) {
    const e = normalizeHistoryEntry(item);
    if (e) out.push(e);
  }
  return out.slice(-200);
}

/** 旧版「魔法桌面」键迁移到 Windows 情境 */
const LEGACY_SCENE_MAP: Record<string, SceneHint> = {
  car_bt: "win_work",
  gym: "win_relax",
  night_charge: "win_relax"
};

function normalizeScene(raw: string): SceneHint {
  if (raw === "win_game") return "win_relax";
  if (VALID_SCENES.has(raw)) return raw as SceneHint;
  return LEGACY_SCENE_MAP[raw] ?? "none";
}

export function loadState(): UserState {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = parseJsonRecord(raw) as UserState | null;
      if (p?.version === 5) return normalizeUser(p);
      if (p?.version === 4) {
        const m = normalizeUser({ ...p, assistFeaturePrefs: defaultAssistFeaturePrefs(), version: 5 });
        saveState(m);
        return m;
      }
      if (p?.version === 3) {
        const m = normalizeUser({
          ...p,
          assistFeaturePrefs: defaultAssistFeaturePrefs(),
          version: 5
        });
        saveState(m);
        return m;
      }
      if (p?.version === 2) {
        const m = normalizeUser(coerceV2Payload(p));
        saveState(m);
        return m;
      }
    }
    const legacyV2 = localStorage.getItem(LEGACY_KEY_V2);
    if (legacyV2) {
      const p = parseJsonRecord(legacyV2) as UserState | null;
      if (p) {
        const m = normalizeUser(coerceV2Payload(p));
        saveState(m);
        localStorage.removeItem(LEGACY_KEY_V2);
        return m;
      }
    }
    const legacy = localStorage.getItem("playmate_user_v1");
    if (legacy) {
      const m = migrateV1(legacy);
      if (m) {
        saveState(m);
        return m;
      }
    }
  } catch {
    /* fallthrough */
  }
  return freshState();
}

function normalizeWindowsSnapshot(raw: unknown): WindowsSnapshot | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Record<string, unknown>;
  if (typeof o.at !== "number") return undefined;
  if (typeof o.osCaption !== "string") return undefined;
  const inf = o.inferredScene;
  const sceneOk =
    inf === "none" || inf === "win_work" || inf === "win_relax";
  const pls = o.powerLineStatus;
  const powerLineStatus =
    pls === "Online" || pls === "Offline" || pls === "Unknown" ? pls : undefined;
  const bat = o.batteryPercent;
  const batteryPercent =
    typeof bat === "number" && Number.isFinite(bat) && bat >= 0 && bat <= 100 ? Math.round(bat) : undefined;
  const up = o.sessionUptimeSeconds;
  const sessionUptimeSeconds =
    typeof up === "number" && Number.isFinite(up) && up >= 0 && up < 1_000_000_000
      ? Math.floor(up)
      : undefined;
  const snap: WindowsSnapshot = {
    at: o.at,
    osCaption: o.osCaption,
    osBuild: String(o.osBuild ?? ""),
    cpuModel: String(o.cpuModel ?? ""),
    logicalProcessors: typeof o.logicalProcessors === "number" ? o.logicalProcessors : 0,
    totalMemoryMb: typeof o.totalMemoryMb === "number" ? o.totalMemoryMb : 0,
    locale: String(o.locale ?? ""),
    foregroundProcess: typeof o.foregroundProcess === "string" ? o.foregroundProcess : undefined,
    foregroundProductName:
      typeof o.foregroundProductName === "string" ? o.foregroundProductName : undefined,
    sessionUptimeSeconds,
    batteryPercent,
    powerLineStatus,
    videoAdapterName: typeof o.videoAdapterName === "string" ? o.videoAdapterName : undefined,
    inferredScene: sceneOk ? (inf as SceneHint) : "none"
  };
  return snap;
}

function normalizeUiLocale(raw: unknown): AppLocale {
  return raw === "en-US" ? "en-US" : "zh-CN";
}

// 旧版可能自动开启系统情境。升级后需要重新选择，其他偏好照常迁移。
type StoredUser = UserState & { snapshotConsentVersion?: 1 };

function snapshotPermission(p: Partial<StoredUser>): SnapshotPermission {
  return {
    privacyMode: Boolean(p.privacyMode),
    sceneFromOs: p.snapshotConsentVersion === 1 && p.sceneFromOs === true,
    windowsSignalsInBlend: p.snapshotConsentVersion === 1 && p.windowsSignalsInBlend === true
  };
}

function normalizeUser(p: StoredUser): UserState {
  const permission = snapshotPermission(p);
  const allowed = profileAllowsExternalSnapshot(permission);
  const onboarding = normalizeOnboardingState(
    (p as UserState).onboarding ?? defaultOnboardingState()
  );
  return {
    prefs: { ...defaultPrefs(), ...p.prefs },
    recent: Array.isArray(p.recent) ? p.recent.slice(-40) : [],
    history: normalizeHistory(p.history),
    explore:
      typeof p.explore === "number" && p.explore >= 0.05 && p.explore <= 0.45
        ? p.explore
        : 0.18,
    usageSignals: normalizeUsageSignals(p.usageSignals),
    ...permission,
    privacyRevision: Number.isSafeInteger(p.privacyRevision) ? Math.max(0, p.privacyRevision ?? 0) : 0,
    dislikedDirections: Array.isArray(p.dislikedDirections)
      ? [...new Set(p.dislikedDirections)]
      : [],
    scene: normalizeScene(typeof p.scene === "string" ? p.scene : "none"),
    windowsSnapshot: allowed ? normalizeWindowsSnapshot(p.windowsSnapshot) : undefined,
    lastExternalSnapshot: allowed ? normalizeWindowsSnapshot(p.lastExternalSnapshot) : undefined,
    assistFeaturePrefs: normalizeAssistFeaturePrefs(
      (p as UserState).assistFeaturePrefs ?? defaultAssistFeaturePrefs()
    ),
    searchEnginePrefs: normalizeSearchEnginePrefs(
      (p as UserState).searchEnginePrefs ?? defaultSearchEnginePrefs()
    ),
    homeBrowsePrefs: normalizeHomeBrowsePrefs(
      (p as UserState).homeBrowsePrefs ?? defaultHomeBrowsePrefs()
    ),
    homeBrowseLibrary: normalizeHomeBrowseLibrary(
      (p as UserState).homeBrowseLibrary ?? defaultHomeBrowseLibrary()
    ),
    homeBrowseRules: normalizeHomeBrowseRules(
      (p as UserState).homeBrowseRules ?? defaultHomeBrowseRules()
    ),
    restraintPrefs: normalizeRestraintPrefs(
      (p as UserState).restraintPrefs ?? defaultRestraintPrefs()
    ),
    onboarding,
    moyuPrefs: normalizeMoyuPrefs(
      (p as UserState).moyuPrefs ?? defaultMoyuPrefs()
    ),
    monthlyReview: normalizeMonthlyReviewState(
      (p as UserState).monthlyReview ?? defaultMonthlyReviewState()
    ),
    deepFocusPrefs: normalizeDeepFocusPrefs(
      (p as UserState).deepFocusPrefs ?? defaultDeepFocusPrefs()
    ),
    ...normalizeNetworkSettings(p),
    profileEpoch:
      typeof (p as UserState).profileEpoch === "number" &&
      Number.isFinite((p as UserState).profileEpoch) &&
      (p as UserState).profileEpoch >= 0
        ? Math.floor((p as UserState).profileEpoch)
        : 0,
    uiLocale: normalizeUiLocale((p as UserState).uiLocale),
    uiLocaleLocked: normalizeUiLocaleLocked((p as UserState).uiLocaleLocked, onboarding.onboardedAt),
    version: 5
  };
}

function normalizeUiLocaleLocked(raw: unknown, onboardedAt: number): boolean {
  if (raw === true) return true;
  /** 已完成引导的老用户：按当前语言视为已锁定 */
  if (onboardedAt > 0) return true;
  return false;
}

function parseUserFromStorageRaw(raw: string): UserState | null {
  const p = parseJsonRecord(raw) as UserState | null;
  if (!p) return null;
  if (p.version === 5) return normalizeUser(p);
  if (p.version === 4) {
    return normalizeUser({ ...p, assistFeaturePrefs: defaultAssistFeaturePrefs(), version: 5 });
  }
  if (p.version === 3) {
    return normalizeUser({
      ...p,
      assistFeaturePrefs: defaultAssistFeaturePrefs(),
      version: 5
    });
  }
  if (p.version === 2) return normalizeUser(coerceV2Payload(p));
  return null;
}

function mergeSnapshots(prev: UserState, incoming: UserState): UserState | null {
  if (prev.profileEpoch !== incoming.profileEpoch ||
      (prev.privacyRevision ?? 0) !== (incoming.privacyRevision ?? 0) ||
      !profileAllowsExternalSnapshot(prev) || !profileAllowsExternalSnapshot(incoming) ||
      (!incoming.windowsSnapshot && !incoming.lastExternalSnapshot)) return null;
  return {
    ...prev,
    windowsSnapshot: incoming.windowsSnapshot ?? prev.windowsSnapshot,
    lastExternalSnapshot: incoming.lastExternalSnapshot ?? prev.lastExternalSnapshot
  };
}

export function mergePersistedAssistFields(prev: UserState, raw: string): UserState | null {
  const incoming = parseUserFromStorageRaw(raw);
  return incoming && mergeSnapshots(prev, incoming);
}

// 同一版本的每项权限分别取更严格的选择。新一轮授权不继承旧快照。
function reconcilePermission(current: UserState, incoming: UserState): UserState {
  const previous = current.privacyRevision ?? 0;
  const revision = Number.isSafeInteger(incoming.privacyRevision) ? incoming.privacyRevision ?? 0 : 0;
  if (revision < previous) return current;
  const same = revision === previous;
  const privacyMode = incoming.privacyMode || (same && current.privacyMode);
  const sceneFromOs = incoming.sceneFromOs && (!same || current.sceneFromOs);
  const windowsSignalsInBlend = incoming.windowsSignalsInBlend && (!same || current.windowsSignalsInBlend);
  if (same && current.privacyMode === privacyMode && current.sceneFromOs === sceneFromOs &&
      current.windowsSignalsInBlend === windowsSignalsInBlend) return current;
  return {
    ...current,
    privacyRevision: revision,
    privacyMode,
    sceneFromOs,
    windowsSignalsInBlend,
    windowsSnapshot: undefined,
    lastExternalSnapshot: undefined
  };
}

export function mergeStateFromStorageEvent(prev: UserState, raw: string): UserState {
  const incoming = parseUserFromStorageRaw(raw);
  if (!incoming || incoming.profileEpoch < prev.profileEpoch) return prev;
  if (incoming.profileEpoch > prev.profileEpoch) return incoming;
  const current = mergeNetworkSettings(reconcilePermission(prev, incoming), incoming);
  const merged = mergeSnapshots(current, incoming) ?? current;
  if (incoming.uiLocale === prev.uiLocale && incoming.uiLocaleLocked === prev.uiLocaleLocked) return merged;
  return { ...merged, uiLocale: incoming.uiLocale, uiLocaleLocked: incoming.uiLocaleLocked };
}

function latestPermissions(state: UserState, old: StoredUser | null): UserState {
  if (old?.version !== 5 || (old.profileEpoch ?? 0) !== state.profileEpoch) return state;
  return mergeNetworkSettings(
    reconcilePermission(state, { ...old, ...snapshotPermission(old) }),
    normalizeNetworkSettings(old)
  );
}

function persistState(current: UserState, old: StoredUser | null) {
  const allowed = profileAllowsExternalSnapshot(current);
  const persisted: StoredUser = {
    ...current,
    ...normalizeNetworkSettings(current),
    snapshotConsentVersion: 1,
    windowsSnapshot: allowed && current.windowsSnapshot
      ? sanitizeWindowsSnapshotForPersistence(current.windowsSnapshot)
      : undefined,
    lastExternalSnapshot: allowed && current.lastExternalSnapshot
      ? sanitizeLastExternalForPersistence(current.lastExternalSnapshot)
      : undefined
  };
  const raw = JSON.stringify(persisted);
  localStorage.setItem(KEY, raw);
  // Storage events never fire in the writing document.
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function" &&
      (old?.profileEpoch !== current.profileEpoch || old?.privacyMode !== current.privacyMode ||
       old.privacyRevision !== current.privacyRevision ||
       old.realtimeCrawlerPrefs?.revision !== current.realtimeCrawlerPrefs.revision ||
       old.realtimeCrawlerPrefs?.enabled !== current.realtimeCrawlerPrefs.enabled ||
       old.webProxyPrefs?.revision !== current.webProxyPrefs.revision ||
       old.webProxyPrefs?.enabled !== current.webProxyPrefs.enabled)) {
    window.dispatchEvent(new Event(PROFILE_ACCESS_EVENT));
  }
}

export function saveState(state: UserState): void {
  const old = parseJsonRecord(localStorage.getItem(KEY) ?? "") as StoredUser | null;
  if (old?.version === 5 && (old.profileEpoch ?? 0) > state.profileEpoch) return;
  persistState(latestPermissions(state, old), old);
}

/** Rebase a single click before issuing its revision, even if storage events are delayed. */
export function commitSnapshotConsent(
  previous: UserState, field: keyof SnapshotPermission, value: boolean
): UserState {
  const tightening = field === "privacyMode" ? value : !value;
  let old: StoredUser | null = null;
  try {
    old = parseJsonRecord(localStorage.getItem(KEY) ?? "") as StoredUser | null;
  } catch {
    if (!tightening) return previous;
  }
  if (old?.version === 5 && (old.profileEpoch ?? 0) !== previous.profileEpoch) {
    return old.profileEpoch > previous.profileEpoch ? normalizeUser(old) : previous;
  }
  const current = latestPermissions(previous, old);
  if (current[field] === value) return current;
  // A stale view can still revoke a second switch, but cannot grant access.
  if (!tightening && (current.privacyMode !== previous.privacyMode ||
      (current.privacyRevision ?? 0) !== (previous.privacyRevision ?? 0) ||
      (field !== "privacyMode" && current.privacyMode))) return current;

  const next = {
    ...current,
    [field]: value,
    privacyRevision: Math.max(Date.now(), (current.privacyRevision ?? 0) + 1),
    windowsSnapshot: undefined,
    lastExternalSnapshot: undefined
  };
  try {
    persistState(next, old);
  } catch {
    // If persistence fails, enforce restrictions locally and never activate a new grant.
    if (!tightening) return current;
  }
  return next;
}

export function freshState(): UserState {
  return {
    prefs: defaultPrefs(),
    recent: [],
    history: [],
    explore: 0.18,
    usageSignals: defaultUsageSignals(),
    privacyMode: false,
    dislikedDirections: [],
    scene: "none",
    sceneFromOs: false,
    windowsSignalsInBlend: false,
    assistFeaturePrefs: defaultAssistFeaturePrefs(),
    searchEnginePrefs: defaultSearchEnginePrefs(),
    homeBrowsePrefs: defaultHomeBrowsePrefs(),
    homeBrowseLibrary: defaultHomeBrowseLibrary(),
    homeBrowseRules: defaultHomeBrowseRules(),
    restraintPrefs: defaultRestraintPrefs(),
    onboarding: defaultOnboardingState(),
    moyuPrefs: defaultMoyuPrefs(),
    monthlyReview: defaultMonthlyReviewState(),
    deepFocusPrefs: defaultDeepFocusPrefs(),
    realtimeCrawlerPrefs: defaultRealtimeCrawlerPrefs(),
    webProxyPrefs: defaultWebProxyPrefs(),
    profileEpoch: 0,
    uiLocale: "zh-CN",
    uiLocaleLocked: false,
    version: 5
  };
}

/** 清空画像并落盘；递增 profileEpoch，供主窗/小窗 storage 同步整表替换 */
export function resetUserProfile(): UserState {
  const nu: UserState = {
    ...freshState(),
    profileEpoch: Math.max(Date.now(), loadState().profileEpoch + 1),
    windowsSnapshot: undefined,
    lastExternalSnapshot: undefined
  };
  clearSessionDrafts();
  saveState(nu);
  try {
    localStorage.removeItem(LEGACY_KEY_V2);
    localStorage.removeItem("playmate_user_v1");
  } catch {
    /* ignore */
  }
  try {
    window.dispatchEvent(new CustomEvent("playmate:profile-reset", { detail: nu }));
  } catch {
    /* ignore */
  }
  return nu;
}

/** 根据反馈 + 停留时长更新偏好、探索率与 App 品类画像 */
export function applyFeedback(
  state: UserState,
  moment: Moment,
  reaction: Reaction,
  dwellMs: number
): UserState {
  const prefs = { ...state.prefs };
  let explore = state.explore;

  const tagKeys = Object.keys(moment.tags);
  const scale = (v: number) => v / Math.max(tagKeys.length, 1);

  if (reaction === "love") {
    for (const t of tagKeys) prefs[t] = (prefs[t] ?? 0.5) + scale(moment.tags[t]!) * 0.22;
    explore = Math.min(0.42, explore + 0.02);
  } else if (reaction === "like") {
    for (const t of tagKeys) prefs[t] = (prefs[t] ?? 0.5) + scale(moment.tags[t]!) * 0.12;
  } else if (reaction === "skip") {
    for (const t of tagKeys) prefs[t] = (prefs[t] ?? 0.5) - scale(moment.tags[t]!) * 0.06;
    explore = Math.min(0.45, explore + 0.008);
  } else if (reaction === "hide") {
    for (const t of tagKeys) prefs[t] = (prefs[t] ?? 0.5) - scale(moment.tags[t]!) * 0.14;
    explore = Math.max(0.08, explore + 0.015);
  }

  for (const k of Object.keys(prefs)) {
    prefs[k] = Math.min(1.35, Math.max(0.08, prefs[k]!));
  }

  const usageSignals = mergeUsageSignals(
    state.usageSignals,
    effectiveAppAxes(moment),
    dwellMs,
    reaction
  );

  const dwellClamped = Math.min(600_000, Math.max(0, Math.round(dwellMs)));
  const history = [
    ...state.history,
    {
      id: moment.id,
      at: Date.now(),
      reaction,
      scene: state.scene,
      dwellMs: dwellClamped,
      dominantTagKey: dominantTagKeyFromMoment(moment)
    }
  ].slice(-200);

  const recent = [...state.recent, { id: moment.id, at: Date.now() }].slice(-40);

  return { ...state, prefs, history, recent, explore, usageSignals, version: 5 };
}
