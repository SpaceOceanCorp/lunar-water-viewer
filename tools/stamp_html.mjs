// Adds a fingerprint of each local script to its link in index.html (app.js?v=1a2b3c4d).
// GitHub Pages lets browsers keep files for 10 minutes, and a normal reload fetches the page
// itself again but can reuse the cached scripts. With the fingerprint, a new page always asks
// for the matching new scripts. Run by `npm run build` after the bundle is written.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join( dirname( fileURLToPath( import.meta.url ) ), '..' );
const page = join( root, 'index.html' );
const html = readFileSync( page, 'utf8' );
let count = 0;

const out = html.replace( /<script src="([A-Za-z0-9._-]+\.js)(\?v=[0-9a-f]+)?"><\/script>/g, ( whole, file ) => {

	const path = join( root, file );
	if ( ! existsSync( path ) ) throw new Error( 'index.html links a script that is not here: ' + file );
	const v = createHash( 'sha256' ).update( readFileSync( path ) ).digest( 'hex' ).slice( 0, 10 );
	count ++;
	return `<script src="${ file }?v=${ v }"></script>`;

} );

if ( count === 0 ) throw new Error( 'no script links found in index.html' );
if ( out !== html ) writeFileSync( page, out );
console.log( `index.html: ${ count } script links fingerprinted${ out === html ? ' (no change)' : '' }` );
