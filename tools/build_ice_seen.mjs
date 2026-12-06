// Build ice-seen.json and ice-seen.js: the permanently shadowed regions near the south pole where
// water ice was seen at the surface from orbit, for the part of the Moon the map covers.
//
// Source (checked against the SHA-256 it was built from):
//   Lemelin, M., Li, S., Mazarico, E., Siegler, M. A., Kring, D. A., and Paige, D. A. (2021),
//   "Database of water ice-bearing permanently shaded regions in the lunar south polar region",
//   version 1, Zenodo, doi:10.5281/zenodo.4646092, license CC BY 4.0. One row per shadowed region
//   that holds at least one water ice detection by the Moon Mineralogy Mapper (M3), with the count
//   of detections in it. The detections are those of Li et al. (2018), Proc. Natl. Acad. Sci.
//   115(36), 8907-8912, doi:10.1073/pnas.1802345115. The pixel list of that paper is not public,
//   so the regions stand in for the pixels: a mark is the center of a region, not the ice itself.
//   https://zenodo.org/records/4646092
//
// The file is a zipped shapefile. Its table (.dbf) gives the center, area and count of each region;
// its outlines (.shp) are used only to check each center against its own outline.
//
// Usage (from the project folder):  node tools/build_ice_seen.mjs
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const FILE = 'Lemelin_et_al_2021_PSJ_south_pole_volatiles_ROIs_supp.zip';
const URL_ZIP = 'https://zenodo.org/records/4646092/files/' + FILE + '?download=1';
const SHA256 = '8effb0e9e0fd1ece78b1a865e4562a4210a57e983bda3220ff1c1fcd32ce4b53';
const PAGE = 'https://zenodo.org/records/4646092';
const R = 1737.4, HALF = 304; // sphere radius and half side of the map square, km
const REGIONS = 169, DETECTIONS = 820; // totals stated in the paper, checked below

const res = await fetch( URL_ZIP, { headers: { 'User-Agent': 'so-lunar-water-viewer tools/build_ice_seen.mjs' } } );
if ( ! res.ok ) throw new Error( `${ res.status } ${ URL_ZIP }` );
const buf = Buffer.from( await res.arrayBuffer() );
const sha = createHash( 'sha256' ).update( buf ).digest( 'hex' );
if ( sha !== SHA256 ) throw new Error( `SHA-256 ${ sha } differs from the one this map was built from (${ SHA256 })` );

// the zip: read the central directory at the end, then each member where it says
function unzip( zip ) {

	let end = zip.length - 22;
	while ( end >= 0 && zip.readUInt32LE( end ) !== 0x06054b50 ) end --;
	if ( end < 0 ) throw new Error( 'not a zip file' );
	const files = {};
	let p = zip.readUInt32LE( end + 16 );
	for ( let i = 0, n = zip.readUInt16LE( end + 10 ); i < n; i ++ ) {

		if ( zip.readUInt32LE( p ) !== 0x02014b50 ) throw new Error( 'bad zip directory' );
		const method = zip.readUInt16LE( p + 10 ), packed = zip.readUInt32LE( p + 20 ), size = zip.readUInt32LE( p + 24 );
		const nameLen = zip.readUInt16LE( p + 28 ), extraLen = zip.readUInt16LE( p + 30 ), noteLen = zip.readUInt16LE( p + 32 );
		const at = zip.readUInt32LE( p + 42 ), name = zip.toString( 'utf8', p + 46, p + 46 + nameLen );
		const start = at + 30 + zip.readUInt16LE( at + 26 ) + zip.readUInt16LE( at + 28 );
		const raw = zip.subarray( start, start + packed );
		if ( method !== 0 && method !== 8 ) throw new Error( 'zip method ' + method + ' in ' + name );
		files[ name ] = method === 8 ? inflateRawSync( raw ) : raw;
		if ( files[ name ].length !== size ) throw new Error( 'wrong size for ' + name );
		p += 46 + nameLen + extraLen + noteLen;

	}
	return files;

}

