"""Extract text locally from one user-selected document, without running active content."""

from codecs import BOM_UTF16_BE, BOM_UTF16_LE
from contextlib import redirect_stdout
import json
import os
from pathlib import Path
import sys
from zipfile import BadZipFile, ZipFile


LIMIT = 80_000
MEDIA = {".wav": "wav", ".m4a": "mov", ".mp4": "mov",
         ".mkv": "matroska", ".webm": "matroska", ".mp3": "mp3"}
MAX_SECONDS = 20 * 60
HERE = Path(__file__).resolve().parent
TEXT = {
    ".txt", ".md", ".markdown", ".csv", ".tsv", ".json", ".jsonl", ".log",
    ".srt", ".vtt", ".xml", ".yaml", ".yml", ".py", ".js", ".ts", ".css",
    ".cpp", ".c", ".h", ".java", ".rs", ".tex", ".html",
}


class ReadError(Exception):
    pass


def audio(path):
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
    os.environ["TOKENIZERS_PARALLELISM"] = "false"
    runtime = HERE / "audio-runtime"
    if not runtime.is_dir() and HERE.parent.name == "tools":
        runtime = HERE.parents[2] / "audio-runtime"  # unpackaged test setup
    if runtime.is_dir():
        sys.path.insert(0, str(runtime))
    try:
        import av
        import numpy as np
        from faster_whisper import WhisperModel
    except ImportError as exc:
        raise ReadError("缺少本地语音组件，请导入 SRT 或 TXT 字幕。") from exc
    cache = Path.home() / ".cache/huggingface/hub/models--Systran--faster-whisper-base/snapshots"
    models = [HERE / "whisper-base", *sorted(cache.glob("*"))]
    folder = next((p for p in models if all((p / f).is_file()
                   for f in ("model.bin", "tokenizer.json", "config.json", "vocabulary.txt"))
                   and (p / "model.bin").stat().st_size == 145217532), None)
    if not folder:
        raise ReadError("没有完整的离线 Whisper-base 模型。")

    # Decode the first track only and disallow the demuxer from opening URLs
    # or external files embedded in untrusted media. No temp WAV is written.
    rate = 16_000
    samples = np.empty(rate * MAX_SECONDS, dtype=np.float32)
    used = 0
    with path.open("rb") as stream, av.open(
        stream, format=MEDIA[path.suffix.lower()], options={"protocol_whitelist": "none"}
    ) as source:
        if not source.streams.audio:
            raise ReadError("媒体没有音轨。")
        resampler = av.AudioResampler(format="fltp", layout="mono", rate=rate)
        for frame in source.decode(audio=0):
            for mono in resampler.resample(frame):
                values = mono.to_ndarray().ravel()
                n = min(len(values), samples.size - used)
                samples[used:used + n] = values[:n]
                used += n
            if used == samples.size:
                break
    if not used:
        raise ReadError("没有可解码的声音。")

    recognizer = WhisperModel(str(folder), device="cpu", compute_type="int8", cpu_threads=4,
                              local_files_only=True)
    segments, _ = recognizer.transcribe(samples[:used], beam_size=3, vad_filter=True,
                                       condition_on_previous_text=False)
    count = 0
    for segment in segments:
        phrase = segment.text.strip()
        if phrase:
            count += 1
            m, s = divmod(int(segment.start), 60)
            yield f"[{m:02}:{s:02}] {phrase}"
    if not count:
        raise ReadError("音轨中没有识别出人声，请改用字幕。")
    if used == samples.size:
        yield "〔只转录了前 20 分钟的音轨〕"


def pdf(path):
    import pymupdf

    pymupdf.TOOLS.mupdf_display_errors(False)
    pymupdf.TOOLS.mupdf_display_warnings(False)
    with pymupdf.open(path) as doc:
        if not doc.is_pdf:
            raise ReadError("请选择有效的 PDF 文件。")
        if doc.needs_pass:
            raise ReadError("此 PDF 已加密，请选择未加密的副本。")
        for i in range(min(doc.page_count, 1000)):
            text = doc[i].get_text("text", sort=True).strip()
            if text:
                yield f"〔第 {i + 1} 页〕\n{text}"
        if doc.page_count > 1000:
            yield "〔已到 1000 页读取上限〕"


