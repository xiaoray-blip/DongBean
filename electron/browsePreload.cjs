const { ipcMain, session, webContents } = require("electron");
const os = require("node:os");
const { browseAddress } = require("./homeSession.cjs");

const HOME_WEBVIEW_PARTITION = "persist:playmate-home";
const PREWARM_TTL_MS = 5 * 60 * 1000;
const PREWARM_TIMEOUT_MS = 4500;
const prewarmCache = new Map();
let cacheOwner;
function clearExpiredCache() {
  prewarmCache.clear();
  cacheOwner?.removeEventListener("abort", clearExpiredCache);
  cacheOwner = undefined;
}
function discard(reader) {
  try { Promise.resolve(reader?.cancel()).catch(() => {}); } catch { /* closed stream */ }
}

// webContents.executeJavaScript can wait for the whole document to load.
// The main frame can inspect an already committed DOM while subresources are pending.
const readHealth = `(() => {
  const body = document.body;
  const raw = (body?.innerText || "").trim();
  // A pending hero image or a hidden tracking pixel is not a readable page.
  const viewport = innerWidth * innerHeight;
  let hasMedia = false;
  const largeMedia = raw.length < 160 && Array.prototype.some.call(
    body?.querySelectorAll("video,canvas,audio[controls],iframe[src],svg[viewBox],img") || [],
    el => {
      if (el.tagName === "IMG" && (!el.complete || !el.naturalWidth)) return false;
      if (el.tagName === "VIDEO" && el.readyState < 2 && !el.poster) return false;
      const rect = el.getBoundingClientRect();
      const width = Math.min(rect.right, innerWidth) - Math.max(0, rect.left);
      const height = Math.min(rect.bottom, innerHeight) - Math.max(0, rect.top);
      if (width < 24 || height < 16 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
      hasMedia = true;
      return width * height > viewport * .04;
    }
  );
  // Main-frame commit can precede DOMContentLoaded by seconds on script-heavy sites.
  const paint = performance.getEntriesByName("first-contentful-paint")[0];
  // Chromium may suppress paint entries in hidden, non-composited windows.
  // Require laid-out content after parsing. Unrelated third-party subresources may still be pending.
  const nav = performance.getEntriesByType("navigation")[0];
  const painted = paint ? performance.now() - paint.startTime >= 45 :
    nav?.domInteractive > 0 && performance.now() - nav.domInteractive >= 300 &&
    Boolean(body?.getClientRects().length);
  // Broken images never finish a second time. Count them separately from
  // in-flight images and let readable articles keep downloading in the background.
  const articleReady = (raw.length >= 160 || largeMedia) && nav?.domInteractive > 0 &&
    performance.now() - nav.domInteractive >= 1800;
  let pendingArea = 0, pendingHero = false, brokenHero = 0;
  for (let i = 0, n = Math.min(180, document.images.length); i < n; i++) {
    const el = document.images[i];
    if ((el.complete && el.naturalWidth) || !(el.currentSrc || el.getAttribute("src"))) continue;
    const r = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0));
    const h = Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0));
    if (!w || !h || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const large = w * h > viewport * .04;
    if (el.complete) {
      if (large) brokenHero++;
    } else if (!articleReady) {
      pendingArea += w * h;
      pendingHero ||= large || pendingArea > viewport * .09;
    }
  }
  const parsing = document.readyState === "loading";
  const visualPending = !painted || pendingHero || (parsing && raw.length < 240 && !hasMedia);
  return { title: document.title.slice(0, 256), fill: raw.length || Number(hasMedia), visualPending, parsing,
    fcpMs: paint?.startTime ?? null, pendingHero,
    snippet: raw.length <= 460 ? raw.slice(0, 380) : "", textLen: raw.length, hasMedia, brokenHero };
})()`;

const firstPaint = `new Promise(resolve => {
  const read = () => {
    const paint = performance.getEntriesByName("first-contentful-paint")[0];
    return paint ? performance.timeOrigin + paint.startTime : null;
  };
  const value = read();
  if (value) return resolve(value);
  const observer = new PerformanceObserver(() => {
    const value = read();
    if (value) { clearTimeout(timer); observer.disconnect(); resolve(value); }
  });
  const timer = setTimeout(() => { observer.disconnect(); resolve(null); }, 8500);
  observer.observe({ type: "paint", buffered: true });
})`;

