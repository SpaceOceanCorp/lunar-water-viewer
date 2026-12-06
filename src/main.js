// Space Ocean lunar south pole water viewer.
// Loads tileset.json (3D Tiles 1.1) with 3DTilesRendererJS and three.js. Each tile carries
// summary numbers as 3D Tiles 1.1 tile metadata; this page reads them from the tileset JSON
// directly, since the renderer does not parse tile metadata yet.
// Also: a photo view (each tile's LRO camera picture), a height stretch, a "real Sun now" light
// (src/sun.js) and pins for landings, planned landings, Artemis III regions and a moonquake (sites.js).

import {
	AmbientLight, Color, DirectionalLight, DoubleSide, BufferAttribute, Matrix4, Mesh, MeshBasicMaterial, MeshLambertMaterial,
	PerspectiveCamera, Raycaster, Scene, SphereGeometry, Triangle, Vector2, Vector3, WebGLRenderer,
} from 'three';
import { GlobeControls, TilesRenderer } from '3d-tiles-renderer';
import { subsolarPoint } from './sun.js';

const R = 1737400;
const $ = id => document.getElementById( id );

// ------------------------------------------------------------------ opening from disk
// Browsers block fetch() for pages opened as files, so the build also writes every tile as a
// small script (base64). This plugin loads those scripts when the page is a file:// page.
const wrapped = new Map();
window.__soTile = ( rel, b64 ) => {

	const p = wrapped.get( rel );
	if ( p && p.resolve ) p.resolve( b64 );

};

function loadWrapped( rel ) {

	if ( wrapped.has( rel ) ) return wrapped.get( rel ).promise;
	const entry = {};
	entry.promise = new Promise( ( resolve, reject ) => {

		entry.resolve = resolve;
		const src = rel.split( '/' ).map( encodeURIComponent ).join( '/' ) + '.js';
		// the renderer never asks again for a tile that failed, so retry a couple of times here
		const attempt = n => {

			const s = document.createElement( 'script' );
			s.src = src;
			s.onerror = () => {

				s.remove();
				if ( n < 2 ) {

					setTimeout( () => attempt( n + 1 ), 400 * ( n + 1 ) );
					return;

				}
				wrapped.delete( rel );
				reject( new Error( 'Could not load ' + rel ) );

			};
			s.onload = () => s.remove();
			document.head.appendChild( s );

		};
		attempt( 0 );

	} ).then( b64 => {

		wrapped.delete( rel );
		const bin = atob( b64 );
		const u8 = new Uint8Array( bin.length );
		for ( let i = 0; i < bin.length; i ++ ) u8[ i ] = bin.charCodeAt( i );
		return u8;

	} );
	wrapped.set( rel, entry );
	return entry.promise;

}

class BundledFilesPlugin {

	constructor() {

		this.name = 'SO_BUNDLED_FILES';

	}

