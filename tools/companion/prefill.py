"""Optional, process-local CUDA prefill and decode for a local base worker.

Only the fallback used by a tested Qwen3.5 runtime is eligible. Capture the
original routine on zeros and verify both outputs on public synthetic data.
Do not retain prompt embeddings, recurrent states or responses for reuse.
"""
from contextlib import contextmanager, ExitStack
from threading import Lock, get_ident

_LENGTHS = (64, 128, 192, 256)
_LONG_LENGTHS = (512, 768)
_FLAGS = dict(initial_state=None, output_final_state=True,
              use_qk_l2norm_in_kernel=True, cu_seqlens=None)
_NORMALIZED = {**_FLAGS, "use_qk_l2norm_in_kernel": False}


def _sample(torch, size):
    # Private generator: preparing a graph cannot change the user's RNG.
    rng = torch.Generator(device="cuda:0").manual_seed(193 + size)
    def make(width, dtype):
        return torch.rand((1, size, 16, *width), dtype=dtype,
                          generator=rng, device="cuda:0")
    q, k, v = (make((128,), torch.bfloat16) - .5 for _ in range(3))
    return q, k, v, -make((), torch.float32), make((), torch.bfloat16)


def _compact(torch, q, k, v, g, beta):
    """Qwen3.5 gated delta rule for complete, normalized 64-row blocks.

    Preserve the operator order of Transformers 5.12.1. Padding already
    happened in the graph inputs. Only materialize the product of each
    row and the preceding rows, without cloning either operand.
    """
    width = 64
    def blocks(x):
        y = x.transpose(1, 2).contiguous().float()
        return y.view(1, 16, -1, width, 128)
    query = blocks(q) * (1.0 / (128 ** .5))
    key = blocks(k)
    weights = beta.transpose(1, 2).contiguous().float().view(1, 16, -1, width, 1)
    logs = g.transpose(1, 2).contiguous().view(1, 16, -1, width).cumsum(-1)
    decay = (logs.unsqueeze(-1) - logs.unsqueeze(-2)).tril().exp().tril()
    dk = key * weights
    gram = (dk @ key.transpose(-1, -2)) * decay
    lower = -gram.tril(-1)
    # Only rows below the diagonal change. Each update reads earlier rows
    # and uses the same contiguous product and original row-wise reduction.
    for i in range(1, width):
        row = lower[..., i, :i]
        product = row.unsqueeze(-1) * lower[..., :i, :i]
        row.add_(product.sum(-2))
    lower = lower + torch.eye(width, device=q.device, dtype=torch.float32)
    value = lower @ (blocks(v) * weights)
    transition = lower @ (dk * logs.exp().unsqueeze(-1))
    state = query.new_zeros(1, 16, 128, 128)
    result = torch.empty_like(value)
    for i in range(logs.shape[2]):
        qi, ki, gi = query[:, :, i], key[:, :, i], logs[:, :, i]
        scores = qi @ ki.transpose(-1, -2) * decay[:, :, i]
        fresh = value[:, :, i] - transition[:, :, i] @ state
        history = (qi * gi.exp().unsqueeze(-1)) @ state
        result[:, :, i] = history + scores @ fresh
        factor = (gi[..., -1, None] - gi).exp()[..., None]
        state = state * gi[..., -1, None, None].exp() + (ki * factor).transpose(-1, -2) @ fresh
    out = result.reshape(1, 16, -1, 128).transpose(1, 2).contiguous().to(q.dtype)
    return out, state


def _same_bits(torch, left, right):
    return (left.shape == right.shape and left.dtype == right.dtype and left.isfinite().all().item()
            and left.view(torch.int16).equal(right.view(torch.int16)))


