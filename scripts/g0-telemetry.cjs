// Only instrument temporary copies of the two renderer sources and the main
// process health reader. A missing/ambiguous landmark invalidates the run.
const assert = require("node:assert/strict");

function replace(s, a, b, count = 1) {
  assert.equal(s.split(a).length - 1, count, "Unrecognized benchmark source: " + a.slice(0, 60));
  return s.split(a).join(b);
}

function instrumentHealth(source, mode = "local") {
  let s = source.replaceAll("\r\n", "\n");
  const legacy = s.includes("const pendingHero = Array.prototype.some.call");
  const start = s.indexOf(legacy ? "let missingArea = 0;" : "let pendingArea = 0, pendingHero = false, brokenHero = 0;");
  const end = s.indexOf('const parsing = document.readyState === "loading";', start);
  assert.ok(start >= 0 && end > start, "Unknown hero detector");
  // Re-evaluate the very same image predicate on this DOM snapshot, omitting
  // ONLY visible, completed, broken images larger than 4% of the viewport.
  // A slow hero, absent paint or any other blocker must not earn credit.
  const detector = s.slice(start, end);
  const anchor = legacy ? "missingArea += w * h;" : "const large = w * h > viewport * .04;";
  // A refused subresource is visually broken too. Missing or opaque
  // status evidence must never be credited to a site or to the new build.
  const verify = mode === "live"
    ? "const code = performance.getEntriesByName(el.currentSrc, 'resource').at(-1)?.responseStatus;" +
      "if (![200,404,410].includes(code)) g0Unknown = true; "
    : "";
  const skip = "if (el.complete && !el.naturalWidth && w * h > innerWidth * innerHeight * .04) { " +
    verify + (legacy ? "return false;" : "continue;") + " }";
  const counterfactual = replace(detector, anchor, skip + "\n    " + anchor);
  const result = "return { title: document.title.slice(0, 256), fill: raw.length || Number(hasMedia), visualPending, parsing,";
  s = replace(s, result, "let g0Unknown = false; const g0Blocked = painted && !parsing && pendingHero && (() => {\n" +
    counterfactual + "return !pendingHero; })();\n  " + result + " g0Blocked: g0Blocked && g0Unknown ? null : Boolean(g0Blocked),");
  return s;
}

// The renderer records no URLs, titles, text, screenshots, profile data or
// browsing history. Re-arming one attempt does not increase the denominator.
function slotRecorder() {
  const rows = [], active = new Map();
  function finish(i, end, seq, awaitingDocument = false) {
    const slot = active.get(i);
    if (!slot) return;
    const fresh = slot.seq === seq && performance.now() - slot.time <= 1800;
    // Before main-frame commit there was no page whose broken hero could block readiness.
    rows.push({ end, cause: awaitingDocument ? false : fresh ? slot.cause : null });
    active.delete(i);
  }
  return {
    arm(i) { if (!active.has(i)) active.set(i, {}); },
    reset(i) { if (active.has(i)) active.set(i, {}); },
    probe(i, seq, cause) {
      if (active.has(i)) active.set(i, { seq, cause, time: performance.now() });
    },
    finish,
    rows() { return rows.concat(Array.from(active.keys(), () => ({ end: "pending" }))); }
  };
}

function instrumentFrame(source) {
  let s = source.replaceAll("\r\n", "\n");
  const before = (a, b, count) => { s = replace(s, a, b + "\n" + a, count); };
  const after = (a, b) => { s = replace(s, a, a + "\n" + b); };
  before("const elapsed = slot.startedAt ? Date.now() - slot.startedAt : 0;", "window.__g0.arm(idx);");
  after("if (idx === frontSlotRef.current || !st.loading || st.ready) return;",
    'window.__g0.finish(idx, "timer", st.probeSeq, st.awaitingDocument);');
  before("const oldKey = preloadKeyByTargetRef.current.get(st.target);",
    'window.__g0.finish(idx, "replaced");', 2);
  before("frontSlotRef.current = idx;", 'window.__g0.finish(idx, "promoted");');
  before("const failedTarget = st.target;", 'window.__g0.finish(idx, "failed");');
  before("clearSlotTimer(matchedSlot);", 'window.__g0.finish(matchedSlot, "failed");', 2);
  after("if (isChromiumErrorPageUrl(cur)) {", 'window.__g0.finish(idx, "failed");');
  after("slot.awaitingDocument = false;", "window.__g0.reset(idx);");
  before("if (!wv?.executeJavaScript) return { pageTitle, bodyFill,", "let g0Blocked = null;");
  before('if (typeof res?.title === "string") pageTitle = res.title;',
    'if (typeof res?.g0Blocked === "boolean") g0Blocked = res.g0Blocked;');
  s = replace(s, "return { pageTitle, bodyFill, bodySnippet,", "return { g0Blocked, pageTitle, bodyFill, bodySnippet,", 2);
  // Older baselines destructure the awaited sample directly. M7 retains
  // the last snapshot for the terminal report without a second guest read.
  const capture = "lastProbe = await probeWebviewHealth(wv);";
  before(s.includes(capture) ? capture :
    "const { pageTitle, bodyFill, bodySnippet, textLen, hasMedia, visualPending, parsing } = await probeWebviewHealth(wv);",
    "window.__g0.probe(idx, seq, null);");
  s = replace(s, "const { pageTitle, bodyFill, bodySnippet, textLen, hasMedia, visualPending, parsing } =",
    "const { g0Blocked, pageTitle, bodyFill, bodySnippet, textLen, hasMedia, visualPending, parsing } =");
  before('if (content === "ready" && visualPending) content = "empty";',
    'window.__g0.probe(idx, seq, content === "ready" && visualPending ? g0Blocked : false);');
  before("curSt.loading = false;",
    'window.__g0.finish(idx, content === "empty" ? "exhausted" : isUnusable ? "failed" : "ready", seq);');
  return "window.__g0 = (" + slotRecorder.toString() + ")();\n" + s;
}

module.exports = { instrumentHealth, instrumentFrame, slotRecorder };
