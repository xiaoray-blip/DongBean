// node scripts/app-session.test.cjs — offscreen desktop integration, temporary profile, loopback only.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const http = require("node:http");
const { setTimeout: delay } = require("node:timers/promises");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");

const temp = fs.realpathSync(os.tmpdir());
function check(dir) {
  const full = fs.realpathSync(dir);
  assert.equal(path.dirname(full), temp);
  assert.match(path.basename(full), /^dongbean-app-test-[a-z0-9_-]{6}$/i);
  return full;
}
if (!process.versions.electron) {
  const profile = check(fs.mkdtempSync(path.join(temp, "dongbean-app-test-")));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  try {
    const result = spawnSync(require("electron"), [__filename, profile], {
      env, windowsHide: true, stdio: "inherit", timeout: 30000
    });
    if (result.error) throw result.error;
    assert.equal(result.status, 0);
  } finally {
    fs.rmSync(check(profile), { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  }
  return;
}

const { app, BrowserWindow, session, dialog } = require("electron");
const policy = require("../electron/homeSession.cjs");
const { pathToFileURL } = require("node:url");
const profile = check(process.argv[2]);
app.setPath("userData", profile);
app.enableSandbox();
app.on("window-all-closed", () => {}); // Verify the post-close network gate before explicitly exiting.
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("host-resolver-rules", "MAP example.test 127.0.0.1, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");
const requests = [];
const site = http.createServer((req, res) => {
  requests.push(req.url);
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "access-control-allow-origin": "*",
    "cache-control": "no-store" });
  res.end('<title>app</title><a id="next" href="/next" target="_blank">next</a><input type="file"/>');
});
async function until(check, message) {
  for (let n = 0; n < 120; n++) {
    if (await check()) return;
    await delay(30);
  }
  throw Error(message);
}
async function run() {
  await new Promise(resolve => site.listen(0, "127.0.0.1", resolve));
  const url = "http://127.0.0.1:" + site.address().port;
  const regular = "persist:dongbean-apps", ephemeral = "dongbean-apps-" + randomUUID();
  const home = policy.HOME_WEBVIEW_PARTITION;
  const browseUrl = "http://example.test:" + site.address().port;
  let browsing = false;
  policy.installHomeWebviewSessionPolicy(() => browsing);
  policy.attachGuestPermissionPolicy(session.defaultSession);
  assert.equal(session.fromPartition(home).listenerCount("will-download"), 1);
  const ok = (partition, src) => {
    let prevented = false;
    const prefs = { preload: "not-used", nodeIntegration: true, webSecurity: false,
      nodeIntegrationInSubFrames: true, webviewTag: true, plugins: true, experimentalFeatures: true };
    policy.prepareGuest({ preventDefault: () => { prevented = true; } }, prefs, { partition, src });
    if (!prevented) {
      assert.equal(prefs.sandbox, true);
      assert.equal(prefs.contextIsolation, true);
      assert.equal(prefs.nodeIntegration, false);
      assert.equal(prefs.nodeIntegrationInSubFrames, false);
      assert.equal(prefs.webviewTag, false);
      assert.equal(prefs.plugins, false);
      assert.equal(prefs.experimentalFeatures, false);
      assert.equal(prefs.webSecurity, true);
      assert.ok(!prefs.preload);
    }
    return !prevented;
  };
  for (const raw of ["file:///fake", "data:text/html,fake", "javascript:void(0)", "http://example.org",
    "https://192.168.0.1/", "http://127.example.org/", "https://[::ffff:127.0.0.1]/", "https://user:pass@example.org/"]) {
    assert.equal(ok(regular, raw), false, raw);
  }
  assert.equal(ok("persist:unrelated", url), false);
  for (const raw of ["file:///fake", "data:text/html,fake", "https://user:pass@example.org/", url, "http://localhost:1234/"]) {
    assert.equal(ok(home, raw), false, raw);
  }
  assert.ok(ok(home, "about:blank"));
  assert.ok(ok(home, "https://example.org/"));
  assert.ok(ok(home, "http://example.org/"));
  assert.ok(ok(regular, "https://example.org"));
  assert.ok(ok(ephemeral, url));
  const persistent = session.fromPartition(regular);
  assert.notEqual(persistent, session.fromPartition(policy.HOME_WEBVIEW_PARTITION));
  assert.equal(session.fromPartition(ephemeral).isPersistent(), false);
  assert.equal(persistent.listenerCount("will-download"), 1);
  const preferences = { offscreen: true, sandbox: true, nodeIntegration: false, webviewTag: true,
    contextIsolation: true, preload: path.resolve(__dirname, "../electron/preload.cjs") };
  const win = new BrowserWindow({ show: false, webPreferences: preferences });
  const page = path.join(profile, "test.html");
  const electron=require("electron");
  const engine=require("../electron/companion.cjs").installCompanion({app,safeStorage:electron.safeStorage,ipcMain:electron.ipcMain,dialog});
  engine.bind(win,pathToFileURL(page).href);
  const register = policy.createMainRegistrar(() => win, () => pathToFileURL(page).href);
  register("playmate:get-active-surface", () => "main");
  policy.registerHomePreconnect(register, () => browsing);
  require("../electron/browsePreload.cjs").registerBrowsePreload(register, () => browsing);
  const guests = [];
  let homeGuest;
  win.webContents.on("will-attach-webview", policy.prepareGuest);
  win.webContents.on("did-attach-webview", (_event, guest) => {
    if (guest.session === session.fromPartition(home)) {
      homeGuest = guest;
      policy.guardBrowseGuest(guest);
      return;
    }
    assert.ok(policy.bindAppGuest(guest));
    guests.push(guest);
  });
  fs.writeFileSync(page, "<!DOCTYPE html><title>app test</title>" +
    [regular, ephemeral].map((p, i) => '<webview src="' + url + '/app' + i + '" partition="' + p + '" allowpopups></webview>').join(""));
  await win.loadURL(pathToFileURL(page).href);
  const call=req=>win.webContents.executeJavaScript("window.dongBeanEngine.dispatch("+JSON.stringify(req)+")");
  const plan=await call({op:"guide",text:"上午十一点阅读资料，下午四点画画"});
  assert.equal(plan.preview.personal.moments.length,2);
  await call({op:"confirm",token:plan.token});
  assert.equal((await call({op:"status"})).boards.length,2);
  assert.equal((await call({op:"saveLocal"})).saved,true);
  assert.equal(fs.readFileSync(path.join(profile,"engine-v2.bin")).includes(Buffer.from("阅读资料")),false);
  engine.privacy(true);
  await assert.rejects(call({op:"resumeLocal"}));
  engine.privacy(false);
  assert.equal((await call({op:"status"})).boards.length,0);
  const resume=await call({op:"resumeLocal"});
  await call({op:"confirm",token:resume.token});
  assert.equal((await call({op:"status"})).boards.length,2);
  const exp=await call({op:"experiment",mode:"js",text:"1,2,3"});
  assert.match(exp.preview.text,/param = 4\n[^=]*"mean": 8/);
  assert.equal((await call({op:"bench",input:{kind:"fit",data:"1,5;2,8;3,11",x:4}})).prediction.y,14);
  await call({op:"stop"});
  await assert.rejects(call({op:"confirm",token:exp.token}));
  console.log("PASS: trusted local IPC, encrypted profile, private reset, JS, regression and revoked approval.");
  engine.close();
  const getSurface = "window.playmateDesktop.getActiveSurface()";
  assert.equal(win.webContents.getURL(), pathToFileURL(page).href);
  assert.equal(win.webContents.mainFrame.url, pathToFileURL(page).href);
  assert.equal(await win.webContents.executeJavaScript(getSurface), "main");
  assert.equal(await win.webContents.executeJavaScript(
    'fetch(' + JSON.stringify(url + "/health") + ').then(r => r.ok)'), true);
  assert.deepEqual(await win.webContents.executeJavaScript(
    'window.playmateDesktop.prewarmUrls(["https://example.org"])'), { ok: false, results: {} });
  assert.deepEqual(await win.webContents.executeJavaScript(
    'window.playmateDesktop.preconnectUrls(["https://example.org"])'), { ok: false, count: 0 });
  const other = new BrowserWindow({ show: false, webPreferences: preferences });
  const otherPage = path.join(profile, "other.html");
  fs.writeFileSync(otherPage, "<!DOCTYPE html><title>other</title>");
  await other.loadFile(otherPage);
  assert.equal(await other.webContents.executeJavaScript(getSurface), null);
  other.destroy();
  await win.webContents.executeJavaScript("history.replaceState(null,'','?changed')");
  assert.equal(await win.webContents.executeJavaScript(getSurface), null);
  await win.webContents.executeJavaScript("history.replaceState(null,'','test.html')");
  assert.equal(await win.webContents.executeJavaScript(getSurface), "main");
  await until(() => guests.length === 2 && guests.every(g => g.getURL().startsWith(url) && !g.isLoading()),
    "initial app URLs not loaded: " + requests.join(","));
  const g = guests.find(item => item.session === persistent);
  assert.ok(g);
  assert.equal(await g.executeJavaScript('[typeof require,typeof process,typeof window.dongBeanLab,typeof window.dongBeanEngine].join(",")'),
    "undefined,undefined,undefined,undefined");
  assert.equal(await g.executeJavaScript('document.querySelector("input").type'), "file");
  assert.equal(await g.executeJavaScript(
    'Promise.all(["camera","microphone","geolocation","notifications"].map(name => navigator.permissions.query({ name }).then(s => s.state))).then(s => s.join(","))'
  ), "denied,denied,denied,denied");
  assert.equal(await win.webContents.executeJavaScript(
    'window.playmateDesktop.readGuestRender(' + g.id + ', "health")'), null);
  await g.executeJavaScript('document.querySelector("a").click()', true);
  await until(() => g.getURL() === url + "/next" && !g.isLoading(), "target blank did not navigate in place");
  assert.equal(BrowserWindow.getAllWindows().length, 1);
  const saved = [];
  const download = { getFilename: () => "test.txt", setSavePath: p => saved.push(p) };
  const event = { prevented: false, preventDefault() { this.prevented = true; } };
  const pathForTest = path.join(profile, "test.txt");
  dialog.showSaveDialogSync = () => undefined;
  persistent.emit("will-download", event, download, g);
  assert.ok(event.prevented);
  assert.equal(saved.length, 0);
  dialog.showSaveDialogSync = () => pathForTest;
  persistent.emit("will-download", event, download, g);
  assert.deepEqual(saved, [pathForTest]);
  // Resolve a synthetic public host solely to the test HTTP server. The
  // browsing partition is closed before the view is opened and after exit.
  const browseSession = session.fromPartition(home);
  await assert.rejects(browseSession.fetch(browseUrl + "/closed"));
  assert.ok(!requests.includes("/closed"));
  browsing = true;
  await win.webContents.executeJavaScript(`(() => {
    const webview = document.createElement("webview");
    webview.partition = ${JSON.stringify(home)};
    webview.src = ${JSON.stringify(browseUrl + "/home")};
    document.body.append(webview);
  })()`);
  await until(() => homeGuest?.getURL() === browseUrl + "/home" && !homeGuest.isLoading(), "browse view failed to load");
  assert.ok(requests.includes("/home"));
  assert.equal(await homeGuest.executeJavaScript(
    'navigator.permissions.query({ name: "microphone" }).then(p => p.state)'), "denied");
  await win.webContents.executeJavaScript("document.querySelector('webview:last-of-type').remove()");
  await until(() => homeGuest.isDestroyed(), "home view did not close");
  browsing = false;
  await assert.rejects(browseSession.fetch(browseUrl + "/after"));
  assert.ok(!requests.includes("/after"));
  win.destroy();
  await until(() => g.isDestroyed(), "application guest did not close");
  await assert.rejects(persistent.fetch("https://example.test/closed-app"), /ERR_BLOCKED_BY_CLIENT/);
  console.log("app-session: Electron " + process.versions.electron +
    " sandbox, trusted IPC, session isolation, browsing gate, denied sensitive permissions, navigation and save confirmation passed");
}
app.whenReady().then(run).then(() => { site.close(); app.exit(0); }).catch(e => {
  console.error(e); site.close(); app.exit(1);
});