class _Bucket:
    """Reuse a launch schedule for one exact padded length, never an answer."""
    def __init__(self, torch, original, size, compact=False):
        from transformers.models.qwen3_5.modeling_qwen3_5 import l2norm
        self.normalize = l2norm
        self.buffers = tuple(torch.zeros_like(t) for t in _sample(torch, size))
        self.compact = compact
        self.dirty = False
        def capture():
            if compact:
                return _compact(torch, *self.buffers)
            return original(*self.buffers, **_NORMALIZED)
        side = torch.cuda.Stream()
        default = torch.cuda.current_stream()
        side.wait_stream(default)
        with torch.cuda.stream(side):
            for _ in range(3):
                capture()
        default.wait_stream(side)
        self.graph = torch.cuda.CUDAGraph()
        with torch.cuda.graph(self.graph, stream=side):
            self.outputs = capture()
        # Each full extra 64-token block with zero values, update gates
        # and log-decays leaves the recurrent state unchanged. Check every
        # padded block count, a partial block and channel-major inputs.
        lengths = (size - 255, size - 128, size - 64) if size in _LONG_LENGTHS else ()
        for n in (*lengths, size - 37, size):
            args = _sample(torch, n)
            if n == size:
                # Qwen's depthwise convolution projects channel-major data.
                args = (*(x.movedim(1, -1).contiguous().movedim(-1, 1) for x in args[:3]), *args[3:])
            ref = original(*args, **_FLAGS)
            actual = self.run(args)
            if not all(_same_bits(torch, x, y) for x, y in zip(actual, ref, strict=True)):
                raise ValueError("prefill equivalence")

    def run(self, args, reserved=False):
        n = args[0].shape[1]
        # BF16 reductions can round differently after a layout change. Run
        # the original normalization on the unpadded convolution views, in
        # their original strides, before copying into the contiguous graph.
        q, k, v, g, beta = args
        normalized = (self.normalize(q, dim=-1, eps=1e-6),
                      self.normalize(k, dim=-1, eps=1e-6), v, g, beta)
        try:
            for dst, src in zip(self.buffers, normalized, strict=True):
                dst[:, :n].copy_(src)
            self.graph.replay()
            out, state = self.outputs
            # The next layer owns its state. Never give it aliases into a graph.
            return out[:, :n].clone(), state.clone()
        finally:
            for dst in self.buffers:
                dst.zero_()
            if reserved and self.compact:
                # Each private launch overwrites all intermediates. Clear both
                # named outputs now and scrub the workspace once per turn.
                self.dirty = True
                for dst in self.outputs:
                    dst.zero_()
            else:
                self.graph.replay()

    def end_turn(self):
        if self.dirty:
            self.graph.replay()
            self.dirty = False


class _Replay:
    def __init__(self, torch, original):
        self.torch = torch
        self.original = original
        self.buckets = {n: self._bucket(n) for n in _LENGTHS}
        self.limit = _LENGTHS[-1]
        self.lock = Lock()
        self.owner = None
        self.running = False
        self.used = False

    def _bucket(self, size):
        # Keep the original schedule on other GPUs, builds or failed probes.
        if (self.torch.__version__ == "2.11.0+cu128"
                and self.torch.cuda.get_device_capability(0) == (12, 0)):
            try:
                return _Bucket(self.torch, self.original, size, compact=True)
            except (RuntimeError, ValueError, MemoryError, AttributeError, TypeError):
                pass
        return _Bucket(self.torch, self.original, size)

    def extend(self):
        # Conversation turns with history often exceed the short prompt.
        # Do not reserve extra workspaces on a constrained device.
        for size in _LONG_LENGTHS:
            try:
                if self.torch.cuda.mem_get_info()[0] < 5 * 1024**3 // 2:
                    break
                self.buckets[size] = self._bucket(size)
                self.limit = size
            except (ImportError, ValueError, RuntimeError, MemoryError, AttributeError, TypeError):
                break

    @contextmanager
    def generation(self):
        # Only this inference thread can enter a reserved graph. Per-token
        # inputs/outputs are cleared immediately. Reset its private intermediate
        # workspace once on exit, including cancellation and exceptional exits.
        with ExitStack() as cleanup:
            if self.lock.acquire(blocking=False):
                cleanup.callback(self.lock.release)
                cleanup.callback(setattr, self, "owner", None)
                for bucket in self.buckets.values():
                    cleanup.callback(bucket.end_turn)
                self.owner = get_ident()
            for block in (*getattr(self, "decode", ()), *getattr(self, "attention", ())):
                if block.lock.acquire(blocking=False):
                    cleanup.callback(block.lock.release)
                    cleanup.callback(block.end_turn)
                    block.owner = get_ident()
            yield

    def supports(self, args, opts):
        torch = self.torch
        if (len(args) != 3 or opts.keys() != _FLAGS.keys() | {"g", "beta"}
                or any(opts[k] is not v for k, v in _FLAGS.items())
                or not torch.is_inference_mode_enabled() or torch.is_autocast_enabled()):
            return False
        tensors = (*args, opts["g"], opts["beta"])
        if not all(type(t) is torch.Tensor and t.device.type == "cuda" and t.device.index == 0
                   and t.layout == torch.strided for t in tensors):
            return False
        query = tensors[0]
        if query.ndim != 4 or not 1 <= query.shape[1] <= self.limit:
            return False
        n = query.shape[1]
        if not all(t.shape == (1, n, 16, 128) and t.dtype == torch.bfloat16 for t in args):
            return False
        g, beta = tensors[3:]
        return (g.shape == beta.shape == (1, n, 16) and g.dtype == torch.float32
                and beta.dtype == torch.bfloat16 and torch.cuda.current_device() == 0
                and torch.cuda.current_stream() == torch.cuda.default_stream()
                and not torch.cuda.is_current_stream_capturing())

    def __call__(self, *args, **opts):
        reserved = self.owner == get_ident()
        if (not self.supports(args, opts) or self.running
                or not reserved and not self.lock.acquire(blocking=False)):
            return self.original(*args, **opts)
        try:
            self.running = True
            size = next(n for n in self.buckets if n >= args[0].shape[1])
            result = self.buckets[size].run((*args, opts["g"], opts["beta"]), reserved)
            self.used = True
            return result
        finally:
            self.running = False
            if not reserved:
                self.lock.release()


