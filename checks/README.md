# Checks

Reports from the two validators, run on the files in this repository.

| File | Tool | Result |
|---|---|---|
| `3d-tiles-validator-report.json` | CesiumGS 3d-tiles-validator 0.6.1, on `tileset.json` and its tile contents | 0 errors, 1 warning: `3DTILES_ellipsoid` is an extension the validator does not know |
| `gltf-validator-report.json` | Khronos glTF-Validator (npm `gltf-validator`), on 31 of the 2,997 tiles: `tiles/0/0/0.glb` plus every 97th tile | 0 errors, 0 warnings |

To run them again, from the repository folder:

```powershell
npx 3d-tiles-validator@0.6.1 --tilesetFile tileset.json --reportFile checks/3d-tiles-validator-report.json
```

The glTF check can also be run one tile at a time in the browser at https://github.khronos.org/glTF-Validator/.
