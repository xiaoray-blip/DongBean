"use strict";
// Run with node scripts/platform-smoke.cjs after npm run build:desktop.
// Two offline Electron processes share only a new, disposable profile. No preload or engine.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const root = path.resolve(process.env.DONGBEAN_TEST_ROOT || path.join(__dirname, ".."));
const entry = path.join(root, "dist", "index.html");
const tmp = fs.realpathSync.native(os.tmpdir());
function checkedProfile(dir) {
  const real = fs.realpathSync.native(dir);
  assert.equal(path.dirname(real), tmp);
  assert.match(path.basename(real), /^dongbean-platform-[a-zA-Z0-9_-]{6}$/);
  assert.ok(!fs.lstatSync(dir).isSymbolicLink() && path.resolve(dir) === real);
  return real;
}
if (!process.versions.electron) {
  assert.ok(fs.existsSync(entry), "Build the desktop renderer first");
  const electron = require(require.resolve("electron", { paths: [root] }));
  const profile = checkedProfile(fs.mkdtempSync(path.join(tmp, "dongbean-platform-")));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  try {
    for (const phase of ["trial", "restart"]) {
      const result = spawnSync(electron, [__filename, profile, phase], {
        cwd: root, env, stdio: "inherit", windowsHide: true, timeout: 60000
      });
      if (result.error) throw result.error;
      assert.equal(result.status, 0, "Platform smoke failed during " + phase);
    }
  } finally {
    fs.rmSync(checkedProfile(profile), { recursive: true, maxRetries: 8, retryDelay: 150 });
  }
  return;
}

const { app, BrowserWindow, session } = require("electron");
const profile = checkedProfile(process.argv[2]);
const phase = process.argv[3];
assert.ok(phase === "trial" || phase === "restart");
app.setPath("userData", profile);
app.setPath("sessionData", profile);
app.enableSandbox();
app.commandLine.appendSwitch("disable-background-networking");
app.commandLine.appendSwitch("host-resolver-rules", "MAP * ~NOTFOUND");
app.commandLine.appendSwitch("no-proxy-server");
app.commandLine.appendSwitch("force-device-scale-factor", "1");
app.on("session-created", s => {
  s.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*", "ws://*/*", "wss://*/*"] },
    (_, done) => done({ cancel: true }));
  s.setPermissionRequestHandler((_wc, _perm, done) => done(false));
  s.setPermissionCheckHandler(() => false);
});

let win;
const errors = [];
const js = (fn, ...args) => win.webContents.executeJavaScript(
  "(" + fn.toString() + ")(..." + JSON.stringify(args) + ")"
);
async function wait(label, probe) {
  const deadline = Date.now() + 8500;
  do {
    if (errors.length) throw Error(errors.join("\n"));
    if (await probe()) return;
    await delay(45);
  } while (Date.now() < deadline);
  throw Error("Timed out waiting for " + label);
}
const visible = (selector, text = "") => wait(selector + " " + text, () => js((s, t) =>
  [...document.querySelectorAll(s)].some(el => el.getClientRects().length && !el.disabled &&
    el.textContent.includes(t)), selector, text));
const gone = selector => wait("no " + selector, () => js(s => !document.querySelector(s), selector));
async function click(selector, text = "") {
  await visible(selector, text);
  await js((s, t) => [...document.querySelectorAll(s)].find(el =>
    el.getClientRects().length && !el.disabled && el.textContent.includes(t)).click(), selector, text);
}
async function change(selector, value) {
  await visible(selector);
  await js((s, v) => {
    const el = document.querySelector(s);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, v);
    el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  }, selector, value);
  await wait(selector + " = " + value, () => js((s, v) => document.querySelector(s).value === v, selector, value));
}
const state = (trial, posture, envId) => visible(".pf-platform-root[data-trial=" + trial + "]" +
  (posture ? "[data-posture=" + posture + "]" : "") + (envId ? '[data-env-id="' + envId + '"]' : ""));
