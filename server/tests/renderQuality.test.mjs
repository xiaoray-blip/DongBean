import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { request } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { preScreenSiteLocally, screenDiscoveryPage } from "../lib/localSiteModel.mjs";

const epoch = "a".repeat(32);
const other = "b".repeat(32);
const host = "studio.example";
const report = (fields = {}) => ({
  epoch, host, eventId: randomUUID(), carrier: "webview", outcome: "ready",
  fcpMs: 1000, textLen: 300, hasMedia: false, ...fields
});

test("static checks cap even a fast, strongly matching page below a verified S grade", () => {
  const page = { host, title: "编程 开发 代码 开源", loadMs: 50,
    bodyText: "编程 开发 代码 开源 框架 算法 前端 后端 架构 文档 github developer coding software engineering api ".repeat(12) };
  assert.equal(preScreenSiteLocally(page).qualityScore, 0.86);
  assert.equal(screenDiscoveryPage(page, "dev", 0.5).qualityScore, 0.86);
  assert.equal(screenDiscoveryPage(page, "dev", 0.87), null);
  assert.equal(screenDiscoveryPage({ ...page, frameRestricted: true }, "dev", 0.5), null);
  assert.ok(preScreenSiteLocally({ ...page, title: "请先登录" }).isLoginWall);
});

test("cached static model scores respect the initial cap without rewriting a shared cache", async t => {
  const { configureCrawlEval, getCachedEval } = await import("../lib/llmCrawlEval.mjs");
  const dataDir = mkdtempSync(join(tmpdir(), "dongbean-static-cap-"));
  const file = join(dataDir, "crawl-eval-cache.json");
  const old = JSON.stringify({ [host]: { qualityScore: 0.97 }, "low.example": { qualityScore: 0.55 } });
  writeFileSync(file, old);
  configureCrawlEval({dataDir});
  t.after(() => { configureCrawlEval(); rmSync(dataDir, {recursive:true, force:true}); });
  assert.equal(getCachedEval("https://" + host).qualityScore, 0.86);
  assert.equal(getCachedEval("https://low.example").qualityScore, 0.55);
  assert.equal(readFileSync(file,"utf8"), old);
});

async function model() {
  const { createRenderSession } = await import("../lib/renderQuality.mjs");
  let now = 1_800_000_000_000;
  const session = createRenderSession(epoch, () => now);
  const send = input => session.report(input);
  return {
    send,
    accept(fields) {
      const { status, body } = send(report(fields));
      assert.equal(status, 200, JSON.stringify(body));
      return body;
    },
    now: () => now,
    advance(ms) { now += ms; }
  };
}

test("two consecutive independent walls or blanks downgrade only that normalized host and carrier", async () => {
  const { accept, send } = await model();
  const wall = report({ outcome: "login", host: "WWW.Studio.Example." });
  const first = send(wall);
  assert.deepEqual(first, { status: 200, body: { ok: true, host, carrier: "webview", grade: null, cooldownUntil: 0, revision: 1 } });
  assert.deepEqual(send({ ...wall }), first);
  assert.equal(send({ ...wall, outcome: "blank" }).status, 409);
  assert.equal(send({ ...wall, carrier: "iframe" }).status, 409);
  assert.equal(accept({ outcome: "blank", host: "sub.studio.example" }).grade, null);
  assert.equal(accept({ outcome: "login", carrier: "iframe" }).grade, null);
  const second = accept({ outcome: "blank" });
  assert.equal(second.grade, "D");
  assert.equal(second.revision, 4);
  assert.deepEqual(send(wall).body, second);
  assert.equal(accept({ fcpMs: null }).grade, null);
  assert.equal(accept({ outcome: "login" }).grade, null);
  assert.equal(accept({ outcome: "login", carrier: "iframe" }).grade, "D");
  assert.equal(accept({ outcome: "login" }).grade, "D");
});

test("one timeout cools for six server hours, unaffected by replay and ordinary success", async () => {
  const { accept, send, now, advance } = await model();
  const expiry = now() + 6 * 60 * 60 * 1000;
  accept({ outcome: "blank" });
  const timeout = report({ outcome: "timeout", textLen: 0, fcpMs: null });
  const original = send(timeout);
  assert.equal(original.body.cooldownUntil, expiry);
  advance(120_000);
  assert.deepEqual(send(timeout), original);
  assert.equal(accept({ outcome: "blank" }).grade, null, "interrupted failure streak");
  assert.equal(accept({ outcome: "blank" }).grade, "D");
  assert.equal(accept({ carrier: "iframe" }).cooldownUntil, 0);
  advance(expiry - now() - 1);
  const recovered = accept({ fcpMs: null });
  assert.equal(recovered.grade, null);
  assert.equal(recovered.cooldownUntil, expiry);
  advance(1);
  assert.equal(accept({ fcpMs: 120000 }).cooldownUntil, 0);
  assert.equal(send(timeout).body.cooldownUntil, 0);
});

