"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { spawn } = require("node:child_process");

function plainFile(file) {
  const stat = fs.lstatSync(file, {throwIfNoEntry:false});
  return stat?.isFile() && stat.nlink === 1 && path.relative(file, fs.realpathSync.native(file)) === "";
}

async function seedDesktopPool({packaged, serverDir, dataDir}) {
  fs.mkdirSync(dataDir, {recursive:true});
  const target = path.join(dataDir, "browse-pool.json");
  if (fs.existsSync(target)) return;
  if (packaged) {
    // Only the standalone distributor supplies a freshly built public pool.
    const stamp = path.join(serverDir, "public-seed.sha256");
    const pool = path.join(serverDir, "data", "browse-pool.json");
    if (!plainFile(stamp) || !plainFile(pool)) return;
    const data = fs.readFileSync(pool);
    const digest = require("node:crypto").createHash("sha256").update(data).digest("hex");
    if (digest === fs.readFileSync(stamp,"utf8").trim()) fs.writeFileSync(target, data, {flag:"wx"});
    return;
  }
  const source = path.join(serverDir, "scripts", "import-static.mjs");
  if (!plainFile(source)) return;
  const {importPublicSites} = await import(pathToFileURL(source).href);
  const temp = fs.mkdtempSync(path.join(dataDir, "public-seed-"));
  const generated = path.join(temp, "browse-pool.json");
  try {
    importPublicSites(temp);
    fs.copyFileSync(generated, target, fs.constants.COPYFILE_EXCL);
  } finally {
    if (fs.existsSync(generated)) fs.unlinkSync(generated);
    fs.rmdirSync(temp);
  }
}

