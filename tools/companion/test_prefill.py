"""Use --cuda for synthetic checks, add --model for an offline base comparison."""
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from threading import Lock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine
import prefill

CUDA = "--cuda" in sys.argv
if CUDA:
    sys.argv.remove("--cuda")
MODEL = "--model" in sys.argv
if MODEL:
    sys.argv.remove("--model")


def equal_bytes(x, y):
    import torch
    return (x.shape == y.shape and x.dtype == y.dtype and x.isfinite().all().item()
            and x.contiguous().view(torch.uint8).equal(y.contiguous().view(torch.uint8)))


class Admission(unittest.TestCase):
    def test_not_available_to_an_adapter_or_a_cpu(self):
        with patch.object(prefill, "prepare", side_effect=AssertionError("unexpected use")):
            for device, name in (("GPU", "test + LoRA"), ("CPU", "test")):
                with patch.object(engine, "_runtime", (device, None, object(), name)):
                    self.assertIsNone(engine.prepare_prefill())

    def test_errors_leave_original_in_place(self):
        for error in (RuntimeError(), ImportError(), ValueError()):
            sentinel = object()
            with patch.object(engine, "_runtime", ("GPU", None, sentinel, "base")), \
                    patch.object(prefill, "prepare", side_effect=error) as attempt:
                self.assertIsNone(engine.prepare_prefill())
                attempt.assert_called_once_with(sentinel)
                self.assertIs(engine._runtime[2], sentinel)

    def test_unqualified_builds_do_not_modify_layers(self):
        fake = SimpleNamespace(__version__="untested")
        with patch.dict(sys.modules, {"torch": fake, "transformers": fake}):
            self.assertIsNone(prefill.prepare(object()))


