// Tests for src/heights.js: the height grid, the sunlight sweep over the whole map, the skyline
// around one spot, and height along a line. Uses the real grid (heights.png) and made-up grids:
// a smooth sphere (all heights zero) and a sphere with one hill.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
	HN, CELL, decodeHeights, HeightGrid, SWEEP_HALF, SWEEP_K, sweepRows, sweepHorizon, litRows, litFromHorizon,
	sweepCoords, horizonAt, horizonToward, profileBetween,
} from '../src/heights.js';
import { R, B, D2R, SUN_RADIUS_DEG, unitFromLatLon, xyFromLatLon, localFrame, azElOf, groundDistance } from '../src/geo.js';
import { realGrid, flatGrid, near, length } from './helpers.mjs';

const N = 256;                          // sweep cells per side in most tests here
const S = 2 * SWEEP_HALF / N;           // width of one sweep cell (m)

// where the middle of sweep cell (row i, column j) is: a across the light, c toward it, and body x, y
function sweepCell( lightLonDeg, i, j ) {

	const lam = lightLonDeg * D2R, cx = Math.cos( lam ), cy = Math.sin( lam );
	const a = - SWEEP_HALF + ( i + 0.5 ) * S, c = - SWEEP_HALF + ( j + 0.5 ) * S;
	return { a, c, bx: - a * cy + c * cx, by: a * cx + c * cy };

}

// number of places where two arrays differ (NaN counts as equal to NaN)
function differences( p, q ) {

	let count = p.length === q.length ? 0 : 1;
	for ( let k = 0; k < p.length; k ++ ) if ( ! Object.is( p[ k ], q[ k ] ) ) count ++;
	return count;

}

// ------------------------------------------------------------------ the grid itself

test( 'the grid has 2048 cells a side, each 296.875 m wide', () => {

	assert.equal( HN, 2048 );
	assert.equal( CELL, 296.875 );
	assert.equal( CELL * HN, 2 * B );
	assert.equal( SWEEP_HALF, 427000 );
	assert.deepEqual( SWEEP_K, { HN, CELL, B, R, G: SWEEP_HALF } );
	// the sweep grid must reach the map's corners: a corner is B * sqrt(2) from the pole on the map
	const corner = unitFromLatLon( ...cornerLatLon() );
	assert.ok( R * Math.hypot( corner[ 0 ], corner[ 1 ] ) < SWEEP_HALF, 'the corner of the map is inside the sweep grid' );

} );

// latitude and longitude of the map corner x = B, y = B
function cornerLatLon() {

	const rho = B * Math.SQRT2;
	return [ - 90 + 2 * Math.atan( rho / ( 2 * R ) ) / D2R, 45 ];

}

// the packing that decodeHeights undoes, as tools/build_heights.py describes it: each cell holds how
// far its height is from a guess made from the cells to the left and above
function encodeHeights( h ) {

	const n = HN, gray = new Uint8Array( 2 * n * n );
	for ( let r = 0; r < n; r ++ ) {

		for ( let c = 0; c < n; c ++ ) {

			const i = r * n + c;
			let guess = 0;
			if ( r > 0 && c > 0 ) guess = h[ i - 1 ] + h[ i - n ] - h[ i - n - 1 ];
			else if ( c > 0 ) guess = h[ i - 1 ];
			else if ( r > 0 ) guess = h[ i - n ];
			const d = h[ i ] - guess, z = d >= 0 ? 2 * d : - 2 * d - 1;
			if ( z > 65535 ) throw new Error( 'test grid too rough to pack' );
			gray[ i ] = z & 255;
			gray[ i + n * n ] = z >> 8;

		}

	}
	return gray;

}

test( 'decodeHeights: an all-zero image is an all-zero grid', () => {

	const h = decodeHeights( new Uint8Array( 2 * HN * HN ) );
	assert.ok( h instanceof Int16Array );
	assert.equal( h.length, HN * HN );
	assert.ok( h.every( v => v === 0 ) );

} );

