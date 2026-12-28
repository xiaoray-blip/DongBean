const assert = require("node:assert/strict");
const { runPersonalHarness } = require("./personal-harness.cjs");

runPersonalHarness({
  modules: {
    React:"node_modules/react/index.js", client:"node_modules/react-dom/client.js",
    view:"src/components/ExposurePanel.tsx", logger:"src/lib/exposureLog.ts"
  },
  async main({evaluate}) {
    await evaluate(`
      const root=document.createElement("div");
      document.body.appendChild(root);
      root.style.width="310px";
      const renderer=client.createRoot(root);
      const render = privateMode => renderer.render(React.createElement(view.ExposurePanel,{privateMode}));
      const signal=new AbortController().signal;
      logger.openExposureLog(signal);
      const id=crypto.randomUUID();
      logger.logExposure({eventId:id,sid:crypto.randomUUID(),ts:Date.now(),pos:1,host:"secret.example",
        theme:"dev",state:"balanced",band:"core",score:75,policy:"rank-v9",arm:"base",
        experiment:false,independent:false,origin:"pool",choices:["secret.example"],probabilities:[1],pExpose:1});
      logger.finishExposure(id,{label:"pos",activeMs:46000,dwellMs:48000,scroll:.7});
      render(false)
    `);
    async function wait(test) {
      for(let i=0;i<100;i++) {
        if(await evaluate(test))return;
        await new Promise(done=>setTimeout(done,40));
      }
      assert.fail(test+" "+await evaluate("root.innerText"));
    }
    const periods = '[data-exposure-period]';
    await wait('document.querySelector("[data-exposure-period=rolling]")!=null');
    const text=await evaluate("root.innerText");
    assert.match(text,/100(?:[.]0+)?\s*%/);
    assert.doesNotMatch(text,/secret\.example/);
    assert.ok(await evaluate("root.scrollWidth<=root.clientWidth+1"),"narrow panel overflow");
    await evaluate('document.querySelector("[data-exposure-weekly]").click()');
    await wait('document.querySelector("[data-exposure-period=weekly]")!=null');
    await evaluate("render(true)");
    await wait('!document.querySelector("'+periods+'")');
    assert.doesNotMatch(await evaluate("root.innerText"),/100(?:[.]0+)?\s*%/);
    console.log("PASS: Electron 310px evaluation panel, actual IndexedDB totals, weekly view, private teardown.");
  }
});
