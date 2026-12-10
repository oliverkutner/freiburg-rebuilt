import { pointInPoly, principalAxis, segDist } from './geo';
import { onCarriageway, streetProfile } from './streets';
import { roofColor, wallColor } from './palette';
import { rand } from './rng';
import type { SystemRules } from './schema';
import { LANDMARK_IDS } from './schema';
import type { Building, CityState, Fate, LandmarkId, Prop, StyleIndex, Vec2 } from './types';
import { LOT, STYLE, SURFACE } from './types';
import { GRID, gridKey, inRect, type Universe } from './universe';

export const TODAY_ID = 'today';
const FLOOR = 3.3;

const STYLE_OF: Record<SystemRules['architectureStyle'], StyleIndex> = {
	current: STYLE.modern,
	plattenbau: STYLE.plattenbau,
	'glass-tower': STYLE.glass,
	'baroque-axis': STYLE.baroque,
	'modernist-green': STYLE.green
};

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

function emptyState(u: Universe, systemId: string, seed: number): CityState {
	const nb = u.buildings.length, nr = u.roads.length;
	return {
		systemId, seed,
		buildings: {
			present: new Uint8Array(nb), wallH: new Float32Array(nb), roofH: new Float32Array(nb),
			style: new Uint8Array(nb), wall: new Float32Array(nb * 3), roof: new Float32Array(nb * 3), lot: new Uint8Array(nb)
		},
		roads: { width: new Float32Array(nr), surface: new Uint8Array(nr), car: new Uint8Array(nr) },
		green: new Uint8Array(u.green.length).fill(1),
		tramKept: true,
		trees: [], parked: [], lamps: [], cameras: [], fences: [], banners: [],
		landmarks: Object.fromEntries(LANDMARK_IDS.map((id) => [id, 'kept'])) as Record<LandmarkId, Fate>,
		agents: { cars: 0, pedestrians: 0, trams: 0 },
		accent: '#c0392b',
		features: []
	};
}

function setBuilding(st: CityState, b: Building, wallH: number, roofH: number, style: StyleIndex, r: number) {
	const s = st.buildings;
	s.present[b.index] = 1;
	s.wallH[b.index] = wallH;
	s.roofH[b.index] = roofH;
	s.style[b.index] = style;
	s.lot[b.index] = LOT.none;
	const w = wallColor(style, r), f = roofColor(style, (r * 7.31) % 1, roofH > 0);
	s.wall.set(w, b.index * 3);
	s.roof.set(f, b.index * 3);
	if (b.landmark === 'rathaus') {
		s.wall.set([0.72, 0.31, 0.25], b.index * 3);
	}
}

function demolish(st: CityState, b: Building, lot: number) {
	st.buildings.present[b.index] = 0;
	st.buildings.wallH[b.index] = 0;
	st.buildings.roofH[b.index] = 0;
	st.buildings.lot[b.index] = lot;
}

/** Landmarks with a custom model are not part of the extruded building mesh. */
export const MODELLED = new Set<LandmarkId>(['muenster', 'martinstor', 'schwabentor', 'kaufhaus', 'bertoldsbrunnen']);

export function baselineState(u: Universe, seed: number): CityState {
	const st = emptyState(u, TODAY_ID, seed);
	for (const b of u.buildings) {
		if (b.feature || (b.landmark && MODELLED.has(b.landmark))) continue;
		const style = b.historic ? STYLE.historic : STYLE.modern;
		setBuilding(st, b, b.h, b.roofH, style, rand('colour', b.id));
	}
	for (const r of u.roads) {
		st.roads.width[r.index] = r.width;
		st.roads.surface[r.index] = r.car ? SURFACE.asphalt : SURFACE.paving;
		st.roads.car[r.index] = r.car ? 1 : 0;
	}
	st.accent = '#3f6fb0';
	generateProps(u, st, { greenShare: -1, parkingShare: 0.3, surveillance: 0.04, seed, systemId: TODAY_ID, avenue: 0 });
	st.agents = { cars: 70, pedestrians: 420, trams: 10 };
	return st;
}

