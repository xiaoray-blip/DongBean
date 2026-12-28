# Site pool and model API service

[中文](README.md)

[server.mjs](server.mjs) runs under Electron or as a standalone Node.js HTTP service. It serves API requests only. The island and canvas use the [desktop resource planner](../src/lib/service/resourcePlan.ts) for task resources. You can use those features without setting up a standalone server.

## Choose a mode

| Mode | Data and connection |
| --- | --- |
| Embedded desktop | [Desktop services](../electron/desktopServices.cjs) initialize a missing pool under the app's `browse-data` directory. The [child process manager](../electron/localServer.cjs) assigns a loopback port and temporary credential. Development builds import public source files. Packaged builds only copy a seed that matches the supplied checksum. An existing pool is preserved. |
| Standalone | Set `BROWSE_DATA_DIR` or use the default `server/data` under the repository root. Import the public pool before checking pagination. Neither step needs a model. |
| Web or desktop client | Open workspace settings from the island, then **Models & services**. Select the remote server option, enter the service root and any required credential, and save. The client accepts HTTP on loopback only. Use HTTPS elsewhere. Web clients have no embedded child process. |

[Client configuration](../src/lib/serverConfig.ts) gives the saved remote address priority over the build-time `VITE_BROWSE_POOL_API`. If neither is present, an available desktop child can serve as the fallback. The browser stores connection settings in localStorage. Desktop uses system-protected storage. Keep credentials out of `VITE_*` variables, source files, logs and screenshots.

## Check a clean local import

Run PowerShell from the repository root with Node.js 22.12 or later. The [CI workflow](../.github/workflows/ci.yml) uses Node.js 24. The [server package](package.json) declares an older minimum, but the request handler also uses `AbortSignal.any`. Import and startup use built-in Node.js modules. Start with a fresh shell free of inherited crawl and model settings.

```powershell
$env:BROWSE_DATA_DIR = Join-Path ([IO.Path]::GetTempPath()) ("pool-" + [guid]::NewGuid())
$env:BROWSE_BIND_HOST = "127.0.0.1"
$env:PORT = "8787"
$env:BROWSE_API_KEY = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
npm run browse:import
npm run browse:server
```

The [importer](scripts/import-static.mjs) reads the [embedded sites](../src/lib/homeBrowseSitePoolData.ts), the [five numbered batches](../public/browse-sites/) and the [catalog](../src/lib/catalog.ts). It merges records into `browse-pool.json` and logs the added, updated and total counts. Stop any process using the same directory before another import. The running service caches the pool in memory.

Use another terminal to check the local instance.

```powershell
$base = "http://127.0.0.1:8787"
Invoke-RestMethod "$base/health"
Invoke-RestMethod "$base/api/v1/browse/manifest"
$page = Invoke-RestMethod "$base/api/v1/browse/sites?cursor=0&limit=5"
$page | Select-Object version,totalSites,nextCursor,hasMore
```

Expect `ok` and a positive `sites` count after a successful import. The manifest counts all stored sites. The page total reflects theme and health filters. When `hasMore` is true, repeat the same query with `nextCursor`. Press Ctrl+C in the service terminal to stop. The temporary directory remains available for inspection.

## Routes and access

Paths below use the `/api/v1/` prefix except for `/health`. See the [HTTP handler](lib/httpBoundary.mjs), [pool routes](lib/browseRoutes.mjs) and [model routes](lib/modelApi.mjs) for exact request handling.

| Method and path | Behavior |
| --- | --- |
| GET `/health`, GET `browse/manifest`, `browse/sites`, `browse/status` | Standalone reads are public even when a key is set. Embedded reads other than health require a verified local child credential. The page accepts `theme`, `cursor` and `limit`. The default is 48 results, capped at 200. |
| POST `browse/report`, `browse/perf` | Update the pool from `sites` or `metrics` arrays. |
| POST `browse/crawl`, `browse/realtime-crawl` | Start or join a crawl. The real-time route checks its feature flag and cooldown. A 202 response means work is pending. Check `ok`, `skipped` and `reason` even on 200 responses. |
| POST `browse/assist-discover`, `browse/render-report` | Discovery requires real-time mode. Supplying a theme requires a configured key. A private `target` requires the authenticated desktop child. Render reports require a live embedded render session. |
| POST `recommend/llm`, `agent/chat`, `agent/repair-plugin`, `llm/theme-site`, `llm/official-site`, `llm/plugin` | Model calls follow engine settings and may transfer content or incur charges. Theme-site discovery also requires real-time mode. |
| GET/POST `llm/config`, POST `llm/test`, GET/POST `llm/routes`, POST `llm/routes/test` | Configuration and tests require a service key. Route management requires header authentication and JSON for POST. Save using the current `revision`. Reload after a 409 conflict. |
| POST `admin/deploy` | Code replacement is disabled by default. Leave it disabled for normal operation, imports and testing. |

The standalone service defaults to loopback on port 8787. Binding elsewhere requires `BROWSE_API_KEY`. With a configured key, send it in an `Authorization: Bearer` or `X-Browse-Key` header for client writes and interactive requests. Without a key these operations may be unauthenticated, while administrative configuration remains unavailable. The server does not restrict browser requests by origin. Limit access to trusted clients and keep administration, writes, model calls and code updates off public routes.

## Network activity and stored data

The four startup flags below default to off and require the value `1`. Set them in the process environment. Running Node directly does not load Vite environment files.

- `BROWSE_DAILY_CRAWL` enables the [daily scheduler](lib/scheduler.mjs). `BROWSE_CRAWL_HOUR` defaults to 03:00 Shanghai time. Each process tracks the last run day in memory.
- `BROWSE_CRAWL_ON_START` requests a startup crawl for a populated pool. `BROWSE_REALTIME_CRAWL` enables real-time operations. `BROWSE_REALTIME_WARM` also requires that flag and a populated pool.
- The desktop child disables daily and startup crawls, warmup and deployment. Its real-time API flag comes from `DONGBEAN_REALTIME_CRAWL`. [Desktop task discovery](../electron/workDiscovery.cjs) uses separate permissions.
- Manual `browse/crawl` and the [one-shot script](scripts/crawl-once.mjs) remain separate. Only use `npm --prefix server run crawl` or `npm --prefix server run crawl:realtime` when external access and provider costs are approved. Stop the server and use the same absolute data directory as the import. The script has its own limits and initializes the legacy model configuration. It does not initialize the full HTTP model registry.

The [pool crawler](lib/browseCrawler.mjs) can skip a run with `llm_not_configured` or `crawl_eval_disabled`. Check the `crawler` engine in [model routing](lib/modelRoutes.mjs) and its [quality settings](lib/llmConfigStore.mjs). Saved settings take precedence over `BROWSE_CRAWL_LLM_EVAL` and `BROWSE_CRAWL_QUALITY_MIN`.

The data directory may contain `llm-config.json`, `model-routes.json` and `crawl-eval-cache.json` along with the pool. Standalone configuration files can contain plaintext credentials. Keep the directory private and exclude it from public assets, packages and issue attachments.

## Local checks

```sh
node --test server/tests/httpBoundary.test.mjs server/tests/modelRoutes.test.mjs
```

These tests use mock requests and temporary configuration. They do not verify provider availability or current website content. See the [validation guide in Chinese](../docs/RESOURCE-TESTS.md) for additional checks.
