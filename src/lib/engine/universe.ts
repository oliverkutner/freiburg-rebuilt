import { centroid, pointInPoly, polyArea, polylineLength, principalAxis, SegmentGrid, toRing } from './geo';
import type { Building, CityJSON, LandmarkId, Road, StyleIndex, TerrainJSON, Vec2 } from './types';
import { STYLE } from './types';

/**
 * The "universe" is every object any system can show: the OSM city plus pre-allocated slots for
 * signature features. All states index the same arrays, which is what makes transitions cheap.
 */
export interface Universe {
	/** Farthest point of the explored island from the Bertoldsbrunnen (m); drives transition timing. */
	radius: number;
	explored: Vec2[];
	inside: (x: number, z: number) => boolean;
	attribution: string;
	altstadt: Vec2[];
	buildings: Building[];
	roads: Road[];
	trams: Vec2[][];
	green: { id: string; kind: string; name?: string; ring: Vec2[]; area: number }[];
	water: { id: string; kind: string; width: number; pts?: Vec2[]; ring?: Vec2[] }[];
	trees: Vec2[];
	landmarks: Partial<Record<LandmarkId, { x: number; z: number; ring?: Vec2[] }>>;
	kjs: Vec2[];
	features: Record<string, FeatureZone>;
	discArea: number;
	buildingGrid: Map<number, number[]>;
	/** Every road segment, owner = road index; for "is this point on a carriageway" checks. */
	roadGrid: SegmentGrid;
	/** Scene-only data the engine never changes. */
	terrain: TerrainJSON;
	box: CityJSON['box'];
	rail: Vec2[][];
	funicular: Vec2[];
	places: CityJSON['places'];
	context: CityJSON['context'];
}

export interface FeatureZone {
	/** Buildings inside these rectangles are cleared when the feature is active. */
	clear: Rect[];
	/** Ground use for cleared lots. */
	lot: 'green' | 'plaza' | 'parking';
}

export interface Rect {
	c: Vec2;
	dir: Vec2;
	halfL: number;
	halfW: number;
}

const MAIN = new Set(['trunk', 'trunk_link', 'primary', 'primary_link', 'secondary', 'secondary_link', 'tertiary']);
const CAR = new Set([...MAIN, 'residential', 'unclassified', 'living_street', 'service']);
const PED = new Set(['pedestrian', 'footway', 'cycleway']);

export const GRID = 30;
export const gridKey = (ix: number, iz: number) => (ix + 500) * 2000 + (iz + 500);

export function rectRing({ c, dir, halfL, halfW }: Rect): Vec2[] {
	const n: Vec2 = [-dir[1], dir[0]];
	const p = (a: number, b: number): Vec2 => [c[0] + dir[0] * a + n[0] * b, c[1] + dir[1] * a + n[1] * b];
	return [p(-halfL, -halfW), p(halfL, -halfW), p(halfL, halfW), p(-halfL, halfW)];
}

export function inRect(x: number, z: number, r: Rect) {
	const dx = x - r.c[0], dz = z - r.c[1];
	const a = dx * r.dir[0] + dz * r.dir[1];
	const b = -dx * r.dir[1] + dz * r.dir[0];
	return Math.abs(a) <= r.halfL && Math.abs(b) <= r.halfW;
}

function slot(index: number, id: string, rect: Rect, feature: string, style: StyleIndex, h: number, roofH = 0): Building {
	let ring = rectRing(rect);
	if (polyArea(ring) < 0) ring = ring.reverse();
	return {
		index, id, type: 'feature', ring, holes: [], centroid: rect.c, area: Math.abs(polyArea(ring)),
		h: 0, roofH, historic: false, protected: false, feature, featureStyle: style, featureH: h,
		mainRoadDist: Infinity, mainRoad: -1, kjsDist: Infinity
	};
}

const isClosed = (pts: Vec2[]) => pts.length > 3 && Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 0.5;