@unittest.skipUnless(CUDA, "Run with --cuda for a qualified CUDA runtime")
class Equivalence(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        global torch, original
        import torch
        from transformers.models.qwen3_5.modeling_qwen3_5 import torch_chunk_gated_delta_rule as original
        with torch.inference_mode():
            cls.route = prefill._Replay(torch, original)
            with patch.object(torch.cuda, "mem_get_info", return_value=(1024**3, 8 * 1024**3)):
                cls.route.extend()
                assert cls.route.limit == 256
            with patch.object(prefill, "_Bucket", side_effect=ValueError("unsupported")):
                cls.route.extend()
                assert cls.route.limit == 256
            cls.route.extend()

    @classmethod
    def tearDownClass(cls):
        del cls.route
        torch.cuda.empty_cache()

    def test_all_lengths_match_and_buffers_are_cleared(self):
        # Shuffle adjacent lengths to catch stale values when a bucket
        # previously contained a larger input. Include strided projections.
        with torch.inference_mode():
            last = None
            self.assertEqual(self.route.limit, 768)
            for n in (1 + (i * 73) % 768 for i in range(768)):
                q, k, v, g, beta = prefill._sample(torch, n)
                packed = torch.stack([q, k, v], dim=2)
                args = packed.unbind(dim=2)
                kw = dict(g=g, beta=beta, **prefill._FLAGS)
                self.assertTrue(self.route.supports(args, kw))
                reference = original(*args, **kw)
                actual = self.route(*args, **kw)
                self.assertTrue(equal_bytes(actual[0], reference[0]), n)
                self.assertTrue(equal_bytes(actual[1], reference[1]), n)
                if last:
                    self.assertTrue(torch.equal(last[0], last[1]), "borrowed output buffer")
                last = actual[1], reference[1]
                # Real depthwise-convolution layout has stride n along the
                # reduction axis. Copying Q/K before normalization changes
                # some BF16 reductions, even with completely finite inputs.
                channels = tuple(x.movedim(1, -1).contiguous().movedim(-1, 1) for x in args)
                reference = original(*channels, **kw)
                actual = self.route(*channels, **kw)
                self.assertTrue(equal_bytes(actual[0], reference[0]), n)
                self.assertTrue(equal_bytes(actual[1], reference[1]), n)
            for graph in self.route.buckets.values():
                for item in (*graph.buffers, *graph.outputs):
                    self.assertEqual(int(torch.count_nonzero(item)), 0)

    def test_reserved_launch_and_reset_on_error(self):
        with torch.inference_mode():
            route = self.route
            bucket = route.buckets[128]
            qualified = torch.__version__ == "2.11.0+cu128" and torch.cuda.get_device_capability(0) == (12, 0)
            self.assertTrue(all(b.compact == qualified for b in route.buckets.values()))
            with self.assertRaisesRegex(RuntimeError, "cancel"):
                with route.generation():
                    for n in (128, 65, 100, 67):
                        q, k, v, g, beta = prefill._sample(torch, n)
                        kw = dict(g=g, beta=beta, **prefill._FLAGS)
                        expected = original(q, k, v, **kw)
                        actual = route(q, k, v, **kw)
                        self.assertTrue(all(equal_bytes(x, y) for x, y in zip(actual, expected, strict=True)))
                        self.assertEqual(bucket.dirty, qualified)
                        for t in (*bucket.buffers, *bucket.outputs):
                            self.assertFalse(t.count_nonzero())
                    with patch.object(route, "original", return_value="fallback") as direct:
                        from concurrent.futures import ThreadPoolExecutor
                        def concurrent_call():
                            with torch.inference_mode():
                                self.assertTrue(route.supports((q, k, v), kw))
                                return route(q, k, v, **kw)
                        with ThreadPoolExecutor(max_workers=1) as pool:
                            self.assertEqual(pool.submit(concurrent_call).result(timeout=10), "fallback")
                        with torch.cuda.stream(torch.cuda.Stream()):
                            self.assertEqual(route(q, k, v, **kw), "fallback")
                        with patch.object(route, "running", True):
                            self.assertEqual(route(q, k, v, **kw), "fallback")
                        self.assertEqual(direct.call_count, 3)
                    raise RuntimeError("cancel")
            self.assertFalse(bucket.dirty or route.running or route.lock.locked())
            self.assertIsNone(route.owner)
            for t in (*bucket.buffers, *bucket.outputs):
                self.assertFalse(t.count_nonzero())
            actual = route(q, k, v, **kw)
            self.assertTrue(all(equal_bytes(x, y) for x, y in zip(actual, expected, strict=True)))

    def test_unsupported_schedule_retains_original_graph(self):
        with torch.inference_mode():
            signs = torch.tensor([0.0], device="cuda:0")
            self.assertTrue(torch.equal(signs, -signs))
            self.assertFalse(prefill._same_bits(torch, signs, -signs))
            invalid = torch.tensor([float('nan'), float('inf')], device='cuda:0')
            self.assertFalse(prefill._same_bits(torch, invalid, invalid))
            with patch.object(torch.cuda, "get_device_capability", return_value=(9, 0)), \
                    patch.object(prefill, "_compact", side_effect=AssertionError("unexpected capture")):
                self.assertFalse(self.route._bucket(64).compact)
            with patch.object(prefill, "_compact", side_effect=ValueError("not equivalent")):
                self.assertFalse(self.route._bucket(64).compact)

    def test_change_of_contract_uses_original(self):
        with torch.inference_mode():
            q, k, v, g, beta = prefill._sample(torch, 4)
            opts = dict(g=g, beta=beta, **prefill._FLAGS)
            for change in ({"use_qk_l2norm_in_kernel": False}, {"output_final_state": False},
                           {"initial_state": torch.empty(1, device="cuda")}, {"cu_seqlens": object()},
                           {"chunk_size": 32}, {"g": g.cpu()}, {"beta": beta.float()}):
                self.assertFalse(self.route.supports((q, k, v), {**opts, **change}))
            self.assertFalse(self.route.supports((q.float(), k, v), opts))
            long = prefill._sample(torch, 769)
            self.assertFalse(self.route.supports(long[:3], dict(g=long[3], beta=long[4], **prefill._FLAGS)))
            with patch.object(self.route, "original", return_value="reference") as direct:
                self.assertEqual(self.route(q, k, v, **{**opts, "output_final_state": False}), "reference")
                with self.route.lock:
                    self.assertEqual(self.route(q, k, v, **opts), "reference")
                self.assertEqual(direct.call_count, 2)
        self.assertFalse(self.route.supports((q, k, v), opts))


@unittest.skipUnless(CUDA, "Run with --cuda for a qualified CUDA runtime")
class CachedToken(unittest.TestCase):
    def test_rotary_attention_dynamic_cache_and_reset(self):
        import torch
        from transformers.cache_utils import DynamicCache
        from transformers.models.qwen3_5.modeling_qwen3_5 import Qwen3_5DecoderLayer, Qwen3_5TextConfig
        cfg = Qwen3_5TextConfig(hidden_size=2048, intermediate_size=6144, num_hidden_layers=1,
                                num_attention_heads=8, num_key_value_heads=2, head_dim=256,
                                layer_types=["full_attention"])
        cfg._attn_implementation = "sdpa"
        with torch.random.fork_rng(devices=[0]):
            torch.manual_seed(997)
            layer = Qwen3_5DecoderLayer(cfg, 0).eval().to("cuda:0", torch.bfloat16)
        with torch.inference_mode():
            initial = torch.cuda.get_rng_state()
            block = prefill._Attention(torch, layer, cfg, torch.cuda.Stream())
            self.assertTrue(torch.equal(initial, torch.cuda.get_rng_state()))
            route = SimpleNamespace(attention=(block,), lock=Lock(), buckets={})
            x = torch.ones_like(block.buffers[0])
            cache = DynamicCache(config=cfg)
            opts = dict(position_embeddings=(x[..., :64], x[..., :64]),
                        position_ids=x.new_ones(1, 1, dtype=torch.long),
                        attention_mask=None, past_key_values=cache, use_cache=True)
            self.assertFalse(block._supports((x,), opts))
            keys = x.new_ones((1, 2, 32, 256))
            cache.update(keys, -keys, 0)
            self.assertTrue(block._supports((x,), opts))
            with torch.cuda.stream(torch.cuda.Stream()):
                self.assertFalse(block._supports((x,), opts))
            for changes in (dict(attention_mask=x), dict(use_cache=False), dict(position_ids=None),
                            dict(position_embeddings=(x, x)), dict(past_key_values=None), dict(extra=0)):
                self.assertFalse(block._supports((x,), {**opts, **changes}))
            cfg._attn_implementation = "eager"
            self.assertFalse(block._supports((x,), opts))
            cfg._attn_implementation = "sdpa"
            self.assertFalse(block._supports((x.repeat(1, 2, 1),), opts))
            with self.assertRaisesRegex(RuntimeError, "interrupt"):
                with prefill._Replay.generation(route):
                    saved = block(x, **opts)
                    self.assertTrue(block.used and block.dirty)
                    self.assertEqual(cache.layers[0].keys.shape[-2], 33)
                    original = saved.clone()
                    for tensor in (*block.buffers, *block.outputs):
                        self.assertEqual(int(torch.count_nonzero(tensor)), 0)
                    with patch.object(block, "backend", side_effect=RuntimeError("interrupt")), \
                            patch.object(block, "_sdpa", return_value=True):
                        block(-x, **opts)
            self.assertTrue(saved.equal(original))
            self.assertIsNone(block.owner)
            self.assertFalse(block.lock.locked() or block.dirty)
            for tensor in (*block.buffers, *block.outputs):
                self.assertEqual(int(torch.count_nonzero(tensor)), 0)
            next(layer.parameters()).add_(1)
            self.assertFalse(block._supports((x,), opts))

    def test_dynamic_state_admission_and_cleanup(self):
        import torch
        from transformers.cache_utils import DynamicCache
        from transformers.models.qwen3_5.modeling_qwen3_5 import Qwen3_5DecoderLayer, Qwen3_5TextConfig

        # One synthetic layer, no checkpoint or user data.
        cfg = Qwen3_5TextConfig(hidden_size=2048, intermediate_size=6144, num_hidden_layers=1,
                                linear_num_value_heads=16, layer_types=["linear_attention"])
        with torch.random.fork_rng(devices=[0]):
            torch.manual_seed(997)
            layer = Qwen3_5DecoderLayer(cfg, 0).eval().to("cuda:0", torch.bfloat16)
        with torch.inference_mode():
            initial = torch.cuda.get_rng_state()
            block = prefill._Decode(torch, layer, cfg, torch.cuda.Stream())
            self.assertTrue(torch.equal(initial, torch.cuda.get_rng_state()))
            h, c, r = block.buffers
            x = torch.ones_like(h)
            cache = DynamicCache(config=cfg)
            opts = dict(position_embeddings=(x[..., :64], x[..., :64]),
                        position_ids=x.new_ones(1, 1, dtype=torch.long),
                        attention_mask=None, past_key_values=cache, use_cache=True)
            self.assertFalse(block._supports((x,), opts))
            cache.update_conv_state(torch.ones_like(c), 0)
            self.assertFalse(block._supports((x,), opts))
            cache.update_recurrent_state(torch.ones_like(r), 0)
            self.assertTrue(block._supports((x,), opts))
            for change in (dict(attention_mask=x), dict(use_cache=False), dict(position_ids=None),
                           dict(position_embeddings=None), dict(past_key_values=None), dict(extra=0)):
                self.assertFalse(block._supports((x,), {**opts, **change}))
            for change in (x.cpu(), x.float(), x.expand(2, 1, -1), x.expand(1, 2, -1)):
                self.assertFalse(block._supports((change,), opts))
            with torch.cuda.stream(torch.cuda.Stream()):
                self.assertFalse(block._supports((x,), opts))
            with torch.autocast("cuda"):
                self.assertFalse(block._supports((x,), opts))
            with patch.object(block, "original", return_value="reference") as ref:
                with block.lock:
                    self.assertEqual(block(x, **opts), "reference")
                self.assertEqual(block(x, **{**opts, "use_cache": False}), "reference")
                self.assertEqual(ref.call_count, 2)
            first = block(x, **opts)
            self.assertTrue(block.used)
            saved = first.clone()
            # A changed call after replay must not borrow the previous state.
            with patch.object(block, "original", return_value="reference") as ref:
                self.assertEqual(block(x.expand(1, 2, -1), **opts), "reference")
                with torch.cuda.stream(torch.cuda.Stream()):
                    self.assertEqual(block(x, **opts), "reference")
                self.assertEqual(ref.call_count, 2)
            # Fail after the input was copied. Propagate the exception and
            # still perform the zero-only cleanup replay, without retrying.
            calls = []
            graph = block.graph
            def interrupted():
                calls.append(True)
                if len(calls) == 1:
                    raise RuntimeError("interrupted")
                graph.replay()
            with patch.object(block, "graph", SimpleNamespace(replay=interrupted)):
                with self.assertRaisesRegex(RuntimeError, "interrupted"):
                    block(x, **opts)
            self.assertEqual(len(calls), 2)
            # A turn reserves its private scratch space. Inputs, outputs and
            # cache copies stay cleared per token. End-of-turn cleanup must
            # execute even after a late exception or a failed replay.
            route = SimpleNamespace(decode=(block,), lock=Lock(), buckets={})
            generation = prefill._Replay.generation
            with self.assertRaisesRegex(RuntimeError, "stop"):
                with generation(route):
                    self.assertTrue(block.lock.locked())
                    self.assertIsNotNone(block.owner)
                    block(x, **opts)
                    block(-x, **opts)
                    self.assertTrue(block.dirty)
                    for tensor in (*block.buffers, block.output):
                        self.assertEqual(int(torch.count_nonzero(tensor)), 0)
                    raise RuntimeError("stop")
            calls.clear()
            with patch.object(block, "graph", SimpleNamespace(replay=interrupted)):
                with self.assertRaisesRegex(RuntimeError, "interrupted"):
                    with generation(route):
                        block(x, **opts)
            self.assertEqual(len(calls), 2)
            self.assertIsNone(block.owner)
            self.assertFalse(block.dirty)
            self.assertFalse(block.lock.locked())
            for tensor in (*block.buffers, block.output):
                self.assertEqual(int(torch.count_nonzero(tensor)), 0)
            block(-x, **opts)
            self.assertTrue(first.equal(saved))
            for tensor in (*block.buffers, block.output):
                self.assertEqual(int(torch.count_nonzero(tensor)), 0)
            layer.train()
            self.assertFalse(block._supports((x,), opts))
            layer.eval()
            next(layer.parameters()).add_(1)
            self.assertFalse(block._supports((x,), opts))
        self.assertFalse(block._supports((x,), opts))


@unittest.skipUnless(MODEL, "Run with --model for the explicit offline Qwen3.5-2B base")
class ModelEquivalence(unittest.TestCase):
    def test_all_logits_and_states_match_the_unprepared_model(self):
        import os
        from contextlib import ExitStack
        self.assertTrue(os.environ.get("DONGBEAN_MODEL"))
        with patch("socket.socket.connect", side_effect=AssertionError("no network")), \
                patch("socket.getaddrinfo", side_effect=AssertionError("no network")):
            self.assertNotEqual(engine.load(use_adapter=False), "CPU")
            model = engine._runtime[2]
            self.assertNotIn(" + LoRA", engine.model_name())
            self.assertFalse(any(isinstance(m.forward, prefill._Decode) for m in model.modules()))
            route = engine.prepare_prefill()
        self.assertIsNotNone(route)
        self.assertEqual(len(route.decode), 18)
        self.assertEqual(len(route.attention), 6)
        self.assertEqual(route.limit, 768)
        blocks = (*route.decode, *route.attention)
        import torch
        from transformers.cache_utils import DynamicCache

        # Distinct, reproducible IDs. Cross each padded-length boundary and
        # interleave large/small inputs to detect accidental state reuse.
        ids = torch.randperm(20000, generator=torch.Generator().manual_seed(201)).to("cuda:0")
        with torch.inference_mode():
            for n in (1, 256, 63, 192, 65, 127, 257, 64, 129, 128, 193, 3, 319, 512, 513, 701,
                      768, 769, 96, 33, 211, 511, 1025):
                ref, actual = (DynamicCache(config=model.config) for _ in range(2))
                seq, ids = ids[:n + 24], ids[n + 24:]
                with route.generation():
                    for step in range(25 if n in (64, 127, 192, 768) else 7):
                        with self.subTest(length=n, step=step):
                            x = seq[:n] if step == 0 else seq[n + step - 1:n + step]
                            kwargs = dict(input_ids=x[None], logits_to_keep=1, use_cache=True,
                                          attention_mask=x.new_ones(1, n + step))
                            with ExitStack() as direct:
                                for block in blocks:
                                    direct.enter_context(patch.object(block.layer, "forward", block.original))
                                for block in route.decode:
                                    direct.enter_context(patch.object(block.layer.linear_attn,
                                                                      "chunk_gated_delta_rule", route.original))
                                expected = model(past_key_values=ref, **kwargs).logits
                            for block in blocks:
                                block.used = False
                            route.used = False
                            result = model(past_key_values=actual, **kwargs).logits
                            self.assertEqual(route.used, step == 0 and n <= 768)
                            self.assertTrue(all(b.used == (step > 0) for b in blocks))
                            self.assertTrue(equal_bytes(expected, result))
                            for left, right in zip(ref.layers, actual.layers, strict=True):
                                names = (("conv_states", "recurrent_states") if hasattr(left, "conv_states")
                                         else ("keys", "values"))
                                for key in names:
                                    self.assertTrue(equal_bytes(getattr(left, key), getattr(right, key)), key)
                self.assertFalse(route.lock.locked() or route.running)
                self.assertIsNone(route.owner)
                self.assertFalse(any(b.dirty for b in route.buckets.values()))
            # Stop while the real generator has more work, then inspect the
            # retained schedules after its inference thread has joined.
            from threading import Event
            cancel = Event()
            stream = engine.stream([{"role": "user", "content": "请用中文详细解释四季变化。"}],
                                   cancel, max_tokens=96, temperature=0)
            self.assertTrue(next(stream))
            cancel.set()
            self.assertEqual(list(stream), [])
            for bucket in route.buckets.values():
                for tensor in (*bucket.buffers, *bucket.outputs):
                    self.assertEqual(int(torch.count_nonzero(tensor)), 0)
            for block in blocks:
                self.assertFalse(block.dirty)
                self.assertIsNone(block.owner)
                self.assertFalse(block.lock.locked())
                for tensor in (*block.buffers, *getattr(block, "outputs", (block.output,))):
                    self.assertEqual(int(torch.count_nonzero(tensor)), 0)


if __name__ == "__main__":
    unittest.main()
