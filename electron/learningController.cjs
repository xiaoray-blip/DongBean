"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { normalizeVaultHost } = require("./learningVault.cjs");

const consentVersion = 1;

function createLearningController({ directory, vault, enabled = false }) {
  if (!path.isAbsolute(directory)) throw Error("Invalid consent directory");
  const file = path.join(directory, "consent.json");
  const withdrawnFile = path.join(directory, "consent.revoked");
  let privateMode = true;
  let since = null;
  let withdrawn = false;
  let owner;
  let after = 0;
  let changing = false;

  function settings() {
    const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
    if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) throw Error("Invalid consent directory");
    return Boolean(stat);
  }

  function readConsent() {
    try {
      if (!settings() || fs.lstatSync(withdrawnFile, { throwIfNoEntry: false })) return null;
      const stat = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!stat?.isFile() || stat.nlink !== 1 || stat.size > 1024) return null;
      const value = JSON.parse(fs.readFileSync(file, "utf8"));
      if (value?.version !== consentVersion || Object.keys(value).length !== 2 ||
          !Number.isSafeInteger(value.ts) || value.ts <= 0 || value.ts > Date.now()) return null;
      return value.ts;
    } catch {
      return null;
    }
  }

  // Only explicit confirmation can create consent. A partial write never
  // becomes authoritative, and backups are confined to a separate directory.
  function saveConsent(ts) {
    if (!settings()) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    settings();
    const tmp = path.join(directory, ".consent-" + randomUUID() + ".tmp");
    const fd = fs.openSync(tmp, "wx", 0o600);
    try {
      try {
        fs.writeFileSync(fd, JSON.stringify({ version: consentVersion, ts }));
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmp, file);
      if (fs.lstatSync(withdrawnFile, { throwIfNoEntry: false })) fs.unlinkSync(withdrawnFile);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  function forgetConsent() {
    // A locked grant may remain readable for another process. Create a
    // persistent veto first. Only a fresh explicit grant can supersede it.
    if (fs.lstatSync(file, { throwIfNoEntry: false })) {
      if (!fs.lstatSync(withdrawnFile, { throwIfNoEntry: false })) {
        try {
          const fd = fs.openSync(withdrawnFile, "wx", 0o600);
          try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        } catch {
          // The filesystem may still permit unlink when it is full.
          fs.unlinkSync(file);
          return;
        }
      }
      fs.unlinkSync(file);
    }
    if (fs.lstatSync(withdrawnFile, { throwIfNoEntry: false })) fs.unlinkSync(withdrawnFile);
  }

  function available() {
    try { return enabled === true && vault.available() === true; }
    catch { return false; }
  }

  // Drop the old capability before dispatching abort: a synchronous listener
  // must not be able to start another task inside a deletion or restore.
  function fence(action) {
    if (changing) throw Error("Learning session changing");
    changing = true;
    const old = owner;
    owner = undefined;
    try {
      old?.abort();
      action();
    } finally {
      changing = false;
    }
  }

  function refresh() {
    if (changing || privateMode) return;
    if (since !== null && readConsent() !== since) since = null;
    if (since === null || !available()) {
      if (owner) fence(() => {});
    } else if (!owner) {
      after = Math.max(Date.now(), since);
      owner = new AbortController();
    }
  }

  function setPrivate(on) {
    if (on !== false) {
      privateMode = true;
      if (!changing && owner) fence(() => {});
      return;
    }
    if (changing) throw Error("Learning session changing");
    if (privateMode && !withdrawn) since = readConsent();
    privateMode = false;
    refresh();
  }

  function status() {
    refresh();
    const info = privateMode || changing ? { counts: {}, bytes: 0 } : vault.status();
    const ready = available() && info.available !== false;
    if (!ready && owner) fence(() => {});
    return {
      available: ready, granted: since !== null, active: Boolean(owner) && !privateMode,
      since, counts: { ...info.counts }, bytes: info.bytes
    };
  }

  function requireManagement() {
    if (privateMode || changing) throw Error("Learning management unavailable");
  }

  function grant() {
    requireManagement();
    refresh();
    if (!available()) throw Error("Learning unavailable");
    if (since === null) {
      const ts = Date.now();
      saveConsent(ts);
      withdrawn = false;
      since = ts;
    }
    return status();
  }

  function withdraw(erase) {
    fence(() => {
      since = null;
      withdrawn = true; // Even an unlink failure cannot resume this grant.
      const exists = settings(); // Do not touch a vault under a redirected parent.
      try {
        if (exists) forgetConsent();
      } finally {
        if (erase) vault.clear();
      }
    });
    return status();
  }

  function removeHost(host) {
    requireManagement();
    const domain = normalizeVaultHost(host);
    if (!domain) throw Error("Invalid host");
    fence(() => vault.removeHost(domain));
    return status();
  }

  function backup() {
    requireManagement();
    return vault.backup();
  }

  function restore(bytes) {
    requireManagement();
    const current = status();
    if (!current.active || !Buffer.isBuffer(bytes) || Object.values(current.counts).some(n => n !== 0)) {
      throw Error("Restore requires authorization and an empty vault");
    }
    fence(() => {
      if (privateMode || !available() || since === null || since !== readConsent()) throw Error("Restore cancelled");
      vault.restore(bytes);
    });
    return status();
  }

  function capture(ts) {
    refresh();
    // Millisecond timestamps cannot order two events within a boundary tick.
    if (!owner || !Number.isSafeInteger(ts) || ts <= after || ts > Date.now()) return null;
    return owner.signal;
  }

  function check(signal) {
    refresh();
    if (!owner || owner.signal !== signal || signal.aborted) throw Error("Stale learning task");
  }

  return {
    setPrivate, status, grant, revoke: () => withdraw(false), clear: () => withdraw(true),
    removeHost, backup, restore, capture,
    // Invalidate in-flight work without modifying consent or blocking erasure.
    interrupt(){if(owner&&!changing)fence(()=>{})},
    read(signal) { check(signal); return vault.read(); },
    replace(signal, rows) { check(signal); return vault.replace(rows); }
  };
}

module.exports = { createLearningController };
