"""Hardware policy and optional full offline CPU round trip."""

import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine


GIB = 1024**3


class HardwareTest(unittest.TestCase):
    def plan(self, *, vram=0, bf16=False, memory=16, training=False):
        return engine._plan(4*GIB, memory*GIB, vram*GIB, bf16, training)

    def test_cuda_and_independent_training_headroom(self):
        self.assertEqual(self.plan(vram=6, bf16=True, training=True)["backend"], "cuda")
        self.assertEqual(self.plan(vram=5, bf16=True)["backend"], "cuda")
        self.assertEqual(self.plan(vram=5, bf16=True, training=True)["backend"], "cpu")
        self.assertEqual(self.plan(vram=12, bf16=False, training=True)["backend"], "cpu")
        self.assertEqual(self.plan(vram=12, bf16=False)["backend"], "cpu")

    def test_cpu_can_use_less_memory_or_decline_safely(self):
        self.assertEqual(self.plan(training=True)["precision"], "float32")
        self.assertEqual(self.plan(memory=7, training=True)["precision"], "bfloat16")
        low = self.plan(memory=3, training=True)
        self.assertEqual(low["backend"], "unavailable")
        self.assertIn("内存", low["reason"])
        self.assertEqual(engine._plan(6*GIB, 48*GIB, 24*GIB, True, True)["backend"], "unavailable")

    def test_absent_or_broken_driver_does_not_disable_cpu(self):
        bad_gpu = type("Gpu", (), {"is_available": lambda: (_ for _ in ()).throw(RuntimeError("driver"))})
        self.assertEqual(engine._cuda_status(bad_gpu), (0, False))
        with patch.dict(os.environ, DONGBEAN_CPU="1"):
            self.assertEqual(engine._cuda_status(None), (0, False))

    def test_low_memory_aborts_work_in_progress(self):
        with patch.object(engine, "_available", return_value=0):
            with self.assertRaisesRegex(engine.CapacityError, "内存"):
                engine.require_headroom()

    def test_isolated_entry_points(self):
        for name in ("worker", "tune"):
            wire = b'{"type":"shutdown"}\n' if name == "worker" else b"{}"
            proc = subprocess.run([sys.executable, "-I", "-B", str(Path(__file__).with_name(name+".py"))],
                                  capture_output=True, timeout=15, input=wire)
            if name == "worker":
                self.assertEqual(proc.returncode, 0, proc.stderr)
            else:
                self.assertFalse(json.loads(proc.stdout)["ok"])

    @unittest.skipUnless(os.environ.get("DONGBEAN_TEST_CPU23") == "1",
                         "Enable DONGBEAN_TEST_CPU23=1 with torch")
    def test_real_small_bf16_backward_keeps_frozen_convolution(self):
        import tune
        import torch
        torch.set_num_threads(2)
        conv = torch.nn.Conv1d(64, 64, kernel_size=4, groups=64).bfloat16().requires_grad_(False)
        original = conv.weight.clone()
        x = torch.randn(1, 64, 35, dtype=torch.bfloat16, requires_grad=True)
        tune._cpu_convolutions(conv)
        y = conv(x)
        y.float().sum().backward()
        self.assertEqual(y.dtype, x.dtype)
        self.assertTrue(torch.isfinite(x.grad).all())
        self.assertTrue(torch.equal(conv.weight, original))
        self.assertIsNone(conv.weight.grad)

    @unittest.skipUnless(os.environ.get("DONGBEAN_TEST_CPU23") == "1",
                         "Enable DONGBEAN_TEST_CPU23=1 with a local Qwen model")
    def test_real_offline_cpu(self):
        folder = Path(engine.__file__).resolve().parent
        env = {**os.environ, "DONGBEAN_CPU": "1"}

        def invoke(file, *args, data=None, timeout=600):
            proc = subprocess.run([sys.executable, "-I", "-B", "-u", str(folder / file), *args],
                                  input=json.dumps(data).encode("utf8"), env=env, capture_output=True,
                                  timeout=timeout)
            self.assertEqual(proc.returncode, 0, proc.stdout.decode("utf8"))
            return json.loads(proc.stdout)

        capabilities = invoke("engine.py", "--hardware", timeout=40)
        self.assertEqual(capabilities["training"]["backend"], "cpu", capabilities["training"]["reason"])
        self.assertLessEqual(capabilities["threads"], 6)
        with TemporaryDirectory() as root:
            out = Path(root).resolve() / str(uuid.uuid4())
            def pair(n):
                return {"question": f"实验耗时为 {n/1000} 秒，换算成毫秒，按记录格式回答。",
                        "answer": f"实验记录为 {n} 毫秒。"}
            samples = list(map(pair, [43, 87, 124, 217, 365, 429]))
            report = invoke("tune.py", str(out), data={"samples": samples, "anchors": [pair(18), pair(76)]})
            self.assertEqual(report["device"], "CPU")
            self.assertEqual(report["trained"], 4)
            self.assertTrue(report["checks"]["frozen"])
            self.assertEqual(report["approved"], all(report["checks"].values()))
            self.assertGreater(report["parameters"], 0)
            self.assertTrue((out / "adapter_model.safetensors").stat().st_size > 0)
            print(report["summary"], report["precision"], report["peakMiB"], report["parameters"])
            self.assertTrue(report["approved"], report["summary"])
            result = invoke("tune.py", "--verify-live", str(out))
            self.assertEqual(result["live"], 3)
            print("live", result["live"])


if __name__ == "__main__":
    unittest.main()