_DECODE_KEYS = {"position_embeddings", "position_ids", "attention_mask", "past_key_values", "use_cache"}


class _CachedBlock:
    """Single-token inference under the same stream, tensors and parameters."""
    def __init__(self, torch, layer, index, state_type):
        from transformers.cache_utils import DynamicCache
        self.torch, self.layer, self.original = torch, layer, layer.forward
        self.cache_type, self.state_type = DynamicCache, state_type
        self.index = index
        self.lock = Lock()
        self.owner = None
        self.dirty = False
        self.used = False
        self.weights = self._weights()

    def _weights(self):
        # Replacing, moving or editing a parameter invalidates captured addresses.
        return tuple((id(p), p.data_ptr(), p._version) for p in self.layer.parameters())

    def _supports(self, args, opts):
        torch = self.torch
        if (len(args) != 1 or opts.keys() != _DECODE_KEYS or opts["use_cache"] is not True
                or opts["attention_mask"] is not None or self.layer.training
                or not torch.is_inference_mode_enabled() or torch.is_autocast_enabled()):
            return False
        def matches(t, shape, dtype=torch.bfloat16):
            return (type(t) is torch.Tensor and t.shape == shape and t.dtype == dtype
                    and t.device == self.buffers[0].device and t.layout == torch.strided)
        cache, pos = opts["past_key_values"], opts["position_embeddings"]
        if (not matches(args[0], (1, 1, 2048)) or type(cache) is not self.cache_type
                or cache.offloading or self.index >= len(cache.layers)
                or type(pos) is not tuple or len(pos) != 2 or not all(matches(t, (1, 1, 64)) for t in pos)
                or not matches(opts["position_ids"], (1, 1), torch.long)):
            return False
        state = cache.layers[self.index]
        return (type(state) is self.state_type and self._state_matches(state, matches)
                and torch.cuda.current_device() == 0
                and torch.cuda.current_stream() == torch.cuda.default_stream()
                and not torch.cuda.is_current_stream_capturing()
                and self._weights() == self.weights)

    def __call__(self, *args, **opts):
        reserved = self.owner == get_ident()
        if not self._supports(args, opts) or (not reserved and not self.lock.acquire(blocking=False)):
            return self.original(*args, **opts)
        try:
            result = self._step(args[0], opts)
            self.used = True
            return result
        finally:
            if not reserved:
                self.lock.release()

    def end_turn(self):
        self.owner = None
        if self.dirty:
            self._reset()
            self.dirty = False


