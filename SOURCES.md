# Sources

All inputs are public. The files below are the exact copies this map was built from; `tools\fetch_lola.ps1` checks the same SHA-256 values.

## LOLA polar elevation

- Product: LOLA gridded polar elevation `LDEM_80S_80M` (80 m per pixel, south polar stereographic, 7600 x 7600, 16-bit; height = DN x 0.5 m above a 1737.4 km sphere).
- Dataset: LRO-L-LOLA-4-GDR-V1, archived in volume LROLOL_1XXX, NASA PDS Geosciences Node.
- Folder: https://pds-geosciences.wustl.edu/lro/lro-l-lola-3-rdr-v1/lrolol_1xxx/data/lola_gdr/polar/img/

| File | SHA-256 |
|---|---|
| `ldem_80s_80m.img` | `e6591eeea35402ca5e124ca00f5bf0774381a2d4fa919144b455d82b8ff65fdc` |
| `ldem_80s_80m.lbl` | `107c7558cbf8832e4119d3c8c2b1b272623344275c85378a9b0e03c22876eb33` |

## LOLA permanent shadow, sun and Earth visibility

- Products: permanent shadow map `LPSR_75S_120M_201608` and average visibility maps of the Sun `AVGVISIB_75S_120M_201608` and the Earth `AVGVISIB_75S_120M_201608_EARTH` (120 m per pixel, south polar stereographic, 7624 x 7624, 16-bit).
- Method: Mazarico, E., Neumann, G. A., Smith, D. E., Zuber, M. T., and Torrence, M. H. (2011), Illumination conditions of the lunar polar regions using LOLA topography, Icarus 211, 1066-1081.
- Also listed by NASA Goddard's Planetary Geodesy Data Archive: https://pgda.gsfc.nasa.gov/products/69
- Folder: https://pds-geosciences.wustl.edu/lro/lro-l-lola-3-rdr-v1/lrolol_1xxx/extras/illumination/img/

| File | SHA-256 |
|---|---|
| `lpsr_75s_120m_201608.img` | `f47c537432528ca6852e94d11c2c0ca08e2dcd972ef73d20ea2270ea8e6beff4` |
| `lpsr_75s_120m_201608.lbl` | `510fa0cacf894568ac900d8bf2cbacaf201800abcc86a87c7bb53b45bb574c73` |
| `avgvisib_75s_120m_201608.img` | `a354543b62871227a5066077f5ac61ed7e8dabd5268eb5a5aa4b147aa5bba61e` |
| `avgvisib_75s_120m_201608.lbl` | `1b597f85822c20e349469c9499e7bd85a48efc3a23b9dd9d82b658e59192883c` |
| `avgvisib_75s_120m_201608_earth.img` | `443ad251a480dea19e96417dfcfe1cb87a91eb02ee158b262d78abe899258fff` |
| `avgvisib_75s_120m_201608_earth.lbl` | `86eabf4611eaf18c4e9b170b205d517b014ec9e694bc93c80d693caf7c0ca015` |

## Diviner polar resource product, south

- Product: LRO Diviner Lunar Radiometer polar resource product (PRP), south, by D. A. Paige, UCLA. Each of its 2,880,000 rows is a triangle with center longitude, latitude and altitude, average and maximum temperature, and ice stability depth.
- Dataset: urn:nasa:pds:lro_diviner_derived1, NASA PDS Geosciences Node.
- File: https://pds-geosciences.wustl.edu/lro/urn-nasa-pds-lro_diviner_derived1/data_derived_prp/dlre_prp_south.tab
- Fetched 2026-12-06 02:00:59 UTC by `tools/fetch_diviner.py`: 604,800,210 bytes, SHA-256 `393deaa5d8925d45bb2ed608f937a824f5eae029c2558aad1d2da8206b83a62d`.
- Background: Paige, D. A., et al. (2010), Diviner Lunar Radiometer observations of cold traps in the Moon's south polar region, Science 330, 479-482.
- Ice depth codes as used here: 0 = stable at the surface; a positive value = depth in metres below which buried ice loses less than 1 kg per square metre per billion years; -999 = deeper than the model's 2.87 m. The code -1 is not explained in the product label; see README.md, "Data notes", for how this build reads it.

