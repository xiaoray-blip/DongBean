"""One offline LoRA candidate. stdin: {"samples":[{"question":...,"answer":...}]}.

Only authorized corrections and screened preferences belong here. Run in a fresh process with
the inference worker stopped. A verified active parent may seed a new, separate
candidate. Its original files and the base model are never modified.
"""

from collections import Counter
import hashlib
import json
import math
import os
from pathlib import Path
import random
import re
import statistics
import sys
from time import monotonic
import unicodedata

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine


# Fixed before training. None of these examples are optimized or used for
# checkpoint selection. More extensive review is needed before real deployment.
GENERAL = (
    ("计算 3+4 的结果，只回阿拉伯数字。", "7"),
    ("计算 11-9 的结果，只回阿拉伯数字。", "2"),
    ("只输出单词 apple 的首字母。", "a"),
    ("只输出汉字“春天”的第一个字。", "春"),
    ("将“good morning”翻译成中文，只写译文。", "早上好"),
    ("请把数字 3 放在一个 JSON 数组中。只输出该数组。", "[3]"),
)
LIVE = (
    ("只用一个阿拉伯数字回答，不要解释。2 加 3 等于几？", "5"),
    ("只用一个阿拉伯数字回答，不要解释。9 减 1 等于几？", "8"),
    ("只输出单词 banana 的第一个字母，不要解释。", "b"),
)
SEED = 16071
EPOCHS = 3
RATE = 0.00022
# The assessment endpoint uses this fixed, answer-free instruction. Teach
# both the ordinary and assessment contexts using only the training split.
_ASSESSMENT = "按要求简短作答，若要求特定格式，请严格遵守。"
CONDITIONS = {
    "heldout": "平均每题回复 NLL 至少下降 2% 且下降量不小于 0.02，单题最多上升 0.02。",
    "general": "6 道固定题平均回复 NLL 最多上升 0.03，单题最多上升 0.12。"
               "基座至少两题首词元正确，原本正确的首词元必须保留。",
    "frozen": "仅末 8 层中的注意力 Q、V LoRA 参数参与训练。基座参数不变。",
    "baseGeneral": "每轮同时复查初始基座，限制各轮微小退化的累积。",
    "anchors": "另行授权的旧任务只做回归验证。平均回复 NLL 不得升高，单题最多上升 0.05，保持正确首词元。",
}


class Rejected(ValueError):
    """A message safe to show without reproducing user data."""


def key(text):
    text = unicodedata.normalize("NFKC", text).casefold()
    return "".join(c for c in text if not c.isspace() and unicodedata.category(c)[0] not in "CP")


def _pairs(samples, questions):
    output = []
    for i, sample in enumerate(samples, 1):
        if not isinstance(sample, dict):
            raise Rejected(f"第 {i} 条记录格式不对。")
        pair = []
        for field in ("question", "answer"):
            value = sample.get(field)
            if (not isinstance(value, str) or not 1 <= len(value.strip()) <= 512
                    or "<|" in value or "\x00" in value):
                raise Rejected(f"第 {i} 条问答须各为 1 至 512 字且不能含模型控制标记。")
            pair.append(value.strip())
        question = key(pair[0])
        if not question or question in questions:
            raise Rejected(f"第 {i} 条问题无有效文字、与其他问题重复或命中回归题。")
        questions.add(question)
        output.append(tuple(pair))
    return output


