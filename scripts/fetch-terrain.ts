// Samples EU-DEM (25 m) elevations on a regular grid around Bertoldsbrunnen via opentopodata.org
// and stores them as data/terrain.json. Heights are metres relative to the Bertoldsbrunnen.
// Run once: bun scripts/fetch-terrain.ts  (about 70 requests at 1 per second)
import { existsSync, writeFileSync } from 'node:fs';
import { BOX, CENTER, KX, KZ } from './region.ts';

const STEP = 25;
const nx = Math.round((BOX.x1 - BOX.x0) / STEP) + 1;
const nz = Math.round((BOX.z1 - BOX.z0) / STEP) + 1;
const out = 'data/terrain.json';
if (existsSync(out) && !process.argv.includes('--force')) {
	console.log('terrain: cached (use --force to refetch)');
	process.exit(0);
}

const pts: [number, number][] = [];
for (let j = 0; j < nz; j++)
	for (let i = 0; i < nx; i++) {
		const x = BOX.x0 + i * STEP, z = BOX.z0 + j * STEP;
		pts.push([CENTER.lat - z / KZ, CENTER.lon + x / KX]);
	}

const elev = new Float64Array(pts.length);
for (let k = 0; k < pts.length; k += 100) {
	const batch = pts.slice(k, k + 100);
	const url = `https://api.opentopodata.org/v1/eudem25m?locations=${batch.map(([a, b]) => `${a.toFixed(6)},${b.toFixed(6)}`).join('|')}`;
	for (let attempt = 0; ; attempt++) {
		const res = await fetch(url, { headers: { 'user-agent': 'freiburg-rebuilt/0.1 (educational city model)' } });
		if (res.ok) {
			const j = (await res.json()) as { results: { elevation: number | null }[] };
			j.results.forEach((r, i) => (elev[k + i] = r.elevation ?? NaN));
			break;
		}
		if (attempt > 4) throw new Error(`opentopodata ${res.status}`);
		await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
	}
	process.stdout.write(`\r${Math.min(k + 100, pts.length)}/${pts.length}`);
	await new Promise((r) => setTimeout(r, 1100));
}

// Reference: elevation at the Bertoldsbrunnen (grid cell nearest to 0,0).
const i0 = Math.round(-BOX.x0 / STEP), j0 = Math.round(-BOX.z0 / STEP);
const ref = elev[j0 * nx + i0];
const h = Array.from(elev, (e) => (Number.isFinite(e) ? Math.round((e - ref) * 10) / 10 : 0));
writeFileSync(
	out,
	JSON.stringify({ attribution: 'EU-DEM v1.1 (Copernicus) via opentopodata.org', ref: Math.round(ref * 10) / 10, x0: BOX.x0, z0: BOX.z0, step: STEP, nx, nz, h })
);
console.log(`\nterrain: ${nx}×${nz}, ref ${ref.toFixed(1)} m, range ${Math.min(...h)}…${Math.max(...h)}`);
