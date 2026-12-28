# 任务资源与本机索引

[文档目录](README.md) · [候选发现](DISCOVERY.md) · [网页学习](LEARNING-VAULT.md) · [离线评估](OFFLINE-EVALUATION.md) · [验证命令](RESOURCE-TESTS.md)

在桌面版打开阅读、表格等任务，选择「更多资源」查看当前任务的资料和工具。专注等安静场景显示「查找资料」。若想按关键词查本机、整理收藏或设置模型，在小岛选择「小岛设置 → 隐私与资源」，打开「工作空间设置」。

## 按问题找入口

| 想做什么 | 从哪里开始 | 继续阅读 |
| --- | --- | --- |
| 改变同类资源的优先级 | 任务资源中的「保留这类」「少推荐」，或在已核验的页面中选择「有用」 | [反馈何时生效](RESOURCES.md#任务资源的评价撤回和使用记录)、[候选如何排序](RESOURCES.md#任务资料如何排序) |
| 了解资料从哪来，或为何没有联网结果 | 任务资源的「本次查找范围」和状态文字 | [查找流程](RESOURCES.md#桌面任务如何查找资料)、[时间与取消](RESOURCES.md#资料查找的时限与取消)、[网络条件](RESOURCES.md#联网授权代理与本机索引) |
| 查本机、扩展索引、找收藏或恢复隐藏站点 | 工作空间设置 → 资料与索引 | [数据的保存与清理](RESOURCES.md#资料收藏与本机记录存在哪里)、[本地知识库](LEARNING-VAULT.md#本地知识库与来源召回评估) |
| 跨会话记住任务资源偏好 | 小岛设置 → 学习与授权 → 反馈与偏好，检查「单独记住任务资源偏好」 | [授权与存储](LEARNING-VAULT.md#两种本机学习授权) |
| 查看本机学习资料、实验记录或模型管理 | 工作空间设置 → 本机学习，或「模型与服务」 | [实验记录](OFFLINE-EVALUATION.md#解读本机运行状况与离线策略评估)、[公开语料](LEARNING-VAULT.md#公开文章如何进入学习资料库)、[偏好对](LEARNING-VAULT.md#浏览偏好对与排序评测)、[模型迭代](OFFLINE-EVALUATION.md#工作空间训练与独立模型研究工具) |
| 维护独立站点池或复核运行结果 | 从仓库根目录开始 | [服务说明](../server/README.md)、[按入口验证](RESOURCE-TESTS.md) |

## 一次查找经过哪些代码

1. [平台入口](../src/platform/PlatformRoot.tsx)在私密模式下暂停个人工作空间。正常进入后，[小岛任务栏](../src/platform/ResourceShelf.tsx)和[画布资源组件](../src/platform/canvas/CanvasResources.tsx)复用 [TaskResources](../src/space/TaskResources.tsx)。画布只为有映射的当前组件提供入口。
2. [查找钩子](../src/space/useTaskResources.ts)先核对当前档案、前台和安全启动状态，再经[引擎桥](../src/platform/engineGateway.ts)请求 `serviceAgent`。Web 没有桌面桥时，此调用无法取得桌面计划。连接独立 HTTP 服务也不会补上本机应用发现能力。
3. [资源计划](../src/lib/service/resourcePlan.ts)从固定主题目录确定查询。[桌面查找](../electron/workDiscovery.cjs)读取索引，按授权补充应用或联网结果。[资源会话](../src/lib/service/resourceSessions.ts)负责排序、分发临时编号和核验反馈。只读目录预览不接受评价。
4. [工作空间设置](../src/components/WorkspaceSettings.tsx)单独管理资料、学习和服务。[本机索引](../electron/crawlIndex.cjs)、[站点池](../server/lib/store.mjs)、[个人记录](../src/lib/personalStore.ts)与学习资料库各有存储和权限。清除一个目录无法替代其他模块的清理操作。

## 维护发现算法时

- 先读[固定目录与标注输入](DISCOVERY.md#固定主题目录与研究样本)，再看[页面结构](DISCOVERY.md#从静态页面识别目录和工具入口)、[主题证据](DISCOVERY.md#主题证据与筛选条件)、[页面请求](DISCOVERY.md#页面请求压缩响应和失败分类)和[候选队列](DISCOVERY.md#从候选链接到返回结果)。
- [诊断脚本](DISCOVERY.md#页面入口的核验脚本)用于研究页面变化。[渲染检查](RESOURCES.md#网页加载嵌入与渲染记录)区分抓到 HTML、允许嵌入和实际打开成功。
- 使用独立评估脚本时，分别核对算法输入、设置面板以及工作区实际产生的事件。

## 联网授权、代理与本机索引

先确认正在使用哪一种操作。同一个「联网」开关不会决定所有请求。

| 操作 | 需要核对的条件 |
| --- | --- |
| 工作空间设置 → 资料与索引 → 查本机 | [本机搜索](../src/lib/localSearch.ts)查询已有资料。打开结果网页、选择外部引擎会访问相应站点，外部搜索还会发送查询词。 |
| 任务资源 → 本次查找范围 | 默认遵循[档案授权](../src/lib/profileAccess.ts)。没有长期联网许可时可请求仅本次查找，仍由桌面确认。启用网页代理、无法确认网络状态或排除主机超过 64 个时不会发起该次联网补充。 |
| 资料与索引 → 扩展本机索引 | [设置页](../src/components/settings/Resources.tsx)取当前目录的可用网址作为起点，需要桌面抓取能力、有效联网授权、非私密档案和已确认的无显式代理状态。可停止扩展，离开面板时会尝试停止本次启动的任务。 |
| 模型与服务中的采集、独立服务抓取 | 设置页按钮检查 [crawlNetworkReady](../src/components/browser/useBrowseSession.ts)。独立进程还有自己的环境、定时和手动入口，详见[服务说明](../server/README.md)。 |

### 为什么设置显示已开启却查不到

[授权版本](../src/lib/networkConsent.ts)随设置更新。旧数据中只有 `enabled` 不能证明当前授权有效。[桌面代理控制](../electron/crawlProxy.cjs)与[抓取连接](../server/lib/crawlLookup.mjs)可能因配置未确认、代理变化或显式 `BROWSE_CRAWL_PROXY` 暂停抓取。已有索引仍可查。遇到这种状态应先确认当前档案、网络政策和窗口状态，不要把空结果视为没有资源。

[抓取器](../server/lib/browseCrawler.mjs)检查地址、跳转和请求间隔，发现请求还要求核对 [robots 规则](../server/lib/robots.mjs)。网页代理可供交互浏览使用，不能据此推断自动查找也通过同一代理。

### 测试和兼容性记录

在根目录执行 `npm run test:crawl-policy` 复核抓取策略和本机索引的模拟场景。`node --test scripts/workCrawl.test.cjs` 另查任务中止和队列隔离。两组都无法证明某个外部站点当前可达。

[兼容性脚本](../scripts/check-crawl-compatibility.mjs)无参数只打印说明。它的 `--live` 模式需要明确允许外部 DNS 与 TLS 连接。`--fixture-dns` 只替换系统解析答案，仍可能联网，不能与 `--sample` 同用。完整样本使用[固定主机清单](../scripts/fixtures/crawl-hosts-v1.json)，要求 100 项中至少 98 项通过。条件不足或中途网络改变可返回 2。该指标只衡量连接兼容性，未衡量内容、界面或相关性。

## 桌面任务如何查找资料

[任务资源](../src/space/TaskResources.tsx)会标出「精选」「本机索引」「本机应用」和「联网」。这些标签说明候选的出处。即使来源是精选或本机索引，点选网页仍可能访问外部站点。

### 从本机开始

首次核对时，在未开联网发现的临时档案中进入表格任务，打开「更多资源」。不勾选应用或联网时，桌面仍可把[公共目录](../src/lib/service/resourceCatalog.ts)与本机索引匹配项放在一起。输入「筛选本次结果」只过滤已有卡片。「重新查找」会请求新的一批结果。

勾选「发现本机应用」才请求应用列表。应用按固定适配器和任务种类匹配，发现条目不代表本机工具可直接嵌入。勾选联网或应用时，可能先收到 `catalogOnly` 预览，等扩展结果返回后才生成可反馈的会话。

### 授权联网后

1. [主题选择](../src/space/workTopics.ts)和[资源计划](../src/lib/service/resourcePlan.ts)将任务映射到公共目录的固定查询。文件名、选段和原始问题不作为联网关键词。
2. [主进程](../electron/workDiscovery.cjs)检查窗口、代理状态和当前任务。按授权联网可在确认后复用本次程序会话的许可。「仅本次联网」需要单次确认。拒绝或中止时，检查列表提示，本机结果仍可能可用。
3. [桌面抓取器](../electron/crawler.cjs)先尝试[固定目录](DISCOVERY.md#固定主题目录与研究样本)。没有结果再调用共享的 [runAssistDiscover](../server/lib/assistDiscover.mjs)，按主题使用公开查询或种子页。桌面调用该模块时最多请求五项，后续仍要经过候选过滤。
4. 「停止扩展查找」撤销扩展范围并通知主进程。收起窗口、切换档案或离开任务也可能中止这次请求。发现过程不会替你打开候选网页，但联网查找本身已经会访问外部来源。

这里直接调用共享模块。独立服务的 `/api/v1/browse/assist-discover`、设置里的「扩展本机索引」和模型质检补池各自有入口，开关不能互相替代。

### 排查与复核

若显示「安全启动或服务未连接」，先确认桌面引擎可用。若只有本机结果，检查[联网条件](RESOURCES.md#联网授权代理与本机索引)和[任务取消](RESOURCES.md#资料查找的时限与取消)。若有卡片却打不开，转到[嵌入与渲染](RESOURCES.md#网页加载嵌入与渲染记录)。

```sh
node --test scripts/workTopics.test.cjs scripts/workDirectory.test.cjs scripts/workCrawl.test.cjs
```

在仓库根目录安装依赖后执行。[主题测试](../scripts/workTopics.test.cjs)检查任务到主题的映射。[目录测试](../scripts/workDirectory.test.cjs)和[桌面抓取测试](../scripts/workCrawl.test.cjs)替换外部响应，覆盖回退、上限与中止。真实目录当天是否可用需单独确认。

## 资料查找的时限与取消

界面会区分目录预览和扩展查找。以下时间分别限制不同阶段，不能相加当作承诺的返回时间。

| 阶段 | 当前行为 |
| --- | --- |
| [前端资源请求](../src/space/useTaskResources.ts) | 安全启动状态检查限时 160 毫秒。需要应用或联网时先给公开目录预览一次 180 毫秒的机会。预览没有反馈编号。 |
| [联网准备](../src/space/discoverySession.ts) | 先订阅档案和可见性变化，延迟 350 毫秒再确认代理。准备期间离开就不再提交。 |
| [桌面调用](../src/lib/service/resourceTiming.ts) | 应用扫描和网络请求分别预留 18 秒和 19.4 秒。前端最终等待上限还包括通信余量和适用的授权对话时间。 |
| [抓取任务](../electron/crawler.cjs) | `discoverWork` 用 19.4 秒限制本次联网流程。固定目录和后续发现共用该时限。本机索引抓取正在运行时可返回 `busy`。 |
| [共享发现模块](../server/lib/assistDiscover.mjs) | 内部截止时间为 28 秒，外层取消可以更早结束。内部到期且有已核验结果时可返回 `partial`，没有结果则返回 `timeout`。 |

### 重新查找为什么没有新请求

同一主题和目标可共享进行中的发现任务。取消一个订阅只结束该订阅，最后一个订阅离开才终止共享任务。其他目标可能收到 `assist_discover_running`，刚开始过新任务还可能遇到 6 秒的启动冷却。

完整主题结果在内存中保存 5 分钟，空结果保存 1 分钟。命中时 `cached` 为真且 `probed`、`added` 都为零。部分结果不入此缓存。固定目录使用[另外的缓存](DISCOVERY.md#固定主题目录与研究样本)。

### 离线复核

```sh
node --test server/tests/discoveryBudget.test.mjs server/tests/robotsCancel.test.mjs scripts/workCrawl.test.cjs
```

在根目录运行，重点看[发现预算测试](../server/tests/discoveryBudget.test.mjs)中超时、多个来源竞争和可选子页失败的用例。任务授权或窗口发生变化后，旧结果不应重新进入列表。模拟响应不能用来推算用户的网络等待时间。

## 任务资料如何排序

同一主题可以出现多个来源。要解释一张卡片为什么排在前面，先核对它来自哪一批结果，再查看它的来源、理由和已有反馈。

### 当前任务使用的规则

[资源计划](../src/lib/service/resourcePlan.ts)先加入公共目录，再处理索引、网络和应用。相同网页地址或应用编号只收一次，先加入的候选保留其来源。索引项要匹配查询词，联网和索引网页还需通过地址检查。应用要符合当前任务类别或有明确的名称匹配。

基础规则 `rankResources` 使用下列分值。类别按任务、来源、用途划分。同类不同页面可能一起受到影响。

| 项目 | 分值 |
| --- | --- |
| 来源基础分 | 本机索引 10，联网 9，应用 8，公共目录 7 |
| 明确匹配标题 | 加 100 |
| 已保留、符合有效方法 | 分别加 46、8 |
| 已标有用、重复使用 | 有用加 24，否则至少两次有效使用加 16 |
| 少推荐 | 减 250 |

同分按候选原顺序排列，最多取 32 项。[资源会话](../src/lib/service/resourceSessions.ts)在符合条件时还可尝试[可选排序方案](../src/lib/service/adaptive/resources.ts)。没有可用调整则用上述基础规则。提交[反馈](RESOURCES.md#任务资源的评价撤回和使用记录)后，在同一批编号内按最新信号重排。

### 如何验证预览没有带入旧授权

```sh
node --test scripts/v4-resource-preparation.test.cjs
npm run build:engine
node --test scripts/resource-agent.test.cjs
```

[预备目录测试](../scripts/v4-resource-preparation.test.cjs)比较提前准备和首次现算，检查换主题、离开和撤权后不会复用旧候选。它使用真实目录和调度器，外部来源由测试替代。第二组检查反馈后的顺序和会话范围。

## 任务资源的评价、撤回和使用记录

在桌面版进入一项任务，点「更多资源」。等「目录已就绪，正在扩展查找…」结束后，查看列表上方显示的保存范围。临时预览没有资源会话，能先打开资料，不能提交评价。

### 用列表复核反馈

1. 在同一批结果中选一项靠后的资料，点「保留这类」。查看卡片说明和排序，再点「撤回」。相同类别的其他卡片也可能变化。
2. 选择「少推荐」会降低该类优先级。要删除已有信号，选择「忘记偏好」。忘记会清掉该类别的撤回记录。如果只想保存具体网页，使用「资料与索引」里的收藏或稍后查看。
3. 打开可用资源，等待嵌入页面加载成功或本机子窗口可见。桌面确认当前访问后才显示「有用」。关闭、失焦、切后台或另一个对话框遮挡都会中断前台观察。
4. 看到「仅本次」时，主动评价留在当前会话。要跨会话使用，请在「小岛设置 → 学习与授权」中核对[资源偏好授权](LEARNING-VAULT.md#两种本机学习授权)。旧的即时记忆授权不会自动包含此用途。

### 哪些事件能改变结果

[资源会话](../src/lib/service/resourceSessions.ts)接收 `resourceOutcome`，按任务类型、来源和用途组成的类别处理。`open`、`leave` 只管理观察。`useful` 要求当前资源仍有有效的打开记录。自动 `used` 只在 `local` 范围启用，[前端](../src/space/resourceFeedback.ts)约 15.2 秒后尝试报告，主机独立验证至少 15 秒连续有效使用。同一次观察不能反复计数。基础排序在累计两次有效使用后才使用重复信号。

[页面容器](../src/space/ResourceGuest.tsx)处理焦点和计时，[主进程](../electron/workDiscovery.cjs)检查真实访问。[前端校验](../src/space/resourceFeedback.ts)只接受同一会话、同一范围、同一组编号的重排结果。刷新、切换任务或授权变化会使旧操作失效。撤回还要求最近一条记录的编号和版本匹配。

### 离线复核

在已安装依赖的仓库根目录执行。第一条生成引擎，第二条使用临时档案和模拟外部来源。

```sh
npm run build:engine
node --test scripts/resource-agent.test.cjs
```

[测试](../scripts/resource-agent.test.cjs)覆盖重启、撤权、重复使用和同批重排。需要验证真实窗口的按钮和返回焦点时，另见[桌面检查](RESOURCE-TESTS.md)。

## 网页加载、嵌入与渲染记录

能取到 HTML、能在给定容器中打开、用户确实在使用，分别由不同代码判断。某一项成功无法替另外两项作证。

### 当前任务里看到「此页暂时无法嵌入」

[任务浏览器](../src/space/WorkSources.tsx)监听主页面加载、导航、失败和渲染进程退出。首次等待超过 22 秒也会显示错误。可选择「重新载入」「换一个来源」或回到任务。页面加载成功后，[资源访问组件](../src/space/ResourceGuest.tsx)仍需桌面确认当前访问才能接受「有用」等[使用反馈](RESOURCES.md#任务资源的评价撤回和使用记录)。

[发现检查](../server/lib/discoveryProbe.mjs)保留 `iframeRestricted` 标记。公共嵌入路径会据此拒绝受限页面，桌面顶层网页视图与 iframe 的加载条件不同。代码不会改写外站的嵌入策略。HTML 筛选无法证明动态内容可见或交互正常。

### 仓库中保留的渲染报告协议

[客户端](../src/lib/renderQuality.ts)与[会话处理器](../server/lib/renderQuality.mjs)支持按主机和容器维护临时等级，`render-report` 需要有效的内置子进程和渲染会话。连续两次登录墙或空白可降级，一次超时触发六小时冷却，连续三次满足首屏绘制不超过一秒且文本至少 300 字符的就绪事件才可升级。等级与冷却分开处理。

当前任务浏览器使用加载事件和资源观察。它没有直接启动 `startRenderQuality` 或提交 `sendRenderReport`。因此，不能根据协议测试推断每次打开任务资源都会回写等级，也不能把等级当作当前个人偏好。

### 本机复核

```sh
npm run test:render-quality
node scripts/test-discovery-carrier.cjs
```

第一条覆盖客户端、服务和会话失效，需要允许本机回环与子进程。第二条[容器对照测试](../scripts/test-discovery-carrier.cjs)需要已安装 Electron、可用图形环境和回环端口，以相同临时页面比较两种容器。两者均无需访问实际外站。任务界面的独立检查见[验证导航](RESOURCE-TESTS.md)。

## 资料、收藏与本机记录存在哪里

「工作空间设置 → 资料与索引」负责查找和整理资料。在清理或调试前先确认目标数据属于哪一类。

| 数据 | 读取和修改位置 |
| --- | --- |
| 收藏、稍后查看、隐藏站点 | [资料面板](../src/components/settings/Resources.tsx)通过工作空间状态保存。收藏和稍后查看按主机与类别区分。同类已存其他页面时会询问是否替换。「不再推荐的站点」支持恢复。 |
| 网页历史 | [浏览记录](../src/lib/browseHistory.ts)独立维护。面板有记录时支持逐项删除或确认清空。 |
| 查本机 | [本机搜索](../src/lib/localSearch.ts)先查目录和搜索模板。桌面版另合并[本机索引](../electron/crawlIndex.cjs)，按地址去重后最多返回 24 项。搜索框也可识别 HTTPS 地址。 |
| 候选、情景记录、元数据、曝光 | [个人存储](../src/lib/personalStore.ts)使用 IndexedDB 的 `candidates`、`episodes`、`meta`、`exposures` 四张表。它与桌面学习资料库、HTTP 服务站点池各自独立。 |
| 任务资源偏好 | [资源会话](../src/lib/service/resourceSessions.ts)根据主机授权使用会话内存或本机记录。分类反馈与收藏具体网页相互独立。 |

### 恢复和清除

[设置会话](../src/components/browser/useBrowseSession.ts)在非私密状态尝试恢复个人记忆，页面隐藏时刷新待写数据，退出时暂停。[个人会话](../src/lib/personalSession.ts)另有恢复候选池的方法。当前任务资源使用桌面资源计划，不依靠这一候选池启动。

[兴趣候选模块](../src/lib/interestDiscovery.ts)最多保留 48 项，按七天期限和当前屏蔽、质量等条件重新筛选。其重启测试会显式恢复测试快照，不能据此认定任务栏自动加载旧候选。

在「隐私与联网」选择「清除本机资料与授权」并确认后，[设置页](../src/components/WorkspaceSettings.tsx)会重置档案，调用个人记录、学习资料及[资源缓存清理](../src/components/settings/clearResourceData.ts)。个人存储先标记待清除并中止旧事务，清理被中断时下次恢复会重试。出现「部分资料未清除」应重新打开应用核对。该操作没有逐一删除独立服务数据目录、桌面抓取索引或另存的备份。

### 隔离测试

```sh
node --test scripts/personal-candidates.test.mjs
npm run test:personal-store
```

第一条使用模拟存储。第二条包含第一条，另通过[临时 Electron 环境](../scripts/personal-harness.cjs)检查真实 IndexedDB、重启、并发与隐私切换。需安装根项目依赖和 Electron。请用测试脚本验证清理，不要用个人档案试验。
