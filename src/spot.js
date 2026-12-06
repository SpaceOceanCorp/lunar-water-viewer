// What the Sun and the Earth do as seen from one spot: the skyline around it, where both are at a
// chosen time, and a year of hourly positions against that skyline. Also the small charts for it.

import { R, SUN_RADIUS_DEG, localFrame, azElOf, discShare, unitFromLatLon } from './geo.js';
import { horizonAt, horizonToward } from './heights.js';
import { sunAndEarth } from './sun.js';

const HOUR = 3600000;
const HOURS = 8766;          // 365.25 days
export const EYE_M = 2;      // the skyline is taken from this far above the ground

// The Sun's direction and the Earth's place for every hour of a year. The same for every spot,
// so it is kept until the start date changes.
let series = null;

function yearSeries( start ) {

	const t0 = Math.floor( start.getTime() / HOUR ) * HOUR;
	if ( series && series.t0 === t0 ) return series;
	const sun = new Float64Array( HOURS * 3 ), earth = new Float64Array( HOURS * 3 );
	for ( let k = 0; k < HOURS; k ++ ) {

		const p = sunAndEarth( new Date( t0 + k * HOUR ) );
		const s = unitFromLatLon( p.sun.lat, p.sun.lon ), e = unitFromLatLon( p.earth.lat, p.earth.lon ), d = p.earth.distKm * 1000;
		sun[ 3 * k ] = s[ 0 ]; sun[ 3 * k + 1 ] = s[ 1 ]; sun[ 3 * k + 2 ] = s[ 2 ];
		earth[ 3 * k ] = e[ 0 ] * d; earth[ 3 * k + 1 ] = e[ 1 ] * d; earth[ 3 * k + 2 ] = e[ 2 ] * d;

	}
	series = { t0, sun, earth };
	return series;

}

const EARTH_RADIUS_M = 6371000;

// compass direction and height of the Earth's centre from the spot (the Earth is close enough that
// this differs from the view at the Moon's centre by up to a quarter of a degree), and the height of
// its upper edge: the Earth counts as in view when any part of it clears the skyline, the way the
// LOLA Earth map counts it
function earthFrom( spot, ex, ey, ez ) {

	const dx = ex - spot.p[ 0 ], dy = ey - spot.p[ 1 ], dz = ez - spot.p[ 2 ], l = Math.hypot( dx, dy, dz );
	const [ az, el ] = azElOf( spot.frame, [ dx / l, dy / l, dz / l ] );
	return [ az, el, el + Math.asin( EARTH_RADIUS_M / l ) * 180 / Math.PI ];

}

// the skyline around a spot; everything else here is read against it
export function makeSpot( grid, lat, lon ) {

	const frame = localFrame( lat, lon );
	const r = R + grid.atUnit( frame.n ) + EYE_M;
	return { lat, lon, frame, p: frame.n.map( v => v * r ), horizon: horizonAt( grid, lat, lon, EYE_M, 720 ) };

}

// where the Sun and the Earth are from the spot at one time
export function spotAt( spot, date ) {

	const p = sunAndEarth( date );
	const [ sunAz, sunEl ] = azElOf( spot.frame, unitFromLatLon( p.sun.lat, p.sun.lon ) );
	const e = unitFromLatLon( p.earth.lat, p.earth.lon ), d = p.earth.distKm * 1000;
	const [ earthAz, earthEl, earthTopEl ] = earthFrom( spot, e[ 0 ] * d, e[ 1 ] * d, e[ 2 ] * d );
	return {
		sunAz, sunEl, sunShare: discShare( ( sunEl - horizonToward( spot.horizon, sunAz ) ) / SUN_RADIUS_DEG ),
		earthAz, earthEl, earthUp: earthTopEl > horizonToward( spot.horizon, earthAz ),
	};

}

