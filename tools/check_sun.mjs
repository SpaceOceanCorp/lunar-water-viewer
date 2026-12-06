// Check src/sun.js against NASA JPL Horizons: the Sun's sub-longitude and sub-latitude on the Moon
// (observer table quantity 15) every 3 days for a year, plus the worst difference.
// Usage (from the project folder):  node tools/check_sun.mjs [start YYYY-MM-DD]
import { subsolarPoint } from '../src/sun.js';

const start = process.argv[ 2 ] || '2026-01-01';
const stop = new Date( Date.parse( start + 'T00:00:00Z' ) + 365 * 86400000 ).toISOString().slice( 0, 10 );
const q = new URLSearchParams( {
	format: 'text', COMMAND: "'301'", CENTER: "'500@399'", MAKE_EPHEM: "'YES'", EPHEM_TYPE: "'OBSERVER'",
	START_TIME: `'${ start }'`, STOP_TIME: `'${ stop }'`, STEP_SIZE: "'3 d'", QUANTITIES: "'15'", CSV_FORMAT: "'YES'",
	TIME_TYPE: "'UT'", ANG_FORMAT: "'DEG'",
} );
const res = await fetch( 'https://ssd.jpl.nasa.gov/api/horizons.api?' + q, { headers: { 'User-Agent': 'so-lunar-water-viewer tools/check_sun.mjs' } } );
const text = await res.text();
const body = text.split( '$$SOE' )[ 1 ]?.split( '$$EOE' )[ 0 ];
if ( ! body ) {

	console.log( text.slice( 0, 2000 ) );
	process.exit( 1 );

}
const header = text.split( '$$SOE' )[ 0 ].split( '\n' ).filter( l => l.includes( 'Date__(UT)' ) ).pop();
console.log( 'Horizons columns:', header.trim() );
let worstLon = 0, worstLat = 0, n = 0;
for ( const line of body.trim().split( '\n' ) ) {

	const c = line.split( ',' ).map( s => s.trim() );
	const t = new Date( c[ 0 ].replace( /^(\d{4})-(\w{3})-(\d{2}) (\d{2}:\d{2})/, '$2 $3 $1 $4 UTC' ) );
	const nums = c.slice( 1 ).filter( s => s !== '' && ! isNaN( + s ) ).map( Number );
	const [ hLon, hLat ] = nums;
	const s = subsolarPoint( t );
	let dLon = ( ( s.lon - ( ( hLon + 540 ) % 360 - 180 ) ) + 540 ) % 360 - 180;
	const dLat = s.lat - hLat;
	worstLon = Math.max( worstLon, Math.abs( dLon ) ); worstLat = Math.max( worstLat, Math.abs( dLat ) ); n ++;
	if ( n <= 4 ) console.log( t.toISOString(), 'horizons', hLon.toFixed( 3 ), hLat.toFixed( 3 ), '| sun.js', s.lon.toFixed( 3 ), s.lat.toFixed( 3 ) );

}
console.log( `${ n } dates, worst difference: longitude ${ worstLon.toFixed( 3 ) } deg, latitude ${ worstLat.toFixed( 3 ) } deg` );
