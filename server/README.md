# 站点池与模型接口服务

[English](README.en.md)

[server.mjs](server.mjs) 提供 HTTP 接口，可由 Electron 托管，也可作为独立 Node 进程运行。它不托管 Web 页面。小岛和画布里的「更多资源」由桌面引擎处理，参见[工作空间资源导读](../docs/RESOURCES.md)。只使用这些资源时无需单独启动本站点池。

## 选择运行方式

| 场景 | 数据和连接 |
| --- | --- |
| 桌面内置 | [桌面服务](../electron/desktopServices.cjs)尝试在应用数据目录的 `browse-data` 初始化公开池，再由[子进程管理器](../electron/localServer.cjs)分配回环端口和临时凭据。已有池会保留。开发环境从源码生成初始池，打包后仅接受有对应校验文件且校验通过的种子，缺少它时池可能为空。 |
| 独立服务 | 管理者指定 `BROWSE_DATA_DIR`，默认使用仓库的 `server/data`。初始数据需另行导入。可以只验证导入和分页，无需模型。 |
| Web 或桌面连接独立服务 | 「小岛设置 → 隐私与资源 → 模型与服务」中选「远程服务器」，填服务根地址，按需填写访问凭据，保存连接。HTTP 仅允许回环地址，其他地址用 HTTPS。Web 没有桌面子进程。 |

[客户端配置](../src/lib/serverConfig.ts)在远程模式优先读已保存的地址，再读构建期 `VITE_BROWSE_POOL_API`，均为空时可退回已就绪的内置服务。浏览器连接配置写入 localStorage，桌面通过系统加密存储。不要把访问凭据放进 `VITE_*`、版本库、截图或日志。

## 用隔离目录核对导入与分页

以下命令在仓库根目录的 PowerShell 执行。按根项目使用 Node.js 22.12 或更高版本，仓库 CI 用 Node.js 24。[服务包](package.json)声明的最低版本较低，实际请求处理还使用 `AbortSignal.any`。服务及静态导入只依赖 Node 内置模块。使用没有预设抓取和模型变量的临时终端。

```powershell
$env:BROWSE_DATA_DIR = Join-Path ([IO.Path]::GetTempPath()) ("pool-" + [guid]::NewGuid())
$env:BROWSE_BIND_HOST = "127.0.0.1"
$env:PORT = "8787"
$env:BROWSE_API_KEY = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
npm run browse:import
npm run browse:server
```

[导入脚本](scripts/import-static.mjs)读取仓库内的 [嵌入站点](../src/lib/homeBrowseSitePoolData.ts)、[五个固定批次](../public/browse-sites/)和[目录](../src/lib/catalog.ts)，合并到 `browse-pool.json`。日志依次给出新增、更新和总数。二次导入会合并已有条目。变更池文件前先停服务，避免与进程内缓存混用。

另开一个终端，只请求刚启动的回环服务。

```powershell
$base = "http://127.0.0.1:8787"
Invoke-RestMethod "$base/health"
Invoke-RestMethod "$base/api/v1/browse/manifest"
$page = Invoke-RestMethod "$base/api/v1/browse/sites?cursor=0&limit=5"
$page | Select-Object version,totalSites,nextCursor,hasMore
```

`/health` 返回 `ok` 和 `sites`。导入成功后应有站点。`manifest.totalSites` 是库中总数，分页的 `totalSites` 会受主题和健康过滤影响。`hasMore` 为真时用返回的 `nextCursor` 接续相同查询。完成后在服务终端按 Ctrl+C，临时数据目录会保留，供检查后自行处置。

## 接口和访问条件

下表除 `/health` 外均省略前缀 `/api/v1/`。请求方法和限制由[HTTP 处理器](lib/httpBoundary.mjs)、[站点路由](lib/browseRoutes.mjs)和[模型路由](lib/modelApi.mjs)共同决定。

