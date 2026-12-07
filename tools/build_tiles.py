"""Build the Space Ocean lunar south pole tileset (3D Tiles 1.1).

Inputs (public NASA LRO data, see SOURCES.md), all in data-cache/:
  ldem_80s_80m.img                     LOLA elevation, 80 m/px, polar stereographic
  lpsr_75s_120m_201608.img             LOLA permanent shadow map, 120 m/px
  avgvisib_75s_120m_201608.img         LOLA average sun visibility, 120 m/px
  avgvisib_75s_120m_201608_earth.img   LOLA average Earth visibility, 120 m/px
  diviner_prp_south.npz                Diviner polar resource product (tools/fetch_diviner.py)
  wac_south_100m_crop.npy              LROC WAC south polar mosaic, 100 m/px (tools/fetch_wac.py)
  nac_avg_8m.npy, nac_avg_4m.npy       LROC NAC south pole average mosaic, 8 m/px to 84 S and 4 m/px to
                                       88.5 S (tools/fetch_nac.py); optional, the WAC picture alone without them
  nac_psr_10m.npy                      LROC NAC long-exposure mosaic of the permanently shadowed regions, 10 m/px
                                       (tools/fetch_psr.py); optional, shadowed floors stay black without it
  names/MOON_nomenclature_center_pts.zip  IAU lunar feature names (USGS Gazetteer)

Output (project root):
  tileset.json     3D Tiles 1.1 tileset: schema, tileset metadata, per-tile metadata,
                   statistics, 3DTILES_ellipsoid (Moon sphere, 1737.4 km)
  tiles/L/X/Y.glb  terrain mesh per tile (glTF 2.0, KHR_mesh_quantization normals and texture
                   coordinates, two custom per-vertex layer attributes, and a grayscale JPEG picture
                   of the ground as the base color texture: 256 x 256 pixels on levels 0 to 5; south of
                   84 S, 1024 x 1024 on tiles with no children (9.3 m per pixel on level 6, 4.6 m on
                   level 7) and 256 x 256 on level-6 tiles with children; elsewhere on level 6,
                   128 x 128. The picture is the LROC NAC mosaic south of 84 S, tone-matched to and
                   faded into the LROC WAC 100 m mosaic, which covers the rest; on ground both show as
                   dark, the LROC long-exposure mosaic of the permanently shadowed floors, brightened)
  names.json/.js   IAU feature names inside the map square
  build-report.json  checks run during the build (keys written by other tools are kept)

Levels 0 to 5 cover the whole map square; level 5 cells are 593.75 m. Levels 6 and 7 exist only
near the pole (see FINE below): a level-5 tile is split in four when any part of it lies south of
the level-6 limit, and a level-6 tile when any part of it lies south of the level-7 limit. On those
two levels the elevation, slope, permanent shadow, Sun and Earth values are worked out again from
the LOLA 80 m and 120 m rasters at the finer cell size (296.875 m and 148.4375 m). The Diviner
product is a mesh of triangles with about one value per 0.13 square km, coarser than those cells,
so there each cell takes the triangle whose centre is nearest to the cell centre.

A file that already holds the same bytes is left alone, and tileset.json is written last.

Usage:  python -I tools/build_tiles.py            build
        python -I tools/build_tiles.py --dry-run  write nothing; say how many files would change
To open index.html straight from disk afterwards, run  python -I tools/make_offline.py
"""
import io
import json
import math
import os
import struct
import sys
import time
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data-cache"

R = 1737400.0            # reference sphere radius used by all LOLA/Diviner products (m)
B = 304000.0             # half-width of the map square in polar stereographic metres (80S at the axes)
LEVELS = 6               # quadtree levels 0..5 cover the whole map square
N = 32                   # cells per tile edge (33 x 33 vertices)
M = N * 2 ** (LEVELS - 1)  # 1024 cells across the map at the finest level (593.75 m)
CS = 2 * B / M           # finest cell size (m)
COLD_TRAP_K = 110.0      # annual max temperature below which water ice is stable at the surface
GENTLE_DEG = 10.0        # slope limit used for the "gentle ground" share
YSIGN = 1.0              # set by check_projection()
TEX = 256                # photo texture size per tile on levels 0..5 (pixels)
# Finer levels near the pole. "limit": a tile one level up is split in four when any part of it lies
# south of this latitude. "tex": photo texture size; 128 and 64 pixels keep level 5's 74 m per pixel,
# which is already finer than the 100 m mosaic.
FINE = {6: {"limit": -84.0, "tex": 128},
        7: {"limit": -88.7, "tex": 64}}
# Where the LROC NAC mosaic (8 m per pixel south of 84 S, 4 m per pixel south of 88.5 S) is under a tile,
# tiles with no children get NAC_TEX pixels (9.3 m per pixel on level 6, 4.6 m on level 7) and tiles with
# children get INNER_TEX (37 m on level 6), so a tile's texture is never coarser than the picture under it.
NAC_TEX = 1024
INNER_TEX = 256
NAC_EDGE_LAT = -84.0     # the NAC mosaic's outer edge
NAC_FADE_M = 6000.0      # NAC fades in over this width inside its edge, so the change of picture never shows as a line
NAC_EDGE_RHO = 2 * R * math.tan(math.radians(NAC_EDGE_LAT + 90.0) / 2)
FINE_PAD = 2             # cells kept around a fine window so edge vertices and normals see real neighbours
PHOTO_GAMMA = 0.6        # brightens the dark polar ground; 1.0 would be linear in reflectance
# Permanently shadowed floors: the LROC long-exposure pictures (PsrPhoto) are shown from PSR_LO to PSR_HI
# of 255, darker than sunlit ground, and only on ground the other pictures show darker than PSR_DARK0,
# fading out by PSR_DARK1, so they fill the black floors and leave everything else as it was.
PSR_LO, PSR_HI = 14.0, 120.0
PSR_DARK0, PSR_DARK1 = 18.0, 40.0


# ---------------------------------------------------------------- projection
def ll_to_xy(lat, lon):
    """South polar stereographic on the 1737.4 km sphere (degrees in, metres out)."""
    c = np.radians(np.asarray(lat, np.float64) + 90.0)
    rho = 2 * R * np.tan(c / 2)
    lam = np.radians(np.asarray(lon, np.float64))
    return rho * np.sin(lam), YSIGN * rho * np.cos(lam)


def xy_to_ll(x, y):
    x = np.asarray(x, np.float64); y = np.asarray(y, np.float64)
    rho = np.hypot(x, y)
    lat = np.degrees(2 * np.arctan(rho / (2 * R))) - 90.0
    lon = np.degrees(np.arctan2(x, YSIGN * y))
    return lat, lon


def xyh_to_body(x, y, h):
    """Stereographic x/y plus height above the sphere to Moon-centred, Moon-fixed XYZ (m)."""
    lat, lon = xy_to_ll(x, y)
    la = np.radians(lat); lo = np.radians(lon)
    r = R + np.asarray(h, np.float64)
    return np.stack([r * np.cos(la) * np.cos(lo), r * np.cos(la) * np.sin(lo), r * np.sin(la)], -1)


# ---------------------------------------------------------------- rasters
class Raster:
    def __init__(self, name, size, scale, off, dn_scale, dn_off):
        self.path = CACHE / name
        self.size, self.scale, self.off = size, scale, off
        self.dn_scale, self.dn_off = dn_scale, dn_off
        expect = size * size * 2
        got = self.path.stat().st_size
        if got != expect:
            raise SystemExit(f"{name}: {got} bytes, expected {expect}")
        self.mm = np.memmap(self.path, dtype="<i2", mode="r", shape=(size, size))

    def edges(self, x0=-B, ytop=B, cs=CS, m=M):
        """Pixel edge index of each cell boundary, columns and rows, for a square window of m x m
        cells of size cs whose top left corner is at x0, ytop (default: the whole map, level 5)."""
        k = np.arange(m + 1)
        xe = x0 + k * cs
        cols = np.clip(np.rint(xe / self.scale + self.off + 0.5), 0, self.size).astype(np.int64)
        ye = ytop - k * cs
        rows = np.clip(np.rint(self.off + 0.5 - ye / self.scale), 0, self.size).astype(np.int64)
        return cols, rows

    def value(self, dn):
        return dn.astype(np.float32) * self.dn_scale + self.dn_off

    def sample(self, x, y):
        col = np.clip(np.rint(np.asarray(x) / self.scale + self.off), 0, self.size - 1).astype(np.int64)
        row = np.clip(np.rint(self.off - np.asarray(y) / self.scale), 0, self.size - 1).astype(np.int64)
        return self.value(self.mm[row, col])


