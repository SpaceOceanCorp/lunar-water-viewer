// Where the Sun and the Earth are, seen from the Moon: the selenographic longitude and latitude of
// the point on the Moon with the Sun (or the Earth) straight overhead, in the Moon's mean-Earth /
// polar-axis frame that LOLA and Diviner use.
//
// Method: J. Meeus, Astronomical Algorithms (2nd ed., 1998), chapter 53 (selenographic position
// of the Sun and the librations of the Moon, optical and physical), using the low-accuracy Sun of
// chapter 25 and the larger terms of the Moon from chapter 47. Checked against NASA JPL Horizons
// (see tools/check_sun.mjs): agreement within a few hundredths of a degree.

const D2R = Math.PI / 180;
const sin = d => Math.sin( d * D2R );
const cos = d => Math.cos( d * D2R );
const norm = d => ( ( d % 360 ) + 360 ) % 360;
const AU_KM = 149597870.7;

// Larger terms of the Moon's longitude (Meeus table 47.A): multiples of D, M, M', F, then the
// coefficients of the longitude (1e-6 degrees, sine) and of the distance (0.001 km, cosine)
const LR = [
	[ 0, 0, 1, 0, 6288774, - 20905355 ], [ 2, 0, - 1, 0, 1274027, - 3699111 ], [ 2, 0, 0, 0, 658314, - 2955968 ],
	[ 0, 0, 2, 0, 213618, - 569925 ], [ 0, 1, 0, 0, - 185116, 48888 ], [ 0, 0, 0, 2, - 114332, - 3149 ],
	[ 2, 0, - 2, 0, 58793, 246158 ], [ 2, - 1, - 1, 0, 57066, - 152138 ], [ 2, 0, 1, 0, 53322, - 170733 ],
	[ 2, - 1, 0, 0, 45758, - 204586 ], [ 0, 1, - 1, 0, - 40923, - 129620 ], [ 1, 0, 0, 0, - 34720, 108743 ],
	[ 0, 1, 1, 0, - 30383, 104755 ], [ 2, 0, 0, - 2, 15327, 10321 ], [ 0, 0, 1, 2, - 12528, 0 ],
	[ 0, 0, 1, - 2, 10980, 79661 ], [ 4, 0, - 1, 0, 10675, - 34782 ], [ 0, 0, 3, 0, 10034, - 23210 ],
	[ 4, 0, - 2, 0, 8548, - 21636 ], [ 2, 1, - 1, 0, - 7888, 24208 ], [ 2, 1, 0, 0, - 6766, 30824 ],
	[ 1, 0, - 1, 0, - 5163, - 8379 ], [ 1, 1, 0, 0, 4987, - 16675 ], [ 2, - 1, 1, 0, 4036, - 12831 ],
	[ 2, 0, 2, 0, 3994, - 10445 ], [ 4, 0, 0, 0, 3861, - 11650 ], [ 2, 0, - 3, 0, 3665, 14403 ],
	[ 0, 1, - 2, 0, - 2689, - 7003 ], [ 2, 0, - 1, 2, - 2602, 0 ], [ 2, - 1, - 2, 0, 2390, 10056 ],
	[ 1, 0, 1, 0, - 2348, 6322 ], [ 2, - 2, 0, 0, 2236, - 9884 ], [ 0, 1, 2, 0, - 2120, 5751 ],
	[ 0, 2, 0, 0, - 2069, 0 ], [ 2, - 2, - 1, 0, 2048, - 4950 ], [ 2, 0, 1, - 2, - 1773, 4130 ],
	[ 2, 0, 0, 2, - 1595, 0 ], [ 4, - 1, - 1, 0, 1215, - 3958 ], [ 0, 0, 2, 2, - 1110, 0 ],
	[ 3, 0, - 1, 0, - 892, 3258 ], [ 2, 1, 1, 0, - 810, 2616 ], [ 4, - 1, - 2, 0, 759, - 1897 ],
	[ 0, 2, - 1, 0, - 713, - 2117 ], [ 2, 2, - 1, 0, - 700, 2354 ], [ 2, 1, - 2, 0, 691, 0 ],
	[ 2, - 1, 0, - 2, 596, 0 ], [ 4, 0, 1, 0, 549, - 1423 ], [ 0, 0, 4, 0, 537, - 1117 ],
	[ 4, - 1, 0, 0, 520, - 1571 ], [ 1, 0, - 2, 0, - 487, - 1739 ],
];
// Larger terms of the Moon's latitude (Meeus table 47.B), 1e-6 degrees, sine
const LB = [
	[ 0, 0, 0, 1, 5128122 ], [ 0, 0, 1, 1, 280602 ], [ 0, 0, 1, - 1, 277693 ], [ 2, 0, 0, - 1, 173237 ],
	[ 2, 0, - 1, 1, 55413 ], [ 2, 0, - 1, - 1, 46271 ], [ 2, 0, 0, 1, 32573 ], [ 0, 0, 2, 1, 17198 ],
	[ 2, 0, 1, - 1, 9266 ], [ 0, 0, 2, - 1, 8822 ], [ 2, - 1, 0, - 1, 8216 ], [ 2, 0, - 2, - 1, 4324 ],
	[ 2, 0, 1, 1, 4200 ], [ 2, 1, 0, - 1, - 3359 ], [ 2, - 1, - 1, 1, 2463 ], [ 2, - 1, 0, 1, 2211 ],
	[ 2, - 1, - 1, - 1, 2065 ], [ 0, 1, - 1, - 1, - 1870 ], [ 4, 0, - 1, - 1, 1828 ], [ 0, 1, 0, 1, - 1794 ],
	[ 0, 0, 0, 3, - 1749 ], [ 0, 1, - 1, 1, - 1565 ], [ 1, 0, 0, 1, - 1491 ], [ 0, 1, 1, 1, - 1475 ],
	[ 0, 1, 1, - 1, - 1410 ], [ 0, 1, 0, - 1, - 1344 ], [ 1, 0, 0, - 1, - 1335 ], [ 0, 0, 3, 1, 1107 ],
	[ 4, 0, 0, - 1, 1021 ], [ 4, 0, - 1, 1, 833 ],
];

