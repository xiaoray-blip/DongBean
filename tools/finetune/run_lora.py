"""Local LLaMA-Factory QLoRA. A dry run never stages examples or starts a trainer."""
import argparse
from datetime import date
import json
import math
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import unicodedata

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "eval"))
from gate import evaluate, load_json, load_registration

MIB = 1024 * 1024


def require(condition):
    if not condition:
        raise ValueError("Invalid local input")


def local(path):
    """Check lexical form before any filesystem operation, then reject links."""
    raw = os.fspath(path)
    require(raw and not raw.startswith(("//", "\\\\")) and "://" not in raw and "\0" not in raw)
    p = Path(raw)
    require(".." not in p.parts and not p.drive.startswith("\\") and ":" not in raw[len(p.drive):])
    p = p.absolute()
    for parent in (*reversed(p.parents), p):
        try:
            info = parent.lstat()
        except FileNotFoundError:
            break
        require(not stat.S_ISLNK(info.st_mode) and not getattr(info, "st_file_attributes", 0) &
                stat.FILE_ATTRIBUTE_REPARSE_POINT)
    return p


def file(path, limit):
    p = local(path)
    require(p.is_file() and 0 < p.stat().st_size <= limit)
    return p


def unique(items):
    data = dict(items)
    require(len(data) == len(items))
    return data


def parse(raw):
    def reject(_):
        raise ValueError("Invalid number")
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique, parse_constant=reject)


def model_files(model):
    files = sorted(model.glob("*.safetensors"))
    require(0 < len(files) <= 128)
    index = model / "model.safetensors.index.json"
    if index.exists():
        mapping = parse(file(index, 16 * MIB).read_bytes())["weight_map"]
        require(set(mapping.values()) == {p.name for p in files})
    else:
        require(files == [model / "model.safetensors"])
    return files


def count_parameters(model):
    """Count floating-point tensors in local safetensors headers, never loading the weights."""
    names, total = set(), 0
    for path in model_files(model):
        size = file(path, 64 * 1024 * MIB).stat().st_size
        with path.open("rb") as stream:
            length = int.from_bytes(stream.read(8), "little")
            require(0 < length <= min(16 * MIB, size - 8))
            header = parse(stream.read(length))
        offsets = []
        for name, value in header.items():
            if name == "__metadata__":
                continue
            require(name not in names)
            names.add(name)
            shape = value["shape"]
            require(type(shape) is list and len(shape) <= 8 and all(type(n) is int and 0 < n <= 2**31 for n in shape))
            count = math.prod(shape)
            width = {"F16": 2, "BF16": 2, "F32": 4}.get(value["dtype"])
            start, end = value["data_offsets"]
            require(width and type(start) is int and type(end) is int and end - start == width * count)
            offsets.append((start, end))
            total += count
        pos = 0
        for start, end in sorted(offsets):
            require(start == pos)
            pos = end
        require(pos == size - length - 8)
    return total


def check_model(model, output):
    require(model.is_dir() and not output.exists() and not output.is_relative_to(model))
    require(not (model / "adapter_config.json").exists())
    for name in ("config.json", "tokenizer_config.json"):
        path = model / name
        if name == "config.json" or path.exists():
            config = parse(file(path, 4 * MIB).read_bytes())
            require(type(config) is dict and not config.get("auto_map") and not config.get("quantization_config"))
    require(any((model / p).is_file() for p in ("tokenizer.json", "tokenizer.model", "vocab.json", "spiece.model")))
    for child in model.iterdir():
        local(child)
        require(child.suffix.lower() not in (".bin", ".pt", ".pth", ".pkl", ".py"))
    require(7_000_000_000 <= count_parameters(model) <= 14_000_000_000)


def gate_result(report, registration):
    evidence = load_json(file(report, 64 * MIB))
    require(type(evidence) is dict and "registration" not in evidence)
    return evaluate({**evidence, "registration": load_registration(file(registration, 4 * MIB))})


