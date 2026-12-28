const assert = require("node:assert/strict");
const { runPersonalHarness } = require("./personal-harness.cjs");

runPersonalHarness({
  modules: {
    React: "node_modules/react/index.js", client: "node_modules/react-dom/client.js",
    base: "src/index.css", locale: "src/lib/appLocale.ts", settingsStyle: "src/components/WorkspaceSettings.css",
    view: "src/components/LearningSettings.tsx"
  },
  async main({ evaluate }) {
    async function wait(condition) {
      for (let i = 0; i < 120; i++) {
        if (await evaluate(condition)) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.fail(condition + " timed out. " + await evaluate("root.innerText"));
    }
    const text = () => evaluate("root.innerText");
    const fits = async () => {
      assert.ok(await evaluate("root.scrollWidth <= root.clientWidth + 1 && [...root.querySelectorAll('button')].every(b=>b.scrollWidth <= b.clientWidth + 1)"),
        "narrow panel and controls should not overflow");
    };
    await evaluate(`
      const root = document.createElement("div");
      const panel = document.createElement("section");
      panel.className = "ws-settings";
      document.body.appendChild(panel);
      panel.appendChild(root);
      root.className = "ws-settings-body";
      root.style.width = "285px";
      const renderer = client.createRoot(root);
      const render = privateMode => renderer.render(React.createElement(view.LearningSettings,{ privateMode }));
      const pick = selector => root.querySelector(selector);
      const toggle = () => pick("[data-learning-switch]");
      const action = name => pick('[data-learning-action="'+name+'"]');
      const press = name => action(name).click();
      const fill = value => {
        const el = pick("input");
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,value);
        el.dispatchEvent(new Event("input", { bubbles:true }));
      };
      const calls = [];
      const zero = {corpus:0,index:0,sample:0,pair:0,adapter:0,cache:0,eval:0};
      let statusValue = { available:true, granted:false, active:false, since:null,
        counts:{ corpus:4,index:3,sample:2,pair:1,adapter:1,cache:6,eval:7 },bytes:1536 };
      let mode = "", release;
      const response = () => structuredClone(statusValue);
      window.playmateDesktop = { learning: async (type,host) => {
        calls.push([type,host]);
        const step = mode;
        mode = "";
        if (step === "cancel") return null;
        if (step === "malformed") return {...statusValue, counts:{...zero, corpus:"private.example/full-page?raw=secret"}};
        if (step === "error") throw new Error("private.example/full-page?raw=secret");
        if (step === "pending") {
          const late = response();
          return new Promise(resolve => { release = () => resolve(late); });
        }
        if (type === "grant") statusValue = {...statusValue,granted:true,active:true,since:Date.now()};
        if (type === "revoke") statusValue = {...statusValue,granted:false,active:false,since:null};
        if (type === "removeHost") statusValue = {...statusValue,counts:{...statusValue.counts,corpus:1},bytes:1024};
        if (type === "clear") statusValue = {...statusValue,granted:false,active:false,since:null,counts:zero,bytes:0};
        if (type === "restore") statusValue = {...statusValue,counts:{...zero,corpus:1},bytes:4096};
        return response();
      }};
      render(true);
    `);
    await wait('!!pick("[data-learning-private]")');
    assert.deepEqual(await evaluate("calls"), []);
    assert.equal(await evaluate("!!toggle()"), false);
    await evaluate("render(false)");
    await wait('toggle()?.getAttribute("aria-checked")==="false" && !toggle().disabled');
    assert.equal(await evaluate("calls.map(c=>c[0]).join()"), "status");
    await evaluate("toggle().click()");
    await wait('!!action("grant")');
    const message = await text();
    for (const word of ["公开", "隐私", "表单", "键盘", "登录", "learning", "撤销", "删除"]) assert.ok(message.includes(word), word);
    assert.equal(await evaluate("calls.length"), 1, "the disclosure must precede consent");
    await fits();
    await evaluate('press("cancel")');
    await wait('!action("grant")');
    assert.equal(await evaluate("calls.length"), 1);
    await evaluate("mode='cancel';toggle().click()");
    await wait('!!action("grant")');
    await evaluate('press("grant")');
    await wait('calls.length === 2 && !action("grant") && !toggle().disabled');
    assert.equal(await evaluate("toggle().getAttribute('aria-checked')"), "false", "native cancellation cannot enable learning");
    await evaluate("toggle().click()");
    await wait('!!action("grant")');
    await evaluate('press("grant")');
    await wait('toggle().getAttribute("aria-checked")==="true" && !toggle().disabled');
    await evaluate('pick("[data-learning-management]").click()');
    await wait('!!pick("details[open]")');
    assert.equal(await evaluate("root.querySelectorAll('dd').length"),7);
    assert.match(await text(),/1[.]5\s*KiB/);
    assert.ok(await evaluate("action('restore').disabled"));
    await evaluate('mode="pending";press("backup")');
    await wait('typeof release==="function"');
    await evaluate("toggle().click()");
    await wait('calls.at(-1)[0]==="revoke" && toggle().getAttribute("aria-checked")==="false"');
    await evaluate("release();void 0");
    await wait('!toggle().disabled');
    assert.equal(await evaluate("toggle().getAttribute('aria-checked')"),"false","late action must not undo revoke");

    for (const host of ["https://private.example/a?secret", "a.example:123", "user@a.example", "127.0.0.1",
      "x.local", "internal", "x.lan", "foo..example", "*.example", "bad-!.example",
      "x.3example", "a.intranet", "a.private", "a.home", "a.localdomain", "a.corp", "a.arpa",
      "a.onion", "a.invalid", "K.example", " ".repeat(260) + "article.example"]) {
      await evaluate('fill('+JSON.stringify(host)+')');
      await evaluate('press("removeHost")');
      assert.equal(await evaluate('!!action("confirm")'),false,host);
    }
    assert.equal(await evaluate('calls.some(c=>c[0]==="removeHost")'),false);
    await evaluate('fill("  WWW.News.Example.  ")');
    await evaluate('press("removeHost")');
    await wait('!!action("confirm")');
    assert.match(await text(),/子域/);
    assert.equal(await evaluate('calls.some(c=>c[0]==="removeHost")'),false);
    await evaluate('press("confirm")');
    await wait('calls.at(-1)[0] === "removeHost" && !action("confirm")');
    assert.deepEqual(await evaluate("calls.at(-1)"), ["removeHost","www.news.example"]);
    await evaluate('mode="error";press("backup")');
    await wait('!!pick("[role=alert]")');
    assert.doesNotMatch(await text(),/private[.]example|raw|secret/);
    await evaluate('press("clear")');
    await wait('!!action("confirm")');
    await evaluate('press("cancel")');
    await wait('!action("confirm")');
    assert.equal(await evaluate('calls.some(c=>c[0]==="clear")'),false);
    await evaluate('press("clear")');
    await wait('!!action("confirm")');
    await evaluate('press("confirm")');
    await wait('calls.at(-1)[0]==="clear" && !action("confirm")');
    assert.ok(await evaluate("action('restore').disabled"),"an empty library still needs active permission");
    await evaluate("toggle().click()");
    await wait('!!action("grant")');
    await evaluate('press("grant")');
    await wait('!action("restore").disabled');
    await evaluate('mode="cancel";press("restore")');
    await wait('calls.at(-1)[0]==="restore" && !action("restore").disabled');
    await evaluate('press("restore")');
    await wait('action("restore").disabled && !action("backup").disabled');
    assert.equal(await evaluate("toggle().getAttribute('aria-checked')"),"true");
    await evaluate("render(true)");
    await wait('!!pick("[data-learning-private]")');

    await evaluate(`
      root.style.width="250px";
      locale.setAppLocale("en-US", {resetPool:false,persistedFromUser:true});
      statusValue = {...statusValue,available:false,active:false};
      render(false)
    `);
    await wait('!!toggle() && !toggle().disabled');
    assert.match(await text(),/not yet available/i);
    await evaluate("toggle().click()");
    await wait('toggle().disabled && toggle().getAttribute("aria-checked")==="false"');
    await evaluate('pick("[data-learning-management]").click()');
    await wait('!!pick("details[open]")');
    assert.match(await text(), /Windows/);
    await fits();
    assert.ok(await evaluate("action('restore').disabled"));
    await evaluate('press("backup")');
    await wait('calls.at(-1)[0] === "backup" && !action("backup").disabled');
    await fits();
    await evaluate("render(true)");
    await wait('!!pick("[data-learning-private]")');
    await evaluate('mode="pending"; release=undefined; render(false)');
    await wait('typeof release==="function"');
    await evaluate("render(true)");
    await wait('!!pick("[data-learning-private]")');
    await evaluate("release();void 0");
    assert.equal(await evaluate('!!toggle() || !!pick("details")'),false);
    assert.doesNotMatch(await text(),/KiB|learning folder/);
    await evaluate('mode="malformed";statusValue={...statusValue,available:true};render(false)');
    await wait('!!action("status") && !!pick("[role=alert]")');
    assert.doesNotMatch(await text(), /private[.]example|secret/);
    await evaluate('press("status")');
    await wait('!!toggle() && !toggle().disabled');
    await evaluate("toggle().click()");
    await wait('!!action("grant")');
    const info = await text();
    for (const word of ["public", "Private", "forms", "keystrokes", "signed-in", "learning", "withdraw", "Delete"]) {
      assert.ok(info.includes(word),word);
    }
    await fits();
    // Recovery from an unreadable vault must not require resetting other settings.
    await evaluate('render(true)');
    await wait('!!pick("[data-learning-private]")');
    await evaluate('mode="error"; render(false)');
    await wait('!!action("status") && !!pick("[role=alert]")');
    assert.ok(await evaluate('!!action("clear")'), "failure view should offer a learning-only reset");
    assert.doesNotMatch(await text(), /private[.]example|secret/);
    const beforeRecovery = await evaluate("calls.length");
    await evaluate('press("clear")');
    await wait('!!action("confirm")');
    assert.match(await text(), /permanently/i);
    await fits();
    await evaluate('press("cancel")');
    await wait('!action("confirm") && !!action("status")');
    assert.equal(await evaluate("calls.length"), beforeRecovery, "cancel must not delete anything");
    await evaluate('press("clear")');
    await wait('!!action("confirm")');
    await evaluate('press("confirm")');
    await wait('toggle()?.getAttribute("aria-checked")==="false" && action("backup").disabled');
    assert.deepEqual(await evaluate("calls.slice(" + beforeRecovery + ").map(c=>c[0])"), ["clear"]);
    console.log("PASS: vault recovery, disclosure, native cancellation, immediate revoke, private teardown, host and full deletion, empty restore and bilingual small screens.");
  }
});
