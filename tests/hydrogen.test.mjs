// Tests for the hydrogen grid: hydrogen.json and its copy for the page, hydrogen.js, both written by
// tools/build_hydrogen.mjs from the Lunar Prospector half-degree hydrogen product. The build needs
// the network; these tests only read the two files it wrote.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectFile } from './helpers.mjs';

const grid = JSON.parse( readFileSync( projectFile( 'hydrogen.json' ), 'utf8' ) );

// the values of one row: row r is the band of latitude starting at -90 + r / 2
const row = r => grid.ppm.slice( r * grid.cols, ( r + 1 ) * grid.cols );
const mean = a => a.reduce( ( s, v ) => s + v, 0 ) / a.length;

test( 'the hydrogen grid covers 90 S to 75 S in half-degree bins, all the way around', () => {

	assert.equal( grid.latStart, - 90 );
	assert.equal( grid.lonStart, - 180 );
	assert.equal( grid.step, 0.5 );
	assert.equal( grid.rows, 30 );
	assert.equal( grid.cols, 720 );
	assert.equal( grid.latStart + grid.rows * grid.step, - 75 );
	assert.equal( grid.cols * grid.step, 360 );
	assert.ok( Array.isArray( grid.ppm ) );
	assert.equal( grid.ppm.length, grid.rows * grid.cols );

} );

test( 'every bin holds a real number with one decimal, from -15 to 181.7 parts per million', () => {

	let lo = Infinity, hi = - Infinity;
	for ( let i = 0; i < grid.ppm.length; i ++ ) {

		const v = grid.ppm[ i ];
		assert.ok( typeof v === 'number' && Number.isFinite( v ), `bin ${ i } holds ${ v }` );
		assert.equal( Math.round( v * 10 ) / 10, v, `bin ${ i } has one decimal` );
		if ( v < lo ) lo = v;
		if ( v > hi ) hi = v;

	}
	// the stated lowest and highest values are the real ones (a few bins of this product are below zero)
	assert.equal( lo, grid.min );
	assert.equal( hi, grid.max );
	assert.equal( grid.min, - 15 );
	assert.equal( grid.max, 181.7 );

} );

test( 'hydrogen.js holds the same grid as hydrogen.json', () => {

	const text = readFileSync( projectFile( 'hydrogen.js' ), 'utf8' );
	const head = 'window.SO_HYDROGEN=';
	assert.ok( text.startsWith( head ), 'hydrogen.js sets window.SO_HYDROGEN' );
	assert.ok( text.trimEnd().endsWith( ';' ) );
	const page = JSON.parse( text.trimEnd().slice( head.length, - 1 ) );
	assert.deepEqual( Object.keys( page ), [ 'latStart', 'lonStart', 'step', 'rows', 'cols', 'min', 'max', 'ppm' ] );
	for ( const key of Object.keys( page ) ) assert.deepEqual( page[ key ], grid[ key ], key );

} );

test( 'hydrogen.json says where its numbers came from', () => {

	assert.match( grid.source.sha256, /^[0-9a-f]{64}$/ );
	assert.equal( grid.source.url, 'https://pds-geosciences.wustl.edu/missions/lunarp/reduced/hydrogenhd.txt' );
	assert.match( grid.source.paper, /Feldman/ );
	assert.match( grid.what, /parts per million/ );
	assert.ok( ! Number.isNaN( Date.parse( grid.built ) ), 'the build time is a date' );

} );

test( 'row 0 is the band at the pole: its bins all cover nearly the same ground, so they hold nearly the same value', () => {

	const pole = row( 0 ), outer = row( grid.rows - 1 );
	assert.ok( Math.max( ...pole ) - Math.min( ...pole ) < 5, `the pole band runs from ${ Math.min( ...pole ) } to ${ Math.max( ...pole ) }` );
	assert.ok( Math.max( ...outer ) - Math.min( ...outer ) > 50, `the outer band runs from ${ Math.min( ...outer ) } to ${ Math.max( ...outer ) }` );

} );

test( 'there is more hydrogen toward the pole, as Lunar Prospector found', () => {

	const south88 = mean( [ 0, 1, 2, 3 ].flatMap( row ) );             // 90 S to 88 S
	const north80 = mean( [ 20, 21, 22, 23, 24, 25, 26, 27, 28, 29 ].flatMap( row ) );   // 80 S to 75 S
	assert.ok( south88 > 130, `mean south of 88 S: ${ south88 } ppm` );
	assert.ok( north80 < 80, `mean north of 80 S: ${ north80 } ppm` );

} );

test( 'there is no seam where longitude -180 meets +180', () => {

	// the step across the seam is no bigger than the steps between neighbors elsewhere
	let seam = 0, inside = 0;
	for ( let r = 0; r < grid.rows; r ++ ) {

		const v = row( r );
		seam = Math.max( seam, Math.abs( v[ 0 ] - v[ grid.cols - 1 ] ) );
		for ( let c = 1; c < grid.cols; c ++ ) inside = Math.max( inside, Math.abs( v[ c ] - v[ c - 1 ] ) );

	}
	assert.ok( seam <= inside, `biggest step across the seam ${ seam } ppm, biggest step elsewhere ${ inside } ppm` );
	assert.ok( inside < 10, `neighbors differ by at most ${ inside } ppm` );

} );
