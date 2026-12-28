"use strict";
const { HOME_WEBVIEW_PARTITION, attachGuestPermissionPolicy, cleanDesktopChromeUserAgent, browseAddress,
  installHomeWebviewSessionPolicy, registerHomePreconnect, guardBrowseGuest, bindAppGuest, prepareGuest, bindLocalDownloads } = require("./homeSession.cjs");

function installBrowsing({register, trusted, entry, session, webContents, homeGuests, quitting,
  canBrowse, canPrefetch, background, applyHomeWebProxy, updateCrawlGate, emergencyKey, clearEmbedded, resources}) {
  function attachGuestWebviewPolicy(guestContents) {
    const appView = bindAppGuest(guestContents);
    if (!appView) {
      if (guestContents.session !== session.fromPartition(HOME_WEBVIEW_PARTITION)) {
        guestContents.close();
        return;
      }
      guardBrowseGuest(guestContents);
      homeGuests.add(guestContents);
      if (homeGuests.size === 1) updateCrawlGate();
      guestContents.once("destroyed", () => {
        homeGuests.delete(guestContents);
        if (!homeGuests.size) {
          updateCrawlGate();
          clearEmbedded();
          if (!quitting()) void session.fromPartition(HOME_WEBVIEW_PARTITION).closeAllConnections().catch(() => {});
        }
      });
    }

    resources?.track(guestContents);

    // 默认允许后台节流；当前活跃前台槽位会由 playmate:set-webview-priority 实时解除节流，
    // 避免所有后台槽位同时全速占用 CPU/GPU 拖慢当前网页的加载与操作！
    try {
      if (typeof guestContents.setUserAgent === "function" && typeof guestContents.getUserAgent === "function") {
        guestContents.setUserAgent(cleanDesktopChromeUserAgent(guestContents.getUserAgent()));
      }
    } catch {
      /* ignore */
    }

    // 原生内核层拦截 HTTP 4xx/5xx（Chromium 对 404/403/502 不会触发 did-fail-load，必须从 did-navigate 捕获真实状态码）
    if (!appView) guestContents.on("did-navigate", (_event, url, httpResponseCode) => {
      const mainWindow = trusted();
      if (!mainWindow || guestContents.hostWebContents !== mainWindow.webContents) return;
      if (typeof httpResponseCode === "number" && httpResponseCode >= 400) {
        mainWindow.webContents.send("playmate:guest-http-error", {
          webContentsId: guestContents.id,
          url: String(url || ""),
          statusCode: httpResponseCode
        });
      }
    });

    // 原生内核层拦截全局快捷键：即便焦点在网页或输入框内，Ctrl+K / Ctrl+/ / Alt+↓↑ 依然 100% 稳定生效
    guestContents.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown") return;
      const mainWindow = trusted();
      if (!mainWindow || guestContents.hostWebContents !== mainWindow.webContents) return;
      const key = String(input.key || "");
      const lower = key.toLowerCase();
      if ((input.control || input.meta) && !input.alt && !input.shift && !input.isComposing &&
         (lower==="j" || (appView&&lower==="k"))) {
        event.preventDefault();
        if (!input.isAutoRepeat)
          mainWindow.webContents.send("dongbean:help-key");
        return;
      }
      if ((input.control || input.meta) && !input.alt && lower === "k") {
        event.preventDefault();
        if (!input.isAutoRepeat) mainWindow.webContents.send("playmate:guest-shortcut", { type: "assistant" });
        return;
      }
      if (!appView && (input.control || input.meta) && !input.alt && key === "/") {
        event.preventDefault();
        mainWindow.webContents.send("playmate:guest-shortcut", { type: "search" });
        return;
      }
      if (input.alt && !input.control && !input.meta && key === "ArrowDown") {
        event.preventDefault();
        mainWindow.webContents.send("playmate:guest-shortcut", { type: "nav", dir: "next" });
        return;
      }
      if (input.alt && !input.control && !input.meta && key === "ArrowUp") {
        event.preventDefault();
        mainWindow.webContents.send("playmate:guest-shortcut", { type: "nav", dir: "prev" });
        return;
      }
      if (!appView && input.alt && !input.control && !input.meta && (key === " " || lower === "spacebar" || input.code === "Space")) {
        event.preventDefault();
        mainWindow.webContents.send("playmate:guest-shortcut", { type: "toggle-wheel-mode" });
      }
    });
  }

  function openInside(raw) {
    const mainWindow = trusted();
    if (!mainWindow || !browseAddress(raw) || new URL(raw).protocol !== "https:") return false;
    try {
      mainWindow.webContents.send("dongbean:inside-link",new URL(raw).href);
      return true;
    } catch { return false; }
  }

  function attachWebGuards(win) {
    bindLocalDownloads(win);
    win.webContents.on("before-input-event",emergencyKey);
    win.webContents.on("will-attach-webview", prepareGuest);

    win.webContents.on("did-attach-webview", (_event, guestContents) => {
      guestContents.on("before-input-event",emergencyKey);
      attachGuestWebviewPolicy(guestContents);
    });

    const guard = (event, url) => {
      if (event.isMainFrame !== false && (!entry() || (event.url || url) !== entry())) event.preventDefault();
    };
    win.webContents.on("will-navigate", guard);
    win.webContents.on("will-redirect", guard);

    win.webContents.setWindowOpenHandler(({ url }) => {
      openInside(url);
      return { action: "deny" };
    });
  }


  attachGuestPermissionPolicy(session.defaultSession);
  installHomeWebviewSessionPolicy(canBrowse);
  register("playmate:open-external", (_event, payload) => {
    const url = typeof payload === "string" ? payload : payload?.url;
    return openInside(url);
  });
  /** 预连接即将滑到的站点（DNS + TCP + TLS 预热），降低滑动打开延迟 */
  require("./browsePreload.cjs").registerBrowsePreload(register, canPrefetch, () => background.signal);
  registerHomePreconnect(register, canPrefetch);
  register("playmate:set-web-proxy", async (_event, payload) => {
    return applyHomeWebProxy(payload);
  });
  register("playmate:forward-webview-click", (_event, payload) => {
    try {
      const id = Number(payload?.webContentsId);
      if (!Number.isSafeInteger(id) || id <= 0 || !Number.isFinite(payload?.x) || !Number.isFinite(payload?.y)) return false;
      const wc = webContents.fromId(id);
      if (!wc || wc.isDestroyed() || wc.getType() !== "webview" || wc.hostWebContents !== _event.sender ||
          !homeGuests.has(wc)) return false;
      const x = Math.max(0, Math.round(Number(payload?.x) || 0));
      const y = Math.max(0, Math.round(Number(payload?.y) || 0));
      const button =
        payload?.button === "right" ? "right" : payload?.button === "middle" ? "middle" : "left";
      wc.focus();
      wc.sendInputEvent({ type: "mouseMove", x, y });
      wc.sendInputEvent({ type: "mouseDown", x, y, button, clickCount: 1 });
      wc.sendInputEvent({ type: "mouseUp", x, y, button, clickCount: 1 });
      return true;
    } catch {
      return false;
    }
  });
  return { bind: attachWebGuards };
}
module.exports = { installBrowsing };
