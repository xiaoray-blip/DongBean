# 系统架构

[首页](../README.md) · [按任务找源码](../WORKSPACE.md) · [一次服务的完整过程](SERVICE-CYCLE.md) · [时间调度](TIME-LOGIC.md) · [架构索引](ARCHITECTURE-AUDIT.md)

咚豆把可见的工作区、桌面宿主和任务引擎分开。界面表达用户想做什么，宿主确认本轮可以访问什么，服务负责组织步骤并核对结果。保留方法、提供反馈和训练个人模型分别有自己的入口。

## 一次桌面请求经过哪里

```mermaid
flowchart TD
    UI["小岛、工作区与任务界面"] --> G["渲染进程中的请求网关"]
    G --> P["预加载接口与桌面主进程"]
    P --> A["窗口内的服务实例"]
    A --> S["场景任务与工作模块"]
    A --> R["任务资源与首页建议"]
    A --> H["按需调用宿主能力"]
    H --> L["本机引擎与获准的模型通道"]
    S --> V["核对本轮结果和回执"]
    R --> V
    L --> V
    V --> W["界面展示、用户选择与反馈"]
```

这张图按职责归纳多条路径。基础模型、训练和资源发现都可以独立配置。一次本机清单操作无需依次访问图中的每个模块。

| 边界 | 负责什么 | 从哪个符号开始 |
| --- | --- | --- |
| 应用启动 | 读取服务配置，挂载当前界面，按隐私状态选择可见内容 | [renderApp](../src/main.tsx) · [PlatformRoot](../src/platform/PlatformRoot.tsx) |
| 用户输入 | 区分即时任务、安排与帮助，整理主动提供的材料 | [WorldRequest](../src/platform/WorldRequest.ts) · [intake](../src/platform/help/intake.ts) |
| 界面请求 | 区分可独立派发的服务请求和需要排队的操作，拦截已取消的回包 | [serviceAgent](../src/platform/serviceAgent.ts) · [invokeBackendEngine](../src/platform/engineGateway.ts) |
| 桌面宿主 | 为当前窗口绑定入口，检查会话、权限、对话框和实际目标 | [loadMainSurface](../electron/main.cjs) · [预加载接口](../electron/preload.cjs) · [installCompanion](../electron/companion.cjs) |
| 服务实例 | 组合每个窗口的事件、调度器、场景、工作模块、资源和反馈状态 | [createServiceAgent](../src/lib/serviceAgent.ts) |
| 可选后端 | 处理配置过的模型路线、站点池及服务接口 | [模型桥](../server/lib/modelBridge.mjs) · [独立服务说明](../server/README.md) |

### 选择正确的启动方式

- `npm run dev` 运行浏览器界面，适合检查交互和网页可用的功能。
- `npm run dev:electron` 从开发地址加载页面，适合窗口和样式调试。开发地址分支没有执行本地构建入口的 `companion.bind`。
- `npm run start:electron` 先构建再加载本地页面。跟踪完整桌面引擎、授权或回执时使用这条路径。

运行前提与语言版本见[构建指南](../BUILDING.zh-CN.md)。

## 哪些模块真正参与一次任务

| 用户动作 | 关键路径 | 输出或选择 |
| --- | --- | --- |
| 想直接做一件事 | [规划器](../src/lib/service/planner.ts) → [场景执行器](../src/lib/service/execution.ts) | 比对、研读或清单结果，由对应规则核对 |
| 想把事情排进日常 | [访谈](../src/lib/needSession.ts) → [工作区](../src/space/Room36.tsx) | 可确认、编辑和继续的安排，见[日常与试用](SESSION.md) |
| 设计自己的工具 | [模块规划器](../src/lib/service/platform/planner.ts) → [模块服务](../src/lib/service/platform/platform.ts) | 有版本的设计、可见视图和运行回执，见[任务生命周期](TASK-LIFECYCLE.md) |
| 查找资料和工具 | [资源会话](../src/lib/service/resourceSessions.ts) → [可用来源](RESOURCES.md) | 本机或获准的候选项，保留与打开分开处理 |
| 布置场景或修改画布 | [几何约束](../src/lib/service/adaptive/geometry.ts) · [画布界面](../src/platform/canvas/CanvasWorkspace.tsx) | 初始预览和编辑中的场景各自核对 |
| 提问或使用本机语音 | [会话桥](../electron/companion.cjs) · [桌面模型桥](../electron/modelBridge.cjs) | 对话、读入内容和语音的使用条件见[对话](V4-CONVERSATION.md)与[语音](M37.md) |

