"""Download the reduced levels of the LROC NAC south pole average mosaic that the map uses.

The mosaic (NAC_POLE_SOUTH_CM_AVG, 1 m per pixel, 84 to 90 S, 40 files, 223 GB as pyramid TIFFs)
is far too big to download whole. Each pyramid TIFF also holds the same picture at 2, 4, 8, 16 and
32 m per pixel, each level stored as one block of bytes, so this script reads only those blocks
with HTTP range requests:

  8 m per pixel from all 40 files  -> data-cache/nac_avg_8m.npy  (84 to 90 S)
  4 m per pixel from the 4 files of 88.5 to 90 S -> data-cache/nac_avg_4m.npy

Both outputs are raw 8-bit rasters in south polar stereographic metres on the 1737.4 km sphere,
row 0 at the top (largest y), described in data-cache/nac_avg.source.json together with the URL,
byte range, size and SHA-256 of every block read. 0 means no data.

Usage, from the repository folder:  python -I tools/fetch_nac.py
About 3 GB is downloaded. Run it again to fetch only what is missing.
"""
import hashlib, json, struct, sys, time, urllib.error, urllib.request
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data-cache"
PARTS = CACHE / "nac_parts"
STORE = "https://pds.mcp.nasa.gov/data/store/img/"
PREFIX = "lunar_reconnaissance_orbiter/pds4/lroc/lro-l-lroc-5-rdr/LROLRC_2001/EXTRAS/BROWSE/NAC_POLE/NAC_POLE_SOUTH_CM_AVG/"
UA = {"User-Agent": "map-data-fetch"}

GRIDS = {   # name: (metres per pixel, half width in metres, which files)
    "8m": (8, 182400, lambda name: True),
    "4m": (4, 45488, lambda name: "_P892S" in name),
}


GAP = 1.0          # seconds between requests
_last = [0.0]


def http(url, rng=None, tries=9):
    """GET (a byte range of) url. One request at a time, GAP seconds apart. After a refusal (429/503)
    waits as the server asks (Retry-After) or 1, 2, 4 ... 15 minutes."""
    headers = dict(UA)
    if rng:
        headers["Range"] = f"bytes={rng[0]}-{rng[1] - 1}"
    for k in range(tries):
        time.sleep(max(0.0, _last[0] + GAP - time.time()))
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=300) as r:
                data = r.read()
                if rng and len(data) != rng[1] - rng[0]:
                    raise IOError(f"short read {len(data)} of {rng[1] - rng[0]}")
                return data, dict(r.headers)
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504):
                raise SystemExit(f"{url}: HTTP {e.code}")
            ra = e.headers.get("Retry-After", "")
            wait = int(ra) if ra.isdigit() else min(60 * 2 ** k, 900)
            print(f"  HTTP {e.code}; waiting {wait} s", flush=True)
            time.sleep(wait)
        except (urllib.error.URLError, IOError, TimeoutError) as e:
            wait = min(10 * 2 ** k, 600)
            print(f"  retry in {wait} s after: {e}", flush=True)
            time.sleep(wait)
    raise SystemExit("giving up on " + url)


def listing():
    import re
    saved = PARTS / "listing.xml"
    if saved.exists() and time.time() - saved.stat().st_mtime < 7 * 86400:
        xml = saved.read_text()
    else:
        xml = http(STORE + "?delimiter=/&prefix=" + PREFIX)[0].decode()
        saved.write_text(xml)
    items = re.findall(r"<Key>([^<]+)</Key><LastModified>([^<]+)</LastModified><ETag>&quot;([^&]+)&quot;</ETag>.*?<Size>(\d+)</Size>", xml)
    pyr = [(k.split("/")[-1][:-len(".PYR.TIF")], m, e, int(s)) for k, m, e, s in items if k.endswith(".PYR.TIF")]
    if len(pyr) != 40 or "<IsTruncated>false" not in xml:
        raise SystemExit(f"expected 40 pyramid files in one listing, found {len(pyr)}")
    return sorted(pyr)


