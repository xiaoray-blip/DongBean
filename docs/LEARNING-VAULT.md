# 网页学习资料库与检索

[文档目录](README.md) · [任务资源](RESOURCES.md) · [候选发现](DISCOVERY.md) · [离线评估](OFFLINE-EVALUATION.md) · [验证命令](RESOURCE-TESTS.md)

这里追踪未打包桌面环境中的可选学习服务。工作空间对某类任务资源的偏好由另一套开关管理。

## 两种本机学习授权

「学习与授权」负责工作空间的反馈与偏好。「隐私与资源 → 本机学习」管理另一套浏览学习资料库。两边都涉及本机数据，开启其中一项不会代替另一项的权限。

### 让桌面记住任务资源偏好

在小岛设置中打开「学习与授权」，查看[反馈与偏好](../src/components/FeedbackCenter.tsx)。需要本机加密档案。按面板提示核对习惯学习和需求发现权限，再依次检查接收评价、归纳习惯和即时参考稳定偏好。选择「单独记住任务资源偏好」并保存，等待主机确认和状态刷新。

默认只在会话内使用手动反馈。单独授权后，可以按类别保存反馈和有效使用情况，偏好里不写网页地址与查找原文。卡片的「忘记偏好」针对该类别。允许稳定偏好成为训练样例另有开关。对应的持久化逻辑在[反馈控制器](../electron/feedbackCenter.cjs)。

### 管理浏览学习资料库

[桌面主进程](../electron/main.cjs)只在 **未打包且启动环境设置 `DONGBEAN_LEARNING_PREVIEW=1`** 时启用这套预览服务。还需系统加密存储可用、非私密状态和用户明确授权。打包版不会通过此开关开放新采集。Web 缺少桌面学习接口。[管理面板](../src/components/LearningSettings.tsx)可能仍可查看或清理已存资料。

[授权控制器](../electron/learningController.cjs)区分 `available`（运行环境可用）、`granted`（已有授权）与 `active`（当前可处理）。授权前或暂停边界之前的事件不能补录。撤销、清空和隐私切换会使旧任务失效。

- **关闭授权**会停止使用新记录。要连同已有资料一起清除，选「清除全部学习资料并撤销授权」，再确认删除。
- **按域名删除**需要完整域名，不带路径和端口。子域、关联多站点的记录和部分无法按域名区分的派生数据也会受影响。
- **加密备份**不含授权。按界面说明，仅在同一台电脑的同一 Windows 账户下使用。恢复要求当前授权有效且库为空，可能带回曾删除的资料。另存的备份需单独管理。