## LROC Wide Angle Camera mosaic (the photo layer)

- Product: LRO LROC WAC global morphology mosaic, south polar stereographic, 100 m per pixel, `WAC_GLOBAL_P900S0000_100M`, product version v1.3 (18,622 x 18,622 float32 reflectance, 90 S to 60 S, 1737.4 km sphere). NASA/GSFC/Arizona State University.
- Product page: https://data.lroc.im-ldi.com/lroc/view_rdr_product/WAC_GLOBAL_P900S0000_100M
- File: https://pds.lroc.im-ldi.com/data/LRO-L-LROC-5-RDR-V1.0/LROLRC_2001/DATA/BDR/WAC_GLOBAL/WAC_GLOBAL_P900S0000_100M.IMG
- `tools/fetch_wac.py` downloads only rows 6266 to 12355 (bytes 466,816,296 to 920,448,215, SHA-256 of that range `4c4275f06bd83980b5f9b7051b931bd10e05f6ba3e4f6d4f7919dd62045e7a57`) and keeps columns 6266 to 12355: the map square plus 4 pixels.
- In the tiles: every tile has a grayscale JPEG of its ground, 256 x 256 pixels on levels 0 to 5 (2.4 km per pixel on the whole-map tile, about 74 m on level 5). This mosaic is the picture north of 84 S and under the edge of the NAC mosaic below; brightness stretched as (value / 99.5th percentile) ^ 0.6. The build checks the picture's orientation against LOLA sunlight before writing it: the orientation used correlates at 0.42 and its reflectance in permanent shadow averages 0.0027 against 0.036 elsewhere, while the three mirrored orientations correlate at only 0.05 to 0.11 (`build-report.json`, "photo").

## LROC Narrow Angle Camera mosaic (the photo layer south of 84 S)

- Product: LRO LROC NAC south pole controlled mosaic, average pixel value, `NAC_POLE_SOUTH_CM_AVG`: 1 m per pixel, 84 S to 90 S, 40 files, south polar stereographic on the 1737.4 km sphere. Its label calls it "an average pixel value mosaic of a controlled mosaic" of 18,323 NAC images taken from 2009 to 2013, controlled with points tied to LOLA from 85 S to 90 S. NASA/GSFC/Arizona State University.
- Files read: the 40 pyramid TIFFs `NAC_POLE_SOUTH_CM_AVG_P*.PYR.TIF` (223.3 GB together) in https://pds.mcp.nasa.gov/data/store/img/lunar_reconnaissance_orbiter/pds4/lroc/lro-l-lroc-5-rdr/LROLRC_2001/EXTRAS/BROWSE/NAC_POLE/NAC_POLE_SOUTH_CM_AVG/ . Product labels: the same path with `DATA/BDR` in place of `EXTRAS/BROWSE`.
- `tools/fetch_nac.py` reads, with HTTP range requests, only the 8 m per pixel level of all 40 files and the 4 m per pixel level of the 4 files south of 88.5 S: 3.24 GB, fetched 2026-12-07 03:39 UTC. The byte range and SHA-256 of each of the 44 blocks read are in `build-report.json` ("photo_nac", "source", "blocks_read").
- In the tiles: south of 84 S the picture is the NAC mosaic, fading in over the first 6 km inside 84 S; north of that it is the WAC mosaic above. Tone: the NAC files' own 8-bit values times one gain (1.1364), fitted so that sunlit ground (the 60th to 99.5th percentile) is as bright as in the WAC picture. Tiles with no children get 1024 x 1024 pixels there: 9.3 m per pixel on level 6 and 4.6 m on level 7.
- Check: sampled every 400 m inside 84 S, the NAC picture as placed correlates with the WAC picture at 0.55; mirrored, turned or swapped it would be 0.04 to 0.15 (`build-report.json`, "photo_nac"). It covers 99.99% of the ground inside 84 S.
- Limits: the two mosaics are lit differently. The WAC mosaic is one Sun angle with long shadows; the NAC average of many images has few shadows, and only ground in permanent shadow stays black. Between about 84 S and 85 S, outside the controlled area, some ground (for example around 0 to 45 E and inside Amundsen crater) shows streaks that are in the mosaic itself.
- Cite: Robinson, M. S., et al. (2010), Lunar Reconnaissance Orbiter Camera (LROC) instrument overview, Space Sci. Rev. 150, 81-124, doi:10.1007/s11214-010-9634-2; and for the polar controlled mosaics, Archinal, B. A., et al. (2023), LPSC 54, abstract 2333.

