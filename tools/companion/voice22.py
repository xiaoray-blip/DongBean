"""Single-use 16 kHz microphone capture on Windows. No audio files, web APIs or sockets."""

import ctypes as ct
from ctypes import wintypes as wt
import json
import os
from pathlib import Path
import sys
from time import monotonic, sleep


RATE = 16000
SECONDS = 8
HERE = Path(__file__).resolve().parent


class Format(ct.Structure):
    _pack_ = 1
    _fields_ = [("format", wt.WORD), ("channels", wt.WORD), ("rate", wt.DWORD),
                ("bytes_per_second", wt.DWORD), ("frame", wt.WORD),
                ("bits", wt.WORD), ("extra", wt.WORD)]


class WaveHeader(ct.Structure):
    _fields_ = [("data", ct.c_void_p), ("size", wt.DWORD), ("used", wt.DWORD),
                ("user", ct.c_size_t), ("flags", wt.DWORD), ("loops", wt.DWORD),
                ("next", ct.c_void_p), ("reserved", ct.c_size_t)]


class VoiceError(Exception):
    pass


def report(**data):
    print(json.dumps(data, ensure_ascii=True), flush=True)


def bind(library, name, *args):
    func = getattr(library, name)
    func.argtypes = list(args)
    func.restype = wt.UINT
    return func


def capture():
    if os.name != "nt":
        raise VoiceError("当前仅支持 Windows 本机语音输入。")
    import msvcrt
    # Load only system DLLs. One fixed-size PCM buffer puts a hard cap on audio length.
    mm = ct.WinDLL("winmm.dll", winmode=0x800)
    kernel = ct.WinDLL("kernel32.dll", winmode=0x800)
    peek = bind(kernel, "PeekNamedPipe", wt.HANDLE, ct.c_void_p, wt.DWORD,
                ct.c_void_p, ct.POINTER(wt.DWORD), ct.c_void_p)
    control = msvcrt.get_osfhandle(sys.stdin.fileno())
    pending = wt.DWORD()
    stream = wt.HANDLE()
    hdr_ptr = ct.POINTER(WaveHeader)
    new = bind(mm, "waveInOpen", ct.POINTER(wt.HANDLE), wt.UINT,
               ct.POINTER(Format), ct.c_size_t, ct.c_size_t, wt.DWORD)
    prep = bind(mm, "waveInPrepareHeader", wt.HANDLE, hdr_ptr, wt.UINT)
    queue = bind(mm, "waveInAddBuffer", wt.HANDLE, hdr_ptr, wt.UINT)
    release = bind(mm, "waveInUnprepareHeader", wt.HANDLE, hdr_ptr, wt.UINT)
    start = bind(mm, "waveInStart", wt.HANDLE)
    reset = bind(mm, "waveInReset", wt.HANDLE)
    close = bind(mm, "waveInClose", wt.HANDLE)
    fmt = Format(1, 1, RATE, RATE * 2, 2, 16, 0)
    data = ct.create_string_buffer(SECONDS * RATE * 2)
    header = WaveHeader(ct.addressof(data), ct.sizeof(data))
    if new(ct.byref(stream), 0xFFFFFFFF, ct.byref(fmt), 0, 0, 0):
        raise VoiceError("无法使用默认麦克风，请检查设备和 Windows 麦克风权限。")
    prepared = False
    try:
        if prep(stream, ct.byref(header), ct.sizeof(header)):
            raise VoiceError("无法准备录音缓冲区。")
        prepared = True
        if queue(stream, ct.byref(header), ct.sizeof(header)) or start(stream):
            raise VoiceError("设备未能开始录音。")
        until = monotonic() + SECONDS
        report(state="recording")
        while not (header.flags & 1) and monotonic() < until:
            if not peek(control, None, 0, None, ct.byref(pending), None):
                raise VoiceError("确认窗口已关闭。")
            if pending.value:
                break
            sleep(.025)
    finally:
        reset(stream)
        if prepared:
            release(stream, ct.byref(header), ct.sizeof(header))
        close(stream)
    report(state="transcribing")
    if header.used < RATE // 2:
        raise VoiceError("录音太短，请准备好后再说一次。")
    return data.raw[:min(header.used, len(data)) // 2 * 2]


def model_dir():
    candidates = [HERE / "whisper-base"]
    if HERE.parent.name == "tools":
        cache = Path.home() / ".cache/huggingface/hub/models--Systran--faster-whisper-base/snapshots"
        candidates.extend(sorted(cache.glob("*")))
    for folder in candidates:
        if all((folder / f).is_file() for f in ("model.bin", "config.json", "tokenizer.json", "vocabulary.txt")):
            return folder
    raise VoiceError("缺少本地语音识别模型。")


def transcribe(pcm, folder):
    os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                      DO_NOT_TRACK="1", TOKENIZERS_PARALLELISM="false")
    runtime = HERE / "audio-runtime"
    if not runtime.is_dir() and HERE.parent.name == "tools":
        runtime = HERE.parents[2] / "audio-runtime"
    if runtime.is_dir():
        sys.path.insert(0, str(runtime))
    import numpy as np
    from faster_whisper import WhisperModel
    samples = np.frombuffer(pcm[:RATE * SECONDS * 2], dtype="<i2").astype(np.float32) / 32768
    model = WhisperModel(str(folder), device="cpu", compute_type="int8",
                         cpu_threads=4, local_files_only=True)
    segments, _ = model.transcribe(
        samples, language="zh", beam_size=5, vad_filter=True,
        initial_prompt="以下内容是中文语音输入。请按原话转写。",
        condition_on_previous_text=False
    )
    text = "".join(s.text for s in segments).strip()
    if not text:
        raise VoiceError("没有听清，请靠近麦克风再试。")
    return text[:600]


def main():
    # The trusted Electron process sends this byte only after the native consent prompt.
    if sys.stdin.isatty() or os.read(sys.stdin.fileno(), 1) != b"1":
        report(error="未获得本次语音授权。")
        return
    try:
        folder = model_dir()
        pcm = capture()
        report(text=transcribe(pcm, folder))
    except VoiceError as e:
        report(error=str(e))
    except ImportError:
        report(error="本机语音组件不完整，请使用键盘输入。")
    except Exception:
        report(error="本机语音输入失败，请检查设备和离线模型。")


if __name__ == "__main__":
    main()
