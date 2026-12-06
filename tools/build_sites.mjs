// Build sites.json and sites.js: landings, impacts, planned landings, NASA's Artemis III candidate
// regions and Apollo-recorded moonquakes inside the map square (about 80 degrees south to the pole).
//
// Sources (each file is checked against the SHA-256 it was built from):
//   - Olaf Frohn, Space Exploration History data, data/probes.js at commit 00d5fa1 (2026-10-21),
//     https://github.com/ofrohn/seh (BSD 3-Clause, see licenses/seh.LICENSE.txt): landing and impact
//     coordinates, dates and planned missions.
//   - NASA PDS Geosciences Node, Apollo Seismic Event Catalog, nakamura_1979_sm_locations.csv
//     (shallow moonquake locations).
//   - LROC (NASA/GSFC/Arizona State University), "IM-2 Landing Region", https://www.lroc.asu.edu/images/1401:
//     the IM-2 intended landing site, which the history data above does not give.
//   - NASA news release, 28 Oct 2024, "NASA Provides Update on Artemis III Moon Landing Regions":
//     the nine candidate region names. NASA's release gives names, not coordinates, so each region is
//     shown at the IAU feature it is named after (names.json), and marked as approximate.
//
// Usage (from the project folder):  node tools/build_sites.mjs
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import vm from 'node:vm';

const UA = { 'User-Agent': 'so-lunar-water-viewer tools/build_sites.mjs' };
const R = 1737.4, B = 304;   // km: sphere radius and half-width of the map square (as in build_tiles.py)
const SEH_COMMIT = '00d5fa184ff3cbefa61f8827bd13f18ed9f15637';
const SOURCES = {
	seh: {
		url: `https://raw.githubusercontent.com/ofrohn/seh/${ SEH_COMMIT }/data/probes.js`,
		sha256: 'c78ba0a8132a3369bd0eb425e479d798770aab8c4fe76b2bc150111e82f810a6',
	},
	quakes: {
		url: 'https://pds-geosciences.wustl.edu/Lunar/urn-nasa-pds-apollo_seismic_event_catalog/data/nakamura_1979_sm_locations.csv',
		sha256: '151307757fd66017c3e71dda2db27be4f27c58012a869b56763c0305d86759b5',
	},
};
const SEH_PAGE = `https://github.com/ofrohn/seh/blob/${ SEH_COMMIT }/data/probes.js`;
const QUAKE_PAGE = 'https://pds-geosciences.wustl.edu/Lunar/urn-nasa-pds-apollo_seismic_event_catalog/';
const ARTEMIS_PAGE = 'https://www.nasa.gov/news-release/nasa-provides-update-on-artemis-iii-moon-landing-regions/';
const LROC_IM2 = 'https://www.lroc.asu.edu/images/1401';

async function get( key ) {

	const s = SOURCES[ key ];
	const res = await fetch( s.url, { headers: UA } );
	if ( ! res.ok ) throw new Error( `${ res.status } ${ s.url }` );
	const buf = Buffer.from( await res.arrayBuffer() );
	const sha = createHash( 'sha256' ).update( buf ).digest( 'hex' );
	if ( sha !== s.sha256 ) throw new Error( `${ key }: SHA-256 ${ sha } differs from the one this map was built from (${ s.sha256 })` );
	return buf.toString( 'utf8' ).replace( /^﻿/, '' );

}

function inside( lat, lon ) {

	const rho = 2 * R * Math.tan( ( lat + 90 ) * Math.PI / 360 );
	const x = rho * Math.sin( lon * Math.PI / 180 ), y = rho * Math.cos( lon * Math.PI / 180 );
	return lat < - 70 && Math.abs( x ) <= B && Math.abs( y ) <= B;

}

const lon180 = lon => ( ( lon + 540 ) % 360 ) - 180;
const names = JSON.parse( readFileSync( new URL( '../names.json', import.meta.url ), 'utf8' ) );
const feature = n => {

	const f = names.find( x => x.name === n );
	if ( ! f ) throw new Error( 'IAU name not in names.json: ' + n );
	return f;

};

const sites = [];

