import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setCrawlProxyRequired } from "./lib/crawlLookup.mjs";
import { runBrowseCrawl } from "./lib/browseCrawler.mjs";
import { createRenderSession } from "./lib/renderQuality.mjs";
import { configureStore, isEmpty } from "./lib/store.mjs";
import { configureCrawlEval } from "./lib/llmCrawlEval.mjs";
import { startDailyScheduler } from "./lib/scheduler.mjs";
import { configureLlmStore } from "./lib/llmConfigStore.mjs";
import { configureModelRoutes } from "./lib/modelRoutes.mjs";
import { connectDesktop } from "./lib/modelBridge.mjs";
import { createHttpHandler, startupPolicy } from "./lib/httpBoundary.mjs";
import { modelRoutes } from "./lib/modelApi.mjs";
import { browseRoutes } from "./lib/browseRoutes.mjs";

const {apiKey, host, daily, crawlOnStart, realtimeCrawlEnabled, warm} = startupPolicy(process.env);
const embedded = process.env.BROWSE_EMBEDDED_PROXY_PENDING === "1";
let renderSession = null;

function setRenderSession(epoch) {
  if (!renderSession || epoch !== renderSession.epoch) {
    renderSession?.close();
    renderSession = createRenderSession(epoch);
  }
}

if (embedded && process.send) {
  process.on("message", message => {
    if (message?.type === "crawl-proxy-required") setCrawlProxyRequired(message.required !== false);
    if (message?.type === "render-session" && process.connected) {
      setRenderSession(message.epoch);
      const current = renderSession;
      try {
        process.send({ type: "render-session-ready", epoch: current?.epoch ?? null }, error => {
          if (error && renderSession === current) setRenderSession(null);
        });
      } catch {
        setRenderSession(null);
      }
    }
  });
  process.on("disconnect", () => {
    setRenderSession(null);
    setCrawlProxyRequired(true);
  });
}

const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const port = Number(process.env.PORT ?? 8787);
const dataDir = process.env.BROWSE_DATA_DIR || path.join(root, "server/data");
const crawlConcurrency = Number(process.env.BROWSE_CRAWL_CONCURRENCY) || 5;
const crawlMaxNew = Number(process.env.BROWSE_CRAWL_MAX_NEW) || 80;
const realtimeMaxNew = Number(process.env.BROWSE_REALTIME_MAX_NEW) || 48;
// 并发自适应本机：默认取 (CPU核数-1)，夹在 [2,4]，避免弱机过载；可被环境变量覆盖
const autoConcurrency = Math.max(2, Math.min(4, (os.cpus()?.length || 4) - 1));
const realtimeConcurrency = Number(process.env.BROWSE_REALTIME_CONCURRENCY) || autoConcurrency;

configureStore({ dataDir });
configureLlmStore({ dataDir });
const desktopBridge = process.env.DONGBEAN_MODEL_LINK === "1" && typeof process.send === "function";
configureModelRoutes({dataDir, requireVault:desktopBridge});
if (desktopBridge) connectDesktop(dataDir);
configureCrawlEval({ dataDir });

const lifetime = new AbortController();
const browse = browseRoutes({crawlConcurrency, crawlMaxNew, realtimeConcurrency, realtimeMaxNew, realtimeCrawlEnabled});
const models = modelRoutes({realtimeCrawlEnabled, targetServerDir:path.join(root, "server")});
const server = http.createServer(createHttpHandler({
  routes:[...browse.routes, ...models], apiKey, desktopBridge, embedded:embedded || desktopBridge,
  currentRenderSession:() => renderSession, shutdown:lifetime.signal
}));

let warmTimer, stopDaily;
function stop() {
  lifetime.abort();
  setRenderSession(null);
  clearTimeout(warmTimer);
  stopDaily?.();
}
server.once("close", stop);
if (process.send) process.once("disconnect", () => {stop(); server.close();});

server.listen(port, host, () => {
  console.log("[browse-server] listening on :" + server.address().port);
  if (isEmpty()) {
    console.log("[browse-server] empty pool — run: npm run browse:import");
  }

  if (daily) stopDaily = startDailyScheduler({
    signal:lifetime.signal,
    hour: Number(process.env.BROWSE_CRAWL_HOUR ?? 3),
    concurrency: crawlConcurrency,
    maxNewHosts: crawlMaxNew
  });

  if (crawlOnStart && !isEmpty()) {
    void runBrowseCrawl({ signal:lifetime.signal, concurrency: crawlConcurrency, maxNewHosts: crawlMaxNew }).catch(() => console.warn("[browse-server] startup crawl stopped"));
  }

  if (warm && realtimeCrawlEnabled && !isEmpty()) {
    warmTimer = setTimeout(() => void browse.warm(lifetime.signal).catch(() => {}), 1500);
  }
});
