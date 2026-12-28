# 咚豆文档

[项目首页](../README.md) · [English](../README.en.md) · [安装与构建](../BUILDING.zh-CN.md) · [源码地图](../WORKSPACE.md) · [技术报告](SERVICE-CYCLE.md)

初次使用请看[小岛使用指南](HAVEN.md)。想了解设计理念、个人计算世界、服务类型和系统架构，请从[咚豆技术报告](SERVICE-CYCLE.md)开始。

## 从你要做的事开始

| 我想… | 第一步 | 接下来 |
| --- | --- | --- |
| 运行咚豆 | [从源码启动](../BUILDING.zh-CN.md) | [小岛与桌面工具](HAVEN.md) |
| 把一句话排进日程 | [对话安排与语音](M37.md) | [个人工作区](M36.md) · [试用场景与保留方法](SESSION.md) |
| 整理资料、查找应用 | [任务资源与本机索引](RESOURCES.md) | [网页候选如何筛选](DISCOVERY.md) |
| 做一个能反复使用的工具 | [工作模块的输入和输出](TASK-LIFECYCLE.md) | [构建清单流程](WORKFLOW-BUILD.md) · [个人软件窗口](M22-GUI.md) |
| 选择本机或云端模型 | [模型设置](MODELS.md) | [对话与预热](V4-CONVERSATION.md) · [查看自动分工](ADAPTIVE.md) |
| 决定哪些信息可以记住 | [隐私与数据管理](../PRIVACY.md) | [反馈与偏好](FEEDBACK.md) · [跨轮问答](V4-RECALL.md) |
| 验证代码或提交改动 | [首次核对](INITIAL-REVIEW.md) | [验收指南](SERVICE-ACCEPTANCE.md) · [参与贡献](../CONTRIBUTING.md) |

## 系统设计与运行时序

1. [系统架构](ARCHITECTURE.md)解释界面、主进程、服务引擎与模型的边界。[技术报告](SERVICE-CYCLE.md)用合成清单串起这些模块。
2. [统一服务决策](V4-DECISION.md)列出候选准入、六项评价标准和分析深度。[时间预算](TIME-LOGIC.md)给出计算公式、优先级、确认和超时处理。
3. [提前准备与复用](PREPARATION.md)说明哪些计算可以前移。[新旧候选比较](PREVIEW-COMPETITION.md)说明何时保留、替换或回退。
4. [桌面协作协议](M22-Engine.md)对照宿主请求与接口。[外部提供方](V4-PROVIDERS.md)解释模型调用、任务资料和网页预热怎样分别取得许可。

### 从架构图查实现

| 想查什么 | 入口 |
| --- | --- |
| 原始节点、条件和方向 | [Mermaid 图源](target-architecture.mmd) · [系统边界与跨系统箭头](ARCHITECTURE-AUDIT.md) |
| 某一步由哪个函数负责 | [212 个节点与代码对照](CODE-MAP.md) |
| 两个节点怎样传递结果 | [336 条连线与对应测试](EDGE-MAP.md) |
| 哪些行为经过何种验证 | [证据范围](ALIGNMENT.md) · [完整验收流程](SERVICE-ACCEPTANCE.md) |

## 个人软件与桌面协作

| 主题 | 文档 |
| --- | --- |
| 从需求到可用软件 | [界面与输出](M22-GUI.md) · [示范、反例与修订](M22-Iterative.md) |
| 与其他程序协作 | [Windows 窗口](M22-Collaborative.md) · [文件交接与同步](M22-Connected.md) · [可选媒体执行器](V4-MEDIA.md) |
| 长期任务 | [持久档案、研究课题与后台调度](M22-Continuous.md) |

## 模型、学习与验证

| 主题 | 文档 |
| --- | --- |
| 模型运行 | [设备与推理路径](V4-INFERENCE.md) · [基座更换与版本失效](V4-IDENTITY.md) |
| 任务分工 | [候选比较与后台准备](V4-ADAPTIVE.md) · [工具选择与时延](V4-MODEL-EVIDENCE.md) · [清单方案切换与回退](MODEL-CYCLE.md) |
| 个性化 | [首页建议与资源排序](V4-MEMORY.md) · [服务反馈](FEEDBACK.md) |
| 工作模块研究 | [如何发起研究](V4-RESEARCH.md) · [信号如何筛选](RESEARCH-RETURN.md) · [各方向的验证范围](RESEARCH-ENGINES.md) · [四日示例](RESEARCH-EXAMPLE.md) |
| 个人模型 | [自动分组与独立验收](AUTOMATIC-REVIEW.md) · [LoRA 候选、启用与复测](V4-TRAINING.md) |
| 资料库与评估 | [网页学习的开放条件](LEARNING-VAULT.md) · [离线评估工具](OFFLINE-EVALUATION.md) · [资源测试命令](RESOURCE-TESTS.md) |

## 构建、分发与协作

- **运行组件** · [独立站点池](../server/README.md) · [English server guide](../server/README.en.md) · [英文构建](../src/en/README.md) · [小岛场景资源](../tools/island-scene/README.md)
- **Windows 制品** · [离线包](M23.md) · [原生工具](M22-Native.md) · [便携 Python](M23-Python.md)
- **文档与反馈** · [提交代码、文档或问题](../CONTRIBUTING.md) · [私下报告安全问题](../SECURITY.md)
- **许可** · [GPL-2.0-only](../LICENSE) · [分发说明](../LEGAL.md) · [第三方声明](../THIRD_PARTY_NOTICES.md)