## 服务决策和执行

[入口事件](../src/lib/service/cycle/ingress.ts)把请求归入窗口、场景或工作模块，记录收到请求的时间、限制状态和所处阶段。前台任务和有效反馈会占用调度器，准备请求与状态轮询另行处理。取消、撤权和离开能使相关任务失效。

[工作模块的设计选择](V4-DECISION.md)从满足意图和结构要求的候选出发，比较质量、等待、偏好、操作负担、成本和延续性。[运行阶段](PREPARATION.md)核对哪些结果仍然有效，按未完成的工作量和设备压力决定还可以做多少分析。[服务执行](TASK-LIFECYCLE.md)将结果交给用户后，还要按原目标核对实际交付了哪些视图。

多个步骤可以共用同一个时间窗口。允许预先计算的工作排在前台之后。比较收益的等待有上限，授权和质量要求始终独立成立。详细公式与数值示例见[时间预算](TIME-LOGIC.md)。

## 反馈怎样改变下一次使用

```mermaid
flowchart TD
    A["本次可验证的结果"] --> B["用户保留、拒绝、撤销或评价"]
    B --> C["按当前授权和用途筛选"]
    C --> D["任务偏好与下次建议"]
    C --> E["合格的分类统计与研究问题"]
    C --> F["获准的个人训练样例"]
    E --> G["受控实验与独立复验"]
    G --> H["在下一次匹配的任务上重新核对"]
    F --> I["分组、训练候选与独立实答"]
    I --> J["满足启用条件后重载并复测"]
```

三条分支必须分别满足自己的许可与数据条件。一条评价可能只进入当前任务的统计，也可能只对本轮有效。

| 机制 | 输入与边界 | 继续阅读 |
| --- | --- | --- |
| 偏好和记忆 | 读取明确允许的反馈、方法和场景设置。是否保留由各自开关控制 | [反馈](FEEDBACK.md) · [服务记忆](V4-MEMORY.md) · [召回](V4-RECALL.md) |
| 任务分工 | 用内置样例比较候选，条件变化时复评，执行仍按当前材料核对 | [自动分工](ADAPTIVE.md) · [候选比较](PREVIEW-COMPETITION.md) |
| 工作模块研究 | 从筛选后的分类统计形成研究问题，在内置样例上试验。结果限于当前范围 | [九个方向](RESEARCH-ENGINES.md) · [研究结果如何使用](RESEARCH-RETURN.md) |
| 本机模型训练 | 独立授权、样本分组、训练环境和权重目录，另设候选启用条件 | [自动分组](AUTOMATIC-REVIEW.md) · [本机训练](V4-TRAINING.md) |
| 网页资料库 | 由开发预览开关和资料权限控制，与上述模型训练分开 | [资料库生命周期](LEARNING-VAULT.md) |

## 对照完整的目标图

[原图](target-architecture.mmd)保留设计中的术语和箭头。开发时建议从[系统边界](ARCHITECTURE-AUDIT.md)缩小范围，打开[节点表](CODE-MAP.md)定位实现，再用[连线表](EDGE-MAP.md)找到条件和测试。图中的研究方向包含受控实验。要判断某种行为能在什么环境得到验证，参见[证据范围](ALIGNMENT.md)和[验收命令](SERVICE-ACCEPTANCE.md)。
