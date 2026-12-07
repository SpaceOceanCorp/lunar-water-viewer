// Tests for src/sources.js: the links from a spot to the full-resolution pictures.
// The 40 files of the LROC NAC south pole average mosaic, with their extents in south polar
// stereographic metres and their sizes, as read from the PDS listing and the files' own headers
// on 2026-12-07 (tools/fetch_nac.py): [ name, xmin, xmax, ymin, ymax, GB ].
import test from 'node:test';
import assert from 'node:assert/strict';
import { xyFromLatLon } from '../src/geo.js';
import { nacFile, quickMapUrl, shadowcamAt, sharperPictures, sizeText, PSR_MOSAIC, QUICKMAP } from '../src/sources.js';

const FILES = [
	[ 'P848S0112', 0, 69690, 126133, 182107, 5.24 ], [ 'P848S0337', 52245, 128769, 96538, 168245, 7.36 ],
	[ 'P848S0562', 96537, 168245, 52246, 128769, 7.36 ], [ 'P848S0787', 126132, 182107, 0, 69690, 5.24 ],
	[ 'P848S1012', 126132, 182107, - 69689, 0, 5.24 ], [ 'P848S1237', 96537, 168245, - 128769, - 52245, 7.36 ],
	[ 'P848S1462', 52245, 128769, - 168245, - 96537, 7.36 ], [ 'P848S1687', 0, 69689, - 182107, - 126132, 5.24 ],
	[ 'P848S1912', - 69690, 0, - 182107, - 126132, 5.24 ], [ 'P848S2137', - 128769, - 52246, - 168245, - 96537, 7.36 ],
	[ 'P848S2362', - 168245, - 96538, - 128769, - 52245, 7.36 ], [ 'P848S2587', - 182107, - 126133, - 69689, 0, 5.24 ],
	[ 'P848S2812', - 182107, - 126133, 0, 69690, 5.24 ], [ 'P848S3037', - 168245, - 96538, 52246, 128769, 7.36 ],
	[ 'P848S3262', - 128769, - 52246, 96538, 168245, 7.36 ], [ 'P848S3487', - 69690, 0, 126133, 182107, 5.24 ],
	[ 'P863S0150', 0, 68263, 78800, 136526, 5.29 ], [ 'P863S0450', 45495, 118234, 45495, 118235, 7.12 ],
	[ 'P863S0750', 78800, 136525, 0, 68263, 5.29 ], [ 'P863S1050', 78800, 136525, - 68263, 0, 5.29 ],
	[ 'P863S1350', 45495, 118234, - 118234, - 45495, 7.12 ], [ 'P863S1650', 0, 68263, - 136525, - 78800, 5.29 ],
	[ 'P863S1950', - 68263, 0, - 136525, - 78800, 5.29 ], [ 'P863S2250', - 118235, - 45495, - 118234, - 45495, 7.12 ],
	[ 'P863S2550', - 136526, - 78800, - 68263, 0, 5.29 ], [ 'P863S2850', - 136526, - 78800, 0, 68263, 5.29 ],
	[ 'P863S3150', - 118235, - 45495, 45495, 118235, 7.12 ], [ 'P863S3450', - 68263, 0, 78800, 136526, 5.29 ],
	[ 'P878S0225', 0, 64341, 32165, 90991, 5.07 ], [ 'P878S0675', 32164, 90991, 0, 64341, 5.07 ],
	[ 'P878S1125', 32164, 90991, - 64340, 0, 5.07 ], [ 'P878S1575', 0, 64340, - 90991, - 32164, 5.07 ],
	[ 'P878S2025', - 64341, 0, - 90991, - 32164, 5.07 ], [ 'P878S2475', - 90991, - 32165, - 64340, 0, 5.07 ],
	[ 'P878S2925', - 90991, - 32165, 0, 64341, 5.07 ], [ 'P878S3375', - 64341, 0, 32165, 90991, 5.07 ],
	[ 'P892S0450', 0, 45488, 0, 45488, 2.78 ], [ 'P892S1350', 0, 45488, - 45488, 0, 2.78 ],
	[ 'P892S2250', - 45488, 0, - 45488, 0, 2.78 ], [ 'P892S3150', - 45488, 0, 0, 45488, 2.78 ],
];
const BY_NAME = new Map( FILES.map( f => [ 'NAC_POLE_SOUTH_CM_AVG_' + f[ 0 ], f ] ) );