test("only three consecutive fast and substantial measurements warrant S", async () => {
  for (const interrupt of [{ fcpMs: null }, { fcpMs: 1000.01 }, { textLen: 299, hasMedia: true },
    { outcome: "blank" }, { outcome: "login" }, { outcome: "timeout" }]) {
    const { accept, send, advance } = await model();
    const repeated = report();
    assert.equal(send(repeated).body.grade, null);
    assert.equal(send(repeated).body.grade, null);
    assert.equal(accept().grade, null);
    assert.equal(accept(interrupt).grade, null);
    if (interrupt.outcome === "timeout") advance(6 * 60 * 60 * 1000);
    assert.equal(accept().grade, null);
    assert.equal(accept({ fcpMs: 0.5, textLen: 1_000_000 }).grade, null);
    assert.equal(accept({ carrier: "iframe" }).grade, null);
    assert.equal(accept().grade, "S");
    assert.equal(accept(interrupt).grade, null);
  }
});

test("report schema permits only bounded measurements and normalized public hosts", async () => {
  const { send, accept } = await model();
  for (const extra of [
    { title: "private" }, { url: "https://else.example/" }, { text: "private" }, { at: 0 }, { blank: true },
    { eventId: "not-an-id" }, { eventId: "aaaaaaaa-aaaa-1aaa-8aaa-aaaaaaaaaaaa" },
    { eventId: "aaaaaaaa-aaaa-4aaa-caaa-aaaaaaaaaaaa" }, { eventId: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA" },
    { outcome: "other" }, { carrier: "desktop" }, { hasMedia: 1 }, { hasMedia: null },
    ...[0, -1, 120001, "100", NaN, Infinity, undefined].map(fcpMs => ({ fcpMs })),
    ...[-1, 1.5, 1000001, "300", NaN, null].map(textLen => ({ textLen })),
    ...["", "localhost", "192.168.0.1", "[::1]", "box.lan", "a.example/secret", "foo:8443",
      "u@site.example", "www.localhost", "xn--.example", "a..example", "a".repeat(254)].map(host => ({ host }))
  ]) assert.equal(send(report(extra)).status, 400, JSON.stringify(extra));
  const incomplete = report();
  delete incomplete.fcpMs;
  assert.equal(send(incomplete).status, 400);
  assert.equal(send(report({ epoch: other })).status, 403);
  assert.equal(accept().revision, 1);
});

test("admission is rate limited without discarding earlier replay receipts", async () => {
  const { send, accept, advance } = await model();
  const first = report({ outcome: "login" });
  send(first);
  for (let i = 1; i < 256; i++) accept({ host: "control.example" });
  assert.equal(send(report()).status, 429);
  advance(60_000);
  assert.equal(send(first).body.revision, 1);
  assert.equal(accept({ outcome: "login" }).grade, "D");
});

test("session limits reject overflow without letting an old event count twice", async () => {
  const { send, advance } = await model();
  const first = report({ outcome: "login" });
  const baseline = send(first);
  for (let i = 1; i < 32768; i++) {
    if (i % 128 === 0) advance(60_000);
    const candidate = report({ host: "h" + (i <= 8191 ? i : 1) + ".example" });
    assert.equal(send(candidate).status, 200);
    if (i === 8191) assert.equal(send(report({ host: "overflow.example" })).status, 429);
  }
  assert.equal(send(report()).status, 429);
  assert.deepEqual(send(first), baseline);
});

// Launch the actual server on an ephemeral loopback port. All external
// crawlers stay disabled. Never use the application's own data directory.
async function startServer(t, embedded = true) {
  const dir = mkdtempSync(join(tmpdir(), "dongbean-quality-"));
  const key = randomBytes(32).toString("hex");
  const pool = join(dir, "browse-pool.json");
  const contents = JSON.stringify({ version: 1, updatedAt: 1, sites: [
    { id: "sample", href: "https://" + host + "/", host, title: "Example", qualityScore: 0.8 }
  ] });
  writeFileSync(pool, contents);
  const child = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"], env: {
      ...process.env, ELECTRON_RUN_AS_NODE: "1", PORT: "0", BROWSE_DATA_DIR: dir, BROWSE_API_KEY: key,
      BROWSE_BIND_HOST: "127.0.0.1", BROWSE_EMBEDDED_PROXY_PENDING: embedded ? "1" : "0",
      BROWSE_REALTIME_CRAWL: "0", BROWSE_REALTIME_WARM: "0", BROWSE_CRAWL_ON_START: "0", BROWSE_DAILY_CRAWL: "0"
    }
  });
  t.after(async () => {
    if (child.exitCode == null && child.signalCode == null) {
      const exit = once(child, "exit");
      child.kill();
      await exit;
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
  });
  const stdout = createInterface({ input: child.stdout });
  const [line] = await once(stdout, "line", { signal: AbortSignal.timeout(6000) });
  const origin = "http://127.0.0.1:" + /listening on :(\d+)/.exec(line)[1];
  const api = origin + "/api/v1/browse/";
  async function post(input, token = key) {
    const response = await fetch(api + "render-report", {
      redirect: "error", method: "POST", headers: { "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}) },
      body: typeof input === "string" ? input : JSON.stringify(input)
    });
    return { status: response.status, body: await response.json() };
  }
  async function session(value) {
    const message = once(child, "message", { signal: AbortSignal.timeout(3000) });
    child.send({ type: "render-session", epoch: value });
    const [reply] = await message;
    assert.deepEqual(reply, { type: "render-session-ready", epoch: value });
  }
  return { key, api, session, post, read: async () => (await fetch(api + "sites", {
    headers: {Authorization: "Bearer " + key}, redirect: "error"
  })).text(),
    assertPrivate() {
      assert.equal(readFileSync(pool, "utf8"), contents);
      assert.deepEqual(readdirSync(dir), ["browse-pool.json"]);
    }
  };
}

test("only an authenticated live embedded session can update private render evidence", { timeout: 16000 }, async t => {
  const { key, session, post, read, assertPrivate } = await startServer(t);
  const initial = await read();
  const wall = report({ outcome: "login" });
  assert.equal((await post(wall)).status, 403);
  await session(epoch);
  assert.equal((await post(wall, "")).status, 403);
  assert.equal((await post(wall, "invalid")).status, 403);
  assert.equal((await post({ ...wall, key }, "")).status, 403);
  assert.equal((await post("not-json")).status, 400);
  assert.equal((await post(report({ title: "private" }))).status, 400);
  assert.equal((await post(report({ extra: "x".repeat(2048) }))).status, 413);
  assert.equal((await post(report({ epoch: other }))).status, 403);
  const [a, b] = await Promise.all([post(wall), post(wall)]);
  assert.equal(a.status, 200);
  assert.deepEqual(a, b);
  assert.deepEqual(a.body, { ok: true, host, carrier: "webview", grade: null, cooldownUntil: 0, revision: 1 });
  assert.equal((await post({ ...wall, textLen: 10 })).status, 409);
  await session(epoch);
  assert.equal((await post(report({ outcome: "blank" }))).body.grade, "D");
  assert.equal(await read(), initial);
  await session(other);
  assert.equal((await post(wall)).status, 403);
  assert.equal((await post({ ...wall, epoch: other })).body.revision, 1);
  await session(null);
  assert.equal((await post(report({ epoch: other }))).status, 403);
  assert.equal(await read(), initial);
  assertPrivate();
});

test("revoking a session invalidates an in-flight body even if the same epoch is later supplied", { timeout: 16000 }, async t => {
  const { key, api, session, post, assertPrivate } = await startServer(t);
  await session(epoch);
  const input = report({ outcome: "login" });
  const req = request(api + "render-report", {
    method: "POST", agent: false,
    headers: { Authorization: "Bearer " + key, Expect: "100-continue", "Content-Type": "application/json" }
  });
  t.after(() => req.destroy());
  const acceptedHeaders = once(req, "continue");
  req.flushHeaders();
  await acceptedHeaders;
  req.write("{");
  await session(null);
  await session(epoch);
  const answer = once(req, "response");
  req.end(JSON.stringify(input).slice(1));
  const [res] = await answer;
  res.resume();
  assert.equal(res.statusCode, 403);
  const fresh = await post(report({ outcome: "login" }));
  assert.equal(fresh.body.grade, null);
  assert.equal(fresh.body.revision, 1);
  assertPrivate();
});

test("a standalone process with a matching header lacks embedded session authority", { timeout: 12000 }, async t => {
  const { post, assertPrivate } = await startServer(t, false);
  assert.equal((await post(report())).status, 403);
  assertPrivate();
});
