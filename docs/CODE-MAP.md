# 架构节点与代码对照

从[目标架构图](target-architecture.mmd)选一个编号，在下表搜索该编号。第三列链接到实现文件，点开后查找紧随链接的符号。第四列给出测试脚本与完整用例名。要追踪下一步如何接收结果或在哪些条件下停止，按同一编号查看[连线表](EDGE-MAP.md)。

例如，排查工作模块的研究为何没有启动时，先看 B1 的领域授权，再查 B7 和 B8 的天数与方向，最后看 P0 可读取的当前能力。DATA 涉及两条独立路径。研究从按天汇总的结果中挑选问题，再由 P0 核对当前能力。桌面训练另按获准批次筛选学习和验收样本。批次索引不会传给 P0，也不会传给 RE1 的单轮内置样例分类实验。授权条件分别见[研究入口](V4-RESEARCH.md)和[本机训练](V4-TRAINING.md)。

| 标记 | 节点数 | 如何理解证据 |
| --- | ---: | --- |
| 场景 | 181 | 当前服务有对应实现。用例覆盖所述前提与分支，可能采用模拟宿主、受控时钟或合成输入。 |
| 实验 | 31 | 结果限于指定样例、算法或工作流。交给前台使用前仍需核对版本、适用条件与授权。 |
| 部分 | 0 | 只找到目标的一部分实现或替代指标。 |
| 分立 | 0 | 各自存在实现，尚无把相关步骤接起来的用例。 |

在仓库根目录运行以下命令，核对 212 个节点、336 条连线、源码符号与测试位置。

```sh
node --test scripts/cycle-trace.test.cjs
node scripts/verify-evidence.cjs --index
```

这两条命令检查索引。需要执行所引用的测试时，在已安装项目依赖的环境运行 `npm run verify:evidence`。该命令先构建桌面端，再由[核对脚本](../scripts/verify-evidence.cjs)运行相关测试文件，检查失败、跳过和未执行的引用。一个用例可以同时覆盖多个节点和连线，引用总数不能当作用例数。

## HUMAN　人的个人计算世界

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| U0 | 场景 | [Haven.tsx](../src/platform/Haven.tsx) · `Haven` | [v4-memory](../scripts/v4-memory.test.cjs) · `an actual home decline leaves manual picks visible and applies only an explicitly retained tool` | **进入个人计算世界**　首页可以按手动选择摆放工具。拒绝推荐后，组件用例仍能打开手选工具，整理清单时只套用用户明确保留的规则。 |
| U1 | 场景 | [home.ts](../src/lib/service/home.ts) · `homeOffer` | [service-agent](../scripts/service-agent.test.cjs) · `首次一个探索邀请，拒绝后不再重复，手动布置优先` | **首次进入与自由探索**　没有优先任务、手动布置、已有工具或拒绝记录时，按首页场景挑选一项邀请。快照读取失败时保持安静。 |
| U2 | 场景 | [BeanHelp.tsx](../src/platform/BeanHelp.tsx) · `BeanHelp` | [v4-activity](../scripts/v4-activity.test.cjs) · `U2 / N / S 明确规划记录已验证的任务类型，不把用户已表达的目标归为探索` | **已有需求与自然表达**　帮助面板接收请求。用例从规划结果核对活动记录，记录已识别的任务类别，完成状态仍为未知，未保存原话。 |
| U3 | 场景 | [Studio.tsx](../src/platform/generated/Studio.tsx) · `Library` | [platform-back](../scripts/platform-back.test.cjs) · `Independent revisions, interrupted edits, undo, save and reload never retain raw inputs` | **继续使用已有成果**　从已保留的模块列表选择设计。用例经过服务的保存、读取与再执行路径，重开后需要重新提供本次输入。 |
| U4 | 场景 | [Workspace.tsx](../src/platform/generated/Workspace.tsx) · `Workspace` | [v4-activity-front](../scripts/v4-activity-front.test.cjs) · `U4 / U5 / S / E 双语回执和真实表格视图同步，撤权后不再展示版本` | **自然交互与实际使用**　工作区随修订和撤销更新表格及版本回执。受控窗口用例检查中英文显示和撤权后撤下版本信息。 |
| U5 | 场景 | [Workspace.tsx](../src/platform/generated/Workspace.tsx) · `accept` | [v4-entry-front](../scripts/v4-entry-front.test.cjs) · `工作模块里的暂停与结束通过原按钮确认，不转发给问答、覆盖草稿或复用失效意图` | **产生需求、修改需求、调整、保留或放弃**　工作区接收有效修订并绑定版本。明确的暂停或结束意图交给原有按钮确认，取消操作保留草稿。 |
| U6 | 场景 | [serviceAgent.ts](../src/lib/serviceAgent.ts) · `application` | [v4-context](../scripts/v4-context.test.cjs) · `U6 / R0–R7 真实宿主操作持有前台占用，只关联获准的类别，切换档案不接收迟到结果` | **个人计算环境与行为变化**　宿主原生操作执行期间持有前台名额。受控用例切换档案后，原操作收到中止信号，迟到结果不再写入活动记录。 |

## PERCEPTION　统一行为感知与信息获取

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| R0 | 场景 | [access.ts](../src/lib/service/access.ts) · `serviceAccess` | [v4-context](../scripts/v4-context.test.cjs) · `R0 / V2 受限、敏感和过期请求不留下会话记录，不能在请求上伪造审查状态` | **采集授权与隐私边界**　请求一旦进入受限状态，本轮便不能靠放宽设置重新取得权限。宿主拒绝由请求自行填入目标或评价状态。 |
| R1 | 场景 | [intake.ts](../src/platform/help/intake.ts) · `intake` | [cycle-intake](../scripts/cycle-intake.test.cjs) · `R0 → R1 → R5 语音仅追加草稿，显式发送时文本、附上选段、文件按通道归一` | **多模态信息接收**　语音识别结果先追加到草稿。发送时分别读取正文、用户附上的选段和所选文件，未获准时跳过读取。 |
| R2 | 场景 | [serviceAgent.ts](../src/lib/serviceAgent.ts) · `application` | [v4-activity](../scripts/v4-activity.test.cjs) · `U6 / R2 / R6 / S 同名目录、复选、顺序、重开、关闭、失效按真实主机授权隔离` | **交互与应用事件获取**　服务接收受支持的宿主操作及目录交付信息。取消选择不会生成目录活动，同名目录按实际授权分别关联。 |
| R3 | 场景 | [activity.ts](../src/lib/service/cycle/activity.ts) · `receive` | [v4-context](../scripts/v4-context.test.cjs) · `S / E / K / W / T 按任务关联正式交付、使用与反馈，停止后不再自动介入` | **执行记录与成果跟踪**　服务按请求类型接收执行回执和后续反馈。核验通过先记为已交付，用户回答后才更新需求是否解决。 |
| R4 | 场景 | [device.ts](../src/lib/service/cycle/device.ts) · `DeviceLoad` | [cycle-timing-review](../scripts/cycle-timing-review.test.cjs) · `T3、TP3、TP4 在 CPU 恰好达到阈值时推迟作业，95% 达到最大压力` | **个人计算环境状态感知**　从主机汇总计数计算 CPU 与内存压力，取较高值。模拟计数覆盖调度阈值，CPU 忙碌率到 95% 时压力为 1。 |
| R5 | 场景 | [ingress.ts](../src/lib/service/cycle/ingress.ts) · `eventOf` | [cycle-ingress](../scripts/cycle-ingress.test.cjs) · `统一事件只保留调度和版本属性，P0、轮询及预计算不争用前台名额` | **统一事件标准化**　将命令归为不可变的调度事件，携带范围、阶段、版本与时刻等属性。事件本身不携带任务标识或输入正文。 |
| R6 | 场景 | [activity.ts](../src/lib/service/cycle/activity.ts) · `Activities` | [v4-activity](../scripts/v4-activity.test.cjs) · `U6 / R2 / R6 / S 同名目录、复选、顺序、重开、关闭、失效按真实主机授权隔离` | **时间、任务、对象与目标关联**　用目录授权对象和修订号关联活动，按有效期清理。同名、重开和关闭用例检查不同授权之间不会串用记录。 |
| R7 | 场景 | [activity.ts](../src/lib/service/cycle/activity.ts) · `module` | [v4-context](../scripts/v4-context.test.cjs) · `S / E / K / W / T 按任务关联正式交付、使用与反馈，停止后不再自动介入` | **当前行为与上下文理解**　按工作模块任务标识更新当前活动。正式运行、反馈和暂停分别更新或移除记录，后续状态取自该任务回执。 |

## NEED　需求引擎

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| N | 场景 | [planner.ts](../src/lib/service/platform/planner.ts) · `plan` | [v4-goals](../scripts/v4-goals.test.cjs) · `夹杂未知、无法绑定或不唯一的要求时整轮澄清，不能由模型凑足一部分` | **需求引导、创造、发现与理解**　规划器逐项核对请求与可用操作。混入未知要求、缺少绑定或有多种解释时，整轮返回澄清提示。 |
| J | 场景 | [intent.ts](../src/platform/generated/intent.ts) · `moduleControl` | [v4-entry-routing](../scripts/v4-entry-routing.test.cjs) · `暂停、拒绝和结束仅匹配完整命令，不误认疑问、否定、指定步骤修改或复合操作` | **当前需求是否发生变化**　对整句识别暂停、拒绝和结束。涉及疑问、否定、步骤修改或复合动作时，不能仅凭一个关键词终止任务。 |
| N1 | 场景 | [platform.ts](../src/lib/service/platform/platform.ts) · `switchTo` | [cycle-evidence](../scripts/cycle-evidence.test.cjs) · `新增建议步骤保留最初目标，修改目标另立版本，撤销仅恢复历史目标` | **建立或更新需求**　明确修改目标时建立新的目标版本。采纳附加步骤沿用原目标，撤销从历史版本恢复对应目标。 |
| N2 | 场景 | [platform.ts](../src/lib/service/platform/platform.ts) · `switchTo` | [cycle-integration](../scripts/cycle-integration.test.cjs) · `P4 只提出已验证的组合，采纳保留初始目标，撤销恢复并抑制重复邀请` | **维持原有需求**　通过验证的组合先作为建议展示。用户采纳才产生新设计，原先要交付的视图保持不变，撤销后抑制重复邀请。 |
| N3 | 场景 | [ingress.ts](../src/lib/service/cycle/ingress.ts) · `isServiceControl` | [v4-entry-front](../scripts/v4-entry-front.test.cjs) · `工作模块里的暂停与结束通过原按钮确认，不转发给问答、覆盖草稿或复用失效意图` | **停止相关行动**　入口把取消和暂停等控制操作从普通请求中分出。工作区用例要求用户通过对应按钮确认，未确认时不结束任务。 |
| N4 | 场景 | [home.ts](../src/lib/service/home.ts) · `homeOffer` | [service-agent](../scripts/service-agent.test.cjs) · `首次一个探索邀请，拒绝后不再重复，手动布置优先` | **探索与引导**　可邀请时，工作室对应创作，月亮场景对应专注，城市场景对应媒体。手选工具优先，拒绝后保留手选入口。 |
| S | 场景 | [evidence.ts](../src/lib/service/platform/evidence.ts) · `bindGoal` | [v4-context](../scripts/v4-context.test.cjs) · `U3 / N1 / N2 / M / L 工作模块原目标与执行版本相互关联，真正的确认才变更满意状态` | **当前需求、目标版本与用户状态**　绑定设计版本、目标时间和预期视图来源。工作区可以沿用同一目标执行新版本，用户评价另行记录。 |

