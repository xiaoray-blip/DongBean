# 系统边界与跨系统调用

[目标图源文件](target-architecture.mmd) · [架构导览](ARCHITECTURE.md) · [源码与用例](CODE-MAP.md) · [全部连线](EDGE-MAP.md) · [如何验收](SERVICE-ACCEPTANCE.md)

用本页确定一段行为涉及哪些模块，再从节点表查函数、从连线表查触发条件。目标图有 15 个子系统和 4 个外部状态。图中的 212 个节点描述职责，实际代码可由同一个函数完成多项职责。

例如，追踪「用户修改了任务，旧的试算还会生效吗」时，先看 NEED 中的任务版本，再看 MAINTAIN 的失效处理、IMMEDIATE 的复用判断和 DECISION 的指令绑定。[缓存回归](../scripts/cycle-cache.test.cjs)和[指令回归](../scripts/v4-choices.test.cjs)分别检查这两个阶段。

## 按问题定位实现

| 分组 | 从这里开始 | 一个可核对的入口 | 节点数 |
| --- | --- | --- | ---: |
| HUMAN | [怎样进入小岛并选择任务](HAVEN.md) | U0 · [Haven.tsx](../src/platform/Haven.tsx) · `Haven` | 7 |
| PERCEPTION | [输入、前台状态和授权怎样组成事件](SERVICE-CYCLE.md) | R0 · [access.ts](../src/lib/service/access.ts) · `serviceAccess` | 8 |
| NEED | [何时新建目标、修订或结束本轮](TASK-LIFECYCLE.md) | N · [planner.ts](../src/lib/service/platform/planner.ts) · `plan` | 7 |
| EVAL | [原目标、已交付视图和用户反馈怎样关联](TASK-LIFECYCLE.md) | E1 · [evidence.ts](../src/lib/service/platform/evidence.ts) · `evaluate` | 13 |
| SCHEDULE | [首个结果、完整交付和空闲队列分别怎样计时](TIME-LOGIC.md) | T6 · [decision.ts](../src/lib/service/cycle/decision.ts) · `receipt` | 14 |
| FILTER | [授权、去重、样本分组和研究方向怎样筛选](AUTOMATIC-REVIEW.md) | B1 · [admission.ts](../src/lib/service/platform/admission.ts) · `qualifyStudy` | 12 |
| EVOLUTION | [哪些信号能发起研究，谁决定继续或停止](V4-RESEARCH.md) | P6 · [program.ts](../src/lib/service/cycle/lab/program.ts) · `start` | 12 |
| RESEARCH | [实验能调用哪些算法，用什么样例验证](RESEARCH-ENGINES.md) | RE0 · [program.ts](../src/lib/service/cycle/lab/program.ts) · `start` | 12 |
| VERIFY | [怎样独立复验、限制作用域、拒绝不合格候选](RESEARCH-RETURN.md) | Q5 · [runtime.ts](../src/lib/service/cycle/research/runtime.ts) · `check` | 9 |
| COMPETE | [候选怎样与现用方案比较，何时保留或回退](PREVIEW-COMPETITION.md) | X16 · [selection.ts](../src/lib/service/adaptive/selection.ts) · `utility` | 34 |
| EXPERIENCE | [怎样提前试算、准备资源和组合步骤](PREPARATION.md) | O4 · [ongoing.ts](../src/lib/service/ongoing/ongoing.ts) · `recentlyShown` | 17 |
| MAINTAIN | [换模型、改输入、撤权后哪些证据失效](PREPARATION.md) | V7 · [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `bind` | 7 |
| IMMEDIATE | [什么时候整段复用、局部补算或从头计算](V4-DECISION.md) | I2 · [cache.ts](../src/lib/service/cycle/cache.ts) · `matching` | 11 |
| DECISION | [质量要求、时间成本和用户意图怎样影响选择](V4-DECISION.md) | D2 · [decision.ts](../src/lib/service/cycle/decision.ts) · `decide` | 27 |
| EXECUTION | [指令怎样进入不同服务，并核对最终交付](SERVICE-CYCLE.md) | H1 · [execution.ts](../src/lib/service/execution.ts) · `verifyComparison` | 18 |

## 分组内的节点

每个编号沿用目标图命名。`TP0` 至 `TP4` 是五档调度优先级。`P0` 至 `P11` 属于研究流程。两组编号含义不同。

| 子系统 | 节点编号 | 场景 | 实验 |
| --- | --- | ---: | ---: |
| 人的个人计算世界 | U0、U1、U2、U3、U4、U5、U6 | 7 | 0 |
| 统一行为感知与信息获取 | R0、R1、R2、R3、R4、R5、R6、R7 | 8 | 0 |
| 需求引擎 | N、J、N1、N2、N3、N4、S | 7 | 0 |
| 服务效果评估引擎 | E、E1、K、F1、F2、F3、M、L、W、G1、G2、G3、T | 13 | 0 |
| 动态时间与计算资源调度系统 | T1、T2、T3、T4、T5、T6、T7、T8、T9、TP0、TP1、TP2、TP3、TP4 | 14 | 0 |
| 独立学习数据筛选系统 | B0、B1、BX1、B2、B3、B4、B5、B6、B7、BX2、B8、DATA | 12 | 0 |
| 自进化 Agent · 面向整个个人计算平台的自主研究与创新 | P0、P1、P2、P3、P4、P5、P6、P7、P8、P9、P10、P11 | 2 | 10 |
| 自主研究与能力创造引擎 | RE0、RE1、RE2、RE3、RE4、RE5、RE6、RE7、RE8、RE9、RE10、RE11 | 0 | 12 |
| 独立安全验证与能力准入系统 | Q1、Q2、Q3、Q4、Q5、Q6、Q7、Q8、LIB | 1 | 8 |
| 动态能力竞争与更新系统 | X1、X2、X3、X4、X5、X6、X7、X8、X9、X10、X11、X12、X13、X14、X15、XA、XB、XC、XD、XE、XF、X16、X17、X18、X19、X20、X21、X22、PREF、X23、X24、X25、X26、X27 | 34 | 0 |
| 持续体验优化与提前计算系统 | O、O1、O2、O3、O4、O5、O6、OA、OB、OC、OD、OE、O7、O8、O9、O10、READY | 17 | 0 |
| 安全、能力版本与预计算结果持续维护 | V1、V2、V3、V4、V5、V6、V7 | 7 | 0 |
| 即时服务系统 · 前台优先 | I、I1、I2、I3、I4、I5、I7、I8、I6、I9、I10 | 11 | 0 |
| 咚豆服务 Agent · 统一服务决策系统 | Z、D1、D2、D3、D4、D5、D6、D7、DA、DB、DC、DD、DE、DF、D8、D9、D10、D11、D12、D13、D14、D15、D16、D17、D18、D19、CMD | 27 | 0 |
| 服务执行与个人计算世界构建系统 | A1、A2、A3、A4、A5、B、BB1、BB2、BB3、C、C1、C2、C3、C4、H、H1、Y、H2 | 18 | 0 |

「场景」对应可在相应业务路径验证的行为，「实验」对应受控计算、回放或候选准入。两者均可使用模拟宿主。复现范围见[实现与证据边界](ALIGNMENT.md)。

## 四个外部状态

| 编号 | 目标图名称 | 例子 |
| --- | --- | --- |
| SYS | 当前系统能力与运行状态 | [library.ts](../src/lib/service/cycle/library.ts) · `serviceInventory` |
| TECH | 经过筛选的技术知识与研究成果 | [paired.ts](../src/lib/service/cycle/lab/paired.ts) · `compareChecks` |
| MEMORY | 统一记忆与个人偏好 | [memory.ts](../src/lib/service/cycle/memory.ts) · `serviceMemory` |
| MODEL | 模型与工具实际能力评估 | [latency.ts](../src/lib/service/adaptive/latency.ts) · `deferForTime` |

## 跨系统箭头索引

下表按起点分组列出 82 条跨组连线，另列外部状态间的 MODEL → SYS。「直连」可沿相邻处理步骤查看，「条件」依赖当前许可、事件、作用范围或预算，「隔离」在受控实验中核对。条件列沿用图中原文，空缺用「—」表示。每条链接指到对应断言所在的测试用例，具体限制见[逐条说明](EDGE-MAP.md)。

### HUMAN · 人的个人计算世界

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| U5 → R0 | PERCEPTION · 采集授权与隐私边界 | — | 直连 | [v4-material · L71](../scripts/v4-material.test.cjs#L71) |
| U6 → R0 | PERCEPTION · 采集授权与隐私边界 | — | 条件 | [v4-context · L40](../scripts/v4-context.test.cjs#L40) |

### PERCEPTION · 统一行为感知与信息获取

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| R7 → N | NEED · 需求引导、创造、发现与理解 | — | 条件 | [ongoing-back · L45](../scripts/ongoing-back.test.cjs#L45) |
| R7 → E | EVAL · 关联原始目标、方案版本、执行记录与实际成果 | 实际使用证据 | 条件 | [v4-context · L109](../scripts/v4-context.test.cjs#L109) |

### NEED · 需求引擎

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| N1 → V4 | MAINTAIN · 用户需求与目标变化 | 目标版本改变 | 直连 | [cycle-integration · L244](../scripts/cycle-integration.test.cjs#L244) |
| N3 → W | EVAL · 静默观察与等待 | — | 条件 | [cycle-integration · L153](../scripts/cycle-integration.test.cjs#L153) |
| N3 → V6 | MAINTAIN · 使相关验证与计算结果失效 | 立即取消相关指令 | 直连 | [cycle-integration · L266](../scripts/cycle-integration.test.cjs#L266) |
| S → E | EVAL · 关联原始目标、方案版本、执行记录与实际成果 | 建立本次目标与版本 | 直连 | [cycle-evidence · L30](../scripts/cycle-evidence.test.cjs#L30) |
| S → T1 | SCHEDULE · 任务复杂度与紧迫程度 | — | 直连 | [v4-time · L26](../scripts/v4-time.test.cjs#L26) |
| S → T2 | SCHEDULE · 用户当前状态与等待偏好 | — | 直连 | [cycle-integration · L366](../scripts/cycle-integration.test.cjs#L366) |
| S → B0 | FILTER · 待处理的学习信息 | 长期需求与使用经验 | 条件 | [v4-decision-feedback · L229](../scripts/v4-decision-feedback.test.cjs#L229) |
| S → O | EXPERIENCE · 持续体验优化 | 持续理解当前使用过程 | 条件 | [platform-coach · L25](../scripts/platform-coach.test.cjs#L25) |
| S → I | IMMEDIATE · 即时服务 | 立即响应 | 条件 | [v4-goals · L38](../scripts/v4-goals.test.cjs#L38) |

### EVAL · 服务效果评估引擎

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| E1 → B0 | FILTER · 待处理的学习信息 | 实际效果与效率证据 | 条件 | [cycle-return · L132](../scripts/cycle-return.test.cjs#L132) |
| E1 → X24 | COMPETE · 跟踪新版本实际服务效果 | 分版本实际效果 | 条件 | [cycle-integration · L306](../scripts/cycle-integration.test.cjs#L306) |
| L → S | NEED · 当前需求、目标版本与用户状态 | 目标有效且需要帮助 | 条件 | [cycle-evidence · L92](../scripts/cycle-evidence.test.cjs#L92) |
| G1 → B0 | FILTER · 待处理的学习信息 | — | 条件 | [v4-decision-feedback · L110](../scripts/v4-decision-feedback.test.cjs#L110) |
| G1 → X5 | COMPETE · 实际服务效果与用户偏好变化 | — | 条件 | [cycle-adaptive-review · L174](../scripts/cycle-adaptive-review.test.cjs#L174) |
| G1 → O | EXPERIENCE · 持续体验优化 | 实时体验反馈 | 条件 | [ongoing-back · L225](../scripts/ongoing-back.test.cjs#L225) |
| G2 → B0 | FILTER · 待处理的学习信息 | — | 条件 | [cycle-integration · L81](../scripts/cycle-integration.test.cjs#L81) |
| G3 → B0 | FILTER · 待处理的学习信息 | — | 条件 | [v4-research-initiative · L170](../scripts/v4-research-initiative.test.cjs#L170) |
| T → R0 | PERCEPTION · 采集授权与隐私边界 | 满足 | 条件 | [v4-memory · L89](../scripts/v4-memory.test.cjs#L89) |

### SCHEDULE · 动态时间与计算资源调度系统

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| T5 → D2 | DECISION · 动态确定决策深度 | — | 条件 | [cycle-timing · L130](../scripts/cycle-timing.test.cjs#L130) |
| T6 → D11 | DECISION · 继续优化的收益是否高于等待成本 | — | 条件 | [v4-design-time · L60](../scripts/v4-design-time.test.cjs#L60) |
| T7 → D16 | DECISION · 剩余时间内能否补足 | — | 直连 | [v4-decision · L210](../scripts/v4-decision.test.cjs#L210) |
| TP0 → V5 | MAINTAIN · 识别受影响的能力与方案 | — | 直连 | [cycle-integration · L108](../scripts/cycle-integration.test.cjs#L108) |
| TP1 → I | IMMEDIATE · 即时服务 | 优先保障前台资源 | 直连 | [cycle-scene-time · L92](../scripts/cycle-scene-time.test.cjs#L92) |
| TP2 → O | EXPERIENCE · 持续体验优化 | 优先解决当前困难 | 条件 | [v4-adaptive-links · L75](../scripts/v4-adaptive-links.test.cjs#L75) |
| TP3 → O5 | EXPERIENCE · 提前计算与资源准备 | 动态分配提前计算资源 | 条件 | [v4-resource-preparation · L43](../scripts/v4-resource-preparation.test.cjs#L43) |
| TP4 → P6 | EVOLUTION · 自主组织研究与实验 | 控制研究时间与资源 | 条件 | [cycle-program · L74](../scripts/cycle-program.test.cjs#L74) |
| TP4 → X6 | COMPETE · 识别受影响的需求与使用场景 | 后台复评与动态暂停 | 条件 | [v4-maintain · L78](../scripts/v4-maintain.test.cjs#L78) |

### FILTER · 独立学习数据筛选系统

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| DATA → P0 | EVOLUTION · 理解当前系统能力与局限 | — | 条件 | [v4-library · L138](../scripts/v4-library.test.cjs#L138) |
| DATA → RE1 | RESEARCH · 本地模型训练与微调系统 | 具有独立训练授权的合格样本 | 条件 | [v4-research-training · L50](../scripts/v4-research-training.test.cjs#L50) |

### EVOLUTION · 自进化 Agent · 面向整个个人计算平台的自主研究与创新

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| P6 → RE0 | RESEARCH · 根据研究目标动态调度已有引擎 | — | 条件 | [cycle-program · L33](../scripts/cycle-program.test.cjs#L33) |
| P9 → Q1 | VERIFY · 候选能力与进化成果 | — | 条件 | [v4-research-isolation · L200](../scripts/v4-research-isolation.test.cjs#L200) |

### OTHER · 外部状态与证据

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| SYS → P0 | EVOLUTION · 理解当前系统能力与局限 | — | 直连 | [v4-library · L138](../scripts/v4-library.test.cjs#L138) |
| TECH → P0 | EVOLUTION · 理解当前系统能力与局限 | — | 条件 | [v4-research-initiative · L229](../scripts/v4-research-initiative.test.cjs#L229) |
| MEMORY → D1 | DECISION · 确定本次服务评价标准 | — | 条件 | [v4-decision-feedback · L46](../scripts/v4-decision-feedback.test.cjs#L46) |
| MODEL → D2 | DECISION · 动态确定决策深度 | — | 条件 | [v4-model-evidence · L117](../scripts/v4-model-evidence.test.cjs#L117) |
| MODEL → X1 | COMPETE · 模型更换与模型能力提升 | 发现能力变化 | 条件 | [v4-model-evidence · L174](../scripts/v4-model-evidence.test.cjs#L174) |
| MODEL → SYS | OTHER · 当前系统能力与运行状态 | — | 条件 | [v4-model-evidence · L200](../scripts/v4-model-evidence.test.cjs#L200) |

### RESEARCH · 自主研究与能力创造引擎

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| RE11 → P7 | EVOLUTION · 分析实验结果与实际收益 | — | 直连 | [cycle-program · L33](../scripts/cycle-program.test.cjs#L33) |

### VERIFY · 独立安全验证与能力准入系统

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| Q7 → B0 | FILTER · 待处理的学习信息 | 失败证据 | 条件 | [v4-research · L134](../scripts/v4-research.test.cjs#L134) |
| Q8 → I1 | IMMEDIATE · 匹配当前需求与最新有效首选方案 | 新能力就绪且原目标仍有效 | 条件 | [v4-library · L65](../scripts/v4-library.test.cjs#L65) |
| LIB → X3 | COMPETE · 自进化创造的新能力与新策略 | 新增已验证能力 | 条件 | [v4-research-pressure · L98](../scripts/v4-research-pressure.test.cjs#L98) |
| LIB → X7 | COMPETE · 从用户原始目标重新构建候选方案 | 已有能力与使用条件 | 条件 | [cycle-return · L55](../scripts/cycle-return.test.cjs#L55) |
| LIB → SYS | OTHER · 当前系统能力与运行状态 | 已验证能力清单 | 条件 | [v4-library · L138](../scripts/v4-library.test.cjs#L138) |
| LIB → O | EXPERIENCE · 持续体验优化 | 已验证的新能力与策略 | 条件 | [v4-research-pressure · L256](../scripts/v4-research-pressure.test.cjs#L256) |
| LIB → I1 | IMMEDIATE · 匹配当前需求与最新有效首选方案 | 最新可用能力 | 条件 | [v4-library · L65](../scripts/v4-library.test.cjs#L65) |
| LIB → T4 | SCHEDULE · 已有能力与方案准备程度 | — | 条件 | [v4-library · L65](../scripts/v4-library.test.cjs#L65) |
| LIB → B | EXECUTION · 动态能力调度 | 调用指令绑定的有效能力版本 | 直连 | [v4-maintenance · L116](../scripts/v4-maintenance.test.cjs#L116) |

### COMPETE · 动态能力竞争与更新系统

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| X14 → B0 | FILTER · 待处理的学习信息 | 失败与能力差距 | 条件 | [v4-effects · L292](../scripts/v4-effects.test.cjs#L292) |
| X17 → B0 | FILTER · 待处理的学习信息 | 新的研究机会 | 条件 | [v4-effects · L346](../scripts/v4-effects.test.cjs#L346) |
| X22 → READY | EXPERIENCE · 已验证服务方案与预计算结果库 | 更新对应版本的预计算成果 | 条件 | [v4-adaptive · L317](../scripts/v4-adaptive.test.cjs#L317) |
| PREF → SYS | OTHER · 当前系统能力与运行状态 | 最新能力分工与效果 | 条件 | [v4-library · L138](../scripts/v4-library.test.cjs#L138) |
| PREF → O | EXPERIENCE · 持续体验优化 | 当前更优能力与方案 | 条件 | [v4-preference · L170](../scripts/v4-preference.test.cjs#L170) |
| PREF → I1 | IMMEDIATE · 匹配当前需求与最新有效首选方案 | 直接读取当前首选，不等待后台研究 | 条件 | [v4-preference · L65](../scripts/v4-preference.test.cjs#L65) |

### EXPERIENCE · 持续体验优化与提前计算系统

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| O9 → X6 | COMPETE · 识别受影响的需求与使用场景 | 发现可比较的新方案 | 条件 | [cycle-preview-competition · L110](../scripts/cycle-preview-competition.test.cjs#L110) |
| READY → I1 | IMMEDIATE · 匹配当前需求与最新有效首选方案 | 已验证预计算成果 | 条件 | [cycle-preview-competition · L75](../scripts/cycle-preview-competition.test.cjs#L75) |
| READY → T4 | SCHEDULE · 已有能力与方案准备程度 | — | 条件 | [v4-time · L84](../scripts/v4-time.test.cjs#L84) |

### MAINTAIN · 安全、能力版本与预计算结果持续维护

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| V6 → LIB | VERIFY · 已验证动态能力库 | 撤销失效能力 | 直连 | [v4-research-pressure · L272](../scripts/v4-research-pressure.test.cjs#L272) |
| V6 → READY | EXPERIENCE · 已验证服务方案与预计算结果库 | 撤销过期成果 | 直连 | [cycle-cache · L229](../scripts/cycle-cache.test.cjs#L229) |
| V6 → PREF | COMPETE · 动态首选方案与能力版本索引 | 移除失效首选版本 | 直连 | [v4-preference · L117](../scripts/v4-preference.test.cjs#L117) |
| V6 → C | EXECUTION · 在有效授权与安全边界内执行 | 立即阻止失效指令 | 直连 | [v4-maintenance · L116](../scripts/v4-maintenance.test.cjs#L116) |
| V7 → Q1 | VERIFY · 候选能力与进化成果 | 能力重新验证 | 条件 | [v4-workflow-preparation · L230](../scripts/v4-workflow-preparation.test.cjs#L230) |
| V7 → O7 | EXPERIENCE · 服务方案组合与效果预估 | 服务方案重新验证 | 条件 | [v4-adaptive · L346](../scripts/v4-adaptive.test.cjs#L346) |

### IMMEDIATE · 即时服务系统 · 前台优先

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| I8 → D10 | DECISION · 识别质量差距与缺失能力 | 无其他可用方案 | 条件 | [cycle-choice · L92](../scripts/cycle-choice.test.cjs#L92) |
| I6 → V7 | MAINTAIN · 仅重新计算与验证受影响部分 | 条件变化 | 条件 | [v4-binding · L60](../scripts/v4-binding.test.cjs#L60) |
| I9 → Z | DECISION · 动态汇集当前已就绪的合格候选方案 | — | 直连 | [v4-choices · L28](../scripts/v4-choices.test.cjs#L28) |

### DECISION · 咚豆服务 Agent · 统一服务决策系统

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| D10 → B0 | FILTER · 待处理的学习信息 | 待研究的能力缺口 | 条件 | [v4-decision-feedback · L158](../scripts/v4-decision-feedback.test.cjs#L158) |
| D15 → I7 | IMMEDIATE · 新增部分与组合方案安全及质量验证 | 产生新增或变化方案 | 条件 | [v4-decision · L82](../scripts/v4-decision.test.cjs#L82) |
| D19 → W | EVAL · 静默观察与等待 | — | 条件 | [cycle-decision · L109](../scripts/cycle-decision.test.cjs#L109) |
| CMD → A1 | EXECUTION · 陪伴与交互执行 | — | 条件 | [v4-question · L52](../scripts/v4-question.test.cjs#L52) |
| CMD → A2 | EXECUTION · 资源发现与准备 | — | 条件 | [v4-source-time · L157](../scripts/v4-source-time.test.cjs#L157) |
| CMD → A3 | EXECUTION · 个人环境与工作模块生成 | — | 条件 | [platform-back · L32](../scripts/platform-back.test.cjs#L32) |
| CMD → A4 | EXECUTION · 任务协作与自动化执行 | — | 条件 | [platform-opt-back · L70](../scripts/platform-opt-back.test.cjs#L70) |
| CMD → A5 | EXECUTION · 新能力探索与创造 | — | 条件 | [v4-delivery · L403](../scripts/v4-delivery.test.cjs#L403) |
| CMD → W | EVAL · 静默观察与等待 | 无需主动介入 | 条件 | [v4-source-time · L84](../scripts/v4-source-time.test.cjs#L84) |

### EXECUTION · 服务执行与个人计算世界构建系统

| 方向 | 到达的职责 | 图中条件 | 范围 | 关联测试 |
| --- | --- | --- | --- | --- |
| BB3 → Q1 | VERIFY · 候选能力与进化成果 | — | 条件 | [v4-workflow-preparation · L285](../scripts/v4-workflow-preparation.test.cjs#L285) |
| H → E | EVAL · 关联原始目标、方案版本、执行记录与实际成果 | 执行记录、方案版本、耗时与实际结果 | 直连 | [v4-context · L109](../scripts/v4-context.test.cjs#L109) |
| Y → U4 | HUMAN · 自然交互与实际使用 | 继续自然使用 | 条件 | [v4-activity · L48](../scripts/v4-activity.test.cjs#L48) |
| H2 → I | IMMEDIATE · 即时服务 | 目标有效且仍有时间 | 条件 | [v4-delivery · L169](../scripts/v4-delivery.test.cjs#L169) |
| H2 → D19 | DECISION · 暂停执行并说明缺口 | 无法继续 | 条件 | [v4-latency · L76](../scripts/v4-latency.test.cjs#L76) |
