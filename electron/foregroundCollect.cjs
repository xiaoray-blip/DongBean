const { inferSceneFromProcess } = require("./classifyProcess.cjs");
const {
  assistForegroundPriority,
  isBrowserForeground,
  isUsableAssistForegroundSnapshot,
  shouldReplaceAssistExternalSnapshot
} = require("./snapshotPriority.cjs");

const BROWSER_PROC = /^(chrome|msedge|edge|firefox|brave|opera|vivaldi|waterfox|arc)$/i;

function truncStr(s, max) {
  if (typeof s !== "string") return undefined;
  const t = s.trim();
  if (!t) return undefined;
  if (t.length <= max) return t;
  return `${t.slice(0, max)}…`;
}

function normProc(name) {
  return String(name ?? "")
    .toLowerCase()
    .replace(/\.exe$/i, "");
}

/** 从 UIA 读到的地址栏 URL 提取 host，供下游标题启发式使用 */
function hostFromPageUrl(url) {
  if (!url || typeof url !== "string") return undefined;
  let raw = url.trim();
  if (!raw) return undefined;
  if (!/^https?:\/\//i.test(raw)) {
    if (/^[a-z0-9][-a-z0-9.]*\.[a-z]{2,}/i.test(raw)) raw = `https://${raw}`;
    else return undefined;
  }
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".local")) return undefined;
    return host;
  } catch {
    const m = raw.match(/([a-z0-9][-a-z0-9.]*\.(?:com|cn|net|org|io|dev|app|edu|gov|tv|cc|me))/i);
    return m ? m[1].toLowerCase() : undefined;
  }
}

/**
 * 将浏览器地址栏 URL 的 host/path 片段合并进窗口标题，
 * 使现有 browserPageHints / windowTitleParse 无需改动即可识别站点。
 */