## EVAL　服务效果评估引擎

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| E | 场景 | [evidence.ts](../src/lib/service/platform/evidence.ts) · `evaluate` | [cycle-evidence](../scripts/cycle-evidence.test.cjs) · `目标、方案与用户评价独立关联，回执只能确认一次且不包含材料` | **关联原始目标、方案版本、执行记录与实际成果**　每次正式执行记录目标版本、方案来源、尝试次数和交付数量。同一运行的评价只能确认一次，汇总不含输入材料。 |
| E1 | 场景 | [evidence.ts](../src/lib/service/platform/evidence.ts) · `evaluate` | [v4-goals-front](../scripts/v4-goals-front.test.cjs) · `Studio 实际输入、两项交付、独立材料、修订与未覆盖请求` | **预期目标与实际效果对比**　按原目标逐个核对已释放且通过检查的视图。工作室用例覆盖两项交付、分别输入材料、改目标和无法覆盖的请求。 |
| K | 场景 | [evidence.ts](../src/lib/service/platform/evidence.ts) · `answer` | [cycle-integration](../scripts/cycle-integration.test.cjs) · `前台只确认本任务本版本最近一次核验的结果，隐藏建议不表示需求满足` | **原有需求是否满足**　只接收当前任务、当前版本最近一次可评价运行的回答。关闭建议或采用旧运行编号，都不能把状态改为已满足。 |
| F1 | 场景 | [comparison.ts](../src/lib/service/platform/comparison.ts) · `EffortWindow` | [v4-research-initiative](../scripts/v4-research-initiative.test.cjs) · `F1 明示省事程度独立于解决情况，同版两次完整交付才可回答，跳过不触发额外读取` | **体验是否改善**　同日、同版本的前台任务在研究权限和汇总证据仍匹配时，连续完整交付两次才可比较省事程度。跳过比较仍可回答是否解决。 |
| F2 | 场景 | [evidence.ts](../src/lib/service/platform/evidence.ts) · `evaluate` | [cycle-evidence](../scripts/cycle-evidence.test.cjs) · `部分交付只统计实际释放的视图，首次技术失败与用户主动纠正分开计数` | **服务方案是否有效**　已核验但未返回给用户的分支不计入交付。两项目标只释放一项时记为部分交付，不能提交满意评价。 |
| F3 | 场景 | [evidence.ts](../src/lib/service/platform/evidence.ts) · `evaluate` | [v4-research-initiative](../scripts/v4-research-initiative.test.cjs) · `F3 → G3 → P1 部分交付后重试和未交付后重试分开归因，不能代替用户报告` | **是否存在能力缺口**　重试成功时，分别标记上一次是部分交付还是执行失败。该标记用于解释恢复过程，用户是否满意仍待回答。 |
| M | 场景 | [platform.ts](../src/lib/service/platform/platform.ts) · `PlatformService` | [platform-back](../scripts/platform-back.test.cjs) · `Independent revisions, interrupted edits, undo, save and reload never retain raw inputs` | **保留成果与持续使用**　可保留修订后的模块并重新打开。服务用例覆盖中断、撤销与保存，持久化设计不带运行中填写的原始材料。 |
| L | 场景 | [evidence.ts](../src/lib/service/platform/evidence.ts) · `correcting` | [cycle-evidence](../scripts/cycle-evidence.test.cjs) · `已解决后同方案保持静默，主动纠正后重新核对，未回答的新一轮保持未知` | **是否需要进一步介入**　用户明确反馈未满足时进入调整状态，下次执行记作纠正。重新完整交付后，解决状态仍待用户确认。 |
| W | 场景 | [evidence.ts](../src/lib/service/platform/evidence.ts) · `quiet` | [v4-context](../scripts/v4-context.test.cjs) · `S / E / K / W / T 按任务关联正式交付、使用与反馈，停止后不再自动介入` | **静默观察与等待**　已解决的方案重复执行时保持安静。模块停止后撤下该任务的活动记录，停止操作本身不产生满意评价。 |
| G1 | 场景 | [platformMemory.cjs](../electron/platformMemory.cjs) · `preferences` | [v4-memory](../scripts/v4-memory.test.cjs) · `negative votes suppress inference but keep manually pinned recipes available for all 31 masks` | **体验反馈与偏好变化**　负面反馈会压低推断出的做法。枚举 31 种非空步骤组合的用例确认，用户手动保留的规则仍可选用。 |
| G2 | 场景 | [improve.ts](../src/lib/service/platform/improve.ts) · `record` | [service-agent](../scripts/service-agent.test.cjs) · `跨日导出同组步骤才复用，冲突停止推断，失败降低推荐并保留用户明确选择` | **成功经验与失败经验**　在不同日期导出一致的清单步骤后才可形成复用建议。记录相冲突时停止推断，用户明确保留的选择仍有效。 |
| G3 | 场景 | [observation.ts](../src/lib/service/cycle/lab/observation.ts) · `bindObservation` | [v4-research-initiative](../scripts/v4-research-initiative.test.cjs) · `G3 用户纠正和费事评价仅进一次同版已获准研究，跳过或撤权不给技术故障投票` | **问题归因与能力缺口**　只把同版本的纠正或费事反馈交给一次获准研究。跳过、撤权和缺少回执均不能补作一次故障报告。 |
| T | 场景 | [evidence.ts](../src/lib/service/platform/evidence.ts) · `evaluate` | [cycle-evidence](../scripts/cycle-evidence.test.cjs) · `已解决后同方案保持静默，主动纠正后重新核对，未回答的新一轮保持未知` | **是否满足重新介入条件**　按上次状态区分首次、重复、纠正和重试。未完整交付时允许重试，已解决后重复运行不主动恢复建议。 |

## SCHEDULE　动态时间与计算资源调度系统

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| T1 | 场景 | [sceneTime.ts](../src/lib/service/cycle/sceneTime.ts) · `workload` | [v4-time](../scripts/v4-time.test.cjs) · `T1–T5 不扫描正文指令，按实际工作量和已核验的明确保留规则动态收紧原预算` | **任务复杂度与紧迫程度**　用输入规模及操作数量估计工作量。大材料或多步骤影响完成预算，正文里的催促字样不会缩短等待时间。 |
| T2 | 场景 | [pace.ts](../src/lib/service/cycle/pace.ts) · `goalPace` | [v4-time](../scripts/v4-time.test.cjs) · `T2 显式请求紧迫度和真实纠正意图改变等待上限，不把材料内容当作节奏指令` | **用户当前状态与等待偏好**　从目标开头识别明确的紧迫要求。用例比较普通请求、紧急请求和纠正后的等待上限，材料内容不参与指令识别。 |
| T3 | 场景 | [device.ts](../src/lib/service/cycle/device.ts) · `DeviceLoad` | [cycle-timing](../scripts/cycle-timing.test.cjs) · `仅读取汇总值，限制采样频率，跨长空档和重置不沿用旧 CPU 负载` | **设备状态与计算资源**　采样至少间隔 500 毫秒。CPU 差值要求两次计数可比且相隔不超过 5 秒，重置后需重新积累样本。 |
| T4 | 场景 | [cache.ts](../src/lib/service/cycle/cache.ts) · `matching` | [cycle-routing](../scripts/cycle-routing.test.cjs) · `D3–D5 原设计的可复用分支优先于更短的冷计算，未修改的全量命中不再比较` | **已有能力与方案准备程度**　按当前设计、操作和输入匹配可复用步骤。受控分支用例中，改动一处保留两步复用，全量命中时只比较原方案。 |
| T5 | 场景 | [scheduler.ts](../src/lib/service/cycle/scheduler.ts) · `budgetFor` | [cycle-scheduler](../scripts/cycle-scheduler.test.cjs) · `complexity, urgency, pressure and readiness affect bounded waits` | **动态确定时间与计算预算**　按步骤数、紧迫度、压力与准备程度确定两道期限。该函数的首次结果预算不超过 600 毫秒，之后的完成预算最多再加 8,500 毫秒。 |
| T6 | 场景 | [decision.ts](../src/lib/service/cycle/decision.ts) · `receipt` | [cycle-routing](../scripts/cycle-routing.test.cjs) · `T6、T7 比较原始单调时间，恰好达标与晚到四分之一毫秒可区分` | **首次有效服务时间预算**　回执用未取整的单调时间判断首次结果是否按时。受控时钟能区分刚好到达期限与超出 0.25 毫秒。 |
| T7 | 场景 | [window.ts](../src/lib/service/cycle/window.ts) · `ExecutionWindow` | [v4-host-clock](../scripts/v4-host-clock.test.cjs) · `T6/T7 原生授权单独计时，保留墙钟和原计算额度，未注入第二次授权` | **完整任务完成时间预算**　原生确认等待单独计时，回执同时保留墙钟耗时与计算耗时。用例只允许计入一次有效确认。 |
| T8 | 场景 | [scheduler.ts](../src/lib/service/cycle/scheduler.ts) · `ServiceScheduler` | [v4-background-time](../scripts/v4-background-time.test.cjs) · `T9 动态收紧后台运行时间，老回调不能取消同名新任务` | **后台研究与提前计算预算**　后台作业按剩余时间和调度条件继续或中止。用例让旧回调迟到，验证它不能取消后来提交的同名作业。 |
| T9 | 场景 | [scheduler.ts](../src/lib/service/cycle/scheduler.ts) · `ServiceScheduler` | [cycle-timing](../scripts/cycle-timing.test.cjs) · `中度压力仅推迟 P4，高压同时推迟 P3，P2、前台与停止不排队` | **动态优先级与计算资源调度**　压力达到 0.55 时推迟 P4，达到 0.8 时也推迟 P3。P2 不受这两个阈值限制，仍要等前台让出执行机会。 |
| TP0 | 场景 | [ingress.ts](../src/lib/service/cycle/ingress.ts) · `isServiceControl` | [v4-maintenance](../scripts/v4-maintenance.test.cjs) · `TP0 同领域的长期暂停在写入确认前阻断旧建议，失联后只由已确认的恢复解锁` | **P0 取消、撤权与安全维护**　取消和撤权按控制操作处理。同领域长期暂停在写入确认前就阻断旧建议，写入失联后须经确认恢复。 |
| TP1 | 场景 | [ingress.ts](../src/lib/service/cycle/ingress.ts) · `acquire` | [v4-context](../scripts/v4-context.test.cjs) · `U6 / R0–R7 真实宿主操作持有前台占用，只关联获准的类别，切换档案不接收迟到结果` | **P1 即时需求与实际执行**　普通前台请求取得调度名额，执行中的宿主操作会推迟后台工作。画布构建由开始和结束共同管理一次占用。 |
| TP2 | 场景 | [decision.ts](../src/lib/service/cycle/decision.ts) · `prepare` | [v4-adaptive-links](../scripts/v4-adaptive-links.test.cjs) · `O1→O4 只有显式未满足触发 P2，前台占用期间不得运行，之后先于跨任务的 P3` | **P2 当前使用困难与体验改善**　用户明确回答未满足后，当前方案可按 P2 准备。前台忙时暂缓，释放后优先于其他任务的 P3 准备。 |
| TP3 | 场景 | [precompute.ts](../src/lib/service/cycle/precompute.ts) · `precompute` | [cycle-cache](../scripts/cycle-cache.test.cjs) · `P3 提前试算，首次运行直接命中，改动仅影响下游` | **P3 潜在需求与提前计算**　在允许试算的设计上预先计算结果。用例首次运行命中三步，改变输入后只复用仍匹配的独立步骤。 |
| TP4 | 场景 | [program.ts](../src/lib/service/cycle/lab/program.ts) · `ResearchProgram` | [v4-background-time](../scripts/v4-background-time.test.cjs) · `TP4 研究运行中被新的前台需求打断，状态和未完成的验证一起作废` | **P4 长期研究与自主进化**　空闲时运行获准的研究。受控调度用例插入新前台请求后，研究停止并丢弃尚未完成的验证。 |

