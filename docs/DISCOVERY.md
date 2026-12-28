# 网页候选的发现与筛选

[文档目录](README.md) · [任务资源](RESOURCES.md) · [网页学习](LEARNING-VAULT.md) · [离线评估](OFFLINE-EVALUATION.md) · [验证命令](RESOURCE-TESTS.md)

桌面查找可以从公开目录起步。下面按一次候选从页面进入结果列表的顺序，说明目录输入、页面识别、主题判定、请求限制和入选规则。需要联网的脚本已单独标明。

## 固定主题目录与研究样本

桌面查找的第一批公开链接和评测用的标准答案存放在不同位置。排查一个主题时，先判断它有没有专用目录，再决定是否需要看评测数据。

### 运行时目录

[workDirectory.cjs](../electron/workDirectory.cjs)用固定词组匹配条目。比如「学术论文 引文检索」解析论文条目和对应标题，「编程开发 开源项目」只接收预先列出的文档章节。主题词、顺序和分词都要匹配。未命中、主机已排除或任务取消时直接返回空列表。

每个主题访问预设目录，检查跳转来源、允许的路径、可见标题和重复地址，最多取三项。目录缓存按入口地址区分，有结果保留 5 分钟，空结果保留 35 秒。命中缓存前仍检查取消和排除条件。没有可用条目时，[桌面抓取器](../electron/crawler.cjs)可在剩余时间内继续通用主题发现。

### 评测输入

[固定标注文件](personalization-m6.2-cohort.json)包含 10 个目录和 20 个产品页，产品条目的 `entries` 是可接受的最终地址。[读取器](../scripts/discovery-cohort.mjs)校验结构、唯一性、备注和内容摘要。该文件供测试与诊断使用。标注地址不进入运行时目录，也不会替产品页额外提供候选。

```sh
node --test scripts/workDirectory.test.cjs scripts/test-discovery-cohort.mjs
node scripts/check-discovery-pages.mjs --labelled
```

以上命令在根目录离线执行。第一条分别检查固定目录和标注统计，第二条会先读取并校验标注，随后提示未发出请求。

### 怎样读标注统计

- `withCandidates` 只计识别为目录并至少产生一个有效候选的页面。
- `matched` 要求已核验的最终地址精确命中该产品的标注。`offList` 表示找到了直达页但未命中清单。
- `targetMet` 是脚本中「至少 8 个目录有候选，至少 12 个产品命中」的联合条件。错序或缺行会报错，失败页面仍在分母中。固定样本反复用于开发，不能据此推断全网准确率。

