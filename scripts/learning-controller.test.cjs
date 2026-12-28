// Node-only, with a fake synchronous vault and a fresh temporary consent directory.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const os = require("node:os");
const fs = require("node:fs");
const { createLearningController } = require("../electron/learningController.cjs");

function fixture(t) {
  let time = 1_800_000_000_000;
  t.mock.method(Date, "now", () => time);
  const scratch = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(scratch, "dongbean-consent-"));
  t.after(() => {
    const target = fs.realpathSync(root);
    assert.equal(path.dirname(target), scratch);
    assert.match(path.basename(target), /^dongbean-consent-[a-zA-Z0-9_-]{6}$/);
    fs.rmSync(target, { recursive: true, force: true });
  });
  const directory = path.join(root, "settings");
  const file = path.join(directory, "consent.json");
  const state = { safe: true, rows: [], reads: 0, writes: 0, stats: 0, backups: 0, removals: [] };
  const vault = {
    available: () => state.safe,
    status() {
      state.stats++;
      return { available: state.safe, counts: { corpus: state.rows.length }, bytes: state.rows.length * 123 };
    },
    read() { state.reads++; return structuredClone(state.rows); },
    replace(rows) { state.writes++; state.rows = structuredClone(rows); },
    removeHost(host) { state.removals.push(host); state.rows = []; },
    clear() { state.rows = []; },
    backup() { state.backups++; return Buffer.from([42]); },
    restore(buffer) { assert.deepEqual(buffer, Buffer.from([42])); state.rows = ["restored"]; }
  };
  const make = (enabled = true) => createLearningController({ directory, vault, enabled });
  const tick = () => ++time;
  const controller = make();
  const start = () => {
    controller.setPrivate(false);
    controller.grant();
    const signal = controller.capture(tick());
    assert.ok(signal instanceof AbortSignal);
    return signal;
  };
  return { directory, file, state, vault, controller, make, start, tick };
}

function stale(controller, signal) {
  assert.ok(signal.aborted);
  assert.throws(() => controller.read(signal));
  assert.throws(() => controller.replace(signal, ["stale"]));
}

test("closed by default; private startup and cancellation never open the vault or fetch old consent", t => {
  const { directory, state, make, controller: c } = fixture(t);
  const reads = t.mock.method(fs, "readFileSync");
  make().setPrivate(true);
  assert.equal(reads.mock.callCount(), 0);
  reads.mock.restore();
  assert.equal(c.capture(Date.now()), null);
  assert.throws(() => c.grant());
  assert.throws(() => c.backup());
  assert.throws(() => c.removeHost("a.example"));
  assert.throws(() => c.restore(Buffer.from([42])));
  assert.throws(() => c.read(new AbortController().signal));
  assert.equal(c.status().active, false);
  assert.equal(state.stats + state.reads + state.backups, 0);
  c.setPrivate(false);
  assert.equal(c.status().granted, false);
  assert.equal(c.capture(Date.now()), null);
  assert.throws(() => c.restore(Buffer.from([42])));
  assert.equal(fs.existsSync(directory), false);
});

test("only explicit grant writes the consent version and instant; reject future and boundary events", t => {
  const { controller: c, file, tick } = fixture(t);
  c.setPrivate(false);
  const ts = Date.now();
  assert.equal(c.grant().active, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), { version: 1, ts });
  tick();
  for (const time of [ts - 1, ts, ts + 2, NaN, Infinity, ts + 0.5, String(ts)]) assert.equal(c.capture(time), null);
  const signal = c.capture(ts + 1);
  assert.ok(signal);
  c.setPrivate(false);
  assert.equal(c.grant().since, ts);
  assert.equal(c.capture(ts + 1), signal);
  assert.throws(() => c.replace(new AbortController().signal, ["foreign"]));
  c.replace(signal, ["sample"]);
  assert.deepEqual(c.read(signal), ["sample"]);
});