## LROC long-exposure shadow mosaic (the photo layer on permanently shadowed floors)

- Product: LRO LROC NAC south pole permanently shadowed region mosaic, 8-bit stretch, `NAC_POLE_PSR_SOUTH_STRETCH`: 10 m per pixel, 60,802 x 60,802 pixels, 80 S to 90 S, south polar stereographic on the 1737.4 km sphere. NASA/GSFC/Arizona State University. Its readme: Narrow Angle Camera pictures taken with 20 to 80 times the normal exposure, calibrated, with lit ground (I/F 0.005 and over) cut out, kept only inside the LOLA permanently shadowed regions and 10 km around them, and stretched one region at a time (gamma 1.5), so the values are brightness within a region, not reflectance.
- File: https://pds.mcp.nasa.gov/data/store/img/lunar_reconnaissance_orbiter/pds4/lroc/lro-l-lroc-5-rdr/LROLRC_2001/DATA/BDR/NAC_POLE/NAC_POLE_PSR_SOUTH/NAC_POLE_PSR_SOUTH_STRETCH.IMG (3,696,944,006 bytes, SHA-256 of the image `492116fa3f2955070db427b35c795abc39012c1b8567b4c8901eeb1076ee441b`), with its label `NAC_POLE_PSR_SOUTH_STRETCH.xml`. A GeoTIFF of the same picture is in the same path under `EXTRAS/BROWSE` in place of `DATA/BDR`.
- `tools/fetch_psr.py` downloads the whole file in 15 pieces, one request at a time (fetched 2026-12-07 04:56 UTC); the byte range and SHA-256 of each piece are in `data-cache/nac_psr.source.json`. 7.4% of the map square has a picture in it.
- In the tiles: on ground the WAC and NAC pictures show darker than 18 of 255 the tile picture is this mosaic, fading out by 40, so it fills the black floors and leaves lit and gray ground as it was. Codes 1 (too dark to measure) and 2 count as black and 255 (saturated) as white; the stretched values 3 to 254 are shown from 14 to 120 of 255, darker than sunlit ground. Coarser tiles use 2 x 2 means of the picture, up to 640 m.
- Check (`build-report.json`, "photo_psr"): over the whole map, the share of each 593.75 m cell the mosaic covers correlates with the LOLA permanent shadow map at 0.45 as placed and 0.04 to 0.10 mirrored, turned or swapped. Inside 84 S, sampled every 160 m, 82% of the ground the mosaic covers is dark in the other pictures, against 40% to 51% for the other placements and 42% for any ground there. The mosaic fills 82% of the permanently shadowed ground inside 84 S and 51% between 84 S and 80 S; the rest has no long-exposure picture and stays black. Placement finer than that rests on the product itself; sample pictures of seven shadowed craters (Shackleton, de Gerlache, Sverdrup, Shoemaker, Haworth, Faustini and Cabeus) were looked at by eye.
- Limits: the floors are lit only by light reflected from nearby sunlit slopes, so their pictures are noisy, and their pixels were stretched 10 to 40 m long by the long exposures. Each region has its own stretch, so a floor's gray cannot be compared with sunlit ground or with another floor. The pictures were not tied to control points.
- Cite: Brown, H. M., Boyd, A. K., Cisneros, E., Sonke, A., Huft, A., and Robinson, M. S. (2022), Lunar Reconnaissance Orbiter Camera Permanently Shadowed Region Images: Updates to PSR Atlas and PSR Mosaics, Lunar Polar Volatiles Conference, abstract 5033.

