/**
 * 服务端自更新：接收应用上传的 server.tar.gz，解包覆盖自身代码（保留 data/），然后自重启。
 * 高危：仅在 BROWSE_ADMIN_DEPLOY=1 且配置了 BROWSE_API_KEY 且鉴权通过时才允许调用。
 * 解包用系统 tar（Linux 自带），不引入 npm 依赖。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const MAX_BYTES = 50 * 1024 * 1024;

export function isAdminDeployEnabled() {
  return process.env.BROWSE_ADMIN_DEPLOY === "1";
}

function extractTarGz(buffer, dest) {
  return new Promise((resolve, reject) => {
    // 从 stdin 解包，避免临时文件路径（含 Windows 盘符冒号）被 tar 误判为远程主机
    const p = spawn("tar", ["-xz", "-C", dest], { stdio: ["pipe", "ignore", "pipe"] });
    let err = "";
    p.stderr?.on("data", (d) => {
      err += String(d);
    });
    p.on("error", reject);
    p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`tar_exit_${code}:${err.slice(0, 200)}`))));
    p.stdin.on("error", () => {});
    p.stdin.write(buffer);
    p.stdin.end();
  });
}

function rmrf(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
}

/**
 * @param {Buffer} buffer 上传的 .tar.gz（顶层应为 server/）
 * @param {{ targetServerDir: string, pm2Name?: string }} opts
 */
export async function applyDeploy(buffer, opts) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return { ok: false, error: "empty_body" };
  if (buffer.length > MAX_BYTES) return { ok: false, error: "too_large" };
  // gzip magic
  if (buffer[0] !== 0x1f || buffer[1] !== 0x8b) return { ok: false, error: "not_gzip" };

  const staging = path.join(os.tmpdir(), `dongni-deploy-stage-${process.pid}-${buffer.length}`);
  try {
    fs.mkdirSync(staging, { recursive: true });
    await extractTarGz(buffer, staging);

    const stagedServer = path.join(staging, "server");
    if (!fs.existsSync(path.join(stagedServer, "server.mjs"))) {
      return { ok: false, error: "bad_bundle" };
    }

    // 覆盖运行目录的 server/**，跳过 data/（保留池子/缓存/llm-config）
    const targetDir = opts.targetServerDir;
    fs.mkdirSync(targetDir, { recursive: true });
    fs.cpSync(stagedServer, targetDir, {
      recursive: true,
      force: true,
      filter: (src) => {
        const rel = path.relative(stagedServer, src);
        return !(rel === "data" || rel.startsWith(`data${path.sep}`));
      }
    });

    scheduleRestart(opts.pm2Name);
    return { ok: true, restarting: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    setTimeout(() => rmrf(staging), 2000);
  }
}

function scheduleRestart(pm2Name) {
  const name = pm2Name || process.env.BROWSE_PM2_NAME || "dongni-browse";
  setTimeout(() => {
    try {
      const p = spawn("pm2", ["restart", name], { detached: true, stdio: "ignore" });
      p.on("error", () => process.exit(0)); // 无 pm2 → 退出让守护进程拉起
      p.unref();
    } catch {
      process.exit(0);
    }
  }, 600);
}
