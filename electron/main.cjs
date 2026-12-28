"use strict";
const { app, BrowserWindow, ipcMain, clipboard, dialog, session, safeStorage, webContents } = require("electron");
const path = require("path");
const fs = require("fs");
// Opt-in for the local desktop shortcut only. Honor a deployment override.
if(app.commandLine.hasSwitch("dongbean-network-compat"))process.env.BROWSE_CRAWL_PINNED_DOH ??= "1";
const crawler = require("./crawler.cjs");
const localServer = require("./localServer.cjs");
const { installCompanion } = require("./companion.cjs");

const safeStart=app.commandLine.hasSwitch("dongbean-safe");
if (safeStart) {
  // Recovery never loads the user's ordinary web session or encrypted profile.
  const profile=fs.mkdtempSync(path.join(app.getPath("temp"),"DongBean-Recovery-"));
  app.setPath("userData",profile);
  app.setPath("sessionData",profile);
} else if (!app.commandLine.hasSwitch("user-data-dir")) {
  const named=app.commandLine.hasSwitch("dongbean-person");
  const profile = named?require("./runtime23.cjs").person(app.getPath("appData"),app.commandLine.getSwitchValue("dongbean-person")):
    path.join(app.getPath("appData"), "DongBean-Engine-V2");
  fs.mkdirSync(profile, { recursive: true });
  app.setPath("userData", profile);
}

/** @type {import('electron').BrowserWindow | null} */
let mainWindow = null;
let capture, browsing, desktop;
let learning;
let learningNetworkPaused = true;
let manageLearning;
let quitting = false;
let companion;
let mainEntry = "";
const homeGuests = new Set();
const canBrowse = () => !quitting && homeGuests.size > 0;
let proxyPending = true;
let privacyMode = false;
// Only the trusted engine can release a stop. A quiet interval cannot grant
// collection or browsing, and private mode always wins over a timer expiry.
const background = require("./learningIpc.cjs").createBackgroundBoundary(state => {
  capture?.boundary(state);
  learning?.boundary(state);
  updateCrawlGate();
  crawler.setDeferred(state.quiet);
});
const canPrefetch = () => canBrowse() && !background.blocked;
const canCapture = () => !safeStart && process.env.DONGBEAN_FOREGROUND_CAPTURE === "1" && !background.blocked && !quitting;

app.enableSandbox();
app.commandLine.appendSwitch("disable-background-networking");
// 启用 GPU 硬件光栅化与原生丝滑滚动（移除强制 QUIC，避免在系统 TUN/Fake-IP 代理下 UDP 443 握手超时回退拖慢首包）
app.commandLine.appendSwitch("enable-gpu-rasterization");
app.commandLine.appendSwitch("enable-zero-copy");
app.commandLine.appendSwitch("enable-smooth-scrolling");

function scriptPath(name) {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, "scripts", name);
  }
  return path.join(__dirname, "scripts", name);
}

const { HOME_WEBVIEW_PARTITION, createMainRegistrar } = require("./homeSession.cjs");
const handleMain = createMainRegistrar(() => quitting ? null : mainWindow, () => mainEntry);
function trusted() {
  if (quitting || !mainWindow || mainWindow.isDestroyed() || !mainEntry ||
      mainWindow.webContents.isDestroyed() || mainWindow.webContents.getURL() !== mainEntry) return null;
  return mainWindow;
}

