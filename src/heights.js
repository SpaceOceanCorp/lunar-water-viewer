// The height grid (heights.png, built by tools/build_heights.py from LOLA) and what is worked out
// from it: which ground the Sun reaches, the horizon around a spot, and height along a line.
// No browser or three.js code here, so the same math runs in the checks (tools/check_light.mjs).

import { R, B, D2R, unitFromLatLon, unitFromXY, xyFromUnit, localFrame, dot } from './geo.js';

export const HN = 2048;                 // cells per side
export const CELL = 2 * B / HN;         // 296.875 m

// heights.png holds, for each cell, how far the height is from a guess made from its neighbours
// (see tools/build_heights.py). gray = the image's 8-bit gray values, HN wide and 2 x HN tall.
export function decodeHeights( gray ) {

	const n = HN, h = new Int16Array( n * n );
	for ( let r = 0; r < n; r ++ ) {

		for ( let c = 0; c < n; c ++ ) {

			const i = r * n + c;
			const z = gray[ i ] + 256 * gray[ i + n * n ];
			const d = ( z & 1 ) ? - ( ( z + 1 ) >> 1 ) : z >> 1;
			let guess = 0;
			if ( r > 0 && c > 0 ) guess = h[ i - 1 ] + h[ i - n ] - h[ i - n - 1 ];
			else if ( c > 0 ) guess = h[ i - 1 ];
			else if ( r > 0 ) guess = h[ i - n ];
			h[ i ] = d + guess;

		}

	}
	return h;

}

export class HeightGrid {

	constructor( h ) {

		this.h = h;

	}

	inside( x, y ) {

		return x >= - B && x <= B && y >= - B && y <= B;

	}

	// height (m above the 1737.4 km sphere) at map x, y, blended between the four nearest cell centres
	atXY( x, y ) {

		const h = this.h, m = HN - 1;
		let fx = ( x + B ) / CELL - 0.5, fy = ( B - y ) / CELL - 0.5;
		if ( fx < 0 ) fx = 0; else if ( fx > m ) fx = m;
		if ( fy < 0 ) fy = 0; else if ( fy > m ) fy = m;
		let i = fx | 0, j = fy | 0;
		if ( i >= m ) i = m - 1;
		if ( j >= m ) j = m - 1;
		const u = fx - i, v = fy - j, k = j * HN + i;
		const top = h[ k ] + ( h[ k + 1 ] - h[ k ] ) * u;
		const bot = h[ k + HN ] + ( h[ k + HN + 1 ] - h[ k + HN ] ) * u;
		return top + ( bot - top ) * v;

	}

	atUnit( n ) {

		const p = xyFromUnit( n );
		return this.atXY( p[ 0 ], p[ 1 ] );

	}

	atLatLon( lat, lon ) {

		return this.atUnit( unitFromLatLon( lat, lon ) );

	}

}

// ------------------------------------------------------------------ sunlight over the whole map
// The sweep works on a square grid laid flat on the pole: c runs toward the light, a across it, and
// v is height along the Moon's axis (up at the south pole). Sunlight travels in planes of constant a,
// so each row of the grid is its own problem: going from the sunward end, keep the upper outline
// (convex hull) of the ground passed so far; the steepest line from a new point up to that outline
// is its horizon toward the light. Curvature is included because c and v are true 3D coordinates.
// The result is the horizon's slope (tangent of the angle above the pole's level plane); a point is
// lit when the Sun stands higher than that. Ground outside the map casts no shadow here.

export const SWEEP_HALF = 427000;       // half-width of the sweep grid (m), wide enough for the map's corners
const SWEEP_K = { HN, CELL, B, R, G: SWEEP_HALF };