export function buildUniverse(city: CityJSON): Universe {
	const roads: Road[] = city.roads.map((r, index) => {
		const pts = toRing(r.pts);
		const area = !!r.area || isClosed(pts);
		return {
			index, id: r.id, kind: r.kind, name: r.name, width: r.width, pts,
			length: polylineLength(pts), area,
			car: CAR.has(r.kind) && !r.noCars && !area,
			main: MAIN.has(r.kind) && !r.noCars && !area,
			pedestrian: PED.has(r.kind) || !!r.noCars,
			tram: false
		};
	});

	const tramGrid = new SegmentGrid(25);
	city.trams.forEach((t, i) => {
		const pts = toRing(t.pts);
		for (let k = 1; k < pts.length; k++) tramGrid.add(pts[k - 1], pts[k], i);
	});
	const roadGrid = new SegmentGrid(20);
	for (const r of roads) {
		for (let i = 1; i < r.pts.length; i++) roadGrid.add(r.pts[i - 1], r.pts[i], r.index);
		const near = r.pts.filter(([x, z]) => tramGrid.nearest(x, z, 6).d < 4).length;
		r.tram = near >= Math.max(2, r.pts.length * 0.5);
	}

	const mainGrid = new SegmentGrid(25);
	const kjsGrid = new SegmentGrid(25);
	const kjsPts: Vec2[] = [];
	for (const r of roads) {
		for (let i = 1; i < r.pts.length; i++) {
			if (r.main) mainGrid.add(r.pts[i - 1], r.pts[i], r.index);
			if (r.name === 'Kaiser-Joseph-Straße') kjsGrid.add(r.pts[i - 1], r.pts[i], r.index);
		}
		if (r.name === 'Kaiser-Joseph-Straße') kjsPts.push(...r.pts);
	}
	const kjsAxis = principalAxis(kjsPts.length ? kjsPts : [[0, -300], [0, 300]]);
	const kjs: Vec2[] = [-1, 1].map((s): Vec2 => [
		kjsAxis.c[0] + kjsAxis.major[0] * kjsAxis.halfL * s,
		kjsAxis.c[1] + kjsAxis.major[1] * kjsAxis.halfL * s
	]);
	if (kjs[0][1] > kjs[1][1]) kjs.reverse(); // north → south

	// Drop duplicate OSM outer ways that coincide with a multipolygon relation (prevents coplanar wall z-fighting).
	const holed = city.buildings
		.filter((b) => (b.holes?.length ?? 0) > 0)
		.map((b) => ({ c: centroid(toRing(b.poly)), area: b.area }));
	const rawBuildings = city.buildings.filter((b) => {
		if ((b.holes?.length ?? 0) > 0 || b.landmark || b.protected) return true;
		const c = centroid(toRing(b.poly));
		return !holed.some((h) => Math.hypot(h.c[0] - c[0], h.c[1] - c[1]) < 1.5 && Math.abs(h.area - b.area) < Math.max(20, h.area * 0.03));
	});

	const buildings: Building[] = rawBuildings.map((b, index) => {
		const ring = toRing(b.poly);
		let mainRoadDist = Infinity, mainRoad = -1, kjsDist = Infinity;
		for (const [x, z] of [...ring, centroid(ring)]) {
			const m = mainGrid.nearest(x, z, 60);
			if (m.d < mainRoadDist) { mainRoadDist = m.d; mainRoad = m.owner; }
			kjsDist = Math.min(kjsDist, kjsGrid.nearest(x, z, 60).d);
		}
		return {
			index, id: b.id, name: b.name, type: b.type, ring, holes: (b.holes ?? []).map(toRing),
			centroid: centroid(ring), area: b.area, h: b.h, roofH: b.roofH, historic: !!b.historic,
			protected: !!b.protected, landmark: b.landmark as LandmarkId | undefined,
			mainRoadDist, mainRoad, kjsDist
		};
	});

	const landmarks: Universe['landmarks'] = {};
	for (const [k, v] of Object.entries(city.landmarks))
		landmarks[k as LandmarkId] = { x: v.x, z: v.z, ring: v.poly ? toRing(v.poly) : undefined };

	// ---- signature-feature slots (see README: "Signature features")
	const features: Record<string, FeatureZone> = {};
	const m = landmarks.muenster ?? { x: 232, z: -72 };
	const north: Vec2 = [0, -1];
	const east: Vec2 = [1, 0];

	// Palace axis (precedent: Karlsruhe 1715). U-shaped palace north of the Altstadt, a formal
	// garden axis running south and ending at the Münster.
	const palaceZ = -430;
	const axisRect: Rect = { c: [m.x, (palaceZ + 40 + m.z - 60) / 2], dir: north, halfL: Math.abs(palaceZ + 40 - (m.z - 60)) / 2, halfW: 34 };
	const palaceRects: Rect[] = [
		{ c: [m.x, palaceZ], dir: east, halfL: 85, halfW: 13 },
		{ c: [m.x - 72, palaceZ + 38], dir: north, halfL: 30, halfW: 12 },
		{ c: [m.x + 72, palaceZ + 38], dir: north, halfL: 30, halfW: 12 }
	];
	features['palace-axis'] = {
		clear: [axisRect, ...palaceRects.map((r) => ({ ...r, halfL: r.halfL + 12, halfW: r.halfW + 12 }))],
		lot: 'green'
	};

	// Megaproject (precedent: Dubai Downtown). Supertall tower on a podium west of the ring road.
	const mega: Rect = { c: [-390, -40], dir: east, halfL: 22, halfW: 22 };
	const podium: Rect = { c: [-390, -40], dir: east, halfL: 70, halfW: 48 };
	features['megaproject'] = { clear: [{ ...podium, halfL: 82, halfW: 60 }], lot: 'plaza' };

	// Parade boulevard (precedent: Karl-Marx-Allee, Berlin). Kaiser-Joseph-Straße widened to ~60 m.
	const kjsDir: Vec2 = [kjs[1][0] - kjs[0][0], kjs[1][1] - kjs[0][1]];
	const kjsLen = Math.hypot(kjsDir[0], kjsDir[1]);
	kjsDir[0] /= kjsLen; kjsDir[1] /= kjsLen;
	features['parade-boulevard'] = { clear: [], lot: 'plaza' };
	const tribune = (side: number): Rect => ({
		c: [-kjsDir[1] * 34 * side + kjsDir[0] * -40, kjsDir[0] * 34 * side + kjsDir[1] * -40],
		dir: kjsDir, halfL: 45, halfW: 5
	});

	features['skyline-cluster'] = { clear: [], lot: 'plaza' };
	features['green-corridors'] = { clear: [], lot: 'green' };

	let i = buildings.length;
	buildings.push(slot(i++, 'feature/palace-main', palaceRects[0], 'palace-axis', STYLE.baroque, 24, 7));
	buildings.push(slot(i++, 'feature/palace-west', palaceRects[1], 'palace-axis', STYLE.baroque, 20, 6));
	buildings.push(slot(i++, 'feature/palace-east', palaceRects[2], 'palace-axis', STYLE.baroque, 20, 6));
	buildings.push(slot(i++, 'feature/mega-podium', podium, 'megaproject', STYLE.glass, 22));
	buildings.push(slot(i++, 'feature/mega-tower', mega, 'megaproject', STYLE.glass, 330));
	buildings.push(slot(i++, 'feature/tribune-w', tribune(1), 'parade-boulevard', STYLE.plattenbau, 7));
	buildings.push(slot(i, 'feature/tribune-e', tribune(-1), 'parade-boulevard', STYLE.plattenbau, 7));

	const buildingGrid = new Map<number, number[]>();
	for (const b of buildings) {
		let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
		for (const [x, z] of b.ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
		for (let ix = Math.floor(x0 / GRID); ix <= Math.floor(x1 / GRID); ix++)
			for (let iz = Math.floor(z0 / GRID); iz <= Math.floor(z1 / GRID); iz++) {
				const k = gridKey(ix, iz);
				let l = buildingGrid.get(k);
				if (!l) buildingGrid.set(k, (l = []));
				l.push(b.index);
			}
	}

	linkOverlaps(buildings, buildingGrid);

	const explored = toRing(city.explored);
	return {
		radius: city.radius,
		explored,
		inside: (x, z) => pointInPoly(x, z, explored),
		attribution: city.attribution,
		altstadt: toRing(city.altstadt),
		buildings,
		roads,
		trams: city.trams.map((t) => toRing(t.pts)),
		green: city.green.map((g) => ({ id: g.id, kind: g.kind, name: g.name, ring: toRing(g.poly), area: g.area })),
		water: city.water.map((w) => ({
			id: w.id, kind: w.kind, width: w.width ?? 2,
			pts: w.pts ? toRing(w.pts) : undefined, ring: w.poly ? toRing(w.poly) : undefined
		})),
		trees: toRing(city.trees),
		landmarks,
		kjs,
		features,
		discArea: Math.abs(polyArea(explored)),
		buildingGrid,
		roadGrid,
		terrain: city.terrain,
		box: city.box,
		rail: city.rail.map(toRing),
		funicular: toRing(city.funicular),
		places: city.places,
		context: city.context
	};
}

/** Share of `a`'s footprint (sampled on a 1.5 m grid) that also lies inside `b`. */
function coverage(a: Building, b: Building) {
	let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
	for (const [x, z] of a.ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
	let tot = 0, hit = 0;
	for (let x = x0 + 0.75; x < x1; x += 1.5)
		for (let z = z0 + 0.75; z < z1; z += 1.5)
			if (pointInPoly(x, z, a.ring)) {
				tot++;
				if (pointInPoly(x, z, b.ring)) hit++;
			}
	return tot ? hit / tot : 0;
}

/**
 * Find footprints that physically overlap, so the engine can keep them consistent: OSM sometimes maps a
 * building:part inside its parent, and generated feature buildings (parade tribunes, palace wings, the
 * megaproject podium) are laid over existing houses. Left alone, each copy got its own fate and the
 * meshes intersected (a kept gabled house poking through a new slab).
 */
function linkOverlaps(buildings: Building[], grid: Map<number, number[]>) {
	const seen = new Set<number>();
	for (const a of buildings) {
		seen.clear();
		let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
		for (const [x, z] of a.ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
		for (let ix = Math.floor(x0 / GRID); ix <= Math.floor(x1 / GRID); ix++)
			for (let iz = Math.floor(z0 / GRID); iz <= Math.floor(z1 / GRID); iz++)
				for (const j of grid.get(gridKey(ix, iz)) ?? []) seen.add(j);
		for (const j of seen) {
			const b = buildings[j];
			if (b === a || a.feature) continue;
			// Cheap reject: neighbours that only share a party wall have no vertex strictly inside the other.
			if (!a.ring.some(([x, z]) => pointInPoly(x, z, b.ring)) && !pointInPoly(a.centroid[0], a.centroid[1], b.ring)) continue;
			const c = coverage(a, b);
			if (b.feature) {
				if (c >= 0.2) (a.underFeatures ??= []).push(b.index);
			} else if (b.area > a.area && c >= 0.5 && (a.nestedIn === undefined || buildings[a.nestedIn].area > b.area)) {
				a.nestedIn = b.index; // smallest enclosing parent wins
			}
		}
	}
}