class _Decode(_CachedBlock):
    """The linear-attention block ignores rotary positions at a cached token."""
    def __init__(self, torch, layer, config, side):
        from transformers.cache_utils import DynamicCache, LinearAttentionLayer
        super().__init__(torch, layer, layer.linear_attn.layer_idx, LinearAttentionLayer)

        h = torch.zeros((1, 1, 2048), dtype=torch.bfloat16, device="cuda:0")
        cache = DynamicCache(config=config)
        conv = cache.update_conv_state(h.new_zeros(1, 6144, 4), self.index)
        state = cache.update_recurrent_state(h.new_zeros(1, 16, 128, 128), self.index)
        self.buffers = h, conv, state
        opts = dict(position_embeddings=(h.new_zeros(1, 1, 64), h.new_zeros(1, 1, 64)),
                    position_ids=h.new_zeros(1, 1, dtype=torch.long), attention_mask=None,
                    past_key_values=cache, use_cache=True)

        default = torch.cuda.current_stream()
        side.wait_stream(default)
        with torch.cuda.stream(side):
            for _ in range(3):
                self.original(h, **opts)
        default.wait_stream(side)
        self.graph = torch.cuda.CUDAGraph()
        with torch.cuda.graph(self.graph, stream=side):
            self.output = self.original(h, **opts)

        # Two successive transitions with a nonempty, strided convolution
        # history. Compare *both* mutated caches and hidden output exactly.
        rng = torch.Generator(device="cuda:0").manual_seed(719 + self.index)
        def sample(t):
            return torch.rand(t.shape, generator=rng, dtype=t.dtype, device=t.device) - .5
        ref = DynamicCache(config=config)
        c = ref.update_conv_state(sample(conv.transpose(1, 2)).transpose(1, 2), self.index)
        r = ref.update_recurrent_state(sample(state), self.index)
        actual_c, actual_r = c.clone(), r.clone()
        for step in range(2):
            x = sample(h)
            expected = self.original(x, **{**opts, "past_key_values": ref,
                                          "position_ids": opts["position_ids"] + step + 1,
                                          "position_embeddings": tuple(map(sample, opts["position_embeddings"]))})
            actual = self._run(x, actual_c, actual_r)
            if not (expected.equal(actual) and c.equal(actual_c) and r.equal(actual_r)):
                raise ValueError("decode equivalence")
        if any(torch.count_nonzero(t) for t in (*self.buffers, self.output)):
            raise ValueError("decode reset")

    def _state_matches(self, state, matches):
        return (state.has_previous_state and state.is_conv_states_initialized
                and state.is_recurrent_states_initialized
                and matches(state.conv_states, (1, 6144, 4))
                and matches(state.recurrent_states, (1, 16, 128, 128)))

    def _step(self, x, opts):
        state = opts["past_key_values"].layers[self.index]
        return self._run(x, state.conv_states, state.recurrent_states)

    def _reset(self):
        self.graph.replay()

    def _run(self, x, conv, state):
        h, c, r = self.buffers
        try:
            h.copy_(x)
            c.copy_(conv)
            r.copy_(state)
            self.graph.replay()
            result = self.output.clone()
            conv.copy_(c)
            state.copy_(r)
            return result
        finally:
            for buf in self.buffers:
                buf.zero_()
            if self.owner == get_ident():
                self.dirty = True
                self.output.zero_()
            else:
                self.graph.replay()