function enrichTitleWithPageUrl(title, pageUrl, processName) {
  const host = hostFromPageUrl(pageUrl);
  if (!host) return title;

  const proc = normProc(processName);
  const isBrowser =
    BROWSER_PROC.test(proc) ||
    /\\google\\chrome\\|\\microsoft\\edge\\|\\mozilla firefox\\|\\bravesoftware\\/.test(
      String(processName ?? "").toLowerCase()
    );

  if (!isBrowser && !pageUrl) return title;

  const t = String(title ?? "").trim();
  const tLower = t.toLowerCase();
  if (tLower.includes(host)) return t;

  let pathHint = "";
  try {
    const u = new URL(/^https?:\/\//i.test(pageUrl) ? pageUrl : `https://${pageUrl}`);
    const p = u.pathname.replace(/\/+$/, "");
    if (p && p !== "/" && p.length <= 48) pathHint = p;
  } catch {
    /* ignore */
  }

  const suffix = pathHint ? `${host}${pathHint}` : host;
  if (!t) return suffix;
  return `${t} ${suffix}`.trim();
}

function parseForegroundFromData(data) {
  const fg = typeof data.foregroundProcess === "string" ? data.foregroundProcess : undefined;
  const fgPathRaw = typeof data.foregroundExePath === "string" ? data.foregroundExePath : undefined;
  const fgProductRaw = typeof data.foregroundProductName === "string" ? data.foregroundProductName : undefined;
  const fgTitleRaw = typeof data.foregroundWindowTitle === "string" ? data.foregroundWindowTitle : undefined;
  const pageUrlRaw = typeof data.foregroundPageUrl === "string" ? data.foregroundPageUrl : undefined;

  const foregroundExePath = truncStr(fgPathRaw, 320);
  const foregroundProductName = truncStr(fgProductRaw, 160);
  const pageUrl = truncStr(pageUrlRaw, 512);
  const enrichedTitle = enrichTitleWithPageUrl(fgTitleRaw, pageUrl, fg);
  const foregroundWindowTitle = truncStr(enrichedTitle, 512);

  const inferredScene = inferSceneFromProcess(fg, {
    foregroundExePath,
    foregroundProductName,
    foregroundWindowTitle
  });

  return {
    foregroundProcess: fg || undefined,
    foregroundExePath,
    foregroundProductName,
    foregroundWindowTitle,
    inferredScene
  };
}

function parseStaticFromData(data) {
  const batteryRaw = data.batteryPercent;
  const batteryPercent =
    typeof batteryRaw === "number" && Number.isFinite(batteryRaw) && batteryRaw >= 0 && batteryRaw <= 100
      ? Math.round(batteryRaw)
      : undefined;
  const pls = typeof data.powerLineStatus === "string" ? data.powerLineStatus.trim() : "";
  const powerLineStatus =
    pls === "Online" || pls === "Offline" || pls === "Unknown" ? pls : undefined;
  const upRaw = data.sessionUptimeSeconds;
  const sessionUptimeSeconds =
    typeof upRaw === "number" && Number.isFinite(upRaw) && upRaw >= 0 && upRaw < 1_000_000_000
      ? Math.floor(upRaw)
      : undefined;
  const videoAdapterName = truncStr(typeof data.videoAdapterName === "string" ? data.videoAdapterName : "", 200);
  return {
    osCaption: String(data.osCaption ?? ""),
    osBuild: String(data.osBuild ?? ""),
    cpuModel: String(data.cpuModel ?? ""),
    logicalProcessors: Number(data.logicalProcessors) || 0,
    totalMemoryMb: Number(data.totalMemoryMb) || 0,
    locale: String(data.locale ?? ""),
    sessionUptimeSeconds,
    batteryPercent,
    powerLineStatus,
    videoAdapterName
  };
}

function foregroundFieldsFromSnap(snap) {
  if (!snap) return null;
  return {
    foregroundProcess: snap.foregroundProcess,
    foregroundExePath: snap.foregroundExePath,
    foregroundProductName: snap.foregroundProductName,
    foregroundWindowTitle: snap.foregroundWindowTitle,
    inferredScene: snap.inferredScene
  };
}

function assistSnapshotBroadcastKey(snap) {
  if (!snap) return "";
  return [
    snap.foregroundProcess ?? "",
    snap.foregroundWindowTitle ?? "",
    snap.foregroundExePath ?? ""
  ].join("\0");
}

function mergeSnapshotParts(fg, staticFields) {
  return {
    at: Date.now(),
    ...staticFields,
    ...fg
  };
}

function coalesceForegroundSnapshot(fg, lastExternalSnapshotMemory) {
  const probe = {
    foregroundProcess: fg.foregroundProcess,
    foregroundExePath: fg.foregroundExePath,
    foregroundWindowTitle: fg.foregroundWindowTitle
  };
  const rawUsable = isUsableAssistForegroundSnapshot(probe);
  if (rawUsable) return fg;
  const carry = lastExternalSnapshotMemory;
  if (carry && isUsableAssistForegroundSnapshot(carry)) {
    return { ...fg, ...foregroundFieldsFromSnap(carry) };
  }
  return {
    ...fg,
    foregroundProcess: undefined,
    foregroundExePath: undefined,
    foregroundProductName: undefined,
    foregroundWindowTitle: undefined,
    inferredScene: "none"
  };
}

function enrichSnapWithStoredForeground(snap, lastExternalSnapshotMemory) {
  if (!snap) return snap;
  const probe = {
    foregroundProcess: snap.foregroundProcess,
    foregroundExePath: snap.foregroundExePath,
    foregroundWindowTitle: snap.foregroundWindowTitle
  };
  if (!isUsableAssistForegroundSnapshot(probe)) {
    if (lastExternalSnapshotMemory && isUsableAssistForegroundSnapshot(lastExternalSnapshotMemory)) {
      return { ...snap, ...foregroundFieldsFromSnap(lastExternalSnapshotMemory) };
    }
    return snap;
  }
  const mem = lastExternalSnapshotMemory;
  if (mem && isUsableAssistForegroundSnapshot(mem)) {
    const titleIn = String(snap.foregroundWindowTitle ?? "").trim();
    const titleMem = String(mem.foregroundWindowTitle ?? "").trim();
    const procIn = normProc(snap.foregroundProcess);
    const procMem = normProc(mem.foregroundProcess);
    const sameApp = procIn && procMem && procIn === procMem;
    if (sameApp && titleMem && (!titleIn || titleMem.length > titleIn.length)) {
      return { ...snap, ...foregroundFieldsFromSnap(mem), at: snap.at };
    }
    if (!titleIn && titleMem) {
      const incRank = assistForegroundPriority(probe);
      const memRank = assistForegroundPriority(mem);
      if (memRank >= incRank) {
        return { ...snap, ...foregroundFieldsFromSnap(mem), at: snap.at };
      }
    }
  }
  return snap;
}

function pickRicherForeground(incoming, previous) {
  if (!incoming) return previous;
  if (!previous) return incoming;
  if (!isUsableAssistForegroundSnapshot(incoming)) return previous;
  if (!isUsableAssistForegroundSnapshot(previous)) return incoming;

  const inRank = assistForegroundPriority(incoming);
  const prevRank = assistForegroundPriority(previous);
  if (inRank > prevRank) return incoming;
  if (inRank < prevRank) return previous;

  const inTitle = String(incoming.foregroundWindowTitle ?? "").trim();
  const prevTitle = String(previous.foregroundWindowTitle ?? "").trim();
  const inProc = normProc(incoming.foregroundProcess);
  const prevProc = normProc(previous.foregroundProcess);

  if (inProc === prevProc && inTitle.length > prevTitle.length) return incoming;
  if (inProc === prevProc && prevTitle.length > inTitle.length) return previous;
  if (incoming.at >= previous.at) return incoming;
  return previous;
}

/** 主界面内嵌 webview 浏览：合成浏览器前台字段，供现有推荐链识别站点 */
function buildSyntheticBrowserForeground(pageUrl, pageTitle) {
  const title = enrichTitleWithPageUrl(pageTitle || "", pageUrl, "chrome");
  const inferredScene = inferSceneFromProcess("chrome", {
    foregroundWindowTitle: title
  });
  return {
    foregroundProcess: "chrome",
    foregroundProductName: "Embedded Browser",
    foregroundWindowTitle: title,
    inferredScene
  };
}

function rememberExternalSnapshot(snap, lastExternalSnapshotMemory) {
  if (!isUsableAssistForegroundSnapshot(snap)) return lastExternalSnapshotMemory;
  if (shouldReplaceAssistExternalSnapshot(snap, lastExternalSnapshotMemory)) {
    return snap;
  }
  return pickRicherForeground(snap, lastExternalSnapshotMemory) ?? lastExternalSnapshotMemory;
}

module.exports = {
  assistSnapshotBroadcastKey,
  coalesceForegroundSnapshot,
  enrichSnapWithStoredForeground,
  enrichTitleWithPageUrl,
  foregroundFieldsFromSnap,
  hostFromPageUrl,
  mergeSnapshotParts,
  parseForegroundFromData,
  parseStaticFromData,
  pickRicherForeground,
  rememberExternalSnapshot,
  buildSyntheticBrowserForeground,
  isBrowserForeground
};
