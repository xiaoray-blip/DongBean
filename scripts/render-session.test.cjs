// The unit tests use no sockets or Electron profiles. Exercise the parent side
// against a controllable IPC peer, including late replies after replacement.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function load(name, mocks, globals = {}) {
  const source = fs.readFileSync(path.join(__dirname, "../electron", name + ".cjs"), "utf8");
  const module = { exports: {} };
  vm.runInNewContext(source, { module, URL, process: { env: {} },
    require: key => mocks[key] ?? require(key), ...globals });
  return module.exports;
}

function fixture() {
  const children = [], timers = new Set();
  const api = load("localServer", {
    net: { createServer: () => ({
      unref() {}, on() {}, listen(_port, _host, cb) { cb(); },
      address: () => ({ port: 1234 }), close(cb) { cb(); }
    }) },
    http: { get(_options, cb) { cb({ statusCode: 200, resume() {} }); return new EventEmitter(); } },
    child_process: { spawn() {
      const child = Object.assign(new EventEmitter(), {
        messages: [], connected: true,
        send(data, cb) { this.messages.push(JSON.parse(JSON.stringify(data))); cb(this.error); },
        ack(epoch) { this.emit("message", { type: "render-session-ready", epoch }); },
        disconnect() { this.connected = false; this.emit("disconnect"); },
        kill() { this.killed = true; }
      });
      children.push(child);
      return child;
    } }
  }, {
    setTimeout: fn => { timers.add(fn); return fn; }, clearTimeout: fn => timers.delete(fn)
  });
  return { api, timers, expire: () => [...timers].forEach(fn => fn()),
    async start() { await api.startLocalServer({}); return children.at(-1); } };
}

test("default-off parent requires a live child and an exact, fresh acknowledgment", async () => {
  const f = fixture();
  assert.equal(await f.api.setRenderSession(true), null);
  const child = await f.start();
  assert.deepEqual(child.messages, [{ type: "crawl-proxy-required", required: true }]);
  assert.equal(await f.api.setRenderSession({ enabled: true, url: "private" }), null);
  f.api.setCrawlProxyRequired(false);
  assert.deepEqual(child.messages.at(-1), { type: "crawl-proxy-required", required: false });
  const pending = f.api.setRenderSession(true);
  const { epoch } = child.messages.at(-1);
  assert.match(epoch, /^[a-f0-9]{32}$/);
  assert.deepEqual(child.messages.at(-1), { type: "render-session", epoch });
  child.emit("message", { type: "other", epoch });
  child.ack("000");
  assert.equal(f.timers.size, 1);
  child.ack(epoch);
  assert.equal(await pending, epoch);
  const next = f.api.setRenderSession(true);
  const newer = child.messages.at(-1).epoch;
  assert.notEqual(newer, epoch);
  child.ack(epoch);
  const stop = f.api.setRenderSession(false);
  assert.equal(await next, null);
  assert.deepEqual(child.messages.at(-1), { type: "render-session", epoch: null });
  child.ack(newer);
  child.ack(null);
  assert.equal(await stop, null);
  assert.equal(f.timers.size, 0);
  assert.equal(child.listenerCount("message"), 0);
});

test("timeout revokes an unacknowledged epoch and late callbacks cannot reopen it", async () => {
  const f = fixture(), child = await f.start();
  const pending = f.api.setRenderSession(true);
  const old = child.messages.at(-1).epoch;
  f.expire();
  assert.equal(await pending, null);
  assert.deepEqual(child.messages.at(-1), { type: "render-session", epoch: null });
  child.ack(old);
  child.ack(null);
  const next = f.api.setRenderSession(true);
  child.disconnect();
  child.ack(child.messages.at(-1).epoch);
  assert.equal(await next, null);
  assert.equal(await f.api.setRenderSession(true), null);
  assert.equal(f.timers.size, 0);
});

test("stopping or replacing the child invalidates callbacks from the previous process", async () => {
  const f = fixture(), old = await f.start();
  const first = f.api.setRenderSession(true);
  f.api.stopLocalServer();
  assert.equal(await first, null);
  const child = await f.start();
  const second = f.api.setRenderSession(true);
  const epoch = child.messages.at(-1).epoch;
  old.emit("exit", 0);
  old.ack(epoch);
  assert.equal(f.api.getLocalServerInfo().ready, true);
  child.ack(epoch);
  assert.equal(await second, epoch);
  child.error = Error("IPC failure");
  assert.equal(await f.api.setRenderSession(false), null);
  assert.equal(child.connected, false);
  assert.equal(f.timers.size, 0);
});