def check_message(item, role):
    require(type(item) is dict and item.keys() == {"from", "value"} and item["from"] == role)
    text = item["value"]
    require(isinstance(text, str) and 0 < len(text) <= 4096 and text == unicodedata.normalize("NFKC", text).strip())
    require(not any(unicodedata.category(c) in ("Cf", "Cs", "Cc") and c not in "\t\n" for c in text))
    require(not re.search(r"@|://|www\.|[a-z]:[\\/]|\\\\|/(home|Users)/|<\||\|>|\[/?INST\]|</?(system|assistant|user|s)>"
                          r"|password|passwd|bearer\b|api[ _-]?key|secret|credential|cookie|token\b|private key"
                          r"|social security|bank account|medical record|[a-z0-9_+/=-]{32}"
                          r"|密码|验证码|身份证|手机号|电话号码|病历|诊断书|银行卡|银行账号|收件地址|家庭住址|私钥|密钥|口令|私信",
                          text, re.I))
    require(not re.search(r"(?:\d[\s().+-]*){7}", text))


def read_bundle(path, stage):
    limit = 96 * MIB
    data = sys.stdin.buffer.read(limit + 1) if path == "-" else file(path, limit).read_bytes()
    require(len(data) <= limit)
    bundle = parse(data)
    require(bundle.keys() == {"version", "sft", "dpo", "dataset_info", "counts"})
    require(type(bundle["version"]) is int and bundle["version"] == 1)
    counts, info = bundle["counts"], bundle["dataset_info"]
    require(counts.keys() == {"rank", "assistant", "general", "dpo"} and
            all(type(value) is int and value >= 0 for value in counts.values()))
    require(counts["dpo"] == len(bundle["dpo"]) <= 2000 and
            counts["rank"] + counts["assistant"] + counts["general"] == len(bundle["sft"]) <= 800)
    require(info.keys() == {"dongbean_sft", "dongbean_dpo"} and bundle[stage])
    for kind in ("sft", "dpo"):
        dpo = kind == "dpo"
        metadata = info["dongbean_" + kind]
        require(metadata == {
            "file_name": kind + ".json", "formatting": "sharegpt",
            "columns": {"messages": "conversations", **({"chosen": "chosen", "rejected": "rejected"} if dpo else {})},
            "tags": {"role_tag": "from", "content_tag": "value", "user_tag": "human", "assistant_tag": "gpt"},
            **({"ranking": True} if dpo else {})
        } and (not dpo or metadata["ranking"] is True))
        require(type(bundle[kind]) is list)
        seen = set()
        for row in bundle[kind]:
            require(row.keys() == ({"conversations", "chosen", "rejected"} if dpo else {"conversations"}))
            turns = row["conversations"]
            require(type(turns) is list and len(turns) == (1 if dpo else 2))
            check_message(turns[0], "human")
            require(turns[0]["value"] not in seen)
            seen.add(turns[0]["value"])
            if dpo:
                check_message(row["chosen"], "gpt")
                check_message(row["rejected"], "gpt")
                require(row["chosen"] != row["rejected"])
            else:
                check_message(turns[1], "gpt")
    return bundle[stage], {"dongbean_" + stage: info["dongbean_" + stage]}


def offline(work, gpu):
    inherit = {"PATH", "WINDIR", "SYSTEMROOT", "SYSTEMDRIVE", "PATHEXT", "COMSPEC", "CUDA_PATH",
               "CUDA_HOME", "LD_LIBRARY_PATH", "CONDA_PREFIX", "VIRTUAL_ENV", "LANG", "LC_ALL"}
    return {
        **{k: v for k, v in os.environ.items() if k.upper() in inherit},
        "CUDA_VISIBLE_DEVICES": str(gpu), "HF_HOME": str(work / "hf"), "HOME": str(work),
        "TMPDIR": str(work), "TEMP": str(work), "TMP": str(work), "USERPROFILE": str(work),
        "HF_DATASETS_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1", "HF_HUB_OFFLINE": "1",
        "HF_HUB_DISABLE_TELEMETRY": "1", "HF_HUB_DISABLE_IMPLICIT_TOKEN": "1", "DO_NOT_TRACK": "1",
        "WANDB_DISABLED": "true", "WANDB_MODE": "disabled", "DISABLE_MLFLOW_INTEGRATION": "TRUE",
        "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUTF8": "1",
    }


