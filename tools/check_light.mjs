// Check the page's own sunlight math (src/heights.js + src/sun.js, on the 297 m height grid)
// against the LOLA maps made by the LOLA team from finer data (Mazarico et al. 2011):
//   1. permanent shadow:   ground the page says the Sun never reaches  vs  LPSR_75S_120M_201608
//   2. sunlight share:     the page's long-run sunlight share  vs  AVGVISIB_75S_120M_201608
//   3. Earth-in-view share: the same for the Earth  vs  AVGVISIB_75S_120M_201608_EARTH
// The LOLA labels describe both maps as "average illumination by the disc" and also as the share of
// time steps lit "by any fraction" of the disc. These are not the same number, so the page's answer
// is given both ways: counting a moment when any part of the disc clears the skyline, and as the
// average share of the disc in view.
// The page sweeps the map once for each whole degree of longitude the light can come from, then
// weighs each sweep by how often the Sun (or the Earth) is at that longitude and height over
// 18.6 years, sampled every 2 hours.
// Needs data-cache/ (tools/fetch_lola.ps1). Writes checks/light-check.json.
// Usage (from the project folder):  node tools/check_light.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { readGrayPng } from './lib/png.mjs';
import { decodeHeights, HeightGrid, sweepHorizon, sweepCoords, HN, CELL } from '../src/heights.js';
import { R, B, D2R, SUN_RADIUS_DEG, unitFromXY } from '../src/geo.js';
import { subsolarPoint, subEarthPoint } from '../src/sun.js';

const ROOT = new URL( '..', import.meta.url );
const grid = new HeightGrid( decodeHeights( readGrayPng( new URL( 'heights.png', ROOT ) ).data ) );

function raster( name ) {

	const b = readFileSync( new URL( 'data-cache/' + name, ROOT ) );
	return new Int16Array( b.buffer, b.byteOffset, b.length / 2 );

}
const SIZE = 7624, OFF = 3811.5, PX = 120;
// mean of the 3 x 3 LOLA pixels around a map point (about one height-grid cell)
function mean9( a, x, y, f ) {

	const c0 = Math.round( x / PX + OFF ), r0 = Math.round( OFF - y / PX );
	let s = 0;
	for ( let dr = - 1; dr <= 1; dr ++ ) for ( let dc = - 1; dc <= 1; dc ++ ) s += f( a[ ( r0 + dr ) * SIZE + c0 + dc ] );
	return s / 9;

}

// test points: every 8th cell centre of the height grid, at least 3 km inside the map edge
const STEP = 8, pts = [];
for ( let j = STEP / 2; j < HN; j += STEP ) for ( let i = STEP / 2; i < HN; i += STEP ) {

	const x = - B + ( i + 0.5 ) * CELL, y = B - ( j + 0.5 ) * CELL;
	if ( Math.abs( x ) > B - 3000 || Math.abs( y ) > B - 3000 ) continue;
	const n = unitFromXY( x, y ), r = R + grid.atXY( x, y );
	pts.push( { x, y, px: r * n[ 0 ], py: r * n[ 1 ], lat: Math.asin( n[ 2 ] ) / D2R } );

}
const P = pts.length;
console.log( P, 'test points' );

// how often the light is at each whole-degree longitude and each height above the pole's level plane
const EL_STEP = 0.02;
function histogram( where, elMax, years = 18.6, stepH = 2 ) {

	const nEl = Math.round( 2 * elMax / EL_STEP ) + 1;
	const w = new Float64Array( 360 * nEl );
	const t0 = Date.UTC( 2016, 0, 1 ), count = Math.round( years * 365.25 * 24 / stepH );
	let top = - 90;
	for ( let k = 0; k < count; k ++ ) {

		const s = where( new Date( t0 + k * stepH * 3600000 ) );
		const el = - s.lat;
		top = Math.max( top, el );
		const a = ( ( Math.round( s.lon ) % 360 ) + 360 ) % 360;
		const e = Math.min( nEl - 1, Math.max( 0, Math.round( ( el + elMax ) / EL_STEP ) ) );
		w[ a * nEl + e ] += 1 / count;

	}
	return { w, nEl, elMax, top };

}
const sunH = histogram( subsolarPoint, 1.8 );
const earthH = histogram( subEarthPoint, 7.4 );
console.log( 'highest Sun above the pole\'s level plane:', sunH.top.toFixed( 3 ), 'deg; highest Earth:', earthH.top.toFixed( 3 ), 'deg' );