test("trusted top frame only, and navigation, close or crash ends pending grants", async () => {
  const f = fixture(), child = await f.start();
  const url = "file:///app/dist/index.html";
  const wc = Object.assign(new EventEmitter(), { mainFrame: { url }, isDestroyed: () => false });
  const win = Object.assign(new EventEmitter(), { webContents: wc, isDestroyed: () => false });
  const change = f.api.bindRenderSession(win, url);
  const event = { sender: wc, senderFrame: wc.mainFrame };
  assert.equal(await change(event, true), null);
  wc.emit("did-navigate", {}, url);
  assert.equal(await change({ sender: {}, senderFrame: wc.mainFrame }, true), null);
  assert.equal(await change({ sender: wc, senderFrame: { url } }, true), null);
  assert.equal(await change(event, "true"), null);
  assert.equal(child.messages.length, 1);
  for (const leave of [
    () => wc.emit("did-start-navigation", {}, url, false, true),
    () => wc.emit("render-process-gone"), () => win.emit("close")
  ]) {
    wc.emit("did-navigate", {}, url);
    const pending = change(event, true);
    const epoch = child.messages.at(-1).epoch;
    assert.match(epoch, /^[0-9a-f]{32}$/);
    child.ack(epoch);
    leave();
    assert.equal(await pending, null);
    assert.equal(child.messages.at(-1).epoch, null);
    child.ack(null);
    assert.equal(await change(event, true), null);
  }
  wc.mainFrame.url = "file:///app/dist/other.html";
  wc.emit("did-navigate", {}, wc.mainFrame.url);
  assert.equal(await change(event, true), null);
});

test("preload accepts only a boolean and never forwards renderer metadata", async () => {
  let desktop;
  const sent = [];
  load("preload", { electron: {
    contextBridge: { exposeInMainWorld(name, api) { if (name === "playmateDesktop") desktop = api; } },
    ipcRenderer: { invoke: async (...args) => { sent.push(args); return null; } }
  } });
  await desktop.setRenderSession({ enabled: true, secret: "do not forward" });
  await desktop.setRenderSession(true, { url: "do not forward" });
  await desktop.setRenderSession(false);
  await desktop.getLocalServer();
  assert.deepEqual(sent, [["playmate:set-render-session", true], ["playmate:set-render-session", false],
    ["playmate:get-local-server"]]);
});

test("trusted root may navigate by hash, but never to a guest path or a remote development origin", async () => {
  const f = fixture(), child = await f.start();
  const wc = Object.assign(new EventEmitter(), { mainFrame: {}, isDestroyed: () => false });
  const win = Object.assign(new EventEmitter(), { webContents: wc, isDestroyed: () => false });
  const event = { sender: wc, senderFrame: wc.mainFrame };
  const remote = wc.mainFrame.url = "https://remote.example/";
  const denied = f.api.bindRenderSession(win, remote);
  wc.emit("did-navigate", {}, remote, 200);
  assert.equal(await denied(event, true), null);
  const dev = wc.mainFrame.url = "http://127.0.0.1:5173/";
  const issue = f.api.bindRenderSession(win, dev);
  wc.emit("did-navigate", {}, dev, 200);
  const result = issue(event, true);
  const epoch = child.messages.at(-1).epoch;
  wc.emit("did-start-navigation", { isMainFrame: false, isSameDocument: false });
  wc.mainFrame.url = dev + "#home";
  wc.emit("did-navigate-in-page", {}, wc.mainFrame.url, true);
  child.ack(epoch);
  assert.equal(await result, epoch);
  wc.mainFrame.url = dev + "guest";
  wc.emit("did-navigate-in-page", {}, wc.mainFrame.url, true);
  assert.equal(child.messages.at(-1).epoch, null);
  child.ack(null);
  assert.equal(await issue(event, true), null);
});

