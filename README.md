# Lunar South Pole Water Viewer

A Space Ocean research viewer of the Moon's south pole, from about 80 degrees south to the pole, built from public NASA Lunar Reconnaissance Orbiter (LRO) data. It shows where water ice can survive, where the Sun shines, where the Earth is in view, and where the ground is gentle, and it ranks areas that have ice and sunlight close together. It also shows the ground in LRO camera pictures, where spacecraft have landed or crashed near the pole, where missions plan to land, NASA's Artemis III candidate regions, and a moonquake the Apollo seismometers recorded.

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

1. **Color the map by:** pick a layer. **Photo (LRO camera)** shows the ground as LRO's cameras saw it: south of 84 S the Narrow Angle Camera mosaic, sharp to about 9 m (4.6 m south of 88.5 S); farther north the Wide Angle Camera mosaic (100 m); on the floors of permanently shadowed craters the Narrow Angle Camera's long-exposure pictures (10 m), brightened, since only light reflected from nearby slopes reaches them. Per-point layers (shadow, sunlight, Earth view, temperature, depth to stable ice, slope) color every spot on the ground. Per-tile layers color each tile by one of its metadata values.
2. **Click the ground** to read that spot and the summary of the tile it sits in. Hover any underlined word for what it means. Under **Sharper pictures** the report links to the full-resolution pictures of that spot where NASA and the camera teams keep them: LROC QuickMap opened at the spot, the 1 m Narrow Angle Camera mosaic file, and on shadowed ground the LROC shadow mosaic, the LROC Permanently Shadowed Region Atlas and the ShadowCam mosaics (about 2 m per pixel inside the shadow).
3. **Move around:** drag to turn, scroll or use the **+** and **−** buttons (bottom right of the map) to zoom toward or away from the middle of the view, and **Reset view** to go back above the pole.
4. **Find sites:** set how much buried ice, cold traps, sunlight, Earth view and gentle ground matter. Each tile about 19 km wide gets a score from 0 to 100, and the top ten are listed. Click one to fly there.
5. **Landings, plans and moonquakes:** pins for IM-1 Odysseus and IM-2 Athena; the Lunar Prospector, Chandrayaan-1 Moon Impact Probe and LCROSS impacts; the planned VIPER, Chandrayaan-4 and Chandrayaan-5 / LUPEX landings; NASA's nine Artemis III candidate regions (7 pins); and the 1973-03-13 shallow moonquake at 84 S, 134 W. Click a pin or a name in the list to fly there and read what it is, where the place comes from, and the ground there.
6. **Sun and shadows:** **Real Sun now** puts the Sun where it is at this minute, and **Play** runs the clock (1 hour to 3 days a second). Any date and time from 1950 to 2150 can be set. **True shadows** darken the ground that hills hide from the Sun, worked out on the page from the LOLA heights. The light can also be set by hand. **Height stretch** makes hills and craters up to 5 times taller; the heights in the readouts and the shadows stay true.
7. **A spot's sky and year:** clicking the ground also shows that spot's skyline with the Sun's and the Earth's paths, whether each is in view now, and over the next 12 months: the share of time in sunlight, the longest night, the longest sunlit spell and the share of time the Earth is in view.
8. **Ice seen from orbit:** rings mark the 160 permanently shadowed regions where the Moon Mineralogy Mapper saw water ice at the surface (Lemelin et al. 2021, Li et al. 2018). Bigger rings hold more detections.
9. **Hydrogen:** a color layer from the Lunar Prospector neutron spectrometer, a sign of water over areas tens of kilometres across.
10. **Tools above the map:** **Find a place** by name or by latitude and longitude; **Place names**; a latitude and longitude **Grid**; **Measure** for the distance, rise, slope and height profile between two points; **Share** for a link that opens the map exactly as it is (place, color, light and time), the device's share menu, and buttons for X, Facebook, LinkedIn, Reddit, Bluesky, WhatsApp, Telegram and email; **Save picture** for a PNG of the view with its credits; a scale bar.
11. **Take the tour:** eight short stops that set the map up and say what you are looking at.

