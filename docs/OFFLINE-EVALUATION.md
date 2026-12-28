# 离线评估与模型研究工具

[文档目录](README.md) · [任务资源](RESOURCES.md) · [候选发现](DISCOVERY.md) · [网页学习](LEARNING-VAULT.md) · [验证命令](RESOURCE-TESTS.md)

下列工具用于复核已准备好的事件、材料和候选。若要配置桌面工作空间里的自动学习，请先读[训练计划](V4-TRAINING.md)和[自动分组](AUTOMATIC-REVIEW.md)。

## 解读本机运行状况与离线策略评估

打开「工作空间设置 → 本机学习」，查看「本机运行状况」。[面板](../src/components/ExposurePanel.tsx)读取本机曝光记录和切站样本。它显示已有数据，当前任务资源的评价由[资源会话](../src/lib/service/resourceSessions.ts)处理，未直接调用 `logExposure` 或 `finishExposure`。新档案或仅使用工作空间任务时，面板可能缺少观测。

### 面板如何计算

- 「近 7 天」包含本地当天，与前七个自然日对比。「周报」使用周一至周日的完整周期，提供最近四个完整周和各自的上期对照。
- [汇总器](../src/lib/evalReport.ts)按事件编号去重。深读率排除噪声和未回填结果，回填率另算。首次深读主题以保留记录为范围。「—」表示没有足够观测，不能按零处理。
- 切站指标只基于保留样本，最多 240 条。有观测时，等待 P50 超过 300 毫秒、P95 超过 1500 毫秒或就绪命中率低于 85% 才会触发对应提示。
- 交错胜率按有效会话统计，平局单列。没有交错实验记录时不能据此推断哪种策略更好。

### 复核统计

```sh
node --test scripts/browse-experiment.test.mjs scripts/interleave.test.mjs scripts/ope.test.mjs scripts/eval-report.test.mjs
```

这组 Node 测试使用构造的曝光和结果。`npm run test:evaluation` 还会启动临时 Electron 运行[日志测试](../scripts/exposure-log.test.cjs)和[面板测试](../scripts/exposure-panel.test.cjs)。运行前须安装根项目依赖。

### 在已知记录概率时比较策略

[离线策略评估脚本](../tools/eval/ope.mjs)从文件或标准输入读取 JSONL，每行一个已完成事件。以下 PowerShell 示例只用合成编号，不读取任何应用记录。

```powershell
'{"sid":"s1","eventId":"e1","host":"A","choices":["A","B"],"probabilities":[0.5,0.5],"pExpose":0.5,"target":[0.6,0.4],"outcome":{"label":"pos"}}' | node tools/eval/ope.mjs -
```

`probabilities` 和 `target` 必须与 `choices` 顺序一致，`pExpose` 要等于实际展示项的记录概率。若目标策略为原策略不可能展示的项分配正概率，脚本拒绝估算。它忽略噪声，将单项重要性权重截到 20，以会话为单位重采样。上例只演示格式，单个会话没有置信区间。

请使用逐事件记录，只有汇总数字时无法进行逐项重放。完整合成数据示例见[测试](../scripts/ope.test.mjs)。

## 工作空间训练与独立模型研究工具

### 先确认使用哪条流程

- **桌面工作空间** 中，[学习与授权界面](../src/space/RoomAccess36.tsx)的「只训练一份候选」请求 `trainNext`。需先在「协作」授权个人训练，并有可用的运行环境与符合分组要求的样例。自动分组至少需要 10 条合格记录，手动分组至少需要 6 条新样例和 2 道独立验收题。整组分配可能要求更多样例。训练、验收、启用和回到父版本由[桌面训练流程](../electron/trainingLifecycle.cjs)管理。
- **浏览策略研究** 使用下文的六周验证、外部训练脚本和适配器切换工具。当前[服务入口](../server/server.mjs)没有注册启动该研究任务的 HTTP 路由。`trainNext` 也不会直接执行下文的 Python 脚本。
- **浏览偏好排序** 见[CPU 离线评测](LEARNING-VAULT.md#浏览偏好对与排序评测)。生成排序候选不会创建语言模型适配器。

### 无需模型的复核

根目录依赖安装完成后，可运行以下合成测试。Python 命令要求环境中有可通过 `python` 调用的 Python 3。

```sh
npm run test:evolution
npm run test:evolution-python
```

第一组覆盖研究任务、导出、证据和切换逻辑。第二组运行[判定器用例](../tools/eval/test_gate.py)和[训练预检用例](../tools/finetune/test_run_lora.py)，用替身模拟训练器与显卡，不需要真实权重或个人数据。工作空间训练的回归入口另为 `npm run test:auto-review`，参见[测试脚本清单](../package.json)。

### 已有研究计划时怎样复核

[证据生成模块](../server/lib/evolutionEvidence.mjs)区分计划、按周记录、独立留出数据和训练包。[判定器](../tools/eval/gate.py)要求先登记尚未开始的计划，保留原登记文件，再按同一登记收集完整六周。下列大写文件名是研究者准备的输入或新输出。

```sh
python -B tools/eval/gate.py register --plan PLAN.json --out REGISTRATION.json
python -B tools/eval/gate.py evaluate REPORT.json --registration REGISTRATION.json --require g3
python -B tools/eval/gate.py evaluate REPORT.json --registration REGISTRATION.json --require g4
```

登记命令新建文件，不能覆盖旧登记。评估命令分别检查两个阶段。第一阶段核对交错结果、趋势、语料增长和召回、主题多样性、延迟和安全事件。第二阶段增加留出数据、具体候选标识与摘要、统计比较、通用能力和格式等检查。退出码 0 表示所选阶段通过，1 表示未通过，2 表示文件或参数等输入问题。

### 训练预检也有硬件前提

[训练脚本](../tools/finetune/run_lora.py)默认仅预检。需要来自[训练导出模块](../server/lib/exportFinetune.mjs)的有效数据包、原始登记和报告。还要通过第一阶段且至少有 200 个合格留出项，具备本机 7B 至 14B 的合格 safetensors 基座、匹配模板、LLaMA-Factory 命令、NVIDIA 管理工具和至少 8192 MiB 可用显存。

```sh
python -B tools/finetune/run_lora.py --bundle BUNDLE.json --model MODEL_DIR --template TEMPLATE --stage sft --report REPORT.json --registration REGISTRATION.json
```

模板名和目录须替换成实际本机资源。可选阶段为 `sft` 或 `dpo`。检查输出的 `ready`、`trained` 或 `blocked`。只有同时显式传入 `--train` 和 `--authorize` 才会开始训练。实际训练会暂存明文样例并产生适配器，应使用获准的隔离工作目录。异常中断后可能需要检查残留文件。

[适配器切换](../server/lib/adapterSwitch.mjs)还会核对当前授权、候选标识、文件摘要及该候选的完整评估。训练成功本身不能启用它。
