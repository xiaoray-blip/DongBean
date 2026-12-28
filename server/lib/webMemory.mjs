import { AsyncLocalStorage } from "node:async_hooks";
import { resolveModel } from "./modelRoutes.mjs";

// Carry only the server-selected engine names across async work. The desktop
// host checks live consent and assembles the prompt, keeping memory out of this
// process, including its shared site pool, HTTP handlers and provider clients.
const scope = new AsyncLocalStorage();

export function withWebMemory(engines, run) {
  const eligible = engines.filter(engine => {
    const route = resolveModel(engine);
    return route.usable && route.builtin;
  });
  return scope.run(eligible, run);
}

export function usesWebMemory(engine) {
  return scope.getStore()?.includes(engine) === true;
}

// Page skeletons alone can fill nearly all of the native worker's 9,000
// characters. Shorten supporting excerpts, never the user's request or the
// JSON envelope. Return the original for normal validation if it cannot fit.
export function fitWebInput(content) {
  if (typeof content !== "string" || content.length <= 9000) return content;
  let data;
  try { data = JSON.parse(content); } catch { return content; }
  if (!data || typeof data !== "object" || Array.isArray(data)) return content;
  if (Array.isArray(data.history)) data.history = data.history.slice(-2);
  if (Array.isArray(data.sampleLinks)) data.sampleLinks = data.sampleLinks.slice(0, 3);
  for (const limit of [4000, 2400, 1200, 600, 250, 100, 48]) {
    const compact = JSON.stringify(data, (key, value) => {
      if (typeof value !== "string" || value.length <= limit ||
          ["need", "query", "message", "host", "theme", "previousCode"].includes(key)) return value;
      return value.slice(0, Math.floor(limit * 0.75)) + "…[节选]…" + value.slice(-Math.floor(limit * 0.25));
    });
    if (compact.length <= 9000) return compact;
  }
  return content;
}