def aggregate(r: Raster, fields, halo=0, win=None):
    """Walk the raster one cell row at a time. `fields(block, valid_rows)` returns a
    dict of per-pixel float arrays; each is reduced over every cell as mean, min or max
    depending on the key suffix (_mean/_min/_max). Memory stays at a few cell rows.
    `win` = (x0, ytop, cell size, cells per side) picks a square window of other cells;
    left out, the cells are the level-5 cells of the whole map."""
    x0, ytop, cs, m = win or (-B, B, CS, M)
    cols, rows = r.edges(x0, ytop, cs, m)
    if (np.diff(cols) <= 0).any() or (np.diff(rows) <= 0).any():
        raise SystemExit(f"{r.path.name}: cells of {cs} m are finer than its pixels")
    out = {}
    for ci in range(m):
        r0, r1 = rows[ci], rows[ci + 1]
        a0, a1 = max(r0 - halo, 0), min(r1 + halo, r.size)
        block = r.value(np.asarray(r.mm[a0:a1, cols[0]:cols[-1]]))
        res = fields(block, slice(r0 - a0, r0 - a0 + (r1 - r0)))
        c_idx = cols[:-1] - cols[0]
        for key, arr in res.items():
            if key not in out:
                out[key] = np.zeros((m, m), np.float32)
            if key.endswith("_mean"):
                s = np.add.reduceat(arr.sum(0, dtype=np.float64), c_idx)
                out[key][ci] = s / (np.diff(cols) * arr.shape[0])
            elif key.endswith("_min"):
                out[key][ci] = np.minimum.reduceat(arr.min(0), c_idx)
            elif key.endswith("_max"):
                out[key][ci] = np.maximum.reduceat(arr.max(0), c_idx)
    return out


def fill_empty(grid, empty):
    """Fill cells with no data from the mean of their filled neighbours (repeat until none)."""
    g = grid.copy(); e = empty.copy()
    n0, n1 = g.shape
    for _ in range(50):
        if not e.any():
            break
        p = np.pad(np.where(e, 0, g), 1, mode="edge"); w = np.pad((~e).astype(np.float32), 1, mode="edge")
        s = sum(p[1 + dy:n0 + 1 + dy, 1 + dx:n1 + 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1))
        c = sum(w[1 + dy:n0 + 1 + dy, 1 + dx:n1 + 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1))
        newly = e & (c > 0)
        g[newly] = (s[newly] / c[newly])
        e = e & ~newly
    return g


# ---------------------------------------------------------------- checks
def check_projection(dem: Raster, div):
    """Pick the stereographic y sign by matching Diviner's own altitudes (from LOLA) to the DEM."""
    global YSIGN
    rng = np.random.default_rng(7)
    idx = rng.choice(div["clat"].size, 200_000, replace=False)
    lat, lon, alt = div["clat"][idx], div["clon"][idx], div["calt"][idx] * 1000.0
    scores = {}
    for s in (1.0, -1.0):
        YSIGN = s
        x, y = ll_to_xy(lat, lon)
        inside = (np.abs(x) < B - 500) & (np.abs(y) < B - 500)
        h = dem.sample(x[inside], y[inside])
        d = h - alt[inside]
        scores[s] = {"corr": float(np.corrcoef(h, alt[inside])[0, 1]), "median_abs_diff_m": float(np.median(np.abs(d))),
                     "points": int(inside.sum())}
    YSIGN = max(scores, key=lambda s: scores[s]["corr"])
    return {"chosen_ysign": YSIGN, "candidates": {str(k): v for k, v in scores.items()}}


# ---------------------------------------------------------------- inputs
def dem_fields(block, rows):
    gy, gx = np.gradient(block, 80.0)
    slope = np.degrees(np.arctan(np.hypot(gx, gy)))[rows]
    h = block[rows]
    return {"elev_mean": h, "elev_min": h, "elev_max": h, "slope_mean": slope,
            "gentle_mean": (slope < GENTLE_DEG).astype(np.float32)}


def psr_fields(b, r):
    return {"psr_mean": (b[r] >= 0.5).astype(np.float32)}


def sun_fields(b, r):
    return {"sun_mean": b[r], "sun_max": b[r]}


def earth_fields(b, r):
    return {"earth_mean": b[r], "earth_max": b[r]}


def load_inputs(report):
    dem = Raster("ldem_80s_80m.img", 7600, 80.0, 3799.5, 0.5, 0.0)
    psr = Raster("lpsr_75s_120m_201608.img", 7624, 120.0, 3811.5, 0.000025, 0.5)
    sun = Raster("avgvisib_75s_120m_201608.img", 7624, 120.0, 3811.5, 0.00004, 0.0)
    earth = Raster("avgvisib_75s_120m_201608_earth.img", 7624, 120.0, 3811.5, 0.00004, 0.0)
    div = dict(np.load(CACHE / "diviner_prp_south.npz"))

    report["projection"] = check_projection(dem, div)
    print("projection check:", report["projection"], flush=True)
    if report["projection"]["candidates"][str(YSIGN)]["corr"] < 0.98:
        raise SystemExit("DEM and Diviner altitudes do not agree; stop and check the projection.")

    g = {}
    t0 = time.time()

    g.update(aggregate(dem, dem_fields, halo=1))
    print(f"elevation + slope cells done ({time.time()-t0:.0f} s)", flush=True)

    g.update(aggregate(psr, psr_fields))
    g.update(aggregate(sun, sun_fields))
    g.update(aggregate(earth, earth_fields))
    print(f"shadow + sun + Earth cells done ({time.time()-t0:.0f} s)", flush=True)

    # Diviner triangles binned into the finest cells by their centre point
    x, y = ll_to_xy(div["clat"], div["clon"])
    i = np.floor((x + B) / CS).astype(np.int64); j = np.floor((B - y) / CS).astype(np.int64)
    ok = (i >= 0) & (i < M) & (j >= 0) & (j < M)
    flat = (j * M + i)[ok]
    tmax, tavg, ice = div["tmax"][ok], div["tavg"][ok], div["ice"][ok]
    # The product gives ice depth -1, a code its label, format file and SIS do not explain, on 100,319
    # triangles. It follows a sharp cut: every triangle with Tmax <= 101.299 K is -1 and every 0 starts at
    # 101.301 K (no overlap), so -1 is the coldest ground, colder than ground the product already marks as
    # stable at the surface (0). Colder ground cannot be less stable, so -1 under 110 K is read as 0.
    blank_cold = (ice < 0) & (tmax < COLD_TRAP_K)
    ice = np.where(blank_cold, 0.0, ice).astype(np.float32)
    cnt = np.bincount(flat, minlength=M * M).astype(np.float32)

    def binsum(w):
        return np.bincount(flat, weights=w, minlength=M * M).reshape(M, M).astype(np.float32)
    n = cnt.reshape(M, M)
    empty = n == 0
    safe = np.maximum(n, 1)
    g["tmax_mean"] = fill_empty(binsum(tmax) / safe, empty)
    g["tavg_mean"] = fill_empty(binsum(tavg) / safe, empty)
    g["cold_mean"] = fill_empty(binsum((tmax < COLD_TRAP_K).astype(np.float32)) / safe, empty)
    g["ice0_mean"] = fill_empty(binsum((ice == 0).astype(np.float32)) / safe, empty)
    g["ice1_mean"] = fill_empty(binsum(((ice >= 0) & (ice <= 1.0)).astype(np.float32)) / safe, empty)
    valid = ice >= 0
    nvalid = binsum(valid.astype(np.float32))
    g["icevalid_mean"] = fill_empty(nvalid / safe, empty)
    g["icedepth_mean"] = fill_empty(binsum(np.where(valid, ice, 0)) / np.maximum(nvalid, 1), empty | (nvalid == 0))
    tmin = np.full(M * M, np.inf, np.float32)
    np.minimum.at(tmin, flat, tmax)
    g["tmax_min"] = fill_empty(np.where(np.isinf(tmin), 0, tmin).reshape(M, M), empty)
    report["diviner"] = {"triangles_in_square": int(ok.sum()), "empty_cells_filled": int(empty.sum()),
                         "ice_depth_code_minus1_under_110K_read_as_surface": int(blank_cold.sum()),
                         "cells": M * M}
    print("Diviner cells done:", report["diviner"], flush=True)
    # the triangles themselves, for the finer levels near the pole
    pts = {"x": x[ok].astype(np.float32), "y": y[ok].astype(np.float32),
           "tmax": np.asarray(tmax, np.float32), "ice": ice}
    return g, {"dem": dem, "psr": psr, "sun": sun, "earth": earth}, pts


