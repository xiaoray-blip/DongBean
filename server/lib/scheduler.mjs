import { runBrowseCrawl } from "./browseCrawler.mjs";

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

function shanghaiHour() {
  const d = new Date(Date.now() + SHANGHAI_OFFSET_MS);
  return d.getUTCHours();
}

/**
 * @param {{ hour?: number, concurrency?: number, maxNewHosts?: number, signal?: AbortSignal }} opts
 */
export function startDailyScheduler(opts = {}) {
  const targetHour = Number.isFinite(opts.hour) ? opts.hour : 3;
  let lastRunDay = "";

  const tick = () => {
    if (opts.signal?.aborted) return;
    const d = new Date(Date.now() + SHANGHAI_OFFSET_MS);
    const dayKey = `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}-${d.getUTCDate()}`;
    if (shanghaiHour() !== targetHour || lastRunDay === dayKey) return;
    lastRunDay = dayKey;
    void runBrowseCrawl({
      signal: opts.signal,
      concurrency: opts.concurrency,
      maxNewHosts: opts.maxNewHosts
    }).catch(() => console.warn("[browse-scheduler] daily crawl stopped"));
  };

  const timer = setInterval(tick, 60_000);
  console.log(`[browse-scheduler] daily crawl scheduled at ${targetHour}:00 Asia/Shanghai`);
  return () => clearInterval(timer);
}
