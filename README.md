# 咚豆 DongBean

[English](README.en.md) · [使用指南](docs/HAVEN.md) · [技术报告](docs/SERVICE-CYCLE.md) · [全部文档](docs/README.md) · [参与贡献](CONTRIBUTING.md)

**你可以向咚豆说出任何需求。** 只需说明想得到什么，咚豆就会在可用能力和你的授权范围内，帮你做出可以直接使用的成果。它可以是一张差异表、一份日程，也可以是一个下次还能用的工具。

## 怎么用

1. **说出需求。** 在「和咚豆聊聊」里输入「帮我做一个去重、排序并编号的清单工具」。
2. **核对做法。** 咚豆会选好处理步骤。你可以先修改，再贴入清单，点「整理并核对」。
3. **带走成果。** 点「导出结果」得到这次的清单。点「保存工具」留下处理规则，下次换一份清单继续用。

| 从小岛开始 | 制作可复用的清单工具 |
| --- | --- |
| [![桌面小岛，有对话、文件和探索入口](docs/images/island.png)](docs/images/island.png) | [![将三行 B、A、B 去重、排序并编号，得到两行结果](docs/images/list-tool.png)](docs/images/list-tool.png) |

## 快速开始

使用 Windows x64、Node.js 24 和 npm，在解压或克隆后的项目根目录执行。首次安装需要下载依赖。桌面构建还会调用 Windows 自带的 .NET Framework 工具，环境检查见[构建指南](BUILDING.zh-CN.md)。

```powershell
npm ci
npm run start:electron
```

**试用上面的例子。** 逐行输入 `B`、`A`、`B`，结果应为 `1. A` 和 `2. B` 两行。把保存的工具卡拖回小岛，逐行输入 `V`、`U`、`U`，结果应为 `1. U` 和 `2. V`。工具卡不含原清单。

这项任务无需模型权重或在线服务。若只想在终端看引擎怎样复用已有步骤、比较候选和撤销变更，安装依赖后运行 `npm run demo:cycle`。演示使用[合成清单和模拟授权](scripts/demo-cycle.cjs)。

## 可以做什么

| 目标 | 从这里开始 |
| --- | --- |
| 读一份材料、对比两张表、整理清单 | [小岛与六种工具](docs/HAVEN.md) · [查找任务资源](docs/RESOURCES.md) |
| 从一句话开始安排任务，保留可继续的工作 | [安排与语音](docs/M37.md) · [工作区与流程](docs/M36.md) |
| 把反复使用的步骤做成自己的工具 | [工作模块](docs/TASK-LIFECYCLE.md) · [个人软件工坊](docs/M22-GUI.md) |
| 为不同任务选择本机模型或外部服务 | [模型管理](docs/MODELS.md) · [查看分工结果](docs/ADAPTIVE.md) |
| 控制系统记住什么、何时训练、怎样选版 | [反馈与偏好](docs/FEEDBACK.md) · [自动分组与独立验收](docs/AUTOMATIC-REVIEW.md) |

## 运行与验证

| 命令 | 用途 |
| --- | --- |
| `npm run dev -- --host 127.0.0.1` | 在浏览器预览界面，桌面专属能力不可用 |
| `npm run dev:electron` | 调试 Electron 窗口和热更新。完整引擎联调用 `npm run start:electron` |
| `npm run check:web` | 网页相关测试及中英文构建 |
| `npm run check:desktop` | Windows 桌面构建、服务和界面回归 |
| `npm run verify:evidence` | 核对架构图中的节点、连线与对应测试 |

需要自托管站点池时，参见[独立服务](server/README.md)。应用版本与环境要求见 [package.json](package.json)。完整测试前提和结果解读见[验收指南](docs/SERVICE-ACCEPTANCE.md)。

## 了解咚豆

[技术报告](docs/SERVICE-CYCLE.md)用一份清单说明咚豆如何理解目标、选择方案和交付结果。开发者可继续查看[系统架构](docs/ARCHITECTURE.md)、[运行时序](docs/TIME-LOGIC.md)和[源码索引](WORKSPACE.md)。

## 隐私与协作

源码包不含模型权重、个人适配器、用户档案或服务凭据。联网发现、任务偏好和模型训练需要分别配置。启用前请阅读[隐私与数据管理](PRIVACY.md)。

欢迎按[贡献指南](CONTRIBUTING.md)提交反馈、文档纠错和 Pull Request。敏感信息请按[安全报告流程](SECURITY.md)私下处理。

项目代码采用 [GPL-2.0-only](LICENSE)。另见[第三方声明](THIRD_PARTY_NOTICES.md)和[分发说明](LEGAL.md)。