# ---------------------------------------------------------------- photo (LROC WAC mosaic)
class Photo:
    """The LROC WAC south polar mosaic crop (tools/fetch_wac.py) as a pyramid of 2 x 2 means,
    sampled bilinearly from the level whose pixels are just finer than what is asked for."""

    def __init__(self):
        meta = json.loads((CACHE / "wac_south_100m_crop.source.json").read_text())
        a = np.load(CACHE / "wac_south_100m_crop.npy").astype(np.float32)
        a = np.where(np.isfinite(a) & (a > 0), a, 0.0).astype(np.float32)
        self.meta = meta
        self.scale = float(meta["map_scale_m"])
        self.r0, self.c0 = meta["rows"][0], meta["cols"][0]
        self.offl, self.offs = meta["line_projection_offset"], meta["sample_projection_offset"]
        self.white = float(np.percentile(a[a > 0][::97], 99.5))   # reflectance shown as white
        self.levels = [a]
        while len(self.levels) < 6:
            b = self.levels[-1]
            h, w = b.shape[0] // 2 * 2, b.shape[1] // 2 * 2
            self.levels.append(b[:h, :w].reshape(h // 2, 2, w // 2, 2).mean((1, 3)))
        self.sx, self.sy = 1.0, 1.0   # axis signs, set by check_photo()
        self.nac = None               # NacPhoto, set in main() when its files are in data-cache
        self.psr = None               # PsrPhoto, likewise

    def pix(self, x, y):
        """Fractional (row, col) in the level-0 crop for stereographic x, y (m)."""
        return (self.offl - self.sy * np.asarray(y) / self.scale - self.r0,
                self.offs + self.sx * np.asarray(x) / self.scale - self.c0)

    def sample(self, x, y, size_m):
        k = 0
        while k + 1 < len(self.levels) and self.scale * 2 ** (k + 1) <= size_m:
            k += 1
        r, c = self.pix(x, y)
        f = 2 ** k
        return map_coordinates(self.levels[k], [(r + 0.5) / f - 0.5, (c + 0.5) / f - 0.5], order=1, mode="nearest")

    def shade(self, X, Y, size_m, psr=True):
        """Shade 0..255 (float) at points X, Y for texels of size_m: the WAC picture, over it the NAC
        picture wherever NAC has one (fading in over NAC_FADE_M inside the NAC edge), and over both the
        long-exposure shadow picture on ground they show as dark (PSR_DARK0, PSR_DARK1)."""
        out = 255 * np.clip(self.sample(X.ravel(), Y.ravel(), size_m).reshape(X.shape) / self.white, 0, 1) ** PHOTO_GAMMA
        if self.nac is not None and self.nac.lut_y is not None:
            v, m = self.nac.sample(X, Y, size_m)
            w = m * np.clip((NAC_EDGE_RHO - np.hypot(X, Y)) / NAC_FADE_M, 0, 1)
            out = out * (1 - w) + self.nac.tone_map(v) * w
        if psr and self.psr is not None:
            v, m = self.psr.sample(X, Y, size_m)
            if m.any():
                w = m * np.clip((PSR_DARK1 - out) / (PSR_DARK1 - PSR_DARK0), 0, 1)
                out = out * (1 - w) + self.psr.tone_map(v) * w
        return out

    def tile_jpeg(self, L, tx, ty, tex=TEX):
        w = 2 * B / 2 ** L
        t = (np.arange(tex) + 0.5) / tex * w
        X, Y = np.meshgrid(-B + tx * w + t, B - ty * w - t)   # image row 0 = the tile's top (largest y)
        img = np.clip(np.rint(self.shade(X, Y, w / tex)), 0, 255).astype(np.uint8)
        buf = io.BytesIO()
        Image.fromarray(img, "L").save(buf, "JPEG", quality=82, optimize=True)
        return buf.getvalue()


def nac_halve(a, path, lut=None):
    """2 x 2 means of the picture pixels (0 = no picture) of a square uint8 raster, saved as .npy and reused.
    lut, if given, maps the raster's codes to values before the means are taken."""
    n = a.shape[0] // 2
    if path.exists():
        b = np.load(path, mmap_mode="r")
        if b.shape == (n, n):
            return b
    b = np.lib.format.open_memmap(path, "w+", np.uint8, (n, n))
    rows = max(16, 2 ** 24 // n)
    for r in range(0, n, rows):
        q = np.asarray(a[2 * r: 2 * min(r + rows, n), : 2 * n])
        q = (q if lut is None else lut[q]).astype(np.float32).reshape(-1, 2, n, 2)
        cnt = (q > 0).sum((1, 3))
        b[r: r + q.shape[0]] = np.where(cnt > 0, np.rint(q.sum((1, 3)) / np.maximum(cnt, 1)), 0).astype(np.uint8)
    b.flush()
    return b


class NacPhoto:
    """The LROC NAC south pole average mosaic (tools/fetch_nac.py): 8 m per pixel to 84 S, 4 m per pixel
    to 88.5 S, and 2 x 2 means of the 8 m grid up to 512 m for coarser texels. Pixel value 0 = no picture.
    Values are the mosaic's 8-bit numbers; tone_map() turns them into the shade the WAC picture would show."""

    def __init__(self):
        meta = json.loads((CACHE / "nac_avg.source.json").read_text())
        self.meta = meta
        g4, g8 = meta["grids"]["4m"], meta["grids"]["8m"]
        self.fine = (4.0, float(g4["half_width_m"]), np.load(CACHE / g4["file"], mmap_mode="r"))
        a = np.load(CACHE / g8["file"], mmap_mode="r")
        self.levels = [(8.0, float(g8["half_width_m"]), a)]
        while self.levels[-1][0] < 512:
            s = self.levels[-1][0] * 2
            a = nac_halve(a, CACHE / f"nac_avg_{s:.0f}m.npy")
            self.levels.append((s, float(g8["half_width_m"]), a))
        self.lut_x = np.arange(256, dtype=np.float32)
        self.lut_y = None   # set by match_nac()

    @staticmethod
    def _one(level, X, Y):
        """level = (pixel size m, half width m, square uint8 array[, lut applied to its codes])."""
        scale, half, arr = level[:3]
        n = arr.shape[0]
        r = (half - Y) / scale - 0.5
        c = (X + half) / scale - 0.5
        inside = (r > -1) & (r < n) & (c > -1) & (c < n)
        if not inside.any():
            return np.zeros(X.shape, np.float32), np.zeros(X.shape, np.float32)
        r0, r1 = max(int(np.floor(r[inside].min())), 0), min(int(np.ceil(r[inside].max())) + 2, n)
        c0, c1 = max(int(np.floor(c[inside].min())), 0), min(int(np.ceil(c[inside].max())) + 2, n)
        win = np.asarray(arr[r0:r1, c0:c1])
        win = (win if len(level) < 4 else level[3][win]).astype(np.float32)
        at = [r - r0, c - c0]
        v = map_coordinates(win, at, order=1, mode="constant", cval=0.0)
        m = map_coordinates((win > 0).astype(np.float32), at, order=1, mode="constant", cval=0.0)
        v = np.where(m > 1e-3, v / np.maximum(m, 1e-3), 0.0).astype(np.float32)
        return v, np.where(m > 1e-3, m, 0.0).astype(np.float32)

    def sample(self, X, Y, size_m):
        """(mosaic value, weight 0..1) at points X, Y, from the level whose pixels are just finer than size_m."""
        lv = [l for l in self.levels if l[0] <= size_m]
        v, m = self._one(lv[-1] if lv else self.levels[0], X, Y)
        if size_m < 8.0:
            v4, m4 = self._one(self.fine, X, Y)
            wsum = m4 + m * (1 - m4)
            v = np.where(wsum > 0, (v4 * m4 + v * m * (1 - m4)) / np.maximum(wsum, 1e-6), 0.0).astype(np.float32)
            m = wsum.astype(np.float32)
        return v, m

    def tone_map(self, v):
        return np.interp(v, self.lut_x, self.lut_y).astype(np.float32)


class PsrPhoto:
    """The LROC NAC long-exposure mosaic of the south pole's permanently shadowed regions
    (NAC_POLE_PSR_SOUTH_STRETCH, tools/fetch_psr.py): 10 m per pixel from 80 S to the pole, kept only
    inside the shadowed regions and 10 km around them, and only where the ground was in shadow in those
    pictures (lit ground was removed). The floors there are lit only by light from nearby sunlit slopes,
    so each region was stretched on its own: the values are brightness within one region, not reflectance.
    Codes: 0 no picture, 1 too dark to measure, 2 too few pictures, 3 black ... 254 the region's brightest
    1%, 255 saturated. Here 1 and 2 count as black and 255 as 254. 2 x 2 means up to 640 m for coarser texels."""

    def __init__(self):
        meta = json.loads((CACHE / "nac_psr.source.json").read_text())
        g = meta["grid"]
        if g["metres_per_pixel"] != 10 or g["top_left_corner_m"][0] != -g["top_left_corner_m"][1]:
            raise SystemExit("nac_psr.source.json: unexpected grid " + json.dumps(g))
        self.meta = meta
        half = float(g["top_left_corner_m"][1])
        a = np.load(CACHE / "nac_psr_10m.npy", mmap_mode="r")
        if a.shape != (g["pixels"], g["pixels"]):
            raise SystemExit(f"nac_psr_10m.npy is {a.shape}, the record says {g['pixels']}")
        lut = np.arange(256, dtype=np.uint8)
        lut[1] = lut[2] = 3
        lut[255] = 254
        self.levels = [(10.0, half, a, lut)]
        b = nac_halve(a, CACHE / "nac_psr_20m.npy", lut)
        self.levels.append((20.0, half, b))
        while self.levels[-1][0] < 640:
            s = self.levels[-1][0] * 2
            b = nac_halve(b, CACHE / f"nac_psr_{s:.0f}m.npy")
            self.levels.append((s, half, b))

    def sample(self, X, Y, size_m):
        """(value 3..254, weight 0..1) at points X, Y, from the level whose pixels are just finer than size_m."""
        lv = [l for l in self.levels if l[0] <= size_m]
        return NacPhoto._one(lv[-1] if lv else self.levels[0], X, Y)

    @staticmethod
    def tone_map(v):
        return (PSR_LO + (np.asarray(v, np.float32) - 3) / 251 * (PSR_HI - PSR_LO)).astype(np.float32)


def check_photo(photo: Photo, g):
    """Pick the mosaic's axis signs by matching its brightness to LOLA's average sunlight per cell:
    ground in permanent shadow is black in the photos, ground lit most of the time is bright."""
    k = np.arange(M) + 0.5
    X, Y = np.meshgrid(-B + k * CS, B - k * CS)
    sun = g["sun_mean"].ravel()
    psr = g["psr_mean"].ravel() > 0.9
    scores = {}
    for sx in (1.0, -1.0):
        for sy in (1.0, -1.0):
            photo.sx, photo.sy = sx, sy
            v = photo.sample(X.ravel(), Y.ravel(), CS)
            scores[(sx, sy)] = {"corr_with_lola_sunlight": float(np.corrcoef(v, sun)[0, 1]),
                                "mean_in_permanent_shadow": float(v[psr].mean()),
                                "mean_elsewhere": float(v[~psr].mean())}
    best = max(scores, key=lambda s: scores[s]["corr_with_lola_sunlight"])
    photo.sx, photo.sy = best
    return {"chosen_signs": list(best), "white_reflectance": photo.white, "gamma": PHOTO_GAMMA,
            "candidates": {f"{a:+.0f},{b:+.0f}": v for (a, b), v in scores.items()},
            "source": {k2: photo.meta[k2] for k2 in ("product_id", "product_version", "url", "sha256_of_range")}}


def check_nac(photo: Photo, nac: NacPhoto):
    """Check that the NAC mosaic lines up with the WAC picture and set its tone table.
    Both are sampled every 400 m inside the NAC edge (2 km in) where both have a picture. The NAC
    picture as placed must match the WAC picture better than any mirrored or turned copy of it.
    Tone: the NAC picture keeps its own tones (the 8-bit stretch of the LROC files) times one gain, fitted
    so that the brighter 40% of the ground (60th to 99.5th percentile, sunlit ground) is as bright as in
    the WAC picture. Matching every percentile instead would crush NAC's partly lit gray ground, because
    the WAC picture is one Sun angle with long black shadows and the NAC average is many."""
    S = 400.0
    k = np.arange(-NAC_EDGE_RHO, NAC_EDGE_RHO, S) + S / 2
    X, Y = np.meshgrid(k, -k)
    wac = 255 * np.clip(photo.sample(X.ravel(), Y.ravel(), S).reshape(X.shape) / photo.white, 0, 1) ** PHOTO_GAMMA
    inside = np.hypot(X, Y) < NAC_EDGE_RHO - 2000
    variants = {"as placed": (X, Y), "x mirrored": (-X, Y), "y mirrored": (X, -Y),
                "turned 180": (-X, -Y), "x and y swapped": (Y, X)}
    corr = {}
    for name, (xx, yy) in variants.items():
        v, m = nac.sample(xx, yy, S)
        ok = inside & (m > 0.99)
        corr[name] = round(float(np.corrcoef(v[ok], wac[ok])[0, 1]), 4)
        if name == "as placed":
            v0, m0, ok0 = v, m, ok
    q = np.linspace(0.60, 0.995, 80)
    qn, qw = np.quantile(v0[ok0], q), np.quantile(wac[ok0], q)
    gain = float((qn * qw).sum() / (qn * qn).sum())
    nac.lut_y = np.clip(nac.lut_x * gain, 0, 255).astype(np.float32)
    after = nac.tone_map(v0[ok0])
    pct = (0.1, 0.25, 0.5, 0.75, 0.9, 0.99)
    return {"corr_with_wac_400m": corr,
            "cells_compared": int(ok0.sum()),
            "share_of_ground_inside_84S_with_nac_picture": round(float((m0[inside] > 0.99).mean()), 4),
            "tone_gain": round(gain, 4),
            "percentiles_compared": {f"{p:g}": {"wac_shade": round(float(np.quantile(wac[ok0], p)), 1),
                                                "nac_shade": round(float(np.quantile(after, p)), 1)} for p in pct},
            "shade_difference_after_tone_table": {"mean_abs": round(float(np.abs(after - wac[ok0]).mean()), 2),
                                                  "p95_abs": round(float(np.quantile(np.abs(after - wac[ok0]), 0.95)), 2)},
            "source": {"product": nac.meta["product"], "credit": nac.meta["credit"], "listing": nac.meta["listing"],
                       "fetched_utc": nac.meta["fetched_utc"],
                       "blocks_read": [{"file": blk["file"], "level_m": round(blk["level_m"][0], 5), "byte_range": blk["byte_range"],
                                        "sha256": blk["sha256"]} for g in nac.meta["grids"].values() for blk in g["blocks"]]}}


# When first built: 0.45 against 0.04 to 0.10 for mirrored or turned copies, and 0.82 of the pictured
# ground dark against 0.40 to 0.51 (0.42 for any ground inside 84 S); see build-report.json photo_psr.
PSR_MIN_CORR, PSR_MIN_DARK, PSR_MIN_LEAD = 0.35, 0.7, 0.2


def check_psr(photo: Photo, psr: PsrPhoto, g):
    """Check where the shadow pictures land, and how much of the permanent shadow they fill.
    1. Over the whole map, the share of each 593.75 m cell the shadow pictures cover must follow the
       LOLA permanent shadow map, and follow it as placed better than any mirrored or turned copy.
    2. Inside 84 S, every 160 m: of the ground the shadow pictures cover, the share the other pictures
       (WAC and NAC) show as dark must be high as placed and clearly lower for any other way round.
    Placement finer than that rests on the product itself (map-projected onto LOLA heights by the LROC
    team); the build's sample pictures of shadowed craters were looked at by eye."""
    k = np.arange(M) + 0.5
    X, Y = np.meshgrid(-B + k * CS, B - k * CS)
    lola = g["psr_mean"]
    variants = lambda X, Y: {"as placed": (X, Y), "x mirrored": (-X, Y), "y mirrored": (X, -Y),
                             "turned 180": (-X, -Y), "x and y swapped": (Y, X)}
    corr = {}
    for name, (xx, yy) in variants(X, Y).items():
        _, m = psr.sample(xx, yy, CS)
        corr[name] = round(float(np.corrcoef(m.ravel(), lola.ravel())[0, 1]), 4)
        if name == "as placed":
            m0 = m
    rho = np.hypot(X, Y)
    shadow = lola > 0.9
    cover = {"inside_84S": round(float((m0[shadow & (rho < NAC_EDGE_RHO)] > 0.5).mean()), 4),
             "84S_to_80S": round(float((m0[shadow & (rho >= NAC_EDGE_RHO)] > 0.5).mean()), 4)}
    S = 160.0
    k = np.arange(-NAC_EDGE_RHO, NAC_EDGE_RHO, S) + S / 2
    X, Y = np.meshgrid(k, -k)
    inside = np.hypot(X, Y) < NAC_EDGE_RHO - 2000
    dark = photo.shade(X, Y, S, psr=False) < PSR_DARK1
    share = {}
    for name, (xx, yy) in variants(X, Y).items():
        _, m = psr.sample(xx, yy, S)
        on = inside & (m > 0.5)
        share[name] = round(float(dark[on].mean()), 4)
    share["any ground inside 84S"] = round(float(dark[inside].mean()), 4)
    meta = psr.meta
    return {"corr_with_lola_permanent_shadow_593m": corr,
            "share_of_permanent_shadow_filled": cover,
            "share_of_pictured_ground_dark_in_other_pictures_160m": share,
            "shown_as": {"shade_range": [PSR_LO, PSR_HI], "only_where_other_pictures_darker_than": [PSR_DARK0, PSR_DARK1]},
            "source": {k2: meta[k2] for k2 in meta if k2 not in ("pieces",)}}


# ---------------------------------------------------------------- levels
def coarsen(a, how):
    v = a.reshape(a.shape[0] // 2, 2, a.shape[1] // 2, 2)
    if how == "max":
        return v.max((1, 3))
    if how == "min":
        return v.min((1, 3))
    return v.mean((1, 3))


def corners(cells):
    p = np.pad(cells, 1, mode="edge")
    return 0.25 * (p[:-1, :-1] + p[1:, :-1] + p[:-1, 1:] + p[1:, 1:])


LATTICE_KEYS = ("elev_mean", "psr_mean", "sun_mean", "earth_mean", "slope_mean",
                "tmax_mean", "icedepth_mean", "icevalid_mean", "cold_mean", "ice0_mean")


def level_lattice(g, L):
    """Vertex lattice for a whole-map level L (0..5), from the level-5 cells."""
    f = 2 ** (LEVELS - 1 - L)
    cells = {}
    for key in LATTICE_KEYS:
        a = g[key]
        for _ in range(int(math.log2(f))):
            a = coarsen(a, "mean")
        cells[key] = a
    m = M // f
    return lattice(cells, -B, B, 2 * B / m)


def lattice(cells, x0, ytop, s):
    """Vertex lattice over a square grid of cells of size s whose top left corner is at x0, ytop:
    positions, normals and the two packed layer bytes. i0 and j0 give the lattice's first column
    and row in cells counted from the map's top left corner (0 for a whole-map level)."""
    m = cells["elev_mean"].shape[0]
    k = np.arange(m + 1)
    X, Y = np.meshgrid(x0 + k * s, ytop - k * s)  # row j = y decreasing, col i = x increasing
    H = corners(cells["elev_mean"])
    P = xyh_to_body(X, Y, H)

    # normals from lattice neighbours, oriented away from the Moon's centre
    Pp = np.pad(P, ((1, 1), (1, 1), (0, 0)), mode="edge")
    dx = Pp[1:-1, 2:] - Pp[1:-1, :-2]
    dy = Pp[2:, 1:-1] - Pp[:-2, 1:-1]
    nrm = np.cross(dx, dy)
    nrm /= np.linalg.norm(nrm, axis=-1, keepdims=True)
    flip = (nrm * P).sum(-1) < 0
    nrm[flip] *= -1

    c = {kk: corners(cells[kk]) for kk in LATTICE_KEYS}
    u8 = lambda v: np.clip(np.rint(v), 0, 255).astype(np.uint8)
    icecode = np.where(c["icevalid_mean"] >= 0.5, u8(c["icedepth_mean"] / 3.0 * 250), 255).astype(np.uint8)
    A = np.stack([u8(c["psr_mean"] * 255), u8(c["sun_mean"] * 255), u8(c["earth_mean"] * 255),
                  u8(c["slope_mean"] * 4)], -1)
    Bq = np.stack([u8(c["tmax_mean"] / 2), icecode, u8(c["cold_mean"] * 255), u8(c["ice0_mean"] * 255)], -1)
    return {"P": P, "N": nrm, "A": A, "B": Bq, "spacing": s, "i0": 0, "j0": 0}


# ---------------------------------------------------------------- finer levels near the pole
def reaches_south(L, tx, ty, lat_deg):
    """True when any part of tile (L, tx, ty) lies south of lat_deg."""
    w = 2 * B / 2 ** L
    xa, xb = -B + tx * w, -B + (tx + 1) * w
    yb, ya = B - ty * w, B - (ty + 1) * w
    dx = 0.0 if xa <= 0.0 <= xb else min(abs(xa), abs(xb))
    dy = 0.0 if ya <= 0.0 <= yb else min(abs(ya), abs(yb))
    return math.hypot(dx, dy) < 2 * R * math.tan(math.radians(lat_deg + 90.0) / 2)


def fine_tiles():
    """Which tiles are split in four, and which tiles exist, past level 5.
    split[L] = set of (tx, ty) on level L that have children; tiles[L] = list of (tx, ty)."""
    split, tiles = {}, {}
    top = LEVELS - 1
    parents = [(tx, ty) for ty in range(2 ** top) for tx in range(2 ** top)]
    for L in sorted(FINE):
        split[L - 1] = {t for t in parents if reaches_south(L - 1, t[0], t[1], FINE[L]["limit"])}
        tiles[L] = [(2 * tx + dx, 2 * ty + dy) for tx, ty in sorted(split[L - 1]) for dy in (0, 1) for dx in (0, 1)]
        parents = tiles[L]
    return split, tiles


def fine_cells(L, tiles, rasters, div):
    """Cells of level L's size in a square window around the pole that holds every tile in `tiles`
    plus a margin of FINE_PAD cells. Elevation, slope, shadow, Sun and Earth are reduced from the
    rasters exactly as for level 5, only over smaller cells. Each Diviner value is that of the
    triangle whose centre is nearest to the cell centre.
    Returns (cells, lattice, first cell index of the window, notes for the build report)."""
    s = 2 * B / (N * 2 ** L)
    lo = min(min(t) for t in tiles) * N - FINE_PAD
    m = (max(max(t) for t in tiles) + 1) * N + FINE_PAD - lo
    x0, ytop = -B + lo * s, B - lo * s
    win = (x0, ytop, s, m)
    c = {}
    c.update(aggregate(rasters["dem"], dem_fields, halo=1, win=win))
    c.update(aggregate(rasters["psr"], psr_fields, win=win))
    c.update(aggregate(rasters["sun"], sun_fields, win=win))
    c.update(aggregate(rasters["earth"], earth_fields, win=win))

    pad = 2000.0
    sel = ((div["x"] > x0 - pad) & (div["x"] < x0 + m * s + pad) &
           (div["y"] < ytop + pad) & (div["y"] > ytop - m * s - pad))
    pts = np.stack([div["x"][sel], div["y"][sel]], -1).astype(np.float64)
    tree = cKDTree(pts)
    k = np.arange(m) + 0.5
    X, Y = np.meshgrid(x0 + k * s, ytop - k * s)
    dist, t = tree.query(np.stack([X.ravel(), Y.ravel()], -1))
    tm = div["tmax"][sel][t].reshape(m, m).astype(np.float32)
    ic = div["ice"][sel][t].reshape(m, m)
    valid = ic >= 0
    c["tmax_mean"] = tm
    c["cold_mean"] = (tm < COLD_TRAP_K).astype(np.float32)
    c["ice0_mean"] = (ic == 0).astype(np.float32)
    c["icevalid_mean"] = valid.astype(np.float32)
    c["icedepth_mean"] = fill_empty(np.where(valid, ic, 0).astype(np.float32), ~valid)
    between = tree.query(pts[::7], k=2)[0][:, 1]   # centre to nearest other centre, every 7th triangle
    notes = {"cell_size_m": s, "window_cells_per_side": int(m), "window_half_width_km": round(m * s / 2000, 3),
             "diviner_triangles_in_window": int(sel.sum()),
             "diviner_km2_per_triangle": round((m * s + 2 * pad) ** 2 / 1e6 / max(int(sel.sum()), 1), 4),
             "diviner_centre_to_nearest_centre_m_median": round(float(np.median(between)), 1),
             "cell_centre_to_its_triangle_centre_m_median": round(float(np.median(dist)), 1),
             "cell_centre_to_its_triangle_centre_m_max": round(float(dist.max()), 1)}
    lt = lattice(c, x0, ytop, s)
    lt["i0"] = lt["j0"] = int(lo)
    return c, lt, int(lo), notes


# ---------------------------------------------------------------- glb
def pad4(b, fill=b"\0"):
    return b + fill * ((4 - len(b) % 4) % 4)


def tile_mesh(lat, tx, ty, skirt):
    i0, j0 = tx * N - lat["i0"], ty * N - lat["j0"]
    P = lat["P"][j0:j0 + N + 1, i0:i0 + N + 1].reshape(-1, 3)
    Nn = lat["N"][j0:j0 + N + 1, i0:i0 + N + 1].reshape(-1, 3)
    A = lat["A"][j0:j0 + N + 1, i0:i0 + N + 1].reshape(-1, 4)
    Bq = lat["B"][j0:j0 + N + 1, i0:i0 + N + 1].reshape(-1, 4)
    W = N + 1
    jj, ii = np.meshgrid(np.arange(W), np.arange(W), indexing="ij")
    UV = np.stack([ii.ravel() / N, jj.ravel() / N], -1)   # u along x, v down from the tile's top edge
    idx = []
    for j in range(N):
        for i in range(N):
            a, b_, c, d = j * W + i, j * W + i + 1, (j + 1) * W + i, (j + 1) * W + i + 1
            idx += [a, c, b_, b_, c, d]
    idx = np.array(idx, np.int64).reshape(-1, 3)
    # orient triangles to face away from the Moon's centre
    t = idx[0]
    fn = np.cross(P[t[1]] - P[t[0]], P[t[2]] - P[t[0]])
    if np.dot(fn, P[t[0]]) < 0:
        idx = idx[:, [0, 2, 1]]

    # skirts: a curtain hanging below each edge hides cracks between levels
    ring = ([j0 * 0 + i for i in range(W)] +                      # top row
            [i * W + N for i in range(1, W)] +                    # right column
            [N * W + i for i in range(N - 1, -1, -1)] +           # bottom row
            [i * W for i in range(N - 1, 0, -1)] + [0])           # left column
    base = len(P)
    up = P[ring] / np.linalg.norm(P[ring], axis=1, keepdims=True)
    P = np.vstack([P, P[ring] - up * skirt]); Nn = np.vstack([Nn, Nn[ring]])
    A = np.vstack([A, A[ring]]); Bq = np.vstack([Bq, Bq[ring]]); UV = np.vstack([UV, UV[ring]])
    sk = []
    for k in range(len(ring) - 1):
        a, b_ = ring[k], ring[k + 1]
        a2, b2 = base + k, base + k + 1
        sk += [a, a2, b_, b_, a2, b2]
    idx = np.vstack([idx, np.array(sk, np.int64).reshape(-1, 3)])
    return P, Nn, A, Bq, UV, idx


def make_glb(P, Nn, A, Bq, UV, idx, jpeg):
    center = (P.min(0) + P.max(0)) / 2
    rel = P - center
    # glTF is y-up; 3D Tiles content is rotated y-up -> z-up by the viewer: (x, y, z)body = (X, -Z, Y)gltf
    pos = np.stack([rel[:, 0], rel[:, 2], -rel[:, 1]], -1).astype(np.float32)
    nq = np.clip(np.rint(np.stack([Nn[:, 0], Nn[:, 2], -Nn[:, 1]], -1) * 127), -127, 127).astype(np.int8)
    nq4 = np.zeros((len(nq), 4), np.int8); nq4[:, :3] = nq
    uvq = np.clip(np.rint(UV * 65535), 0, 65535).astype(np.uint16)
    n = len(pos)
    parts = [pos.tobytes(), nq4.tobytes(), A.astype(np.uint8).tobytes(), Bq.astype(np.uint8).tobytes(),
             pad4(idx.astype(np.uint16).tobytes()), uvq.tobytes(), pad4(jpeg)]
    views, off = [], 0
    for k, p in enumerate(parts):
        v = {"buffer": 0, "byteOffset": off, "byteLength": len(jpeg) if k == 6 else len(p)}
        if k == 1:
            v["byteStride"] = 4
        if k != 6:
            v["target"] = 34963 if k == 4 else 34962
        views.append(v); off += len(p)
    gltf = {
        "asset": {"version": "2.0", "generator": "so-lunar-water-viewer tools/build_tiles.py"},
        "extensionsUsed": ["KHR_mesh_quantization"], "extensionsRequired": ["KHR_mesh_quantization"],
        "scene": 0, "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "translation": [float(center[0]), float(center[2]), float(-center[1])]}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0, "NORMAL": 1, "_LAYERS_A": 2, "_LAYERS_B": 3,
                                                   "TEXCOORD_0": 5},
                                    "indices": 4, "material": 0}]}],
        "materials": [{"name": "LROC WAC mosaic", "pbrMetallicRoughness": {
            "baseColorTexture": {"index": 0}, "metallicFactor": 0, "roughnessFactor": 1}, "doubleSided": True}],
        "images": [{"bufferView": 6, "mimeType": "image/jpeg"}],
        "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 33071, "wrapT": 33071}],
        "textures": [{"sampler": 0, "source": 0}],
        "buffers": [{"byteLength": off}],
        "bufferViews": views,
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": n, "type": "VEC3",
             "min": pos.min(0).tolist(), "max": pos.max(0).tolist()},
            {"bufferView": 1, "componentType": 5120, "normalized": True, "count": n, "type": "VEC3"},
            {"bufferView": 2, "componentType": 5121, "normalized": True, "count": n, "type": "VEC4"},
            {"bufferView": 3, "componentType": 5121, "normalized": True, "count": n, "type": "VEC4"},
            {"bufferView": 4, "componentType": 5123, "count": int(idx.size), "type": "SCALAR"},
            {"bufferView": 5, "componentType": 5123, "normalized": True, "count": n, "type": "VEC2"},
        ],
    }
    js = pad4(json.dumps(gltf, separators=(",", ":")).encode(), b" ")
    binp = b"".join(parts)
    total = 12 + 8 + len(js) + 8 + len(binp)
    data = (struct.pack("<III", 0x46546C67, 2, total) + struct.pack("<II", len(js), 0x4E4F534A) + js +
            struct.pack("<II", len(binp), 0x004E4942) + binp)
    return data