export function applySystem(u: Universe, rules: SystemRules, seed: number): CityState {
	const base = baselineState(u, seed);
	const st = emptyState(u, rules.id, seed);
	st.accent = rules.accentColor;
	st.features = [...rules.signatureFeatures];
	const R = (...k: (string | number)[]) => rand(seed, rules.id, ...k);
	const feats = new Set(rules.signatureFeatures);
	const rp = rules.roadPolicy;
	const sysStyle = STYLE_OF[rules.architectureStyle];

	// 1. Landmark fates
	for (const id of LANDMARK_IDS) st.landmarks[id] = rules.landmarkFate[id] ?? 'kept';

	// 2. Roads: lane count scales main roads; pedestrian zones open or close; signature overrides.
	for (const r of u.roads) {
		let w = r.width, surface: number = r.car ? SURFACE.asphalt : SURFACE.paving, car = r.car ? 1 : 0;
		const mid = r.pts[Math.floor(r.pts.length / 2)];
		const inOld = pointInPoly(mid[0], mid[1], u.altstadt);
		if (r.main) {
			if (rp.carLanes === 0) { surface = SURFACE.paving; car = 0; }
			else w = clamp((r.width * rp.carLanes) / 2, r.width * 0.6, 28);
		}
		if (r.kind === 'pedestrian' && !r.area && !rp.pedestrianZones) { surface = SURFACE.asphalt; car = 1; w = Math.max(w, 9); }
		if (rp.pedestrianZones && rp.carLanes <= 2 && !r.main && r.car && inOld) { surface = SURFACE.paving; car = 0; }
		if (feats.has('green-corridors') && !r.main && /residential|service|living_street/.test(r.kind) && R('gc', r.index) < 0.6) {
			surface = SURFACE.green; car = 0; w = Math.max(w, 8);
		}
		if (feats.has('parade-boulevard') && r.name === 'Kaiser-Joseph-Straße') { w = 60; surface = SURFACE.paving; car = 0; }
		// Remove roads that pass through (even between endpoints!) the Baroque Residenzschloss/parterre or megaproject lagoon plaza.
		for (const f of ['palace-axis', 'megaproject'] as const) {
			if (!feats.has(f)) continue;
			const clearRects = u.features[f]?.clear ?? [];
			let hits = false;
			for (let i = 0; i < r.pts.length && !hits; i++) {
				const [ax, az] = r.pts[i];
				if (clearRects.some((rect) => inRect(ax, az, rect))) { hits = true; break; }
				if (i === 0) continue;
				const [px, pz] = r.pts[i - 1];
				const steps = Math.max(1, Math.ceil(Math.hypot(ax - px, az - pz) / 8));
				for (let k = 1; k < steps; k++) {
					const sx = px + ((ax - px) * k) / steps, sz = pz + ((az - pz) * k) / steps;
					if (clearRects.some((rect) => inRect(sx, sz, rect))) { hits = true; break; }
				}
			}
			if (hits) {
				w = 0;
				surface = SURFACE.removed;
				car = 0;
			}
		}
		st.roads.width[r.index] = w;
		st.roads.surface[r.index] = surface;
		st.roads.car[r.index] = car;
	}
	st.tramKept = rp.tramKept;

	// 3. Buildings
	const cleared = (b: Building) => {
		for (const f of feats) {
			const zone = u.features[f];
			if (f === 'parade-boulevard' && b.kjsDist < 31) return LOT.plaza;
			for (const rect of zone?.clear ?? [])
				if (inRect(b.centroid[0], b.centroid[1], rect) || b.ring.some(([x, z]) => inRect(x, z, rect)))
					return LOT[zone.lot];
		}
		return -1;
	};
	for (const b of u.buildings) {
		if (b.feature) {
			if (feats.has(b.feature as SystemRules['signatureFeatures'][number]))
				setBuilding(st, b, Math.min(b.featureH!, rules.maxBuildingHeight), b.roofH, b.featureStyle!, R('c', b.id));
			continue;
		}
		if (b.landmark && MODELLED.has(b.landmark)) continue;
		const keepAsIs = () => setBuilding(st, b, b.h, b.roofH, b.historic ? STYLE.historic : STYLE.modern, rand('colour', b.id));
		if (b.protected) { keepAsIs(); continue; }
		if (b.landmark) {
			if (st.landmarks[b.landmark] === 'demolished') demolish(st, b, LOT.plaza);
			else keepAsIs();
			continue;
		}
		const lot = cleared(b);
		if (lot >= 0) { demolish(st, b, lot); continue; }
		if (b.mainRoad >= 0) {
			const oldW = u.roads[b.mainRoad].width, newW = st.roads.width[b.mainRoad];
			if (newW > oldW + 1 && b.mainRoadDist < newW / 2 + 1) { demolish(st, b, LOT.plaza); continue; }
		}
		const survives = b.historic && R('heritage', b.id) < rules.heritageProtection;
		if (survives) { keepAsIs(); continue; }
		const west = b.centroid[0] < -170;
		const skyline = feats.has('skyline-cluster') && west && !b.historic && b.area > 250 && R('sky', b.id) < 0.65;
		const redevelop = b.historic || skyline || R('redev', b.id) < rules.redevelopmentRate;
		if (!redevelop) { keepAsIs(); continue; }

		const r = R('h', b.id);
		const baseH = Math.max(b.h, 9);
		let h = baseH * rules.densityMultiplier * (0.75 + 0.5 * r);
		let roofH = 0;
		let style = sysStyle;
		switch (rules.architectureStyle) {
			case 'plattenbau': {
				const floors = b.area > 600 ? (r < 0.5 ? 11 : 6) : r < 0.6 ? 5 : 6;
				h = floors * FLOOR * Math.min(1.6, rules.densityMultiplier);
				break;
			}
			case 'glass-tower':
				if (b.area > 300) h = Math.max(h, 30 + (rules.maxBuildingHeight - 30) * r * r * Math.min(1, b.area / 2500));
				break;
			case 'baroque-axis':
				h = clamp(b.h, 13, 20);
				roofH = 4.5;
				break;
			case 'modernist-green':
				// Mid-rise terraces, with point towers on large plots (HDB pattern).
				h = b.area > 500 && r > 0.55 ? 45 + (rules.maxBuildingHeight - 45) * (r - 0.55) * 2.2 : clamp(h, 12, 40);
				break;
			case 'current':
				roofH = b.roofH;
				break;
		}
		if (skyline) { style = STYLE.glass; h = 60 + (rules.maxBuildingHeight - 60) * Math.pow(R('skyh', b.id), 1.5); roofH = 0; }
		h = clamp(Math.round(h / FLOOR) * FLOOR, 6, rules.maxBuildingHeight);
		setBuilding(st, b, h, roofH, style, R('c', b.id));
	}

	// 3b. Overlapping footprints must share one fate, or their meshes intersect.
	const sb = st.buildings, bb = base.buildings;
	const changed = (i: number) => sb.present[i] !== bb.present[i] || sb.style[i] !== bb.style[i] || Math.abs(sb.wallH[i] - bb.wallH[i]) > 0.5;
	for (const b of u.buildings) {
		// A feature (tribune, palace wing, podium) replaces whatever it was laid over.
		if (sb.present[b.index] && !b.protected && b.underFeatures?.some((f) => sb.present[f])) demolish(st, b, LOT.plaza);
	}
	for (const b of u.buildings) {
		if (b.nestedIn === undefined || b.protected || b.landmark || !sb.present[b.index]) continue;
		const parent = b.nestedIn;
		if (!sb.present[parent]) demolish(st, b, sb.lot[parent]);
		else if (changed(parent)) demolish(st, b, LOT.none); // absorbed into the redeveloped parent
		else if (changed(b.index)) {
			// Parent kept as-is: keep the part exactly as it is today too.
			sb.wallH[b.index] = bb.wallH[b.index];
			sb.roofH[b.index] = bb.roofH[b.index];
			sb.style[b.index] = bb.style[b.index];
			sb.wall.set(bb.wall.subarray(b.index * 3, b.index * 3 + 3), b.index * 3);
			sb.roof.set(bb.roof.subarray(b.index * 3, b.index * 3 + 3), b.index * 3);
		}
	}

	// 4. Green share: add green lots/streets until the target is met, or pave parks until below it.
	const greenNow = () => greenArea(u, st).total;
	const target = rules.greenShare * u.discArea;
	let g = greenNow();
	if (g < target) {
		const lots = u.buildings.filter((b) => !st.buildings.present[b.index] && st.buildings.lot[b.index] && st.buildings.lot[b.index] !== LOT.green && !b.feature?.startsWith('mega'));
		for (const b of lots.sort((a, c) => R('gl', a.id) - R('gl', c.id))) {
			if (g >= target) break;
			st.buildings.lot[b.index] = LOT.green; g += b.area;
		}
		const streets = u.roads.filter((r) => !r.main && st.roads.surface[r.index] !== SURFACE.green && /residential|service|living_street/.test(r.kind));
		for (const r of streets.sort((a, c) => R('gs', a.index) - R('gs', c.index))) {
			if (g >= target) break;
			st.roads.surface[r.index] = SURFACE.green; st.roads.car[r.index] = 0;
			g += st.roads.width[r.index] * r.length;
		}
		const yards = u.buildings.filter((b) => st.buildings.present[b.index] && !b.historic && !b.feature && !b.landmark && !b.protected && b.area < 400)
			.sort((a, c) => (/garage|shed|service/.test(c.type) ? 1 : 0) - (/garage|shed|service/.test(a.type) ? 1 : 0) || R('gy', a.id) - R('gy', c.id));
		let pocket = 0;
		for (const b of yards) {
			if (g >= target || pocket > u.buildings.length * 0.12) break;
			demolish(st, b, LOT.green); g += b.area; pocket++;
		}
	} else {
		// Hillside forest (the Schlossberg) is never paved; only urban parks are.
		const parks = u.green.map((_, i) => i).filter((i) => !WILD.test(u.green[i].kind)).sort((a, c) => R('pave', a) - R('pave', c));
		for (const i of parks) {
			if (g <= target) break;
			st.green[i] = 0; g -= u.green[i].area;
		}
	}

	// 5. Props and agents
	generateProps(u, st, {
		greenShare: rules.greenShare, parkingShare: rp.parkingShare, surveillance: rules.publicSpaceSurveillance,
		seed, systemId: rules.id, avenue: clamp((rules.greenShare - greenArea(u, base).share) * 3, 0, 0.9)
	});
	const carRoads = u.roads.some((r) => st.roads.car[r.index]);
	st.agents = {
		cars: carRoads ? Math.round(20 + 45 * rp.carLanes + 60 * rp.parkingShare + (rp.pedestrianZones ? 0 : 40)) : 0,
		pedestrians: Math.round(clamp(120 + 380 * (rp.pedestrianZones ? 1 : 0.35) * (0.5 + rules.greenShare) - 25 * rp.carLanes, 60, 650)),
		trams: rp.tramKept ? 10 : 0
	};
	return st;
}

