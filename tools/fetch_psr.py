"""Download the LROC NAC south pole permanently shadowed region (PSR) mosaic, 10 m per pixel.

The product (NAC_POLE_PSR_SOUTH_STRETCH) is made of long-exposure NAC images of ground that never
sees the Sun, lit only by light reflected from nearby sunlit slopes. Each PSR is stretched on its
own to 8 bits, with a gamma of 1.5, and the mosaic covers only the PSRs plus 10 km around them,
from 80 S to the pole. Pixel codes, from its README:
  0 = no picture, 1 = too dark to measure, 2 = below the stored range, 3 = black ... 254 = white
  (the 99th percentile of that PSR), 255 = saturated.
The file is one 8-bit raster, 60,802 x 60,802 pixels after a 60,802-byte header, south polar
stereographic on the 1737.4 km sphere, top-left corner at x = -304,010 m, y = +304,010 m.

Writes data-cache/nac_psr_10m.npy (row 0 at the top, the file's own codes) and
data-cache/nac_psr.source.json (URL, size, ETag, SHA-256 of the image bytes and of each piece read).
About 3.7 GB, read in pieces of 4,096 rows; run it again to fetch only the pieces still missing.

Usage, from the repository folder:  python -I tools/fetch_psr.py
"""
import hashlib, json, re, sys, time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from fetch_nac import http, STORE, CACHE   # same polite, paced HTTP reader

FOLDER = "lunar_reconnaissance_orbiter/pds4/lroc/lro-l-lroc-5-rdr/LROLRC_2001/DATA/BDR/NAC_POLE/NAC_POLE_PSR_SOUTH/"
NAME = "NAC_POLE_PSR_SOUTH_STRETCH"
N = 60802                 # lines and samples
HEADER = 60802            # bytes before the image (PDS3 attached label)
SCALE = 10.0              # metres per pixel
CORNER = 304010.0         # the top-left corner is at (-CORNER, +CORNER)
ROWS = 4096               # rows per request


def main():
    CACHE.mkdir(exist_ok=True)
    xml = http(STORE + "?delimiter=/&prefix=" + FOLDER)[0].decode()
    items = dict((k.split("/")[-1], (int(s), e, m)) for k, m, e, s in re.findall(
        r"<Key>([^<]+)</Key><LastModified>([^<]+)</LastModified><ETag>&quot;([^&]+)&quot;</ETag>.*?<Size>(\d+)</Size>", xml))
    size, etag, modified = items[NAME + ".IMG"]
    if size != HEADER + N * N:
        raise SystemExit(f"{NAME}.IMG is {size} bytes, expected {HEADER + N * N}")
    url = STORE + FOLDER + NAME + ".IMG"
    label = http(STORE + FOLDER + NAME + ".xml")[0]
    for want in (b"<data_type>UnsignedByte</data_type>", b'<offset unit="byte">60802</offset>',
                 b'<cart:pixel_scale_x unit="m/pixel">10.0</cart:pixel_scale_x>',
                 b'<cart:upperleft_corner_x unit="m">304005.0</cart:upperleft_corner_x>'):
        if want not in label:
            raise SystemExit("the label has changed: " + want.decode())

    out_path = CACHE / "nac_psr_10m.npy"
    done_path = CACHE / "nac_psr.pieces.json"
    done = json.loads(done_path.read_text()) if done_path.exists() and out_path.exists() else {}
    if done.get("etag") != etag:
        done = {"etag": etag, "pieces": {}}
    out = np.lib.format.open_memmap(out_path, "r+" if done["pieces"] else "w+", np.uint8, (N, N))
    for r0 in range(0, N, ROWS):
        r1 = min(r0 + ROWS, N)
        if str(r0) in done["pieces"]:
            continue
        t0 = time.time()
        a, b = HEADER + r0 * N, HEADER + r1 * N
        data = http(url, (a, b))[0]
        out[r0:r1] = np.frombuffer(data, np.uint8).reshape(r1 - r0, N)
        out.flush()
        done["pieces"][str(r0)] = {"rows": [r0, r1], "byte_range": [a, b], "sha256": hashlib.sha256(data).hexdigest()}
        done_path.write_text(json.dumps(done))
        print(f"  rows {r0}-{r1}: {len(data) / 1e6:.0f} MB in {time.time() - t0:.0f} s", flush=True)

    h = hashlib.sha256()
    for r0 in range(0, N, ROWS):
        h.update(np.ascontiguousarray(out[r0:min(r0 + ROWS, N)]).tobytes())
    codes = np.bincount(out[::8, ::8].ravel(), minlength=256)
    meta = {
        "product": "LRO LROC NAC south pole permanently shadowed region mosaic, 8-bit stretch, 10 m per pixel (NAC_POLE_PSR_SOUTH_STRETCH)",
        "credit": "NASA/GSFC/Arizona State University",
        "citation": "Brown, H. M., et al. (2022), Lunar Polar Volatiles Conference, abstract 5033; Robinson, M. S., et al. (2010), Space Sci. Rev. 150, 81-124",
        "url": url, "file_size": size, "etag": etag, "last_modified": modified,
        "label_url": STORE + FOLDER + NAME + ".xml", "label_sha256": hashlib.sha256(label).hexdigest(),
        "image_sha256": h.hexdigest(),
        "pieces": [done["pieces"][k] for k in sorted(done["pieces"], key=int)],
        "grid": {"metres_per_pixel": SCALE, "pixels": N, "top_left_corner_m": [-CORNER, CORNER], "row0": "largest y"},
        "projection": "south polar stereographic, centre 90 S 0 E, sphere 1737400 m, x = rho sin(lon), y = rho cos(lon)",
        "codes": {"0": "no picture", "1": "too dark to measure", "2": "below the stored range", "3-254": "stretched per PSR, gamma 1.5",
                  "255": "saturated"},
        "share_with_picture_every_8th_pixel": round(float(codes[1:].sum() / codes.sum()), 4),
        "fetched_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    (CACHE / "nac_psr.source.json").write_text(json.dumps(meta, indent=1))
    print(f"wrote data-cache/nac_psr.source.json; {meta['share_with_picture_every_8th_pixel']:.1%} of the square has picture", flush=True)


if __name__ == "__main__":
    sys.exit(main())
