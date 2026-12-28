// Real Chromium IndexedDB under an isolated file:// origin, like packaged Electron.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { buildSync } = require("esbuild");

function runPersonalHarness({ modules, main }) {
  if (!process.versions.electron) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dongbean-personal-"));
    try {
      const result = spawnSync(require("electron"), [require.main.filename, root], {
        stdio: "inherit", timeout: 90000, windowsHide: true
      });
      if (result.error) throw result.error;
      process.exitCode = result.status ?? 1;
    } finally {
      assert.equal(path.dirname(root), os.tmpdir());
      assert.match(path.basename(root), /^dongbean-personal-[\w-]{6}$/);
      fs.rmSync(root, { recursive:true, force:true, maxRetries:10, retryDelay:200 });
    }
    return;
  }
  const { app, BrowserWindow, session } = require("electron");
  const root = path.resolve(process.argv[2]);
  assert.equal(path.dirname(root), os.tmpdir());
  assert.match(path.basename(root), /^dongbean-personal-[\w-]{6}$/);
  app.setPath("userData",root);
  app.commandLine.appendSwitch("disable-background-networking");
  app.disableHardwareAcceleration();
  app.on("window-all-closed", () => {});
  app.whenReady().then(async () => {
    const page = path.join(root,"test.html");
    const contents = Object.entries(modules).map(([name,source],i) =>
      "import * as m"+i+" from "+JSON.stringify("./"+source)+";window["+JSON.stringify(name)+"]=m"+i+";").join("\n");
    buildSync({ stdin:{ contents,resolveDir:path.resolve(__dirname,".."),loader:"ts" },
      bundle:true, jsx:"automatic", platform:"browser",format:"iife", target:"chrome120",
      define:{ "import.meta.env":"{}" }, outfile:path.join(root,"test.js") });
    fs.writeFileSync(page,'<!doctype html><meta charset="utf-8">' +
      (fs.existsSync(path.join(root,"test.css")) ? '<link rel="stylesheet" href="test.css">' : '') +
      '<script src="test.js"></script>');
    session.defaultSession.webRequest.onBeforeRequest((details,done) => done({ cancel:!details.url.startsWith("file:") }));
    let window;
    async function reload() {
      if (window) window.destroy();
      window = new BrowserWindow({ show:false, webPreferences:{
        sandbox:true, nodeIntegration:false, contextIsolation:true, backgroundThrottling:false
      }});
      window.webContents.on("console-message", (_e,level,text) => { if (level >= 3) console.error(text); });
      await window.loadFile(page);
      for (const name of Object.keys(modules)) {
        assert.equal(await evaluate("typeof window["+JSON.stringify(name)+"]"),"object",name);
      }
    }
    function evaluate(code) { return window.webContents.executeJavaScript(code); }
    await reload();
    await main({ evaluate, reload });
    window.destroy();
    app.exit(0);
  }).catch(error=>{ console.error(error);app.exit(1); });
}
module.exports = {runPersonalHarness};
