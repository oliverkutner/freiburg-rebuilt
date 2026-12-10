import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { applySystem, baselineState, buildingAt } from './engine';
import { SystemSchema } from './schema';
import type { CityJSON, CityState, Prop } from './types';
import { buildUniverse } from './universe';

const u = buildUniverse(JSON.parse(readFileSync('static/city.json', 'utf8')) as CityJSON);
const systems = readdirSync('src/lib/systems')
	.filter((f) => f.endsWith('.json'))
	.map((f) => SystemSchema.parse(JSON.parse(readFileSync(`src/lib/systems/${f}`, 'utf8'))));
const states: CityState[] = [baselineState(u, 1), ...systems.map((s) => applySystem(u, s, 1))];

/** Sample points of a prop's ground footprint: centre plus the ends along its heading (rot = atan2(dx, dz)). */
function samples(p: Prop, halfLen: number, halfWid: number): [number, number][] {
	const fx = Math.sin(p.rot), fz = Math.cos(p.rot), sx = fz, sz = -fx;
	const pts: [number, number][] = [[p.x, p.z]];
	for (const a of [-1, 1]) for (const b of [-1, 1]) pts.push([p.x + fx * halfLen * a + sx * halfWid * b, p.z + fz * halfLen * a + sz * halfWid * b]);
	return pts;
}

function clashes(st: CityState, props: Prop[], halfLen: number, halfWid: number) {
	return props.filter((p) => samples(p, halfLen, halfWid).some(([x, z]) => buildingAt(u, st, x, z) >= 0)).map((p) => p.id);
}

test.each(states.map((s) => [s.systemId, s] as const))('%s: no prop stands inside a building', (_id, st) => {
	const bad = {
		parked: clashes(st, st.parked, 2.15, 0.85),
		lamps: clashes(st, st.lamps, 0.8, 0.25),
		cameras: clashes(st, st.cameras, 0.9, 0.2),
		banners: clashes(st, st.banners, 0.1, 0.1),
		trees: clashes(st, st.trees, 0.4, 0.4)
	};
	expect(bad).toEqual({ parked: [], lamps: [], cameras: [], banners: [], trees: [] });
});

test.each(states.map((s) => [s.systemId, s] as const))('%s: overlapping footprints share one fate', (_id, st) => {
	const p = st.buildings.present;
	const bad: string[] = [];
	for (const b of u.buildings) {
		if (!p[b.index]) continue;
		if (b.underFeatures?.some((f) => p[f]) && !b.protected) bad.push(`${b.id} under feature`);
		const n = b.nestedIn;
		if (n !== undefined && !b.landmark && !b.protected && st.systemId !== 'today') {
			const differs = st.buildings.style[n] !== st.buildings.style[b.index] && Math.abs(st.buildings.wallH[n] - st.buildings.wallH[b.index]) > 0.5;
			if (!p[n] || (differs && st.buildings.wallH[b.index] > st.buildings.wallH[n])) bad.push(`${b.id} pokes out of ${u.buildings[n].id}`);
		}
	}
	expect(bad).toEqual([]);
});
