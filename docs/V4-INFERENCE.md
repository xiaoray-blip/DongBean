# 核对本机推理设备、加速路径和短答结果

在「模型管理 → 引擎状态」先看实际加载的模型和设备。若预热成功但没有加速标记，依次检查基座类型、是否使用个人适配器、运行库版本、剩余显存和实际输入长度。预热成功可以只表示基座已加载。要测试通用问答和加载中接管，请用[对话复验](V4-CONVERSATION.md)。

## 先确认模型能加载

[本机加载器](../tools/companion/engine.py)检查 Qwen2、Qwen2.5、Qwen3 和 Qwen3.5 文本模型。需完整模型目录，包含 `config.json`、`tokenizer.json`、`tokenizer_config.json` 和非空 safetensors 权重，分片模型需有索引及其引用的全部分片。仅有适配器的目录无法用作基座。应选支持关闭思考过程的指令模型。开发环境可用 `DONGBEAN_MODEL` 指定本机目录。

[设备规划](../tools/companion/engine.py)依据权重总字节、可用内存、空闲显存及原生 BF16 支持选择路径。以下为加载前估算，实际分配仍可能失败。

| 条件 | 推理选择 |
| --- | --- |
| CUDA 可用，原生支持 BF16，空闲显存至少为权重大小加 1 GiB，可用内存至少 1536 MiB | 优先以 BF16 加载到 GPU。加载发生 CUDA 显存不足时清理并重新评估 CPU |
| GPU 不满足或设置 `DONGBEAN_CPU=1` | 可用内存至少为权重大小加 1536 MiB 时可尝试 CPU。达到两倍权重大小加预留量时优先 FP32，否则使用 BF16 |
| CPU 内存也不足 | 停止加载，检查设备压力和模型大小。训练另有更高预留及 5 GiB 权重上限 |

普通本机问答按已授权选择核对个人适配器，强制基座的检查与私密问答独立于个人选择。[宿主](../scripts/engine.cjs)在启动、复用、接管和收取完整答复时核对基座与选择记录。生成期间首次启用、换版、撤回、损坏或替换同名审核报告，都可能使在途结果失效。无关候选不影响当前版本。身份判定与限制见[同路径更换](V4-IDENTITY.md)，恢复操作见[个人版本管理](V4-TRAINING.md)。

## 分别看三个运行标记

[工作进程](../tools/companion/worker.py)只报告实际运行过的路径。显式 GPU 预热可以由探针触发标记，未预热的前台基座则在真实请求时检查资格。标记只对该进程有意义，不能证明每个输入都使用了同一实现。

| 标记 | 代码中的必要条件 | 仍由原实现处理的情况 |
| --- | --- | --- |
| `prefill` | Transformers 5.12.1、PyTorch 版本去掉构建后缀为 2.11.0、CUDA 当前设备 0、推理模式、至少 512 MiB 空闲显存，且存在符合结构要求的 Qwen3.5 线性注意力层 | CPU、个人适配器、训练、非默认流、形状或类型不符、重入及超出已通过长度档位时走原计算 |
| `decode` | PyTorch 2.11.0+cu128、24 层的指定 Qwen3.5 结构、18 个合格线性注意力块、至少 1 GiB 空闲显存。每层连续两步状态转换都要通过 | 只处理已初始化单批缓存上的一个新词元。权重地址或版本、张量、缓存、掩码及参数条件变化时回退 |
| `attention` | 已通过线性解码，六个全注意力层满足 SDPA、隐藏宽度 2048、8 个查询头和 2 个键值头等约束，并再次满足 1 GiB 显存检查 | 仅捕获固定投影与前馈部分。动态缓存更新和按实际键长度执行的注意力仍用原实现 |

[预填充实现](../tools/companion/prefill.py)先准备 64、128、192、256 四档。全注意力加速通过后，才依次尝试 512、768 两档，每次分配前还需至少 2.5 GiB 空闲显存。若只通过部分档位，较长输入仍按原函数处理，不能把 768 当作模型上下文上限。