// twelve months, hour by hour, from a start date
export function spotYear( spot, start ) {

	const S = yearSeries( start );
	const BUCKETS = 292;
	const sunStrip = new Float32Array( BUCKETS ), earthStrip = new Float32Array( BUCKETS ), counts = new Uint16Array( BUCKETS );
	const sunTrack = [], earthTrack = [];
	let sunSum = 0, sunAny = 0, earthSum = 0, dark = 0, darkBest = 0, darkBestAt = 0, lit = 0, litBest = 0, sunTop = - 90, earthTop = - 90, earthLow = 90;
	for ( let k = 0; k < HOURS; k ++ ) {

		const [ az, el ] = azElOf( spot.frame, [ S.sun[ 3 * k ], S.sun[ 3 * k + 1 ], S.sun[ 3 * k + 2 ] ] );
		const share = discShare( ( el - horizonToward( spot.horizon, az ) ) / SUN_RADIUS_DEG );
		const [ eAz, eEl, eTop ] = earthFrom( spot, S.earth[ 3 * k ], S.earth[ 3 * k + 1 ], S.earth[ 3 * k + 2 ] );
		const up = eTop > horizonToward( spot.horizon, eAz ) ? 1 : 0;
		sunSum += share; earthSum += up;
		if ( share > 0 ) sunAny ++;
		if ( share === 0 ) {

			dark ++; lit = 0;
			if ( dark > darkBest ) {

				darkBest = dark;
				darkBestAt = k - dark + 1;

			}

		} else {

			lit ++; dark = 0;
			if ( lit > litBest ) litBest = lit;

		}
		const b = Math.min( BUCKETS - 1, Math.floor( k * BUCKETS / HOURS ) );
		sunStrip[ b ] += share; earthStrip[ b ] += up; counts[ b ] ++;
		if ( el > sunTop ) sunTop = el;
		if ( eEl > earthTop ) earthTop = eEl;
		if ( eEl < earthLow ) earthLow = eEl;
		if ( k % 2 === 0 ) sunTrack.push( az, el );
		if ( k % 6 === 0 ) earthTrack.push( eAz, eEl );

	}
	for ( let b = 0; b < BUCKETS; b ++ ) {

		sunStrip[ b ] /= counts[ b ]; earthStrip[ b ] /= counts[ b ];

	}
	return {
		start: new Date( S.t0 ), sunShare: sunAny / HOURS, sunDiscShare: sunSum / HOURS, earthShare: earthSum / HOURS,
		longestDarkDays: darkBest / 24, longestDarkFrom: new Date( S.t0 + darkBestAt * HOUR ), longestLitDays: litBest / 24,
		neverDark: darkBest === 0, neverLit: litBest === 0,
		sunStrip, earthStrip, sunTrack, earthTrack, sunTop, earthTop, earthLow,
	};

}

// ------------------------------------------------------------------ charts (SVG text)
const f1 = v => v.toFixed( 1 );
const COMPASS = [ [ 0, 'N' ], [ 90, 'E' ], [ 180, 'S' ], [ 270, 'W' ], [ 360, 'N' ] ];

function trackPath( track, X, Y ) {

	let d = '', lastAz = null;
	for ( let i = 0; i < track.length; i += 2 ) {

		const az = track[ i ];
		const jump = lastAz === null || Math.abs( az - lastAz ) > 180;
		d += ( jump ? 'M' : 'L' ) + f1( X( az ) ) + ' ' + f1( Y( track[ i + 1 ] ) );
		lastAz = az;

	}
	return d;

}

