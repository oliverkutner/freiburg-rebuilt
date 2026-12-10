import { greenArea } from './engine';
import { pointInPoly, segDist } from './geo';
import type { CityState, Vec2 } from './types';
import { LOT, STYLE, SURFACE } from './types';
import type { Universe } from './universe';

export interface Metric {
	label: string;
	value: number;
	display: string;
	formula: string;
}

const M2_PER_PERSON = 45;
const FLOOR = 3.3;
const WALK_M_PER_MIN = 80;
const DETOUR = 1.3;

// Share of floor area used for housing, by OSM building type (or by new style once rebuilt).
const RES_BY_TYPE: Record<string, number> = {
	apartments: 1, residential: 1, house: 1, terrace: 1, dormitory: 1,
	yes: 0.6, commercial: 0.2, retail: 0.2, office: 0, university: 0, school: 0, civic: 0,
	church: 0, cathedral: 0, hotel: 0, garage: 0, garages: 0, service: 0, feature: 0
};
const RES_BY_STYLE = [0.6, 0.6, 0.95, 0.3, 0.7, 0.8];

export function computeMetrics(u: Universe, st: CityState) {
	const s = st.buildings;
	const ha = u.discArea / 10000;

	let floorArea = 0;
	for (const b of u.buildings) {
		if (!s.present[b.index]) continue;
		const floors = Math.max(1, Math.round(s.wallH[b.index] / FLOOR));
		const rebuilt = s.style[b.index] !== (b.historic ? STYLE.historic : STYLE.modern) || b.feature;
		const share = b.feature === 'megaproject' ? 0.4 : rebuilt ? RES_BY_STYLE[s.style[b.index]] : RES_BY_TYPE[b.type] ?? 0.5;
		floorArea += b.area * floors * share;
	}
	const residents = floorArea / M2_PER_PERSON;

	const green = greenArea(u, st);

	let car = 0, people = 0;
	for (const r of u.roads) {
		const a = st.roads.width[r.index] * r.length;
		if (st.roads.car[r.index]) car += a;
		else if (st.roads.surface[r.index] !== SURFACE.removed) people += a;
	}
	for (const b of u.buildings) {
		if (s.present[b.index]) continue;
		if (s.lot[b.index] === LOT.parking) car += b.area;
		else if (s.lot[b.index]) people += b.area;
	}
	car += st.parked.length * 12.5;
	people += green.parks;
	const carShare = car / (car + people);

	// Walk time: average over a 40 m grid of street-level points to the nearest park ≥ 1,000 m².
	const parks: Vec2[][] = [];
	u.green.forEach((g, i) => { if (st.green[i] && g.area >= 1000) parks.push(g.ring); });
	for (const b of u.buildings) if (!s.present[b.index] && s.lot[b.index] === LOT.green && b.area >= 300) parks.push(b.ring);
	let sum = 0, n = 0;
	const xs = u.explored.map((p) => p[0]), zs = u.explored.map((p) => p[1]);
	for (let x = Math.ceil(Math.min(...xs) / 40) * 40; x <= Math.max(...xs); x += 40)
		for (let z = Math.ceil(Math.min(...zs) / 40) * 40; z <= Math.max(...zs); z += 40) {
			if (!u.inside(x, z)) continue;
			let best = 1200;
			for (const ring of parks) {
				if (pointInPoly(x, z, ring)) { best = 0; break; }
				for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
					best = Math.min(best, segDist(x, z, ring[j][0], ring[j][1], ring[i][0], ring[i][1]));
			}
			sum += best; n++;
		}
	const walkMin = (sum / n) * DETOUR / WALK_M_PER_MIN;

	let historicTotal = 0, historicKept = 0;
	for (const b of u.buildings) {
		if (!b.historic || b.feature) continue;
		historicTotal++;
		if (s.present[b.index] && s.style[b.index] === STYLE.historic) historicKept++;
	}
	const landmarksKept = Object.values(st.landmarks).filter((f) => f !== 'demolished').length;
	const landmarkChanges = Object.entries(st.landmarks)
		.filter(([, f]) => f !== 'kept')
		.map(([k, f]) => `${k}: ${f}`)
		.join(', ');

	const popK = residents >= 1000 ? `~${(residents / 1000).toFixed(1)}k people` : `~${Math.round(residents)} people`;
	return {
		residentsPerHa: {
			label: 'Housing capacity',
			value: Math.round(residents / ha),
			display: popK,
			formula: `${Math.round(residents).toLocaleString()} estimated residents (${Math.round(residents / ha)} / ha across ${ha.toFixed(0)} ha). Calculated as Σ(footprint × floors × housing share) ÷ ${M2_PER_PERSON} m² per person.`
		},
		greenShare: {
			label: 'Green cover',
			value: +(green.share * 100).toFixed(1),
			display: `${(green.share * 100).toFixed(1)}%`,
			formula: `(parks + green lots + green streets + ½ × green roofs) ÷ total explored area. Hillside forest on the Schlossberg is never paved.`
		},
		carSpace: {
			label: 'Public vs. cars',
			value: Math.round(carShare * 100),
			display: `${Math.round((1 - carShare) * 100)}% people · ${Math.round(carShare * 100)}% cars`,
			formula: `People area = pedestrian streets, plazas, green streets and parks. Car area = car roads (width × length) + parking lots + 12.5 m² per parked car.`
		},
		walkToPark: {
			label: 'Walk to a park',
			value: +walkMin.toFixed(1),
			display: `${walkMin.toFixed(1)} min`,
			formula: `Average over a 40 m grid: straight-line distance to the nearest park ≥ 1,000 m² × ${DETOUR} detour ÷ ${WALK_M_PER_MIN} m/min inside the explored island.`
		},
		historicKept: {
			label: 'Old Town kept',
			value: historicKept,
			display: `${Math.round((historicKept / Math.max(1, historicTotal)) * 100)}% · ${landmarksKept}/6 sites`,
			formula: `${historicKept} of ${historicTotal} medieval-ring or OSM-listed buildings stand unchanged; ${landmarksKept}/6 tracked Altstadt landmarks survive${landmarkChanges ? ` (${landmarkChanges})` : ''}.`
		}
	} satisfies Record<string, Metric>;
}

export type Metrics = ReturnType<typeof computeMetrics>;