// Trusted input only. The page's JS world must never receive the observation
// key or have a chance to replace our event listeners or console methods.
function observeReading(key, stop) {
  const old = globalThis.__dongbeanReading;
  if (stop && old?.key !== key) return;
  old?.controller.abort();
  delete globalThis.__dongbeanReading;
  if (stop) return;
  const controller = new AbortController();
  globalThis.__dongbeanReading = { key, controller };
  const options = { capture: true, passive: true, signal: controller.signal };
  const prefix = "__DONGBEAN_EVT__:" + key + ":";
  let inputUntil = -1;
  let last = -1;
  let queued = false;
  const emit = value => {
    if (!controller.signal.aborted) console.debug(prefix + value);
  };
  document.addEventListener("click", event => {
    if (event.isTrusted) emit("click");
  }, options);
  for (const type of ["wheel", "pointerdown", "touchmove", "keydown"]) {
    window.addEventListener(type, event => {
      if (event.isTrusted) inputUntil = performance.now() + 1200;
    }, options);
  }
  window.addEventListener("scroll", event => {
    if (!event.isTrusted || queued || performance.now() > inputUntil) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (controller.signal.aborted) return;
      const maxY = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const depth = Math.round(1000 * Math.min(1, Math.max(0, window.scrollY / maxY)));
      if (depth > last) {
        last = depth;
        emit(String(depth));
      }
    });
  }, options);
}

