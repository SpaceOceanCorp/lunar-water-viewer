# Lunar South Pole Water Viewer

A Space Ocean research viewer of the Moon's south pole, from about 80 degrees south to the pole, built from public NASA Lunar Reconnaissance Orbiter (LRO) data. It shows where water ice can survive, where the Sun shines, where the Earth is in view, and where the ground is gentle, and it ranks areas that have ice and sunlight close together.

The map is a standard **3D Tiles 1.1** tileset. Every tile carries its own summary numbers as tile metadata, described by a schema inside `tileset.json`, and the tileset sets the Moon's size with the `3DTILES_ellipsoid` extension.

## Open it

- **Online:** https://spaceoceancorp.github.io/lunar-water-viewer/
- **From a local web server:** download this repository (Code, then Download ZIP), extract it, and in PowerShell from that folder run:

```powershell
python -m http.server 8797 --bind 127.0.0.1
```

then open http://127.0.0.1:8797/ in a browser.
- **Straight from disk** (double-click `index.html`, no server): browsers block pages opened as files from reading other files, so first run this once in the extracted folder. It writes a small script copy of each map file next to it:

```powershell
python -I tools/make_offline.py
```

The page needs a browser with WebGL (any current Edge, Chrome, Firefox or Safari). The Montserrat font is included in `fonts/` (SIL Open Font License 1.1), so the page loads nothing from other sites.

## Use it

1. **Color the map by:** pick a layer. Per-point layers (shadow, sunlight, Earth view, temperature, depth to stable ice, slope) color every spot on the ground. Per-tile layers color each tile by one of its metadata values.
2. **Click the ground** to read that spot and the summary of the tile it sits in. Hover any underlined word for what it means.
3. **Move around:** drag to turn, scroll or use the **+** and **−** buttons (bottom right of the map) to zoom toward or away from the middle of the view, and **Reset view** to go back above the pole.
4. **Find sites:** set how much buried ice, cold traps, sunlight, Earth view and gentle ground matter. Each tile about 19 km wide gets a score from 0 to 100, and the top ten are listed. Click one to fly there.

A high score means icy ground and a well-lit spot sit near each other in the same 19 km tile. It ranks areas, not landing spots, and it is not a mission planning tool.

## What is in this folder

| Path | What it is |
|---|---|
| `index.html` | The viewer page (guide, controls, details panel). |
| `app.js` | The viewer code, bundled: three.js 0.187.0 and NASA-AMMOS 3DTilesRendererJS 0.5.4 plus `src/main.js`. |
| `tileset.json` | The 3D Tiles 1.1 tileset: schema, tileset metadata, per-tile metadata, statistics. |
| `tiles/L/X/Y.glb` | One glTF 2.0 terrain mesh per tile, 1,365 tiles in 6 levels. |
| `tools/make_offline.py` | Writes script copies of the map files (not stored in the repository) so the page also works when opened from disk. |
| `names.json`, `names.js` | 76 IAU feature names inside the map square. |
| `build-report.json` | Checks run during the build (see below). |
| `tools/` | Scripts that download the data and build the tileset. |
| `src/main.js` | Viewer source. |
| `SOURCES.md` | Data sources, file checksums and citations. |
| `fonts/` | Montserrat 400, 600 and 700 (Latin), the page font. |
| `checks/` | Full reports from the 3D Tiles and glTF validators. |
| `licenses/` | License texts for three.js (MIT), 3DTilesRendererJS (Apache 2.0) and the Montserrat font (OFL 1.1). |
| `LICENSE`, `NOTICE`, `CITATION.cff`, `.zenodo.json` | This repository's license, notice and how to cite it. |

## The tileset

- **Area:** a square 608 km on a side, centered on the south pole, in south polar stereographic coordinates on a 1737.4 km sphere (the reference all these LOLA and Diviner products use). Its edges reach about 80 degrees south at the middle of each side.
- **Quadtree:** 6 levels (0 to 5), 1,365 tiles. Each tile is 32 x 32 cells (33 x 33 vertices) plus a skirt that hides cracks between levels. The finest cells are 593.75 m.
- **Meshes:** positions in metres relative to each tile's center (glTF node translation), normals quantized with `KHR_mesh_quantization`, 16-bit indices.
- **Per-vertex layers:** two custom glTF attributes, 4 unsigned bytes each:
  - `_LAYERS_A` = permanent shadow share x 255, sunlight share x 255, Earth view share x 255, slope in degrees x 4.
  - `_LAYERS_B` = hottest yearly temperature in K / 2, depth to stable ice (0 to 250 = 0 to 3 m; 255 = not within reach), cold-trap share x 255, surface-ice share x 255.
