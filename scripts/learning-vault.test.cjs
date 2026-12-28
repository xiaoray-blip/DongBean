const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { createVault, normalizeVaultHost, MAX_VAULT_BYTES } = require("../electron/learningVault.cjs");

// Simulate the OS account with opaque, per-account handles. Real safeStorage
// is exercised separately in Electron. Test files never use the app profile.
function account() {
  const secrets = new Map();
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => "gnome_libsecret",
    encryptString(value) {
      const handle = randomBytes(32);
      secrets.set(handle.toString("hex"), value);
      return handle;
    },
    decryptString(handle) {
      const secret = secrets.get(handle.toString("hex"));
      if (!secret) throw Error("simulated account error with private details");
      return secret;
    }
  };
}
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dongbean-vault-"));
  t.after(() => {
    assert.equal(path.dirname(root), os.tmpdir());
    assert.match(path.basename(root), /^dongbean-vault-[\w-]{6}$/);
    fs.rmSync(root, { recursive:true, force:true, maxRetries:4 });
  });
  const directory = path.join(root, "data", "isolated");
  const safeStorage = account();
  const open = (protection = safeStorage, folder = directory) =>
    createVault({ directory:folder, safeStorage:protection });
  const files = () => fs.existsSync(directory) ? fs.readdirSync(directory) : [];
  const file = () => path.join(directory, files()[0]);
  return { root, directory, open, vault:open(), safeStorage, files, file };
}
const record = (id, kind = "corpus", hosts = ["example.org"]) =>
  ({ id, kind, hosts, data: { text:"private marker", nested:[null, true, 1.5, "中文资料"] } });
const rows = [record("document"), record("sub","index",["blog.example.org"]),
  record("choice","pair",["a.example.org", "other.test"]), record("train","sample"),
  record("weights","adapter"), record("global-model","adapter",[]), record("global-cache","cache",[]),
  record("trial","eval",[]), record("preserved","corpus",["notexample.org"]),
  record("other-cache","cache",["other.test"])];

test("one encrypted file, fresh encryption on replacement, restart and same-account backup", t => {
  const { vault, open, files, file, directory } = fixture(t);
  assert.equal(vault.available(), true);
  assert.equal(vault.status().bytes, 0);
  assert.deepEqual(vault.read(), []);
  assert.equal(fs.existsSync(directory), false);
  vault.replace(rows);
  assert.equal(files().length, 1);
  const disk = fs.readFileSync(file());
  assert.deepEqual(vault.status(), { available:true, bytes:disk.length,
    counts:{ corpus:2, index:1, sample:1, pair:1, adapter:2, cache:2, eval:1 } });
  const backup = vault.backup();
  for (const bytes of [backup, disk]) {
    assert.ok(Buffer.isBuffer(bytes));
    for (const marker of ["private marker", "example.org", "中文资料", "global-model"])
      assert.equal(bytes.includes(marker), false);
  }
  assert.deepEqual(open().read(), rows);
  vault.replace(rows);
  assert.notDeepEqual(fs.readFileSync(file()), disk);
  assert.throws(() => vault.restore(backup));
  vault.clear();
  assert.deepEqual(files(), []);
  open().restore(backup);
  assert.deepEqual(vault.read(), rows);
});

test("unavailable or plaintext storage cannot persist or decrypt; erase remains available", t => {
  const { vault, open, files, file } = fixture(t);
  vault.replace(rows);
  const before = fs.readFileSync(file());
  for (const unsafe of [null, { ...account(), isEncryptionAvailable: () => false },
    { ...account(), getSelectedStorageBackend: () => "basic_text" }]) {
    const locked = open(unsafe);
    assert.equal(locked.available(), false);
    assert.equal(locked.status().available, false);
    assert.throws(() => locked.replace(rows));
    assert.throws(() => locked.read());
    assert.throws(() => locked.backup());
  }
  const plaintext = { ...account(), encryptString: value => Buffer.from(value), decryptString: value => value.toString() };
  assert.throws(() => open(plaintext).replace(rows));
  assert.deepEqual(fs.readFileSync(file()), before);
  open(null).clear();
  assert.deepEqual(files(), []);
  assert.throws(() => open(plaintext).replace(rows));
  assert.deepEqual(files(), []);
});