def obb(P):
    u = P.mean(0); u /= np.linalg.norm(u)
    ref = np.array([1.0, 0, 0]) if abs(u[2]) > 0.9 else np.array([0, 0, 1.0])
    e = np.cross(ref, u); e /= np.linalg.norm(e)
    nn = np.cross(u, e)
    axes = [e, nn, u]
    lo = [float((P @ a).min()) for a in axes]; hi = [float((P @ a).max()) for a in axes]
    c = sum(a * (l + h) / 2 for a, l, h in zip(axes, lo, hi))
    half = [a * max((h - l) / 2, 1.0) for a, l, h in zip(axes, lo, hi)]
    return [round(float(v), 2) for v in list(c) + list(half[0]) + list(half[1]) + list(half[2])]


# ---------------------------------------------------------------- names
def load_names():
    z = zipfile.ZipFile(CACHE / "names" / "MOON_nomenclature_center_pts.zip")
    b = z.read("MOON_nomenclature_center_pts.dbf")
    nrec, hlen, rlen = struct.unpack("<xxxxIHH", b[:12])
    fields, off = [], 32
    while b[off] != 0x0D:
        fields.append((b[off:off + 11].split(b"\0")[0].decode(), b[off + 16])); off += 32
    out = []
    for r in range(nrec):
        rec = b[hlen + r * rlen: hlen + (r + 1) * rlen]
        if rec[:1] == b"*":
            continue
        pos, row = 1, {}
        for name, ln in fields:
            row[name] = rec[pos:pos + ln].decode("utf-8", "replace").strip(); pos += ln
        try:
            lat = float(row["center_lat"]); lon = float(row["center_lon"]); dia = float(row["diameter"] or 0)
        except ValueError:
            continue
        if lat > -78.0 or row.get("approval", "").lower().startswith("dropped"):
            continue
        lon = (lon + 180) % 360 - 180
        x, y = ll_to_xy(lat, lon)
        if abs(x) > B or abs(y) > B:
            continue
        out.append({"name": row["name"] or row["clean_name"], "lat": round(lat, 4), "lon": round(lon, 4),
                    "diameterKm": round(dia, 2), "type": row["type"]})
    out.sort(key=lambda f: -f["diameterKm"])
    return out


