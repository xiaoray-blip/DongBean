/**
 * 桌面内置服务：用 Electron 自带的 Node（ELECTRON_RUN_AS_NODE）在本地 loopback 端口
 * 拉起 server/server.mjs，供"本机内置"模式使用。无需用户装 Node / 部署 VPS。
 */
const { spawn } = require("child_process");
const http = require("http");
const net = require("net");
const { randomBytes } = require("node:crypto");

let lifecycle = 0;
let state = { proc: null, port: 0, baseUrl: "", ready: false, error: "" };

// The crawl channel carries a single boolean, never proxy URLs or credentials.
let proxyRequired = true;
function setCrawlProxyRequired(required) {
  proxyRequired = required !== false;
  const child = state.proc;
  if (!child?.connected) return;
  try {
    child.send({ type: "crawl-proxy-required", required: proxyRequired }, error => {
      if (error && child.connected) child.disconnect();
    });
  } catch {
    if (child.connected) child.disconnect();
  }
}

// Only the parent can mint a render epoch. Never transport URLs, health
// reports, user preferences, or the HTTP key on the child control channel.
function setRenderSession(enabled) {
  const current = state;
  const child = current.proc;
  if (typeof enabled !== "boolean" || !current.ready || !child?.connected ||
      (!enabled && !current.renderRequested)) return Promise.resolve(null);

  current.cancelRender?.();
  current.renderRequested = enabled;
  const epoch = enabled ? randomBytes(16).toString("hex") : null;
  return new Promise(resolve => {
    function finish(value = null) {
      if (current.cancelRender !== cancel) return;
      current.cancelRender = null;
      clearTimeout(timer);
      child.off("message", ack);
      resolve(value);
    }
    function cancel() { finish(); }
    function ack(message) {
      if (state === current && child.connected && message?.type === "render-session-ready" &&
          message.epoch === epoch) finish(epoch);
    }
    function fail() {
      if (current.cancelRender !== cancel) return;
      cancel();
      if (state !== current || !child.connected) return;
      // A late grant may have reached the peer. Revoke it explicitly.
      // An undeliverable revoke must close the authenticated IPC link.
      if (enabled) void setRenderSession(false);
      else child.disconnect();
    }
    const timer = setTimeout(fail, 2000);
    current.cancelRender = cancel;
    child.on("message", ack);
    try {
      child.send({ type: "render-session", epoch }, error => { if (error) fail(); });
    } catch {
      fail();
    }
  });
}

// Bind grants to the committed app document, not merely the BrowserWindow.
// A reload may retain the same WebContents and URL, so invalidate pending
// replies on navigation start even if the next document is also trusted.
function bindTrustedSurface(win, entry, onInvalidate) {
  const wc = win.webContents;
  let committed = false;
  let closed = false;
  const expected = new URL(entry);
  expected.hash = "";
  const allowed = expected.protocol === "file:" ||
    (["http:", "https:"].includes(expected.protocol) &&
      ["localhost", "127.0.0.1", "[::1]"].includes(expected.hostname) &&
      !expected.username && !expected.password);
  function matches(href) {
    try {
      const url = new URL(href);
      url.hash = "";
      return allowed && url.href === expected.href;
    } catch { return false; }
  }
  function invalidate() {
    if (committed) onInvalidate();
    committed = false;
  }
  function close() { closed = true; invalidate(); }
  wc.on("did-start-navigation", (event, _url, sameDocument, main) => {
    if ((event.isMainFrame ?? main) && !(event.isSameDocument ?? sameDocument)) invalidate();
  });
  wc.on("did-navigate", (_event, url, status) => {
    invalidate();
    committed = !closed && matches(url) && !(status >= 400);
  });
  wc.on("did-navigate-in-page", (_event, url, main) => {
    if (main && !matches(url)) invalidate();
  });
  wc.on("render-process-gone", invalidate);
  wc.once("destroyed", close);
  win.once("close", close);
  win.once("closed", close);

  function trusted(event) {
    try {
      return committed && !win.isDestroyed() && !wc.isDestroyed() && event.sender === wc &&
        event.senderFrame === wc.mainFrame && matches(wc.mainFrame.url);
    } catch { return false; }
  }
  return { trusted, invalidate };
}

