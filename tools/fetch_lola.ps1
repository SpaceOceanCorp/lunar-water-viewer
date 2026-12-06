# Download the LOLA polar products and the IAU name list into data-cache\, then check SHA-256.
# Usage (from the project folder):  powershell -ExecutionPolicy Bypass -File tools\fetch_lola.ps1
# The Diviner table is fetched separately:  python -I tools/fetch_diviner.py data-cache

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # the progress bar makes Invoke-WebRequest very slow in PowerShell 5.1
$root  = Split-Path -Parent $PSScriptRoot
$cache = Join-Path $root 'data-cache'
New-Item -ItemType Directory -Force (Join-Path $cache 'names') | Out-Null

$pds = 'https://pds-geosciences.wustl.edu/lro/lro-l-lola-3-rdr-v1/lrolol_1xxx'
$files = @(
	@{ url = "$pds/data/lola_gdr/polar/img/ldem_80s_80m.img";                 out = 'ldem_80s_80m.img';                   sha = 'e6591eeea35402ca5e124ca00f5bf0774381a2d4fa919144b455d82b8ff65fdc' },
	@{ url = "$pds/data/lola_gdr/polar/img/ldem_80s_80m.lbl";                 out = 'ldem_80s_80m.lbl';                   sha = '107c7558cbf8832e4119d3c8c2b1b272623344275c85378a9b0e03c22876eb33' },
	@{ url = "$pds/extras/illumination/img/lpsr_75s_120m_201608.img";         out = 'lpsr_75s_120m_201608.img';           sha = 'f47c537432528ca6852e94d11c2c0ca08e2dcd972ef73d20ea2270ea8e6beff4' },
	@{ url = "$pds/extras/illumination/img/lpsr_75s_120m_201608.lbl";         out = 'lpsr_75s_120m_201608.lbl';           sha = '510fa0cacf894568ac900d8bf2cbacaf201800abcc86a87c7bb53b45bb574c73' },
	@{ url = "$pds/extras/illumination/img/avgvisib_75s_120m_201608.img";     out = 'avgvisib_75s_120m_201608.img';       sha = 'a354543b62871227a5066077f5ac61ed7e8dabd5268eb5a5aa4b147aa5bba61e' },
	@{ url = "$pds/extras/illumination/img/avgvisib_75s_120m_201608.lbl";     out = 'avgvisib_75s_120m_201608.lbl';       sha = '1b597f85822c20e349469c9499e7bd85a48efc3a23b9dd9d82b658e59192883c' },
	@{ url = "$pds/extras/illumination/img/avgvisib_75s_120m_201608_earth.img"; out = 'avgvisib_75s_120m_201608_earth.img'; sha = '443ad251a480dea19e96417dfcfe1cb87a91eb02ee158b262d78abe899258fff' },
	@{ url = "$pds/extras/illumination/img/avgvisib_75s_120m_201608_earth.lbl"; out = 'avgvisib_75s_120m_201608_earth.lbl'; sha = '86eabf4611eaf18c4e9b170b205d517b014ec9e694bc93c80d693caf7c0ca015' },
	@{ url = 'https://planetarynames.wr.usgs.gov/shapefiles/MOON_nomenclature_center_pts.zip'; out = 'names\MOON_nomenclature_center_pts.zip'; sha = '31991db3127fa5e8ae5d401732111ca8e9396d217d68c866da0a98ca9a046aaa' }
)

$bad = 0
foreach ($f in $files) {
	$path = Join-Path $cache $f.out
	if (-not (Test-Path $path)) {
		Write-Host "Downloading $($f.out)"
		Invoke-WebRequest -UseBasicParsing -Uri $f.url -OutFile $path
	}
	$got = (Get-FileHash -Algorithm SHA256 $path).Hash.ToLower()
	if ($got -eq $f.sha) { Write-Host "OK        $($f.out)" }
	else { Write-Host "MISMATCH  $($f.out)  got $got" -ForegroundColor Red; $bad++ }
}
if ($bad) { Write-Host "$bad file(s) differ from the copies this map was built from. NASA may have published a new version." -ForegroundColor Yellow; exit 1 }
Write-Host 'All files match.'