test( 'decodeHeights undoes the packing for a made-up grid with hills, hollows and spikes', () => {

	const h = new Int16Array( HN * HN );
	for ( let r = 0; r < HN; r ++ ) {

		for ( let c = 0; c < HN; c ++ ) h[ r * HN + c ] = Math.round( 3000 * Math.sin( r / 97 ) * Math.cos( c / 61 ) + 1500 * Math.sin( ( r + 2 * c ) / 13 ) );

	}
	// single cells far above and below their neighbors, and the corners
	for ( const [ r, c, v ] of [ [ 0, 0, - 7287 ], [ 0, HN - 1, 7022 ], [ HN - 1, 0, 6000 ], [ HN - 1, HN - 1, - 6000 ], [ 500, 700, 7300 ], [ 501, 701, - 7300 ], [ 1200, 3, 7000 ], [ 7, 1900, - 7000 ] ] ) h[ r * HN + c ] = v;
	const back = decodeHeights( encodeHeights( h ) );
	assert.equal( differences( back, h ), 0 );

} );

test( 'the real grid runs from -7287 m to 7022 m', () => {

	const h = realGrid().h;
	assert.equal( h.length, HN * HN );
	let lo = Infinity, hi = - Infinity;
	for ( let i = 0; i < h.length; i ++ ) {

		if ( h[ i ] < lo ) lo = h[ i ];
		if ( h[ i ] > hi ) hi = h[ i ];

	}
	assert.equal( lo, - 7287 );
	assert.equal( hi, 7022 );

} );

test( 'the real grid: the floor of Shackleton crater is about -2783 m, Mons Malapert about 5121 m', () => {

	const grid = realGrid();
	near( grid.atLatLon( - 89.67, 129.2 ), - 2783, 3, 'floor of Shackleton crater' );
	near( grid.atLatLon( - 85.99, 2.93 ), 5121, 3, 'Mons Malapert' );
	// the same places written with other longitudes for the same direction
	near( grid.atLatLon( - 89.67, 129.2 - 360 ), - 2783, 3, 'floor of Shackleton crater, longitude west' );
	near( grid.atLatLon( - 85.99, 362.93 ), 5121, 3, 'Mons Malapert, longitude past 360' );

} );

test( 'HeightGrid.atXY blends between the four nearest cell centers', () => {

	// a tilted plane: height = 3 x column + 5 x row; blending must give the plane back exactly
	const h = new Int16Array( HN * HN );
	for ( let r = 0; r < HN; r ++ ) for ( let c = 0; c < HN; c ++ ) h[ r * HN + c ] = 3 * c + 5 * r;
	const grid = new HeightGrid( h );
	const centerX = c => - B + ( c + 0.5 ) * CELL, centerY = r => B - ( r + 0.5 ) * CELL;
	// at cell centers: the cell's own height (row 0 is the +y edge, column 0 the -x edge)
	for ( const [ r, c ] of [ [ 0, 0 ], [ 0, HN - 1 ], [ HN - 1, 0 ], [ HN - 1, HN - 1 ], [ 1024, 1024 ], [ 17, 2000 ], [ 1500, 3 ] ] ) {

		near( grid.atXY( centerX( c ), centerY( r ) ), 3 * c + 5 * r, 1e-6, `center of row ${ r }, column ${ c }` );

	}
	// between centers
	for ( const [ fr, fc ] of [ [ 0.5, 0.5 ], [ 10.25, 20.75 ], [ 1023.5, 1023.5 ], [ 2046.9, 0.1 ], [ 700.333, 1999.667 ] ] ) {

		near( grid.atXY( centerX( fc ), centerY( fr ) ), 3 * fc + 5 * fr, 1e-6, `row ${ fr }, column ${ fc }` );

	}
	// past the outermost cell centers the edge value is held
	near( grid.atXY( - B, centerY( 40 ) ), 5 * 40, 1e-6, 'left edge' );
	near( grid.atXY( - 2 * B, centerY( 40 ) ), 5 * 40, 1e-6, 'left of the map' );
	near( grid.atXY( B, centerY( 40 ) ), 3 * ( HN - 1 ) + 5 * 40, 1e-6, 'right edge' );
	near( grid.atXY( centerX( 40 ), B ), 3 * 40, 1e-6, 'top edge' );
	near( grid.atXY( centerX( 40 ), - 2 * B ), 3 * 40 + 5 * ( HN - 1 ), 1e-6, 'below the map' );

} );