def office(path, suffix):
    # Disallow external relationships, macros and XML with entities by only reading
    # the intended document text. Excel formulas are never evaluated.
    from defusedxml import ElementTree

    with ZipFile(path) as archive:
        if (len(archive.filelist) > 10_000 or
                sum(f.file_size for f in archive.filelist) > 128 * 1024**2):
            raise ReadError("文件解压后过大，请仅导入所需章节。")
        if suffix == ".docx":
            content = ElementTree.fromstring(archive.read("word/document.xml"))
            for para in content.findall(".//{*}p"):
                text = "".join(t.text or "" for t in para.findall(".//{*}t"))
                if text.strip():
                    yield text
            return
        if suffix == ".pptx":
            import posixpath
            from xml.etree.ElementTree import ParseError

            try:
                deck = ElementTree.fromstring(archive.read("ppt/presentation.xml"))
                rels = ElementTree.fromstring(archive.read("ppt/_rels/presentation.xml.rels"))
                slides = {rel.get("Id"): rel.get("Target") for rel in rels
                          if rel.get("Type", "").endswith("/slide") and rel.get("TargetMode") != "External"}
                for i, node in enumerate(deck.findall("./{*}sldIdLst/{*}sldId"), start=1):
                    key = next((v for k, v in node.attrib.items() if k.endswith("}id")), None)
                    target = slides.get(key)
                    if not target:
                        continue
                    name = posixpath.normpath(posixpath.join("ppt", target)).lstrip("/")
                    if not name.startswith("ppt/slides/") or not name.endswith(".xml"):
                        continue
                    slide = ElementTree.fromstring(archive.read(name))
                    if slide.get("show") == "0":
                        continue
                    pieces = ["".join(t.text or "" for t in p.findall(".//{*}t"))
                              for p in slide.findall(".//{*}p")]
                    if any(pieces):
                        yield f"〔第 {i} 张〕\n" + "\n".join(pieces)
            except (KeyError, ParseError) as exc:
                raise ReadError("演示文稿结构不完整。") from exc
            return

    from openpyxl import load_workbook
    book = load_workbook(path, read_only=True, data_only=True, keep_links=False)
    try:
        for sheet in book.worksheets[:100]:
            if sheet.sheet_state != "visible":
                continue
            first = True
            for row in sheet.iter_rows(max_row=min(sheet.max_row or 10_000, 10_000),
                                       max_col=min(sheet.max_column or 128, 128),
                                       values_only=True):
                line = "\t".join("" if x is None else str(x) for x in row).rstrip()
                if line:
                    if first:
                        yield f"〔工作表 {sheet.title}〕"
                        first = False
                    yield line
    finally:
        book.close()


def plain(path):
    raw = path.read_bytes()
    if raw.startswith((BOM_UTF16_LE, BOM_UTF16_BE)):
        text = raw.decode("utf-16")
    else:
        try:
            text = raw.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = raw.decode("gb18030")
    if "\x00" in text:
        raise ReadError("无法作为纯文本读取，请检查文件格式。")
    yield text


def extract(filename):
    path = Path(filename)
    if not path.is_absolute() or str(path).startswith(("//", "\\\\")):
        raise ReadError("请选择本机绝对路径。")
    suffix = path.suffix.lower()
    if suffix in MEDIA:
        pages = audio(path)
    elif suffix == ".pdf":
        pages = pdf(path)
    elif suffix in (".docx", ".pptx", ".xlsx"):
        pages = office(path, suffix)
    elif suffix in TEXT:
        pages = plain(path)
    else:
        raise ReadError("支持 PDF、DOCX、PPTX、XLSX、纯文本及常用影音格式。")
    if not path.is_file():
        raise ReadError("未找到文件。")
    limit_mb = 4096 if suffix in MEDIA else 16 if suffix in TEXT else 100
    if path.stat().st_size > limit_mb * 1024**2:
        raise ReadError(f"文件过大，请先拆分。该格式上限 {limit_mb} MiB。")
    result = []
    remaining = LIMIT
    try:
        for block in pages:
            remaining -= int(bool(result))
            if len(block) > remaining:
                marker = "\n〔只显示前 8 万字以内的内容〕"
                return "\n".join(result + [block[:max(0, remaining)]])[:LIMIT-len(marker)] + marker
            result.append(block)
            remaining -= len(block)
    finally:
        pages.close()
    full = "\n".join(result).strip()
    if not full:
        raise ReadError("没有可提取的文字。扫描版 PDF 需先识别文字。")
    return full


def main():
    # Emit only a JSON object on stdout, even if a library reports warnings.
    try:
        if len(sys.argv) != 2:
            raise ReadError("请选择一个文件。")
        with redirect_stdout(sys.stderr):
            text = extract(sys.argv[1])
            response = {"text": text}
            if text.endswith(("〔只转录了前 20 分钟的音轨〕", "〔只显示前 8 万字以内的内容〕",
                              "〔已到 1000 页读取上限〕")):
                response["truncated"] = True
    except ReadError as exc:
        response = {"error": str(exc)}
    except ImportError:
        response = {"error": "本机文档解析组件不完整，请检查系统 Python 的 PyMuPDF、defusedxml 和 openpyxl。"}
    except UnicodeError:
        response = {"error": "无法识别文本编码，请转换为 UTF-8。"}
    except (BadZipFile, KeyError):
        response = {"error": "Office 文档加密、损坏或缺少正文。"}
    except Exception:
        response = {"error": "本机读取失败，请检查文件格式、使用权限或改用文本副本。"}
    sys.stdout.buffer.write(json.dumps(response, ensure_ascii=False).encode("utf-8", "replace") + b"\n")


if __name__ == "__main__":
    main()
