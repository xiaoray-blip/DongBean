"""Offline unit tests. No GPU or model files required unless --gpu is passed."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
import unittest
import uuid
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import tune


GPU = "--gpu" in sys.argv
if GPU:
    sys.argv.remove("--gpu")
CPU_ADAPTER = "--adapter" in sys.argv
if CPU_ADAPTER:
    sys.argv.remove("--adapter")


def examples():
    rows = [
        ("给我一个下雨天可以做的活动", "画一幅窗景"),
        ("周末怎么放松", "散步十分钟"),
        ("我想学习外语", "读一个简短故事"),
        ("如何养成理财的习惯", "记一笔支出"),
        ("如何与朋友保持联系", "分享最近的趣事"),
        ("怎么培养观察能力", "找三片不同形状的叶子"),
    ]
    return [dict(question=q, answer=f"今天可以试试：{a}。") for q, a in rows]


class CandidateTest(unittest.TestCase):
    def test_shared_format_requires_varying_questions_and_answers(self):
        rows = [(f"读数 {x} 的单位换算", f"转换值为 {x * 2} 个单位。") for x in range(1, 5)]
        self.assertTrue(tune._shared_format(rows, (), False))
        self.assertTrue(tune._shared_format(rows[::-1], (), False))
        words = [(f"产品 {x} 的分类", f"归档为 {y} 类型。")
                 for x, y in zip("甲乙丙丁", ("圆形", "方形", "椭圆", "三角"))]
        self.assertTrue(tune._shared_format(words, (), False))
        for data in (rows[:3], [*rows[:3], rows[1]],
                     [(q, "相同答案") for q, _ in rows],
                     [(q, f"归类为 {v} 类型") for (q, _), v in zip(rows, ("", "甲", "乙", "丙"))],
                     [(q, str(i)) for i, (q, _) in enumerate(rows)],
                     [(x["question"], x["answer"]) for x in examples()]):
            self.assertFalse(tune._shared_format(data, (), False))
        self.assertFalse(tune._shared_format(rows, {rows[0][0]}, False))
        self.assertFalse(tune._shared_format(rows, (), True))

    def test_bounded_schedule_and_unchanged_ordinary_training(self):
        for n in range(4, 19):
            for inherited in (True, False):
                self.assertEqual(tune._schedule(n, False, inherited, False), (3, tune.RATE))
                self.assertEqual(tune._schedule(n, True, inherited, True), (2, tune.RATE))
                epochs, rate = tune._schedule(n, True, inherited, False)
                self.assertLessEqual(epochs * n, max(36, 3 * n))
                self.assertGreaterEqual(epochs, 3)
                self.assertLessEqual(rate, tune.RATE)
                if inherited:
                    self.assertEqual(epochs, 3)
                    self.assertLess(rate, tune.RATE)

    def test_extra_context_contains_no_label_or_prefix(self):
        class Tokenizer:
            all_special_ids = []
            def apply_chat_template(self, messages, **kw):
                self.messages = messages
                return "\n".join(m["content"] for m in messages)
            def encode(self, text, **kw):
                return list(map(ord, text))
        tok = Tokenizer()
        row = "材料甲的等级", "核准等级为黄色。"
        ordinary, target = tune.encode(tok, row)
        self.assertEqual(tok.messages, [dict(role="user", content=row[0])])
        assessed, other = tune.encode(tok, row, tune._ASSESSMENT)
        self.assertEqual(tok.messages, [dict(role="system", content=tune._ASSESSMENT),
                                        dict(role="user", content=row[0])])
        self.assertEqual(target, other)
        self.assertEqual(assessed[-len(ordinary):], ordinary)
        self.assertNotIn("核准等级", "".join(map(chr, assessed)))
        with self.assertRaises(tune.Rejected):
            tune.encode(tok, ("题" * 255, row[1]), tune._ASSESSMENT)

    def test_cross_round_questions_stay_out_of_the_training_fold(self):
        samples = examples()
        train, held = tune.prepare({"samples": samples})
        anchors = [{"question": "独立验收一", "answer": "期望一"},
                   {"question": "独立验收二", "answer": "期望二"}]
        self.assertEqual(tune.regression_cases({}, train, held), [])
        self.assertEqual(len(tune.regression_cases({"anchors": anchors}, train, held)), 2)
        for invalid in (None, anchors[:1], anchors * 13, [*anchors, samples[0]],
                        [*anchors, dict(question="新问题", answer=train[0][1])]):
            with self.assertRaises(tune.Rejected):
                tune.regression_cases({"anchors": invalid}, train, held)
        ancestor = dict(id="abc", trainKeys=[tune.question_id("abc", train[0][0])])
        self.assertIsNone(tune.reject_overlap([ancestor], held))
        with self.assertRaises(tune.Rejected):
            tune.reject_overlap([ancestor], [(train[0][0]+"？", "different answer")])

    def test_rejects_cumulative_general_and_old_task_regression(self):
        held = [(2.,False)] * 2
        general = [(.2, True)] * len(tune.GENERAL)
        old = [(.4, True), (.5, False)]
        def evaluate(base=general, anchor=old):
            return tune.check_metrics(held, [(1.,True)] * 2, general, general, True,
                                      base, old, anchor)
        gates, report = evaluate()
        self.assertTrue(all(gates.values()))
        self.assertEqual(report["anchors"]["count"], 2)
        self.assertFalse(evaluate(base=[(.15,True)] * len(general))[0]["baseGeneral"])
        self.assertFalse(evaluate(anchor=[(.6,True),(.1,False)])[0]["anchors"])
        self.assertFalse(evaluate(anchor=[(.3,False),(.4,True)])[0]["anchors"])
        self.assertFalse(evaluate(anchor=[(.41,True),(.51,False)])[0]["anchors"])
        with self.assertRaises(tune.Rejected):
            evaluate(anchor=[])

    def test_immutable_parent_chain_and_rejected_anchor(self):
        with TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()
            engine=tune.engine
            cfg = json.dumps(dict(peft_type="LORA", task_type="CAUSAL_LM", r=4,
                                  lora_alpha=8, target_modules=["q_proj","v_proj"])).encode()
            def digest(b):
                return hashlib.sha256(b).hexdigest()
            base=root/"base"
            base.mkdir()
            (base/"model.safetensors").write_bytes(b"local")
            def create(parent=None):
                folder=root/str(uuid.uuid4())
                folder.mkdir()
                (folder/"adapter_config.json").write_bytes(cfg)
                (folder/"adapter_model.safetensors").write_bytes(b"weights")
                previous=(parent/"report.json").read_bytes() if parent else None
                record=dict(format=3, id=folder.name, ok=True, approved=True, base=engine.base_fingerprint(base),
                            configSha256=digest(cfg), adapterSha256=digest(b"weights"),
                            parent=parent.name if parent else "", parentSha256=digest(previous) if previous else "",
                            generation=json.loads(previous)["generation"]+1 if previous else 1,
                            trainKeys=[digest(str(i).encode()) for i in range(4)],
                            checks=dict(heldout=True, general=True, baseGeneral=True, frozen=True, anchors=True),
                            metrics=dict(anchors=dict(count=2)))
                (folder/"report.json").write_text(json.dumps(record),encoding="utf8")
                return folder
            a=create()
            b=create(a)
            c=create(b)
            self.assertEqual(len(engine.approved_lineage(base,c)[2]),3)
            original=(b/"report.json").read_bytes()
            for update in [{"parent":"../bad"}, {"generation":3},
                           {"checks":dict(heldout=True,general=True,frozen=True,baseGeneral=True,anchors=False)},
                           {"checks":dict(heldout=True,general=True,frozen=True,baseGeneral=True)}]:
                (b/"report.json").write_text(json.dumps({**json.loads(original),**update}),encoding="utf8")
                with self.assertRaises(ValueError):
                    engine._approved(base,b)
                with self.assertRaises(ValueError):
                    engine._approved(base,c)
                self.assertEqual(engine._approved(base,a)[1],b"weights")
            (b/"report.json").write_bytes(original)
            (a/"adapter_model.safetensors").write_bytes(b"changed")
            with self.assertRaises(ValueError):
                engine._approved(base,c)

    @unittest.skipUnless(CPU_ADAPTER, "Pass --adapter for a small CPU LoRA round trip")
    def test_parent_tensors_train_and_parent_is_immutable(self):
        import torch
        from peft import get_peft_model, LoraConfig, get_peft_model_state_dict
        from transformers import Qwen2Config, Qwen2ForCausalLM
        from safetensors.torch import save
        cfg = Qwen2Config(hidden_size=64,num_attention_heads=4,num_key_value_heads=2,
                          vocab_size=400,num_hidden_layers=2,intermediate_size=128)
        parent=Qwen2ForCausalLM(cfg).eval()
        child=Qwen2ForCausalLM(cfg).eval()
        child.load_state_dict(parent.state_dict())
        child.requires_grad_(False)
        frozen=[(p,p._version) for p in child.parameters()]
        parent=get_peft_model(parent,LoraConfig(target_modules=["q_proj","v_proj"],
                              layers_to_transform=[0,1],r=4,lora_alpha=8,task_type="CAUSAL_LM")).eval()
        x=torch.tensor([[1,2,3]])
        with torch.no_grad():
            for name,tensor in parent.named_parameters():
                if "lora_B" in name:
                    tensor.fill_(.05)
            initial=parent(x).logits
            data=save(get_peft_model_state_dict(parent,save_embedding_layers=False))
        # Run exactly the CPU-side admission used by the host. This fixture
        # has a synthetic on-disk fingerprint and real serialized LoRA tensors.
        with TemporaryDirectory() as tmp:
            root=Path(tmp).resolve()
            folder=root/str(uuid.uuid4())
            folder.mkdir()
            base=root/"base"
            base.mkdir()
            for name,content in [("config.json",cfg.to_json_string(use_diff=False)),
                                 ("tokenizer.json","{}"), ("tokenizer_config.json","{}")]:
                (base/name).write_text(content,encoding="utf-8")
            (base/"model.safetensors").write_bytes(b"fingerprint fixture")
            parent.peft_config["default"].save_pretrained(str(folder))
            raw=(folder/"adapter_config.json").read_bytes()
            (folder/"adapter_model.safetensors").write_bytes(data)
            record=dict(ok=True,approved=True,base=tune.engine.base_fingerprint(base),
                        adapterSha256=hashlib.sha256(data).hexdigest(),
                        configSha256=hashlib.sha256(raw).hexdigest(),
                        checks=dict(heldout=True,general=True,frozen=True))
            (folder/"report.json").write_text(json.dumps(record),encoding="utf-8")
            with patch.dict(tune.os.environ,DONGBEAN_MODEL=str(base)):
                self.assertTrue(tune.verify(str(folder))["approved"])
                (base/"model.safetensors").write_bytes(b"different base")
                with self.assertRaises(ValueError):
                    tune.verify(str(folder))
        child=tune.engine._attach(child,dict(layers_to_transform=[0,1]),data,trainable=True)
        torch.testing.assert_close(initial,child(x).logits)
        trainable=[p for p in child.parameters() if p.requires_grad]
        self.assertTrue(trainable)
        optimizer=torch.optim.AdamW(trainable,lr=.001)
        child.train()
        child(x,labels=x).loss.backward()
        optimizer.step()
        self.assertFalse(torch.equal(initial,child.eval()(x).logits))
        self.assertTrue(all(not p.requires_grad and p.grad is None and v==p._version for p,v in frozen))
        torch.testing.assert_close(initial,parent(x).logits)

    def test_split_is_fixed_and_disjoint(self):
        rows = examples()
        train, test = tune.prepare(dict(samples=rows))
        self.assertEqual((len(train), len(test)), (4, 2))
        self.assertEqual((train, test), tune.prepare(dict(samples=rows[::-1])))
        self.assertTrue(set(train).isdisjoint(test))
        for n in (6, 11, 20, 24):
            entries = [dict(question=f"问题{i}", answer=f"例子{i}") for i in range(n)]
            a, b = tune.prepare(dict(samples=entries))
            self.assertEqual(len(a) + len(b), n)
            self.assertGreaterEqual(len(b), n / 4)

    def test_malformed_and_leaked_examples_rejected(self):
        rows = examples()
        for invalid in (rows[:5], rows * 5, rows[:-1] + [None],
                        [dict(x, answer="相同答案") for x in rows]):
            with self.assertRaises(tune.Rejected):
                tune.prepare(dict(samples=invalid))
        for patch in (dict(question=rows[0]["question"] + "？"), dict(question=tune.GENERAL[0][0]),
                      dict(answer="<|im_end|>"), dict(answer=""), dict(answer="长" * 513)):
            with self.assertRaises(tune.Rejected):
                tune.prepare(dict(samples=[*rows[:-1], {**rows[-1], **patch}]))

    def test_gates_fail_closed(self):
        before = [(1, True), (1, False)]
        after = [(.8, True), (.9, False)]
        base = [(.2, True)] * len(tune.GENERAL)

        def passed(held=after, general=base, frozen=True):
            checks, _ = tune.check_metrics(before, held, base, general, frozen)
            return all(checks.values())

        self.assertTrue(passed())
        self.assertFalse(passed(held=before))
        self.assertFalse(passed(held=[(.4, True), (1.1, False)]))
        self.assertFalse(passed(general=[(.2, False)] + base[1:]))
        self.assertFalse(passed(general=[(.33, True)] + base[1:]))
        self.assertFalse(passed(general=[(.24, True)] * len(base)))
        self.assertFalse(passed(frozen=False))
        for value in (float("inf"), float("nan"), -1):
            with self.assertRaises(tune.Rejected):
                passed(held=[(value, True), (.7, True)])
        with self.assertRaises(tune.Rejected):
            passed(general=base[:-1])

    def test_cli_invalid_input_does_not_create_candidate(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "candidate"
            for directory, data in ((tmp, b"{}"), ("relative", b"{}"),
                                    (path, b"hello"), (path, b'{"samples":[]}')):
                proc = subprocess.run([sys.executable, "-B", tune.__file__, str(directory)],
                                      input=data, capture_output=True, timeout=15)
                self.assertNotEqual(proc.returncode, 0)
                self.assertEqual(len(proc.stdout.splitlines()), 1)
                report = json.loads(proc.stdout)
                self.assertFalse(report["ok"] or report["approved"])
                self.assertFalse(path.exists())

    @unittest.skipUnless(GPU, "Pass --gpu for the synthetic CUDA exercise")
    def test_real_candidate(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "candidate"
            proc = subprocess.run([sys.executable, "-B", tune.__file__, str(path)],
                                  input=json.dumps(dict(samples=examples())).encode(),
                                  capture_output=True, timeout=600)
            result = json.loads(proc.stdout)
            self.assertTrue(result["ok"], result["summary"])
            self.assertEqual(result, json.loads((path / "report.json").read_bytes()))
            self.assertEqual(result["approved"], all(result["checks"].values()))
            self.assertTrue(result["checks"]["frozen"])
            self.assertEqual(result["trained"], 4)
            self.assertFalse(result["structured"])
            self.assertEqual((result["epochs"], result["lr"]), (3, tune.RATE))
            for sample in examples():
                for value in sample.values():
                    self.assertNotIn(value, proc.stdout.decode("utf-8"))
            self.assertEqual(result["metrics"]["heldout"]["count"], 2)
            self.assertEqual(result["metrics"]["general"]["count"], len(tune.GENERAL))
            self.assertTrue((path / "adapter_model.safetensors").stat().st_size > 0)
            self.assertEqual({p.name for p in path.iterdir()},
                             {"adapter_model.safetensors", "adapter_config.json", "report.json"})
            print(result["summary"])


if __name__ == "__main__":
    unittest.main()
