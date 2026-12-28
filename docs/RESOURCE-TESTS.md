# 资源与学习功能的验证导航

[文档目录](README.md) · [任务资源](RESOURCES.md) · [候选发现](DISCOVERY.md) · [网页学习](LEARNING-VAULT.md) · [离线评估](OFFLINE-EVALUATION.md)

先从[工作空间导读](RESOURCES.md)确认要检查的功能。以下命令均在仓库根目录运行。请按测试范围选择输入和运行环境。

## 准备环境

[根项目](../package.json)要求 Node.js 22.12 或更高版本。[持续集成](../.github/workflows/ci.yml)使用 Node.js 24，桌面任务运行在 Windows 并配置 Python 3.11。全新检出时执行 `npm ci --no-audit --no-fund` 安装锁定依赖。安装会重新创建依赖目录，可能下载依赖和 Electron。离线验证以下列依赖已备好为前提。

只运行模拟数据的测试无需配置真实模型、个人档案或站点服务。需要 Electron 的项目还要求有可启动的 Electron 二进制和图形环境。部分测试会创建临时目录、工作线程、子进程或仅限本机的回环服务器。

## 优先验证当前工作空间

| 检查目标 | 命令 | 覆盖范围 |
| --- | --- | --- |
| 资料主题与来源 | `node --test scripts/workTopics.test.cjs scripts/workDirectory.test.cjs scripts/workCrawl.test.cjs` | 固定主题、目录解析、外部请求替身、取消和队列隔离 |
| 目录准备与授权 | `node --test scripts/v4-resource-preparation.test.cjs` | 真实目录和调度，模拟工作空间与外部来源 |
| 资源反馈 | 先 `npm run build:engine`，再 `node --test scripts/resource-agent.test.cjs` | 编译后的引擎、临时加密档案、索引、授权和重排 |
| 桌面任务界面 | 先 `npm run build:desktop`，再 `npm run test:task-resources` | [桌面测试](../scripts/task-resources-smoke.cjs)加载构建产物和真实预加载脚本，使用临时档案，模拟联网与应用来源 |
| 设置组件 | `npm run test:settings` | Electron 下的知识库、学习设置与排序面板，测试数据由脚本提供 |
| 独立服务协议 | `node --test server/tests/httpBoundary.test.mjs server/tests/modelRoutes.test.mjs` | 模拟 HTTP 请求与临时配置，实际导入和分页见[服务说明](../server/README.md) |

构建命令会更新本地构建产物。`npm run test:workspace` 和 `npm run test:feedback` 是更宽的测试组。需要核对整套检查时，以 `check:web`、`check:desktop` 和 CI 文件中实际列出的任务为准。

## 按模块补测

| 命令 | 主要用途 | 附加条件 |
| --- | --- | --- |
| `npm run test:crawl-policy`、`npm run test:discovery` | [抓取条件](RESOURCES.md#联网授权代理与本机索引)、[页面分析](DISCOVERY.md#从静态页面识别目录和工具入口)、[候选筛选](DISCOVERY.md#从候选链接到返回结果) | 模拟外部响应，部分用例启动回环子进程 |
| `npm run test:render-quality` | [渲染会话与报告](RESOURCES.md#网页加载嵌入与渲染记录) | 允许回环通信，容器对照另运行 `node scripts/test-discovery-carrier.cjs`，需 Electron |
| `npm run test:personal-store`、`npm run test:evaluation` | [本机存储](RESOURCES.md#资料收藏与本机记录存在哪里)、[周报和离线估计](OFFLINE-EVALUATION.md#解读本机运行状况与离线策略评估) | 包含临时 Electron 档案 |
| `npm run test:preferences`、`npm run test:behavior`、`npm run test:momentum` | 偏好、行为信号与[浏览序列模拟](RESOURCES.md#任务资料如何排序) | 使用合成数据，不能代表真实任务时延 |
| `npm run test:learning`、`npm run test:corpus` | [学习授权](LEARNING-VAULT.md#两种本机学习授权)、[文章处理](LEARNING-VAULT.md#公开文章如何进入学习资料库) | 前者需 Electron，实际系统保护存储的跨进程用例只在 Windows 执行 |
| `npm run test:knowledge`、`npm run test:ranker` | [合成检索](LEARNING-VAULT.md#本地知识库与来源召回评估)、[偏好对与排序](LEARNING-VAULT.md#浏览偏好对与排序评测) | 包含 Electron 界面测试 |
| `npm run test:evolution`、`npm run test:evolution-python` | [独立研究工具](OFFLINE-EVALUATION.md#工作空间训练与独立模型研究工具) | 后者需 Python，合成测试无需训练器和 GPU |

`npm run test:personalization` 串联 `npm test`、`test:preferences`、`test:behavior` 和容器对照。它包含 Electron 项目，但没有覆盖上表全部工作空间测试，也没有调用 `test:evolution-python`。脚本存在或某次执行成功，都不能证明打包版已启用浏览学习预览。

## 记录验证条件

复核时记录代码版本、平台、命令、实际运行与跳过的用例，以及输入是合成数据、回环服务还是外部页面。需要比较两次结果时，先统一样本和统计分母。对外报告只保留必要的汇总，避免附上档案、页面原文、凭据和原始日志。
