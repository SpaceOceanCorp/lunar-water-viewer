"""Build shadowcam.json and shadowcam.js: where ShadowCam's published mosaics of the south pole lie.

ShadowCam is NASA's camera on the Korea Pathfinder Lunar Orbiter (KPLO, Danuri). It is about 200 times
more sensitive than the LROC Narrow Angle Camera and sees the floors of permanently shadowed craters,
lit only by light reflected from nearby slopes, at about 2 m per pixel. Its science team publishes
mosaics of single shadowed regions in its PDS archive:
  controlled mosaics    https://pds.shadowcam.im-ldi.com/derived/cmosaic/   (tied to the LOLA heights)
  uncontrolled mosaics  https://pds.shadowcam.im-ldi.com/derived/umosaic/   (placed from the orbit alone)
Each comes as a Cloud Optimized GeoTIFF at full resolution, at 5 m and at 20 m, on the same south
polar stereographic grid as this map (1737.4 km sphere, x = rho sin(lon), y = rho cos(lon)).

The viewer does not show these pictures. It uses this index only to link a clicked spot to the
mosaics that cover it. The index keeps, for each south polar mosaic: its folder and name, its extent
in map metres, its pixel size, the first day of its pictures and the sizes of its files.

Reads (one request a second, cached in data-cache/shadowcam/ for 30 days):
  the two collection tables (the list of products), each mosaic's folder listing (file sizes) and
  each mosaic's own label (extent, pixel size, dates), plus one readme of each kind (its citation).

Usage (from the project folder):  python -I tools/build_shadowcam_index.py
"""
import json
import math
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "data-cache" / "shadowcam"
SITE = "https://pds.shadowcam.im-ldi.com/"
BASE = SITE + "derived/"
KINDS = {"c": "cmosaic", "u": "umosaic"}
UA = {"User-Agent": "map-data-fetch"}
GAP = 1.0                # seconds between requests
MAX_AGE = 30 * 86400     # cached answers older than this are fetched again
R = 1737400.0
HALF = 304000.0          # half side of the map square, m
_last = [0.0]