## Links to sharper pictures (the spot report)

Clicking the ground lists, under "Sharper pictures", where the full-resolution pictures of that spot are kept. The viewer only links to them; it does not load them. The links are made by `src/sources.js` and checked by `tests/sources.test.mjs`.

- LROC QuickMap, https://quickmap.lroc.im-ldi.com/ , opened in its south polar stereographic view (`proj=27`) on a 6 km square around the spot (`prjExtent`, in the same map metres as this map). It shows every Narrow Angle Camera picture online.
- South of 84 S: the one of the 40 `NAC_POLE_SOUTH_CM_AVG` files (1 m per pixel, 2.8 to 7.4 GB) that covers the spot. The test checks the file named for spots every 0.0625 degrees of latitude and 0.37 degrees of longitude against the 40 real file names and the extents in their headers.
- On ground with any permanent shadow in its map cell: the LROC long-exposure shadow mosaic below (10 m per pixel, 2.68 GB) and the LROC Permanently Shadowed Region Atlas, https://lroc.im-ldi.com/atlases/psr .
- Also on that ground: up to three ShadowCam mosaics whose extent holds the spot, controlled ones first, then those whose middle is nearest the spot, each with its 5 m copy. An extent is the rectangle around a mosaic, so the spot can fall in a corner it has no picture of. ShadowCam is NASA's camera on the Korea Pathfinder Lunar Orbiter (Danuri); it sees into permanent shadow at 1.0 to 2.0 m per pixel, and sunlit ground is overexposed in it, so it is not listed for sunlit ground. Where no mosaic's extent holds a shadowed spot, the link is to the archive, https://pds.shadowcam.im-ldi.com/derived/ .

## ShadowCam mosaic index (`shadowcam.json`, `shadowcam.js`)

- Archive: ShadowCam PDS archive, https://pds.shadowcam.im-ldi.com/ , derived products `cmosaic` (controlled mosaics, tied to the LOLA heights) and `umosaic` (uncontrolled mosaics). NASA/KARI/Arizona State University.
- `tools/build_shadowcam_index.py` reads the two collection tables, each south polar mosaic's folder listing and its own label (one request a second), and keeps for each: its folder and name, its extent in map metres, its pixel size, the first day of its pictures and the sizes of its full-resolution and 5 m Cloud Optimized GeoTIFFs. It checks that each label uses the 1737.4 km sphere and the south polar stereographic grid of this map, and that the center written in the mosaic's name falls inside its extent.
- In the index: 364 mosaics on the map, 20 controlled and 344 uncontrolled, 1.0 to 2.0 m per pixel (most 1.6 to 2.0 m), pictures from 2023 on. 18 south polar mosaics lie outside the map square and are left out.
- Cite as each mosaic's readme asks. Controlled mosaics: Collins, W. M., et al. (2026), Photogrammetric Processing of Regional ShadowCam and LROC NAC Controlled Mosaics, Evaluation of Positional Accuracies, and Scientific Applications, Remote Sensing 18(3), 525, doi:10.3390/rs18030525 (some readmes cite instead Grieser, S. A., et al. (2025), ShadowCam Controlled Mosaics: A Valuable Data Product for High-Resolution Lunar Mapping, Lunar and Planetary Science Conference 56, abstract 2523). Uncontrolled mosaics: Grieser, S. A., et al. (2024), Investigation of Lunar Polar Regions Using ShadowCam Mosaics, 45th COSPAR Scientific Assembly, abstract B3.1-0010-24.