test("corrupt, oversized and foreign backups leave an empty target untouched", t => {
  const { vault, open, file, files } = fixture(t);
  vault.replace(rows);
  const backup = vault.backup();
  const foreign = open(account());
  assert.throws(() => foreign.read(), error => !/private details|dongbean-vault-/.test(error.message));
  fs.writeFileSync(file(), "bad file");
  assert.throws(() => vault.read());
  assert.throws(() => vault.status());
  assert.throws(() => vault.backup());
  assert.throws(() => vault.restore(backup));
  vault.clear();
  assert.throws(() => foreign.restore(backup));
  for (const index of [0, 7, Math.floor(backup.length / 2), backup.length - 1]) {
    const broken = Buffer.from(backup);
    broken[index] ^= 1;
    assert.throws(() => vault.restore(broken));
  }
  for (const input of [JSON.stringify(rows), Buffer.from(JSON.stringify(rows)), backup.subarray(0, 16),
    Buffer.alloc(MAX_VAULT_BYTES + 1), Buffer.concat([backup, Buffer.alloc(1)])]) assert.throws(() => vault.restore(input));
  assert.deepEqual(files(), []);
});

test("domain deletion removes descendants, multi-source rows and unattributed derivatives", t => {
  const { vault, files } = fixture(t);
  vault.replace(rows);
  assert.equal(normalizeVaultHost(" WWW.Example.ORG. "), "www.example.org");
  for (const name of ["", 2, "example.com/", "https://example.org", "example.com:443",
    "a.local", "127.0.0.1", "*.example.org", "org", "x..org", "a@b.com", "a.internal"]) {
    assert.equal(normalizeVaultHost(name), "");
    assert.throws(() => vault.removeHost(name));
  }
  vault.removeHost(" EXAMPLE.ORG. ");
  assert.deepEqual(vault.read(), rows.slice(-2));
  vault.removeHost("notexample.org");
  vault.removeHost("other.test");
  assert.deepEqual(files(), []);
});

test("schema and JSON bounds reject unsafe or ambiguous records before committing", t => {
  const { vault, file } = fixture(t);
  vault.replace(rows);
  const before = fs.readFileSync(file());
  const cyclic = {};
  cyclic.self = cyclic;
  const getter = Object.defineProperty({}, "secret", { enumerable:true, get() { throw Error("read getter"); } });
  const good = record("one");
  const bad = [null, 5, "not rows", [good, good], [record("bad","unknown")], [record("bad","corpus",[])],
    [record("bad","sample",["https://a.com"])], [record("../bad")], [{...good, title:"extra"}],
    [record("x".repeat(129))], [record("many","pair", Array.from({length:33}, (_,i) => "a" + i + ".org"))],
    Array(20001).fill(good)];
  for (const data of [null, [], cyclic, getter, new Date(), {secret:NaN}, {x:undefined},
    JSON.parse('{"__proto__":{"polluted":1}}'), {big:"a".repeat(2**20)},
    Array.from({length:24}).reduce(x => ({x}), {})]) bad.push([{...good,data}]);
  for (const input of bad) assert.throws(() => vault.replace(input));
  const page = "x".repeat(120_000);
  assert.throws(() => vault.replace(Array.from({length:150}, (_,i) => ({ ...record("id"+i), data:{page} }))));
  assert.deepEqual(fs.readFileSync(file()), before);
  assert.deepEqual(vault.read(), rows);
});