# ---------------------------------------------------------------- tileset
SCHEMA = {
    "id": "so_lunar_south_pole",
    "name": "Space Ocean lunar south pole water layers",
    "description": "Per-tile summaries of public NASA LRO data (LOLA, Diviner) for the lunar south pole.",
    "version": "1.1.0",
    "classes": {
        "tileset": {
            "name": "Tileset",
            "properties": {
                "title": {"type": "STRING", "semantic": "NAME", "description": "Title of this tileset."},
                "body": {"type": "STRING", "description": "Body the tiles describe."},
                "referenceRadiusM": {"type": "SCALAR", "componentType": "FLOAT64",
                                     "description": "Radius of the reference sphere for heights (m)."},
                "builtUtc": {"type": "STRING", "description": "When the tiles were built (UTC)."},
                "sources": {"type": "STRING", "array": True, "description": "Data sources, with links."},
            },
        },
        "tile": {
            "name": "Tile summary",
            "description": "Levels 0 to 5 cover the whole map; level 5 cells are 593.75 m. Levels 6 (296.875 m cells) and 7 (148.4375 m cells) exist only near the pole. On those two levels the elevation, slope, permanent shadow, Sun and Earth values of each cell are worked out from the LOLA 80 m and 120 m maps at that cell size. The Diviner product has about one value per 0.13 square km, so there each cell shows the Diviner triangle whose centre is nearest to it. The Diviner numbers in a tile summary are worked out from the 593.75 m cells on every level.",
            "properties": {
                "level": {"type": "SCALAR", "componentType": "UINT8", "description": "Quadtree level, 0 = the whole map. Levels 6 and 7 exist only near the pole."},
                "centerLatDeg": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Latitude of the tile centre (degrees)."},
                "centerLonDeg": {"type": "SCALAR", "componentType": "FLOAT32", "description": "East longitude of the tile centre (degrees)."},
                "widthKm": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Tile width on the map (km)."},
                "nearestFeature": {"type": "STRING", "description": "Nearest named feature (IAU) to the tile centre."},
                "nearestFeatureKm": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Distance from the tile centre to that feature's centre (km)."},
                "psrPercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Share of the tile that never sees the Sun (LOLA permanent shadow map), percent."},
                "coldTrapPercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Share where the yearly maximum surface temperature stays below 110 K, the usual cold-trap limit for water ice at the surface (Diviner), percent."},
                "iceSurfacePercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Share where Diviner's model says surface ice would lose less than 1 kg per square metre per billion years (a stricter test than 110 K), percent. The product's unexplained code -1, found only on ground colder than 102 K all year, is counted as surface ice."},
                "iceShallowPercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Share where buried water ice would pass that same Diviner test within the top 1 m, percent. Shows where ice can last, not proof that it is there."},
                "tmaxMeanK": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Average of the yearly maximum surface temperature (Diviner), kelvin."},
                "tmaxMinK": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Coldest yearly maximum temperature in the tile (Diviner), kelvin."},
                "sunMeanPercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Average share of time in sunlight over an 18.6-year cycle (LOLA), percent."},
                "sunMaxPercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Best-lit spot in the tile: share of time in sunlight at the best pixel of the LOLA 120 m map, percent."},
                "earthMeanPercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Average share of time the Earth is in view, for direct radio contact (LOLA), percent."},
                "earthMaxPercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Best spot in the tile for Earth in view: share of time at the best pixel of the LOLA 120 m map, percent."},
                "slopeMeanDeg": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Average slope over 160 m baselines from LOLA 80 m elevation, degrees."},
                "gentlePercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Share of the tile with slope under 10 degrees, percent."},
                "elevMinM": {"type": "SCALAR", "componentType": "FLOAT32", "semantic": "TILE_MINIMUM_HEIGHT", "description": "Lowest ground, metres above the 1737.4 km sphere."},
                "elevMaxM": {"type": "SCALAR", "componentType": "FLOAT32", "semantic": "TILE_MAXIMUM_HEIGHT", "description": "Highest ground, metres above the 1737.4 km sphere."},
            },
        },
    },
}


