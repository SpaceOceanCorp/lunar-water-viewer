// Tests for src/spot.js: the skyline around one spot, where the Sun and the Earth are from it, a year
// of hourly positions against that skyline, and the small charts. Uses the real grid (heights.png)
// and, for answers that can be worked out by hand, a smooth sphere.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EYE_M, makeSpot, spotAt, spotYear, skylineChart, yearStrips, profileChart } from '../src/spot.js';
import { profileBetween } from '../src/heights.js';
import { sunAndEarth } from '../src/sun.js';
import { R, D2R, SUN_RADIUS_DEG, unitFromLatLon, discShare } from '../src/geo.js';
import { realGrid, flatGrid, near, nearAngle, length } from './helpers.mjs';

const START = new Date( '2026-12-06T06:00:00Z' );
const HOUR = 3600000;
const SHACKLETON_FLOOR = [ - 89.67, 129.2 ], RIDGE = [ - 89.45, 222.69 ], MALAPERT = [ - 85.99, 2.93 ];

// each spot and its year are worked out one time and shared by the tests below
const made = new Map();
function spotAndYear( place ) {

	const key = place.join();
	if ( ! made.has( key ) ) {

		const spot = makeSpot( realGrid(), ...place );
		made.set( key, { spot, year: spotYear( spot, START ) } );

	}
	return made.get( key );

}

// the text of every label in a chart, in order
const labels = svg => ( svg.match( /<text[^>]*>[^<]*<\/text>/g ) || [] ).map( t => t.replace( /<[^>]*>/g, '' ) );

function looksLikeSvg( svg, name ) {

	assert.equal( typeof svg, 'string', name );
	assert.ok( svg.startsWith( '<svg' ), name + ' starts with <svg' );
	assert.ok( svg.trimEnd().endsWith( '</svg>' ), name + ' ends with </svg>' );
	assert.ok( ! /NaN|undefined|Infinity/.test( svg ), name + ' holds no NaN, undefined or Infinity' );

}

// ------------------------------------------------------------------ makeSpot and spotAt

test( 'makeSpot keeps the place, its frame, its point 2 m above the ground, and a skyline in 720 directions', () => {

	const grid = realGrid();
	assert.equal( EYE_M, 2 );
	for ( const place of [ SHACKLETON_FLOOR, RIDGE, MALAPERT ] ) {

		const { spot } = spotAndYear( place );
		assert.equal( spot.lat, place[ 0 ] );
		assert.equal( spot.lon, place[ 1 ] );
		assert.deepEqual( spot.frame.n, unitFromLatLon( ...place ) );
		near( length( spot.p ), R + grid.atLatLon( ...place ) + 2, 1e-6, 'distance of the spot from the Moon\'s center' );
		assert.equal( spot.horizon.length, 720 );
		for ( const v of spot.horizon ) assert.ok( v > - 10 && v < 45, `skyline ${ v } degrees` );

	}

} );

