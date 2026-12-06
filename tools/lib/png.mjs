// Reads an 8-bit gray PNG (not interlaced) into its pixel bytes; enough for heights.png in the checks.
import { inflateSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

export function readGrayPng( path ) {

	const b = readFileSync( path );
	if ( b.readUInt32BE( 0 ) !== 0x89504e47 ) throw new Error( 'not a PNG: ' + path );
	let o = 8, width = 0, height = 0;
	const idat = [];
	while ( o < b.length ) {

		const len = b.readUInt32BE( o ), type = b.toString( 'latin1', o + 4, o + 8 ), data = b.subarray( o + 8, o + 8 + len );
		if ( type === 'IHDR' ) {

			width = data.readUInt32BE( 0 ); height = data.readUInt32BE( 4 );
			if ( data[ 8 ] !== 8 || data[ 9 ] !== 0 || data[ 12 ] !== 0 ) throw new Error( 'expected 8-bit gray, not interlaced' );

		} else if ( type === 'IDAT' ) idat.push( data );
		o += 12 + len;

	}
	const raw = inflateSync( Buffer.concat( idat ) );
	const out = new Uint8Array( width * height ), stride = width + 1;
	for ( let y = 0; y < height; y ++ ) {

		const f = raw[ y * stride ], row = y * width, up = row - width;
		for ( let x = 0; x < width; x ++ ) {

			const v = raw[ y * stride + 1 + x ];
			const a = x > 0 ? out[ row + x - 1 ] : 0, bb = y > 0 ? out[ up + x ] : 0, c = x > 0 && y > 0 ? out[ up + x - 1 ] : 0;
			let pred = 0;
			if ( f === 1 ) pred = a;
			else if ( f === 2 ) pred = bb;
			else if ( f === 3 ) pred = ( a + bb ) >> 1;
			else if ( f === 4 ) {

				const p = a + bb - c, pa = Math.abs( p - a ), pb = Math.abs( p - bb ), pc = Math.abs( p - c );
				pred = pa <= pb && pa <= pc ? a : pb <= pc ? bb : c;

			}
			out[ row + x ] = ( v + pred ) & 255;

		}

	}
	return { width, height, data: out };

}
