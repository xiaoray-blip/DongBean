"""Local Qwen inference. No network calls, saved conversations or tool execution."""

import hashlib
import json
import os
import re
import stat
import sys
from contextlib import nullcontext
from pathlib import Path
from threading import Event, Lock, Thread

MODEL_NAME = "Qwen2.5-1.5B-Instruct"
_ROOT = Path(__file__).resolve().parent
_CACHE = Path.home() / ".cache/huggingface/hub" / f"models--Qwen--{MODEL_NAME}" / "snapshots"
_LOCK = Lock()
_runtime = None
_replay = None

for name in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "HF_HUB_DISABLE_TELEMETRY",
             "HF_HUB_DISABLE_PROGRESS_BARS", "DO_NOT_TRACK"):
    os.environ[name] = "1"
os.environ["TOKENIZERS_PARALLELISM"] = "false"

_MIB = 1024**2
_GIB = 1024**3


class CapacityError(ValueError):
    """Resource rejection safe to show to a user, without file names."""


def _available():
    import psutil
    memory = psutil.virtual_memory().available
    if os.name == "nt":
        # Windows may exhaust its commit limit before running out of RAM.
        import ctypes
        class Status(ctypes.Structure):
            _fields_ = [("length", ctypes.c_uint32), ("load", ctypes.c_uint32),
                        ("phys", ctypes.c_uint64), ("free", ctypes.c_uint64),
                        ("commit", ctypes.c_uint64), ("available", ctypes.c_uint64),
                        ("virtual", ctypes.c_uint64), ("unused", ctypes.c_uint64),
                        ("extended", ctypes.c_uint64)]
        status = Status()
        status.length = ctypes.sizeof(status)
        if not ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status)):
            raise CapacityError("无法检测可用内存，已停止加载。")
        memory = min(memory, status.available)
    return max(0, memory)


def require_headroom():
    if _available() < _GIB:
        raise CapacityError("系统剩余可用内存不足 1 GiB，已停止本次任务。")


def _cuda_status(cuda):
    # A CPU override, a missing GPU driver, and a partially installed driver
    # must all permit offline CPU operation. Do not accept emulated BF16.
    if os.environ.get("DONGBEAN_CPU") != "1":
        try:
            if cuda.is_available():
                return cuda.mem_get_info()[0], cuda.is_bf16_supported(including_emulation=False)
        except (RuntimeError, OSError, AssertionError, AttributeError, TypeError):
            pass
    return 0, False


