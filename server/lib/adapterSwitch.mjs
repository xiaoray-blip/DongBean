// Server-internal capabilities. No endpoint, model descriptor, consent token
// or gate report is read from a chat prompt, renderer request or model output.
const handles = new WeakMap();
const gates = "registration weeks V1 V2 V3 V4 V5 holdout rotation candidate bootstrap general format interleave entropy".split(" ");
const identifier = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value);
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

// The owner creates a fresh AbortSignal per consent epoch. The same object
// must still be authorized after each asynchronous boundary.
export function evolutionPermission(authorize, action) {
  try {
    const p = authorize?.(action);
    if (p?.granted === true && p.enabled === true && p.g3 === true && p.privateMode === false &&
        p.signal instanceof AbortSignal && !p.signal.aborted) return p.signal;
  } catch { /* No permission on an unavailable provider. */ }
  return null;
}

// gate(id) reads a trusted, local evaluate() result for the exact artifact.
// An offline pass alone, or the previous artifact's G4, cannot authorize it.
export function passedArtifactGate(gate, artifact) {
  try {
    const report = gate?.(artifact.candidateId);
    return report?.g3 === true && report.g4 === true && report.candidateId === artifact.candidateId &&
      report.sha256 === artifact.sha256 && Number.isSafeInteger(report.holdout) && report.holdout >= 200 &&
      gates.every(key => report.checks?.[key] === true);
  } catch { return false; }
}

function localEndpoint(value) {
  if (typeof value !== "string") return false;
  const match = /^https?:\/\/127\.0\.0\.1:([1-9]\d{0,4})(?:\/v1)?$/.exec(value);
  return !!match && Number(match[1]) <= 65535;
}

// A non-cooperative probe cannot hold activation open or commit a late reply.
async function bounded(signals, ms, work) {
  const timer = new AbortController();
  const signal = AbortSignal.any([...signals, timer.signal]);
  if (signal.aborted) return null;
  const start = performance.now();
  const timeout = setTimeout(() => timer.abort(), ms);
  let stop;
  const aborted = new Promise(resolve => {
    stop = () => resolve(null);
    signal.addEventListener("abort", stop, {once:true});
  });
  try {
    const result = await Promise.race([work(signal), aborted]);
    return signal.aborted || performance.now() - start >= ms ? null : result;
  } catch { return null; }
  finally {
    clearTimeout(timeout);
    signal.removeEventListener("abort", stop);
  }
}

/**
 * A registry of models already resident in a trusted local runtime. probe()
 * can only attest readiness, never load a path or modify the base model.
 * chat() is a trusted in-process transport. It must return the actual model ID.
 * Nothing is activated at construction. rollback() works even without consent.
 */
export function createAdapterSwitch({
  endpoint, base, preloaded = [], authorize, gate, probe, chat, timeoutMs = 4500
} = {}) {
  const registry = new Map();
  const validBase = typeof base === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}(?::[\w.-]{1,32})?$/.test(base);
  let ready = localEndpoint(endpoint) && validBase && typeof chat === "function" &&
    Array.isArray(preloaded) && preloaded.length <= 128;
  if (ready) {
    for (const item of preloaded) {
      const id = item?.candidateId;
      if (!identifier(id) || id === base || registry.has(id) || !digest(item.sha256)) {
        ready = false;
        break;
      }
      registry.set(id, Object.freeze({candidateId:id,sha256:item.sha256}));
    }
  }
  const limit = Number.isFinite(timeoutMs) ? Math.max(1, Math.min(timeoutMs,4500)) : 4500;
  const permit = () => ready ? evolutionPermission(authorize,"adapter") : null;
  let active = null, pending, generation = new AbortController();

  function replace(next) {
    const previous = generation;
    generation = new AbortController();
    active = next;
    previous.abort();
  }
  function rollback() {
    const job = pending;
    pending = undefined;
    replace(null);
    job?.abort();
  }
  function current() {
    if (active && (permit() !== active.owner || !passedArtifactGate(gate,active.artifact))) rollback();
    return active?.artifact.candidateId ?? base;
  }

  async function activate(id) {
    const start = performance.now();
    const owner = permit(), artifact = registry.get(id);
    if (!owner || !artifact || typeof probe !== "function" || !passedArtifactGate(gate,artifact)) return false;
    const job = new AbortController();
    const previous = pending;
    pending = job;
    previous?.abort();
    try {
      const remaining = limit - (performance.now() - start);
      if (remaining <= 0) return false;
      const result = await bounded([owner,job.signal], remaining, signal =>
        probe(Object.freeze({endpoint,base,...artifact,signal})));
      if (!result || result.preloaded !== true || result.base !== base || result.endpoint !== endpoint ||
          result.candidateId !== id || result.sha256 !== artifact.sha256 || owner !== permit() ||
          !passedArtifactGate(gate,artifact) || job !== pending || job.signal.aborted ||
          performance.now()-start >= limit) return false;
      replace({owner,artifact});
      return true;
    } catch { return false; }
    finally { if (job === pending) pending = undefined; }
  }

  async function invoke(opts, run) {
    const model = current(), owner = permit(), slot = generation;
    if (!owner || opts.signal?.aborted) return null;
    const signals = [owner,slot.signal];
    if (opts.signal) signals.push(opts.signal);
    const ms = Number.isFinite(opts.timeoutMs) ? Math.max(1,Math.min(120000,opts.timeoutMs)) : 12000;
    const result = await bounded(signals, ms, signal => run(model, signal, async (_, body) => {
      if (signal.aborted || owner !== permit() || model !== current() || slot !== generation) throw Error();
      const sha256 = active?.artifact.sha256;
      const payload = await chat(Object.freeze({...body,endpoint,base,model,sha256,signal}));
      if (payload?.model !== model || (payload.sha256 !== undefined && payload.sha256 !== sha256)) throw Error();
      return {ok:true,status:200,payload};
    }));
    if (slot !== generation || owner !== permit() || current() !== model || opts.signal?.aborted) return null;
    if (!result?.ok && active) rollback();
    return result?.ok ? result : null;
  }

  const handle = Object.freeze({current,activate,rollback});
  handles.set(handle,invoke);
  return handle;
}

// Only branded handles can opt into the local branch. Never fall through to a
// remote default if the session, local transport, or requested switch is invalid.
export async function runLocalJson(opts, run) {
  const failed = {ok:false,error:"local_model_unavailable"};
  if (opts.override !== undefined || opts.model !== undefined) return failed;
  try { return await handles.get(opts.adapterSwitch)?.(opts,run) ?? failed; }
  catch { return failed; }
}