test( 'smooth sphere at the pole: the Sun stands as high as it is south of the equator, toward its own longitude', () => {

	const spot = makeSpot( flatGrid(), - 90, 0 );
	const dip = - Math.acos( R / ( R + 2 ) ) / D2R;        // the skyline from 2 m up
	for ( let k = 0; k < 400; k ++ ) {

		const date = new Date( START.getTime() + k * 22 * HOUR ), p = sunAndEarth( date ), now = spotAt( spot, date );
		near( now.sunEl, - p.sun.lat, 1e-9, 'height of the Sun' );
		nearAngle( now.sunAz, p.sun.lon, 1e-6, 'compass direction of the Sun' );
		near( now.sunShare, discShare( ( - p.sun.lat - dip ) / SUN_RADIUS_DEG ), 1e-3, 'share of the Sun in view' );
		assert.ok( now.sunAz >= 0 && now.sunAz < 360 && now.earthAz >= 0 && now.earthAz < 360 );
		// The Earth is close, so from the pole it stands lower than from the Moon's center, by about
		// a quarter of a degree. Worked out here straight from the two places.
		const e = unitFromLatLon( p.earth.lat, p.earth.lon ).map( v => v * p.earth.distKm * 1000 );
		const d = [ e[ 0 ], e[ 1 ], e[ 2 ] + R + 2 ];                   // from the spot at (0, 0, -(R + 2)) to the Earth
		const el = Math.asin( - d[ 2 ] / length( d ) ) / D2R;          // up at the south pole is -z
		near( now.earthEl, el, 1e-9, 'height of the Earth' );
		nearAngle( now.earthAz, p.earth.lon, 1e-6, 'compass direction of the Earth' );
		const lower = - p.earth.lat - now.earthEl;
		assert.ok( lower > 0.2 && lower < 0.3, `the Earth stands ${ lower } degrees lower than from the Moon's center` );
		// in view when its upper edge (0.9 to 1.0 degrees above its center) clears the skyline
		const top = el + Math.asin( 6371000 / length( d ) ) / D2R;
		if ( Math.abs( top - dip ) > 0.01 ) assert.equal( now.earthUp, top > dip, 'Earth in view' );

	}

} );

test( 'smooth sphere at the pole: one long day and one long night in the year', () => {

	// The Sun's height swings between about -1.5 and +1.5 degrees through the year. Some of it shows
	// while its center is higher than -0.35 degrees (the dip of the skyline plus the Sun's radius).
	const year = spotYear( makeSpot( flatGrid(), - 90, 0 ), START );
	assert.ok( year.sunShare > 0.52 && year.sunShare < 0.65, `some Sun in view ${ year.sunShare } of the year` );
	assert.ok( year.sunDiscShare > 0.48 && year.sunDiscShare < year.sunShare, `mean share of the disc ${ year.sunDiscShare }` );
	assert.ok( year.longestDarkDays > 140 && year.longestDarkDays < 170, `longest night ${ year.longestDarkDays } days` );
	assert.ok( year.sunTop > 1.4 && year.sunTop < 1.7, `highest Sun ${ year.sunTop } degrees` );
	assert.equal( year.neverLit, false );
	assert.equal( year.neverDark, false );
	// the Earth bobs up and down around the skyline: in view about half the time
	assert.ok( year.earthShare > 0.4 && year.earthShare < 0.65, `Earth in view ${ year.earthShare } of the year` );

} );

test( 'spotAt gives real numbers in their ranges on the real grid', () => {

	for ( const place of [ SHACKLETON_FLOOR, RIDGE, MALAPERT ] ) {

		const { spot } = spotAndYear( place );
		for ( let k = 0; k < 50; k ++ ) {

			const now = spotAt( spot, new Date( START.getTime() + k * 173 * HOUR ) );
			assert.deepEqual( Object.keys( now ).sort(), [ 'earthAz', 'earthEl', 'earthUp', 'sunAz', 'sunEl', 'sunShare' ] );
			assert.ok( now.sunAz >= 0 && now.sunAz < 360 && now.earthAz >= 0 && now.earthAz < 360 );
			assert.ok( Math.abs( now.sunEl ) < 7 && Math.abs( now.earthEl ) < 12, 'near the pole the Sun and the Earth stay low' );
			assert.ok( now.sunShare >= 0 && now.sunShare <= 1 );
			assert.equal( typeof now.earthUp, 'boolean' );

		}

	}

} );

// ------------------------------------------------------------------ spotYear on the real grid

test( 'the floor of Shackleton crater gets no Sun in the year', () => {

	const { spot, year } = spotAndYear( SHACKLETON_FLOOR );
	assert.equal( year.sunShare, 0 );
	assert.equal( year.sunDiscShare, 0 );
	assert.equal( year.neverLit, true );
	assert.equal( year.neverDark, false );
	assert.equal( year.longestLitDays, 0 );
	assert.equal( year.longestDarkDays, 365.25 );
	assert.equal( year.longestDarkFrom.getTime(), START.getTime() );
	assert.ok( year.sunStrip.every( v => v === 0 ) );
	// the Sun never climbs above 2 degrees there and the crater wall stands about 20 degrees high
	assert.ok( year.sunTop < 2.5 );
	// the Earth is hidden by the wall too
	assert.equal( year.earthShare, 0 );
	assert.equal( spotAt( spot, START ).sunShare, 0 );
	assert.equal( spotAt( spot, START ).earthUp, false );

} );

