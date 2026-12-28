# 按任务定位源码

[首页](README.md) · [开发环境](BUILDING.zh-CN.md) · [架构图解](docs/ARCHITECTURE.md) · [提交约定](CONTRIBUTING.md)

本仓库共用一个根应用清单。先根据问题选择入口，再定位拥有状态的模块。`src/platform/serviceAgent.ts` 是界面发请求的一侧，`src/lib/serviceAgent.ts` 是处理请求的一侧。

## 从用户动作开始

| 要追踪的行为 | 先看这里 | 再看这里 |
| --- | --- | --- |
| 启动后显示私密模式或小岛 | [启动配置](src/main.tsx) | [个人会话入口](src/platform/PlatformRoot.tsx) · [小岛](src/platform/Haven.tsx) |
| 画布切换、停止与返回 | [会话导航](src/platform/usePlatformSession.ts) | [画布](src/platform/canvas/CanvasWorkspace.tsx) · [引擎网关](src/platform/engineGateway.ts) |
| 发送选段、文字和附件 | [输入整理](src/platform/help/intake.ts) | [当前服务事件](src/lib/service/cycle/ingress.ts) · [授权](src/lib/service/access.ts) |
| 访谈变成计划 | [工作区](src/space/Room36.tsx) | [访谈](src/lib/needSession.ts) · [需求引擎](src/lib/needs24.ts) |
| 设计、试算、运行工作模块 | [界面请求](src/platform/serviceAgent.ts) | [动作分流](src/lib/serviceAgent.ts) · [工作模块状态](src/lib/service/platform/platform.ts) |
| 查询资料、打开和反馈 | [任务资源](src/space/TaskResources.tsx) | [会话](src/lib/service/resourceSessions.ts) · [可选站点池](server/README.md) |
| 比较、阅读和制作工具 | [任务规划](src/lib/service/planner.ts) | [工具执行](src/lib/service/execution.ts) · [方法选择](src/lib/service/adaptive/allocator.ts) |
| 本机偏好和训练 | [反馈中心](electron/feedbackCenter.cjs) | [样本划分](electron/reviewSplit.cjs) · [训练生命周期](electron/trainingLifecycle.cjs) |
| 授权、清除和后台服务 | [工作空间设置](src/components/WorkspaceSettings.tsx) | [桌面服务](electron/desktopServices.cjs) · [学习资料库](electron/learningController.cjs) |

## 确定需要修改哪一层

1. **用户能做什么。** 查看组件是否从 [PlatformRoot](src/platform/PlatformRoot.tsx) 挂载、当前进程类型和可用的宿主能力。仓库里单独存在一个处理函数不足以证明界面能调用它。
2. **请求能到哪里。** 查看 [preload](electron/preload.cjs) 暴露的接口、[主进程](electron/main.cjs)的页面绑定、[桌面宿主](electron/companion.cjs)的会话检查。用户授权不可由渲染器自报。
3. **谁决定结果。** 跟踪 `action` 与 `event`，核对当前任务版本、设计、授权范围及运行编号。修改通用调度时检查[前后台调度器](src/lib/service/cycle/scheduler.ts)与[等待限制](src/lib/service/cycle/limits.ts)。
4. **哪些数据会保留。** 区分窗口内状态、浏览器存储、[口令档案](electron/vaultV3.cjs)、[网页学习资料库](electron/learningVault.cjs)和模型目录。清理逻辑要覆盖撤权中仍在等待的请求。

## 源文件、输出与测试

- [引擎编译脚本](scripts/compile-engine.cjs)由 `npm run build:engine` 调用。改动 TypeScript 或引擎源文件后重新构建，避免只改 `release/engine`。网页生成目录为 `dist`。
- 岛屿场景有[独立源码及锁文件](tools/island-scene/README.md)。重新生成预打包场景时一并核对声明。英语入口见[语言支持](src/en/README.md)。
- 根目录 [npm scripts](package.json) 是命令清单。[CI](.github/workflows/ci.yml) 分别执行网页与桌面检查。单项验证与复现前提见[验收说明](docs/SERVICE-ACCEPTANCE.md)。
- 技术说明以 [Markdown 目录](docs/README.md)为准。[技术报告](docs/SERVICE-CYCLE.md)概括设计和运行过程。变更代码定位、用例名或行号要同步[节点表](docs/CODE-MAP.md)和[连线表](docs/EDGE-MAP.md)。