function installDesktopServices({register, trusted, localServer, app, safeStorage, dialog, crawler, companion}) {
  const { browseAddress } = require("./homeSession.cjs");
  const userData = () => app.getPath("userData");
  let changeRenderSession = null;
  let stopped = false;
  let owner = new AbortController();
  function bind(win, entry) {
    unbind();
    owner = new AbortController();
    changeRenderSession = localServer.bindRenderSession(win, entry);
    return !!changeRenderSession;
  }
  function unbind() {
    owner.abort();
    changeRenderSession = null;
  }
  function stop() { stopped = true; unbind(); localServer.stopLocalServer(); }

  register("playmate:crawl-search", (_event, payload) => {
    const query = typeof payload?.query === "string" ? payload.query : "";
    const limit = Number(payload?.limit);
    return crawler.crawlSearch(userData(), query, Number.isFinite(limit) ? limit : 32);
  });

  register("playmate:crawl-start", (_event, payload) => {
    const seeds = Array.isArray(payload?.seeds)
      ? payload.seeds.filter((s) => typeof s === "string")
      : crawler.DEFAULT_SEEDS;
    const limits = payload?.limits && typeof payload.limits === "object" ? payload.limits : {};
    return crawler.startCrawl(userData(), seeds, limits);
  });

  register("playmate:crawl-stop", () => crawler.stopCrawl());

  register("playmate:crawl-status", () => crawler.getCrawlStatus(userData()));

  // 服务连接配置：用 safeStorage 加密存到 userData/server-config.enc（含访问密钥）。
  const serverConfigPath = () => path.join(userData(), "server-config.enc");
  register("playmate:get-server-config", () => {
    try {
      const file = serverConfigPath();
      if (!fs.existsSync(file) || fs.statSync(file).size > 131072 || !safeStorage.isEncryptionAvailable()) return null;
      const buf = fs.readFileSync(file);
      const json = safeStorage.decryptString(buf);
      return JSON.parse(json);
    } catch {
      return null;
    }
  });
  register("playmate:set-server-config", (_event, cfg) => {
    try {
      if (!safeStorage.isEncryptionAvailable()) return { ok: false, error: "系统加密服务不可用，未保存密钥" };
      const json = JSON.stringify(cfg ?? {});
      if (Buffer.byteLength(json) > 32768) return { ok: false, error: "配置内容过长" };
      const out = safeStorage.encryptString(json);
      fs.mkdirSync(userData(), { recursive: true });
      fs.writeFileSync(serverConfigPath(), out);
      return { ok: true };
    } catch {
      return {ok:false, error:"本机配置未保存。"};
    }
  });

  // Start the child after initialising a new pool, without blocking the UI.
  const serverEntry = app.isPackaged
    ? path.join(process.resourcesPath, "server", "server.mjs")
    : path.join(__dirname, "..", "server", "server.mjs");
  const localDataDir = path.join(userData(), "browse-data");
  async function launch() {
    try {
      await seedDesktopPool({packaged:app.isPackaged, serverDir:path.dirname(serverEntry), dataDir:localDataDir});
    } catch {
      // Missing public assets must never trigger a fallback to a developer profile.
      console.warn("[local-server] seed_unavailable");
    }
    if (stopped) return;
    await localServer.startLocalServer({
      realtimeCrawl: process.env.DONGBEAN_REALTIME_CRAWL === "1",
      execPath: process.execPath,
      serverEntry,
      dataDir: localDataDir,
      models: {
        key: require("./modelBridge.cjs").modelVaultKey(localDataDir,safeStorage),
        askBuiltin: (system,user,signal) => companion.askBuiltin(system,user,signal),
        webMemory: engine => companion.webMemory(engine),
        imageToUrl: ({bgra,width,height}) => {
          const image=require("electron").nativeImage.createFromBitmap(Buffer.from(bgra,"base64"),{width,height,scaleFactor:1});
          if(image.isEmpty()) throw Error("无法转换图片。");
          return image.toDataURL();
        }
      },
      onLog: () => { if (!app.isPackaged) console.log("[local-server] activity"); }
    });
  }
  void launch().catch(() => console.warn("[local-server] start_failed"));
  register("playmate:set-render-session", (event, enabled) => {
    if (event.sender !== trusted()?.webContents) return null;
    return changeRenderSession?.(event, enabled) ?? null;
  });
  register("playmate:get-local-server", async event => {
    const {signal} = owner;
    let info = localServer.getLocalServerInfo();
    for (let i = 0; i < 25 && !signal.aborted && !info.ready && !info.error; i += 1) {
      await new Promise((r) => setTimeout(r, 200));
      info = localServer.getLocalServerInfo();
    }
    return !signal.aborted && trusted()?.webContents === event.sender ? info : null;
  });

  // 远程一键更新：把随包的 server/（排除 data）打成 tar.gz，POST 到远端 /api/v1/admin/deploy。
  register("playmate:deploy-server", async (_event, payload) => {
    const { signal } = owner;
    const active = () => !signal.aborted && trusted()?.webContents === _event.sender;
    try {
      const baseUrl = String(payload?.baseUrl || "").trim().replace(/\/$/, "");
      const adminKeyVal = String(payload?.adminKey || "").trim();
      if (!browseAddress(baseUrl)) return { ok: false, error: "invalid_base_url" };
      const endpoint = new URL(baseUrl);
      if (endpoint.protocol !== "https:" || endpoint.search || endpoint.hash || !adminKeyVal || adminKeyVal.length > 8192) {
        return { ok: false, error: "需要 HTTPS 服务地址和管理密钥" };
      }
      const { response } = await dialog.showMessageBox(trusted(), {
        type: "warning", buttons: ["取消", "确认部署"], defaultId: 0, cancelId: 0,
        message: "允许向 " + endpoint.origin + " 部署服务？",
        detail: "将向该服务器发送管理密钥和内置服务程序，并请求更新远程服务。不会打包本地数据。"
      });
      if (response !== 1 || !active()) return { ok: false, error: "已取消" };
      const resRoot = path.dirname(serverEntry); // .../server
      const packRoot = path.dirname(resRoot); // 含 "server" 的父目录
      const manifest = path.join(resRoot, "lib", "deployManifest.mjs");
      if (!plainFile(manifest))
        return {ok:false, error:"部署清单不可用。"};
      const {serverFiles} = await import(pathToFileURL(manifest).href);
      if (!active()) return {ok:false, error:"已取消"};
      const files = serverFiles(packRoot);
      const buf = await new Promise((resolve, reject) => {
        const tar = process.platform === "win32" ? path.join(process.env.SystemRoot, "System32", "tar.exe") : "tar";
        const p = spawn(tar, ["-czf", "-", "-C", packRoot, ...files], {
          stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 30000, signal
        });
        const chunks = [];
        let size = 0;
        p.stdout.on("data", chunk => {
          size += chunk.length;
          if (size > 32 * 1024 * 1024) {
            p.kill();
            reject(new Error("部署包超过 32 MB"));
          } else chunks.push(chunk);
        });
        p.on("error", reject);
        p.on("close", code => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error(`tar_exit_${code}`)));
      });
      if (!active()) return {ok:false, error:"已取消"};
      const headers = { "Content-Type": "application/gzip", Authorization: `Bearer ${adminKeyVal}` };
      const res = await fetch(`${baseUrl}/api/v1/admin/deploy`, {
        method: "POST", headers, body: buf, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(60000)])
      });
      try {
        return await res.json();
      } catch {
        return { ok: false, error: `bad_response_${res.status}` };
      }
    } catch {
      return {ok:false, error:active() ? "未能部署服务，请检查地址和程序包。" : "已取消"};
    }
  });

  return {bind, unbind, stop};
}
module.exports = { installDesktopServices, seedDesktopPool };