| 方法和路径 | 用途及限制 |
| --- | --- |
| GET `/health`，GET `browse/manifest`、`browse/sites`、`browse/status` | 独立服务可匿名读取，包括配置了服务密钥的实例。内置服务除健康检查外要求当前子进程的本机凭据。站点页接受 `theme`、`cursor`、`limit`，默认 48 条，最多 200 条。 |
| POST `browse/report`、`browse/perf` | 分别接收 `sites`、`metrics`，都会修改站点池。 |
| POST `browse/crawl`、`browse/realtime-crawl` | 手动补池和实时补池。后者受实时开关和冷却限制。`202` 表示仍有任务在进行，`200` 也要检查 `ok`、`skipped` 和 `reason`。 |
| POST `browse/assist-discover`、`browse/render-report` | 前者需实时开关，指定主题时还需服务已配密钥，`target` 只接受已验证的桌面子进程请求。后者需要有效桌面渲染会话。 |
| POST `recommend/llm`、`agent/chat`、`agent/repair-plugin`、`llm/theme-site`、`llm/official-site`、`llm/plugin` | 按引擎配置调用模型，主题站点接口另需实时开关。调用可能传输内容并产生费用。 |
| GET/POST `llm/config`、POST `llm/test`，GET/POST `llm/routes`、POST `llm/routes/test` | 配置和测试需要服务密钥。路由管理只接受请求头认证，POST 用 JSON。保存时需带当前 `revision`，遇到 `409` 先刷新再核对。 |
| POST `admin/deploy` | 独立的代码更新能力，默认关闭。日常运行、导入、测试和模型配置均无需开启。 |

独立服务默认仅监听回环端口 8787，非回环绑定必须配置 `BROWSE_API_KEY`。已配置时，普通客户端写入和交互接口用 `Authorization: Bearer` 或 `X-Browse-Key` 请求头。未配置时这类接口可能无需认证，管理接口仍会拒绝。服务未按浏览器来源限制跨域访问。请控制服务可达范围，避免将管理、写入、模型和更新接口公开。

## 哪些操作会联网

四个启动开关都仅在值为 `1` 时开启。独立进程从进程环境读取变量，根目录的前端环境文件不会自动注入 `node server/server.mjs`。

- `BROWSE_DAILY_CRAWL` 启用[每日调度](lib/scheduler.mjs)，`BROWSE_CRAWL_HOUR` 默认按上海时间 3 点，进程内按日去重。
- `BROWSE_CRAWL_ON_START` 允许非空池启动时抓取。`BROWSE_REALTIME_CRAWL` 允许实时接口。`BROWSE_REALTIME_WARM` 要同时满足实时开关和非空池才会安排预热。
- 内置进程关闭每日、启动、预热和代码更新。其实时接口由桌面启动环境 `DONGBEAN_REALTIME_CRAWL` 决定。任务资源的联网授权另见[桌面查找流程](../docs/RESOURCES.md#桌面任务如何查找资料)。
- 以上开关不阻止手动 `browse/crawl` 或[单次抓取脚本](scripts/crawl-once.mjs)。仅在允许访问外部站点、已核对模型数据去向及费用的独立目录中，按需选择 `npm --prefix server run crawl` 或 `npm --prefix server run crawl:realtime`。先指定与导入一致的绝对数据目录并停掉共用该池的服务。单次脚本采用自己的并发和数量默认值。

[补池程序](lib/browseCrawler.mjs)需要可用的 `crawler` 模型且质检开启，否则可能返回 `llm_not_configured` 或 `crawl_eval_disabled`。检查[模型选择](lib/modelRoutes.mjs)和[质检设置](lib/llmConfigStore.mjs)。保存的质检设置优先于 `BROWSE_CRAWL_LLM_EVAL`、`BROWSE_CRAWL_QUALITY_MIN`。单次脚本只初始化旧式模型配置、池和质检缓存，不能假定它加载了 HTTP 服务启动时的全部模型路由。

数据目录可能含有 `llm-config.json`、`model-routes.json`、`crawl-eval-cache.json` 和站点池。独立进程没有桌面密钥库保护，配置文件可能包含明文凭据。请将目录限于服务账户使用，排除在静态站点、分发包和公开问题附件之外。

无需启动服务即可检查路由约定与配置保存逻辑。

```sh
node --test server/tests/httpBoundary.test.mjs server/tests/modelRoutes.test.mjs
```

这些测试使用模拟请求和临时配置。实际供应商可用性、站点内容和端到端网络行为需要另行验证。更多测试见[验证导航](../docs/RESOURCE-TESTS.md)。