	fetchData( url ) {

		const base = new URL( '.', location.href ).href;
		if ( ! url.startsWith( base ) ) return null;
		// the renderer joins paths as basePath + '/' + uri, which can leave a double slash
		const rel = decodeURIComponent( url.slice( base.length ).split( /[?#]/ )[ 0 ] )
			.replace( /\/{2,}/g, '/' ).replace( /^\/+/, '' );
		return loadWrapped( rel ).then( u8 => new Response( u8 ) );

	}

}

// ------------------------------------------------------------------ colour maps
function hex( h ) {

	const c = new Color( h );
	return [ c.r, c.g, c.b ];

}

const RAMPS = {
	ice: [ '#0b1a3a', '#1f6fd1', '#7ff3ff' ],
	sun: [ '#1a1208', '#b5651d', '#ffe9a8' ],
	earth: [ '#0d1f17', '#2e8b57', '#b8f5c8' ],
	heat: [ '#3b0f70', '#de4968', '#fcfdbf' ],
	slope: [ '#2f6b3a', '#c9b23b', '#c0392b' ],
	score: [ '#1b1b2f', '#6a5acd', '#f5f0a0' ],
};
const RAMP_RGB = Object.fromEntries( Object.entries( RAMPS ).map( ( [ k, v ] ) => [ k, v.map( hex ) ] ) );

function ramp( name, t ) {

	const s = RAMP_RGB[ name ];
	t = Math.min( Math.max( t, 0 ), 1 ) * ( s.length - 1 );
	const i = Math.min( Math.floor( t ), s.length - 2 );
	const f = t - i;
	return [ 0, 1, 2 ].map( k => s[ i ][ k ] * ( 1 - f ) + s[ i + 1 ][ k ] * f );

}

const GRAY = hex( '#c5c5c5' );
const PSR_BLUE = hex( '#2a5cff' );
const ICE_CYAN = hex( '#5fe8ff' );

// ------------------------------------------------------------------ what can be shown
// Per-point layers are stored in each tile's mesh as two 4-byte vertex attributes:
//   _LAYERS_A = permanent shadow share, sun share, Earth share, slope (deg x 4)
//   _LAYERS_B = max temperature (K / 2), ice depth code, cold-trap share, ice-at-surface share
const POINT_MODES = {
	terrain: { label: 'Terrain only', help: 'Plain ground, lit by the light you set below.' },
	photo: { label: 'Photo (LRO camera)', help: 'The ground as the Lunar Reconnaissance Orbiter\'s Wide Angle Camera saw it: a mosaic of many pictures (LROC WAC, NASA/GSFC/Arizona State University). Near the pole the Sun is always low, so long shadows are part of the pictures, and ground in permanent shadow is black. The light sliders do not change this view.' },
	psr: { label: 'Permanent shadow', ramp: null, legend: [ '#c5c5c5', '#2a5cff' ], lo: 'sunlit', hi: 'never sunlit',
		help: 'Blue ground never sees the Sun (LOLA, Mazarico et al. 2011). These craters are where water ice can survive.' },
	sun: { label: 'Sunlight (% of time)', ramp: 'sun', lo: '0%', hi: '100%',
		help: 'Share of time in sunlight over an 18.6-year cycle. Bright ridges near the pole are lit most of the time: good for solar power.' },
	earth: { label: 'Earth in view (% of time)', ramp: 'earth', lo: '0%', hi: '100%',
		help: 'Share of time the Earth is above the horizon, so a station can talk to Earth directly without a relay.' },
	tmax: { label: 'Hottest temperature of the year', ramp: 'heat', lo: '110 K', hi: '400 K', special: 'below 110 K in ice blue',
		help: 'Yearly maximum surface temperature (Diviner). Below 110 K (about -163 C) is the usual cold-trap limit: water ice can stay at the surface there.' },
	ice: { label: 'Depth to stable ice', ramp: 'ice', lo: '2.9 m down', hi: 'at surface',
		help: 'Diviner model: how deep you would dig before buried water ice loses less than 1 kg per square metre per billion years. Bright = right at the surface. Gray = not within 2.9 m. This shows where ice CAN last, not proof that it is there.' },
	slope: { label: 'Slope', ramp: 'slope', lo: '0 deg', hi: '30+ deg',
		help: 'Ground steepness from LOLA 80 m elevation. Landers and rovers need gentle ground, roughly under 10 degrees.' },
};

const TILE_MODES = {
	siteScore: { label: 'Site score (your weights)', ramp: 'score', unit: '',
		help: 'The score from the Find sites box below, for each tile. Change the weights and the colors follow.' },
	iceShallowPercent: { label: 'Ice within 1 m (% of tile)', ramp: 'ice', unit: '%' },
	iceSurfacePercent: { label: 'Ice at surface (% of tile)', ramp: 'ice', unit: '%' },
	coldTrapPercent: { label: 'Cold trap under 110 K (% of tile)', ramp: 'ice', unit: '%' },
	psrPercent: { label: 'Permanent shadow (% of tile)', ramp: 'ice', unit: '%' },
	sunMaxPercent: { label: 'Best sunlit spot (% of time)', ramp: 'sun', unit: '%' },
	earthMaxPercent: { label: 'Best spot for Earth in view (% of time)', ramp: 'earth', unit: '%' },
	gentlePercent: { label: 'Gentle ground under 10 deg (% of tile)', ramp: 'earth', unit: '%' },
	tmaxMeanK: { label: 'Average hottest temperature (K)', ramp: 'heat', unit: ' K' },
};

const state = {
	mode: 'point:ice',
	weights: { ice: 2, cold: 2, sun: 2, earth: 1, gentle: 1 },
	statistics: null,
	schema: null,
	leafMaxIce: 1,
	leafMaxCold: 1,
	scoreRange: [ 0, 100 ],
	selected: null,
	exag: 1,
};

// ------------------------------------------------------------------ three.js setup
const renderer = new WebGLRenderer( { antialias: true, logarithmicDepthBuffer: true } );
renderer.setClearColor( 0x0a0a0b );
renderer.setPixelRatio( window.devicePixelRatio );
$( 'view' ).appendChild( renderer.domElement );

const scene = new Scene();
const camera = new PerspectiveCamera( 50, 1, 10, 2e7 );
scene.add( new AmbientLight( 0xffffff, 0.55 ) );
const light = new DirectionalLight( 0xffffff, 2.2 );
scene.add( light, light.target );

// The renderer joins tile paths as basePath + '/' + uri, which leaves a double slash in every tile
// address. Some static hosts do not serve those, so tidy the path of every request.
class TidyUrlPlugin {

	constructor() {

		this.name = 'SO_TIDY_URL';

	}

	preprocessURL( url ) {

		try {

			const u = new URL( url );
			u.pathname = u.pathname.replace( /\/{2,}/g, '/' );
			return u.toString();

		} catch {

			return url;

		}

	}

}

// The renderer never asks again for a tile whose download failed. Small local servers (python -m
// http.server) sometimes refuse a connection when many tiles are asked for at once, so try again.
class RetryFetchPlugin {

	constructor() {

		this.name = 'SO_RETRY_FETCH';

	}

	fetchData( url, options ) {

		const attempt = n => fetch( url, options ).catch( err => {

			if ( n >= 2 || options?.signal?.aborted ) throw err;
			return new Promise( r => setTimeout( r, 400 * ( n + 1 ) ) ).then( () => attempt( n + 1 ) );

		} );
		return attempt( 0 );

	}

}

const tiles = new TilesRenderer( new URL( 'tileset.json', location.href ).href );
tiles.registerPlugin( new TidyUrlPlugin() );
// ?bundled forces the from-disk loader over http too, for testing
if ( location.protocol === 'file:' || new URLSearchParams( location.search ).has( 'bundled' ) ) tiles.registerPlugin( new BundledFilesPlugin() );
else tiles.registerPlugin( new RetryFetchPlugin() );
tiles.errorTarget = 4;
tiles.group.rotation.x = - Math.PI / 2;
scene.add( tiles.group );
tiles.setCamera( camera );

// the rest of the Moon, plain, so the cap does not float in space
const MOON_DROP = 9000;
const moon = new Mesh( new SphereGeometry( R - MOON_DROP, 128, 64 ), new MeshLambertMaterial( { color: 0x3a3a40 } ) );
scene.add( moon );

// keep the plain sphere under the lowest ground when heights are stretched (the lowest point on the map is 7.3 km down)
function updateMoonScale() {

	const drop = Math.max( MOON_DROP, 7400 * state.exag + 1600 );
	moon.scale.setScalar( ( R - drop ) / ( R - MOON_DROP ) );

}

const controls = new GlobeControls( scene, camera, renderer.domElement, null );
controls.enableDamping = true;
controls.setEllipsoid( tiles.ellipsoid, tiles.group );

function bodyToWorld( v ) {

	tiles.group.updateMatrixWorld();
	return v.clone().applyMatrix4( tiles.group.matrixWorld );

}

function latLonToBody( latDeg, lonDeg, h = 0 ) {

	const la = latDeg * Math.PI / 180, lo = lonDeg * Math.PI / 180, r = R + h;
	return new Vector3( r * Math.cos( la ) * Math.cos( lo ), r * Math.cos( la ) * Math.sin( lo ), r * Math.sin( la ) );

}

// start above the pole, longitude 0 toward the top of the screen
const START_ALT = 7.5e5;
camera.position.copy( bodyToWorld( new Vector3( 0, 0, - ( R + START_ALT ) ) ) );
camera.up.copy( bodyToWorld( new Vector3( 1, 0, 0 ) ).normalize() );
camera.lookAt( 0, 0, 0 );

function setLight() {

	const el = + $( 'lightEl' ).value * Math.PI / 180;
	const az = + $( 'lightAz' ).value * Math.PI / 180;
	const up = new Vector3( 0, 0, - 1 );
	const dir = new Vector3( Math.cos( az ), Math.sin( az ), 0 ).multiplyScalar( Math.cos( el ) ).addScaledVector( up, Math.sin( el ) );
	tiles.group.updateMatrixWorld();
	light.position.copy( dir.applyQuaternion( tiles.group.quaternion ).multiplyScalar( 1e7 ) );
	$( 'lightElVal' ).textContent = $( 'lightEl' ).value + ' deg';
	$( 'lightAzVal' ).textContent = $( 'lightAz' ).value + ' deg';

}

// ------------------------------------------------------------------ tile meshes and colours
const material = new MeshLambertMaterial( { vertexColors: true, side: DoubleSide } );
const meshes = new Set();

function tileOf( obj ) {

	while ( obj ) {

		if ( obj.userData && obj.userData.tile ) return obj.userData.tile;
		obj = obj.parent;

	}
	return null;

}

function siteScore( p ) {

	if ( ! p ) return 0;
	const w = state.weights;
	const total = w.ice + w.cold + w.sun + w.earth + w.gentle;
	if ( total === 0 ) return 0;
	const ice = Math.min( p.iceShallowPercent / state.leafMaxIce, 1 );
	const cold = Math.min( p.coldTrapPercent / state.leafMaxCold, 1 );
	const s = w.ice * ice + w.cold * cold + w.sun * p.sunMaxPercent / 100 + w.earth * p.earthMaxPercent / 100 + w.gentle * p.gentlePercent / 100;
	return 100 * s / total;

}

function tileValue( props, key ) {

	if ( ! props ) return null;
	return key === 'siteScore' ? siteScore( props ) : props[ key ];

}

function tileRange( key ) {

	if ( key === 'siteScore' ) return state.scoreRange;
	const s = state.statistics && state.statistics[ key ];
	return s ? [ s.min, s.max ] : [ 0, 100 ];

}

function recolor( mesh ) {

	const g = mesh.geometry;
	const A = g.getAttribute( '_layers_a' ).array;
	const B = g.getAttribute( '_layers_b' ).array;
	const col = g.getAttribute( 'color' );
	const c = col.array;
	const n = col.count;
	const [ kind, key ] = state.mode.split( ':' );

	if ( kind === 'tile' ) {

		const props = tileOf( mesh )?.metadata?.properties;
		const v = tileValue( props, key );
		const [ lo, hi ] = tileRange( key );
		const rgb = v == null ? GRAY : ramp( TILE_MODES[ key ].ramp, ( v - lo ) / ( hi - lo || 1 ) );
		for ( let i = 0; i < n; i ++ ) c.set( rgb, 3 * i );

	} else {

		for ( let i = 0; i < n; i ++ ) {

			const a = 4 * i;
			let rgb;
			switch ( key ) {

				case 'psr': {

					const t = A[ a ] / 255;
					rgb = [ 0, 1, 2 ].map( k => GRAY[ k ] * ( 1 - t ) + PSR_BLUE[ k ] * t );
					break;

				}
				case 'sun': rgb = ramp( 'sun', A[ a + 1 ] / 255 ); break;
				case 'earth': rgb = ramp( 'earth', A[ a + 2 ] / 255 ); break;
				case 'slope': rgb = ramp( 'slope', A[ a + 3 ] / 4 / 30 ); break;
				case 'tmax': {

					const K = B[ a ] * 2;
					rgb = K < 110 ? ICE_CYAN : ramp( 'heat', ( K - 110 ) / 290 );
					break;

				}
				case 'ice': {

					const code = B[ a + 1 ];
					rgb = code === 255 ? [ 0.42, 0.42, 0.44 ] : ramp( 'ice', 1 - Math.min( code / 250 * 3.0 / 2.9, 1 ) );
					break;

				}
				default: rgb = GRAY;

			}
			c[ 3 * i ] = rgb[ 0 ]; c[ 3 * i + 1 ] = rgb[ 1 ]; c[ 3 * i + 2 ] = rgb[ 2 ];

		}

	}
	col.needsUpdate = true;

}

// the photo view shows each tile's own picture (its glTF base color texture) as it is, without the light
function setMaterial( o ) {

	o.material = state.mode === 'point:photo' && o.userData.photo ? o.userData.photo : material;

}

function recolorAll() {

	meshes.forEach( o => {

		setMaterial( o );
		recolor( o );

	} );
	updateLegend();

}

// ------------------------------------------------------------------ height stretch
// A point h metres above the 1737.4 km sphere moves to h x k. Normals get the same stretch (their
// sideways part grows by k), so slopes shade the way they look and tile edges still match.
function prepareHeights( o ) {

	const g = o.geometry;
	const pos = g.getAttribute( 'position' ), nrm = g.getAttribute( 'normal' );
	if ( ! pos || ! nrm ) return;
	// where the Moon's centre is in this mesh's own frame
	const m = new Matrix4();
	for ( let x = o; x && x !== tiles.group; x = x.parent ) {

		if ( x.matrixAutoUpdate ) x.updateMatrix();
		m.premultiply( x.matrix );

	}
	const c = new Vector3().applyMatrix4( m.invert() );
	const n = pos.count;
	const p0 = new Float32Array( n * 3 ), n0 = new Float32Array( n * 3 );
	for ( let i = 0; i < n; i ++ ) {

		p0[ 3 * i ] = pos.getX( i ); p0[ 3 * i + 1 ] = pos.getY( i ); p0[ 3 * i + 2 ] = pos.getZ( i );
		const nx = nrm.getX( i ), ny = nrm.getY( i ), nz = nrm.getZ( i ), l = Math.hypot( nx, ny, nz ) || 1;
		n0[ 3 * i ] = nx / l; n0[ 3 * i + 1 ] = ny / l; n0[ 3 * i + 2 ] = nz / l;

	}
	// not the frame expected: leave this mesh unstretched
	if ( Math.abs( Math.hypot( p0[ 0 ] - c.x, p0[ 1 ] - c.y, p0[ 2 ] - c.z ) - R ) > 60000 ) return;
	if ( ! ( pos.array instanceof Float32Array ) || pos.normalized ) g.setAttribute( 'position', new BufferAttribute( p0.slice(), 3 ) );
	g.setAttribute( 'normal', new BufferAttribute( n0.slice(), 3 ) );
	o.userData.heights = { p0, n0, c, k: 1 };

}

function applyHeights( o ) {

	const H = o.userData.heights;
	const k = state.exag;
	if ( ! H || H.k === k ) return;
	const g = o.geometry, P = g.getAttribute( 'position' ), N = g.getAttribute( 'normal' );
	const p = P.array, nn = N.array, { p0, n0, c } = H;
	for ( let i = 0; i < p0.length; i += 3 ) {

		const dx = p0[ i ] - c.x, dy = p0[ i + 1 ] - c.y, dz = p0[ i + 2 ] - c.z;
		const r = Math.hypot( dx, dy, dz ), s = ( R + ( r - R ) * k ) / r;
		p[ i ] = c.x + dx * s; p[ i + 1 ] = c.y + dy * s; p[ i + 2 ] = c.z + dz * s;
		const ux = dx / r, uy = dy / r, uz = dz / r;
		const a = n0[ i ] * ux + n0[ i + 1 ] * uy + n0[ i + 2 ] * uz;
		const x = k * ( n0[ i ] - a * ux ) + a * ux, y = k * ( n0[ i + 1 ] - a * uy ) + a * uy, z = k * ( n0[ i + 2 ] - a * uz ) + a * uz;
		const l = Math.hypot( x, y, z ) || 1;
		nn[ i ] = x / l; nn[ i + 1 ] = y / l; nn[ i + 2 ] = z / l;

	}
	P.needsUpdate = true; N.needsUpdate = true;
	g.computeBoundingBox(); g.computeBoundingSphere();
	H.k = k;

}

tiles.addEventListener( 'load-model', ( { scene: s, tile } ) => {

	s.userData.tile = tile;
	s.traverse( o => {

		if ( ! o.isMesh || ! o.geometry.getAttribute( '_layers_a' ) ) return;
		const n = o.geometry.getAttribute( 'position' ).count;
		o.geometry.setAttribute( 'color', new BufferAttribute( new Float32Array( n * 3 ), 3 ) );
		// the renderer frees the tile's own textures when it drops the tile; the photo material is freed below
		const map = o.material && o.material.map;
		if ( map ) o.userData.photo = new MeshBasicMaterial( { map, side: DoubleSide } );
		if ( o.material && o.material.dispose ) o.material.dispose();
		prepareHeights( o );
		applyHeights( o );
		meshes.add( o );
		recolor( o );
		setMaterial( o );

	} );

} );

tiles.addEventListener( 'dispose-model', ( { scene: s } ) => s.traverse( o => {

	meshes.delete( o );
	if ( o.userData.photo ) {

		o.userData.photo.dispose();
		o.userData.photo = null;

	}

} ) );

let loadErrors = 0;
tiles.addEventListener( 'load-error', e => {

	loadErrors ++;
	console.warn( 'tile load error', e );
	setStatus( location.protocol === 'file:'
		? 'Some map pieces did not load. To open this page from disk, extract the whole folder, run "python -I tools/make_offline.py" in it once, then open index.html again. Or use the online page.'
		: 'Some map pieces did not load. Check the connection and reload the page.', true );

} );
tiles.addEventListener( 'tiles-load-start', () => {

	if ( ! loadErrors ) setStatus( 'Loading map pieces...' );

} );
tiles.addEventListener( 'tiles-load-end', () => {

	if ( ! loadErrors ) setStatus( READY_TEXT );

} );

tiles.addEventListener( 'load-root-tileset', () => {

	const ts = tiles.rootTileset;
	state.schema = ts.schema;
	state.statistics = ts.statistics?.classes?.tile?.properties || null;
	const leaves = [];
	( function walk( t ) {

		if ( t.metadata?.properties?.level === 5 ) leaves.push( t );
		( t.children || [] ).forEach( walk );

	} )( ts.root );
	state.leaves = leaves;
	state.leafMaxIce = Math.max( 1, ...leaves.map( t => t.metadata.properties.iceShallowPercent ) );
	state.leafMaxCold = Math.max( 1, ...leaves.map( t => t.metadata.properties.coldTrapPercent ) );
	const tp = ts.metadata?.properties;
	if ( tp ) {

		$( 'sources' ).innerHTML = tp.sources.map( s => `<li>${ linkify( s ) }</li>` ).join( '' );
		$( 'built' ).textContent = tp.builtUtc;

	}
	rankSites();
	recolorAll();

} );

function linkify( s ) {

	return escapeHtml( s ).replace( /(https:\/\/[^\s]+)/g, '<a href="$1" target="_blank" rel="noopener">$1</a>' );

}

function escapeHtml( s ) {

	return String( s ).replace( /[&<>"']/g, c => ( { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[ c ] ) );

}

// ------------------------------------------------------------------ legend and mode menu
function buildModeMenu() {

	const sel = $( 'mode' );
	const g1 = document.createElement( 'optgroup' );
	g1.label = 'On the ground (each point)';
	for ( const [ k, m ] of Object.entries( POINT_MODES ) ) g1.appendChild( new Option( m.label, 'point:' + k ) );
	const g2 = document.createElement( 'optgroup' );
	g2.label = 'Whole tiles (tile summary numbers)';
	for ( const [ k, m ] of Object.entries( TILE_MODES ) ) g2.appendChild( new Option( m.label, 'tile:' + k ) );
	sel.append( g1, g2 );
	sel.value = state.mode;
	sel.addEventListener( 'change', () => {

		state.mode = sel.value;
		recolorAll();

	} );

}

function updateLegend() {

	const [ kind, key ] = state.mode.split( ':' );
	const bar = $( 'legendBar' );
	let help, lo, hi, stops, special = '';
	if ( kind === 'point' ) {

		const m = POINT_MODES[ key ];
		help = m.help;
		lo = m.lo || ''; hi = m.hi || '';
		stops = m.legend || ( m.ramp ? RAMPS[ m.ramp ] : [ '#c5c5c5', '#c5c5c5' ] );
		if ( key === 'ice' ) stops = [ ...RAMPS.ice ];
		special = m.special || '';
		$( 'legendKind' ).textContent = 'Each point on the ground';

	} else {

		const m = TILE_MODES[ key ];
		const desc = state.schema?.classes?.tile?.properties?.[ key ]?.description;
		help = m.help || desc || '';
		const [ a, b ] = tileRange( key );
		lo = a.toFixed( 1 ) + m.unit; hi = b.toFixed( 1 ) + m.unit;
		stops = RAMPS[ m.ramp ];
		$( 'legendKind' ).textContent = 'One color per tile, from the tile\'s own summary numbers (3D Tiles 1.1 tile metadata). Zoom in for smaller tiles.';

	}
	bar.style.background = `linear-gradient(to right, ${ stops.join( ',' ) })`;
	$( 'legendLo' ).textContent = lo;
	$( 'legendHi' ).textContent = hi;
	$( 'legendSpecial' ).textContent = special;
	$( 'modeHelp' ).textContent = help;
	$( 'legend' ).hidden = key === 'terrain' || key === 'photo';

}

// ------------------------------------------------------------------ status
const READY_TEXT = 'Ready. Drag to turn, scroll or use + and − to zoom, click the ground to read it.';
let limitShown = false;

function setStatus( text, bad = false ) {

	const el = $( 'status' );
	el.textContent = text;
	el.classList.toggle( 'bad', bad );

}

// ------------------------------------------------------------------ picking
const raycaster = new Raycaster();
const ndc = new Vector2();
let downAt = null;
renderer.domElement.addEventListener( 'pointerdown', e => {

	downAt = [ e.clientX, e.clientY ];

} );
renderer.domElement.addEventListener( 'pointerup', e => {

	if ( ! downAt ) return;
	const moved = Math.hypot( e.clientX - downAt[ 0 ], e.clientY - downAt[ 1 ] );
	downAt = null;
	if ( moved < 5 ) pick( e );

} );

const marker = $( 'marker' );
let markerGeo = null;      // { lat, lon, h } of the marked spot, h in true metres
let pendingRead = null;    // a site whose ground readout is refreshed while finer tiles arrive

function groundHit( ray ) {

	return ray.intersectObject( tiles.group, true ).find( h => h.object.geometry?.getAttribute( '_layers_a' ) ) || null;

}

// the ground straight below a latitude and longitude, among the tiles now shown
function radialHit( lat, lon ) {

	const from = bodyToWorld( latLonToBody( lat, lon, 80000 ) );
	const to = bodyToWorld( latLonToBody( lat, lon, - 80000 ) );
	raycaster.set( from, to.sub( from ).normalize() );
	return groundHit( raycaster );

}

function pick( e ) {

	const rect = renderer.domElement.getBoundingClientRect();
	ndc.set( ( e.clientX - rect.left ) / rect.width * 2 - 1, - ( e.clientY - rect.top ) / rect.height * 2 + 1 );
	raycaster.setFromCamera( ndc, camera );
	const h = groundHit( raycaster );
	if ( ! h ) {

		setStatus( 'That click missed the map. The map covers 80 degrees south to the pole; click on the detailed ground.' );
		return;

	}
	pendingRead = null;
	selectPin( null );
	readGround( h );

}

function readGround( h ) {

	const g = h.object.geometry;
	const pos = g.getAttribute( 'position' );
	const { a, b, c } = h.face;
	let bc = h.barycoord;
	if ( ! bc ) {

		const pa = new Vector3().fromBufferAttribute( pos, a ), pb = new Vector3().fromBufferAttribute( pos, b ), pc = new Vector3().fromBufferAttribute( pos, c );
		bc = Triangle.getBarycoord( h.object.worldToLocal( h.point.clone() ), pa, pb, pc, new Vector3() );

	}
	const w = [ bc.x, bc.y, bc.z ];
	const ids = [ a, b, c ];
	const near = ids[ w.indexOf( Math.max( ...w ) ) ];
	const A = g.getAttribute( '_layers_a' ).array, B = g.getAttribute( '_layers_b' ).array;
	const mix = ( arr, k ) => ids.reduce( ( s, id, i ) => s + arr[ 4 * id + k ] * w[ i ], 0 );

	tiles.group.updateMatrixWorld();
	const body = h.point.clone().applyMatrix4( tiles.group.matrixWorld.clone().invert() );
	const r = body.length();
	const lat = Math.asin( body.z / r ) * 180 / Math.PI;
	const lon = Math.atan2( body.y, body.x ) * 180 / Math.PI;
	const iceCode = B[ 4 * near + 1 ];
	const point = {
		lat, lon, elev: ( r - R ) / state.exag,
		psr: mix( A, 0 ) / 255, sun: mix( A, 1 ) / 255 * 100, earth: mix( A, 2 ) / 255 * 100, slope: mix( A, 3 ) / 4,
		tmax: mix( B, 0 ) * 2, iceCode, cold: mix( B, 2 ) / 255, ice0: mix( B, 3 ) / 255,
	};
	markerGeo = { lat, lon, h: point.elev };
	showPoint( point, tileOf( h.object ) );

}

function fmt( v, d = 1 ) {

	return Number( v ).toFixed( d );

}

function iceText( code ) {

	if ( code === 255 ) return 'Not stable within the top 2.9 m';
	const depth = code / 250 * 3.0;
	if ( depth < 0.02 ) return 'Stable right at the surface';
	return `Stable from about ${ depth < 1 ? fmt( depth * 100, 0 ) + ' cm' : fmt( depth, 1 ) + ' m' } down`;

}

function showPoint( p, tile ) {

	const rows = [
		[ 'Place', `${ fmt( Math.abs( p.lat ), 3 ) } S, ${ fmt( ( p.lon + 360 ) % 360, 2 ) } E` ],
		[ 'Height', `${ fmt( p.elev / 1000, 2 ) } km above the 1737.4 km reference sphere` ],
		[ 'Permanent shadow', p.psr > 0.5 ? 'Yes, this ground never sees the Sun' : 'No, it gets some sunlight', 'From the LOLA permanent shadow map (Mazarico et al. 2011).' ],
		[ 'Sunlight', `${ fmt( p.sun, 0 ) }% of the time`, 'Average over an 18.6-year cycle, LOLA.' ],
		[ 'Earth in view', `${ fmt( p.earth, 0 ) }% of the time`, 'For direct radio contact with Earth, LOLA.' ],
		[ 'Hottest of the year', `${ fmt( p.tmax, 0 ) } K (${ fmt( p.tmax - 273.15, 0 ) } C)`, 'Diviner yearly maximum surface temperature. Under 110 K, water ice can last at the surface.' ],
		[ 'Water ice', iceText( p.iceCode ), 'Diviner model: the depth where buried ice would lose less than 1 kg per square metre per billion years. It says where ice CAN last, not that it is there.' ],
		[ 'Slope', `${ fmt( p.slope, 1 ) } deg`, 'From LOLA 80 m elevation, averaged over about 600 m.' ],
	];
	$( 'pointTable' ).innerHTML = rows.map( ( [ k, v, t ] ) =>
		`<tr><th${ t ? ` title="${ escapeHtml( t ) }" class="tip"` : '' }>${ k }</th><td>${ escapeHtml( v ) }</td></tr>` ).join( '' );
	showTile( tile );
	$( 'details' ).hidden = false;
	$( 'detailsHint' ).hidden = true;

}

const UNITS = { Percent: '%', Deg: ' deg', K: ' K', M: ' m', Km: ' km' };

function unitFor( key ) {

	for ( const [ suf, u ] of Object.entries( UNITS ) ) if ( key.endsWith( suf ) ) return u;
	return '';

}

function showTile( tile ) {

	const props = tile?.metadata?.properties;
	const defs = state.schema?.classes?.tile?.properties || {};
	if ( ! props ) {

		$( 'tileTable' ).innerHTML = '<tr><td>No tile summary for this spot.</td></tr>';
		return;

	}
	const order = [ 'nearestFeature', 'widthKm', 'iceShallowPercent', 'iceSurfacePercent', 'coldTrapPercent', 'psrPercent',
		'sunMaxPercent', 'sunMeanPercent', 'earthMaxPercent', 'earthMeanPercent', 'gentlePercent', 'slopeMeanDeg',
		'tmaxMeanK', 'tmaxMinK', 'elevMinM', 'elevMaxM', 'level' ];
	const nice = {
		nearestFeature: 'Nearest named place', widthKm: 'Tile width', iceShallowPercent: 'Ice within 1 m',
		iceSurfacePercent: 'Ice at surface', coldTrapPercent: 'Cold trap (under 110 K)', psrPercent: 'Permanent shadow',
		sunMaxPercent: 'Best sunlit spot', sunMeanPercent: 'Average sunlight', earthMaxPercent: 'Best spot for Earth in view',
		earthMeanPercent: 'Average Earth in view', gentlePercent: 'Gentle ground', slopeMeanDeg: 'Average slope',
		tmaxMeanK: 'Average hottest temperature', tmaxMinK: 'Coldest hottest temperature', elevMinM: 'Lowest ground',
		elevMaxM: 'Highest ground', level: 'Detail level (0 = whole map)',
	};
	const rows = order.filter( k => k in props ).map( k => {

		let v = props[ k ];
		if ( k === 'nearestFeature' ) v = `${ v } (${ fmt( props.nearestFeatureKm, 1 ) } km away)`;
		else if ( typeof v === 'number' ) v = ( k.endsWith( 'Percent' ) || k.endsWith( 'Km' ) || k.endsWith( 'Deg' ) ? fmt( v, 1 ) : fmt( v, 0 ) ) + unitFor( k );
		const t = defs[ k ]?.description || '';
		return `<tr><th title="${ escapeHtml( t ) }" class="tip">${ nice[ k ] || k }</th><td>${ escapeHtml( v ) }</td></tr>`;

	} );
	rows.push( `<tr><th title="Your weights in the Find sites box." class="tip">Site score</th><td>${ fmt( siteScore( props ), 0 ) } / 100</td></tr>` );
	$( 'tileTable' ).innerHTML = rows.join( '' );

}

// ------------------------------------------------------------------ find sites
function rankSites() {

	if ( ! state.leaves ) return;
	const all = state.leaves.map( t => ( { t, p: t.metadata.properties, s: siteScore( t.metadata.properties ) } ) )
		.sort( ( a, b ) => b.s - a.s );
	state.scoreRange = [ all[ all.length - 1 ].s, Math.max( all[ 0 ].s, all[ all.length - 1 ].s + 1 ) ];
	const ranked = all.slice( 0, 10 );
	$( 'sites' ).innerHTML = ranked.map( ( r, i ) => `
		<li><button class="site" data-i="${ i }" title="Fly there">
			<b>${ i + 1 }. Near ${ escapeHtml( r.p.nearestFeature ) }</b> <span class="score">${ fmt( r.s, 0 ) }</span><br>
			<small>buried ice ${ fmt( r.p.iceShallowPercent, 0 ) }%, cold traps ${ fmt( r.p.coldTrapPercent, 1 ) }%, best sun ${ fmt( r.p.sunMaxPercent, 0 ) }%,
			Earth ${ fmt( r.p.earthMaxPercent, 0 ) }%, gentle ${ fmt( r.p.gentlePercent, 0 ) }%</small>
		</button></li>` ).join( '' );
	$( 'sites' ).querySelectorAll( 'button.site' ).forEach( b => b.addEventListener( 'click', () => {

		const r = ranked[ + b.dataset.i ];
		flyTo( r.p );
		pendingRead = null;
		selectPin( null );
		showTile( r.t );
		$( 'pointTable' ).innerHTML = '<tr><td>Click the ground to read a single spot.</td></tr>';
		$( 'details' ).hidden = false;
		$( 'detailsHint' ).hidden = true;
		markerGeo = { lat: r.p.centerLatDeg, lon: r.p.centerLonDeg, h: ( r.p.elevMinM + r.p.elevMaxM ) / 2 };

	} ) );

}

function bindWeights() {

	for ( const k of Object.keys( state.weights ) ) {

		const el = $( 'w_' + k );
		el.value = state.weights[ k ];
		$( 'w_' + k + '_val' ).textContent = el.value;
		el.addEventListener( 'input', () => {

			state.weights[ k ] = + el.value;
			$( 'w_' + k + '_val' ).textContent = el.value;
			rankSites();
			if ( state.mode === 'tile:siteScore' ) recolorAll();

		} );

	}

}

// ------------------------------------------------------------------ camera flights
let flight = null;

function flyTo( p ) {

	flyToWorld( bodyToWorld( latLonToBody( p.centerLatDeg, p.centerLonDeg, ( p.elevMinM + p.elevMaxM ) / 2 * state.exag ) ), p.widthKm * 1000 );

}

function flyToWorld( target, widthM ) {

	const up = target.clone().normalize();
	const side = new Vector3().crossVectors( up, new Vector3( 0, 1, 0 ) );
	if ( side.lengthSq() < 1e-6 ) side.set( 1, 0, 0 );
	side.normalize();
	const dist = widthM * 4.5;
	const end = target.clone().addScaledVector( up, dist * 0.85 ).addScaledVector( side, dist * 0.45 );
	flight = { from: camera.position.clone(), to: end, target, up, t0: performance.now(), dur: 1400 };

}

function stepFlight() {

	if ( ! flight ) return;
	const t = Math.min( ( performance.now() - flight.t0 ) / flight.dur, 1 );
	const e = t < 0.5 ? 2 * t * t : 1 - Math.pow( - 2 * t + 2, 2 ) / 2;
	camera.position.lerpVectors( flight.from, flight.to, e );
	if ( flight.keepAim ) {

		camera.quaternion.copy( flight.quat );

	} else {

		camera.up.copy( flight.up );
		camera.lookAt( flight.target );

	}
	if ( t >= 1 ) flight = null;

}

// + and - buttons: move toward or away from the ground at the middle of the view, keeping the same aim
const ZOOM_MIN_M = 2000;      // closest approach to the ground
const ZOOM_MAX_M = 4.0e6;     // farthest distance from the ground
const centerNdc = new Vector2( 0, 0 );

function zoomBy( factor ) {

	const from = flight ? flight.to.clone() : camera.position.clone();
	raycaster.setFromCamera( centerNdc, camera );
	const hit = raycaster.intersectObjects( [ tiles.group, moon ], true )[ 0 ];
	let target, dist;
	if ( hit ) {

		target = hit.point;
		dist = from.distanceTo( target );

	} else {

		// looking past the Moon's edge: move along the view toward the Moon instead
		target = new Vector3( 0, 0, 0 );
		dist = from.length() - R;

	}
	const next = Math.min( Math.max( dist * factor, ZOOM_MIN_M ), ZOOM_MAX_M );
	if ( Math.abs( next - dist ) < 1 ) {

		setStatus( factor < 1 ? 'As close as this view goes.' : 'As far out as this view goes.' );
		limitShown = true;
		return;

	}
	if ( limitShown ) {

		limitShown = false;
		setStatus( READY_TEXT );

	}
	const dir = from.clone().sub( target ).normalize();
	// with no ground hit, target is the Moon's centre and next is a height above its surface
	const to = target.clone().addScaledVector( dir, hit ? next : R + next );
	flight = { from: camera.position.clone(), to, keepAim: true, quat: camera.quaternion.clone(), t0: performance.now(), dur: 450 };

}

$( 'zoomIn' ).addEventListener( 'click', () => zoomBy( 0.5 ) );
$( 'zoomOut' ).addEventListener( 'click', () => zoomBy( 2 ) );

$( 'resetView' ).addEventListener( 'click', () => {

	flight = null;
	camera.position.copy( bodyToWorld( new Vector3( 0, 0, - ( R + START_ALT ) ) ) );
	camera.up.copy( bodyToWorld( new Vector3( 1, 0, 0 ) ).normalize() );
	camera.lookAt( 0, 0, 0 );

} );

// ------------------------------------------------------------------ place names
const NAMES = ( window.SO_NAMES || [] );
const KEY_ORDER = [ 'Shackleton', 'de Gerlache', 'Shoemaker', 'Haworth', 'Faustini', 'Cabeus', 'Nobile', 'Mons Malapert',
	'Mons Mouton', 'Amundsen', 'Sverdrup', 'Slater', 'Malapert', 'Scott', 'Idel\'son', 'Schrodinger' ];
const KEY_NAMES = new Set( KEY_ORDER );
// key places first, then by size; satellite craters (e.g. "Cabeus B") only when close
const labels = NAMES.filter( f => f.diameterKm >= 8 || KEY_NAMES.has( f.name ) )
	.sort( ( a, b ) => {

		const ka = KEY_ORDER.indexOf( a.name ), kb = KEY_ORDER.indexOf( b.name );
		if ( ka !== kb ) return ( ka < 0 ? 99 : ka ) - ( kb < 0 ? 99 : kb );
		return b.diameterKm - a.diameterKm;

	} )
	.map( f => {

		const el = document.createElement( 'div' );
		el.className = 'label';
		el.textContent = f.name;
		$( 'labels' ).appendChild( el );
		return { f, el, world: null, sat: /satellite/i.test( f.type || '' ), key: KEY_NAMES.has( f.name ) };

	} );

function updateLabels() {

	const show = $( 'showNames' ).checked;
	const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
	const v = new Vector3();
	// pins and their names first; place names give way to them
	const placed = updatePins( w, h ).map( b => [ b[ 0 ] - 6, b[ 1 ], b[ 2 ] ] );
	for ( const L of labels ) {

		if ( ! show ) {

			L.el.style.display = 'none';
			continue;

		}
		if ( ! L.world ) L.world = bodyToWorld( latLonToBody( L.f.lat, L.f.lon, 0 ) );
		const dist = camera.position.distanceTo( L.world );
		const big = L.f.diameterKm * 1000 / dist;
		const facing = L.world.clone().normalize().dot( camera.position.clone().sub( L.world ).normalize() ) > 0.05;
		v.copy( L.world ).project( camera );
		const need = L.sat ? 0.12 : L.key ? 0.01 : 0.05;
		let on = facing && v.z < 1 && Math.abs( v.x ) < 1.05 && Math.abs( v.y ) < 1.05 && big > need;
		const sx = ( v.x + 1 ) / 2 * w, sy = ( 1 - v.y ) / 2 * h;
		if ( on ) {

			const width = 7 * L.f.name.length + 10;
			on = ! placed.some( p => Math.abs( p[ 1 ] - sy ) < 15 && sx < p[ 0 ] + p[ 2 ] && p[ 0 ] < sx + width );
			if ( on ) placed.push( [ sx, sy, width ] );

		}
		L.el.style.display = on ? 'block' : 'none';
		if ( on ) L.el.style.transform = `translate(${ sx }px, ${ sy }px)`;

	}
	if ( markerGeo ) {

		v.copy( bodyToWorld( latLonToBody( markerGeo.lat, markerGeo.lon, markerGeo.h * state.exag ) ) ).project( camera );
		marker.style.display = v.z < 1 ? 'block' : 'none';
		marker.style.transform = `translate(${ ( v.x + 1 ) / 2 * w }px, ${ ( 1 - v.y ) / 2 * h }px)`;

	} else {

		marker.style.display = 'none';

	}

}

// ------------------------------------------------------------------ landings, plans and moonquakes
// sites.js is built by tools/build_sites.mjs from public sources; each entry names its own
const SITES = window.SO_SITES || [];
const KINDS = {
	landed: { title: 'Landed', one: 'Landed', color: '#9dffb0' },
	impact: { title: 'Crashed on purpose', one: 'Crashed on purpose', color: '#ff7a7a' },
	planned: { title: 'Planned landings', one: 'Planned landing', color: '#ffd166' },
	artemis: { title: 'NASA Artemis III candidate regions', one: 'NASA Artemis III candidate region', color: '#b9a4ff' },
	quake: { title: 'Moonquake', one: 'Shallow moonquake', color: '#ff6fd8' },
};
const shortName = s => s.kind === 'artemis' ? s.name.replace( /^Artemis III: /, '' ) : s.name;
const pins = SITES.filter( s => KINDS[ s.kind ] ).map( s => {

	const el = document.createElement( 'button' );
	el.type = 'button';
	el.className = 'pin';
	el.style.setProperty( '--c', KINDS[ s.kind ].color );
	el.title = `${ s.name } (${ KINDS[ s.kind ].one.toLowerCase() }${ s.approx ? ', approximate place' : '' })`;
	el.innerHTML = `<i class="mk mk-${ s.kind }"></i><span>${ escapeHtml( shortName( s ) ) }</span>`;
	$( 'pins' ).appendChild( el );
	const pin = { s, el, world: null };
	el.addEventListener( 'click', () => selectSite( pin ) );
	return pin;

} );

function locatePins() {

	if ( $( 'showSites' ).checked ) {

		for ( const p of pins ) {

			const h = radialHit( p.s.lat, p.s.lon );
			p.world = h ? h.point.clone() : bodyToWorld( latLonToBody( p.s.lat, p.s.lon, 0 ) );

		}

	}
	// place names on screen go onto the ground too (until then they sit on the reference sphere)
	for ( const L of labels ) {

		if ( L.el.style.display !== 'block' ) continue;
		const h = radialHit( L.f.lat, L.f.lon );
		if ( h ) L.world = h.point.clone();

	}

}

function updatePins( w, h ) {

	const show = $( 'showSites' ).checked;
	const v = new Vector3();
	const placed = [];
	// boxes the names must not cover: [left, middle y, width]; every dot is one
	const boxes = [];
	for ( const p of pins ) {

		if ( ! show || ! p.world ) {

			p.el.style.display = 'none';
			continue;

		}
		const facing = p.world.clone().normalize().dot( camera.position.clone().sub( p.world ).normalize() ) > 0.02;
		v.copy( p.world ).project( camera );
		if ( ! facing || v.z > 1 || Math.abs( v.x ) > 1.05 || Math.abs( v.y ) > 1.05 ) {

			p.el.style.display = 'none';
			continue;

		}
		let sx = ( v.x + 1 ) / 2 * w;
		const sy = ( 1 - v.y ) / 2 * h;
		// pins on the same spot (a planned landing inside an Artemis III region, for example) sit side by side
		while ( placed.some( q => Math.abs( q.sx - sx ) < 13 && Math.abs( q.sy - sy ) < 13 ) ) sx += 15;
		placed.push( { p, sx, sy } );
		boxes.push( [ sx - 9, sy, 18 ] );

	}
	// the name goes beside its pin, moved down or up if a pin or another name is there; hidden if no room
	for ( const { p, sx, sy } of placed ) {

		const width = 6.6 * shortName( p.s ).length + 6;
		const ly = [ 0, 15, - 15, 30, - 30 ].find( dy => ! boxes.some( b =>
			Math.abs( b[ 1 ] - ( sy + dy ) ) < 14 && sx + 10 < b[ 0 ] + b[ 2 ] && b[ 0 ] < sx + 10 + width ) );
		if ( ly !== undefined ) boxes.push( [ sx + 10, sy + ly, width ] );
		p.el.classList.toggle( 'nolabel', ly === undefined );
		p.el.style.setProperty( '--ly', ( ly || 0 ) + 'px' );
		p.el.style.display = 'block';
		p.el.style.transform = `translate(${ sx }px, ${ sy }px)`;

	}
	return boxes;

}

function selectPin( pin ) {

	pins.forEach( q => q.el.classList.toggle( 'on', q === pin ) );
	if ( ! pin ) $( 'siteCard' ).hidden = true;

}

function selectSite( pin ) {

	const { s } = pin;
	const target = pin.world || bodyToWorld( latLonToBody( s.lat, s.lon, 0 ) );
	flyToWorld( target, s.approx ? 40000 : 20000 );
	selectPin( pin );
	const place = `${ fmt( Math.abs( s.lat ), 3 ) } S, ${ fmt( ( s.lon + 360 ) % 360, 2 ) } E`;
	const when = s.date ? s.date + ( s.time ? ', ' + s.time : '' ) : '';
	$( 'siteCard' ).innerHTML = `
		<h3><i class="mk mk-${ s.kind }" style="--c:${ KINDS[ s.kind ].color }"></i> ${ escapeHtml( s.name ) }</h3>
		<p class="kind">${ KINDS[ s.kind ].one }${ when ? ', ' + escapeHtml( when ) : '' }</p>
		<p>${ escapeHtml( s.note ) }</p>
		${ s.approx ? `<table><tr><th>Place</th><td>${ place }<br><small>approximate${ s.place ? ': the center of ' + escapeHtml( s.place ) : '' }</small></td></tr></table>` : '' }
		<p class="note">Source: <a href="${ escapeHtml( s.sourceUrl ) }" target="_blank" rel="noopener">${ escapeHtml( s.source ) }</a></p>`;
	$( 'siteCard' ).hidden = false;
	$( 'detailsHint' ).hidden = true;
	// read the ground there too, again as finer tiles arrive
	markerGeo = null;
	$( 'details' ).hidden = true;
	pendingRead = { lat: s.lat, lon: s.lon, until: performance.now() + 15000 };

}

function buildSiteList() {

	$( 'siteList' ).innerHTML = Object.keys( KINDS ).map( k => {

		const items = pins.filter( p => p.s.kind === k );
		if ( ! items.length ) return '';
		return `<li class="grp"><i class="mk mk-${ k }" style="--c:${ KINDS[ k ].color }"></i> ${ KINDS[ k ].title }</li>` + items.map( p =>
			`<li><button class="site small" data-pin="${ pins.indexOf( p ) }">${ escapeHtml( shortName( p.s ) ) }
			<small>${ escapeHtml( p.s.date ) }${ p.s.approx ? ( p.s.date ? ', ' : '' ) + 'approximate place' : '' }</small></button></li>` ).join( '' );

	} ).join( '' );
	$( 'siteList' ).querySelectorAll( 'button[data-pin]' ).forEach( b => b.addEventListener( 'click', () => selectSite( pins[ + b.dataset.pin ] ) ) );

}

// ------------------------------------------------------------------ real Sun
let sunTimer = null;

function realSun() {

	const now = new Date();
	const s = subsolarPoint( now );
	const lon = ( s.lon + 360 ) % 360;
	// light height above the horizon at the pole is minus the latitude where the Sun is overhead
	$( 'lightEl' ).value = ( - s.lat ).toFixed( 1 );
	$( 'lightAz' ).value = lon.toFixed( 1 );
	setLight();
	$( 'sunNowText' ).textContent = `${ now.toISOString().slice( 0, 16 ).replace( 'T', ' ' ) } UTC: the Sun is overhead at ${ fmt( Math.abs( s.lat ), 2 ) } ${ s.lat < 0 ? 'S' : 'N' }, ${ fmt( lon, 1 ) } E, so at the pole it is ${ fmt( Math.abs( s.lat ), 1 ) } degrees ${ s.lat <= 0 ? 'above' : 'below' } the horizon. Updates every minute until you move a light slider.`;

}

function handLight() {

	if ( sunTimer ) {

		clearInterval( sunTimer );
		sunTimer = null;
		$( 'sunNow' ).classList.remove( 'on' );
		$( 'sunNowText' ).textContent = 'Light set by hand.';

	}
	setLight();

}

$( 'sunNow' ).addEventListener( 'click', () => {

	realSun();
	clearInterval( sunTimer );
	sunTimer = setInterval( realSun, 60000 );
	$( 'sunNow' ).classList.add( 'on' );

} );

// ------------------------------------------------------------------ height stretch control
function setExag() {

	state.exag = + $( 'exag' ).value;
	$( 'exagVal' ).textContent = state.exag + 'x';
	meshes.forEach( applyHeights );
	updateMoonScale();
	labels.forEach( L => L.world = null );
	locatePins();

}

// ------------------------------------------------------------------ loop
function resize() {

	const el = $( 'view' );
	const w = el.clientWidth, h = el.clientHeight;
	camera.aspect = w / h;
	camera.updateProjectionMatrix();
	renderer.setSize( w, h );

}

let frame = 0;
function animate() {

	requestAnimationFrame( animate );
	if ( flight ) stepFlight(); else controls.update();
	tiles.setResolutionFromRenderer( camera, renderer );
	camera.updateMatrixWorld();
	tiles.update();
	renderer.render( scene, camera );
	if ( ++ frame % 2 === 0 ) updateLabels();
	// pins sit on the ground of the tiles now shown, which get finer as they load
	if ( frame % 30 === 0 ) locatePins();
	if ( pendingRead && frame % 30 === 15 && ! flight ) {

		if ( performance.now() > pendingRead.until ) pendingRead = null;
		else {

			const hit = radialHit( pendingRead.lat, pendingRead.lon );
			if ( hit ) readGround( hit );

		}

	}

}

buildModeMenu();
bindWeights();
buildSiteList();
updateLegend();
setLight();
$( 'lightEl' ).addEventListener( 'input', handLight );
$( 'lightAz' ).addEventListener( 'input', handLight );
$( 'exag' ).addEventListener( 'input', setExag );
$( 'exagVal' ).textContent = $( 'exag' ).value + 'x';
$( 'showNames' ).addEventListener( 'change', updateLabels );
$( 'showSites' ).addEventListener( 'change', () => {

	locatePins();
	updateLabels();

} );
window.addEventListener( 'resize', resize );
resize();
animate();
window.__so = { tiles, camera, controls, state, pins, subsolarPoint };
