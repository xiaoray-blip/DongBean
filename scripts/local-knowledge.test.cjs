const assert = require("node:assert/strict");
const { runPersonalHarness } = require("./personal-harness.cjs");

runPersonalHarness({
  modules: {
    React:"node_modules/react/index.js", client:"node_modules/react-dom/client.js",
    base:"src/index.css", locale:"src/lib/appLocale.ts", settings:"src/components/WorkspaceSettings.css",
    view:"src/components/LocalKnowledge.tsx"
  },
  async main({ evaluate }) {
    async function wait(condition) {
      for (let i = 0; i < 120; i++) {
        if (await evaluate(condition)) return;
        await new Promise(resolve => setTimeout(resolve,25));
      }
      assert.fail(condition + " timed out. " + await text());
    }
    const text = () => evaluate("root.innerText");
    const press = name => evaluate('action("' + name + '").click()');
    const type = value => evaluate("fill(" + JSON.stringify(value) + ")");
    const fits = async () => assert.ok(await evaluate(
      "[root, ...root.querySelectorAll('button,section,blockquote,textarea,div')].every(el=>el.scrollWidth <= el.clientWidth + 1)"
    ), "narrow resource panel should not scroll horizontally");
    await evaluate(`
      const root = document.createElement("aside");
      const panel = document.createElement("section");
      panel.className = "ws-settings";
      document.body.appendChild(panel);
      panel.appendChild(root);
      root.className = "ws-settings-body";
      root.style.width = "250px";
      const renderer = client.createRoot(root);
      const pick = selector => root.querySelector(selector);
      const action = name => pick('[data-knowledge-action="'+name+'"]');
      const field = () => pick("input,textarea");
      const fill = value => {
        const el = field();
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,value);
        el.dispatchEvent(new Event("input",{bubbles:true}));
      };
      const calls = [], opened = [];
      const snapshot = () => JSON.stringify([localStorage,sessionStorage]);
      const before = snapshot();
      let closed = 0, release;
      const mount = () => renderer.render(React.createElement(view.LocalKnowledge, {
        onClose() { closed++;renderer.render(null); },onOpen(url,title) { opened.push([url,title]); }
      }));
      const url = "https://archive.example/" + "long".repeat(50);
      const first = {id:"first",title:"<img src=x> Article",url,text:"A quote <script>1</script> [link](bad)\\nline 2",score:0.7};
      let questions = [
        {id:"one",url,title:"Text 1",question:"Which port?"},
        {id:"two",url,title:"Text 2",question:"How deep is it?"}
      ];
      let report = {hits:0,total:0,recall:null};
      let mode = "";
      window.playmateDesktop = { knowledge: async (action,payload) => {
        calls.push([action,payload]);
        const step = mode;
        mode = "";
        if (step === "cancel") return null;
        if (step === "error") throw Error("https://private.example/?secret=123");
        if (step === "pending") return new Promise(resolve => { release=resolve; });
        if (step === "unsafe") return [{...first,url:"javascript:alert(0)"}];
        if (action === "query") return payload === "empty" ? [] : [first];
        if (action === "monthly") return questions;
        if (action === "report") return report;
        if (action === "confirm") return report = {hits:1,total:2,recall:0.5};
        throw Error("unexpected action " + action);
      }};
      mount();
    `);
    await wait('!!action("search")');
    assert.equal(await evaluate("calls.length"),0);
    assert.match(await text(),/本机/);
    assert.equal(await evaluate("field().maxLength"),300);
    for (const invalid of ["   ", "x".repeat(301)]) {
      await type(invalid);
      assert.ok(await evaluate('action("search").disabled'));
    }
    await type("  港口  ");
    await press("search");
    await wait('!!pick("blockquote")');
    assert.deepEqual(await evaluate("calls"),[["query","港口"]]);
    assert.ok(await evaluate("pick('blockquote').textContent === first.text && root.innerText.includes(url)"));
    assert.equal(await evaluate("!!pick('img,script,a')"),false);
    assert.deepEqual(await evaluate("opened"),[]);
    await fits();
    await press("source");
    assert.ok(await evaluate("opened.length === 1 && opened[0][0]===url && opened[0][1]===first.title"));
    await type("empty");
    assert.equal(await evaluate("!!pick('blockquote')"),false);
    await press("search");
    await wait('!!pick("[data-knowledge-empty]")');
    await type("new");
    for (const step of ["error","unsafe"]) {
      await evaluate("mode=" + JSON.stringify(step));
      await press("search");
      await wait('!!pick("[role=alert]") && !action("search").disabled');
      assert.doesNotMatch(await text(), /private|secret|javascript|alert\(/);
      assert.equal(await evaluate('!!action("source")'),false);
    }
    await evaluate('mode="pending"');
    await press("search");
    await wait('typeof release==="function"');
    await type("second");
    await press("search");
    await wait('!!pick("blockquote")');
    await evaluate('release([{...first,text:"stale"}]);void 0');
    await wait('pick("blockquote")?.textContent===first.text');
    await press("review");
    await wait('!!action("confirm")');
    assert.match(await text(),/个人信息/);
    assert.match(await text(),/R@5/);
    assert.doesNotMatch(await text(),/0%/);
    assert.ok(await evaluate('calls.some(c=>c[0]==="monthly") && calls.some(c=>c[0]==="report")'));
    assert.equal(await evaluate("field().value"),"Which port?");
    assert.equal(await evaluate("field().maxLength"),180);
    await fits();
    await press("skip");
    await wait('field()?.value==="How deep is it?"');
    for (const invalid of ["  ab  ", "x".repeat(181)]) {
      await type(invalid);
      assert.ok(await evaluate('action("confirm").disabled'));
    }
    for (const unsafe of ["sender@example.org", "https://demo.example/", "138 0000 0000", "line\nbreak", "x".repeat(25)]) {
      await type(unsafe);
      assert.ok(await evaluate('action("confirm").disabled && !!pick("[data-knowledge-sensitive]")'));
    }
    await type("  How deep is the port?  ");
    assert.equal(await evaluate('calls.some(c=>c[0]==="confirm")'),false);
    await evaluate('mode="error"');
    await press("confirm");
    await wait('!!pick("[role=alert]") && !action("confirm").disabled');
    assert.doesNotMatch(await text(), /private|secret/);
    assert.equal(await evaluate("field().value"),"  How deep is the port?  ");
    await press("confirm");
    await wait('root.innerText.includes("50%") && !action("confirm")');
    assert.deepEqual(await evaluate("calls.at(-1)"),["confirm",{id:"two",question:"How deep is the port?"}]);
    await fits();
    await press("find");
    await type("secret");
    await evaluate('mode="cancel"');
    await press("search");
    await wait('!!pick("[data-knowledge-unavailable]")');
    assert.equal(await evaluate('!!field() || !!action("source") || !!action("review")'),false);
    assert.doesNotMatch(await text(), /secret|Article|50%/);
    await press("back");
    await wait("closed===1 && !root.innerText");
    await evaluate(`
      locale.setAppLocale("en-US",{resetPool:false,persistedFromUser:true});
      mount()
    `);
    await wait('!!action("search")');
    assert.equal(await evaluate("field().value"),"");
    assert.match(await text(),/local/i);
    await fits();
    await press("review");
    await wait('!!action("confirm")');
    assert.match(await text(),/personal information/i);
    assert.match(await text(),/50%/);
    await fits();
    await evaluate('mode="pending";release=undefined');
    await press("confirm");
    await wait('typeof release==="function"');
    assert.ok(await evaluate('action("confirm").disabled && action("skip").disabled'));
    await evaluate('release(null);void 0');
    await wait('!!pick("[data-knowledge-unavailable]")');
    assert.doesNotMatch(await text(), /port|50%|archive/);
    await press("back");
    await wait("closed===2 && !root.innerText");
    await evaluate('questions=[];mode="error";mount()');
    await wait('!!action("review")');
    await press("review");
    await wait('!!action("retry") && !!pick("[role=alert]")');
    assert.doesNotMatch(await text(),/private|secret/);
    await press("retry");
    await wait('!!pick("[data-knowledge-empty]")');
    assert.match(await text(),/50%/);
    await press("find");
    await evaluate('mode="pending";release=undefined');
    await press("review");
    await wait('typeof release==="function"');
    const count = await evaluate("calls.length");
    await press("find");
    await evaluate("release(report);void 0");
    await wait('!!action("search")');
    assert.equal(await evaluate("calls.length"),count,"abandoned review must not request questions");
    await type("ignored");
    await evaluate('mode="pending";release=undefined');
    await press("search");
    await wait('typeof release==="function"');
    await press("back");
    await wait("closed===3 && !root.innerText");
    await evaluate('mount()');
    await wait('!!action("search")');
    await evaluate('release([first]);void 0');
    assert.equal(await evaluate("!!pick('blockquote') || !!field().value"),false);
    assert.ok(await evaluate("snapshot()===before"),"no chat history, saved searches or browser cache");
    console.log("PASS: local-only text search, citations, explicit monthly confirmation, R@5, stale results, revocation and narrow bilingual UI.");
  }
});