test( 'HeightGrid.inside is true on the map square and its edge, false outside', () => {

	const grid = flatGrid();
	for ( const [ x, y ] of [ [ 0, 0 ], [ B, B ], [ - B, B ], [ B, - B ], [ - B, - B ], [ 123456, - 250000 ] ] ) assert.equal( grid.inside( x, y ), true, `(${ x }, ${ y })` );
	for ( const [ x, y ] of [ [ B + 0.001, 0 ], [ 0, B + 0.001 ], [ - B - 0.001, 0 ], [ 0, - B - 0.001 ], [ 1e9, 1e9 ], [ NaN, 0 ] ] ) assert.equal( grid.inside( x, y ), false, `(${ x }, ${ y })` );

} );

test( 'HeightGrid.atLatLon, atUnit and atXY give the same height for the same place', () => {

	const grid = realGrid();
	for ( const [ lat, lon ] of [ [ - 89.67, 129.2 ], [ - 89.45, 222.69 ], [ - 85.99, 2.93 ], [ - 82, 300 ], [ - 90, 0 ] ] ) {

		const want = grid.atXY( ...xyFromLatLon( lat, lon ) );
		assert.equal( grid.atLatLon( lat, lon ), want );
		assert.equal( grid.atUnit( unitFromLatLon( lat, lon ) ), want );

	}

} );

// ------------------------------------------------------------------ sunlight over the whole map

test( 'sweepRows done in two halves, or in three uneven parts, equals sweepHorizon done at once', () => {

	const grid = realGrid();
	for ( const lon of [ 0, 200, 37.5 ] ) {

		const whole = sweepHorizon( grid, lon, N );
		assert.equal( whole.length, N * N );
		const parts = ( cuts ) => {

			const out = new Float32Array( N * N );
			for ( let k = 0; k + 1 < cuts.length; k ++ ) {

				const piece = new Float32Array( ( cuts[ k + 1 ] - cuts[ k ] ) * N );
				sweepRows( grid.h, SWEEP_K, lon, N, cuts[ k ], cuts[ k + 1 ], piece );
				out.set( piece, cuts[ k ] * N );

			}
			return out;

		};
		assert.equal( differences( parts( [ 0, N / 2, N ] ), whole ), 0, `two halves, light from longitude ${ lon }` );
		assert.equal( differences( parts( [ 0, 5, 131, N ] ), whole ), 0, `three parts, light from longitude ${ lon }` );
		// a sweep into an array handed in gives the same numbers
		const given = new Float32Array( N * N ).fill( 7 );
		assert.equal( sweepHorizon( grid, lon, N, given ), given );
		assert.equal( differences( given, whole ), 0 );
		// the real map has ground in it: most of the cells over the map hold a real slope
		let real = 0;
		for ( const t of whole ) if ( Number.isFinite( t ) ) real ++;
		assert.ok( real > 30000, `${ real } cells with a real slope` );

	}

} );

test( 'sweepRows and litRows use nothing from outside themselves (the page runs copies of them in worker threads)', () => {

	// rebuild both from their own text, the way src/light.js hands them to its workers
	const sweepCopy = new Function( 'return ' + sweepRows.toString() )();
	const litCopy = new Function( 'return ' + litRows.toString() )();
	const h = realGrid().h;
	const a = sweepRows( h, SWEEP_K, 123, N, 100, 140, new Float32Array( 40 * N ) );
	const b = sweepCopy( h, SWEEP_K, 123, N, 100, 140, new Float32Array( 40 * N ) );
	assert.equal( differences( a, b ), 0 );
	const la = litRows( a, 0.8, SUN_RADIUS_DEG, new Uint8Array( a.length ) ), lb = litCopy( b, 0.8, SUN_RADIUS_DEG, new Uint8Array( b.length ) );
	assert.equal( differences( la, lb ), 0 );

} );