const files = unzip( buf );
const member = ext => {

	const name = Object.keys( files ).find( k => k.toLowerCase().endsWith( ext ) );
	if ( ! name ) throw new Error( 'no ' + ext + ' in the zip' );
	return files[ name ];

};

// the table: dBASE, fixed-width text fields
const dbf = member( '.dbf' );
const fields = [];
for ( let p = 32, at = 1; dbf[ p ] !== 0x0d; p += 32 ) {

	fields.push( { name: dbf.toString( 'latin1', p, p + 11 ).replace( /\0.*$/, '' ), at, len: dbf[ p + 16 ] } );
	at += dbf[ p + 16 ];

}
const rows = [];
for ( let i = 0, n = dbf.readUInt32LE( 4 ), head = dbf.readUInt16LE( 8 ), len = dbf.readUInt16LE( 10 ); i < n; i ++ ) {

	const row = {}, p = head + i * len;
	for ( const f of fields ) row[ f.name ] = dbf.toString( 'utf8', p + f.at, p + f.at + f.len ).trim();
	rows.push( row );

}

// the outlines: polygons in meters, south polar stereographic on the 1737.4 km sphere, the map's own grid
const shp = member( '.shp' );
const shapes = [];
for ( let p = 100; p < shp.length; ) {

	const len = shp.readInt32BE( p + 4 ) * 2, q = p + 8;
	if ( shp.readInt32LE( q ) !== 5 ) throw new Error( 'outline ' + shapes.length + ' is not a polygon' );
	const box = [ 0, 1, 2, 3 ].map( k => shp.readDoubleLE( q + 4 + 8 * k ) );
	const nParts = shp.readInt32LE( q + 36 ), nPts = shp.readInt32LE( q + 40 );
	const starts = [];
	for ( let k = 0; k < nParts; k ++ ) starts.push( shp.readInt32LE( q + 44 + 4 * k ) );
	starts.push( nPts );
	const pts = q + 44 + 4 * nParts;
	// center of area of all rings (holes count as negative area)
	let a = 0, cx = 0, cy = 0;
	for ( let k = 0; k < nParts; k ++ ) for ( let j = starts[ k ]; j < starts[ k + 1 ] - 1; j ++ ) {

		const x0 = shp.readDoubleLE( pts + 16 * j ), y0 = shp.readDoubleLE( pts + 16 * j + 8 );
		const x1 = shp.readDoubleLE( pts + 16 * j + 16 ), y1 = shp.readDoubleLE( pts + 16 * j + 24 );
		const c = x0 * y1 - x1 * y0;
		a += c; cx += ( x0 + x1 ) * c; cy += ( y0 + y1 ) * c;

	}
	shapes.push( { box, cx: cx / ( 3 * a ), cy: cy / ( 3 * a ) } );
	p = q + len;

}

if ( rows.length !== REGIONS || shapes.length !== REGIONS ) throw new Error( `${ rows.length } rows and ${ shapes.length } outlines, expected ${ REGIONS }` );

// latitude, longitude in degrees to map x, y in km, and back
const toXY = ( lat, lon ) => {

	const rho = 2 * R * Math.tan( ( lat + 90 ) * Math.PI / 360 );
	return [ rho * Math.sin( lon * Math.PI / 180 ), rho * Math.cos( lon * Math.PI / 180 ) ];

};
const toLatLon = ( x, y ) => [ 2 * Math.atan( Math.hypot( x, y ) / ( 2 * R ) ) * 180 / Math.PI - 90, Math.atan2( x, y ) * 180 / Math.PI ];
const round = ( v, d ) => Math.round( v * 10 ** d ) / 10 ** d;

