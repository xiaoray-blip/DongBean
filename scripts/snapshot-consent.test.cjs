// SPDX-License-Identifier: GPL-2.0-only
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { buildSync } = require("esbuild");

const { outputFiles } = buildSync({
  entryPoints: [path.resolve(__dirname, "../src/lib/store.ts")],
  define: { "import.meta.env": "{}" }, platform: "node", format: "cjs", bundle: true, write: false
});
function fixture() {
  const mod = { exports: {} };
  let data;
  const localStorage = {
    getItem: () => data ?? null,
    setItem: (_, value) => { data = value; }
  };
  new Function("module", "localStorage", outputFiles[0].text)(mod, localStorage);
  return { ...mod.exports, read: () => JSON.parse(data), seed: value => { data = JSON.stringify(value); } };
}
const samples = {
  windowsSnapshot: { at: 1, osCaption: "Test", inferredScene: "none", foregroundProductName: "Demo", title: "discard" },
  lastExternalSnapshot: { at: 2, osCaption: "Test", inferredScene: "none", foregroundProductName: "Demo", title: "discard" }
};

test("desktop snapshots need opt-in and privacy mode always takes priority", () => {
  for (const privacyMode of [false, true]) for (const sceneFromOs of [false, true]) {
    for (const windowsSignalsInBlend of [false, true]) {
      const api = fixture();
      const current = { ...api.freshState(), ...samples, privacyMode, sceneFromOs, windowsSignalsInBlend };
      const allowed = !privacyMode && (sceneFromOs || windowsSignalsInBlend);
      assert.equal(api.profileAllowsExternalSnapshot(current), allowed);
      api.saveState(current);
      const saved = api.read();
      assert.equal(saved.snapshotConsentVersion, 1);
      for (const key of Object.keys(samples)) {
        assert.equal(!!saved[key], allowed);
        assert.equal(saved[key]?.title, undefined);
        assert.equal(!!api.loadState()[key], allowed);
      }
      assert.equal(api.profileAllowsExternalSnapshot(api.loadState()), allowed);
    }
  }
});
test("legacy or malformed consent never revives OS signals on migration", () => {
  const api = fixture();
  assert.equal(api.profileAllowsExternalSnapshot(api.freshState()), false);
  for (const snapshotConsentVersion of [undefined, 0, "1", false]) {
    api.seed({ ...api.freshState(), ...samples, sceneFromOs: true, windowsSignalsInBlend: true, snapshotConsentVersion });
    const restored = api.loadState();
    assert.equal(restored.sceneFromOs, false);
    assert.equal(restored.windowsSignalsInBlend, false);
    assert.equal(restored.windowsSnapshot, undefined);
    assert.equal(restored.lastExternalSnapshot, undefined);
    api.saveState(restored);
    assert.equal(api.profileAllowsExternalSnapshot(api.loadState()), false);
  }
});
