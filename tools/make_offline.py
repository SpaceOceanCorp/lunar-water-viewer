"""Make index.html work when opened straight from disk (file://).

Browsers block fetch() on pages opened as files, so this writes a small script copy (base64) next to
tileset.json and next to every tile. The viewer loads those copies only when the page is a file://
page; over http(s) it reads the normal files. The copies are not kept in the repository; run this
once after downloading or building.

Usage (from the project folder):  python -I tools/make_offline.py
"""
import base64
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def wrap(path: Path) -> None:
    rel = path.relative_to(ROOT).as_posix()
    b64 = base64.b64encode(path.read_bytes()).decode()
    path.with_name(path.name + ".js").write_text(f"window.__soTile({json.dumps(rel)},\"{b64}\");\n")


def main() -> None:
    files = [ROOT / "tileset.json"] + sorted((ROOT / "tiles").rglob("*.glb"))
    for f in files:
        wrap(f)
    print(f"wrote {len(files)} offline copies; now double-click index.html")


if __name__ == "__main__":
    main()