const WILD = /^(wood|forest|scrub|meadow|vineyard)$/;

export function greenArea(u: Universe, st: CityState) {
	let parks = 0, lots = 0, streets = 0, roofs = 0;
	u.green.forEach((p, i) => { if (st.green[i]) parks += p.area; });
	for (const b of u.buildings) {
		if (!st.buildings.present[b.index] && st.buildings.lot[b.index] === LOT.green) lots += b.area;
		if (st.buildings.present[b.index] && st.buildings.style[b.index] === STYLE.green) roofs += b.area * 0.5;
	}
	for (const r of u.roads) if (st.roads.surface[r.index] === SURFACE.green) streets += st.roads.width[r.index] * r.length;
	const total = parks + lots + streets + roofs;
	return { parks, lots, streets, roofs, total, share: total / u.discArea };
}

export function buildingAt(u: Universe, st: CityState, x: number, z: number) {
	const list = u.buildingGrid.get(gridKey(Math.floor(x / GRID), Math.floor(z / GRID)));
	if (!list) return -1;
	for (const i of list) {
		const b = u.buildings[i];
		if ((st.buildings.present[i] || (b.landmark && MODELLED.has(b.landmark))) && pointInPoly(x, z, b.ring)) return i;
	}
	return -1;
}

interface PropParams {
	greenShare: number;
	parkingShare: number;
	surveillance: number;
	seed: number;
	systemId: string;
	avenue: number;
}