## FILTER　独立学习数据筛选系统

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| B0 | 场景 | [admission.ts](../src/lib/service/platform/admission.ts) · `qualifyStudy` | [cycle-program](../scripts/cycle-program.test.cjs) · `真实调度入口绑定运行凭据，独立授权且不向研究程序或日志泄露正文` | **待处理的学习信息**　将前台运行凭据与当前方案、待评价回执核对。凭据无效时直接拒绝请求，连训练确认也不会发起。 |
| B1 | 场景 | [admission.ts](../src/lib/service/platform/admission.ts) · `qualifyStudy` | [v4-research](../scripts/v4-research.test.cjs) · `B1–B8、RE1 授权前不取样，两个入口拒绝互换用途，训练和验收按批次独立` | **是否具有对应学习授权**　先确认主领域获准研究，再核对其他参与领域。单轮分类训练另需本人明确允许，确认后还要重新检查权限和前台状态。 |
| BX1 | 场景 | [improve.ts](../src/lib/service/platform/improve.ts) · `researchAllowed` | [cycle-research](../scripts/cycle-research.test.cjs) · `无授权不读取学习数据，无效、冲突与含额外字段的快照被过滤` | **禁止进入学习系统**　仅当持久记录和研究均开启且该领域未暂停时才读取研究样本。任一条件缺失时跳过取样。 |
| B2 | 场景 | [filter.ts](../src/lib/service/cycle/research/filter.ts) · `qualifyData` | [cycle-program](../scripts/cycle-program.test.cjs) · `真实调度入口绑定运行凭据，独立授权且不向研究程序或日志泄露正文` | **提取最小必要信息**　只接受采纳、拒绝、失败和天数四个自有数值字段。研究得到问题方向和分级等信息，不接收用户的任务正文。 |
| B3 | 场景 | [filter.ts](../src/lib/service/cycle/research/filter.ts) · `trainingLabels` | [v4-research-training](../scripts/v4-research-training.test.cjs) · `真实训练入口只将批内编号和角色交给独立筛选器，候选失败不触发切换` | **隐私过滤与数据脱敏**　宿主在每批内把归一化后的相同文本映射为相同编号。筛选器只见编号、角色和许可标志，手动专用样本仅允许用于 `trainNext`。 |
| B4 | 场景 | [lessons.ts](../src/lib/service/cycle/lab/lessons.ts) · `service` | [cycle-lessons](../scripts/cycle-lessons.test.cjs) · `先检查权限，再检查问题、完整性及附加字段，拒绝时不保留本轮或上一轮` | **数据真实性与完整性检查**　核对汇总对应的问题、目标与方案版本、视图数量和计时字段。缺项、夹带未定义字段或权限失效时，作废本轮上下文。 |
| B5 | 场景 | [filter.ts](../src/lib/service/cycle/research/filter.ts) · `Evidence` | [cycle-research](../scripts/cycle-research.test.cjs) · `去重、取消、限额和撤权覆盖排队中与已准入的策略` | **重复、噪声与无效数据过滤**　以三类结果计数构成的键去重，最多接收 32 种汇总。相同方向只保留较高优先级，不把重叠快照相加。 |
| B6 | 场景 | [lessons.ts](../src/lib/service/cycle/lab/lessons.ts) · `plan` | [v4-research](../scripts/v4-research.test.cjs) · `Q1–Q8 完整研究按版本一次交接，跨任务、复制、停止和同方向证据变化均失效` | **数据关联与上下文整理**　把已筛选的方向与目标版本、当前方案和运行情况配对。同一份研究结果只能在有效范围内交接一次，跨任务或复制后无效。 |
| B7 | 场景 | [filter.ts](../src/lib/service/cycle/research/filter.ts) · `qualifyData` | [v4-research](../scripts/v4-research.test.cjs) · `B1–B8、RE1 授权前不取样，两个入口拒绝互换用途，训练和验收按批次独立` | **是否具有学习价值**　三类结果必须合计为 2 至 30 个有效日，且其中一类严格过半。天数过少、计数矛盾或没有多数时不提出研究方向。 |
| BX2 | 场景 | [filter.ts](../src/lib/service/cycle/research/filter.ts) · `qualifyData` | [cycle-return](../scripts/cycle-return.test.cjs) · `V6 合成方法获得准入后，本次学习样本失效会取消已有策略和待处理研究` | **排除无效学习数据**　使用前重新筛选证据。当前样本失效后，受控用例检查既有策略被撤下、待处理研究取消、工作流检查数归零。 |
| B8 | 场景 | [filter.ts](../src/lib/service/cycle/research/filter.ts) · `qualifyData` | [v4-research](../scripts/v4-research.test.cjs) · `B1–B8、RE1 授权前不取样，两个入口拒绝互换用途，训练和验收按批次独立` | **学习数据分类与价值分级**　失败占多数时检验输入约束，拒绝占多数时检验意图，采纳占多数时检验延续性。同类结果至少 3 天且占比不低于 75% 才标为重复。 |
| DATA | 场景 | [filter.ts](../src/lib/service/cycle/research/filter.ts) · `qualifyTrainingBatch` | [v4-research-training](../scripts/v4-research-training.test.cjs) · `真实训练入口只将批内编号和角色交给独立筛选器，候选失败不触发切换` | **经过筛选的有效学习数据集**　独立筛选器为 6 至 24 条学习样本和 2 至 24 条验收样本分别返回批内索引，拒绝重复问题、重复学习答案和跨组答案重叠。用例以替身训练器核对分组及失败后不切换版本。 |

## EVOLUTION　自进化 Agent · 面向整个个人计算平台的自主研究与创新

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| P0 | 场景 | [library.ts](../src/lib/service/cycle/library.ts) · `serviceInventory` | [v4-library](../scripts/v4-library.test.cjs) · `PREF / LIB → SYS → P0 现场重验的竞争读数、可复用版本影响研究次序，撤销后不复用` | **理解当前系统能力与局限**　根据本次能力目录统计可用操作。研究只读取一次路线是否就绪、是否有准入方法两个标志，撤销后不能靠旧回执调整顺序。 |
| P1 | 实验 | [lessons.ts](../src/lib/service/cycle/lab/lessons.ts) · `plan` | [v4-research-initiative](../scripts/v4-research-initiative.test.cjs) · `F3 → G3 → P1 部分交付后重试和未交付后重试分开归因，不能代替用户报告` | **经验提取与深层问题归因**　用恢复记录区分部分交付后的重试和完全失败后的重试。两种经历可改变实验顺序，不能据此认定用户反馈过问题。 |
| P2 | 实验 | [observation.ts](../src/lib/service/cycle/lab/observation.ts) · `takeObservation` | [v4-research-initiative](../scripts/v4-research-initiative.test.cjs) · `P2 → TECH 重复的本地清单自动增加一次四组独立对照，验收结论只影响同版下一轮` | **主动发现问题与潜在改进机会**　只读取一次与本轮绑定的观察。重复的本地清单任务可增加一组四路对照，结论限于同一版本后续研究。 |
| P3 | 实验 | [workflow.ts](../src/lib/service/cycle/research/workflow.ts) · `buildMissing` | [cycle-build](../scripts/cycle-build.test.cjs) · `按缺口构建最短方案，版本、许可身份、回放与会话隔离` | **探索已有解决方式之外的新可能性**　当清单清理遇到空白处理缺口时，在去边空白、压缩空白和去重之间寻找最短组合。用例检查拆行来源、独立回放和授权对象绑定。 |
| P4 | 实验 | [trials.ts](../src/lib/service/cycle/lab/trials.ts) · `propose` | [cycle-engines](../scripts/cycle-engines.test.cjs) · `changing unseen labels changes the replay score only` | **提出研究假设与创新方案**　研究方向、问题和轮次决定可搜索的候选。受控实验只改变留出标签，开发候选保持不变，回放得分随之变化。 |
| P5 | 场景 | [lessons.ts](../src/lib/service/cycle/lab/lessons.ts) · `plan` | [cycle-lessons](../scripts/cycle-lessons.test.cjs) · `E1、S、SYS 与 X 的有效证据实际改变首个调度方向，报告只返回固定原因` | **确定研究目标、优先级与实验方案**　用交付情况、当前版本及可用能力调整九个方向的先后。用例检查首个实际调度方向和报告中的固定原因。 |
| P6 | 实验 | [program.ts](../src/lib/service/cycle/lab/program.ts) · `start` | [cycle-program](../scripts/cycle-program.test.cjs) · `真实调度入口绑定运行凭据，独立授权且不向研究程序或日志泄露正文` | **自主组织研究与实验**　调度器逐项执行已获准的实验。每次继续前复核授权、日期与剩余时间，报告只列研究进度和结果摘要。 |
| P7 | 实验 | [program.ts](../src/lib/service/cycle/lab/program.ts) · `better` | [v4-research-isolation](../scripts/v4-research-isolation.test.cjs) · `RE5 只在同一次受限试算共享同一份归一化，RE9 未命中提前退出且不增加扫描` | **分析实验结果与实际收益**　用候选与基线的分差除以样本总量衡量改善。清单实验还逐项比对输出、扫描量和调用量，不能据此推算真实耗时。 |
| P8 | 实验 | [program.ts](../src/lib/service/cycle/lab/program.ts) · `better` | [cycle-engines](../scripts/cycle-engines.test.cjs) · `a lost control case disqualifies a candidate despite an aggregate gain` | **研究是否达到预期目标**　开发和留出对照都要求净提高至少 5 个百分点。受测方向若破坏原本正确的对照样例，即使总分提高也会拒绝。 |
| P9 | 实验 | [program.ts](../src/lib/service/cycle/lab/program.ts) · `start` | [v4-research-isolation](../scripts/v4-research-isolation.test.cjs) · `RE4 提名前不读留出验收，独立验收失败保留开发得分并送回一次验证缺口` | **提交候选进化成果**　开发达标后才取留出样本独立复核。工作流实验拒绝未通过验收的组合，保留开发得分供解释。 |
| P10 | 实验 | [trials.ts](../src/lib/service/cycle/lab/trials.ts) · `canRetry` | [v4-research-isolation](../scripts/v4-research-isolation.test.cjs) · `P10 只有具有不同搜索空间或题组的方向才可重试，RE5 和 RE9 以真实扫描量或调用量对照` | **继续研究是否具有价值**　仅 RE1、RE2、RE3、RE6 和 RE8 可因首轮开发不足再试一次，还要满足时间限制。留出失败不用于调参。 |
| P11 | 实验 | [lessons.ts](../src/lib/service/cycle/lab/lessons.ts) · `settle` | [cycle-lessons](../scripts/cycle-lessons.test.cjs) · `独立回流筛选拒绝伪造分数、超时、授权拒绝、训练权重和未完成的重试` | **结束本次研究并保留经验**　只让符合格式的完整对照结果影响后续实验。伪造分数、超时、拒绝授权和仍待重试的记录不形成经验。 |