DIVINER_KEYS = {"cold_mean", "ice0_mean", "ice1_mean", "tmax_mean", "tmax_min"}


def tile_stats(cells, L, tx, ty, names_xy):
    """cells(key) returns the tile's cells of one input grid."""
    mean = lambda key: float(cells(key).mean())
    w = 2 * B / 2 ** L
    cx, cy = -B + (tx + 0.5) * w, B - (ty + 0.5) * w
    lat, lon = xy_to_ll(cx, cy)
    d = np.hypot(names_xy[:, 0] - cx, names_xy[:, 1] - cy)
    ni = int(np.argmin(d))
    r2 = lambda v: round(float(v), 2)
    return {
        "level": L, "centerLatDeg": round(float(lat), 4), "centerLonDeg": round(float(lon), 4), "widthKm": r2(w / 1000),
        "nearestFeature": NAMES[ni]["name"], "nearestFeatureKm": r2(d[ni] / 1000),
        "psrPercent": r2(100 * mean("psr_mean")), "coldTrapPercent": r2(100 * mean("cold_mean")),
        "iceSurfacePercent": r2(100 * mean("ice0_mean")), "iceShallowPercent": r2(100 * mean("ice1_mean")),
        "tmaxMeanK": r2(mean("tmax_mean")), "tmaxMinK": r2(cells("tmax_min").min()),
        "sunMeanPercent": r2(100 * mean("sun_mean")), "sunMaxPercent": r2(100 * cells("sun_max").max()),
        "earthMeanPercent": r2(100 * mean("earth_mean")), "earthMaxPercent": r2(100 * cells("earth_max").max()),
        "slopeMeanDeg": r2(mean("slope_mean")), "gentlePercent": r2(100 * mean("gentle_mean")),
        "elevMinM": r2(cells("elev_min").min()), "elevMaxM": r2(cells("elev_max").max()),
    }


