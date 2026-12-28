"""Assemble the pinned, relocatable CPython runtime without executing any wheel.
Use CPython 3.11.9 win-amd64 with -I -S -B. See docs/M23-Python.md.
"""
import base64
import csv
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import sys

HERE = Path(__file__).resolve().parent
MANIFEST = HERE / "python23-lock.json"
LIB = PurePosixPath("Lib/site-packages")
DOCS = {"defusedxml", "python_docx", "et_xmlfile", "lxml", "openpyxl",
        "pillow", "pymupdf", "python_pptx", "xlsxwriter"}
ROOTS = {
    "charset_normalizer": {"charset_normalizer", "81d243bd2c585b0f4821__mypyc.cp311-win_amd64.pyd"},
    "markdown_it_py": {"markdown_it"},
    "numpy": {"numpy", "numpy.libs"},
    "pyyaml": {"_yaml", "yaml"},
    "setuptools": {"_distutils_hack", "pkg_resources", "setuptools"},
    "torch": {"functorch", "torch", "torchgen"},
    "typing_extensions": {"typing_extensions.py"},
    "pillow": {"PIL"},
    "pymupdf": {"pymupdf", "fitz"},
    "python_docx": {"docx"},
    "python_pptx": {"pptx"},
}
STDLIB = set("""
asyncio collections concurrent ctypes curses dbm distutils email encodings html http importlib
json lib2to3 logging msilib multiprocessing pydoc_data re sqlite3 tomllib unittest urllib
wsgiref xml xmlrpc zoneinfo
""".split())
DLLS = """
_asyncio.pyd _bz2.pyd _ctypes.pyd _decimal.pyd _elementtree.pyd _hashlib.pyd _lzma.pyd
_msi.pyd _multiprocessing.pyd _overlapped.pyd _queue.pyd _socket.pyd _sqlite3.pyd _ssl.pyd
_uuid.pyd _zoneinfo.pyd libcrypto-3.dll libffi-8.dll libssl-3.dll pyexpat.pyd select.pyd
sqlite3.dll unicodedata.pyd winsound.pyd
""".split()
RUNTIME = """
concrt140.dll msvcp140.dll msvcp140_1.dll msvcp140_2.dll msvcp140_atomic_wait.dll
msvcp140_codecvt_ids.dll vcruntime140.dll vcruntime140_1.dll vcruntime140_threads.dll
""".split()
# No "import site", current directory, user site, registry, PYTHONPATH or *.pth processing.
ISOLATED = b".\r\nDLLs\r\nLib\r\nLib/site-packages\r\n"


def require(value, reason):
    if not value:
        raise ValueError(reason)


def local(raw, directory=True):
    p = Path(raw)
    require(re.fullmatch("[a-zA-Z]:", p.drive) and p.is_absolute()
            and p.resolve(strict=True) == p, "Use a local, physical path")
    info = p.stat(follow_symlinks=False)
    require(not (info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT),
            "Links and reparse points are not accepted")
    require(stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode),
            "Unexpected file type")
    return p


def pinned():
    for row in (HERE / "requirements-python23.txt").read_text("ascii").splitlines():
        if row and not row.startswith("#"):
            require(re.fullmatch(r"[a-z0-9_]+==[0-9a-z.+]+", row), "Bad dependency pin")
            yield row.split("==")


def interpreter():
    base = local(sys.base_prefix)
    for name in ("python.exe", "python311.dll", "python3.dll", "LICENSE.txt"):
        yield PurePosixPath(name), base / name, None
    for name in DLLS:
        yield PurePosixPath("DLLs", name), base / "DLLs" / name, None
    lib = base / "Lib"
    for p in lib.glob("*.py"):
        if p.stem in sys.stdlib_module_names:
            yield PurePosixPath("Lib", p.name), p, None
    for sub in STDLIB:
        for folder, dirs, files in os.walk(local(lib / sub)):
            dirs[:] = [d for d in dirs if d not in {"__pycache__", "test", "tests"}]
            for d in dirs:
                local(Path(folder) / d)
            for name in files:
                if name.endswith(".py") or name in {"Grammar.txt", "PatternGrammar.txt"}:
                    p = Path(folder) / name
                    yield PurePosixPath(p.relative_to(base).as_posix()), p, None