function registerBrowsePreload(register = ipcMain.handle.bind(ipcMain), canBrowse = () => true, sessionSignal = () => undefined) {
  const readings = new WeakMap();
  register("playmate:set-webview-priority", (event, payload) => {
    try {
      const applyThrottling = (ids, throttled) => {
        for (const id of Array.isArray(ids) ? ids : []) {
          if (!Number.isInteger(id) || id <= 0) continue;
          const guest = webContents.fromId(id);
          if (guest && !guest.isDestroyed() && guest.hostWebContents === event.sender &&
              guest.getType() === "webview" && guest.session === session.fromPartition(HOME_WEBVIEW_PARTITION)) {
            guest.setBackgroundThrottling(throttled);
          }
        }
      };
      applyThrottling(payload?.unthrottledIds ?? [payload?.activeId], false);
      applyThrottling(payload?.backgroundIds, true);
      return true;
    } catch {
      return false;
    }
  });
  register("playmate:get-preload-capacity", () => {
    const forced = Number(process.env.DONGBEAN_PRELOAD_LANES);
    if (Number.isInteger(forced) && forced >= 1 && forced <= 6) return forced;
    const freeGiB = os.freemem() / 1024 ** 3;
    if (freeGiB < 4) return 1;
    if (freeGiB < 6) return 2;
    if (freeGiB < 10) return 4;
    return 6;
  });
  register("playmate:prewarm-urls", async (_event, payload) => {
    if (!canBrowse()) return { ok: false, results: {} };
    const owner = sessionSignal();
    const live = () => !owner?.aborted && owner === sessionSignal() && canBrowse();
    if (!live()) return { ok: false, results: {} };
    if (owner !== cacheOwner) {
      clearExpiredCache();
      cacheOwner = owner;
      owner?.addEventListener("abort", clearExpiredCache, { once: true });
    }
    const rawUrls = Array.isArray(payload?.urls) ? payload.urls : [];
    const urls = [...new Set(rawUrls.slice(0, 64).filter(browseAddress))].slice(0, 14);
    const results = {};
    if (urls.length === 0) return { ok: true, results };
    const ses = session.fromPartition(HOME_WEBVIEW_PARTITION);
    const fetcher = typeof ses?.fetch === "function" ? ses.fetch.bind(ses) : globalThis.fetch;
    if (typeof fetcher !== "function") return { ok: false, results };

    const now = Date.now();
    if (prewarmCache.size > 320) {
      for (const [k, v] of prewarmCache.entries()) {
        if (now - v.at > PREWARM_TTL_MS) prewarmCache.delete(k);
      }
    }

    const queue = [];
    for (const url of urls) {
      const hit = prewarmCache.get(url);
      if (hit && now - hit.at < PREWARM_TTL_MS) {
        results[url] = { ok: hit.ok, status: hit.status, ms: hit.ms, cached: true };
      } else {
        queue.push(url);
      }
    }

    if (typeof ses?.preconnect === "function") {
      for (const url of queue.slice(0, 8)) {
        if (!live()) break;
        try {
          ses.preconnect({ url: new URL(url).origin, numSockets: 1 });
        } catch {
          /* ignore */
        }
      }
    }

    let cursor = 0;
    const concurrency = Math.min(4, queue.length);
    const worker = async () => {
      while (live() && cursor < queue.length) {
        const url = queue[cursor++];
        const t0 = Date.now();
        const ctrl = new AbortController();
        let reader,cancel;
        const stopped = new Promise((_, reject) => {
          cancel = () => {
            ctrl.abort();
            discard(reader);
            reader = undefined;
            reject(ctrl.signal.reason);
          };
        });
        owner?.addEventListener("abort",cancel,{once:true});
        const timer = setTimeout(cancel, PREWARM_TIMEOUT_MS);
        async function receive() {
          const res = await fetcher(url, {
            method: "GET",
            redirect: "manual",
            credentials: "omit",
            referrerPolicy: "no-referrer",
            signal: ctrl.signal,
            headers: {
              Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8"
            }
          });
          const status = Number(res?.status) || 0;
          const ok = status >= 200 && status < 300 && !res.redirected &&
            (!res.url || res.url.split("#")[0] === new URL(url).href.split("#")[0]);
          if (!ok || ctrl.signal.aborted || !live()) {
            discard(res?.body);
            return {ok:false,status};
          }
          // 读取首块字节即可预热连接池与 HTTP 缓存，随后中止剩余大体积流防止浪费带宽
          if (ok && res.body && typeof res.body.getReader === "function") {
            reader = res.body.getReader();
            await reader.read();
          }
          return {ok,status};
        }
        try {
          const {ok,status} = await Promise.race([receive(), stopped]);
          if (!live()) return;
          const ms = Date.now() - t0;
          if (ctrl.signal.aborted || ms >= PREWARM_TIMEOUT_MS) throw Error("timeout");
          const entry = { ok, status, ms, at: Date.now() };
          if (ok) {
            if (prewarmCache.size >= 320) prewarmCache.delete(prewarmCache.keys().next().value);
            prewarmCache.set(url, entry);
          }
          results[url] = { ok, status, ms };
        } catch {
          if (!live()) return;
          const ms = Date.now() - t0;
          results[url] = { ok: false, status: 0, ms };
        } finally {
          owner?.removeEventListener("abort",cancel);
          clearTimeout(timer);
          discard(reader);
        }
      }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    return !live() ? { ok:false, results:{} } : { ok: true, results };
  });
  register("playmate:read-guest-render", async (event, id, kind, key) => {
    const observe = kind === "observe" || kind === "unobserve";
    if (!Number.isInteger(id) || (!observe && kind !== "health" && kind !== "paint")) return null;
    if (observe && (typeof key !== "string" || !/^[0-9a-f-]{36}$/.test(key))) return null;
    try {
      const guest = webContents.fromId(id);
      if (!guest || guest.isDestroyed() || guest.getType() !== "webview" || guest.hostWebContents !== event.sender ||
          guest.session !== session.fromPartition(HOME_WEBVIEW_PARTITION)) return null;
      const frame = guest.mainFrame, url = frame.url;
      if (!/^https?:\/\//i.test(url)) return null;
      // Unsubscribe even if the earlier observation lease has ended.
      const owner = kind === "unobserve" ? undefined : sessionSignal();
      if (owner?.aborted) return null;
      let stop;
      const stopped = new Promise((_, reject) => { stop = () => reject(Error("expired")); });
      const timer = setTimeout(stop, kind === "paint" ? 8500 : PREWARM_TIMEOUT_MS);
      owner?.addEventListener("abort", stop, { once: true });
      guest.once("destroyed", stop);
      guest.once("did-start-navigation", stop);
      const observeCode = remove => "(" + observeReading.toString() + ")(" + JSON.stringify(key) + ", " + remove + ")";
      function revoke() {
        owner?.removeEventListener("abort", revoke);
        guest.removeListener("destroyed", revoke);
        guest.removeListener("did-start-navigation", revoke);
        if (readings.get(guest)?.revoke === revoke) readings.delete(guest);
        // Queue cleanup behind a potentially stalled installation. The
        // isolated script checks its key so it cannot remove a newer probe.
        try {
          if (!guest.isDestroyed() && guest.mainFrame === frame)
            Promise.resolve(guest.executeJavaScriptInIsolatedWorld(1008, [{ code: observeCode(true) }])).catch(() => {});
        } catch { /* old frame retired */ }
      }
      let installed = false;
      try {
        let probe;
        if (observe) {
          const prior = readings.get(guest);
          if (prior && (kind === "observe" || prior.key === key)) prior.revoke();
          probe = guest.executeJavaScriptInIsolatedWorld(1008, [{ code: observeCode(kind === "unobserve") }]);
        } else probe = frame.executeJavaScript(kind === "health" ? readHealth : firstPaint);
        const value = await Promise.race([probe, stopped]);
        if (owner?.aborted || (owner && owner !== sessionSignal()) || guest.isDestroyed() ||
            guest.hostWebContents !== event.sender || guest.mainFrame !== frame || frame.url !== url ||
            guest.session !== session.fromPartition(HOME_WEBVIEW_PARTITION)) return null;
        if (kind === "observe") {
          readings.set(guest, { key, revoke });
          owner?.addEventListener("abort", revoke, { once: true });
          guest.once("destroyed", revoke);
          guest.once("did-start-navigation", revoke);
          installed = true;
        }
        return observe ? true : value;
      } finally {
        if (kind === "observe" && !installed) revoke();
        clearTimeout(timer);
        owner?.removeEventListener("abort", stop);
        guest.removeListener("destroyed", stop);
        guest.removeListener("did-start-navigation", stop);
      }
    } catch { return null; } // A swipe can replace the document during the probe.
  });
}
module.exports = { registerBrowsePreload };
