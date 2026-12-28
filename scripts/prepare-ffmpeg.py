"""Prepare the optional Windows media provider from a verified local wheel."""
from __future__ import annotations

import argparse
from hashlib import sha256
from io import BytesIO
import os
from pathlib import Path
from tempfile import NamedTemporaryFile
from zipfile import BadZipFile, ZipFile

# Offline only. Source, version and redistribution boundary: docs/V4-MEDIA.md.
WHEEL_BYTES = 38_893_844
WHEEL = "c5d528e1daa9c17c71d7a600c31e1a0983ca739a20dd014159b2b7431b0b1ea7"
MEMBER = "imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v9.0.2.exe"
BINARY_BYTES = 105_423_872
BINARY = "3256173f3f8bffd7df12227c68adf68025edb1832273a9530688a7bb1ed8edec"


def local(path: Path) -> Path:
    # Never contact a remote share or accept device paths on Windows.
    if not path.is_absolute() or str(path).startswith(("\\\\", "//")):
        raise ValueError("需要本机绝对路径")
    resolved = path.resolve()
    if str(resolved).startswith(("\\\\", "//")):
        raise ValueError("需要本机目录")
    return resolved


def prepare(wheel: Path, output: Path) -> None:
    wheel, output = local(wheel), local(output)
    if not wheel.is_file() or wheel.stat().st_size != WHEEL_BYTES:
        raise ValueError("离线包长度不符")
    with wheel.open("rb") as source:
        data = source.read(WHEEL_BYTES + 1)
    if len(data) != WHEEL_BYTES or sha256(data).hexdigest() != WHEEL:
        raise ValueError("离线包摘要不符")
    # Read only this member, from the same verified bytes. No extraction of
    # arbitrary names or execution of the wheel's Python package.
    with ZipFile(BytesIO(data)) as archive:
        info = archive.getinfo(MEMBER)
        if info.file_size != BINARY_BYTES:
            raise ValueError("文件长度不符")
        output.mkdir(exist_ok=True, parents=True)
        target = output / "ffmpeg.exe"
        if target.exists() or target.is_symlink():
            raise FileExistsError()
        with archive.open(info, "r") as stream:
            tmp = NamedTemporaryFile(dir=output, suffix=".partial", delete=False)
            pending = Path(tmp.name)
            moved = False
            try:
                h = sha256()
                size = 0
                with tmp as dest:
                    while block := stream.read(1 << 20):
                        h.update(block)
                        size += len(block)
                        dest.write(block)
                if size != BINARY_BYTES or h.hexdigest() != BINARY:
                    raise ValueError("可执行文件摘要不符")
                if os.name == "nt":
                    os.rename(pending, target)
                    moved = True
                else:
                    os.link(pending, target)
            finally:
                if not moved:
                    pending.unlink(missing_ok=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("wheel", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        prepare(args.wheel, args.output)
    except FileExistsError:
        print("目标已存在，未覆盖。请选择新的空目录。")
        return 2
    except (OSError, BadZipFile, KeyError, ValueError):
        print("准备失败。请核对本机路径、包版本、文件摘要和写入权限。")
        return 1
    print(f"FFmpeg 9.0.2  {BINARY}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