class _Attention(_CachedBlock):
    """Capture the fixed projections either side of full self-attention.

    A masked, padded SDPA can round differently. Keep the original dynamic
    cache update and attention kernel on the actual, unpadded key length.
    """
    def __init__(self, torch, layer, config, side):
        from transformers.cache_utils import DynamicLayer
        from transformers.integrations.sdpa_attention import sdpa_attention_forward
        from transformers.models.qwen3_5 import modeling_qwen3_5 as qwen
        a = layer.self_attn
        super().__init__(torch, layer, a.layer_idx, DynamicLayer)
        self.attention = a
        self.backend = sdpa_attention_forward
        self.interfaces = qwen.ALL_ATTENTION_FUNCTIONS
        if not self._sdpa():
            raise ValueError("attention backend")

        h = torch.zeros((1, 1, 2048), dtype=torch.bfloat16, device="cuda:0")
        cos, sin = h.new_zeros(1, 1, 64), h.new_zeros(1, 1, 64)
        mix = h.new_zeros(1, 1, 8, 256)
        self.buffers = h, cos, sin, mix

        def project():
            x = layer.input_layernorm(h)
            q, gate = a.q_proj(x).view(1, 1, 8, 512).chunk(2, -1)
            self.gate = gate.reshape(1, 1, 2048)
            q = a.q_norm(q).transpose(1, 2)
            k = a.k_norm(a.k_proj(x).view(1, 1, 2, 256)).transpose(1, 2)
            self.v = a.v_proj(x).view(1, 1, 2, 256).transpose(1, 2)
            self.q, self.k = qwen.apply_rotary_pos_emb(q, k, cos, sin)

        def combine():
            gated = mix.reshape(1, 1, 2048) * torch.sigmoid(self.gate)
            residual = h + a.o_proj(gated)
            self.output = residual + layer.mlp(layer.post_attention_layernorm(residual))

        default = torch.cuda.current_stream()
        side.wait_stream(default)
        with torch.cuda.stream(side):
            for _ in range(3):
                project()
                combine()
        default.wait_stream(side)
        self.project = torch.cuda.CUDAGraph()
        self.combine = torch.cuda.CUDAGraph()
        with torch.cuda.graph(self.project, stream=side):
            project()
        with torch.cuda.graph(self.combine, stream=side):
            combine()
        self.outputs = self.q, self.k, self.v, self.gate, self.output
        self._qualify(config)

    def _sdpa(self):
        a = self.attention
        return (self.layer.self_attn is a and not a.training
                and a.config._attn_implementation == "sdpa"
                and self.interfaces.get_interface("sdpa", None) is self.backend)

    def _state_matches(self, state, matches):
        if not state.is_initialized or type(state.keys) is not self.torch.Tensor or state.keys.ndim != 4:
            return False
        n = state.keys.shape[-2]
        return (n > 0 and matches(state.keys, (1, 2, n, 256))
                and matches(state.values, (1, 2, n, 256)) and self._sdpa())

    def _reset(self):
        self.project.replay()
        self.combine.replay()

    def _step(self, x, opts):
        h, cos, sin, mix = self.buffers
        try:
            h.copy_(x)
            cos.copy_(opts["position_embeddings"][0])
            sin.copy_(opts["position_embeddings"][1])
            self.project.replay()
            keys, values = opts["past_key_values"].update(self.k, self.v, self.index)
            y, _ = self.backend(self.attention, self.q, keys, values, None, dropout=0.0,
                                scaling=self.attention.scaling, position_ids=opts["position_ids"], use_cache=True)
            mix.copy_(y)
            self.combine.replay()
            return self.output.clone()
        finally:
            for buf in self.buffers:
                buf.zero_()
            if self.owner == get_ident():
                self.dirty = True
                for buf in self.outputs:
                    buf.zero_()
            else:
                self._reset()

    def _qualify(self, config):
        torch = self.torch
        rng = torch.Generator(device="cuda:0").manual_seed(1339 + self.index)
        def sample(*shape):
            return torch.rand(*shape, generator=rng, dtype=torch.bfloat16, device="cuda:0") - .5
        ref, actual = self.cache_type(config=config), self.cache_type(config=config)
        key, value = sample(1, 2, 127, 256), sample(1, 2, 127, 256)
        for cache in (ref, actual):
            cache.update(key, value, self.index)
        for step in (127, 128):
            x = sample(1, 1, 2048)
            opts = dict(position_embeddings=(sample(1, 1, 64), sample(1, 1, 64)),
                        position_ids=x.new_full((1, 1), step, dtype=torch.long),
                        attention_mask=None, use_cache=True)
            expected = self.original(x, past_key_values=ref, **opts)
            result = self._step(x, dict(past_key_values=actual, **opts))
            a, b = ref.layers[self.index], actual.layers[self.index]
            if not (expected.equal(result) and a.keys.equal(b.keys) and a.values.equal(b.values)):
                raise ValueError("full attention equivalence")
        if any(torch.count_nonzero(t) for t in (*self.buffers, *self.outputs)):
            raise ValueError("full attention reset")