/** Circles on a hash grid: the one rule that keeps props from overlapping each other. */
class Occupancy {
	private cells = new Map<number, number[]>();
	private key = (ix: number, iz: number) => (ix + 500) * 1000 + iz + 500;
	free(x: number, z: number, r: number) {
		const cx = Math.floor(x / 4), cz = Math.floor(z / 4);
		for (let ix = cx - 1; ix <= cx + 1; ix++)
			for (let iz = cz - 1; iz <= cz + 1; iz++) {
				const l = this.cells.get(this.key(ix, iz));
				if (l) for (let i = 0; i < l.length; i += 3) if (Math.hypot(l[i] - x, l[i + 1] - z) < l[i + 2] + r) return false;
			}
		return true;
	}
	place(x: number, z: number, r: number) {
		if (!this.free(x, z, r)) return false;
		const k = this.key(Math.floor(x / 4), Math.floor(z / 4));
		let l = this.cells.get(k);
		if (!l) this.cells.set(k, (l = []));
		l.push(x, z, r);
		return true;
	}
}

function buildWaterTest(u: Universe) {
	const polys = u.water
		.filter((w) => w.ring)
		.map((w) => {
			let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
			for (const [x, z] of w.ring!) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
			return { ring: w.ring!, x0, x1, z0, z1 };
		});
	const lines = u.water
		.filter((w) => w.pts && w.kind !== 'baechle')
		.map((w) => {
			const half = Math.max(w.width, 3) / 2;
			let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
			for (const [x, z] of w.pts!) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
			return { pts: w.pts!, half, x0, x1, z0, z1 };
		});
	return (x: number, z: number, margin = 0.5) => {
		for (const p of polys) {
			if (x >= p.x0 && x <= p.x1 && z >= p.z0 && z <= p.z1 && pointInPoly(x, z, p.ring)) return true;
		}
		for (const l of lines) {
			const pad = l.half + margin;
			if (x < l.x0 - pad || x > l.x1 + pad || z < l.z0 - pad || z > l.z1 + pad) continue;
			for (let i = 1; i < l.pts.length; i++) {
				if (segDist(x, z, l.pts[i - 1][0], l.pts[i - 1][1], l.pts[i][0], l.pts[i][1]) < pad) return true;
			}
		}
		return false;
	};
}