function devServerURL() {
  if (app.isPackaged) return null;
  const dev = process.env.VITE_DEV_SERVER_URL;
  if (!dev) return null;
  try {
    const u = new URL(dev);
    return /^https?:$/.test(u.protocol) && !u.username && !u.password &&
      ["127.0.0.1", "[::1]", "localhost"].includes(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

function updateCrawlGate() {
  learningNetworkPaused = proxyPending || !canBrowse() || privacyMode || background.stopped;
  crawler.setCrawlProxyRequired(learningNetworkPaused);
  localServer.setCrawlProxyRequired(learningNetworkPaused || background.blocked);
  learning?.network(learningNetworkPaused);
}

const applyHomeWebProxy = require("./crawlProxy.cjs")(
  () => [session.defaultSession, session.fromPartition(HOME_WEBVIEW_PARTITION)],
  required => {
    proxyPending = required;
    updateCrawlGate();
  }
);

function emergencyKey(event,key){
  if(key.type!=="keyDown"||!key.control||!key.shift||key.code!=="KeyX")return;
  event.preventDefault();
  if(key.isAutoRepeat)return;
  background.emergency();
  void companion?.emergency().catch(()=>{});
  if(mainWindow&&!mainWindow.isDestroyed())mainWindow.webContents.send("dongbean:interrupted");
}

function preloadPath() {
  return path.join(__dirname, "preload.cjs");
}

// The renderer can provide arbitrary text, URLs and source locations. Only
// fixed event identifiers and native numeric exit/error codes leave this boundary.
function attachLoadDiagnostics(win) {
  const code = value => Number.isSafeInteger(value) ? value : 0;
  win.webContents.on("did-finish-load", () => console.log("[electron] page_loaded"));
  win.webContents.on("did-fail-load", (_event, errorCode, _description, _url, isMainFrame) => {
    if (!isMainFrame) return;
    console.error("[electron] load_failed", code(errorCode));
    if (devServerURL()) {
      const hint = errorCode === -106
        ? "无法连接开发服务器，请检查本机网络后重试。"
        : "界面加载失败。请确认开发服务器已启动，再重新打开桌面版。";
      dialog.showErrorBox("DongBean · 无法加载界面", hint);
    }
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    console.error("[electron] render_process_gone", code(details?.exitCode));
  });
}

function distIndexPath() {
  return path.join(__dirname, "../dist/index.html");
}

/**
 * file:// 下 HTML 里若写 /assets/... 会解析到盘符根目录，JS/CSS 加载失败 → 整窗白屏。
 * 网页版 build（npm run build）会产出绝对路径与 PWA 注册，桌面启动前需改写为相对路径。
 */
function resolveDesktopIndexPath() {
  const indexPath = distIndexPath();
  if (!fs.existsSync(indexPath)) return null;

  const raw = fs.readFileSync(indexPath, "utf8");
  const needsFix =
    /(?:src|href)=["']\/(?:assets|registerSW|manifest|favicon)/i.test(raw) ||
    /vite-plugin-pwa:register-sw/i.test(raw);

  if (!needsFix) return indexPath;

  let html = raw;
  html = html.replace(/(\s(?:src|href)=)["']\/(assets\/[^"']+)["']/gi, '$1"./$2"');
  html = html.replace(/(\s(?:src|href)=)["']\/(favicon[^"']*)["']/gi, '$1"./$2"');
  html = html.replace(/\s*<link[^>]+rel=["']manifest["'][^>]*>/gi, "");
  html = html.replace(/\s*<script[^>]+vite-plugin-pwa:register-sw[^>]*>[\s\S]*?<\/script>/gi, "");
  html = html.replace(/\s*<script[^>]+src=["']\/registerSW\.js["'][^>]*><\/script>/gi, "");

  const distDir = path.dirname(indexPath);
  const cachePath = path.join(distDir, ".electron-index.html");
  fs.writeFileSync(cachePath, html, "utf8");
  console.warn("[electron] index_rewritten");
  return cachePath;
}

function loadMainSurface(win) {
  const dev = devServerURL();
  if (dev) {
    mainEntry = dev;
    const bound = !app.isPackaged && /^https?:\/\//i.test(dev) && desktop.bind(win, dev);
    manageLearning = bound ? learning?.bind(win,dev) : null;
    void win.loadURL(dev);
    if (process.env.PLAYMATE_OPEN_DEVTOOLS === "1") {
      win.webContents.openDevTools({ mode: "detach" });
    }
    return;
  }
  const indexPath = resolveDesktopIndexPath();
  if (!indexPath) {
    const msg =
      "未找到 dist/index.html。\n\n请先执行：\n  npm run build:desktop\n或\n  npm run build:electron\n\n开发调试请用：\n  npm run dev:electron";
    console.error("[electron] index_missing");
    void dialog.showErrorBox("DongBean · 无法启动界面", msg);
    return;
  }
  mainEntry = require("node:url").pathToFileURL(indexPath).href;
  companion?.bind(win, mainEntry);
  desktop.bind(win, mainEntry);
  manageLearning = learning?.bind(win, mainEntry);
  // Keep Windows short names encoded exactly as in the trusted entry.
  void win.loadURL(mainEntry);
}

function createMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;

  mainWindow = new BrowserWindow({
    width: 1100,
    height: 820,
    minWidth: 420,
    minHeight: 360,
    show: false,
    backgroundColor: "#0d2032",
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      allowRunningInsecureContent: false,
      webSecurity: true,
      backgroundThrottling: false,
      /** 主页面内嵌 B 站/知乎等真实站点（<webview>） */
      webviewTag: true
    }
  });

  browsing.bind(mainWindow);
  mainWindow.webContents.on("render-process-gone", capture.stop);
  mainWindow.webContents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
    if (mainFrame && !inPlace) capture.stop();
  });
  attachLoadDiagnostics(mainWindow);

  mainWindow.once("ready-to-show", () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
    }
  });

  mainWindow.webContents.on("will-prevent-unload", (event) => {
    const discard = dialog.showMessageBoxSync(mainWindow, {
      type: "warning", buttons: ["继续编辑", "放弃并离开"], defaultId: 0, cancelId: 0,
      title: "咚豆", message: "项目有未保存的内容或正在训练。离开会丢失当前进度。"
    });
    // In Electron, preventing this event explicitly allows the guarded unload.
    if (discard === 1) event.preventDefault();
    else quitting = false;
  });
  mainWindow.on("close", () => {
    quitting = true;
  });

  mainWindow.on("closed", () => {
    mainEntry = "";
    companion?.close();
    manageLearning = null;
    desktop.unbind();
    capture.stop();
    mainWindow = null;
  });

  loadMainSurface(mainWindow);
  return mainWindow;
}

function showMainWindow() {
  const win = createMainWindow();
  if (!win.isVisible() && win.webContents.isLoadingMainFrame()) {
    win.once("ready-to-show", () => {
      if (!win.isDestroyed()) win.show();
    });
  } else if (!win.isVisible()) {
    win.show();
  }
  win.focus();
  win.webContents.send("playmate:focus-home");
}

app.whenReady().then(async () => {
  require("./wallpaper.cjs").installWallpaper({app,dialog,clipboard,register:handleMain,window:()=>mainWindow,safeStart});
  const videoApps = require("./videoApps.cjs").createVideoApps();
  const canMatchVideo = () => !safeStart && !privacyMode && !background.stopped && !quitting;
  const resources = require("./workDiscovery.cjs").installWorkDiscovery({
    dialog, webContents, userData:()=>app.getPath("userData"), leave:key=>companion?.leaveResources(key),
    register:handleMain, crawler, background, windowRef:()=>mainWindow, canStart:canMatchVideo,
    proxyReady:()=>!proxyPending,scriptPath,
    active:()=>!!mainWindow&&!mainWindow.isDestroyed()&&!mainWindow.isMinimized()&&mainWindow.webContents.getURL()===mainEntry
  });
  companion = installCompanion({ app, safeStorage, ipcMain, dialog, safeStart, resources, routeModel: localServer.routeModel, onBoundary:background.onBoundary });
  handleMain("dongbean:video-list", async (_event,refresh) => {
    if (!canMatchVideo()) return [];
    const list = await videoApps.list(refresh===true).catch(()=>[]);
    return canMatchVideo() ? list : [];
  });
  const host = {register:handleMain, trusted};
  capture = require("./foregroundRuntime.cjs").installForeground({
    ...host, windowRef:()=>mainWindow, BrowserWindow, dialog, canCapture, canBrowse, background, scriptPath
  });
  browsing = require("./browseRuntime.cjs").installBrowsing({
    ...host, resources, entry:()=>mainEntry, session, webContents, homeGuests, quitting:()=>quitting,
    canBrowse, canPrefetch, background, applyHomeWebProxy, updateCrawlGate, emergencyKey,
    clearEmbedded:capture.clearEmbedded
  });
  try {
    await session.defaultSession.clearStorageData({ storages: ["serviceworkers"] });
  } catch {
    console.warn("[electron] serviceworker_clear_failed");
  }

  handleMain("playmate:show-main-window", () => {
    showMainWindow();
  });
  handleMain("playmate:get-active-surface", () => "main");
  handleMain("playmate:quit-app", () => {
    quitting = true;
    app.quit();
  });

  const userData = () => app.getPath("userData");
  try {
    learning = require("./learningIpc.cjs").createLearningService({
      directory:path.join(userData(),"learning"), safeStorage, dialog,
      lib:path.join(app.isPackaged ? process.resourcesPath : path.join(__dirname,".."),"server","lib"),
      denyHosts:(process.env.DONGBEAN_CORPUS_DENY_HOSTS || "").split(",").map(s=>s.trim()).filter(Boolean),
      english:app.getLocale().startsWith("en"),
      // G2 is still open. Test builds must opt in separately from user consent.
      enabled:!app.isPackaged && process.env.DONGBEAN_LEARNING_PREVIEW === "1"
    });
    learning.boundary({blocked:background.blocked,stopped:background.stopped,privateMode:privacyMode});
    learning.network(learningNetworkPaused);
  } catch {
    console.warn("[learning] storage_unavailable");
  }
  handleMain("playmate:learning", (event,action,arg) => {
    if (action === "privacy" && typeof arg === "boolean") {
      if (privacyMode !== arg) {
        privacyMode = arg;
        background.privacy(arg);
        companion?.privacy(arg);
      }
    }
    if (quitting || !manageLearning || !mainWindow || mainWindow.isDestroyed() ||
        event.sender !== mainWindow.webContents) return null;
    return manageLearning(event,action,arg);
  });

  desktop = require("./desktopServices.cjs").installDesktopServices({
    ...host, localServer, app, safeStorage, dialog, crawler, companion
  });

  /** 启动即直接打开主界面 */
  showMainWindow();

  app.on("activate", () => {
    showMainWindow();
  });
});

app.on("will-quit", () => {
  quitting = true;
  companion?.close();
  background.emergency();
  learning?.pause();
  capture?.stop();
  desktop?.stop();
});

app.on("window-all-closed", () => {
  quitting = true;
  app.quit();
});
