"""Build the Space Ocean lunar south pole tileset (3D Tiles 1.1).

Inputs (public NASA LRO data, see SOURCES.md), all in data-cache/:
  ldem_80s_80m.img                     LOLA elevation, 80 m/px, polar stereographic
  lpsr_75s_120m_201608.img             LOLA permanent shadow map, 120 m/px
  avgvisib_75s_120m_201608.img         LOLA average sun visibility, 120 m/px
  avgvisib_75s_120m_201608_earth.img   LOLA average Earth visibility, 120 m/px
  diviner_prp_south.npz                Diviner polar resource product (tools/fetch_diviner.py)
  wac_south_100m_crop.npy              LROC WAC south polar mosaic, 100 m/px (tools/fetch_wac.py)
  names/MOON_nomenclature_center_pts.zip  IAU lunar feature names (USGS Gazetteer)

Output (project root):
  tileset.json     3D Tiles 1.1 tileset: schema, tileset metadata, per-tile metadata,
                   statistics, 3DTILES_ellipsoid (Moon sphere, 1737.4 km)
  tiles/L/X/Y.glb  terrain mesh per tile (glTF 2.0, KHR_mesh_quantization normals and texture
                   coordinates, two custom per-vertex layer attributes, and a 256 x 256 grayscale
                   JPEG of the LROC WAC mosaic as the base color texture)
  names.json/.js   IAU feature names inside the map square
  build-report.json  checks run during the build

Usage:  python -I tools/build_tiles.py
To open index.html straight from disk afterwards, run  python -I tools/make_offline.py
"""
import io
import json
import math
import struct
import sys
import time
import zipfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data-cache"

R = 1737400.0            # reference sphere radius used by all LOLA/Diviner products (m)
B = 304000.0             # half-width of the map square in polar stereographic metres (80S at the axes)
LEVELS = 6               # quadtree levels 0..5
N = 32                   # cells per tile edge (33 x 33 vertices)
M = N * 2 ** (LEVELS - 1)  # 1024 cells across the map at the finest level (593.75 m)
CS = 2 * B / M           # finest cell size (m)
COLD_TRAP_K = 110.0      # annual max temperature below which water ice is stable at the surface
GENTLE_DEG = 10.0        # slope limit used for the "gentle ground" share
YSIGN = 1.0              # set by check_projection()
TEX = 256                # photo texture size per tile (pixels)
PHOTO_GAMMA = 0.6        # brightens the dark polar ground; 1.0 would be linear in reflectance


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

    def edges(self):
        """Pixel edge index of each finest-cell boundary, columns and rows."""
        k = np.arange(M + 1)
        xe = -B + k * CS
        cols = np.clip(np.rint(xe / self.scale + self.off + 0.5), 0, self.size).astype(np.int64)
        ye = B - k * CS
        rows = np.clip(np.rint(self.off + 0.5 - ye / self.scale), 0, self.size).astype(np.int64)
        return cols, rows

    def value(self, dn):
        return dn.astype(np.float32) * self.dn_scale + self.dn_off

    def sample(self, x, y):
        col = np.clip(np.rint(np.asarray(x) / self.scale + self.off), 0, self.size - 1).astype(np.int64)
        row = np.clip(np.rint(self.off - np.asarray(y) / self.scale), 0, self.size - 1).astype(np.int64)
        return self.value(self.mm[row, col])


