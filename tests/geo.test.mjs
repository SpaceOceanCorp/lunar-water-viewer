// Tests for src/geo.js: the shared numbers and the map math.
// Frames: body = Moon-fixed x, y, z (z through the north pole, x through longitude 0);
// map = south polar stereographic x = rho sin(lon), y = rho cos(lon) on the 1737.4 km sphere.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
	R, B, D2R, SUN_RADIUS_DEG, unitFromLatLon, latLonFromUnit, xyFromUnit, unitFromXY, xyFromLatLon,
	dot, localFrame, azElOf, discShare, groundDistance, formatLatLon,
} from '../src/geo.js';
import { near, nearAngle, cross, length } from './helpers.mjs';

// places spread over the southern cap, with longitudes written both as 0 to 360 and as -180 to 180
const PLACES = [];
for ( const lat of [ - 89.99, - 89.67, - 88, - 85.99, - 80, - 75, - 60 ] ) {

	for ( const lon of [ - 180, - 137.31, - 90, - 0.5, 0, 2.93, 45, 90, 129.2, 179.9, 222.69, 359 ] ) PLACES.push( [ lat, lon ] );

}

test( 'the shared numbers are the ones the map is built on', () => {

	assert.equal( R, 1737400 );
	assert.equal( B, 304000 );
	assert.equal( D2R, Math.PI / 180 );
	// the Sun's radius in the sky at the Moon's average distance from it is a little over a quarter of a degree
	near( SUN_RADIUS_DEG, 0.2666, 0.002, 'SUN_RADIUS_DEG' );

} );

test( 'unitFromLatLon points along the body axes', () => {

	const check = ( lat, lon, want ) => unitFromLatLon( lat, lon ).forEach( ( v, k ) => near( v, want[ k ], 1e-15, `(${ lat }, ${ lon }) part ${ k }` ) );
	check( 0, 0, [ 1, 0, 0 ] );
	check( 0, 90, [ 0, 1, 0 ] );
	check( 0, 180, [ - 1, 0, 0 ] );
	check( 90, 0, [ 0, 0, 1 ] );
	check( - 90, 0, [ 0, 0, - 1 ] );
	check( - 90, 129.2, [ 0, 0, - 1 ] );
	for ( const [ lat, lon ] of PLACES ) near( length( unitFromLatLon( lat, lon ) ), 1, 1e-14, `length at (${ lat }, ${ lon })` );

} );

test( 'latitude and longitude to a unit vector and back', () => {

	// latitudes this close to the pole lose digits in asin, so the tolerance is 1e-7 degrees (3 mm on the ground)
	for ( const [ lat, lon ] of PLACES ) {

		const [ lat2, lon2 ] = latLonFromUnit( unitFromLatLon( lat, lon ) );
		near( lat2, lat, 1e-7, `latitude of (${ lat }, ${ lon })` );
		nearAngle( lon2, lon, 1e-9, `longitude of (${ lat }, ${ lon })` );
		assert.ok( lon2 >= - 180 && lon2 <= 180, `longitude ${ lon2 } comes back between -180 and 180` );

	}
	// northern places too
	for ( const [ lat, lon ] of [ [ 0, 0 ], [ 37.5, - 122.25 ], [ 89, 10 ] ] ) {

		const [ lat2, lon2 ] = latLonFromUnit( unitFromLatLon( lat, lon ) );
		near( lat2, lat, 1e-9, 'latitude' );
		nearAngle( lon2, lon, 1e-9, 'longitude' );

	}
	// a vector a hair longer than 1 must not give NaN
	assert.deepEqual( latLonFromUnit( [ 0, 0, - 1.0000000001 ] ), [ - 90, 0 ] );

} );

test( 'map x, y to a unit vector and back', () => {

	const xs = [ - B, - 211111.5, - 1000, - 0.25, 0, 148.4375, 52000, B ];
	for ( const x of xs ) for ( const y of xs ) {

		const n = unitFromXY( x, y );
		near( length( n ), 1, 1e-14, `length at map (${ x }, ${ y })` );
		assert.ok( n[ 2 ] < 0, 'the map is on the southern half' );
		const [ x2, y2 ] = xyFromUnit( n );
		near( x2, x, 1e-6, `x of map (${ x }, ${ y })` );
		near( y2, y, 1e-6, `y of map (${ x }, ${ y })` );

	}
	assert.deepEqual( unitFromXY( 0, 0 ), [ 0, 0, - 1 ] );
	assert.deepEqual( xyFromUnit( [ 0, 0, - 1 ] ), [ 0, 0 ] );

} );