def _prepare_attention(torch, model):
    from transformers.models.qwen3_5 import modeling_qwen3_5 as qwen
    layers = [layer for layer in model.model.layers if layer.layer_type == "full_attention"]
    cfg = model.config
    if (len(layers) != 6 or cfg.hidden_size != 2048 or cfg.num_attention_heads != 8
            or cfg.num_key_value_heads != 2 or cfg.head_dim != 256 or cfg.attention_bias
            or cfg._attn_implementation != "sdpa" or torch.cuda.mem_get_info()[0] < 1024**3):
        return ()
    for layer in layers:
        if (type(layer) is not qwen.Qwen3_5DecoderLayer or type(layer.self_attn) is not qwen.Qwen3_5Attention
                or layer.self_attn.head_dim != 256 or layer.self_attn.num_key_value_groups != 4
                or any(m.training or m._forward_hooks or m._forward_pre_hooks for m in layer.modules())
                or any(p.device != model.device or p.dtype != torch.bfloat16 for p in layer.parameters())):
            return ()
    side = torch.cuda.Stream()
    return tuple(_Attention(torch, layer, cfg, side) for layer in layers)


def _prepare_decode(torch, model, eligible):
    from transformers.models.qwen3_5 import modeling_qwen3_5 as qwen
    if (type(model) is not qwen.Qwen3_5ForCausalLM or torch.__version__ != "2.11.0+cu128"
            or len(model.model.layers) != 24 or len(eligible) != 18
            or torch.cuda.mem_get_info()[0] < 1024**3):
        return ()
    blocks = [layer for layer in model.model.layers if layer.layer_type == "linear_attention"]
    for layer in blocks:
        a = layer.linear_attn
        if (type(layer) is not qwen.Qwen3_5DecoderLayer or layer.hidden_size != 2048
                or a not in eligible or a.conv_dim != 6144 or a.conv_kernel_size != 4
                or a.recurrent_gated_delta_rule is not qwen.torch_recurrent_gated_delta_rule
                or a.causal_conv1d_update is not qwen.torch_causal_conv1d_update
                or type(a.norm) is not qwen.Qwen3_5RMSNormGated
                or any(m.training or m._forward_hooks or m._forward_pre_hooks for m in layer.modules())
                or any(p.device != model.device or p.dtype != torch.bfloat16 for p in layer.parameters())):
            return ()
    # Reuse a side stream to avoid one CUDA library workspace per layer.
    # Each graph retains its own buffers and allocator pool.
    side = torch.cuda.Stream()
    return tuple(_Decode(torch, layer, model.config, side) for layer in blocks)


def prepare(model):
    """Install on this worker's base only. No global, file or training changes."""
    import torch
    import transformers
    if (transformers.__version__ != "5.12.1" or torch.__version__.split("+")[0] != "2.11.0"
            or model.training or model.device.type != "cuda" or torch.cuda.current_device() != 0
            or torch.cuda.mem_get_info()[0] < 512 * 1024**2):
        return
    from transformers.models.qwen3_5.modeling_qwen3_5 import (
        Qwen3_5GatedDeltaNet, torch_chunk_gated_delta_rule as original)
    layers = [m for m in model.modules() if type(m) is Qwen3_5GatedDeltaNet
              and m.chunk_gated_delta_rule is original and m.num_v_heads == 16
              and m.head_k_dim == m.head_v_dim == 128]
    if not layers:
        return
    with torch.inference_mode():
        route = _Replay(torch, original)
        try:
            route.decode = _prepare_decode(torch, model, layers)
        except (ImportError, ValueError, RuntimeError, MemoryError, AttributeError, TypeError):
            # Decode is optional even when prefill qualified. Install no
            # decode block unless every block passed both state transitions.
            route.decode = ()
        try:
            route.attention = _prepare_attention(torch, model) if route.decode else ()
        except (ImportError, ValueError, RuntimeError, MemoryError, AttributeError, TypeError):
            route.attention = ()
        if route.attention:
            route.extend()
    for layer in layers:
        layer.chunk_gated_delta_rule = route
    for block in (*route.decode, *route.attention):
        block.layer.forward = block
    return route
