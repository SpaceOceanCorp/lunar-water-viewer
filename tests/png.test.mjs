// Tests for tools/lib/png.mjs: the small reader for 8-bit gray PNG files that the checks use to
// load heights.png.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, crc32 } from 'node:zlib';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readGrayPng } from '../tools/lib/png.mjs';
import { HEIGHTS_PNG, projectFile } from './helpers.mjs';

// one PNG chunk: length, name, data, check sum
function chunk( name, data ) {

	const out = Buffer.alloc( 12 + data.length );
	out.writeUInt32BE( data.length, 0 );
	out.write( name, 4, 'latin1' );
	data.copy( out, 8 );
	out.writeUInt32BE( crc32( out.subarray( 4, 8 + data.length ) ), 8 + data.length );
	return out;

}

// A PNG file made by hand. filters[y] is the PNG row filter (0 to 4) used for row y; colorType 0 is
// gray. The pixel data is cut into two IDAT chunks.
function makePng( width, height, pixels, filters, { depth = 8, colorType = 0, interlace = 0 } = {} ) {

	const raw = Buffer.alloc( ( width + 1 ) * height );
	for ( let y = 0; y < height; y ++ ) {

		const f = filters[ y ];
		raw[ y * ( width + 1 ) ] = f;
		for ( let x = 0; x < width; x ++ ) {

			const a = x > 0 ? pixels[ y * width + x - 1 ] : 0, b = y > 0 ? pixels[ ( y - 1 ) * width + x ] : 0, c = x > 0 && y > 0 ? pixels[ ( y - 1 ) * width + x - 1 ] : 0;
			let guess = 0;
			if ( f === 1 ) guess = a;
			else if ( f === 2 ) guess = b;
			else if ( f === 3 ) guess = ( a + b ) >> 1;
			else if ( f === 4 ) {

				// the Paeth guess of the PNG standard: whichever of left, up, up-left is nearest to left + up - upleft
				const p = a + b - c, pa = Math.abs( p - a ), pb = Math.abs( p - b ), pc = Math.abs( p - c );
				guess = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;

			}
			raw[ y * ( width + 1 ) + 1 + x ] = ( pixels[ y * width + x ] - guess ) & 255;

		}

	}
	const header = Buffer.alloc( 13 );
	header.writeUInt32BE( width, 0 );
	header.writeUInt32BE( height, 4 );
	header[ 8 ] = depth;
	header[ 9 ] = colorType;
	header[ 12 ] = interlace;
	const packed = deflateSync( raw ), cut = packed.length >> 1;
	return Buffer.concat( [
		Buffer.from( [ 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a ] ),
		chunk( 'IHDR', header ),
		chunk( 'IDAT', packed.subarray( 0, cut ) ),
		chunk( 'IDAT', packed.subarray( cut ) ),
		chunk( 'IEND', Buffer.alloc( 0 ) ),
	] );

}

// runs fn with the path of a file holding bytes, in a folder of its own under the system's temporary
// folder, and removes the folder afterward
function withFile( bytes, fn ) {

	const dir = mkdtempSync( join( tmpdir(), 'png-test-' ) );
	try {

		const path = join( dir, 'test.png' );
		writeFileSync( path, bytes );
		return fn( path );

	} finally {

		rmSync( dir, { recursive: true, force: true } );

	}

}

test( 'readGrayPng reads heights.png as 2048 x 4096', () => {

	const img = readGrayPng( HEIGHTS_PNG );
	assert.equal( img.width, 2048 );
	assert.equal( img.height, 4096 );
	assert.ok( img.data instanceof Uint8Array );
	assert.equal( img.data.length, 2048 * 4096 );
	// the picture is not blank: both halves (low and high bytes of the packed heights) hold many values
	const seen = half => new Set( img.data.subarray( half * 2048 * 2048, ( half + 1 ) * 2048 * 2048 ) ).size;
	assert.ok( seen( 0 ) > 200, 'the top half uses most of the 256 gray values' );
	assert.ok( seen( 1 ) > 1, 'the bottom half is not one flat value' );

} );

test( 'readGrayPng undoes every kind of PNG row filter', () => {

	const width = 37, height = 25, pixels = new Uint8Array( width * height );
	// a picture with smooth parts, sharp steps and values that wrap past 255
	for ( let y = 0; y < height; y ++ ) for ( let x = 0; x < width; x ++ ) pixels[ y * width + x ] = ( x * 7 + y * 13 + ( x * y ) % 11 * 23 + ( x > 20 ? 130 : 0 ) ) & 255;
	const kinds = [ 'none', 'left', 'up', 'average', 'Paeth' ];
	for ( let f = 0; f <= 4; f ++ ) {

		const img = withFile( makePng( width, height, pixels, new Array( height ).fill( f ) ), readGrayPng );
		assert.equal( img.width, width );
		assert.equal( img.height, height );
		assert.deepEqual( img.data, pixels, `filter ${ f } (${ kinds[ f ] }) on every row` );

	}
	// a different filter on each row, the way PNG writers do it
	const mixed = Array.from( { length: height }, ( _, y ) => ( y * 3 + 1 ) % 5 );
	assert.deepEqual( withFile( makePng( width, height, pixels, mixed ), readGrayPng ).data, pixels, 'a different filter on each row' );

} );

test( 'readGrayPng reads a picture one pixel wide and one pixel high', () => {

	const img = withFile( makePng( 1, 1, Uint8Array.of( 200 ), [ 4 ] ), readGrayPng );
	assert.deepEqual( { width: img.width, height: img.height, data: Array.from( img.data ) }, { width: 1, height: 1, data: [ 200 ] } );

} );

test( 'readGrayPng refuses a file that is not a PNG', () => {

	assert.throws( () => readGrayPng( projectFile( 'package.json' ) ), /not a PNG/ );

} );

test( 'readGrayPng refuses PNG files that are not 8-bit gray or are interlaced', () => {

	const pixels = new Uint8Array( 16 ), filters = [ 0, 0, 0, 0 ];
	for ( const [ what, options ] of [ [ '16-bit', { depth: 16 } ], [ 'color', { colorType: 2 } ], [ 'palette', { colorType: 3 } ], [ 'interlaced', { interlace: 1 } ] ] ) {

		assert.throws( () => withFile( makePng( 4, 4, pixels, filters, options ), readGrayPng ), /expected 8-bit gray, not interlaced/, what );

	}

} );