def _threads(torch):
    return max(1, min(6, (os.cpu_count() or 1) // 2, torch.get_num_threads()))


def _plan(weights, memory, vram, bf16, training):
    def result(backend, precision, reason=""):
        return dict(backend=backend, precision=precision, reason=reason)
    if training and weights > 5 * _GIB:
        return result("unavailable", "none", "当前仅支持权重不超过 5 GiB 的小模型训练。")
    reserve = 2 * _GIB if training else 1536 * _MIB
    if bf16 and vram >= weights + (2 if training else 1) * _GIB and memory >= reserve:
        return result("cuda", "bfloat16")
    if memory < weights + reserve:
        return result("unavailable", "none",
                      f"无可用的 BF16 显卡或显存不足。CPU 路径预计需 {(weights+reserve)/_GIB:.2f} GiB 可用内存。")
    # Prefer FP32 on mainstream CPUs when sufficient RAM is available. Keep
    # the frozen base in BF16 on smaller systems. PEFT trains FP32 adapters.
    precision = "float32" if memory >= weights * 2 + reserve else "bfloat16"
    return result("cpu", precision, "已选用 CPU。显卡已停用、不支持原生 BF16 或显存不足。")


def hardware():
    """No model tensors, user examples, external enumeration or network I/O."""
    label, size = _metadata(_directory())
    import torch
    vram, bf16 = _cuda_status(torch.cuda)
    memory = _available()
    return dict(ok=True, model=label, weightMiB=(size+_MIB-1)//_MIB, availableMiB=memory//_MIB,
                freeVramMiB=vram//_MIB, bf16=bf16, threads=_threads(torch),
                inference=_plan(size, memory, vram, bf16, False),
                training=_plan(size, memory, vram, bf16, True))


def load_model(loader, path, weight_bytes, options, training=False):
    import torch
    vram, bf16 = _cuda_status(torch.cuda)
    plan = _plan(weight_bytes, _available(), vram, bf16, training)
    if plan["backend"] == "cuda":
        try:
            name = torch.cuda.get_device_name(0)
            model = loader.from_pretrained(path, dtype=torch.bfloat16, use_safetensors=True,
                                           **options).eval().to("cuda")
            return model, name
        except torch.cuda.OutOfMemoryError:
            pass
        # Leave the exception's scope before freeing any partial CUDA model.
        torch.cuda.empty_cache()
        plan = _plan(weight_bytes, _available(), 0, False, training)
    if plan["backend"] != "cpu":
        raise CapacityError(plan["reason"])
    torch.set_num_threads(_threads(torch))
    dtype = torch.float32 if plan["precision"] == "float32" else torch.bfloat16
    model = loader.from_pretrained(path, dtype=dtype, use_safetensors=True, **options).eval()
    require_headroom()
    return model, "CPU"


def _directory():
    custom = os.environ.get("DONGBEAN_MODEL", "").strip()
    if custom:
        # An explicit misconfiguration should never silently load a different model.
        if custom.startswith(("//", "\\\\")):
            raise ValueError("请将 DONGBEAN_MODEL 指向本地目录。")
        return Path(custom).expanduser().resolve()
    if (_ROOT / "model").is_dir():
        return _ROOT / "model"
    for path in sorted(_CACHE.glob("*")):
        if (path / "model.safetensors").is_file():
            return path
    raise FileNotFoundError("未找到离线模型。请检查 model 目录或 DONGBEAN_MODEL 路径。")


def _metadata(folder):
    for filename in ("config.json", "tokenizer.json", "tokenizer_config.json"):
        if not (folder / filename).is_file():
            raise FileNotFoundError(f"离线模型缺少 {filename}，请检查模型目录。")
    if (folder / "adapter_config.json").is_file():
        raise ValueError("请选择完整模型目录，不能只加载适配器。")
    cfg = json.loads((folder / "config.json").read_text(encoding="utf-8"))
    family = {"qwen2": "Qwen2", "qwen3": "Qwen3", "qwen3_5": "Qwen3.5",
              "qwen3_5_text": "Qwen3.5"}.get(cfg.get("model_type"))
    if not family:
        raise ValueError("仅支持 Qwen2 / Qwen2.5 / Qwen3 / Qwen3.5 的本地文本对话。")
    parts = [folder / "model.safetensors"]
    index = folder / "model.safetensors.index.json"
    if not parts[0].is_file() and index.is_file():
        data = json.loads(index.read_text(encoding="utf-8"))
        names = set(data["weight_map"].values())
        if not names or any(not re.fullmatch(r"[A-Za-z0-9_.-]+\.safetensors", f) for f in names):
            raise ValueError("无效的 safetensors 分片索引。")
        parts = [folder / f for f in names]
    if not all(f.is_file() and f.stat().st_size for f in parts):
        raise FileNotFoundError("缺少完整的模型权重或分片。仅支持 safetensors。")
    size = sum(f.stat().st_size for f in parts)
    label = folder.name
    if folder.parent.name == "snapshots":
        label = folder.parent.parent.name.split("--")[-1]
    if not label.lower().startswith("qwen"):
        if (size, cfg.get("hidden_size"), cfg.get("num_hidden_layers")) == (3087467144, 1536, 28):
            label = MODEL_NAME
        elif (family == "Qwen3.5" and cfg.get("text_config", {}).get("hidden_size") == 2048
              and cfg["text_config"].get("num_hidden_layers") == 24):
            label = "Qwen3.5-2B"
        else:
            label = family + " · 本地模型"
    if "thinking" in label.lower():
        raise ValueError("请选用支持关闭思考过程的指令模型。")
    return label, size


def model_name():
    return _runtime[3] if _runtime else _metadata(_directory())[0]


def base_fingerprint(folder):
    """Recompute a stable local id for the exact weights, model and tokenizer."""
    names = {"config.json", "generation_config.json", "tokenizer.json", "tokenizer_config.json",
             "model.safetensors.index.json", "vocab.json", "merges.txt", "chat_template.jinja"}
    files = sorted(p for p in folder.iterdir() if p.name in names or p.suffix == ".safetensors")
    digest = hashlib.sha256()
    for f in files:
        digest.update(f.name.encode("utf-8") + b"\0")
        with f.open("rb") as stream:
            digest.update(hashlib.file_digest(stream, "sha256").digest())
    return digest.hexdigest()


_ADAPTER_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
MAX_GENERATIONS = 512


def _safe_blob(path, cap):
    meta = path.lstat()
    if (not stat.S_ISREG(meta.st_mode) or meta.st_nlink != 1 or not 0 < meta.st_size <= cap
            or getattr(meta, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise ValueError("候选文件必须为本机普通文件。")
    with path.open("rb") as f:
        blob = f.read(cap + 1)
    if len(blob) != meta.st_size:
        raise ValueError("候选文件发生了变化。")
    return blob


def _one_version(folder, fingerprint):
    err = "个性化参数未通过审核或与当前模型不匹配。请停用后重试。"
    try:
        if not folder.is_dir() or folder.is_symlink() or folder.resolve() != folder.parent.resolve() / folder.name:
            raise ValueError(err)
        report = _safe_blob(folder / "report.json", 1024**2)
        result = json.loads(report)
        raw = _safe_blob(folder / "adapter_config.json", 1024**2)
        cfg = json.loads(raw)
        data = _safe_blob(folder / "adapter_model.safetensors", 64 * 1024**2)
        if not (result["ok"] is True and result["approved"] is True
                and all(result["checks"][k] is True for k in ("heldout", "general", "frozen"))
                and all(value is True for value in result["checks"].values())
                and result["configSha256"] == hashlib.sha256(raw).hexdigest()
                and result["adapterSha256"] == hashlib.sha256(data).hexdigest()
                and cfg["peft_type"] == "LORA" and cfg["task_type"] == "CAUSAL_LM"
                and cfg["r"] == 4 and cfg["lora_alpha"] == 8
                and set(cfg["target_modules"]) == {"q_proj", "v_proj"}
                and result["base"] == fingerprint):
            raise ValueError(err)
        if result.get("format") == 3:
            if (result["id"] != folder.name
                    or type(result["generation"]) is not int
                    or not 1 <= result["generation"] <= MAX_GENERATIONS
                    or not isinstance(result["parent"], str)
                    or result["checks"].get("baseGeneral") is not True
                    or ("anchors" in result["metrics"]) != ("anchors" in result["checks"])
                    or not isinstance(result["trainKeys"], list)
                    or not 4 <= len(result["trainKeys"]) <= 18
                    or not all(re.fullmatch("[0-9a-f]{64}", value) for value in result["trainKeys"])):
                raise ValueError(err)
            if result["parent"]:
                if (not _ADAPTER_ID.fullmatch(result["parent"])
                        or not re.fullmatch("[0-9a-f]{64}", result["parentSha256"])
                        or result["generation"] <= 1):
                    raise ValueError(err)
            elif result["generation"] != 1 or result["parentSha256"] != "":
                raise ValueError(err)
        elif any(k in result for k in ("format", "generation", "parent", "parentSha256", "trainKeys")):
            raise ValueError(err)
    except (OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError) as exc:
        raise ValueError(err) from exc
    return cfg, data, result, hashlib.sha256(report).hexdigest()


def approved_lineage(base, folder, fingerprint=None):
    """Each child stores a complete adapter and pins its exact parent report.

    Parent reports are data, never file paths. Only sibling UUIDs may be read.
    """
    fingerprint = fingerprint or base_fingerprint(base)
    cfg, data, record, digest = _one_version(folder, fingerprint)
    current = record
    lineage = [record]
    while current.get("parent"):
        parent = folder.parent / current["parent"]
        _, _, ancestor, previous_digest = _one_version(parent, fingerprint)
        if (previous_digest != current["parentSha256"]
                or ancestor.get("generation", 1) != current["generation"] - 1):
            raise ValueError("父版本已改变，不能继续加载。")
        current = ancestor
        lineage.append(current)
    return cfg, data, lineage, digest


def _approved(base, folder):
    return approved_lineage(base, folder)[:2]


def _attach(model, config, data, trainable=False):
    # Only copy the verified bytes of the expected LoRA tensors. No adapter-
    # supplied code, pickle loading or arbitrary module configuration.
    from peft import (LoraConfig, get_peft_model, get_peft_model_state_dict,
                      set_peft_model_state_dict)
    from safetensors.torch import load as read_tensors
    params = read_tensors(data)
    layer_ids = config.get("layers_to_transform")
    if not (isinstance(layer_ids, list) and layer_ids and
            all(type(i) is int and 0 <= i < 128 for i in layer_ids)):
        raise ValueError("适配层配置不正确。")
    policy = LoraConfig(r=4, lora_alpha=8, target_modules=["q_proj", "v_proj"],
                        layers_to_transform=layer_ids, lora_dropout=0., bias="none",
                        inference_mode=not trainable, task_type="CAUSAL_LM")
    wrapped = get_peft_model(model, policy)
    expected = get_peft_model_state_dict(wrapped, save_embedding_layers=False)
    if (params.keys() != expected.keys() or
            any(t.shape != expected[k].shape or not t.is_floating_point() or
                not t.isfinite().all() for k, t in params.items())):
        raise ValueError("个性化参数与当前模型的层结构不符。")
    set_peft_model_state_dict(wrapped, params)
    actual = get_peft_model_state_dict(wrapped, save_embedding_layers=False)
    if any(not actual[k].detach().cpu().equal(t) for k, t in params.items()):
        raise ValueError("个性化参数加载后与原版本不一致。")
    return wrapped.eval()


def load(use_adapter=True, *, training=False):
    """Load once. A CPU fallback is available when CUDA is absent or has too little VRAM."""
    global _runtime
    with _LOCK:
        if _runtime is not None:
            return _runtime[0]
        folder = _directory()
        label, weight_bytes = _metadata(folder)
        adapter = os.environ.get("DONGBEAN_ADAPTER", "").strip() if use_adapter else ""
        if adapter and (not Path(adapter).is_absolute() or adapter.startswith(("//", "\\\\"))):
            raise ValueError("个性化参数必须使用本机绝对路径。")
        approved = _approved(folder, Path(adapter)) if adapter else None
        path = str(folder)
        from transformers import AutoModelForCausalLM, AutoTokenizer

        opts = dict(local_files_only=True, trust_remote_code=False, token=False)
        tokenizer = AutoTokenizer.from_pretrained(path, **opts)
        if not tokenizer.chat_template:
            raise ValueError("缺少对话模板，请使用完整的指令模型目录。")
        model, device = load_model(AutoModelForCausalLM, path, weight_bytes, opts, training)
        if approved is not None:
            model = _attach(model, *approved)
            label += " + LoRA"
        _runtime = device, tokenizer, model, label
        return device


def prepare_prefill():
    """Only a local base worker may opt into qualified graph replay."""
    global _replay
    if _runtime is None or _runtime[0] == "CPU" or _runtime[3].endswith(" + LoRA"):
        return
    try:
        import prefill
        _replay = prefill.prepare(_runtime[2])
        return _replay
    except (ImportError, ValueError, RuntimeError, MemoryError, AttributeError, TypeError):
        # The optional route is published only after qualification succeeds.
        return


def _context(tokenizer, messages):
    """Keep all system instructions in order, the current question and recent whole turns."""
    systems, turns = [], []
    for m in messages:
        role, text = m["role"], m["content"]
        if role not in ("system", "assistant", "user") or not isinstance(text, str):
            raise ValueError("仅支持 system、user、assistant 纯文本消息。")
        text = text.replace("<|", "＜|")  # Escape literal Qwen control tokens.
        if role == "system":
            systems.append(text)
        else:
            turns.append({"role": role, "content": text})
    if not turns or turns[-1]["role"] != "user":
        raise ValueError("最后一条消息应是用户问题。")

    def shorten(text, limit):
        ids = tokenizer.encode(text, add_special_tokens=False)
        if len(ids) <= limit:
            return text, len(ids)
        n = (limit - 24) // 2
        return (tokenizer.decode(ids[:n]).rstrip("�") + "\n[中间部分略去]\n"
                + tokenizer.decode(ids[-n:]).lstrip("�")), limit

    result, budget = [], 7000
    if systems:
        prompt, size = shorten("\n".join(systems), 2400)
        result.append({"role": "system", "content": prompt})
        budget -= size + 16
    last = turns.pop()
    last["content"], size = shorten(last["content"], budget - 16)
    budget -= size + 16
    history = []
    for turn in reversed(turns):
        if budget < 16:
            break
        budget -= 16 + len(tokenizer.encode(turn["content"], add_special_tokens=False))
        if budget < 0:
            break
        history.append(turn)
    if history and history[-1]["role"] == "assistant":
        history.pop()
    return [*result, *reversed(history), last]


def stream(messages, cancel, max_tokens=450, temperature=0.32):
    """Yield plain text. The hosting process serializes requests and owns cancel."""
    if cancel.is_set():
        return
    load()
    if cancel.is_set():
        return
    import torch
    from transformers import StoppingCriteria, StoppingCriteriaList, TextIteratorStreamer

    _, tok, model, _ = _runtime
    require_headroom()
    text = tok.apply_chat_template(_context(tok, messages), tokenize=False,
                                   add_generation_prompt=True, enable_thinking=False)
    inputs = tok(text, add_special_tokens=False, return_tensors="pt", return_token_type_ids=False)
    inputs = inputs.to(model.device)
    streamer = TextIteratorStreamer(tok, skip_prompt=True, skip_special_tokens=True,
                                    clean_up_tokenization_spaces=False)
    abort = Event()
    errors = []

    class Stop(StoppingCriteria):
        def __call__(self, input_ids, scores, **kwargs):
            return cancel.is_set() or abort.is_set()

    params = dict(max_new_tokens=max(1, min(1536, int(max_tokens))), use_cache=True,
                  streamer=streamer, stopping_criteria=StoppingCriteriaList([Stop()]),
                  repetition_penalty=1.08, do_sample=temperature > 0)
    if temperature > 0:
        params.update(temperature=max(0.05, min(1.5, float(temperature))), top_p=0.9)
    else:
        params.update(temperature=1.0, top_p=1.0, top_k=50)

    def run():
        try:
            with torch.inference_mode(), (_replay.generation() if _replay else nullcontext()):
                model.generate(**inputs, **params)
        except Exception as exc:
            errors.append(exc)
            streamer.on_finalized_text("", stream_end=True)

    if cancel.is_set():
        return
    worker = Thread(target=run, daemon=True, name="dongbean-inference")
    worker.start()
    try:
        for piece in streamer:
            if cancel.is_set():
                break
            if piece:
                yield piece
    finally:
        abort.set()
        worker.join()
    if errors:
        raise errors[0]


if __name__ == "__main__":
    if sys.argv[1:] != ["--hardware"]:
        sys.exit(2)
    try:
        result = hardware()
    except Exception:
        result = dict(ok=False, error="无法读取本机模型或运行环境，请检查模型与依赖。")
    sys.stdout.buffer.write((json.dumps(result, ensure_ascii=False)+"\n").encode("utf-8"))
    sys.exit(0 if result["ok"] else 1)