具体的页面诊断字段见[研究脚本](DISCOVERY.md#页面入口的核验脚本)。

## 从静态页面识别目录和工具入口

一个页面可能是汇集外站的目录、介绍自家工具的首页，也可能只是一篇带引用的文章。共享发现模块对这三种页面采取不同处理。排查误判时，先查看解析得到的可见结构，再看候选选择。

### 目录的判断依据

[analyzeDiscoveryHtml](../server/lib/hubMining.mjs)提取可见文本、链接、卡片、标题和控件线索。脚本、模板或隐藏内容不能单独证明入口存在。`mineHub` 排除没有有效文本的页面及广告脚本过多的页面，再统计外部站点、带名称的首页和链接文字比例。

常规路径至少需要 12 个独立外站，并要求链接文字占比超过三成或满足专门的布局规则。卡片网格、具名索引、带说明的索引分别检查至少 24 个相关站点及布局占比。旧格式目录的 HTTPS 根地址提示另行核对。重复图标、同站子域和文章中的多条引用都不能简单按链接数折算站点数。

返回 `null` 表示没有识别为目录。空数组表示结构成立，但没有合格链接。每个外站最多保留一个候选，按本机主题匹配度取前十项，随后还要经过[队列筛选](DISCOVERY.md#从候选链接到返回结果)。

### 首页怎样升级为直达页

[findDeepEntry](../server/lib/deepEntry.mjs)比较页面中的链接文字、卡片说明与同源静态路径，再核对最终页面。比如文件转换需要确认输入和输出格式的方向，不能仅靠「开始」按钮推断工具存在。登录、付费、下载、提交和预约等动作会影响候选资格。

工具线索必须与最终页面的可见内容或可用控件吻合。只解析 HTML，无法确认脚本稍后生成的控件或实际完成一次操作。没有合格子页时，调用方仍可单独评估原首页。

### 离线复核

```sh
node --test server/tests/hubMining.test.mjs server/tests/deepEntry.test.mjs
```

[目录用例](../server/tests/hubMining.test.mjs)包含长说明、侧栏、图标和表单。[直达用例](../server/tests/deepEntry.test.mjs)覆盖别名、同源跳转、控件与入口排序。在仓库根目录运行即可，无需外部站点。

## 主题证据与筛选条件

[本机页面模型](../server/lib/localSiteModel.mjs)在共享发现流程中做两次不同的判断。请求前只知道地址和标签，决定先看哪一页。取到 HTML 后才有标题、正文和加载耗时，足以判断是否保留。高优先级链接仍可能被淘汰。

### 按顺序检查

1. `scoreDiscoveryCandidate` 考虑路径深度、查询参数、标题和主题相似度。发现队列还会结合本机关键词。此时页面尚未通过质量检查。
2. `screenDiscoveryPage` 调用本机预检时清空 `hintTheme`。登录墙、停放页、验证提示、空标题或标题只有主机名都可能被过滤。正文移除一次标题后至少要有 45 个字符，质量分至少达到 `max(0.5, qualityMin)`。
3. 指定主题时，还要核对标题、摘要、主标题等字段中的独立线索和本机预测。英文编程页另查代码相关证据，不能只靠域名或调用者给出的主题通过。
4. 基础得分由质量、相关性和速度组成，权重分别为 55%、30%、15%。[共享发现](../server/lib/assistDiscover.mjs)再加主题关键词匹配或普通查询匹配分。最终任务资源还会经过[不同来源的统一排序](RESOURCES.md#任务资料如何排序)。

### 如何读两个常见差异

- 诊断脚本使用空主题和 0.5 的最低质量参数。已通过该静态测试的页面，仍可能不符合某次具体任务的主题。
- 共享发现选择直达子页时，若首页的质量分乘 100 四舍五入后至少 70、加载耗时在 0 到 8500 毫秒内，则替换它的子页也要达到这两个条件。该条件用于保护已合格首页，不能套用到所有任务卡片。

### 离线复核

```sh
node --test server/tests/assistDiscover.test.mjs
```

[测试](../server/tests/assistDiscover.test.mjs)用合成页面比较不同主题、质量和延迟，检查英文标题的独立编程证据。静态评分不调用外部模型。独立服务用模型质检写入站点池的条件见[服务说明](../server/README.md)。

## 页面请求、压缩响应和失败分类

本页的数字适用于 [probeDiscoveryPage](../server/lib/discoveryProbe.mjs)。固定主题目录、桌面索引和独立补池会给底层抓取器传入不同选项。排查时先确认请求来自哪个调用者。

### 一次页面请求

- 共享发现要求 HTTPS、符合地址与范围规则，并检查 robots。单次请求超时参数为 9000 毫秒，响应体传输上限为 650000 字节。重定向由[抓取器](../server/lib/browseCrawler.mjs)重新检查，最多跟随五次。
- 桌面发现可接收 gzip，解压上限为 1300000 字节。普通探测不启用该选项。截断、损坏、叠加或不支持的编码不会作为完整页面交给筛选器。
- 对于同源直达候选，[入口选择器](../server/lib/deepEntry.mjs)每个首页最多尝试两个位置。只有第一次在 TLS 握手阶段发生已标识的连接重置时，第二个位置才可重试原目标。它仍占用同一批子页限额。

### 看报告时先区分失败位置

| 记录 | 含义 |
| --- | --- |
| `robots_disallow`、`robots_fetch_failed` | 规则明确不允许，或未取得可用规则。后者另看 `failureKind`。 |
| `dns_policy`、`network_changed` | 当前地址验证或网络状态不满足要求。 |
| `timeout`、`tls_reset`、`transport` | 等待超时、特定握手重置或其他传输失败。 |
| `size`、`encoding`、`incomplete`、`not_html` | 返回内容无法作为完整 HTML 使用。 |
| `quality`、`entry_rejected` | 已进入内容或入口判断，需要继续看[主题](DISCOVERY.md#主题证据与筛选条件)和[页面结构](DISCOVERY.md#从静态页面识别目录和工具入口)。 |

[诊断分类器](../scripts/discovery-cohort.mjs)会归纳错误。单项网络失败无法证明该页面的内容质量差。

### 离线复核

```sh
node --test server/tests/discoveryCompression.test.mjs server/tests/discoveryProbe.test.mjs server/tests/deepEntry.test.mjs
```

根目录下的[压缩测试](../server/tests/discoveryCompression.test.mjs)和[页面测试](../server/tests/discoveryProbe.test.mjs)使用构造的响应和错误，覆盖限制、跳转和取消。真实网络诊断与这些用例分开，见[验证导航](RESOURCE-TESTS.md)。

## 从候选链接到返回结果

本页跟踪共享发现模块的 `frontier` 和 `discover`。若[专用目录](DISCOVERY.md#固定主题目录与研究样本)已返回条目，桌面任务可以直接使用它们，无需经过此队列。

### 哪些链接有机会被核验

1. [共享发现](../server/lib/assistDiscover.mjs)对受支持的主题使用[固定公共查询](../server/lib/llmThemeRecommend.mjs)。若当前池有相关公开种子，从该主题前 24 项中过滤并轮换，最多选两项。搜索结果的可见标题只帮助本机排序。
2. [目标范围](../server/lib/discoveryTarget.mjs)限定本机关键词和排除名单。普通候选先排除已知主机、暂时失败的主机和不合规则的地址。同一主机只保留优先级最高的候选。这一层按主机去重，[目录识别](DISCOVERY.md#从静态页面识别目录和工具入口)还会合并同站子域。
3. 本机模式可以复用已取回的种子首页，尝试找更直接的同站入口。这样既能升级已知首页，又不会让它的每个链接重复排队。
4. 主题任务最多核验 6 个候选，最多并行 2 个工作项，来源读取和核验交替进行。全任务额外子页尝试最多 4 次。搜索页、规则请求和跳转另有处理，因此 `probed` 不能用作网络请求总数。

### 诊断计数

| 字段 | 解释 |
| --- | --- |
| `probed`、`failed`、`skippedLowQuality` | 已选入核验的候选、核验请求失败、被页面条件淘汰的计数。它们不构成对所有网络操作的完整分解。 |
| `hubs`、`deepProbes`、`directEntries` | 本机目标路径识别的目录数、子页尝试次数、已采用的直达入口数。 |
| `added` | 新增到共享池的数量。本机定向结果留在返回值中，因此可能有 `sites` 且 `added` 为零。 |
| `sites` | 按得分排序并按返回上限截取。桌面资源计划之后还要过滤、去重和重排。 |

### 离线复核

```sh
node --test server/tests/discoveryBudget.test.mjs server/tests/targetDiscovery.test.mjs
```

[预算测试](../server/tests/discoveryBudget.test.mjs)覆盖来源竞争和排除顺序。[目标测试](../server/tests/targetDiscovery.test.mjs)还会创建本机子进程与回环 HTTP 服务，外部响应使用测试替身。检查成功条件时，同时核对返回条目和共享池是否保持预期状态。

## 页面入口的核验脚本

这些脚本供维护者定位目录或直达入口的变化。它们不会运行完整的桌面任务，仅在显式选择联网选项后访问外部样本。

### 先检查输入

在仓库根目录执行下列命令。无 `--live` 时不会访问样本站点。

```sh
node scripts/check-discovery-pages.mjs --labelled
node scripts/check-discovery-job.mjs
node --test scripts/test-discovery-cohort.mjs
```

第一条检查[冻结标注](DISCOVERY.md#固定主题目录与研究样本)，第二条只打印用途说明，第三条验证样本完整性、匹配口径和诊断字段。

### 需要外部站点的研究步骤

仅在允许访问固定公开站点、系统解析服务及相关网络服务的环境中按需要选用。结果写到标准输出，包含公开样本标识，留存前先检查内容。以下命令与离线回归分开。

| 命令 | 用途 |
| --- | --- |
| `node scripts/check-discovery-pages.mjs --live` | 逐页检查脚本自带的初始样本。没有独立的最终地址核对。 |
| `node scripts/check-discovery-pages.mjs --labelled --live` | 使用固定标注，附加候选排名、最终入口与汇总。 |
| `node scripts/check-discovery-job.mjs --live` | 在临时池中检查两个已知开发站点的种子路径。脚本校验池文件前后相同，并限制外部目的地。这两个站点只作已知对照。 |

[逐页脚本](../scripts/check-discovery-pages.mjs)同时处理两页，每页限制 28 秒，使用静态内容和桌面页面检查。它不模拟浏览器点击、页面脚本执行或用户评价。[种子检查](../scripts/check-discovery-job.mjs)另看 `visits`、`partial`、`deepProbes` 和 `directHosts`。即使脚本退出成功，也要看结果中是否实际取得入口。

### 追踪一次漏选

1. 目录返回 `miss` 时看 `layout`。`no_eligible_candidate` 说明识别出了目录但未留下可用链接。
2. 产品页先查 `listedLinks`，再看 `eligibleListed`、`firstListedRank` 与 `topTwoListed`。原始页面里出现过，不代表满足候选条件或进入前两个尝试位置。
3. 查 `children` 中每次的状态和 `retry`。`candidateIndex` 对应请求前的标注位置，`entryIndex` 按核验后的最终地址计算。成功到达未标注的入口只计 `offList`。
4. 比较时保留样本版本、规则版本、失败项和网络条件。共同可达页面的子集不能代替完整样本。

更细的失败原因见[页面请求](DISCOVERY.md#页面请求压缩响应和失败分类)。