### 保证结果一致的检查

- 把查询和键先按原始步幅归一化，再放入分块缓冲。查询、键、值使用单批 BF16，衰减项使用 FP32。64 行分块的精简实现另要求 PyTorch 2.11.0+cu128 和计算能力恰为 12.0。其他设备或精简实现验证失败时仍可尝试原计算图。
- 分块计算保留原始归约顺序。输出及递归状态要有限，形状、类型和位模式一致，连零的符号也检查。统一补长投影曾改变舍入，现保留原长投影及动态注意力。
- 生成线程独占通过检查的图。每步清空可见输入与输出，结果和缓存交给本轮独立张量。正常结束、取消或异常退出时，对用过的内部工作区执行零值清理后再释放锁。不跨请求缓存问题、答案或键值状态。

## 分层复验

在仓库根目录安装锁定依赖，并准备 Python 3。第一组使用合成子进程验证换版与撤回，不用个人权重。

```sh
node --test --test-concurrency=1 scripts/v4-identity.test.cjs scripts/v4-lora-invalidation.test.cjs
```

下面的命令会**加载真实本机模型**。先配置 `DONGBEAN_PYTHON` 和 `DONGBEAN_MODEL`，准备匹配的 GPU、离线依赖与 Qwen3.5-2B 基座。逐项执行，避免多个模型进程争用显存。

```powershell
$env:HF_HUB_OFFLINE = '1'
$env:TRANSFORMERS_OFFLINE = '1'
$env:HF_HUB_DISABLE_TELEMETRY = '1'
& $env:DONGBEAN_PYTHON -B -X utf8 tools/companion/test_prefill.py --cuda --model -v
& $env:DONGBEAN_PYTHON -B -X utf8 tools/companion/test_worker.py --gpu --adapter -v
& $env:DONGBEAN_PYTHON -B -X utf8 tools/companion/test_worker.py --gpu --prepared -v
$out = Join-Path $env:TEMP ('inference-' + [guid]::NewGuid().ToString('N'))
node scripts/compile-engine.cjs $out
$checks = @('--require-agreement','--require-correct','--require-prefill','--require-decode','--require-deadlines')
foreach ($round in 1..3) {
    node scripts/verify-service-local.cjs $out --repeat @checks
    if ($LASTEXITCODE) { throw "第 $round 组未通过" }
}
node scripts/verify-service-local.cjs $out --distinct @checks
```

1. [数值测试](../tools/companion/test_prefill.py)检查合成输入 1 至 768 的每个长度与两种布局。全模型另取 23 组互异输入，含 769 和 1025 的原生回退，每组运行 7 或 25 步，共 233 步。逐位比较全部输出分数与 24 层的卷积、递归或键值状态。取消真实生成后再查线程退出、锁和缓冲区清理。只跑默认测试会跳过标为 GPU 或真实模型的项目。
2. [进程测试](../tools/companion/test_worker.py)检查协议、设备、适配器和收到首个片段后取消再问。`--prepared` 另查预热握手，`--adapter` 启用独立的适配器验证。
3. [服务脚本](../scripts/verify-service-local.cjs)使用临时档案，先验证规则设计和相同版本结果复用，再等待基座就绪。`--repeat` 将五道短算式重复五轮，`--distinct` 遍历两个正整数和不超过 9 的 36 个有序加法问题。`--require-agreement` 检查最后的「按行拆分」设计中模型与规则一致。若改用 `--idle-preparation`，还会核对基座尚未启动时计算工具能独立回答及一次性空闲预热的授权。

短答去首尾空白后必须精确等于预期数字。首个合格结果和完成目标都看完整非空答复。严格模式要求全部答对并满足本轮两个目标，且预算未超过 330、1080 毫秒。分位数按升序取样本数乘比例后向上取整的位置。首问、慢答都保留。这里的短答计时从就绪后开始，等待基座另列。