## OTHER　外部状态与证据

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| SYS | 场景 | [library.ts](../src/lib/service/cycle/library.ts) · `serviceInventory` | [v4-library](../scripts/v4-library.test.cjs) · `PREF / LIB → SYS → P0 现场重验的竞争读数、可复用版本影响研究次序，撤销后不复用` | **当前系统能力与运行状态**　按当前设计汇总可用本地与宿主操作、匹配数、有效路线和研究版本。准备提示不计作真实结果命中。 |
| TECH | 实验 | [paired.ts](../src/lib/service/cycle/lab/paired.ts) · `compareChecks` | [v4-research-initiative](../scripts/v4-research-initiative.test.cjs) · `P2 → TECH 重复的本地清单自动增加一次四组独立对照，验收结论只影响同版下一轮` | **经过筛选的技术知识与研究成果**　对 10 份合成清单各跑基线、复用、调整次序及两者并用四组，再重复核对。分别统计扫描与调用，不合并为耗时。 |
| MEMORY | 场景 | [memory.ts](../src/lib/service/cycle/memory.ts) · `serviceMemory` | [v4-memory](../scripts/v4-memory.test.cjs) · `execute reads exactly the requested service, detaches nested fields and never evaluates accessors` | **统一记忆与个人偏好**　按请求用途和领域挑选记忆字段，复制并冻结返回值。用例检查不会执行属性访问器或带入无关服务的偏好。 |
| MODEL | 场景 | [latency.ts](../src/lib/service/adaptive/latency.ts) · `deferForTime` | [v4-model-evidence](../scripts/v4-model-evidence.test.cjs) · `MODEL measures only repeated verified execution, respects the faster observation and allows recovery without inference` | **模型与工具实际能力评估**　同一路径连续两次已核验执行超时后，若剩余预算不超过两次中较短的耗时，暂缓该候选。观测过期可恢复尝试。 |

## RESEARCH　自主研究与能力创造引擎

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| RE0 | 实验 | [program.ts](../src/lib/service/cycle/lab/program.ts) · `start` | [cycle-program](../scripts/cycle-program.test.cjs) · `同一原始问题下跨九个方向逐轮比较，回放证据隔离，未授权不训练` | **根据研究目标动态调度已有引擎**　按同一个筛选问题调度九个方向，分别记录跳过、重试和通过。未单独确认训练时，RE1 记作阻止。 |
| RE1 | 实验 | [engines.ts](../src/lib/service/cycle/lab/engines.ts) · `experiment` | [v4-research](../scripts/v4-research.test.cjs) · `RE1 同一前台任务获得单轮训练确认后仅改变同分项先后，不改变执行结果和准入` | **本地模型训练与微调系统**　额外确认后才训练内置样例分类器。只在同来源、同优先级且同分的本地建议中调整先后，不修改准入分数、已交付结果或个人模型。 |
| RE2 | 实验 | [pressure.ts](../src/lib/service/cycle/research/pressure.ts) · `competePressure` | [v4-research-pressure](../scripts/v4-research-pressure.test.cjs) · `289 种负载跨三轮 867 次实际计价，首次推理 289 次，重复 578 次不再调用精简预测器` | **模型结构与推理优化系统**　对负载与字符数各划分 17 档。受控三轮遍历 289 个组合，首次逐格推理，后两轮复用，计量的是估价调用和计算单元。 |
| RE3 | 实验 | [runtime.ts](../src/lib/service/cycle/research/runtime.ts) · `tool` | [v4-research](../scripts/v4-research.test.cjs) · `RE3→建议→采纳→运行→撤销，生成工具与独立分步实现一致，保留最初目标和原文` | **工具与软件创造系统**　重复的清单延续需求可试算已获准的整理组合。独立分步结果一致才给出建议，采纳后运行，撤销可恢复原设计。 |
| RE4 | 实验 | [workflow.ts](../src/lib/service/cycle/research/workflow.ts) · `developRecipe` | [v4-research-isolation](../scripts/v4-research-isolation.test.cjs) · `RE4 提名前不读留出验收，独立验收失败保留开发得分并送回一次验证缺口` | **工作流生成与优化系统**　只在去边空白、压缩空白和去重中搜索双步骤组合。开发阶段用合成材料与最佳单步比较，提名后再读留出组。 |
| RE5 | 实验 | [trials.ts](../src/lib/service/cycle/lab/trials.ts) · `benchmark` | [v4-research-isolation](../scripts/v4-research-isolation.test.cjs) · `RE5 只在同一次受限试算共享同一份归一化，RE9 未命中提前退出且不增加扫描` | **算法与计算方法研究系统**　同一次清单试算可以共享归一化结果。用例按输出一致、首次出现顺序不变和扫描量不增加核对收益。 |
| RE6 | 实验 | [runtime.ts](../src/lib/service/cycle/research/runtime.ts) · `table` | [v4-research](../scripts/v4-research.test.cjs) · `RE6/8 已核验的中文表格按真实 UTF-8 字节对照，为下一次运行提供一次可选布局` | **知识发现与技术研究系统**　对已经交付且通过检查的本地 TSV 表按单元格估算 UTF-8 字节数，再与实际编码核对。表格最多 16 行、16 列。 |
| RE7 | 实验 | [index.ts](../src/lib/service/cycle/research/index.ts) · `rank` | [cycle-research](../scripts/cycle-research.test.cjs) · `拒绝非法策略、意图降级及留出组中的局部退步` | **交互方式与服务策略设计**　仅已生效的策略可以调整建议权重。留出对照若出现局部退步或降低明确意图的优先级，就不能采用该策略。 |
| RE8 | 实验 | [ResearchPanel.tsx](../src/platform/generated/ResearchPanel.tsx) · `ResearchUse` | [v4-research-layout](../scripts/v4-research-layout.test.cjs) · `RE8 窗口变窄时还原，重新勾选和退出时不改变输入` | **个人计算环境构建系统**　已核验表格可提供一次可选的编辑区与结果区 4 比 8 布局。受控窗口缩窄时还原，切换布局不会改写输入。 |
| RE9 | 实验 | [trials.ts](../src/lib/service/cycle/lab/trials.ts) · `benchmark` | [v4-research](../scripts/v4-research.test.cjs) · `RE3/5/9 先检查授权和长度，检查次序不改变任一真假组合，算法保序并避免无效工具试算` | **Agent 自身能力研究与改进**　在受限清单试算中调整纯条件检查的先后，失败时提前退出。用例枚举三项条件的真假组合，逐一核对判定不变。 |
| RE10 | 实验 | [isolated.ts](../src/lib/service/cycle/lab/isolated.ts) · `holdout` | [v4-research-initiative](../scripts/v4-research-initiative.test.cjs) · `RE10 九方向只接收固定研究问题与轮次，独立留出复核两次，凭据不能克隆、转让或重放` | **隔离研究与实验环境**　在进程内用一次性凭据隔离搜索与验收。两次留出复核分别使用候选副本，复制凭据或更换中止信号均无效。 |
| RE11 | 实验 | [program.ts](../src/lib/service/cycle/lab/program.ts) · `start` | [cycle-engines](../scripts/cycle-engines.test.cjs) · `changing unseen labels changes the replay score only` | **获取实验结果与对照证据**　调度记录分别保存开发与留出得分。所列下游实验只替换未见样例的标签，验证变化仅出现在回放成绩中。 |

## VERIFY　独立安全验证与能力准入系统

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| Q1 | 实验 | [program.ts](../src/lib/service/cycle/lab/program.ts) · `start` | [v4-research-isolation](../scripts/v4-research-isolation.test.cjs) · `RE4 提名前不读留出验收，独立验收失败保留开发得分并送回一次验证缺口` | **候选能力与进化成果**　只提交开发达标的候选。RE3 与 RE4 还须完整通过开发样例，留出复核失败的候选不会生成可用版本。 |
| Q2 | 实验 | [trials.ts](../src/lib/service/cycle/lab/trials.ts) · `replay` | [cycle-engines](../scripts/cycle-engines.test.cjs) · `training, development and holdout inputs stay disjoint across both rounds` | **隔离环境模拟执行**　在各方向专用的受控样例上回放候选。所列用例核查两轮使用的训练、开发和留出输入互不重复。 |
| Q3 | 实验 | [engines.ts](../src/lib/service/cycle/lab/engines.ts) · `verifyExperiment` | [cycle-engines](../scripts/cycle-engines.test.cjs) · `a lost control case disqualifies a candidate despite an aggregate gain` | **功能正确性与性能验证**　对照原方案逐例检查正确性。受控修改一个原本通过的样例即可让候选失去资格，不能单靠总分抵消局部退步。 |
| Q4 | 实验 | [admission.ts](../src/lib/service/cycle/research/admission.ts) · `project` | [cycle-engines](../scripts/cycle-engines.test.cjs) · `invalid rounds, fields, arrays and accessors are rejected without evaluation` | **安全、隐私及权限边界验证**　仅将通过结构和许可检查的候选转为预定义方法。解码用例拒绝异常轮次、额外字段、异常数组和访问器。 |
| Q5 | 实验 | [runtime.ts](../src/lib/service/cycle/research/runtime.ts) · `check` | [v4-research-pressure](../scripts/v4-research-pressure.test.cjs) · `Q7 精简计价与准入结果失配时单项撤销，按原网络计价，保留表格能力并反馈一次失败` | **稳定性、兼容性与可恢复性验证**　RE2 首次计价失配时单独撤下该方法，恢复原网络计价，保留表格方法。RE4 和 RE7 通过 `withdraw` 进入同一检查。 |
| Q6 | 实验 | [program.ts](../src/lib/service/cycle/lab/program.ts) · `start` | [cycle-return](../scripts/cycle-return.test.cjs) · `Q6、V6 工作流已有同等候选时保留原版，研究事件仅消费一次` | **是否满足能力准入条件**　开发和留出均达标、重复结果一致且通过使用端复核后才可接入。若工作流已有等价候选，保留原版，交接只消费一次。 |
| Q7 | 实验 | [isolation.ts](../src/lib/service/cycle/research/isolation.ts) · `Isolation` | [v4-research-front](../scripts/v4-research-front.test.cjs) · `Q7 真实工作模块绑定同版研究、撤销、隔离和改版` | **隔离、修正或拒绝升级**　在同一研究范围内按方法的实际配置隔离验证失败项，换发版本号也不能重新启用。用例覆盖撤销和方案改版。 |
| Q8 | 实验 | [runtime.ts](../src/lib/service/cycle/research/runtime.ts) · `inventory` | [v4-library](../scripts/v4-library.test.cjs) · `LIB → I1、T4 仅在明确的同一工作模块上预读合格版本，命中后仍按实际验证结果计数` | **确定版本、适用条件与使用边界**　只列出当前运行中仍有效的各方向版本。可在同一任务上预读，其他任务无权继承，实际使用还需现场验证。 |
| LIB | 场景 | [library.ts](../src/lib/service/cycle/library.ts) · `serviceInventory` | [v4-library](../scripts/v4-library.test.cjs) · `LIB → I1、T4 仅在明确的同一工作模块上预读合格版本，命中后仍按实际验证结果计数` | **已验证动态能力库**　每次决策按当前目录和适用范围重新生成只读清单。只有全部步骤均为受支持的本地操作时，RE2 版本才可作为准备提示。 |