test( 'the ridge at 89.45 S, 222.69 E has some Sun in view 60 to 90 percent of the year', () => {

	const { year } = spotAndYear( RIDGE );
	assert.ok( year.sunShare > 0.6 && year.sunShare < 0.9, `sunShare ${ year.sunShare }` );
	assert.ok( year.sunDiscShare > 0.5 && year.sunDiscShare <= year.sunShare, `sunDiscShare ${ year.sunDiscShare }` );
	assert.equal( year.neverLit, false );
	assert.equal( year.neverDark, false );
	// the lit and dark runs are real stretches of days and fit in the year
	assert.ok( year.longestLitDays > 30 && year.longestLitDays < 365.25, `longest lit run ${ year.longestLitDays } days` );
	assert.ok( year.longestDarkDays > 1 && year.longestDarkDays < 60, `longest dark run ${ year.longestDarkDays } days` );

} );

test( 'Mons Malapert has the Earth in view more than 95 percent of the year', () => {

	const { spot, year } = spotAndYear( MALAPERT );
	assert.ok( year.earthShare > 0.95 && year.earthShare <= 1, `earthShare ${ year.earthShare }` );
	// it faces the Earth: the Earth stays within about 10 degrees of north (the way to longitude 0)
	const now = spotAt( spot, START );
	assert.ok( now.earthAz < 12 || now.earthAz > 348, `the Earth is toward ${ now.earthAz } degrees` );
	// and it has both day and night
	assert.ok( year.sunShare > 0.2 && year.sunShare < 0.8, `sunShare ${ year.sunShare }` );

} );

test( 'spotYear: the parts of the answer have the stated sizes and ranges', () => {

	for ( const place of [ SHACKLETON_FLOOR, RIDGE, MALAPERT ] ) {

		const { year } = spotAndYear( place );
		assert.equal( year.start.getTime(), START.getTime() );
		assert.equal( year.sunStrip.length, 292 );
		assert.equal( year.earthStrip.length, 292 );
		for ( const v of [ ...year.sunStrip, ...year.earthStrip ] ) assert.ok( v >= 0 && v <= 1, `strip value ${ v }` );
		// 8766 hours: the Sun's track holds every second hour, the Earth's every sixth, as direction and height
		assert.equal( year.sunTrack.length, 2 * 4383 );
		assert.equal( year.earthTrack.length, 2 * 1461 );
		for ( const v of [ year.sunShare, year.sunDiscShare, year.earthShare ] ) assert.ok( v >= 0 && v <= 1 );
		assert.ok( year.sunDiscShare <= year.sunShare, 'the mean share of the disc is no more than the share of time with any of it in view' );
		assert.ok( year.longestDarkDays >= 0 && year.longestDarkDays <= 365.25 && year.longestLitDays >= 0 && year.longestLitDays <= 365.25 );
		assert.ok( year.earthLow <= year.earthTop );
		assert.equal( year.neverDark, year.longestDarkDays === 0 );
		assert.equal( year.neverLit, year.longestLitDays === 0 );
		// the mean of the Sun strip is the mean share of the disc (the strip's buckets are nearly the same size)
		const mean = year.sunStrip.reduce( ( s, v ) => s + v, 0 ) / 292;
		near( mean, year.sunDiscShare, 0.005, 'mean of the Sun strip' );

	}

} );

