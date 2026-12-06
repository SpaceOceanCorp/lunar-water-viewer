"""Download the part of the LROC WAC south polar mosaic (100 m/px) that covers the map square.

Source: LRO LROC Wide Angle Camera global morphology mosaic, polar stereographic, south
(WAC_GLOBAL_P900S0000_100M, product version v1.3), NASA/GSFC/Arizona State University, via the
NASA Planetary Data System. The full file is 1.39 GB (18,622 x 18,622 float32 pixels, 90S to 60S);
only the rows around the +/-304 km map square are fetched (one HTTP range request, about 450 MB),
then the matching columns are kept.

Output (data-cache/):
  wac_south_100m_crop.npy          float32 reflectance, rows north to south as in the source
  wac_south_100m_crop.source.json  URL, label values, byte range and SHA-256 of the bytes fetched

Usage (from the project folder):  python -I tools/fetch_wac.py
"""
import hashlib
import json
import re
import urllib.request
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data-cache"
URL = ("https://pds.lroc.im-ldi.com/data/LRO-L-LROC-5-RDR-V1.0/LROLRC_2001/DATA/BDR/WAC_GLOBAL/"
       "WAC_GLOBAL_P900S0000_100M.IMG")
B = 304000.0      # half-width of the map square (m), as in build_tiles.py
MARGIN = 4        # extra pixels on every side
UA = {"User-Agent": "so-lunar-water-viewer tools/fetch_wac.py"}


def get(start, end):
    req = urllib.request.Request(URL, headers={**UA, "Range": f"bytes={start}-{end}"})
    with urllib.request.urlopen(req, timeout=120) as r:
        if r.status != 206:
            raise SystemExit(f"server did not honour the range request (HTTP {r.status})")
        chunks, h = [], hashlib.sha256()
        while True:
            c = r.read(1 << 22)
            if not c:
                break
            chunks.append(c); h.update(c)
            print(f"\r  {sum(map(len, chunks)) / 1e6:,.0f} MB", end="", flush=True)
        print()
        return b"".join(chunks), h.hexdigest()


def main():
    CACHE.mkdir(exist_ok=True)
    head, _ = get(0, 65535)
    text = head.decode("latin-1")
    end = re.search(r"\r?\nEND\r?\n", text)
    label = text[:end.end()]

    def val(key):
        m = re.search(r"^\s*" + re.escape(key) + r"\s*=\s*([^\r\n<]+)", label, re.M)
        return m.group(1).strip().strip('"')

    rec = int(val("RECORD_BYTES")); lines = int(val("LINES")); samples = int(val("LINE_SAMPLES"))
    first = int(val("^IMAGE")) - 1          # records before the image
    scale = float(val("MAP_SCALE")); off_l = float(val("LINE_PROJECTION_OFFSET"))
    off_s = float(val("SAMPLE_PROJECTION_OFFSET"))
    assert val("SAMPLE_TYPE") == "PC_REAL" and val("SAMPLE_BITS") == "32" and rec == samples * 4
    assert val("MAP_PROJECTION_TYPE") == "POLAR STEREOGRAPHIC" and float(val("CENTER_LATITUDE")) == -90.0
    assert float(val("CENTER_LONGITUDE")) == 0.0 and val("A_AXIS_RADIUS").startswith("1737.4")

    r0 = int(np.floor(off_l - B / scale)) - MARGIN; r1 = int(np.ceil(off_l + B / scale)) + MARGIN
    c0 = int(np.floor(off_s - B / scale)) - MARGIN; c1 = int(np.ceil(off_s + B / scale)) + MARGIN
    assert 0 <= r0 < r1 < lines and 0 <= c0 < c1 < samples
    start = (first + r0) * rec; stop = (first + r1 + 1) * rec - 1
    print(f"fetching rows {r0}..{r1} ({(stop - start + 1) / 1e6:,.0f} MB)")
    body, sha = get(start, stop)
    a = np.frombuffer(body, "<f4").reshape(r1 - r0 + 1, samples)[:, c0:c1 + 1].copy()
    np.save(CACHE / "wac_south_100m_crop.npy", a)
    meta = {"url": URL, "product_id": val("PRODUCT_ID"), "product_version": val("PRODUCT_VERSION_ID"),
            "map_scale_m": scale, "line_projection_offset": off_l, "sample_projection_offset": off_s,
            "rows": [r0, r1], "cols": [c0, c1], "byte_range": [start, stop], "sha256_of_range": sha,
            "shape": list(a.shape)}
    (CACHE / "wac_south_100m_crop.source.json").write_text(json.dumps(meta, indent=2))
    print("saved", a.shape, "range sha256", sha)


if __name__ == "__main__":
    main()
