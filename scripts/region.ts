// Shared geography for the data scripts. x = east, z = south, metres around the Bertoldsbrunnen.
export const CENTER = { lat: 47.99489, lon: 7.84986 };
export const KX = Math.cos((CENTER.lat * Math.PI) / 180) * 111320;
export const KZ = 110574;

/** Everything rendered: the explored island plus the unexplored city fading into the fog. */
export const BOX = { x0: -1300, x1: 1500, z0: -900, z1: 800 };

/**
 * The explored island: Altstadt, the Hauptbahnhof (west) and the Schlossberg up to the
 * Schlossbergturm (east). Systems apply only inside. Hand-drawn, organic on purpose.
 */
export const EXPLORED: [number, number][] = [
	[-760, -470], [-560, -560], [-330, -560], [-60, -620], [220, -580], [480, -470], [700, -330],
	[930, -210], [1060, -60], [1020, 120], [820, 210], [600, 420], [330, 560], [40, 620],
	[-260, 580], [-520, 430], [-640, 220], [-760, 10], [-1040, -160], [-1060, -340]
];