test( 'the unit vector, the map point and the latitude and longitude of a place agree', () => {

	for ( const [ lat, lon ] of PLACES ) {

		const [ x, y ] = xyFromLatLon( lat, lon );
		// south polar stereographic on the sphere: rho = 2 R tan( (90 + lat) / 2 )
		const rho = 2 * R * Math.tan( ( 90 + lat ) / 2 * D2R );
		near( x, rho * Math.sin( lon * D2R ), 1e-6, `x of (${ lat }, ${ lon })` );
		near( y, rho * Math.cos( lon * D2R ), 1e-6, `y of (${ lat }, ${ lon })` );
		const [ lat2, lon2 ] = latLonFromUnit( unitFromXY( x, y ) );
		near( lat2, lat, 1e-7, 'latitude back from the map' );
		nearAngle( lon2, lon, 1e-9, 'longitude back from the map' );

	}

} );

test( 'on the map longitude 0 is up (+y), 90 east is right (+x), and the pole is the center', () => {

	const rho = 2 * R * Math.tan( 5 * D2R );
	const want = [ [ 0, [ 0, rho ] ], [ 90, [ rho, 0 ] ], [ 180, [ 0, - rho ] ], [ 270, [ - rho, 0 ] ] ];
	for ( const [ lon, [ wx, wy ] ] of want ) {

		const [ x, y ] = xyFromLatLon( - 80, lon );
		near( x, wx, 1e-6, `x at longitude ${ lon }` );
		near( y, wy, 1e-6, `y at longitude ${ lon }` );

	}
	for ( const lon of [ 0, 77, 222.69 ] ) {

		const [ x, y ] = xyFromLatLon( - 90, lon );
		near( x, 0, 1e-6, 'x of the pole' );
		near( y, 0, 1e-6, 'y of the pole' );

	}

} );

test( 'latitude -80 lies about 304 km from the pole on the map', () => {

	for ( let lon = 0; lon < 360; lon += 15 ) {

		const [ x, y ] = xyFromLatLon( - 80, lon );
		near( Math.hypot( x, y ), 304005.608, 0.01, `distance from the pole at longitude ${ lon }` );

	}
	// so the map square (half-width B) just fits inside the 80 S circle along the axes
	assert.ok( xyFromLatLon( - 80, 0 )[ 1 ] > B && xyFromLatLon( - 80, 0 )[ 1 ] - B < 10 );

} );

test( 'localFrame gives three unit vectors at right angles', () => {

	for ( const [ lat, lon ] of PLACES ) {

		const f = localFrame( lat, lon ), at = `at (${ lat }, ${ lon })`;
		near( length( f.n ), 1, 1e-12, 'up length ' + at );
		near( length( f.north ), 1, 1e-12, 'north length ' + at );
		near( length( f.east ), 1, 1e-12, 'east length ' + at );
		near( dot( f.n, f.north ), 0, 1e-12, 'up . north ' + at );
		near( dot( f.n, f.east ), 0, 1e-12, 'up . east ' + at );
		near( dot( f.north, f.east ), 0, 1e-12, 'north . east ' + at );
		// up is the direction of the place itself
		unitFromLatLon( lat, lon ).forEach( ( v, k ) => near( f.n[ k ], v, 1e-15, 'up ' + at ) );
		// east, north, up is a right-handed set
		cross( f.east, f.north ).forEach( ( v, k ) => near( v, f.n[ k ], 1e-12, 'east x north = up ' + at ) );

	}

} );

test( 'localFrame: east is the way of growing longitude, north the way of growing latitude', () => {

	const step = 1e-4;      // degrees
	for ( const [ lat, lon ] of PLACES ) {

		const f = localFrame( lat, lon ), at = `at (${ lat }, ${ lon })`;
		const here = unitFromLatLon( lat, lon );
		const toward = there => {

			const d = there.map( ( v, k ) => v - here[ k ] ), l = length( d );
			return d.map( v => v / l );

		};
		const e = toward( unitFromLatLon( lat, lon + step ) ), n = toward( unitFromLatLon( lat + step, lon ) );
		near( dot( f.east, e ), 1, 1e-6, 'east against a small step in longitude ' + at );
		near( dot( f.north, n ), 1, 1e-6, 'north against a small step in latitude ' + at );

	}

} );