export function skylineChart( spot, year, now ) {

	const W = 298, H = 156, L = 26, Rt = 4, T = 6, Bm = 16;
	const hor = spot.horizon;
	let horTop = - 90;
	for ( let i = 0; i < hor.length; i ++ ) if ( hor[ i ] > horTop ) horTop = hor[ i ];
	const yMin = - 3;
	const yMax = Math.min( 30, Math.max( 8, Math.ceil( Math.max( horTop, year.sunTop + 0.5, Math.min( year.earthTop, 12 ) ) + 1 ) ) );
	const X = az => L + az / 360 * ( W - L - Rt );
	const Y = el => T + ( yMax - Math.max( yMin, Math.min( yMax, el ) ) ) / ( yMax - yMin ) * ( H - T - Bm );
	let ground = `M${ f1( X( 0 ) ) } ${ f1( Y( yMin ) ) }`;
	for ( let i = 0; i <= hor.length; i ++ ) ground += `L${ f1( X( i * 360 / hor.length ) ) } ${ f1( Y( hor[ i % hor.length ] ) ) }`;
	ground += `L${ f1( X( 360 ) ) } ${ f1( Y( yMin ) ) }Z`;
	const step = yMax > 16 ? 10 : 5;
	let grid = '';
	for ( let e = 0; e <= yMax; e += step ) grid += `<line x1="${ L }" x2="${ W - Rt }" y1="${ f1( Y( e ) ) }" y2="${ f1( Y( e ) ) }" stroke="${ e === 0 ? '#6b6b75' : '#2a2a31' }" stroke-width="1"/>` +
		`<text x="${ L - 4 }" y="${ f1( Y( e ) + 3.5 ) }" text-anchor="end">${ e }&#176;</text>`;
	const compass = COMPASS.map( ( [ az, t ] ) => `<text x="${ f1( X( az ) ) }" y="${ H - 3 }" text-anchor="${ az === 0 ? 'start' : az === 360 ? 'end' : 'middle' }">${ t }</text>` ).join( '' );
	const dot = ( az, el, fill, title, shown ) => `<circle cx="${ f1( X( az ) ) }" cy="${ f1( Y( el ) ) }" r="4.5" fill="${ shown ? fill : '#141418' }" stroke="${ fill }" stroke-width="1.5"><title>${ title }</title></circle>`;
	return `<svg class="chart" viewBox="0 0 ${ W } ${ H }" role="img" aria-label="The skyline around this spot with the paths of the Sun and the Earth">
		<rect x="${ L }" y="${ T }" width="${ W - L - Rt }" height="${ H - T - Bm }" fill="#0a0a0b"/>
		${ grid }
		<path d="${ trackPath( year.sunTrack, X, Y ) }" fill="none" stroke="#ffd166" stroke-opacity=".35" stroke-width="1"/>
		<path d="${ trackPath( year.earthTrack, X, Y ) }" fill="none" stroke="#7fd6ff" stroke-opacity=".8" stroke-width="1"/>
		<path d="${ ground }" fill="#4a4a55" stroke="#c5c5c5" stroke-width="1" stroke-linejoin="round"/>
		${ now ? dot( now.sunAz, now.sunEl, '#ffd166', 'The Sun at the chosen time', now.sunShare > 0 ) + dot( now.earthAz, now.earthEl, '#7fd6ff', 'The Earth at the chosen time', now.earthUp ) : '' }
		${ compass }
	</svg>`;

}

function mix( a, b, t ) {

	return '#' + [ 0, 1, 2 ].map( k => Math.round( a[ k ] + ( b[ k ] - a[ k ] ) * t ).toString( 16 ).padStart( 2, '0' ) ).join( '' );

}