- **Tile metadata (class `tile`):** level, center latitude and longitude, width, nearest named feature and its distance, permanent shadow %, cold trap %, ice at surface %, ice within 1 m %, mean and minimum hottest temperature, mean and best sunlight %, mean and best Earth view %, mean slope, gentle ground %, and minimum and maximum elevation (with the 3D Tiles semantics `TILE_MINIMUM_HEIGHT` and `TILE_MAXIMUM_HEIGHT`).
- **Tileset metadata (class `tileset`):** title, body, reference radius, build time, and the list of sources.
- **Statistics:** min and max of every numeric tile property, used for the color scales.

NASA-AMMOS 3DTilesRendererJS draws the meshes and reads `3DTILES_ellipsoid`. It does not read 3D Tiles 1.1 tile metadata yet (it logs "tiles versions at 1.1 or higher have limited support"), so the viewer reads the metadata from `tileset.json` itself.

## Checks

- **3D Tiles validator** (CesiumGS `3d-tiles-validator`) on `tileset.json` and its tile contents: 0 errors, 1 warning (`3DTILES_ellipsoid` is an extension the validator does not know). Report: `checks/3d-tiles-validator-report.json`.
- **glTF validator** (Khronos `gltf-validator`) on 16 sampled tiles: 0 errors, 0 warnings. Report: `checks/gltf-validator-report.json`.
- **Opened from disk** (file://, after `tools/make_offline.py`) in headless Microsoft Edge: tiles load with none failed, and the site list fills.
- **Map projection:** 200,000 Diviner points have their own altitude. Compared with the LOLA elevation at the same spot, they agree with a correlation of 0.9996 and a median difference of 28 m. The opposite axis direction gives -0.29, so the orientation is confirmed.
- **Shackleton crater** (89.67 S, 129.78 E): floor at -2,781 m, fully in permanent shadow, hottest temperature 81.6 K; rim area up to +1,376 m.
- **Diviner coverage:** all 2,880,000 Diviner triangles fall inside the map square; no finest cell is empty.

## Data notes

- The ice layers come from a **temperature model** (Diviner polar resource product). They show where water ice **can** last, by how deep you would dig before buried ice loses less than 1 kg per square metre per billion years. They are not proof that ice is there.
- The Diviner product marks ice depth as **-1** on 100,319 triangles, a code its label, format file and data guide do not explain (they describe only 0 and a code for depths beyond 2.87 m). The -1 follows a sharp temperature cut: every triangle with a yearly maximum of 101.299 K or less is -1, and every 0 starts at 101.301 K, with no overlap. So -1 marks the coldest ground in the product, colder than ground the product already calls stable at the surface. Colder ground cannot be less stable, so this build reads -1 under 110 K as 0 (stable at the surface). The count is in `build-report.json` and the note is in the tileset schema.
- Grid sizes differ: elevation 80 m, shadow and sunlight 120 m, Diviner temperature about 500 m. All are averaged to the 593.75 m map cells.
- The light sliders only help show the shape of the ground. Real sunlight and shadow are in the sunlight and permanent shadow layers.

## Rebuild from the source data

Needs Python 3 with NumPy, and Node.js. From this folder in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File tools\fetch_lola.ps1
```

```powershell
python -I tools/fetch_diviner.py data-cache
```

```powershell
python -I tools/build_tiles.py
```

```powershell
npm install
```

```powershell
npm run build
```

`fetch_lola.ps1` downloads about 470 MB of LOLA images and the IAU name list into `data-cache\` and checks each file against the SHA-256 this map was built from. `fetch_diviner.py` streams the 605 MB Diviner table and keeps only the columns used (about 70 MB). The build takes a few minutes. Run `python -I tools/make_offline.py` afterwards if you want to open the page straight from disk.

## License and citation

The code, the build tools and the generated tileset in this repository are released under the Apache License 2.0 (`LICENSE`). The NASA and USGS source data are public; cite them as listed in `SOURCES.md`. To cite this tileset or viewer, use `CITATION.cff` (GitHub shows it as "Cite this repository") or the Zenodo DOI [10.5281/zenodo.24884616](https://doi.org/10.5281/zenodo.24884616), which always points to the newest version (version 1.0.0 alone is [10.5281/zenodo.24884617](https://doi.org/10.5281/zenodo.24884617)).

## Credits

Data from NASA's Planetary Data System and NASA Goddard's Planetary Geodesy Data Archive. Feature names from the IAU, via the USGS Gazetteer of Planetary Nomenclature. See `SOURCES.md` for files and citations.

Space Ocean is not affiliated with or endorsed by NASA, the USGS or the IAU.
