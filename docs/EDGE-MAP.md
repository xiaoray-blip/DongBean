# 设计图的 336 条有向连线

[目标图](target-architecture.mmd) · [节点对照](CODE-MAP.md) · [跨系统审查](ARCHITECTURE-AUDIT.md) · [运行时序](TIME-LOGIC.md) · [验收范围](SERVICE-ACCEPTANCE.md)

从目标图选一条箭头，按起点和终点编号查表。并列分支已拆开，线型和条件沿用原图，`—` 表示图上没有写条件。第四列给出两个节点在代码中的定位符号。要看执行顺序，请打开节点表里的源文件，再对照末列链接中的测试断言。

箭头表示设计中的处理方向。两端可能由同一函数处理，也可能分别属于前台、桌面宿主和研究程序。末列标记说明这条关系能核对到哪一步，实线和虚线本身不表示验证强度。

| 标记 | 条数 | 读法 |
| --- | ---: | --- |
| 直连 | 84 | 可以在同一处理过程或相邻调用中检查这一步。 |
| 条件 | 231 | 受授权、任务、版本、输入、时限或用户选择等条件限制。有些用例只检查其中一个环节。 |
| 隔离 | 21 | 结论限于内置样例、受控试验或独立回放。实际使用前仍须复核。 |
| 分立 | 0 | 预留给只有两端实现、缺少可核对关系的情况。 |

**容易混淆的路径**