function bindRenderSession(win, entry) {
  let generation = 0;
  const { trusted, invalidate } = bindTrustedSurface(win,entry,() => {
    generation++;
    void setRenderSession(false);
  });
  return async (event, enabled) => {
    if (typeof enabled !== "boolean" || !trusted(event)) return null;
    const ticket = ++generation;
    const epoch = await setRenderSession(enabled);
    if (ticket !== generation) return null;
    if (!trusted(event)) { invalidate(); return null; }
    return epoch;
  };
}

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function pingHealth(port) {
  return new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: "/health", timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function startLocalServer({ execPath, serverEntry, dataDir, onLog, models, realtimeCrawl = false } = {}) {
  if (state.proc) return getLocalServerInfo();
  const generation = ++lifecycle;
  try {
    const port = await findFreePort();
    if (generation !== lifecycle) return getLocalServerInfo();
    const apiKey = randomBytes(32).toString("hex");
    const proc = spawn(execPath, [serverEntry], {
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        DONGBEAN_MODEL_LINK: models ? "1" : "0",
        BROWSE_EMBEDDED_PROXY_PENDING: "1",
        PORT: String(port),
        BROWSE_DATA_DIR: dataDir,
        BROWSE_API_KEY: apiKey,
        BROWSE_BIND_HOST: "127.0.0.1",
        BROWSE_REALTIME_CRAWL: realtimeCrawl === true ? "1" : "0",
        BROWSE_REALTIME_WARM: "0",
        BROWSE_ADMIN_DEPLOY: "0",
        BROWSE_DAILY_CRAWL: "0",
        BROWSE_CRAWL_ON_START: "0"
      },
      stdio: ["ignore", "pipe", "pipe", "ipc"]
    });
    state = { proc, port, apiKey, baseUrl: `http://127.0.0.1:${port}`, ready: false, error: "" };
    if (models) state.routeModel = require("./modelBridge.cjs").connectModels(proc, models);
    setCrawlProxyRequired(proxyRequired);
    // Child stderr can include provider payloads, local paths and credentials.
    proc.stdout?.on("data", () => onLog?.("Server activity"));
    proc.stderr?.on("data", () => onLog?.("Server diagnostic"));
    proc.once("error", () => {
      if (state.proc !== proc) return;
      state.cancelRender?.();
      state.ready = false;
      state.error = "local_server_error";
    });
    proc.once("disconnect", () => {
      if (state.proc !== proc) return;
      state.cancelRender?.();
      state.ready = false;
      state.error = "disconnected";
    });
    proc.on("exit", (code) => {
      if (state.proc !== proc) return;
      state.cancelRender?.();
      state.ready = false;
      state.proc = null;
      state.error = `exited:${code}`;
    });
    // 轮询 /health 直到就绪（最多 ~8s）
    for (let i = 0; i < 40; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const healthy = await pingHealth(port);
      if (state.proc !== proc || !proc.connected) break;
      if (healthy) {
        state.ready = true;
        break;
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, 200));
    }
    return getLocalServerInfo();
  } catch {
    if (generation !== lifecycle) return getLocalServerInfo();
    stopLocalServer();
    state.error = "local_server_unavailable";
    return getLocalServerInfo();
  }
}

function getLocalServerInfo() {
  return { baseUrl: state.baseUrl, apiKey: state.apiKey, port: state.port, ready: state.ready, error: state.error };
}

function stopLocalServer() {
  lifecycle++;
  state.cancelRender?.();
  if (state.proc) {
    try {
      state.proc.kill();
    } catch {
      /* ignore */
    }
  }
  state = { proc: null, port: 0, baseUrl: "", ready: false, error: "" };
}

// Only an engine call in the main process can reach this bridge.
async function routeModel(payload,signal,approve,expected) {
  if (!state.routeModel) return null;
  if (!state.ready || !state.proc?.connected) throw Error("模型服务未就绪，请稍后重试。");
  return state.routeModel(payload,signal,approve,expected);
}
routeModel.inspect=async(engine,signal)=>{
  if(!state.ready||!state.proc?.connected||!state.routeModel?.inspect)return;
  return state.routeModel.inspect(engine,signal);
};

module.exports = { routeModel, startLocalServer, getLocalServerInfo, stopLocalServer, setCrawlProxyRequired,
  setRenderSession, bindRenderSession, bindTrustedSurface };
