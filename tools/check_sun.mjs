// Check src/sun.js against NASA JPL Horizons: the points on the Moon with the Earth and with the Sun
// straight overhead (observer table quantities 14 and 15, seen from the Earth's centre) every 3 days
// for a year, plus the worst differences.
// Usage (from the project folder):  node tools/check_sun.mjs [start YYYY-MM-DD]
import { subsolarPoint, subEarthPoint } from '../src/sun.js';

const start = process.argv[ 2 ] || '2026-01-01';
const stop = new Date( Date.parse( start + 'T00:00:00Z' ) + 365 * 86400000 ).toISOString().slice( 0, 10 );
const q = new URLSearchParams( {
	format: 'text', COMMAND: "'301'", CENTER: "'500@399'", MAKE_EPHEM: "'YES'", EPHEM_TYPE: "'OBSERVER'",
	START_TIME: `'${ start }'`, STOP_TIME: `'${ stop }'`, STEP_SIZE: "'3 d'", QUANTITIES: "'14,15'", CSV_FORMAT: "'YES'",
	TIME_TYPE: "'UT'", ANG_FORMAT: "'DEG'",
} );
const res = await fetch( 'https://ssd.jpl.nasa.gov/api/horizons.api?' + q, { headers: { 'User-Agent': 'sun-position-check' } } );
const text = await res.text();
const body = text.split( '$$SOE' )[ 1 ]?.split( '$$EOE' )[ 0 ];
if ( ! body ) {

	console.log( text.slice( 0, 2000 ) );
	process.exit( 1 );

}
const header = text.split( '$$SOE' )[ 0 ].split( '\n' ).filter( l => l.includes( 'Date__(UT)' ) ).pop();
console.log( 'Horizons columns:', header.trim() );
const wrap = d => ( ( d + 540 ) % 360 ) - 180;
const worst = { sunLon: 0, sunLat: 0, earthLon: 0, earthLat: 0 };
let n = 0;
for ( const line of body.trim().split( '\n' ) ) {

	const c = line.split( ',' ).map( s => s.trim() );
	const t = new Date( c[ 0 ].replace( /^(\d{4})-(\w{3})-(\d{2}) (\d{2}:\d{2})/, '$2 $3 $1 $4 UTC' ) );
	const nums = c.slice( 1 ).filter( s => s !== '' && ! isNaN( + s ) ).map( Number );
	const [ eLon, eLat, sLon, sLat ] = nums;
	const s = subsolarPoint( t ), e = subEarthPoint( t );
	worst.sunLon = Math.max( worst.sunLon, Math.abs( wrap( s.lon - sLon ) ) );
	worst.sunLat = Math.max( worst.sunLat, Math.abs( s.lat - sLat ) );
	worst.earthLon = Math.max( worst.earthLon, Math.abs( wrap( e.lon - eLon ) ) );
	worst.earthLat = Math.max( worst.earthLat, Math.abs( e.lat - eLat ) );
	n ++;
	if ( n <= 4 ) console.log( t.toISOString(), '| Sun: horizons', wrap( sLon ).toFixed( 3 ), sLat.toFixed( 3 ), 'sun.js', s.lon.toFixed( 3 ), s.lat.toFixed( 3 ),
		'| Earth: horizons', wrap( eLon ).toFixed( 3 ), eLat.toFixed( 3 ), 'sun.js', e.lon.toFixed( 3 ), e.lat.toFixed( 3 ) );

}
console.log( `${ n } dates, worst difference. Sun overhead: longitude ${ worst.sunLon.toFixed( 3 ) } deg, latitude ${ worst.sunLat.toFixed( 3 ) } deg. ` +
	`Earth overhead: longitude ${ worst.earthLon.toFixed( 3 ) } deg, latitude ${ worst.earthLat.toFixed( 3 ) } deg` );
