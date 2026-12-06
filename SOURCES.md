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

## Feature names

- IAU lunar feature names, from the USGS Gazetteer of Planetary Nomenclature: https://planetarynames.wr.usgs.gov/
- File: https://planetarynames.wr.usgs.gov/shapefiles/MOON_nomenclature_center_pts.zip
- SHA-256 `31991db3127fa5e8ae5d401732111ca8e9396d217d68c866da0a98ca9a046aaa` (this file is updated as names are approved, so a newer copy may differ).

## Software

- three.js 0.187.0 (MIT license).
- NASA-AMMOS 3DTilesRendererJS 0.5.4 (Apache 2.0 license).
- esbuild 0.28.2 to bundle `app.js`.
- NumPy for the build.

Space Ocean is not affiliated with or endorsed by NASA, the USGS or the IAU.