const saved = () => js(() => ({
  envs: JSON.parse(localStorage.getItem("dongbean_platform_saved_envs_v1") || "[]"),
  rules: JSON.parse(localStorage.getItem("dongbean_platform_adopted_rules_v1") || "[]")
}));
const figure = ".pf-habitat-figure";
const pose = mode => visible('canvas.pf-bean-3d[data-mode="' + mode + '"]');
const example = "env-example-workspace";
const home = "env-minimal-start";
async function intent(text) {
  await click(figure);
  await click(".pf-comp-quick-examples button", text);
  await gone(".pf-companion-panel");
}
async function drawer() {
  await js(() => window.dispatchEvent(new KeyboardEvent("keydown", {
    key: "k", code: "KeyK", ctrlKey: true, bubbles: true
  })));
  await visible(".pf-env-item");
}
async function workflow() {
  await visible(".pf-code-console", "8/8");
  await click(figure);
  await click(".pf-rhythm-pills button", "示范教学");
  await visible(".pf-demo-live");
  if (await js(() => !!document.querySelector(".pf-companion-panel"))) {
    await click(".pf-comp-head button", "收起");
  }
  await click(".pf-code-bench .pf-btn-primary", "运行仿真");
  await visible(".pf-demo-chain", "运行实验仿真");
  await click(".pf-code-bench button", "记入实验表");
  await click(".pf-exp-tabs button", "运行结果 (1)");
  await visible(".pf-snap-item", "8/8");
  await click(".pf-demo-live .pf-btn-primary", "整理为可检查工作流");
  await click(".pf-wf-pill button", "回看 2 步");
  const review = '.pf-demo-ribbon section[aria-label="示范步骤"]';
  await visible(review, "保存结果至表格");
  assert.equal(await js(s => document.querySelectorAll(s + " li").length, review), 2);

  // Record param=1, then change the editor to param=3. A replay must use the
  // recorded multiplier with the new stimulus, not copy the old 8/8 report.
  await change(".pf-inline-param input", "3");
  await click(".pf-code-bench button", "激励");
  const data = 'textarea[aria-label="RTL 激励 CSV"]';
  await visible(data);
  const original = await js(s => document.querySelector(s).value, data);
  const stimulus = "rst,en,a,b,expect_sum\n1,0,0,0,0\n0,1,2,3,";
  await change(data, stimulus + "6");
  await click(review + " button", "执行工作流");
  await visible(".pf-exp-tabs", "运行结果 (2)");
  await visible(".pf-snap-item:first-child", "2/2");
  await visible(".pf-snap-item:first-child code", "param=1");
  assert.equal(await js(() => document.querySelector(".pf-inline-param input").value), "3");
  const results = () => js(() => [...document.querySelectorAll(".pf-snap-item")].map(row => row.textContent));
  const successful = await results();
  assert.equal(successful.length, 2);
  await change(data, stimulus + "7");
  await click(review + " button", "执行工作流");
  await visible(".pf-toast", "未通过");
  assert.deepEqual(await results(), successful, "A failed replay changed the experiment log");
  await change(data, original);
  await change(".pf-inline-param input", "1");
  await click(".pf-code-bench button", "代码");
  await click(".pf-wf-pill button", "收起");
  console.log("PASS workflow review, replay using live stimulus and recorded parameter, failed run leaves both rows intact");
}
async function trial() {
  assert.deepEqual(await saved(), { envs: [], rules: [] });
  await pose("idle");
  await click(figure);
  await click(".pf-comp-head button", "隐藏形象");
  await state("none", "hidden");
  await gone(figure);
  await click(".pf-bean-hidden-dot");
  await state("none", "idle");
  await pose("idle");
  await click("[data-show-search]", "搜索与问答");
  await js(() => document.querySelector(".pf-omni-input").dispatchEvent(new KeyboardEvent("keydown", {
    key: "a", code: "KeyA", bubbles: true
  })));
  await state("none", "reading-quietly");
  await pose("read");
  if (!(await js(() => !!document.querySelector(".pf-omni-whisper")))) await click("[data-examples]", "看看示例");
  await click("button", "资料与计算示例");
  await state("none", null, example);
  await visible(".pf-swipe-title");
  const before = await js(() => document.querySelector(".pf-swipe-title").textContent);
  await click('.pf-swipe-arrow[aria-label="上一个方案"]');
  await wait("changed variant", () => js(t => document.querySelector(".pf-swipe-title").textContent !== t, before));
  await click(".pf-formula-block");
  await click(".pf-sel-pills button", "代入实验数据");
  await visible(".pf-sel-eval-res", "25 分钟");
  await change(".pf-sel-sliders input", "150");
  await visible(".pf-sel-eval-res", "30 分钟");
  await click(".pf-sel-pills button", "绘制函数图像");
  await visible(".pf-formula-svg polyline");
  await click(".pf-sel-head button");
  console.log("PASS hide/recall, example variant, live formula and plot");
  await workflow();

  await intent("我只想放松");
  await state("rhythm", "resting", example);
  await pose("rest");
  await click(".pf-trial-actions .pf-btn-rollback");
  await state("none", "idle", example);
  await pose("idle");
  await intent("切软件太麻烦");
  await click(".pf-prop-top .pf-btn-primary");
  await state("environment");
  await drawer();
  await click(".pf-env-item", "极简起点");
  await state("none", "idle", home);
  await gone(".pf-trial-bar");
  await intent("我只想放松");
  await state("rhythm", "resting");
  await click(".pf-trial-actions .pf-text-btn");
  await state("none", "resting");
  assert.deepEqual(await saved(), { envs: [], rules: [] });
  await win.loadFile(entry);
  await click("[data-haven-settings]");
  await click("[data-leave-guide]");
  await state("none", "idle", home);
  console.log("PASS quiet trial, rollback, navigation clears trial, session-only choice");

  if (!(await js(() => !!document.querySelector(".pf-omni-whisper")))) await click("[data-examples]", "看看示例");
  await click("button", "资料与计算示例");
  await state("none", null, example);
  await intent("切软件太麻烦");
  await visible(".pf-prop-top strong", "方案 A");
  await click(".pf-proposal-banner .pf-swipe-arrow", "›");
  await visible(".pf-prop-top strong", "方案 B");
  await click(".pf-prop-customize button");
  await state("component", "collaborating");
  await visible('.pf-platform-root[data-env-id^="proposal-b-"] .pf-applet-card');
  await gone(".pf-proposal-banner");
  assert.match(await js(() => document.querySelector(".pf-applet-trace")?.textContent || ""), /3\s*\/\s*3/);
  await click(".pf-applet-card .pf-btn-primary");
  await visible(".pf-applet-output", "1.20x");
  await change(".pf-applet-field:nth-child(1) input", "30");
  await change(".pf-applet-field:nth-child(2) input", "15");
  await click(".pf-applet-card .pf-btn-primary");
  await visible(".pf-applet-output", "2.00x");
  await visible(".pf-applet-output", "50.0%");
  await change(".pf-scope-select select", "personal-library");
  await click(".pf-trial-actions .pf-btn-primary");
  await state("none", null, example);
  await gone(".pf-applet-card");
  await checkLibrary();
  console.log("PASS plan B, verified 3/3, live QuickJS recalculation, applet-only save");
  // Leave an unanswered trial active through a full process restart.
  await intent("我只想放松");
  await state("rhythm", "resting");
  session.defaultSession.flushStorageData();
}
async function checkLibrary() {
  const { envs, rules } = await saved();
  assert.equal(envs.length, 1, "Only the new applet belongs in storage");
  assert.match(envs[0].id, /^library-/);
  assert.deepEqual(Object.values(envs[0].components).map(c => c.kind), ["dynamic-applet"]);
  assert.equal(rules.some(r => r.kind === "rest-quiet"), false, "Silence is not consent");
  return envs[0];
}
async function restart() {
  const library = await checkLibrary();
  await drawer();
  const names = await js(() => [...document.querySelectorAll(".pf-env-item b")].map(e => e.textContent));
  assert.equal(names.length, new Set(names).size, "Duplicate environments after restart");
  assert.ok(names.includes(library.name) && names.includes("极简起点") && names.includes("自由创造空间"));
  await click(".pf-env-item", library.name);
  await state("none", null, library.id);
  await visible(".pf-applet-card");
  assert.equal(await js(() => document.querySelectorAll("[data-component-id]").length), 1);
  await click(".pf-applet-card .pf-btn-primary");
  await visible(".pf-applet-output", "节省率");
  console.log("PASS restart, unanswered trial discarded, unique library item reopens alone");
}
async function main() {
  await app.whenReady();
  win = new BrowserWindow({
    width: 1440, height: 900, show: false, useContentSize: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-navigate", event => event.preventDefault());
  wc.on("console-message", event => {
    if (event.level === "error") errors.push(String(event.message).slice(0, 350));
  });
  wc.on("render-process-gone", (_event, details) => errors.push(details.reason));
  await win.loadFile(entry);
  if (phase === "trial") await click("[data-arrival-skip]");
  await click("[data-haven-settings]");
  await click("[data-leave-guide]");
  await state("none", "idle", home);
  assert.ok(await js(() => !window.dongBeanEngine && !window.require), "Unexpected host privileges");
  if (phase === "trial") await trial();
  else await restart();
  assert.deepEqual(errors, []);
}
main().then(() => 0, async error => {
  console.error(error);
  if (win && !win.isDestroyed()) {
    console.error(await js(() => document.body.innerText.slice(0, 1200)).catch(() => "Renderer unavailable"));
  }
  return 1;
}).then(code => {
  if (win && !win.isDestroyed()) win.destroy();
  app.exit(code);
});
