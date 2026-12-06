// Build hydrogen.json and hydrogen.js: hydrogen measured from orbit by Lunar Prospector's neutron
// spectrometer, for the part of the Moon the map covers (90 to 75 degrees south).
//
// Source (checked against the SHA-256 it was built from):
//   NASA PDS Geosciences Node, Lunar Prospector reduced spectrometer data, special products,
//   "Hydrogen_halfdeg" of December 2001: hydrogenhd.txt, 0.5 x 0.5 degree bins over the whole Moon,
//   hydrogen in parts per million by weight (Feldman et al. 2001, J. Geophys. Res. 106, 23231-23251).
//   https://pds-geosciences.wustl.edu/missions/lunarp/reduced_special.html
//
// Usage (from the project folder):  node tools/build_hydrogen.mjs
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const URL_TXT = 'https://pds-geosciences.wustl.edu/missions/lunarp/reduced/hydrogenhd.txt';
const SHA256 = '10b218a29a8998070863a7da91e173c91aea5fdd1fe3d61dd9063af90c1b8083';
const PAGE = 'https://pds-geosciences.wustl.edu/missions/lunarp/reduced_special.html';
const LAT_TOP = - 75, STEP = 0.5, COLS = 720;
const ROWS = Math.round( ( LAT_TOP + 90 ) / STEP );

const res = await fetch( URL_TXT, { headers: { 'User-Agent': 'so-lunar-water-viewer tools/build_hydrogen.mjs' } } );
if ( ! res.ok ) throw new Error( `${ res.status } ${ URL_TXT }` );
const buf = Buffer.from( await res.arrayBuffer() );
const sha = createHash( 'sha256' ).update( buf ).digest( 'hex' );
if ( sha !== SHA256 ) throw new Error( `SHA-256 ${ sha } differs from the one this map was built from (${ SHA256 })` );

// rows are: lat min, lat max, lon min, lon max, ppm; row r here is the band starting at -90 + r/2,
// column c the bin starting at longitude -180 + c/2
const ppm = new Array( ROWS * COLS ).fill( null );
let lo = Infinity, hi = - Infinity;
for ( const line of buf.toString( 'latin1' ).split( /\r?\n/ ) ) {

	if ( ! line.trim() || line.startsWith( '#' ) ) continue;
	const p = line.split( ',' ).map( s => s.trim() );
	const lat = + p[ 0 ], lon = + p[ 2 ], v = + p[ 4 ];
	if ( ! ( lat < LAT_TOP ) ) continue;
	const r = Math.round( ( lat + 90 ) / STEP ), c = Math.round( ( lon + 180 ) / STEP );
	if ( ! Number.isFinite( v ) ) throw new Error( 'no value at ' + line );
	ppm[ r * COLS + c ] = Math.round( v * 10 ) / 10;
	lo = Math.min( lo, v ); hi = Math.max( hi, v );

}
if ( ppm.some( v => v === null ) ) throw new Error( 'some bins are missing' );

const out = {
	built: new Date().toISOString().slice( 0, 19 ) + 'Z',
	what: 'Hydrogen, parts per million by weight, Lunar Prospector neutron spectrometer, 0.5 degree bins',
	source: { page: PAGE, url: URL_TXT, sha256: SHA256, product: 'Lunar Prospector Hydrogen_halfdeg, December 2001',
		paper: 'Feldman, W. C., et al. (2001), Evidence for water ice near the lunar poles, J. Geophys. Res. 106(E10), 23231-23251, doi:10.1029/2000JE001444' },
	latStart: - 90, lonStart: - 180, step: STEP, rows: ROWS, cols: COLS, min: Math.round( lo * 10 ) / 10, max: Math.round( hi * 10 ) / 10,
	ppm,
};
writeFileSync( new URL( '../hydrogen.json', import.meta.url ), JSON.stringify( out ) + '\n' );
const { built, what, source, ...page } = out;
writeFileSync( new URL( '../hydrogen.js', import.meta.url ), 'window.SO_HYDROGEN=' + JSON.stringify( page ) + ';\n' );
console.log( `${ ROWS } x ${ COLS } bins, ${ out.min } to ${ out.max } ppm` );
