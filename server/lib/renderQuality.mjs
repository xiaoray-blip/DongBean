import { createHash } from "node:crypto";
import { hostKey, isBlockedHost, isCrawlHostname } from "./cn-filter.mjs";

const COOLDOWN_MS = 6 * 60 * 60 * 1000;
const MAX_TARGETS = 8192;
const MAX_EVENTS = 32768;
const REPORTS_PER_MINUTE = 256;
const FIELDS = ["epoch", "host", "eventId", "carrier", "outcome", "fcpMs", "textLen", "hasMedia"];
const EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function failure(status, error) {
  return { status, body: { ok: false, error } };
}

function validatedHost(input) {
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      Object.keys(input).length !== FIELDS.length || !FIELDS.every(field => Object.hasOwn(input, field))) return;
  const { eventId, host, carrier, outcome, fcpMs, textLen, hasMedia } = input;
  if (typeof eventId !== "string" || !EVENT_ID.test(eventId) ||
      !["webview", "iframe"].includes(carrier) || !["ready", "login", "blank", "timeout"].includes(outcome) ||
      !(fcpMs === null || (Number.isFinite(fcpMs) && fcpMs > 0 && fcpMs <= 120000)) ||
      !Number.isInteger(textLen) || textLen < 0 || textLen > 1_000_000 || typeof hasMedia !== "boolean" ||
      !isCrawlHostname(host)) return;
  try {
    const href = "https://" + host;
    const key = hostKey(href);
    if (isCrawlHostname(key) && !isBlockedHost(href)) return key;
  } catch { /* An invalid ASCII IDN cannot identify a host. */ }
}

function update(state, input, now) {
  const ready = input.outcome === "ready";
  const wall = input.outcome === "login" || input.outcome === "blank";
  if (input.outcome === "timeout") state.cooldownUntil = now + COOLDOWN_MS;
  const fast = ready && input.fcpMs !== null && input.fcpMs <= 1000 && input.textLen >= 300;
  state.walls = wall ? Math.min(2, state.walls + 1) : 0;
  state.fast = fast ? Math.min(3, state.fast + 1) : 0;
  // Only a successful render clears an existing D. Cooldown is independent
  // of the grade, so a successful preload never shortens a timed exclusion.
  if (state.walls >= 2 || (!ready && state.grade === "D")) state.grade = "D";
  else state.grade = state.fast >= 3 ? "S" : null;
}

// An authenticated child process owns this overlay for one privacy session.
// No render data goes to the shared browse pool, user files or public APIs.
export function createRenderSession(epoch, now = Date.now) {
  if (typeof epoch !== "string" || !/^[0-9a-f]{32}$/.test(epoch)) return null;
  const targets = new Map();
  const receipts = new Map();
  let revision = 0, count = 0, windowStart = now(), closed = false;

  function report(input) {
    if (closed || input?.epoch !== epoch) return failure(403, "render_session_required");
    const time = now();
    if (time < windowStart || time - windowStart >= 60_000) {
      windowStart = time;
      count = 0;
    }
    if (++count > REPORTS_PER_MINUTE) return failure(429, "rate_limited");
    const host = validatedHost(input);
    if (!host) return failure(400, "invalid_render_report");
    const { carrier, eventId, outcome, fcpMs, textLen, hasMedia } = input;
    const key = carrier + ":" + host;
    const digest = createHash("sha256").update(JSON.stringify([key, outcome, fcpMs, textLen, hasMedia])).digest("hex");
    const prior = receipts.get(eventId);
    if (prior && prior !== digest) return failure(409, "event_conflict");
    let state = targets.get(key);
    if (!prior) {
      // Do not evict a receipt and let a late retry count as a new render.
      if (receipts.size >= MAX_EVENTS || (!state && targets.size >= MAX_TARGETS)) {
        return failure(429, "session_capacity");
      }
      state ??= { walls: 0, fast: 0, grade: null, cooldownUntil: 0 };
      update(state, input, time);
      state.revision = ++revision;
      targets.set(key, state);
      receipts.set(eventId, digest);
    }
    // A replay receives the current aggregate, never a stale promotion.
    return { status: 200, body: {
      ok: true, host, carrier, grade: state.grade,
      cooldownUntil: state.cooldownUntil > time ? state.cooldownUntil : 0,
      revision: state.revision
    } };
  }

  return { epoch, report, close() {
    closed = true;
    targets.clear();
    receipts.clear();
  } };
}