## Landings, impacts and planned landings

- Space Exploration History data by Olaf Frohn, `data/probes.js` at commit `00d5fa184ff3cbefa61f8827bd13f18ed9f15637`: https://github.com/ofrohn/seh/blob/00d5fa184ff3cbefa61f8827bd13f18ed9f15637/data/probes.js
- SHA-256 `c78ba0a8132a3369bd0eb425e479d798770aab8c4fe76b2bc150111e82f810a6`. BSD 3-Clause license, see `licenses/seh.LICENSE.txt`.
- Used for IM-1 Odysseus (80.13 S, 1.44 E), the Lunar Prospector, Chandrayaan-1 Moon Impact Probe and LCROSS impacts, Chandrayaan-5 / LUPEX (planned, 89.45 S, 222.85 E), and VIPER (Nobile crater, 2027) and Chandrayaan-4 (Mons Mouton, 2028), which the data places by name only, so they are pinned at the IAU feature center and marked approximate.
- IM-2 Athena: the intended landing site, 84.78 S, 29.13 E, from LROC (NASA/GSFC/Arizona State University), "IM-2 Landing Region": https://www.lroc.asu.edu/images/1401
- LCROSS plume water: Colaprete, A., et al. (2010), Detection of water in the LCROSS ejecta plume, Science 330, 463-468.

## NASA Artemis III candidate landing regions

- NASA news release, 28 October 2024, "NASA Provides Update on Artemis III Moon Landing Regions": https://www.nasa.gov/news-release/nasa-provides-update-on-artemis-iii-moon-landing-regions/
- The nine regions as NASA lists them: Peak near Cabeus B, Haworth, Malapert Massif, Mons Mouton Plateau, Mons Mouton, Nobile Rim 1, Nobile Rim 2, de Gerlache Rim 2, Slater Plain. NASA gives names, not outlines, so the map shows one pin per IAU feature they are named after (7 pins), at the feature center, marked approximate.

## Moonquake

- Apollo Seismic Event Catalog, NASA PDS Geosciences Node, shallow moonquake locations `nakamura_1979_sm_locations.csv`: https://pds-geosciences.wustl.edu/Lunar/urn-nasa-pds-apollo_seismic_event_catalog/
- SHA-256 `151307757fd66017c3e71dda2db27be4f27c58012a869b56763c0305d86759b5`.
- Nakamura, Y., et al. (1979), Shallow moonquakes: Depth, distribution and implications as to the present state of the lunar interior, Tenth Lunar and Planetary Science Conference, abstract 1316: https://www.lpi.usra.edu/meetings/lpsc1979/pdf/1316.pdf
- One event in the catalog falls inside the map square: 1973-03-13 07:56:30 UTC, 84 S, 134 W, magnitude 3.2. The catalog gives epicenters to the nearest degree, says they are less accurate than that, and assumes a 100 km depth.

## Heights for the shadows (`heights.png`)

- Made by `tools/build_heights.py` from the LOLA `LDEM_80S_80M` file above: heights averaged to a 2048 x 2048 grid of 296.875 m cells over the map square, from -7,287 m to +7,022 m.
- Compared with the nearest LOLA pixel: correlation 0.999997, median difference 2.7 m (`build-report.json`, "heights").
- The page uses it for true shadows, the skyline and year of sunlight at a clicked spot, and the height profile of the measure tool.

## Lunar Prospector hydrogen

