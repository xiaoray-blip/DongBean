import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { QuickJSFFI } from "@jitl/quickjs-singlefile-browser-release-sync/ffi";
import loader from "@jitl/quickjs-singlefile-browser-release-sync/emscripten-module";

// Static imports keep both QuickJS and its WASM bytes inside the inline worker.
async function run(code: string, input: string) {
  if (typeof code !== "string" || typeof input !== "string" || !code.trim()
    || code.length > 6000 || input.length > 12000) throw Error("请检查脚本及输入长度。");
  const engine = await newQuickJSWASMModuleFromVariant({
    type: "sync", importFFI: async () => QuickJSFFI, importModuleLoader: async () => loader
  });
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(12 * 1024 * 1024);
  runtime.setMaxStackSize(256 * 1024);
  const vm = runtime.newContext();
  const deadline = performance.now() + 250;
  runtime.setInterruptHandler(() => performance.now() >= deadline);
  try {
    // Only one data binding. No host functions, loaders, callbacks, DOM or fetch.
    vm.newString(input).consume(h => vm.setProp(vm.global, "input", h));
    const result = vm.evalCode(code, "tool.js", { type: "global" });
    if (result.error) {
      const message = result.error.consume(h => vm.getString(h)).slice(0, 260);
      if (performance.now() >= deadline || message.includes("interrupted")) throw Error("超过 250 ms，已停止脚本。");
      if (/out of memory/i.test(message)) throw Error("超出 12 MiB 内存限制。");
      throw Error(message || "脚本执行失败。");
    }
    return result.value.consume(value => {
      // Convert in the guest heap. Never transfer an arbitrary object graph to the host.
      const serializer = vm.evalCode(
        "(v => {const s = (typeof v === 'object' && v !== null ? JSON.stringify(v, null, 2) : String(v));" +
        " return typeof s === 'string' ? s.slice(0, 5001) : 'undefined'; })"
      );
      if (serializer.error) {
        serializer.error.dispose();
        throw Error("无法读取输出，请在末行返回文本。");
      }
      return serializer.value.consume(fn => {
        const answer = vm.callFunction(fn, vm.undefined, value);
        if (answer.error) {
          answer.error.dispose();
          throw Error("无法显示此结果，请返回简单数据或文本。");
        }
        const text = answer.value.consume(h => vm.getString(h));
        return text.length > 5000 ? text.slice(0, 5000) + "\n… 仅显示前 5000 字" : text;
      });
    });
  } finally {
    vm.dispose();
    runtime.dispose();
  }
}

self.onmessage = async ({ data }) => {
  try {
    self.postMessage({ ok: true, text: await run(data.code, data.input) });
  } catch (e) {
    self.postMessage({ ok: false, text: e instanceof Error ? e.message.slice(0, 300) : "脚本未完成。" });
  }
};
