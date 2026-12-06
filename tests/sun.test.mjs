// Tests for src/sun.js: the points on the Moon with the Sun and with the Earth straight overhead.
// The reference numbers below are fixed copies of NASA JPL Horizons output, so no network is needed
// here. tools/check_sun.mjs asks Horizons again for a whole year, and is run by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { subsolarPoint, subEarthPoint, sunAndEarth } from '../src/sun.js';
import { unitFromLatLon, dot, D2R } from '../src/geo.js';
import { wrap180 } from './helpers.mjs';

// JPL Horizons, target the Moon (301), seen from the Earth's center (500@399), observer table
// quantities 14 and 15, fetched 2026-12-06 with the same request as tools/check_sun.mjs:
// date (UT), then SunSub-LON, SunSub-LAT (the Sun overhead point) and ObsSub-LON, ObsSub-LAT (the
// Earth overhead point), in degrees, longitudes 0 to 360 east.
const HORIZONS = [
	[ '2026-01-01T00:00:00Z', 32.519634, - 1.346422, 358.716549, - 6.556142 ],
	[ '2026-02-15T00:00:00Z', 205.446020, - 0.384244, 355.865760, 4.635200 ],
	[ '2026-04-01T00:00:00Z', 17.357745, 0.893677, 4.549863, 2.343781 ],
	[ '2026-05-16T00:00:00Z', 188.368212, 1.480910, 356.475080, - 6.047042 ],
	[ '2026-06-30T00:00:00Z', 358.522546, 1.302164, 358.606162, 5.345533 ],
	[ '2026-08-14T00:00:00Z', 168.557093, 0.215116, 5.393667, 0.996912 ],
	[ '2026-09-28T00:00:00Z', 339.336539, - 0.911475, 355.792968, - 5.299328 ],
	[ '2026-11-12T00:00:00Z', 151.004891, - 1.554114, 1.384483, 5.997466 ],
	[ '2026-12-27T00:00:00Z', 323.849205, - 1.116668, 5.135362, - 0.591508 ],
];
const TOLERANCE_DEG = 0.05;

// every date whose longitude or latitude is farther than the tolerance from Horizons
function misses( where, lonAt, latAt ) {

	const out = [];
	for ( const row of HORIZONS ) {

		const p = where( new Date( row[ 0 ] ) );
		const dLon = wrap180( p.lon - row[ lonAt ] ), dLat = p.lat - row[ latAt ];
		if ( ! ( Math.abs( dLon ) <= TOLERANCE_DEG && Math.abs( dLat ) <= TOLERANCE_DEG ) ) {

			out.push( `${ row[ 0 ] }: longitude ${ p.lon } against ${ row[ lonAt ] } (off by ${ dLon }), latitude ${ p.lat } against ${ row[ latAt ] } (off by ${ dLat })` );

		}

	}
	return out;

}

test( 'the Sun overhead point agrees with JPL Horizons within 0.05 degrees on 9 dates through 2026', () => {

	assert.deepEqual( misses( subsolarPoint, 1, 2 ), [] );

} );

test( 'the Earth overhead point agrees with JPL Horizons within 0.05 degrees on 9 dates through 2026', () => {

	assert.deepEqual( misses( subEarthPoint, 3, 4 ), [] );

} );

test( 'sunAndEarth agrees exactly with subsolarPoint and subEarthPoint', () => {

	const dates = HORIZONS.map( row => new Date( row[ 0 ] ) );
	// and every 7 hours through two years from the start date the spot tests use
	const t0 = Date.parse( '2026-12-06T06:00:00Z' );
	for ( let k = 0; k < 2500; k ++ ) dates.push( new Date( t0 + k * 7 * 3600000 ) );
	for ( const d of dates ) {

		const both = sunAndEarth( d );
		assert.deepEqual( both.sun, subsolarPoint( d ), `Sun at ${ d.toISOString() }` );
		assert.deepEqual( both.earth, subEarthPoint( d ), `Earth at ${ d.toISOString() }` );

	}

} );

test( 'the answers have the stated parts and longitudes from -180 to 180', () => {

	const d = new Date( '2026-12-06T06:00:00Z' );
	assert.deepEqual( Object.keys( subsolarPoint( d ) ).sort(), [ 'lat', 'lon' ] );
	assert.deepEqual( Object.keys( subEarthPoint( d ) ).sort(), [ 'distKm', 'lat', 'lon' ] );
	assert.deepEqual( Object.keys( sunAndEarth( d ) ).sort(), [ 'earth', 'sun' ] );
	// with no date given, the present time is used
	for ( const p of [ subsolarPoint(), subEarthPoint(), sunAndEarth().sun, sunAndEarth().earth ] ) {

		assert.ok( Number.isFinite( p.lat ) && Number.isFinite( p.lon ) );
		assert.ok( p.lon >= - 180 && p.lon <= 180 );

	}

} );

