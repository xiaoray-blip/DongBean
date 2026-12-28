// SPDX-License-Identifier: GPL-2.0-only
// Exercise the production settings dialog in a disposable Chromium profile.
// The real desktop answer-edit bridge is tested separately in learning-desktop.
const assert = require("node:assert/strict");
const { runPersonalHarness } = require("./personal-harness.cjs");

runPersonalHarness({
  modules: {
    React: "node_modules/react/index.js", client: "node_modules/react-dom/client.js",
    base: "src/index.css", profile: "src/lib/store.ts", discovery: "src/lib/crawlClientPolicy.ts",
    settings: "src/components/WorkspaceSettings.tsx"
  },
  async main({ evaluate }) {
    async function wait(condition) {
      for (let i = 0; i < 140; i++) {
        if (await evaluate(condition)) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      assert.fail("Settings timed out waiting for " + condition);
    }
    const section = async name => {
      await wait('!!tab("' + name + '")');
      await evaluate('tab("' + name + '").click()');
      await wait('tab("' + name + '")?.getAttribute("aria-pressed")==="true"');
    };
    const toggle = async name => {
      await wait('consent("' + name + '")?.disabled===false');
      await evaluate('consent("' + name + '").click()');
    };
    await evaluate(`
      const root = document.createElement("div");
      document.body.appendChild(root);
      const renderer = client.createRoot(root);
      const pick = selector => document.querySelector(selector);
      const tab = id => pick('[data-settings-section="' + id + '"]');
      const consent = key => pick('[data-consent="' + key + '"]');
      const launch = () => pick("[data-knowledge-open]");
      const action = key => pick('[data-knowledge-action="' + key + '"]');
      const search = () => pick("[data-resource-search]");
      const expansion = () => pick("[data-expand-index]");
      const close = () => renderer.render(null);
      const mount = () => renderer.render(React.createElement(settings.default, { onClose: close }));
      const fill = (node, value) => {
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value").set.call(node, value);
        node.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const entry = {id:"sample", title:"Source title", url:"https://archive.example/port",
        score:0.5, text:"Unique local excerpt"};
      const calls = [], network = [], opened = [], privacy = [], searches = [];
      let release, hold = false, allow = false, starts = 0, stops = 0, resetCalls = 0;
      window.confirm = () => allow;
      window.fetch = async () => { network.push("fetch"); throw Error("offline"); };
      window.addEventListener("dongbean:inside-link", event => opened.push(event.detail));
      window.playmateDesktop = {
        isDesktop: true,
        setWebProxy: async () => ({ok:true}),
        getWindowsSnapshot: async () => null,
        clearAssistSnapshotMemory: async () => {},
        setLearningPrivacy: async value => { privacy.push(value); },
        resetLearning: async () => { resetCalls++; return true; },
        crawlStatus: async () => ({running: starts>stops, pageCount:1, hostCount:1}),
        crawlStart: async seeds => { if (!seeds.length) throw Error("no seeds"); starts++; return {ok:true}; },
        crawlStop: async () => { stops++; },
        crawlSearch: async query => {
          searches.push(query);
          return [{url:"https://index.example/story",title:"Indexed fixture",host:"index.example",score:1,
            snippet:"sample",fetchedAt:Date.now()}];
        },
        knowledge: async (op, payload) => {
          calls.push([op,payload]);
          if (op==="query") return hold ? new Promise(resolve=>{release=resolve;}) : [entry];
          throw Error("unrequested knowledge action");
        }
      };
      const old = profile.freshState();
      const legacy = "dongbean-assistant-threads-v1";
      const before = JSON.stringify([{id:"sample",messages:[{role:"user",content:"Earlier chat"}]}]);
      localStorage.setItem(legacy, before);
      localStorage.setItem("playmate-harness-plugins-v1", "obsolete");
      localStorage.setItem("unrelated-setting", "keep");
      sessionStorage.setItem("db-pocket-v1:sample", "draft");
      old.sceneFromOs = true;
      old.windowsSignalsInBlend = true;
      old.realtimeCrawlerPrefs.enabled = true;
      old.webProxyPrefs = {...old.webProxyPrefs, enabled:true, proxyRules:"http://127.0.0.1:1"};
      old.homeBrowseLibrary.items.push({id:"old",href:"https://saved.example/",host:"saved.example",
        theme:"other",title:"Saved fixture",kind:"favorite",addedAt:Date.now()});
      localStorage.setItem(profile.PLAYMATE_USER_STORAGE_KEY, JSON.stringify(old));
      const saved = () => profile.loadState();
      const query = () => fill(pick(".local-knowledge input"), "private retrieval phrase");
      mount();
    `);
    await wait('!!pick("[data-workspace-settings][open]") && !!consent("proxy")');
    for (const field of ["privacyMode", "crawler", "proxy", "sceneFromOs", "windowsSignalsInBlend"]) {
      assert.equal(await evaluate('consent("' + field + '").checked'), false, field);
    }
    await section("resources");
    await wait("!!launch() && !!search() && !!expansion()");
    assert.equal(await evaluate("expansion().disabled && starts===0"), true);
    assert.equal(await evaluate('!!pick(\'[title="https://saved.example/"]\')'), true);
    assert.deepEqual(await evaluate("calls"), []);
    await evaluate('fill(search(), "Indexed fixture")');
    await evaluate('search().closest("form").requestSubmit()');
    await wait('!!pick(\'[title="https://index.example/story"]\')');
    assert.deepEqual(await evaluate("searches"), ["Indexed fixture"]);
    await evaluate("launch().click()");
    await wait('!!action("search") && !search()');
    await evaluate("query()");
    await evaluate('action("search").click()');
    await wait('!!action("source") && pick("blockquote")?.textContent===entry.text');
    assert.deepEqual(await evaluate("calls"), [["query", "private retrieval phrase"]]);
    assert.deepEqual(await evaluate("opened"), []);
    await evaluate('action("back").click()');
    await wait('!!search() && search().value==="Indexed fixture" && !pick("blockquote")');
    assert.ok(await evaluate("localStorage.getItem(legacy)===before"));
    await evaluate("launch().click()");
    await wait('!!action("search")');
    assert.equal(await evaluate('pick(".local-knowledge input").value'), "");
    await evaluate("hold=true;query()");
    await evaluate('action("search").click()');
    await wait('typeof release==="function"');
    await section("privacy");
    await toggle("privacyMode"); // cancelled
    assert.equal(await evaluate("saved().privacyMode"), false);
    await evaluate("allow=true");
    await toggle("privacyMode");
    await wait("saved().privacyMode && privacy.at(-1)===true");
    await section("resources");
    await evaluate("release([entry]);void 0");
    assert.equal(await evaluate('!!pick("blockquote") || !!launch() || !!search()'), false);
    await section("learning");
    await wait('!pick("[data-learning-switch]")');
    await section("privacy");
    await toggle("privacyMode");
    await wait("!saved().privacyMode");
    await toggle("crawler");
    await wait("saved().realtimeCrawlerPrefs.enabled && discovery.isRealtimeCrawlerClientEnabled()");
    await section("resources");
    await wait("!!expansion() && !expansion().disabled");
    assert.equal(await evaluate("starts"), 0);
    await evaluate("expansion().click()");
    await wait("starts===1");
    await section("privacy");
    await wait("stops===1");
    await toggle("sceneFromOs");
    await toggle("windowsSignalsInBlend");
    await toggle("proxy");
    await wait("saved().webProxyPrefs.enabled && !discovery.isRealtimeCrawlerClientEnabled()");
    await evaluate("close()");
    await wait('!pick("[data-workspace-settings]")');
    await evaluate("mount()");
    await wait('!!consent("sceneFromOs")');
    for (const field of ["crawler", "proxy", "sceneFromOs", "windowsSignalsInBlend"]) {
      assert.equal(await evaluate('consent("' + field + '").checked'), true, field);
    }
    await section("resources");
    await wait("!!expansion() && expansion().disabled");
    await evaluate("hold=false;launch().click()");
    await wait('!!action("search")');
    await evaluate("query()");
    await evaluate('action("search").click()');
    await wait('!!action("source")');
    await evaluate('action("source").click()');
    await wait('opened.length===1 && !pick("[data-workspace-settings]")');
    assert.deepEqual(await evaluate("opened"), ["https://archive.example/port"]);
    assert.equal(await evaluate("localStorage.getItem(legacy)"), await evaluate("before"));
    assert.doesNotMatch(await evaluate("JSON.stringify([localStorage,sessionStorage])"),
      /private retrieval phrase|Unique local excerpt|archive[.]example/);
    assert.deepEqual(await evaluate("network"), [], "local knowledge and settings never call an external provider");
    await evaluate("mount()");
    await wait('!!pick("[data-settings-reset]")');
    await evaluate('allow=false;pick("[data-settings-reset]").click()');
    assert.equal(await evaluate("saved().homeBrowseLibrary.items.length"), 1);
    assert.equal(await evaluate("resetCalls"), 0);
    await evaluate('allow=true;pick("[data-settings-reset]").click()');
    await wait("resetCalls===1 && saved().profileEpoch>0 && !localStorage.getItem(legacy)");
    assert.ok(await evaluate(`!localStorage.getItem("playmate-harness-plugins-v1") &&
      !sessionStorage.getItem("db-pocket-v1:sample") && localStorage.getItem("unrelated-setting")==="keep" &&
      !saved().homeBrowseLibrary.items.length && !saved().sceneFromOs && !saved().windowsSignalsInBlend &&
      !saved().realtimeCrawlerPrefs.enabled && !saved().webProxyPrefs.enabled`));
    console.log("PASS workspace settings, legacy grants, index scope, knowledge isolation, citations and reset.");
  }
});
