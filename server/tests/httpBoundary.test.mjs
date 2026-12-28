import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { createHttpHandler, startupPolicy } from "../lib/httpBoundary.mjs";
import { browseRoutes } from "../lib/browseRoutes.mjs";
import { modelRoutes } from "../lib/modelApi.mjs";

const apiKey = "a".repeat(64);
const auth = {authorization:"Bearer " + apiKey, "content-type":"application/json"};
const manifest = () => [...browseRoutes({realtimeCrawlEnabled:true}).routes, ...modelRoutes({})];
const handler = (options = {}) => createHttpHandler({routes:manifest(), apiKey, ...options});

test("standalone server is local and idle by default, remote bind requires an explicit key", () => {
  assert.deepEqual(startupPolicy({}), {apiKey:"", host:"127.0.0.1", daily:false, crawlOnStart:false,
    realtimeCrawlEnabled:false, warm:false});
  for (const host of ["0.0.0.0", "::", "server.example"]) {
    assert.throws(() => startupPolicy({BROWSE_BIND_HOST:host, BROWSE_API_KEY:"  "}), /requires BROWSE_API_KEY/);
    const policy = startupPolicy({BROWSE_BIND_HOST:host, BROWSE_API_KEY:apiKey, BROWSE_DAILY_CRAWL:"1"});
    assert.equal(policy.host, host);
    assert.equal(policy.daily, true);
    assert.equal(policy.crawlOnStart, false);
  }
  assert.equal(startupPolicy({BROWSE_DAILY_CRAWL:"true"}).daily, false);
});

// No listening socket, provider, vault, crawl or deployment. Responses
// exercise exactly the production streaming parser and route policy.
async function call(run, path, {headers, raw = "{}", method = "POST", source} = {}) {
  const req = Readable.from(source ?? [Buffer.from(raw)]);
  Object.assign(req, {method, url:path === "health" ? "/health" : "/api/v1/" + path, headers:{host:"127.0.0.1:7890", ...headers},
    socket:{localAddress:"127.0.0.1", remoteAddress:"127.0.0.1", localPort:7890}});
  const res = new EventEmitter();
  res.writeHead = (status, headers) => Object.assign(res, {status, headers, headersSent:true});
  res.end = text => Object.assign(res, {body:text ? JSON.parse(text) : null, writableEnded:true});
  await run(req, res);
  return res;
}

test("all 23 operations are unique, use explicit permissions and keep known methods", async () => {
  const routes = manifest();
  assert.equal(routes.length, 23);
  assert.throws(() => handler({routes:[...routes, routes[0]]}));
  assert.throws(() => handler({routes:[{...routes[0],auth:undefined}]}));
  const run = handler();
  assert.equal((await call(run, "missing")).status, 404);
  assert.equal((await call(run, "llm/config", {method:"OPTIONS"})).status, 204);
  for (const route of routes.filter(x => x.auth === "client")) {
    const res = await call(run, route.path.slice("/api/v1/".length));
    assert.equal(res.status, 401, route.path);
    assert.equal(res.body.error, "unauthorized");
    assert.equal("ok" in res.body, !route.legacy);
  }
});

test("body key only grants legacy access, never local targets, routing or deployment", async () => {
  const run = handler();
  const raw = JSON.stringify({key:apiKey, target:{}});
  assert.equal((await call(run, "browse/assist-discover", {raw})).body.error, "local_target_required");
  assert.equal((await call(run, "browse/render-report", {raw})).body.error, "render_session_required");
  assert.equal((await call(run, "llm/routes/test", {raw})).status, 401);
  assert.equal((await call(run, "llm/routes", {headers:{authorization:auth.authorization}})).status, 400);
  assert.equal((await call(run, "llm/plugin", {raw})).body.error, "empty_need");
  assert.equal((await call(handler({apiKey:""}), "llm/test", {raw})).body.error, "admin_key_required");
  const deploy = manifest().find(x => x.auth === "deploy");
  const routes = [{...deploy, enabled:()=>true, run:()=>assert.fail("unauthorized deploy")}];
  assert.equal((await call(handler({routes}), "admin/deploy", {raw})).status, 401);
});