The Share buttons are plain links. The page loads nothing from those sites; each one opens the site's own share page in a new tab only when clicked.

A high score means icy ground and a well-lit spot sit near each other in the same 19 km tile. It ranks areas, not landing spots, and it is not a mission planning tool.

Planned landings, the Artemis III regions and the moonquake are shown at approximate places, and each says why: NASA lists the Artemis III regions by name only, two planned landings are placed by crater or mountain name only, and the moonquake catalog gives whole degrees.

## What is in this folder

| Path | What it is |
|---|---|
| `index.html` | The viewer page (guide, controls, details panel). |
| `app.js` | The viewer code, bundled: three.js 0.187.0 and NASA-AMMOS 3DTilesRendererJS 0.5.4 plus `src/main.js`. |
| `tileset.json` | The 3D Tiles 1.1 tileset: schema, tileset metadata, per-tile metadata, statistics. |
| `tiles/L/X/Y.glb` | One glTF 2.0 terrain mesh per tile with its LRO camera picture, 2,997 tiles in 8 levels. |
| `tools/make_offline.py` | Writes script copies of the map files (not stored in the repository) so the page also works when opened from disk. |
| `heights.png` | LOLA heights on 296.875 m cells, for true shadows, the spot report and the measure tool. |
| `hydrogen.json`, `hydrogen.js` | Lunar Prospector hydrogen, 0.5 degree bins from 90 S to 75 S. |
| `ice-seen.json`, `ice-seen.js` | 160 regions with water ice seen at the surface (CC BY 4.0, see `NOTICE`). |
| `shadowcam.json`, `shadowcam.js` | Where ShadowCam's published mosaics of the south pole lie, for the Sharper pictures links. |
| `social-preview.jpg` | The picture social sites show when the page link is shared. |
| `tests/` | Unit tests for the map math, Sun, heights, spot report, hydrogen, PNG reading and the picture links (`npm test`). |
| `names.json`, `names.js` | 76 IAU feature names inside the map square. |
| `sites.json`, `sites.js` | 17 pins: landings, impacts, planned landings, Artemis III regions and the moonquake, each with its source. |
| `build-report.json` | Checks run during the build (see below). |
| `tools/` | Scripts that download the data and build the tileset (`fetch_lola.ps1`, `fetch_diviner.py`, `fetch_wac.py`, `fetch_nac.py`, `build_tiles.py`), the pins (`build_sites.mjs`), and check the Sun position (`check_sun.mjs`). |
| `src/` | Viewer source: `main.js` (the page), `sun.js` (where the Sun and Earth are over the Moon at a given time), `geo.js` (map projection), `heights.js` and `light.js` (heights and true shadows), `spot.js` (a spot's skyline and year), `tour.js` (the tour stops). |
| `tools/build_heights.py`, `tools/build_hydrogen.mjs`, `tools/build_ice_seen.mjs`, `tools/check_light.mjs` | Build `heights.png`, the hydrogen and ice files, and check the shadows against LOLA. |
| `SOURCES.md` | Data sources, file checksums and citations. |
| `fonts/` | Montserrat 400, 600 and 700 (Latin), the page font. |
| `checks/` | Full reports from the 3D Tiles and glTF validators. |
| `licenses/` | License texts for three.js (MIT), 3DTilesRendererJS (Apache 2.0), the Montserrat font (OFL 1.1) and the Space Exploration History data (BSD 3-Clause). |
| `LICENSE`, `NOTICE`, `CITATION.cff`, `.zenodo.json` | This repository's license, notice and how to cite it. |

## The tileset

- **Area:** a square 608 km on a side, centered on the south pole, in south polar stereographic coordinates on a 1737.4 km sphere (the reference all these LOLA and Diviner products use). Its edges reach about 80 degrees south at the middle of each side.
- **Quadtree:** 8 levels (0 to 7), 2,997 tiles. Levels 0 to 5 cover the whole map (1,365 tiles, cells down to 593.75 m). Level 6 (1,328 tiles, 296.875 m cells) and level 7 (304 tiles, 148.4375 m cells) cover only ground near the pole; `build-report.json` lists the limits. Each tile is 32 x 32 cells (33 x 33 vertices) plus a skirt that hides cracks between levels.
- **Meshes:** positions in metres relative to each tile's center (glTF node translation), normals and texture coordinates quantized with `KHR_mesh_quantization`, 16-bit indices.
- **Picture:** each tile's material has a grayscale JPEG base color texture. South of 84 S it is cut from the LROC NAC south pole mosaic (an average of 18,323 Narrow Angle Camera images), read at 8 m per pixel and at 4 m south of 88.5 S: tiles with no children there get 1024 x 1024 pixels, 9.3 m per pixel on level 6 and 4.6 m on level 7. Elsewhere it is cut from the LROC WAC south polar mosaic (100 m per pixel): 256 x 256 pixels on levels 0 to 5, about 74 m per pixel on level 5. The NAC picture fades in over 6 km inside 84 S. Between about 84 S and 85 S some ground shows streaks that are in the NAC mosaic itself. On ground both pictures show as black, the picture is the LROC long-exposure mosaic of the permanently shadowed regions (10 m per pixel), brightened and kept darker than sunlit ground; it fills 82% of the permanent shadow inside 84 S and 51% between 84 S and 80 S, and shows the seams between its long-exposure pictures. Any glTF viewer shows it.
- **Per-vertex layers:** two custom glTF attributes, 4 unsigned bytes each:
  - `_LAYERS_A` = permanent shadow share x 255, sunlight share x 255, Earth view share x 255, slope in degrees x 4.
  - `_LAYERS_B` = hottest yearly temperature in K / 2, depth to stable ice (0 to 250 = 0 to 3 m; 255 = not within reach), cold-trap share x 255, surface-ice share x 255.
- **Tile metadata (class `tile`):** level, center latitude and longitude, width, nearest named feature and its distance, permanent shadow %, cold trap %, ice at surface %, ice within 1 m %, mean and minimum hottest temperature, mean and best sunlight %, mean and best Earth view %, mean slope, gentle ground %, and minimum and maximum elevation (with the 3D Tiles semantics `TILE_MINIMUM_HEIGHT` and `TILE_MAXIMUM_HEIGHT`).
- **Tileset metadata (class `tileset`):** title, body, reference radius, build time, and the list of sources.
- **Statistics:** min and max of every numeric tile property, used for the color scales.

NASA-AMMOS 3DTilesRendererJS draws the meshes and reads `3DTILES_ellipsoid`. It does not read 3D Tiles 1.1 tile metadata yet (it logs "tiles versions at 1.1 or higher have limited support"), so the viewer reads the metadata from `tileset.json` itself.

## Checks

- **3D Tiles validator** (CesiumGS `3d-tiles-validator`) on `tileset.json` and its tile contents: 0 errors, 1 warning (`3DTILES_ellipsoid` is an extension the validator does not know). Report: `checks/3d-tiles-validator-report.json`.
- **glTF validator** (Khronos `gltf-validator`) on 31 sampled tiles from levels 0 to 7: 0 errors, 0 warnings. Report: `checks/gltf-validator-report.json`.
- **Unit tests:** `npm test` runs 84 tests of the map projection, the Sun and Earth positions, height reading, the spot report, the hydrogen lookup and PNG reading: all pass.
- **True shadows:** `tools/check_light.mjs` compares the page's sunlight math with the LOLA permanent shadow map at 64,516 points: the same answer at 99.1% of them (`checks/light-check.json`). In headless Edge at 2026-12-06 06:00 UTC, the floor of Shackleton reads dark and the ridge toward de Gerlache reads lit.
- **Opened from disk** (file://, after `tools/make_offline.py`) in headless Microsoft Edge with no special settings: all five scripts run, the names, pins, hydrogen and ice data load, the heights for true shadows load, and 222 tiles near Shackleton load with none failed.
- **Map projection:** 200,000 Diviner points have their own altitude. Compared with the LOLA elevation at the same spot, they agree with a correlation of 0.9996 and a median difference of 28 m. The opposite axis direction gives -0.29, so the orientation is confirmed.
- **Shackleton crater** (89.67 S, 129.78 E): floor at -2,781 m, fully in permanent shadow, hottest temperature 81.6 K; rim area up to +1,376 m.
- **Diviner coverage:** all 2,880,000 Diviner triangles fall inside the map square; no finest cell is empty.
- **Photo orientation:** in the build, the camera picture as placed correlates with LOLA sunlight at 0.42 (mirrored placements: 0.05 to 0.11), and permanently shadowed ground is dark in it (reflectance 0.0027 against 0.036 elsewhere). In the viewer, in two test views (41 and 46 tiles), the picture as mapped correlates with the tiles' own sunlight values at 0.63 and 0.57; flipped inside each tile it would be 0.22 to 0.46. The NAC picture, sampled every 400 m inside 84 S, correlates with the WAC picture at 0.55 as placed and 0.04 to 0.15 mirrored, turned or swapped (the two are lit differently, so they cannot agree fully). The long-exposure shadow mosaic covers ground that follows the LOLA permanent shadow map (0.45 as placed, 0.04 to 0.10 any other way round), and 82% of the ground it covers inside 84 S is dark in the other pictures (40% to 51% any other way round).
- **Sun position:** `tools/check_sun.mjs` compares `src/sun.js` with NASA JPL Horizons over 122 dates in 2026: largest differences 0.008 degrees in longitude and 0.027 degrees in latitude.
- **Pins:** `tools/build_sites.mjs` stops if either downloaded source file differs from the one checked here (SHA-256 in `SOURCES.md`). Every pin is inside the map square.
- **Height stretch:** in headless Edge, all shown tiles stretch to 4x and back to 1x, and the height read at IM-2 stays 5.31 km at both.
- **Sharper pictures:** in headless Edge, in the photo view, zoomed in at Shackleton, de Gerlache, Amundsen, the ridge at 89.45 S, 222.69 E and Mons Malapert, the tiles shown carry the 1024 x 1024 NAC pictures, drawn with 8x anisotropic filtering, and no tile fails.
- **Picture links and shadowed floors:** in headless Edge, in the photo view, the spot report at Shackleton and Faustini (permanent shadow) lists QuickMap, three ShadowCam mosaics of that crater, the LROC shadow mosaic, the LROC Permanently Shadowed Region Atlas and the right 1 m NAC file; at 85.3 S, 30 E (sunlit) QuickMap and the NAC file; at 82 S, 30 E QuickMap only. The filled floors of Faustini and Shoemaker show in the view, and no tile fails.

## Data notes

- The ice layers come from a **temperature model** (Diviner polar resource product). They show where water ice **can** last, by how deep you would dig before buried ice loses less than 1 kg per square metre per billion years. They are not proof that ice is there.
- The Diviner product marks ice depth as **-1** on 100,319 triangles, a code its label, format file and data guide do not explain (they describe only 0 and a code for depths beyond 2.87 m). The -1 follows a sharp temperature cut: every triangle with a yearly maximum of 101.299 K or less is -1, and every 0 starts at 101.301 K, with no overlap. So -1 marks the coldest ground in the product, colder than ground the product already calls stable at the surface. Colder ground cannot be less stable, so this build reads -1 under 110 K as 0 (stable at the surface). The count is in `build-report.json` and the note is in the tileset schema.
- Grid sizes differ: elevation 80 m, shadow and sunlight 120 m, Diviner temperature about 500 m, Lunar Prospector hydrogen about 15 km. All are averaged to the map cells: 593.75 m, 296.875 m on level 6 and 148.4375 m on level 7. On levels 6 and 7 each cell shows the nearest Diviner triangle, since Diviner has no finer data.
- **True shadows** are worked out in the browser from the LOLA heights (`heights.png`, 296.875 m cells) for the Sun's place at the chosen time. Shadows of anything smaller than that cell size are missing. Long-term sunlight and permanent shadow are in the sunlight and permanent shadow layers.
- The camera mosaic is made of many pictures taken with the Sun low over the horizon, so long shadows are part of it, and permanently shadowed ground is black. Seams between pictures show in places.

## Rebuild from the source data

Needs Python 3 with NumPy, and Node.js. From this folder in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File tools\fetch_lola.ps1
```

```powershell
python -I tools/fetch_diviner.py data-cache
```

```powershell
python -I tools/fetch_wac.py
```

```powershell
python -I tools/fetch_nac.py
```

```powershell
python -I tools/build_tiles.py
```

```powershell
node tools/build_sites.mjs
```

```powershell
npm install
```

```powershell
npm run build
```

`fetch_lola.ps1` downloads about 470 MB of LOLA images and the IAU name list into `data-cache\` and checks each file against the SHA-256 this map was built from. `fetch_diviner.py` streams the 605 MB Diviner table and keeps only the columns used (about 70 MB). `fetch_wac.py` downloads about 450 MB of the 1.39 GB camera mosaic, only the rows the map needs. `fetch_nac.py` downloads 3.24 GB of the 223 GB NAC mosaic files, only their 8 m and 4 m levels, one request at a time. `fetch_psr.py` downloads the 3.7 GB long-exposure shadow mosaic in 15 pieces. `build_shadowcam_index.py` rebuilds `shadowcam.json` and `shadowcam.js` from the ShadowCam archive's labels, one request a second. Python needs NumPy, SciPy and Pillow. The build takes a few minutes. Run `python -I tools/make_offline.py` afterwards if you want to open the page straight from disk.

`npm run build` bundles `app.js` and then adds a fingerprint of each script to its link in `index.html` (`tools/stamp_html.mjs`), for example `app.js?v=8be1f1c7fe`. Browsers keep files from GitHub Pages for 10 minutes, and a normal reload can fetch a new page but reuse old saved scripts. The fingerprint changes whenever a script changes, so a new page always gets its matching scripts.

## License and citation

The code, the build tools and the generated tileset in this repository are released under the Apache License 2.0 (`LICENSE`). The NASA and USGS source data are public; cite them as listed in `SOURCES.md`. The mission places and dates in `sites.json` and `sites.js` come from Olaf Frohn's Space Exploration History data under the BSD 3-Clause license; its copyright notice is in `licenses/seh.LICENSE.txt` and `NOTICE`. To cite this tileset or viewer, use `CITATION.cff` (GitHub shows it as "Cite this repository") or the Zenodo DOI [10.5281/zenodo.24884616](https://doi.org/10.5281/zenodo.24884616), which always points to the newest version (version 1.0.0 alone is [10.5281/zenodo.24884617](https://doi.org/10.5281/zenodo.24884617)).

## Credits

Data from NASA's Planetary Data System and NASA Goddard's Planetary Geodesy Data Archive. Camera pictures: LROC, NASA/GSFC/Arizona State University. Moonquake: Apollo Seismic Event Catalog, NASA PDS Geosciences Node. Mission places and dates: Space Exploration History data by Olaf Frohn. Artemis III regions: NASA. Feature names from the IAU, via the USGS Gazetteer of Planetary Nomenclature. See `SOURCES.md` for files and citations.

Space Ocean is not affiliated with or endorsed by NASA, the USGS, the IAU or any mission shown.
