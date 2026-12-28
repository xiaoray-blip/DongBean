// node scripts/test-discovery-carrier.cjs
// Compare the desktop top-level guest and the browser iframe using identical HTTP responses.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

if (!process.versions.electron) {
  const { spawnSync } = require("node:child_process");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dongbean-carrier-"));
  try {
    const run = spawnSync(require("electron"), [__filename, dir], {
      stdio: "inherit", windowsHide: true, timeout: 30000
    });
    if (run.error) throw run.error;
    process.exitCode = run.status ?? 1;
  } finally {
    assert.equal(path.dirname(dir), os.tmpdir());
    assert.match(path.basename(dir), /^dongbean-carrier-[A-Za-z0-9]{6}$/);
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 9, retryDelay: 200 });
  }
  return;
}

const { app, BrowserWindow, session } = require("electron");
const dir = process.argv[2];
assert.equal(path.dirname(dir), os.tmpdir());
assert.match(path.basename(dir), /^dongbean-carrier-[A-Za-z0-9]{6}$/);
app.setPath("userData", dir);
app.setPath("sessionData", dir);
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND, EXCLUDE 127.0.0.1");

const cases = new Map([
  ["/plain", {}],
  ["/deny", { "X-Frame-Options": "DENY" }],
  ["/ancestors", { "Content-Security-Policy": "frame-ancestors 'none'" }]
]);
const requests = [];
const server = http.createServer((req, res) => {
  const headers = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" };
  if (req.url === "/") return res.writeHead(200, headers).end("<!doctype html><body></body>");
  if (!cases.has(req.url)) return res.writeHead(404).end();
  requests.push(req.url);
  res.writeHead(200, { ...headers, ...cases.get(req.url) });
  res.end("<!doctype html><main>Visible content " + req.url + "</main>");
});

// Runs in the test host. Same-origin pages allow a direct read of the control
// iframe. A denied frame may still fire load with a browser-generated error page.
async function inspect(url) {
  const visible = doc => {
    const node = doc?.querySelector("main");
    const rect = node?.getBoundingClientRect();
    return rect?.width > 0 && rect.height > 0 ? node.innerText : null;
  };
  const frame = document.createElement("iframe");
  const guest = document.createElement("webview");
  guest.style.cssText = "width:400px;height:220px";
  const frameText = new Promise(resolve => {
    frame.onload = () => resolve(visible(frame.contentDocument));
  });
  const guestText = new Promise((resolve, reject) => {
    guest.addEventListener("did-fail-load", event => reject(new Error(event.errorDescription)));
    guest.addEventListener("dom-ready", () => {
      if (guest.getURL() === url) resolve(guest.executeJavaScript("(" + visible.toString() + ")(document)"));
    });
  });
  frame.src = url;
  guest.src = url;
  document.body.append(frame, guest);
  try {
    return await Promise.all([frameText, guestText]);
  } finally {
    frame.remove();
    guest.remove();
  }
}

async function main() {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const origin = "http://127.0.0.1:" + server.address().port;
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    done({ cancel: new URL(details.url).origin !== origin });
  });
  const win = new BrowserWindow({ show: false, webPreferences: {
    webviewTag: true, webSecurity: true, sandbox: true, contextIsolation: true, backgroundThrottling: false
  } });
  const policyMessages = [];
  win.webContents.on("console-message", (_event, _level, message) => {
    if (/X-Frame-Options|frame-ancestors/i.test(message)) policyMessages.push(message);
  });
  await win.loadURL(origin + "/");
  for (const route of cases.keys()) {
    const [iframe, webview] = await win.webContents.executeJavaScript(
      "(" + inspect.toString() + ")(" + JSON.stringify(origin + route) + ")"
    );
    const expected = "Visible content " + route;
    assert.equal(requests.filter(pathname => pathname === route).length, 2, route);
    assert.equal(webview, expected, route + " webview");
    assert.equal(iframe, route === "/plain" ? expected : null, route + " iframe");
  }
  assert.ok(policyMessages.some(m => /X-Frame-Options/i.test(m)), "missing X-Frame-Options denial");
  assert.ok(policyMessages.some(m => /frame-ancestors/i.test(m)), "missing CSP denial");
  console.log("PASS: control visible in both, X-Frame-Options DENY and CSP frame-ancestors 'none' visible only in webview.");
}

app.whenReady().then(main).then(() => app.exit(0)).catch(error => { console.error(error); app.exit(1); });
app.on("quit", () => server.close());