function generateProps(u: Universe, st: CityState, p: PropParams) {
	const R = (...k: (string | number)[]) => rand(p.seed, p.systemId, ...k);
	const inWater = buildWaterTest(u);
	const free = (x: number, z: number) => u.inside(x, z) && buildingAt(u, st, x, z) < 0 && !inWater(x, z, 0.5);
	/** Footprint test: centre plus the four corners of a box (heading rot = atan2(dx, dz)). A centre-only
	 *  test let car bonnets, lamp arms and camera heads poke through facades. */
	const freeBox = (x: number, z: number, rot: number, halfLen: number, halfWid: number) => {
		if (!free(x, z)) return false;
		const fx = Math.sin(rot), fz = Math.cos(rot);
		for (const a of [-1, 1])
			for (const b of [-1, 1]) {
				const px = x + fx * halfLen * a + fz * halfWid * b, pz = z + fz * halfLen * a - fx * halfWid * b;
				if (buildingAt(u, st, px, pz) >= 0) return false;
			}
		return true;
	};
	const base = p.greenShare < 0 ? null : greenArea(u, baselineState0(u));
	const keepTree = base ? clamp(p.greenShare / Math.max(base.share, 0.01), 0.1, 1) : 1;

	const occ = new Occupancy();
	const trees: Prop[] = [];
	const parked: Prop[] = [];
	const lamps: Prop[] = [];
	const cameras: Prop[] = [];
	const banners: Prop[] = [];
	const along = (pts: Vec2[], step: number, fn: (x: number, z: number, nx: number, nz: number, ang: number, k: number) => void) => {
		let carry = step / 2, k = 0;
		for (let i = 1; i < pts.length; i++) {
			const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
			const len = Math.hypot(bx - ax, bz - az);
			if (len < 0.01) continue;
			const dx = (bx - ax) / len, dz = (bz - az) / len;
			for (let d = carry; d < len; d += step) fn(ax + dx * d, az + dz * d, -dz, dx, Math.atan2(dx, dz), k++);
			carry = (carry - len) % step;
			if (carry < 0) carry += step;
		}
	};
	const roads = u.roads.filter((r) => st.roads.surface[r.index] !== SURFACE.removed && r.kind !== 'footway' && r.kind !== 'cycleway');
	const offRoad = (x: number, z: number, margin: number) => !onCarriageway(u, st, x, z, margin);

	// 1. Street lamps: fixed infrastructure, placed first so nothing lands on them.
	for (const r of roads) {
		if (r.kind === 'service') continue;
		const w = st.roads.width[r.index];
		along(r.pts, 32, (x, z, nx, nz, ang, k) => {
			const side = k % 2 ? 1 : -1;
			const off = side * (w / 2 + 0.8);
			const lx = x + nx * off, lz = z + nz * off;
			if (freeBox(lx, lz, ang, 0.8, 0.25) && offRoad(lx, lz, 0.3) && occ.place(lx, lz, 0.6)) lamps.push({ id: `l${r.index}-${k}`, x: lx, z: lz, rot: ang, s: 1, c: 0 });
			const cx = x - nx * off, cz = z - nz * off;
			if (k % 2 === 0 && R('cam', r.index, k) < p.surveillance * 0.9 && freeBox(cx, cz, ang, 0.9, 0.2) && offRoad(cx, cz, 0.3) && occ.place(cx, cz, 0.6))
				cameras.push({ id: `c${r.index}-${k}`, x: cx, z: cz, rot: ang + (side > 0 ? Math.PI : 0), s: 1, c: 0 });
		});
	}

	const palaceCore = st.features.includes('palace-axis') ? u.features['palace-axis'].clear[0] : null;
	const inPalaceParterre = (x: number, z: number) =>
		palaceCore != null && Math.abs(x - palaceCore.c[0]) < palaceCore.halfW - 4 && z > -425 && z < -108;

	// 2. Real (OSM) trees, unless the system paved over them or widened a road through them.
	u.trees.forEach(([x, z], i) => {
		if (rand('osm-tree', i) < keepTree && !inPalaceParterre(x, z) && freeBox(x, z, 0, 0.45, 0.45) && offRoad(x, z, 0.5) && occ.place(x, z, 1.2))
			trees.push({ id: `t${i}`, x, z, rot: rand('tr', i) * 6.28, s: 0.8 + rand('ts', i) * 0.5, c: Math.floor(rand('tc', i) * 4) });
	});

	// 3. Avenue trees along main and residential streets.
	if (p.avenue > 0)
		for (const r of roads) {
			const w = st.roads.width[r.index], surf = st.roads.surface[r.index];
			if (!(r.main || r.kind === 'residential' || surf === SURFACE.green)) continue;
			along(r.pts, 14, (x, z, nx, nz, _a, k) => {
				for (const side of [-1, 1]) {
					const off = surf === SURFACE.green ? side * w * 0.25 : side * (w / 2 + 2.5);
					const tx = x + nx * off, tz = z + nz * off;
					if (R('av', r.index, k, side) < p.avenue && !inPalaceParterre(tx, tz) && freeBox(tx, tz, 0, 0.45, 0.45) && (surf === SURFACE.green || offRoad(tx, tz, 1)) && occ.place(tx, tz, 2.2))
						trees.push({ id: `a${r.index}-${k}-${side}`, x: tx, z: tz, rot: R('avr', r.index, k) * 6.28, s: 0.75 + 0.3 * R('avs', r.index, k, side), c: Math.floor(R('avc', r.index, k) * 4) });
				}
			});
		}

	// 4. Trees on cleared green lots and along the palace axis.
	for (const b of u.buildings) {
		if (st.buildings.present[b.index] || st.buildings.lot[b.index] !== LOT.green) continue;
		const n = Math.min(40, Math.floor(b.area / 90));
		for (let k = 0; k < n; k++) {
			const [x, z] = b.ring[Math.floor(R('lt', b.id, k) * b.ring.length)];
			const t = 0.25 + 0.6 * R('ltt', b.id, k);
			const tx = b.centroid[0] + (x - b.centroid[0]) * t, tz = b.centroid[1] + (z - b.centroid[1]) * t;
			if (pointInPoly(tx, tz, b.ring) && !inPalaceParterre(tx, tz) && freeBox(tx, tz, 0, 0.45, 0.45) && occ.place(tx, tz, 2))
				trees.push({ id: `g${b.index}-${k}`, x: tx, z: tz, rot: R('lr', b.id, k) * 6.28, s: 0.7 + 0.5 * R('ls', b.id, k), c: Math.floor(R('lc', b.id, k) * 4) });
		}
	}
	if (st.features.includes('palace-axis')) {
		const zone = u.features['palace-axis'].clear[0];
		for (const side of [-1, 1])
			for (let d = -zone.halfL + 10; d < zone.halfL - 10; d += 11) {
				const x = zone.c[0] + side * (zone.halfW - 4), z = zone.c[1] + d;
				if (offRoad(x, z, 1) && occ.place(x, z, 2)) trees.push({ id: `pa${side}-${Math.round(d)}`, x, z, rot: 0, s: 0.8, c: 4 });
			}
	}

	// 4b. Schlossberg hillside woodland canopy (inside active forest/wood polygons, clear of trails,
	//     funicular meadow corridor, Kanonenplatz overlook, Schlossbergturm, and Bismarckturm).
	const clearOfPaths = (x: number, z: number) => {
		let blocked = false;
		u.roadGrid.forEachNear(x, z, 16, (d, owner) => {
			if (blocked) return;
			const rw = st.roads.surface[owner] === SURFACE.removed ? 0 : st.roads.width[owner];
			if (d < rw / 2 + 3.0) blocked = true;
		});
		return !blocked;
	};
	const fA = u.funicular[0], fB = u.funicular[u.funicular.length - 1];
	const kanonen = u.places.find((pl) => pl.name === 'Kanonenplatz');
	const sbTower = u.places.find((pl) => pl.name === 'Schlossbergturm');
	const bismarck = u.buildings.find((b) => b.id === 'way/429699075')?.centroid;
	const keepClear = (x: number, z: number) => {
		if (fA && fB && segDist(x, z, fA[0], fA[1], fB[0], fB[1]) < 11) return false;
		if (kanonen && Math.hypot(x - kanonen.x, z - kanonen.z) < 17) return false;
		if (sbTower && Math.hypot(x - sbTower.x, z - sbTower.z) < 9.5) return false;
		if (bismarck && Math.hypot(x - bismarck[0], z - bismarck[1]) < 8.5) return false;
		return true;
	};
	for (let gi = 0; gi < u.green.length; gi++) {
		const gp = u.green[gi];
		const isWoodland = /forest|wood/.test(gp.kind);
		const isNorthSlope = gp.id === 'way/281020782' || gp.id === 'way/1208779314';
		if (!st.green[gi] || (!isWoodland && !isNorthSlope) || gp.area < 400) continue;
		let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
		for (const [gx, gz] of gp.ring) { x0 = Math.min(x0, gx); x1 = Math.max(x1, gx); z0 = Math.min(z0, gz); z1 = Math.max(z1, gz); }
		const step = isWoodland ? 14.5 : 17.5;
		for (let gx = Math.floor(x0 / step) * step; gx <= x1; gx += step) {
			for (let gz = Math.floor(z0 / step) * step; gz <= z1; gz += step) {
				// Leave the sunny southern slope of way/1208779314 (z >= 120) open for terraced Schlossberg vineyards.
				if (gp.id === 'way/1208779314' && gz >= 118) continue;
				const jx = gx + (rand('wt-x', gi, gx, gz) - 0.5) * 9.5;
				const jz = gz + (rand('wt-z', gi, gx, gz) - 0.5) * 9.5;
				if (!pointInPoly(jx, jz, gp.ring)) continue;
				if (!freeBox(jx, jz, 0, 0.45, 0.45) || !keepClear(jx, jz) || !clearOfPaths(jx, jz)) continue;
				if (!occ.place(jx, jz, 3.8)) continue;
				trees.push({
					id: `w${gi}-${Math.round(gx)}-${Math.round(gz)}`,
					x: jx, z: jz,
					rot: rand('wt-r', gi, gx, gz) * 6.28,
					s: 0.95 + rand('wt-s', gi, gx, gz) * 0.58,
					c: Math.floor(rand('wt-c', gi, gx, gz) * 4)
				});
			}
		}
	}
	// Kastaniengarten chestnut grove shading the terrace beside Greiffenegg-Schlössle (421, 243).
	for (let k = 0; k < 10; k++) {
		const ang = (k / 10) * Math.PI * 2;
		const dist = 16 + (k % 3) * 5;
		const tx = 418 + Math.cos(ang) * dist, tz = 236 + Math.sin(ang) * dist;
		if (freeBox(tx, tz, 0, 0.45, 0.45) && clearOfPaths(tx, tz) && occ.place(tx, tz, 3.2)) {
			trees.push({ id: `kg-${k}`, x: tx, z: tz, rot: k * 1.1, s: 1.05 + (k % 3) * 0.14, c: k % 4 });
		}
	}

	// 5. Kerbside parking, only in the strip the street profile reserves for it, never near junctions.
	const placeCar = (x: number, z: number, ang: number) => {
		const fx = Math.sin(ang) * 1.15, fz = Math.cos(ang) * 1.15;
		if (!freeBox(x, z, ang, 2.15, 0.85)) return false;
		if (!occ.free(x + fx, z + fz, 1.15) || !occ.free(x - fx, z - fz, 1.15)) return false;
		occ.place(x + fx, z + fz, 1.15);
		occ.place(x - fx, z - fz, 1.15);
		return true;
	};
	for (const r of roads) {
		const prof = streetProfile(r, st);
		if (!prof.parking) continue;
		const [sx, sz] = r.pts[0], [ex, ez] = r.pts[r.pts.length - 1];
		along(r.pts, 6.5, (x, z, nx, nz, ang, k) => {
			if (Math.hypot(x - sx, z - sz) < 8 || Math.hypot(x - ex, z - ez) < 8) return;
			for (const side of [-1, 1]) {
				const px = x + nx * side * prof.parkOffset, pz = z + nz * side * prof.parkOffset;
				if (R('pk', r.index, k, side) < p.parkingShare && free(px, pz) && !onCarriageway(u, st, px, pz, 0.6, r.index) && placeCar(px, pz, ang))
					parked.push({ id: `p${r.index}-${k}-${side}`, x: px, z: pz, rot: ang, s: 1, c: Math.floor(R('pkc', r.index, k, side) * 8) });
			}
		});
	}

	// Parking lots get rows of cars, aligned with the lot's long axis.
	for (const b of u.buildings) {
		if (st.buildings.present[b.index] || st.buildings.lot[b.index] !== LOT.parking) continue;
		const ax = principalAxis(b.ring), ang = Math.atan2(ax.major[0], ax.major[1]);
		const ux = ax.major[0], uz = ax.major[1], vx = -uz, vz = ux;
		for (let gv = -40; gv <= 40; gv += 2.7)
			for (let gu = -40; gu <= 40; gu += 6) {
				const x = b.centroid[0] + vx * gv + ux * gu, z = b.centroid[1] + vz * gv + uz * gu;
				if (pointInPoly(x, z, b.ring) && R('pl', b.id, gv, gu) < 0.85 && offRoad(x, z, 0.5) && placeCar(x, z, ang))
					parked.push({ id: `pl${b.index}-${gv.toFixed(1)}-${gu}`, x, z, rot: ang, s: 1, c: Math.floor(R('plc', b.id, gv, gu) * 8) });
			}
	}

	for (const r of roads)
		if (st.features.includes('parade-boulevard') && r.name === 'Kaiser-Joseph-Straße')
			along(r.pts, 16, (x, z, nx, nz, ang, k) => {
				for (const side of [-1, 1]) {
					const bx = x + nx * side * 27, bz = z + nz * side * 27;
					// Banners line the 60 m parade; skip any spot that lands in a kept building, water or a cross street.
					if (freeBox(bx, bz, ang, 0.2, 0.2) && offRoad(bx, bz, 0.5) && occ.place(bx, bz, 0.6))
						banners.push({ id: `b${r.index}-${k}-${side}`, x: bx, z: bz, rot: ang, s: 1, c: 0 });
				}
			});

	// Fences around urban parks when surveillance is high; split into ≤10 m segments to follow terrain.
	const fences: Prop[] = [];
	if (p.surveillance > 0.5)
		u.green.forEach((g, i) => {
			if (!st.green[i] || g.area < 400 || WILD.test(g.kind) || g.kind === 'grass') return;
			for (let k = 0; k < g.ring.length; k++) {
				const [ax, az] = g.ring[k], [bx, bz] = g.ring[(k + 1) % g.ring.length];
				const dx = bx - ax, dz = bz - az;
				const len = Math.hypot(dx, dz);
				if (len < 1) continue;
				const n = Math.ceil(len / 10);
				const segLen = len / n;
				// Fence box stretches along +X; rotating +X around +Y by rot gives (cos rot, -sin rot).
				const rot = Math.atan2(-dz, dx);
				for (let j = 0; j < n; j++) {
					const t = (j + 0.5) / n;
					const mx = ax + dx * t, mz = az + dz * t;
					if (!free(mx, mz) || !offRoad(mx, mz, 0.3)) continue;
					fences.push({ id: `f${i}-${k}-${j}`, x: mx, z: mz, rot, s: segLen, c: 0 });
				}
			}
		});

	st.trees = trees;
	st.parked = parked;
	st.lamps = lamps;
	st.cameras = cameras;
	st.fences = fences;
	st.banners = banners;
}

let cachedBase: { u: Universe; st: CityState } | null = null;
function baselineState0(u: Universe) {
	if (cachedBase?.u !== u) {
		const st = emptyState(u, TODAY_ID, 0);
		for (const b of u.buildings) if (!b.feature && !(b.landmark && MODELLED.has(b.landmark))) st.buildings.present[b.index] = 1;
		for (const r of u.roads) st.roads.width[r.index] = r.width;
		cachedBase = { u, st };
	}
	return cachedBase.st;
}
