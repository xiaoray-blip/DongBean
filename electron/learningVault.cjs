"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MAX_VAULT_BYTES = 16 * 1024 * 1024;
const MAX_BODY = MAX_VAULT_BYTES - 16_384;
const KINDS = ["corpus", "index", "sample", "pair", "adapter", "cache", "eval"];
const GLOBAL = new Set(["adapter", "cache", "eval"]);
const MAGIC = Buffer.from("DBVAULT\x01", "ascii");
const NONCE = 12, TAG = 16;
const FILE = "learning.vault", TEMP = FILE + ".tmp";
const check = ok => { if (!ok) throw new Error("Invalid learning vault"); };

function normalizeVaultHost(input) {
  if (typeof input !== "string" || input.length > 255 || /[^\x20-\x7e]/.test(input)) return "";
  const host = input.trim().toLowerCase().replace(/\.$/, "");
  if (host.length > 253 || !host.includes(".") || !/\.[a-z][a-z0-9-]*$/.test(host) ||
      /\.(?:localhost|local|internal|lan|intranet|private|home|localdomain|corp|arpa|onion|invalid)$/.test(host)) return "";
  return host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ? host : "";
}

function fields(value, limit) {
  check(value && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value)));
  const keys = Reflect.ownKeys(value);
  check(keys.length <= limit);
  for (const key of keys) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    check(typeof key === "string" && key.length <= 128 && !["__proto__", "constructor", "prototype", "toJSON"].includes(key) &&
      property.enumerable && Object.hasOwn(property, "value"));
  }
  return keys;
}

function array(value, limit) {
  check(Array.isArray(value) && value.length <= limit && Object.getPrototypeOf(value) === Array.prototype &&
    Reflect.ownKeys(value).length === value.length + 1);
  for (let i = 0; i < value.length; i++) {
    const property = Object.getOwnPropertyDescriptor(value, i);
    check(property?.enumerable && Object.hasOwn(property, "value"));
  }
}

// Validate both new records and authenticated imports. Cap work before
// serializing and reject accessors, cycles and implicit JSON conversions.
function validate(rows) {
  array(rows, 20_000);
  const ids = new Set();
  let nodes = 0, bytes = 2;
  function visit(value, depth) {
    check(depth <= 12 && ++nodes <= 500_000);
    if (typeof value === "string") {
      check(value.length <= 262_144);
      bytes += Buffer.byteLength(JSON.stringify(value));
      check(bytes <= MAX_BODY);
    } else if (value && typeof value === "object") {
      if (Array.isArray(value)) {
        array(value, 16_384);
        for (const item of value) visit(item, depth + 1);
      } else {
        for (const key of fields(value, 256)) visit(value[key], depth + 1);
      }
    } else check(value === null || typeof value === "boolean" || Number.isFinite(value));
  }
  const checked = [];
  let total = 2;
  for (const row of rows) {
    const keys = fields(row, 4);
    check(["id", "kind", "hosts", "data"].every(k => keys.includes(k)));
    const { id, kind, hosts, data } = row;
    check(typeof id === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(id) && !ids.has(id));
    ids.add(id);
    check(KINDS.includes(kind));
    array(hosts, 32);
    const normalized = hosts.map(normalizeVaultHost);
    check((normalized.length || GLOBAL.has(kind)) && normalized.every(Boolean) &&
      new Set(normalized).size === normalized.length);
    check(data && typeof data === "object" && !Array.isArray(data));
    visit(data, 0);
    const item = { id, kind, hosts:normalized, data };
    const size = Buffer.byteLength(JSON.stringify(item));
    total += size + 1;
    check(size <= 1_048_576 && total <= MAX_BODY);
    checked.push(item);
  }
  return checked;
}

function protectedStorage(storage) {
  try {
    if (storage?.isEncryptionAvailable() !== true || typeof storage.encryptString !== "function" ||
        typeof storage.decryptString !== "function") return false;
    const backend = storage.getSelectedStorageBackend?.();
    return backend !== "basic_text" && !(process.platform === "linux" && backend === "unknown");
  } catch { return false; }
}

