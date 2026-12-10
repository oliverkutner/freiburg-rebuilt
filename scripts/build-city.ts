// Projects /data/osm/*.geojson into local metres around Bertoldsbrunnen and writes static/city.json.
// x = east, z = south (three.js convention: -z is north). Run: bun scripts/build-city.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { BOX, CENTER, EXPLORED, KX, KZ } from './region.ts';

type LonLat = [number, number];
type P = [number, number];
const proj = ([lon, lat]: LonLat): P => [(lon - CENTER.lon) * KX, -(lat - CENTER.lat) * KZ];
const r1 = (v: number) => Math.round(v * 10) / 10;
const flat = (pts: P[]) => pts.flatMap(([x, z]) => [r1(x), r1(z)]);

const read = (name: string) =>
	JSON.parse(readFileSync(`data/osm/${name}.geojson`, 'utf8')).features as {
		properties: Record<string, string>;
		geometry: { type: string; coordinates: any };
	}[];

// Old town inside the medieval ring (Rotteckring, Friedrichring, Leopoldring, Schlossbergring,
// Wallstraße, Werthmannstraße). Hand-traced, intentionally coarse.
const ALTSTADT: P[] = (
	[
		[7.8459, 47.9978], [7.853, 47.9988], [7.8582, 47.9968], [7.857, 47.993], [7.8547, 47.9918],
		[7.85, 47.9915], [7.8478, 47.9928], [7.8452, 47.9932], [7.8456, 47.9955]
	] as LonLat[]
).map(proj);

const LANDMARKS: Record<string, RegExp> = {
	muenster: /^Münster Unserer Lieben Frau$/,
	martinstor: /^Martinstor$/,
	schwabentor: /^Schwabentor$/,
	kaufhaus: /^Historisches Kaufhaus$/,
	rathaus: /^Altes Rathaus$/,
	bertoldsbrunnen: /^Bertoldsbrunnen$/
};
// Never transformed by any system: memorial sites and the synagogue.
const PROTECTED = /Synagoge|Mahnmal|Dokumentationszentrum|Gedenk/;

function inPoly(p: P, poly: P[]) {
	let c = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const [xi, zi] = poly[i], [xj, zj] = poly[j];
		if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c;
	}
	return c;
}
function area(poly: P[]) {
	let a = 0;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++)
		a += (poly[j][0] + poly[i][0]) * (poly[j][1] - poly[i][1]);
	return a / 2;
}
function centroid(poly: P[]): P {
	let x = 0, z = 0;
	for (const p of poly) { x += p[0]; z += p[1]; }
	return [x / poly.length, z / poly.length];
}
const len = (p: P) => Math.hypot(p[0], p[1]);
const open = (ring: P[]) =>
	ring.length > 1 && ring[0][0] === ring.at(-1)![0] && ring[0][1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;

function hull(pts: P[]): P[] {
	const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const cross = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
	const lo: P[] = [], hi: P[] = [];
	for (const q of p) { while (lo.length >= 2 && cross(lo.at(-2)!, lo.at(-1)!, q) <= 0) lo.pop(); lo.push(q); }
	for (const q of p.reverse()) { while (hi.length >= 2 && cross(hi.at(-2)!, hi.at(-1)!, q) <= 0) hi.pop(); hi.push(q); }
	return [...lo.slice(0, -1), ...hi.slice(0, -1)];
}
// Clip regions are convex and wound so that "inside" is left of every edge (same as the old disc).
const orient = (poly: P[]) => (area(poly) < 0 ? poly : [...poly].reverse()); // same winding as the old disc
const REGION = orient(hull(EXPLORED));
const BOXPOLY = orient([[BOX.x0, BOX.z0], [BOX.x1, BOX.z0], [BOX.x1, BOX.z1], [BOX.x0, BOX.z1]]);
const inRegion = (p: P) => inPoly(p, REGION);
const inBox = (p: P) => p[0] >= BOX.x0 && p[0] <= BOX.x1 && p[1] >= BOX.z0 && p[1] <= BOX.z1;
// Sutherland–Hodgman against a convex polygon.
function clipPoly(subject: P[], CLIP: P[] = REGION): P[] {
	let out = subject;
	for (let i = 0; i < CLIP.length && out.length; i++) {
		const a = CLIP[i], b = CLIP[(i + 1) % CLIP.length];
		const inside = (p: P) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) >= 0;
		const hit = (p: P, q: P): P => {
			const a1 = b[1] - a[1], b1 = a[0] - b[0], c1 = a1 * a[0] + b1 * a[1];
			const a2 = q[1] - p[1], b2 = p[0] - q[0], c2 = a2 * p[0] + b2 * p[1];
			const d = a1 * b2 - a2 * b1;
			return [(b2 * c1 - b1 * c2) / d, (a1 * c2 - a2 * c1) / d];
		};
		const input = out;
		out = [];
		for (let k = 0; k < input.length; k++) {
			const cur = input[k], prev = input[(k + input.length - 1) % input.length];
			if (inside(cur)) {
				if (!inside(prev)) out.push(hit(prev, cur));
				out.push(cur);
			} else if (inside(prev)) out.push(hit(prev, cur));
		}
	}
	return out;
}
function clipLine(pts: P[], isIn: (p: P) => boolean = inRegion): P[][] {
	const parts: P[][] = [];
	let cur: P[] = [];
	const edge = (a: P, b: P): P => {
		let lo = 0, hi = 1;
		for (let i = 0; i < 30; i++) {
			const m = (lo + hi) / 2;
			const p: P = [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m];
			if (isIn(p) === isIn(a)) lo = m; else hi = m;
		}
		return [a[0] + (b[0] - a[0]) * lo, a[1] + (b[1] - a[1]) * lo];
	};
	for (let i = 0; i < pts.length; i++) {
		const p = pts[i], inside = isIn(p);
		if (i > 0) {
			const q = pts[i - 1], qin = isIn(q);
			if (inside && !qin) cur.push(edge(q, p));
			if (!inside && qin) { cur.push(edge(q, p)); parts.push(cur); cur = []; }
		}
		if (inside) cur.push(p);
	}
	if (cur.length) parts.push(cur);
	return parts.filter((p) => p.length > 1);
}
function hash(s: string) {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	return ((h >>> 0) % 10000) / 10000;
}