// the Moon's place and the angles the rest needs, for a date
function moon( date ) {

	// TT is about 69 s ahead of UTC (2026); the Sun moves 0.0008 degrees in that time
	const jd = date.getTime() / 86400000 + 2440587.5 + 69.2 / 86400;
	const T = ( jd - 2451545.0 ) / 36525;

	// Moon's mean arguments (Meeus 47.1 to 47.7)
	const Lp = norm( 218.3164477 + 481267.88123421 * T - 0.0015786 * T * T + T ** 3 / 538841 - T ** 4 / 65194000 );
	const D = norm( 297.8501921 + 445267.1114034 * T - 0.0018819 * T * T + T ** 3 / 545868 - T ** 4 / 113065000 );
	const M = norm( 357.5291092 + 35999.0502909 * T - 0.0001536 * T * T + T ** 3 / 24490000 );
	const Mp = norm( 134.9633964 + 477198.8675055 * T + 0.0087414 * T * T + T ** 3 / 69699 - T ** 4 / 14712000 );
	const F = norm( 93.2720950 + 483202.0175233 * T - 0.0036539 * T * T - T ** 3 / 3526000 + T ** 4 / 863310000 );
	const Om = norm( 125.0445479 - 1934.1362891 * T + 0.0020754 * T * T + T ** 3 / 467441 - T ** 4 / 60616000 );
	const E = 1 - 0.002516 * T - 0.0000074 * T * T;
	const A1 = 119.75 + 131.849 * T, A2 = 53.09 + 479264.290 * T, A3 = 313.45 + 481266.484 * T;

	let sl = 0, sr = 0, sb = 0;
	for ( const [ d, m, mp, f, cl, cr ] of LR ) {

		const arg = d * D + m * M + mp * Mp + f * F, e = m === 0 ? 1 : Math.abs( m ) === 1 ? E : E * E;
		sl += e * cl * sin( arg );
		sr += e * cr * cos( arg );

	}
	for ( const [ d, m, mp, f, cb ] of LB ) {

		const arg = d * D + m * M + mp * Mp + f * F, e = m === 0 ? 1 : Math.abs( m ) === 1 ? E : E * E;
		sb += e * cb * sin( arg );

	}
	sl += 3958 * sin( A1 ) + 1962 * sin( Lp - F ) + 318 * sin( A2 );
	sb += - 2235 * sin( Lp ) + 382 * sin( A3 ) + 175 * sin( A1 - F ) + 175 * sin( A1 + F ) + 127 * sin( Lp - Mp ) - 115 * sin( Lp + Mp );

	// Nutation in longitude, low accuracy (Meeus chapter 22), degrees
	const L0s = 280.4665 + 36000.7698 * T;
	const dPsi = ( - 17.20 * sin( Om ) - 1.32 * sin( 2 * L0s ) - 0.23 * sin( 2 * Lp ) + 0.21 * sin( 2 * Om ) ) / 3600;

	return { T, D, M, Mp, F, Om, E, dPsi, lamM: Lp + sl / 1e6, betM: sb / 1e6, distKm: 385000.56 + sr / 1000 };

}

