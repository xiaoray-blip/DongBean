import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { QuickJSFFI } from "@jitl/quickjs-singlefile-browser-release-sync/ffi";
import loader from "@jitl/quickjs-singlefile-browser-release-sync/emscripten-module";
import {runJob22} from "../lib/dev22Engine";

self.onmessage = async e => {
  try {
    const result = await runJob22(e.data, () => newQuickJSWASMModuleFromVariant({
      type:"sync", importFFI:async()=>QuickJSFFI, importModuleLoader:async()=>loader
    }));
    self.postMessage(result);
  } catch (e) {
    self.postMessage({ok:false,text:e instanceof Error ? e.message.slice(0,500) : "仿真或脚本运行失败。"});
  }
};