function share( x ) {

	if ( x <= - 1 ) return 0;
	if ( x >= 1 ) return 1;
	return 0.5 + ( x * Math.sqrt( 1 - x * x ) + Math.asin( x ) ) / Math.PI;

}

const N = 2896;
const tanH = new Float32Array( N * N );
const everLit = new Uint8Array( P );
const sunShare = new Float64Array( P ), earthShare = new Float64Array( P );     // average share of the disc in view
const sunAny = new Float64Array( P ), earthAny = new Float64Array( P );         // share of time with any part in view
const EARTH_RADIUS_DEG = 0.95;
// seen from the ground near the south pole the Earth stands about a quarter of a degree lower than
// from the Moon's centre (the ground there is 1737 km south of the centre, the Earth 384,400 km away)
const EARTH_PARALLAX_DEG = 0.255;
const t0 = Date.now();
for ( let az = 0; az < 360; az ++ ) {

	const earthHere = earthH.w.subarray( az * earthH.nEl, ( az + 1 ) * earthH.nEl ).some( v => v > 0 );
	sweepHorizon( grid, az, N, tanH );
	const ws = sunH.w.subarray( az * sunH.nEl, ( az + 1 ) * sunH.nEl );
	const we = earthH.w.subarray( az * earthH.nEl, ( az + 1 ) * earthH.nEl );
	for ( let p = 0; p < P; p ++ ) {

		const [ fi, fj ] = sweepCoords( az, N, pts[ p ].px, pts[ p ].py );
		// nearest sweep cell with ground in it; the four around a point agree to a fraction of a degree
		let i = Math.round( fi ), j = Math.round( fj );
		let t = tanH[ i * N + j ];
		if ( Number.isNaN( t ) ) {

			for ( const [ di, dj ] of [ [ 0, 1 ], [ 0, - 1 ], [ 1, 0 ], [ - 1, 0 ], [ 1, 1 ], [ - 1, - 1 ], [ 1, - 1 ], [ - 1, 1 ] ] ) {

				t = tanH[ ( i + di ) * N + j + dj ];
				if ( ! Number.isNaN( t ) ) break;

			}

		}
		const hor = Number.isNaN( t ) || t === - Infinity ? - 90 : Math.atan( t ) / D2R;
		if ( sunH.top + SUN_RADIUS_DEG > hor ) everLit[ p ] = 1;
		for ( let e = 0; e < sunH.nEl; e ++ ) {

			if ( ! ( ws[ e ] > 0 ) ) continue;
			const x = ( - sunH.elMax + e * EL_STEP - hor ) / SUN_RADIUS_DEG;
			sunShare[ p ] += ws[ e ] * share( x );
			if ( x > - 1 ) sunAny[ p ] += ws[ e ];

		}
		if ( earthHere ) for ( let e = 0; e < earthH.nEl; e ++ ) {

			if ( ! ( we[ e ] > 0 ) ) continue;
			const x = ( - earthH.elMax + e * EL_STEP - EARTH_PARALLAX_DEG - hor ) / EARTH_RADIUS_DEG;
			earthShare[ p ] += we[ e ] * share( x );
			if ( x > - 1 ) earthAny[ p ] += we[ e ];

		}

	}
	if ( az % 30 === 29 ) console.log( 'longitude', az + 1, 'of 360,', ( ( Date.now() - t0 ) / 1000 ).toFixed( 0 ), 's' );

}

