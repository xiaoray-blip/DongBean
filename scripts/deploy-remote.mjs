// SPDX-License-Identifier: GPL-2.0-only
// Set DEPLOY_URL and DEPLOY_API_KEY in the process environment. No renderer defaults.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { serverFiles } from "../server/lib/deployManifest.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const limit = 50 * 1024 * 1024;

function destination(env) {
  const key = env.DEPLOY_API_KEY?.trim();
  const address = env.DEPLOY_URL?.trim();
  if (!key || !/^[!-~]+$/.test(key) || !address) throw Error("请在进程环境中设置 DEPLOY_URL 和 DEPLOY_API_KEY。");
  let url;
  try { url = new URL(address); } catch {}
  if (!url || url.protocol !== "https:" || url.username || url.password ||
      !/^https:\/\/[^/@\\\s]+(?:\/[^?#\\\s]*)?$/i.test(address)) {
    throw Error("DEPLOY_URL 须为 HTTPS 服务地址，不能包含凭据、查询或片段。");
  }
  url.pathname = url.pathname.replace(/\/+$/, "") + "/api/v1/admin/deploy";
  return { url, key };
}

export async function packServer(directory) {
  const files = serverFiles(directory);
  const archive = spawn("tar", ["-czf", "-", "-C", directory, ...files], {
    stdio: ["ignore", "pipe", "ignore"], windowsHide: true, timeout: 30000,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot }
  });
  return new Promise((accept, reject) => {
    const chunks = [];
    let bytes = 0;
    archive.stdout.on("data", buf => {
      bytes += buf.length;
      if (bytes > limit) archive.kill();
      else chunks.push(buf);
    });
    archive.on("error", reject);
    archive.stdout.on("error", reject);
    archive.on("close", code => {
      if (code !== 0 || !bytes || bytes > limit) reject(Error("archive"));
      else accept(Buffer.concat(chunks));
    });
  });
}

export async function deploy(env, request, directory = root) {
  const { url, key } = destination(env);
  const body = await packServer(directory).catch(() => { throw Error("部署源码检查或打包失败。"); });
  let response;
  try {
    response = await request(url, {
      method: "POST", redirect: "error", credentials: "omit", signal: AbortSignal.timeout(60000),
      headers: { "Content-Type": "application/gzip", Authorization: "Bearer " + key }, body
    });
    if (response.ok && (await response.json())?.ok === true) return;
  } catch {}
  const status = Number.isInteger(response?.status) ? " HTTP " + response.status : "";
  throw Error("部署失败。" + status);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 2) throw Error("仅支持通过进程环境指定部署地址和密钥。");
    await deploy(process.env, fetch);
    console.log("已部署，服务端正在重启。");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