// longitude and latitude on the Moon of the point straight under a body whose ecliptic longitude
// and latitude, seen from the Moon's centre plus 180 degrees, are lam and bet (Meeus 53)
function overhead( m, lam, bet ) {

	const { T, D, M, Mp, F, Om, E } = m;
	const I = 1.54242;
	const W = lam - m.dPsi - Om;
	const A = Math.atan2( sin( W ) * cos( bet ) * cos( I ) - sin( bet ) * sin( I ), cos( W ) * cos( bet ) ) / D2R;
	const l1 = norm( A - F );
	const b1 = Math.asin( - sin( W ) * cos( bet ) * sin( I ) - sin( bet ) * cos( I ) ) / D2R;

	// physical libration (Meeus 53, rho, sigma, tau), degrees
	const K1 = 119.75 + 131.849 * T, K2 = 72.56 + 20.186 * T;
	const rho = - 0.02752 * cos( Mp ) - 0.02245 * sin( F ) + 0.00684 * cos( Mp - 2 * F ) - 0.00293 * cos( 2 * F )
		- 0.00085 * cos( 2 * F - 2 * D ) - 0.00054 * cos( Mp - 2 * D ) - 0.00020 * sin( Mp + F ) - 0.00020 * cos( Mp + 2 * F )
		- 0.00020 * cos( Mp - F ) + 0.00014 * cos( Mp + 2 * F - 2 * D );
	const sigma = - 0.02816 * sin( Mp ) + 0.02244 * cos( F ) - 0.00682 * sin( Mp - 2 * F ) - 0.00279 * sin( 2 * F )
		- 0.00083 * sin( 2 * F - 2 * D ) + 0.00069 * sin( Mp - 2 * D ) + 0.00040 * cos( Mp + F ) - 0.00025 * sin( 2 * Mp )
		- 0.00023 * sin( Mp + 2 * F ) + 0.00020 * cos( Mp - F ) + 0.00019 * sin( Mp - F ) + 0.00013 * sin( Mp + 2 * F - 2 * D )
		- 0.00010 * cos( Mp - 3 * F );
	const tau = 0.02520 * E * sin( M ) + 0.00473 * sin( 2 * Mp - 2 * F ) - 0.00467 * sin( Mp ) + 0.00396 * sin( K1 )
		+ 0.00276 * sin( 2 * Mp - 2 * D ) + 0.00196 * sin( Om ) - 0.00183 * cos( Mp - F ) + 0.00115 * sin( Mp - 2 * D )
		- 0.00096 * sin( Mp - D ) + 0.00046 * sin( 2 * F - 2 * D ) - 0.00039 * sin( Mp - F ) - 0.00032 * sin( Mp - M - D )
		+ 0.00027 * sin( 2 * Mp - M - 2 * D ) + 0.00023 * sin( K2 ) - 0.00014 * sin( 2 * D ) + 0.00014 * cos( 2 * Mp - 2 * F )
		- 0.00012 * sin( Mp - 2 * F ) - 0.00012 * sin( 2 * Mp ) + 0.00011 * sin( 2 * Mp - 2 * M - 2 * D );
	const l2 = - tau + ( rho * cos( A ) + sigma * sin( A ) ) * Math.tan( b1 * D2R );
	const b2 = sigma * cos( A ) - rho * sin( A );

	let lon = norm( l1 + l2 );
	if ( lon > 180 ) lon -= 360;
	return { lat: b1 + b2, lon };

}

export function subsolarPoint( date = new Date() ) {

	const m = moon( date );
	const { T, Om } = m;

	// Sun: apparent longitude and distance (Meeus chapter 25, low accuracy)
	const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
	const Ms = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
	const C = ( 1.914602 - 0.004817 * T - 0.000014 * T * T ) * sin( Ms ) + ( 0.019993 - 0.000101 * T ) * sin( 2 * Ms ) + 0.000289 * sin( 3 * Ms );
	const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;
	const nu = Ms + C;
	const Rkm = 1.000001018 * ( 1 - e * e ) / ( 1 + e * cos( nu ) ) * AU_KM;
	const lamS = L0 + C - 0.00569 - 0.00478 * sin( Om );

	// The Sun as seen from the Moon's centre (Meeus 53, "heliocentric" longitude and latitude of the Moon)
	const lamH = lamS + 180 + m.distKm / Rkm * ( 180 / Math.PI ) * cos( m.betM ) * sin( lamS - m.lamM );
	const betH = m.distKm / Rkm * m.betM;
	return overhead( m, lamH, betH );

}

// The point on the Moon with the Earth straight overhead (the librations), and the distance
// between the two centres in km
export function subEarthPoint( date = new Date() ) {

	const m = moon( date );
	const p = overhead( m, m.lamM + m.dPsi, m.betM );
	return { lat: p.lat, lon: p.lon, distKm: m.distKm };

}

// both at once (the Moon's place is worked out a single time)
export function sunAndEarth( date = new Date() ) {

	const m = moon( date );
	const { T, Om } = m;
	const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
	const Ms = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
	const C = ( 1.914602 - 0.004817 * T - 0.000014 * T * T ) * sin( Ms ) + ( 0.019993 - 0.000101 * T ) * sin( 2 * Ms ) + 0.000289 * sin( 3 * Ms );
	const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;
	const Rkm = 1.000001018 * ( 1 - e * e ) / ( 1 + e * cos( Ms + C ) ) * AU_KM;
	const lamS = L0 + C - 0.00569 - 0.00478 * sin( Om );
	const lamH = lamS + 180 + m.distKm / Rkm * ( 180 / Math.PI ) * cos( m.betM ) * sin( lamS - m.lamM );
	const betH = m.distKm / Rkm * m.betM;
	const earth = overhead( m, m.lamM + m.dPsi, m.betM );
	return { sun: overhead( m, lamH, betH ), earth: { lat: earth.lat, lon: earth.lon, distKm: m.distKm } };

}
