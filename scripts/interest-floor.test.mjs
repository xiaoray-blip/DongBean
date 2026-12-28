import assert from "node:assert/strict";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const vite = await createServer({
  root: fileURLToPath(new URL("../", import.meta.url)), configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false }, appType: "custom"
});
after(() => vite.close());
const { interestFloorWaitMs: wait } = await vite.ssrLoadModule("/src/lib/interestFloor.ts");
const almost = { score: 60, progress: 0.75 };

test("only a single low-rated ready page may wait for a better in-flight page", () => {
  assert.equal(wait([41.9], [almost]), 2500);
  assert.equal(wait([42], [almost]), 0);
  assert.equal(wait([35, 40], [almost]), 0);
  assert.equal(wait([], [almost]), 0);
  assert.equal(wait([31], []), 0);
  assert.equal(wait([31], [{ ...almost, score: 59.9 }]), 0);
  assert.equal(wait([31], [{ ...almost, progress: 0.70 }]), 0);
  assert.equal(wait([31], [{ ...almost, progress: 0.701 }]), 2500);
  assert.equal(wait([31], [{ score: 99, progress: null }, { score: 32, progress: 0.99 }]), 0);
  assert.equal(wait([31], [{ score: 10, progress: null }, almost]), 2500);
});

test("unknown, complete, or corrupt pending observations cannot introduce a delay", () => {
  for (const progress of [null, undefined, 0, -1, 1, 75, NaN, Infinity, "0.9"]) {
    assert.equal(wait([35], [{ ...almost, progress }]), 0);
  }
  for (const score of [NaN, -Infinity, Infinity, -1, 101, null, "35"]) {
    assert.equal(wait([score], [almost]), 0);
    assert.equal(wait([35], [{ ...almost, score }]), 0);
  }
});

test("the rollback switch and replay settings can shorten, but never extend, a swipe", () => {
  assert.equal(wait([35], [almost], { enabled: false }), 0);
  assert.equal(wait([35], [almost], { threshold: 35 }), 0);
  assert.equal(wait([45], [almost], { threshold: 50, maxWaitMs: 1500 }), 1500);
  assert.equal(wait([35], [almost], { maxWaitMs: 4000 }), 2500);
  assert.equal(wait([35], [almost], { maxWaitMs: 0 }), 0);
  assert.equal(wait([35], [almost], { maxWaitMs: NaN }), 0);
  assert.equal(wait([35], [almost], { threshold: Infinity }), 0);
});