[学习资料库](../electron/learningVault.cjs)使用系统保护的加密存储。它和[浏览器个人存储](RESOURCES.md#资料收藏与本机记录存在哪里)有不同的清理入口。

### 验证授权边界

```sh
node --test scripts/learning-vault.test.cjs scripts/learning-controller.test.cjs scripts/learning-ipc.test.cjs
```

`npm run test:learning` 还包括 Electron 设置组件与[跨进程保护存储测试](../scripts/learning-desktop.test.cjs)。后者只在 Windows 执行，其他平台会提示并跳过。任务资源偏好另见[反馈测试](RESOURCES.md#任务资源的评价撤回和使用记录)。这些用例使用测试档案，无需开启日常档案的学习权限。

## 公开文章如何进入学习资料库

这是[浏览学习预览](LEARNING-VAULT.md#两种本机学习授权)里的语料处理流程。打包版没有开启新采集。当前任务资源的「有用」会提交 `resourceOutcome`，没有直接调用[文章提交接口](../src/lib/learningClient.ts)。「扩展本机索引」写入的是另一份搜索索引。即使预览已授权，也不能据此推断库里已经有文章。

### 阅读候选的处理条件

1. [语料队列](../electron/corpusJobs.cjs)只接收有效授权期内的候选。要求正向标签 `pos` 或 `strong_pos`、等级 A 或 S、文本长度至少 300、有效主题和无查询串或片段的 HTTPS 地址。提交的是候选描述，登录会话中的 HTML 不作为语料正文。
2. 队列按主机去重，最多等待四个主机。默认空闲延迟五秒，逐项处理。在当前授权对应的内存记录中，24 小时内最多尝试 20 个不同主机，同主机不重复尝试。窗口、网络或授权条件变化可以中止处理。
3. [匿名读取](../server/lib/anonCrawl.mjs)检查公开地址、敏感路径、额外排除域以及 robots 规则。请求由独立[工作线程](../server/lib/anonymousWorker.mjs)完成，不共享浏览器登录态。实际运行会访问外部来源，站点仍能收到网络请求。`DONGBEAN_CORPUS_DENY_HOSTS` 可在桌面启动环境中用逗号分隔额外排除域。
4. [正文提取](../server/lib/extractMarkdown.mjs)处理静态页面，过滤过短、过长或重复过多的正文。[入库规则](../server/lib/corpusGate.mjs)检查标题、格式、长度和相似内容。重取文本长度相对候选偏差超过 40% 时不入库。写入前重新核对授权和当前库内容。

### 数据保存与到期

通过的记录包含公开来源地址、标题、主题、Markdown、质量、采集时间、过期时间和去重指纹。`ai`、`dev`、`news` 主题的期限为 90 天，其余为 365 天。清理过期文章还会处理关联索引、缓存和评测等派生数据。偏好样本和偏好对不会仅因某篇文章过期而被全部删除。

研究代码另有 `mergeGapCorpus`，用于符合额外条件的补充语料。它不接受阅读反馈标签，不能用来统计主动阅读。

### 离线复核

```sh
npm run test:corpus
```

根目录脚本组合[匿名请求测试](../server/tests/anonCrawl.test.mjs)、[正文测试](../server/tests/extractMarkdown.test.mjs)、[入库测试](../server/tests/corpusGate.test.mjs)与[队列测试](../scripts/corpus-jobs.test.cjs)。使用模拟请求和合成页面，无需个人浏览历史。查看检索流程请转到[本地知识库](LEARNING-VAULT.md#本地知识库与来源召回评估)。

## 本地知识库与来源召回评估

在「工作空间设置 → 资料与索引」中，「查本机」搜索内置目录和可用的桌面索引。「本地知识库」则从[学习资料库](LEARNING-VAULT.md#两种本机学习授权)读取已收录的[公开正文](LEARNING-VAULT.md#公开文章如何进入学习资料库)。两者返回的条目可能完全不同。

### 先区分不可用和空结果

- **功能不可用时**，检查桌面接口、未打包的学习预览、系统加密存储和当前授权状态。打包版没有创建该预览检索服务，界面仍可显示入口。
- **查不到结果时**，先看「本机学习 → 管理学习资料」是否有公开正文，另查文章是否已过期。可尝试较短的关键词。搜索不会临时抓取网页或调用外部模型，点选来源会打开对应页面。

[查询界面](../src/components/LocalKnowledge.tsx)向[桌面服务](../electron/knowledge.cjs)提交问题。[检索模块](../server/lib/rag.mjs)对有效正文分段，先检查词项覆盖，再结合 BM25、局部向量相似度和标题相关性排序，合并重复来源和近似片段，最多返回五条。

### 月度评测如何计分

[工作线程](../server/lib/knowledgeWorker.mjs)按 UTC 月份管理已确认的问题，每月最多 50 条。可以核对候选问题、修改后确认或跳过。确认会把问题及其来源关联写入本机评测记录，普通查找与主动确认分开处理。

[来源召回率](../server/lib/knowledgeEval.mjs)统计有效问题中，前五条结果包含指定来源地址的比例。未确认、过期、无效和重复项分开统计，有效问题没有命中仍计入分母。无有效问题时返回 `null`。命中来源不能说明某条回答的引用正确。

### 不用个人资料复现

```sh
node tools/eval/knowledge.mjs
node tools/eval/knowledge.mjs --propose
```

[评估脚本](../tools/eval/knowledge.mjs)自行创建合成语料。无参数时检查有效问题数和至少 0.6 的来源召回率，输出 `synthetic`、`metric`、`hits`、`total` 和 `recall` 等字段。`citationAccuracy` 留空。`--propose` 只生成候选问题。人工复核合成问题后，可用 `--confirmed` 从标准输入读取含 `id`、`question`、`confirmed: true` 的 JSON 数组，来源编号必须对应脚本生成的语料。

`npm run test:knowledge` 另覆盖桌面服务、兼容性和 Electron 界面，需要安装根项目依赖并具备图形环境。

## 浏览偏好对与排序评测

在「工作空间设置 → 本机学习」中，只有[浏览学习预览](LEARNING-VAULT.md#两种本机学习授权)处于活动状态、桌面提供排序接口且面板未忙时，才会显示「离线排序评测」。打包版未开启该服务。当前[任务资源排序](RESOURCES.md#任务资料如何排序)有自己的输入和规则。

### 样本为什么不等于训练对

[采样客户端](../src/lib/rankingClient.ts)要求已获许可的有效展示及最终标签，排除来自模型推荐的页面。样本可含主机、展示时间、主题、特征、展示概率、会话和事件编号，以及子主题词摘要。当前任务组件没有把每次打开卡片转成这套浏览样本，已有周报也不能直接用于训练。

[配对器](../server/lib/curator.mjs)先检查编号、时间、特征范围和重复事件。正负两项需在同一会话、同一主题，且来自不同主机。子主题集合的 Jaccard 相似度至少为 0.3。弱负向信号还需同主机的另一条相近记录佐证。近期连续反向证据可以使旧偏好失效。

训练集与留出集按两个主机构成的无序组合确定，交换胜负不会改变归属。公开批处理函数限制为 2000 个输入，桌面[排序工作线程](../server/lib/rankingWorker.mjs)最多保留 6000 条样本。样本数、有效对数和留出对数应分别检查。

### 如何看训练结果

- 至少需要 50 对有效训练数据，点「开始离线训练」才会尝试拟合。训练占用本机 CPU，授权变化或设备状态可能中断任务。
- [模型](../server/lib/ranker.mjs)用正负特征之差拟合带权逻辑回归。留出集只做比较，同分计半分。按主机组合重采样 1000 次，估计候选相对基线的成对准确率差值。少于两个留出组时没有区间。
- 95% 区间下界大于零才满足离线条件。候选以 `alpha: 0` 保存，评测通过不会改变工作空间推荐。移除候选会保留原始样本。

### 离线复核

```sh
node --test server/tests/curator.test.mjs server/tests/ranker.test.mjs scripts/ranking-service.test.cjs scripts/ranking-client.test.mjs
```

`npm run test:ranker` 还运行 [Electron 评测面板测试](../scripts/rank-review.test.cjs)。
