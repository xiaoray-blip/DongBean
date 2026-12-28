"use strict";
const { promises: fs, constants } = require("node:fs");
const path = require("node:path");
const { TextDecoder } = require("node:util");
const { randomUUID } = require("node:crypto");

const maxBytes = 512 * 1024;
const maxFiles = 1200;
const maxChars = 80000;
const skipped = /^(?:node_modules|bower_components|vendor|vendors|third[-_]?party|packages-cache|dependencies|deps|external|__pycache__|venv|env|site-packages|dist|out|output|outputs|target|coverage|build|builds|bin|obj|debug|release|releases|generated|cache|tmp|temp|logs?|data|db|backups?|config|configs|settings|private|secrets?|certs?|keys?|credentials?|cmake-build-.*)$/i;
const sensitive = /(?:private|secret|credential|passwd|password|apikey|accesskey|authkey|keychain|keystore|id_rsa|id_ed25519|token|\.env|密钥|密码|私有|隐私|凭据|(?:^|[-._ ])(?:env|key|keys|cert|config|settings|auth|oauth|session|cookie|cookies|local|prod|production|database|connection|service[-_]?account)(?=[-._ ]|$))/i;
const source = /\.(?:md|mdx|rst|txt|adoc|tex|js|jsx|ts|tsx|cjs|mjs|mts|cts|vue|svelte|css|scss|sass|less|html?|py|pyi|java|kt|kts|swift|go|rs|cpp|cxx|cc|c|h|hpp|hxx|m|mm|cs|fs|vb|scala|rb|php|lua|dart|jl|r|pl|sh|ps1|v|sv|svh|vhd|vhdl|asm|s|sql|graphql|proto)$/i;
const omit = name => !name || name.startsWith(".") || /[\\:\x00-\x1f\u202a-\u202e\u2066-\u2069]|[. ]$/.test(name)
  || sensitive.test(name) || skipped.test(name);
function allowed(name) {
  return !omit(name) && !/\.(?:min|bundle|generated|prod)\./i.test(name) &&
    (source.test(name) || /^(?:README|LICENSE|CHANGELOG|Makefile|CMakeLists\.txt|package\.json)$/i.test(name));
}
const same = (a, b) => path.relative(a, b) === "";
const unchanged = (a, b) => a.dev === b.dev && a.ino === b.ino;
const usable = s => s.isFile() && s.nlink === 1n && s.size > 0 && s.size <= maxBytes;
const changed = () => Error("目录或文件已变化，请重新选择目录。");

// Identity is the lifetime of one native grant, never a name, path or hash.
// The host sees only the identity object and a version. Listed positions stay
// inside this reader, disappear on close, and are never added to an IPC reply.
function projection(now, expires) {
  let closed = false, revision = 1, prior;
  const owner = Object.freeze({
    get current() { return !closed && now() < expires; },
    get revision() { return revision; }
  });
  return {
    close() { closed = true; prior = undefined; },
    deliver(observe, positions) {
      if (!observe || !owner.current) return;
      if (positions && (!prior || prior.length !== positions.length || positions.some((v, i) => prior[i] !== v))) {
        prior = positions;
        revision++;
      }
      observe(Object.freeze({ owner, revision }));
    }
  };
}

