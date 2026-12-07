// Space Ocean lunar south pole water viewer.
// Loads tileset.json (3D Tiles 1.1) with 3DTilesRendererJS and three.js. Each tile carries
// summary numbers as 3D Tiles 1.1 tile metadata; this page reads them from the tileset JSON
// directly, since the renderer does not parse tile metadata yet.
// Also: a photo view (each tile's LRO camera picture), a height stretch, a "real Sun now" light
// (src/sun.js) and pins for landings, planned landings, Artemis III regions and a moonquake (sites.js).

// True shadows for any date (src/light.js), the Sun and the Earth seen from one spot (src/spot.js),
// hydrogen from Lunar Prospector (hydrogen.js), a measuring line, a search box, a link to the view,
// a grid, a scale bar, a picture saver and a guided tour (src/tour.js).

import {
	AmbientLight, Color, DataTexture, DirectionalLight, DoubleSide, BufferAttribute, Matrix3, Matrix4, Mesh,
	MeshBasicMaterial, MeshLambertMaterial, PerspectiveCamera, Raycaster, RedFormat, Scene, SphereGeometry, Triangle, UnsignedByteType,
	Vector2, Vector3, WebGLRenderer,
} from 'three';
import { Line2 } from 'three/examples/jsm/lines/Line2.js';
import { LineGeometry } from 'three/examples/jsm/lines/LineGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { GlobeControls, TilesRenderer } from '3d-tiles-renderer';
import { subsolarPoint } from './sun.js';
import { B as MAP_HALF, D2R, R, SUN_RADIUS_DEG, formatLatLon, unitFromLatLon, xyFromLatLon } from './geo.js';
import { SWEEP_HALF, profileBetween } from './heights.js';
import { LightEngine, loadHeights } from './light.js';
import { EYE_M, makeSpot, spotAt, spotYear, skylineChart, yearStrips, profileChart } from './spot.js';
import { TOUR } from './tour.js';
import { sharperPictures } from './sources.js';

const $ = id => document.getElementById( id );
const BUNDLED = location.protocol === 'file:' || new URLSearchParams( location.search ).has( 'bundled' );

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

// a file of this project as bytes: the offline copy when the page is opened from disk, a download otherwise
function getBytes( rel ) {

	if ( BUNDLED ) return loadWrapped( rel );
	return fetch( new URL( rel, location.href ) ).then( r => {

		if ( ! r.ok ) throw new Error( r.status + ' ' + rel );
		return r.arrayBuffer();

	} ).then( b => new Uint8Array( b ) );

}

const RAMPS = {
	hydro: [ '#17132e', '#4c3fa6', '#2fa9d6', '#d6fff0' ],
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
	photo: { label: 'Photo (LRO camera)', help: 'The ground as the Lunar Reconnaissance Orbiter\'s cameras saw it (LROC, NASA/GSFC/Arizona State University). South of 84 S: the Narrow Angle Camera, an average of 18,323 pictures, sharp to about 9 m (about 4.6 m south of 88.5 S). Farther north: the Wide Angle Camera mosaic, 100 m, one low Sun angle with long shadows. The floors of permanently shadowed craters come from the Narrow Angle Camera\'s long-exposure pictures, 10 m: they are lit only by light reflected from nearby sunlit slopes and are brightened here, each crater on its own, so their gray cannot be compared with sunlit ground or with another crater. The light sliders do not change this view. Click the ground for links to the sharpest pictures of that spot.' },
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
	hydrogen: { label: 'Hydrogen (Lunar Prospector)', ramp: 'hydro', lo: '0 ppm', hi: '180 ppm',
		help: 'Hydrogen in the top metre or so of soil, in parts per million by weight, measured from orbit by Lunar Prospector\'s neutron spectrometer (Feldman et al. 2001). Hydrogen is a sign of water, though not proof of it. Each reading blends ground tens of kilometres across, so this shows regions, not single craters.' },
};

// Hydrogen grid from hydrogen.js (tools/build_hydrogen.mjs): 0.5 degree bins from the pole to 75 S
const HYD = window.SO_HYDROGEN || null;

function hydrogenAt( lat, lon ) {

	if ( ! HYD ) return null;
	const fr = Math.min( Math.max( ( lat - HYD.latStart ) / HYD.step - 0.5, 0 ), HYD.rows - 1 );
	const fc = ( ( ( lon - HYD.lonStart ) / HYD.step - 0.5 ) % HYD.cols + HYD.cols ) % HYD.cols;
	const r0 = Math.min( Math.floor( fr ), HYD.rows - 2 ), c0 = Math.floor( fc ), c1 = ( c0 + 1 ) % HYD.cols;
	const u = fc - c0, v = fr - r0, p = HYD.ppm;
	const top = p[ r0 * HYD.cols + c0 ] * ( 1 - u ) + p[ r0 * HYD.cols + c1 ] * u;
	const bot = p[ ( r0 + 1 ) * HYD.cols + c0 ] * ( 1 - u ) + p[ ( r0 + 1 ) * HYD.cols + c1 ] * u;
	return top * ( 1 - v ) + bot * v;

}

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
const ambient = new AmbientLight( 0xffffff, 0.55 );
scene.add( ambient );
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

// ------------------------------------------------------------------ the light
// mode: 'hand' (the sliders), 'live' (the real Sun at this minute) or 'time' (the real Sun at a chosen time)
// el: height of the light above the level ground at the pole; az: the longitude it comes from (degrees)
const sun = { mode: 'hand', el: 35, az: 200, time: Date.now(), anchor: Date.now(), playing: false, speed: 86400, shadows: false, sub: null, lastTick: 0, uiAt: 0 };

function setLight() {

	const el = sun.el * D2R, az = sun.az * D2R;
	const up = new Vector3( 0, 0, - 1 );
	const dir = new Vector3( Math.cos( az ), Math.sin( az ), 0 ).multiplyScalar( Math.cos( el ) ).addScaledVector( up, Math.sin( el ) );
	tiles.group.updateMatrixWorld();
	light.position.copy( dir.applyQuaternion( tiles.group.quaternion ).multiplyScalar( 1e7 ) );
	setTone();

}

// Under true shadows a low light is brightened the way a camera exposure would, so ground the Sun
// only grazes stays readable: gain and curve fade back to plain shading as the light gets high.
function setTone() {

	const t = Math.min( Math.max( ( sun.el - 3 ) / 17, 0 ), 1 );
	const gain = state.mode === 'point:terrain' ? 3 : 2.4;
	SO.uTone.value.set( gain * ( 1 - t ) + t, 0.75 + 0.25 * t );

}

// ------------------------------------------------------------------ shadows and the grid, in the ground's own shader
// One set of values shared by every ground material. uLit is the picture of which ground the light
// reaches (src/light.js), laid flat over the pole: uAxisC points toward the light, uAxisA across it.
const WHITE = new DataTexture( new Uint8Array( [ 255 ] ), 1, 1, RedFormat, UnsignedByteType );
WHITE.needsUpdate = true;
const SO = {
	uLit: { value: WHITE }, uLitOn: { value: 0 }, uAxisA: { value: new Vector3( 0, 1, 0 ) }, uAxisC: { value: new Vector3( 1, 0, 0 ) },
	uHalf: { value: SWEEP_HALF }, uExag: { value: 1 }, uGrid: { value: 0 }, uTone: { value: new Vector2( 1, 1 ) },
	uBodyFromWorld: { value: new Matrix3() }, uLitTexel: { value: 1 },
};

const SO_PARS = `
varying vec3 vSoBody;
uniform sampler2D uLit;
uniform float uLitOn, uHalf, uExag, uGrid, uLitTexel;
uniform vec3 uAxisA, uAxisC;
uniform vec2 uTone;
`;

// the true (unstretched) place of this bit of ground, looked up in the picture of lit ground
const SO_SHADOW = `
if ( uLitOn > 0.5 ) {
	float soR = length( vSoBody );
	vec3 soX = vSoBody * ( ( ${ R }.0 + ( soR - ${ R }.0 ) / uExag ) / soR );
	vec2 soUv = vec2( dot( soX, uAxisC ), dot( soX, uAxisA ) ) / ( 2.0 * uHalf ) + 0.5;
	// each row of the sweep is worked out on its own, so blend neighbouring rows a little
	vec2 soDv = vec2( 0.0, 0.75 * uLitTexel );
	float soLit = 0.5 * ( texture2D( uLit, soUv + soDv ).r + texture2D( uLit, soUv - soDv ).r );
	float soNl = 1.0;
	#if NUM_DIR_LIGHTS > 0
		soNl = max( dot( normal, directionalLights[ 0 ].direction ), 0.002 );
	#endif
	reflectedLight.directDiffuse *= soLit * uTone.x * pow( soNl, uTone.y - 1.0 );
}
`;

