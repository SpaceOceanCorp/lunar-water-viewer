// Shared numbers and map math. Frames used on this page:
//   body: Moon-centred, Moon-fixed x, y, z in metres (z through the north pole, x through longitude 0)
//   map:  south polar stereographic x, y in metres on the 1737.4 km sphere, the projection of the
//         LOLA polar products (x = rho sin(lon), y = rho cos(lon))

export const R = 1737400;          // reference sphere radius (m)
export const B = 304000;           // half-width of the map square (m)
export const D2R = Math.PI / 180;
export const SUN_RADIUS_DEG = 0.2666;   // the Sun's apparent radius from the Moon, on average

export function unitFromLatLon( latDeg, lonDeg ) {

	const la = latDeg * D2R, lo = lonDeg * D2R, c = Math.cos( la );
	return [ c * Math.cos( lo ), c * Math.sin( lo ), Math.sin( la ) ];

}

export function latLonFromUnit( n ) {

	return [ Math.asin( Math.max( - 1, Math.min( 1, n[ 2 ] ) ) ) / D2R, Math.atan2( n[ 1 ], n[ 0 ] ) / D2R ];

}

// map x, y of a body direction on the southern half
export function xyFromUnit( n ) {

	const k = 2 * R / ( 1 - n[ 2 ] );
	return [ k * n[ 1 ], k * n[ 0 ] ];

}

export function unitFromXY( x, y ) {

	const t2 = ( x * x + y * y ) / ( 4 * R * R ), k = 1 / ( R * ( 1 + t2 ) );
	return [ y * k, x * k, - ( 1 - t2 ) / ( 1 + t2 ) ];

}

export function xyFromLatLon( latDeg, lonDeg ) {

	return xyFromUnit( unitFromLatLon( latDeg, lonDeg ) );

}

export const dot = ( a, b ) => a[ 0 ] * b[ 0 ] + a[ 1 ] * b[ 1 ] + a[ 2 ] * b[ 2 ];

// up, north and east at a place, as body-frame unit vectors. At the pole itself every way is
// north, so north is taken as the way to longitude 0 there.
export function localFrame( latDeg, lonDeg ) {

	const n = unitFromLatLon( latDeg, lonDeg );
	let north = [ - n[ 2 ] * n[ 0 ], - n[ 2 ] * n[ 1 ], 1 - n[ 2 ] * n[ 2 ] ];
	let l = Math.hypot( north[ 0 ], north[ 1 ], north[ 2 ] );
	if ( l < 1e-9 ) {

		north = [ 1, 0, 0 ];
		l = 1;

	}
	north = north.map( v => v / l );
	// east = north x up
	const east = [ north[ 1 ] * n[ 2 ] - north[ 2 ] * n[ 1 ], north[ 2 ] * n[ 0 ] - north[ 0 ] * n[ 2 ], north[ 0 ] * n[ 1 ] - north[ 1 ] * n[ 0 ] ];
	return { n, north, east };

}

// compass direction (degrees clockwise from north) and height above the level horizon (degrees)
// of a body-frame direction, seen from a place
export function azElOf( frame, dir ) {

	const up = dot( dir, frame.n );
	const az = Math.atan2( dot( dir, frame.east ), dot( dir, frame.north ) ) / D2R;
	return [ ( az + 360 ) % 360, Math.asin( Math.max( - 1, Math.min( 1, up ) ) ) / D2R ];

}

// share of a round disc above a straight horizon; x = (height of the disc's centre above the
// horizon) / (disc radius)
export function discShare( x ) {

	if ( x <= - 1 ) return 0;
	if ( x >= 1 ) return 1;
	return 0.5 + ( x * Math.sqrt( 1 - x * x ) + Math.asin( x ) ) / Math.PI;

}

// great-circle distance on the reference sphere (m)
export function groundDistance( lat1, lon1, lat2, lon2 ) {

	const a = unitFromLatLon( lat1, lon1 ), b = unitFromLatLon( lat2, lon2 );
	const cx = a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], cy = a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], cz = a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ];
	return R * Math.atan2( Math.hypot( cx, cy, cz ), dot( a, b ) );

}

export function formatLatLon( lat, lon ) {

	// 359.996 would print as 360.00, which is 0.00
	const e = ( ( ( lon % 360 ) + 360 ) % 360 ).toFixed( 2 );
	return `${ Math.abs( lat ).toFixed( 3 ) } ${ lat <= 0 ? 'S' : 'N' }, ${ e === '360.00' ? '0.00' : e } E`;

}