const regions = [], moved = [];
let total = 0, kept = 0;
rows.forEach( ( row, id ) => {

	let lat = + row.Latitude, lon = + row.Longitude;
	const n = + row.Count_M3, km2 = + row.Area_km2;
	if ( ! [ lat, lon, km2 ].every( Number.isFinite ) || ! Number.isInteger( n ) || n < 1 ) throw new Error( 'bad row ' + id );
	total += n;
	// the center in the table must fall inside the box around its own outline; where it does not,
	// the table is wrong for that row and the center of area of the outline is used in its place
	let [ x, y ] = toXY( lat, lon );
	const { box, cx, cy } = shapes[ id ];
	const off = x * 1000 < box[ 0 ] || x * 1000 > box[ 2 ] || y * 1000 < box[ 1 ] || y * 1000 > box[ 3 ];
	if ( off ) {

		const kmOff = Math.hypot( x - cx / 1000, y - cy / 1000 );
		const table = [ round( lat, 4 ), round( lon, 4 ) ];
		[ x, y ] = [ cx / 1000, cy / 1000 ];
		[ lat, lon ] = toLatLon( x, y );
		moved.push( { id, name: row.Name || undefined, tableLat: table[ 0 ], tableLon: table[ 1 ], lat: round( lat, 4 ), lon: round( lon, 4 ), kmFromOutlineCenter: round( kmOff, 1 ) } );

	}
	if ( Math.abs( x ) > HALF || Math.abs( y ) > HALF ) return;
	kept += n;
	const region = { id, lat: round( lat, 4 ), lon: round( lon, 4 ), n, km2: round( km2, 3 ) };
	if ( row.Name ) region.name = row.Name;
	if ( off ) region.pos = 'outline';
	regions.push( region );

} );
if ( total !== DETECTIONS ) throw new Error( `${ total } detections in the table, the paper states ${ DETECTIONS }` );

const out = {
	built: new Date().toISOString().slice( 0, 19 ) + 'Z',
	what: 'Permanently shadowed regions that hold at least one surface water ice detection by the Moon Mineralogy Mapper (M3): '
		+ 'id (row in the source table, from 0), center latitude and longitude in degrees (east positive), n (M3 detections in the region), '
		+ 'km2 (area of the region), name (crater name where the source gives one)',
	source: { page: PAGE, url: URL_ZIP, file: FILE, sha256: SHA256, license: 'CC BY 4.0, https://creativecommons.org/licenses/by/4.0/',
		citation: 'Lemelin, M., Li, S., Mazarico, E., Siegler, M. A., Kring, D. A., and Paige, D. A. (2021), Database of water ice-bearing permanently shaded regions in the lunar south polar region, version 1, Zenodo, doi:10.5281/zenodo.4646092',
		paper: 'Lemelin, M., et al. (2021), Framework for Coordinated Efforts in the Exploration of Volatiles in the South Polar Region of the Moon, Planet. Sci. J. 2(3), 103, doi:10.3847/PSJ/abf3c5',
		detections: 'Li, S., et al. (2018), Direct evidence of surface exposed water ice in the lunar polar regions, Proc. Natl. Acad. Sci. U.S.A. 115(36), 8907-8912, doi:10.1073/pnas.1802345115',
		changes: 'Rows outside the map square dropped; columns other than center, count, area and name dropped; numbers rounded; '
			+ 'rows listed under moved use the center of area of their own outline in place of the center in the table' },
	inSource: { regions: rows.length, detections: total },
	inMap: { regions: regions.length, detections: kept },
	moved,
	regions,
};
writeFileSync( new URL( '../ice-seen.json', import.meta.url ), JSON.stringify( out ) + '\n' );
writeFileSync( new URL( '../ice-seen.js', import.meta.url ), 'window.SO_ICE_SEEN=' + JSON.stringify( regions ) + ';\n' );
console.log( `${ regions.length } of ${ rows.length } regions inside the map, ${ kept } of ${ total } M3 detections, ${ moved.length } center(s) taken from the outline` );
