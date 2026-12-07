// Links from one spot to the sharpest public pictures of it, wherever they are kept.
// Frames: lat, lon in degrees (east positive); x, y in south polar stereographic metres on the
// 1737.4 km sphere, x = rho sin(lon), y = rho cos(lon) (src/geo.js). LROC QuickMap, the LROC polar
// mosaics and the ShadowCam mosaics all use this same grid.
import { xyFromLatLon } from './geo.js';

const LROC_POLE = 'https://pds.mcp.nasa.gov/data/store/img/lunar_reconnaissance_orbiter/pds4/lroc/lro-l-lroc-5-rdr/LROLRC_2001/EXTRAS/BROWSE/NAC_POLE/';
export const QUICKMAP = 'https://quickmap.lroc.im-ldi.com/';
export const PSR_ATLAS = 'https://lroc.im-ldi.com/atlases/psr';
export const PSR_MOSAIC = { url: LROC_POLE + 'NAC_POLE_PSR_SOUTH/NAC_POLE_PSR_SOUTH_STRETCH.TIF', gb: 2.68 };
export const SHADOWCAM_ARCHIVE = 'https://pds.shadowcam.im-ldi.com/derived/';

// The LROC Narrow Angle Camera average mosaic of the south pole is kept as 40 files at 1 m per pixel.
// Rings of files, from the pole out: [ northern edge (deg), ring code, files around the ring,
// file sizes in GB, repeating around the ring ]. The file of sector k is named after the
// longitude of its middle in tenths of a degree, rounded down: P848 sector 0 is S0112 (11.25 E).
const NAC_RINGS = [
	[ - 88.5, 'P892', 4, [ 2.78 ] ],
	[ - 87, 'P878', 8, [ 5.07 ] ],
	[ - 85.5, 'P863', 12, [ 5.29, 7.12, 5.29 ] ],
	[ - 84, 'P848', 16, [ 5.24, 7.36, 7.36, 5.24 ] ],
];

export function nacFile( lat, lon ) {

	const ring = NAC_RINGS.find( r => lat <= r[ 0 ] );
	if ( ! ring ) return null;
	const [ , code, n, gb ] = ring;
	const w = 360 / n;
	const k = Math.floor( ( ( lon % 360 ) + 360 ) % 360 / w ) % n;
	const name = `NAC_POLE_SOUTH_CM_AVG_${ code }S${ String( Math.floor( ( k + 0.5 ) * w * 10 ) ).padStart( 4, '0' ) }`;
	return { name, url: `${ LROC_POLE }NAC_POLE_SOUTH_CM_AVG/${ name }.PYR.TIF`, gb: gb[ k % gb.length ] };

}

// LROC QuickMap in its south polar view, showing a square halfM metres either side of the spot
export function quickMapUrl( lat, lon, halfM = 3000 ) {

	const [ x, y ] = xyFromLatLon( lat, lon ).map( Math.round );
	return `${ QUICKMAP }?proj=27&prjExtent=${ x - halfM },${ y - halfM },${ x + halfM },${ y + halfM }`;

}

// rows of shadowcam.js (tools/build_shadowcam_index.py):
// [ kind 'c'|'u', folder, tail, xmin, ymin, xmax, ymax, m per pixel, first day, MB full, MB at 5 m, name ]
// The mosaics whose extent (a rectangle, larger than the pictures in it) holds the spot: controlled ones
// first, then those whose middle is nearest the spot, then the finest, then the newest.
export function shadowcamAt( lat, lon, rows ) {

	const [ x, y ] = xyFromLatLon( lat, lon );
	const off = r => Math.round( Math.hypot( ( r[ 3 ] + r[ 5 ] ) / 2 - x, ( r[ 4 ] + r[ 6 ] ) / 2 - y ) / 1000 ); // km
	return ( rows || [] ).filter( r => x >= r[ 3 ] && x <= r[ 5 ] && y >= r[ 4 ] && y <= r[ 6 ] )
		.sort( ( a, b ) => ( a[ 0 ] === b[ 0 ] ? 0 : a[ 0 ] === 'c' ? - 1 : 1 ) || off( a ) - off( b ) || a[ 7 ] - b[ 7 ] || ( a[ 8 ] < b[ 8 ] ? 1 : a[ 8 ] > b[ 8 ] ? - 1 : 0 ) )
		.map( ( [ kind, folder, tail, , , , , m, day, mb, mb5, name ] ) => {

			const dir = `${ SHADOWCAM_ARCHIVE }${ kind === 'c' ? 'cmosaic' : 'umosaic' }/${ folder }/`;
			const product = `shadowcam_${ kind }mosaic_${ folder }_${ tail }`;
			return { controlled: kind === 'c', name, m, day, mb, mb5, folder: dir, url: `${ dir }${ product }_cog.tif`, url5: `${ dir }${ product }_5m_cog.tif` };

		} );

}

export function sizeText( mb ) {

	return mb >= 1000 ? `${ ( mb / 1024 ).toFixed( 1 ) } GB` : `${ Math.max( 1, Math.round( mb ) ) } MB`;

}

// Everything for the spot report: [ { text, url, note, alt: { text, url } or absent } ].
// shadowShare: share of the map cell in permanent shadow (0 to 1).
export function sharperPictures( lat, lon, shadowShare, rows, most = 3 ) {

	const out = [ { text: 'LROC QuickMap at this spot', url: quickMapUrl( lat, lon ),
		note: 'online map: every Narrow Angle Camera picture, down to 0.5 m per pixel' } ];
	// ShadowCam sees only shadowed ground (sunlit ground is overexposed in it), so only there
	const cams = shadowShare > 0 ? shadowcamAt( lat, lon, rows ) : [];
	for ( const c of cams.slice( 0, most ) ) {

		out.push( { text: `ShadowCam, ${ c.name }, ${ c.m } m per pixel`, url: c.url,
			note: `${ c.controlled ? 'controlled' : 'uncontrolled' } mosaic, pictures from ${ c.day }, ${ sizeText( c.mb ) }; ` +
				'its extent holds this spot; sees into permanent shadow, sunlit ground is overexposed',
			alt: c.mb5 ? { text: `5 m copy, ${ sizeText( c.mb5 ) }`, url: c.url5 } : null } );

	}
	if ( cams.length > most ) out.push( { text: `${ cams.length - most } more ShadowCam mosaics hold this spot in their extent`, url: SHADOWCAM_ARCHIVE, note: 'ShadowCam archive' } );
	if ( shadowShare > 0 ) {

		if ( ! cams.length ) out.push( { text: 'ShadowCam archive', url: SHADOWCAM_ARCHIVE, note: 'mosaics of shadowed craters, about 2 m per pixel; none holds this spot in its extent yet' } );
		out.push( { text: 'LROC long-exposure shadow mosaic, 10 m per pixel', url: PSR_MOSAIC.url,
			note: `the pictures that fill the shadowed floors on this map, whole south pole, ${ PSR_MOSAIC.gb } GB` } );
		out.push( { text: 'LROC Permanently Shadowed Region Atlas', url: PSR_ATLAS, note: 'one page per shadowed region' } );

	}
	const nac = nacFile( lat, lon );
	if ( nac ) out.push( { text: `LROC Narrow Angle Camera mosaic, 1 m per pixel`, url: nac.url,
		note: `the file that covers this spot (${ nac.name.slice( - 9 ) }), ${ nac.gb } GB` } );
	return out;

}