def get(url: str, cache: Path) -> str:
    """The text at url, from the cache when it is fresh, else fetched (paced, with retries)."""
    if cache.exists() and time.time() - cache.stat().st_mtime < MAX_AGE:
        return cache.read_text(encoding="utf-8")
    for k in range(8):
        time.sleep(max(0.0, _last[0] + GAP - time.time()))
        _last[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                text = r.read().decode("utf-8")
            cache.parent.mkdir(parents=True, exist_ok=True)
            cache.write_text(text, encoding="utf-8")
            return text
        except urllib.error.HTTPError as e:
            if e.code not in (429, 500, 502, 503, 504):
                raise
            wait = float(e.headers.get("Retry-After") or min(30 * 2 ** k, 600))
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            wait = min(10 * 2 ** k, 300)
        print(f"  waiting {wait:.0f} s before asking again for {url}", flush=True)
        time.sleep(wait)
    raise RuntimeError("no answer from " + url)


def one(pattern: str, text: str, what: str) -> str:
    m = re.search(pattern, text, re.S)
    if not m:
        raise ValueError("no " + what)
    return m.group(1).strip()


def latlon_xy(lat: float, lon: float):
    rho = 2 * R * math.tan(math.radians(90 + lat) / 2)
    return rho * math.sin(math.radians(lon)), rho * math.cos(math.radians(lon))


def size_bytes(s: str) -> int:
    """'2.0G' -> bytes, from an Apache folder listing (rounded there)."""
    m = re.fullmatch(r"([\d.]+)([KMG]?)", s.strip())
    if not m:
        raise ValueError("size " + s)
    return round(float(m.group(1)) * {"": 1, "K": 2 ** 10, "M": 2 ** 20, "G": 2 ** 30}[m.group(2)])


def citation(kind: str, product: str, folder: str) -> str:
    text = get(f"{BASE}{KINDS[kind]}/{folder}/{product}_readme.txt", CACHE / kind / f"{product}_readme.txt")
    block = one(r"When citing this product, use the following reference:\s*(.+?)\n\s*\n", text, "citation in the readme")
    return re.sub(r"\s+", " ", block)


def main() -> None:
    mosaics, skipped, cites = [], [], {}
    for kind, sub in KINDS.items():
        table = get(f"{BASE}collection_kplo-shadowcam_derived-{sub}.csv", CACHE / f"collection-{sub}.csv")
        names = sorted({m.group(1) for m in re.finditer(r"derived-" + sub + r":(shadowcam_\w+?)::", table)})
        south = []
        for n in names:
            m = re.fullmatch(r"shadowcam_[cu]mosaic_(.+?)_(p(\d{3})s(\d{4})_.+)", n)
            if m and not re.search(r"_\d+m$", n):
                south.append((n, m.group(1), m.group(2), -int(m.group(3)) / 10, int(m.group(4)) / 10))
        print(f"{sub}: {len(names)} products, {len(south)} south polar mosaics", flush=True)
        for i, (product, folder, tail, nlat, nlon) in enumerate(south):
            listing = get(f"{BASE}{sub}/{folder}/", CACHE / kind / f"{folder}.html")
            sizes = {f: size_bytes(s) for f, s in re.findall(
                r'href="([^"?/]+)">[^<]*</a></td><td[^>]*>[^<]*</td><td[^>]*>\s*([\d.]+[KMG]?)\s*</td>', listing)}
            full, five = f"{product}_cog.tif", f"{product}_5m_cog.tif"
            if full not in sizes:
                skipped.append({"product": product, "why": "no full resolution COG in its folder"})
                continue
            label = get(f"{BASE}{sub}/{folder}/{product}.xml", CACHE / kind / f"{product}.xml")
            if "Polar Stereographic" not in label:
                skipped.append({"product": product, "why": "not polar stereographic"})
                continue
            radius = float(one(r'a_axis_radius unit="m">([^<]+)<', label, "radius"))
            lat0 = float(one(r'latitude_of_projection_origin unit="deg">([^<]+)<', label, "projection origin"))
            lon0 = float(one(r'longitude_of_central_meridian unit="deg">([^<]+)<', label, "central meridian"))
            if radius != R or lat0 != -90 or lon0 != 0:
                skipped.append({"product": product, "why": f"grid differs: radius {radius}, origin {lat0}, meridian {lon0}"})
                continue
            res = float(one(r'pixel_resolution_x unit="m/pixel">([^<]+)<', label, "pixel size"))
            x0 = float(one(r'upperleft_corner_x unit="m">([^<]+)<', label, "corner x"))
            y0 = float(one(r'upperleft_corner_y unit="m">([^<]+)<', label, "corner y"))
            lines = int(one(r"<axis_name>Line</axis_name>\s*<elements>(\d+)<", label, "lines"))
            samples = int(one(r"<axis_name>Sample</axis_name>\s*<elements>(\d+)<", label, "samples"))
            start = one(r"<start_date_time>([^<]+)<", label, "start time")[:10]
            stop = one(r"<stop_date_time>([^<]+)<", label, "stop time")[:10]
            title = one(r"<title>([^<]+)<", label, "title")
            x1, y1 = x0 + samples * res, y0 - lines * res
            # the center in the name must fall inside the extent: a check of the grid convention
            cx, cy = latlon_xy(nlat, nlon)
            if not (x0 <= cx <= x1 and y1 <= cy <= y0):
                skipped.append({"product": product, "why": f"named center {nlat}, {nlon} is outside its own extent"})
                continue
            if x1 < -HALF or x0 > HALF or y0 < -HALF or y1 > HALF:
                skipped.append({"product": product, "why": "outside the map square"})
                continue
            if kind not in cites:
                cites[kind] = citation(kind, product, folder)
            name = re.sub(r"(\s+Crater)?\s+(un)?controlled mosaic.*$", "", title).strip()
            mosaics.append({"kind": kind, "folder": folder, "tail": tail, "title": title, "name": name,
                            "extent_m": [round(x0), round(y1), round(x1), round(y0)], "m_per_px": res,
                            "pictures": [start, stop], "bytes_full": sizes[full], "bytes_5m": sizes.get(five)})
            if (i + 1) % 25 == 0:
                print(f"  {i + 1} of {len(south)}", flush=True)
    mosaics.sort(key=lambda m: (m["kind"], m["folder"], m["tail"]))
    out = {
        "built": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "what": "ShadowCam mosaics of the south polar region that fall on the map: kind (c controlled, u uncontrolled), "
                "folder and tail (the product is shadowcam_<kind>mosaic_<folder>_<tail>), title, name (the title's place), extent_m "
                "[xmin, ymin, xmax, ymax] in south polar stereographic metres, m_per_px, pictures (first and last day), "
                "bytes_full and bytes_5m (sizes of the two Cloud Optimized GeoTIFFs, as the folder listing rounds them)",
        "source": {"archive": SITE, "credit": "NASA/KARI/Arizona State University",
                   "citations": {KINDS[k]: v for k, v in sorted(cites.items())},
                   "files": {k: f"{BASE}{v}/<folder>/shadowcam_{k}mosaic_<folder>_<tail>_cog.tif" for k, v in KINDS.items()}},
        "counts": {KINDS[k]: sum(m["kind"] == k for m in mosaics) for k in KINDS},
        "skipped": skipped,
        "mosaics": mosaics,
    }
    (ROOT / "shadowcam.json").write_text(json.dumps(out, indent=1) + "\n", encoding="utf-8")
    rows = [[m["kind"], m["folder"], m["tail"], *m["extent_m"], m["m_per_px"], m["pictures"][0],
             round(m["bytes_full"] / 2 ** 20), round((m["bytes_5m"] or 0) / 2 ** 20), m["name"]] for m in mosaics]
    (ROOT / "shadowcam.js").write_text("window.SO_SHADOWCAM=" + json.dumps(rows, separators=(",", ":")) + ";\n", encoding="utf-8")
    print(f"{len(mosaics)} mosaics ({out['counts']}), {len(skipped)} skipped")
    for s in skipped:
        print("  skipped", s["product"], ":", s["why"])
    return 0


if __name__ == "__main__":
    sys.exit(main())