## COMPETE　动态能力竞争与更新系统

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| X1 | 场景 | [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `bind` | [v4-providers](../scripts/v4-providers.test.cjs) · `V5–V7 桌面服务修改无关通道零重复调用，重配原通道须重新考试并重建候选` | **模型更换与模型能力提升**　按服务类别、模型来源、通道身份和题集绑定测评。受控桌面用例修改无关通道仍可复用，重配原通道须重新测评和提案。 |
| X2 | 场景 | [platformGateway.cjs](../electron/platformGateway.cjs) · `adapters` | [v4-workflow-preparation](../scripts/v4-workflow-preparation.test.cjs) · `X2 the desktop catalog discovers only enabled, stateless, tested software and checks its new version before run` | **新工具、新软件与新服务发现**　桌面目录按当前绑定列出可用适配器。用例只接纳已启用、无状态且通过测试的软件，执行前再核对版本。 |
| X3 | 场景 | [pressure.ts](../src/lib/service/cycle/research/pressure.ts) · `competePressure` | [v4-research-pressure](../scripts/v4-research-pressure.test.cjs) · `X3 复验两个互斥场景，只有同一版本的重复计价获益，错场景、复制或重放不能取走查表资格` | **自进化创造的新能力与新策略**　将精简计价方法与原网络逐格复核，区分首次计算和重复计价。只有同版本、同研究目标的有效凭据能取得查表资格。 |
| X4 | 场景 | [labRoutes.ts](../src/lib/service/adaptive/labRoutes.ts) · `due` | [cycle-competition](../scripts/cycle-competition.test.cjs) · `按活跃时间及偏好变化重评，平局和不稳定优势保留原方案` | **已有成熟方案定期重新评估**　在活跃使用时检查复评期限和使用次数，通常为 60 秒或 3 次复用。条件改变可提前触发，平局保持原选择。 |
| X5 | 场景 | [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `verifiedOutcome` | [v4-adaptive-links](../scripts/v4-adaptive-links.test.cjs) · `X24 / T6 已流逝的确认时间压缩版本复核预算，迟到许可不能得票或再启动模型` | **实际服务效果与用户偏好变化**　用户保留、导出、复用等事件先核对本次交付与模型身份。确认时间计入复核预算，迟到授权不能补票或追加模型调用。 |
| X6 | 场景 | [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `run` | [cycle-renewal](../scripts/cycle-renewal.test.cjs) · `同一通道一个规则触发能力复测，其他规则使用新成绩独立重建` | **识别受影响的需求与使用场景**　同一通道可共享更新后的能力成绩，具体规则分别绑定候选。一组规则触发重测后，另一组仍需按自己的条件重建。 |
| X7 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `challenge` | [cycle-renewal](../scripts/cycle-renewal.test.cjs) · `换模型从公开目标重新提案，新旧同场核验、两次胜出再升级，版间不转借成功记录` | **从用户原始目标重新构建候选方案**　按原任务的公开约束重新提案，让新旧方案参加相同对照。换模型后旧版成功记录不能充当新版的反馈。 |
| X8 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `versions` | [cycle-competition](../scripts/cycle-competition.test.cjs) · `分版本回执不转借反馈，连续退化恢复有效历史，迟到回执不能改写新选择` | **已有成熟方案**　把当前方案、前一版本和可用备选放在一起，按实际程序去重。每个版本携带自己的反馈，已交付的旧回执保持原样。 |
| X9 | 场景 | [proposal.ts](../src/lib/service/adaptive/proposal.ts) · `propose` | [adaptive-opt-back](../scripts/adaptive-opt-back.test.cjs) · `真实 Agent 使用两个独立能力通道，模型改变后复评，不泄露原输入或索引` | **新模型独立完成**　模型仅接收规定的测评题和程序要求。受控用例检查不同能力通道独立复评，提案中不夹带用户输入或私有索引。 |
| X10 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `combinations` | [cycle-renewal](../scripts/cycle-renewal.test.cjs) · `真实清单用本机单遍清理和模型编号生成新组合，输出保持精确一致` | **模型与不同工具协同**　在启用的步骤间组合本地工具与模型方案。清单用例把单遍清理和模型编号组合，再比对完整输出是否逐字一致。 |
| X11 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `combinations` | [v4-adaptive](../scripts/v4-adaptive.test.cjs) · `X7–X27 满载候选池保留四类同场对照，重组连胜复核才切换，退化后恢复` | **全新工作流与服务方式**　在最多八项的候选池中，给不同提案的准备与收尾步骤预留两个重组位置。满载用例核对四类方案同场比较，新组合仍须连胜复核。 |
| X12 | 场景 | [selection.ts](../src/lib/service/adaptive/selection.ts) · `compareIdle` | [cycle-competition](../scripts/cycle-competition.test.cjs) · `六条真实路径均能调度独立复评，复评不调用 execute 或传递业务数据` | **隔离模拟与安全预验证**　空闲复评只接收校验所需的方法和参数。六条受测路径在复评时均不调用正式执行函数，也不传入用户材料。 |
| X13 | 场景 | [selection.ts](../src/lib/service/adaptive/selection.ts) · `compare` | [v4-adaptive](../scripts/v4-adaptive.test.cjs) · `X12、X13 候选掩码不能激活未请求步骤，独立验证不得被伪造的联合标记绕过` | **是否符合安全与最低质量要求**　按允许的步骤和独立检查筛除候选。掩码不能启用未请求的步骤，自报已完成联合验证也不能省略独立检查。 |
| X14 | 场景 | [proposal.ts](../src/lib/service/adaptive/proposal.ts) · `propose` | [v4-effects](../scripts/v4-effects.test.cjs) · `X14→B0 合成验收不通过才记录能力差距，传输中断不计失败` | **修正或淘汰候选方案**　合成验收未通过时才记录相应能力缺口。用例对比候选被拒与传输中断，后者不会让研究方向带上拒绝标记。 |
| X15 | 场景 | [selection.ts](../src/lib/service/adaptive/selection.ts) · `compare` | [v4-adaptive](../scripts/v4-adaptive.test.cjs) · `O7 同一内置验证器只测一次，门槛、得分和独立检查均保持` | **相同目标与约束下的新旧方案比较**　先计算工具基线，再在相同约束下比较各方案。仅同一内置校验与基准函数可共享结果，独立校验仍要执行。 |
| XA | 场景 | [boardComparison.ts](../src/lib/service/adaptive/boardComparison.ts) · `delivered` | [v4-board-comparison](../scripts/v4-board-comparison.test.cjs) · `XA X15 X16 previously approved geometry must still beat the tool on this complete preset after an explicit regression` | **需求满足度与成果质量**　在同一个完整画布预设上比较构件数量和几何质量。新版明确退化后，旧版恢复前仍要证明比工具基线更合适。 |
| XB | 场景 | [serviceAgent.ts](../src/lib/serviceAgent.ts) · `boardDelivered` | [v4-board-comparison](../scripts/v4-board-comparison.test.cjs) · `XB X16 matched atomic service times can change restoration and exclude both editing and native choice time` | **响应速度与任务完成时间**　画布预览按一次完整交付计时。相同条件下比较两个版本的服务耗时，扣除编辑和原生选择时间后再判断是否恢复。 |
| XC | 场景 | [companion.cjs](../electron/companion.cjs) · `rateDecision` | [v4-board-comparison](../scripts/v4-board-comparison.test.cjs) · `XC real desktop offers one optional burden comparison only after two eligible deliveries and ignores renderer intent` | **操作负担与用户体验**　连续两次可比的画布交付才允许一次可选负担评价。宿主原生对话框提供选择，页面传入的评价值不能代替用户选择。 |
| XD | 场景 | [selection.ts](../src/lib/service/adaptive/selection.ts) · `utility` | [adaptive-opt-back](../scripts/adaptive-opt-back.test.cjs) · `质量、工作量、耗时、调用成本与经核实的反馈真正改变候选选择` | **计算资源与执行成本**　用步骤工作量、生成等待和模型调用成本修正得分。质量相同且工作量没有减少的候选不能靠测评成绩取得优势。 |
| XE | 场景 | [delivery.ts](../src/lib/service/adaptive/delivery.ts) · `recoveredByTool` | [v4-real-benefit](../scripts/v4-real-benefit.test.cjs) · `XA XB XE two confirmed local failures suppress only that version and keep actual attempts apart from votes` | **可靠性与长期价值**　同一有效版本连续两次实际失败且由工具接手后，暂缓该版本。运行尝试、工具恢复和用户评价分别记录。 |
| XF | 场景 | [selection.ts](../src/lib/service/adaptive/selection.ts) · `utility` | [cycle-adaptive-review](../scripts/cycle-adaptive-review.test.cjs) · `X17、X21 连胜后新增好评足以抵消小幅优势时，最终复核保留原方案` | **个性化与用户意愿匹配**　用户偏好复用时提高更换门槛。复评完成后收到的有效好评仍会进入最终比较，足以抵消微小优势时维持原方案。 |
| X16 | 场景 | [selection.ts](../src/lib/service/adaptive/selection.ts) · `utility` | [adaptive-opt-back](../scripts/adaptive-opt-back.test.cjs) · `质量、工作量、耗时、调用成本与经核实的反馈真正改变候选选择` | **动态权重与实际收益评估**　综合质量差、节省的工作量、能力测评和反馈，再扣除等待、调用与切换成本。反馈加分有上限，候选先要显示实际收益。 |
| X17 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `review` | [v4-adaptive](../scripts/v4-adaptive.test.cjs) · `X17 同版本的本机参数集有变化，上一轮领先不能沿用` | **新方案是否具有明确且稳定的优势**　要求质量不下降且得分超过规定差距，连续两轮由同一方案领先才进入准备。原生步骤的修订变化会中断连胜。 |
| X18 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `preferred` | [cycle-competition](../scripts/cycle-competition.test.cjs) · `按活跃时间及偏好变化重评，平局和不稳定优势保留原方案` | **保留当前有效方案**　正式交付前重比现用方案与准备好的挑战者。领先幅度不足时沿用现用方案，现用方案不再合格才继续查找其他候选。 |
| X19 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `fallbacks` | [v4-adaptive-links](../scripts/v4-adaptive-links.test.cjs) · `X19→PREF 条件备选不冒充现行首选，当前方案失效且替代项实际通过后才改变版本` | **按需求与使用条件分别保留**　质量与工作量各有取舍时，最多保留两个条件备选。只有在适用条件仍匹配且未尝试过时，才可进入后备比较。 |
| X20 | 场景 | [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `compete` | [v4-adaptive](../scripts/v4-adaptive.test.cjs) · `X20、X21、V6 正式清单两轮领先后预编译，变更时撤销对应版本` | **提前准备更优版本与计算成果**　空闲复评后预编译可用候选。清单用例检查两轮领先的准备过程和版本失效后的撤销，查看报告不会触发更新。 |
| X21 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `preferred` | [cycle-adaptive-review](../scripts/cycle-adaptive-review.test.cjs) · `X17、X21 连胜后新增好评足以抵消小幅优势时，最终复核保留原方案` | **使用条件仍然有效且符合用户意愿**　最终选择前重新核对测评对象、启用步骤和复用偏好。即使曾连续领先，也须按最新反馈重新确认优势。 |
| X22 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `install` | [v4-adaptive](../scripts/v4-adaptive.test.cjs) · `X20、X21、V6 正式清单两轮领先后预编译，变更时撤销对应版本` | **更新对应场景的能力优先级与默认方案**　正式采用的程序发生变化时分配新的候选编号，并重新建立该场景的复评周期。准备完成本身不会改写当前版本。 |
| PREF | 场景 | [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `verifiedPreference` | [v4-preference](../scripts/v4-preference.test.cjs) · `PREF reaches the real platform inventory without reporting a matched computation or an extra model execution` | **动态首选方案与能力版本索引**　查验有效测评及通道后才向工作模块提供场景首选提示。读取提示不会增加模型执行次数，也不会增加缓存命中数。 |
| X23 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `install` | [cycle-competition](../scripts/cycle-competition.test.cjs) · `分版本回执不转借反馈，连续退化恢复有效历史，迟到回执不能改写新选择` | **保留仍然合规的历史版本**　切换候选时保留上一版方案及其独立反馈，供退化后复核。旧编号上的延迟评价不得改写已采用的新版本。 |
| X24 | 场景 | [effects.ts](../src/lib/service/adaptive/effects.ts) · `rate` | [v4-effects](../scripts/v4-effects.test.cjs) · `V1、V6 原目标或模型变化、切换前台、撤权和离开场景都不能对旧版本投票` | **跟踪新版本实际服务效果**　通过最新的一次性回执向宿主请求评价。等待期间若模型、任务、授权或前台状态改变，返回的选择不能记入旧版本。 |
| X25 | 场景 | [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `outcome` | [cycle-competition](../scripts/cycle-competition.test.cjs) · `分版本回执不转借反馈，连续退化恢复有效历史，迟到回执不能改写新选择` | **实际服务质量是否持续下降**　新的负面反馈使连续失利达到两次或负票多于正票时，触发退化处理。撤销保留有单独处理路径。 |
| X26 | 场景 | [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `outcome` | [cycle-adaptive-review](../scripts/cycle-adaptive-review.test.cjs) · `X17、X21 连胜后新增好评足以抵消小幅优势时，最终复核保留原方案` | **保留实际效果证据**　同一回执的重复评价不会累加。改评先抵消旧票，撤销恢复之前的连续失利次数，后续比较使用更新后的记录。 |
| X27 | 场景 | [competition.ts](../src/lib/service/adaptive/competition.ts) · `regress` | [cycle-renewal](../scripts/cycle-renewal.test.cjs) · `单一方案退化后允许独立重选，退化的组合不能因重新生成被自动复活` | **恢复有效历史版本或重新选择**　退化后清除准备结果，并按程序内容排除失效组合。优先复核先前交付过的合格版本，也允许重新选择其他方案。 |

## EXPERIENCE　持续体验优化与提前计算系统

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| O | 场景 | [serviceAgent.ts](../src/lib/serviceAgent.ts) · `createServiceAgent` | [v4-context](../scripts/v4-context.test.cjs) · `S / E / K / W / T 按任务关联正式交付、使用与反馈，停止后不再自动介入` | **持续体验优化**　服务按任务接收活动、核验与反馈，决定是否可以继续提供帮助。用户停止后，原任务不再触发自动介入。 |
| O1 | 场景 | [offers.ts](../src/lib/service/ongoing/offers.ts) · `review` | [ongoing-back](../scripts/ongoing-back.test.cjs) · `Comparison locates a real unmatched row before differences and respects the intervention level` | **使用困难与体验问题分析**　根据核验过的表格对照结果定位待复查行。优先选择只有一侧存在的记录，再考虑普通差异，是否提示还受介入级别限制。 |
| O2 | 场景 | [flowForecast.ts](../src/lib/service/flowForecast.ts) · `projectPath` | [v4-forecast](../scripts/v4-forecast.test.cjs) · `O2→O4 已确认的阅读计划提前准备视频目录，完成上一步后首次命中且减少实际校验` | **潜在需求发现与预测**　从用户确认的计划、当前步骤与工作区推导下一步。用例从阅读走到视频任务，检查跨步骤复用提前准备的目录。 |
| O3 | 场景 | [memory.ts](../src/lib/service/cycle/memory.ts) · `serviceMemory` | [v4-memory](../scripts/v4-memory.test.cjs) · `negative votes suppress inference but keep manually pinned recipes available for all 31 masks` | **个人习惯与环境变化分析**　按用途读取允许使用的个人偏好。负面记录可以抑制推断，不能抹去用户手动保留的整理规则。 |
| O4 | 场景 | [ongoing.ts](../src/lib/service/ongoing/ongoing.ts) · `recentlyShown` | [v4-real-benefit](../scripts/v4-real-benefit.test.cjs) · `O4 a recent proactive hint avoids idle work during its quiet interval while explicit help still verifies the live result` | **提前准备是否具有实际价值**　同类主动提示发出后的 60 秒内避免重复准备。用户主动求助仍可触发对当前结果的检查。 |
| O5 | 场景 | [scheduler.ts](../src/lib/service/cycle/scheduler.ts) · `defer` | [v4-maintain](../scripts/v4-maintain.test.cjs) · `P1 holds stop automatic trials while explicit help can claim the still-live candidate` | **提前计算与资源准备**　作业按优先级、期限和当前前台占用排队。前台忙时推迟自动试算，明确求助仍可检查尚有效的候选。 |
| O6 | 场景 | [resourcePreparation.ts](../src/lib/service/resourcePreparation.ts) · `stage` | [v4-resource-preparation](../scripts/v4-resource-preparation.test.cjs) · `无目标、静默、负反馈、离开前台、设备繁忙和主动取消不留下准备结果` | **保持观察**　缺少有效目标、进入静默、收到负反馈、离开前台、设备繁忙或主动取消时，受测资源准备路径不留下可复用结果。 |
| OA | 场景 | [resourcePlan.ts](../src/lib/service/resourcePlan.ts) · `preparePublic` | [v4-resource-preparation](../scripts/v4-resource-preparation.test.cjs) · `P3 按真实工作区优先项提前准备，首次匹配确实复用，无额外采集、读写、模型或桌面操作` | **提前发现和准备资源**　按任务类型和主题从内置公共目录最多准备 16 个条目。该准备步骤不额外读取个人资料、调用模型或执行桌面操作。 |
| OB | 场景 | [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `warm` | [v4-adaptive](../scripts/v4-adaptive.test.cjs) · `P3 真实服务入口提前准备、重用及隐私重置，不复用旧输入` | **提前完成模型推理与计算**　可按 P3 预先测评并编译方案。正式运行时仍处理当前输入，隐私状态重置后不能沿用原先的准备材料。 |
| OC | 场景 | [decision.ts](../src/lib/service/cycle/decision.ts) · `prepare` | [v4-adaptive-links](../scripts/v4-adaptive-links.test.cjs) · `TP2→O 同版本改正任务在空闲前再运行，普通准备不得把已排队的 P2 降到其他任务之后` | **提前组合工具与工作流**　按当前设计的操作和目录准备组合。已有同版本纠正工作排在 P2 时，普通准备请求不会将它降到其他任务之后。 |
| OD | 场景 | [workflowPreparation.ts](../src/lib/service/adaptive/workflowPreparation.ts) · `WorkflowPreparation` | [v4-workflow-preparation](../scripts/v4-workflow-preparation.test.cjs) · `O5 OD READY builds only a verified local workflow in P3 and the next live offer adopts those steps` | **提前构建个性化工作模块**　P3 只准备通过检查的本地工作流。下次前台建议可以带上这些步骤，用户仍要决定是否采纳。 |
| OE | 场景 | [preparation.ts](../src/lib/service/ongoing/preparation.ts) · `ListPreparation` | [v4-maintain](../scripts/v4-maintain.test.cjs) · `OE queues one opaque P3 unit, checks the real input once per variant and reuses its verified result` | **提前生成候选服务方案**　把清单候选合并为一次有期限的 P3 作业。按当前输入核验各个不同规则组合，正式求助时可重用有效检查结果。 |
| O7 | 场景 | [policy.ts](../src/lib/service/ongoing/policy.ts) · `scoreService` | [ongoing-back](../scripts/ongoing-back.test.cjs) · `The opt-in service uses verified task facts, never renderer-supplied authority` | **服务方案组合与效果预估**　结合省下的步骤、操作难度、打扰程度与当前反馈给建议评分。主动求助和自动提示的权重不同，权限仍由服务校验。 |
| O8 | 场景 | [offers.ts](../src/lib/service/ongoing/offers.ts) · `improvement` | [v4-maintain](../scripts/v4-maintain.test.cjs) · `OE queues one opaque P3 unit, checks the real input once per variant and reuses its verified result` | **服务方案安全与质量预验证**　在当前清单上试验去重、统一空白或编号等组合。跳过没有改变输出的候选，检测到已有序号时不再添加编号。 |
| O9 | 场景 | [cache.ts](../src/lib/service/cycle/cache.ts) · `lookup` | [cycle-cache](../scripts/cycle-cache.test.cjs) · `列参数、修订、任务和算子变更均不能沿用旧结果` | **绑定目标、输入、能力版本与有效条件**　只匹配作用范围、步骤、参数、适配器和输入均一致的纯计算。改变列参数、版本、任务或算子会使相应结果失效。 |
| O10 | 场景 | [preparation.ts](../src/lib/service/adaptive/preparation.ts) · `prepare` | [v4-adaptive](../scripts/v4-adaptive.test.cjs) · `O8、V6 预编译中撤权丢弃准备成果，恢复后重新检查` | **修正或放弃方案**　预编译期间持续检查使用资格。中途撤权时丢弃已准备的候选，重新获准后还要重做检查。 |
| READY | 场景 | [cache.ts](../src/lib/service/cycle/cache.ts) · `ResultCache` | [cycle-preview-competition](../scripts/cycle-preview-competition.test.cjs) · `正式基线与已验证试算按分支竞争，命中时重新核验，完整运行后只留当次结果` | **已验证服务方案与预计算结果库**　正式执行和预览试算分开保存，逐分支匹配后重新检查。完整运行后以当次结果更新可复用分支。 |

## MAINTAIN　安全、能力版本与预计算结果持续维护

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| V1 | 场景 | [runtime23.cjs](../electron/runtime23.cjs) · `modelVersion` | [v4-identity](../scripts/v4-identity.test.cjs) · `V1 基座和分词依赖按版本失效，记录、其他文件和未使用的权重不影响结果` | **在用模型、软件与工具版本变化**　用当前加载的基座、权重及分词依赖的文件元数据等标记版本。用例区分依赖变更和无关文件变化，前台请求不逐字节读取权重。 |
| V2 | 场景 | [serviceAgent.ts](../src/lib/serviceAgent.ts) · `invalidate` | [cycle-scene-time](../scripts/cycle-scene-time.test.cjs) · `TP0 切换档案立即解除旧记忆、问答与授权等待，宿主迟到不能继续` | **权限与隐私条件变化**　切换档案时递增服务代次，中止旧请求并清除准备和活动状态。受控用例中迟到的记忆、问答与授权回调均无法继续。 |
| V3 | 场景 | [cache.ts](../src/lib/service/cycle/cache.ts) · `lookup` | [cycle-cache](../scripts/cycle-cache.test.cjs) · `跨目录刷新复用已验证的纯步骤，变更只影响该分支和它的下游` | **数据与环境状态变化**　能力目录刷新后逐步核对实现、输入和参数。未变的独立分支仍可复用，修改一个分支只会牵动它的后续计算。 |
| V4 | 场景 | [platform.ts](../src/lib/service/platform/platform.ts) · `switchTo` | [v4-maintenance](../scripts/v4-maintenance.test.cjs) · `V4 / I4 同目标采纳新步骤仅复用未变的纯前缀，不转移前一版本的授权、凭证或使用结论` | **用户需求与目标变化**　采纳同目标的新步骤也会产生新版本。允许带入核验过且未变的纯计算前缀，旧授权、运行凭据和使用结论不会转交。 |
| V5 | 场景 | [hostBinding.ts](../src/lib/service/platform/hostBinding.ts) · `HostBinding` | [v4-binding](../scripts/v4-binding.test.cjs) · `V5 / V7 无关工具升级不影响原指令，私有元数据不进入发布目录` | **识别受影响的能力与方案**　对设计实际引用的宿主操作逐个记录绑定。无关工具升级不影响原指令，宿主私有元数据不会进入页面可见的能力描述。 |
| V6 | 场景 | [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `withdrawSignal` | [v4-identity](../scripts/v4-identity.test.cjs) · `X1、V6 同一基座的跨任务 PREF 和 READY 立即失效，独立 API 通道不受影响` | **使相关验证与计算结果失效**　基座身份变化会撤下相关任务的首选提示与准备结果。用例中共用基座的任务同时失效，独立 API 通道继续可用。 |
| V7 | 场景 | [allocator.ts](../src/lib/service/adaptive/allocator.ts) · `bind` | [v4-providers](../scripts/v4-providers.test.cjs) · `V5–V7 桌面服务修改无关通道零重复调用，重配原通道须重新考试并重建候选` | **仅重新计算与验证受影响部分**　按通道和测评条件决定是否重建。修改无关通道时原候选仍可复用，修改实际使用的通道后重新测评和提案。 |

## IMMEDIATE　即时服务系统 · 前台优先

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| I | 场景 | [execute.ts](../src/lib/service/platform/execute.ts) · `bindExecution` | [cycle-integration](../scripts/cycle-integration.test.cjs) · `前台只确认本任务本版本最近一次核验的结果，隐藏建议不表示需求满足` | **即时服务**　执行前固定当前设计、输入和能力绑定。即使复用上次的有效计算，本次执行仍有独立的运行编号和评价机会。 |
| I1 | 场景 | [execute.ts](../src/lib/service/platform/execute.ts) · `bindExecution` | [v4-library](../scripts/v4-library.test.cjs) · `LIB → I1、T4 仅在明确的同一工作模块上预读合格版本，命中后仍按实际验证结果计数` | **匹配当前需求与最新有效首选方案**　同一工作模块可在绑定当前运行时参考仍有效的能力版本。预读研究版本只提供准备信息，命中次数按实际复核结果统计。 |
| I2 | 场景 | [cache.ts](../src/lib/service/cycle/cache.ts) · `matching` | [cycle-routing](../scripts/cycle-routing.test.cjs) · `D3–D5 原设计的可复用分支优先于更短的冷计算，未修改的全量命中不再比较` | **已有能力与计算成果能否复用**　逐步检查当前任务版本能否复用已有结果。原设计全部匹配时只检查原顺序，部分匹配时优先利用可复用分支。 |
| I3 | 场景 | [cache.ts](../src/lib/service/cycle/cache.ts) · `lookup` | [cycle-cache](../scripts/cycle-cache.test.cjs) · `跨目录刷新复用已验证的纯步骤，变更只影响该分支和它的下游` | **直接复用有效成果**　对已知输入匹配相同纯计算的正式结果或预览。命中后仍运行必要检查，目录重新加载不能跳过校验。 |
| I4 | 场景 | [cache.ts](../src/lib/service/cycle/cache.ts) · `lookup` | [v4-maintenance](../scripts/v4-maintenance.test.cjs) · `V4 / I4 同目标采纳新步骤仅复用未变的纯前缀，不转移前一版本的授权、凭证或使用结论` | **仅补充差异计算**　同一目标追加步骤后，旧版本只转移符合条件的纯计算前缀。用例检查正式运行复用一步，再处理新增部分。 |
| I5 | 场景 | [planner.ts](../src/lib/service/platform/planner.ts) · `plan` | [v4-goals](../scripts/v4-goals.test.cjs) · `一个输入的字数和独立数值目标都进入 D、CMD 与 E1` | **根据原始目标与最新能力生成方案**　按目标和当前能力生成依赖关系。同一份输入可分别用于字符统计和数值汇总，两项结果都要进入交付检查。 |
| I7 | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `qualify` | [cycle-choice](../scripts/cycle-choice.test.cjs) · `D1、I7 模型保留操作名却改接原始输入、替换视图或添加字段时无法夺取原目标` | **新增部分与组合方案安全及质量验证**　候选必须保留原设计的字段、输入顺序、列绑定和视图来源。只保留操作名却改接原始输入的方案不能通过。 |
| I8 | 场景 | [schema.ts](../src/lib/service/platform/schema.ts) · `definition` | [v4-binding](../scripts/v4-binding.test.cjs) · `R0 / I8 非布尔可用标志或伪造的宿主能力描述不得进入执行器` | **排除不合格方案**　核对设计结构和操作描述。可用标志类型不对或宿主能力声明与实际契约不符时，加载阶段拒绝，执行器不接收该设计。 |
| I6 | 场景 | [execute.ts](../src/lib/service/platform/execute.ts) · `bindExecution` | [v4-maintenance](../scripts/v4-maintenance.test.cjs) · `CMD / V6 一次性指令绑定实现与权限，换函数、换验证器、撤销或重复执行一律阻断` | **匹配当前目标、版本与有效授权范围**　绑定本轮输入、方案和适配器后，发出一次性执行指令。运行前替换实现、替换检查函数或取消授权都会使指令失效。 |
| I9 | 场景 | [choices.ts](../src/lib/service/cycle/choices.ts) · `readyChoices` | [v4-choices](../scripts/v4-choices.test.cjs) · `Z、I9 额外操作在评分前排除，原目标只有一个合格方案` | **当前可执行候选方案**　原任务已具备完整方案时，擅自增加操作或视图的候选在评分前就被剔除。用例只留下原任务的一项合格选择。 |
| I10 | 场景 | [platformGateway.cjs](../electron/platformGateway.cjs) · `confirm` | [v4-platform-confirm](../scripts/v4-platform-confirm.test.cjs) · `确认须通过每页并最终允许，中途取消只中止当前操作` | **获取必要授权**　需多页说明时逐页确认，最后明确允许才继续。中途取消只终止当前操作，后续新请求仍须独立确认。 |

## DECISION　咚豆服务 Agent · 统一服务决策系统

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| Z | 场景 | [choices.ts](../src/lib/service/cycle/choices.ts) · `readyChoices` | [v4-choices](../scripts/v4-choices.test.cjs) · `Z 只有当前范围的可用方案进候选，去重、稳定排序，条件失效不重放` | **动态汇集当前已就绪的合格候选方案**　对同一目标的合格候选按版本去重，得分相同时保留原顺序。领取时再次核对版本与资格，失效项不会重新出现。 |
| D1 | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `selectDesign` | [v4-decision-feedback](../scripts/v4-decision-feedback.test.cjs) · `D1 经本人批准的同一操作偏好打破等价提案平局，不转交行为或跨用研究许可` | **确定本次服务评价标准**　结合用户明确要求和当前预算设定比较权重。只有仍有效的同操作偏好才能参与选择，不传送行为记录或借用研究许可。 |
| D2 | 场景 | [decision.ts](../src/lib/service/cycle/decision.ts) · `decide` | [cycle-timing](../scripts/cycle-timing.test.cjs) · `实际分级改变比较范围，已用时间、输入大小和用户明确意图影响是否值得再试` | **动态确定决策深度**　根据已用时间、可复用程度、压力和用户明确的等待偏好控制比较范围。用例核对各级实际检查的候选数。 |
| D3 | 场景 | [routes.ts](../src/lib/service/cycle/routes.ts) · `route` | [cycle-routing](../scripts/cycle-routing.test.cjs) · `D3–D5 原设计的可复用分支优先于更短的冷计算，未修改的全量命中不再比较` | **快速选择当前有效首选方案**　先检查原设计能否利用已核验分支。即使另一顺序的冷计算较短，也要考虑原步骤的命中情况。 |
| D4 | 场景 | [decision.ts](../src/lib/service/cycle/decision.ts) · `decide` | [v4-maintenance](../scripts/v4-maintenance.test.cjs) · `V4 / I4 同目标采纳新步骤仅复用未变的纯前缀，不转移前一版本的授权、凭证或使用结论` | **轻量分析与局部调整**　对只改动局部的方案，按本次匹配数安排剩余工作。新增步骤用例核验保留的前缀和新交付各自有效。 |
| D5 | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `selectDesign` | [cycle-choice](../scripts/cycle-choice.test.cjs) · `D5、D7、D8 授权后比较两个达标方案，同等时采用模型，无关附加工作保留本机规则` | **综合比较与能力组合**　有效授权下可共同比较本机规则和模型提案。两者都要覆盖完整请求，附加未要求操作的模型方案不能进入评分。 |
| D6 | 场景 | [decisionTrial.ts](../src/lib/service/platform/decisionTrial.ts) · `rehearse` | [v4-decision](../scripts/v4-decision.test.cjs) · `D6 深度决策在交付前推演完整纯操作链，推演不读取材料也不产生运行回执` | **深度推理、模拟与方案探索**　在受控输入上推演整条纯操作链。六步用例经过两轮共十二步检查，未读取用户材料，也不产生正式运行回执。 |
| D7 | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `advantage` | [v4-decision](../scripts/v4-decision.test.cjs) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` | **动态权重与综合用户价值评估**　对质量、时间、偏好、操作负担、成本和延续性分别比较高低，将每项胜负乘以本轮权重后相加。 |
| DA | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `attributes` | [v4-decision](../scripts/v4-decision.test.cjs) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` | **需求满足度与成果质量**　按可见视图与操作输出类型的匹配比例计算质量，完整推演通过时加一分。该值只描述设计可交付性。 |
| DB | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `attributes` | [v4-decision](../scripts/v4-decision.test.cjs) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` | **首次有效响应与完成时间**　分别累计首个可见结果与全部步骤所需的操作、输入绑定和列绑定。紧急请求加重首份工作量的影响，单位为工作量。 |
| DC | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `attributes` | [v4-decision-feedback](../scripts/v4-decision-feedback.test.cjs) · `D1 经本人批准的同一操作偏好打破等价提案平局，不转交行为或跨用研究许可` | **个性化与用户意愿**　对用户明确要求、逐步指导和已获准的熟悉做法分别计分。同一操作的有效偏好可改变结构相同方案的排序。 |
| DD | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `attributes` | [v4-decision](../scripts/v4-decision.test.cjs) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` | **操作负担与干扰程度**　用输入字段、必填项、所需授权次数及展示的视图数量估计操作负担。此处未测量真实点击次数。 |
| DE | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `attributes` | [v4-decision](../scripts/v4-decision.test.cjs) · `DA 至 DF 比较可观察的交付、首份与全部工作量、明确意愿、负担、资源和依赖延续` | **可靠性与资源成本**　以全部工作量和需授权步骤估计成本。只有从输入开始、依赖均可复用的纯计算链才计入可复用步骤数。 |
| DF | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `attributes` | [v4-decision-growth](../scripts/v4-decision-growth.test.cjs) · `DF 同版再次完整使用且本人确认达成并更省事，才优先保留原有步骤和结果名称` | **用户成长与长期价值**　按实际依赖核对保留的步骤。若同日同版的延续任务再次完整交付，用户确认已解决且更省事，保留原步骤与结果名称可再加一分。 |
| D8 | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `selectDesign` | [v4-choices](../scripts/v4-choices.test.cjs) · `Z、I9 额外操作在评分前排除，原目标只有一个合格方案` | **是否存在完整达标方案**　检查是否至少有一份设计完整覆盖原目标。用例中带额外步骤的提案在评分前淘汰，原规则仍可单独交付。 |
| D9 | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `selectDesign` | [cycle-choice](../scripts/cycle-choice.test.cjs) · `D5、D7、D8 授权后比较两个达标方案，同等时采用模型，无关附加工作保留本机规则` | **选出当前最优合格方案**　在可执行的合格方案之间按本轮权重选择。受控用例中等价的获准模型提案胜出，加入无关工作后沿用原设计。 |
| D10 | 场景 | [decisionTrial.ts](../src/lib/service/platform/decisionTrial.ts) · `inspectColumns` | [v4-decision](../scripts/v4-decision.test.cjs) · `I5、D10、D16、D15、I7 只补足唯一可证的列绑定，随后正式运行并验证真实输出` | **识别质量差距与缺失能力**　检查表头与列引用能否唯一对应。只有依据充分时才补齐绑定，之后通过推演并在正式运行中核验输出。 |
| D11 | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `selectDesign` | [v4-decision](../scripts/v4-decision.test.cjs) · `D9→D11 有合格基线时按等待代价停止可选提案，用户明确要求对照则保留` | **继续优化的收益是否高于等待成本**　已有合格基线时，把可选等待所耗的时间比例和设备压力与预计收益比较。明确要求模型对照时保留比较机会。 |
| D12 | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `selectDesign` | [cycle-choice](../scripts/cycle-choice.test.cjs) · `D11 模型明确超时不覆盖已有设计，依据剩余时间和等待偏好动态调权` | **立即采用当前最优合格方案**　可选提案超过期限时采用已有的合格规则。用例比较紧急与充分核对两类要求的时间权重，迟到结果不能覆盖方案。 |
| D13 | 场景 | [window.ts](../src/lib/service/cycle/window.ts) · `stage` | [cycle-routing](../scripts/cycle-routing.test.cjs) · `D13 禁止拆分、没有进度凭据或只剩依赖链时按原顺序执行` | **能否先交付独立合格部分**　只有允许拆分、具有进度凭据且版本匹配的正式运行才可提前交付。未完成步骤仍依赖当前结果时继续执行。 |
| D14 | 场景 | [window.ts](../src/lib/service/cycle/window.ts) · `stage` | [cycle-routing](../scripts/cycle-routing.test.cjs) · `D11→D13→D14 根据本轮已用时间预判尾段，首响到期前交接独立成果` | **分阶段交付与持续优化**　每个已核验步骤结束后，按本轮已用时间估计剩余工作。必要时先返回一份独立结果，再在原期限内继续执行。 |
| D15 | 场景 | [selection.ts](../src/lib/service/platform/selection.ts) · `selectDesign` | [v4-decision](../scripts/v4-decision.test.cjs) · `D15 只改自然语言修订新增的步骤，确认过的声明、原版本和撤销不被覆盖` | **在原有时间预算内继续优化**　自然语言修订时只补足新步骤中可确认的问题。明确声明的设计和此前确认过的步骤保持原样，仍可撤销修订。 |
| D16 | 场景 | [window.ts](../src/lib/service/cycle/window.ts) · `before` | [cycle-decision](../scripts/cycle-decision.test.cjs) · `D16 首次响应后仍可补足，只有临近完成时限且允许独立交付才提前暂停` | **剩余时间内能否补足**　首次响应期限过去仍可继续执行。接近完成期限时结合剩余用时和可否拆分，判断是否提前暂停并保留独立部分。 |
| D17 | 场景 | [window.ts](../src/lib/service/cycle/window.ts) · `independent` | [cycle-decision](../scripts/cycle-decision.test.cjs) · `D15–D17 只交付与所有待办分支都独立的可见结果，不提交缓存或完成证据` | **是否允许拆分且存在独立合格部分**　对每个未完成的分支分别检查可交付视图，只返回共同满足独立性条件的已核验结果，不写完整缓存或完成凭据。 |
| D18 | 场景 | [window.ts](../src/lib/service/cycle/window.ts) · `before` | [cycle-decision](../scripts/cycle-decision.test.cjs) · `越过时限的末步仍须核验，所有命中仍走校验器，真实宿主只执行一次` | **是否存在完整合格方案**　缓存命中和已经完成的末步仍需核验输出。受控时钟用例检查越过期限后的处理，原宿主操作只执行一次。 |
| D19 | 场景 | [window.ts](../src/lib/service/cycle/window.ts) · `DeliveryPause` | [cycle-decision](../scripts/cycle-decision.test.cjs) · `正式平台的限时暂停没有成功凭据、失败归因或可采纳的建议` | **暂停执行并说明缺口**　超时暂停时说明剩余步骤及可保留部分，不签发成功凭据，不生成待采纳建议。宿主结果未确认时不自动重试。 |
| CMD | 场景 | [command.ts](../src/lib/service/cycle/command.ts) · `bindTurn` | [cycle-routing](../scripts/cycle-routing.test.cjs) · `CMD 先确定当前执行顺序再发指令，中间切换权限或暗换交付端都无效` | **生成绑定目标、能力版本与授权范围的执行指令**　先确定执行顺序，再绑定范围、修订和服务代次。后续替换交付回调不能改变已签发指令，授权变化或重复调用会被拒绝。 |

## EXECUTION　服务执行与个人计算世界构建系统

| 原图编号 | 标记 | 代码入口 | 相关用例 | 原图名称与可验证范围 |
| --- | --- | --- | --- | --- |
| A1 | 场景 | [foreground.ts](../src/lib/service/cycle/foreground.ts) · `answer` | [v4-interactive](../scripts/v4-interactive.test.cjs) · `I1、D3、A1 冷启动可独立核验的精确表达式由本机计算，保留模型对照入口` | **陪伴与交互执行**　问答入口校验返回的正文。冷启动时，可独立核验的精确表达式可先在本机计算，用户仍可另行选择模型对照。 |
| A2 | 场景 | [resourceSessions.ts](../src/lib/service/resourceSessions.ts) · `ResourceSessions` | [v4-source-time](../scripts/v4-source-time.test.cjs) · `A2 扩展查找前的目录结果能直接使用，不触发扫描、网络、模型或反馈记录` | **资源发现与准备**　先展示可直接使用的公共目录预览。受测路径未启动扩展扫描、联网或模型测评，预览也没有可用于反馈的会话编号。 |
| A3 | 场景 | [platform.ts](../src/lib/service/platform/platform.ts) · `PlatformService` | [platform-opt-back](../scripts/platform-opt-back.test.cjs) · `加密档案只保留经核对的结构，拒绝、取消与忘记不留下输入或结果` | **个人环境与工作模块生成**　工作模块可保存并重开设计。用例从宿主保存接口检查加密档案只保留核对过的结构，额外传入的原始材料和结果不落盘。 |
| A4 | 场景 | [registry.ts](../src/lib/service/platform/registry.ts) · `registry` | [platform-opt-back](../scripts/platform-opt-back.test.cjs) · `真实目录、启用的软件、隔离工坊和资料库经过原生单次确认，失效条目不可运行` | **任务协作与自动化执行**　执行目录结合内置操作和已登记的宿主适配器。桌面桥接用例逐次确认已启用软件、工坊工具和资料库操作，失效条目不能运行。 |
| A5 | 场景 | [engineGateway.ts](../src/platform/engineGateway.ts) · `createAndVerifySandboxedTool` | [v4-delivery](../scripts/v4-delivery.test.cjs) · `Canvas 真实 QuickJS 自检与目标验证绑定同一工具，副本无标记且中断撤销旧证据` | **新能力探索与创造**　在 QuickJS 环境完成工具自检和目标验证。通过记录仅绑定本轮核验过的工具实例，复制或中断后不能沿用。 |
| B | 场景 | [execute.ts](../src/lib/service/platform/execute.ts) · `bindExecution` | [v4-maintenance](../scripts/v4-maintenance.test.cjs) · `CMD / V6 一次性指令绑定实现与权限，换函数、换验证器、撤销或重复执行一律阻断` | **动态能力调度**　运行前记录所用适配器与检查函数。每次执行重新核对绑定和中止状态，动态替换实现后不可沿用旧指令。 |
| BB1 | 场景 | [execute.ts](../src/lib/service/platform/execute.ts) · `run` | [platform-back](../scripts/platform-back.test.cjs) · `Only bound local or approved tools run, and unsupported operations stay with the original host` | **已有能力调用**　只调用设计已绑定且当前允许的操作。未支持的动作交还原宿主处理，不能靠修改设计把它变为可运行能力。 |
| BB2 | 场景 | [execute.ts](../src/lib/service/platform/execute.ts) · `execute` | [platform-back](../scripts/platform-back.test.cjs) · `A free-form goal produces a composed dataflow with independent numeric projections` | **已验证能力组合**　按依赖关系执行已核验的组合。用例先去重，再从同一个输出分别生成图表与数值汇总，修订可单独移除一项。 |
| BB3 | 场景 | [workflow.ts](../src/lib/service/cycle/research/workflow.ts) · `buildMissing` | [v4-workflow-preparation](../scripts/v4-workflow-preparation.test.cjs) · `BB3 a normalized source has distinct admission and cannot import a split build or accept tabular rows` | **按需构建缺失能力**　识别已清理的输入后，只补充压缩空白与去重。该组合独立验收，不能移用拆行版本的凭据或套用到表格行。 |
| C | 场景 | [command.ts](../src/lib/service/cycle/command.ts) · `bindTurn` | [v4-choices](../scripts/v4-choices.test.cjs) · `CMD 动作随目标绑定，调用方不能替换动作或权限，撤权与重入均失败` | **在有效授权与安全边界内执行**　签发时固定操作和校验函数，调用者不能替换。每条指令只可使用一次，重入和已撤权调用都会被阻止。 |
| C1 | 场景 | [modelBridge.cjs](../electron/modelBridge.cjs) · `assessmentEndpoint` | [v4-providers](../scripts/v4-providers.test.cjs) · `C3 合成评测须再次授权，并发调用共用两个名额，撤权后拒收旧结果` | **模型与各类引擎**　模型测评要在检查通道后另获许可。受控并发调用共享两个调用名额，撤权后不接收原授权下的迟到结果。 |
| C2 | 场景 | [platformGateway.cjs](../electron/platformGateway.cjs) · `create` | [v4-platform-confirm](../scripts/v4-platform-confirm.test.cjs) · `换页后即使旧窗口返回允许，也不得打开下一页或保存模块` | **本机应用与系统工具**　主进程在确认前后检查请求仍属于有效页面。页面切换后即使旧窗口返回允许，也不能继续下一页或保存模块。 |
| C3 | 场景 | [workDiscovery.cjs](../electron/workDiscovery.cjs) · `installWorkDiscovery` | [v4-providers](../scripts/v4-providers.test.cjs) · `C3 资源只发送固定主题，撤权立即释放无回应的请求和许可等待` | **获准使用的网页与云端服务**　资源扩展查找只向获准的联网路径提交预定义主题词。受控请求检查拒绝后无外发，撤权后结束未响应的查找与许可等待。 |
| C4 | 场景 | [execute.ts](../src/lib/service/platform/execute.ts) · `bindExecution` | [v4-maintenance](../scripts/v4-maintenance.test.cjs) · `CMD / V6 一次性指令绑定实现与权限，换函数、换验证器、撤销或重复执行一律阻断` | **动态工具与工作流**　动态工作流按本次设计核对各步的实现与权限。替换验证器或复用已经执行过的指令都无法启动下一次工作。 |
| H | 场景 | [execution.ts](../src/lib/service/execution.ts) · `executeService` | [v4-delivery](../scripts/v4-delivery.test.cjs) · `H1 研读切分遇空格时真实服务、候选和预编译均保留逐字原文` | **实际任务执行**　各场景通过自己的执行路径交付。研读用例核对普通、候选和预编译路径的段落重新拼接后与去首尾空白的原文逐字相符。 |
| H1 | 场景 | [execution.ts](../src/lib/service/execution.ts) · `verifyComparison` | [v4-delivery](../scripts/v4-delivery.test.cjs) · `H1 对照保留单位、缺项、重名及行号，内部计数恰好平衡也必须逐项符合原表` | **实际结果是否符合交付要求**　表格对照按原表核对单位、缺项、重名、行号和对应内容。即使总数相符，任一行与来源不符仍会拒绝交付。 |
| Y | 场景 | [activity.ts](../src/lib/service/cycle/activity.ts) · `Activities` | [v4-context](../scripts/v4-context.test.cjs) · `S / E / K / W / T 按任务关联正式交付、使用与反馈，停止后不再自动介入` | **服务交付与个人计算世界更新**　已核验的交付按本次任务更新活动，再分别记录使用与反馈。未收到用户回答时，解决状态保持未知。 |
| H2 | 场景 | [execute.ts](../src/lib/service/platform/execute.ts) · `ViewMismatch` | [cycle-delivery](../scripts/cycle-delivery.test.cjs) · `H1 尾部视图无效时只保留独立合格视图，不复用整次结果或错误分支` | **阻止交付并分析原因**　末尾视图校验失败时，只有允许拆分才保留与错误分支无关且通过检查的可见结果。错误分支和整次运行均不能当作成功结果复用。 |