def records(name, version, site):
    dist = f"{name}-{version}.dist-info"
    if not (site / dist).is_dir() and name in DOCS:
        site = local(Path(sys.base_prefix) / "Lib/site-packages")
    control = local(site / dist / "RECORD", False)
    allowed = ROOTS.get(name, {name}) | {dist}
    with control.open("r", encoding="utf-8", newline="") as rec:
        for raw, digest, length in csv.reader(rec):
            p = PurePosixPath(raw)
            if not p.parts or p.parts[0] not in allowed:
                continue
            require(raw == p.as_posix() and "\\" not in raw and ":" not in raw and ".." not in p.parts
                    and all(not s.endswith((" ", ".")) for s in p.parts), f"Unsafe RECORD in {name}")
            if any(s.lower() in {"__pycache__", ".git", "tests", "test", ".cache"} for s in p.parts):
                continue
            if p.name in {"RECORD", "INSTALLER", "REQUESTED", "direct_url.json"}:
                continue
            if p.suffix.lower() in {".pyc", ".pyo", ".pth", ".pdb", ".exe", ".bat", ".cmd",
                                    ".ps1", ".lib", ".h", ".hpp", ".pfx", ".key"}:
                continue
            if p.parts[0] == dist and not (
                p.name in {"METADATA", "WHEEL", "entry_points.txt", "top_level.txt"}
                or re.search(r"license|copying|notice|authors|copyright", raw, re.I)
            ):
                continue
            require(digest.startswith("sha256=") and length.isdigit(),
                    f"Missing SHA-256 in {name} RECORD for {p.name}")
            yield LIB / p, site / p, (digest[7:], int(length))


def groups(site, crt):
    yield "cpython", "3.11.9", interpreter()
    yield "vc143-crt", "14.44.35112", ((PurePosixPath(n), crt / n, None) for n in RUNTIME)
    for name, version in pinned():
        yield name, version, records(name, version, site)


def transfer(source, dest=None):
    h = hashlib.sha256()
    size = 0
    with local(source, False).open("rb") as f:
        if dest:
            dest.parent.mkdir(parents=True, exist_ok=True)
            target = dest.open("xb")
        else:
            target = None
        try:
            while part := f.read(1024 * 1024):
                h.update(part)
                size += len(part)
                if target:
                    target.write(part)
        finally:
            if target:
                target.close()
    return h.digest(), size


def evaluate(site, crt, out=None):
    """Only the fixed subtrees, never entire venv directories or user profiles."""
    files = {}
    summary = {}
    seen = set()
    for name, version, items in groups(site, crt):
        part = {}
        for relative, source, check in items:
            key = relative.as_posix()
            require(key.casefold() not in seen, f"Duplicate file in {name}")
            seen.add(key.casefold())
            # Activate only after all the content pins and wheel records match.
            target = (out / ("python.pending" if key == "python.exe" else key)) if out else None
            digest, size = transfer(source, target)
            if check:
                encoded = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
                require(check == (encoded, size), f"Changed wheel file in {name}: {relative.name}")
            part[key] = digest.hex()
        require(part, f"No files for {name}")
        blob = json.dumps(part, sort_keys=True, separators=(",", ":")).encode("ascii")
        summary[name] = {"version": version, "files": len(part), "sha256": hashlib.sha256(blob).hexdigest()}
        files.update(part)
    return summary, files


def build(out, site, crt):
    require(sys.version_info[:3] == (3, 11, 9) and sys.maxsize > 2**32 and sys.platform == "win32",
            "Requires Windows x64 CPython 3.11.9")
    require(sys.flags.isolated and sys.flags.no_site and sys.flags.dont_write_bytecode, "Run with -I -S -B")
    lock = json.loads(MANIFEST.read_text("utf-8"))
    out = Path(out)
    local(out.parent)
    require(not out.exists() and not out.is_symlink(), "Use a new output directory")
    out.mkdir()
    summary, files = evaluate(local(site), local(crt), out)
    if lock != summary:
        diff = [k for k in set(lock) | set(summary) if lock.get(k) != summary.get(k)]
        raise ValueError("Pinned content differs for " + ", ".join(sorted(diff)))
    (out / "python311._pth").write_bytes(ISOLATED)
    files["python311._pth"] = hashlib.sha256(ISOLATED).hexdigest()
    # Stable across autocrlf settings in Windows source checkouts.
    encoded = MANIFEST.read_text("utf-8").encode("utf-8")
    (out / "python23-lock.json").write_bytes(encoded)
    files["python23-lock.json"] = hashlib.sha256(encoded).hexdigest()
    notices = (HERE / "python23-notices.txt").read_text("utf-8").encode("utf-8")
    (out / "THIRD-PARTY.txt").write_bytes(notices)
    files["THIRD-PARTY.txt"] = hashlib.sha256(notices).hexdigest()
    (out / "python23-files.json").write_text(json.dumps(files, sort_keys=True, indent=2) + "\n",
                                             encoding="ascii", newline="\n")
    (out / "python.pending").rename(out / "python.exe")
    print(f"CPython 3.11.9, {len(summary)-2} pinned wheels, {len(files)} verified files")


if __name__ == "__main__":
    build(*sys.argv[1:])