// latitude lines every degree (every tenth of a degree close up) and longitude lines every 15 degrees
const SO_GRID = `
if ( uGrid > 0.5 ) {
	float soColat = degrees( atan( length( vSoBody.xy ), - vSoBody.z ) );
	float soFa = max( fwidth( soColat ), 1e-7 );
	float soLat = ( 1.0 - min( abs( fract( soColat - 0.5 ) - 0.5 ) / ( 1.2 * soFa ), 1.0 ) ) * ( 1.0 - smoothstep( 0.1, 0.3, soFa ) );
	float soFine = ( 1.0 - min( abs( fract( soColat * 10.0 - 0.5 ) - 0.5 ) / ( 12.0 * soFa ), 1.0 ) ) * ( 1.0 - smoothstep( 0.004, 0.012, soFa ) ) * 0.55;
	float soLon = degrees( atan( vSoBody.y, vSoBody.x ) ) / 15.0;
	float soFo = max( min( fwidth( soLon ), fwidth( degrees( atan( - vSoBody.y, - vSoBody.x ) ) / 15.0 ) ), 1e-7 );
	float soMer = ( 1.0 - min( abs( fract( soLon - 0.5 ) - 0.5 ) / ( 1.2 * soFo ), 1.0 ) ) * ( 1.0 - smoothstep( 0.1, 0.3, soFo ) ) * smoothstep( 0.05, 0.25, soColat );
	outgoingLight = mix( outgoingLight, vec3( 0.62, 0.93, 1.0 ), 0.5 * max( max( soLat, soFine ), soMer ) );
}
`;

function patchMaterial( mat, lit ) {

	mat.onBeforeCompile = shader => {

		Object.assign( shader.uniforms, SO );
		shader.vertexShader = shader.vertexShader
			.replace( '#include <common>', '#include <common>\nvarying vec3 vSoBody;\nuniform mat3 uBodyFromWorld;' )
			.replace( '#include <project_vertex>', '#include <project_vertex>\nvSoBody = uBodyFromWorld * ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;' );
		let f = shader.fragmentShader
			.replace( '#include <common>', '#include <common>\n' + SO_PARS )
			.replace( '#include <opaque_fragment>', SO_GRID + '\n#include <opaque_fragment>' );
		if ( lit ) f = f.replace( '#include <lights_fragment_end>', '#include <lights_fragment_end>\n' + SO_SHADOW );
		shader.fragmentShader = f;

	};
	mat.customProgramCacheKey = () => lit ? 'so-lit' : 'so-photo';
	return mat;

}

// ------------------------------------------------------------------ tile meshes and colours
const material = patchMaterial( new MeshLambertMaterial( { vertexColors: true, side: DoubleSide } ), true );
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
	const hyd = key === 'hydrogen' ? hydrogenOf( mesh ) : null;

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
				case 'hydrogen': rgb = hyd ? ramp( 'hydro', hyd[ i ] / 180 ) : GRAY; break;
				default: rgb = GRAY;

			}
			c[ 3 * i ] = rgb[ 0 ]; c[ 3 * i + 1 ] = rgb[ 1 ]; c[ 3 * i + 2 ] = rgb[ 2 ];

		}

	}
	col.needsUpdate = true;

}