def train(args, trainer, model, output, examples, info):
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent, prefix=".finetune-") as tmp:
        work = Path(tmp)
        adapter = work / "adapter"
        conf = {
            "stage": args.stage, "do_train": True, "model_name_or_path": str(model), "template": args.template,
            "trust_remote_code": False, "finetuning_type": "lora", "lora_rank": 16, "lora_target": "all",
            "quantization_bit": 4, "quantization_method": "bitsandbytes", "learning_rate": 1e-4,
            "num_train_epochs": args.epochs, "per_device_train_batch_size": 1, "gradient_accumulation_steps": 8,
            "gradient_checkpointing": True, "fp16": True, "cutoff_len": 1024,
            "dataset_dir": str(work), "dataset": "dongbean_" + args.stage,
            "output_dir": str(adapter), "overwrite_output_dir": False, "save_only_model": True,
            "save_strategy": "no", "report_to": "none", "push_to_hub": False,
            **({"pref_beta": 0.1, "pref_loss": "sigmoid"} if args.stage == "dpo" else {}),
        }
        for name, data in [("dataset_info", info), (args.stage, examples), ("train", conf)]:
            (work / (name + ".json")).write_text(json.dumps(data, ensure_ascii=False), encoding="utf8")
        subprocess.run([trainer, "train", str(work / "train.json")], check=True, cwd=work, env=offline(work, args.gpu),
                       stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        # Never publish data, logs, trainer state, checkpoints or a merged base.
        keep = work / "release"
        keep.mkdir()
        config = file(adapter / "adapter_config.json", 4 * MIB)
        require(parse(config.read_bytes())["peft_type"] == "LORA")
        for source in (config, file(adapter / "adapter_model.safetensors", 4 * 1024 * MIB)):
            source.rename(keep / source.name)
        require(not local(output).exists())
        keep.rename(output)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("--bundle", required=True, help="buildFinetune JSON file or - for stdin")
    parser.add_argument("--model", required=True, help="Local 7B–14B safetensors directory")
    parser.add_argument("--template", required=True, help="Matching LLaMA-Factory chat template")
    parser.add_argument("--stage", choices=("sft", "dpo"), default="sft")
    parser.add_argument("--report", required=True)
    parser.add_argument("--registration", required=True)
    parser.add_argument("--output", default="adapters/lora-" + date.today().strftime("%Y%m%d"))
    parser.add_argument("--epochs", type=int, choices=(1, 2), default=1)
    parser.add_argument("--gpu", type=int, default=0)
    parser.add_argument("--train", action="store_true", help="Explicitly launch local training")
    parser.add_argument("--authorize", action="store_true", help="Authorize this one training invocation")
    args = parser.parse_args(argv)
    check = "authorization"
    try:
        require(not args.train or args.authorize)
        check = "settings"
        require(0 <= args.gpu < 256 and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}", args.template))
        check = "dataset"
        examples, info = read_bundle(args.bundle, args.stage)
        check = "evidence"
        result = gate_result(args.report, args.registration)
        check = "g3"
        require(result.get("g3") is True)
        check = "holdout"
        require(type(result.get("holdout")) is int and result["holdout"] >= 200)
        check = "model_or_output"
        model, output = local(args.model), local(args.output)
        check_model(model, output)
        check = "dependencies"
        trainer = local(shutil.which("llamafactory-cli"))
        smi = local(shutil.which("nvidia-smi"))
        require(not trainer.is_relative_to(model) and not smi.is_relative_to(model))
        check = "gpu"
        memory = subprocess.run([smi, "--query-gpu=memory.free", "--format=csv,noheader,nounits",
                                 "--id=" + str(args.gpu)], check=True, capture_output=True, text=True, timeout=10).stdout.strip()
        require(re.fullmatch(r"[0-9]{1,8}", memory) and int(memory) >= 8192)
        if args.train:
            check = "training"
            train(args, trainer, model, output, examples, info)
    except (OSError, ValueError, TypeError, AttributeError, KeyError, OverflowError, RecursionError, subprocess.SubprocessError):
        print(json.dumps({"ready": False, "trained": False, "blocked": check}))
        return 1
    print(json.dumps({"ready": True, "trained": args.train, "stage": args.stage, "examples": len(examples)}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