test( 'localFrame works at the pole itself, with north taken as the way to longitude 0', () => {

	for ( const lon of [ 0, 45, 129.2, - 90, 222.69 ] ) {

		const f = localFrame( - 90, lon ), at = `at the pole, longitude ${ lon }`;
		for ( const v of [ ...f.n, ...f.north, ...f.east ] ) assert.ok( Number.isFinite( v ), 'a real number ' + at );
		[ 0, 0, - 1 ].forEach( ( v, k ) => near( f.n[ k ], v, 1e-12, 'up ' + at ) );
		[ 1, 0, 0 ].forEach( ( v, k ) => near( f.north[ k ], v, 1e-12, 'north ' + at ) );
		[ 0, 1, 0 ].forEach( ( v, k ) => near( f.east[ k ], v, 1e-12, 'east ' + at ) );
		near( dot( f.n, f.north ), 0, 1e-12, 'up . north ' + at );
		near( dot( f.n, f.east ), 0, 1e-12, 'up . east ' + at );
		near( dot( f.north, f.east ), 0, 1e-12, 'north . east ' + at );

	}
	// the north pole too: there the way to longitude 0 is used the same way
	const f = localFrame( 90, 0 );
	near( length( f.north ), 1, 1e-12, 'north length at the north pole' );
	near( dot( f.n, f.north ), 0, 1e-12, 'up . north at the north pole' );
	near( length( f.east ), 1, 1e-12, 'east length at the north pole' );

} );

test( 'azElOf: the up vector is 90 degrees high', () => {

	for ( const [ lat, lon ] of [ ...PLACES, [ - 90, 0 ] ] ) {

		const f = localFrame( lat, lon );
		// asin loses digits near 90 degrees, so 1e-5 degrees is as close as this can be asked
		near( azElOf( f, f.n )[ 1 ], 90, 1e-5, `height of straight up at (${ lat }, ${ lon })` );
		near( azElOf( f, f.n.map( v => - v ) )[ 1 ], - 90, 1e-5, `height of straight down at (${ lat }, ${ lon })` );

	}

} );

test( 'azElOf: compass direction runs clockwise from north and height is measured from level', () => {

	for ( const [ lat, lon ] of [ ...PLACES, [ - 90, 0 ] ] ) {

		const f = localFrame( lat, lon ), at = `at (${ lat }, ${ lon })`;
		const level = [ [ f.north, 0 ], [ f.east, 90 ], [ f.north.map( v => - v ), 180 ], [ f.east.map( v => - v ), 270 ] ];
		for ( const [ dir, want ] of level ) {

			const [ az, el ] = azElOf( f, dir );
			nearAngle( az, want, 1e-9, `compass direction ${ want } ${ at }` );
			near( el, 0, 1e-9, `height of a level direction ${ at }` );
			assert.ok( az >= 0 && az < 360, `compass direction ${ az } is from 0 up to 360` );

		}
		// a direction built from a chosen compass direction and height comes back as those two numbers
		for ( const [ wantAz, wantEl ] of [ [ 120, 30 ], [ 301.5, - 12 ], [ 5, 1.5 ], [ 216.1, 0.2666 ] ] ) {

			const a = wantAz * D2R, e = wantEl * D2R;
			const dir = [ 0, 1, 2 ].map( k => Math.cos( e ) * ( Math.cos( a ) * f.north[ k ] + Math.sin( a ) * f.east[ k ] ) + Math.sin( e ) * f.n[ k ] );
			const [ az, el ] = azElOf( f, dir );
			nearAngle( az, wantAz, 1e-9, `compass direction ${ at }` );
			near( el, wantEl, 1e-9, `height ${ at }` );

		}

	}

} );

test( 'azElOf at the south pole: a body at latitude p stands -p degrees high, toward its own longitude', () => {

	const f = localFrame( - 90, 0 );
	for ( const [ lat, lon ] of [ [ - 1.5, 77 ], [ 1.2, 216.15 ], [ 6.5, 5 ], [ 0, 359 ] ] ) {

		const [ az, el ] = azElOf( f, unitFromLatLon( lat, lon ) );
		near( el, - lat, 1e-9, 'height' );
		nearAngle( az, lon, 1e-9, 'compass direction' );

	}

} );

test( 'discShare is 0 at -1, one half at 0 and 1 at +1', () => {

	assert.equal( discShare( - 1 ), 0 );
	assert.equal( discShare( 0 ), 0.5 );
	assert.equal( discShare( 1 ), 1 );
	assert.equal( discShare( - 5 ), 0 );
	assert.equal( discShare( 5 ), 1 );
	assert.equal( discShare( - Infinity ), 0 );
	assert.equal( discShare( Infinity ), 1 );

} );

