import { isIdeHostProcess, parseBrowserPageHints, type BrowserPageHints } from "./browserPageHints";
import {
  detectDesktopFeature,
  normalizeDesktopFeature,
  type DesktopFeatureContext
} from "./desktopAppFeature";
import { repairWindowTitleText } from "./windowTitleParse";
import type { SceneHint, UserState, WindowsSnapshot } from "./store";
import { profileAllowsExternalSnapshot } from "./snapshotPermission";

/** 右下角与推荐共用的外链展示：强调「扩展当前前台应用能力」 */
export type CornerAssistLink = {
  href: string;
  title: string;
  blurb: string;
};

/** 由本机快照 + 用户选手动情境拼出「当前应用可扩展点」匹配上下文（不落云） */
export type AssistContext = {
  /** 是否有可信的前台/路径信息（隐私模式或尚未采集时为 false） */
  hasForegroundSignals: boolean;
  /** 综合情境：优先用户手选，其次推断 */
  scene: SceneHint;
  inferredScene: SceneHint;
  process: string;
  exePath: string;
  product: string;
  windowTitle: string;
  pageHints: BrowserPageHints;
  /** 桌面软件内具体功能（非浏览器前台时） */
  desktopFeature: DesktopFeatureContext | null;
};

function normProc(s?: string): string {
  return (s ?? "").toLowerCase().replace(/\.exe$/i, "");
}

function normPath(s?: string): string {
  return (s ?? "").toLowerCase();
}

function buildAssistContextCore(
  snap: WindowsSnapshot | undefined,
  userScene: SceneHint,
  privacyMode: boolean
): AssistContext {
  const inferred = snap?.inferredScene ?? "none";
  const scene =
    userScene !== "none" ? userScene : inferred !== "none" ? inferred : "none";
  if (privacyMode) {
    return {
      hasForegroundSignals: false,
      scene,
      inferredScene: inferred,
      process: "",
      exePath: "",
      product: "",
      windowTitle: "",
      pageHints: parseBrowserPageHints("", ""),
      desktopFeature: null
    };
  }
  const process = normProc(snap?.foregroundProcess);
  const exePath = normPath(snap?.foregroundExePath);
  const product = (snap?.foregroundProductName ?? "").toLowerCase();
  const windowTitle = repairWindowTitleText(snap?.foregroundWindowTitle ?? "");
  const pageHints = parseBrowserPageHints(process, windowTitle);
  /** 编辑器内嵌的浏览器标签仍归入桌面功能推荐。 */
  const desktopFeature = normalizeDesktopFeature(
    !pageHints.isBrowser || isIdeHostProcess(process)
      ? detectDesktopFeature(process, exePath, product, windowTitle)
      : null
  );
  const hasForegroundSignals = Boolean(
    snap &&
      (process.length > 0 ||
        exePath.length > 0 ||
        product.length > 0 ||
        windowTitle.length > 0)
  );
  return {
    hasForegroundSignals,
    scene,
    inferredScene: inferred,
    process,
    exePath,
    product,
    windowTitle,
    pageHints,
    desktopFeature
  };
}

/** 从完整用户态构建（用于中间推荐加权） */
export function buildAssistContext(state: UserState): AssistContext {
  const allowed = profileAllowsExternalSnapshot(state);
  return buildAssistContextCore(allowed ? state.windowsSnapshot : undefined, state.scene, !allowed);
}

/** 右下角弹层：已知快照且推断非平常时用 */
export function buildAssistContextFromSnapScene(
  snap: WindowsSnapshot,
  userScene: SceneHint
): AssistContext {
  return buildAssistContextCore(snap, userScene, false);
}