test("bounded streaming rejects oversized, malformed and invalid UTF-8 requests", async () => {
  const run = handler();
  for (const raw of ["[]", "null", "{", Buffer.from([0xff])]) {
    assert.equal((await call(run, "browse/assist-discover", {raw, headers:auth})).status, 400);
  }
  const source = [Buffer.alloc(5400), Buffer.alloc(3800)];
  assert.equal((await call(run, "browse/assist-discover", {source, headers:auth})).status, 413);
  const headers = {...auth, "content-length":String(10 * 1024 * 1024)};
  assert.equal((await call(run, "agent/chat", {headers})).status, 413);
});

function embeddedParent(t) {
  for (const [object, name, value] of [[process.env,"BROWSE_EMBEDDED_PROXY_PENDING","1"],
    [process.env,"BROWSE_BIND_HOST","127.0.0.1"], [process,"send",()=>{}], [process,"connected",true]]) {
    const old = Object.getOwnPropertyDescriptor(object,name);
    if (old && !old.configurable) continue;
    Object.defineProperty(object,name,{value, enumerable:true, configurable:true, writable:true});
    t.after(() => old ? Object.defineProperty(object,name,old) : delete object[name]);
  }
}

test("an embedded pool requires the live header on every read, even without model routing", async t => {
  embeddedParent(t);
  let reads = 0;
  const routes = manifest().map(route => route.auth === "pool" ? {...route, run:({reply}) => {
    reads++;
    reply(200, {title:"synthetic-local-title"});
  }} : route.path === "/health" ? {...route,run:({reply})=>reply(200,{ok:true})} : route);
  const run = handler({routes, embedded:true, desktopBridge:false});
  const get = (name, headers) => call(run,name,{method:"GET", headers});
  assert.equal((await get("health")).status, 200);
  for (const path of ["browse/manifest", "browse/status", "browse/sites"]) {
    for (const headers of [{}, {authorization:"Bearer wrong"}, {...auth,host:"localhost:7890"}]) {
      const denied = await get(path+"?key="+apiKey, headers);
      assert.equal(denied.status, 401);
      assert.equal(denied.body.title, undefined);
    }
    const result = await get(path, auth);
    assert.equal(result.body.title,"synthetic-local-title");
    assert.equal(result.headers["Cache-Control"],"no-store");
  }
  assert.equal(reads, 3);
  const standalone = handler({routes, embedded:false});
  assert.equal((await call(standalone,"browse/sites",{method:"GET"})).status, 200);
});

test("revoking the desktop render session while the body streams invalidates the entire request", async t => {
  embeddedParent(t);
  let writes = 0;
  let current = {report(){writes++;return {status:200,body:{ok:true}}}};
  const run = handler({currentRenderSession:()=>current, desktopBridge:true});
  const good = await call(run, "browse/render-report", {headers:auth});
  assert.equal(good.status, 200);
  assert.equal(good.headers["Cache-Control"], "no-store");
  async function* replaceSession() {
    yield Buffer.from("{");
    current = {...current};
    yield Buffer.from("}");
  }
  const abandoned = await call(run, "browse/render-report", {headers:auth,source:replaceSession()});
  assert.equal(abandoned.status, 403);
  assert.equal(writes, 1);
});

test("cancellation drops late jobs and exception responses do not echo request content", async () => {
  const controller = new AbortController();
  let runs = 0;
  const routes = [{method:"POST", path:"/api/v1/test", auth:"client", run() {
    runs++;
    throw Error("synthetic secret");
  }}];
  const run = handler({routes, shutdown:controller.signal});
  const failed = await call(run, "test", {headers:auth});
  assert.deepEqual(failed.body, {error:"internal_error"});
  controller.abort();
  await call(run, "test", {headers:auth});
  assert.equal(runs, 1);
});
