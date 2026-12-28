// SPDX-License-Identifier: GPL-2.0-only
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { serverFiles } from "../server/lib/deployManifest.mjs";
import { deploy } from "./deploy-remote.mjs";

const project = fileURLToPath(new URL("../", import.meta.url));
const env = { DEPLOY_URL: "https://deploy.example.invalid/proxy/", DEPLOY_API_KEY: "unit-secret" };
function syntheticProject(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "deploy-source-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const members = serverFiles(project);
  for (const name of [...members, "server/data/events.db", "server/.env", "server/tests/debug.mjs",
    "server/lib/extra.mjs", "server/server.mjs.orig", "server/sessions.jsonl"]) {
    const member = path.join(root, name);
    fs.mkdirSync(path.dirname(member), { recursive: true });
    fs.writeFileSync(member, members.includes(name) ? "runtime" : "excluded");
  }
  return { root, members };
}

test("deploy requires explicit process credentials and an unambiguous HTTPS address", async () => {
  let sent = 0;
  const frontend = { VITE_BROWSE_POOL_API: env.DEPLOY_URL, VITE_BROWSE_POOL_API_KEY: env.DEPLOY_API_KEY };
  for (const overrides of [{}, { DEPLOY_API_KEY: env.DEPLOY_API_KEY }, { DEPLOY_URL: env.DEPLOY_URL },
    { ...env, DEPLOY_API_KEY: "   " }, ...["http://example.invalid", "https://user@example.invalid",
      "https://@example.invalid", "https://example.invalid/a?token=s", "https://example.invalid/#x",
      "https:example.invalid", "https://example.invalid\\x", "file:///test"].map(DEPLOY_URL => ({ ...env, DEPLOY_URL }))]) {
    await assert.rejects(deploy({ ...frontend, ...overrides }, () => { sent++; }), /DEPLOY_URL/);
  }
  assert.equal(sent, 0);
});

test("deploy sends only the shared runtime inventory, with no credential redirects", async t => {
  const { root, members } = syntheticProject(t);
  let sent = 0;
  await deploy(env, async (url, init) => {
    sent++;
    assert.equal(url.href, env.DEPLOY_URL + "api/v1/admin/deploy");
    assert.equal(init.method, "POST");
    assert.equal(init.redirect, "error");
    assert.equal(init.credentials, "omit");
    assert.equal(init.headers.Authorization, "Bearer " + env.DEPLOY_API_KEY);
    const names = execFileSync("tar", ["-tzf", "-"], { input: init.body, encoding: "utf8" }).trim().split(/\r?\n/);
    assert.deepEqual(names.sort(), members.sort());
    assert.ok(names.every(file => /^server\/(?:package\.json|server\.mjs|lib\/[\w-]+\.mjs)$/.test(file)));
    return Response.json({ ok: true });
  }, root);
  assert.equal(sent, 1);
});

test("deployment fails closed on linked or missing members and redacts remote diagnostics", async t => {
  const { root } = syntheticProject(t);
  await assert.rejects(deploy(env, async () => Response.json({ error: "sensitive" }, { status: 403 }), root),
    { message: "部署失败。 HTTP 403" });
  await assert.rejects(deploy(env, async () => { throw Error(env.DEPLOY_API_KEY); }, root), { message: "部署失败。" });
  const entry = path.join(root, "server/server.mjs");
  fs.linkSync(entry, path.join(root, "duplicate.mjs"));
  let sent = 0;
  const request = () => { sent++; };
  await assert.rejects(deploy(env, request, root), /打包失败/);
  fs.unlinkSync(entry);
  await assert.rejects(deploy(env, request, root), /打包失败/);
  assert.equal(sent, 0);
});
