# 如何提交代码、文档和问题

[English](CONTRIBUTING.en.md) · [从源码运行](BUILDING.zh-CN.md) · [按职责找代码](WORKSPACE.md) · [安全报告](SECURITY.md)

一次好的提交，能让另一个人在空白档案里复现原来的现象，看到修改后的结果，并确认原来需要同意的操作仍然需要同意。

## 选一个入口

| 想做的事 | 准备的信息 | 入口 |
| --- | --- | --- |
| 报告错误 | 当前提交、使用入口、最小输入、预期与实际表现、复现次数 | [缺陷报告](.github/ISSUE_TEMPLATE/bug_report.yml) |
| 指出文档与代码不符 | 文件、小节、旧说法、在当前代码看到的行为 | [文档纠错](.github/ISSUE_TEMPLATE/documentation.yml) |
| 提议功能 | 任务目标、目前绕行办法、验收条件、是否需要新权限 | [功能建议](.github/ISSUE_TEMPLATE/feature_request.yml) |
| 一起修复或复测 | 关联问题、能验证的平台、准备提交的最小改动 | [协作与复测](.github/ISSUE_TEMPLATE/help_wanted.yml) |
| 涉及凭据、隐私泄露或权限异常 | 先停止发送材料，保留本地记录 | [私下报告](SECURITY.md) |

在启用 Issues 的仓库中，选择 **Issues → New issue** 并使用对应表单。上表链接可查看字段，离线时也能据此准备报告。提交反馈时请勿附上整份日志、档案、用户目录、聊天记录、真实文件名、服务地址、密钥或模型权重。用虚构材料复现，例如三行文本 `蓝、绿、蓝`，每项单独一行。

## 本地准备

使用 Node.js 24 和 npm，在工作副本根目录执行。若已有未提交改动，先安排好自己的工作区，再切换分支。

```sh
git status --short
git switch -c fix/list-order
npm ci
npm run demo:cycle
```

完整桌面验证需要 Windows 和额外工具，见[构建指南](BUILDING.zh-CN.md)。`npm run dev` 用于网页界面。验证桌面宿主、模型和授权弹窗时使用 `npm run start:electron`。一次网页预览不能代表桌面端通过。

## 变更与测试约定

1. **固定观察条件。** 记录 `git rev-parse --short HEAD`、运行方式、语言和最少的开关。复现问题时用新建的测试档案。涉及模型时只说明类型和是否已配置。
2. **先写能证明差异的例子。** 修复前复现，改完再运行。同一个任务覆盖正常结果和至少一个有意义的边界，例如用户取消、输入版本变化或资源不可用。文档纠错可以用真实的命令输出或可点击的源码入口作证。
3. **保持变更聚焦。** 沿用相邻模块的 TypeScript 或 CommonJS 写法。主进程检查请求与权限，界面反馈真实状态。不得以跳过校验、放宽验收、使用个人资料或静默联网来让测试通过。
4. **更新对应说明。** 更改用户操作时同步中文与英文入口。修改任务时序、原图映射或验收规则时检查[证据索引](docs/ARCHITECTURE-AUDIT.md)。

| 改动 | 建议先跑 | 合并前还要关注 |
| --- | --- | --- |
| 工作区、服务决策、时间调度 | `npm run test:cycle`、`npm run test:architecture` | 旧回执、前台打断、超时后的迟到结果 |
| 桌面与资源交互 | `npm run build:desktop` 后执行 `npm run test:task-resources`、`npm run test:settings` | 未授权、拒绝、退出私密模式后的状态 |
| 本机反馈、训练及选版 | `npm run test:auto-review`、`npm run test:feedback` | 留题隔离、撤权、持平不换版、可回退。真实模型实测另列 |
| 网页与独立服务 | `npm run check:web` | 两种构建及模拟服务测试，勿默认访问真实账户 |
| 技术文档与示例 | 在 GitHub 预览正文、图片、表格和相对链接 | 原图相关改动再跑 `npm run verify:evidence`，不随意修改图中编号 |

## 提交约定

- 一个提交解释一项可评审的变化。标题可以直接说明变化，例如 `修正清单去重后的行顺序`，也可用 `fix(list)`、`docs(training)` 等前缀。中文或英文均可。仓库没有要求额外签署贡献者协议或强制特定标题格式。
- 只暂存需要的文件。使用 `git diff --cached` 检查内容，作者身份另用 `git var GIT_AUTHOR_IDENT` 在本机核对，不要把输出粘到报告里。提交前可选择托管平台提供的隐私邮箱。
- `npm run check:source` 检查工作目录，`npm run check:git` 检查 Git 跟踪的路径并读取这些路径的工作区内容。两者都不能代替人工检查已暂存差异、媒体和历史提交。
- 提交有权贡献的内容，保留上游版权、许可与来源。项目代码沿用 [GPL-2.0-only](LICENSE)。新增依赖或素材，请同步[第三方说明](THIRD_PARTY_NOTICES.md)，说明来源、用途及是否进入安装包。

```sh
git diff --cached --stat
git diff --cached --check
npm run check:source
npm run check:git
```

## Pull Request

向目标分支提交 [PR 说明](.github/PULL_REQUEST_TEMPLATE.md)，写清用户能观察到的变化、验证方式、未覆盖项和回退方法。对授权或存储有影响时写明旧数据怎样处理。尚未运行的检查标明原因，不要写成通过。

[持续集成](.github/workflows/ci.yml)在 Ubuntu 跑网页检查，在 Windows 跑桌面检查，两边都先检查 Git 文件清单。可选 GPU、真实外部提供方、真实设备和安装包需要单独验证。仅有单元测试时不要承诺实际设备性能。