// Rows rowStart to rowEnd - 1 of the sweep; out gets (rowEnd - rowStart) x n values. This function
// and litRows use nothing from outside themselves, so the page can also run them in worker threads.
export function sweepRows( h, K, lightLonDeg, n, rowStart, rowEnd, out ) {

	const HN = K.HN, B = K.B, R = K.R, G = K.G;
	const m = HN - 1, s = 2 * G / n;
	const lam = lightLonDeg * Math.PI / 180;
	const cx = Math.cos( lam ), cy = Math.sin( lam );       // c axis (toward the light) in body x, y
	const ax = - cy, ay = cx;                               // a axis
	const twoR = 2 * R, invCell = 1 / K.CELL;
	const stackC = new Float64Array( n ), stackV = new Float64Array( n );
	for ( let i = rowStart; i < rowEnd; i ++ ) {

		const a = - G + ( i + 0.5 ) * s;
		let top = - 1, hPrev = 0, entered = false;
		const row = ( i - rowStart ) * n;
		for ( let j = n - 1; j >= 0; j -- ) {

			const c = - G + ( j + 0.5 ) * s;
			const bx = a * ax + c * cx, by = a * ay + c * cy;       // body x, y of the point
			const q = a * a + c * c;
			let hh = hPrev, v = 0, ok = true;
			// the height here depends on where the point is, and that depends a little on the height: two rounds settle it
			for ( let it = 0; it < 2; it ++ ) {

				const rr = R + hh;
				const v2 = rr * rr - q;
				if ( v2 <= 0 ) {

					ok = false;
					break;

				}
				v = Math.sqrt( v2 );
				const k = twoR / ( rr + v );
				const xs = k * by, ys = k * bx;
				if ( xs < - B || xs > B || ys < - B || ys > B ) {

					ok = false;
					break;

				}
				let fx = ( xs + B ) * invCell - 0.5, fy = ( B - ys ) * invCell - 0.5;
				if ( fx < 0 ) fx = 0; else if ( fx > m ) fx = m;
				if ( fy < 0 ) fy = 0; else if ( fy > m ) fy = m;
				let ii = fx | 0, jj = fy | 0;
				if ( ii >= m ) ii = m - 1;
				if ( jj >= m ) jj = m - 1;
				const u = fx - ii, w = fy - jj, kk = jj * HN + ii;
				const t0 = h[ kk ] + ( h[ kk + 1 ] - h[ kk ] ) * u;
				const t1 = h[ kk + HN ] + ( h[ kk + HN + 1 ] - h[ kk + HN ] ) * u;
				hh = t0 + ( t1 - t0 ) * w;

			}
			if ( ! ok ) {

				out[ row + j ] = NaN;
				if ( entered ) {

					// past the far edge of the map: the rest of this row is outside too
					for ( let jj = j - 1; jj >= 0; jj -- ) out[ row + jj ] = NaN;
					break;

				}
				continue;

			}
			entered = true;
			hPrev = hh;
			const rr = R + hh;
			v = Math.sqrt( rr * rr - q );
			while ( top >= 1 && ( stackV[ top - 1 ] - v ) * ( stackC[ top ] - c ) >= ( stackV[ top ] - v ) * ( stackC[ top - 1 ] - c ) ) top --;
			out[ row + j ] = top >= 0 ? ( stackV[ top ] - v ) / ( stackC[ top ] - c ) : - Infinity;
			top ++;
			stackC[ top ] = c;
			stackV[ top ] = v;

		}

	}
	return out;

}

export function sweepHorizon( grid, lightLonDeg, n, out ) {

	return sweepRows( grid.h, SWEEP_K, lightLonDeg, n, 0, n, out || new Float32Array( n * n ) );

}

// Share of the Sun's disc each sweep cell sees (0 to 255), for a light sunElDeg degrees above the
// pole's level plane. A very small discRadiusDeg gives a hard edge.
export function litRows( tanHorizon, sunElDeg, discRadiusDeg, out ) {

	const n = tanHorizon.length, STEPS = 1024;
	const table = new Uint8Array( STEPS + 1 );
	for ( let i = 0; i <= STEPS; i ++ ) {

		const x = - 1 + 2 * i / STEPS;
		table[ i ] = Math.round( 255 * ( 0.5 + ( x * Math.sqrt( Math.max( 0, 1 - x * x ) ) + Math.asin( x ) ) / Math.PI ) );

	}
	const e = sunElDeg * Math.PI / 180, r = Math.max( discRadiusDeg, 1e-4 ) * Math.PI / 180;
	// work with angles near the light only; away from it the answer is plainly 0 or 255
	const tLo = Math.tan( Math.max( e - r, - 1.5 ) ), tHi = Math.tan( Math.min( e + r, 1.5 ) );
	for ( let i = 0; i < n; i ++ ) {

		const t = tanHorizon[ i ];
		if ( ! ( t > tLo ) ) out[ i ] = 255;            // horizon below the whole disc (also cells outside the map)
		else if ( t >= tHi ) out[ i ] = 0;
		else out[ i ] = table[ Math.round( ( ( e - Math.atan( t ) ) / r + 1 ) * 0.5 * STEPS ) ];

	}
	return out;

}