test("startup and private resume retain consent, never the prior generation or private events", t => {
  const { controller: c, state, start, make, tick } = fixture(t);
  const first = start();
  const granted = c.status().since;
  c.replace(first, ["old"]);
  const stats = state.stats;
  let reentered;
  first.addEventListener("abort", () => { reentered = c.capture(Date.now()); });
  c.setPrivate(true);
  assert.equal(reentered, null);
  assert.deepEqual(c.status().counts, {});
  assert.equal(c.status().bytes, 0);
  assert.equal(state.stats, stats);
  stale(c, first);
  const secret = tick();
  const resume = tick();
  c.setPrivate(false);
  assert.equal(c.status().since, granted);
  assert.equal(c.capture(secret), null);
  assert.equal(c.capture(resume), null);
  const next = c.capture(tick());
  stale(c, first);
  assert.deepEqual(c.read(next), ["old"]);
  const fresh = make();
  fresh.setPrivate(false);
  assert.equal(fresh.capture(Date.now()), null);
  assert.throws(() => fresh.read(next));
  assert.ok(fresh.capture(tick()));
});

test("revocation keeps encrypted data manageable, but a new grant cannot revive old work", t => {
  const { controller: c, state, start, file, tick } = fixture(t);
  const old = start();
  c.replace(old, ["sample"]);
  assert.equal(c.revoke().granted, false);
  assert.equal(fs.existsSync(file), false);
  stale(c, old);
  assert.deepEqual(c.status().counts, { corpus: 1 });
  assert.equal(c.status().bytes, 123);
  assert.deepEqual(c.backup(), Buffer.from([42]));
  assert.throws(() => c.restore(Buffer.from([42])));
  assert.equal(state.reads, 0);
  tick();
  c.grant();
  const fresh = c.capture(tick());
  assert.notEqual(fresh, old);
  stale(c, old);
  assert.equal(state.writes, 1);
});

test("host removal validates, normalizes and fences late writes even on vault failure", t => {
  const { controller: c, state, vault, start, tick } = fixture(t);
  const old = start();
  for (const host of ["", null, "../x", "https://a.example/q", "a.example:443", "127.0.0.1", "x.local", ".example"]) {
    assert.throws(() => c.removeHost(host));
  }
  assert.equal(state.removals.length, 0);
  c.removeHost("  A.Example.  ");
  assert.deepEqual(state.removals, ["a.example"]);
  stale(c, old);
  assert.equal(c.capture(Date.now()), null);
  const next = c.capture(tick());
  vault.removeHost = () => { assert.ok(next.aborted); throw Error("unavailable"); };
  assert.throws(() => c.removeHost("a.example"));
  stale(c, next);
  assert.equal(state.writes, 0);
});

test("restore requires an empty, authorized vault and aborts work before importing", t => {
  const { controller: c, state, start, tick } = fixture(t);
  const old = start();
  c.restore(Buffer.from([42]));
  stale(c, old);
  assert.deepEqual(state.rows, ["restored"]);
  assert.throws(() => c.restore(Buffer.from([42])));
  assert.ok(c.capture(tick()));
  c.revoke();
  c.removeHost("a.example");
  assert.deepEqual(state.rows, []);
});

test("release gate, encryption, invalid consent or external revocation fail closed; clear is always permitted", t => {
  const { controller: c, state, file, make, start, tick } = fixture(t);
  const old = start();
  state.safe = false;
  assert.equal(c.capture(tick()), null);
  stale(c, old);
  assert.equal(c.status().active, false);
  assert.throws(() => c.grant());
  state.safe = true;
  for (const contents of ["{", '{"version":2,"ts":1}', '{"version":1,"ts":"1"}',
    '{"version":1,"ts":0}', JSON.stringify({ version:1, ts:Date.now()+1000 })]) {
    fs.writeFileSync(file, contents);
    const other = make();
    other.setPrivate(false);
    assert.equal(other.status().active, false);
    assert.equal(other.capture(tick()), null);
    assert.equal(fs.readFileSync(file,"utf8"), contents);
  }
  c.grant();
  const active = c.capture(tick());
  fs.unlinkSync(file);
  assert.throws(() => c.read(active));
  stale(c, active);
  c.grant();
  const gated = make(false);
  gated.setPrivate(false);
  assert.equal(gated.status().available, false);
  assert.throws(() => gated.grant());
  assert.equal(gated.capture(tick()), null);
  gated.setPrivate(true);
  state.rows = ["sample"];
  assert.equal(gated.clear().granted, false);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(state.rows, []);
});