test("write, flush and rename failures leave the original and clean encrypted staging files", t => {
  const { vault, file, files, directory } = fixture(t);
  vault.replace(rows);
  const before = fs.readFileSync(file());
  for (const method of ["writeFileSync","fsyncSync","renameSync","fstatSync"]) {
    const original = fs[method];
    try {
      fs[method] = () => { throw Error("private marker"); };
      assert.throws(() => vault.replace([record("new")]), error => !error.message.includes("private marker"));
    } finally { fs[method] = original; }
    assert.deepEqual(fs.readFileSync(file()), before);
    assert.equal(files().length, 1);
  }
  const tmp = path.join(directory, "learning.vault.tmp");
  fs.writeFileSync(tmp, before);
  vault.clear();
  assert.deepEqual(files(), []);
});

test("junction or symlink in the directory chain, hardlinked destination and unsafe stage are rejected", t => {
  const { vault, root, open, directory, file } = fixture(t);
  vault.replace(rows);
  const original = fs.readFileSync(file());
  const alias = path.join(root, "alias");
  fs.symlinkSync(path.dirname(directory), alias, process.platform === "win32" ? "junction" : "dir");
  const linked = open(account(), path.join(alias, "isolated"));
  for (const op of ["status","read","clear","backup"]) assert.throws(() => linked[op]());
  assert.throws(() => linked.replace([record("other")]));
  assert.deepEqual(fs.readFileSync(file()), original);
  const outside = path.join(root, "target");
  fs.linkSync(file(), outside);
  assert.throws(() => vault.read());
  assert.throws(() => vault.replace(rows));
  assert.throws(() => vault.clear());
  fs.unlinkSync(outside);
  fs.linkSync(file(), path.join(directory, "learning.vault.tmp"));
  assert.throws(() => vault.replace(rows));
  assert.throws(() => vault.clear());
  assert.deepEqual(fs.readFileSync(path.join(directory, "learning.vault")), original);
});

test("empty backup remains empty; replacing a locked or damaged vault requires explicit erasure", t => {
  const { vault, open, file, files } = fixture(t);
  vault.restore(vault.backup());
  assert.deepEqual(files(), []);
  vault.replace(rows);
  const before = fs.readFileSync(file());
  assert.throws(() => open(account()).replace([record("new")]));
  assert.deepEqual(fs.readFileSync(file()), before);
  fs.writeFileSync(file(), "damaged");
  assert.throws(() => vault.replace([record("other")]));
  assert.equal(fs.readFileSync(file(), "utf8"), "damaged");
  vault.clear();
  assert.deepEqual(files(), []);
});

test("unsafe targets and leftover writes cannot retain data after domain cleanup", t => {
  const { vault, root, file, directory, files } = fixture(t);
  vault.replace([record("kept", "corpus", ["keep.test"])]);
  const stage = path.join(directory, "learning.vault.tmp");
  fs.writeFileSync(stage, vault.backup());
  vault.removeHost("example.org");
  assert.deepEqual(files(), ["learning.vault"]);
  const outside = path.join(root, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "untouched"), "guard");
  const main = file();
  fs.unlinkSync(main);
  fs.symlinkSync(outside, main, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => vault.read());
  assert.throws(() => vault.clear());
  assert.throws(() => vault.replace(rows));
  assert.equal(fs.readFileSync(path.join(outside, "untouched"), "utf8"), "guard");
});

test("a new file failing handle validation is closed and unlinked", t => {
  const { vault, files } = fixture(t);
  const fstat = fs.fstatSync;
  try {
    fs.fstatSync = () => { throw Error("simulated stat failure"); };
    assert.throws(() => vault.replace(rows));
  } finally { fs.fstatSync = fstat; }
  assert.deepEqual(files(), []);
  vault.replace(rows);
  assert.deepEqual(vault.read(), rows);
});

test("a www deletion also removes canonical rank samples and their derived weights",t=>{
  const {vault}=fixture(t);
  const sample=record("rank14-s-demo","sample");
  sample.data.type="rank14";
  const keep=record("unrelated","corpus");
  vault.replace([sample,record("rank14-model","adapter",[]),keep]);
  vault.removeHost("www.example.org");
  assert.deepEqual(vault.read(),[keep]);
});