test("real loopback child rejects revoked and superseded epochs without enabling discovery", { timeout: 16000 }, async t => {
  const os = require("node:os");
  const { randomUUID } = require("node:crypto");
  const api = require("../electron/localServer.cjs");
  const tmp = fs.realpathSync(os.tmpdir());
  const dataDir = fs.mkdtempSync(path.join(tmp, "dongbean-session-"));
  t.after(() => {
    api.stopLocalServer();
    assert.equal(path.dirname(fs.realpathSync(dataDir)), tmp);
    assert.ok(path.basename(dataDir).startsWith("dongbean-session-"));
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
  });
  api.setCrawlProxyRequired(true);
  const info = await api.startLocalServer({
    execPath: process.execPath, dataDir, serverEntry: path.join(__dirname, "../server/server.mjs")
  });
  assert.ok(info.ready);
  assert.equal(info.baseUrl, "http://127.0.0.1:" + info.port);
  async function post(epoch) {
    const res = await fetch(info.baseUrl + "/api/v1/browse/render-report", {
      method: "POST", redirect: "error", headers: { Authorization: "Bearer " + info.apiKey, "Content-Type": "application/json" },
      body: JSON.stringify({ epoch, eventId: randomUUID(), host: "studio.example", carrier: "webview",
        outcome: "ready", fcpMs: 900, textLen: 300, hasMedia: false })
    });
    await res.json();
    return res.status;
  }
  assert.equal(await post("a".repeat(32)), 403);
  const first = await api.setRenderSession(true);
  assert.match(first, /^[0-9a-f]{32}$/);
  assert.equal(await post(first), 200);
  const [cancelled, second] = await Promise.all([api.setRenderSession(true), api.setRenderSession(true)]);
  assert.equal(cancelled, null);
  assert.notEqual(second, first);
  assert.equal(await post(first), 403);
  assert.equal(await post(second), 200);
  await api.setRenderSession(false);
  assert.equal(await post(second), 403);
  assert.equal(api.getLocalServerInfo().ready, true);
  // Exercise the real renderer transport and the same selection API used for
  // warm slots, without granting a fixture access to any public site.
  const { createServer } = await import("vite");
  const vite = await createServer({ root: path.resolve(__dirname,".."), configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom" });
  t.after(() => vite.close());
  const bridge = { isDesktop: true, getServerConfig: async () => ({ serverMode: "local" }),
    getLocalServer: async () => api.getLocalServerInfo(), setRenderSession: api.setRenderSession };
  globalThis.window = Object.assign(new EventTarget(), { playmateDesktop: bridge,
    location: { href: "file:///render-test.html" } });
  t.after(() => { delete globalThis.window; });
  const load = name => vite.ssrLoadModule("/src/lib/" + name + ".ts");
  await (await load("serverConfig")).initServerConfig();
  const client = await load("renderQuality");
  const { chooseReadyBrowseIndex } = await load("homeBrowseFeed");
  const { defaultHomeBrowsePrefs } = await load("homeBrowsePrefs");
  const site = { id:"warm", title:"Studio", href:"https://studio.example/", theme:"dev", qualityScore:0.82 };
  const choose = () => chooseReadyBrowseIndex([site], [0], defaultHomeBrowsePrefs());
  const open = async () => {
    client.startRenderQuality(true, true, false);
    for (let i = 0; i < 100 && !client.renderSnapshot().epoch; i++) {
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    const epoch = client.renderSnapshot().epoch;
    assert.ok(epoch);
    return epoch;
  };
  try {
    const epoch = await open();
    const send = (outcome, eventId=randomUUID()) => client.sendRenderReport(epoch, {
      eventId, host:"www.studio.example", carrier:"webview", outcome,
      fcpMs:outcome === "ready" ? 750 : null, textLen:outcome === "ready" ? 500 : 0, hasMedia:false
    });
    const once = randomUUID();
    await send("login", once);
    await send("login", once);
    assert.equal(choose(), 0);
    await send("blank");
    assert.equal(choose(), null);
    for (let n=0; n<3; n++) await send("ready");
    assert.equal(client.renderGrade("studio.example"), "S");
    assert.equal(choose(), 0);
    await send("timeout");
    assert.equal(choose(), null);
    client.stopRenderQuality();
    assert.equal(choose(), 0);
    assert.notEqual(await open(), epoch);
    await send("timeout");
    assert.equal(choose(), 0);
  } finally {
    client.stopRenderQuality();
  }
});