test( 'through two years the Sun and the Earth stay inside their known limits', () => {

	// The Moon's equator is tilted 1.54 degrees to the path of the Sun, so the Sun stays within about
	// 1.6 degrees of it. The Earth swings (libration) up to about 8 degrees east and west and 7 degrees
	// north and south, and is between about 356,400 and 406,700 km away.
	const t0 = Date.parse( '2026-01-01T00:00:00Z' );
	for ( let k = 0; k < 2 * 8766; k ++ ) {

		const d = new Date( t0 + k * 3600000 ), p = sunAndEarth( d ), at = d.toISOString();
		assert.ok( Math.abs( p.sun.lat ) < 1.65, `Sun latitude ${ p.sun.lat } at ${ at }` );
		assert.ok( p.sun.lon >= - 180 && p.sun.lon <= 180, `Sun longitude ${ p.sun.lon } at ${ at }` );
		assert.ok( Math.abs( p.earth.lat ) < 7, `Earth latitude ${ p.earth.lat } at ${ at }` );
		assert.ok( Math.abs( p.earth.lon ) < 8.3, `Earth longitude ${ p.earth.lon } at ${ at }` );
		assert.ok( p.earth.distKm > 356000 && p.earth.distKm < 407000, `Earth distance ${ p.earth.distKm } km at ${ at }` );

	}

} );

test( 'the Sun moves west about half a degree an hour and goes around once a month', () => {

	// one turn in a synodic month of 29.530589 days is 0.508 degrees an hour
	const t0 = Date.parse( '2026-01-01T00:00:00Z' );
	let total = 0, last = subsolarPoint( new Date( t0 ) ).lon;
	for ( let k = 1; k <= 8766; k ++ ) {

		const lon = subsolarPoint( new Date( t0 + k * 3600000 ) ).lon, step = wrap180( lon - last );
		assert.ok( step < - 0.49 && step > - 0.53, `hourly step ${ step } degrees at hour ${ k }` );
		total += step;
		last = lon;

	}
	// through a year of 365.25 days: 12.37 turns, give or take the uneven length of single months
	const want = - 360 * 365.25 / 29.530589;
	assert.ok( Math.abs( total - want ) < 6, `the Sun went ${ total } degrees in a year, expected about ${ want }` );

} );

// angle between the Sun's direction and the Earth's direction, seen from the Moon's center (degrees)
function sunEarthAngle( date ) {

	const p = sunAndEarth( date );
	const c = dot( unitFromLatLon( p.sun.lat, p.sun.lon ), unitFromLatLon( p.earth.lat, p.earth.lon ) );
	return Math.acos( Math.max( - 1, Math.min( 1, c ) ) ) / D2R;

}

test( 'at the total eclipse of the Moon on 2026-03-03 the Sun is behind the Earth', () => {

	// Greatest eclipse was near 11:34 UT. Seen from the Moon the Earth's disc is about 0.95 degrees in
	// radius and the Sun's 0.27, so the Sun is fully hidden when the two centers are closer than about
	// 0.68 degrees. A day before or after they are more than 10 degrees apart.
	const mid = Date.parse( '2026-03-03T11:34:00Z' );
	const angle = sunEarthAngle( new Date( mid ) );
	assert.ok( angle < 0.68, `Sun and Earth centers ${ angle } degrees apart at mid eclipse` );
	assert.ok( sunEarthAngle( new Date( mid - 86400000 ) ) > 10 );
	assert.ok( sunEarthAngle( new Date( mid + 86400000 ) ) > 10 );
	// the closest moment in the hours around it is within 10 minutes of that time
	let best = Infinity, bestAt = 0;
	for ( let m = - 180; m <= 180; m ++ ) {

		const a = sunEarthAngle( new Date( mid + m * 60000 ) );
		if ( a < best ) {

			best = a;
			bestAt = m;

		}

	}
	assert.ok( Math.abs( bestAt ) <= 10, `closest ${ bestAt } minutes from 11:34 UT` );

} );

test( 'at the total eclipse of the Sun on 2026-08-12 the Sun and the Earth are on opposite sides of the Moon', () => {

	// Greatest eclipse was near 17:46 UT. The Moon's shadow passed about 0.9 Earth radii from the
	// Earth's center, which is 0.9 degrees seen from the Moon, so the two directions are within about
	// one degree of opposite.
	const mid = Date.parse( '2026-08-12T17:46:00Z' );
	const angle = 180 - sunEarthAngle( new Date( mid ) );
	assert.ok( angle > 0.6 && angle < 1.2, `Sun and Earth ${ angle } degrees from opposite at mid eclipse` );
	assert.ok( 180 - sunEarthAngle( new Date( mid - 86400000 ) ) > 10 );
	assert.ok( 180 - sunEarthAngle( new Date( mid + 86400000 ) ) > 10 );

} );