test( 'spotYear starts on the whole hour: a start later in the same hour gives the same year', () => {

	const { spot, year } = spotAndYear( RIDGE );
	const again = spotYear( spot, new Date( START.getTime() + 25 * 60000 + 10000 ) );
	assert.equal( again.start.getTime(), START.getTime() );
	assert.deepEqual( again, year );
	// another start date gives another year, and going back gives the first one again
	const other = spotYear( spot, new Date( '2027-03-01T00:00:00Z' ) );
	assert.equal( other.start.toISOString(), '2027-03-01T00:00:00.000Z' );
	assert.notEqual( other.sunShare, year.sunShare );
	assert.ok( other.sunShare > 0.6 && other.sunShare < 0.9 );
	assert.deepEqual( spotYear( spot, START ), year );

} );

test( 'spotYear and spotAt agree: the first hour of the tracks is the view at the start', () => {

	for ( const place of [ SHACKLETON_FLOOR, RIDGE, MALAPERT ] ) {

		const { spot, year } = spotAndYear( place );
		const now = spotAt( spot, START );
		near( year.sunTrack[ 0 ], now.sunAz, 1e-9, 'Sun direction' );
		near( year.sunTrack[ 1 ], now.sunEl, 1e-9, 'Sun height' );
		near( year.earthTrack[ 0 ], now.earthAz, 1e-9, 'Earth direction' );
		near( year.earthTrack[ 1 ], now.earthEl, 1e-9, 'Earth height' );
		// and later entries: the Sun's track at entry k is hour 2 k, the Earth's is hour 6 k
		for ( const k of [ 1, 500, 4382 ] ) {

			const later = spotAt( spot, new Date( START.getTime() + 2 * k * HOUR ) );
			near( year.sunTrack[ 2 * k ], later.sunAz, 1e-9, `Sun direction at hour ${ 2 * k }` );
			near( year.sunTrack[ 2 * k + 1 ], later.sunEl, 1e-9, `Sun height at hour ${ 2 * k }` );

		}
		for ( const k of [ 1, 700, 1460 ] ) {

			const later = spotAt( spot, new Date( START.getTime() + 6 * k * HOUR ) );
			near( year.earthTrack[ 2 * k ], later.earthAz, 1e-9, `Earth direction at hour ${ 6 * k }` );
			near( year.earthTrack[ 2 * k + 1 ], later.earthEl, 1e-9, `Earth height at hour ${ 6 * k }` );

		}

	}

} );

test( 'spotYear and spotAt agree: the longest dark run starts and ends where spotAt says the Sun goes and comes back', () => {

	const { spot, year } = spotAndYear( RIDGE );
	const from = year.longestDarkFrom.getTime(), hours = year.longestDarkDays * 24;
	assert.ok( Number.isInteger( hours ) && hours > 0 );
	assert.ok( from > START.getTime() && from + hours * HOUR < START.getTime() + 8766 * HOUR, 'the run lies inside the year' );
	assert.ok( spotAt( spot, new Date( from - HOUR ) ).sunShare > 0, 'some Sun the hour before the run' );
	for ( let k = 0; k < hours; k ++ ) assert.equal( spotAt( spot, new Date( from + k * HOUR ) ).sunShare, 0, `no Sun in hour ${ k } of the run` );
	assert.ok( spotAt( spot, new Date( from + hours * HOUR ) ).sunShare > 0, 'some Sun the hour after the run' );

} );

// ------------------------------------------------------------------ charts

test( 'skylineChart returns an SVG chart, with or without the marks for the chosen time', () => {

	for ( const place of [ SHACKLETON_FLOOR, RIDGE, MALAPERT ] ) {

		const { spot, year } = spotAndYear( place );
		const plain = skylineChart( spot, year ), marked = skylineChart( spot, year, spotAt( spot, START ) );
		looksLikeSvg( plain, 'skylineChart' );
		looksLikeSvg( marked, 'skylineChart with marks' );
		// three lines (the Sun's path, the Earth's path, the skyline) and one mark each for the Sun and the Earth
		assert.equal( ( plain.match( /<path/g ) || [] ).length, 3 );
		assert.equal( ( plain.match( /<circle/g ) || [] ).length, 0 );
		assert.equal( ( marked.match( /<circle/g ) || [] ).length, 2 );
		// the compass along the bottom
		assert.deepEqual( labels( plain ).slice( - 5 ), [ 'N', 'E', 'S', 'W', 'N' ] );

	}

} );