function createReader(dialog, now = Date.now) {
  // A panel may only use the grant returned with its own directory listing.
  // Cancellation, expiry and close invalidate in-flight reads, never other panels.
  const grants = new Map();
  const ttl = 15 * 60 * 1000;
  let generation = 0;
  function reset() {
    for (const grant of grants.values()) grant.projection.close();
    grants.clear(); generation++;
  }
  function close(sessionId) {
    grants.get(sessionId)?.projection.close();
    return typeof sessionId === "string" && grants.delete(sessionId);
  }
  function valid(sessionId, grant) {
    if (!grant || grants.get(sessionId) !== grant) return false;
    if (now() < grant.expires) return true;
    close(sessionId);
    return false;
  }
  async function pick(win, observe, { signal, prompt = show => show() } = {}) {
    signal?.throwIfAborted();
    const ticket = generation;
    const choice = await prompt(() => dialog.showOpenDialog(win, {
      title: "选择代码目录，仅列出可选文件", properties: ["openDirectory", "dontAddToRecent"]
    }));
    signal?.throwIfAborted();
    if (ticket !== generation || choice.canceled || !choice.filePaths.length) return null;
    const selected = choice.filePaths[0];
    if (!path.isAbsolute(selected) || /^[/\\]{2}/.test(selected)) throw Error("请选择本机项目目录。");
    const picked = await fs.lstat(selected).catch(() => null);
    if (!picked?.isDirectory() || picked.isSymbolicLink()) throw Error("请选择普通目录，不能使用链接。");
    // Windows may return a short (8.3) parent directory alias. Pin the real root once.
    const root = await fs.realpath(selected).catch(() => "");
    if (!root || /^[/\\]{2}/.test(root)) throw Error("请选择本地目录。");
    if (root === path.parse(root).root || omit(path.basename(root)))
      throw Error("请选择项目源码目录，避开磁盘根目录、依赖和私有目录。");
    const listed = new Map();
    let entries = 0;
    const full = () => signal?.aborted || ticket !== generation || listed.size >= maxFiles || entries >= 12000;
    async function scan(dir, prefix, depth) {
      if (full() || depth > 12) return;
      const folder = await fs.lstat(dir);
      if (!folder.isDirectory() || folder.isSymbolicLink() || !same(await fs.realpath(dir), dir)) throw changed();
      for await (const entry of await fs.opendir(dir)) {
        if (full()) break;
        entries++;
        if (entry.isSymbolicLink() || omit(entry.name)) continue;
        const name = prefix + entry.name;
        if (name.length > 360) continue;
        const file = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await scan(file, name + "/", depth + 1).catch(() => {});
        } else if (entry.isFile() && allowed(entry.name)) {
          // No file content, MIME probing or indexing at directory-selection time.
          const st = await fs.lstat(file, { bigint: true }).catch(() => null);
          if (st && usable(st)) listed.set(name, st);
        }
      }
    }
    try {
      const identity = await fs.lstat(root, { bigint: true });
      await scan(root, "", 0);
      if (signal?.aborted || ticket !== generation) return null;
      const label = path.basename(root);
      for (const [id, grant] of grants) valid(id, grant);
      if (grants.size >= 20) throw Error("打开的目录过多，请关闭不使用的目录。");
      const files = [...listed].map(([name, st]) => ({ name, size: Number(st.size) }));
      files.sort((a, b) => a.name.localeCompare(b.name, "zh-CN", { numeric: true }));
      if (signal?.aborted || ticket !== generation) return null;
      const sessionId = randomUUID();
      const expires = now() + ttl, scope = projection(now, expires);
      grants.set(sessionId, { root, identity, label, listed, expires, projection: scope });
      try {
        scope.deliver(observe);
        signal?.throwIfAborted();
      } catch (error) {
        close(sessionId);
        throw error;
      }
      return { files, label, sessionId };
    } catch {
      throw Error("无法列出此目录，请选择可访问的本地文件夹，不能使用链接。");
    }
  }

  async function read(sessionId, names, observe, { signal } = {}) {
    signal?.throwIfAborted();
    const grant = grants.get(sessionId);
    if (!valid(sessionId, grant)) throw Error("本次目录授权无效或已过期，请重新选择目录。");
    if (!Array.isArray(names) || !names.length || names.length > 8 || new Set(names).size !== names.length ||
        !names.every(n => typeof n === "string" && grant.listed.has(n))) {
      throw Error("请从当前列表勾选 1 到 8 个不同的文件。");
    }
    names = names.slice();
    const { root, label, listed, identity } = grant;
    let text = "";
    for (const [index, name] of names.entries()) {
      signal?.throwIfAborted();
      const expected = listed.get(name);
      const file = path.join(root, name);
      const matches = st => usable(st) && unchanged(st, expected) && st.size === expected.size &&
        st.mtimeNs === expected.mtimeNs && st.ctimeNs === expected.ctimeNs;
      let body;
      try {
        if (!valid(sessionId, grant) || !unchanged(await fs.lstat(root, { bigint: true }), identity)) throw changed();
        let part = root;
        for (const segment of name.split("/").slice(0, -1)) {
          signal?.throwIfAborted();
          part = path.join(part, segment);
          if (!(await fs.lstat(part)).isDirectory()) throw changed();
        }
        if (!matches(await fs.lstat(file, { bigint: true })) || !same(file, await fs.realpath(file))) throw changed();
        signal?.throwIfAborted();
        const handle = await fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW || 0) | (constants.O_NONBLOCK || 0));
        try {
          if (!valid(sessionId, grant) || !matches(await handle.stat({ bigint: true })) || !same(file, await fs.realpath(file))) throw changed();
          const bytes = Buffer.alloc(Number(expected.size));
          let offset = 0;
          while (offset < bytes.length) {
            signal?.throwIfAborted();
            const chunk = await handle.read(bytes, offset, bytes.length - offset, offset);
            if (!chunk.bytesRead || !valid(sessionId, grant)) throw changed();
            offset += chunk.bytesRead;
          }
          if (!matches(await handle.stat({ bigint: true }))) throw changed();
          signal?.throwIfAborted();
          body = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
          if (body.includes("\0")) throw Error();
        } finally { await handle.close(); }
      } catch {
        signal?.throwIfAborted();
        throw Error("读取失败，请重新选择目录并确认文件是未改动的 UTF-8 文本：" + name);
      }
      signal?.throwIfAborted();
      if (!valid(sessionId, grant)) throw changed();
      const title = (index ? "\n\n" : "") + "── " + name + " ──\n";
      const budget = Math.floor((maxChars - text.length) / (names.length - index)) - title.length;
      const marker = "\n… 本文件仅导入前段";
      if (body.length > budget) body = body.slice(0, budget - marker.length).replace(/[\ud800-\udbff]$/, "") + marker;
      text += title + body;
    }
    if (observe) {
      const order = [...listed.keys()];
      grant.projection.deliver(observe, names.map(name => order.indexOf(name)));
    }
    return { name: label + " · " + names.length + " 个文件", text };
  }
  return { pick, read, close, reset };
}

module.exports = { createReader };