// ---- landings and impacts with coordinates in the history data
const ctx = {};
vm.createContext( ctx );
vm.runInContext( ( await get( 'seh' ) ) + '\n;this.__m = missions;', ctx );
const missions = ctx.__m;
const NOTES = {
	lunarprospector: 'Crashed on purpose into a permanently shadowed crater near the south pole at the end of its mission, to look for water vapor in the plume.',
	chandrayaan1: 'Moon Impact Probe released by India\'s Chandrayaan-1 orbiter; it struck near Shackleton crater.',
	lcross: 'Crashed on purpose into permanently shadowed ground in Cabeus crater. The plume held water, about 5.6% by mass (Colaprete et al. 2010, Science 330, 463).',
	novac: 'First commercial lunar landing. Odysseus landed near Malapert A and came to rest tipped on its side.',
	lupex: 'Planned Indian and Japanese lander and rover to study water ice near the pole. Date and site as listed in the source.',
};
for ( const [ id, m ] of Object.entries( missions ) ) {

	for ( const e of m.events || [] ) {

		const g = /^lun:(\d+(?:\.\d+)?)([NS]),\s*(\d+(?:\.\d+)?)([EW])/.exec( e.loc || '' );
		if ( ! g || ! [ 'td', 'imp' ].includes( e.type ) ) continue;
		const lat = ( g[ 2 ] === 'S' ? - 1 : 1 ) * + g[ 1 ];
		const lon = lon180( ( g[ 4 ] === 'W' ? - 1 : 1 ) * + g[ 3 ] );
		if ( ! inside( lat, lon ) ) continue;
		const part = ( m.parts || [] )[ + e.pt || 0 ] || {};
		const planned = part.stat === 'pl' || m.stat === 'pl' || ! /^\d{4}/.test( e.dt );
		const what = ( e.desc || '' ).split( ';' ).find( s => /centaur/i.test( s ) ) ? 'Centaur upper stage'
			: /S-SC/.test( e.desc || '' ) ? 'Shepherding spacecraft' : '';
		sites.push( {
			id: `${ id }-${ e.type }${ what ? '-' + what.split( ' ' )[ 0 ].toLowerCase() : '' }`,
			kind: planned ? 'planned' : e.type === 'imp' ? 'impact' : 'landed',
			name: m.name.split( ':' )[ 0 ] + ( what ? ` (${ what })` : '' ),
			date: planned ? String( ( m.events.find( x => x.type === 'l' ) || {} ).dt || '' ).slice( 0, 4 ) : e.dt,
			lat, lon, approx: false,
			note: NOTES[ id ] || '',
			source: 'Space Exploration History data (Olaf Frohn)', sourceUrl: SEH_PAGE,
		} );

	}

}

// IM-2 Athena: the history data names the place but gives no coordinates
sites.push( {
	id: 'prime1-td', kind: 'landed', name: 'IM-2 Athena', date: '2025-03-06', lat: - 84.78, lon: 29.13, approx: false,
	note: 'Intuitive Machines lander on Mons Mouton. Shown at the intended landing site published by the LROC team; Athena came to rest on its side in a small crater near it.',
	source: 'LROC, NASA/GSFC/Arizona State University', sourceUrl: LROC_IM2,
} );

// planned landings that the history data places by name only
const PLANNED = [
	[ 'viper', 'Nobile', 'NASA rover, to be carried by a Blue Origin lander, to map water ice. The source places it at Nobile crater; the pin is the crater center.' ],
	[ 'chandrayaan4', 'Mons Mouton', 'Planned Indian sample-return mission. The source places it at Mouton; the pin is the center of Mons Mouton.' ],
];
for ( const [ id, where, note ] of PLANNED ) {

	const m = missions[ id ];
	if ( ! m ) throw new Error( 'mission not in the history data: ' + id );
	const f = feature( where );
	sites.push( {
		id: id + '-planned', kind: 'planned', name: m.name.split( ':' )[ 0 ] + ( m.parts?.[ 0 ]?.type?.startsWith( 'rv' ) ? ' rover' : '' ),
		date: String( ( m.events.find( x => x.type === 'l' ) || {} ).dt || '' ).slice( 0, 4 ),
		lat: f.lat, lon: f.lon, approx: true, place: where, note,
		source: 'Space Exploration History data (Olaf Frohn)', sourceUrl: SEH_PAGE,
	} );

}

