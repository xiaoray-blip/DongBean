const { session, ipcMain, dialog, BrowserWindow } = require("electron");
const HOME_WEBVIEW_PARTITION = "persist:playmate-home";
const appSessions = new WeakMap();
const navigating = new WeakMap();
const privatePartition = /^dongbean-apps-[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const isAppPartition = id => id === "persist:dongbean-apps" || privatePartition.test(id);

// Only the exact shell document may use privileged IPC. Check the live frame
// on every call, including after a reload, a redirect or window replacement.
function createMainRegistrar(getWindow, getEntry) {
  return (channel, handler) => ipcMain.handle(channel, (event, ...args) => {
    try {
      const win = getWindow();
      const entry = getEntry();
      if (!entry || !win || win.isDestroyed() || event.sender !== win.webContents ||
          event.sender.isDestroyed() || !event.senderFrame || event.senderFrame !== event.sender.mainFrame ||
          event.senderFrame.url !== entry || event.sender.getURL() !== entry) return null;
    } catch { return null; }
    return handler(event, ...args);
  });
}

function browseAddress(raw) {
  if (typeof raw !== "string" || raw.length > 16384) return false;
  try {
    const u = new URL(raw);
    if (u.protocol === "http:") u.protocol = "https:";
    return appAddress(u.href)?.local === false;
  } catch { return false; }
}

function guardBrowseGuest(guest) {
  const guard = (event, url) => {
    const target = event.url || url;
    if (target === "about:blank" || (event.isMainFrame === false && target === "about:srcdoc")) return;
    if (!browseAddress(target)) event.preventDefault();
  };
  guest.on("will-frame-navigate", guard);
  guest.on("will-navigate", guard);
  guest.on("will-redirect", guard);
  guest.setWindowOpenHandler(({ url, postBody }) => {
    if (!postBody && !guest.isDestroyed() && browseAddress(url)) {
      void guest.loadURL(url).catch(() => {});
    }
    return { action: "deny" };
  });
}

// Remote apps get HTTPS only. A local development app can use its own HTTP origin,
// but an Internet document cannot redirect, open a tab or fetch into loopback.
function appAddress(raw, socket = false) {
  try {
    const u = new URL(raw);
    if (socket && /^wss?:$/.test(u.protocol)) u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    if (u.username || u.password || !/^https?:$/.test(u.protocol)) return null;
    const host = u.hostname.replace(/\.$/, "");
    // URL canonicalizes numeric IPs. A domain merely starting with "127." is not loopback.
    if (host === "localhost" || host === "[::1]" || /^127(?:\.\d{1,3}){3}$/.test(host))
      return { local: true, origin: u.origin };
    if (u.protocol !== "https:" || /^(?:0|10|169\.254|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[78]\d|9\d|1[01]\d|12[0-7]))\./.test(host) ||
        /^\[(?:::|f[cd]|fe[89ab])/i.test(host) || /\.(?:local|localhost|internal|lan)$/i.test(host) ||
        (!host.includes(".") && !host.startsWith("["))) return null;
    return { local: false, origin: u.origin };
  } catch { return null; }
}

function mayLoadApp(raw, guest, initial = false, socket = false) {
  const address = appAddress(raw, socket);
  if (!address) return false;
  if (!address.local) return true;
  if (!guest || guest.isDestroyed()) return false;
  const current = guest.getURL();
  const owner = navigating.get(guest);
  if (owner && owner !== address.origin) return false;
  if (!current || current === "about:blank") return initial || owner === address.origin;
  return appAddress(current)?.origin === address.origin;
}

function guardAppRequest(d) {
  const guest = d.webContents;
  const top = d.resourceType === "mainFrame";
  if (!top && d.resourceType !== "subFrame" && /^(?:blob|data):/.test(d.url)) return true;
  const socket = d.resourceType === "webSocket";
  const target = appAddress(d.url, socket);
  if (!target || !mayLoadApp(d.url, guest, top, socket)) return false;
  if (target.local) {
    for (const context of [d.referrer, d.frame?.url]) {
      if (context && context !== "about:blank" && appAddress(context)?.origin !== target.origin) return false;
    }
  }
  if (top && guest) navigating.set(guest, target.origin);
  return true;
}

function confirmDownload(event, item, guest) {
  try {
    if (!guest || guest.isDestroyed() || !(appSessions.has(guest.session)
      ? appAddress(guest.getURL()) : browseAddress(guest.getURL()))) return event.preventDefault();
    const raw = String(item.getFilename()).split(/[\\/]/).pop();
    const name = raw.replace(/[\x00-\x1f<>:"|?*\u202a-\u202e\u2066-\u2069]/g, "_").replace(/[. ]+$/, "").slice(0, 160);
    const parent = guest.hostWebContents && BrowserWindow.fromWebContents(guest.hostWebContents);
    const options = { title: "保存网页下载", defaultPath: name || "download", buttonLabel: "保存" };
    // setSavePath must run synchronously during will-download. Cancellation never falls through.
    const selected = parent ? dialog.showSaveDialogSync(parent, options) : dialog.showSaveDialogSync(options);
    if (!selected) return event.preventDefault();
    item.setSavePath(selected);
  } catch { event.preventDefault(); }
}

function installAppSession(partition) {
  if (!isAppPartition(partition)) throw Error("无效的应用分区");
  const ses = session.fromPartition(partition);
  if (appSessions.has(ses)) return;
  const active = new Set();
  attachGuestPermissionPolicy(ses);
  ses.webRequest.onBeforeRequest((details, callback) => {
    let allowed = false;
    try { allowed = active.size > 0 && guardAppRequest(details); } catch { /* a disposed frame is untrusted */ }
    callback({ cancel: !allowed });
  });
  ses.on("will-download", confirmDownload);
  appSessions.set(ses, active);
}

function prepareGuest(event, prefs, params) {
  const partition = params.partition || prefs.partition;
  const appView = isAppPartition(partition);
  if ((!appView && partition !== HOME_WEBVIEW_PARTITION) || (prefs.partition && prefs.partition !== partition)) {
    event.preventDefault();
    return;
  }
  if (params.src !== "about:blank" && (appView ? !appAddress(params.src) : !browseAddress(params.src))) {
    event.preventDefault();
    return;
  }
  if (appView) {
    try { installAppSession(partition); } catch { event.preventDefault(); return; }
  }
  delete params.preload;
  delete prefs.preload;
  delete prefs.preloadURL;
  delete prefs.enableBlinkFeatures;
  delete prefs.disableBlinkFeatures;
  Object.assign(prefs, { contextIsolation: true, sandbox: true, webSecurity: true, webviewTag: false,
    nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
    allowRunningInsecureContent: false, experimentalFeatures: false, plugins: false, webSQL: false });
}

function bindAppGuest(guest) {
  const ses = guest.session;
  const active = appSessions.get(ses);
  if (!active) return false;
  active.add(guest);
  guest.once("destroyed", () => {
    active.delete(guest);
    if (!active.size) void ses.closeAllConnections().catch(() => {});
  });
  guest.setWindowOpenHandler(({ url, postBody }) => {
    if (!postBody && !guest.isDestroyed() && mayLoadApp(url, guest)) {
      void guest.loadURL(url).catch(() => {});
    }
    return { action: "deny" };
  });
  const guard = (event, url) => {
    const target = event.url || url;
    if (event.isMainFrame === false && (target === "about:blank" || target === "about:srcdoc")) return;
    if (!mayLoadApp(target, guest)) event.preventDefault();
  };
  guest.on("will-frame-navigate", guard);
  guest.on("will-navigate", guard);
  guest.on("will-redirect", guard);
  return true;
}

// Remote documents never receive microphone, camera, screen, location, USB,
// notification, clipboard-read or local network permissions by default.
function attachGuestPermissionPolicy(guestContents) {
  const ses = guestContents.session || guestContents;
  const allow = permission => permission === "fullscreen" || permission === "pointerLock";
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allow(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allow(permission));
  ses.setDevicePermissionHandler(() => false);
  ses.setDisplayMediaRequestHandler((_details, callback) => callback({}));
}

function cleanDesktopChromeUserAgent(rawUa) {
  const base = String(rawUa || "");
  if (!base) {
    return "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";
  }
  return base
    .replace(/\s*Electron\/[^\s]+/gi, "")
    .replace(/\s*dongbean\/[^\s]+/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

const BLOCKED_TRACKER_URL_PATTERNS = [
  "*://*.google-analytics.com/*",
  "*://*.googletagmanager.com/*",
  "*://*.googlesyndication.com/*",
  "*://*.doubleclick.net/*",
  "*://connect.facebook.net/*",
  "*://hm.baidu.com/*",
  "*://pos.baidu.com/*",
  "*://cpro.baidustatic.com/*",
  "*://*.cnzz.com/*",
  "*://*.miaozhen.com/*",
  "*://*.tanx.com/*"
];

function installHomeWebviewSessionPolicy(canBrowse) {
  try {
    const ses = session.fromPartition(HOME_WEBVIEW_PARTITION);
    attachGuestPermissionPolicy(ses);
    ses.on("will-download", confirmDownload);
    // 伪装标准现代桌面 Chrome UA，避免现代站点识别 Electron 后降级、白屏或返回 403
    if (typeof ses.setUserAgent === "function" && typeof ses.getUserAgent === "function") {
      ses.setUserAgent(cleanDesktopChromeUserAgent(ses.getUserAgent()));
    }
    if (canBrowse) {
      // Also gate requests made by a previous visit's service worker.
      const trackers = BLOCKED_TRACKER_URL_PATTERNS.map(p => p.split("/")[2].replace(/^\*\./, ""));
      ses.webRequest.onBeforeRequest((details, callback) => {
        let allowed = false;
        try {
          const { url, resourceType } = details;
          const document = resourceType === "mainFrame" || resourceType === "subFrame";
          if (url === "about:blank") allowed = true;
          else if (canBrowse()) {
            if (document) allowed = browseAddress(url);
            else if (/^(?:blob|data):/.test(url)) allowed = true;
            else if (browseAddress(url.replace(/^ws(s?):/, "http$1:"))) {
              const host = new URL(url).hostname;
              allowed = !trackers.some(t => host === t || host.endsWith("." + t));
            }
          }
        } catch { /* a malformed request is untrusted */ }
        callback({ cancel: !allowed });
      });
    } else if (process.env.DONGBEAN_DISABLE_TRACKER_BLOCK !== "1") {
      ses.webRequest.onBeforeRequest({ urls: BLOCKED_TRACKER_URL_PATTERNS }, (details, callback) => {
        callback({ cancel: details.resourceType !== "mainFrame" });
      });
    }
    if (ses.webRequest && typeof ses.webRequest.onBeforeSendHeaders === "function") {
      // 仅对文档导航请求清理 Sec-CH-UA，绝不拦截图片/脚本/样式/视频分片，避免主进程 IPC 拖慢网页加载与交互
      ses.webRequest.onBeforeSendHeaders(
        { urls: ["http://*/*", "https://*/*"], types: ["mainFrame", "subFrame"] },
        (details, callback) => {
          const headers = { ...(details.requestHeaders || {}) };
          if (typeof headers["User-Agent"] === "string") {
            headers["User-Agent"] = cleanDesktopChromeUserAgent(headers["User-Agent"]);
          }
          for (const k of Object.keys(headers)) {
            if (k.toLowerCase() === "sec-ch-ua" && typeof headers[k] === "string") {
              headers[k] = headers[k].replace(/,?\s*"[^"]*Electron[^"]*";v="[^"]*"/gi, "").replace(/^,\s*/, "");
            }
          }
          callback({ requestHeaders: headers });
        }
      );
    }
  } catch (e) {
    throw new Error("无法初始化网页安全策略", { cause: e });
  }
}

function registerHomePreconnect(register = ipcMain.handle.bind(ipcMain), canBrowse = () => true) {
  const preconnectedAt = new Map();
  register("playmate:preconnect-urls", (_event, payload) => {
    if (!canBrowse()) return { ok: false, count: 0 };
    try {
      const urls = Array.isArray(payload?.urls) ? payload.urls : [];
      const ses = session.fromPartition(HOME_WEBVIEW_PARTITION);
      if (!ses || typeof ses.preconnect !== "function") return { ok: false, count: 0 };
      const now = Date.now();
      let count = 0;
      for (const raw of urls.slice(0, 8)) {
        if (!browseAddress(raw)) continue;
        try {
          const u = new URL(raw);
          if (u.protocol !== "https:" && u.protocol !== "http:") continue;
          const origin = u.origin;
          const last = preconnectedAt.get(origin) || 0;
          if (now - last < 30_000) continue;
          preconnectedAt.set(origin, now);
          ses.preconnect({ url: origin, numSockets: 1 });
          count += 1;
        } catch {
          /* ignore invalid url */
        }
      }
      if (preconnectedAt.size > 160) {
        const cutoff = now - 60_000;
        for (const [k, ts] of preconnectedAt.entries()) {
          if (ts < cutoff) preconnectedAt.delete(k);
        }
      }
      return { ok: true, count };
    } catch {
      return { ok: false, count: 0 };
    }
  });
}

// A click is only an intent. Report the terminal state for object URLs from
// this exact shell, never a guest URL, a save path, a filename or file bytes.
// A pending suggestion can claim only a subsequent completed shell export.
// Neither its file name nor its blob URL enters this counter.
const downloads=new WeakMap();
function afterDownload(wc) {
  const state=downloads.get(wc);
  if(!state)return ()=>false;
  const start=state.started;
  return function take(tool){
    const record=state.last;
    if(!record||record.id<=start||record.tool!==tool||Date.now()>record.until)return false;
    delete state.last;
    return true;
  };
}

function bindLocalDownloads(win) {
  const wc=win.webContents;
  const ses=wc.session;
  const stateForWindow={started:0};
  downloads.set(wc,stateForWindow);
  const observe=(_,item,source)=>{
    if(source!==wc || wc.isDestroyed())return;
    const url=item.getURL();
    if(!/^blob:(?:file:\/\/|null)\/[a-f0-9-]{36}$/i.test(url))return;
    const frame=wc.mainFrame;
    const id=++stateForWindow.started;
    let tool=false;
    try{tool=/^application\/json(?:;|$)/i.test(item.getMimeType())}catch{}
    item.once("done",(_,state)=>{
      if(wc.isDestroyed() || wc.mainFrame!==frame)return;
      if(state==="completed")stateForWindow.last={id,tool,until:Date.now()+60_000};
      try{frame.send("dongbean:local-download",url,state==="completed"?"saved":state==="cancelled"?"cancelled":"failed")}catch{}
    });
  };
  ses.on("will-download",observe);
  wc.once("destroyed",()=>ses.removeListener("will-download",observe));
}

module.exports = { afterDownload, bindLocalDownloads, HOME_WEBVIEW_PARTITION, attachGuestPermissionPolicy, cleanDesktopChromeUserAgent,
  installHomeWebviewSessionPolicy, registerHomePreconnect, prepareGuest, bindAppGuest,
  guardBrowseGuest, browseAddress, createMainRegistrar };