class Tiff:
    """Just enough TIFF reading for these files: tiled, uncompressed, 8-bit, GeoTIFF scale and tie point.
    Walks the chain of image directories (one per pyramid level) only as far as the levels wanted, reads
    each directory with one 32 KB request, and keeps what it found in nac_parts/<file>.levels.json."""
    T = {1: ("B", 1), 2: ("s", 1), 3: ("H", 2), 4: ("I", 4), 11: ("f", 4), 12: ("d", 8), 16: ("Q", 8)}
    NEED = (256, 257, 258, 259, 277, 322, 323, 324, 325, 33550, 33922)
    CHUNK = 32768

    def __init__(self, url, name, scales):
        self.url = url
        saved = PARTS / f"{name}.levels.json"
        if saved.exists():
            lv = json.loads(saved.read_text())
            if all(str(sc) in lv for sc in scales):
                self.levels = {int(k): {int(t): tuple(v) for t, v in d.items()} for k, d in lv.items()}
                return
        head, _ = http(url, (0, 16))
        self.bo = "<" if head[:2] == b"II" else ">"
        self.big = struct.unpack(self.bo + "H", head[2:4])[0] == 43
        off = struct.unpack(self.bo + "Q", head[8:16])[0] if self.big else struct.unpack(self.bo + "I", head[4:8])[0]
        self.levels, w0 = {}, None
        while off and len(self.levels) < len(scales):
            here = off
            chunk = http(url, (here, here + self.CHUNK))[0]
            entries, off = self.ifd(chunk)
            w = self.value(entries[256], chunk, here)[0]
            w0 = w0 or w
            for sc in scales:
                if sc not in self.levels and abs(w * sc - w0) < sc:      # this directory is the level of about sc m
                    tags = {t: self.value(e, chunk, here) for t, e in entries.items() if t in self.NEED}
                    if abs(tags[33550][0] / sc - 1) > 1e-3:
                        raise SystemExit(f"{name}: level {w} px wide is {tags[33550][0]} m, not {sc} m")
                    self.levels[sc] = tags
        if len(self.levels) < len(scales):
            raise SystemExit(f"{name}: levels {scales} not all found")
        saved.write_text(json.dumps({str(k): {str(t): list(v) for t, v in d.items()} for k, d in self.levels.items()}))

    def ifd(self, chunk):
        bo, big = self.bo, self.big
        n_fmt, n_len, esz, nxt_fmt = ("Q", 8, 20, "Q") if big else ("H", 2, 12, "I")
        cnt = struct.unpack(bo + n_fmt, chunk[:n_len])[0]
        end = n_len + cnt * esz
        entries = {}
        for i in range(cnt):
            e = chunk[n_len + i * esz: n_len + (i + 1) * esz]
            tag, typ = struct.unpack(bo + "HH", e[:4])
            n = struct.unpack(bo + ("Q" if big else "I"), e[4:12] if big else e[4:8])[0]
            entries[tag] = (typ, n, e[12:20] if big else e[8:12])
        nxt = struct.unpack(bo + nxt_fmt, chunk[end: end + (8 if big else 4)])[0]
        return entries, nxt

    def value(self, entry, chunk, chunk_at):
        typ, n, inline = entry
        bo = self.bo
        fmt, sz = self.T.get(typ, ("B", 1))
        if sz * n <= len(inline):
            raw = inline[:sz * n]
        else:
            at = struct.unpack(bo + ("Q" if self.big else "I"), inline)[0]
            if chunk_at <= at and at + sz * n <= chunk_at + len(chunk):   # already in the 32 KB read
                raw = chunk[at - chunk_at: at - chunk_at + sz * n]
            else:
                raw = http(self.url, (at, at + sz * n))[0]
        return raw.decode("latin-1") if typ == 2 else struct.unpack(bo + fmt * n, raw)


