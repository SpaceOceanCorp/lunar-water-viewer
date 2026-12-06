"""Stream the Diviner south polar resource product from PDS and keep only the
columns the viewer needs, as a compact .npz. The 605 MB ASCII table is never
written to disk; its SHA-256 is computed while streaming and saved alongside.

Source: LRO Diviner Lunar Radiometer, Polar Resource Product (PRP), south,
D. A. Paige / UCLA, PDS Geosciences Node, urn:nasa:pds:lro_diviner_derived1.

Usage:  python -I tools/fetch_diviner.py data-cache
"""
import hashlib
import json
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np

URL = ("https://pds-geosciences.wustl.edu/lro/urn-nasa-pds-lro_diviner_derived1/"
       "data_derived_prp/dlre_prp_south.tab")
ROWS = 2_880_000


def main(out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    clon = np.empty(ROWS, np.float32)
    clat = np.empty(ROWS, np.float32)
    calt = np.empty(ROWS, np.float32)
    tavg = np.empty(ROWS, np.float32)
    tmax = np.empty(ROWS, np.float32)
    ice = np.empty(ROWS, np.float32)

    sha = hashlib.sha256()
    n = 0
    nbytes = 0
    t0 = time.time()
    req = urllib.request.Request(URL, headers={"User-Agent": "lunar-data-fetch/1.0"})
    with urllib.request.urlopen(req, timeout=120) as resp:
        header = resp.readline()
        sha.update(header)
        nbytes += len(header)
        for raw in resp:
            sha.update(raw)
            nbytes += len(raw)
            f = raw.split(b",")
            if len(f) != 15:
                continue
            clon[n] = float(f[9]); clat[n] = float(f[10]); calt[n] = float(f[11])
            tavg[n] = float(f[12]); tmax[n] = float(f[13]); ice[n] = float(f[14])
            n += 1
            if n % 500_000 == 0:
                print(f"{n:,} rows, {nbytes/1e6:.0f} MB, {time.time()-t0:.0f} s", flush=True)

    if n != ROWS:
        raise SystemExit(f"expected {ROWS} rows, got {n}")
    np.savez(out_dir / "diviner_prp_south.npz", clon=clon, clat=clat, calt=calt,
             tavg=tavg, tmax=tmax, ice=ice)
    meta = {"url": URL, "bytes": nbytes, "sha256": sha.hexdigest(), "rows": n,
            "fetched_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    (out_dir / "diviner_prp_south.source.json").write_text(json.dumps(meta, indent=2))
    print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main(Path(sys.argv[1] if len(sys.argv) > 1 else "data-cache"))
