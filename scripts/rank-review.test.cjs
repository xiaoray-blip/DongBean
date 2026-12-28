const assert = require("node:assert/strict");
const { runPersonalHarness } = require("./personal-harness.cjs");

runPersonalHarness({
  modules: {
    React:"node_modules/react/index.js", client:"node_modules/react-dom/client.js",
    base:"src/index.css", locale:"src/lib/appLocale.ts", settings:"src/components/WorkspaceSettings.css",
    full:"src/components/LearningSettings.tsx", view:"src/components/RankReview.tsx"
  },
  async main({evaluate}) {
    async function wait(condition) {
      for (let i=0; i<120; i++) {
        if (await evaluate(condition)) return;
        await new Promise(resolve => setTimeout(resolve,25));
      }
      assert.fail(condition+" timed out. "+await text());
    }
    const text = () => evaluate("root.innerText");
    const press = action => evaluate('button("' + action + '").click()');
    const fits = async () => assert.ok(await evaluate(
      "[root,...root.querySelectorAll('button,dl,dd,summary,div,p')].every(el=>el.scrollWidth<=el.clientWidth+1)"
    ),"a narrow panel must not need horizontal scrolling");
    await evaluate(`
      const body=document.createElement("section");
      const panel=document.createElement("section");
      panel.className="ws-settings";
      document.body.appendChild(panel);
      panel.appendChild(body);
      body.className="ws-settings-body";
      body.style.width="262px";
      const root=document.createElement("div");
      root.className="settings-card learning-settings";
      body.appendChild(root);
      const renderer=client.createRoot(root);
      const mount=()=>renderer.render(React.createElement(view.RankReview));
      const pick=selector=>root.querySelector(selector);
      const toggle=()=>pick("[data-rank-review]").click();
      const button=action=>pick('[data-rank-action="'+action+'"]');
      const metric=name=>pick('[data-rank-metric="'+name+'"]')?.textContent;
      const calls=[];
      const empty={samples:0,train:0,holdout:0,baseline:null,accuracy:null,lower:null,upper:null,eligible:false,trained:false};
      const ready={...empty,samples:130,train:50,holdout:10};
      const trained={...ready,trained:true,eligible:true,baseline:0.4,accuracy:0.6,lower:0.025,upper:0.4};
      let summary=empty, mode="", release;
      const before=JSON.stringify([localStorage,sessionStorage]);
      window.playmateDesktop={ranking:async action=>{
        calls.push(action);
        if (!["status","train","discard"].includes(action)) throw Error("Unexpected action");
        const step=mode;
        mode="";
        if (step==="pending") return new Promise(resolve=>{release=resolve;});
        if (step==="unavailable") return null;
        if (step==="error") throw Error("https://private.example/rawSecret");
        if (action==="train") summary=trained;
        if (action==="discard") summary=ready;
        return summary;
      }};
      mount();
    `);
    await wait('!!pick("[data-rank-review]")');
    assert.deepEqual(await evaluate("calls"),[],"collapsed panel should do no work");
    await evaluate("toggle()");
    await wait('!!button("train") && !button("status").disabled');
    assert.deepEqual(await evaluate("calls"),["status"]);
    assert.ok(await evaluate('button("train").disabled'));
    assert.equal(await evaluate('metric("accuracy")'),"—");
    assert.equal(await evaluate('metric("baseline")'),"—");
    assert.equal(await evaluate('metric("interval")'),"—");
    assert.match(await text(),/50/);
    assert.doesNotMatch(await text(), /0%/);
    await fits();
    await evaluate("summary={...ready,train:49}");
    await press("status");
    await wait('metric("train")==="49"');
    assert.ok(await evaluate('button("train").disabled'));
    await evaluate("summary=ready");
    await press("status");
    await wait('button("train") && !button("train").disabled');
    assert.equal(await evaluate('metric("holdout")'),"10");
    assert.equal(await evaluate('metric("baseline")'),"—");
    assert.equal(await evaluate('metric("accuracy")'),"—");
    assert.deepEqual(await evaluate("calls"),["status","status","status"],"training is opt-in even at 50");
    for (const token of ["空闲","本机","CPU","离线","线上"]) assert.ok((await text()).includes(token),token);
    await evaluate('mode="pending"');
    await press("train");
    await wait('typeof release==="function"');
    assert.ok(await evaluate('button("train").disabled && button("status").disabled'));
    await press("train");
    assert.equal(await evaluate('calls.filter(a=>a==="train").length'),1);
    await evaluate('summary=trained;release(summary);void 0');
    await wait('!!button("discard") && !button("discard").disabled');
    assert.ok(await evaluate('button("train").disabled'),"the same snapshot is already trained");
    assert.equal(await evaluate('metric("baseline")'),"40%");
    assert.equal(await evaluate('metric("accuracy")'),"60%");
    assert.match(await evaluate('metric("interval")'),/\+2\.5.*\+40/);
    assert.match(await text(), /百分点/);
    assert.match(await text(), /线上.*关闭|未启用.*线上/);
    assert.ok(await evaluate('!!pick("[data-rank-eligible]")'));
    await fits();

    await evaluate('summary={...trained,lower:-0.08,upper:0.23,eligible:false}');
    await press("status");
    await wait('metric("interval")?.includes("-8")');
    assert.equal(await evaluate('!!pick("[data-rank-eligible]")'),false);
    await press("discard");
    await wait('!!button("confirm")');
    assert.match(await text(), /保留.*样本|不会.*样本/);
    await press("cancel");
    await wait('!button("confirm")');
    assert.equal(await evaluate("calls.includes('discard')"),false);
    await press("discard");
    await wait('!!button("confirm")');
    await press("confirm");
    await wait('!button("discard") && !button("status").disabled');
    assert.equal(await evaluate("calls.at(-1)"),"discard");
    assert.equal(await evaluate('metric("samples")'),"130");
    assert.equal(await evaluate('metric("accuracy")'),"—");
    for (const invalid of [
      '{...ready,samples:"rawSecret"}','{...trained,accuracy:1.4}',
      '{...trained,lower:-0.5}', '{...trained,lower:0.8,upper:0.5}',
      '{...trained,lower:null,upper:null}'
    ]) {
      await evaluate('summary='+invalid);
      await press("status");
      await wait('!!pick("[role=alert]") && !button("status").disabled');
      assert.equal(await evaluate('!!button("train") || !!button("discard")'),false);
      assert.doesNotMatch(await text(),/rawSecret|60%/);
    }
    await evaluate('summary=ready;mode="error"');
    await press("status");
    await wait('!!pick("[role=alert]") && !button("status").disabled');
    assert.doesNotMatch(await text(), /private|rawSecret/);
    await press("status");
    await wait('!!button("train") && !button("train").disabled');
    await evaluate('mode="pending";release=undefined');
    await press("train");
    await wait('typeof release==="function"');
    await evaluate("release(ready);void 0");
    await wait('!!pick("[data-rank-insufficient]") && !button("train").disabled');
    await evaluate('mode="unavailable"');
    await press("train");
    await wait('!!pick("[data-rank-unavailable]") && !button("status").disabled');
    assert.equal(await evaluate('!!button("train") || !!metric("baseline")'),false);
    await press("status");
    await wait('!!button("train") && !button("train").disabled');

    // Private mode unmounts this component, invalidating even an in-flight fit.
    await evaluate('mode="pending";release=undefined');
    await press("train");
    await wait('typeof release==="function"');
    await evaluate("renderer.render(null)");
    await wait('!root.innerText');
    await evaluate(`
      body.style.width="240px";
      locale.setAppLocale("en-US",{resetPool:false,persistedFromUser:true});
      summary=empty;
      mount();
    `);
    await wait('!!pick("[data-rank-review]")');
    await evaluate("toggle()");
    await wait('metric("samples")==="0"');
    await evaluate("release(trained);void 0");
    assert.equal(await evaluate('metric("accuracy")'),"—");
    assert.equal(await evaluate('!!button("discard")'),false);
    assert.match(await text(),/50/);
    await fits();
    await evaluate('summary={...trained,lower:0,eligible:false}');
    await press("status");
    await wait('!!button("discard")');
    assert.equal(await evaluate('!!pick("[data-rank-eligible]")'),false);
    assert.match(await text(),/offline/i);
    assert.match(await text(),/percentage points/i);
    await fits();
    await press("discard");
    await wait('!!button("confirm")');
    assert.match(await text(),/samples/i);
    await fits();
    await evaluate("toggle()");
    await wait('!pick("details[open]")');
    await evaluate("toggle()");
    await wait('!!button("discard")');
    assert.equal(await evaluate('!!button("confirm")'),false);
    await evaluate(`
      const settings = privateMode => renderer.render(React.createElement(full.LearningSettings,{privateMode}));
      const counts={corpus:0,index:0,sample:0,pair:0,adapter:0,cache:0,eval:0};
      let active=false;
      window.playmateDesktop.learning=async()=>({active,granted:active,available:true,since:null,counts,bytes:0});
      settings(false);
    `);
    await wait('!!pick("[data-learning-switch]")');
    assert.equal(await evaluate('!!pick("[data-rank-review]")'),false,"no panel without active consent");
    await evaluate("settings(true)");
    await wait('!!pick("[data-learning-private]")');
    await evaluate("active=true;settings(false)");
    await wait('!!pick("[data-rank-review]")');
    await evaluate('mode="pending";release=undefined;toggle()');
    await wait('typeof release==="function"');
    const beforePrivate=await evaluate("calls.length");
    await evaluate("settings(true)");
    await wait('!!pick("[data-learning-private]")');
    await evaluate("release(trained);void 0");
    assert.equal(await evaluate('!!pick("[data-rank-review]") || !!button("train")'),false);
    assert.equal(await evaluate("calls.length"),beforePrivate);
    assert.ok(await evaluate("before===JSON.stringify([localStorage,sessionStorage])"));
    console.log("PASS: opt-in offline training threshold, measured holdout scores, rejection and retry, removal, private teardown and bilingual small screens.");
  }
});
