# 怎样判断一项能力已经得到验证

[架构导览](ARCHITECTURE.md) · [分组索引](ARCHITECTURE-AUDIT.md) · [节点](CODE-MAP.md) · [连线](EDGE-MAP.md) · [验收指南](SERVICE-ACCEPTANCE.md)

以「清单能自主改进」为例，需要分别回答三个问题。系统能否发现可用的组合，是否用独立样例核验，以及用户明确采纳后新的步骤能否在真实任务入口运行。只看研究报告的通过数，不能回答最后一个问题。

## 从结论找到证据

| 要核对的行为 | 最短验证路径 | 结论适用范围 |
| --- | --- | --- |
| 当前首页能否进入相应工具 | [小岛](../src/platform/Haven.tsx)与[桌面冒烟测试](../scripts/haven-smoke.cjs) | 该用例实际打开的桌面界面和使用的材料 |
| 一个目标是否覆盖多项输入和输出 | [规划用例](../scripts/v4-goals.test.cjs)与[编辑器用例](../scripts/v4-goals-front.test.cjs) | 支持的表达、视图和依赖关系 |
| 试算是否在首次运行时生效 | [缓存用例](../scripts/cycle-cache.test.cjs)与[依赖分支用例](../scripts/cycle-preview-competition.test.cjs) | 指定纯步骤命中和失效条件。宿主动作另按实际权限核对 |
| 任务能否及时让出前台 | [调度用例](../scripts/cycle-scheduler.test.cjs)与[桥接计时](../scripts/v4-bridge-time.test.cjs) | 给定时钟、输入和取消条件下的行为。真实屏幕响应需要另测 |
| 已有能力是否能被更合适的方法替换 | [重评与回退](../scripts/cycle-competition.test.cjs)与[执行证据](../scripts/v4-real-benefit.test.cjs) | 同一能力范围内的候选比较、实跑结果和有效回执 |
| 研究能否改变下一轮建议 | [四日模拟](../scripts/v4-four-day.test.cjs)与[工作流构建](../scripts/cycle-build.test.cjs) | 模拟日期、获准统计和受控工作流。采纳前原输出不变 |
| 个人训练是否分开学习和验收样本 | [自动分组](../electron/reviewSplit.cjs)与[分组用例](../scripts/review-split.test.cjs) | 样本选择、隔离和计划状态。模型增益需真实实答复验 |
| 云端请求是否绑定本次授权 | [提供方用例](../scripts/v4-providers.test.cjs) | 使用受控传输检查授权、配置变化和取消。没有调用真实提供方 |

## 图中的三个容易混淆的关系

### 筛选先于研究

图中 `B0` 至 `DATA` 表示学习数据筛选。工作模块研究读取合格的分类统计，再用当前可用能力决定研究问题。桌面训练读取另行授权并分组的样本。两条路径由不同的控制器管理。[筛选与研究](RESEARCH-RETURN.md) · [自动分组](AUTOMATIC-REVIEW.md)

### 能力可用与动作获准

[目录](../src/lib/service/platform/registry.ts)可以包含仅供说明的条目。已有验证结果只能在记录的条件范围内复用。当前步骤仍要检查实现、权限、输入和本轮目标。外部动作是否发生必须查对应宿主的确认和执行记录。[工作模块版本](TASK-LIFECYCLE.md) · [提供方和网页](V4-PROVIDERS.md)

### 研究训练与个人模型训练

[工作模块研究](V4-RESEARCH.md)的 RE1 在单次确认后使用内置分类样例。个人 LoRA 另由[训练控制器](../electron/trainingLifecycle.cjs)管理，需要兼容基座、运行环境、训练材料和许可。候选生成、独立验收、实际启用、启用后复测都要分别观察。[个人模型生命周期](V4-TRAINING.md)

## 索引数字怎样读

[目标图](target-architecture.mmd)展开后有 212 个节点和 336 条连线。节点表标记 181 个场景和 31 个实验。连线表标记 84 条直连、231 条有条件的关系和 21 条隔离验证。它们描述证据所在位置和适用范围。

[索引程序](../scripts/verify-evidence.cjs)按脚本文件与行号去重，同一用例可以关联多个节点和多条连线。一次运行的 `covered` 是被通过用例引用的图项数，`witnesses` 是命中的不同用例数，`tests` 还包括相关测试文件中的其他用例。它们都不能直接作为产品完成率或代码行覆盖率。