// Each rewrite has its own random key. The version, OS-wrapped key and
// nonce are authenticated along with all records in a single GCM message.
function seal(storage, rows) {
  const body = Buffer.from(JSON.stringify(validate(rows)), "utf8");
  const key = crypto.randomBytes(32);
  try {
    const token = key.toString("base64");
    const wrapped = storage.encryptString(token);
    check(Buffer.isBuffer(wrapped) && wrapped.length > 0 && wrapped.length <= 8192 &&
      !wrapped.includes(key) && !wrapped.includes(token) && storage.decryptString(wrapped) === token);
    const iv = crypto.randomBytes(NONCE);
    const size = Buffer.alloc(2);
    size.writeUInt16BE(wrapped.length);
    const header = Buffer.concat([MAGIC, size, wrapped, iv]);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv, { authTagLength:TAG });
    cipher.setAAD(header);
    return Buffer.concat([header, cipher.update(body), cipher.final(), cipher.getAuthTag()]);
  } finally {
    key.fill(0);
    body.fill(0);
  }
}

function unseal(storage, bytes) {
  check(Buffer.isBuffer(bytes) && bytes.length <= MAX_VAULT_BYTES && bytes.subarray(0,MAGIC.length).equals(MAGIC));
  const length = bytes.readUInt16BE(MAGIC.length);
  const start = MAGIC.length + 2;
  const offset = start + length + NONCE;
  check(length > 0 && length <= 8192 && bytes.length >= offset + TAG + 2 && bytes.length - offset - TAG <= MAX_BODY);
  const wrapped = bytes.subarray(start, start + length);
  const token = storage.decryptString(wrapped);
  check(typeof token === "string" && token.length === 44);
  const key = Buffer.from(token, "base64");
  let body;
  try {
    check(key.length === 32 && key.toString("base64") === token && !wrapped.includes(key) && !wrapped.includes(token));
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, bytes.subarray(offset - NONCE, offset), { authTagLength:TAG });
    decipher.setAAD(bytes.subarray(0, offset));
    decipher.setAuthTag(bytes.subarray(-TAG));
    body = decipher.update(bytes.subarray(offset, -TAG));
    check(decipher.final().length === 0);
    return validate(JSON.parse(body.toString("utf8")));
  } finally {
    key.fill(0);
    body?.fill(0);
  }
}

const stat = name => fs.lstatSync(name, { bigint:true, throwIfNoEntry:false });
const same = (a, b) => a && b && a.dev === b.dev && a.ino === b.ino;