- **DATA → RE1** 涉及两套训练入口。[桌面控制器](../electron/trainingLifecycle.cjs)在独立授权下调用[题组筛选器](../src/lib/service/cycle/research/filter.ts)，取得学习组和验收组的下标。[控制器用例](../scripts/v4-research-training.test.cjs#L50)替换了训练器。[工作模块实验](../src/lib/service/cycle/lab/engines.ts)中的 RE1 分支另需当次确认，`experiment` 在该分支仅处理内置分类样例。桌面题组不会沿这条箭头送进该函数。
- **Q4 → Q5 → Q6** 横跨研究准入和实际使用。[研究控制器](../src/lib/service/cycle/lab/program.ts)核对独立回放、适用范围和耗时。[运行端](../src/lib/service/cycle/research/runtime.ts)在计价失配时通过 `check` 撤下 RE2。这个回退只影响对应方法，其他已核验能力仍可用。
- **C → C3 → H** 涵盖不同的外部服务。节点表以[工作资源发现](../electron/workDiscovery.cjs)为入口，本页两条连线引用的用例则检查[模型通道](../electron/modelBridge.cjs)的授权与响应处理，均使用受控传输。

**在仓库根目录核对**

```sh
node scripts/verify-evidence.cjs --index
node --test scripts/cycle-trace.test.cjs
```

[索引脚本](../scripts/verify-evidence.cjs)检查 212 个节点和 336 条连线的格式、代码符号及用例定位。[静态测试](../scripts/cycle-trace.test.cjs)还会检查并列分支、条件和引用的唯一性。多条连线可以共用同一用例，这两条命令都不会执行表内的行为测试。

安装项目依赖后，`npm run verify:evidence` 会先构建桌面代码，再逐个运行节点表和连线表引用的测试文件，核对用例是否实际通过。测试替身和合成样例的结果仅适用于表内注明的场景。

## HUMAN　人的个人计算世界

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| U0 → U1 | 实线 | — | `Haven` → `homeOffer` | **条件**　首次进入且没有手动安排时，首页可给一次探索建议。拒绝后再次请求不应再出现该邀请。 [service-agent · L155](../scripts/service-agent.test.cjs#L155) · `首次一个探索邀请，拒绝后不再重复，手动布置优先` |
| U0 → U2 | 实线 | — | `Haven` → `BeanHelp` | **条件**　小岛上的帮助入口接收目标。用例从请求层核对问答未结束时仍能探测目标和规划，未模拟入口点击。 [v4-entry-routing · L56](../scripts/v4-entry-routing.test.cjs#L56) · `挂起问答期间，目标探测与规划、偏好读取、真实版本的结果回执均能完成` |
| U0 → U3 | 实线 | — | `Haven` → `Library` | **条件**　用户可以手动选用已保留的工具。用例验证拒绝首页建议不会隐藏手动选择，未遍历整个模块库。 [v4-memory · L291](../scripts/v4-memory.test.cjs#L291) · `an actual home decline leaves manual picks visible and applies only an explicitly retained tool` |
| U1 → U4 | 实线 | — | `homeOffer` → `Workspace` | **条件**　接受探索建议并非开始工作的前提。用例检查拒绝建议后，首页仍按明确选择提供工具。 [v4-memory · L291](../scripts/v4-memory.test.cjs#L291) · `an actual home decline leaves manual picks visible and applies only an explicitly retained tool` |
| U2 → U4 | 实线 | — | `BeanHelp` → `Workspace` | **条件**　进入工作模块后按目标填写不同材料，核对两项交付和修改。用例从编辑界面开始，不覆盖帮助入口到编辑器的整段导航。 [v4-goals-front · L54](../scripts/v4-goals-front.test.cjs#L54) · `Studio 实际输入、两项交付、独立材料、修订与未覆盖请求` |
| U3 → U4 | 实线 | — | `Library` → `Workspace` | **条件**　从保留的模块恢复设计和字段，执行前需重新提供材料。保存与重新加载的断言排除上次输入原文。 [platform-back · L127](../scripts/platform-back.test.cjs#L127) · `Independent revisions, interrupted edits, undo, save and reload never retain raw inputs` |
| U4 → U5 | 实线 | — | `Workspace` → `accept` | **直连**　编辑器接收实际返回的视图状态，分别展示设置修订和计算核验版本。撤权后隐藏原来的版本信息。 [v4-activity-front · L45](../scripts/v4-activity-front.test.cjs#L45) · `U4 / U5 / S / E 双语回执和真实表格视图同步，撤权后不再展示版本` |
| U4 → U6 | 实线 | — | `Workspace` → `application` | **条件**　操作涉及目录时以主机签发的选择为准。同名目录或重新选择同一目录，都要核对当次引用是否仍有效。 [v4-activity · L178](../scripts/v4-activity.test.cjs#L178) · `U6 / R2 / R6 / S 同名目录、复选、顺序、重开、关闭、失效按真实主机授权隔离` |
| U5 → R0 | 实线 | — | `accept` → `serviceAccess` | **直连**　每次处理用户操作都沿用本次请求的隐私限制。命中敏感内容时，只完成用户明确要求的本机计算。 [v4-material · L71](../scripts/v4-material.test.cjs#L71) · `材料命中敏感规则后只做显式本地计算，预计算、试算、学习与反馈均静止` |
| U6 → R0 | 实线 | — | `application` → `serviceAccess` | **条件**　主机操作期间保留前台占用。档案切换使原请求失效，即使操作稍后完成也不能归入新档案。 [v4-context · L40](../scripts/v4-context.test.cjs#L40) · `U6 / R0–R7 真实宿主操作持有前台占用，只关联获准的类别，切换档案不接收迟到结果` |

## PERCEPTION　统一行为感知与信息获取

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| R0 → R1 | 实线 | — | `serviceAccess` → `intake` | **条件**　先检查是否允许接收，再读取草稿、选段和文件。语音转写只改变草稿，发送后才解析意图。 [cycle-intake · L15](../scripts/cycle-intake.test.cjs#L15) · `R0 → R1 → R5 语音仅追加草稿，显式发送时文本、附上选段、文件按通道归一` |
| R0 → R2 | 实线 | — | `serviceAccess` → `application` | **条件**　按当前授权接收应用结果。空转写、用户取消和撤权后才返回的答复都不足以确认交付。 [v4-activity · L256](../scripts/v4-activity.test.cjs#L256) · `N3 / W 空白转写、取消本机对话及授权关闭后的迟到结果没有交付证据` |
| R0 → R3 | 实线 | — | `serviceAccess` → `receive` | **条件**　受限事件不进入活动表。提交者也不能通过附加自报的完成状态绕过主机核验。 [v4-context · L136](../scripts/v4-context.test.cjs#L136) · `R0 / V2 受限、敏感和过期请求不留下会话记录，不能在请求上伪造审查状态` |
| R0 → R4 | 实线 | — | `serviceAccess` → `DeviceLoad` | **条件**　可用的主机状态限于本次有效操作。关联用例核对前台占用与档案切换，未测量设备负载采样精度。 [v4-context · L40](../scripts/v4-context.test.cjs#L40) · `U6 / R0–R7 真实宿主操作持有前台占用，只关联获准的类别，切换档案不接收迟到结果` |
| R1 → R5 | 实线 | — | `intake` → `eventOf` | **直连**　发送时按输入通道区分文字、选段与附件。归一结果只保留处理所需信息，测试检查其中没有原文件名。 [cycle-intake · L15](../scripts/cycle-intake.test.cjs#L15) · `R0 → R1 → R5 语音仅追加草稿，显式发送时文本、附上选段、文件按通道归一` |
| R2 → R5 | 实线 | — | `application` → `eventOf` | **直连**　原生操作由主机确认类别后登记。前端自行构造的同名应用事件不会取得同等权限。 [v4-context · L40](../scripts/v4-context.test.cjs#L40) · `U6 / R0–R7 真实宿主操作持有前台占用，只关联获准的类别，切换档案不接收迟到结果` |
| R3 → R5 | 实线 | — | `receive` → `eventOf` | **直连**　用任务标识把正式交付、后续操作和反馈归在一起。没有可对应结果时，完成情况保持未知。 [v4-context · L72](../scripts/v4-context.test.cjs#L72) · `S / E / K / W / T 按任务关联正式交付、使用与反馈，停止后不再自动介入` |
| R4 → R5 | 实线 | — | `DeviceLoad` → `eventOf` | **条件**　前台占用状态决定当前操作能否继续登记。这里验证的是主机状态的作用，未断言事件载荷含原始设备计数。 [v4-context · L40](../scripts/v4-context.test.cjs#L40) · `U6 / R0–R7 真实宿主操作持有前台占用，只关联获准的类别，切换档案不接收迟到结果` |
| R5 → R6 | 实线 | — | `eventOf` → `Activities` | **直连**　活动表按目标、当次选择与时序关联目录操作。重新选择、关闭和授权过期分别改变后续操作的归属。 [v4-activity · L178](../scripts/v4-activity.test.cjs#L178) · `U6 / R2 / R6 / S 同名目录、复选、顺序、重开、关闭、失效按真实主机授权隔离` |
| R6 → R7 | 实线 | — | `Activities` → `module` | **直连**　延续同一目标时仍分开保存设置修订和核验结果。修改显示方式或撤回设置都不新增一次成功计算。 [v4-activity · L48](../scripts/v4-activity.test.cjs#L48) · `U5 / S / E 阅读与对照的真实设置回执维持同一目标，修改和回退不会充当新核验` |
| R7 → N | 实线 | — | `module` → `plan` | **条件**　只有可核验的任务事实才能影响获准的后续帮助。旧会话或自行拼出的授权信息不能启动这种处理。 [ongoing-back · L45](../scripts/ongoing-back.test.cjs#L45) · `The opt-in service uses verified task facts, never renderer-supplied authority` |
| R7 → E | 虚线 | 实际使用证据 | `module` → `evaluate` | **条件**　关联原目标与执行版本后，再区分调整、确认和离开。仅发生一次修改不足以判定用户已满意。 [v4-context · L109](../scripts/v4-context.test.cjs#L109) · `U3 / N1 / N2 / M / L 工作模块原目标与执行版本相互关联，真正的确认才变更满意状态` |

## NEED　需求引擎

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| N → J | 实线 | — | `plan` → `moduleControl` | **直连**　规划前先辨认完整的控制语句。含糊的停止请求需要澄清，问题、否定句和局部修改仍交给正常理解流程。 [v4-entry-routing · L139](../scripts/v4-entry-routing.test.cjs#L139) · `暂停、拒绝和结束仅匹配完整命令，不误认疑问、否定、指定步骤修改或复合操作` |
| J → N1 | 实线 | 产生或修改需求 | `moduleControl` → `switchTo` | **条件**　用户改写目标时创建新的目标版本。采纳一个附加步骤时保留原目标，撤销按历史状态恢复。 [cycle-evidence · L65](../scripts/cycle-evidence.test.cjs#L65) · `新增建议步骤保留最初目标，修改目标另立版本，撤销仅恢复历史目标` |
| J → N2 | 实线 | 需求未改变 | `moduleControl` → `switchTo` | **条件**　明确选择通过核验的步骤组合后，原任务目标不变。撤销恢复原流程，并抑制刚撤掉的建议。 [cycle-integration · L306](../scripts/cycle-integration.test.cjs#L306) · `P4 只提出已验证的组合，采纳保留初始目标，撤销恢复并抑制重复邀请` |
| J → N3 | 实线 | 取消或拒绝 | `moduleControl` → `isServiceControl` | **条件**　暂停或结束要走原有确认控件。控制请求不提交为问答，也不能覆盖草稿或继续使用已经过期的意图。 [v4-entry-front · L53](../scripts/v4-entry-front.test.cjs#L53) · `工作模块里的暂停与结束通过原按钮确认，不转发给问答、覆盖草稿或复用失效意图` |
| J → N4 | 实线 | 尚未形成需求 | `moduleControl` → `homeOffer` | **条件**　没有明确需求时先判断能否提供引导。条件不足保持安静，已准备好的建议也要等用户主动请求。 [platform-coach · L13](../scripts/platform-coach.test.cjs#L13) · `discovery stays silent when unavailable; prepared suggestions require an explicit request` |
| N1 → S | 实线 | — | `switchTo` → `bindGoal` | **直连**　把每项预期交付绑定到相应输出。同一材料需要计数和数值汇总时，保留两个独立的验收目标。 [v4-goals · L23](../scripts/v4-goals.test.cjs#L23) · `一个输入的字数和独立数值目标都进入 D、CMD 与 E1` |
| N1 → V4 | 虚线 | 目标版本改变 | `switchTo` → `switchTo` | **直连**　设计变更或任务重开后重新分配版本。复用任务编号不能让旧请求运行或保存新设计。 [cycle-integration · L244](../scripts/cycle-integration.test.cjs#L244) · `离开、过期、淘汰或重置后复用任务编号，旧版本不能运行新设计` |
| N2 → S | 实线 | — | `switchTo` → `bindGoal` | **直连**　改动步骤时保留原目标与当前设计的对应关系。旧回执不能用来评价已修订的方案。 [cycle-evidence · L65](../scripts/cycle-evidence.test.cjs#L65) · `新增建议步骤保留最初目标，修改目标另立版本，撤销仅恢复历史目标` |
| N3 → W | 实线 | — | `isServiceControl` → `quiet` | **条件**　当前任务暂停后停止主动提示。同类的另一个任务仍可读取自己的建议和缓存。 [cycle-integration · L153](../scripts/cycle-integration.test.cjs#L153) · `临时暂停仅限当前任务，同类模块继续使用自己的缓存和建议` |
| N3 → V6 | 虚线 | 立即取消相关指令 | `isServiceControl` → `withdrawSignal` | **直连**　取消优先中止关联的待处理请求。任务撤销后，迟到的回复无法重新取得原执行资格。 [cycle-integration · L266](../scripts/cycle-integration.test.cjs#L266) · `P0 中止挂起请求，迟到回执不能恢复已撤销的任务` |
| N4 → S | 实线 | — | `homeOffer` → `bindGoal` | **条件**　一旦用户明确提出目标，就按已识别的任务类型登记。规划事件只表明已观察到请求，不代表完成了任务。 [v4-activity · L31](../scripts/v4-activity.test.cjs#L31) · `U2 / N / S 明确规划记录已验证的任务类型，不把用户已表达的目标归为探索` |
| S → E | 虚线 | 建立本次目标与版本 | `bindGoal` → `evaluate` | **直连**　将任务标识、目标版本、执行结果和评价关联。回执只可确认一次，记录中不包含原始输入材料。 [cycle-evidence · L30](../scripts/cycle-evidence.test.cjs#L30) · `目标、方案与用户评价独立关联，回执只能确认一次且不包含材料` |
| S → T1 | 实线 | — | `bindGoal` → `workload` | **直连**　根据实际输入量和核验过的保留规则估算任务工作量。材料中看似指令的文字不能自行缩短预算。 [v4-time · L26](../scripts/v4-time.test.cjs#L26) · `T1–T5 不扫描正文指令，按实际工作量和已核验的明确保留规则动态收紧原预算` |
| S → T2 | 实线 | — | `bindGoal` → `goalPace` | **直连**　图形修改和撤销沿用目标里的等待偏好。只有明确要求拆分时，才给流式交付安排相应步骤。 [cycle-integration · L366](../scripts/cycle-integration.test.cjs#L366) · `图形修订与撤销保留原目标的等待偏好，流式通道只接受显式拆分` |
| S → B0 | 虚线 | 长期需求与使用经验 | `bindGoal` → `qualifyStudy` | **条件**　长期研究只接受已授权且可核对的纠错证据。日期、上下文或方案版本不符时不收录，同一证明不重复使用。 [v4-decision-feedback · L229](../scripts/v4-decision-feedback.test.cjs#L229) · `D10 已验证回执、方案版本、同日、上下文身份缺一不可，每个证明仅限一次` |
| S → O | 虚线 | 持续理解当前使用过程 | `bindGoal` → `createServiceAgent` | **条件**　当前阶段和参与程度决定是否给提示。准备建议不意味着可以替用户执行或保存模块。 [platform-coach · L25](../scripts/platform-coach.test.cjs#L25) · `help progresses with need and participation, never executes or saves a module` |
| S → I | 实线 | 立即响应 | `bindGoal` → `bindExecution` | **条件**　执行前按材料编号绑定输入和处理顺序。分别处理多个材料时，每项交付都应能追溯到自己的输入。 [v4-goals · L38](../scripts/v4-goals.test.cjs#L38) · `明确的材料序号和分别处理建立不同输入，保留各自操作和提交依据` |

## EVAL　服务效果评估引擎

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| E → E1 | 实线 | — | `evaluate` → `evaluate` | **直连**　按当前设计列出的目标逐项对照已交付视图。编辑器用例检查两项独立输出，不能据此推断所有请求都能生成方案。 [v4-goals-front · L54](../scripts/v4-goals-front.test.cjs#L54) · `Studio 实际输入、两项交付、独立材料、修订与未覆盖请求` |
| E1 → K | 实线 | — | `evaluate` → `answer` | **条件**　只有同一任务当前版本最近核验的结果可以接收确认。仅关闭提示或完成一次运行，满足状态仍然未知。 [cycle-integration · L32](../scripts/cycle-integration.test.cjs#L32) · `前台只确认本任务本版本最近一次核验的结果，隐藏建议不表示需求满足` |
| E1 → F1 | 实线 | — | `evaluate` → `EffortWindow` | **条件**　比较需要相同授权、任务窗口、版本和有效样本。任一条件改变，都不能把旧比较补交给新结果。 [v4-research-initiative · L124](../scripts/v4-research-initiative.test.cjs#L124) · `F1 授权改变、样本变化、切换窗口、离开、重置、暂停、更版、过期均不能补投旧体验比较` |
| E1 → F2 | 实线 | — | `evaluate` → `evaluate` | **直连**　计算覆盖范围时只数实际交出的视图。部分交付不能形成完整成功记录，技术失败与主动纠正分别处理。 [cycle-evidence · L123](../scripts/cycle-evidence.test.cjs#L123) · `部分交付只统计实际释放的视图，首次技术失败与用户主动纠正分开计数` |
| E1 → F3 | 实线 | — | `evaluate` → `evaluate` | **条件**　重试成功后追溯之前是完全失败还是只交付了一部分。两种情况可以指向不同问题，都不能代用户作评价。 [v4-research-initiative · L153](../scripts/v4-research-initiative.test.cjs#L153) · `F3 → G3 → P1 部分交付后重试和未交付后重试分开归因，不能代替用户报告` |
| E1 → B0 | 虚线 | 实际效果与效率证据 | `evaluate` → `qualifyStudy` | **条件**　分开检查首项结果耗时、任务总耗时及各自是否准时。缺失或自相矛盾的时间信息不能进入研究。 [cycle-return · L132](../scripts/cycle-return.test.cjs#L132) · `E1 → B0 阶段首响与总耗时分别影响研究，拒绝不完整或矛盾的时序证据` |
| E1 → X24 | 虚线 | 分版本实际效果 | `evaluate` → `rate` | **条件**　同一采纳版本两次独立运行都被明确标为未解决后，才建议复核旧版。测试验证工作流反馈，不代替其他方案的评分检查。 [cycle-integration · L306](../scripts/cycle-integration.test.cjs#L306) · `P4 只提出已验证的组合，采纳保留初始目标，撤销恢复并抑制重复邀请` |
| K → M | 实线 | 已经满足 | `answer` → `PlatformService` | **条件**　明确确认作用于对应的已核验执行。该状态可随任务继续使用，保存为可重开的模块还需用户另行选择。 [v4-context · L109](../scripts/v4-context.test.cjs#L109) · `U3 / N1 / N2 / M / L 工作模块原目标与执行版本相互关联，真正的确认才变更满意状态` |
| K → L | 实线 | 尚未满足 | `answer` → `correcting` | **条件**　用户指出问题后，下一轮重新核对修订结果。已有一次满意评价不能覆盖之后提出的纠正。 [cycle-evidence · L92](../scripts/cycle-evidence.test.cjs#L92) · `已解决后同方案保持静默，主动纠正后重新核对，未回答的新一轮保持未知` |
| K → W | 实线 | 证据不足 | `answer` → `quiet` | **条件**　交付后尚未回答时保留未知状态。用例区分同方案已解决后的安静状态与新一轮等待评价。 [cycle-evidence · L92](../scripts/cycle-evidence.test.cjs#L92) · `已解决后同方案保持静默，主动纠正后重新核对，未回答的新一轮保持未知` |
| F1 → G1 | 实线 | — | `EffortWindow` → `preferences` | **条件**　体验比较与资源分类偏好分开处理。所引用例只验证撤销资源反馈会恢复先前选择，不证明体验比较已持久化。 [v4-activity · L136](../scripts/v4-activity.test.cjs#L136) · `A2 / E 资源保留后拒绝再撤销，恢复真实的原偏好且不推断任务满意` |
| F2 → G2 | 实线 | — | `evaluate` → `record` | **条件**　有效授权下按本次执行事实记录故障。只交付部分内容时不写成功凭据，下一次使用仍要重新检查许可。 [cycle-delivery · L149](../scripts/cycle-delivery.test.cjs#L149) · `平台只保存故障证据，部分交付没有成功凭据，下一轮重新征得允许` |
| F3 → G3 | 实线 | — | `evaluate` → `bindObservation` | **条件**　把前一次失败类型与当前恢复结果绑定后再归因。成功重试本身不会产生用户主动提交的纠错证据。 [v4-research-initiative · L153](../scripts/v4-research-initiative.test.cjs#L153) · `F3 → G3 → P1 部分交付后重试和未交付后重试分开归因，不能代替用户报告` |
| M → W | 实线 | — | `PlatformService` → `quiet` | **条件**　已完成的交付保留在对应任务下。收到停止信号后，不再因这条记录主动提供下一次帮助。 [v4-context · L72](../scripts/v4-context.test.cjs#L72) · `S / E / K / W / T 按任务关联正式交付、使用与反馈，停止后不再自动介入` |
| L → W | 实线 | 暂不需要 | `correcting` → `quiet` | **条件**　用户可以暂时隐藏帮助，之后再恢复。是否愿意接受提示单独记录，不用来评定任务成果。 [ongoing-back · L225](../scripts/ongoing-back.test.cjs#L225) · `Old grants do not store assistance, suppression is reversible and independent of task quality` |
| L → S | 实线 | 目标有效且需要帮助 | `correcting` → `bindGoal` | **条件**　仍需修改时沿用有效目标，按修订后的方案重新运行。新结果需要独立确认，不继承旧版的满意状态。 [cycle-evidence · L92](../scripts/cycle-evidence.test.cjs#L92) · `已解决后同方案保持静默，主动纠正后重新核对，未回答的新一轮保持未知` |
| W → T | 实线 | 发生有效事件 | `quiet` → `evaluate` | **条件**　采纳建议后需等匹配的下一次核验结果和独立完成信号。只有点击采纳时不能认定发生了有效改善。 [ongoing-back · L249](../scripts/ongoing-back.test.cjs#L249) · `A suggestion requires the matching next verified result and a separate completed outcome` |
| G1 → B0 | 虚线 | — | `preferences` → `qualifyStudy` | **条件**　按主操作区分逐日反馈，不能把同领域、同端口的其他操作混入。用例验证统计归属，进入研究还需授权。 [v4-decision-feedback · L110](../scripts/v4-decision-feedback.test.cjs#L110) · `D1 实际按日反馈按主能力隔离，相同领域、用途与端口不能套用另一个操作的历史` |
| G1 → X5 | 虚线 | — | `preferences` → `verifiedOutcome` | **条件**　原有方案收到新的有效好评后，终审重新比较两者差距。此前连续领先的候选也可能因此无法取代原方案。 [cycle-adaptive-review · L174](../scripts/cycle-adaptive-review.test.cjs#L174) · `X17、X21 连胜后新增好评足以抵消小幅优势时，最终复核保留原方案` |
| G1 → O | 虚线 | 实时体验反馈 | `preferences` → `createServiceAgent` | **条件**　用户对帮助的接受意愿可以影响后续提示频率。关闭再恢复提示不会把原来的负面意愿解释成执行失败。 [ongoing-back · L225](../scripts/ongoing-back.test.cjs#L225) · `Old grants do not store assistance, suppression is reversible and independent of task quality` |
| G2 → B0 | 虚线 | — | `record` → `qualifyStudy` | **条件**　只有单独授权后取得的有效快照才参与实验。撤权时停止使用该策略，测试检查研究输入没有携带材料原文。 [cycle-integration · L81](../scripts/cycle-integration.test.cjs#L81) · `研究只接受独立授权后的合格快照，撤权后清空策略且不发送原文` |
| G3 → B0 | 虚线 | — | `bindObservation` → `qualifyStudy` | **条件**　同版本的主动纠正或费力评价只能用一次。跳过问题或撤回授权都不能补记为技术失败。 [v4-research-initiative · L170](../scripts/v4-research-initiative.test.cjs#L170) · `G3 用户纠正和费事评价仅进一次同版已获准研究，跳过或撤权不给技术故障投票` |
| T → W | 实线 | 未满足 | `evaluate` → `quiet` | **条件**　暂停期间失效的执行回执，即使在恢复后到达也不能发布旧建议或启动后台工作。 [cycle-integration · L170](../scripts/cycle-integration.test.cjs#L170) · `同领域暂停再恢复后，迟到的运行回执不能重新发布旧建议或排入后台任务` |
| T → R0 | 实线 | 满足 | `evaluate` → `serviceAccess` | **条件**　新事件满足介入条件后重新检查档案与权限。中途受限的请求不能因条件后来放宽而恢复原访问能力。 [v4-memory · L89](../scripts/v4-memory.test.cjs#L89) · `late replies, mid-request blocks and changed profiles never regain access` |

## SCHEDULE　动态时间与计算资源调度系统

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| T1 → T5 | 实线 | — | `workload` → `budgetFor` | **直连**　按本次任务的实际处理量计算可用时限。只有核验过的规则能影响复用，材料内的文字无权指定就绪状态。 [v4-time · L26](../scripts/v4-time.test.cjs#L26) · `T1–T5 不扫描正文指令，按实际工作量和已核验的明确保留规则动态收紧原预算` |
| T2 → T5 | 实线 | — | `goalPace` → `budgetFor` | **条件**　显式要求尽快交付或主动纠正时调整等待上限。只在待处理正文中出现相同词句时保持原预算。 [v4-time · L49](../scripts/v4-time.test.cjs#L49) · `T2 显式请求紧迫度和真实纠正意图改变等待上限，不把材料内容当作节奏指令` |
| T3 → T5 | 实线 | — | `DeviceLoad` → `budgetFor` | **直连**　依据主机提供的设备压力同步收紧首次和完整交付期限。即使时间更短，结果仍须核验并等待用户确认。 [cycle-timing · L161](../scripts/cycle-timing.test.cjs#L161) · `可信工厂压缩首次和完成预算，运行偏好只影响可选建议，仍核验原结果并等待确认` |
| T4 → T5 | 实线 | — | `matching` → `budgetFor` | **条件**　迟到的就绪状态只可收紧剩余时间。计算已用时间仍从本次原始起点开始，不能重新计时。 [v4-time · L84](../scripts/v4-time.test.cjs#L84) · `T4 迟到的就绪信号不能重置已经流逝的首次或完整时限` |
| T5 → T6 | 实线 | — | `budgetFor` → `receipt` | **直连**　首项交付预算包含先前准备与重试开销。记录第一次结果后不再为它补发一段可用时间。 [cycle-scheduler · L48](../scripts/cycle-scheduler.test.cjs#L48) · `both deadlines include prior work and retries, never refilling after first delivery` |
| T5 → T7 | 实线 | — | `budgetFor` → `ExecutionWindow` | **直连**　完整执行共用最初计算的完成期限。首项已交付时，剩余步骤仍要扣除本轮已用时间。 [cycle-scheduler · L48](../scripts/cycle-scheduler.test.cjs#L48) · `both deadlines include prior work and retries, never refilling after first delivery` |
| T5 → T8 | 实线 | — | `budgetFor` → `ServiceScheduler` | **条件**　排队或运行中的后台工作受可用时间约束。缩短时限时清理对应任务，旧回调不能取消新提交的同名任务。 [v4-background-time · L60](../scripts/v4-background-time.test.cjs#L60) · `T9 动态收紧后台运行时间，老回调不能取消同名新任务` |
| T5 → D2 | 虚线 | — | `budgetFor` → `decide` | **条件**　结合输入规模、明确要求和剩余时间决定是否扩大比较范围。即使用户想再尝试，也要满足本轮时限。 [cycle-timing · L130](../scripts/cycle-timing.test.cjs#L130) · `实际分级改变比较范围，已用时间、输入大小和用户明确意图影响是否值得再试` |
| T6 → T9 | 实线 | — | `receipt` → `ServiceScheduler` | **条件**　主结果核验和交付优先于可选反馈写入。后者超时时标明记录不完整，不让已经可用的结果继续等待。 [v4-pressure · L57](../scripts/v4-pressure.test.cjs#L57) · `T6 / T7 高压紧急且已就绪的主结果不等待超预算的反馈写入` |
| T6 → D11 | 虚线 | — | `receipt` → `selectDesign` | **条件**　已有完整规则方案时，普通请求限制模型等待时间。用户明确要求质量优先时可另用剩余的完整任务预算。 [v4-design-time · L60](../scripts/v4-design-time.test.cjs#L60) · `D11 已有完整的长链规则候选也不为可选模型花尽 T7，明确质量优先另计` |
| T7 → T9 | 实线 | — | `ExecutionWindow` → `ServiceScheduler` | **条件**　首项交付后可安排端口索引准备。完成期限到达前未就绪的索引会被丢弃，后续仍可按需查找。 [cycle-deadline · L67](../scripts/cycle-deadline.test.cjs#L67) · `首次交付后可准备端口，完成时限到期则舍弃索引且保留按需路径` |
| T7 → D16 | 虚线 | — | `ExecutionWindow` → `before` | **直连**　试算和补足沿用原截止时间，期间撤权也会中止处理。过期才补齐字段的方案不能通过本轮选择。 [v4-decision · L210](../scripts/v4-decision.test.cjs#L210) · `D16 原 T6、T7 余量与中途撤权限制推演，迟到的补足没有准入资格` |
| T8 → T9 | 实线 | — | `ServiceScheduler` → `ServiceScheduler` | **直连**　从提交后台任务时起计入前台占用造成的等待。替换同名任务后，计时器只应影响它原先绑定的工作。 [cycle-timing · L115](../scripts/cycle-timing.test.cjs#L115) · `排队时限包括前台占用时间，同名替换不会被旧截止时间取消` |
| T9 → TP0 | 实线 | — | `ServiceScheduler` → `isServiceControl` | **直连**　取消或重置时同时处理排队和执行中的任务。旧前台操作随后释放时不能改变新一轮的调度状态。 [cycle-scheduler · L118](../scripts/cycle-scheduler.test.cjs#L118) · `P0 cancels queued and running jobs, reset isolates old foreground releases` |
| T9 → TP1 | 实线 | — | `ServiceScheduler` → `acquire` | **直连**　前台请求到达即中止冲突的后台工作。多个前台请求重叠时，最后一个释放后队列才可继续。 [cycle-scheduler · L93](../scripts/cycle-scheduler.test.cjs#L93) · `P1 aborts in-flight work synchronously and holds the queue until every release` |
| T9 → TP2 | 实线 | — | `ServiceScheduler` → `prepare` | **直连**　针对本轮纠正准备的索引受排队和处理总时限限制。过期结果不得带到下一次方案决策。 [v4-background-time · L44](../scripts/v4-background-time.test.cjs#L44) · `TP2 本轮纠正索引跨过排队和运行总时限，不能交给下一次决策` |
| T9 → TP3 | 实线 | — | `ServiceScheduler` → `precompute` | **条件**　设备空闲时才安排预计算。读取状态不会中止它，实际结果已就绪且版本仍匹配时才可标为可用。 [v4-preparation · L57](../scripts/v4-preparation.test.cjs#L57) · `TP3 / T4 空闲才准备，查询状态不打断作业，只有实测就绪且版本仍有效才能显示可用` |
| T9 → TP4 | 实线 | — | `ServiceScheduler` → `ResearchProgram` | **条件**　新的前台请求可以打断研究。尚未完成的验证与运行状态一起失效，不能据中间结果发布候选。 [v4-background-time · L89](../scripts/v4-background-time.test.cjs#L89) · `TP4 研究运行中被新的前台需求打断，状态和未完成的验证一起作废` |
| TP0 → V5 | 虚线 | — | `isServiceControl` → `HostBinding` | **直连**　持久暂停按领域撤回已有授权关系，同领域其他任务的提示、缓存和研究也受影响。恢复后重新计算。 [cycle-integration · L108](../scripts/cycle-integration.test.cjs#L108) · `持久暂停清理同领域其他任务的建议、缓存、准备和研究，恢复后重新计算` |
| TP1 → I | 虚线 | 优先保障前台资源 | `acquire` → `bindExecution` | **直连**　正在回答问题时，其他前台任务按并发压力调整时限。操作结束后恢复原预算，测试核对的是调度变化。 [cycle-scene-time · L92](../scripts/cycle-scene-time.test.cjs#L92) · `T9 问答在途时其他场景按前台并发缩短时限，结束后恢复` |
| TP2 → O | 虚线 | 优先解决当前困难 | `prepare` → `createServiceAgent` | **条件**　当前结果被明确标为未满足后，纠正准备优先于跨任务预计算。前台未释放时二者都不能运行。 [v4-adaptive-links · L75](../scripts/v4-adaptive-links.test.cjs#L75) · `O1→O4 只有显式未满足触发 P2，前台占用期间不得运行，之后先于跨任务的 P3` |
| TP3 → O5 | 虚线 | 动态分配提前计算资源 | `precompute` → `defer` | **条件**　依据工作空间已有优先项提前准备公共目录。该步骤不追加资料采集、模型调用或桌面操作。 [v4-resource-preparation · L43](../scripts/v4-resource-preparation.test.cjs#L43) · `P3 按真实工作区优先项提前准备，首次匹配确实复用，无额外采集、读写、模型或桌面操作` |
| TP4 → P6 | 虚线 | 控制研究时间与资源 | `ResearchProgram` → `start` | **条件**　研究运行需要有效凭据与单独授权。调度器传递限定的研究上下文，测试检查程序输入和日志均不含正文。 [cycle-program · L74](../scripts/cycle-program.test.cjs#L74) · `真实调度入口绑定运行凭据，独立授权且不向研究程序或日志泄露正文` |
| TP4 → X6 | 虚线 | 后台复评与动态暂停 | `ResearchProgram` → `run` | **条件**　前台占用时暂停自动复评。用户仍可明确请求当前有效的帮助候选，此举不等于开放新的后台扫描。 [v4-maintain · L78](../scripts/v4-maintain.test.cjs#L78) · `P1 holds stop automatic trials while explicit help can claim the still-live candidate` |

## FILTER　独立学习数据筛选系统

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| B0 → B1 | 实线 | — | `qualifyStudy` → `qualifyStudy` | **直连**　研究请求先匹配任务、运行回执和研究许可。用例检查换一份回执查询进度会被拒绝。 [cycle-program · L74](../scripts/cycle-program.test.cjs#L74) · `真实调度入口绑定运行凭据，独立授权且不向研究程序或日志泄露正文` |
| B1 → BX1 | 实线 | 没有授权 | `qualifyStudy` → `researchAllowed` | **条件**　缺少持续学习或研究许可时，跳过快照读取，排序沿用原有权重。 [cycle-research · L25](../scripts/cycle-research.test.cjs#L25) · `无授权不读取学习数据，无效、冲突与含额外字段的快照被过滤` |
| B1 → B2 | 实线 | 具有授权 | `qualifyStudy` → `qualifyData` | **条件**　通过用途检查后才可取样。研究读取每日结果计数，训练需要另外核准批次。 [v4-research · L47](../scripts/v4-research.test.cjs#L47) · `B1–B8、RE1 授权前不取样，两个入口拒绝互换用途，训练和验收按批次独立` |
| B2 → B3 | 实线 | — | `qualifyData` → `trainingLabels` | **直连**　宿主把规范化后相等的问答编成批内序号。筛选器只见序号、题目用途和许可标记。 [v4-research-training · L50](../scripts/v4-research-training.test.cjs#L50) · `真实训练入口只将批内编号和角色交给独立筛选器，候选失败不触发切换` |
| B3 → B4 | 实线 | — | `trainingLabels` → `service` | **直连**　研究端限定上下文字段并核对问题与交付记录。用例检查拒绝异常对象时也清除旧计划。 [cycle-lessons · L74](../scripts/cycle-lessons.test.cjs#L74) · `先检查权限，再检查问题、完整性及附加字段，拒绝时不保留本轮或上一轮` |
| B4 → B5 | 实线 | — | `service` → `Evidence` | **直连**　统计要求三种结果合计等于天数。训练批次另查重复问题、重复学习答案和跨组答案重叠。 [v4-research · L47](../scripts/v4-research.test.cjs#L47) · `B1–B8、RE1 授权前不取样，两个入口拒绝互换用途，训练和验收按批次独立` |
| B5 → B6 | 实线 | — | `Evidence` → `plan` | **直连**　快照去重后按目标保留最高优先级。重复提交相同统计不会增加有效天数或再排一份任务。 [cycle-research · L38](../scripts/cycle-research.test.cjs#L38) · `去重、取消、限额和撤权覆盖排队中与已准入的策略` |
| B6 → B7 | 实线 | — | `plan` → `qualifyData` | **直连**　对同一操作检查 2 至 30 天内的结果分布。各窗口分别判断，避免重复计入重叠日期。 [cycle-research · L25](../scripts/cycle-research.test.cjs#L25) · `无授权不读取学习数据，无效、冲突与含额外字段的快照被过滤` |
| B7 → BX2 | 实线 | 不具有 | `qualifyData` → `qualifyData` | **条件**　新快照无法形成合格选题时，既有策略随之失效。用例同时核对研究版本和排队任务已清除。 [cycle-return · L108](../scripts/cycle-return.test.cjs#L108) · `V6 合成方法获得准入后，本次学习样本失效会取消已有策略和待处理研究` |
| B7 → B8 | 实线 | 具有 | `qualifyData` → `qualifyData` | **条件**　某类结果须严格过半才选题。同向至少 3 天且占比达到四分之三才标为 repeated。 [v4-research · L47](../scripts/v4-research.test.cjs#L47) · `B1–B8、RE1 授权前不取样，两个入口拒绝互换用途，训练和验收按批次独立` |
| B8 → DATA | 实线 | — | `qualifyData` → `qualifyTrainingBatch` | **直连**　研究端冻结快照键、选题、优先级和强度。训练端单独返回学习组与验收组下标，两者不能互换。 [v4-research · L47](../scripts/v4-research.test.cjs#L47) · `B1–B8、RE1 授权前不取样，两个入口拒绝互换用途，训练和验收按批次独立` |
| DATA → P0 | 实线 | — | `qualifyTrainingBatch` → `serviceInventory` | **条件**　将选题与本次可用操作、已核验版本和竞争读数结合。用例检查撤销后旧读数不再影响排序。 [v4-library · L138](../scripts/v4-library.test.cjs#L138) · `PREF / LIB → SYS → P0 现场重验的竞争读数、可复用版本影响研究次序，撤销后不复用` |
| DATA → RE1 | 虚线 | 具有独立训练授权的合格样本 | `qualifyTrainingBatch` → `experiment` | **条件**　桌面训练按单独许可取用合格题组。用例替换了训练器，只查分组和失败后的版本选择。图中 experiment 仅训练内置分类样例，不接收这些题组。 [v4-research-training · L50](../scripts/v4-research-training.test.cjs#L50) · `真实训练入口只将批内编号和角色交给独立筛选器，候选失败不触发切换` |

## EVOLUTION　自进化 Agent · 面向整个个人计算平台的自主研究与创新

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| P0 → P1 | 实线 | — | `serviceInventory` → `plan` | **直连**　计划综合当前任务、负载、时限及已核验能力安排研究次序。报告只列约定的原因类别。 [cycle-lessons · L48](../scripts/cycle-lessons.test.cjs#L48) · `E1、S、SYS 与 X 的有效证据实际改变首个调度方向，报告只返回固定原因` |
| P1 → P2 | 实线 | — | `plan` → `takeObservation` | **直连**　重复清单操作可触发额外对照。RE5 与 RE9 都通过后才在原期限内比较四种组合。 [v4-research-initiative · L197](../scripts/v4-research-initiative.test.cjs#L197) · `P2 → TECH 重复的本地清单自动增加一次四组独立对照，验收结论只影响同版下一轮` |
| P2 → P3 | 实线 | — | `takeObservation` → `buildMissing` | **条件**　用例在指定的清单缺口下搜索最短步骤，核对会话、版本和许可身份。搜索仅覆盖已注册动作。 [cycle-build · L19](../scripts/cycle-build.test.cjs#L19) · `按缺口构建最短方案，版本、许可身份、回放与会话隔离` |
| P3 → P4 | 实线 | — | `buildMissing` → `propose` | **隔离**　按需构建与研究提案各自搜索有限的清单组合。用例只验研究配方能否交由现有工具处理另一份输入。 [cycle-engines · L125](../scripts/cycle-engines.test.cjs#L125) · `the recipe runs unchanged in the existing list tool on another input` |
| P4 → P5 | 实线 | — | `propose` → `plan` | **直连**　计划先为内置方向排序，再由各方向生成候选。用例改变输入信号，核对第一项研究和报告原因。 [cycle-lessons · L48](../scripts/cycle-lessons.test.cjs#L48) · `E1、S、SYS 与 X 的有效证据实际改变首个调度方向，报告只返回固定原因` |
| P5 → P6 | 实线 | — | `plan` → `start` | **条件**　运行回执与授权匹配后才安排空闲研究。当前研究许可不包含分类训练所需的额外确认。 [cycle-program · L74](../scripts/cycle-program.test.cjs#L74) · `真实调度入口绑定运行凭据，独立授权且不向研究程序或日志泄露正文` |
| P6 → RE0 | 实线 | — | `start` → `start` | **条件**　同一问题下逐项调度九个方向。用例检查轮次、取消和缺少训练许可时 RE1 的处理。 [cycle-program · L33](../scripts/cycle-program.test.cjs#L33) · `同一原始问题下跨九个方向逐轮比较，回放证据隔离，未授权不训练` |
| P7 → P8 | 实线 | — | `better` → `better` | **隔离**　开发和留出得分的增幅都须达到总分的 5%。所测方向即使总分提高，也会因原本通过的对照退步而被拒绝。 [cycle-engines · L101](../scripts/cycle-engines.test.cjs#L101) · `a lost control case disqualifies a candidate despite an aggregate gain` |
| P8 → P9 | 实线 | 达到目标 | `better` → `start` | **条件**　以 RE4 为例，开发达标后才把候选交给留出题组。复验失败仍可记录开发分，不能据此发版。 [v4-research-isolation · L200](../scripts/v4-research-isolation.test.cjs#L200) · `RE4 提名前不读留出验收，独立验收失败保留开发得分并送回一次验证缺口` |
| P8 → P10 | 实线 | 尚未达到 | `better` → `canRetry` | **条件**　只有开发未达标才判断能否再试。RE4、RE5、RE7、RE9 不重复相同搜索，留出题也不用于调参。 [v4-research-isolation · L133](../scripts/v4-research-isolation.test.cjs#L133) · `P10 只有具有不同搜索空间或题组的方向才可重试，RE5 和 RE9 以真实扫描量或调用量对照` |
| P9 → Q1 | 实线 | — | `start` → `start` | **条件**　研究控制器内部交接工作流参数。独立验收失败时保留一次验证缺口提示，候选不获准使用。 [v4-research-isolation · L200](../scripts/v4-research-isolation.test.cjs#L200) · `RE4 提名前不读留出验收，独立验收失败保留开发得分并送回一次验证缺口` |
| P10 → P4 | 实线 | 具有价值 | `canRetry` → `propose` | **条件**　可重试方向的首轮须用时不足 16 毫秒且余时超过 100 毫秒。只追加一轮，使用不同的搜索范围或题组。 [cycle-program · L33](../scripts/cycle-program.test.cjs#L33) · `同一原始问题下跨九个方向逐轮比较，回放证据隔离，未授权不训练` |
| P10 → P11 | 实线 | 收益不足 | `canRetry` → `settle` | **条件**　回顾只采纳当前范围内完成的有效轮次。授权不足、超时、重试未完成或分数不符均不计入下轮排序。 [cycle-lessons · L95](../scripts/cycle-lessons.test.cjs#L95) · `独立回流筛选拒绝伪造分数、超时、授权拒绝、训练权重和未完成的重试` |

## OTHER　外部状态与证据

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| SYS → P0 | 虚线 | — | `serviceInventory` → `serviceInventory` | **直连**　读取当前目录、首选和同任务修订清单，统计有效能力。用例验证撤销后清单不再提供旧模型标记。 [v4-library · L138](../scripts/v4-library.test.cjs#L138) · `PREF / LIB → SYS → P0 现场重验的竞争读数、可复用版本影响研究次序，撤销后不复用` |
| TECH → P0 | 虚线 | — | `compareChecks` → `serviceInventory` | **条件**　同日、同版、同一统计窗口内可沿用完整对照结论。最后一轮超时、被取消或需求换类后均不沿用。 [v4-research-initiative · L229](../scripts/v4-research-initiative.test.cjs#L229) · `P6 最后一次独立对照受原时限和撤权约束，中止、跨版和非同类需求均不沿用结论` |
| MEMORY → D1 | 虚线 | — | `serviceMemory` → `selectDesign` | **条件**　获准的同类操作偏好仅在等价提案之间决定次序。用例检查设计请求不含原始学习记录或研究许可。 [v4-decision-feedback · L46](../scripts/v4-decision-feedback.test.cjs#L46) · `D1 经本人批准的同一操作偏好打破等价提案平局，不转交行为或跨用研究许可` |
| MODEL → D2 | 虚线 | — | `deferForTime` → `decide` | **条件**　同版清单流程多次超窗后可缩减可选比较。用例核对必须执行的验证和原有服务时限仍然保留。 [v4-model-evidence · L117](../scripts/v4-model-evidence.test.cjs#L117) · `MODEL D2 limits only optional comparisons for an exact live list workflow without changing its verification or deadline` |
| MODEL → X1 | 虚线 | 发现能力变化 | `deferForTime` → `bind` | **条件**　通道身份、权限、工具修订或编译方式变化时，先作废旧时延记录，再按当前可用能力选择方案。 [v4-model-evidence · L174](../scripts/v4-model-evidence.test.cjs#L174) · `MODEL X1 changing the live edition, permission, compiler or capability invalidates old timing evidence` |
| MODEL → SYS | 虚线 | — | `deferForTime` → `serviceInventory` | **条件**　对应清单方案反复超窗时，只暂时撤下其准备标记。同版复核在时限内完成后可以恢复。 [v4-model-evidence · L200](../scripts/v4-model-evidence.test.cjs#L200) · `MODEL SYS repeated overruns of a real P4 artifact suspend only that prepared signal and allow exact recovery` |

## RESEARCH　自主研究与能力创造引擎

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| RE0 → RE1 | 实线 | — | `start` → `experiment` | **条件**　本轮另有训练确认才在内置样例上训练分类器，供本地建议同分时参考。这里不会启动桌面模型训练。 [cycle-program · L54](../scripts/cycle-program.test.cjs#L54) · `单轮合成训练、负反馈优先级、超时与撤销` |
| RE0 → RE2 | 实线 | — | `start` → `competePressure` | **隔离**　调度的是建议成本估算实验。用例在工作模块核对同轮计价复用，未测量通用模型的推理速度。 [v4-research-pressure · L256](../scripts/v4-research-pressure.test.cjs#L256) · `实际工作模块的计价复用保持输出和可选建议，下一轮无授权结果不命中` |
| RE0 → RE3 | 实线 | — | `start` → `tool` | **隔离**　研究从现有清单操作中选择组合。用例先比较分步结果，再由用户采纳、运行和撤销建议。 [v4-research · L243](../scripts/v4-research.test.cjs#L243) · `RE3→建议→采纳→运行→撤销，生成工具与独立分步实现一致，保留最初目标和原文` |
| RE0 → RE4 | 实线 | — | `start` → `developRecipe` | **条件**　依选题尝试生成工作流，减少干扰时不扩展步骤。用例检查提名前无法查看留出题。 [v4-research-isolation · L200](../scripts/v4-research-isolation.test.cjs#L200) · `RE4 提名前不读留出验收，独立验收失败保留开发得分并送回一次验证缺口` |
| RE0 → RE5 | 实线 | — | `start` → `benchmark` | **隔离**　对内置清单比较重复归一化与单次复用，按访问行数计量。该方向只提供一轮开发试验。 [v4-research-isolation · L133](../scripts/v4-research-isolation.test.cjs#L133) · `P10 只有具有不同搜索空间或题组的方向才可重试，RE5 和 RE9 以真实扫描量或调用量对照` |
| RE0 → RE6 | 实线 | — | `start` → `table` | **隔离**　经复核的表格修正记录可让 RE6 提前。拟合使用内置序列化观测，实际表格另行对照。 [v4-decision-feedback · L158](../scripts/v4-decision-feedback.test.cjs#L158) · `D10→B0 仅经双重复验、真实交付与本次许可后进入 RE6，真实使用再核对表格` |
| RE0 → RE7 | 实线 | — | `start` → `rank` | **隔离**　按问题选择排序实验。准入后只调整满足条件的本地候选权重，原有操作许可不变。 [cycle-research · L68](../scripts/cycle-research.test.cjs#L68) · `不同信号触发不同实验，准入只改变符合条件的本机排序` |
| RE0 → RE8 | 实线 | — | `start` → `ResearchUse` | **隔离**　根据预设视口试出布局。用例核对后续表格运行能取得一次可选布局，未验证用户实际采用。 [v4-research · L275](../scripts/v4-research.test.cjs#L275) · `RE6/8 已核验的中文表格按真实 UTF-8 字节对照，为下一次运行提供一次可选布局` |
| RE0 → RE9 | 实线 | — | `start` → `benchmark` | **隔离**　当前工具复核失败可以提高检查顺序实验的优先级。用例只接受指定格式的复核结果，重复失败只计一次。 [v4-research · L134](../scripts/v4-research.test.cjs#L134) · `Q7→B0→P0 只回传受验的结果类别，复核失配撤下工具，去重后提高下轮验证优先级` |
| RE1 → RE10 | 实线 | — | `experiment` → `holdout` | **隔离**　用内置学习组训练、用独立题组复验，两步都要求授权。用例还检查修改样本后原候选是否仍有效。 [cycle-engines · L79](../scripts/cycle-engines.test.cjs#L79) · `training needs fresh permission and actually depends on the lessons` |
| RE2 → RE10 | 实线 | — | `competePressure` → `holdout` | **隔离**　对照原网络和精简网络的全部 289 个计价格，逐格检查输出，并核对隐藏单元确有减少。 [cycle-engines · L110](../scripts/cycle-engines.test.cjs#L110) · `compression preserves all grid scores and reduces real hidden units` |
| RE3 → RE10 | 实线 | — | `tool` → `holdout` | **隔离**　把候选参数交给已有清单工具，在另一份输入上复算。用例覆盖固定操作组合的可复用性。 [cycle-engines · L125](../scripts/cycle-engines.test.cjs#L125) · `the recipe runs unchanged in the existing list tool on another input` |
| RE4 → RE10 | 实线 | — | `developRecipe` → `holdout` | **隔离**　先用开发题产生步骤，再开放独立验收题。用例让验收失败，确认开发分无法单独换取准入。 [v4-research-isolation · L200](../scripts/v4-research-isolation.test.cjs#L200) · `RE4 提名前不读留出验收，独立验收失败保留开发得分并送回一次验证缺口` |
| RE5 → RE10 | 实线 | — | `benchmark` → `holdout` | **隔离**　在检查次序相同的条件下重放清单，比较实际扫描行数。归一化结果仅在本次同步调用中共享。 [v4-research-isolation · L147](../scripts/v4-research-isolation.test.cjs#L147) · `RE5 只在同一次受限试算共享同一份归一化，RE9 未命中提前退出且不增加扫描` |
| RE6 → RE10 | 实线 | — | `table` → `holdout` | **隔离**　用新的双字节字符表格检查长度预测。移除必要观测后，实验不再给出候选。 [cycle-engines · L132](../scripts/cycle-engines.test.cjs#L132) · `the table law fits a new two-byte grid and fails closed without evidence` |
| RE7 → RE10 | 实线 | — | `rank` → `holdout` | **隔离**　以原排序策略为基准复验留出题。即使总分上升，局部退步或显式意图受损也会使候选落选。 [cycle-research · L113](../scripts/cycle-research.test.cjs#L113) · `拒绝非法策略、意图降级及留出组中的局部退步` |
| RE8 → RE10 | 实线 | — | `ResearchUse` → `holdout` | **隔离**　在另一组视口尺寸下检查编辑区和数据区能否同时容纳。用例只验证布局计算。 [cycle-engines · L145](../scripts/cycle-engines.test.cjs#L145) · `the arrangement yields a usable editor and data pair on another viewport` |
| RE9 → RE10 | 实线 | — | `benchmark` → `holdout` | **隔离**　对比开启与关闭复用时的提前退出、扫描行数和调用次数。重排仅限内部纯检查。 [v4-research-isolation · L147](../scripts/v4-research-isolation.test.cjs#L147) · `RE5 只在同一次受限试算共享同一份归一化，RE9 未命中提前退出且不增加扫描` |
| RE10 → RE11 | 实线 | — | `holdout` → `start` | **隔离**　用同一取消信号消费一次凭据，独立重建两份候选并比较复验结果。复制、重复使用或中止均无效。 [v4-research-initiative · L19](../scripts/v4-research-initiative.test.cjs#L19) · `RE10 九方向只接收固定研究问题与轮次，独立留出复核两次，凭据不能克隆、转让或重放` |
| RE11 → P7 | 实线 | — | `start` → `better` | **直连**　按方向和轮次记录开发分、可得的验收分和耗时。用例核对不具备授权的方向不会进入已验证清单。 [cycle-program · L33](../scripts/cycle-program.test.cjs#L33) · `同一原始问题下跨九个方向逐轮比较，回放证据隔离，未授权不训练` |

## VERIFY　独立安全验证与能力准入系统

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| Q1 → Q2 | 实线 | — | `start` → `replay` | **隔离**　回放使用独立样例。此处用例逐项检查两轮训练、开发和留出输入没有交集，未测试系统级进程隔离。 [cycle-engines · L40](../scripts/cycle-engines.test.cjs#L40) · `training, development and holdout inputs stay disjoint across both rounds` |
| Q2 → Q3 | 实线 | — | `replay` → `verifyExperiment` | **隔离**　以计价网络为例，复核每格输出和结构缩减。其他方向各用自己的样例与计量方法。 [cycle-engines · L110](../scripts/cycle-engines.test.cjs#L110) · `compression preserves all grid scores and reduces real hidden units` |
| Q3 → Q4 | 实线 | — | `verifyExperiment` → `project` | **条件**　候选还须符合参数和字段约束。用例验证非法轮次、异常数组及访问器会被拒绝，读取过程不会触发访问器。 [cycle-engines · L181](../scripts/cycle-engines.test.cjs#L181) · `invalid rounds, fields, arrays and accessors are rejected without evaluation` |
| Q4 → Q5 | 实线 | — | `project` → `check` | **条件**　RE2 首次用于计价时若与原网络失配，check 便记录失败并撤下该版本。改用原网络计价后，表格能力仍可用。 [v4-research-pressure · L180](../scripts/v4-research-pressure.test.cjs#L180) · `Q7 精简计价与准入结果失配时单项撤销，按原网络计价，保留表格能力并反馈一次失败` |
| Q5 → Q6 | 实线 | — | `check` → `start` | **条件**　运行期复核与研究准入分开处理。此用例只查已有同等工作流时保留原版，且同一研究事件只消费一次。 [cycle-return · L81](../scripts/cycle-return.test.cjs#L81) · `Q6、V6 工作流已有同等候选时保留原版，研究事件仅消费一次` |
| Q6 → Q7 | 实线 | 未通过 | `start` → `Isolation` | **条件**　已接收的工具在实际复核中失配后，按方法内容隔离。用例核对后续两轮不能靠更换修订号重新启用。 [v4-research-isolation · L56](../scripts/v4-research-isolation.test.cjs#L56) · `Q7 同一工具实测失配后连续两轮不能换号重发，不重复计票，撤权使旧调用失效` |
| Q6 → Q8 | 实线 | 通过 | `start` → `inventory` | **条件**　准入后的方法绑定当前任务、设计与目标版本及当日统计。换任务、复制交接对象、停止或改动样本后失效。 [v4-research · L72](../scripts/v4-research.test.cjs#L72) · `Q1–Q8 完整研究按版本一次交接，跨任务、复制、停止和同方向证据变化均失效` |
| Q7 → B0 | 虚线 | 失败证据 | `Isolation` → `qualifyStudy` | **条件**　只把核验方向、修订号和结果交回筛选。有效失败去重后影响下一轮优先级，不传递用户正文。 [v4-research · L134](../scripts/v4-research.test.cjs#L134) · `Q7→B0→P0 只回传受验的结果类别，复核失配撤下工具，去重后提高下轮验证优先级` |
| Q8 → LIB | 实线 | — | `inventory` → `serviceInventory` | **条件**　在同一工作模块预读当前可用的修订清单。读出的版本信息不包含直接执行方法的权限。 [v4-library · L65](../scripts/v4-library.test.cjs#L65) · `LIB → I1、T4 仅在明确的同一工作模块上预读合格版本，命中后仍按实际验证结果计数` |
| Q8 → I1 | 虚线 | 新能力就绪且原目标仍有效 | `inventory` → `bindExecution` | **条件**　目标、许可和统计仍匹配时，下次运行可见相应版本。是否实际使用由本轮执行记录确认。 [v4-library · L65](../scripts/v4-library.test.cjs#L65) · `LIB → I1、T4 仅在明确的同一工作模块上预读合格版本，命中后仍按实际验证结果计数` |
| LIB → X3 | 虚线 | 新增已验证能力 | `serviceInventory` → `competePressure` | **条件**　仅以 RE2 为例，复核同一修订在重复计价时的收益。换场景、复制或重复领取都拿不到原查表资格。 [v4-research-pressure · L98](../scripts/v4-research-pressure.test.cjs#L98) · `X3 复验两个互斥场景，只有同一版本的重复计价获益，错场景、复制或重放不能取走查表资格` |
| LIB → X7 | 虚线 | 已有能力与使用条件 | `serviceInventory` → `challenge` | **条件**　用例从已核验工作流生成附加步骤，经用户采纳后交付并可撤销。它覆盖这一流程的适用条件。 [cycle-return · L55](../scripts/cycle-return.test.cjs#L55) · `DATA → P0 → RE4 → Q → LIB → I1 仅运行九方向研究，独立复验后由本人采纳、交付和撤销` |
| LIB → SYS | 虚线 | 已验证能力清单 | `serviceInventory` → `serviceInventory` | **条件**　用有效版本与当前操作目录形成能力概况。用例核对旧研究上下文和已撤销的版本不能再影响排序。 [v4-library · L138](../scripts/v4-library.test.cjs#L138) · `PREF / LIB → SYS → P0 现场重验的竞争读数、可复用版本影响研究次序，撤销后不复用` |
| LIB → O | 实线 | 已验证的新能力与策略 | `serviceInventory` → `createServiceAgent` | **条件**　工作模块可用合格的 RE2 方法估算可选建议的成本。后续运行失去许可时不再复用，原任务输出保持一致。 [v4-research-pressure · L256](../scripts/v4-research-pressure.test.cjs#L256) · `实际工作模块的计价复用保持输出和可选建议，下一轮无授权结果不命中` |
| LIB → I1 | 虚线 | 最新可用能力 | `serviceInventory` → `bindExecution` | **条件**　研究及样本许可仍有效时才向执行前检查提供同一模块的最新可用修订号。 [v4-library · L65](../scripts/v4-library.test.cjs#L65) · `LIB → I1、T4 仅在明确的同一工作模块上预读合格版本，命中后仍按实际验证结果计数` |
| LIB → T4 | 虚线 | — | `serviceInventory` → `matching` | **条件**　RE2 有效且所需操作均为本地实现时才显示计价准备信息。用例区分可用标记和实际复用次数。 [v4-library · L65](../scripts/v4-library.test.cjs#L65) · `LIB → I1、T4 仅在明确的同一工作模块上预读合格版本，命中后仍按实际验证结果计数` |
| LIB → B | 虚线 | 调用指令绑定的有效能力版本 | `serviceInventory` → `bindExecution` | **直连**　从当前目录绑定每步实现、验证器及权限。替换实现或验证器、撤权、重复运行都会阻断原指令。 [v4-maintenance · L116](../scripts/v4-maintenance.test.cjs#L116) · `CMD / V6 一次性指令绑定实现与权限，换函数、换验证器、撤销或重复执行一律阻断` |

## COMPETE　动态能力竞争与更新系统

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| X1 → X6 | 实线 | — | `bind` → `run` | **直连**　共享基座变更时，撤掉依赖旧版的各任务首选和准备结果。用例检查独立 API 通道仍能沿用原方案。 [v4-identity · L233](../scripts/v4-identity.test.cjs#L233) · `X1、V6 同一基座的跨任务 PREF 和 READY 立即失效，独立 API 通道不受影响` |
| X2 → X6 | 实线 | — | `adapters` → `run` | **条件**　新扩展登记后重查可用端口，保留无关的纯计算。用例在采纳后另行运行才观察到扩展调用。 [v4-workflow-preparation · L165](../scripts/v4-workflow-preparation.test.cjs#L165) · `X2 X6 X11 discovers a newly registered extension, preserves old pure output and waits for adoption and run` |
| X3 → X6 | 实线 | — | `competePressure` → `run` | **条件**　新计价方法只在相应研究问题、版本和重复输入格下有复用收益。用例没有把首次计价计作命中。 [v4-research-pressure · L98](../scripts/v4-research-pressure.test.cjs#L98) · `X3 复验两个互斥场景，只有同一版本的重复计价获益，错场景、复制或重放不能取走查表资格` |
| X4 → X6 | 实线 | — | `due` → `run` | **条件**　使用次数、复评时间和偏好变化均可触发对应规则的空闲复评。用例还核对平局时保留原方案。 [cycle-competition · L98](../scripts/cycle-competition.test.cjs#L98) · `按活跃时间及偏好变化重评，平局和不稳定优势保留原方案` |
| X5 → X6 | 实线 | — | `verifiedOutcome` → `run` | **条件**　实际反馈须匹配已交付的候选身份。迟到的旧版回执无法为新版投票，也无法使新版退回。 [cycle-competition · L119](../scripts/cycle-competition.test.cjs#L119) · `分版本回执不转借反馈，连续退化恢复有效历史，迟到回执不能改写新选择` |
| X6 → X7 | 实线 | — | `run` → `challenge` | **条件**　同一通道可共用更新后的测验分。每项规则仍按自己的公开目标生成提案，在该规则下独立复核。 [cycle-renewal · L248](../scripts/cycle-renewal.test.cjs#L248) · `同一通道一个规则触发能力复测，其他规则使用新成绩独立重建` |
| X7 → X8 | 实线 | — | `challenge` → `versions` | **条件**　将可用历史参数带入本轮同场比较。用例核对换模型后从公开目标重新提案，各版各自累计反馈。 [cycle-renewal · L62](../scripts/cycle-renewal.test.cjs#L62) · `换模型从公开目标重新提案，新旧同场核验、两次胜出再升级，版间不转借成功记录` |
| X7 → X9 | 实线 | — | `challenge` → `propose` | **条件**　按公开阶段要求单独征集参数。双通道用例检查换模型后的复评请求没有原始材料和索引。 [adaptive-opt-back · L219](../scripts/adaptive-opt-back.test.cjs#L219) · `真实 Agent 使用两个独立能力通道，模型改变后复评，不泄露原输入或索引` |
| X7 → X10 | 实线 | — | `challenge` → `combinations` | **条件**　允许新通道的合格单步参数与当前本机步骤配对。本机步骤仍需标明阶段与修订。 [cycle-adaptive-review · L120](../scripts/cycle-adaptive-review.test.cjs#L120) · `X1、X7、X10 不同模型换代后，本机步骤也可搭配新模型的独立步骤` |
| X7 → X11 | 实线 | — | `challenge` → `combinations` | **条件**　在本地拼接两个独立提议的准备和收尾参数。用例核对重组受原调用预算约束，仍要连续两次胜出。 [cycle-competition · L254](../scripts/cycle-competition.test.cjs#L254) · `同一预算内的两种独立单步提议可被本地重组，重组仍需两次胜出` |
| X8 → X12 | 实线 | — | `versions` → `compareIdle` | **直连**　用当前许可、测验和公开样例重验历史参数。新通道无法授权、评测或提案时，不直接执行旧方案。 [cycle-renewal · L95](../scripts/cycle-renewal.test.cjs#L95) · `新通道授权、评测、提案或旧方案核验失败时，历史不能绕过当前准入` |
| X9 → X12 | 实线 | — | `propose` → `compareIdle` | **直连**　参数只能启用本次请求的阶段。用例核对生成方自行添加的联合标记无法替代独立验证。 [v4-adaptive · L243](../scripts/v4-adaptive.test.cjs#L243) · `X12、X13 候选掩码不能激活未请求步骤，独立验证不得被伪造的联合标记绕过` |
| X10 → X12 | 实线 | — | `combinations` → `compareIdle` | **直连**　对含本机步骤的组合检查任务范围、参数、样例和当前版本。任一不符均不进入执行。 [cycle-adaptive-review · L156](../scripts/cycle-adaptive-review.test.cjs#L156) · `X12、X21 本机参数不能越过任务范围、样本核验或当前版本` |
| X11 → X12 | 实线 | — | `combinations` → `compareIdle` | **直连**　将重组流程与现行、模型和混合方案放在同一组公开样例里比较。用例检查候选池满时仍覆盖四类。 [v4-adaptive · L155](../scripts/v4-adaptive.test.cjs#L155) · `X7–X27 满载候选池保留四类同场对照，重组连胜复核才切换，退化后恢复` |
| X12 → X13 | 实线 | — | `compareIdle` → `compare` | **直连**　比较器读取独立试验的检查数、质量和工作量。提案不能自行宣布通过或添加未请求的步骤。 [v4-adaptive · L243](../scripts/v4-adaptive.test.cjs#L243) · `X12、X13 候选掩码不能激活未请求步骤，独立验证不得被伪造的联合标记绕过` |
| X13 → X14 | 实线 | 未通过 | `compare` → `propose` | **直连**　只有收到提案且硬性验收失败才记录拒绝。用例区分了样例失败与请求传输中断。 [v4-effects · L292](../scripts/v4-effects.test.cjs#L292) · `X14→B0 合成验收不通过才记录能力差距，传输中断不计失败` |
| X13 → X15 | 实线 | 通过 | `compare` → `compare` | **直连**　先通过基础质量和有效性检查，再计算收益。同分或调用代价过高会影响选择，不计作能力测验失败。 [v4-effects · L308](../scripts/v4-effects.test.cjs#L308) · `X13 硬性校验与 X16 收益比较分离，同分和成本较高不能误记能力缺口` |
| X14 → B0 | 虚线 | 失败与能力差距 | `propose` → `qualifyStudy` | **条件**　通道验收失败可以形成能力差距标记。该用例核对标记来源和比较深度，后续研究仍需独立许可。 [v4-effects · L292](../scripts/v4-effects.test.cjs#L292) · `X14→B0 合成验收不通过才记录能力差距，传输中断不计失败` |
| X15 → XA | 实线 | — | `compare` → `delivered` | **条件**　布景按同一预设核对预期件数和交付件数。仅已明确认可的历史方案可作为恢复后的质量参照。 [v4-board-comparison · L97](../scripts/v4-board-comparison.test.cjs#L97) · `XA X15 X16 previously approved geometry must still beat the tool on this complete preset after an explicit regression` |
| X15 → XB | 实线 | — | `compare` → `boardDelivered` | **条件**　比较两次无需新推理的交付时，还要匹配预设、负载、时限、测验和准备状态。冷暖启动不同就放弃配对。 [v4-board-comparison · L174](../scripts/v4-board-comparison.test.cjs#L174) · `XA XB XC reject cold versus warm, changed preset, pressure, disabled memory and missing approval` |
| X15 → XC | 实线 | — | `compare` → `rateDecision` | **条件**　两次交付符合比较条件后，桌面确认框才提供可选的负担评价。用例检查网页附带意愿不能代替本人选择。 [v4-board-comparison · L244](../scripts/v4-board-comparison.test.cjs#L244) · `XC real desktop offers one optional burden comparison only after two eligible deliveries and ignores renderer intent` |
| X15 → XD | 实线 | — | `compare` → `utility` | **直连**　从同一基准计算工作量变化，按调用来源和预算占用计成本。用例改变这些量并观察方案选择。 [adaptive-opt-back · L149](../scripts/adaptive-opt-back.test.cjs#L149) · `质量、工作量、耗时、调用成本与经核实的反馈真正改变候选选择` |
| X15 → XE | 实线 | — | `compare` → `recoveredByTool` | **直连**　只检查本次实际需要的阶段。用例确认单步任务不会因另一阶段缺分被挡住，未涉及所有运行故障。 [cycle-renewal · L264](../scripts/cycle-renewal.test.cjs#L264) · `当前规则只要求一步时，另一项测验缺失不会阻断已达标步骤` |
| X15 → XF | 实线 | — | `compare` → `utility` | **条件**　已核实的评价只归属收到该回执的版本。最终比较时会重新读取这部分反馈。 [cycle-adaptive-review · L174](../scripts/cycle-adaptive-review.test.cjs#L174) · `X17、X21 连胜后新增好评足以抵消小幅优势时，最终复核保留原方案` |
| XA → X16 | 实线 | — | `delivered` → `utility` | **条件**　恢复旧布景前，重新计算它相对同一预设工具的几何质量增益。本预设收益不足时采用工具结果。 [v4-board-comparison · L97](../scripts/v4-board-comparison.test.cjs#L97) · `XA X15 X16 previously approved geometry must still beat the tool on this complete preset after an explicit regression` |
| XB → X16 | 实线 | — | `boardDelivered` → `utility` | **条件**　按前版多用的服务时间扣分。用例调整受理后的耗时，确认编辑和桌面选项等待都未计入。 [v4-board-comparison · L130](../scripts/v4-board-comparison.test.cjs#L130) · `XB X16 matched atomic service times can change restoration and exclude both editing and native choice time` |
| XC → X16 | 实线 | — | `rateDecision` → `utility` | **条件**　拒绝新版时若明确表示新版更省事，恢复前版增加 1 分变更代价。跳过比较不扣分，取消不记票。 [v4-board-comparison · L154](../scripts/v4-board-comparison.test.cjs#L154) · `XC X16 explicit burden applies only to matched versions and a skipped comparison adds no penalty` |
| XD → X16 | 实线 | — | `utility` → `utility` | **直连**　工作量节省会增加收益，调用成本会抵扣收益。相同参数换用不同来源时，比较结果可能变化。 [adaptive-opt-back · L149](../scripts/adaptive-opt-back.test.cjs#L149) · `质量、工作量、耗时、调用成本与经核实的反馈真正改变候选选择` |
| XE → X16 | 实线 | — | `recoveredByTool` → `utility` | **直连**　取所用阶段中最低的测验通过比例来折算收益。该用例检查测验成绩的作用，未测试技术故障恢复。 [adaptive-opt-back · L149](../scripts/adaptive-opt-back.test.cjs#L149) · `质量、工作量、耗时、调用成本与经核实的反馈真正改变候选选择` |
| XF → X16 | 实线 | — | `utility` → `utility` | **条件**　按该版赞成与反对记录调整收益。正向加分有上限，长期保留的方案仍可能被更优候选替代。 [cycle-renewal · L233](../scripts/cycle-renewal.test.cjs#L233) · `长期好评的额外权重有上限，可靠的新能力仍可在比较中胜出` |
| X16 → X17 | 实线 | — | `utility` → `review` | **直连**　逐项核对质量不下降且领先幅度足够。即使低质量方案因省时排在前面，也会继续检查其他候选。 [cycle-adaptive-review · L90](../scripts/cycle-adaptive-review.test.cjs#L90) · `X13 至 X17 低质量的省时方案不能遮住另一个达标的高质量方案` |
| X17 → X18 | 实线 | 没有明显优势 | `review` → `preferred` | **直连**　平局或连续两轮领先者不同，保留当前合格版本。下次调用仍要复核可用性。 [cycle-competition · L98](../scripts/cycle-competition.test.cjs#L98) · `按活跃时间及偏好变化重评，平局和不稳定优势保留原方案` |
| X17 → X19 | 实线 | 各有优势 | `review` → `fallbacks` | **条件**　当质量和工作量各有取舍时，最多保留两项备选。首选无法使用时才按当时的限制重新比较。 [v4-adaptive · L188](../scripts/v4-adaptive.test.cjs#L188) · `X19 质量略低但工作量更少的组合仅保留作合格备选` |
| X17 → X20 | 实线 | 具有明显优势 | `review` → `compete` | **条件**　同一参数和相同本机修订连续两轮领先，才为替代方案准备编译结果。用例检查清单版本变化后撤销准备。 [v4-adaptive · L317](../scripts/v4-adaptive.test.cjs#L317) · `X20、X21、V6 正式清单两轮领先后预编译，变更时撤销对应版本` |
| X17 → B0 | 虚线 | 新的研究机会 | `review` → `qualifyStudy` | **条件**　可并存或已晋升的结果能提供研究机会标记。切换或失效后，旧标记不能继续影响选题。 [v4-effects · L346](../scripts/v4-effects.test.cjs#L346) · `X17→B0 并存和晋升均产生可追溯的研究机会，切换后不继续沿用` |
| X18 → PREF | 实线 | — | `preferred` → `verifiedPreference` | **条件**　稳定版本通过当前通道复核即可提供场景序号。只有确实存在可用的编译结果才标记已准备。 [v4-preference · L96](../scripts/v4-preference.test.cjs#L96) · `a stable version survives live checks without a benchmark event, P4 marks only real prepared artifacts` |
| X19 → PREF | 实线 | — | `fallbacks` → `verifiedPreference` | **条件**　仅列作备选不会改变首选序号。用例在原方案执行失败且替代方案完成交付后才见到首选变化。 [v4-adaptive-links · L123](../scripts/v4-adaptive-links.test.cjs#L123) · `X19→PREF 条件备选不冒充现行首选，当前方案失效且替代项实际通过后才改变版本` |
| X20 → X21 | 实线 | — | `compete` → `preferred` | **条件**　使用已准备步骤前，重新检查本机版本、启用范围、许可与样例。任一变化都可能使该步骤失效。 [cycle-renewal · L151](../scripts/cycle-renewal.test.cjs#L151) · `改变能力版本、限制步骤、撤权或验证失败都会否决已准备的本机步骤` |
| X21 → X22 | 实线 | 符合 | `preferred` → `install` | **条件**　当前请求仍满足比较条件、优势仍在且执行核验通过，才安装挑战者并采用其结果。 [v4-adaptive · L317](../scripts/v4-adaptive.test.cjs#L317) · `X20、X21、V6 正式清单两轮领先后预编译，变更时撤销对应版本` |
| X21 → X18 | 实线 | 不符合 | `preferred` → `preferred` | **条件**　最后复核会计入刚收到的认可。如果新方案不再领先足够幅度，继续使用合格的原版。 [cycle-adaptive-review · L174](../scripts/cycle-adaptive-review.test.cjs#L174) · `X17、X21 连胜后新增好评足以抵消小幅优势时，最终复核保留原方案` |
| X22 → PREF | 实线 | — | `install` → `verifiedPreference` | **直连**　为通过交付的当前方案登记序号。用例核对更换通道或规则后生成新序号，无关任务不触发探测。 [v4-preference · L198](../scripts/v4-preference.test.cjs#L198) · `new route or rule gets a new ordinal, while an unrelated task performs no provider discovery` |
| X22 → X23 | 实线 | — | `install` → `install` | **条件**　切换时分别保存旧版和新版的观察记录。即使随后恢复旧版，也不会把新版评价转给它。 [cycle-competition · L119](../scripts/cycle-competition.test.cjs#L119) · `分版本回执不转借反馈，连续退化恢复有效历史，迟到回执不能改写新选择` |
| X22 → READY | 虚线 | 更新对应版本的预计算成果 | `install` → `ResultCache` | **条件**　测试覆盖清单预编译结果与采用版本的一致性。换版后不再使用原准备结果，其他缓存另行判断。 [v4-adaptive · L317](../scripts/v4-adaptive.test.cjs#L317) · `X20、X21、V6 正式清单两轮领先后预编译，变更时撤销对应版本` |
| PREF → SYS | 虚线 | 最新能力分工与效果 | `verifiedPreference` → `serviceInventory` | **条件**　将现场复核后的首选和准备状态交给本次能力统计。旧信息撤销后不再进入研究排序。 [v4-library · L138](../scripts/v4-library.test.cjs#L138) · `PREF / LIB → SYS → P0 现场重验的竞争读数、可复用版本影响研究次序，撤销后不复用` |
| PREF → O | 实线 | 当前更优能力与方案 | `verifiedPreference` → `createServiceAgent` | **条件**　用例验证稳定场景已有可用编译结果时，研究计划才随之调整。仅凭次序变化无法确定实际调用。 [v4-preference · L170](../scripts/v4-preference.test.cjs#L170) · `an ordinary stable scene changes the lab plan only after its own P4 artifact exists` |
| PREF → I1 | 实线 | 直接读取当前首选，不等待后台研究 | `verifiedPreference` → `bindExecution` | **条件**　执行前只读相关场景当前首选，无需等待后台研究。该读取既不新增模型调用，也不报告输入命中。 [v4-preference · L65](../scripts/v4-preference.test.cjs#L65) · `PREF reaches the real platform inventory without reporting a matched computation or an extra model execution` |
| X24 → X25 | 实线 | — | `rate` → `outcome` | **条件**　按交付回执和当前通道确认评价归属。切回原通道仍须重验，用户撤回无需等待通道响应。 [v4-adaptive-links · L164](../scripts/v4-adaptive-links.test.cjs#L164) · `X24→X25 / V6 清单已保留不代表投给新模型，通道改回仍须重验，撤回不等端口` |
| X25 → X26 | 实线 | 没有下降 | `outcome` → `outcome` | **直连**　可用的正向评价更新当前版本计数。下次比较会读到新计数，硬性质量检查照常执行。 [cycle-adaptive-review · L174](../scripts/cycle-adaptive-review.test.cjs#L174) · `X17、X21 连胜后新增好评足以抵消小幅优势时，最终复核保留原方案` |
| X25 → X27 | 实线 | 持续下降 | `outcome` → `regress` | **条件**　持续退步时撤下当前组合及准备结果，优先复核已有交付记录的历史方案。用例检查迟到反馈不影响恢复。 [cycle-competition · L119](../scripts/cycle-competition.test.cjs#L119) · `分版本回执不转借反馈，连续退化恢复有效历史，迟到回执不能改写新选择` |
| X26 → X16 | 虚线 | 后续比较依据 | `outcome` → `utility` | **条件**　将同版有效反馈用于下次比较，累计加分受限。用例确认优势足够的新方案仍能被采用。 [cycle-renewal · L233](../scripts/cycle-renewal.test.cjs#L233) · `长期好评的额外权重有上限，可靠的新能力仍可在比较中胜出` |
| X27 → PREF | 实线 | — | `regress` → `verifiedPreference` | **条件**　退化后清除原候选身份。历史方案必须在新输入上通过复核并交付，才重新成为首选。 [v4-adaptive · L155](../scripts/v4-adaptive.test.cjs#L155) · `X7–X27 满载候选池保留四类同场对照，重组连胜复核才切换，退化后恢复` |
| X27 → X6 | 虚线 | — | `regress` → `run` | **条件**　没有可恢复版本时允许对该规则重新提案。生成内容与已退化组合相同时仍被排除。 [cycle-renewal · L168](../scripts/cycle-renewal.test.cjs#L168) · `单一方案退化后允许独立重选，退化的组合不能因重新生成被自动复活` |

## EXPERIENCE　持续体验优化与提前计算系统

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| O → O1 | 实线 | — | `createServiceAgent` → `review` | **条件**　对照结果里若有未匹配行，先指出该行供人工检查。是否主动提示还取决于干预等级。 [ongoing-back · L181](../scripts/ongoing-back.test.cjs#L181) · `Comparison locates a real unmatched row before differences and respects the intervention level` |
| O → O2 | 实线 | — | `createServiceAgent` → `projectPath` | **条件**　仅从获准的当前计划推算后续资料类别。手选、固定、拒绝、缺权或计划不一致时均不安排后继。 [v4-forecast · L144](../scripts/v4-forecast.test.cjs#L144) · `O2 仅用当前授权计划，手选、固定、拒绝、缺权、重复或不一致的上下文均不安排后继` |
| O → O3 | 实线 | — | `createServiceAgent` → `serviceMemory` | **条件**　依据工作偏好区分拒绝、手选和明确保留。用例核对拒绝后手选入口仍可见，只有指定工具继续生效。 [v4-memory · L291](../scripts/v4-memory.test.cjs#L291) · `an actual home decline leaves manual picks visible and applies only an explicitly retained tool` |
| O1 → O4 | 实线 | — | `review` → `recentlyShown` | **条件**　只有明确表示当前结果未满足，才安排优先级为 2 的纠正准备。前台释放后，它先于其他任务的普通准备运行。 [v4-adaptive-links · L75](../scripts/v4-adaptive-links.test.cjs#L75) · `O1→O4 只有显式未满足触发 P2，前台占用期间不得运行，之后先于跨任务的 P3` |
| O2 → O4 | 实线 | — | `projectPath` → `recentlyShown` | **条件**　经确认的阅读计划可提前准备下一步视频目录。用例在完成上一步后检查首次复用及地址校验次数。 [v4-forecast · L16](../scripts/v4-forecast.test.cjs#L16) · `O2→O4 已确认的阅读计划提前准备视频目录，完成上一步后首次命中且减少实际校验` |
| O3 → O4 | 实线 | — | `serviceMemory` → `recentlyShown` | **条件**　最近的负反馈、离开前台、设备繁忙或主动取消均可阻止自动准备。下一次请求会重新判断。 [v4-resource-preparation · L133](../scripts/v4-resource-preparation.test.cjs#L133) · `无目标、静默、负反馈、离开前台、设备繁忙和主动取消不留下准备结果` |
| O4 → O5 | 实线 | 具有价值 | `recentlyShown` → `defer` | **条件**　清单有可核验的改进且时间足够时，提交一项有期限、优先级为 3 的空闲任务。用例检查队列条目未暴露输入正文。 [v4-maintain · L60](../scripts/v4-maintain.test.cjs#L60) · `OE queues one opaque P3 unit, checks the real input once per variant and reuses its verified result` |
| O4 → O6 | 实线 | 暂时没有 | `recentlyShown` → `stage` | **条件**　主动提示后的一分钟内跳过自动清单试算。用户主动求助时仍可在原时限内核对当前结果。 [v4-real-benefit · L136](../scripts/v4-real-benefit.test.cjs#L136) · `O4 a recent proactive hint avoids idle work during its quiet interval while explicit help still verifies the live result` |
| O5 → OA | 实线 | — | `defer` → `preparePublic` | **条件**　按工作区优先项整理静态公共候选。用例比较预备与强制刷新的结果，确认没有额外采集、推理或桌面操作。 [v4-resource-preparation · L43](../scripts/v4-resource-preparation.test.cjs#L43) · `P3 按真实工作区优先项提前准备，首次匹配确实复用，无额外采集、读写、模型或桌面操作` |
| O5 → OB | 实线 | — | `defer` → `warm` | **条件**　内置测验按优先级 3 等待空闲。前台占用时不启动，执行中被抢占则取消，下一次请求重新判断资格。 [cycle-competition · L360](../scripts/cycle-competition.test.cjs#L360) · `P1 占用时内置评测等待，抢占后立即停机，下一次 P3 仍可完成` |
| O5 → OC | 实线 | — | `defer` → `prepare` | **条件**　可提前建立端口衔接索引。用例验证纠正请求优先，索引准备完成不计作纯计算结果命中。 [v4-adaptive-links · L75](../scripts/v4-adaptive-links.test.cjs#L75) · `O1→O4 只有显式未满足触发 P2，前台占用期间不得运行，之后先于跨任务的 P3` |
| O5 → OD | 实线 | — | `defer` → `WorkflowPreparation` | **条件**　依据已核验的本机清单配方预建步骤和视图。用例追踪节点编号，确认后续采纳沿用了这些结构。 [v4-workflow-preparation · L75](../scripts/v4-workflow-preparation.test.cjs#L75) · `O5 OD READY builds only a verified local workflow in P3 and the next live offer adopts those steps` |
| O5 → OE | 实线 | — | `defer` → `ListPreparation` | **条件**　前台任务占用时不自动试算。主动请求帮助仍可领取尚在有效期内的候选，无需重复扫描。 [v4-maintain · L78](../scripts/v4-maintain.test.cjs#L78) · `P1 holds stop automatic trials while explicit help can claim the still-live candidate` |
| OA → O7 | 实线 | — | `preparePublic` → `scoreService` | **条件**　正式请求会把公共候选放回本次比较。即使已有静态目录，首次方案选择和换模型复测仍需执行。 [v4-resource-preparation · L198](../scripts/v4-resource-preparation.test.cjs#L198) · `预备的公共目录不能跳过首次方案竞争，换模型仍重新评测` |
| OB → O7 | 实线 | — | `warm` → `scoreService` | **条件**　可复用的是公开配方的预编译步骤。用例覆盖六类配方，交付时仍读取本次输入并使用当前验证器。 [v4-adaptive · L67](../scripts/v4-adaptive.test.cjs#L67) · `O5–O9 六类正式配方空闲预编译，交付只使用本次材料及核验器` |
| OC → O7 | 实线 | — | `prepare` → `scoreService` | **条件**　目录与端口匹配时才沿用衔接索引。用例核对换目录后索引失效以及新输入无法命中旧输出。 [cycle-integration · L58](../scripts/cycle-integration.test.cjs#L58) · `预计算只依赖公开端口，目录变化使索引失效，输入变化不能命中旧结果` |
| OD → O7 | 实线 | — | `WorkflowPreparation` → `scoreService` | **条件**　以受信清理步骤为起点追加压缩空白和去重。用例核对原步骤保留，且可撤销新增步骤。 [v4-workflow-preparation · L262](../scripts/v4-workflow-preparation.test.cjs#L262) · `BB3 X11 OD appends a separately verified shortest workflow after a trusted trim without repeating or replacing it` |
| OE → O7 | 实线 | — | `ListPreparation` → `scoreService` | **条件**　依据经核验的任务事实评估帮助方式。用例检查评估维度，页面不能自行指定反馈或执行权限。 [ongoing-back · L45](../scripts/ongoing-back.test.cjs#L45) · `The opt-in service uses verified task facts, never renderer-supplied authority` |
| O7 → O8 | 实线 | — | `scoreService` → `improvement` | **直连**　预验证必须尊重本次启用范围并独立执行。所引用例直接覆盖自适应方案阶段检查，未逐项验证清单评分。 [v4-adaptive · L243](../scripts/v4-adaptive.test.cjs#L243) · `X12、X13 候选掩码不能激活未请求步骤，独立验证不得被伪造的联合标记绕过` |
| O8 → O9 | 实线 | 通过 | `improvement` → `lookup` | **条件**　逐步复核输入、许可和输出，整次运行成功才提交可复用结果。中途失败不会留下半份缓存。 [cycle-cache · L135](../scripts/cycle-cache.test.cjs#L135) · `每次重新验证输入、授权和输出，失败的运行不能发布部分缓存` |
| O8 → O10 | 实线 | 未通过 | `improvement` → `prepare` | **条件**　编译期间一旦撤权便丢弃准备结果。恢复许可后要重新准备，首次请求不会命中已撤销的版本。 [v4-adaptive · L298](../scripts/v4-adaptive.test.cjs#L298) · `O8、V6 预编译中撤权丢弃准备成果，恢复后重新检查` |
| O9 → READY | 实线 | — | `lookup` → `ResultCache` | **直连**　纯步骤试算按本次输入、实现和上游依赖保存。用例验证首次正式运行可复用，修改后只重算受影响部分。 [cycle-cache · L202](../scripts/cycle-cache.test.cjs#L202) · `P3 提前试算，首次运行直接命中，改动仅影响下游` |
| O9 → X6 | 虚线 | 发现可比较的新方案 | `lookup` → `run` | **条件**　所引用例只比较缓存容量内的分支。先保留正式基线，再优先容纳能节省更多重算的完整依赖分支。 [cycle-preview-competition · L110](../scripts/cycle-preview-competition.test.cjs#L110) · `共享容量不足时保留正式基线，在剩余空间优先选能多复用一步的闭合分支` |
| READY → I1 | 虚线 | 已验证预计算成果 | `ResultCache` → `bindExecution` | **条件**　正式结果与试算结果均按分支匹配。命中时仍重新核验，整次运行完成后只保留本次正式结果。 [cycle-preview-competition · L75](../scripts/cycle-preview-competition.test.cjs#L75) · `正式基线与已验证试算按分支竞争，命中时重新核验，完整运行后只留当次结果` |
| READY → T4 | 虚线 | — | `ResultCache` → `matching` | **条件**　已准备信号可以收紧原预算。用例核对信号迟到时首个结果和完整交付的时限都不会重新起算。 [v4-time · L84](../scripts/v4-time.test.cjs#L84) · `T4 迟到的就绪信号不能重置已经流逝的首次或完整时限` |

## MAINTAIN　安全、能力版本与预计算结果持续维护

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| V1 → V5 | 实线 | — | `modelVersion` → `HostBinding` | **直连**　即使能力编号未变，也会核对端口、标签和用途。恢复原声明后仍需重新绑定，旧指令继续失效。 [v4-binding · L47](../scripts/v4-binding.test.cjs#L47) · `V1 / V6 同编号能力的端口、标签、用途变化使旧指令失效，后续恢复原元数据也不复活` |
| V2 → V5 | 实线 | — | `invalidate` → `HostBinding` | **条件**　临时暂停只停用当前任务的缓存和建议。用例核对同类其他模块仍能使用自己的结果。 [cycle-integration · L153](../scripts/cycle-integration.test.cjs#L153) · `临时暂停仅限当前任务，同类模块继续使用自己的缓存和建议` |
| V3 → V5 | 实线 | — | `lookup` → `HostBinding` | **直连**　沿输入与上游依赖定位需要重算的分支。目录刷新后，未受影响的纯步骤仍可通过复核复用。 [cycle-cache · L55](../scripts/cycle-cache.test.cjs#L55) · `跨目录刷新复用已验证的纯步骤，变更只影响该分支和它的下游` |
| V4 → V5 | 实线 | — | `switchTo` → `HostBinding` | **条件**　同一目标下追加已采纳步骤时，只保留完全相同的纯计算前缀。旧回执、授权和使用记录不随设计迁移。 [v4-maintenance · L92](../scripts/v4-maintenance.test.cjs#L92) · `V4 / I4 同目标采纳新步骤仅复用未变的纯前缀，不转移前一版本的授权、凭证或使用结论` |
| V5 → V6 | 实线 | — | `HostBinding` → `withdrawSignal` | **直连**　共享旧基座的任务一并撤下原首选和准备结果。用例核对无关 API 通道未被连带清理。 [v4-identity · L233](../scripts/v4-identity.test.cjs#L233) · `X1、V6 同一基座的跨任务 PREF 和 READY 立即失效，独立 API 通道不受影响` |
| V6 → V7 | 实线 | 授权与目标仍有效 | `withdrawSignal` → `bind` | **条件**　再次获准使用时，仅对已变更的通道重新测验并生成候选。用例检查修改无关配置不会增加模型调用。 [v4-providers · L305](../scripts/v4-providers.test.cjs#L305) · `V5–V7 桌面服务修改无关通道零重复调用，重配原通道须重新考试并重建候选` |
| V6 → LIB | 虚线 | 撤销失效能力 | `withdrawSignal` → `serviceInventory` | **直连**　前台发现研究方法失配后，立即从可用清单删除相应修订。主结果仍可交付，下一轮优先复核。 [v4-research-pressure · L272](../scripts/v4-research-pressure.test.cjs#L272) · `工作模块在前台失配后更新清单，主输出不受影响，下一轮优先复验` |
| V6 → READY | 虚线 | 撤销过期成果 | `withdrawSignal` → `ResultCache` | **直连**　在排队、执行或提交后撤销试算，都会阻止后续复用该增量。仍有效的正式分支单独保留。 [cycle-cache · L229](../scripts/cycle-cache.test.cjs#L229) · `排队、执行和提交后撤回均不发布试算，前台缓存独立` |
| V6 → PREF | 虚线 | 移除失效首选版本 | `withdrawSignal` → `verifiedPreference` | **直连**　首选失效后，即使原配置恢复或旧请求迟到也不会恢复原标记。要重新核对当前通道。 [v4-preference · L117](../scripts/v4-preference.test.cjs#L117) · `a withdrawn or unavailable preference cannot reappear from a configuration round trip or a late result` |
| V6 → C | 虚线 | 立即阻止失效指令 | `withdrawSignal` → `bindTurn` | **直连**　当前许可失效、实现或验证器被替换时阻断旧指令。同一指令已消费后不能再次执行。 [v4-maintenance · L116](../scripts/v4-maintenance.test.cjs#L116) · `CMD / V6 一次性指令绑定实现与权限，换函数、换验证器、撤销或重复执行一律阻断` |
| V7 → Q1 | 虚线 | 能力重新验证 | `bind` → `start` | **条件**　用例模拟 RE3 前台失配，再经授权启动研究。同一失败方法即使复验得分提高仍被隔离，其他合格修订可交接一次。 [v4-workflow-preparation · L230](../scripts/v4-workflow-preparation.test.cjs#L230) · `V7 Q1 the next authorized study regenerates a failed tool, isolates its identical method and hands off the remainder` |
| V7 → O7 | 虚线 | 服务方案重新验证 | `bind` → `scoreService` | **条件**　用例让预计算结果执行异常，随后仅重试同一候选的本机纯计算。未再次请求模型或重复签发回执。 [v4-adaptive · L346](../scripts/v4-adaptive.test.cjs#L346) · `V7 预计算异常只重试本机纯执行，不重复授权、模型或回执` |

## IMMEDIATE　即时服务系统 · 前台优先

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| I → I1 | 实线 | — | `bindExecution` → `bindExecution` | **条件**　明确指定工作模块时才预读其合格版本。用例区分看见版本、匹配输入和复核成功三种情况。 [v4-library · L65](../scripts/v4-library.test.cjs#L65) · `LIB → I1、T4 仅在明确的同一工作模块上预读合格版本，命中后仍按实际验证结果计数` |
| I1 → I2 | 实线 | — | `bindExecution` → `matching` | **直连**　逐步核对现有结果能覆盖哪些依赖。已全量命中时，停止为改变交付次序而做的额外比较。 [cycle-routing · L67](../scripts/cycle-routing.test.cjs#L67) · `D3–D5 原设计的可复用分支优先于更短的冷计算，未修改的全量命中不再比较` |
| I2 → I3 | 实线 | 当前首选完全匹配 | `matching` → `lookup` | **条件**　对同一输入、实现、修订和上游依赖，目录刷新后仍可取得已核验的纯步骤结果。 [cycle-cache · L55](../scripts/cycle-cache.test.cjs#L55) · `跨目录刷新复用已验证的纯步骤，变更只影响该分支和它的下游` |
| I2 → I4 | 实线 | 部分匹配 | `matching` → `lookup` | **条件**　同一目标下新增操作，先沿用未变的纯计算父链。新步骤需要本轮运行和核验。 [v4-maintenance · L92](../scripts/v4-maintenance.test.cjs#L92) · `V4 / I4 同目标采纳新步骤仅复用未变的纯前缀，不转移前一版本的授权、凭证或使用结论` |
| I2 → I5 | 实线 | 没有匹配 | `matching` → `plan` | **条件**　无匹配设计时按原目标规划。用例只覆盖可唯一确定的列绑定修补，正式输出要等运行后取得。 [v4-decision · L82](../scripts/v4-decision.test.cjs#L82) · `I5、D10、D16、D15、I7 只补足唯一可证的列绑定，随后正式运行并验证真实输出` |
| I3 → I6 | 实线 | — | `lookup` → `bindExecution` | **直连**　缓存命中仍要核对当前实现和权限。替换函数或仅使用相同的本机名称不能取得原有资格。 [cycle-cache · L91](../scripts/cycle-cache.test.cjs#L91) · `新实现、仿冒本机名称与权限变化均不能获取可信标记` |
| I4 → I7 | 实线 | — | `lookup` → `qualify` | **条件**　局部复用也要重新检查输入、授权和输出。该用例验证运行中途失败不会写入部分结果。 [cycle-cache · L135](../scripts/cycle-cache.test.cjs#L135) · `每次重新验证输入、授权和输出，失败的运行不能发布部分缓存` |
| I5 → I7 | 实线 | — | `plan` → `qualify` | **直连**　新方案在推演前先检查操作来源和权限。用例确认宿主能力、替换的实现及外加验证器都未被试调用。 [v4-decision · L190](../scripts/v4-decision.test.cjs#L190) · `I7 真实宿主、替换的实现、外加验证器都不会被推演调用，不能借用授权` |
| I7 → I6 | 实线 | 通过 | `qualify` → `bindExecution` | **条件**　快速提案只可确认完整同序的本机操作。通过时仍保留原有结构，设计响应不会签发执行成功记录。 [cycle-choice · L130](../scripts/cycle-choice.test.cjs#L130) · `I7 快速提案只确认完整同序的本机操作，错序、缺项及越权不得替换结构` |
| I7 → I8 | 实线 | 未通过 | `qualify` → `definition` | **条件**　即使操作名称未变，改接原始输入、替换视图或添加未允许字段也会使提案出局。合格本机设计可以保留。 [cycle-choice · L22](../scripts/cycle-choice.test.cjs#L22) · `D1、I7 模型保留操作名却改接原始输入、替换视图或添加字段时无法夺取原目标` |
| I8 → D10 | 实线 | 无其他可用方案 | `definition` → `inspectColumns` | **条件**　没有可交付设计时说明缺项并请求澄清。模型建议本身不授予执行权限。 [cycle-choice · L92](../scripts/cycle-choice.test.cjs#L92) · `D6、D10、D19 没有可交付设计时给出澄清，不能把模型建议视作执行授权` |
| I6 → I9 | 实线 | 条件符合 | `bindExecution` → `readyChoices` | **条件**　对本次有效候选去重并稳定排序，取出时再次检查。已失效的候选不会被重放。 [v4-choices · L59](../scripts/v4-choices.test.cjs#L59) · `Z 只有当前范围的可用方案进候选，去重、稳定排序，条件失效不重放` |
| I6 → V7 | 实线 | 条件变化 | `bindExecution` → `bind` | **条件**　按原指令依赖的能力范围定位变化。该用例只验证无关工具升级时原指令仍然有效。 [v4-binding · L60](../scripts/v4-binding.test.cjs#L60) · `V5 / V7 无关工具升级不影响原指令，私有元数据不进入发布目录` |
| I6 → I10 | 实线 | 缺少必要授权 | `bindExecution` → `confirm` | **条件**　需要额外授权时由桌面逐页确认。用例在保存模块前中止，核对原有内容未被覆盖。 [v4-platform-confirm · L147](../scripts/v4-platform-confirm.test.cjs#L147) · `确认须通过每页并最终允许，中途取消只中止当前操作` |
| I9 → Z | 实线 | — | `readyChoices` → `readyChoices` | **直连**　评分前剔除多余操作。用例中超出目标的提案被拒，只有原有规则方案进入可用集合。 [v4-choices · L28](../scripts/v4-choices.test.cjs#L28) · `Z、I9 额外操作在评分前排除，原目标只有一个合格方案` |
| I10 → I6 | 实线 | 获得授权 | `confirm` → `bindExecution` | **条件**　即使已经点击允许，仍需核对页面和中止信号。用例在换页后收到旧答复，确认没有继续保存。 [v4-platform-confirm · L119](../scripts/v4-platform-confirm.test.cjs#L119) · `换页后即使旧窗口返回允许，也不得打开下一页或保存模块` |
| I10 → I8 | 实线 | 拒绝授权 | `confirm` → `definition` | **条件**　最后一页也能取消。即便样例全部通过，结束本次确认后仍保留此前保存的模块。 [v4-platform-confirm · L131](../scripts/v4-platform-confirm.test.cjs#L131) · `所有样例已经核对，仍可中止最后一页确认并关闭原生提示` |

## DECISION　咚豆服务 Agent · 统一服务决策系统

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| Z → D1 | 实线 | — | `readyChoices` → `selectDesign` | **条件**　将候选限制在同一目标下。规则与提案都要覆盖原有操作和视图，超出范围的工作不参与比较。 [v4-choices · L28](../scripts/v4-choices.test.cjs#L28) · `Z、I9 额外操作在评分前排除，原目标只有一个合格方案` |
| D1 → D2 | 实线 | — | `selectDesign` → `decide` | **直连**　读取本轮目标及等待偏好来分配时限。所引用例核对可选提案超时不会覆盖已有设计。 [cycle-choice · L79](../scripts/cycle-choice.test.cjs#L79) · `D11 模型明确超时不覆盖已有设计，依据剩余时间和等待偏好动态调权` |
| D2 → D3 | 实线 | 当前首选完全匹配且达到要求 | `decide` → `route` | **条件**　已确认设计全量匹配时沿用原顺序，避免为同一输入重新寻找更短的计算路径。 [cycle-routing · L67](../scripts/cycle-routing.test.cjs#L67) · `D3–D5 原设计的可复用分支优先于更短的冷计算，未修改的全量命中不再比较` |
| D2 → D4 | 实线 | 存在少量差异 | `decide` → `decide` | **条件**　局部变化时先查哪些纯步骤仍可用。用例覆盖同一目标下添加新步骤后的前缀复用。 [v4-maintenance · L92](../scripts/v4-maintenance.test.cjs#L92) · `V4 / I4 同目标采纳新步骤仅复用未变的纯前缀，不转移前一版本的授权、凭证或使用结论` |
| D2 → D5 | 实线 | 存在多种可行方案 | `decide` → `selectDesign` | **条件**　存在可独立核验的多个出口时，比较符合依赖关系的次序。优先呈现的视图不改变最终显示顺序。 [cycle-routing · L50](../scripts/cycle-routing.test.cjs#L50) · `D2–D14 首次预算内先核验并推送最短独立分支，完整交付恢复用户定义的顺序` |
| D2 → D6 | 实线 | 复杂或全新需求 | `decide` → `rehearse` | **条件**　对复杂需求可在时限内以合成输入推演受信纯步骤。推演不读取本次材料，也不签发运行回执。 [v4-decision · L67](../scripts/v4-decision.test.cjs#L67) · `D6 深度决策在交付前推演完整纯操作链，推演不读取材料也不产生运行回执` |
| D3 → CMD | 实线 | — | `route` → `bindTurn` | **条件**　即使全部结果可以复用，仍须绑定当前实现和权限。用例检查已使用的指令不能再次执行。 [v4-maintenance · L116](../scripts/v4-maintenance.test.cjs#L116) · `CMD / V6 一次性指令绑定实现与权限，换函数、换验证器、撤销或重复执行一律阻断` |
| D4 → D7 | 实线 | — | `decide` → `advantage` | **条件**　以唯一列名修补为例，先推演并核准修改后的设计，再纳入可用方案。用例还单独验证正式结果。 [v4-decision · L82](../scripts/v4-decision.test.cjs#L82) · `I5、D10、D16、D15、I7 只补足唯一可证的列绑定，随后正式运行并验证真实输出` |
| D5 → D7 | 实线 | — | `selectDesign` → `advantage` | **直连**　经许可的提案与本机规则采用同一评价方法。所引用例中无关附加工作在评分前被排除。 [cycle-choice · L43](../scripts/cycle-choice.test.cjs#L43) · `D5、D7、D8 授权后比较两个达标方案，同等时采用模型，无关附加工作保留本机规则` |
| D6 → D7 | 实线 | — | `rehearse` → `advantage` | **条件**　将推演结果作为一项证据。开放输入无法由样例覆盖时，仍可用符合要求的正式材料运行。 [v4-decision · L147](../scripts/v4-decision.test.cjs#L147) · `D6 样例不能证明开放输入不合格，真实材料符合时仍可运行` |
| D7 → DA | 实线 | — | `advantage` → `attributes` | **直连**　按视图类型与输出的匹配比例评估质量，完整推演通过可以加分。该值不代表用户已接受结果。 [v4-decision · L158](../scripts/v4-decision.test.cjs#L158) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` |
| D7 → DB | 实线 | — | `advantage` → `attributes` | **直连**　分别估算首个可见视图和全部步骤的工作量。快速请求会加大前一项的影响。 [v4-decision · L158](../scripts/v4-decision.test.cjs#L158) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` |
| D7 → DC | 实线 | — | `advantage` → `attributes` | **直连**　结合本人本次要求和同类操作的有效偏好。用例核对提案请求没有获得原始行为或研究权限。 [v4-decision-feedback · L46](../scripts/v4-decision-feedback.test.cjs#L46) · `D1 经本人批准的同一操作偏好打破等价提案平局，不转交行为或跨用研究许可` |
| D7 → DD | 实线 | — | `advantage` → `attributes` | **直连**　将输入字段、必填项、确认次数和视图数计入用户负担，按同一口径比较候选。 [v4-decision · L158](../scripts/v4-decision.test.cjs#L158) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` |
| D7 → DE | 实线 | — | `advantage` → `attributes` | **直连**　从全程工作量、外部确认和不可复用步骤估算资源代价。纯步骤满足依赖限制时可降低代价。 [v4-decision · L158](../scripts/v4-decision.test.cjs#L158) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` |
| D7 → DF | 实线 | — | `advantage` → `attributes` | **直连**　比对原有依赖、步骤和视图名称。明确未达成、换授权、换样本或切换前台后，不沿用先前的省事评价。 [v4-decision-growth · L83](../scripts/v4-decision-growth.test.cjs#L83) · `DF 明示未达成、无省事证据、授权或样本变化、前台切换及新轮次都不沿用旧比较` |
| DA → D8 | 实线 | — | `attributes` → `selectDesign` | **条件**　只有符合目标的方案才比较视图与推演质量。用例确认额外操作不会因其他得分较好而获准。 [v4-choices · L28](../scripts/v4-choices.test.cjs#L28) · `Z、I9 额外操作在评分前排除，原目标只有一个合格方案` |
| DB → D8 | 实线 | — | `attributes` → `selectDesign` | **条件**　已有本机方案时，可选推理通常只占首次结果的剩余预算。质量优先或无方案时保留更长的比较时间。 [cycle-choice · L108](../scripts/cycle-choice.test.cjs#L108) · `T6 有本机方案时可选推理只用首次余量，质量优先和无方案时保留深度预算` |
| DC → D8 | 实线 | — | `attributes` → `selectDesign` | **条件**　等待草案期间若同领域授权发生变化，即使随后恢复，先前读取的偏好分和权重也不再使用。 [v4-decision-feedback · L89](../scripts/v4-decision-feedback.test.cjs#L89) · `D1 等候本机草案时同领域另一任务暂停再恢复，前次授权的分数和权重均失效` |
| DD → D8 | 实线 | — | `attributes` → `selectDesign` | **条件**　用户负担作为独立维度参与加权比较。两个合格方案的确认工作量可以不同，必要的确认仍须执行。 [v4-decision · L158](../scripts/v4-decision.test.cjs#L158) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` |
| DE → D8 | 实线 | — | `attributes` → `selectDesign` | **条件**　按本轮资源权重比较候选的估算成本。该项只影响排序，不能使缺少可用操作的设计通过。 [v4-decision · L158](../scripts/v4-decision.test.cjs#L158) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` |
| DF → D8 | 实线 | — | `attributes` → `selectDesign` | **条件**　同版再次完整使用且本人确认达成并更省事时，保留原有步骤及视图名称可额外加分。新步骤名称不受限制。 [v4-decision-growth · L67](../scripts/v4-decision-growth.test.cjs#L67) · `DF 同版再次完整使用且本人确认达成并更省事，才优先保留原有步骤和结果名称` |
| D8 → D9 | 实线 | 存在 | `selectDesign` → `selectDesign` | **条件**　从合格候选中按各维度的加权优劣选择。用例核对模型提案含多余工作时仍可采用本机方案。 [cycle-choice · L43](../scripts/cycle-choice.test.cjs#L43) · `D5、D7、D8 授权后比较两个达标方案，同等时采用模型，无关附加工作保留本机规则` |
| D8 → D10 | 实线 | 不存在 | `selectDesign` → `inspectColumns` | **条件**　需求包含未知操作、缺少可绑定输入或有多个解释时，整轮请求澄清，避免只交付其中一小部分。 [v4-goals · L59](../scripts/v4-goals.test.cjs#L59) · `夹杂未知、无法绑定或不唯一的要求时整轮澄清，不能由模型凑足一部分` |
| D9 → D11 | 实线 | — | `selectDesign` → `selectDesign` | **直连**　已有完整方案后，再按已耗时间、负载与可得收益判断是否值得等待可选提案。 [v4-decision · L37](../scripts/v4-decision.test.cjs#L37) · `D9→D11 有合格基线时按等待代价停止可选提案，用户明确要求对照则保留` |
| D10 → D16 | 实线 | — | `inspectColumns` → `before` | **条件**　对可唯一修补的列绑定先检查设计与可用时间。所引用例演示确定列名后重新推演并正式运行。 [v4-decision · L82](../scripts/v4-decision.test.cjs#L82) · `I5、D10、D16、D15、I7 只补足唯一可证的列绑定，随后正式运行并验证真实输出` |
| D10 → B0 | 虚线 | 待研究的能力缺口 | `inspectColumns` → `qualifyStudy` | **条件**　修补经过两次复验、正式交付且本次许可仍有效时，缺口类别才能影响 RE6 的次序。 [v4-decision-feedback · L158](../scripts/v4-decision-feedback.test.cjs#L158) · `D10→B0 仅经双重复验、真实交付与本次许可后进入 RE6，真实使用再核对表格` |
| D11 → D12 | 实线 | 否或达到期限 | `selectDesign` → `selectDesign` | **条件**　已有合格方案且估算等待代价达到预期收益时，可直接返回基线。明确要求对照的情况另行处理。 [v4-decision · L37](../scripts/v4-decision.test.cjs#L37) · `D9→D11 有合格基线时按等待代价停止可选提案，用户明确要求对照则保留` |
| D11 → D13 | 实线 | 是且时间充足 | `selectDesign` → `stage` | **条件**　执行中按本轮已经花费的时间估算余下步骤，再判断能否在首次时限内先交付独立结果。 [cycle-routing · L122](../scripts/cycle-routing.test.cjs#L122) · `D11→D13→D14 根据本轮已用时间预判尾段，首响到期前交接独立成果` |
| D12 → CMD | 实线 | — | `selectDesign` → `bindTurn` | **条件**　先固定当次执行顺序，再绑定指令和接收端。中途改动权限或更换接收端会使指令失效。 [cycle-routing · L152](../scripts/cycle-routing.test.cjs#L152) · `CMD 先确定当前执行顺序再发指令，中间切换权限或暗换交付端都无效` |
| D13 → D14 | 实线 | 可以 | `stage` → `stage` | **条件**　分支独立、获准分段且具备进度回执时，先给出通过验证的可见结果。完整交付按用户定义的次序排列。 [cycle-routing · L50](../scripts/cycle-routing.test.cjs#L50) · `D2–D14 首次预算内先核验并推送最短独立分支，完整交付恢复用户定义的顺序` |
| D13 → D15 | 实线 | 暂时不能 | `stage` → `selectDesign` | **条件**　若不允许拆分、缺少进度回执或只剩相互依赖的步骤，则继续原顺序，等待完整结果。 [cycle-routing · L177](../scripts/cycle-routing.test.cjs#L177) · `D13 禁止拆分、没有进度凭据或只剩依赖链时按原顺序执行` |
| D14 → CMD | 实线 | — | `stage` → `bindTurn` | **条件**　分段交付也要预先绑定顺序与接收端。用例核对一次执行只产生一次对应的交接。 [cycle-routing · L152](../scripts/cycle-routing.test.cjs#L152) · `CMD 先确定当前执行顺序再发指令，中间切换权限或暗换交付端都无效` |
| D15 → I7 | 实线 | 产生新增或变化方案 | `selectDesign` → `qualify` | **条件**　新增或修补后的设计重新核验。列绑定用例检查两轮推演都覆盖了全部步骤，之后再用实际输入验证。 [v4-decision · L82](../scripts/v4-decision.test.cjs#L82) · `I5、D10、D16、D15、I7 只补足唯一可证的列绑定，随后正式运行并验证真实输出` |
| D15 → D18 | 实线 | 达到等待上限 | `selectDesign` → `before` | **条件**　到达可选等待上限后检查是否已有可交付方案。迟到的提案不能替换先前通过的设计。 [cycle-choice · L108](../scripts/cycle-choice.test.cjs#L108) · `T6 有本机方案时可选推理只用首次余量，质量优先和无方案时保留深度预算` |
| D16 → D15 | 实线 | 能够 | `before` → `selectDesign` | **条件**　首次响应后只要总时限仍有余量就继续补足。用例对比完整运行和临近时限时的暂停。 [cycle-decision · L58](../scripts/cycle-decision.test.cjs#L58) · `D16 首次响应后仍可补足，只有临近完成时限且允许独立交付才提前暂停` |
| D16 → D17 | 实线 | 不能 | `before` → `independent` | **条件**　无法按时完成时，逐个排除仍依赖待办分支的视图。只考虑已核验且独立可见的结果。 [cycle-decision · L41](../scripts/cycle-decision.test.cjs#L41) · `D15–D17 只交付与所有待办分支都独立的可见结果，不提交缓存或完成证据` |
| D17 → D14 | 实线 | 存在 | `independent` → `stage` | **条件**　允许部分交付时，只返回与全部待办分支独立的结果。该路径不发布正式缓存或完整成功记录。 [cycle-decision · L41](../scripts/cycle-decision.test.cjs#L41) · `D15–D17 只交付与所有待办分支都独立的可见结果，不提交缓存或完成证据` |
| D17 → D19 | 实线 | 不存在 | `independent` → `DeliveryPause` | **条件**　没有可交付的独立结果时暂停。用例核对限时暂停不签发成功凭据，也不归因于能力失败。 [cycle-decision · L109](../scripts/cycle-decision.test.cjs#L109) · `正式平台的限时暂停没有成功凭据、失败归因或可采纳的建议` |
| D18 → D12 | 实线 | 存在 | `before` → `selectDesign` | **条件**　可选模型超时但已有合格设计时返回原设计。用例核对当次时限与实际选择。 [cycle-choice · L79](../scripts/cycle-choice.test.cjs#L79) · `D11 模型明确超时不覆盖已有设计，依据剩余时间和等待偏好动态调权` |
| D18 → D17 | 实线 | 不存在 | `before` → `independent` | **条件**　缺少完整方案时再查拆分许可及分支独立性。若已明确取消，直接结束，不返回部分结果。 [cycle-decision · L68](../scripts/cycle-decision.test.cjs#L68) · `D18–D19 缺少许可或没有独立分支时停止，显式中止优先于拆分` |
| D19 → W | 实线 | — | `DeliveryPause` → `quiet` | **条件**　暂停后不依据本次未完成的运行发起采纳建议。用例核对没有成功回执和学习记录。 [cycle-decision · L109](../scripts/cycle-decision.test.cjs#L109) · `正式平台的限时暂停没有成功凭据、失败归因或可采纳的建议` |
| CMD → A1 | 实线 | — | `bindTurn` → `answer` | **条件**　问答由本轮专属回执控制停止。旧回执不能取消下一个问题，活动摘要也不暴露回执内容。 [v4-question · L52](../scripts/v4-question.test.cjs#L52) · `P0 仅本轮随机回执能停止问答，后一个问题和其他场景不受影响` |
| CMD → A2 | 实线 | — | `bindTurn` → `ResourceSessions` | **条件**　桌面桥未返回、同步超时或请求被中止时，只回收该次资源会话一次。用例没有重复调用确认框。 [v4-source-time · L157](../scripts/v4-source-time.test.cjs#L157) · `A2 桌面桥无回执或同步迟到，回收本次租约一次，不复用对话框预算` |
| CMD → A3 | 实线 | — | `bindTurn` → `PlatformService` | **条件**　将用户目标转换为带依赖关系的模块设计。用例检查同一数据流上的独立数值视图与后续修改。 [platform-back · L32](../scripts/platform-back.test.cjs#L32) · `A free-form goal produces a composed dataflow with independent numeric projections` |
| CMD → A4 | 实线 | — | `bindTurn` → `registry` | **条件**　宿主调用仅限当前登记且仍有效的能力。用例覆盖单次桌面确认和失效条目被拒绝。 [platform-opt-back · L70](../scripts/platform-opt-back.test.cjs#L70) · `真实目录、启用的软件、隔离工坊和资料库经过原生单次确认，失效条目不可运行` |
| CMD → A5 | 实线 | — | `bindTurn` → `createAndVerifySandboxedTool` | **条件**　Canvas 仅为本轮独立核验通过的工具显示验证记录。存档副本、修改版或停止后的工具不沿用记录。 [v4-delivery · L403](../scripts/v4-delivery.test.cjs#L403) · `Canvas 仅本轮通过独立目标验证的工具显示通过记录，存档、换版与紧急停止不能复用` |
| CMD → W | 实线 | 无需主动介入 | `bindTurn` → `quiet` | **条件**　安静模式或授权状态不明时不显示资源目录。用例核对取消等待后释放前台占用。 [v4-source-time · L84](../scripts/v4-source-time.test.cjs#L84) · `A2 安静状态或授权状态未知均不能显示目录，取消等待解除前台占用` |

## EXECUTION　服务执行与个人计算世界构建系统

| 连线 | 线型 | 原条件 | 起点与终点符号 | 核对说明与用例 |
| --- | --- | --- | --- | --- |
| A1 → B | 实线 | — | `answer` → `bindExecution` | **条件**　问答由自己的通道处理。用例在一次回答迟到时运行计划、清单、工作模块和画布，检查这些任务仍可独立完成。 [v4-gateway · L35](../scripts/v4-gateway.test.cjs#L35) · `TP1 迟到的问答不阻塞独立计划、清单、工作模块与画布，均经过正式服务校验` |
| A2 → B | 实线 | — | `ResourceSessions` → `bindExecution` | **条件**　按时限和来源可用性选择资源。用例在索引与偏好读取都挂起时，只返回经筛选的公共入口。 [v4-source-time · L31](../scripts/v4-source-time.test.cjs#L31) · `A2 受压下索引和偏好同时无响应，首轮仍给出经筛选的公开入口，过时索引无效` |
| A3 → B | 实线 | — | `PlatformService` → `bindExecution` | **条件**　模块从当前目录选择可组合步骤。检查建议不会运行工具，真正使用仍要依据绑定后的设计。 [platform-back · L240](../scripts/platform-back.test.cjs#L240) · `Runtime tools can be composed after matching real outcomes but cannot execute on inspection` |
| A4 → B | 实线 | — | `registry` → `bindExecution` | **条件**　即使类别和端口相同，也按软件登记身份分别记录反馈。用例核对升级后的版本不继承旧版评价。 [platform-opt-back · L189](../scripts/platform-opt-back.test.cjs#L189) · `同类别同端口的两个实际软件独立归因，批准、拒绝、升级与重启都不会串用` |
| A5 → B | 实线 | — | `createAndVerifySandboxedTool` → `bindExecution` | **条件**　QuickJS 自检与目标核验记录绑定同一工具对象。副本可单独运行，但不能继承通过标记，中断后原记录也失效。 [v4-delivery · L474](../scripts/v4-delivery.test.cjs#L474) · `Canvas 真实 QuickJS 自检与目标验证绑定同一工具，副本无标记且中断撤销旧证据` |
| B → BB1 | 实线 | — | `bindExecution` → `run` | **条件**　单步只调用登记的本机操作或明确获准的宿主能力。遇到不支持的目标，先向用户澄清。 [platform-back · L103](../scripts/platform-back.test.cjs#L103) · `Only bound local or approved tools run, and unsupported operations stay with the original host` |
| B → BB2 | 实线 | — | `bindExecution` → `execute` | **条件**　按设计中的输入关系依次运行组合步骤。用例检查同一份数据上的独立数值视图和修改后的操作序列。 [platform-back · L32](../scripts/platform-back.test.cjs#L32) · `A free-form goal produces a composed dataflow with independent numeric projections` |
| B → BB3 | 实线 | — | `bindExecution` → `buildMissing` | **条件**　已有清理步骤仍留下因间距而异的重复项时，可建议追加压缩空白和去重。用例核对先前的清理不会重复执行。 [v4-workflow-preparation · L262](../scripts/v4-workflow-preparation.test.cjs#L262) · `BB3 X11 OD appends a separately verified shortest workflow after a trusted trim without repeating or replacing it` |
| BB1 → C | 实线 | — | `run` → `bindTurn` | **直连**　即使调用已经开始，仍要复核实现、声明及权限。发生变更时停止交付，既不记录成功也不归为能力失败。 [v4-binding · L69](../scripts/v4-binding.test.cjs#L69) · `C / H2 运行中换实现、撤销声明或换权限均不交付，也不误记能力失败` |
| BB2 → C | 实线 | — | `execute` → `bindTurn` | **直连**　组合执行前逐步核对绑定的函数、验证器和许可。旧版通过的组合不能跳过本次检查或重复运行。 [v4-maintenance · L116](../scripts/v4-maintenance.test.cjs#L116) · `CMD / V6 一次性指令绑定实现与权限，换函数、换验证器、撤销或重复执行一律阻断` |
| BB3 → Q1 | 实线 | — | `buildMissing` → `start` | **条件**　按需构建有独立准入。用例拒收另一来源的配方、复制对象和表格行，未将这类候选加入九方向研究队列。 [v4-workflow-preparation · L285](../scripts/v4-workflow-preparation.test.cjs#L285) · `BB3 a normalized source has distinct admission and cannot import a split build or accept tabular rows` |
| C → C1 | 实线 | — | `bindTurn` → `assessmentEndpoint` | **条件**　合成测验需要单独确认。用例以受控模型通道检查两个共享并发名额，以及撤权后旧请求的结果被拒绝。 [v4-providers · L163](../scripts/v4-providers.test.cjs#L163) · `C3 合成评测须再次授权，并发调用共用两个名额，撤权后拒收旧结果` |
| C → C2 | 实线 | — | `bindTurn` → `create` | **条件**　宿主按本次申请逐页确认，最后一次明确允许后才可继续。所引用例验证中途取消不改变已保存模块。 [v4-platform-confirm · L147](../scripts/v4-platform-confirm.test.cjs#L147) · `确认须通过每页并最终允许，中途取消只中止当前操作` |
| C → C3 | 实线 | — | `bindTurn` → `installWorkDiscovery` | **条件**　用例核对云模型请求按引擎和目标取得授权。取消不发送，切换配置或隐私状态后要重新确认。资源发现另走独立入口。 [v4-providers · L107](../scripts/v4-providers.test.cjs#L107) · `C3 真实问答授权绑定引擎与目标，取消不发送，换服务或切换隐私重新询问` |
| C → C4 | 实线 | — | `bindTurn` → `bindExecution` | **条件**　生成建议后仍须复核采纳许可。用例检查撤权后无法凭旧建议编号继续，实际执行还需另行发起。 [cycle-integration · L336](../scripts/cycle-integration.test.cjs#L336) · `组合出现后撤权，即使旧建议标识仍在也不能采纳` |
| C1 → H | 实线 | — | `assessmentEndpoint` → `executeService` | **条件**　桌面服务接收已批准的参数，由相应执行器产生并核对结果。用例使用合成模型响应，只覆盖通道和交付流程。 [adaptive-back · L98](../scripts/adaptive-back.test.cjs#L98) · `Real service IPC, verified programs, route replacement, privacy and feedback` |
| C2 → H | 实线 | — | `create` → `executeService` | **条件**　宿主工具只处理已绑定的输入，返回结果还要通过模块检查。用例验证适配器调用，未启动外部应用。 [platform-back · L103](../scripts/platform-back.test.cjs#L103) · `Only bound local or approved tools run, and unsupported operations stay with the original host` |
| C3 → H | 实线 | — | `installWorkDiscovery` → `executeService` | **条件**　云模型通道用受控响应检查分段 UTF-8 和文本数组的解码，拒收超限、空白或错误响应。未连接外部服务。 [v4-providers · L218](../scripts/v4-providers.test.cjs#L218) · `C3 分段 UTF-8 和文本数组完整交付，超限、空正文、错误详情无法混入成功` |
| C4 → H | 实线 | — | `bindExecution` → `executeService` | **条件**　用户采纳并运行新版后，核对组合工具与独立分步结果一致。撤销后仍能恢复原目标和输出。 [v4-research · L243](../scripts/v4-research.test.cjs#L243) · `RE3→建议→采纳→运行→撤销，生成工具与独立分步实现一致，保留最初目标和原文` |
| H → H1 | 实线 | — | `executeService` → `verifyComparison` | **直连**　表格对照按原始行核对单位、数值、缺项与重名。即使汇总数相等，行级失配仍不能通过。 [v4-delivery · L85](../scripts/v4-delivery.test.cjs#L85) · `H1 对照保留单位、缺项、重名及行号，内部计数恰好平衡也必须逐项符合原表` |
| H → E | 虚线 | 执行记录、方案版本、耗时与实际结果 | `executeService` → `evaluate` | **直连**　将目标、执行版和交付状态关联到当前记录。用例核对只有明确反馈才会改变满意状态，执行成功不能代替确认。 [v4-context · L109](../scripts/v4-context.test.cjs#L109) · `U3 / N1 / N2 / M / L 工作模块原目标与执行版本相互关联，真正的确认才变更满意状态` |
| H1 → Y | 实线 | 通过 | `verifyComparison` → `Activities` | **条件**　研读结果须保留逐字原文。用例对正式服务、候选和预编译路径都检查了摘录，未验证用户是否满意。 [v4-delivery · L39](../scripts/v4-delivery.test.cjs#L39) · `H1 研读切分遇空格时真实服务、候选和预编译均保留逐字原文` |
| H1 → H2 | 实线 | 未通过 | `verifyComparison` → `ViewMismatch` | **直连**　无法核验的结果不交付，也不签发本轮回执。用例还核对没有沿用上次成功记录。 [v4-delivery · L226](../scripts/v4-delivery.test.cjs#L226) · `H2 无可验证结果时真实服务拒绝交付，不开回执，不保留之前的成功状态` |
| Y → U4 | 实线 | 继续自然使用 | `Activities` → `Workspace` | **条件**　在同一目标下可以继续调整或回退阅读与对照设置。用例核对操作回执不会被当作一次新的结果核验。 [v4-activity · L48](../scripts/v4-activity.test.cjs#L48) · `U5 / S / E 阅读与对照的真实设置回执维持同一目标，修改和回退不会充当新核验` |
| H2 → I | 虚线 | 目标有效且仍有时间 | `ViewMismatch` → `bindExecution` | **条件**　仍有时间且原请求有效时，可改用可独立验证的纯计算。用例在取消后检查未再尝试或交付。 [v4-delivery · L169](../scripts/v4-delivery.test.cjs#L169) · `H2 故障候选未通过原表核验，只可继续纯执行，取消后不得重试或交付` |
| H2 → D19 | 虚线 | 无法继续 | `ViewMismatch` → `DeliveryPause` | **条件**　已发出的宿主调用没有回音时暂停，撤销本轮资格并忽略迟到结果。用例核对没有重发调用或追加学习记录。 [v4-latency · L76](../scripts/v4-latency.test.cjs#L76) · `T7 已发出的宿主调用失联只暂停，撤销本轮授权，不重放后续动作` |
