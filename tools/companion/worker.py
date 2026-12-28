"""Private UTF-8 JSON Lines channel to Electron. Never listens on a network port."""

import json
import math
import os
from pathlib import Path
from queue import Queue
import sys
from threading import Event, Lock, Thread

sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine


def input_lines():
    # A blocking CRT stdin read holds a file-descriptor lock on Windows. Loading
    # NumPy/Torch in another thread may wait for that same lock indefinitely.
    if os.name != "nt" or sys.stdin.isatty():
        yield from sys.stdin.buffer
        return
    import ctypes
    from ctypes import wintypes
    import msvcrt
    from time import monotonic, sleep

    peek = ctypes.WinDLL("kernel32", use_last_error=True).PeekNamedPipe
    peek.argtypes = (wintypes.HANDLE, wintypes.LPVOID, wintypes.DWORD,
                     wintypes.LPVOID, ctypes.POINTER(wintypes.DWORD), wintypes.LPVOID)
    peek.restype = wintypes.BOOL
    handle = msvcrt.get_osfhandle(sys.stdin.fileno())
    n = wintypes.DWORD()
    pending = b""
    last_read = monotonic()
    while peek(handle, None, 0, None, ctypes.byref(n), None):
        if not n.value:
            # Neither a CRT read nor a blocking Win32 ReadFile is safe while
            # libraries are loading on the other thread. During active turns
            # poll promptly for a follow-up or cancellation, then back off.
            idle = monotonic() - last_read
            sleep(.002 if idle < 4 else .008 if idle < 30 else .025)
            continue
        last_read = monotonic()
        lines = (pending + os.read(sys.stdin.fileno(), min(n.value, 65536))).split(b"\n")
        pending = lines.pop()
        yield from lines
        if len(pending) > 1024 * 1024:
            return
    if pending:
        yield pending


def validate(request):
    messages = request.get("messages")
    if not isinstance(messages, list) or not 1 <= len(messages) <= 128:
        raise ValueError("消息列表不能为空或超过 128 条。")
    for m in messages:
        if (not isinstance(m, dict) or m.get("role") not in ("user", "assistant", "system")
                or not isinstance(m.get("content"), str)):
            raise ValueError("仅支持纯文本消息。")
    if messages[-1]["role"] != "user" or not messages[-1]["content"].strip():
        raise ValueError("请以非空的用户问题结束消息列表。")
    temperature = request.get("temperature", 0.32)
    limit = request.get("maxTokens", 450)
    if (type(temperature) not in (float, int) or not 0 <= temperature <= 1.5
            or not math.isfinite(temperature) or type(limit) is not int or not 1 <= limit <= 1536):
        raise ValueError("生成长度需为 1–1536，温度需为 0–1.5。")
    return messages, limit, temperature


_prepared_graph = None


def acceleration(compiled):
    """Only disclose which local paths ran, never layer values or prompts."""
    def used(name):
        blocks = getattr(compiled, name, ())
        return bool(blocks and all(block.used for block in blocks))
    return dict(prefill=bool(compiled and compiled.used),
                decode=used("decode"), attention=used("attention"))


def prepare_base():
    """Initialize lazy GPU kernels without sending a prompt from a user."""
    global _prepared_graph
    device = engine.load(use_adapter=False)
    if device != "CPU":
        _prepared_graph = engine.prepare_prefill()
        # Exercise both prefill and one decode step. Never publish probe text,
        # feed it into the user history or turn it into evaluation evidence.
        for _ in engine.stream([{"role": "user", "content": "准备"}], Event(),
                               max_tokens=2, temperature=0):
            pass
    return device


def accelerate_base():
    """Qualify the same kernels on a foreground load without a probe turn."""
    if not os.environ.get("DONGBEAN_ADAPTER") and engine.load() != "CPU":
        return engine.prepare_prefill()


def main():
    # Prevent ordinary print() calls from dependencies from corrupting the protocol.
    channel = sys.stdout.buffer
    sys.stdout = sys.stderr
    lock = Lock()
    waiting = Queue(maxsize=1)
    stopping = Event()
    active = {}

    def send(key, kind, **fields):
        line = json.dumps(dict(id=key, type=kind, **fields), ensure_ascii=False)
        channel.write((line + "\n").encode("utf-8", "replace"))
        channel.flush()

    def generate():
        # Normal first questions also keep a worker for later turns. The
        # on-demand path runs only after validating a real request. It never
        # starts an idle process, submits a dummy prompt or replaces an adapter.
        accelerate = os.environ.pop("DONGBEAN_ACCELERATE_BASE", None) == "1"
        compiled = None
        while not stopping.is_set():
            item = waiting.get()
            if item is None:
                return
            key, cancel, params = item
            if cancel.is_set():
                continue
            try:
                messages, limit, temp = params
                if accelerate:
                    accelerate = False
                    compiled = accelerate_base()
                for piece in engine.stream(messages, cancel, max_tokens=limit, temperature=temp):
                    with lock:
                        if not cancel.is_set():
                            send(key, "chunk", text=piece)
                if cancel.is_set():
                    continue
                result = dict(kind="done", device=engine.load(), model=engine.model_name())
                if compiled is not None:
                    result.update(acceleration(compiled))
            except Exception as exc:
                if isinstance(exc, FileNotFoundError):
                    detail = "找不到本机模型文件，请检查模型目录。"
                elif isinstance(exc, ValueError):
                    detail = "本机模型参数无效，请检查模型设置和输入。"
                elif isinstance(exc, ImportError):
                    detail = "请检查 Python 环境中的 torch、transformers 和 safetensors。"
                else:
                    detail = f"本机模型运行失败（{type(exc).__name__}），请检查可用内存与模型文件。"
                result = dict(kind="error", error=detail)
            with lock:
                if not cancel.is_set():
                    active.pop(key, None)
                    send(key, **result)

    # Explicitly approved cold start for a short planning request. Load the
    # base only. No question or user context is needed to prepare the worker.
    if os.environ.pop("DONGBEAN_PREPARE_BASE", None) == "1":
        device = prepare_base()
        send(None, "prepared", device=device, model=engine.model_name(), **acceleration(_prepared_graph))

    consumer = Thread(target=generate, name="local-model")
    consumer.start()
    try:
        for raw in input_lines():
            key = None
            try:
                if len(raw) > 1024 * 1024:
                    raise ValueError("请求超过 1 MiB。")
                request = json.loads(raw.decode("utf-8"))
                if not isinstance(request, dict):
                    raise ValueError("请求格式不正确。")
                kind = request.get("type")
                if kind == "shutdown":
                    break
                key = request.get("id")
                if type(key) not in (str, int) or not 0 < len(str(key)) <= 128:
                    key = None
                    raise ValueError("请求编号不正确。")
                with lock:
                    if kind == "cancel":
                        current = active.pop(key, None)
                        if current is not None:
                            current.set()
                            send(key, "error", error="已停止生成", cancelled=True)
                    elif kind != "ask":
                        raise ValueError("不支持的请求。")
                    elif active or waiting.full():
                        send(key, "error", error="本机模型正忙，请稍后重试。")
                    else:
                        params = validate(request)
                        active[key] = Event()
                        waiting.put_nowait((key, active[key], params))
            except (ValueError, TypeError, RecursionError) as exc:
                with lock:
                    send(key, "error", error=str(exc)[:180])
    finally:
        with lock:
            for event in active.values():
                event.set()
            stopping.set()
            if not waiting.full():
                waiting.put_nowait(None)
        consumer.join()


if __name__ == "__main__":
    main()