- Product: Lunar Prospector neutron spectrometer hydrogen abundance in 0.5 degree bins, "Hydrogen_halfdeg", December 2001, NASA PDS Geosciences Node: https://pds-geosciences.wustl.edu/missions/lunarp/reduced_special.html
- File: https://pds-geosciences.wustl.edu/missions/lunarp/reduced/hydrogenhd.txt, SHA-256 `10b218a29a8998070863a7da91e173c91aea5fdd1fe3d61dd9063af90c1b8083`.
- `tools/build_hydrogen.mjs` keeps the bins from 90 S to 75 S in `hydrogen.json` and `hydrogen.js`.
- Feldman, W. C., et al. (2001), Evidence for water ice near the lunar poles, J. Geophys. Res. 106(E10), 23231-23251, doi:10.1029/2000JE001444.
- Each value blends ground tens of kilometres across. Hydrogen is a sign of water, not proof of it.

## Water ice seen at the surface

- Lemelin, M., Li, S., Mazarico, E., Siegler, M. A., Kring, D. A., and Paige, D. A. (2021), Database of water ice-bearing permanently shaded regions in the lunar south polar region, version 1, Zenodo, doi:10.5281/zenodo.4646092. License: CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
- File: `Lemelin_et_al_2021_PSJ_south_pole_volatiles_ROIs_supp.zip`, SHA-256 `8effb0e9e0fd1ece78b1a865e4562a4210a57e983bda3220ff1c1fcd32ce4b53`.
- Paper: Lemelin, M., et al. (2021), Framework for Coordinated Efforts in the Exploration of Volatiles in the South Polar Region of the Moon, Planet. Sci. J. 2(3), 103, doi:10.3847/PSJ/abf3c5.
- The detections are from the Moon Mineralogy Mapper on Chandrayaan-1: Li, S., et al. (2018), Direct evidence of surface exposed water ice in the lunar polar regions, Proc. Natl. Acad. Sci. U.S.A. 115(36), 8907-8912, doi:10.1073/pnas.1802345115 (cited only; nothing is copied from it).
- Changes made by `tools/build_ice_seen.mjs`: rows outside the map square dropped; columns other than center, detection count, area and name dropped; numbers rounded; one region (Wiechert J) placed at the center of its own outline, since the center in the table is 105 km from it.
- In the map: 160 of the 169 regions, holding 802 of the 820 detections. 86 of the 160 rest on a single detection. A ring marks the middle of a region, not the icy spots.
- `ice-seen.json` and `ice-seen.js` keep the CC BY 4.0 license of this database. The Apache License 2.0 of this repository does not cover them.

## Sun position

- `src/sun.js` follows J. Meeus, Astronomical Algorithms, 2nd ed. (1998), chapter 53, with the Sun of chapter 25 and the main Moon terms of chapter 47.
- `tools/check_sun.mjs` compares it with NASA JPL Horizons (https://ssd.jpl.nasa.gov/horizons/, observer quantity 15, the Sun's sub-longitude and sub-latitude on the Moon): over 122 dates in 2026 the largest differences were 0.008 degrees in longitude and 0.027 degrees in latitude.
- True shadows: `tools/check_light.mjs` runs the page's own sunlight math on `heights.png` and compares it with the LOLA permanent shadow map at 64,516 test points. They give the same answer at 99.1% of them (`checks/light-check.json`).

## Feature names

- IAU lunar feature names, from the USGS Gazetteer of Planetary Nomenclature: https://planetarynames.wr.usgs.gov/
- File: https://planetarynames.wr.usgs.gov/shapefiles/MOON_nomenclature_center_pts.zip
- SHA-256 `31991db3127fa5e8ae5d401732111ca8e9396d217d68c866da0a98ca9a046aaa` (this file is updated as names are approved, so a newer copy may differ).

## Software

- three.js 0.187.0 (MIT license).
- NASA-AMMOS 3DTilesRendererJS 0.5.4 (Apache 2.0 license).
- esbuild 0.28.2 to bundle `app.js`.
- NumPy, SciPy and Pillow for the build.

Space Ocean is not affiliated with or endorsed by NASA, the USGS, the IAU or any mission shown.
