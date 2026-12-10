import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { parseProposedSystem } from './ai-rules';
import { applySystem, baselineState, greenArea } from './engine';
import { computeMetrics } from './metrics';
import { SystemSchema } from './schema';
import type { CityJSON } from './types';
import { buildUniverse } from './universe';

const city = JSON.parse(readFileSync('static/city.json', 'utf8')) as CityJSON;
const u = buildUniverse(city);
const dir = 'src/lib/systems';
const systems = readdirSync(dir)
	.filter((f) => f.endsWith('.json'))
	.map((f) => SystemSchema.parse(JSON.parse(readFileSync(`${dir}/${f}`, 'utf8'))));

describe('systems', () => {
	test('six valid systems', () => expect(systems.length).toBe(6));

	test('extremist rule sets are rejected', () => {
		const bad = { ...systems[0], id: 'x', name: 'Nazi Germany' };
		expect(SystemSchema.safeParse(bad).success).toBe(false);
	});
});

describe('engine', () => {
	test('same seed + system gives identical state', () => {
		for (const s of systems) {
			const a = applySystem(u, s, 42), b = applySystem(u, s, 42);
			expect(Buffer.from(a.buildings.wallH.buffer).equals(Buffer.from(b.buildings.wallH.buffer))).toBe(true);
			expect(a.trees.map((t) => t.id)).toEqual(b.trees.map((t) => t.id));
		}
	});

	test('protected sites never change', () => {
		const base = baselineState(u, 1);
		for (const s of systems) {
			const st = applySystem(u, s, 1);
			for (const b of u.buildings.filter((b) => b.protected)) {
				expect(st.buildings.present[b.index]).toBe(1);
				expect(st.buildings.wallH[b.index]).toBe(base.buildings.wallH[b.index]);
			}
		}
	});

	test('summary', () => {
		const rows = [baselineState(u, 1), ...systems.map((s) => applySystem(u, s, 1))].map((st) => {
			const m = computeMetrics(u, st);
			return {
				id: st.systemId,
				present: st.buildings.present.reduce((a, v) => a + v, 0),
				maxH: Math.round(Math.max(...st.buildings.wallH)),
				green: +greenArea(u, st).share.toFixed(3),
				trees: st.trees.length,
				parked: st.parked.length,
				cams: st.cameras.length,
				residents: m.residentsPerHa.value,
				carShare: m.carSpace.value,
				walk: m.walkToPark.value,
				historic: m.historicKept.value
			};
		});
		console.table(rows);
		expect(rows.length).toBe(7);
	});

	test('park fences are split into <= 10 m segments aligned with edges', () => {
		for (const s of systems) {
			const st = applySystem(u, s, 1);
			for (const f of st.fences) {
				expect(f.s).toBeGreaterThan(0);
				expect(f.s).toBeLessThanOrEqual(10.001);
				expect(Number.isFinite(f.rot)).toBe(true);
				const m = f.id.match(/^f(\d+)-(\d+)-(\d+)$/);
				expect(m).not.toBeNull();
				const g = u.green[Number(m![1])];
				const k = Number(m![2]);
				const [ax, az] = g.ring[k];
				const [bx, bz] = g.ring[(k + 1) % g.ring.length];
				const dx = bx - ax, dz = bz - az;
				const len = Math.hypot(dx, dz);
				// Rotating local +X by f.rot yields (cos(rot), -sin(rot)), which must match (dx/len, dz/len).
				expect(Math.cos(f.rot)).toBeCloseTo(dx / len, 5);
				expect(-Math.sin(f.rot)).toBeCloseTo(dz / len, 5);
			}
		}
	});

	test('kerbside parked cars only use linear car roads and never overlap cars or trees', () => {
		const states = [baselineState(u, 1), ...systems.map((s) => applySystem(u, s, 1))];
		for (const st of states) {
			for (const p of st.parked) {
				const m = p.id.match(/^p(\d+)-/);
				if (!m) continue;
				const r = u.roads[Number(m[1])];
				expect(r.car).toBe(true);
				expect(r.area).toBe(false);
				expect(r.pedestrian).toBe(false);
				expect(r.kind).not.toBe('pedestrian');
				expect(r.kind).not.toBe('footway');
				expect(r.kind).not.toBe('cycleway');
				expect(r.kind).not.toBe('service');
			}
			// Spot-check spatial non-overlap between parked cars and trees / other parked cars.
			const circles = st.parked.map((p) => {
				const fx = Math.sin(p.rot) * 1.15, fz = Math.cos(p.rot) * 1.15;
				return [p.x + fx, p.z + fz, p.x - fx, p.z - fz] as const;
			});
			for (let i = 0; i < circles.length; i++) {
				const [ax, az, bx, bz] = circles[i];
				for (let j = i + 1; j < circles.length; j++) {
					const [cx, cz, dx, dz] = circles[j];
					expect(Math.hypot(ax - cx, az - cz)).toBeGreaterThanOrEqual(2.29);
					expect(Math.hypot(ax - dx, az - dz)).toBeGreaterThanOrEqual(2.29);
					expect(Math.hypot(bx - cx, bz - cz)).toBeGreaterThanOrEqual(2.29);
					expect(Math.hypot(bx - dx, bz - dz)).toBeGreaterThanOrEqual(2.29);
				}
				for (const t of st.trees) {
					expect(Math.hypot(ax - t.x, az - t.z)).toBeGreaterThanOrEqual(2.34);
					expect(Math.hypot(bx - t.x, bz - t.z)).toBeGreaterThanOrEqual(2.34);
				}
			}
		}
	});
});

describe('ai rules validation', () => {
	test('accepts fenced valid JSON and rejects invalid or extremist payloads', () => {
		const validJson = '```json\n' + JSON.stringify(systems[0]) + '\n```';
		const ok = parseProposedSystem(validJson);
		expect(ok.ok).toBe(true);

		expect(parseProposedSystem('not json').ok).toBe(false);
		expect(parseProposedSystem({ ...systems[0], maxBuildingHeight: 9999 }).ok).toBe(false);
		expect(parseProposedSystem({ ...systems[0], id: 'bad', name: 'Fascist state' }).ok).toBe(false);
	});
});
