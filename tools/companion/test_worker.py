"""Use --gpu for offline generation and --gpu --prepared for verified replay."""

import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from threading import Timer
from time import monotonic
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine
import worker


REAL = "--gpu" in sys.argv
if REAL:
    sys.argv.remove("--gpu")
PREPARED = "--prepared" in sys.argv
if PREPARED:
    sys.argv.remove("--prepared")
    REAL = True
TEST_ADAPTER = "--adapter" in sys.argv
if TEST_ADAPTER:
    sys.argv.remove("--adapter")


class CompanionTest(unittest.TestCase):
    @unittest.skipUnless(os.name == "nt", "Win32 worker pipe")
    def test_input_bytes_across_reads_eof_and_size_limit(self):
        # No model. Split a UTF-8 character at the 64 KiB buffer boundary,
        # include multiple records in one write and a final record at EOF.
        code = ("import sys, json\n"
                "sys.path.insert(0,sys.argv[1])\n"
                "import worker\n"
                "for raw in worker.input_lines():\n"
                "    print(json.dumps([len(raw),raw.decode('utf8')[-1:]]))")
        def run(data):
            p = subprocess.run([sys.executable, "-B", "-u", "-c", code, str(Path(__file__).resolve().parent)],
                               input=data, stdout=subprocess.PIPE, check=True, timeout=10)
            return [json.loads(line) for line in p.stdout.splitlines()]
        self.assertEqual(run(b"x"*65535+"雪\na\nb".encode()), [[65538, "雪"], [1, "a"], [1, "b"]])
        self.assertEqual(run(b"a\n"+b"x"*(1024*1024+1)), [[1, "a"]])

    def test_acceleration_reports_only_complete_sets(self):
        from types import SimpleNamespace
        self.assertEqual(worker.acceleration(None), dict(prefill=False, decode=False, attention=False))
        block = SimpleNamespace(used=False)
        route = SimpleNamespace(used=True, decode=[SimpleNamespace(used=True)],
                                attention=[block, SimpleNamespace(used=True)])
        self.assertEqual(worker.acceleration(route), dict(prefill=True, decode=True, attention=False))
        block.used = True
        self.assertTrue(worker.acceleration(route)["attention"])

    def test_on_demand_acceleration_never_runs_a_probe_or_loads_an_adapter(self):
        with patch.dict(worker.os.environ, {"DONGBEAN_ADAPTER": ""}), \
                patch.object(engine, "load", return_value="GPU") as load, \
                patch.object(engine, "prepare_prefill", return_value="compiled") as prepare, \
                patch.object(engine, "stream") as stream:
            self.assertEqual(worker.accelerate_base(), "compiled")
            worker.os.environ["DONGBEAN_ADAPTER"] = "local"
            self.assertIsNone(worker.accelerate_base())
            load.assert_called_once()
            worker.os.environ["DONGBEAN_ADAPTER"] = ""
            load.return_value = "CPU"
            self.assertIsNone(worker.accelerate_base())
            prepare.assert_called_once()
            stream.assert_not_called()

    def test_prepare_only_runs_a_fixed_gpu_probe(self):
        # Preparation must never process a user prompt or enter the adapter path.
        with patch.object(engine, "load", return_value="GPU") as load, \
                patch.object(engine, "stream", return_value=iter(["discarded"])) as stream:
            self.assertEqual(worker.prepare_base(), "GPU")
            load.assert_called_once_with(use_adapter=False)
            stream.assert_called_once()
            self.assertEqual(stream.call_args.args[0], [{"role": "user", "content": "准备"}])
            self.assertEqual(stream.call_args.kwargs, {"max_tokens": 2, "temperature": 0})
            self.assertEqual(list(stream.return_value), [])
        with patch.object(engine, "load", return_value="CPU"), patch.object(engine, "stream") as stream:
            self.assertEqual(worker.prepare_base(), "CPU")
            stream.assert_not_called()

    def test_priority_and_shards(self):
        with TemporaryDirectory() as tmp, patch.dict(os.environ, DONGBEAN_MODEL=tmp):
            path = Path(tmp).resolve()
            self.assertEqual(engine._directory(), path)
            with self.assertRaises(FileNotFoundError):
                engine._metadata(path)
            (path / "config.json").write_text('{"model_type":"qwen3"}')
            (path / "tokenizer.json").write_text("{}")
            (path / "tokenizer_config.json").write_text("{}")
            index = path / "model.safetensors.index.json"
            index.write_text('{"weight_map":{"a":"1.safetensors","b":"2.safetensors"}}')
            (path / "1.safetensors").write_bytes(b"x")
            with self.assertRaises(FileNotFoundError):
                engine._metadata(path)
            (path / "2.safetensors").write_bytes(b"xx")
            self.assertEqual(engine._metadata(path), ("Qwen3 · 本地模型", 3))
            index.write_text('{"weight_map":{"a":"../other.safetensors"}}')
            with self.assertRaises(ValueError):
                engine._metadata(path)

    def test_format(self):
        req = dict(messages=[dict(role="user", content="你好")])
        self.assertEqual(worker.validate(req)[1:], (450, .32))
        for update in [dict(messages=[]), dict(temperature=-1), dict(temperature=float("nan")),
                       dict(maxTokens=0), dict(messages=[dict(role="user", content="   ")])]:
            with self.assertRaises(ValueError):
                worker.validate({**req, **update})

    def test_admission(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            folder = root / "candidate"
            folder.mkdir()
            (root / "model.safetensors").write_bytes(b"base")
            (root / "tokenizer_config.json").write_text("{}")
            cfg = json.dumps(dict(peft_type="LORA", task_type="CAUSAL_LM", r=4,
                                  lora_alpha=8, target_modules=["q_proj", "v_proj"])).encode()
            (folder / "adapter_config.json").write_bytes(cfg)
            (folder / "adapter_model.safetensors").write_bytes(b"adapter")
            report = dict(ok=True, approved=True, base=engine.base_fingerprint(root),
                          adapterSha256=hashlib.sha256(b"adapter").hexdigest(),
                          configSha256=hashlib.sha256(cfg).hexdigest(),
                          checks=dict(heldout=True, general=True, frozen=True))
            testfile = folder / "report.json"
            for update in (dict(approved=False), dict(checks={}), dict(configSha256="wrong"),
                           dict(ok=False), dict(base="wrong"), dict(adapterSha256="wrong")):
                testfile.write_text(json.dumps({**report, **update}))
                with self.assertRaises(ValueError):
                    engine._approved(root, folder)
            testfile.write_text(json.dumps(report))
            self.assertEqual(engine._approved(root, folder)[1], b"adapter")
            (root / "tokenizer_config.json").write_text('{"new":true}')
            with self.assertRaises(ValueError):
                engine._approved(root, folder)

    @unittest.skipUnless(TEST_ADAPTER, "explicit offline CPU LoRA round trip only")
    def test_weights(self):
        import torch
        from peft import get_peft_model, LoraConfig
        from transformers import Qwen2Config, Qwen2ForCausalLM
        cfg = Qwen2Config(hidden_size=64, num_attention_heads=4, num_key_value_heads=2,
                          vocab_size=400, num_hidden_layers=2, intermediate_size=128)
        model = Qwen2ForCausalLM(cfg).eval()
        duplicate = Qwen2ForCausalLM(cfg).eval()
        duplicate.load_state_dict(model.state_dict())
        adapted = get_peft_model(model, LoraConfig(
            target_modules=["q_proj", "v_proj"], layers_to_transform=[1], r=4,
            lora_alpha=8, task_type="CAUSAL_LM")).eval()
        sample = torch.tensor([[1, 2, 3]])
        with torch.no_grad(), TemporaryDirectory() as tmp:
            for name, tensor in adapted.named_parameters():
                if "lora_B" in name:
                    tensor.fill_(.05)
            adapted.save_pretrained(tmp, save_embedding_layers=False, safe_serialization=True)
            a = adapted(input_ids=sample).logits
            self.assertFalse(torch.equal(a, duplicate(input_ids=sample).logits))
            loaded = engine._attach(duplicate, json.loads((Path(tmp) / "adapter_config.json").read_bytes()),
                                    (Path(tmp) / "adapter_model.safetensors").read_bytes())
            torch.testing.assert_close(a, loaded(input_ids=sample).logits)

    @unittest.skipUnless(REAL, "explicit GPU smoke test only")
    def test_gpu(self):
        # Also block external sockets while importing transformers and running inference.
        code = ("import socket,sys\n"
                "sys.path.insert(0,sys.argv[1])\n"
                "def no_network(*a,**kw): raise AssertionError('network disabled')\n"
                "socket.socket.connect=socket.getaddrinfo=no_network\n"
                "import worker\nworker.main()")
        started = monotonic()
        with subprocess.Popen([sys.executable, "-B", "-u", "-c", code, str(Path(__file__).resolve().parent)],
                              cwd=Path(__file__).resolve().parent,
                              env={**os.environ, "DONGBEAN_PREPARE_BASE": "1" if PREPARED else "0",
                                   "DONGBEAN_ADAPTER": ""},
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE) as proc:
            watchdog = Timer(150, proc.kill)
            watchdog.start()
            def send(key, prompt, limit=80):
                msg = dict(type="ask", id=key, maxTokens=limit, temperature=0,
                           messages=[dict(role="user", content=prompt)])
                proc.stdin.write((json.dumps(msg) + "\n").encode())
                proc.stdin.flush()

            def read(key, cancel=False):
                parts = []
                while True:
                    raw = proc.stdout.readline()
                    self.assertTrue(raw)
                    data = json.loads(raw)
                    self.assertEqual(data["id"], key)
                    if data["type"] != "chunk":
                        print(round(monotonic() - started, 2), key, data["type"], len(parts), flush=True)
                        return "".join(parts), data
                    if not parts and cancel:
                        proc.stdin.write((json.dumps({"type": "cancel", "id": key}) + "\n").encode())
                        proc.stdin.flush()
                    parts.append(data["text"])

            try:
                if PREPARED:
                    probe = json.loads(proc.stdout.readline())
                    self.assertIsNone(probe["id"])
                    self.assertEqual(probe["type"], "prepared")
                    self.assertIs(probe["prefill"], True)
                    self.assertIs(probe["decode"], True)
                    self.assertIs(probe["attention"], True)
                send("invalid", "")
                self.assertEqual(read("invalid")[1]["type"], "error")
                send("first", "用简短的一句话介绍什么是电流。")
                text, event = read("first")
                self.assertTrue(text)
                self.assertEqual(event["type"], "done")
                self.assertNotEqual(event["device"], "CPU")
                send("interrupt", "请写八百字介绍地球与月球。", 600)
                self.assertTrue(read("interrupt", True)[1]["cancelled"])
                send("next", "只回答数字，3+6 等于几？")
                text, event = read("next")
                self.assertEqual(event["type"], "done")
                self.assertIn("9", text)
            finally:
                watchdog.cancel()
                if proc.poll() is None:
                    proc.stdin.write(b'{"type":"shutdown"}\n')
                    proc.stdin.flush()
                try:
                    proc.wait(timeout=20)
                except subprocess.TimeoutExpired:
                    proc.kill()
            self.assertEqual(proc.returncode, 0)


if __name__ == "__main__":
    unittest.main()