// ---- buildings: whole footprints, assigned by centroid. Explored ones feed the engine; the rest
// is static context that fades into the fog of the unexplored map.
const SKIP_BUILDING = new Set(['roof', 'construction', 'ruins', 'no', 'carport']);
const buildings: any[] = [];
const ctxBuildings: any[] = [];
const landmarks: Record<string, any> = {};
for (const f of read('buildings')) {
	const t = f.properties;
	if (SKIP_BUILDING.has(t.building) || t['building:part']) continue;
	if (t.layer?.startsWith('-') || t.location === 'underground') continue;
	const polys: LonLat[][][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
	for (const [pi, rings] of polys.entries()) {
		let outer = open(rings[0].map(proj));
		if (outer.length < 3) continue;
		if (area(outer) < 0) outer = outer.reverse();
		const a = area(outer);
		if (a < 8) continue;
		const c = centroid(outer);
		const explored = inRegion(c);
		if (!explored && (!inBox(c) || a < 20)) continue;
		const holes = rings.slice(1).map((r) => open(r.map(proj))).map((r) => (area(r) > 0 ? r.reverse() : r));
		const levels = parseFloat(t['building:levels']);
		const tagH = parseFloat(t.height);
		const roofShape = t['roof:shape'];
		const id = t.id + (pi ? `#${pi}` : '');
		const jitter = hash(id);
		let h: number;
		if (!isNaN(tagH)) h = tagH;
		else if (!isNaN(levels)) h = levels * 3.3 + 0.5;
		else if (/garage|garages|shed|service|kiosk/.test(t.building)) h = 3 + jitter;
		else if (t.building === 'house') h = 8 + jitter * 3;
		else if (t.building === 'church') h = 22;
		else h = 10 + jitter * 7;
		const historic = inPoly(c, ALTSTADT) || !!t.historic;
		const pitched = roofShape ? !/flat/.test(roofShape) : (historic || t.building === 'house') && a < 900;
		const roofH = pitched ? Math.min(8, Math.max(2.5, Math.sqrt(a) * 0.3)) : 0;
		const wallH = r1(!isNaN(tagH) && roofH ? Math.max(3, h - roofH) : h);
		if (!explored) {
			ctxBuildings.push({ id, poly: flat(outer), h: wallH, roofH: r1(roofH), ...(historic ? { historic: 1 } : {}) });
			continue;
		}
		const name = t.name;
		const landmark = name && Object.entries(LANDMARKS).find(([, re]) => re.test(name))?.[0];
		const b = {
			id,
			name,
			type: t.building,
			poly: flat(outer),
			...(holes.length ? { holes: holes.map(flat) } : {}),
			h: wallH,
			roofH: r1(roofH),
			historic: historic ? 1 : 0,
			...(landmark ? { landmark } : {}),
			...(name && PROTECTED.test(name) ? { protected: 1 } : {}),
			area: Math.round(a)
		};
		if (landmark) landmarks[landmark] = { x: r1(c[0]), z: r1(c[1]), poly: b.poly, id };
		buildings.push(b);
	}
}

const outside = (p: P) => inBox(p) && !inRegion(p);

// ---- roads
const ROAD_WIDTH: Record<string, number> = {
	trunk: 18, trunk_link: 8, primary: 14, primary_link: 7, secondary: 11, secondary_link: 6,
	tertiary: 9, residential: 7, unclassified: 6.5, living_street: 6, pedestrian: 12, service: 4.5,
	cycleway: 2.5, footway: 2.2, path: 1.8, steps: 2.2, track: 3
};
const CTX_ROADS = /^(trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian)(_link)?$/;
const roads: any[] = [];
const ctxRoads: any[] = [];
for (const f of read('roads')) {
	const t = f.properties;
	if (!(t.highway in ROAD_WIDTH) || f.geometry.type !== 'LineString') continue;
	if (t.tunnel === 'yes' || t.tunnel === 'building_passage' || t.indoor === 'yes' || t.layer?.startsWith('-')) continue;
	const w = parseFloat(t.width);
	const width = !isNaN(w) && w > 1 && w < 40 ? w : ROAD_WIDTH[t.highway];
	const pts = f.geometry.coordinates.map(proj);
	// Hill paths only where they matter (the Schlossberg); elsewhere they are noise.
	const minor = /^(path|steps|track)$/.test(t.highway);
	const noCars = [t.motor_vehicle, t.motorcar, t.vehicle, t.access].some((v) => v === 'no' || v === 'private') || t.psv === 'designated';
	for (const part of clipLine(pts))
		roads.push({
			id: t.id,
			kind: minor ? 'footway' : t.highway,
			...(t.name ? { name: t.name } : {}),
			width,
			...(t.area === 'yes' ? { area: 1 } : {}),
			...(noCars ? { noCars: 1 } : {}),
			pts: flat(part)
		});
	if (CTX_ROADS.test(t.highway) && t.area !== 'yes')
		for (const part of clipLine(pts, outside)) ctxRoads.push({ w: width, pts: flat(part) });
}

// ---- rail: trams (main lines only), mainline tracks at the Hauptbahnhof, the Schlossbergbahn
const trams: any[] = [];
const ctxTrams: number[][] = [];
for (const f of read('trams')) {
	if (f.geometry.type !== 'LineString' || f.properties.service === 'siding' || f.properties.tunnel === 'yes') continue;
	const pts = f.geometry.coordinates.map(proj);
	for (const part of clipLine(pts)) trams.push({ id: f.properties.id, pts: flat(part) });
	for (const part of clipLine(pts, outside)) ctxTrams.push(flat(part));
}
const rail: number[][] = [];
let funicular: number[] = [];
for (const f of read('rail')) {
	const t = f.properties;
	if (f.geometry.type !== 'LineString' || t.tunnel === 'yes') continue;
	const pts: P[] = f.geometry.coordinates.map(proj);
	if (t.railway === 'funicular') {
		if (t.name === 'Schlossbergbahn') funicular = funicular.concat(flat(funicular.length ? pts.slice(1) : pts));
		continue;
	}
	if (t.service === 'siding' || t.service === 'yard' || t.usage === 'industrial') continue;
	for (const part of clipLine(pts, inBox)) rail.push(flat(part));
}

// ---- green
const green: any[] = [];
const ctxGreen: any[] = [];
for (const f of read('green')) {
	const t = f.properties;
	const polys: LonLat[][][] = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.type === 'MultiPolygon' ? f.geometry.coordinates : [];
	const kind = t.leisure || t.landuse || t.natural;
	for (const rings of polys) {
		const full = open(rings[0].map(proj));
		let poly = clipPoly(full);
		if (poly.length >= 3) {
			if (area(poly) < 0) poly = poly.reverse();
			if (area(poly) >= 15) green.push({ id: t.id, kind, ...(t.name ? { name: t.name } : {}), poly: flat(poly), area: Math.round(area(poly)) });
		}
		let cpoly = clipPoly(full, BOXPOLY);
		if (cpoly.length < 3) continue;
		if (area(cpoly) < 0) cpoly = cpoly.reverse();
		if (area(cpoly) >= 200 && !full.every(inRegion)) ctxGreen.push({ kind, poly: flat(cpoly) });
	}
}

// ---- water: Bächle (drain), canals/streams, Dreisam, ponds
const water: any[] = [];
const ctxWater: any[] = [];
for (const f of read('water')) {
	const t = f.properties;
	if (t.tunnel === 'culvert' || t.tunnel === 'yes' || t.layer?.startsWith('-')) continue;
	if (f.geometry.type === 'LineString') {
		const width = t.waterway === 'river' ? 22 : t.waterway === 'drain' ? 0.5 : t.waterway === 'canal' ? 5 : 2.5;
		const pts = f.geometry.coordinates.map(proj);
		for (const part of clipLine(pts))
			water.push({ id: t.id, kind: t.waterway === 'drain' ? 'baechle' : t.waterway, ...(t.name ? { name: t.name } : {}), width, pts: flat(part) });
		if (t.waterway !== 'drain') for (const part of clipLine(pts, outside)) ctxWater.push({ w: width, pts: flat(part) });
	} else if (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon') {
		const rings: LonLat[][] = f.geometry.type === 'Polygon' ? f.geometry.coordinates : f.geometry.coordinates[0];
		const full = open(rings[0].map(proj));
		let poly = clipPoly(full);
		if (poly.length >= 3) {
			if (area(poly) < 0) poly = poly.reverse();
			water.push({ id: t.id, kind: 'area', ...(t.name ? { name: t.name } : {}), poly: flat(poly) });
		}
		let cpoly = clipPoly(full, BOXPOLY);
		if (cpoly.length >= 3 && !full.every(inRegion)) ctxWater.push({ poly: flat(area(cpoly) < 0 ? cpoly.reverse() : cpoly) });
	}
}

// ---- trees & landmark points
const trees: number[] = [];
const ctxTrees: number[] = [];
for (const f of read('trees')) {
	const p = proj(f.geometry.coordinates);
	if (inRegion(p)) trees.push(r1(p[0]), r1(p[1]));
	else if (inBox(p)) ctxTrees.push(r1(p[0]), r1(p[1]));
}
const memorials: number[] = [];
for (const f of read('landmarks')) {
	const t = f.properties;
	if (f.geometry.type === 'Point' && t.historic === 'memorial') {
		const p = proj(f.geometry.coordinates);
		if (inRegion(p)) memorials.push(r1(p[0]), r1(p[1]));
	}
	if (t.name && LANDMARKS.bertoldsbrunnen.test(t.name) && f.geometry.type === 'Polygon') {
		const c = centroid(open(f.geometry.coordinates[0].map(proj)));
		landmarks.bertoldsbrunnen = { x: r1(c[0]), z: r1(c[1]) };
	}
	if (t.name && LANDMARKS.schwabentor.test(t.name) && !landmarks.schwabentor && f.geometry.type === 'Polygon') {
		const c = centroid(open(f.geometry.coordinates[0].map(proj)));
		landmarks.schwabentor = { x: r1(c[0]), z: r1(c[1]) };
	}
}
landmarks.bertoldsbrunnen ??= { x: 0, z: 0 };

// ---- named places for the map labels (first OSM match wins)
const PLACES: { name: string; label?: string; kind: 'landmark' | 'place' | 'transit' | 'hill'; layers: string[]; test: (t: Record<string, string>) => boolean }[] = [
	{ name: 'Münster', kind: 'landmark', layers: ['buildings'], test: (t) => LANDMARKS.muenster.test(t.name ?? '') },
	{ name: 'Martinstor', kind: 'landmark', layers: ['buildings', 'landmarks'], test: (t) => t.name === 'Martinstor' },
	{ name: 'Schwabentor', kind: 'landmark', layers: ['buildings', 'landmarks'], test: (t) => t.name === 'Schwabentor' },
	{ name: 'Hauptbahnhof', kind: 'transit', layers: ['buildings'], test: (t) => t.name === 'Hauptbahnhof' && t.building === 'train_station' },
	{ name: 'Schlossbergturm', kind: 'landmark', layers: ['landmarks'], test: (t) => t.name === 'Schlossbergturm' },
	{ name: 'Alte Universität', kind: 'place', layers: ['buildings'], test: (t) => t.name === 'Alte Universität' },
	{ name: 'Kollegiengebäude I', label: 'Universität · KG I', kind: 'place', layers: ['buildings'], test: (t) => t.name === 'Kollegiengebäude I' },
	{ name: 'Universitätsbibliothek', kind: 'place', layers: ['buildings'], test: (t) => t.name === 'Universitätsbibliothek' },
	{ name: 'Stadtgarten', kind: 'place', layers: ['green'], test: (t) => t.name === 'Stadtgarten' },
	{ name: 'Colombipark', kind: 'place', layers: ['green'], test: (t) => t.name === 'Colombipark' },
	{ name: 'Herz-Jesu-Kirche', kind: 'landmark', layers: ['buildings'], test: (t) => t.name === 'Herz-Jesu-Kirche' }
];
const places: { name: string; kind: string; x: number; z: number }[] = [];
for (const pl of PLACES) {
	let hit: P | null = null;
	for (const layer of pl.layers) {
		for (const f of read(layer)) {
			if (!pl.test(f.properties)) continue;
			const g = f.geometry;
			const ring: LonLat[] = g.type === 'Point' ? [g.coordinates] : g.type === 'Polygon' ? g.coordinates[0] : g.type === 'MultiPolygon' ? g.coordinates[0][0] : g.coordinates;
			hit = centroid(ring.map(proj));
			break;
		}
		if (hit) break;
	}
	if (hit) places.push({ name: pl.label ?? pl.name, kind: pl.kind, x: r1(hit[0]), z: r1(hit[1]) });
	else console.warn(`place not found: ${pl.name}`);
}
if (funicular.length >= 4) {
	const n = funicular.length / 2, mid = Math.floor(n / 2);
	places.push({ name: 'Schlossbergbahn', kind: 'transit', x: funicular[mid * 2], z: funicular[mid * 2 + 1] });
}
places.push({ name: 'Schlossberg', kind: 'hill', x: 760, z: 40 });
places.push({ name: 'Kanonenplatz', kind: 'place', x: 640, z: 67.5 });
places.push({ name: 'Wiwilíbrücke', kind: 'landmark', x: -729.5, z: -122.8 });

// ---- terrain: EU-DEM grid, lightly smoothed (the 25 m DEM carries roof/canopy noise in the flat Altstadt)
const T = JSON.parse(readFileSync('data/terrain.json', 'utf8'));
let th: number[] = T.h;
for (let pass = 0; pass < 2; pass++) {
	const o = th.slice();
	for (let j = 1; j < T.nz - 1; j++)
		for (let i = 1; i < T.nx - 1; i++) {
			let s = 0;
			for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) s += th[(j + dj) * T.nx + i + di] * (di || dj ? 1 : 4);
			o[j * T.nx + i] = s / 12;
		}
	th = o;
}
const i0 = Math.round(-T.x0 / T.step), j0 = Math.round(-T.z0 / T.step), ref = th[j0 * T.nx + i0];
const terrain = { attribution: T.attribution, ref: T.ref, x0: T.x0, z0: T.z0, step: T.step, nx: T.nx, nz: T.nz, h: th.map((v) => r1(v - ref)) };

