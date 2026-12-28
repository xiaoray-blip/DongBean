"use strict";
const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");

const root = path.resolve(__dirname, "..");
const settings = { absWorkingDir: root, platform: "node", target: "node22", bundle: true, write: false };
const workers = new Map([
  ["../components/dev22Worker?worker&inline", "src/components/dev22Worker.ts"],
  ["../components/labCodeWorker?worker&inline", "src/components/labCodeWorker.ts"]
]);

// Only trusted source modules are build inputs. Runtime requests never select a module.
function localSource(file) {
  if (typeof file !== "string" || !path.isAbsolute(file)) throw Error("需要项目内的 TypeScript 入口。");
  const normalized = path.resolve(file);
  const relative = path.relative(root, normalized).split(path.sep).join("/");
  if (!/^(src|scripts)\/(?:[\w-]+\/)*[\w.-]+\.ts$/.test(relative) ||
      path.relative(normalized, fs.realpathSync.native(normalized)) !== "" ||
      !fs.statSync(normalized).isFile()) throw Error("只允许构建项目内的 TypeScript 入口。");
  return normalized;
}

// Bundle the exact same QuickJS/WASM and simulator used by the desktop worker.
// All tool source and data travel by structured clone, never in the worker URL.
async function workerAdapter(filename) {
  const compiled = await esbuild.build({
    ...settings, entryPoints: [localSource(path.join(root, filename))], format: "esm",
    banner: {js: [
      'import {parentPort} from "node:worker_threads";',
      'const self = {postMessage: value => parentPort.postMessage(value)};'
    ].join("\n")},
    footer: {js: 'parentPort.once("message", data => self.onmessage({data}));'}
  });
  const url = "data:text/javascript;base64," + Buffer.from(compiled.outputFiles[0].contents).toString("base64");
  return `
    import {Worker} from "node:worker_threads";
    const url = new URL(${JSON.stringify(url)});
    export default class Sandbox {
      constructor() {
        const worker = this.worker = new Worker(url, {
          env: {}, execArgv: [], resourceLimits: {maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16}
        });
        const finish = (ok, data) => {
          if (!this.worker) return;
          this.terminate();
          if (ok) this.onmessage?.({data}); else this.onerror?.();
        };
        worker.once("message", data => finish(true, data));
        worker.once("messageerror", () => finish(false));
        worker.once("error", () => finish(false));
        worker.once("exit", () => finish(false));
      }
      postMessage(job) { this.worker.postMessage(job); }
      terminate() {
        const worker = this.worker;
        this.worker = null;
        if (worker) void worker.terminate();
      }
    }
  `;
}

async function build(entryPath) {
  const result = await esbuild.build({
    ...settings, entryPoints: [localSource(entryPath)], format: "cjs",
    plugins: [{
      name: "dongbean-worker",
      setup(api) {
        api.onResolve({filter: /\?worker/}, ({path: request}) => {
          const file = workers.get(request);
          if (!file) throw Error("不支持的隔离运行器。");
          return {path: file, namespace: "dongbean-worker"};
        });
        api.onLoad({filter: /.*/, namespace: "dongbean-worker"},
          async ({path: file}) => ({contents: await workerAdapter(file), loader: "js"}));
      }
    }]
  });
  return result.outputFiles[0].text;
}
module.exports = {build};