test( 'litRows never decreases when the light is raised', () => {

	const grid = realGrid();
	const heights = [];
	for ( let e = - 3; e <= 3.0001; e += 0.1 ) heights.push( e );
	heights.push( 5, 10, 20, 45, 80 );
	for ( const lon of [ 0, 200 ] ) {

		const tan = sweepHorizon( grid, lon, N );
		for ( const radius of [ SUN_RADIUS_DEG, 0 ] ) {

			let last = litFromHorizon( tan, heights[ 0 ], radius ), lastSum = 0, firstSum = 0;
			for ( const v of last ) firstSum += v;
			lastSum = firstSum;
			for ( let k = 1; k < heights.length; k ++ ) {

				const lit = litFromHorizon( tan, heights[ k ], radius );
				let fell = 0, sum = 0;
				for ( let i = 0; i < lit.length; i ++ ) {

					if ( lit[ i ] < last[ i ] ) fell ++;
					sum += lit[ i ];

				}
				assert.equal( fell, 0, `cells that got darker going from ${ heights[ k - 1 ] } to ${ heights[ k ] } degrees, light from longitude ${ lon }, disc radius ${ radius }` );
				last = lit;
				lastSum = sum;

			}
			// and raising the light did light more ground
			assert.ok( lastSum > firstSum + 255 * 1000, 'more ground is lit at 80 degrees than at -3 degrees' );

		}

	}

} );

test( 'litRows: cells outside the map and cells with nothing sunward of them count as lit', () => {

	const tan = Float32Array.of( NaN, - Infinity, - 0.5, 0, 0.5, Infinity );
	// light at 10 degrees, hard edge: slopes below tan(10 degrees) = 0.176 are lit
	assert.deepEqual( Array.from( litFromHorizon( tan, 10, 0 ) ), [ 255, 255, 255, 255, 0, 0 ] );
	// litFromHorizon makes its own array when none is given, and fills the one given otherwise
	const out = new Uint8Array( tan.length );
	assert.equal( litRows( tan, 10, 0, out ), out );
	assert.equal( litFromHorizon( tan, 10, 0, out ), out );
	assert.deepEqual( Array.from( out ), [ 255, 255, 255, 255, 0, 0 ] );

} );

test( 'litRows: the share of the disc in view follows the height of the light above the horizon', () => {

	// horizons from -1 to +1 Sun radius around a light 1 degree up
	const steps = 41, tan = new Float32Array( steps ), x = [];
	for ( let k = 0; k < steps; k ++ ) {

		x.push( - 1 + 2 * k / ( steps - 1 ) );                 // (light - horizon) / radius
		tan[ k ] = Math.tan( ( 1 - x[ k ] * SUN_RADIUS_DEG ) * D2R );

	}
	const lit = litFromHorizon( tan, 1, SUN_RADIUS_DEG );
	for ( let k = 0; k < steps; k ++ ) {

		// area of the disc above the horizon, the same formula as discShare in src/geo.js
		const share = 0.5 + ( x[ k ] * Math.sqrt( Math.max( 0, 1 - x[ k ] * x[ k ] ) ) + Math.asin( x[ k ] ) ) / Math.PI;
		near( lit[ k ], 255 * share, 1.5, `light ${ x[ k ] } disc radii above the horizon` );

	}

} );