function folderFor(directory, create) {
  check(typeof directory === "string" && path.isAbsolute(directory) && !directory.split(/[\\/]/).includes(".."));
  const name = path.resolve(directory), root = path.parse(name).root;
  check(name !== root && (process.platform !== "win32" || /^[a-z]:\\$/i.test(root)));
  // Check each component before descending. Native canonicalization permits
  // Windows short names but must not redirect to a different parent.
  let parent = root;
  for (const part of name.slice(root.length).split(path.sep)) {
    check(process.platform !== "win32" || (!/[<>:"|?*\x00-\x1f]/.test(part) && !/[. ]$/.test(part)));
    const next = path.join(parent, part);
    let info = stat(next);
    if (!info) {
      if (!create) return null;
      fs.mkdirSync(next, { mode:0o700 });
      info = stat(next);
    }
    check(info?.isDirectory() && !info.isSymbolicLink());
    const canonical = fs.realpathSync.native(next);
    const shortName = process.platform === "win32" && /^[^\\/.]{1,6}~\d+(?:\.[^\\/.]{1,3})?$/.test(part);
    check((shortName || !path.relative(next, canonical)) &&
      !path.relative(parent, path.dirname(canonical)) && same(info, stat(canonical)));
    parent = canonical;
  }
  return parent;
}

function regular(file) {
  const info = stat(file);
  if (info) check(info.isFile() && !info.isSymbolicLink() && info.nlink === 1n &&
    !path.relative(file, fs.realpathSync.native(file)));
  return info;
}

const unchanged = (a, b) => same(a, b) && a.size === b.size && a.mtimeNs === b.mtimeNs;

function readFile(file) {
  const info = regular(file);
  if (!info) return null;
  check(info.size <= MAX_VAULT_BYTES);
  const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
  try {
    check(same(info, fs.fstatSync(fd, { bigint:true })));
    const buffer = Buffer.alloc(Number(info.size));
    let offset = 0;
    while (offset < buffer.length) {
      const count = fs.readSync(fd, buffer, offset, buffer.length - offset, null);
      check(count > 0);
      offset += count;
    }
    check(unchanged(info, regular(file)) && unchanged(info, fs.fstatSync(fd, {bigint:true})));
    return { buffer, info };
  } finally { fs.closeSync(fd); }
}

function discard(folder, file) {
  const target = path.join(folder, file);
  if (regular(target)) fs.unlinkSync(target);
}

function commit(folder, bytes, before) {
  const temp = path.join(folder, TEMP), target = path.join(folder, FILE);
  const initial = regular(target);
  check(before ? unchanged(before, initial) : !initial);
  discard(folder, TEMP);
  const fd = fs.openSync(temp, "wx", 0o600);
  let created, renamed = false;
  try {
    try {
      created = regular(temp);
      check(same(created, fs.fstatSync(fd, { bigint:true })));
      fs.writeFileSync(fd, bytes);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    const current = regular(target);
    check((before ? unchanged(before, current) : !current) && same(created, regular(temp)));
    fs.renameSync(temp, target);
    renamed = true;
  } finally {
    if (!renamed && created && same(created, regular(temp))) fs.unlinkSync(temp);
  }
}

function createVault({ directory, safeStorage }) {
  const available = () => protectedStorage(safeStorage);
  // Avoid forwarding filesystem paths, decrypted fields or OS errors to IPC.
  const guarded = action => (...args) => {
    try { return action(...args); }
    catch { throw new Error("Learning vault operation failed"); }
  };
  function load() {
    check(available());
    const folder = folderFor(directory, false);
    const data = folder && readFile(path.join(folder, FILE));
    return data ? { rows:unseal(safeStorage, data.buffer), bytes:data.buffer.length, info:data.info } : { rows:[], bytes:0 };
  }
  function clear() {
    const folder = folderFor(directory, false);
    if (!folder) return;
    discard(folder, TEMP);
    discard(folder, FILE);
  }
  function save(rows, before) {
    const bytes = seal(safeStorage, rows);
    if (rows.length) return commit(folderFor(directory, true), bytes, before);
    const folder = folderFor(directory, false);
    if (!folder) return;
    const current = regular(path.join(folder, FILE));
    check(before ? unchanged(before, current) : !current);
    discard(folder, TEMP);
    if (before) discard(folder, FILE);
  }
  return Object.freeze({
    available,
    status: guarded(() => {
      const counts = Object.fromEntries(KINDS.map(kind => [kind, 0]));
      if (!available()) return { available:false, counts, bytes:0 };
      const { rows, bytes } = load();
      for (const row of rows) counts[row.kind]++;
      return { available:true, counts, bytes };
    }),
    read: guarded(() => load().rows),
    // An unreadable vault requires explicit erasure, never implicit replacement.
    replace: guarded(rows => save(rows, load().info)),
    removeHost: guarded(input => {
      const host = normalizeVaultHost(input);
      check(host);
      const { rows, info } = load();
      // Rank grouping strips www. Removing either spelling must also
      // erase the canonical sample, pair references and global candidate.
      const groupHost = host.replace(/^(?:www\.)+/, "");
      const keep = rows.filter(row => row.hosts.length && !row.hosts.some(h =>
        h === host || h.endsWith("." + host) || (row.data.type === "rank14" && h === groupHost)));
      if (keep.length !== rows.length) return save(keep, info);
      const folder = folderFor(directory, false);
      if (folder) discard(folder, TEMP);
    }),
    clear: guarded(clear),
    backup: guarded(() => seal(safeStorage, load().rows)),
    restore: guarded(buffer => {
      check(available());
      save(unseal(safeStorage, buffer));
    })
  });
}

module.exports = { createVault, normalizeVaultHost, MAX_VAULT_BYTES };
