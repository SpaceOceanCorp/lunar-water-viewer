// True shadows in the browser. Loads the height grid, then for a given light direction works out
// which ground the light reaches (src/heights.js) in background threads and hands the answer to the
// map as a texture. While the light is moving it works on a coarse grid; when the light rests it
// works the same thing out again on a fine grid.

import { DataTexture, LinearFilter, RedFormat, UnsignedByteType } from 'three';
import { decodeHeights, HeightGrid, HN, SWEEP_K, sweepRows, litRows } from './heights.js';

const COARSE = 1448, FINE = 2896;

// ---- the height grid
let heightsPromise = null;

async function grayPixels( bytes ) {

	const blob = new Blob( [ bytes ], { type: 'image/png' } );
	let bmp;
	try {

		bmp = await createImageBitmap( blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' } );

	} catch {

		bmp = await createImageBitmap( blob );

	}
	const w = bmp.width, h = bmp.height;
	if ( w !== HN || h !== 2 * HN ) throw new Error( 'heights.png has the wrong size' );
	const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas( w, h ) : Object.assign( document.createElement( 'canvas' ), { width: w, height: h } );
	const ctx = canvas.getContext( '2d', { willReadFrequently: true } );
	ctx.drawImage( bmp, 0, 0 );
	const rgba = ctx.getImageData( 0, 0, w, h ).data;
	const gray = new Uint8Array( w * h );
	for ( let i = 0; i < gray.length; i ++ ) gray[ i ] = rgba[ 4 * i ];
	if ( bmp.close ) bmp.close();
	return gray;

}

// getBytes( 'heights.png' ) returns the file's bytes (fetch over http, the offline copy from disk)
export function loadHeights( getBytes ) {

	if ( ! heightsPromise ) {

		heightsPromise = getBytes( 'heights.png' ).then( grayPixels ).then( gray => new HeightGrid( decodeHeights( gray ) ) );
		heightsPromise.catch( () => {

			heightsPromise = null;

		} );

	}
	return heightsPromise;

}

// ---- worker threads
// The worker gets the two functions as text, so it runs the very same code as the checks do.
function workerBody( sweep, lit ) {

	let h = null, K = null, cache = null;
	self.onmessage = e => {

		const d = e.data;
		if ( d.type === 'init' ) {

			h = d.h; K = d.K;
			return;

		}
		const rows = d.rowEnd - d.rowStart;
		if ( ! cache || cache.lon !== d.lon || cache.n !== d.n || cache.rowStart !== d.rowStart || cache.rowEnd !== d.rowEnd ) {

			const tan = cache && cache.tan.length === rows * d.n ? cache.tan : new Float32Array( rows * d.n );
			sweep( h, K, d.lon, d.n, d.rowStart, d.rowEnd, tan );
			cache = { lon: d.lon, n: d.n, rowStart: d.rowStart, rowEnd: d.rowEnd, tan };

		}
		const out = new Uint8Array( rows * d.n );
		lit( cache.tan, d.el, d.radius, out );
		self.postMessage( { id: d.id, rowStart: d.rowStart, out }, [ out.buffer ] );

	};

}

function makeWorker() {

	const src = `(${ workerBody.toString() })(${ sweepRows.toString() },${ litRows.toString() })`;
	const url = URL.createObjectURL( new Blob( [ src ], { type: 'text/javascript' } ) );
	const w = new Worker( url );
	URL.revokeObjectURL( url );
	return w;

}

export class LightEngine {

	// onChange( info ) is called each time a new answer is on screen
	constructor( onChange ) {

		this.onChange = onChange;
		this.grid = null;
		this.workers = [];
		this.textures = {};
		this.current = null;        // { texture, lon, el, n } now shown
		this.busy = null;
		this.pending = null;
		this.jobId = 0;
		this.refineTimer = null;

	}

	start( grid ) {

		this.grid = grid;
		const count = Math.max( 1, Math.min( 4, ( navigator.hardwareConcurrency || 2 ) - 1 ) );
		try {

			for ( let i = 0; i < count; i ++ ) {

				const w = makeWorker();
				w.postMessage( { type: 'init', h: grid.h, K: SWEEP_K } );
				w.onmessage = e => this.onSlice( e.data );
				w.onerror = () => this.dropWorkers();
				this.workers.push( w );

			}

		} catch {

			this.dropWorkers();

		}

	}

	dropWorkers() {

		this.workers.forEach( w => w.terminate() );
		this.workers = [];
		if ( this.busy ) {

			const job = this.busy;
			this.busy = null;
			this.run( job.want );

		}

	}

	// lon: longitude the light comes from; el: its height above the pole's level plane; radius: half
	// the light's width, all in degrees. moving = true asks for the quick coarse answer first.
	request( lon, el, radius, moving = true ) {

		const want = { lon: Math.round( lon * 100 ) / 100, el, radius, n: moving ? COARSE : FINE };
		clearTimeout( this.refineTimer );
		if ( this.busy ) {

			this.pending = want;
			return;

		}
		this.run( want );

	}

	run( want ) {

		const n = want.n, id = ++ this.jobId;
		const lit = new Uint8Array( n * n );
		if ( ! this.workers.length ) {

			// no worker threads here: do the coarse grid on the page itself
			const tan = new Float32Array( n * n );
			sweepRows( this.grid.h, SWEEP_K, want.lon, n, 0, n, tan );
			litRows( tan, want.el, want.radius, lit );
			this.show( want, lit );
			return;

		}
		const W = this.workers.length;
		this.busy = { id, want, lit, left: W, t0: performance.now() };
		for ( let k = 0; k < W; k ++ ) {

			const rowStart = Math.floor( n * k / W ), rowEnd = Math.floor( n * ( k + 1 ) / W );
			this.workers[ k ].postMessage( { type: 'job', id, lon: want.lon, el: want.el, radius: want.radius, n, rowStart, rowEnd } );

		}

	}

	onSlice( d ) {

		const job = this.busy;
		if ( ! job || d.id !== job.id ) return;
		job.lit.set( d.out, d.rowStart * job.want.n );
		if ( -- job.left > 0 ) return;
		this.busy = null;
		this.show( job.want, job.lit, performance.now() - job.t0 );
		if ( this.pending ) {

			const next = this.pending;
			this.pending = null;
			this.run( next );

		}

	}

	show( want, lit, ms = 0 ) {

		const n = want.n;
		let tex = this.textures[ n ];
		if ( ! tex ) {

			tex = new DataTexture( lit, n, n, RedFormat, UnsignedByteType );
			tex.magFilter = LinearFilter;
			tex.minFilter = LinearFilter;
			this.textures[ n ] = tex;

		} else {

			tex.image.data = lit;

		}
		tex.needsUpdate = true;
		this.current = { texture: tex, lon: want.lon, el: want.el, radius: want.radius, n, lit, ms };
		this.onChange( this.current );
		// the light has come to rest on the coarse grid: do the fine one
		if ( n === COARSE && this.workers.length && ! this.pending ) {

			clearTimeout( this.refineTimer );
			this.refineTimer = setTimeout( () => {

				if ( ! this.busy && ! this.pending ) this.run( { ...want, n: FINE } );

			}, 350 );

		}

	}

	// share of the light's disc (0 to 1) that the ground at body x, y gets, from the answer now shown
	litAt( px, py ) {

		const c = this.current;
		if ( ! c ) return null;
		const lam = c.lon * Math.PI / 180, s = 2 * SWEEP_K.G / c.n;
		const cc = px * Math.cos( lam ) + py * Math.sin( lam ), aa = - px * Math.sin( lam ) + py * Math.cos( lam );
		const i = Math.round( ( aa + SWEEP_K.G ) / s - 0.5 ), j = Math.round( ( cc + SWEEP_K.G ) / s - 0.5 );
		if ( i < 0 || j < 0 || i >= c.n || j >= c.n ) return null;
		return c.lit[ i * c.n + j ] / 255;

	}

}