test( 'smooth sphere, light exactly level: ground past the pole is dark, ground on the near side is lit', () => {

	const grid = flatGrid();
	for ( const lon of [ 0, 30, 135 ] ) {

		const tan = sweepHorizon( grid, lon, N );
		const lit = litFromHorizon( tan, 0, 1e-4 );         // a disc this small gives a hard edge
		let far = 0, nearSide = 0, first = 0;
		for ( let i = 0; i < N; i ++ ) {

			for ( let j = 0; j < N; j ++ ) {

				const t = tan[ i * N + j ], at = `row ${ i }, column ${ j }, light from longitude ${ lon }`;
				if ( Number.isNaN( t ) ) continue;              // outside the map
				if ( t === - Infinity ) {

					// the first cell of its row from the sunward end: nothing stands in front of it
					assert.ok( j === N - 1 || Number.isNaN( tan[ i * N + j + 1 ] ), 'nothing sunward of ' + at );
					assert.equal( lit[ i * N + j ], 255, at );
					first ++;
					continue;

				}
				const { a, c } = sweepCell( lon, i, j );
				// on a sphere the horizon toward the light is the slope of the ground to the next cell sunward
				const v0 = Math.sqrt( R * R - a * a - c * c ), v1 = Math.sqrt( R * R - a * a - ( c + S ) * ( c + S ) );
				near( t, ( v1 - v0 ) / S, 1e-6, 'slope at ' + at );
				if ( c < - S ) {

					// away from the light, past the pole: the ground itself rises toward the light
					assert.ok( t > 0, 'horizon above level at ' + at );
					assert.equal( lit[ i * N + j ], 0, 'dark at ' + at );
					far ++;

				} else if ( c > 0 ) {

					assert.ok( t < 0, 'horizon below level at ' + at );
					assert.equal( lit[ i * N + j ], 255, 'lit at ' + at );
					nearSide ++;

				}

			}

		}
		assert.ok( far > 15000 && nearSide > 15000, `${ far } cells past the pole and ${ nearSide } on the near side were checked` );
		assert.ok( first >= 180, `${ first } rows cross the map` );

	}

} );

test( 'smooth sphere, light exactly level, real Sun disc: the line through the pole sees half the Sun', () => {

	const grid = flatGrid();
	const tan = sweepHorizon( grid, 0, N );
	const lit = litFromHorizon( tan, 0, SUN_RADIUS_DEG );
	const mid = N / 2 - 1;      // the cell just past the pole; the next cell sunward is as high as it is
	for ( const i of [ 40, 100, 127, 128, 200 ] ) {

		assert.equal( tan[ i * N + mid ], 0, `level horizon in row ${ i }` );
		near( lit[ i * N + mid ], 127.5, 0.5, `half the disc in row ${ i }` );
		// cells the same distance before and after it see shares that add up to the whole disc
		for ( let k = 1; k <= 6; k ++ ) near( lit[ i * N + mid - k ] + lit[ i * N + mid + k ], 255, 1, `row ${ i }, ${ k } cells either side` );
		// the Sun's radius, 0.27 degrees, is 8.1 km of ground (under 3 cells): farther past the pole
		// than that none of the disc shows, and that far on the near side all of it does
		assert.equal( lit[ i * N + mid - 4 ], 0 );
		assert.equal( lit[ i * N + mid + 4 ], 255 );

	}

} );

// a smooth sphere with one flat-topped hill, placed so that the middle of sweep cell (i0, j0) is on it
function hillGrid( lightLonDeg, i0, j0, height ) {

	const h = new Int16Array( HN * HN );
	const { a, c, bx, by } = sweepCell( lightLonDeg, i0, j0 );
	const rr = R + height, v = Math.sqrt( rr * rr - a * a - c * c ), k = 2 * R / ( rr + v );
	const col = Math.floor( ( k * by + B ) / CELL ), row = Math.floor( ( B - k * bx ) / CELL );
	// 9 x 9 grid cells (2.7 km): wider than the blending, narrower than one sweep cell (3.3 km)
	for ( let r = row - 4; r <= row + 4; r ++ ) for ( let cc = col - 4; cc <= col + 4; cc ++ ) h[ r * HN + cc ] = height;
	return { grid: new HeightGrid( h ), a, c, bx, by, top: v };

}

const HILLS = [ [ 0, 128, 200 ], [ 40, 100, 170 ], [ 250, 150, 140 ] ];     // light longitude, sweep row, sweep column
const HILL_M = 2000;