// ---- compare
const psr = raster( 'lpsr_75s_120m_201608.img' );
const sun = raster( 'avgvisib_75s_120m_201608.img' );
const earth = raster( 'avgvisib_75s_120m_201608_earth.img' );
let both = 0, onlyLola = 0, onlyPage = 0, neither = 0;
const pairsSun = [], pairsEarth = [], pairsSunAny = [], pairsEarthAny = [];
for ( let p = 0; p < P; p ++ ) {

	const { x, y } = pts[ p ];
	const lolaPsr = mean9( psr, x, y, v => v >= 0 ? 1 : 0 ) >= 0.5;
	const pagePsr = ! everLit[ p ];
	if ( lolaPsr && pagePsr ) both ++; else if ( lolaPsr ) onlyLola ++; else if ( pagePsr ) onlyPage ++; else neither ++;
	const ls = mean9( sun, x, y, v => v * 0.00004 ), le = mean9( earth, x, y, v => v * 0.00004 );
	pairsSun.push( [ ls, sunShare[ p ] ] ); pairsSunAny.push( [ ls, sunAny[ p ] ] );
	pairsEarth.push( [ le, earthShare[ p ] ] ); pairsEarthAny.push( [ le, earthAny[ p ] ] );

}

function stats( pairs ) {

	const n = pairs.length;
	let sa = 0, sb = 0;
	for ( const [ a, b ] of pairs ) { sa += a; sb += b; }
	const ma = sa / n, mb = sb / n;
	let saa = 0, sbb = 0, sab = 0, abs = 0, within5 = 0, within10 = 0;
	for ( const [ a, b ] of pairs ) {

		saa += ( a - ma ) ** 2; sbb += ( b - mb ) ** 2; sab += ( a - ma ) * ( b - mb );
		const d = Math.abs( a - b );
		abs += d;
		if ( d <= 0.05 ) within5 ++;
		if ( d <= 0.10 ) within10 ++;

	}
	const r4 = v => Math.round( v * 1e4 ) / 1e4;
	return { points: n, lola_mean: r4( ma ), page_mean: r4( mb ), correlation: r4( sab / Math.sqrt( saa * sbb ) ),
		mean_abs_difference: r4( abs / n ), share_within_5_points: r4( within5 / n ), share_within_10_points: r4( within10 / n ) };

}

const pole = ( pairs, lim ) => pairs.filter( ( _, p ) => pts[ p ].lat <= lim );
const r4 = v => Math.round( v * 1e4 ) / 1e4;
const report = {
	made_utc: new Date().toISOString().slice( 0, 19 ) + 'Z',
	what: 'The page\'s own sunlight math on the 297 m height grid, compared with the LOLA maps (120 m, Mazarico et al. 2011) at test points across the map.',
	test_points: P,
	sweep_cells_per_side: N,
	highest_sun_deg: r4( sunH.top ),
	permanent_shadow: {
		lola_share_of_points: r4( ( both + onlyLola ) / P ), page_share_of_points: r4( ( both + onlyPage ) / P ),
		same_answer_share: r4( ( both + neither ) / P ),
		of_lola_shadow_points_page_agrees: r4( both / ( both + onlyLola ) ),
		of_page_shadow_points_lola_agrees: r4( both / ( both + onlyPage ) ),
	},
	sunlight_share: {
		average_share_of_disc: { whole_map: stats( pairsSun ), south_of_85: stats( pole( pairsSun, - 85 ) ), south_of_88: stats( pole( pairsSun, - 88 ) ) },
		any_part_in_view: { whole_map: stats( pairsSunAny ), south_of_85: stats( pole( pairsSunAny, - 85 ) ), south_of_88: stats( pole( pairsSunAny, - 88 ) ) },
	},
	earth_in_view_share: {
		average_share_of_disc: { whole_map: stats( pairsEarth ), south_of_85: stats( pole( pairsEarth, - 85 ) ) },
		any_part_in_view: { whole_map: stats( pairsEarthAny ), south_of_85: stats( pole( pairsEarthAny, - 85 ) ) },
	},
	notes: [
		"The LOLA labels describe each map both as average illumination by the disc and as the share of time steps lit by any fraction of the disc, so the page's answer is compared both ways.",
		"The page treats the skyline as level across the width of the disc, ignores ground outside the map, and uses a grid 2.5 times coarser than LOLA's, so small shadows and narrow lit ridges differ.",
		"For this map-wide check the Earth is lowered by a fixed 0.255 degrees for being close; when the page reads one spot it works the Earth's direction out from that spot.",
	],
};
writeFileSync( new URL( 'checks/light-check.json', ROOT ), JSON.stringify( report, null, 2 ) + '\n' );
console.log( JSON.stringify( report, null, 2 ) );