test( 'every spot south of 84 S gets one of the 40 real files, and that file covers it', () => {

	const used = new Set();
	for ( let lat = - 84; lat >= - 89.99; lat -= 0.0625 ) {

		for ( let lon = - 180; lon < 360; lon += 0.37 ) {

			const f = nacFile( lat, lon );
			assert.ok( f, `${ lat }, ${ lon }: no file` );
			const row = BY_NAME.get( f.name );
			assert.ok( row, `${ lat }, ${ lon }: ${ f.name } is not one of the 40 files` );
			const [ x, y ] = xyFromLatLon( lat, lon );
			const pad = 2; // m: the extents are rounded to the metre
			assert.ok( x >= row[ 1 ] - pad && x <= row[ 2 ] + pad && y >= row[ 3 ] - pad && y <= row[ 4 ] + pad,
				`${ lat }, ${ lon } (x ${ x.toFixed( 0 ) }, y ${ y.toFixed( 0 ) }) is outside ${ f.name }` );
			assert.equal( f.gb, row[ 5 ], f.name + ' size' );
			assert.equal( f.url, 'https://pds.mcp.nasa.gov/data/store/img/lunar_reconnaissance_orbiter/pds4/lroc/lro-l-lroc-5-rdr/LROLRC_2001/EXTRAS/BROWSE/NAC_POLE/NAC_POLE_SOUTH_CM_AVG/' + f.name + '.PYR.TIF' );
			used.add( f.name );

		}

	}
	assert.equal( used.size, 40, 'all 40 files are reachable' );

} );

test( 'north of 84 S there is no NAC average file', () => {

	assert.equal( nacFile( - 83.99, 10 ), null );
	assert.equal( nacFile( - 80, 200 ), null );
	assert.ok( nacFile( - 84, 10 ) );

} );

test( 'longitudes written as -180 to 180 or 0 to 360 give the same file', () => {

	for ( const lon of [ 0.5, 45, 100, 179.9, 200, 271.3, 359.9 ] ) {

		assert.equal( nacFile( - 86, lon ).name, nacFile( - 86, lon - 360 ).name );

	}

} );

test( 'QuickMap opens in its south polar view, centered on the spot', () => {

	// Shackleton's middle; QuickMap read this extent back as 89.70 S, 118.2 E when checked by hand
	const url = new URL( quickMapUrl( - 89.70, 118.2 ) );
	assert.equal( url.origin + url.pathname, QUICKMAP.replace( /\/$/, '/' ) );
	assert.equal( url.searchParams.get( 'proj' ), '27' );
	const [ x0, y0, x1, y1 ] = url.searchParams.get( 'prjExtent' ).split( ',' ).map( Number );
	const [ x, y ] = xyFromLatLon( - 89.70, 118.2 );
	assert.ok( Math.abs( ( x0 + x1 ) / 2 - x ) <= 1 && Math.abs( ( y0 + y1 ) / 2 - y ) <= 1 );
	assert.equal( x1 - x0, 6000 );
	assert.equal( y1 - y0, 6000 );

} );