test( 'one hill: the cell just behind it is dark with a low light and lit with a high light', () => {

	for ( const [ lon, i0, j0 ] of HILLS ) {

		const hill = hillGrid( lon, i0, j0, HILL_M ), at = `light from longitude ${ lon }`;
		const tan = sweepHorizon( hill.grid, lon, N );
		const behind = i0 * N + j0 - 1, front = i0 * N + j0 + 1;
		const low = litFromHorizon( tan, 5, SUN_RADIUS_DEG ), high = litFromHorizon( tan, 45, SUN_RADIUS_DEG );
		assert.equal( low[ behind ], 0, 'behind the hill, light 5 degrees up, ' + at );
		assert.equal( high[ behind ], 255, 'behind the hill, light 45 degrees up, ' + at );
		// the hill itself, the cell in front of it and the cells beside the shadow are lit both times
		for ( const cell of [ i0 * N + j0, front, ( i0 - 1 ) * N + j0 - 1, ( i0 + 1 ) * N + j0 - 1 ] ) {

			assert.equal( low[ cell ], 255, 'outside the shadow, light 5 degrees up, ' + at );
			assert.equal( high[ cell ], 255, 'outside the shadow, light 45 degrees up, ' + at );

		}
		// with the light exactly as high as the hilltop looks from behind, half the disc shows
		const edge = Math.atan( tan[ behind ] ) / D2R;
		assert.ok( edge > 20 && edge < 35, `the hilltop stands ${ edge } degrees high from the next cell` );
		near( litFromHorizon( tan, edge, SUN_RADIUS_DEG )[ behind ], 127.5, 0.5, 'half the disc, ' + at );

	}

} );

test( 'one hill: the horizon behind it is the line to the hilltop, and its shadow is as long as that makes it', () => {

	for ( const [ lon, i0, j0 ] of HILLS ) {

		const hill = hillGrid( lon, i0, j0, HILL_M ), at = `light from longitude ${ lon }`;
		const tan = sweepHorizon( hill.grid, lon, N );
		const low = litFromHorizon( tan, 5, SUN_RADIUS_DEG );
		let dark = 0, lit = 0;
		for ( let k = 1; k <= 10; k ++ ) {

			// heights along the Moon's axis of the hilltop and of the bare sphere k cells behind it
			const c = hill.c - k * S, v = Math.sqrt( R * R - hill.a * hill.a - c * c );
			const slope = ( hill.top - v ) / ( k * S ), angle = Math.atan( slope ) / D2R;
			near( tan[ i0 * N + j0 - k ], slope, 1e-6, `slope ${ k } cells behind the hill, ${ at }` );
			if ( angle > 5 + SUN_RADIUS_DEG ) {

				assert.equal( low[ i0 * N + j0 - k ], 0, `${ k } cells behind the hill is in shadow, ${ at }` );
				dark ++;

			} else if ( angle < 5 - SUN_RADIUS_DEG ) {

				assert.equal( low[ i0 * N + j0 - k ], 255, `${ k } cells behind the hill is past the shadow, ${ at }` );
				lit ++;

			}

		}
		assert.ok( dark >= 2 && lit >= 4, `${ dark } cells in shadow and ${ lit } past it were checked` );

	}

} );

test( 'sweepCoords gives the row and column of a body point on the sweep grid', () => {

	// the pole is in the middle
	assert.deepEqual( sweepCoords( 0, N, 0, 0 ), [ N / 2 - 0.5, N / 2 - 0.5 ] );
	assert.deepEqual( sweepCoords( 77, N, 0, 0 ).map( v => Math.round( v * 1e9 ) / 1e9 ), [ N / 2 - 0.5, N / 2 - 0.5 ] );
	// one cell width toward the light is one column on; one cell width across it is one row on
	const lam = 77 * D2R;
	const [ r1, c1 ] = sweepCoords( 77, N, S * Math.cos( lam ), S * Math.sin( lam ) );
	near( r1, N / 2 - 0.5, 1e-9, 'row after a step toward the light' );
	near( c1, N / 2 + 0.5, 1e-9, 'column after a step toward the light' );
	const [ r2, c2 ] = sweepCoords( 77, N, - S * Math.sin( lam ), S * Math.cos( lam ) );
	near( r2, N / 2 + 0.5, 1e-9, 'row after a step across the light' );
	near( c2, N / 2 - 0.5, 1e-9, 'column after a step across the light' );
	// it finds the hill of the tests above in the cell the sweep puts it in
	for ( const [ lon, i0, j0 ] of HILLS ) {

		const hill = hillGrid( lon, i0, j0, HILL_M );
		const [ fi, fj ] = sweepCoords( lon, N, hill.bx, hill.by );
		near( fi, i0, 1e-9, 'row of the hill' );
		near( fj, j0, 1e-9, 'column of the hill' );
		const tan = sweepHorizon( hill.grid, lon, N );
		// the hilltop looks down on the ground in front of it; the bare sphere there does not look down as far
		assert.ok( tan[ Math.round( fi ) * N + Math.round( fj ) ] < tan[ Math.round( fi ) * N + Math.round( fj ) + 1 ] );

	}

} );