def place(img, x0, y0, sx, sy, gs, gh, out):
    """Resample one block onto the output grid, bilinear, at its exact scale and corner.
    Output pixels already filled are kept; a pixel is filled only where all four source pixels have picture."""
    h, w = img.shape
    n = out.shape[0]

    def axis(lo_m, step, count, centres):
        t = (centres - lo_m) / step - 0.5
        ok = (t >= -0.5) & (t < count - 0.5)
        t = np.clip(t, 0, count - 1)
        i0 = np.minimum(np.floor(t).astype(np.int64), count - 2)
        return ok, i0, (t - i0).astype(np.float32)

    c = np.arange(max(int((x0 + gh) // gs) - 1, 0), min(int((x0 + w * sx + gh) // gs) + 2, n))
    r = np.arange(max(int((gh - y0) // gs) - 1, 0), min(int((gh - y0 + h * sy) // gs) + 2, n))
    okc, u0, wu = axis(x0, sx, w, -gh + (c + 0.5) * gs)
    okr, v0, wv = axis(-y0, sy, h, -(gh - (r + 0.5) * gs))
    c, u0, wu = c[okc], u0[okc], wu[okc]
    r, v0, wv = r[okr], v0[okr], wv[okr]
    if not len(c) or not len(r):
        return 0
    filled = 0
    for k in range(0, len(r), 256):
        rr, vv, ww = r[k:k + 256], v0[k:k + 256], wv[k:k + 256, None]
        a, b = img[vv], img[vv + 1]
        a0, a1, b0, b1 = a[:, u0], a[:, u0 + 1], b[:, u0], b[:, u0 + 1]
        val = (a0 * (1 - wu) + a1 * wu) * (1 - ww) + (b0 * (1 - wu) + b1 * wu) * ww
        good = np.minimum(np.minimum(a0, a1), np.minimum(b0, b1)) > 0
        dst = out[rr[0]: rr[-1] + 1, c[0]: c[-1] + 1]
        put = good & (dst == 0)
        dst[put] = np.clip(np.rint(val[put]), 1, 255).astype(np.uint8)
        filled += int(put.sum())
    return filled


def fetch_level(name, tif, scale, grid, out, report):
    lv = tif.levels[scale]
    w, h = lv[256][0], lv[257][0]
    tw, th = lv[322][0], lv[323][0]
    spp = lv.get(277, (1,))[0]
    if lv[258][0] != 8 or lv.get(259, (1,))[0] != 1:
        raise SystemExit(f"{name}: expected 8-bit uncompressed tiles")
    offs, cnts = lv[324], lv[325]
    sx, sy = lv[33550][0], lv[33550][1]          # exact metres per pixel of this level
    x0, y0 = lv[33922][3], lv[33922][4]         # map position of the top-left corner of pixel (0, 0)
    a, b = min(offs), max(o + c for o, c in zip(offs, cnts))
    if sum(cnts) != b - a:
        raise SystemExit(f"{name}: the {scale} m level is not one block")
    part = PARTS / f"{name}_{scale}m.bin"
    if part.exists() and part.stat().st_size == b - a:
        data = part.read_bytes()
        print(f"  {name} {scale} m: already here", flush=True)
    else:
        t0 = time.time()
        data, hdr = http(tif.url, (a, b))
        part.write_bytes(data)
        print(f"  {name} {scale} m: {len(data) / 1e6:.1f} MB in {time.time() - t0:.0f} s", flush=True)
    img = np.zeros((h, w), np.uint8)
    nx = (w + tw - 1) // tw
    for i, (o, c) in enumerate(zip(offs, cnts)):
        tile = np.frombuffer(data, np.uint8, c, o - a).reshape(th, tw, spp)[:, :, 0]
        q, rem = divmod(i, nx)
        hh, ww = min(th, h - q * th), min(tw, w - rem * tw)
        img[q * th: q * th + hh, rem * tw: rem * tw + ww] = tile[:hh, :ww]
    gs, gh = grid
    filled = place(img.astype(np.float32), x0, y0, sx, sy, gs, gh, out)
    report.append({"file": name + ".PYR.TIF", "level_m": [sx, sy], "pixels": [w, h], "top_left_m": [x0, y0],
                   "byte_range": [a, b], "sha256": hashlib.sha256(data).hexdigest(),
                   "nonzero_share": round(float((img > 0).mean()), 4), "grid_pixels_filled": filled})


def main():
    CACHE.mkdir(exist_ok=True)
    PARTS.mkdir(exist_ok=True)
    files = listing()
    print(f"{len(files)} pyramid files listed", flush=True)
    outs = {}
    for g, (gs, gh, _) in GRIDS.items():
        n = 2 * gh // gs
        outs[g] = np.lib.format.open_memmap(CACHE / f"nac_avg_{g}.npy", "w+", np.uint8, (n, n))
    report = {g: [] for g in GRIDS}
    for name, modified, etag, size in files:
        url = STORE + PREFIX + name + ".PYR.TIF"
        tif = Tiff(url, name, [gs for gs, gh, want in GRIDS.values() if want(name)])
        for g, (gs, gh, want) in GRIDS.items():
            if want(name):
                fetch_level(name, tif, gs, (gs, gh), outs[g], report[g])
                report[g][-1].update({"url": url, "file_size": size, "etag": etag, "last_modified": modified})
    for g, (gs, gh, _) in GRIDS.items():
        outs[g].flush()
        cover = float((outs[g][::16, ::16] > 0).mean())
        print(f"{g}: {outs[g].shape[0]} px square, {cover:.1%} of it has picture", flush=True)
    meta = {
        "product": "LRO LROC NAC south pole controlled mosaic, average of all images (NAC_POLE_SOUTH_CM_AVG), 1 m per pixel, 84 to 90 S",
        "credit": "NASA/GSFC/Arizona State University",
        "citation": "Archinal, B. A., et al. (2023), LPSC 54, abstract 2333; Robinson, M. S., et al. (2010), Space Sci. Rev. 150, 81-124",
        "listing": STORE + "?delimiter=/&prefix=" + PREFIX,
        "projection": "south polar stereographic, centre 90 S 0 E, sphere 1737400 m, x = rho sin(lon), y = rho cos(lon)",
        "grids": {g: {"metres_per_pixel": gs, "half_width_m": gh, "file": f"nac_avg_{g}.npy",
                      "row0": "largest y", "no_data": 0,
                      "placement": "bilinear resample of each block at its own scale and corner; first block wins where they overlap",
                      "blocks": report[g]} for g, (gs, gh, _) in GRIDS.items()},
        "fetched_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    (CACHE / "nac_avg.source.json").write_text(json.dumps(meta, indent=1))
    print("wrote data-cache/nac_avg.source.json", flush=True)


if __name__ == "__main__":
    sys.exit(main())
