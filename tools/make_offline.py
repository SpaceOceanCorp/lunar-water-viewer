"""Make index.html work when opened straight from disk (file://).

Browsers block fetch() on pages opened as files, so this writes a small script copy (base64) next to
every tile, next to heights.png and next to tileset.json. The viewer loads those copies only when the
page is a file:// page; over http(s) it reads the normal files. The copies are not kept in the
repository; run this once after downloading or building. A copy that is already up to date is left
alone, and the copy of tileset.json is written last.

Usage (from the project folder):  python -I tools/make_offline.py
"""
import base64
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def wrap(path: Path) -> bool:
    """Write path's script copy. False when the copy on disk already matches."""
    rel = path.relative_to(ROOT).as_posix()
    b64 = base64.b64encode(path.read_bytes()).decode()
    text = f"window.__soTile({json.dumps(rel)},\"{b64}\");\n"
    out = path.with_name(path.name + ".js")
    if out.exists() and out.read_text() == text:
        return False
    out.write_text(text)
    return True


def main() -> None:
    files = sorted((ROOT / "tiles").rglob("*.glb"))
    if (ROOT / "heights.png").exists():
        files.append(ROOT / "heights.png")
    files.append(ROOT / "tileset.json")
    written = sum(wrap(f) for f in files)
    print(f"{len(files)} offline copies ({written} written, {len(files) - written} already up to date); "
          "now double-click index.html")


if __name__ == "__main__":
    main()