// ------------------------------------------------------------------ the horizon around one spot

test( 'horizonAt on a smooth sphere from 2 m up: about -0.087 degrees in every direction', () => {

	const grid = flatGrid();
	const dip = - Math.acos( R / ( R + 2 ) ) / D2R;        // the dip of the horizon
	near( dip, - 0.087, 0.0005, 'dip from 2 m' );
	for ( const [ lat, lon ] of [ [ - 90, 0 ], [ - 88, 200 ], [ - 85, 45 ] ] ) {

		const hz = horizonAt( grid, lat, lon, 2, 72 );
		assert.equal( hz.length, 72 );
		for ( let k = 0; k < hz.length; k ++ ) near( hz[ k ], dip, 0.001, `skyline at (${ lat }, ${ lon }), direction ${ k * 5 } degrees` );

	}
	// the default is 2 m up and 720 directions
	const hz = horizonAt( grid, - 89, 10 );
	assert.equal( hz.length, 720 );
	for ( const v of hz ) near( v, dip, 0.001, 'skyline with the default settings' );

} );

test( 'horizonAt on a smooth sphere: the dip grows with height the way acos(R / (R + h)) says', () => {

	const grid = flatGrid();
	for ( const eye of [ 10, 100, 1000 ] ) {

		const dip = - Math.acos( R / ( R + eye ) ) / D2R;
		for ( const v of horizonAt( grid, - 90, 0, eye, 8 ) ) near( v, dip, 0.001, `skyline from ${ eye } m` );

	}

} );

test( 'horizonAt on the real grid: the floor of Shackleton crater is walled in all around', () => {

	// the crater is about 21 km wide and 4 km deep, so the rim stands about 20 degrees high from the middle
	const hz = horizonAt( realGrid(), - 89.67, 129.2, 2, 360 );
	for ( let k = 0; k < hz.length; k ++ ) assert.ok( hz[ k ] > 15 && hz[ k ] < 30, `skyline ${ hz[ k ] } degrees toward ${ k } degrees` );

} );

test( 'the map sweep and the single-spot skyline agree on crater floors', () => {

	// Two separate ways to the same thing: how high the ground stands toward the light. On a crater
	// floor the answer does not hang on the exact spot, so the two can be compared.
	const grid = realGrid(), n = 1024, tan = new Float32Array( n * n );
	const places = [ [ - 89.67, 129.2 ], [ - 88.1, 44.9 ], [ - 87.45, 355 ] ].map( ( [ lat, lon ] ) => {

		const frame = localFrame( lat, lon ), r = R + grid.atUnit( frame.n );
		return { lat, lon, frame, px: r * frame.n[ 0 ], py: r * frame.n[ 1 ], skyline: horizonAt( grid, lat, lon, 2, 720 ) };

	} );
	for ( const lightLon of [ 20, 140, 260 ] ) {

		sweepHorizon( grid, lightLon, n, tan );
		for ( const p of places ) {

			const [ fi, fj ] = sweepCoords( lightLon, n, p.px, p.py );
			const t = tan[ Math.round( fi ) * n + Math.round( fj ) ];
			assert.ok( Number.isFinite( t ), 'the place is on the map' );
			// the direction of a light that just clears the sweep's horizon, seen from the place
			const e = Math.atan( t ), l = lightLon * D2R;
			const [ az, el ] = azElOf( p.frame, [ Math.cos( e ) * Math.cos( l ), Math.cos( e ) * Math.sin( l ), - Math.sin( e ) ] );
			near( el, horizonToward( p.skyline, az ), 1.5, `horizon at (${ p.lat }, ${ p.lon }) toward longitude ${ lightLon }` );
			assert.ok( el > 3, `the floor at (${ p.lat }, ${ p.lon }) is below its skyline` );

		}

	}

} );

