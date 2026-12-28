"use strict";
const fs = require("node:fs");
const { execFileSync, spawn } = require("child_process");
const {
  assistForegroundPriority,
  isPlaymateSelfForeground,
  isUsableAssistForegroundSnapshot
} = require("./snapshotPriority.cjs");
const fgCollect = require("./foregroundCollect.cjs");

// All snapshot state belongs to one trusted surface. Invalidate outstanding reads on every boundary.
function installForeground({register, windowRef, trusted, BrowserWindow, dialog, canCapture: allowed, canBrowse, background, scriptPath}) {
  let resumeCapture = false;
  let lifetime = new AbortController();
  /** @type {Record<string, unknown> | null} */
  let cachedStaticFields = null;
  /** @type {Promise<Record<string, unknown> | null> | null} */
  let collectInFlight = null;

  /** @type {Record<string, unknown> | null} */
  let lastExternalSnapshotMemory = null;
  /** @type {{ url: string; title?: string; at: number } | null} */
  let lastEmbeddedBrowseContext = null;
  const EMBED_BROWSE_TTL_MS = 12 * 60 * 1000;
  /** @type {import('child_process').ChildProcess | null} */
  let fgWorker = null;
  /** @type {string} */
  let fgWorkerBuf = "";
  /** @type {Array<(data: Record<string, unknown> | null) => void>} */
  let fgWorkerWaiters = [];
  /** @type {Promise<Record<string, unknown> | null> | null} */
  let burstInFlight = null;
  const MEMORY_POLL_MS = 700;
  /** @type {ReturnType<typeof setInterval> | null} */
  let memoryPollTimer = null;
  let lastMemoryBroadcastKey = "";
  /** @type {ReturnType<typeof setTimeout> | null} */
  let fgEventDebounce = null;
  let foregroundCollectStarted = false;
  // A machine opt-in alone never starts collection. The trusted surface
  // must explicitly start a new lease after revocation or a reload.
  const canCapture = () => foregroundCollectStarted && allowed() && !!trusted();

  function buildAssistSnapFromEmbeddedBrowse() {
    const ctx = lastEmbeddedBrowseContext;
    if (!ctx?.url || !cachedStaticFields) return null;
    if (Date.now() - ctx.at > EMBED_BROWSE_TTL_MS) return null;
    const fg = fgCollect.buildSyntheticBrowserForeground(ctx.url, ctx.title ?? "");
    return fgCollect.mergeSnapshotParts({ ...fg, at: ctx.at }, cachedStaticFields);
  }

  function buildAssistSnapFromMemory() {
    const mem = lastExternalSnapshotMemory;
    if (!mem || !cachedStaticFields) return null;
    const probe = {
      foregroundProcess: mem.foregroundProcess,
      foregroundExePath: mem.foregroundExePath,
      foregroundWindowTitle: mem.foregroundWindowTitle
    };
    if (!isUsableAssistForegroundSnapshot(probe)) return null;
    return fgCollect.mergeSnapshotParts(
      { ...fgCollect.foregroundFieldsFromSnap(mem), at: Date.now() },
      cachedStaticFields
    );
  }

  function broadcastMemoryAssistSnapshotIfReady() {
    const snap = buildAssistSnapFromMemory();
    if (!snap) return null;
    const key = fgCollect.assistSnapshotBroadcastKey(snap);
    if (key === lastMemoryBroadcastKey) return snap;
    lastMemoryBroadcastKey = key;
    broadcastAssistSnapshot(snap);
    return snap;
  }

  async function applyForegroundPayload(data) {
    if (!canCapture()) return;
    if (!data || data.error) {
      return broadcastEmbeddedOrMemoryAssistSnapshot();
    }
    const fg = fgCollect.coalesceForegroundSnapshot(
      fgCollect.parseForegroundFromData(data),
      lastExternalSnapshotMemory
    );
    const probe = {
      foregroundProcess: fg.foregroundProcess,
      foregroundExePath: fg.foregroundExePath,
      foregroundWindowTitle: fg.foregroundWindowTitle
    };
    if (isUsableAssistForegroundSnapshot(probe)) {
      const snap = cachedStaticFields
        ? fgCollect.mergeSnapshotParts(fg, cachedStaticFields)
        : { at: Date.now(), ...fg };
      lastExternalSnapshotMemory = fgCollect.rememberExternalSnapshot(snap, lastExternalSnapshotMemory);
      const key = fgCollect.assistSnapshotBroadcastKey(snap);
      if (cachedStaticFields && key && key !== lastMemoryBroadcastKey) {
        lastMemoryBroadcastKey = key;
        broadcastAssistSnapshot(snap);
      }
      return snap;
    }
    return broadcastEmbeddedOrMemoryAssistSnapshot();
  }

  function broadcastEmbeddedOrMemoryAssistSnapshot() {
    const embed = buildAssistSnapFromEmbeddedBrowse();
    if (embed) {
      lastExternalSnapshotMemory = fgCollect.rememberExternalSnapshot(embed, lastExternalSnapshotMemory);
      const key = fgCollect.assistSnapshotBroadcastKey(embed);
      if (key !== lastMemoryBroadcastKey) {
        lastMemoryBroadcastKey = key;
        broadcastAssistSnapshot(embed);
      }
      return embed;
    }
    return broadcastMemoryAssistSnapshotIfReady();
  }

  function reportEmbeddedBrowseContext(payload) {
    const url = typeof payload?.url === "string" ? payload.url.trim() : "";
    if (!url || url.length > 8192 || !/^https?:\/\//i.test(url)) return false;
    try { const address = new URL(url); if (address.username || address.password) return false; } catch { return false; }
    const title = typeof payload?.title === "string" ? payload.title.trim().slice(0, 1024) : "";
    lastEmbeddedBrowseContext = { url, title, at: Date.now() };
    // 不在 webview 加载时立刻广播，避免主页面约 1s 时整窗白屏；情境由 enrich / 轮询合并
    return true;
  }

  async function pollForegroundMemory() {
    if (burstInFlight || !canCapture()) return;
    const signal=lifetime.signal;
    try {
      ensureForegroundWorker();
      const data = await collectForegroundViaWorker(1800);
      if (!signal.aborted) await applyForegroundPayload(data);
    } catch {
      /* ignore */
    }
  }

  function startForegroundMemoryPoll() {
    if (memoryPollTimer) return;
    void pollForegroundMemory();
    memoryPollTimer = setInterval(() => void pollForegroundMemory(), MEMORY_POLL_MS);
  }

  /** 仅在小窗/通用页需要时启动，主页面首屏不采前台，避免白屏 */
  function ensureForegroundCollectStarted() {
    if (!allowed() || !trusted() || foregroundCollectStarted) return;
    foregroundCollectStarted = true;
    const signal=lifetime.signal;
    ensureForegroundWorker();
    startForegroundMemoryPoll();
    void collectWindowsSnapshotAsync("full").then((startupSnap) => {
      if (signal.aborted || !canCapture() || !startupSnap) return;
      const probe = {
        foregroundProcess: startupSnap.foregroundProcess,
        foregroundExePath: startupSnap.foregroundExePath,
        foregroundWindowTitle: startupSnap.foregroundWindowTitle
      };
      if (isUsableAssistForegroundSnapshot(probe)) {
        lastExternalSnapshotMemory = fgCollect.rememberExternalSnapshot(
          startupSnap,
          lastExternalSnapshotMemory
        );
      }
    });
  }

  function ensureForegroundWorker() {
    if (!canCapture()) return;
    if (fgWorker && !fgWorker.killed) return;
    const workerScript = scriptPath("foreground-worker.ps1");
    if (!fs.existsSync(workerScript)) {
      console.error("[foreground] worker_missing");
      return;
    }
    const workerPath = workerScript.replace(/'/g, "''");
    fgWorker = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-Sta",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & '${workerPath}'`
      ],
      { stdio: ["pipe", "pipe", "ignore"], windowsHide: true }
    );
    fgWorkerBuf = "";
    const worker=fgWorker;
    worker.stdin.on("error", () => { if (worker === fgWorker) worker.kill(); });
    fgWorker.stdout.on("data", (chunk) => {
      if (worker!==fgWorker || !canCapture()) return;
      fgWorkerBuf += String(chunk);
      let idx;
      while ((idx = fgWorkerBuf.indexOf("\n")) >= 0) {
        const line = fgWorkerBuf.slice(0, idx).trim();
        fgWorkerBuf = fgWorkerBuf.slice(idx + 1);
        if (!line) continue;
        let data = null;
        try {
          data = JSON.parse(line.replace(/^\uFEFF/, ""));
        } catch {
          data = null;
        }
        dispatchWorkerLine(data);
      }
    });
    fgWorker.on("error", () => {
      if (worker!==fgWorker) return;
      console.error("[foreground] worker_failed");
      fgWorker = null;
      while (fgWorkerWaiters.length) fgWorkerWaiters.shift()(null);
    });
    fgWorker.on("exit", () => {
      if (worker!==fgWorker) return;
      fgWorker = null;
      while (fgWorkerWaiters.length) fgWorkerWaiters.shift()(null);
    });
  }

  function scheduleForegroundChangeCapture() {
    if (fgEventDebounce) clearTimeout(fgEventDebounce);
    fgEventDebounce = setTimeout(() => {
      fgEventDebounce = null;
      void (async () => {
        if (burstInFlight || !canCapture()) return;
        const signal=lifetime.signal;
        const data = await collectForegroundViaWorker(2200, "event");
        if (!signal.aborted) await applyForegroundPayload(data);
      })();
    }, 120);
  }

  function dispatchWorkerLine(data) {
    if (data?.type === "ready") return;
    if (data?.type === "event" && !data.foregroundProcess && !data.foregroundWindowTitle) {
      scheduleForegroundChangeCapture();
      return;
    }
    const payload =
      data?.type === "poll" || data?.type === "event"
        ? (({ type, ...rest }) => rest)(data)
        : data;
    const waiter = fgWorkerWaiters.shift();
    if (waiter) waiter(payload);
  }

  function isPlaymateAppWindow(win) {
    if (!win || win.isDestroyed()) return false;
    try {
      const url = win.webContents.getURL();
      return (
        /playmate|DongBean|咚豆/i.test(url) ||
        url.startsWith("file://")
      );
    } catch {
      return false;
    }
  }

  function collectForegroundViaWorker(timeoutMs = 2500, command = "poll") {
    return new Promise((resolve) => {
      ensureForegroundWorker();
      if (!fgWorker || !fgWorker.stdin) {
        resolve(null);
        return;
      }
      const timer = setTimeout(() => done(null), timeoutMs);
      const done = (data) => {
        const i = fgWorkerWaiters.indexOf(done);
        if (i >= 0) fgWorkerWaiters.splice(i, 1);
        clearTimeout(timer);
        resolve(data);
      };
      fgWorkerWaiters.push(done);
      try {
        fgWorker.stdin.write(`${command}\n`);
      } catch {
        done(null);
      }
    });
  }

  function stopForegroundWorker() {
    lifetime.abort();
    lifetime = new AbortController();
    burstInFlight = collectInFlight = null;
    clearInterval(memoryPollTimer);
    clearTimeout(fgEventDebounce);
    memoryPollTimer = fgEventDebounce = null;
    foregroundCollectStarted = false;
    lastEmbeddedBrowseContext = lastExternalSnapshotMemory = cachedStaticFields = null;
    lastMemoryBroadcastKey = "";
    while (fgWorkerWaiters.length) fgWorkerWaiters.shift()(null);
    fgWorkerBuf="";
    if (!fgWorker || !fgWorker.stdin) return;
    try {
      fgWorker.stdin.end("exit\n");
      fgWorker.kill();
    } catch {
      /* ignore */
    }
    fgWorker = null;
  }

  function enrichSnapWithStoredForeground(snap) {
    const embed = buildAssistSnapFromEmbeddedBrowse();
    const enriched = fgCollect.enrichSnapWithStoredForeground(snap, lastExternalSnapshotMemory);
    const probe = {
      foregroundProcess: enriched.foregroundProcess,
      foregroundExePath: enriched.foregroundExePath,
      foregroundWindowTitle: enriched.foregroundWindowTitle
    };
    if (isUsableAssistForegroundSnapshot(probe)) {
      if (embed && isPlaymateSelfForeground(probe)) {
        const embedRank = assistForegroundPriority(embed);
        const curRank = assistForegroundPriority(probe);
        if (embedRank >= curRank) return embed;
      }
      return enriched;
    }
    if (embed) return embed;
    return enriched;
  }

  function broadcastAssistSnapshot(merged) {
    const win = trusted();
    if (!win || !canCapture() || !merged) return;
    let snap = enrichSnapWithStoredForeground(merged);
    if (!isUsableAssistForegroundSnapshot(snap)) {
      snap = buildAssistSnapFromEmbeddedBrowse() ?? buildAssistSnapFromMemory();
      if (!snap) return;
    }
    lastExternalSnapshotMemory = fgCollect.rememberExternalSnapshot(snap, lastExternalSnapshotMemory);
    lastMemoryBroadcastKey = fgCollect.assistSnapshotBroadcastKey(snap);
    win.webContents.send("playmate:assist-snapshot", {
      windowsSnapshot: snap, lastExternalSnapshot: lastExternalSnapshotMemory ?? undefined
    });
  }

  function runPsScript(scriptPath, timeoutMs) {
    if (!fs.existsSync(scriptPath)) {
      console.error("[foreground] collector_missing");
      return null;
    }
    const psPath = scriptPath.replace(/'/g, "''");
    const out = execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); & '${psPath}'`
      ],
      { encoding: "utf8", timeout: timeoutMs, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] }
    );
    return JSON.parse(out.replace(/^\uFEFF/, "").trim());
  }

  async function burstCaptureBestForeground() {
    if (burstInFlight) return burstInFlight;

    const signal=lifetime.signal;
    const burst = burstInFlight = (async () => {
      ensureForegroundWorker();
      const hiddenWindows = [];
      for (const w of BrowserWindow.getAllWindows()) {
        if (!w.isDestroyed() && w.isVisible() && isPlaymateAppWindow(w)) {
          // 主界面开着 webview 时勿 hide，否则易整窗白屏
          if (w === windowRef()) continue;
          hiddenWindows.push(w);
          w.hide();
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 80));

      let bestFg = null;
      let bestRank = -1;
      try {
        for (let attempt = 0; attempt < 3; attempt++) {
          if (attempt > 0) {
            await new Promise((resolve) => setTimeout(resolve, 60));
          }
          if (signal.aborted || !canCapture()) return null;
          const data = await collectForegroundViaWorker();
          if (signal.aborted || !canCapture()) return null;
          if (!data || data.error) continue;
          const raw = fgCollect.parseForegroundFromData(data);
          const probe = {
            foregroundProcess: raw.foregroundProcess,
            foregroundExePath: raw.foregroundExePath,
            foregroundWindowTitle: raw.foregroundWindowTitle
          };
          const usable = isUsableAssistForegroundSnapshot(probe);
          const rank = assistForegroundPriority(probe);
          if (!usable || rank <= bestRank) continue;
          bestFg = raw;
          bestRank = rank;
        }
        if (!bestFg || bestRank <= 2 || !cachedStaticFields) {
          const embed = buildAssistSnapFromEmbeddedBrowse();
          if (embed) {
            broadcastAssistSnapshot(embed);
            return embed;
          }
          const mem = lastExternalSnapshotMemory;
          if (
            mem &&
            isUsableAssistForegroundSnapshot(mem) &&
            assistForegroundPriority(mem) > 2 &&
            cachedStaticFields
          ) {
            const snap = fgCollect.mergeSnapshotParts(
              { ...fgCollect.foregroundFieldsFromSnap(mem), at: Date.now() },
              cachedStaticFields
            );
            broadcastAssistSnapshot(snap);
            return snap;
          }
          return null;
        }
        const coalesced = fgCollect.coalesceForegroundSnapshot(bestFg, lastExternalSnapshotMemory);
        const snap = fgCollect.mergeSnapshotParts(coalesced, cachedStaticFields);
        broadcastAssistSnapshot(snap);
        return snap;
      } finally {
        for (const w of hiddenWindows) {
          if (!w.isDestroyed()) w.show();
        }
      }
    })();

    try {
      return await burst;
    } finally {
      if (burstInFlight === burst) burstInFlight = null;
    }
  }

  async function collectForegroundSnapshot() {
    try {
      const signal=lifetime.signal;
      const data = await collectForegroundViaWorker();
      if (signal.aborted || !canCapture()) return null;
      const viaWorker = Boolean(data && !data.error);
      if (!viaWorker) {
        const fallback = runPsScript(scriptPath("collect-foreground.ps1"), 5000);
        if (!fallback) return null;
        return fgCollect.coalesceForegroundSnapshot(
          fgCollect.parseForegroundFromData(fallback),
          lastExternalSnapshotMemory
        );
      }
      const raw = fgCollect.parseForegroundFromData(data);
      return fgCollect.coalesceForegroundSnapshot(raw, lastExternalSnapshotMemory);
    } catch {
      console.error("[foreground] foreground_failed");
      return null;
    }
  }

  function collectFullSnapshot(remember = true) {
    try {
      const data = runPsScript(scriptPath("collect-snapshot.ps1"), 28000);
      if (!data) return null;
      const fg = fgCollect.coalesceForegroundSnapshot(
        fgCollect.parseForegroundFromData(data),
        lastExternalSnapshotMemory
      );
      const staticFields = fgCollect.parseStaticFromData(data);
      if (remember) cachedStaticFields = staticFields;
      return fgCollect.mergeSnapshotParts(fg, staticFields);
    } catch {
      console.error("[foreground] snapshot_failed");
      return null;
    }
  }

  /** @param {"fast" | "full"} [mode] */
  async function collectWindowsSnapshotAsync(mode = "fast") {
    if (collectInFlight) return collectInFlight;

    const pending = collectInFlight = (async () => {
      try {
        if (mode === "full" || !cachedStaticFields) {
          return collectFullSnapshot();
        }
        const fg = await collectForegroundSnapshot();
        if (!fg) return null;
        return fgCollect.mergeSnapshotParts(fg, cachedStaticFields);
      } catch {
        console.error("[foreground] snapshot_failed");
        return null;
      }
    })();
    // A synchronous full snapshot also has to release its promise. Otherwise a
    // later request can receive cached data from before a privacy transition.
    try { return await pending; } finally { if (collectInFlight === pending) collectInFlight = null; }
  }


  register("playmate:start-foreground-collect", () => {
    ensureForegroundCollectStarted();
    return canCapture();
  });
  register("playmate:clear-assist-memory", () => {
    stop();
    return true;
  });
  register("playmate:report-embed-browse", (_event, payload) => {
    if (!canCapture() || !canBrowse()) return false;
    return reportEmbeddedBrowseContext(payload);
  });
  register("playmate:burst-foreground-capture", async () => {
    if (!canCapture()) return null;
    return burstCaptureBestForeground();
  });
  register("playmate:get-windows-snapshot", async (_event, payload) => {
    const mode = payload?.mode === "full" ? "full" : "fast";
    if (background.blocked || trusted()?.webContents !== _event.sender) return null;
    const revision=background.revision;
    const signal=lifetime.signal;
    if (!canCapture()) {
      if (mode !== "full") return null;
      const { response } = await dialog.showMessageBox(windowRef(), {
        type: "question", buttons: ["取消", "允许一次"], defaultId: 0, cancelId: 0,
        message: "允许读取一次前台窗口和设备信息？",
        detail: "同意后请在 3 秒内切换至目标窗口。会读取窗口标题、程序路径、可见网页地址及系统硬件信息，供本机推荐使用。不会开启持续采集。"
      });
      if (response !== 1 || signal.aborted || revision !== background.revision) return null;
      await new Promise(resolve => setTimeout(resolve, 3000));
      if (signal.aborted || revision!==background.revision || background.blocked || trusted()?.webContents !== _event.sender) return null;
      return collectFullSnapshot(false);
    }
    const snap = await collectWindowsSnapshotAsync(mode);
    if (signal.aborted || revision!==background.revision || !snap || !canCapture()) return null;
    return enrichSnapWithStoredForeground(snap);
  });
  register("playmate:get-assist-snapshot-cache", () => {
    if (!canCapture()) return null;
    const snap = buildAssistSnapFromMemory();
    if (!snap) return null;
    const enriched = enrichSnapWithStoredForeground(snap);
    return {
      windowsSnapshot: enriched,
      lastExternalSnapshot: lastExternalSnapshotMemory ?? undefined
    };
  });

  function boundary(state) {
    if (state.blocked) {
      resumeCapture = !state.privateMode && !state.stopped && (resumeCapture || foregroundCollectStarted);
      stopForegroundWorker();
    } else if (resumeCapture) {
      resumeCapture = false;
      if (trusted()) ensureForegroundCollectStarted();
    }
  }
  function stop() { resumeCapture = false; stopForegroundWorker(); }
  return {boundary, stop, clearEmbedded() { lastEmbeddedBrowseContext = null; }};
}
module.exports = { installForeground };
