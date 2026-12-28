"""AppContainer acceptance of an installation with no writeable source tree."""
import sys, os, json, threading
from pathlib import Path
base = Path.cwd() / "install-test" / "resources"
binary = base / "python23"
assert sys.flags.isolated and sys.flags.no_site
assert all(Path(p).is_relative_to(binary) for p in sys.path)
print("Bundled isolated CPython", sys.version.split()[0])
sys.path.insert(0, str(base / "engine" / "companion"))
import engine
report = engine.hardware()
print(json.dumps(report, ensure_ascii=False))
assert report["inference"]["backend"] == "cpu"
text = "".join(engine.stream([{"role":"user","content":"只回答数字。八加七等于多少？"}], threading.Event(),max_tokens=14,temperature=0)).strip()
print("Local answer", text[:100])
assert text == "15"
print("PASS offline CPU generation")
