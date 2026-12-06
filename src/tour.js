// The guided tour: a few stops that set the map up and say what is on screen.
// Each stop: title, text (plain words; facts as cited on the page and in SOURCES.md), and what to set:
//   mode     what to color the map by (a value of the "Color the map by" menu)
//   view     'top' for the opening view, or { lat, lon, widthKm } to fly to a place
//   sun      'hand' (the plain viewing light), 'now' (the real Sun at this minute) or 'play' (run the clock)
//   shadows  true to cast true shadows
//   pin      id of a pin to open (sites.js)
//   ice      true to show the rings for ice seen from orbit (ice-seen.js)
//   read     [ lat, lon ] of a spot to read, as if clicked

export const TOUR = [
	{
		title: 'The south pole of the Moon',
		text: 'This is the Moon from 80 degrees south to the pole, about 600 km across, built from NASA measurements. The bright blue ground is where a NASA temperature model says water ice can last close to the surface. It shows where ice can survive, not proof that ice is there.',
		mode: 'point:ice', view: 'top', sun: 'hand', shadows: false,
	},
	{
		title: 'Ground the Sun never reaches',
		text: 'Shackleton crater sits almost on the pole. Its floor is in permanent shadow (blue): the Sun never climbs high enough to reach it, so it stays far colder than the ground around it. Its rim, a few kilometres away, is in sunlight much of the time. Cold dark ground next to sunlit ground is why missions aim here.',
		mode: 'point:psr', view: { lat: - 89.67, lon: 129.78, widthKm: 34 }, sun: 'hand', shadows: false,
	},
	{
		title: 'Watch a month of real shadows',
		text: 'These are the true shadows, worked out on this page from the heights of the ground and the real position of the Sun. At the pole the Sun circles the horizon once a month and never rises more than about 1.6 degrees, so the shadows are long and always moving. Press Pause to stop the clock.',
		mode: 'point:terrain', view: { lat: - 89.2, lon: 150, widthKm: 110 }, sun: 'play', shadows: true,
	},
	{
		title: 'Where water was measured',
		text: 'In 2009 NASA crashed the LCROSS spacecraft into permanently shadowed ground in Cabeus crater on purpose and studied the plume. It held water: about 5.6% of the soil by mass, give or take 2.9% (Colaprete et al. 2010). The map is colored by the hottest temperature of the year; ice blue ground stays under 110 K all year.',
		mode: 'point:tmax', view: { lat: - 84.68, lon: - 48.7, widthKm: 60 }, sun: 'hand', shadows: false, pin: 'lcross-imp-centaur',
	},
	{
		title: 'Ice seen at the surface',
		text: 'In 2018 a team found the signature of water ice in the faint light reflected off the floors of permanently shadowed craters, using the Moon Mineralogy Mapper on the Chandrayaan-1 orbiter (Li et al. 2018). Each ring is a shadowed region where that ice was seen; bigger rings hold more detections. A ring marks the middle of its region, not the icy spots themselves. Click one for its numbers.',
		mode: 'point:psr', view: 'top', sun: 'hand', shadows: false, ice: true,
	},
	{
		title: 'Hydrogen seen from orbit',
		text: 'Lunar Prospector counted neutrons from orbit in 1998 and 1999 and found more hydrogen toward the poles. Hydrogen is a sign of water, but each reading blends ground tens of kilometres across, so this layer shows regions, not single craters.',
		mode: 'point:hydrogen', view: 'top', sun: 'hand', shadows: false,
	},
	{
		title: 'Where missions are going',
		text: 'Green pins are landings, red rings are spacecraft crashed on purpose, dashed yellow pins are planned landings, and purple diamonds are the regions NASA is weighing for the Artemis III crewed landing. Click a pin for its story and its source. Pins marked approximate say why.',
		mode: 'point:sun', view: { lat: - 85.6, lon: 25, widthKm: 150 }, sun: 'hand', shadows: false,
	},
	{
		title: 'Read any spot yourself',
		text: 'Click anywhere on the ground. The panel on the right shows that spot\'s numbers, the skyline around it with the paths of the Sun and the Earth, and how long its longest night is. This ridge near Shackleton is one of the best-lit places on the map. Try Measure for distances and Find sites to rank areas. That is the tour.',
		mode: 'point:sun', view: { lat: - 89.45, lon: 222.69, widthKm: 16 }, sun: 'hand', shadows: false, read: [ - 89.45, 222.69 ],
	},
];
