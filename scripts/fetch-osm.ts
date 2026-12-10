// Cuts the model area out of a Geofabrik OSM extract and stores each layer as GeoJSON in /data/osm.
// Needs osmium-tool (brew install osmium-tool) and the Freiburg extract:
//   https://download.geofabrik.de/europe/germany/baden-wuerttemberg/freiburg-regbez-latest.osm.pbf
// Run: bun scripts/fetch-osm.ts /path/to/freiburg-regbez-latest.osm.pbf
// (Public Overpass servers are not used: they rate-limit and ban repeated full-area queries.)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BOX, CENTER, KX, KZ } from './region.ts';

const src = process.argv[2];
if (!src) throw new Error('Usage: bun scripts/fetch-osm.ts <extract.osm.pbf>');

const pad = 60;
const bbox = [
	CENTER.lon + (BOX.x0 - pad) / KX,
	CENTER.lat - (BOX.z1 + pad) / KZ,
	CENTER.lon + (BOX.x1 + pad) / KX,
	CENTER.lat - (BOX.z0 - pad) / KZ
].map((v) => v.toFixed(5));

const dir = mkdtempSync(join(tmpdir(), 'osm-'));
const run = (args: string[]) => {
	const p = Bun.spawnSync(['osmium', ...args], { stderr: 'pipe' });
	if (p.exitCode !== 0) throw new Error(`osmium ${args[0]}: ${p.stderr.toString()}`);
};
run(['extract', '-b', bbox.join(','), '-s', 'smart', src, '-o', join(dir, 'box.osm.pbf'), '--overwrite']);
run(['export', join(dir, 'box.osm.pbf'), '-f', 'geojsonseq', '-a', 'type,id', '-o', join(dir, 'box.geojsonseq'), '--overwrite']);

type Tags = Record<string, string>;
type Feature = { type: 'Feature'; properties: Tags; geometry: { type: string; coordinates: unknown } };
const all: Feature[] = readFileSync(join(dir, 'box.geojsonseq'), 'utf8')
	.split('\n')
	.filter((l) => l.trim())
	.map((l) => JSON.parse(l.replace(/^\x1e/, '')));
rmSync(dir, { recursive: true });

const has = (t: Tags, k: string, re?: RegExp) => k in t && (!re || re.test(t[k]));
const LAYERS: Record<string, (t: Tags, g: string) => boolean> = {
	buildings: (t, g) => has(t, 'building') && g !== 'Point' && g !== 'LineString',
	roads: (t, g) => has(t, 'highway') && g === 'LineString',
	trams: (t, g) => has(t, 'railway', /^tram$/) && g === 'LineString',
	rail: (t, g) => has(t, 'railway', /^(rail|funicular|light_rail)$/) && g === 'LineString',
	green: (t, g) =>
		g !== 'Point' &&
		g !== 'LineString' &&
		(has(t, 'leisure', /^(park|garden|playground)$/) ||
			has(t, 'landuse', /^(grass|meadow|cemetery|recreation_ground|village_green|forest|vineyard|allotments)$/) ||
			has(t, 'natural', /^(wood|scrub)$/)),
	water: (t) => has(t, 'waterway') || has(t, 'natural', /^water$/),
	trees: (t, g) => g === 'Point' && has(t, 'natural', /^tree$/),
	landmarks: (t) =>
		has(t, 'historic') || has(t, 'tourism', /^(attraction|museum)$/) || has(t, 'amenity', /^place_of_worship$/) || has(t, 'man_made', /^tower$/)
};

mkdirSync('data/osm', { recursive: true });
for (const [name, test] of Object.entries(LAYERS)) {
	const features = all
		.filter((f) => test(f.properties, f.geometry.type))
		.map((f) => {
			const { '@type': type, '@id': id, ...tags } = f.properties;
			return { ...f, properties: { id: `${type}/${id}`, ...tags } };
		});
	writeFileSync(
		`data/osm/${name}.geojson`,
		JSON.stringify({ type: 'FeatureCollection', attribution: '© OpenStreetMap contributors, ODbL', source: src.split('/').pop(), features })
	);
	console.log(`${name}: ${features.length} features`);
}
