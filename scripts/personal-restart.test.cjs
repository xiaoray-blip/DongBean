// node scripts/personal-restart.test.cjs
// Use two separate Electron processes, the same isolated profile and exactly
// the same file:// page. No real history, application profile or network.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { fileURLToPath } = require("node:url");

const scratch = fs.realpathSync(os.tmpdir());
function checkedRoot(dir) {
  const root = fs.realpathSync(dir);
  assert.equal(path.dirname(root), scratch);
  assert.match(path.basename(root), /^dongbean-restart-[a-zA-Z0-9_-]{6}$/);
  return root;
}

if (!process.versions.electron) {
  const { spawnSync } = require("node:child_process");
  const root = checkedRoot(fs.mkdtempSync(path.join(scratch, "dongbean-restart-")));
  try {
    fs.mkdirSync(path.join(root, "profile"));
    require("esbuild").buildSync({
      entryPoints: [path.resolve(__dirname, "../src/lib/personalStore.ts")],
      globalName: "personalStore", platform: "browser", bundle: true, target: "chrome120",
      outfile: path.join(root, "store.js")
    });
    fs.writeFileSync(path.join(root, "test.html"),
      '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" ' +
      'content="default-src \'none\'; script-src file:; connect-src \'none\'; base-uri \'none\'">' +
      '<script src="store.js"></script>', { flag: "wx" });
    const env = { ...process.env };
    for (const key of ["NODE_OPTIONS", "ELECTRON_RUN_AS_NODE", "ELECTRON_EXTRA_LAUNCH_ARGS"]) delete env[key];
    for (const phase of ["write", "restart"]) {
      const result = spawnSync(require("electron"), [__filename, root, phase], {
        env, windowsHide: true, encoding: "utf8"
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout.includes("verified-" + phase), result.stderr || "Incomplete " + phase);
    }
    console.log("PASS: committed data survived an Electron restart, interrupted writes rolled back, and reset cleared all stores.");
  } finally {
    fs.rmSync(checkedRoot(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
  }
  return;
}

const { app, BrowserWindow, session } = require("electron");
const root = checkedRoot(process.argv[2]);
const phase = process.argv[3];
assert.ok(phase === "write" || phase === "restart");
const profile = path.join(root, "profile");
const page = path.join(root, "test.html");
// Windows may expand a short TEMP path when Chromium reads it.
const permitted = new Set([page, path.join(root, "store.js")].map(f => fs.realpathSync.native(f)));
function allowed(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "file:" && !parsed.host &&
      permitted.has(fs.realpathSync.native(fileURLToPath(parsed)));
  } catch {
    return false;
  }
}
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");
app.on("window-all-closed", () => {});

async function check() {
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: !allowed(details.url) });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  session.defaultSession.on("will-download", e => e.preventDefault());
  const win = new BrowserWindow({ show: false, webPreferences: {
    nodeIntegration: false, contextIsolation: true, sandbox: true, devTools: false, backgroundThrottling: false
  } });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  const evaluate = code => win.webContents.executeJavaScript(code);
  const open = async () => {
    await win.loadFile(page);
    assert.equal(await evaluate("location.protocol"), "file:");
    await evaluate([
      'window.run = (action, mode = "readwrite") => personalStore.personalTxn(',
      '  new AbortController().signal, ["candidates", "episodes", "meta"], mode, action);',
      'window.read = () => run(async db => Promise.all([',
      '  personalStore.idbResult(db.candidates.getAll()),',
      '  personalStore.idbResult(db.episodes.index("timestamp").getAll()),',
      '  personalStore.idbResult(db.meta.getAll())',
      ']), "readonly"); void 0;'
    ].join("\n"));
  };
  await open();
  const committed = [[{ revision: 1 }], [{ timestamp: 10 }], ["migrated"]];
  if (phase === "write") {
    assert.deepEqual(await evaluate("read()"), [[], [], []]);
    await evaluate([
      'run(async db => {',
      '  db.candidates.put({ revision: 1 }, "batch");',
      '  db.episodes.put({ timestamp: 10 }, "e1");',
      '  db.meta.put("migrated", "marker");',
      '})'
    ].join("\n"));
    const interrupted = await evaluate([
      'run(async db => {',
      '  db.candidates.put({ revision: 2 }, "batch");',
      '  db.episodes.put({ timestamp: 20 }, "e2");',
      '  await personalStore.idbResult(db.meta.clear());',
      '  throw Error("simulated-interruption");',
      '}).then(() => "unexpected-commit", error => error.message)'
    ].join("\n"));
    assert.equal(interrupted, "simulated-interruption");
    assert.deepEqual(await evaluate("read()"), committed);
  } else {
    // No initialization writes here. The only possible source is process A.
    assert.deepEqual(await evaluate("read()"), committed);
    await evaluate("personalStore.erasePersonalStore()");
    await open();
    assert.deepEqual(await evaluate("read()"), [[], [], []]);
  }
  win.destroy();
  console.log("verified-" + phase);
}

const watchdog = setTimeout(() => {
  console.error("Timed out in isolated " + phase + " process");
  app.quit();
}, 30000);
app.whenReady().then(check).catch(error => console.error(error)).finally(() => {
  clearTimeout(watchdog);
  app.quit();
});