const extent = Math.max(...REGION.map(len));
const city = {
	attribution: '© OpenStreetMap contributors (ODbL) · terrain: EU-DEM (Copernicus)',
	center: CENTER,
	radius: Math.round(extent),
	explored: flat(REGION),
	box: BOX,
	altstadt: flat(ALTSTADT),
	landmarks,
	buildings,
	roads,
	trams,
	green,
	water,
	trees,
	memorials,
	rail,
	funicular,
	places,
	terrain,
	context: { buildings: ctxBuildings, roads: ctxRoads, trams: ctxTrams, green: ctxGreen, water: ctxWater, trees: ctxTrees }
};
writeFileSync('static/city.json', JSON.stringify(city));
console.log(
	`explored: buildings ${buildings.length} (historic ${buildings.filter((b) => b.historic).length}), roads ${roads.length}, trams ${trams.length}, green ${green.length}, water ${water.length}, trees ${trees.length / 2}`
);
console.log(`context: buildings ${ctxBuildings.length}, roads ${ctxRoads.length}, green ${ctxGreen.length}, water ${ctxWater.length}, trees ${ctxTrees.length / 2}; rail ${rail.length}, funicular ${funicular.length / 2} pts`);
console.log('landmarks', Object.keys(landmarks), 'places', places.map((p) => p.name).join(', '));
