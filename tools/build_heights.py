"""Build heights.png: the height grid the page uses to work out shadows, horizons and profiles.

Input (data-cache/, fetched by tools/fetch_lola.ps1):
  ldem_80s_80m.img   LOLA elevation, 80 m per pixel, south polar stereographic, 7600 x 7600

Output (project root):
  heights.png   2048 x 2048 cells over the same +/-304 km map square as the tiles (296.875 m per
                cell, half a finest tile cell). Each cell is the area-weighted mean of the LOLA
                pixels it covers, rounded to 1 m. Row 0 is the +y edge (longitude 0 side),
                column 0 the -x edge, the same way up as the LOLA image.

                To keep the file small (2.9 MB instead of 4.9 MB) the PNG does not hold the heights
                themselves but how far each one is from a guess made from its neighbours:
                  guess = left + up - upleft   (left alone on the first row, up alone in the first
                                                column, 0 for the first cell)
                  d = height - guess;  z = 2 d if d >= 0, else -2 d - 1
                The image is 8-bit gray, 2048 wide and 4096 tall: the top half is z mod 256 and the
                bottom half is z div 256. Any browser reads 8-bit gray exactly. src/heights.js and
                tools/lib/png.mjs undo this.

Usage:  python -I tools/build_heights.py
"""
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data-cache"

SRC_SIZE = 7600      # LOLA pixels per side
SRC_M = 80.0         # metres per LOLA pixel
N = 2048             # cells per side in heights.png
DN_TO_M = 0.5        # LOLA height = DN x 0.5 m


def area_mean(a: np.ndarray, n_out: int, axis: int) -> np.ndarray:
    """Mean over n_out equal spans along one axis, counting part-covered pixels by their share."""
    n_in = a.shape[axis]
    c = np.cumsum(a, axis=axis, dtype=np.float64)
    c = np.concatenate([np.zeros_like(np.take(c, [0], axis=axis)), c], axis=axis)   # c[k] = sum of the first k pixels
    edges = np.linspace(0.0, n_in, n_out + 1)
    k = np.minimum(np.floor(edges).astype(np.int64), n_in - 1)
    f = edges - k
    lo = np.take(c, k, axis=axis)
    hi = np.take(c, k + 1, axis=axis)
    shape = [1, 1]
    shape[axis] = n_out + 1
    at = lo + (hi - lo) * f.reshape(shape)           # running sum at each (fractional) edge
    return (np.diff(at, axis=axis) / (n_in / n_out)).astype(np.float32)


def main() -> None:
    path = CACHE / "ldem_80s_80m.img"
    if path.stat().st_size != SRC_SIZE * SRC_SIZE * 2:
        raise SystemExit("ldem_80s_80m.img has the wrong size; run tools/fetch_lola.ps1")
    dem = np.memmap(path, dtype="<i2", mode="r", shape=(SRC_SIZE, SRC_SIZE))
    rows = area_mean(np.asarray(dem, np.float32), N, axis=1)   # 7600 x 2048
    grid = area_mean(rows, N, axis=0) * DN_TO_M                # 2048 x 2048, metres
    h = np.rint(grid).astype(np.int32)
    if h.min() < -32768 or h.max() > 32767:
        raise SystemExit("heights do not fit 16 bits")
    guess = np.zeros_like(h)
    guess[1:, 1:] = h[1:, :-1] + h[:-1, 1:] - h[:-1, :-1]
    guess[0, 1:] = h[0, :-1]
    guess[1:, 0] = h[:-1, 0]
    d = h - guess
    z = np.where(d >= 0, 2 * d, -2 * d - 1)
    if z.max() > 65535:
        raise SystemExit("height steps do not fit 16 bits")
    img = np.concatenate([(z & 255).astype(np.uint8), (z >> 8).astype(np.uint8)], axis=0)
    out = ROOT / "heights.png"
    Image.fromarray(img, "L").save(out, format="PNG", optimize=True, compress_level=9)

    # read it back the way the page does and make sure nothing changed
    back = np.asarray(Image.open(out).convert("L"), np.int64)
    zb = back[:N] + 256 * back[N:]
    db = np.where(zb & 1, -(zb + 1) // 2, zb // 2)
    again = np.zeros((N, N), np.int64)
    again[0] = np.cumsum(db[0])
    for r in range(1, N):
        # row r: h = d + left + up - upleft, so (h - up) is a running sum of d along the row
        again[r] = again[r - 1] + np.cumsum(db[r])
    if not np.array_equal(again, h):
        raise SystemExit("heights.png did not read back the same")

    # compare with the plain LOLA pixel nearest each cell centre (not the same thing as a mean, so
    # steep ground differs; this only guards against a shifted or flipped grid)
    cs = SRC_SIZE / N
    idx = np.clip(np.floor((np.arange(N) + 0.5) * cs).astype(np.int64), 0, SRC_SIZE - 1)
    near = np.asarray(dem[np.ix_(idx, idx)], np.float32) * DN_TO_M
    corr = float(np.corrcoef(near.ravel(), grid.ravel())[0, 1])
    report = {
        "cells": N, "cell_m": 2 * 304000.0 / N, "min_m": int(h.min()), "max_m": int(h.max()),
        "bytes": out.stat().st_size, "sha256": hashlib.sha256(out.read_bytes()).hexdigest(),
        "corr_with_nearest_lola_pixel": corr,
        "median_abs_diff_from_nearest_lola_pixel_m": float(np.median(np.abs(near - grid))),
    }
    if corr < 0.999:
        raise SystemExit(f"height grid does not match LOLA (corr {corr})")
    rp = ROOT / "build-report.json"
    full = json.loads(rp.read_text()) if rp.exists() else {}
    full["heights"] = report
    rp.write_text(json.dumps(full, indent=2) + "\n")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
