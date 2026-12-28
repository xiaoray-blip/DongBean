# 工作模块的目标、版本与交付

[文档目录](README.md) · [服务全程](SERVICE-CYCLE.md) · [决策规则](V4-DECISION.md) · [运行时序](TIME-LOGIC.md)

一个工作模块把输入项、处理步骤和要展示的结果保存在同一份设计中。先看一个能复现的例子，再看怎样认定任务完成。

## 让一份输入产生两项结果

在[工作模块编辑器](../src/platform/generated/Studio.tsx)的目标输入中写「统计字数，同时计算平均值」，用三行数字作为材料。

```text
1
2
3
```

[规划器](../src/lib/service/platform/planner.ts)让 `local.count` 和 `local.describe` 分别读取 `f1`。字数统计得到 5 个字符，包含两个换行。数值汇总得到合计 6、均值 2。两个视图都通过核对并实际交付，回执中的 `expectedViews` 和 `deliveredViews` 才都为 2。可直接运行[这条用例](../scripts/v4-goals.test.cjs)。

如果写「第一份转为大写，第二份转为小写」，[分句解析](../src/lib/service/platform/goalClauses.ts)需要把两项操作分别绑定到对应材料。若其中一项无法可靠映射，服务会要求澄清。修订失败时仍可继续使用先前的设计。

## 四个标识各自回答什么

| 标识 | 解释 | 何时核对 |
| --- | --- | --- |
| `taskId` | 在操作哪个工作模块 | 服务取得当前模块及其占用时 |
| `goalVersion` | 用哪一版目标衡量完成情况 | 建立目标、采纳改进和撤销后 |
| `design.version` | 这次要运行哪一份结构 | 试算、运行、修订及其他依赖当前结构的请求 |
| `runId` | 反馈对应哪一次实际运行 | 回答是否满足需要、处理本轮研究邀请时 |

[结构校验](../src/lib/service/platform/schema.ts)允许最多 16 个输入项、1 至 12 个步骤和 1 至 12 个视图。它还检查字段类型、引用与操作要求。设计声明的步骤必须能在本轮能力目录中找到匹配实现。

[模块状态切换](../src/lib/service/platform/platform.ts)为每次接受的结构分配新版本。显式修改建立新目标，采纳建议的额外步骤沿用原目标。撤销恢复历史目标及其对应结构，恢复出来的结构仍使用新版本号。最多保留 12 个可回退的设计。重新设计和载入会开始新的历史。

举例来说，将一个去重工具增加排序步骤后，用户仍可用原来的去重目标评价改进。撤销后要按恢复出来的新版本再次运行。之前那次排序的完成回执不能证明新版本已运行。

## 从运行请求到可见结果

1. [平台入口](../src/lib/service/platform/platform.ts)检查任务、版本、当前状态和操作目录。用户提供的是请求，实际可用的操作由宿主绑定。
2. [决策器](../src/lib/service/cycle/decision.ts)核对可复用结果及剩余时间。[一次性指令](../src/lib/service/cycle/command.ts)绑定本轮范围和版本，异步工作返回后再次确认有效性。
3. [执行器](../src/lib/service/platform/execute.ts)沿依赖关系处理输入并校验步骤。需要确认的操作受[宿主约束](../src/lib/service/platform/hostBinding.ts)和[提交控制](../src/lib/service/cycle/commit.ts)限制。
4. [交付检查](../src/lib/service/cycle/delivery.ts)决定哪些已核对输出可以单独展示。提前发送还需要有效的进度通道。最终回执汇总本次运行，已发送的阶段结果不能重复触发写操作。

允许拆分、任务版本吻合、处于普通模式且整个设计都由可信纯步骤组成时，才有机会交付部分结果。有宿主操作的设计不走这条路径。需要排除失败的步骤、受影响的依赖以及不能独立交付的关联视图。可在[分段用例](../scripts/cycle-delivery.test.cjs)中检查不同分支。

## 怎样读评价回执

[目标绑定和效果评价](../src/lib/service/platform/evidence.ts)从原目标要展示的视图出发，逐一核对已验证的步骤和实际返回的 `outputs`。内部中间值、仅有校验记录的步骤、被拦下的输出都不能补足交付数。

| 结果 | `feedback` | `attention` 与后续操作 |
| --- | --- | --- |
| 完整交付，尚未评价 | `pending` | 通常为 `observe`，等待用户明确回答 |
| 只交付一部分或运行失败 | `unavailable` | `retry`，保留这次缺口供重试核对 |
| 用户明确表示满足 | `met` | `quiet`，清除连续未满足次数 |
| 用户明确表示未满足 | `unmet` | `adjust`，为下一次调整保留依据 |

同一份回执只能回答一次。连续两次未满足会使 `versionAdvice` 生效。是否能给出另一版本，还要由当时可用的候选和许可决定。重复运行、纠正后运行、重试成功各有不同记录，方便区分新结果和已恢复的任务。

## 其他入口的证据

| 场景 | 服务实际核对的对象 |
| --- | --- |
| 研读、对照、清单 | [场景执行](../src/lib/service/execution.ts)按原文、原表、选中的清单规则核对结果。修改显示选项后，[活动记录](../src/lib/service/cycle/activity.ts)可分别保留设置版本和最后通过计算核验的版本 |
| 画布 | [画布工作区](../src/platform/canvas/CanvasWorkspace.tsx)在本轮有效期内验证目标与挂载结果。离开后的旧导出不能确认新布局 |
| 规划、资源和布局建议 | [决策回执](../src/lib/service/adaptive/effects.ts)按类别和当前令牌接受明确评价，受前台状态、授权和时限限制 |

保留、导出、使用和撤销分别描述真实动作。判断是否满足需求仍依赖对应入口的评价协议。[偏好与反馈](FEEDBACK.md)说明哪些记录可以继续使用。

## 复现

在根目录安装依赖后执行。第一组覆盖服务逻辑，第二组核对编辑器如何接收回执。

```sh
node --test scripts/v4-goals.test.cjs scripts/v4-receipt.test.cjs scripts/v4-delivery.test.cjs scripts/v4-effects.test.cjs
node --test scripts/v4-goals-front.test.cjs scripts/v4-activity-front.test.cjs
```

延伸阅读 · [提前准备与失效](PREPARATION.md) · [候选比较](PREVIEW-COMPETITION.md) · [完整验收](SERVICE-ACCEPTANCE.md)