def aggregate(r: Raster, fields, halo=0):
    """Walk the raster one finest-cell row at a time. `fields(block, valid_rows)` returns a
    dict of per-pixel float arrays; each is reduced over every cell as mean, min or max
    depending on the key suffix (_mean/_min/_max). Memory stays at a few cell rows."""
    cols, rows = r.edges()
    out = {}
    for ci in range(M):
        r0, r1 = rows[ci], rows[ci + 1]
        a0, a1 = max(r0 - halo, 0), min(r1 + halo, r.size)
        block = r.value(np.asarray(r.mm[a0:a1, cols[0]:cols[-1]]))
        res = fields(block, slice(r0 - a0, r0 - a0 + (r1 - r0)))
        c_idx = cols[:-1] - cols[0]
        for key, arr in res.items():
            if key not in out:
                out[key] = np.zeros((M, M), np.float32)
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
    for _ in range(50):
        if not e.any():
            break
        p = np.pad(np.where(e, 0, g), 1, mode="edge"); w = np.pad((~e).astype(np.float32), 1, mode="edge")
        s = sum(p[1 + dy:M + 1 + dy, 1 + dx:M + 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1))
        c = sum(w[1 + dy:M + 1 + dy, 1 + dx:M + 1 + dx] for dy in (-1, 0, 1) for dx in (-1, 0, 1))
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

    def dem_fields(block, rows):
        gy, gx = np.gradient(block, 80.0)
        slope = np.degrees(np.arctan(np.hypot(gx, gy)))[rows]
        h = block[rows]
        return {"elev_mean": h, "elev_min": h, "elev_max": h, "slope_mean": slope,
                "gentle_mean": (slope < GENTLE_DEG).astype(np.float32)}
    g.update(aggregate(dem, dem_fields, halo=1))
    print(f"elevation + slope cells done ({time.time()-t0:.0f} s)", flush=True)

    g.update(aggregate(psr, lambda b, r: {"psr_mean": (b[r] >= 0.5).astype(np.float32)}))
    g.update(aggregate(sun, lambda b, r: {"sun_mean": b[r], "sun_max": b[r]}))
    g.update(aggregate(earth, lambda b, r: {"earth_mean": b[r], "earth_max": b[r]}))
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
    return g, dem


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

    def to_u8(self, v):
        return np.clip(np.rint(255 * np.clip(v / self.white, 0, 1) ** PHOTO_GAMMA), 0, 255).astype(np.uint8)

    def tile_jpeg(self, L, tx, ty):
        w = 2 * B / 2 ** L
        t = (np.arange(TEX) + 0.5) / TEX * w
        X, Y = np.meshgrid(-B + tx * w + t, B - ty * w - t)   # image row 0 = the tile's top (largest y)
        img = self.to_u8(self.sample(X.ravel(), Y.ravel(), w / TEX).reshape(TEX, TEX))
        buf = io.BytesIO()
        Image.fromarray(img, "L").save(buf, "JPEG", quality=82, optimize=True)
        return buf.getvalue()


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


def level_lattice(g, L):
    """Vertex lattice for level L: positions, normals and the two packed layer bytes."""
    f = 2 ** (LEVELS - 1 - L)
    cells = {}
    for key in ("elev_mean", "psr_mean", "sun_mean", "earth_mean", "slope_mean",
                "tmax_mean", "icedepth_mean", "icevalid_mean", "cold_mean", "ice0_mean"):
        a = g[key]
        for _ in range(int(math.log2(f))):
            a = coarsen(a, "mean")
        cells[key] = a
    m = M // f
    s = 2 * B / m
    k = np.arange(m + 1)
    X, Y = np.meshgrid(-B + k * s, B - k * s)  # row j = y decreasing, col i = x increasing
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

    c = {kk: corners(v) for kk, v in cells.items()}
    u8 = lambda v: np.clip(np.rint(v), 0, 255).astype(np.uint8)
    icecode = np.where(c["icevalid_mean"] >= 0.5, u8(c["icedepth_mean"] / 3.0 * 250), 255).astype(np.uint8)
    A = np.stack([u8(c["psr_mean"] * 255), u8(c["sun_mean"] * 255), u8(c["earth_mean"] * 255),
                  u8(c["slope_mean"] * 4)], -1)
    Bq = np.stack([u8(c["tmax_mean"] / 2), icecode, u8(c["cold_mean"] * 255), u8(c["ice0_mean"] * 255)], -1)
    return {"P": P, "N": nrm, "A": A, "B": Bq, "spacing": s}


# ---------------------------------------------------------------- glb
def pad4(b, fill=b"\0"):
    return b + fill * ((4 - len(b) % 4) % 4)


def tile_mesh(lat, tx, ty, skirt):
    i0, j0 = tx * N, ty * N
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


def write_glb(path, P, Nn, A, Bq, UV, idx, jpeg):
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
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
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
            "properties": {
                "level": {"type": "SCALAR", "componentType": "UINT8", "description": "Quadtree level, 0 = the whole map."},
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
                "sunMaxPercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Best-lit spot in the tile: share of time in sunlight (LOLA, about 594 m cells), percent."},
                "earthMeanPercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Average share of time the Earth is in view, for direct radio contact (LOLA), percent."},
                "earthMaxPercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Best spot in the tile for Earth in view (LOLA, about 594 m cells), percent."},
                "slopeMeanDeg": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Average slope over 160 m baselines from LOLA 80 m elevation, degrees."},
                "gentlePercent": {"type": "SCALAR", "componentType": "FLOAT32", "description": "Share of the tile with slope under 10 degrees, percent."},
                "elevMinM": {"type": "SCALAR", "componentType": "FLOAT32", "semantic": "TILE_MINIMUM_HEIGHT", "description": "Lowest ground, metres above the 1737.4 km sphere."},
                "elevMaxM": {"type": "SCALAR", "componentType": "FLOAT32", "semantic": "TILE_MAXIMUM_HEIGHT", "description": "Highest ground, metres above the 1737.4 km sphere."},
            },
        },
    },
}