// hydrogen at each point of a mesh, looked up once from the Lunar Prospector grid
function hydrogenOf( mesh ) {

	const H = mesh.userData.heights;
	if ( ! HYD || ! H ) return null;
	if ( ! mesh.userData.hyd ) {

		const { p0, toBody } = H, n = p0.length / 3, out = new Float32Array( n ), v = new Vector3();
		for ( let i = 0; i < n; i ++ ) {

			v.set( p0[ 3 * i ], p0[ 3 * i + 1 ], p0[ 3 * i + 2 ] ).applyMatrix4( toBody );
			out[ i ] = hydrogenAt( Math.asin( v.z / v.length() ) / D2R, Math.atan2( v.y, v.x ) / D2R );

		}
		mesh.userData.hyd = out;

	}
	return mesh.userData.hyd;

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
	const toBody = m.clone();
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
	o.userData.heights = { p0, n0, c, k: 1, toBody };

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
		if ( map ) {

			// sharper pictures on ground seen at a slant (read when the texture is first sent to the GPU)
			map.anisotropy = Math.min( 8, renderer.capabilities.getMaxAnisotropy() );
			o.userData.photo = patchMaterial( new MeshBasicMaterial( { map, side: DoubleSide } ), false );

		}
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
let heightsPreloaded = false;
tiles.addEventListener( 'tiles-load-end', () => {

	if ( ! loadErrors ) setStatus( READY_TEXT );
	// once the first view is up, fetch the height grid (2.9 MB) so shadows and the spot report are ready when asked for
	if ( ! heightsPreloaded && ! ( navigator.connection && navigator.connection.saveData ) ) {

		heightsPreloaded = true;
		ensureHeights().catch( () => {} );

	}

} );

tiles.addEventListener( 'load-root-tileset', () => {

	const ts = tiles.rootTileset;
	state.schema = ts.schema;
	state.statistics = ts.statistics?.classes?.tile?.properties || null;
	// the tiles about 19 km wide (level 5) are the ones the Find sites box ranks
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
	sel.addEventListener( 'change', () => setMode( sel.value ) );

}

function modeExists( m ) {

	const [ kind, key ] = String( m ).split( ':' );
	return kind === 'point' ? key in POINT_MODES : kind === 'tile' ? key in TILE_MODES : false;

}

function setMode( m ) {

	if ( ! modeExists( m ) ) return;
	state.mode = m;
	$( 'mode' ).value = m;
	recolorAll();
	applyShadowState();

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
	state.legend = { stops, lo, hi, shown: ! $( 'legend' ).hidden };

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
let markerScr = null;      // where the marker is on screen, for the picture saver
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
	if ( measure.on ) {

		measureClick( h );
		return;

	}
	pendingRead = null;
	selectPin( null );
	readGround( h );

}

// latitude, longitude and true height of a point hit on the ground
function hitGeo( h ) {

	tiles.group.updateMatrixWorld();
	const body = h.point.clone().applyMatrix4( tiles.group.matrixWorld.clone().invert() );
	const r = body.length();
	return { lat: Math.asin( body.z / r ) / D2R, lon: Math.atan2( body.y, body.x ) / D2R, elev: ( r - R ) / state.exag };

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

	const { lat, lon, elev } = hitGeo( h );
	const iceCode = B[ 4 * near + 1 ];
	const point = {
		lat, lon, elev,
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

const SHARPER_TIP = 'The full-resolution pictures of this spot, where NASA and the camera teams keep them. ' +
	'QuickMap shows them online. The files are large (hundreds of MB to several GB) and open in map software such as QGIS.';

function showPoint( p, tile ) {

	const rows = [
		[ 'Place', `${ fmt( Math.abs( p.lat ), 3 ) } S, ${ fmt( ( p.lon + 360 ) % 360, 2 ) } E` ],
		[ 'Height', `${ fmt( p.elev / 1000, 2 ) } km above the 1737.4 km reference sphere` ],
		[ 'Permanent shadow', p.psr > 0.5 ? 'Yes, this ground never sees the Sun' : 'No, it gets some sunlight', 'From the LOLA permanent shadow map (Mazarico et al. 2011).' ],
		[ 'Sunlight', `${ fmt( p.sun, 0 ) }% of the time`, 'Average over an 18.6-year cycle, LOLA.' ],
		[ 'Earth in view', `${ fmt( p.earth, 0 ) }% of the time`, 'For direct radio contact with Earth, LOLA.' ],
		[ 'Hottest of the year', `${ fmt( p.tmax, 0 ) } K (${ fmt( p.tmax - 273.15, 0 ) } C)`, 'Diviner yearly maximum surface temperature. Under 110 K, water ice can last at the surface.' ],
		[ 'Water ice', iceText( p.iceCode ), 'Diviner model: the depth where buried ice would lose less than 1 kg per square metre per billion years. It says where ice CAN last, not that it is there.' ],
		[ 'Slope', `${ fmt( p.slope, 1 ) } deg`, 'From LOLA 80 m elevation, averaged over the map cell: about 600 m, finer close to the pole.' ],
	];
	const hy = hydrogenAt( p.lat, p.lon );
	if ( hy != null ) rows.splice( 7, 0, [ 'Hydrogen', hy < 0.5 ? 'About 0 ppm' : `${ fmt( hy, 0 ) } ppm by weight`,
		`Hydrogen in the top metre or so of soil, from Lunar Prospector's neutron spectrometer (Feldman et al. 2001). Each reading blends ground tens of kilometres across. If all of it were in water, this would be about ${ fmt( Math.max( hy, 0 ) * 9 / 10000, 2 ) }% water by weight (water weighs 9 times its hydrogen).` ] );
	const a = ( text, url ) => `<a href="${ escapeHtml( url ) }" target="_blank" rel="noopener">${ escapeHtml( text ) }</a>`;
	const links = sharperPictures( p.lat, p.lon, p.psr, window.SO_SHADOWCAM ).map( l =>
		`<li>${ a( l.text, l.url ) }${ l.alt ? ` (${ a( l.alt.text, l.alt.url ) })` : '' }<br><small>${ escapeHtml( l.note ) }</small></li>` ).join( '' );
	$( 'pointTable' ).innerHTML = rows.map( ( [ k, v, t ] ) =>
		`<tr><th${ t ? ` title="${ escapeHtml( t ) }" class="tip"` : '' }>${ k }</th><td>${ escapeHtml( v ) }</td></tr>` ).join( '' ) +
		`<tr id="sharper"><td colspan="2"><span title="${ escapeHtml( SHARPER_TIP ) }" class="tip">Sharper pictures</span><ul class="links">${ links }</ul></td></tr>`;
	showTile( tile );
	$( 'details' ).hidden = false;
	$( 'detailsHint' ).hidden = true;
	showSpot( p.lat, p.lon );

}

// ------------------------------------------------------------------ the Sun and the Earth from the selected spot
let grid = null;           // the height grid, once loaded (src/light.js)
let gridAsked = null;
let spotWant = null;       // { lat, lon } of the spot the panel is about
let spotView = null;       // { key, spot, year } now drawn

function ensureHeights() {

	if ( ! gridAsked ) {

		gridAsked = loadHeights( getBytes ).then( g => {

			grid = g;
			engine.start( g );
			heightsReady();
			return g;

		} );
		gridAsked.catch( () => {

			gridAsked = null;
			heightsFailed();

		} );

	}
	return gridAsked;

}

function heightsReady() {

	gridLabels.forEach( G => G.world = null );
	iceDots.forEach( d => d.world = null );
	requestShadows( false );
	if ( spotWant && ! $( 'spotBox' ).hidden ) showSpot( spotWant.lat, spotWant.lon );
	if ( measure.on ) drawMeasure();

}

function heightsFailed() {

	const why = BUNDLED
		? 'The height file is not in this offline copy. Run "python -I tools/make_offline.py" in the folder once, then open index.html again.'
		: 'The height file (heights.png) did not load. Check the connection and try again.';
	if ( sun.shadows ) {

		setShadows( false );
		$( 'shadowText' ).textContent = 'True shadows are off: ' + why;

	}
	if ( spotWant ) $( 'spotWait' ).textContent = 'The skyline here cannot be worked out: ' + why;

}

const MON = [ 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec' ];
const dayText = d => `${ d.getUTCDate() } ${ MON[ d.getUTCMonth() ] } ${ d.getUTCFullYear() }`;
const COMPASS16 = [ 'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW' ];
const compass = az => COMPASS16[ Math.round( az / 22.5 ) % 16 ];
const DAY = 86400000;

// the time the Sun controls stand at: the chosen time, or this minute
const sunClock = () => sun.mode === 'time' ? sun.time : Date.now();

function hideSpot() {

	spotWant = null;
	$( 'spotBox' ).hidden = true;

}

function showSpot( lat, lon ) {

	spotWant = { lat, lon };
	$( 'spotBox' ).hidden = false;
	if ( ! grid ) {

		$( 'spotBody' ).hidden = true;
		$( 'spotWait' ).hidden = false;
		$( 'spotWait' ).textContent = 'Loading the height grid (2.9 MB) to work out the skyline here...';
		ensureHeights().catch( () => {} );
		return;

	}
	$( 'spotWait' ).hidden = true;
	$( 'spotBody' ).hidden = false;
	const start = Math.floor( sunClock() / DAY ) * DAY;
	const key = lat.toFixed( 4 ) + ',' + lon.toFixed( 4 );
	const t0 = spotView && spotView.key === key ? spotView.year.start.getTime() : NaN;
	if ( ! ( sunClock() >= t0 && sunClock() <= t0 + 365.25 * DAY ) ) {

		const spot = makeSpot( grid, lat, lon );
		spotView = { key, spot, year: spotYear( spot, new Date( start ) ) };
		drawSpotYear();

	}
	drawSpotNow();

}

function drawSpotNow() {

	if ( ! spotView ) return;
	const when = new Date( sunClock() );
	const now = spotAt( spotView.spot, when );
	const high = el => el >= 0 ? `${ fmt( el, 1 ) } deg above the level horizon` : `${ fmt( - el, 1 ) } deg below the level horizon`;
	const sunSeen = now.sunShare >= 0.999 ? 'In full view.' : now.sunShare > 0 ? `Partly hidden: ${ fmt( now.sunShare * 100, 0 ) }% of its disc shows.` : 'Hidden by the ground.';
	const label = sun.mode === 'time' ? when.toISOString().slice( 0, 16 ).replace( 'T', ' ' ) + ' UTC' : 'this minute';
	$( 'spotNow' ).innerHTML = `
		<tr><th>Sun at ${ label }</th><td>${ high( now.sunEl ) }, to the ${ compass( now.sunAz ) }. ${ sunSeen }</td></tr>
		<tr><th>Earth at ${ label }</th><td>${ high( now.earthEl ) }, to the ${ compass( now.earthAz ) }. ${ now.earthUp ? 'In view.' : 'Hidden by the ground.' }</td></tr>`;
	$( 'spotSky' ).innerHTML = skylineChart( spotView.spot, spotView.year, now );

}

function drawSpotYear() {

	const y = spotView.year;
	const pct = v => fmt( v * 100, 0 ) + '%';
	const night = y.neverLit ? 'All of it: the Sun never reaches this spot in these 12 months'
		: y.neverDark ? 'None: some sunlight the whole time'
			: `${ fmt( y.longestDarkDays, 1 ) } days, from ${ dayText( y.longestDarkFrom ) }`;
	$( 'spotYear' ).innerHTML = `
		<tr><th class="tip" title="Share of the 12 months with any part of the Sun above the skyline. In brackets: the average share of the Sun's disc in view, which is what solar panels get.">Sun in view</th><td>${ pct( y.sunShare ) } of the time (${ pct( y.sunDiscShare ) } of its disc on average)</td></tr>
		<tr><th class="tip" title="The longest unbroken time with the Sun fully hidden. A lander has to live through this on stored power and heat.">Longest night</th><td>${ night }</td></tr>
		<tr><th class="tip" title="The longest unbroken time with at least part of the Sun in view.">Longest sunlit spell</th><td>${ y.neverLit ? 'None' : fmt( y.longestLitDays, 1 ) + ' days' }</td></tr>
		<tr><th class="tip" title="Share of the 12 months with any part of the Earth above the skyline, for direct radio contact.">Earth in view</th><td>${ pct( y.earthShare ) } of the time</td></tr>`;
	$( 'spotStrips' ).innerHTML = yearStrips( y );
	$( 'spotNote' ).textContent = `Worked out on this page for the 12 months from ${ dayText( y.start ) }, hour by hour, from LOLA heights averaged to 297 m, with the eye ${ EYE_M } m above the ground. Hills beyond the edge of the map are not counted, so spots near the edge read a little too sunny. The Sunlight and Earth in view rows at the top of this panel are LOLA's long-run averages (18.6 years); the numbers here are for one year, so they differ a little.`;

}

// keep the "now" dots and rows in step with the clock
function tickSpot() {

	if ( ! spotView || ! spotWant || $( 'spotBox' ).hidden || ! grid ) return;
	const t = sunClock(), t0 = spotView.year.start.getTime();
	if ( t < t0 || t > t0 + 365.25 * DAY ) showSpot( spotWant.lat, spotWant.lon ); else drawSpotNow();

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
		hideSpot();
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

// back to the opening view, straight above the pole
function flyTop() {

	flight = { from: camera.position.clone(), to: bodyToWorld( new Vector3( 0, 0, - ( R + START_ALT ) ) ), target: new Vector3( 0, 0, 0 ),
		up: bodyToWorld( new Vector3( 1, 0, 0 ) ).normalize(), t0: performance.now(), dur: 1200 };

}

$( 'resetView' ).addEventListener( 'click', flyTop );

// fly to a place so that about viewM metres of ground fill the view
function flyToView( lat, lon, viewM ) {

	const hit = radialHit( lat, lon );
	const target = hit ? hit.point.clone() : bodyToWorld( latLonToBody( lat, lon, ( grid ? grid.atLatLon( lat, lon ) : 0 ) * state.exag ) );
	flyToWorld( target, viewM / 4.2 );

}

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
			L.on = false;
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
		L.on = on; L.sx = sx; L.sy = sy;
		if ( on ) L.el.style.transform = `translate(${ sx }px, ${ sy }px)`;

	}
	updateGridLabels( w, h );
	updateIce( w, h );
	// the two ends of the measuring line
	mEls.forEach( ( el, i ) => {

		const p = measure.on && measure.pts[ i ];
		if ( ! p ) {

			el.style.display = 'none';
			return;

		}
		v.copy( bodyToWorld( latLonToBody( p.lat, p.lon, ptHeight( p ) * state.exag ) ) ).project( camera );
		el.style.display = v.z < 1 ? 'block' : 'none';
		p.sx = ( v.x + 1 ) / 2 * w; p.sy = ( 1 - v.y ) / 2 * h;
		el.style.transform = `translate(${ p.sx }px, ${ p.sy }px)`;

	} );
	if ( markerGeo ) {

		v.copy( bodyToWorld( latLonToBody( markerGeo.lat, markerGeo.lon, markerGeo.h * state.exag ) ) ).project( camera );
		marker.style.display = v.z < 1 ? 'block' : 'none';
		marker.style.transform = `translate(${ ( v.x + 1 ) / 2 * w }px, ${ ( 1 - v.y ) / 2 * h }px)`;
		markerScr = v.z < 1 ? [ ( v.x + 1 ) / 2 * w, ( 1 - v.y ) / 2 * h ] : null;

	} else {

		marker.style.display = 'none';
		markerScr = null;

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

		p.scr = null;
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
		p.scr = { sx, sy, ly };
		p.el.style.setProperty( '--ly', ( ly || 0 ) + 'px' );
		p.el.style.display = 'block';
		p.el.style.transform = `translate(${ sx }px, ${ sy }px)`;

	}
	return boxes;

}

function selectPin( pin ) {

	pins.forEach( q => q.el.classList.toggle( 'on', q === pin ) );
	iceDots.forEach( q => q.el.classList.remove( 'on' ) );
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

// ------------------------------------------------------------------ ice seen at the surface from orbit
// ice-seen.js is built by tools/build_ice_seen.mjs from Lemelin et al. (2021): the permanently shadowed
// regions that hold at least one surface ice detection by the Moon Mineralogy Mapper (Li et al. 2018).
// A ring marks the middle of a region, not the icy spots; bigger rings hold more detections.
const ICE_SEEN = ( window.SO_ICE_SEEN || [] ).slice().sort( ( a, b ) => b.n - a.n );
const iceDots = ICE_SEEN.map( r => {

	const el = document.createElement( 'button' );
	el.type = 'button';
	el.className = 'ice';
	const size = Math.round( 9 + 3 * Math.sqrt( r.n ) );
	el.style.width = el.style.height = size + 'px';
	el.style.margin = `${ - size / 2 }px 0 0 ${ - size / 2 }px`;
	el.title = `${ r.name || 'Shadowed region' }: water ice seen at ${ r.n } spot${ r.n === 1 ? '' : 's' }`;
	$( 'pins' ).appendChild( el );
	const d = { r, el, size, world: null, on: false, sx: 0, sy: 0 };
	el.addEventListener( 'click', () => selectIce( d ) );
	return d;

} );

function updateIce( w, h ) {

	const show = $( 'showIce' ).checked, v = new Vector3();
	for ( const d of iceDots ) {

		d.on = false;
		if ( show ) {

			if ( ! d.world ) d.world = bodyToWorld( latLonToBody( d.r.lat, d.r.lon, ( grid ? grid.atLatLon( d.r.lat, d.r.lon ) : 0 ) * state.exag ) );
			v.copy( d.world ).project( camera );
			d.on = v.z < 1 && Math.abs( v.x ) < 1.05 && Math.abs( v.y ) < 1.05
				&& d.world.clone().normalize().dot( camera.position.clone().sub( d.world ).normalize() ) > 0.02;
			d.sx = ( v.x + 1 ) / 2 * w; d.sy = ( 1 - v.y ) / 2 * h;

		}
		d.el.style.display = d.on ? 'block' : 'none';
		if ( d.on ) d.el.style.transform = `translate(${ d.sx }px, ${ d.sy }px)`;

	}

}

function selectIce( d ) {

	const r = d.r;
	selectPin( null );
	d.el.classList.add( 'on' );
	flyToView( r.lat, r.lon, Math.max( Math.sqrt( r.km2 ) * 4000, 20000 ) );
	$( 'siteCard' ).innerHTML = `
		<h3><i class="mk mk-ice"></i> ${ escapeHtml( r.name || 'Unnamed shadowed region' ) }</h3>
		<p class="kind">Permanently shadowed region with water ice seen at the surface</p>
		<p>The Moon Mineralogy Mapper on the Chandrayaan-1 orbiter saw the signature of water ice at ${ r.n } spot${ r.n === 1 ? '' : 's' } in this region (Li et al. 2018). The region covers about ${ r.km2 < 10 ? fmt( r.km2, 2 ) : fmt( r.km2, 0 ) } square km. The ice is at the very surface, in the top few millimetres.</p>
		<table><tr><th>Middle of the region</th><td>${ formatLatLon( r.lat, r.lon ) }${ r.name ? '<br><small>name as given in the source table</small>' : '' }</td></tr></table>
		<p class="note">The ring marks the middle of the shadowed region, not the icy spots themselves. In a large region they can be kilometres from the ring.${ r.pos === 'outline' ? ' For this region the source table’s center does not match its own outline, so the middle of the outline is used.' : '' }</p>
		<p class="note">Source: <a href="https://doi.org/10.5281/zenodo.4646092" target="_blank" rel="noopener">Lemelin et al. 2021, database of water ice-bearing permanently shaded regions</a> (CC BY 4.0); detections by Li et al. 2018.</p>`;
	$( 'siteCard' ).hidden = false;
	$( 'detailsHint' ).hidden = true;
	markerGeo = null;
	$( 'details' ).hidden = true;
	pendingRead = { lat: r.lat, lon: r.lon, until: performance.now() + 15000 };

}

$( 'showIce' ).addEventListener( 'change', updateLabels );

// ------------------------------------------------------------------ Sun, clock and true shadows
let shadowInfo = null;        // the answer now on screen (src/light.js), or null
let shadowsTouched = false;   // the person has set the True shadows box themself
let lastShadowKey = '';

const engine = new LightEngine( info => {

	SO.uLit.value = info.texture;
	SO.uLitTexel.value = 1 / info.n;
	const lam = info.lon * D2R;
	SO.uAxisC.value.set( Math.cos( lam ), Math.sin( lam ), 0 );
	SO.uAxisA.value.set( - Math.sin( lam ), Math.cos( lam ), 0 );
	shadowInfo = info;
	applyShadowState();

} );

function applyShadowState() {

	const on = sun.shadows && !! shadowInfo;
	SO.uLitOn.value = on ? 1 : 0;
	// shadows read best against dark unlit ground; the colored layers keep more fill light so their colors still show
	ambient.intensity = on ? ( state.mode === 'point:terrain' ? 0.14 : 0.36 ) : 0.55;
	setTone();
	const t = $( 'shadowText' );
	if ( ! sun.shadows ) t.textContent = '';
	else if ( ! grid ) t.textContent = 'Loading the height grid for shadows (2.9 MB)...';
	else if ( shadowInfo ) t.textContent = `True shadows on a ${ Math.round( 2 * SWEEP_HALF / shadowInfo.n ) } m grid.` +
		( state.mode === 'point:photo' ? ' The photo view keeps the shadows in its own pictures; pick another color to see these.' : '' );

}

function requestShadows( moving = true ) {

	applyShadowState();
	if ( ! sun.shadows ) {

		lastShadowKey = '';
		return;

	}
	if ( ! grid ) {

		ensureHeights().catch( () => {} );
		return;

	}
	const key = sun.az.toFixed( 2 ) + ',' + sun.el.toFixed( 3 );
	if ( key === lastShadowKey ) return;
	lastShadowKey = key;
	engine.request( sun.az, sun.el, SUN_RADIUS_DEG, moving );

}

function setShadows( on ) {

	sun.shadows = on;
	$( 'shadowsOn' ).checked = on;
	if ( ! on ) shadowInfo = null;
	requestShadows( false );

}

// the real Sun is low and its shadows are the point, so the first press of a Sun control turns them on
function autoShadows() {

	if ( ! shadowsTouched && ! sun.shadows ) setShadows( true );

}

function showLightSliders() {

	$( 'lightEl' ).value = sun.el.toFixed( 1 );
	$( 'lightAz' ).value = sun.az.toFixed( 1 );
	$( 'lightElVal' ).textContent = sun.el.toFixed( 1 ) + ' deg';
	$( 'lightAzVal' ).textContent = sun.az.toFixed( 1 ) + ' deg';

}

function applyLight( moving = true ) {

	setLight();
	showLightSliders();
	requestShadows( moving );

}

function setSunTime( ms, live, moving = true ) {

	sun.time = ms;
	sun.mode = live ? 'live' : 'time';
	const s = subsolarPoint( new Date( ms ) );
	sun.sub = s;
	// light height above the horizon at the pole is minus the latitude where the Sun is overhead
	sun.el = - s.lat;
	sun.az = ( s.lon + 360 ) % 360;
	applyLight( moving );

}

function updateSunUi() {

	$( 'sunNow' ).classList.toggle( 'on', sun.mode === 'live' );
	$( 'sunPlay' ).textContent = sun.playing ? 'Pause' : 'Play';
	$( 'sunPlay' ).classList.toggle( 'on', sun.playing );
	if ( sun.mode === 'hand' ) {

		$( 'sunNowText' ).textContent = 'Light set by hand. Press Real Sun now, or Play, for the real Sun.';
		return;

	}
	const d = new Date( sun.time ), s = sun.sub;
	if ( document.activeElement !== $( 'sunTime' ) ) $( 'sunTime' ).value = d.toISOString().slice( 0, 16 );
	const off = ( sun.time - sun.anchor ) / DAY;
	if ( document.activeElement !== $( 'sunScrub' ) ) $( 'sunScrub' ).value = off;
	$( 'sunScrubVal' ).textContent = ( off >= 0 ? '+' : '−' ) + Math.abs( off ).toFixed( 1 ) + ' d';
	$( 'sunNowText' ).textContent = `${ d.toISOString().slice( 0, 16 ).replace( 'T', ' ' ) } UTC: the Sun is overhead at ${ fmt( Math.abs( s.lat ), 2 ) } ${ s.lat < 0 ? 'S' : 'N' }, ${ fmt( sun.az, 1 ) } E, so at the pole it is ${ fmt( Math.abs( s.lat ), 1 ) } degrees ${ s.lat <= 0 ? 'above' : 'below' } the horizon.` +
		( sun.mode === 'live' ? ' Follows the clock until you change the time or move a light slider.' : '' );

}

function stopPlay() {

	sun.playing = false;

}

function goLive() {

	stopPlay();
	sun.anchor = Date.now();
	setSunTime( sun.anchor, true, false );
	updateSunUi();
	tickSpot();

}

function setPlaying( on ) {

	if ( on && sun.mode !== 'time' ) {

		sun.anchor = sun.mode === 'live' ? sun.time : Date.now();
		setSunTime( sun.anchor, false );

	}
	sun.playing = on;
	sun.lastTick = performance.now();
	updateSunUi();

}

// run the clock; called every frame
function tickSun( now ) {

	if ( ! sun.playing ) return;
	const dt = Math.min( now - sun.lastTick, 250 );
	sun.lastTick = now;
	const t = sun.time + dt * sun.speed;
	if ( t - sun.anchor > 15 * DAY ) sun.anchor = t - 15 * DAY;
	setSunTime( t, false, true );
	if ( now - sun.uiAt > 200 ) {

		sun.uiAt = now;
		updateSunUi();
		tickSpot();

	}

}

function handLight() {

	stopPlay();
	sun.mode = 'hand';
	sun.el = + $( 'lightEl' ).value;
	sun.az = + $( 'lightAz' ).value;
	applyLight( true );
	updateSunUi();
	tickSpot();

}

$( 'sunNow' ).addEventListener( 'click', () => {

	autoShadows();
	goLive();

} );
setInterval( () => {

	if ( sun.mode === 'live' ) goLive();

}, 60000 );
$( 'sunPlay' ).addEventListener( 'click', () => {

	if ( ! sun.playing ) autoShadows();
	setPlaying( ! sun.playing );

} );
$( 'sunSpeed' ).addEventListener( 'change', () => {

	sun.speed = + $( 'sunSpeed' ).value;

} );
$( 'sunTime' ).addEventListener( 'change', () => {

	const t = $( 'sunTime' ).valueAsNumber;
	if ( ! Number.isFinite( t ) ) return;
	stopPlay();
	autoShadows();
	sun.anchor = t;
	setSunTime( t, false, false );
	updateSunUi();
	tickSpot();

} );
$( 'sunScrub' ).addEventListener( 'input', () => {

	stopPlay();
	autoShadows();
	if ( sun.mode === 'hand' ) sun.anchor = Date.now();
	setSunTime( sun.anchor + $( 'sunScrub' ).value * DAY, false, true );
	updateSunUi();
	tickSpot();

} );
$( 'shadowsOn' ).addEventListener( 'change', () => {

	shadowsTouched = true;
	setShadows( $( 'shadowsOn' ).checked );

} );

// ------------------------------------------------------------------ height stretch control
function setExag() {

	state.exag = + $( 'exag' ).value;
	$( 'exagVal' ).textContent = state.exag + 'x';
	SO.uExag.value = state.exag;
	meshes.forEach( applyHeights );
	updateMoonScale();
	labels.forEach( L => L.world = null );
	gridLabels.forEach( G => G.world = null );
	iceDots.forEach( d => d.world = null );
	locatePins();
	if ( measure.on ) drawMeasure();

}

// ------------------------------------------------------------------ find a place
function onMap( lat, lon ) {

	if ( ! ( lat < 0 ) ) return false;
	const [ x, y ] = xyFromLatLon( lat, lon );
	return Math.abs( x ) <= MAP_HALF && Math.abs( y ) <= MAP_HALF;

}

// "89.5 S, 130 E", "-89.5, 130" or "89.5 130"; a latitude with no letter is taken as south, since the whole map is
function parseLatLon( q ) {

	const m = q.match( /^\s*(-?\d+(?:\.\d+)?)\s*°?\s*([SsNn])?\s*[,\s]\s*(-?\d+(?:\.\d+)?)\s*°?\s*([EeWw])?\s*$/ );
	if ( ! m ) return null;
	let lat = + m[ 1 ], lon = + m[ 3 ];
	if ( m[ 2 ] ) lat = /s/i.test( m[ 2 ] ) ? - Math.abs( lat ) : Math.abs( lat );
	else if ( lat > 0 ) lat = - lat;
	if ( m[ 4 ] && /w/i.test( m[ 4 ] ) ) lon = - lon;
	return { lat, lon };

}

function goToPlace( lat, lon, viewM ) {

	selectPin( null );
	flyToView( lat, lon, viewM );
	pendingRead = { lat, lon, until: performance.now() + 15000 };

}

function findPlace( q ) {

	const ll = parseLatLon( q );
	if ( ll ) {

		if ( ! onMap( ll.lat, ll.lon ) ) {

			setStatus( 'That place is outside this map, which covers 80 degrees south to the pole.' );
			return;

		}
		goToPlace( ll.lat, ll.lon, 30000 );
		setStatus( `Going to ${ formatLatLon( ll.lat, ll.lon ) }.` );
		return;

	}
	const k = q.toLowerCase();
	const has = ( name, test ) => test( name.toLowerCase() );
	const tests = [ n => n === k, n => n.startsWith( k ), n => n.includes( k ) ];
	for ( const test of tests ) {

		const pin = pins.find( p => has( p.s.name, test ) || has( shortName( p.s ), test ) );
		const f = NAMES.find( f => has( f.name, test ) );
		// a crater name wins over a pin with the same start, except on an exact match with the pin
		if ( f && onMap( f.lat, f.lon ) && ! ( pin && test === tests[ 0 ] ) ) {

			goToPlace( f.lat, f.lon, Math.max( f.diameterKm * 3000, 25000 ) );
			setStatus( `Going to ${ f.name }.` );
			return;

		}
		if ( pin ) {

			selectSite( pin );
			setStatus( `Going to ${ pin.s.name }.` );
			return;

		}

	}
	setStatus( `Nothing on this map is called "${ q }". Try a crater name such as Shackleton, or a place such as 89.5 S, 130 E.` );

}

function buildSearch() {

	const names = [ ...new Set( [ ...NAMES.filter( f => onMap( f.lat, f.lon ) ).map( f => f.name ), ...pins.map( p => p.s.name ) ] ) ].sort();
	$( 'placeList' ).innerHTML = names.map( n => `<option value="${ escapeHtml( n ) }"></option>` ).join( '' );
	let lastQ = '', lastAt = 0;
	const go = () => {

		const q = $( 'search' ).value.trim();
		// the change event and the button can both fire for one entry
		if ( ! q || ( q === lastQ && performance.now() - lastAt < 800 ) ) return;
		lastQ = q; lastAt = performance.now();
		findPlace( q );

	};
	$( 'search' ).addEventListener( 'change', go );
	$( 'search' ).addEventListener( 'keydown', e => {

		if ( e.key === 'Enter' ) go();

	} );
	$( 'searchGo' ).addEventListener( 'click', go );

}

// ------------------------------------------------------------------ measure
const measure = { on: false, pts: [], line: null };
const measureMat = new LineMaterial( { color: 0x5fe8ff, linewidth: 3, depthTest: false, transparent: true } );
const mEls = [ 'A', 'B' ].map( t => {

	const el = document.createElement( 'div' );
	el.className = 'mpt';
	el.textContent = t;
	$( 'labels' ).appendChild( el );
	return el;

} );
const ptHeight = p => grid ? grid.atLatLon( p.lat, p.lon ) : p.elev || 0;
const kmText = m => ( m / 1000 ).toFixed( m < 10000 ? 2 : 1 ) + ' km';

function setMeasure( on ) {

	measure.on = on;
	if ( ! on ) measure.pts = [];
	$( 'measureBtn' ).classList.toggle( 'on', on );
	$( 'measureBox' ).hidden = ! on;
	renderer.domElement.style.cursor = on ? 'crosshair' : '';
	if ( on ) ensureHeights().catch( () => {} );
	drawMeasure();

}

function measureClick( h ) {

	if ( measure.pts.length >= 2 ) measure.pts = [];
	measure.pts.push( hitGeo( h ) );
	drawMeasure();

}

function drawMeasure() {

	if ( measure.line ) {

		scene.remove( measure.line );
		measure.line.geometry.dispose();
		measure.line = null;

	}
	if ( ! measure.on ) return;
	const box = $( 'measureBody' ), [ a, b ] = measure.pts;
	if ( ! a ) {

		box.innerHTML = '<p>Click the ground at the first point.</p>';
		return;

	}
	if ( ! b ) {

		box.innerHTML = `<p>A is at ${ formatLatLon( a.lat, a.lon ) }. Now click the second point.</p>`;
		return;

	}
	// points along the line: from the height grid once it is loaded, else straight between the two clicks
	let pts, total;
	if ( grid ) {

		const prof = profileBetween( grid, a.lat, a.lon, b.lat, b.lon, 256 );
		pts = prof.pts.filter( p => Number.isFinite( p.h ) );
		total = prof.distance;

	} else {

		const ua = unitFromLatLon( a.lat, a.lon ), ub = unitFromLatLon( b.lat, b.lon );
		total = R * Math.acos( Math.min( 1, ua[ 0 ] * ub[ 0 ] + ua[ 1 ] * ub[ 1 ] + ua[ 2 ] * ub[ 2 ] ) );
		pts = [];
		for ( let i = 0; i < 64; i ++ ) {

			const t = i / 63, n = ua.map( ( v, k ) => v * ( 1 - t ) + ub[ k ] * t ), l = Math.hypot( n[ 0 ], n[ 1 ], n[ 2 ] );
			pts.push( { d: t * total, h: ( a.elev || 0 ) * ( 1 - t ) + ( b.elev || 0 ) * t, n: n.map( v => v / l ) } );

		}

	}
	if ( pts.length < 2 || ! ( total > 0 ) ) {

		box.innerHTML = '<p>Click two different points on the detailed ground.</p>';
		return;

	}
	const world = pts.map( p => bodyToWorld( new Vector3( p.n[ 0 ], p.n[ 1 ], p.n[ 2 ] ).multiplyScalar( R + p.h * state.exag ) ) );
	const flat = [];
	world.forEach( w => flat.push( w.x - world[ 0 ].x, w.y - world[ 0 ].y, w.z - world[ 0 ].z ) );
	const geo = new LineGeometry();
	geo.setPositions( flat );
	measure.line = new Line2( geo, measureMat );
	measure.line.position.copy( world[ 0 ] );
	measure.line.renderOrder = 10;
	measure.line.frustumCulled = false;
	measure.line.raycast = () => {};      // clicks and the view controls go through to the ground
	scene.add( measure.line );

	const ha = pts[ 0 ].h, hb = pts[ pts.length - 1 ].h, rise = hb - ha;
	let along = 0;
	for ( let i = 1; i < pts.length; i ++ ) along += Math.hypot( pts[ i ].d - pts[ i - 1 ].d, pts[ i ].h - pts[ i - 1 ].h );
	// the steepest stretch of about 600 m along the line
	let steep = null;
	for ( let i = 0, j = 0; i < pts.length; i ++ ) {

		while ( j < pts.length - 1 && pts[ j ].d - pts[ i ].d < 600 ) j ++;
		const run = pts[ j ].d - pts[ i ].d;
		if ( run < 600 ) break;
		const s = Math.atan2( Math.abs( pts[ j ].h - pts[ i ].h ), run ) / D2R;
		if ( ! steep || s > steep.s ) steep = { s, at: ( pts[ i ].d + pts[ j ].d ) / 2 };

	}
	const rows = [
		[ 'A', `${ formatLatLon( a.lat, a.lon ) }, height ${ fmt( ha, 0 ) } m` ],
		[ 'B', `${ formatLatLon( b.lat, b.lon ) }, height ${ fmt( hb, 0 ) } m` ],
		[ 'Distance', `${ kmText( total ) } on the reference sphere, ${ kmText( along ) } along the ground` ],
		[ 'Rise from A to B', `${ rise >= 0 ? '+' : '−' }${ fmt( Math.abs( rise ), 0 ) } m` ],
		[ 'Average slope', `${ fmt( Math.atan2( Math.abs( rise ), total ) / D2R, 1 ) } deg` ],
	];
	if ( grid && steep ) rows.push( [ 'Steepest stretch', `${ fmt( steep.s, 1 ) } deg, ${ kmText( steep.at ) } from A` ] );
	box.innerHTML = `<table>${ rows.map( ( [ k, v ] ) => `<tr><th>${ k }</th><td>${ escapeHtml( v ) }</td></tr>` ).join( '' ) }</table>` +
		( grid ? profileChart( pts, total ) + '<p class="note">Heights are LOLA heights averaged to 297 m, so anything smaller than about 600 m is smoothed out, and slopes along the line read gentler than the ground really is at small scale. Click again to start a new line.</p>'
			: '<p class="note">Loading the height grid for the profile along the line...</p>' );

}

$( 'measureBtn' ).addEventListener( 'click', () => setMeasure( ! measure.on ) );
$( 'measureClear' ).addEventListener( 'click', () => setMeasure( false ) );

// ------------------------------------------------------------------ latitude and longitude grid
const gridLabels = [];
for ( let lat = - 89; lat >= - 81; lat -- ) gridLabels.push( { lat, lon: 7.5, text: - lat + ' S' } );
for ( let lon = 0; lon < 360; lon += 30 ) gridLabels.push( { lat: - 80.5, lon, text: lon + ' E' } );
gridLabels.forEach( G => {

	G.el = document.createElement( 'div' );
	G.el.className = 'label glabel';
	G.el.textContent = G.text;
	G.world = null;
	$( 'labels' ).appendChild( G.el );

} );

function setGrid( on ) {

	SO.uGrid.value = on ? 1 : 0;
	$( 'showGrid' ).checked = on;

}

function updateGridLabels( w, h ) {

	const on = SO.uGrid.value > 0.5, v = new Vector3();
	let last = null;
	for ( const G of gridLabels ) {

		G.on = false;
		if ( on ) {

			if ( ! G.world ) G.world = bodyToWorld( latLonToBody( G.lat, G.lon, ( grid ? grid.atLatLon( G.lat, G.lon ) : 0 ) * state.exag ) );
			const facing = G.world.clone().normalize().dot( camera.position.clone().sub( G.world ).normalize() ) > 0.05;
			v.copy( G.world ).project( camera );
			G.sx = ( v.x + 1 ) / 2 * w; G.sy = ( 1 - v.y ) / 2 * h;
			G.on = facing && v.z < 1 && Math.abs( v.x ) < 1 && Math.abs( v.y ) < 1;
			// neighbours must not pile up when the view is far out
			if ( G.on && last && Math.hypot( G.sx - last.sx, G.sy - last.sy ) < 30 ) G.on = false;
			if ( G.on ) last = G;

		}
		G.el.style.display = G.on ? 'block' : 'none';
		if ( G.on ) G.el.style.transform = `translate(${ G.sx }px, ${ G.sy }px)`;

	}

}

$( 'showGrid' ).addEventListener( 'change', () => setGrid( $( 'showGrid' ).checked ) );

// ------------------------------------------------------------------ scale bar
let scaleInfo = null;

function updateScale() {

	const el = $( 'scaleBar' );
	raycaster.setFromCamera( centerNdc, camera );
	const hit = groundHit( raycaster );
	if ( ! hit ) {

		el.hidden = true;
		scaleInfo = null;
		return;

	}
	const mPerPx = 2 * hit.distance * Math.tan( camera.fov * D2R / 2 ) / renderer.domElement.clientHeight;
	const want = mPerPx * 120, p = Math.pow( 10, Math.floor( Math.log10( want ) ) );
	const len = [ 1, 2, 5, 10 ].map( k => k * p ).filter( v => v <= want ).pop();
	const text = len >= 1000 ? len / 1000 + ' km' : len + ' m';
	scaleInfo = { px: len / mPerPx, text };
	el.hidden = false;
	el.style.width = scaleInfo.px + 'px';
	el.textContent = text;

}

// ------------------------------------------------------------------ a link to this view
function shareHash() {

	const p = camera.position, q = camera.quaternion;
	const parts = {
		m: state.mode,
		c: [ p.x, p.y, p.z ].map( v => Math.round( v ) ).concat( [ q.x, q.y, q.z, q.w ].map( v => + v.toFixed( 5 ) ) ).join( ',' ),
		s: sun.mode === 'live' ? 'live' : sun.mode === 'time' ? 't' + new Date( sun.time ).toISOString().slice( 0, 16 ) : 'h' + sun.el.toFixed( 1 ) + ',' + sun.az.toFixed( 1 ),
		sh: sun.shadows ? 1 : 0,
		ex: state.exag,
		g: SO.uGrid.value > 0.5 ? 1 : 0,
		n: $( 'showNames' ).checked ? 1 : 0,
		k: $( 'showSites' ).checked ? 1 : 0,
		i: $( 'showIce' ).checked ? 1 : 0,
		w: Object.values( state.weights ).join( ',' ),
	};
	if ( spotWant && ! $( 'details' ).hidden && ! $( 'spotBox' ).hidden ) parts.p = spotWant.lat.toFixed( 4 ) + ',' + spotWant.lon.toFixed( 4 );
	if ( measure.on && measure.pts.length === 2 ) parts.ms = measure.pts.map( t => t.lat.toFixed( 4 ) + ',' + t.lon.toFixed( 4 ) ).join( ',' );
	return Object.entries( parts ).map( ( [ k, v ] ) => k + '=' + encodeURIComponent( v ) ).join( '&' );

}

// ------------------------------------------------------------------ share
// The page loads nothing from other sites: each social button is a plain link that opens
// that site's own share page in a new tab, and only when someone clicks it.
const PUBLIC_URL = 'https://spaceoceancorp.github.io/lunar-water-viewer/';
const SHARE_TITLE = 'Lunar South Pole Water Viewer';
const SHARE_TEXT = 'Where water ice can last at the Moon’s south pole, and where the Sun shines and when. A free 3D map built from NASA LRO data.';

// a copy running on this computer (file:// or localhost) shares the public page instead
function pageUrl() {

	const local = location.protocol !== 'https:' || /^(localhost|127\.|\[::1\])/.test( location.hostname );
	return local ? PUBLIC_URL : location.href.split( '#' )[ 0 ];

}

function shareUrl() {

	return pageUrl() + ( $( 'shareView' ).checked ? '#' + shareHash() : '' );

}

function fillShare() {

	const url = shareUrl();
	const u = encodeURIComponent( url ), title = encodeURIComponent( SHARE_TITLE ), both = encodeURIComponent( SHARE_TITLE + ': ' + SHARE_TEXT + ' ' + url );
	$( 'shareUrl' ).value = url;
	$( 'shX' ).href = 'https://x.com/intent/tweet?text=' + encodeURIComponent( SHARE_TITLE + ': ' + SHARE_TEXT ) + '&url=' + u;
	$( 'shFacebook' ).href = 'https://www.facebook.com/sharer/sharer.php?u=' + u;
	$( 'shLinkedIn' ).href = 'https://www.linkedin.com/sharing/share-offsite/?url=' + u;
	$( 'shReddit' ).href = 'https://www.reddit.com/submit?url=' + u + '&title=' + title;
	$( 'shBluesky' ).href = 'https://bsky.app/intent/compose?text=' + both;
	$( 'shWhatsApp' ).href = 'https://wa.me/?text=' + both;
	$( 'shTelegram' ).href = 'https://t.me/share/url?url=' + u + '&text=' + encodeURIComponent( SHARE_TITLE + ': ' + SHARE_TEXT );
	$( 'shEmail' ).href = 'mailto:?subject=' + title + '&body=' + encodeURIComponent( SHARE_TEXT + '\n\n' + url );

}

function setSharePanel( on ) {

	const panel = $( 'sharePanel' ), tools = $( 'viewTools' );
	panel.hidden = ! on;
	$( 'shareBtn' ).classList.toggle( 'on', on );
	$( 'shareBtn' ).setAttribute( 'aria-expanded', on ? 'true' : 'false' );
	if ( ! on ) return;
	panel.style.top = ( tools.offsetTop + tools.offsetHeight + 8 ) + 'px';
	$( 'shareCopy' ).textContent = 'Copy';
	fillShare();

}

function copyLink() {

	const url = shareUrl();
	history.replaceState( null, '', location.href.split( '#' )[ 0 ] + '#' + shareHash() );
	$( 'shareUrl' ).value = url;
	const done = ok => {

		$( 'shareCopy' ).textContent = ok ? 'Copied' : 'Copy';
		if ( ! ok ) $( 'shareUrl' ).select();
		setStatus( ok ? 'Link copied.' + ( $( 'shareView' ).checked ? ' It opens the map exactly as it is now: place, color, light and time.' : '' )
			: 'The link is selected in the Share box. Press Ctrl+C (or Cmd+C) to copy it.' );

	};
	if ( navigator.clipboard && navigator.clipboard.writeText ) navigator.clipboard.writeText( url ).then( () => done( true ), () => done( false ) );
	else done( false );

}

$( 'shareBtn' ).addEventListener( 'click', () => setSharePanel( $( 'sharePanel' ).hidden ) );
$( 'shareClose' ).addEventListener( 'click', () => setSharePanel( false ) );
$( 'shareView' ).addEventListener( 'change', () => {

	$( 'shareCopy' ).textContent = 'Copy';
	fillShare();

} );
$( 'shareCopy' ).addEventListener( 'click', copyLink );
$( 'shareUrl' ).addEventListener( 'focus', () => $( 'shareUrl' ).select() );
// the view may have moved since the box opened: refresh the links before any of them is used
$( 'sharePanel' ).addEventListener( 'pointerenter', fillShare );
$( 'sharePanel' ).addEventListener( 'focusin', e => {

	if ( e.target.tagName === 'A' ) fillShare();

} );
$( 'sharePanel' ).addEventListener( 'click', e => {

	if ( e.target.closest( 'a' ) ) fillShare();

} );
if ( navigator.share ) {

	$( 'shareNative' ).hidden = false;
	$( 'shareNative' ).addEventListener( 'click', () => {

		navigator.share( { title: SHARE_TITLE, text: SHARE_TEXT, url: shareUrl() } ).catch( () => {} );

	} );

}

// set the page up from a link made by copyLink(); anything missing or out of range is left alone
function applyHash() {

	const q = new URLSearchParams( location.hash.slice( 1 ) );
	const nums = k => q.has( k ) ? q.get( k ).split( ',' ).map( Number ) : [];
	let any = false;
	if ( q.has( 'm' ) && modeExists( q.get( 'm' ) ) ) {

		setMode( q.get( 'm' ) );
		any = true;

	}
	const w = nums( 'w' );
	if ( w.length === 5 && w.every( v => v >= 0 && v <= 5 ) ) {

		Object.keys( state.weights ).forEach( ( k, i ) => {

			state.weights[ k ] = w[ i ];
			$( 'w_' + k ).value = w[ i ];
			$( 'w_' + k + '_val' ).textContent = w[ i ];

		} );
		rankSites();
		if ( state.mode === 'tile:siteScore' ) recolorAll();

	}
	const ex = + q.get( 'ex' );
	if ( q.has( 'ex' ) && ex >= 1 && ex <= 5 ) {

		$( 'exag' ).value = ex;
		setExag();

	}
	if ( q.has( 'g' ) ) setGrid( q.get( 'g' ) === '1' );
	if ( q.has( 'n' ) ) $( 'showNames' ).checked = q.get( 'n' ) === '1';
	if ( q.has( 'k' ) ) {

		$( 'showSites' ).checked = q.get( 'k' ) === '1';
		locatePins();

	}
	if ( q.has( 'i' ) ) $( 'showIce' ).checked = q.get( 'i' ) === '1';
	if ( q.has( 'sh' ) ) {

		shadowsTouched = true;
		setShadows( q.get( 'sh' ) === '1' );

	}
	const s = q.get( 's' ) || '';
	if ( s === 'live' ) goLive();
	else if ( s[ 0 ] === 't' ) {

		const t = Date.parse( s.slice( 1 ) + ':00Z' );
		if ( Number.isFinite( t ) ) {

			stopPlay();
			sun.anchor = t;
			setSunTime( t, false, false );
			updateSunUi();

		}

	} else if ( s[ 0 ] === 'h' ) {

		const [ el, az ] = s.slice( 1 ).split( ',' ).map( Number );
		if ( el >= - 2 && el <= 80 && az >= 0 && az < 360 ) {

			stopPlay();
			sun.mode = 'hand';
			sun.el = el; sun.az = az;
			applyLight( false );
			updateSunUi();

		}

	}
	const c = nums( 'c' );
	if ( c.length === 7 && c.every( Number.isFinite ) ) {

		const len = Math.hypot( c[ 0 ], c[ 1 ], c[ 2 ] );
		if ( len > R - 20000 && len < 3e7 ) {

			flight = null;
			camera.position.set( c[ 0 ], c[ 1 ], c[ 2 ] );
			camera.quaternion.set( c[ 3 ], c[ 4 ], c[ 5 ], c[ 6 ] ).normalize();
			any = true;

		}

	}
	const p = nums( 'p' );
	if ( p.length === 2 && p.every( Number.isFinite ) && onMap( p[ 0 ], p[ 1 ] ) ) pendingRead = { lat: p[ 0 ], lon: p[ 1 ], until: performance.now() + 20000 };
	const ms = nums( 'ms' );
	if ( ms.length === 4 && ms.every( Number.isFinite ) && onMap( ms[ 0 ], ms[ 1 ] ) && onMap( ms[ 2 ], ms[ 3 ] ) ) {

		setMeasure( true );
		measure.pts = [ { lat: ms[ 0 ], lon: ms[ 1 ], elev: 0 }, { lat: ms[ 2 ], lon: ms[ 3 ], elev: 0 } ];
		drawMeasure();

	}
	return any;

}


// ------------------------------------------------------------------ save a picture
function modeLabel() {

	const [ kind, key ] = state.mode.split( ':' );
	return ( kind === 'point' ? POINT_MODES : TILE_MODES )[ key ].label;

}

function savePicture() {

	// draw the view and copy it in the same step, while the drawing is still there
	renderer.render( scene, camera );
	const src = renderer.domElement, k = src.width / src.clientWidth, W = src.clientWidth, H = src.clientHeight, CAP = 58;
	const cv = document.createElement( 'canvas' );
	cv.width = src.width;
	cv.height = src.height + Math.round( CAP * k );
	const g = cv.getContext( '2d' );
	g.fillStyle = '#0a0a0b';
	g.fillRect( 0, 0, cv.width, cv.height );
	g.drawImage( src, 0, 0 );
	g.scale( k, k );
	const FONT = 'Montserrat, "Segoe UI", system-ui, sans-serif';
	const text = ( t, x, y, color, font ) => {

		g.font = font;
		g.lineWidth = 3;
		g.lineJoin = 'round';
		g.strokeStyle = 'rgba(0,0,0,.85)';
		g.strokeText( t, x, y );
		g.fillStyle = color;
		g.fillText( t, x, y );

	};
	labels.forEach( L => {

		if ( L.on ) text( L.f.name, L.sx + 6, L.sy + 4, '#e8e8f0', '11px ' + FONT );

	} );
	gridLabels.forEach( G => {

		if ( G.on ) text( G.text, G.sx + 4, G.sy + 4, '#9fe8ff', '10px ' + FONT );

	} );
	for ( const d of iceDots ) {

		if ( ! d.on ) continue;
		g.lineWidth = 2;
		g.strokeStyle = '#7ff3ff';
		g.fillStyle = 'rgba(95,232,255,.12)';
		g.beginPath();
		g.arc( d.sx, d.sy, d.size / 2, 0, 2 * Math.PI );
		g.fill();
		g.stroke();

	}
	for ( const p of pins ) {

		if ( ! p.scr ) continue;
		const { sx, sy, ly } = p.scr, c = KINDS[ p.s.kind ].color, kind = p.s.kind;
		g.lineWidth = 2;
		g.strokeStyle = c;
		g.fillStyle = c;
		g.beginPath();
		if ( kind === 'artemis' ) {

			g.moveTo( sx, sy - 7 ); g.lineTo( sx + 7, sy ); g.lineTo( sx, sy + 7 ); g.lineTo( sx - 7, sy );
			g.closePath();
			g.fill();

		} else {

			g.arc( sx, sy, kind === 'quake' ? 4 : 6, 0, 2 * Math.PI );
			if ( kind === 'impact' ) g.stroke();
			else if ( kind === 'planned' ) {

				g.setLineDash( [ 3, 2 ] );
				g.stroke();
				g.setLineDash( [] );

			} else g.fill();
			if ( kind === 'quake' ) {

				g.beginPath();
				g.arc( sx, sy, 8, 0, 2 * Math.PI );
				g.stroke();

			}

		}
		if ( ly !== undefined ) text( shortName( p.s ), sx + 11, sy + 4 + ly, c, '600 11px ' + FONT );

	}
	if ( markerScr ) {

		g.lineWidth = 2;
		g.strokeStyle = '#5fe8ff';
		g.beginPath();
		g.arc( markerScr[ 0 ], markerScr[ 1 ], 8, 0, 2 * Math.PI );
		g.stroke();

	}
	if ( measure.on ) measure.pts.forEach( ( p, i ) => {

		if ( p.sx === undefined ) return;
		g.fillStyle = '#5fe8ff';
		g.beginPath();
		g.arc( p.sx, p.sy, 9, 0, 2 * Math.PI );
		g.fill();
		g.fillStyle = '#0a0a0b';
		g.font = '700 11px ' + FONT;
		g.textAlign = 'center';
		g.fillText( 'AB'[ i ], p.sx, p.sy + 4 );
		g.textAlign = 'left';

	} );
	if ( scaleInfo ) {

		const x1 = W - 16, x0 = x1 - scaleInfo.px, y = H - 16;
		g.strokeStyle = '#e9e9ee';
		g.lineWidth = 2;
		g.beginPath();
		g.moveTo( x0, y - 6 ); g.lineTo( x0, y ); g.lineTo( x1, y ); g.lineTo( x1, y - 6 );
		g.stroke();
		g.textAlign = 'center';
		text( scaleInfo.text, ( x0 + x1 ) / 2, y - 5, '#e9e9ee', '11px ' + FONT );
		g.textAlign = 'left';

	}
	// caption
	g.fillStyle = '#141418';
	g.fillRect( 0, H, W, CAP );
	const when = sun.mode === 'hand' ? 'Light set by hand, not the real Sun' : `Sun as at ${ new Date( sun.time ).toISOString().slice( 0, 16 ).replace( 'T', ' ' ) } UTC`;
	g.fillStyle = '#e9e9ee';
	g.font = '700 13px ' + FONT;
	g.fillText( 'Lunar South Pole Water Viewer | Space Ocean', 12, H + 19 );
	g.fillStyle = '#c5c5c5';
	g.font = '12px ' + FONT;
	g.fillText( `${ modeLabel() }. ${ when }${ sun.shadows && shadowInfo ? ', true shadows' : '' }${ state.exag > 1 ? `, heights stretched ${ state.exag }x` : '' }.`, 12, H + 36 );
	g.fillStyle = '#8a8a94';
	g.font = '10px ' + FONT;
	g.fillText( 'Data: NASA LRO (LOLA, Diviner, LROC) and Lunar Prospector; names IAU/USGS. spaceoceancorp.github.io/lunar-water-viewer', 12, H + 51 );
	const L = state.legend;
	if ( L && L.shown && W > 760 ) {

		const x = W - 172, gr = g.createLinearGradient( x, 0, x + 160, 0 );
		L.stops.forEach( ( c, i ) => gr.addColorStop( i / ( L.stops.length - 1 ), c ) );
		g.fillStyle = gr;
		g.fillRect( x, H + 10, 160, 10 );
		g.fillStyle = '#c5c5c5';
		g.font = '10px ' + FONT;
		g.fillText( L.lo, x, H + 33 );
		g.textAlign = 'right';
		g.fillText( L.hi, x + 160, H + 33 );
		g.textAlign = 'left';

	}
	cv.toBlob( blob => {

		if ( ! blob ) {

			setStatus( 'The picture could not be made in this browser.', true );
			return;

		}
		const a = document.createElement( 'a' );
		a.href = URL.createObjectURL( blob );
		a.download = 'lunar-south-pole-' + new Date().toISOString().slice( 0, 19 ).replace( /[:T]/g, '-' ) + '.png';
		document.body.appendChild( a );
		a.click();
		a.remove();
		setTimeout( () => URL.revokeObjectURL( a.href ), 10000 );
		setStatus( 'Picture saved to your downloads folder, with its credits along the bottom.' );

	}, 'image/png' );

}

$( 'savePic' ).addEventListener( 'click', savePicture );

// ------------------------------------------------------------------ guided tour
let tourAt = - 1;

function showStop( i ) {

	tourAt = i;
	const s = TOUR[ i ];
	$( 'tourCard' ).hidden = false;
	$( 'tourStep' ).textContent = `Tour: step ${ i + 1 } of ${ TOUR.length }`;
	$( 'tourTitle' ).textContent = s.title;
	$( 'tourText' ).textContent = s.text;
	$( 'tourBack' ).disabled = i === 0;
	$( 'tourNext' ).textContent = i === TOUR.length - 1 ? 'Finish' : 'Next';
	setMeasure( false );
	setMode( s.mode );
	$( 'showIce' ).checked = !! s.ice;
	// the light
	stopPlay();
	if ( s.sun === 'now' ) {

		setShadows( !! s.shadows );
		goLive();

	} else if ( s.sun === 'play' ) {

		setShadows( !! s.shadows );
		sun.speed = 86400;
		$( 'sunSpeed' ).value = '86400';
		sun.mode = 'hand';      // so the clock starts again from this minute
		setPlaying( true );

	} else {

		sun.mode = 'hand';
		sun.el = 35; sun.az = 200;
		setShadows( !! s.shadows );
		applyLight( false );
		updateSunUi();

	}
	// the place
	clearSelection();
	const pin = s.pin && pins.find( p => p.s.id === s.pin );
	if ( pin ) selectSite( pin );
	if ( s.view === 'top' ) flyTop(); else flyToView( s.view.lat, s.view.lon, s.view.widthKm * 1000 );
	if ( s.read ) pendingRead = { lat: s.read[ 0 ], lon: s.read[ 1 ], until: performance.now() + 20000 };
	$( 'tourNext' ).focus();

}

// nothing selected: no marker, no numbers
function clearSelection() {

	pendingRead = null;
	markerGeo = null;
	selectPin( null );
	hideSpot();
	$( 'details' ).hidden = true;
	$( 'detailsHint' ).hidden = false;

}

function endTour() {

	tourAt = - 1;
	$( 'tourCard' ).hidden = true;
	setStatus( READY_TEXT );

}

$( 'tourStart' ).addEventListener( 'click', () => showStop( 0 ) );
$( 'tourBack' ).addEventListener( 'click', () => showStop( Math.max( tourAt - 1, 0 ) ) );
$( 'tourNext' ).addEventListener( 'click', () => {

	if ( tourAt >= TOUR.length - 1 ) endTour(); else showStop( tourAt + 1 );

} );
$( 'tourEnd' ).addEventListener( 'click', endTour );
window.addEventListener( 'keydown', e => {

	if ( e.key !== 'Escape' ) return;
	if ( ! $( 'sharePanel' ).hidden ) setSharePanel( false );
	else if ( tourAt >= 0 ) endTour(); else if ( measure.on ) setMeasure( false );

} );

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
	tickSun( performance.now() );
	if ( flight ) stepFlight(); else controls.update();
	tiles.setResolutionFromRenderer( camera, renderer );
	camera.updateMatrixWorld();
	tiles.update();
	renderer.render( scene, camera );
	if ( ++ frame % 2 === 0 ) updateLabels();
	// pins sit on the ground of the tiles now shown, which get finer as they load
	if ( frame % 30 === 0 ) locatePins();
	if ( frame % 20 === 10 ) updateScale();
	if ( frame % 600 === 300 ) tickSpot();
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
buildSearch();
updateLegend();
tiles.group.updateMatrixWorld();
SO.uBodyFromWorld.value.setFromMatrix4( tiles.group.matrixWorld.clone().invert() );
applyLight( false );
updateSunUi();
$( 'sunTime' ).value = new Date().toISOString().slice( 0, 16 );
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
window.addEventListener( 'hashchange', applyHash );
resize();
applyHash();
animate();
window.__so = {
	tiles, camera, controls, state, pins, subsolarPoint, sun, engine, SO, measure,
	grid: () => grid, shadow: () => shadowInfo, spot: () => spotView,
	showStop, endTour, findPlace, shareHash, shareUrl, setSharePanel, applyHash, setShadows, setPlaying, goLive, setMeasure, setGrid, setMode, savePicture,
};