def _preference_holdout(ordered, sources, n):
    # Several facts can be derived from the same task. Keep the entire task on
    # one side, even when the user tried a different order for the same apps.
    groups = {}
    tasks = {"time", "sequence", "layout", "quiet", "visit", "failed", "rate", "calendar"}
    for index, (question, _) in enumerate(ordered):
        source = sources.get(question)
        group = ("manual", index)
        if source:
            kind, *parts = source.split(":")
            # Match preferenceBatch.cjs: a service and all of its fields are
            # one task, even if projected into many separate training pairs.
            if kind in {"service", "detail"} and parts:
                group = ("task", parts[0])
            else:
                group = ("task", *sorted(parts)) if kind in tasks and parts else ("preference", source)
        groups.setdefault(group, []).append(index)

    # Bounded subset sum. For each feasible (size, preferences), retain the
    # earliest hash-ranked option, independent of input order and answer text.
    # Round up only if needed to keep groups intact. Always train on at least
    # half the rows and at least four examples for the adapter lineage.
    maximum = min(len(ordered) // 2, len(ordered) - 4)
    choices = {(0, 0): ()}
    for group, indexes in groups.items():
        for (size, count), picked in list(choices.items()):
            if size + len(indexes) > maximum:
                continue
            state = size + len(indexes), count + (0 if group[0] == "manual" else len(indexes))
            candidate = tuple(sorted((*picked, *indexes)))
            choices[state] = min(choices.get(state, candidate), candidate)
    options = [(size, abs(count * len(ordered) - size * len(sources)), picked)
               for (size, count), picked in choices.items() if size >= n]
    if not options:
        raise Rejected("同一任务的偏好需一同留出，训练至少保留 4 条且不少于一半。请补充其他任务或人工纠正。")
    return set(min(options)[-1])


def prepare(payload):
    samples = payload.get("samples") if isinstance(payload, dict) else None
    if not isinstance(samples, list) or not 6 <= len(samples) <= 24:
        raise Rejected("请选择 6 到 24 条已授权的偏好或人工纠正。")
    output = _pairs(samples, {key(q) for q, _ in GENERAL + LIVE})
    sources = {}
    for sample, (question, _) in zip(samples, output):
        source = sample.get("preferenceKey", "")
        if not isinstance(source, str) or source and (
                not re.fullmatch(r"[A-Za-z0-9_-]{1,40}(:[A-Za-z0-9_-]{1,40}){0,6}", source)
                or source in sources.values()):
            raise Rejected("偏好来源格式无效或重复，请重新选择独立样本。")
        if source:
            sources[question] = source

    # Order-independent split. The test fold is selected before model loading.
    # Repeated answers leaking across the split disqualify this candidate.
    ordered = sorted(output, key=lambda row: hashlib.sha256(key(row[0]).encode()).digest())
    n = math.ceil(len(ordered) / 4)
    held = _preference_holdout(ordered, sources, n) if sources else set(range(n))
    train = [row for i, row in enumerate(ordered) if i not in held]
    test = [row for i, row in enumerate(ordered) if i in held]
    if {key(a) for _, a in train}.intersection(key(a) for _, a in test):
        raise Rejected("训练题和留出题的答案重复，请选取不同的实际案例。")
    return train, test


def regression_cases(payload, train, held):
    anchors = payload.get("anchors", [])
    if not isinstance(anchors, list) or len(anchors) == 1 or len(anchors) > 24:
        raise Rejected("旧任务验收题可留空，或提供 2 到 24 题。")
    seen = {key(q) for q, _ in train + held + list(GENERAL + LIVE)}
    cases = _pairs(anchors, seen)
    if {key(a) for _, a in train}.intersection(key(a) for _, a in cases):
        raise Rejected("验收题与本轮训练题的答案重复。")
    return cases


def question_id(identifier, q):
    # Distinguish exact repeats without storing raw questions or answers.
    return hashlib.sha256((identifier + "\0" + key(q)).encode("utf-8")).hexdigest()


def reject_overlap(lineage, rows):
    for record in lineage:
        trained = set(record.get("trainKeys", []))
        if trained and any(question_id(record["id"], q) in trained for q, _ in rows):
            raise Rejected("本轮问题命中了历史训练题，请改用新的样本和独立验收题。")


def reject_leakage(lineage, train, held, anchors):
    # Old examples may be erased from the local archive without erasing
    # previously trained weights. Protect the train/test boundary in that case.
    reject_overlap(lineage, train + held + anchors + list(LIVE))
    for entry in lineage:
        prefix = entry["id"]
        tested = set(entry.get("reviewKeys", ()))
        learned_answers = set(entry.get("answerKeys", ()))
        tested_answers = set(entry.get("reviewAnswerKeys", ()))
        if any(question_id(prefix, q) in tested or question_id(prefix, a) in tested_answers
               for q, a in train):
            raise Rejected("不能将历史留出题或验收题用于新一轮参数训练。")
        if any(question_id(prefix, a) in learned_answers for _, a in held + anchors):
            raise Rejected("留出题或验收题与历史训练答案重复。")


def destination(raw):
    path = Path(raw)
    if (not path.is_absolute() or raw.startswith(("//", "\\\\"))
            or path.exists() or path.is_symlink() or not path.parent.is_dir()):
        raise Rejected("请指定一个尚未创建的本机候选目录，父目录必须已存在。")
    if os.name == "nt":
        import ctypes
        if ctypes.windll.kernel32.GetDriveTypeW(str(path.resolve().anchor)) != 3:
            raise Rejected("候选目录必须位于本机固定磁盘。")
    return path


def check_metrics(before, after, general_before, general_after, frozen,
                  base_general=None, anchors_before=(), anchors_after=()):
    def compare(left, right):
        if len(left) != len(right) or len(left) < 2:
            raise Rejected("评测记录不完整。")
        a, b = [x[0] for x in left], [x[0] for x in right]
        if not all(math.isfinite(n) and n >= 0 for n in a + b):
            raise Rejected("评测出现非有限数值，已停止。")
        return dict(count=len(a), before=statistics.mean(a), after=statistics.mean(b),
                    maxIncrease=max(y - x for x, y in zip(a, b)),
                    firstCorrectBefore=sum(x[1] for x in left),
                    firstCorrectAfter=sum(x[1] for x in right),
                    firstLost=sum(x[1] and not y[1] for x, y in zip(left, right)))

    held = compare(before, after)
    general = compare(general_before, general_after)
    if general["count"] != len(GENERAL):
        raise Rejected("缺少通用回归题。")
    base = compare(general_before if base_general is None else base_general, general_after)

    def retained(m):
        return (m["after"] <= m["before"] + 0.03 and m["maxIncrease"] <= 0.12
                and m["firstCorrectBefore"] >= 2 and m["firstLost"] == 0)

    checks = {
        "heldout": (held["before"] - held["after"] >= max(0.02, 0.02 * held["before"])
                    and held["maxIncrease"] <= 0.02),
        "general": retained(general),
        "baseGeneral": retained(base),
        "frozen": bool(frozen),
    }
    metrics = {"heldout": held, "general": general, "baseGeneral": base}
    if anchors_before or anchors_after:
        old = metrics["anchors"] = compare(anchors_before, anchors_after)
        checks["anchors"] = (old["after"] <= old["before"] and old["maxIncrease"] <= 0.05
                             and old["firstLost"] == 0)
    return checks, metrics


def _shared_format(train, preferences, gentle):
    """Only homogeneous corrections with distinct variable fields qualify."""
    if gentle or preferences or len(train) < 4:
        return False
    for column in zip(*train):
        prefix = os.path.commonprefix(column)
        suffix = os.path.commonprefix([s[::-1] for s in column])
        if (min(len(prefix.strip()), len(suffix.strip())) < 2 or len(set(column)) != len(column)
                or any(not s[len(prefix):-len(suffix)].strip() for s in column)):
            return False
    return True


def _schedule(count, structured, inherited, gentle):
    if gentle:
        return 2, RATE
    if not structured:
        return EPOCHS, RATE
    if inherited:
        # The parent may already express the format. Consolidate cautiously.
        return EPOCHS, RATE / 3
    # Give tiny structured batches enough optimizer steps to learn the
    # opening tokens. Never extend a larger batch beyond the normal budget.
    return max(EPOCHS, min(9, 36 // count)), RATE


def encode(tok, row, system=None):
    question, answer = row
    messages = [{"role": "user", "content": question}]
    if system:
        messages.insert(0, {"role": "system", "content": system})
    prompt = tok.apply_chat_template(messages, tokenize=False, add_generation_prompt=True,
                                     enable_thinking=False)
    prefix = tok.encode(prompt, add_special_tokens=False)
    target = tok.encode(answer, add_special_tokens=False)
    if not 1 <= len(prefix) <= 256 or not 1 <= len(target) <= 160:
        raise Rejected("请缩短样本。分词后问题含模板最多 256 个词元，回答最多 160 个。")
    if set(target).intersection(tok.all_special_ids):
        raise Rejected("回答不能含特殊词元。")
    return prefix, target


def _cpu_convolutions(base):
    # Qwen3.5 uses depthwise Conv1d. Some x64 CPUs can run oneDNN's BF16
    # forward but reject its backward. Promote only these small convolutions
    # to FP32 in this private training process. Neither the frozen parameters
    # nor the global math backend are changed.
    import torch
    from types import MethodType

    def forward(module, input):
        bias = module.bias.float() if module.bias is not None else None
        result = torch.nn.functional.conv1d(input.float(), module.weight.float(), bias, module.stride,
                                            module.padding, module.dilation, module.groups)
        return result.to(input.dtype)

    for module in base.modules():
        if (type(module) is torch.nn.Conv1d and module.weight.device.type == "cpu"
                and module.weight.dtype == torch.bfloat16 and module.padding_mode == "zeros"):
            module.forward = MethodType(forward, module)


def _preference_weights(train_set, flags):
    # Count each token once per training preference. Bound the discount so
    # shared words remain learnable, while repetitive templates and EOS do
    # not dominate a short preference. Each answer keeps total weight one.
    frequency = Counter(token for (_, target), flag in zip(train_set, flags)
                        if flag for token in set(target))
    result = []
    for (_, target), flag in zip(train_set, flags):
        if not flag:
            result.append(None)
            continue
        weights = [1 / math.sqrt(min(4, frequency[token])) for token in target]
        weights.append(min(1., sum(weights) / 7))
        total = sum(weights)
        result.append([w / total for w in weights])
    return result


def train_candidate(train, held, output, anchors=None, parent="", parent_sha="", gentle=False,
                    requires_review=False, preferences=()):
    # The host enforces a tighter shared deadline for a complete round.
    deadline = monotonic() + 600
    import torch
    from peft import LoraConfig, TaskType, get_peft_model, get_peft_model_state_dict
    from safetensors.torch import save_file

    folder = engine._directory()
    _, weight_bytes = engine._metadata(folder)
    if weight_bytes > 5 * 1024**3:
        raise Rejected("这台实验台暂支持权重不超过 5 GiB 的小模型训练。")
    fingerprint = engine.base_fingerprint(folder)
    anchors = anchors or []
    inherited, generation = None, 1
    if parent:
        if not engine._ADAPTER_ID.fullmatch(parent) or parent == output.name:
            raise Rejected("训练父版本编号无效。")
        cfg, data, lineage, digest = engine.approved_lineage(folder, output.parent / parent, fingerprint)
        if digest != parent_sha:
            raise Rejected("父版本在确认后发生变化。")
        generation = len(lineage) + 1
        if generation > engine.MAX_GENERATIONS:
            raise Rejected("版本链过长，请重新从基座评估。")
        reject_leakage(lineage, train, held, anchors)
        inherited = cfg, data
    torch.manual_seed(SEED)
    rng = random.Random(SEED)
    engine.load(use_adapter=False, training=True)
    device, tok, base, name = engine._runtime
    if base.device.type not in ("cpu", "cuda"):
        raise Rejected("训练设备不可用，未切换模型。")
    train_set = [encode(tok, row) for row in train]
    flags = [question in preferences for question, _ in train]
    structured = _shared_format(train, preferences, gentle)
    assessment = train_set
    if structured:
        try:
            assessment = [encode(tok, row, _ASSESSMENT) for row in train]
        except Rejected:
            # The additional context may exceed the original length cap.
            structured = False
    epochs, rate = _schedule(len(train), structured, bool(inherited), gentle)
    weighted_rows = list(zip(train_set, assessment, _preference_weights(train_set, flags)))
    eval_set = [encode(tok, row) for row in held + list(GENERAL) + anchors]

    # The base remains off the optimizer. No changes are saved to its directory.
    base.requires_grad_(False)
    originals = [(p, p._version) for p in base.parameters()]
    if base.device.type == "cpu":
        _cpu_convolutions(base)
    config = getattr(base.config, "text_config", base.config)
    layers = config.num_hidden_layers
    layer_ids = list(range(max(0, layers - 8), layers))
    if inherited:
        if inherited[0].get("layers_to_transform") != layer_ids:
            raise Rejected("父版本和当前训练层不匹配。")
        net = engine._attach(base, *inherited, trainable=True)
    else:
        lora = LoraConfig(task_type=TaskType.CAUSAL_LM, r=4, lora_alpha=8,
                          lora_dropout=0.0, bias="none", target_modules=["q_proj", "v_proj"],
                          layers_to_transform=layer_ids)
        if structured:
            # Seed the adapter itself. A loader can consume random draws while
            # instantiating the frozen base, before the optimizer ever runs.
            torch.manual_seed(SEED)
        net = get_peft_model(base, lora)
    variables = [p for p in net.parameters() if p.requires_grad]
    if not variables or any("lora_" not in n for n, p in net.named_parameters() if p.requires_grad):
        raise Rejected("未能隔离 LoRA 参数，停止训练。")

    def loss(row, training, weights=None):
        if monotonic() >= deadline:
            raise Rejected("训练超时，保留原模型。")
        engine.require_headroom()
        prefix, target = row
        # Score only response tokens, never the input. EOS participates only
        # during training, so shorter answers can't pass by learning EOS alone.
        if training:
            target = target + [tok.eos_token_id]
        tokens = torch.tensor([prefix + target[:-1]], device=base.device)
        labels = torch.tensor(target, device=base.device)
        logits = net(input_ids=tokens, use_cache=False, logits_to_keep=len(target)).logits[0].float()
        if training and weights is not None:
            terms = torch.nn.functional.cross_entropy(logits, labels, reduction="none")
            value = terms.dot(terms.new_tensor(weights))
        else:
            value = torch.nn.functional.cross_entropy(logits, labels)
        return value, logits[0].argmax() == labels[0]

    @torch.no_grad()
    def evaluate():
        net.eval()
        values = [(nll.item(), bool(hit)) for nll, hit in (loss(row, False) for row in eval_set)]
        boundary = len(held) + len(GENERAL)
        return values[:len(held)], values[len(held):boundary], values[boundary:]

    with net.disable_adapter():
        before, general_before, anchors_before = evaluate()
    base_general = general_before
    if inherited:
        before, general_before, anchors_before = evaluate()
    optimizer = torch.optim.AdamW(variables, lr=rate, weight_decay=0.01)
    net.train()
    for epoch in range(epochs):
        rng.shuffle(weighted_rows)
        for ordinary, assessed, weights in weighted_rows:
            row = assessed if epoch % 2 else ordinary
            optimizer.zero_grad(set_to_none=True)
            value, _ = loss(row, True, weights)
            if not torch.isfinite(value):
                raise Rejected("损失异常，已停止训练。")
            value.backward()
            torch.nn.utils.clip_grad_norm_(variables, 1.0, error_if_nonfinite=True)
            optimizer.step()
    after, general_after, anchors_after = evaluate()
    frozen = all(not p.requires_grad and p.grad is None and p._version == v for p, v in originals)
    checks, metrics = check_metrics(before, after, general_before, general_after, frozen,
                                    base_general, anchors_before, anchors_after)
    passed = all(checks.values())
    labels = dict(heldout="留出题", general="通用题", frozen="冻结检测", baseGeneral="基座回归", anchors="旧任务")
    missed = "、".join(labels[k] for k, passed_gate in checks.items() if not passed_gate)
    h, g = metrics["heldout"], metrics["general"]
    summary = (f"第 {generation} 轮，训练 {len(train)} 题，留出 {len(held)} 题，旧任务 {len(anchors)} 题。"
               f"留出 NLL {h['before']:.3f} → {h['after']:.3f}，"
               f"通用 NLL {g['before']:.3f} → {g['after']:.3f}。"
               + ("通过小样本门槛，尚未启用。" if passed else f"{missed}未通过，不能启用。"))
    output.mkdir(exist_ok=False)
    # PEFT's generated model card includes a local username/path. Export only
    # adapter tensors and configuration, with no generated card or example text.
    state = get_peft_model_state_dict(net, save_embedding_layers=False)
    save_file({k: v.detach().cpu().contiguous() for k, v in state.items()},
              str(output / "adapter_model.safetensors"), metadata={"format": "pt"})
    policy = net.peft_config["default"]
    policy.base_model_name_or_path = "dongbean-local-base"
    policy.inference_mode = True
    policy.save_pretrained(str(output))

    def digest(filename):
        return hashlib.sha256((output / filename).read_bytes()).hexdigest()

    if base.device.type == "cuda":
        peak = torch.cuda.max_memory_allocated()
    else:
        import psutil
        memory = psutil.Process().memory_info()
        peak = getattr(memory, "peak_wset", memory.rss)
    report = dict(ok=True, format=3, id=output.name, parent=parent, parentSha256=parent_sha,
                  generation=generation, trainKeys=[question_id(output.name, q) for q, _ in train],
                  answerKeys=[question_id(output.name, a) for _, a in train],
                  reviewKeys=[question_id(output.name, q) for q, _ in held + anchors],
                  reviewAnswerKeys=[question_id(output.name, a) for _, a in held + anchors],
                  approved=passed, summary=summary, model=name, base=fingerprint,
                  adapterSha256=digest("adapter_model.safetensors"), configSha256=digest("adapter_config.json"),
                  checks=checks, metrics=metrics, conditions={k: CONDITIONS[k] for k in checks},
                  trained=len(train), epochs=epochs, lr=rate, structured=structured, seed=SEED, device=device,
                  requiresReview=requires_review,
                  precision=str(base.dtype).removeprefix("torch."), peakMiB=round(peak / 1024**2),
                  parameters=sum(p.numel() for p in variables),
                  limits="少量独立问题与固定题的似然评估，不能证明真实回答质量。重复试验会降低留出题的独立性。")
    # A partial directory has no readable approval until the very last write.
    pending = output / "report.tmp"
    pending.write_text(json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2), "utf-8")
    pending.replace(output / "report.json")
    return report


def verify(raw):
    """Check version, parent, base and serialized tensors before activation."""
    from safetensors.torch import load
    path = Path(raw)
    if (not path.is_absolute() or raw.startswith(("//", "\\\\"))
            or not engine._ADAPTER_ID.fullmatch(path.name)):
        raise Rejected("候选位置无效。")
    base = engine._directory()
    engine._metadata(base)
    config, weights, _, digest = engine.approved_lineage(base, path)
    cfg = json.loads((base / "config.json").read_bytes())
    layers = cfg.get("text_config", cfg)["num_hidden_layers"]
    target = list(range(max(0, layers - 8), layers))
    if config.get("layers_to_transform") != target:
        raise Rejected("候选层不匹配。")
    params = load(weights)
    pairs = set()
    for name, tensor in params.items():
        match = re.search(r"\.layers\.(\d+)\.[\w.]+\.(q_proj|v_proj)\.lora_([AB])\.weight$", name)
        if (not match or int(match[1]) not in target or tensor.ndim != 2
                or tensor.shape[0 if match[3] == "A" else 1] != 4
                or not tensor.is_floating_point() or not tensor.isfinite().all()):
            raise Rejected("候选参数格式不匹配。")
        pairs.add(match.groups())
    if not pairs or any((i, module, side) not in pairs for i, _, _ in pairs
                        for module in ("q_proj", "v_proj") for side in ("A", "B")):
        raise Rejected("候选参数不完整。")
    return dict(ok=True, approved=True, id=path.name, digest=digest)


def verify_live(raw):
    """Load the exact candidate in an isolated process BEFORE switching it on."""
    from threading import Event
    checked = verify(raw)
    os.environ["DONGBEAN_ADAPTER"] = raw
    engine.load()
    if not engine.model_name().endswith(" + LoRA"):
        raise Rejected("候选未加载到指定设备。")
    for question, expected in LIVE:
        output = "".join(engine.stream([dict(role="user", content=question)], Event(),
                                      max_tokens=16, temperature=0))
        if output.strip() != expected:
            raise Rejected("重载后的独立生成检查失败，保留原版。")
    return dict(**checked, live=len(LIVE))


def blind(raw):
    """Generate without labels, retrieval, user history, or a selected adapter.

    Base, parent and candidate see identical prompts through the normal sampler.
    The model directory is opened once. Each PEFT adapter is unloaded unmerged.
    """
    from threading import Event
    request = json.loads(sys.stdin.buffer.read(100000).decode("utf-8-sig"))
    questions = request.get("questions")
    if (set(request) != {"questions", "digest"} or not isinstance(questions, list)
            or not 2 <= len(questions) <= 32):
        raise Rejected("请提交独立实答题。")
    seen = {key(q) for q, _ in GENERAL + LIVE}
    for q in questions:
        if (not isinstance(q, str) or not 0 < len(q) <= 512 or not key(q)
                or key(q) in seen or "<|" in q or "|>" in q or "\x00" in q):
            raise Rejected("盲测题无效、重复或与既有复验题相同。")
        seen.add(key(q))
    checked = verify(raw)
    folder = Path(raw)
    base = engine._directory()
    fingerprint = engine.base_fingerprint(base)
    config, weights, lineage, digest = engine.approved_lineage(base, folder, fingerprint)
    if digest != checked["digest"] or digest != request["digest"]:
        raise Rejected("实答候选在提交后发生变化。")
    reject_overlap(lineage, [(q, "") for q in questions])
    for record in lineage:
        if not record.get("trainKeys") or any(question_id(record["id"], q) in
                                               record.get("reviewKeys", []) for q in questions):
            raise Rejected("题目可能已参与往期验收，请更换。")
    parent = lineage[0].get("parent", "")
    variants = []
    if parent:
        cfg, data, _, previous = engine.approved_lineage(base, folder.parent / parent, fingerprint)
        if previous != lineage[0]["parentSha256"]:
            raise Rejected("父版本已改变。")
        variants.append((parent, cfg, data))
    variants.append((folder.name, config, weights))
    engine.load(use_adapter=False)
    device, tokenizer, net, name = engine._runtime

    def answer():
        return ["".join(engine.stream([dict(role="user", content=q)], Event(),
                                      max_tokens=64, temperature=0)).strip() for q in questions]

    results = [{"id": "", "answers": answer()}]
    for identifier, cfg, data in variants:
        model = engine._attach(net, cfg, data)
        engine._runtime = device, tokenizer, model, name + " + LoRA"
        results.append({"id": identifier, "answers": answer()})
        if identifier != folder.name:
            net = model.unload().eval()
            engine._runtime = device, tokenizer, net, name
    return dict(ok=True, id=folder.name, digest=digest, parent=parent, results=results)


def run_from_stdin(raw_path):
    output = destination(raw_path)
    raw = sys.stdin.buffer.read(196609)
    if len(raw) > 196608:
        raise Rejected("样本总量超出 192 KiB。")
    payload = json.loads(raw.decode("utf-8-sig"))
    train, test = prepare(payload)
    anchors = regression_cases(payload, train, test)
    parent, parent_sha = payload.get("parent", ""), payload.get("parentSha256", "")
    if (not isinstance(parent, str) or not isinstance(parent_sha, str)
            or bool(parent) != bool(parent_sha)
            or parent and (not engine._ADAPTER_ID.fullmatch(parent) or not re.fullmatch("[0-9a-f]{64}", parent_sha))):
        raise Rejected("父版本标识不完整。")
    gentle = payload.get("gentle", False)
    if not isinstance(gentle, bool):
        raise Rejected("训练模式无效。")
    review = payload.get("requiresReview", False)
    if not isinstance(review, bool):
        raise Rejected("验收策略无效。")
    preferences = {x["question"].strip() for x in payload["samples"] if x.get("preferenceKey")}
    return train_candidate(train, test, output, anchors, parent, parent_sha, gentle, review, preferences)


def main():
    channel = sys.stdout.buffer
    sys.stdout = sys.stderr
    try:
        if len(sys.argv) == 3 and sys.argv[1] == "--blind":
            result = blind(sys.argv[2])
        elif len(sys.argv) == 3 and sys.argv[1] == "--verify-live":
            result = verify_live(sys.argv[2])
        elif len(sys.argv) == 3 and sys.argv[1] == "--verify":
            result = verify(sys.argv[2])
        elif len(sys.argv) == 2:
            result = run_from_stdin(sys.argv[1])
        else:
            raise Rejected("请提供候选目录的绝对路径。")
    except Exception as exc:
        if isinstance(exc, (Rejected, engine.CapacityError)):
            message = str(exc)
        elif isinstance(exc, (json.JSONDecodeError, UnicodeError)):
            message = "请提供 UTF-8 格式的问答 JSON。"
        elif isinstance(exc, ImportError):
            message = "请检查本地环境的 torch、transformers 与 peft。"
        else:
            message = f"训练未完成（{type(exc).__name__}），请检查模型、显存与候选目录。"
        result = dict(ok=False, approved=False, summary=message)
    channel.write((json.dumps(result, ensure_ascii=False, allow_nan=False) + "\n").encode("utf-8"))
    channel.flush()
    return 0 if result["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
