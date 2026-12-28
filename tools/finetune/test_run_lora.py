"""Offline synthetic preflight. No installed trainer, GPU, user data or network needed."""
import contextlib
import io
import json
import os
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import run_lora as cli


def bundle():
    human = {"from": "human", "value": "Synthetic task"}
    chosen = {"from": "gpt", "value": "Synthetic choice"}
    rejected = {"from": "gpt", "value": "Synthetic rejection"}
    tags = {"role_tag": "from", "content_tag": "value", "user_tag": "human", "assistant_tag": "gpt"}
    return {
        "version": 1,
        "counts": {"rank": 0, "assistant": 1, "general": 0, "dpo": 1},
        "sft": [{"conversations": [human, chosen]}],
        "dpo": [{"conversations": [human], "chosen": chosen, "rejected": rejected}],
        "dataset_info": {
            "dongbean_" + stage: {
                "file_name": stage + ".json", "formatting": "sharegpt", "tags": tags,
                "columns": {"messages": "conversations", **(
                    {"chosen": "chosen", "rejected": "rejected"} if stage == "dpo" else {})},
                **({"ranking": True} if stage == "dpo" else {}),
            } for stage in ("sft", "dpo")
        },
    }


class TrainingTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root = Path(root.name)
        self.model = self.root / "local model"
        self.model.mkdir()
        self.output = self.root / "new adapter"
        (self.model / "config.json").write_text('{"model_type":"llama"}', encoding="utf8")
        (self.model / "tokenizer.json").write_text("{}", encoding="utf8")
        (self.model / "model.safetensors").write_bytes(b"mock")
        self.source = self.root / "bundle.json"
        self.write_bundle(bundle())
        self.report = self.root / "report.json"
        self.report.write_text('{"g3":true,"holdout":200}', encoding="utf8")
        self.registration = self.root / "registration.json"
        self.registration.write_text("{}", encoding="utf8")
        self.args = ["--bundle", str(self.source), "--model", str(self.model), "--template", "llama3",
                     "--report", str(self.report), "--registration", str(self.registration),
                     "--output", str(self.output), "--authorize"]
        self.stack = self.enterContext(contextlib.ExitStack())
        self.gate = self.stack.enter_context(patch.object(cli, "gate_result", return_value={"g3": True, "holdout": 200}))
        self.params = self.stack.enter_context(patch.object(cli, "count_parameters", return_value=7_000_000_000))
        self.stack.enter_context(patch.object(cli.shutil, "which", side_effect=lambda name: str(self.root / name)))
        self.stack.enter_context(patch.dict(os.environ, {"HF_TOKEN": "PRIVATE", "HTTP_PROXY": "proxy"}))
        self.run = self.stack.enter_context(patch.object(cli.subprocess, "run", side_effect=self.simulate))
        self.memory = "8192\n"
        self.jobs = []
        self.failure = False

    def simulate(self, args, **options):
        if Path(args[0]).name == "nvidia-smi":
            self.assertIn("--query-gpu=memory.free", args)
            return subprocess.CompletedProcess(args, 0, stdout=self.memory)
        self.assertEqual(Path(args[0]).name, "llamafactory-cli")
        self.assertEqual(args[1], "train")
        self.assertFalse(options.get("shell"))
        self.assertEqual(options["stdout"], subprocess.DEVNULL)
        self.assertEqual(options["stderr"], subprocess.DEVNULL)
        config_file = Path(args[2])
        config = json.loads(config_file.read_text(encoding="utf8"))
        stage = config["stage"]
        directory = Path(config["dataset_dir"])
        self.assertTrue(directory.is_relative_to(self.root))
        self.assertEqual(json.loads((directory / (stage + ".json")).read_text(encoding="utf8")), bundle()[stage])
        self.assertFalse((directory / ("dpo.json" if stage == "sft" else "sft.json")).exists())
        info = json.loads((directory / "dataset_info.json").read_text(encoding="utf8"))
        self.assertEqual(info, {config["dataset"]: bundle()["dataset_info"]["dongbean_" + stage]})
        self.jobs.append((config_file, config, options["env"]))
        if self.failure:
            raise subprocess.CalledProcessError(1, args)
        (Path(config["output_dir"])).mkdir()
        (Path(config["output_dir"]) / "adapter_config.json").write_text('{"peft_type":"LORA"}', encoding="utf8")
        (Path(config["output_dir"]) / "adapter_model.safetensors").write_bytes(b"synthetic weights")
        (Path(config["output_dir"]) / "trainer_state.json").write_text("{}", encoding="utf8")
        return subprocess.CompletedProcess(args, 0)

    def write_bundle(self, value):
        self.source.write_text(json.dumps(value), encoding="utf8")

    def call(self, *extra):
        output = io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(output):
            result = cli.main(self.args + list(extra))
        self.assertNotIn("Synthetic", output.getvalue())
        self.assertNotIn(str(self.root), output.getvalue())
        return result

    def test_default_preflight_never_trains_even_when_ready_or_stdin(self):
        start = set(self.root.iterdir())
        self.assertEqual(self.call(), 0)
        with patch("sys.stdin", io.TextIOWrapper(io.BytesIO(self.source.read_bytes()))):
            self.assertEqual(self.call("--bundle", "-"), 0)
        self.assertEqual(set(self.root.iterdir()), start)
        self.assertFalse(self.jobs)

    def test_real_report_reader_does_not_trust_g3_boolean_and_holdout_count(self):
        self.stack.close()
        with patch.object(cli.subprocess, "run", side_effect=AssertionError("must not invoke a subprocess")):
            self.assertNotEqual(self.call("--train"), 0)

    def test_each_required_condition_blocks_training(self):
        for report in ({"g3": False, "holdout": 300}, {"g3": True, "holdout": 199},
                       {"g3": 1, "holdout": 300}, {"g3": True, "holdout": "500"}):
            self.gate.return_value = report
            self.assertNotEqual(self.call("--train"), 0)
        self.gate.return_value = {"g3": True, "holdout": 200}
        for self.memory in ("8191\n", "8192\n10", "nan", ""):
            self.assertNotEqual(self.call("--train"), 0)
        self.memory = "8192"
        for count in (6_999_999_999, 14_000_000_001):
            self.params.return_value = count
            self.assertNotEqual(self.call("--train"), 0)
        self.params.return_value = 14_000_000_000
        for path in ("remote/model", "https://example.org/model", "//network/share", str(self.root / "missing")):
            self.assertNotEqual(self.call("--train", "--model", path), 0)
        for path in (self.model / "adapter", self.root, self.model):
            self.assertNotEqual(self.call("--train", "--output", str(path)), 0)
        (self.model / "config.json").write_text('{"auto_map":{"AutoModel":"remote"}}', encoding="utf8")
        self.assertNotEqual(self.call("--train"), 0)
        (self.model / "config.json").write_text("{}", encoding="utf8")
        self.args.remove("--authorize")
        self.assertNotEqual(self.call("--train"), 0)
        self.assertFalse(self.jobs)

    def test_malformed_or_cross_stage_data_and_path_injection_blocked(self):
        for attack in ("file", "counts", "schema", "role", "secret", "empty"):
            data = bundle()
            if attack == "file":
                data["dataset_info"]["dongbean_sft"]["file_name"] = "../outside"
            elif attack == "counts":
                data["counts"]["dpo"] = True
            elif attack == "schema":
                data["sft"][0]["chosen"] = "synthetic"
            elif attack == "role":
                data["sft"][0]["conversations"][1]["from"] = "system"
            elif attack == "secret":
                data["sft"][0]["conversations"][0]["value"] = "secret@example.org"
            else:
                data["sft"] = []
                data["counts"]["assistant"] = 0
            self.write_bundle(data)
            self.assertNotEqual(self.call("--train"), 0)
        self.assertFalse(self.jobs)

    def test_local_qlora_only_offline_and_separate_stages(self):
        for stage in ("sft", "dpo"):
            output = self.root / ("new-" + stage)
            self.assertEqual(self.call("--train", "--stage", stage, "--epochs", "2", "--output", str(output)), 0)
            file, config, env = self.jobs[-1]
            self.assertFalse(file.exists())
            self.assertEqual(config["stage"], stage)
            self.assertEqual(config["finetuning_type"], "lora")
            self.assertEqual(config["quantization_bit"], 4)
            self.assertEqual(config["lora_rank"], 16)
            self.assertEqual(config["learning_rate"], 1e-4)
            self.assertEqual(config["num_train_epochs"], 2)
            self.assertEqual(config["dataset"], "dongbean_" + stage)
            self.assertFalse(Path(config["output_dir"]).exists())
            self.assertEqual({f.name for f in output.iterdir()}, {"adapter_config.json", "adapter_model.safetensors"})
            self.assertEqual(config["model_name_or_path"], str(self.model))
            self.assertFalse(config["trust_remote_code"])
            self.assertFalse(config["push_to_hub"])
            self.assertFalse(config["overwrite_output_dir"])
            self.assertTrue(config["save_only_model"])
            self.assertNotIn("export_dir", config)
            self.assertEqual(config["report_to"], "none")
            for key in ("HF_HUB_OFFLINE", "HF_DATASETS_OFFLINE", "TRANSFORMERS_OFFLINE", "HF_HUB_DISABLE_TELEMETRY"):
                self.assertEqual(env[key], "1")
            self.assertNotIn("HF_TOKEN", env)
            self.assertNotIn("HTTP_PROXY", env)
            self.assertFalse(Path(env["HF_HOME"]).exists())

    def test_failed_child_cleans_staging(self):
        self.failure = True
        before = set(self.root.iterdir())
        self.assertNotEqual(self.call("--train"), 0)
        self.assertFalse(self.jobs[0][0].exists())
        self.assertEqual(set(self.root.iterdir()), before)

    def test_safetensors_header_count_and_invalid_sizes_without_loading_weights(self):
        self.stack.close()
        tensor = self.model / "model.safetensors"
        header = json.dumps({"a": {"dtype": "F16", "shape": [2, 3], "data_offsets": [0, 12]}}).encode()
        tensor.write_bytes(len(header).to_bytes(8, "little") + header + bytes(12))
        self.assertEqual(cli.count_parameters(self.model), 6)
        tensor.write_bytes((100_000_000).to_bytes(8, "little"))
        with self.assertRaises(ValueError):
            cli.count_parameters(self.model)


if __name__ == "__main__":
    unittest.main()
