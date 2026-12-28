# 验收指南

[第一次核对源码](INITIAL-REVIEW.md) · [构建环境](../BUILDING.zh-CN.md) · [测试覆盖的范围](ALIGNMENT.md) · [贡献指南](../CONTRIBUTING.md)

按改动选择测试。想看一个端到端示例，先运行 `npm run demo:cycle`。准备提交桌面服务或架构变更时，再运行桌面回归与图项验证。

## 环境

所有命令从项目根目录执行。建议使用 Node.js 24 和锁文件安装依赖。桌面项使用可启动 Electron 的 Windows x64 环境，按[持续集成配置](../.github/workflows/ci.yml)准备 Python 3.11 和构建工具。以下 PowerShell 示例将两个解释器入口都指向当前测试环境。

```powershell
$env:DONGBEAN_PYTHON = (Get-Command python.exe).Source
$env:DONGBEAN_DOC_PYTHON = $env:DONGBEAN_PYTHON
npm ci
```

只做网页检查时可以使用 Linux。若在安装时跳过 Electron 二进制下载，桌面检查前需恢复普通安装。测试使用临时目录和合成材料，请勿指向日常档案或真实训练输出目录。

## 按验证目的选命令

| 要确认的内容 | 在项目根目录运行 | 看什么结果 |
| --- | --- | --- |
| 源码分发范围 | `npm run check:source` | 必要文件齐全，工作区文件未命中检查规则 |
| Git 跟踪清单 | `npm run check:git` | Git 工作副本的跟踪路径通过同一套检查 |
| 网页和服务 | `npm run check:web` | 隐私、抓取策略、候选发现、对话与演进测试通过，中英文网页均构建成功 |
| Windows 桌面 | `npm run check:desktop` | 先构建本地桌面，再执行架构、周期、工作区、引擎、反馈、模型及界面等套件 |
| 训练计划状态机 | `npm run test:auto-review` | 检查样本分组、计划、候选与回退。训练调用使用替身 |
| 图和用例是否一致 | `npm run verify:evidence` | 构建桌面，核对索引，运行被引用的测试文件 |
| 清单计时 | `npm run measure:cycle` | 分别读取改变输入、重复输入的 P50 和 P95，记录准备与复用情况 |

`npm run check` 依次执行 `check:source`、`check:web`、`check:desktop`。它不生成安装包，也没有单独运行 `verify:evidence`。具体命令以 [npm 脚本](../package.json) 为准。多组命令可能运行同一测试文件，请分开记录。

## 一个可重复的功能验收

1. 运行 `npm run demo:cycle`。查看[演示脚本](../scripts/demo-cycle.cjs)中的断言。试算阶段不发布输出，第一次正式运行复用一个步骤。
2. 模拟四个已授权的有效日后，核对建议生成前后原清单相同。采纳并重新运行后输出为 `["a","b"]`，撤销并重新运行后恢复四行。
3. 主动研究完成后，未获得额外授权的分类器训练仍为 `blocked`。再次运行会复核工作流，随后不会重复导入同一结果。确认满足后为 `silent`。
4. 用 `npm run start:electron` 打开本机桌面。在「整理清单」里输入三行「苹果」「梨」「苹果」，选中去重。检查结果顺序和保存选项。[界面说明](HAVEN.md)列出了实际入口。

前三步直接使用服务和模拟宿主，第四步单独检查界面。若改动涉及用户授权、外部应用或原生会话，也要在相应环境核对取消和拒绝路径。

## 复核设计图和证据

只修改编号、连线或文字时，可先做快速检查。

```sh
node --test scripts/cycle-architecture.test.cjs scripts/cycle-trace.test.cjs
node scripts/verify-evidence.cjs --index
```

[图结构检查](../scripts/cycle-architecture.test.cjs)解析[目标图](target-architecture.mmd)，核对分组、节点和跨系统关系。[逐项检查](../scripts/cycle-trace.test.cjs)核对[节点表](CODE-MAP.md)与[连线表](EDGE-MAP.md)的符号、条件和引用。`--index` 只构建索引。

需要执行测试时运行 `npm run verify:evidence`。[执行脚本](../scripts/verify-evidence.cjs)在独立进程中按文件串行执行，并在输出末尾报告以下字段。

| 字段 | 如何判读 |
| --- | --- |
| `files`、`tests` | 实际选择的测试文件与通过用例。文件中还可能有未被图引用的用例 |
| `witnesses` | 按文件和行号去重后实际匹配的用例。应等于本次索引统计 |
| `covered` | 已匹配引用的总数，应等于节点数与连线数之和 |
| `missing`、`failures`、`skips` | 未执行的引用、执行失败和跳过或待办项。三者都应为零 |

## 验收记录应保留什么

记录代码版本、系统、运行命令、构建入口、输入类型、实测结果和未覆盖的条件。性能对比需注明样本规模、预热次数和计时起止点。[时间预算](TIME-LOGIC.md)中的设计目标不能当作机器实测值。

- **模型与训练。** 实际推理需另备模型和运行环境。`npm run verify:auto-review` 会使用合成材料进行真实训练，先阅读[训练验收](AUTOMATIC-REVIEW.md)。
- **资源和网页。** 从[资源验证导航](RESOURCE-TESTS.md)区分内存模拟、本机回环和访问外部页面的命令。
- **发行制品。** [离线构建](M23.md)另有原生工具与运行材料要求。源码验证不包含安装器、签名或目标机器试装。