test( 'ShadowCam mosaics: only those holding the spot, controlled first, then nearest middle, finest, newest', () => {

	const [ x, y ] = xyFromLatLon( - 89.6, 135 );
	const box = ( d ) => [ x - d, y - d, x + d, y + d ];
	const rows = [
		[ 'u', 'shackleton03', 'p896s1350_fall_10am', ...box( 5000 ), 1.7, '2024-03-01', 900, 60, 'Shackleton' ],
		[ 'c', 'shackleton01', 'p896s1350_summer_11am', ...box( 9000 ), 2, '2023-02-22', 404, 67, 'Shackleton' ],
		[ 'u', 'shackleton04', 'p896s1350_spring_09am', ...box( 5000 ), 1.7, '2025-01-01', 800, 50, 'Shackleton' ],
		[ 'u', 'faraway01', 'p850s0100_fall_10am', 100000, 100000, 120000, 120000, 1.7, '2025-01-01', 800, 50, 'Far' ],
	];
	const got = shadowcamAt( - 89.6, 135, rows );
	assert.deepEqual( got.map( g => g.url.split( '/' ).pop() ), [
		'shadowcam_cmosaic_shackleton01_p896s1350_summer_11am_cog.tif',
		'shadowcam_umosaic_shackleton04_p896s1350_spring_09am_cog.tif',
		'shadowcam_umosaic_shackleton03_p896s1350_fall_10am_cog.tif',
	] );
	assert.equal( got[ 0 ].folder, 'https://pds.shadowcam.im-ldi.com/derived/cmosaic/shackleton01/' );
	assert.equal( got[ 0 ].url5, got[ 0 ].folder + 'shadowcam_cmosaic_shackleton01_p896s1350_summer_11am_5m_cog.tif' );
	assert.deepEqual( shadowcamAt( - 89.6, 135, undefined ), [] );
	// of two uncontrolled mosaics holding the spot, the one whose middle is nearer comes first, even if coarser
	const near = [ 'u', 'near01', 'p896s1350_a', x - 3000, y - 3000, x + 3000, y + 3000, 2, '2023-01-01', 100, 10, 'Near' ];
	const far = [ 'u', 'far01', 'p880s0100_a', x - 2000, y - 40000, x + 60000, y + 2000, 1.5, '2026-01-01', 100, 10, 'Far' ];
	assert.deepEqual( shadowcamAt( - 89.6, 135, [ far, near ] ).map( g => g.name ), [ 'Near', 'Far' ] );

} );

test( 'the spot report lists the right links for sunlit and shadowed ground', () => {

	const sunlit = sharperPictures( - 85.3, 30, 0, [] );
	assert.deepEqual( sunlit.map( l => l.text ), [ 'LROC QuickMap at this spot', 'LROC Narrow Angle Camera mosaic, 1 m per pixel' ] );
	const north = sharperPictures( - 82, 30, 0, [] );
	assert.deepEqual( north.map( l => l.text ), [ 'LROC QuickMap at this spot' ] );
	const dark = sharperPictures( - 89.6, 135, 1, [] );
	assert.ok( dark.some( l => l.url === PSR_MOSAIC.url ) );
	assert.ok( dark.some( l => l.text === 'ShadowCam archive' ) );
	assert.ok( dark.some( l => l.text === 'LROC Permanently Shadowed Region Atlas' ) );
	for ( const l of [ ...sunlit, ...dark ] ) assert.match( l.url, /^https:\/\// );
	const [ x, y ] = xyFromLatLon( - 89.6, 135 );
	const many = Array.from( { length: 5 }, ( _, i ) => [ 'u', 'm0' + i, 'p896s1350_x', x - 1, y - 1, x + 1, y + 1, 2, '2024-01-0' + ( i + 1 ), 100, 10, 'M' ] );
	assert.ok( ! sharperPictures( - 89.6, 135, 0, many ).some( l => /ShadowCam/.test( l.text ) ), 'no ShadowCam on sunlit ground' );
	const listed = sharperPictures( - 89.6, 135, 1, many );
	assert.equal( listed.filter( l => l.text.startsWith( 'ShadowCam, ' ) ).length, 3 );
	assert.ok( listed.some( l => l.text === '2 more ShadowCam mosaics hold this spot in their extent' ) );
	assert.ok( ! listed.some( l => l.text === 'ShadowCam archive' ), 'no archive line when a mosaic covers the spot' );

} );

test( 'sizes read as MB or GB', () => {

	assert.equal( sizeText( 404 ), '404 MB' );
	assert.equal( sizeText( 0.2 ), '1 MB' );
	assert.equal( sizeText( 2048 ), '2.0 GB' );

} );