test("clear invalidates stale work before erasing, including while private or if erase fails", t => {
  const { controller: c, start, vault, file, tick } = fixture(t);
  const prior = start();
  vault.clear = () => { assert.equal(prior.aborted, true); throw Error("failed"); };
  assert.throws(() => c.clear());
  assert.equal(fs.existsSync(file), false);
  stale(c, prior);
  assert.equal(c.capture(tick()), null);
});

test("a failed consent unlink cannot resurrect authorization after restart", t => {
  const { controller: c, file, make, start, tick } = fixture(t);
  const old = start();
  const unlink = fs.unlinkSync;
  const rm = fs.rmSync;
  const block = original => (name, ...args) => {
    if (name === file) throw Error("simulated file lock");
    return original(name, ...args);
  };
  const denyUnlink = t.mock.method(fs, "unlinkSync", block(unlink));
  const denyRemove = t.mock.method(fs, "rmSync", block(rm));
  try {
    assert.throws(() => c.revoke());
    stale(c, old);
    const restarted = make();
    restarted.setPrivate(false);
    assert.equal(restarted.status().granted, false);
    assert.equal(restarted.capture(tick()), null);
  } finally {
    denyUnlink.mock.restore();
    denyRemove.mock.restore();
  }
  // Verify the failure mode in a fresh process with no shared module state.
  // Its clock must be after the synthetic consent timestamp, or the future
  // timestamp rejection would mask a missing revocation marker.
  const { spawnSync } = require("node:child_process");
  const restart = spawnSync(process.execPath, ["-e", `
    const assert = require("node:assert/strict");
    const { createLearningController } = require(process.argv[1]);
    const directory = process.argv[2];
    let now = Number(process.argv[3]);
    Date.now = () => now;
    const vault = {
      available: () => true,
      status: () => ({ available:true, counts:{}, bytes:0 })
    };
    const other = createLearningController({ directory, vault, enabled:true });
    other.setPrivate(false);
    assert.equal(other.status().granted, false);
    assert.equal(other.capture(++now), null);
  `, require.resolve("../electron/learningController.cjs"), path.dirname(file), String(tick())], {
    windowsHide: true, encoding: "utf8", env: { ...process.env, ELECTRON_RUN_AS_NODE:"1" }
  });
  assert.equal(restart.status, 0, restart.stderr);
  const fresh = make();
  fresh.setPrivate(false);
  assert.equal(fresh.status().active, false);
  assert.equal(fresh.grant().active, true);
  fresh.revoke();
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
});

test("a redirected settings directory cannot authorize actions or trigger a vault clear", t => {
  const { controller: c, file, directory, vault } = fixture(t);
  const sibling = path.join(path.dirname(directory), "sibling");
  fs.mkdirSync(sibling);
  fs.writeFileSync(path.join(sibling, "consent.json"), JSON.stringify({ version:1, ts:Date.now() }));
  fs.symlinkSync(sibling, directory, process.platform === "win32" ? "junction" : "dir");
  let cleared = false;
  vault.clear = () => { cleared = true; };
  try {
    c.setPrivate(false);
    assert.equal(c.capture(Date.now()), null);
    assert.throws(() => c.grant());
    assert.throws(() => c.clear());
    assert.equal(cleared, false);
    assert.equal(fs.existsSync(file), true);
  } finally {
    fs.unlinkSync(directory);
  }
});
