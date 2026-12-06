// Where the Sun is, seen from the Moon: the selenographic longitude and latitude of the point
// on the Moon with the Sun straight overhead (the subsolar point), in the Moon's mean-Earth /
// polar-axis frame that LOLA and Diviner use.
//
// Method: J. Meeus, Astronomical Algorithms (2nd ed., 1998), chapter 53 (selenographic position
// of the Sun, with the optical and the main physical librations), using the low-accuracy Sun of
// chapter 25 and the main terms of the Moon from chapter 47. The Moon's own position only enters
// through a parallax of about 0.15 degrees, so a few terms are enough. Checked against NASA JPL
// Horizons (see tools/check_sun.mjs): agreement within a few hundredths of a degree.

const D2R = Math.PI / 180;
const sin = d => Math.sin( d * D2R );
const cos = d => Math.cos( d * D2R );
const norm = d => ( ( d % 360 ) + 360 ) % 360;
const AU_KM = 149597870.7;

export function subsolarPoint( date = new Date() ) {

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

	// Moon: main terms of longitude, latitude and distance (Meeus table 47.A and 47.B)
	const lamM = Lp + 6.288774 * sin( Mp ) + 1.274027 * sin( 2 * D - Mp ) + 0.658314 * sin( 2 * D )
		+ 0.213618 * sin( 2 * Mp ) - 0.185116 * E * sin( M ) - 0.114332 * sin( 2 * F );
	const betM = 5.128122 * sin( F ) + 0.280602 * sin( Mp + F ) + 0.277693 * sin( Mp - F ) + 0.173237 * sin( 2 * D - F );
	const distKm = 385000.56 - 20905.355 * cos( Mp ) - 3699.111 * cos( 2 * D - Mp ) - 2955.968 * cos( 2 * D ) - 569.925 * cos( 2 * Mp );

	// Nutation in longitude, low accuracy (Meeus chapter 22), degrees
	const L0s = 280.4665 + 36000.7698 * T;
	const dPsi = ( - 17.20 * sin( Om ) - 1.32 * sin( 2 * L0s ) - 0.23 * sin( 2 * Lp ) + 0.21 * sin( 2 * Om ) ) / 3600;

	// Sun: apparent longitude and distance (Meeus chapter 25, low accuracy)
	const L0 = 280.46646 + 36000.76983 * T + 0.0003032 * T * T;
	const Ms = 357.52911 + 35999.05029 * T - 0.0001537 * T * T;
	const C = ( 1.914602 - 0.004817 * T - 0.000014 * T * T ) * sin( Ms ) + ( 0.019993 - 0.000101 * T ) * sin( 2 * Ms ) + 0.000289 * sin( 3 * Ms );
	const e = 0.016708634 - 0.000042037 * T - 0.0000001267 * T * T;
	const nu = Ms + C;
	const Rkm = 1.000001018 * ( 1 - e * e ) / ( 1 + e * cos( nu ) ) * AU_KM;
	const lamS = L0 + C - 0.00569 - 0.00478 * sin( Om );

	// The Sun as seen from the Moon's centre (Meeus 53, "heliocentric" longitude and latitude of the Moon)
	const lamH = lamS + 180 + distKm / Rkm * ( 180 / Math.PI ) * cos( betM ) * sin( lamS - lamM );
	const betH = distKm / Rkm * betM;

	// optical libration with the Sun's direction (Meeus 53.1)
	const I = 1.54242;
	const W = lamH - dPsi - Om;
	const A = Math.atan2( sin( W ) * cos( betH ) * cos( I ) - sin( betH ) * sin( I ), cos( W ) * cos( betH ) ) / D2R;
	const l1 = norm( A - F );
	const b1 = Math.asin( - sin( W ) * cos( betH ) * sin( I ) - sin( betH ) * cos( I ) ) / D2R;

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
