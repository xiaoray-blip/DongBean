import path from "node:path";
import { fileURLToPath } from "node:url";
import { configureCrawlEval } from "../lib/llmCrawlEval.mjs";
import { configureLlmStore } from "../lib/llmConfigStore.mjs";
import { configureStore, isEmpty } from "../lib/store.mjs";
import { runBrowseCrawl } from "../lib/browseCrawler.mjs";

const root = path.resolve(fileURLToPath(new URL(".", import.meta.url)), "../..");
const dataDir = process.env.BROWSE_DATA_DIR || path.join(root, "server/data");
const realtime = process.env.BROWSE_REALTIME === "1" || process.argv.includes("--realtime");

configureStore({ dataDir });
configureCrawlEval({ dataDir });
configureLlmStore({ dataDir });

if (isEmpty()) {
  console.error("[browse-crawl] empty pool - run npm run import first");
  process.exit(1);
}

const result = await runBrowseCrawl({
  realtime,
  concurrency: Number(process.env.BROWSE_CRAWL_CONCURRENCY) || (realtime ? 3 : 5),
  maxNewHosts: Number(process.env.BROWSE_CRAWL_MAX_NEW) || (realtime ? 48 : 120),
  seedLimit: Number(process.env.BROWSE_CRAWL_SEED_LIMIT) || 800,
  seedRefreshLimit: Number(process.env.BROWSE_CRAWL_SEED_REFRESH) || (realtime ? 96 : 180)
});

console.log("[browse-crawl] finished", result);
if (!result.ok) process.exitCode = 1;