const MONTHS = [ 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec' ];

export function yearStrips( year ) {

	const n = year.sunStrip.length, W = 298, L = 3, w = ( W - 2 * L ) / n;
	let sun = '', earth = '';
	for ( let b = 0; b < n; b ++ ) {

		const x = f1( L + b * w ), ww = f1( w + 0.3 );
		sun += `<rect x="${ x }" y="12" width="${ ww }" height="12" fill="${ mix( [ 20, 16, 12 ], [ 255, 214, 110 ], year.sunStrip[ b ] ) }"/>`;
		earth += `<rect x="${ x }" y="40" width="${ ww }" height="12" fill="${ mix( [ 12, 22, 28 ], [ 127, 214, 255 ], year.earthStrip[ b ] ) }"/>`;

	}
	// a tick at the start of each month
	let ticks = '';
	const t0 = year.start.getTime(), span = HOURS * HOUR;
	const d = new Date( Date.UTC( year.start.getUTCFullYear(), year.start.getUTCMonth() + 1, 1 ) );
	while ( d.getTime() < t0 + span ) {

		const x = L + ( d.getTime() - t0 ) / span * ( W - 2 * L );
		ticks += `<line x1="${ f1( x ) }" x2="${ f1( x ) }" y1="54" y2="58" stroke="#6b6b75"/><text x="${ f1( x + 2 ) }" y="66">${ MONTHS[ d.getUTCMonth() ] }</text>`;
		d.setUTCMonth( d.getUTCMonth() + 1 );

	}
	return `<svg class="chart" viewBox="0 0 ${ W } 68" role="img" aria-label="Sunlight and Earth in view through the next twelve months">
		<text x="${ L }" y="9">Sun in view (bright = all of it)</text>${ sun }
		<text x="${ L }" y="37">Earth in view</text>${ earth }${ ticks }
	</svg>`;

}

// height along a line; pts = [ { d, h } ]
export function profileChart( pts, total ) {

	const W = 298, H = 130, L = 38, Rt = 6, T = 8, Bm = 18;
	const ok = pts.filter( p => Number.isFinite( p.h ) );
	if ( ok.length < 2 || ! ( total > 0 ) ) return '';
	let lo = Infinity, hi = - Infinity;
	for ( const p of ok ) {

		if ( p.h < lo ) lo = p.h;
		if ( p.h > hi ) hi = p.h;

	}
	const pad = Math.max( ( hi - lo ) * 0.08, 20 );
	lo -= pad; hi += pad;
	const X = d => L + d / total * ( W - L - Rt ), Y = h => T + ( hi - h ) / ( hi - lo ) * ( H - T - Bm );
	let line = '';
	ok.forEach( ( p, i ) => line += ( i ? 'L' : 'M' ) + f1( X( p.d ) ) + ' ' + f1( Y( p.h ) ) );
	const area = line + `L${ f1( X( ok[ ok.length - 1 ].d ) ) } ${ H - Bm }L${ f1( X( ok[ 0 ].d ) ) } ${ H - Bm }Z`;
	const niceStep = span => {

		const raw = span / 3, p = Math.pow( 10, Math.floor( Math.log10( raw ) ) );
		return [ 1, 2, 5, 10 ].map( m => m * p ).find( s => s >= raw );

	};
	const hs = niceStep( hi - lo );
	let grid = '';
	for ( let h = Math.ceil( lo / hs ) * hs; h <= hi; h += hs ) grid += `<line x1="${ L }" x2="${ W - Rt }" y1="${ f1( Y( h ) ) }" y2="${ f1( Y( h ) ) }" stroke="#2a2a31"/>` +
		`<text x="${ L - 4 }" y="${ f1( Y( h ) + 3.5 ) }" text-anchor="end">${ hs >= 100 && Math.abs( h ) >= 1000 ? ( h / 1000 ).toFixed( 1 ) + ' km' : Math.round( h ) + ' m' }</text>`;
	const km = total / 1000;
	return `<svg class="chart" viewBox="0 0 ${ W } ${ H }" role="img" aria-label="Height of the ground along the measured line">
		<rect x="${ L }" y="${ T }" width="${ W - L - Rt }" height="${ H - T - Bm }" fill="#0a0a0b"/>${ grid }
		<path d="${ area }" fill="#5fe8ff" fill-opacity=".14"/><path d="${ line }" fill="none" stroke="#5fe8ff" stroke-width="1.5" stroke-linejoin="round"/>
		<text x="${ L }" y="${ H - 4 }">A</text><text x="${ W - Rt }" y="${ H - 4 }" text-anchor="end">B, ${ km < 10 ? km.toFixed( 2 ) : km.toFixed( 1 ) } km</text>
	</svg>`;

}