test( 'horizonToward blends between the two nearest directions and wraps around', () => {

	const hz = Float32Array.of( 0, 10, 20, 30 );        // toward 0, 90, 180 and 270 degrees
	const want = [ [ 0, 0 ], [ 45, 5 ], [ 90, 10 ], [ 135, 15 ], [ 180, 20 ], [ 270, 30 ], [ 315, 15 ], [ 360, 0 ], [ 405, 5 ], [ - 45, 15 ], [ - 90, 30 ], [ 22.5, 2.5 ], [ 337.5, 7.5 ] ];
	for ( const [ az, v ] of want ) near( horizonToward( hz, az ), v, 1e-9, `toward ${ az } degrees` );

} );

// ------------------------------------------------------------------ height along a line

test( 'profileBetween: from the floor of Shackleton crater up to the ridge', () => {

	const grid = realGrid();
	const from = [ - 89.67, 129.2 ], to = [ - 89.45, 222.69 ];
	const line = profileBetween( grid, ...from, ...to, 64 );
	near( line.distance, groundDistance( ...from, ...to ), 1e-6, 'length of the line' );
	assert.equal( line.pts.length, 64 );
	assert.equal( line.pts[ 0 ].d, 0 );
	near( line.pts[ 63 ].d, line.distance, 1e-6, 'distance of the last point' );
	near( line.pts[ 0 ].h, grid.atLatLon( ...from ), 1e-6, 'height at the start' );
	near( line.pts[ 63 ].h, grid.atLatLon( ...to ), 1e-6, 'height at the end' );
	for ( let k = 0; k < 64; k ++ ) {

		const p = line.pts[ k ];
		near( length( p.n ), 1, 1e-12, `point ${ k } is a unit vector` );
		near( p.h, grid.atUnit( p.n ), 1e-9, `height of point ${ k }` );
		if ( k > 0 ) near( p.d - line.pts[ k - 1 ].d, line.distance / 63, 1e-6, `even spacing at point ${ k }` );
		// each point is on the great circle: as far from the start as its d says
		near( R * Math.acos( Math.min( 1, p.n[ 0 ] * line.pts[ 0 ].n[ 0 ] + p.n[ 1 ] * line.pts[ 0 ].n[ 1 ] + p.n[ 2 ] * line.pts[ 0 ].n[ 2 ] ) ), p.d, 0.01, `distance of point ${ k } from the start` );

	}
	// the line climbs from about -2783 m to about 1948 m
	assert.ok( line.pts[ 63 ].h - line.pts[ 0 ].h > 4000 );
	// the default is 256 points
	assert.equal( profileBetween( grid, ...from, ...to ).pts.length, 256 );

} );

test( 'profileBetween: points off the map have no height', () => {

	// from the pole straight toward longitude 0 down to 70 S: the map ends near 80 S
	const line = profileBetween( realGrid(), - 90, 0, - 70, 0, 201 );
	near( line.distance, 20 * R * D2R, 1e-6, 'length of the line' );
	for ( let k = 0; k <= 200; k ++ ) {

		const lat = - 90 + k / 10, h = line.pts[ k ].h;
		if ( lat < - 80.05 ) assert.ok( Number.isFinite( h ), `a height at latitude ${ lat }` );
		if ( lat > - 79.95 ) assert.ok( Number.isNaN( h ), `no height at latitude ${ lat }` );

	}

} );

test( 'profileBetween: a line from a place to itself has no length', () => {

	const grid = realGrid();
	const line = profileBetween( grid, - 85.99, 2.93, - 85.99, 2.93, 16 );
	assert.equal( line.distance, 0 );
	for ( const p of line.pts ) {

		assert.equal( p.d, 0 );
		near( p.h, grid.atLatLon( - 85.99, 2.93 ), 1e-6, 'height' );

	}

} );