def tile_stats(g, L, tx, ty, names_xy):
    k = M // 2 ** L
    sl = (slice(ty * k, (ty + 1) * k), slice(tx * k, (tx + 1) * k))
    mean = lambda key: float(g[key][sl].mean())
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
        "tmaxMeanK": r2(mean("tmax_mean")), "tmaxMinK": r2(g["tmax_min"][sl].min()),
        "sunMeanPercent": r2(100 * mean("sun_mean")), "sunMaxPercent": r2(100 * g["sun_max"][sl].max()),
        "earthMeanPercent": r2(100 * mean("earth_mean")), "earthMaxPercent": r2(100 * g["earth_max"][sl].max()),
        "slopeMeanDeg": r2(mean("slope_mean")), "gentlePercent": r2(100 * mean("gentle_mean")),
        "elevMinM": r2(g["elev_min"][sl].min()), "elevMaxM": r2(g["elev_max"][sl].max()),
    }


NAMES = []


def main():
    global NAMES
    report = {"started_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    g, dem = load_inputs(report)
    NAMES = load_names()
    names_xy = np.array([ll_to_xy(f["lat"], f["lon"]) for f in NAMES], np.float64)
    report["names"] = len(NAMES)
    photo = Photo()
    report["photo"] = check_photo(photo, g)
    print("photo check:", {k: report["photo"][k] for k in ("chosen_signs", "candidates")}, flush=True)
    if report["photo"]["candidates"]["%+.0f,%+.0f" % tuple(report["photo"]["chosen_signs"])]["corr_with_lola_sunlight"] < 0.3:
        raise SystemExit("The LROC mosaic does not line up with LOLA sunlight; stop and check its projection.")
    jpeg_bytes = 0

    # sanity: Shackleton's centre should be low and almost all in permanent shadow
    sh = next((f for f in NAMES if f["name"] == "Shackleton"), None)
    if sh:
        x, y = ll_to_xy(sh["lat"], sh["lon"])
        i, j = int((x + B) // CS), int((B - y) // CS)
        report["shackleton_check"] = {"lat": sh["lat"], "lon": sh["lon"], "elev_m": float(g["elev_mean"][j, i]),
                                      "psr_share": float(g["psr_mean"][j, i]), "tmax_K": float(g["tmax_mean"][j, i]),
                                      "rim_area_max_elev_m": float(g["elev_max"][max(j-12,0):j+13, max(i-12,0):i+13].max())}
        print("Shackleton check:", report["shackleton_check"], flush=True)

    total_bytes, count = 0, 0
    stats = {}

    def node(L, tx, ty, lat):
        nonlocal total_bytes, count, jpeg_bytes
        rel = f"tiles/{L}/{tx}/{ty}.glb"
        skirt = max(300.0, lat[L]["spacing"])
        P, Nn, A, Bq, UV, idx = tile_mesh(lat[L], tx, ty, skirt)
        jpeg = photo.tile_jpeg(L, tx, ty)
        jpeg_bytes += len(jpeg)
        data = write_glb(ROOT / rel, P, Nn, A, Bq, UV, idx, jpeg)
        total_bytes += len(data); count += 1
        props = tile_stats(g, L, tx, ty, names_xy)
        for kk, v in props.items():
            if isinstance(v, (int, float)):
                s = stats.setdefault(kk, [v, v]); s[0] = min(s[0], v); s[1] = max(s[1], v)
        t = {"boundingVolume": {"box": obb(P)},
             "geometricError": 0.0 if L == LEVELS - 1 else round(lat[L]["spacing"], 2),
             "refine": "REPLACE", "content": {"uri": rel},
             "metadata": {"class": "tile", "properties": props}}
        if L < LEVELS - 1:
            t["children"] = [node(L + 1, 2 * tx + dx, 2 * ty + dy, lat) for dy in (0, 1) for dx in (0, 1)]
        return t

    lat = [level_lattice(g, L) for L in range(LEVELS)]
    print("lattices ready; writing tiles", flush=True)
    root = node(0, 0, 0, lat)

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
    (ROOT / "tileset.json").write_bytes(tjs)
    (ROOT / "names.json").write_text(json.dumps(NAMES, indent=0))
    (ROOT / "names.js").write_text("window.SO_NAMES=" + json.dumps(NAMES, separators=(",", ":")) + ";\n")
    report.update({"tiles": count, "glb_bytes": total_bytes, "photo_jpeg_bytes": jpeg_bytes, "tileset_json_bytes": len(tjs), "finished_utc": built,
                   "cell_size_m": CS, "levels": LEVELS, "vertices_per_tile_edge": N + 1})
    (ROOT / "build-report.json").write_text(json.dumps(report, indent=2))
    print(json.dumps({k: report[k] for k in ("tiles", "glb_bytes", "tileset_json_bytes")}), flush=True)


if __name__ == "__main__":
    main()
