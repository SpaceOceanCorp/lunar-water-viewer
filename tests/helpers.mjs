// Shared by the tests: where the project's files are, the real height grid, and small number checks.
// This file has no tests of its own (its name does not end in .test.mjs).
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readGrayPng } from '../tools/lib/png.mjs';
import { HN, decodeHeights, HeightGrid } from '../src/heights.js';

// full path of a file in the project folder
export const projectFile = name => fileURLToPath( new URL( '../' + name, import.meta.url ) );

export const HEIGHTS_PNG = projectFile( 'heights.png' );

// the real height grid, read from heights.png one time for each test file
let real = null;
export function realGrid() {

	if ( ! real ) real = new HeightGrid( decodeHeights( readGrayPng( HEIGHTS_PNG ).data ) );
	return real;

}

// a smooth sphere: every height is zero
export function flatGrid() {

	return new HeightGrid( new Int16Array( HN * HN ) );

}

// passes when actual is a real number no farther than tolerance from expected
export function near( actual, expected, tolerance, label = 'value' ) {

	assert.ok( Number.isFinite( actual ) && Math.abs( actual - expected ) <= tolerance,
		`${ label }: got ${ actual }, expected ${ expected } give or take ${ tolerance }` );

}

// an angle in degrees brought into the range -180 to 180
export const wrap180 = d => ( ( d % 360 ) + 540 ) % 360 - 180;

// passes when two angles in degrees point the same way, give or take tolerance
export function nearAngle( actual, expected, tolerance, label = 'angle' ) {

	assert.ok( Number.isFinite( actual ) && Math.abs( wrap180( actual - expected ) ) <= tolerance,
		`${ label }: got ${ actual }, expected ${ expected } give or take ${ tolerance } degrees` );

}

export const cross = ( a, b ) => [ a[ 1 ] * b[ 2 ] - a[ 2 ] * b[ 1 ], a[ 2 ] * b[ 0 ] - a[ 0 ] * b[ 2 ], a[ 0 ] * b[ 1 ] - a[ 1 ] * b[ 0 ] ];
export const length = a => Math.hypot( a[ 0 ], a[ 1 ], a[ 2 ] );
