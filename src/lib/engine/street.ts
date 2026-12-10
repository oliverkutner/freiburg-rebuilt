import type { SystemRules } from './schema';
import type { CityState } from './types';
import type { Universe } from './universe';

/**
 * Schematic street cross-sections for the inspector.
 *
 * Widths are a *schematic* built from each rule set with standard German street-design dimensions
 * (RASt 06: 3.25 m general lane, 2.2 m kerbside parking, ~7 m double-track tram corridor). They are
 * not surveyed. The facade heights next to them are real model output: the median height of the
 * buildings that actually front the street in the computed city.
 */

export type StreetId = 'kjs' | 'ring';
export type SegKind = 'baechle' | 'walk' | 'plaza' | 'parking' | 'lane' | 'tram';

export interface Seg {
	kind: SegKind;
	w: number;
}

export interface Section {
	street: StreetId;
	segs: Seg[];
	/** Facade-to-facade width (m). */
	total: number;
	/** General-traffic lanes drawn in the section. */
	lanes: number;
	note: string;
}

export const LANE = 3.25;
export const PARKING = 2.2;
export const TRAM = 7;
/** Same width the 3D scene draws the Bächle ribbons with. */
export const BAECHLE = 0.9;
const MIN_WALK = 2.5;

export const SEG_LABEL: Record<SegKind, string> = {
	baechle: 'Bächle',
	walk: 'Footway & cycling',
	plaza: 'Parade ground',
	parking: 'Parking',
	lane: 'Traffic lane',
	tram: 'Tram'
};

/** Fill the space left between the kerbs with footways on both sides; widen the street if it doesn't fit. */
function frame(core: Seg[], base: number, edge: Seg[] = []): { segs: Seg[]; total: number } {
	const used = [...core, ...edge, ...edge].reduce((t, s) => t + s.w, 0);
	const walk = Math.max(MIN_WALK, (base - used) / 2);
	const segs = [...edge, { kind: 'walk' as const, w: walk }, ...core, { kind: 'walk' as const, w: walk }, ...[...edge].reverse()];
	return { segs, total: segs.reduce((t, s) => t + s.w, 0) };
}

/** Kaiser-Joseph-Straße: ~20 m between historic facades, tram down the middle, Bächle along both kerbs. */
export function kjsSection(rules: SystemRules | null): Section {
	const base = 20;
	const edge: Seg[] = [{ kind: 'baechle', w: BAECHLE }];
	const tram = !rules || rules.roadPolicy.tramKept;
	const tramSeg: Seg[] = tram ? [{ kind: 'tram', w: TRAM }] : [];

	if (rules?.signatureFeatures.includes('parade-boulevard')) {
		// Engine widens the street to 60 m and paves it (precedent: Karl-Marx-Allee).
		const side = (60 - 2 * BAECHLE - (tram ? TRAM : 0)) / 2;
		const segs: Seg[] = [edge[0], { kind: 'plaza', w: side }, ...tramSeg, { kind: 'plaza', w: side }, edge[0]];
		return { street: 'kjs', segs, total: 60, lanes: 0, note: 'Cleared to a 60 m parade axis; frontage demolished.' };
	}

	if (!rules || rules.roadPolicy.pedestrianZones) {
		const { segs, total } = frame(tramSeg, base, edge);
		return { street: 'kjs', segs, total, lanes: 0, note: tram ? 'Pedestrian zone with trams.' : 'Pedestrian zone; tram removed.' };
	}

	// Pedestrian zones revoked: the engine turns the street into a ≥9 m asphalt road.
	const park: Seg[] = rules.roadPolicy.parkingShare >= 0.1 ? [{ kind: 'parking', w: PARKING }] : [];
	const core: Seg[] = [...park, { kind: 'lane', w: LANE }, ...tramSeg, { kind: 'lane', w: LANE }];
	const { segs, total } = frame(core, base, edge);
	return { street: 'kjs', segs, total, lanes: 2, note: 'Pedestrian zone revoked; two traffic lanes.' };
}

/** A main ring road (e.g. Friedrichring): the street the "main road lanes" rule actually governs. */
export function ringSection(rules: SystemRules | null): Section {
	const base = 32;
	const lanes = rules ? rules.roadPolicy.carLanes : 2;
	const tram = !rules || rules.roadPolicy.tramKept;
	const parkShare = rules ? rules.roadPolicy.parkingShare : 0;
	const parkSides = lanes === 0 ? 0 : parkShare >= 0.2 ? 2 : parkShare >= 0.05 ? 1 : 0;
	const left = Math.ceil(lanes / 2), right = lanes - left;
	const lane = (n: number) => Array.from({ length: n }, (): Seg => ({ kind: 'lane', w: LANE }));
	const core: Seg[] = [
		...(parkSides >= 1 ? [{ kind: 'parking' as const, w: PARKING }] : []),
		...lane(left),
		...(tram ? [{ kind: 'tram' as const, w: TRAM }] : []),
		...lane(right),
		...(parkSides === 2 ? [{ kind: 'parking' as const, w: PARKING }] : [])
	];
	const { segs, total } = frame(core, base);
	const note =
		lanes === 0
			? 'Car-free main road.'
			: `${lanes} traffic lane${lanes === 1 ? '' : 's'}${parkSides ? `, parking on ${parkSides === 2 ? 'both sides' : 'one side'}` : ''}${tram ? ', tram' : ''}.`;
	return { street: 'ring', segs, total, lanes, note };
}

const FRONTAGE_RADIUS = 28;
const frontageMemo = new WeakMap<Universe, Record<StreetId, number[]>>();

/** Indices of buildings whose centroid lies within 28 m of the street's centreline vertices. */
export function frontage(u: Universe, street: StreetId): number[] {
	let memo = frontageMemo.get(u);
	if (!memo) {
		const pick = (test: (r: Universe['roads'][number]) => boolean) => {
			const pts = u.roads.filter(test).flatMap((r) => r.pts);
			return u.buildings
				.filter((b) => pts.some(([x, z]) => Math.hypot(x - b.centroid[0], z - b.centroid[1]) < FRONTAGE_RADIUS))
				.map((b) => b.index);
		};
		memo = {
			kjs: pick((r) => r.name === 'Kaiser-Joseph-Straße'),
			ring: pick((r) => r.main && r.tram && r.name !== 'Kaiser-Joseph-Straße')
		};
		frontageMemo.set(u, memo);
	}
	return memo[street];
}

export interface FrontageStats {
	/** Median height (m) of standing frontage buildings, or null if the frontage is (almost) gone. */
	median: number | null;
	standing: number;
	total: number;
}

export function frontageStats(u: Universe, st: CityState, street: StreetId): FrontageStats {
	const idx = frontage(u, street);
	const hs = idx
		.filter((i) => st.buildings.present[i])
		.map((i) => st.buildings.wallH[i] + st.buildings.roofH[i])
		.sort((a, b) => a - b);
	// Fewer than 5 survivors isn't a street wall any more; don't pretend it has a typical height.
	const median = hs.length >= 5 ? Math.round(hs[Math.floor(hs.length / 2)]) : null;
	return { median, standing: hs.length, total: idx.length };
}
