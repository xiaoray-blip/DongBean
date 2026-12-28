// SPDX-License-Identifier: GPL-2.0-only
"use strict";
const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { textFindings, privateFile, check } = require("./check-source.cjs");

test("home paths are detected without copying a real user name into the rule", () => {
  const account = "Demo User";
  for (const parts of [
    ["C:", "Users", account], ["D:", "Users", account, "repo"],
    ["D:", "Profiles", account, "repo"], ["E:", "workspace", "OneDrive - Example", "folder"],
    ["F:", "portable", "team", "Desktop", "fixture"],
    ["", "Users", account, "src"], ["", "home", "x", "repo"], ["", "root", "repo"]
  ]) {
    for (const sep of (parts[0] ? ["\\", "\\\\", "/"] : ["/"])) {
      assert.ok(textFindings('path="' + parts.join(sep) + '"').includes("machine-specific home"));
    }
  }
  for (const sample of ["https://example.invalid/desktop/", "https://example.org/home/work", "src/lib/home.ts"]) {
    assert.deepEqual(textFindings(sample), []);
  }
});

test("source gate rejects configuration, session history, training data and adapters", () => {
  for (const name of [
    ".env", "server/.env.staging", "server/data/tmp", "profiles/demo/cache.txt", "sessions/recent.json",
    "training-data/source.json", "adapters/example/config.json", "checkpoints/state.json",
    "tools/companion/audio-runtime/sessions.txt", "tools/companion/whisper-base/model.bin",
    "private.db-shm", "notes.sqlite3-wal", "snapshot.ndjson", "history.csv", "model.safetensors",
    "model.safetensors.index.json", "tensor.pt", "state.pkl", "keys.p12"
  ]) assert.equal(privateFile(name), true);
  for (const name of [".env.example", "tools/finetune/test_run_lora.py", "src/lib/workspace.ts"]) {
    assert.equal(privateFile(name), false);
  }
  assert.ok(textFindings("https://" + "test:synthetic" + "@demo.example").includes("credentials in URL"));
  assert.ok(textFindings("sk-" + "x".repeat(35)).includes("access key"));
  assert.ok(textFindings(["-----BEGIN", "PRIVATE KEY-----"].join(" ")).includes("private key"));
});

test("diagnostics expose rules and sequence numbers without file names or contents", t => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "source-check-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const marker = "synthetic-fixture";
  fs.writeFileSync(path.join(root, marker + ".db"), marker);
  fs.writeFileSync(path.join(root, marker + ".txt"), "sk-" + marker.repeat(3));
  const report = check(root);
  assert.equal(report.count, 2);
  assert.match(report.findings.join(), /private data/);
  assert.match(report.findings.join(), /access key/);
  assert.equal(JSON.stringify(report).includes(marker), false);
});