// NASA's nine Artemis III candidate regions (28 Oct 2024), grouped by the IAU feature each is named after
const ARTEMIS = [
	[ 'Cabeus B', [ 'Peak near Cabeus B' ] ], [ 'Haworth', [ 'Haworth' ] ], [ 'Mons Malapert', [ 'Malapert Massif' ] ],
	[ 'Mons Mouton', [ 'Mons Mouton Plateau', 'Mons Mouton' ] ], [ 'Nobile', [ 'Nobile Rim 1', 'Nobile Rim 2' ] ],
	[ 'de Gerlache', [ 'de Gerlache Rim 2' ] ], [ 'Slater', [ 'Slater Plain' ] ],
];
for ( const [ where, regions ] of ARTEMIS ) {

	const f = feature( where );
	sites.push( {
		id: 'artemis3-' + where.toLowerCase().replace( /\W+/g, '-' ), kind: 'artemis',
		name: 'Artemis III: ' + regions.join( ', ' ), date: '', lat: f.lat, lon: f.lon, approx: true, place: where,
		note: `NASA candidate landing region${ regions.length > 1 ? 's' : '' } for the first crewed landing near the south pole, listed in no priority order. NASA's release gives names, not outlines; the pin is the center of ${ where }, the IAU feature the region is named after, so the region itself lies near it.`,
		source: 'NASA news release, 28 Oct 2024', sourceUrl: ARTEMIS_PAGE,
	} );

}

// shallow moonquakes from the Apollo seismic network
const rows = ( await get( 'quakes' ) ).trim().split( /\r?\n/ );
const head = rows.shift().split( ',' );
for ( const line of rows ) {

	const r = Object.fromEntries( line.split( ',' ).map( ( v, i ) => [ head[ i ], v ] ) );
	const lat = + r.Lat, lon = lon180( + r.Long );
	if ( r.Lat === '' || ! inside( lat, lon ) ) continue;
	const d = new Date( Date.UTC( + r.Year, 0, + r.Day ) ).toISOString().slice( 0, 10 );
	const p2 = v => String( v ).padStart( 2, '0' );
	sites.push( {
		id: `quake-${ d }`, kind: 'quake', name: `Shallow moonquake, magnitude ${ r.Magnitude }`, date: d,
		time: `${ p2( r.H ) }:${ p2( r.M ) }:${ p2( r.S ) } UTC`, lat, lon, approx: true, magnitude: + r.Magnitude,
		note: 'Recorded by the Apollo seismometers, which stood far to the north. The catalog gives the place to the nearest whole degree and says it is less accurate than that, especially for smaller events; it works out the place assuming a depth of 100 km. Shallow moonquakes are the strongest kind the Apollo stations recorded.' + ( r.Comments ? ` Catalog note: ${ r.Comments }` : '' ),
		source: 'Apollo Seismic Event Catalog, NASA PDS Geosciences Node (nakamura_1979_sm_locations.csv)', sourceUrl: QUAKE_PAGE,
	} );

}

// names as the missions are usually written; coordinates to 4 decimals (about 30 m)
const NAMES = { 'novac-td': 'IM-1 Odysseus', 'chandrayaan1-imp': 'Chandrayaan-1 Moon Impact Probe', 'lupex-td': 'Chandrayaan-5 / LUPEX',
	'chandrayaan4-planned': 'Chandrayaan-4', 'viper-planned': 'VIPER' };
for ( const s of sites ) {

	if ( NAMES[ s.id ] ) s.name = NAMES[ s.id ];
	s.lat = + s.lat.toFixed( 4 ); s.lon = + s.lon.toFixed( 4 );

}

const order = { landed: 0, impact: 1, planned: 2, artemis: 3, quake: 4 };
sites.sort( ( a, b ) => order[ a.kind ] - order[ b.kind ] || String( a.date ).localeCompare( String( b.date ) ) || a.name.localeCompare( b.name ) );
const out = {
	built: new Date().toISOString().slice( 0, 19 ) + 'Z',
	sources: Object.fromEntries( Object.entries( SOURCES ).map( ( [ k, v ] ) => [ k, v ] ) ),
	sites,
};
writeFileSync( new URL( '../sites.json', import.meta.url ), JSON.stringify( out, null, 1 ) + '\n' );
writeFileSync( new URL( '../sites.js', import.meta.url ), 'window.SO_SITES=' + JSON.stringify( sites ) + ';\n' );
console.log( sites.length, 'sites:', sites.map( s => `${ s.kind } ${ s.name } ${ s.lat },${ s.lon }` ).join( ' | ' ) );