export function litFromHorizon( tanHorizon, sunElDeg, discRadiusDeg, out ) {

	return litRows( tanHorizon, sunElDeg, discRadiusDeg, out || new Uint8Array( tanHorizon.length ) );

}

export { SWEEP_K };

// where a body-frame point falls on the sweep grid, as fractional row and column
export function sweepCoords( lightLonDeg, n, px, py ) {

	const lam = lightLonDeg * D2R, cx = Math.cos( lam ), cy = Math.sin( lam );
	const s = 2 * SWEEP_HALF / n;
	const c = px * cx + py * cy, a = - px * cy + py * cx;
	return [ ( a + SWEEP_HALF ) / s - 0.5, ( c + SWEEP_HALF ) / s - 0.5 ];

}

// ------------------------------------------------------------------ the horizon around one spot
// Height of the skyline (degrees above level) in nAz compass directions, seen from eyeM metres above
// the ground. Walks outward along each direction to the edge of the map; steps start at half a cell
// and grow slowly, so far hills are still sampled about every cell and a half.
export function horizonAt( grid, lat, lon, eyeM = 2, nAz = 720 ) {

	const f = localFrame( lat, lon );
	const h0 = grid.atUnit( f.n ) + eyeM;
	const p0 = ( R + h0 );
	const out = new Float32Array( nAz );
	for ( let k = 0; k < nAz; k ++ ) {

		const az = k * 360 / nAz * D2R;
		const tx = Math.cos( az ) * f.north[ 0 ] + Math.sin( az ) * f.east[ 0 ];
		const ty = Math.cos( az ) * f.north[ 1 ] + Math.sin( az ) * f.east[ 1 ];
		const tz = Math.cos( az ) * f.north[ 2 ] + Math.sin( az ) * f.east[ 2 ];
		let best = - Infinity;
		for ( let d = CELL * 0.5, step = CELL * 0.5; d < 900000; d += step, step *= 1.004 ) {

			const ang = d / R, ca = Math.cos( ang ), sa = Math.sin( ang );
			const n = [ ca * f.n[ 0 ] + sa * tx, ca * f.n[ 1 ] + sa * ty, ca * f.n[ 2 ] + sa * tz ];
			if ( n[ 2 ] > - 0.9 ) break;
			const p = xyFromUnit( n );
			if ( ! grid.inside( p[ 0 ], p[ 1 ] ) ) break;
			const r = R + grid.atXY( p[ 0 ], p[ 1 ] );
			// the sample's height above the spot's level plane, and its distance along that plane
			const up = r * ca - p0, along = r * sa;
			const t = up / along;
			if ( t > best ) best = t;

		}
		out[ k ] = best === - Infinity ? - 90 : Math.atan( best ) / D2R;

	}
	return out;

}

// skyline height at any compass direction, blended between the two nearest samples
export function horizonToward( horizon, azDeg ) {

	const n = horizon.length, f = ( ( azDeg % 360 ) + 360 ) % 360 / 360 * n;
	const i = Math.floor( f ) % n, u = f - Math.floor( f );
	return horizon[ i ] * ( 1 - u ) + horizon[ ( i + 1 ) % n ] * u;

}

// ------------------------------------------------------------------ height along a line
// samples points along the great circle from one place to another
export function profileBetween( grid, lat1, lon1, lat2, lon2, samples = 256 ) {

	const a = unitFromLatLon( lat1, lon1 ), b = unitFromLatLon( lat2, lon2 );
	const cr = [ a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];
	const total = Math.atan2( Math.hypot( cr[ 0 ], cr[ 1 ], cr[ 2 ] ), dot( a, b ) );
	const pts = [];
	const st = Math.sin( total ) || 1;
	for ( let i = 0; i < samples; i ++ ) {

		const t = i / ( samples - 1 );
		const wa = total < 1e-9 ? 1 - t : Math.sin( ( 1 - t ) * total ) / st, wb = total < 1e-9 ? t : Math.sin( t * total ) / st;
		const n = [ wa * a[ 0 ] + wb * b[ 0 ], wa * a[ 1 ] + wb * b[ 1 ], wa * a[ 2 ] + wb * b[ 2 ] ];
		const p = xyFromUnit( n );
		pts.push( { d: t * total * R, h: grid.inside( p[ 0 ], p[ 1 ] ) ? grid.atXY( p[ 0 ], p[ 1 ] ) : NaN, n } );

	}
	return { distance: total * R, pts };

}

export { unitFromXY };