test( 'yearStrips returns an SVG chart with 292 steps for the Sun, 292 for the Earth, and a tick for each month', () => {

	for ( const place of [ SHACKLETON_FLOOR, RIDGE, MALAPERT ] ) {

		const svg = yearStrips( spotAndYear( place ).year );
		looksLikeSvg( svg, 'yearStrips' );
		assert.equal( ( svg.match( /<rect/g ) || [] ).length, 2 * 292 );
		assert.equal( ( svg.match( /<line/g ) || [] ).length, 12 );
		// the year starts on December 6, so the first month tick is January
		assert.deepEqual( labels( svg ).slice( 2 ), [ 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec' ] );
		// every color is a six-digit hex color
		for ( const fill of svg.match( /fill="[^"]*"/g ) ) assert.match( fill, /^fill="#[0-9a-f]{6}"$/ );

	}

} );

test( 'profileChart returns an SVG chart for a list of { d, h } points and the total length', () => {

	const svg = profileChart( [ { d: 0, h: - 10 }, { d: 2500, h: 30 }, { d: 5000, h: 12 } ], 5000 );
	looksLikeSvg( svg, 'profileChart' );
	assert.deepEqual( labels( svg ), [ '0 m', '50 m', 'A', 'B, 5.00 km' ] );
	// a real line: from the floor of Shackleton crater up to the ridge, about 20 km
	const line = profileBetween( realGrid(), ...SHACKLETON_FLOOR, ...RIDGE, 64 );
	const real = profileChart( line.pts, line.distance );
	looksLikeSvg( real, 'profileChart of a real line' );
	assert.deepEqual( labels( real ), [ '-2.0 km', '0 m', '2.0 km', 'A', 'B, 20.0 km' ] );
	// level ground still gives a chart
	looksLikeSvg( profileChart( [ { d: 0, h: 5 }, { d: 50, h: 5 }, { d: 100, h: 5 } ], 100 ), 'profileChart of level ground' );

} );

test( 'profileChart leaves out points with no height, and returns nothing when fewer than two are left', () => {

	assert.equal( profileChart( [], 100 ), '' );
	assert.equal( profileChart( [ { d: 0, h: 12 } ], 100 ), '' );
	assert.equal( profileChart( [ { d: 0, h: NaN }, { d: 50, h: 12 }, { d: 100, h: NaN } ], 100 ), '' );
	// a line that runs off the map: the part on the map is drawn
	const line = profileBetween( realGrid(), - 90, 0, - 70, 0, 201 );
	assert.ok( line.pts.some( p => Number.isNaN( p.h ) ) );
	looksLikeSvg( profileChart( line.pts, line.distance ), 'profileChart of a line that leaves the map' );

} );

test( 'profileChart: a line from a place to itself (length 0) gives no NaN', () => {

	const line = profileBetween( realGrid(), ...MALAPERT, ...MALAPERT, 16 );
	assert.equal( line.distance, 0 );
	const svg = profileChart( line.pts, line.distance );
	assert.ok( ! svg.includes( 'NaN' ), 'the chart holds NaN: ' + svg.slice( svg.indexOf( '<path' ), svg.indexOf( '<path' ) + 60 ) );

} );

test( 'profileChart: no two height lines carry the same label', () => {

	// nearly level ground far from zero height: 3 km across the floor of Shoemaker crater, about
	// 3.9 km below the reference sphere with 13 m of relief
	const line = profileBetween( realGrid(), - 88.1, 44.9, - 88.0, 44.9, 256 );
	const heights = labels( profileChart( line.pts, line.distance ) ).filter( t => / (m|km)$/.test( t ) && ! t.startsWith( 'B' ) );
	assert.ok( heights.length >= 2, 'the chart has height lines' );
	assert.equal( new Set( heights ).size, heights.length, 'height labels: ' + heights.join( ', ' ) );

} );