NAMES = []


def put_bytes(path, data, dry):
    """Write data to path unless the file already holds the same bytes. True when it differs."""
    if path.exists() and path.stat().st_size == len(data) and path.read_bytes() == data:
        return False
    if not dry:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    return True


def put_text(path, text, dry):
    if path.exists() and path.read_text() == text:
        return False
    if not dry:
        path.write_text(text)
    return True


def main():
    global NAMES
    dry = "--dry-run" in sys.argv[1:]
    t_start = time.time()
    report = {"started_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    g, rasters, div = load_inputs(report)
    NAMES = load_names()
    names_xy = np.array([ll_to_xy(f["lat"], f["lon"]) for f in NAMES], np.float64)
    report["names"] = len(NAMES)
    photo = Photo()
    report["photo"] = check_photo(photo, g)
    print("photo check:", {k: report["photo"][k] for k in ("chosen_signs", "candidates")}, flush=True)
    if report["photo"]["candidates"]["%+.0f,%+.0f" % tuple(report["photo"]["chosen_signs"])]["corr_with_lola_sunlight"] < 0.3:
        raise SystemExit("The LROC mosaic does not line up with LOLA sunlight; stop and check its projection.")
    if (CACHE / "nac_avg.source.json").exists():
        nac = NacPhoto()
        report["photo_nac"] = check_nac(photo, nac)
        c = report["photo_nac"]["corr_with_wac_400m"]
        print("NAC check:", c, report["photo_nac"]["shade_difference_after_tone_table"], flush=True)
        # The two pictures are lit differently (one Sun angle against an average of many), so they agree
        # only so far (0.55 when built); what shows the placement is how far it beats every other way round.
        if c["as placed"] < 0.4 or c["as placed"] < max(v for kk, v in c.items() if kk != "as placed") + 0.25:
            raise SystemExit("The LROC NAC mosaic does not line up with the WAC picture; stop and check its placement.")
        photo.nac = nac
    else:
        report["photo_nac"] = "not used: data-cache/nac_avg.source.json is missing (run tools/fetch_nac.py)"
        print("NAC mosaic not in data-cache; tiles get the WAC picture only", flush=True)
    if (CACHE / "nac_psr.source.json").exists():
        psr = PsrPhoto()
        report["photo_psr"] = c = check_psr(photo, psr, g)
        print("shadow picture check:", c["corr_with_lola_permanent_shadow_593m"], c["share_of_permanent_shadow_filled"],
              c["share_of_pictured_ground_dark_in_other_pictures_160m"], flush=True)
        cc, sh = c["corr_with_lola_permanent_shadow_593m"], c["share_of_pictured_ground_dark_in_other_pictures_160m"]
        others = lambda d: max(v for kk, v in d.items() if kk not in ("as placed", "any ground inside 84S"))
        if cc["as placed"] < PSR_MIN_CORR or cc["as placed"] < others(cc) + PSR_MIN_LEAD:
            raise SystemExit("The LROC shadow mosaic does not follow the LOLA permanent shadow map; stop and check its placement.")
        if sh["as placed"] < PSR_MIN_DARK or sh["as placed"] < others(sh) + PSR_MIN_LEAD:
            raise SystemExit("The LROC shadow mosaic does not land on the dark ground of the other pictures; stop and check its placement.")
        photo.psr = psr
    else:
        report["photo_psr"] = "not used: data-cache/nac_psr.source.json is missing (run tools/fetch_psr.py)"
        print("shadow mosaic not in data-cache; permanently shadowed floors stay black", flush=True)

    # sanity: Shackleton's centre should be low and almost all in permanent shadow
    sh = next((f for f in NAMES if f["name"] == "Shackleton"), None)
    if sh:
        x, y = ll_to_xy(sh["lat"], sh["lon"])
        i, j = int((x + B) // CS), int((B - y) // CS)
        report["shackleton_check"] = {"lat": sh["lat"], "lon": sh["lon"], "elev_m": float(g["elev_mean"][j, i]),
                                      "psr_share": float(g["psr_mean"][j, i]), "tmax_K": float(g["tmax_mean"][j, i]),
                                      "rim_area_max_elev_m": float(g["elev_max"][max(j-12,0):j+13, max(i-12,0):i+13].max())}
        print("Shackleton check:", report["shackleton_check"], flush=True)

    lat = {L: level_lattice(g, L) for L in range(LEVELS)}
    split, ftiles = fine_tiles()
    fcells, flo, fine_notes = {}, {}, {}
    for L in sorted(FINE):
        fcells[L], lat[L], flo[L], fine_notes[L] = fine_cells(L, ftiles[L], rasters, div)
        print(f"level {L} cells done ({time.time()-t_start:.0f} s):", fine_notes[L], flush=True)
    del div
    print("lattices ready; writing tiles" + (" (dry run: nothing is written)" if dry else ""), flush=True)

    stats = {}
    by_level = {}
    wanted = set()

    def node(L, tx, ty):
        rel = f"tiles/{L}/{tx}/{ty}.glb"
        fine = L >= LEVELS
        # A fine tile can lie next to a level-5 tile, whose edge runs straight between vertices
        # 593.75 m apart, so its skirt hangs as deep as a level-5 skirt.
        skirt = CS if fine else max(300.0, lat[L]["spacing"])
        P, Nn, A, Bq, UV, idx = tile_mesh(lat[L], tx, ty, skirt)
        kids = L < LEVELS - 1 or (tx, ty) in split.get(L, ())
        if not fine:
            tex = TEX
        elif photo.nac is not None and reaches_south(L, tx, ty, NAC_EDGE_LAT):
            tex = INNER_TEX if kids else NAC_TEX
        else:
            tex = FINE[L]["tex"]
        jpeg = photo.tile_jpeg(L, tx, ty, tex)
        data = make_glb(P, Nn, A, Bq, UV, idx, jpeg)
        wanted.add(rel)
        bl = by_level.setdefault(L, {"tiles": 0, "glb_bytes": 0, "photo_jpeg_bytes": 0, "files_changed": 0, "photo_px": {}})
        bl["photo_px"][str(tex)] = bl["photo_px"].get(str(tex), 0) + 1
        bl["tiles"] += 1; bl["glb_bytes"] += len(data); bl["photo_jpeg_bytes"] += len(jpeg)
        bl["files_changed"] += int(put_bytes(ROOT / rel, data, dry))
        k = M // 2 ** L
        gs = (slice(ty * k, (ty + 1) * k), slice(tx * k, (tx + 1) * k))
        if fine:
            # LOLA numbers from the tile's own finer cells, Diviner numbers from the 593.75 m cells
            o = flo[L]
            fs = (slice(ty * N - o, (ty + 1) * N - o), slice(tx * N - o, (tx + 1) * N - o))
            cells = lambda key: g[key][gs] if key in DIVINER_KEYS else fcells[L][key][fs]
        else:
            cells = lambda key: g[key][gs]
        props = tile_stats(cells, L, tx, ty, names_xy)
        for kk, v in props.items():
            if isinstance(v, (int, float)):
                s = stats.setdefault(kk, [v, v]); s[0] = min(s[0], v); s[1] = max(s[1], v)
        t = {"boundingVolume": {"box": obb(P)},
             "geometricError": round(lat[L]["spacing"], 2) if kids else 0.0,
             "refine": "REPLACE", "content": {"uri": rel},
             "metadata": {"class": "tile", "properties": props}}
        if kids:
            t["children"] = [node(L + 1, 2 * tx + dx, 2 * ty + dy) for dy in (0, 1) for dx in (0, 1)]
        return t

    root = node(0, 0, 0)
    count = sum(v["tiles"] for v in by_level.values())
    total_bytes = sum(v["glb_bytes"] for v in by_level.values())
    jpeg_bytes = sum(v["photo_jpeg_bytes"] for v in by_level.values())

    # tiles of the finer levels left over from a build with other limits
    stale = [q for d in (ROOT / "tiles").iterdir() if d.is_dir() and d.name.isdigit() and int(d.name) >= LEVELS
             for q in d.rglob("*.glb") if q.relative_to(ROOT).as_posix() not in wanted]
    if not dry:
        for q in stale:
            q.unlink()
            q.with_name(q.name + ".js").unlink(missing_ok=True)

    built = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    tileset = {
        "asset": {"version": "1.1", "tilesetVersion": "1.1.0"},
        "extensionsUsed": ["3DTILES_ellipsoid"],
        "extensions": {"3DTILES_ellipsoid": {"body": "MOON", "radii": [R, R, R]}},
        "schema": SCHEMA,
        "metadata": {"class": "tileset", "properties": {
            "title": "Lunar south pole water layers (80S to the pole)",
            "body": "Moon", "referenceRadiusM": R, "builtUtc": built,
            "sources": [
                "LOLA polar elevation LDEM_80S_80M, NASA PDS Geosciences Node: https://pds-geosciences.wustl.edu/lro/lro-l-lola-3-rdr-v1/lrolol_1xxx/data/lola_gdr/polar/img/",
                "LOLA permanent shadow, sun and Earth visibility 75S 120 m (Mazarico et al. 2011, Icarus 211): https://pgda.gsfc.nasa.gov/products/69",
                "Diviner polar resource product, south (D. A. Paige, UCLA), NASA PDS: https://pds-geosciences.wustl.edu/lro/urn-nasa-pds-lro_diviner_derived1/data_derived_prp/",
                "IAU lunar feature names, USGS Gazetteer of Planetary Nomenclature: https://planetarynames.wr.usgs.gov/",
                "Photo texture: LROC WAC global mosaic, south polar stereographic 100 m (WAC_GLOBAL_P900S0000_100M v1.3), NASA/GSFC/Arizona State University, NASA PDS: https://data.lroc.im-ldi.com/lroc/view_rdr_product/WAC_GLOBAL_P900S0000_100M",
            ]}},
        "statistics": {"classes": {"tile": {"count": count, "properties": {
            k: {"min": v[0], "max": v[1]} for k, v in stats.items()}}}},
        "geometricError": round(2 * lat[0]["spacing"], 2),
        "root": root,
    }
    tjs = json.dumps(tileset, separators=(",", ":")).encode()

    fine_report = {}
    for L in sorted(FINE):
        fine_report[str(L)] = {"split_south_of_lat_deg": FINE[L]["limit"], "parents_split": len(split[L - 1]),
                               "photo_px_tiles": by_level[L]["photo_px"], **fine_notes[L]}
    fine_report["layers"] = ("Elevation, slope, permanent shadow, Sun and Earth: reduced from the LOLA 80 m and 120 m "
                             "rasters over each finer cell, the same way as level 5. Temperature and ice: each finer cell "
                             "takes the Diviner triangle whose centre is nearest to the cell centre. Tile summaries: LOLA "
                             "numbers from the tile's own cells, Diviner numbers from the 593.75 m cells.")
    low_changed = sum(v["files_changed"] for L, v in by_level.items() if L < LEVELS)
    report.update({"tiles": count, "glb_bytes": total_bytes, "photo_jpeg_bytes": jpeg_bytes, "tileset_json_bytes": len(tjs), "finished_utc": built,
                   "cell_size_m": CS, "levels": LEVELS + len(FINE), "vertices_per_tile_edge": N + 1,
                   "whole_map_levels": LEVELS, "finest_cell_size_m": 2 * B / (N * 2 ** max(FINE)),
                   "photo_px": {str(L): by_level[L]["photo_px"] for L in sorted(by_level)},
                   "by_level": {str(L): by_level[L] for L in sorted(by_level)},
                   "fine_levels": fine_report,
                   "tile_files_changed_levels_0_to_5": low_changed,
                   "tile_files_changed": sum(v["files_changed"] for v in by_level.values()),
                   "stale_fine_tiles_removed": len(stale),
                   "build_seconds": round(time.time() - t_start, 1)})
    # keys this build does not write (such as "heights" from tools/build_heights.py) are kept
    rp = ROOT / "build-report.json"
    if rp.exists():
        try:
            for k, v in json.loads(rp.read_text()).items():
                report.setdefault(k, v)
        except ValueError:
            pass
    for L in sorted(by_level):
        print(f"level {L}: {by_level[L]}", flush=True)
    print(json.dumps({k: report[k] for k in ("tiles", "glb_bytes", "tileset_json_bytes", "tile_files_changed_levels_0_to_5",
                                             "tile_files_changed", "stale_fine_tiles_removed", "build_seconds")}), flush=True)
    if dry:
        print("dry run: nothing was written", flush=True)
        return
    put_text(ROOT / "names.json", json.dumps(NAMES, indent=0), dry)
    put_text(ROOT / "names.js", "window.SO_NAMES=" + json.dumps(NAMES, separators=(",", ":")) + ";\n", dry)
    rp.write_text(json.dumps(report, indent=2))
    # tileset.json last, in one step, so a viewer never reads a tileset that names a missing tile
    tmp = ROOT / "tileset.json.tmp"
    tmp.write_bytes(tjs)
    os.replace(tmp, ROOT / "tileset.json")


if __name__ == "__main__":
    main()