test( 'discShare rises steadily from -1 to +1', () => {

	let last = discShare( - 1 );
	for ( let i = 1; i <= 2000; i ++ ) {

		const x = - 1 + i / 1000, s = discShare( x );
		assert.ok( s > last, `discShare(${ x }) = ${ s } is above the value one step before (${ last })` );
		assert.ok( s >= 0 && s <= 1 );
		last = s;

	}

} );

test( 'discShare(x) + discShare(-x) = 1', () => {

	for ( let i = 0; i <= 1500; i ++ ) {

		const x = i / 1000;
		near( discShare( x ) + discShare( - x ), 1, 1e-12, `at x = ${ x }` );

	}

} );

test( 'discShare is the area of a round disc above a straight line', () => {

	// the share of the unit disc below height x, added up in thin strips
	const byStrips = x => {

		const N = 200000, w = ( x + 1 ) / N;
		let area = 0;
		for ( let i = 0; i < N; i ++ ) {

			const t = - 1 + ( i + 0.5 ) * w;
			area += 2 * Math.sqrt( 1 - t * t ) * w;

		}
		return area / Math.PI;

	};
	for ( const x of [ - 0.9, - 0.5, - 0.1, 0.25, 0.5, 0.8 ] ) near( discShare( x ), byStrips( x ), 1e-6, `at x = ${ x }` );
	// a known value: at x = 1/2 the share is 2/3 + sqrt(3) / (4 pi)
	near( discShare( 0.5 ), 2 / 3 + Math.sqrt( 3 ) / ( 4 * Math.PI ), 1e-12, 'at x = 0.5' );

} );

test( 'groundDistance from the pole to 89 S is R * pi / 180, about 30.32 km', () => {

	near( groundDistance( - 90, 0, - 89, 0 ), R * Math.PI / 180, 1e-6, 'pole to 89 S' );
	near( groundDistance( - 90, 0, - 89, 0 ), 30323.35, 0.01, 'pole to 89 S' );
	for ( const lon of [ 37, 129.2, 222.69, - 90 ] ) near( groundDistance( - 90, 0, - 89, lon ), R * Math.PI / 180, 1e-6, `pole to 89 S at longitude ${ lon }` );

} );

test( 'groundDistance: other known distances', () => {

	assert.equal( groundDistance( - 85.99, 2.93, - 85.99, 2.93 ), 0 );
	near( groundDistance( 0, 0, 0, 90 ), R * Math.PI / 2, 1e-6, 'a quarter of the way around' );
	near( groundDistance( 0, 0, 0, 180 ), R * Math.PI, 1e-6, 'half way around' );
	near( groundDistance( - 90, 0, 90, 0 ), R * Math.PI, 1e-6, 'pole to pole' );
	// one degree along a meridian is the same length anywhere
	near( groundDistance( - 85, 40, - 84, 40 ), R * Math.PI / 180, 1e-6, 'one degree of latitude' );
	// across the pole: from 89 S on one side to 89 S on the other is two degrees
	near( groundDistance( - 89, 10, - 89, 190 ), 2 * R * Math.PI / 180, 1e-6, 'across the pole' );
	// the same both ways
	const a = groundDistance( - 89.67, 129.2, - 89.45, 222.69 ), b = groundDistance( - 89.45, 222.69, - 89.67, 129.2 );
	near( a, b, 1e-6, 'there and back' );
	// a short distance agrees with the straight line on the map (the map has true scale at the pole)
	const p = xyFromLatLon( - 89.67, 129.2 ), q = xyFromLatLon( - 89.45, 222.69 );
	near( a, Math.hypot( p[ 0 ] - q[ 0 ], p[ 1 ] - q[ 1 ] ), 1, 'against the map' );

} );

test( 'dot multiplies part by part and adds', () => {

	assert.equal( dot( [ 1, 2, 3 ], [ 4, - 5, 6 ] ), 12 );
	assert.equal( dot( [ 1, 0, 0 ], [ 0, 1, 0 ] ), 0 );

} );

test( 'formatLatLon writes south latitudes with S and longitudes as 0 to 360 east', () => {

	assert.equal( formatLatLon( - 89.67, 129.2 ), '89.670 S, 129.20 E' );
	assert.equal( formatLatLon( - 85.99, - 10 ), '85.990 S, 350.00 E' );
	assert.equal( formatLatLon( - 89.45, 222.69 ), '89.450 S, 222.69 E' );
	assert.equal( formatLatLon( 12.3456, 0 ), '12.346 N, 0.00 E' );

} );
