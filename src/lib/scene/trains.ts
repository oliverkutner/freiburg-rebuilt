import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hex } from '#lib/engine/palette.ts';
import type { Vec2 } from '#lib/engine/types.ts';
import { nightLit } from './nightlight';
import type { Terrain } from './terrain';

const CORRIDOR = { dx: 0.42, dz: -0.91, nx: 0.91, nz: 0.42 };
const BRIDGE_W = 15.5;
const RAMP_LEN = 32;

/** Compute shared Stadtbahnbrücke geometry aligned dead-center with the real OSM twin tram tracks. */
function stadtbahnSpec(station: Vec2, terrain: Terrain) {
	void station;
	// Exact OSM midpoint of the twin VAG tram tracks (tram#118/#119 & tram#120/#121) crossing Hauptbahnhof.
	const east: Vec2 = [-626.0, -163.4];
	const west: Vec2 = [-752.0, -201.2];
	const dx = west[0] - east[0], dz = west[1] - east[1];
	const len = Math.hypot(dx, dz) || 1;
	const ux = dx / len, uz = dz / len;
	const mx = (east[0] + west[0]) / 2, mz = (east[1] + west[1]) / 2;
	const deckY = terrain.heightAt(mx, mz) + 7.2;
	const eastToeG = terrain.heightAt(east[0] - ux * RAMP_LEN, east[1] - uz * RAMP_LEN);
	const westToeG = terrain.heightAt(west[0] + ux * RAMP_LEN, west[1] + uz * RAMP_LEN);
	return { east, west, dx, dz, ux, uz, len, mx, mz, deckY, eastToeG, westToeG };
}

/** Vertical lift above terrain (m) for tram tracks and moving trams/pedestrians riding over the Stadtbahnbrücke. */
export function stadtbahnBridgeLift(x: number, z: number, station: Vec2 | null, terrain: Terrain): number {
	if (!station) return 0;
	const b = stadtbahnSpec(station, terrain);
	const rx = x - b.east[0], rz = z - b.east[1];
	const s = rx * b.ux + rz * b.uz;
	if (s <= -RAMP_LEN || s >= b.len + RAMP_LEN) return 0;
	const lat = Math.abs(-rx * b.uz + rz * b.ux);
	if (lat > BRIDGE_W / 2 + 1.2) return 0;
	const g = terrain.heightAt(x, z);
	if (s >= 0 && s <= b.len) return Math.max(0, b.deckY + 0.16 - g);
	if (s < 0) {
		const t = (s + RAMP_LEN) / RAMP_LEN;
		return Math.max(0, b.eastToeG + (b.deckY + 0.12 - b.eastToeG) * t - g);
	}
	const t = 1 - (s - b.len) / RAMP_LEN;
	return Math.max(0, b.westToeG + (b.deckY + 0.12 - b.westToeG) * t - g);
}

/** Join track segments that share endpoints into long chains (a train needs a continuous line). */
function chains(lines: Vec2[][]): Vec2[][] {
	const key = (p: Vec2) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;
	const ends = new Map<string, number[]>();
	lines.forEach((l, i) => {
		for (const p of [l[0], l[l.length - 1]]) {
			const k = key(p);
			ends.set(k, [...(ends.get(k) ?? []), i]);
		}
	});
	const used = new Set<number>();
	const out: Vec2[][] = [];
	const extend = (chain: Vec2[], atEnd: boolean) => {
		for (;;) {
			const tip = atEnd ? chain[chain.length - 1] : chain[0];
			const next = (ends.get(key(tip)) ?? []).find((j) => !used.has(j));
			if (next == null) return;
			used.add(next);
			let seg = lines[next];
			if (key(seg[0]) !== key(tip)) seg = [...seg].reverse();
			if (atEnd) chain.push(...seg.slice(1));
			else chain.unshift(...seg.slice(1).reverse());
		}
	};
	lines.forEach((l, i) => {
		if (used.has(i)) return;
		used.add(i);
		const c = [...l];
		extend(c, true);
		extend(c, false);
		out.push(c);
	});
	return out;
}

type CoachVariant = 'iceMid' | 'iceNose' | 'bwegtMid' | 'bwegtDD' | 'bwegtNose';
const VARIANTS: CoachVariant[] = ['iceMid', 'iceNose', 'bwegtMid', 'bwegtDD', 'bwegtNose'];

interface Run {
	pts: Vec2[];
	cum: number[];
	len: number;
	stop: number;
	cars: number;
	carLen: number;
	offset: number;
	pattern: CoachVariant[];
}

const KINDS: { carLen: number; pattern: CoachVariant[] }[] = [
	// InterCity Express (ICE): crisp white high-speed train with DB crimson-red stripe & aerodynamic noses.
	{ carLen: 25.0, pattern: ['iceNose', 'iceMid', 'iceMid', 'iceMid', 'iceMid', 'iceMid', 'iceNose'] },
	// bwegt RE (Siemens Desiro HC): white body, bold Baden-Württemberg yellow roof stripe & doors, double-deck middle coaches.
	{ carLen: 22.2, pattern: ['bwegtNose', 'bwegtDD', 'bwegtDD', 'bwegtNose'] },
	// bwegt S-Bahn Breisgau (Alstom Coradia Continental BR 1440): single-deck EMU in white/yellow/charcoal livery.
	{ carLen: 22.2, pattern: ['bwegtNose', 'bwegtMid', 'bwegtMid', 'bwegtNose'] }
];

function paintBox(
	w: number,
	h: number,
	l: number,
	x: number,
	y: number,
	z: number,
	color: string,
	rx = 0
): THREE.BufferGeometry {
	let g: THREE.BufferGeometry = new THREE.BoxGeometry(w, h, l);
	if (rx) g.rotateX(rx);
	g.translate(x, y, z);
	g = g.index ? g.toNonIndexed() : g;
	g.deleteAttribute('uv');
	const [r, gr, b] = hex(color);
	const n = g.attributes.position.count;
	const col = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) {
		col[i * 3] = r;
		col[i * 3 + 1] = gr;
		col[i * 3 + 2] = b;
	}
	g.setAttribute('color', new THREE.BufferAttribute(col, 3));
	return g;
}

function plainBox(w: number, h: number, l: number, x: number, y: number, z: number, rx = 0): THREE.BufferGeometry {
	let g: THREE.BufferGeometry = new THREE.BoxGeometry(w, h, l);
	if (rx) g.rotateX(rx);
	g.translate(x, y, z);
	g = g.index ? g.toNonIndexed() : g;
	g.deleteAttribute('uv');
	return g;
}

function buildCoachGeos(variant: CoachVariant): { hull: THREE.BufferGeometry; windows: THREE.BufferGeometry } {
	const hull: THREE.BufferGeometry[] = [];
	const wins: THREE.BufferGeometry[] = [];
	const WHITE = '#f3f2ee';
	const ICE_ROOF = '#e2e0da';
	const ICE_RED = '#cf242b';
	const BWEGT_YELLOW = '#f4c41c';
	const CHARCOAL = '#24282f';
	const ROOF_DARK = '#31363e';
	const HEADLIGHT = '#fff3c8';

	if (variant === 'iceMid' || variant === 'iceNose') {
		const isNose = variant === 'iceNose';
		const L = 24.4;
		const zRear = -L / 2;
		const zCab = isNose ? L / 2 - 5.2 : L / 2;
		const mainLen = zCab - zRear;
		const mainZ = (zRear + zCab) / 2;

		// Underframe bogie skirt & gangway diaphragm.
		hull.push(paintBox(2.82, 0.62, mainLen - 0.2, 0, 0.56, mainZ, CHARCOAL));
		hull.push(paintBox(2.55, 3.1, 0.55, 0, 2.25, zRear - 0.15, CHARCOAL));
		if (!isNose) hull.push(paintBox(2.55, 3.1, 0.55, 0, 2.25, zCab + 0.15, CHARCOAL));

		// Crisp white ICE body & smooth light-grey roof crown.
		hull.push(paintBox(2.94, 2.65, mainLen, 0, 2.2, mainZ, WHITE));
		hull.push(paintBox(2.62, 0.48, mainLen - 0.1, 0, 3.74, mainZ, ICE_ROOF));

		// Iconic continuous DB crimson-red side stripe.
		hull.push(paintBox(3.0, 0.44, mainLen + 0.02, 0, 1.48, mainZ, ICE_RED));

		// Continuous dark passenger window band (glows warmly at night).
		wins.push(plainBox(2.98, 0.92, mainLen - 1.2, 0, 2.64, mainZ));

		if (isNose) {
			// Sleek 3-step aerodynamic ICE nose tapering toward +z with red nose stripe & raked cab glass.
			hull.push(paintBox(2.84, 0.58, 3.8, 0, 0.56, zCab + 1.9, CHARCOAL));
			hull.push(paintBox(2.86, 2.25, 2.1, 0, 2.02, zCab + 1.05, WHITE));
			hull.push(paintBox(2.56, 1.55, 1.9, 0, 1.66, zCab + 2.95, WHITE));
			hull.push(paintBox(2.12, 0.95, 1.5, 0, 1.32, zCab + 4.45, WHITE));
			// Aerodynamic sloped roof & cockpit windshield.
			hull.push(paintBox(2.5, 0.42, 2.4, 0, 3.38, zCab + 0.95, ICE_ROOF, 0.3));
			wins.push(plainBox(2.26, 0.34, 2.35, 0, 2.74, zCab + 2.02, 0.58));
			// DB red stripe wrapping cleanly along the tapered nose to the tip.
			hull.push(paintBox(2.92, 0.42, 2.15, 0, 1.46, zCab + 1.05, ICE_RED));
			hull.push(paintBox(2.62, 0.38, 1.95, 0, 1.38, zCab + 2.95, ICE_RED));
			hull.push(paintBox(2.18, 0.32, 1.52, 0, 1.26, zCab + 4.45, ICE_RED));
			hull.push(paintBox(1.5, 0.22, 0.25, 0, 1.12, zCab + 5.18, HEADLIGHT));
		}
	} else {
		// bwegt Baden-Württemberg Regional trains (Coradia Continental BR 1440 & Desiro HC BR 1462).
		const isNose = variant === 'bwegtNose';
		const isDD = variant === 'bwegtDD';
		const L = 21.6;
		const zRear = -L / 2;
		const zCab = isNose ? L / 2 - 3.6 : L / 2;
		const mainLen = zCab - zRear;
		const mainZ = (zRear + zCab) / 2;

		// Dark charcoal underframe skirt & articulated bellows joints.
		hull.push(paintBox(2.84, 0.68, mainLen - 0.1, 0, 0.6, mainZ, CHARCOAL));
		hull.push(paintBox(2.58, isDD ? 3.5 : 3.15, 0.62, 0, isDD ? 2.5 : 2.3, zRear - 0.22, CHARCOAL));
		if (!isNose) hull.push(paintBox(2.58, isDD ? 3.5 : 3.15, 0.62, 0, isDD ? 2.5 : 2.3, zCab + 0.22, CHARCOAL));

		if (isDD) {
			// Photo 1: Siemens Desiro HC double-deck middle coach (taller body, two window decks, white mid-belt).
			hull.push(paintBox(2.94, 3.02, mainLen, 0, 2.44, mainZ, WHITE));
			// Lower & upper continuous dark charcoal window bands + glowing windows.
			hull.push(paintBox(2.97, 0.86, mainLen - 0.4, 0, 1.46, mainZ, CHARCOAL));
			wins.push(plainBox(2.99, 0.72, mainLen - 1.0, 0, 1.46, mainZ));
			hull.push(paintBox(2.97, 0.88, mainLen - 0.4, 0, 3.14, mainZ, CHARCOAL));
			wins.push(plainBox(2.99, 0.74, mainLen - 1.0, 0, 3.14, mainZ));
			// Bold bwegt yellow cantrail stripes along both top roof edges + dark center roof cap.
			hull.push(paintBox(0.54, 0.56, mainLen + 0.02, -1.23, 4.14, mainZ, BWEGT_YELLOW));
			hull.push(paintBox(0.54, 0.56, mainLen + 0.02, 1.23, 4.14, mainZ, BWEGT_YELLOW));
			hull.push(paintBox(2.04, 0.34, mainLen - 0.1, 0, 4.3, mainZ, ROOF_DARK));
			// Bright yellow double doors near both ends (with center vertical seam).
			for (const dz of [-7.1, 7.1]) {
				hull.push(paintBox(3.04, 2.15, 1.68, 0, 1.88, dz, BWEGT_YELLOW));
				hull.push(paintBox(3.07, 2.05, 0.08, 0, 1.88, dz, CHARCOAL));
			}
		} else {
			// Photos 1–3: Single-deck bwegt coach (white body, charcoal window stripe, yellow cantrail & yellow doors).
			hull.push(paintBox(2.94, 2.66, mainLen, 0, 2.26, mainZ, WHITE));
			// Continuous dark charcoal window band with inset night-lit cabin windows.
			hull.push(paintBox(2.97, 1.12, mainLen - 0.3, 0, 2.38, mainZ, CHARCOAL));
			wins.push(plainBox(2.99, 0.94, mainLen - 1.0, 0, 2.38, mainZ));
			// Bold Baden-Württemberg yellow roof cantrail stripes (clearly visible from side & isometric overview!).
			hull.push(paintBox(0.56, 0.52, mainLen + 0.02, -1.22, 3.74, mainZ, BWEGT_YELLOW));
			hull.push(paintBox(0.56, 0.52, mainLen + 0.02, 1.22, 3.74, mainZ, BWEGT_YELLOW));
			// Dark charcoal center roof cap + rooftop HVAC pods (Photo 2).
			hull.push(paintBox(2.02, 0.28, mainLen - 0.1, 0, 3.92, mainZ, ROOF_DARK));
			for (const hz of isNose ? [-6.5, -0.5] : [-5.5, 5.5]) {
				hull.push(paintBox(1.55, 0.28, 3.2, 0, 4.14, hz, ROOF_DARK));
			}
			// Bright yellow double doors cutting cleanly through the dark window band (Photos 1 & 2).
			const doorZs = isNose ? [-6.0, 1.8] : [-5.2, 5.2];
			for (const dz of doorZs) {
				hull.push(paintBox(3.04, 2.42, 1.66, 0, 2.04, dz, BWEGT_YELLOW));
				hull.push(paintBox(3.07, 2.32, 0.08, 0, 2.04, dz, CHARCOAL));
			}

			if (isNose) {
				// Photos 1 & 3: Sloped Coradia/Desiro cab nose with iconic curved yellow V-frame around dark windshield.
				hull.push(paintBox(2.74, 0.62, 3.2, 0, 0.58, zCab + 1.6, CHARCOAL));
				hull.push(paintBox(2.86, 2.35, 1.8, 0, 2.08, zCab + 0.9, WHITE));
				hull.push(paintBox(2.54, 1.72, 1.65, 0, 1.72, zCab + 2.55, WHITE));
				// Curved yellow front surround sweeping from cantrail down around the windshield to the yellow chin!
				hull.push(paintBox(0.54, 0.52, 2.1, -1.16, 3.52, zCab + 0.85, BWEGT_YELLOW, 0.26));
				hull.push(paintBox(0.54, 0.52, 2.1, 1.16, 3.52, zCab + 0.85, BWEGT_YELLOW, 0.26));
				hull.push(paintBox(2.38, 0.36, 2.45, 0, 2.66, zCab + 1.84, BWEGT_YELLOW, 0.72));
				hull.push(paintBox(2.18, 0.88, 0.95, 0, 1.44, zCab + 3.05, BWEGT_YELLOW, -0.14));
				// Dark roof brow & raked front driver windshield framed inside the bright yellow V-mask.
				hull.push(paintBox(1.96, 0.36, 1.75, 0, 3.7, zCab + 0.72, ROOF_DARK, 0.26));
				wins.push(plainBox(1.78, 0.32, 2.15, 0, 2.74, zCab + 2.0, 0.72));
				// Twin warm LED headlights + dark Scharfenberg coupler box at nose tip.
				hull.push(paintBox(0.32, 0.24, 0.22, -0.78, 1.54, zCab + 3.48, HEADLIGHT));
				hull.push(paintBox(0.32, 0.24, 0.22, 0.78, 1.54, zCab + 3.48, HEADLIGHT));
				hull.push(paintBox(0.85, 0.42, 0.65, 0, 0.78, zCab + 3.65, CHARCOAL));
			}
		}
	}

	return {
		hull: mergeGeometries(hull)!,
		windows: mergeGeometries(wins)!
	};
}

/** Mainline trains at the Hauptbahnhof: ICE & bwegt regional trains glide in, stop and depart. */
export class Trains {
	readonly group = new THREE.Group();
	private hullMeshes = new Map<CoachVariant, THREE.InstancedMesh>();
	private winMeshes = new Map<CoachVariant, THREE.InstancedMesh>();
	private runs: Run[] = [];
	private m = new THREE.Matrix4();
	private q = new THREE.Quaternion();
	private tmpP = new THREE.Vector3();
	private tmpD = new THREE.Vector3();
	private tmpSc = new THREE.Vector3();
	private yAxis = new THREE.Vector3(0, 1, 0);
	private counts = new Map<CoachVariant, number>();

	constructor(rail: Vec2[][], station: Vec2 | null, private terrain: Terrain) {
		const lines = chains(rail.filter((l) => l.length >= 2))
			.map((pts) => {
				const cum = [0];
				for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
				return { pts, cum, len: cum[cum.length - 1] };
			})
			.filter((l) => l.len > 350)
			.sort((a, b) => b.len - a.len)
			.slice(0, 6);
		const cap = new Map<CoachVariant, number>(VARIANTS.map((v) => [v, 0]));
		lines.forEach((l, i) => {
			const k = KINDS[i % KINDS.length];
			// Stop where the line passes closest to the station building.
			let stop = l.len / 2;
			if (station) {
				let best = Infinity;
				for (let idx = 0; idx < l.pts.length; idx++) {
					const d = Math.hypot(l.pts[idx][0] - station[0], l.pts[idx][1] - station[1]);
					if (d < best) { best = d; stop = l.cum[idx]; }
				}
			}
			this.runs.push({ ...l, stop, cars: k.pattern.length, carLen: k.carLen, offset: i * 37, pattern: k.pattern });
			for (const v of k.pattern) cap.set(v, (cap.get(v) ?? 0) + 1);
		});

		const hullMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, flatShading: true });
		const winMat = nightLit(new THREE.MeshStandardMaterial({ color: '#1c232b', roughness: 0.18, metalness: 0.35 }), 'window', 0.62);
		for (const v of VARIANTS) {
			const maxCount = Math.max(1, cap.get(v) ?? 1);
			const { hull, windows } = buildCoachGeos(v);
			const hm = new THREE.InstancedMesh(hull, hullMat, maxCount);
			const wm = new THREE.InstancedMesh(windows, winMat, maxCount);
			for (const im of [hm, wm]) {
				im.count = 0;
				im.frustumCulled = false;
				im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
				im.castShadow = false;
				im.receiveShadow = true;
				this.group.add(im);
			}
			this.hullMeshes.set(v, hm);
			this.winMeshes.set(v, wm);
			this.counts.set(v, 0);
		}
		if (station) this.buildPlatforms(rail, station);
		this.group.userData.terrain = 'none';
	}

	/**
	 * Station platforms, butterfly canopies, concourse underpass stair/lift hoods, and the elevated
	 * Stadtbahnbrücke (tram & pedestrian interchange bridge) spanning all Hauptbahnhof tracks.
	 */
	private buildPlatforms(rail: Vec2[][], station: Vec2) {
		// Corridor axis aligned with the Hauptbahnhof concourse (northward along tracks, eastward toward Bismarckallee).
		const dx = 0.42, dz = -0.91, nx = 0.91, nz = 0.42;
		const toWorld = (along: number, across: number): Vec2 => [
			station[0] + dx * along + nx * across,
			station[1] + dz * along + nz * across
		];

		// Find exact rail track cross-sections at any `along` coordinate so platforms never clip trains.
		const tracksAt = (targetAlong: number) => {
			const hits: number[] = [];
			for (const line of rail) {
				for (let i = 1; i < line.length; i++) {
					const a = line[i - 1], b = line[i];
					const la = (a[0] - station[0]) * dx + (a[1] - station[1]) * dz;
					const lb = (b[0] - station[0]) * dx + (b[1] - station[1]) * dz;
					if ((la <= targetAlong && lb >= targetAlong) || (lb <= targetAlong && la >= targetAlong)) {
						const t = lb === la ? 0.5 : (targetAlong - la) / (lb - la);
						const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
						const ac = (x - station[0]) * nx + (z - station[1]) * nz;
						if (ac > -115 && ac < -15) hits.push(ac);
					}
				}
			}
			hits.sort((a, b) => a - b);
			const clusters: number[] = [];
			for (const h of hits) {
				if (!clusters.length || h - clusters[clusters.length - 1] > 8) clusters.push(h);
				else clusters[clusters.length - 1] = (clusters[clusters.length - 1] + h) / 2;
			}
			return clusters;
		};

		// Derive start (south, just past Stadtbahnbrücke) and end (north concourse) positions for each platform.
		const aStart = -214, aEnd = 82;
		const tStart = tracksAt(-192);
		const tEnd = tracksAt(60);
		if (tStart.length < 2 || tEnd.length < 2) return;

		const count = Math.min(tStart.length, tEnd.length);
		const platforms: { acStart: number; acEnd: number; width: number; island: boolean }[] = [];
		// Island platforms between every adjacent pair of rail track corridors.
		for (let i = 0; i + 1 < count; i++) {
			const g0 = tStart[i + 1] - tStart[i], g1 = tEnd[i + 1] - tEnd[i];
			const gap = Math.min(g0, g1);
			if (gap >= 11) {
				platforms.push({
					acStart: (tStart[i] + tStart[i + 1]) / 2,
					acEnd: (tEnd[i] + tEnd[i + 1]) / 2,
					width: Math.min(6.6, gap - 6.8),
					island: true
				});
			}
		}
		// Gleis 1 side platform hugging Track 1 on the station concourse side.
		platforms.push({
			acStart: tStart[count - 1] + 5.2,
			acEnd: tEnd[count - 1] + 5.0,
			width: 4.8,
			island: false
		});

		const slabs: THREE.BufferGeometry[] = [];
		const edges: THREE.BufferGeometry[] = [];
		const canopies: THREE.BufferGeometry[] = [];
		const glass: THREE.BufferGeometry[] = [];
		const steel: THREE.BufferGeometry[] = [];
		const signs: THREE.BufferGeometry[] = [];
		const concrete: THREE.BufferGeometry[] = [];
		const dark: THREE.BufferGeometry[] = [];

		const up = new THREE.Vector3(0, 1, 0);
		const orient = (g: THREE.BufferGeometry, yaw: number, x: number, y: number, z: number) => {
			g.rotateY(yaw);
			g.translate(x, y, z);
			return g;
		};
		const beam = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h = w) => {
			const dir = new THREE.Vector3(bx - ax, by - ay, bz - az);
			const len = dir.length();
			const yAxis = dir.normalize();
			const xAxis = new THREE.Vector3().crossVectors(up, yAxis).normalize();
			const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
			const g = new THREE.BoxGeometry(w, len, h);
			g.applyMatrix4(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis));
			g.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
			return g;
		};

		// Interpolate across along a platform from aStart (-214) to aEnd (+82) (calibrated at -192 and +60).
		const acAt = (p: (typeof platforms)[number], along: number) => p.acStart + ((along - -192) / (60 - -192)) * (p.acEnd - p.acStart);

		for (const sp of platforms) {
			const [x0, z0] = toWorld(aStart, acAt(sp, aStart));
			const [x1, z1] = toWorld(aEnd, acAt(sp, aEnd));
			const pYaw = Math.atan2(x1 - x0, z1 - z0);
			const segs = 9;
			const segAlong = (aEnd - aStart) / segs;

			for (let k = 0; k < segs; k++) {
				const l0 = aStart + k * segAlong, l1 = l0 + segAlong, lm = (l0 + l1) / 2;
				const [sx0, sz0] = toWorld(l0, acAt(sp, l0));
				const [sx1, sz1] = toWorld(l1, acAt(sp, l1));
				const segLen = Math.hypot(sx1 - sx0, sz1 - sz0);
				const [mx, mz] = toWorld(lm, acAt(sp, lm));
				const sg = this.terrain.heightAt(mx, mz);
				// Platform slab with deep below-ground footing + white tactile safety strips along both edges.
				slabs.push(orient(new THREE.BoxGeometry(sp.width, 2.4, segLen + 0.25), pYaw, mx, sg - 0.25, mz));
				for (const side of [-1, 1]) {
					edges.push(orient(new THREE.BoxGeometry(0.28, 0.06, segLen).translate(side * (sp.width / 2 - 0.38), 0, 0), pYaw, mx, sg + 0.98, mz));
				}
			}

			// Modern butterfly glass-and-steel platform canopies running from the Stadtbahnbrücke (-180) to north concourse (+68).
			const canStart = -180, canEnd = 68;
			const roofW = Math.max(3.6, sp.width - 0.4);
			for (let l = canStart; l < canEnd; l += 16) {
				const lNext = Math.min(canEnd, l + 16), lm = (l + lNext) / 2;
				const [pA0, pA1] = toWorld(l, acAt(sp, l));
				const [pB0, pB1] = toWorld(lNext, acAt(sp, lNext));
				const sLen = Math.hypot(pB0 - pA0, pB1 - pA1);
				const [mx, mz] = toWorld(lm, acAt(sp, lm));
				const gY = this.terrain.heightAt(mx, mz);
				// Sleek double-wing roof deck with central glazed skylight strip & Y-shaped silver steel columns.
				for (const side of [-1, 1]) {
					canopies.push(
						orient(
							new THREE.BoxGeometry(roofW * 0.38, 0.22, sLen + 0.1).rotateZ(side * -0.09).translate(side * (roofW * 0.31), 0, 0),
							pYaw, mx, gY + 5.05, mz
						)
					);
				}
				glass.push(orient(new THREE.BoxGeometry(roofW * 0.28, 0.14, sLen), pYaw, mx, gY + 4.92, mz));
				// Central steel mast + Y-brace arms supporting the butterfly canopy.
				steel.push(orient(new THREE.BoxGeometry(0.28, 4.05, 0.28), pYaw, mx, gY + 2.95, mz));
				for (const side of [-1, 1]) {
					steel.push(
						orient(
							new THREE.BoxGeometry(0.16, 1.35, 0.16).rotateZ(side * 0.65).translate(side * 0.48, 0, 0),
							pYaw, mx, gY + 4.55, mz
						)
					);
				}
				// Iconic dark-blue DB platform signage hanging below the canopy every 32 m.
				if (Math.round((l - canStart) / 16) % 2 === 0) {
					signs.push(orient(new THREE.BoxGeometry(2.2, 0.55, 0.14), pYaw, mx, gY + 4.15, mz));
				}
			}

			// Glazed concourse-underpass stair & elevator access hoods on island platforms opposite the main hall (along ≈ +8).
			if (sp.island) {
				const [ux, uz] = toWorld(8, acAt(sp, 8));
				const ug = this.terrain.heightAt(ux, uz);
				// Glass escalator/stairwell hood emerging cleanly on the platform + compact glass elevator shaft.
				dark.push(orient(new THREE.BoxGeometry(2.8, 0.4, 11.5), pYaw, ux, ug + 0.95, uz));
				glass.push(orient(new THREE.BoxGeometry(3.2, 2.4, 12.0), pYaw, ux, ug + 2.15, uz));
				steel.push(orient(new THREE.BoxGeometry(3.4, 0.24, 12.4), pYaw, ux, ug + 3.4, uz));
				// Glass lift kiosk just north of the stairwell.
				const [lx, lz] = toWorld(20, acAt(sp, 20));
				const lg = this.terrain.heightAt(lx, lz);
				glass.push(orient(new THREE.BoxGeometry(2.4, 3.6, 2.4), pYaw, lx, lg + 2.75, lz));
				steel.push(orient(new THREE.BoxGeometry(2.65, 0.26, 2.65), pYaw, lx, lg + 4.6, lz));
			}
		}

		// ---- Elevated Stadtbahnbrücke (Stühlingerbrücke) crossing ALL Hauptbahnhof platforms!
		// Shared spec aligns the bridge deck, ramps, OSM tram tracks, and moving VAG trams to the millimeter.
		const br = stadtbahnSpec(station, this.terrain);
		const brEast = br.east, brWest = br.west;
		const brDx = br.dx, brDz = br.dz, brLen = br.len;
		const brMx = br.mx, brMz = br.mz;
		const brYaw = Math.atan2(-brDz, brDx); // local +X runs east → west across tracks
		const brY = br.deckY;
		const brW = BRIDGE_W;

		const brRot = new THREE.Quaternion().setFromAxisAngle(up, brYaw);
		const placeBr = (g: THREE.BufferGeometry) => g.applyQuaternion(brRot).translate(brMx, brY, brMz);

		// Main concrete & steel box-girder transit bridge deck + side glass-and-steel parapets.
		concrete.push(placeBr(new THREE.BoxGeometry(brLen, 1.1, brW).translate(0, -0.55, 0)));
		slabs.push(placeBr(new THREE.BoxGeometry(brLen, 0.16, brW - 1.2).translate(0, 0.08, 0)));
		for (const sz of [-brW / 2 + 0.15, brW / 2 - 0.15]) {
			glass.push(placeBr(new THREE.BoxGeometry(brLen, 1.35, 0.16).translate(0, 0.72, sz)));
			steel.push(placeBr(new THREE.BoxGeometry(brLen, 0.18, 0.28).translate(0, 1.45, sz)));
		}
		// Iconic central glass-and-silver-steel VAG tram stop canopy on the Stadtbahnbrücke!
		const stopLen = 68;
		glass.push(placeBr(new THREE.BoxGeometry(stopLen, 0.22, brW - 2.4).translate(-6, 4.95, 0)));
		for (let x = -stopLen / 2 - 6; x <= stopLen / 2 - 6; x += 8.5) {
			steel.push(placeBr(new THREE.BoxGeometry(0.28, 0.36, brW - 1.8).translate(x, 4.95, 0)));
			for (const sz of [-brW / 2 + 1.4, brW / 2 - 1.4]) {
				steel.push(placeBr(new THREE.BoxGeometry(0.28, 4.9, 0.28).translate(x, 2.45, sz)));
			}
		}
		// Sloping concrete approach ramps descending onto Bismarckallee (+east) and Stühlinger (-west).
		for (const [endPt, dirSign, endG] of [
			[brEast, -1, br.eastToeG],
			[brWest, 1, br.westToeG]
		] as const) {
			const rx = endPt[0] + br.ux * dirSign * (RAMP_LEN / 2);
			const rz = endPt[1] + br.uz * dirSign * (RAMP_LEN / 2);
			const drop = brY - endG;
			const rShape = new THREE.Shape([
				new THREE.Vector2(-RAMP_LEN / 2, -drop - 1.5),
				new THREE.Vector2(RAMP_LEN / 2, -drop - 1.5),
				new THREE.Vector2(RAMP_LEN / 2, dirSign > 0 ? -drop : 0),
				new THREE.Vector2(-RAMP_LEN / 2, dirSign > 0 ? 0 : -drop)
			]);
			const rGeo = new THREE.ExtrudeGeometry(rShape, { depth: brW - 1.0, bevelEnabled: false }).translate(0, 0, -(brW - 1.0) / 2);
			rGeo.applyQuaternion(brRot);
			rGeo.translate(rx, brY, rz);
			concrete.push(rGeo);
		}

		// Support piers, sloped glazed stairways & glass elevator towers descending from Stadtbahnbrücke onto EVERY platform!
		// Compute exact geometric intersection of each skewed platform centerline with the bridge axis.
		for (const sp of platforms) {
			const [sx0, sz0] = toWorld(aStart, acAt(sp, aStart));
			const [sx1, sz1] = toWorld(aEnd, acAt(sp, aEnd));
			const pdx = sx1 - sx0, pdz = sz1 - sz0;
			const pLen = Math.hypot(pdx, pdz) || 1;
			const ux = pdx / pLen, uz = pdz / pLen;
			const pYaw = Math.atan2(ux, uz);
			// Solve (sx0 + t*ux, sz0 + t*uz) = brEast + u*(br.ux, br.uz).
			const det = ux * br.uz - uz * br.ux;
			const t = Math.abs(det) > 1e-5 ? ((brEast[0] - sx0) * br.uz - (brEast[1] - sz0) * br.ux) / det : 20;
			const px = sx0 + ux * t, pz = sz0 + uz * t;
			const pG = this.terrain.heightAt(px, pz);
			const hClear = brY - 0.8 - pG;
			for (const off of [-4.2, 4.2]) {
				concrete.push(new THREE.CylinderGeometry(0.55, 0.65, hClear + 1.2, 8).translate(px + ux * off, pG + hClear / 2, pz + uz * off));
			}
			// Glass elevator shaft rising straight from platform level through the Stadtbahnbrücke deck!
			const ex = px - ux * 9.5, ez = pz - uz * 9.5;
			const eg = this.terrain.heightAt(ex, ez);
			glass.push(orient(new THREE.BoxGeometry(2.6, brY - eg + 2.8, 2.6), pYaw, ex, eg + (brY - eg + 2.8) / 2, ez));
			steel.push(orient(new THREE.BoxGeometry(2.85, 0.28, 2.85), pYaw, ex, brY + 2.8, ez));
			// Sloped covered staircase/escalator descending northward from the Stadtbahnbrücke onto the platform!
			const topX = px + ux * 7.5, topZ = pz + uz * 7.5;
			const botX = px + ux * 23.5, botZ = pz + uz * 23.5;
			const botG = this.terrain.heightAt(botX, botZ) + 0.95;
			concrete.push(beam(topX, brY - 0.3, topZ, botX, botG, botZ, 2.8, 0.65));
			glass.push(beam(topX, brY + 1.5, topZ, botX, botG + 1.8, botZ, 3.0, 2.5));
			steel.push(beam(topX, brY + 2.8, topZ, botX, botG + 3.1, botZ, 3.2, 0.25));
		}

		const add = (
			geos: THREE.BufferGeometry[],
			color: string,
			opts: THREE.MeshStandardMaterialParameters = {},
			shadow = true,
			nl?: Parameters<typeof nightLit>[1],
			nlScale = 1
		) => {
			if (!geos.length) return;
			const norm = geos.map((g) => {
				const g2 = g.index ? g.toNonIndexed() : g;
				g2.deleteAttribute('uv');
				return g2;
			});
			const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...opts });
			if (nl) nightLit(m, nl, nlScale);
			const mesh = new THREE.Mesh(mergeGeometries(norm), m);
			mesh.castShadow = shadow;
			mesh.receiveShadow = true;
			this.group.add(mesh);
		};
		add(slabs, '#dcd5c9', {}, true, 'accent', 0.35);
		add(edges, '#f4efe2', { roughness: 0.7 }, false);
		add(canopies, '#cfd6dc', { metalness: 0.35, roughness: 0.45 }, true, 'glass', 0.45);
		add(glass, '#7c9fb2', { metalness: 0.3, roughness: 0.18 }, false, 'glass', 0.85);
		add(steel, '#6d757d', { metalness: 0.45, roughness: 0.42 }, false);
		add(signs, '#1b3e7c', { roughness: 0.5 }, false, 'accent', 0.7);
		add(concrete, '#ccc5b8', { roughness: 0.9 });
		add(dark, '#2d3136', { roughness: 0.7 }, false, 'arcade', 0.65);
	}

	private sample(r: Run, s: number, out: THREE.Vector3, dir: THREE.Vector3) {
		s = Math.min(Math.max(s, 0), r.len);
		let i = 1;
		while (i < r.cum.length - 1 && r.cum[i] < s) i++;
		const a = r.pts[i - 1], b = r.pts[i], seg = r.cum[i] - r.cum[i - 1] || 1, t = (s - r.cum[i - 1]) / seg;
		const x = a[0] + (b[0] - a[0]) * t, z = a[1] + (b[1] - a[1]) * t;
		out.set(x, this.terrain.heightAt(x, z) + 0.3, z);
		dir.set(b[0] - a[0], 0, b[1] - a[1]).normalize();
	}

	/** Each run: enter from one end, brake into the station, dwell 25 s, accelerate out; then back. */
	update(t: number) {
		for (const v of VARIANTS) this.counts.set(v, 0);
		const p = this.tmpP, d = this.tmpD, sc = this.tmpSc;
		for (const r of this.runs) {
			const v = 16, dwell = 25, train = r.cars * r.carLen;
			const approach = r.stop + train / 2, leave = r.len - r.stop + train / 2;
			const ta = (approach / v) * 1.4, tl = (leave / v) * 1.4, cycle = ta + dwell + tl;
			const k = (t + r.offset) % (cycle * 2);
			const back = k >= cycle;
			const u = back ? k - cycle : k;
			// Head position along the line, eased into and out of the stop.
			let head: number;
			if (u < ta) { const e = u / ta; head = -train / 2 + approach * (1 - (1 - e) * (1 - e)); }
			else if (u < ta + dwell) head = r.stop + train / 2;
			else { const e = (u - ta - dwell) / tl; head = r.stop + train / 2 + leave * e * e; }
			if (back) head = r.len - head + train;
			const sign = back ? -1 : 1;
			for (let c = 0; c < r.cars; c++) {
				const s = back ? head - train + c * r.carLen + r.carLen / 2 : head - c * r.carLen - r.carLen / 2;
				const visible = s > 0 && s < r.len;
				if (!visible) continue;
				this.sample(r, s, p, d);
				d.multiplyScalar(sign);
				// Rear end car faces outward (180° flipped so both train ends have forward-pointing noses).
				if (c === r.cars - 1) d.negate();
				this.q.setFromAxisAngle(this.yAxis, Math.atan2(d.x, d.z));
				sc.set(1, 1, 1);
				this.m.compose(p, this.q, sc);
				const variant = r.pattern[c];
				const idx = this.counts.get(variant) ?? 0;
				this.hullMeshes.get(variant)!.setMatrixAt(idx, this.m);
				this.winMeshes.get(variant)!.setMatrixAt(idx, this.m);
				this.counts.set(variant, idx + 1);
			}
		}
		for (const v of VARIANTS) {
			const cnt = this.counts.get(v) ?? 0;
			const hm = this.hullMeshes.get(v)!;
			const wm = this.winMeshes.get(v)!;
			hm.count = cnt;
			wm.count = cnt;
			hm.instanceMatrix.needsUpdate = true;
			wm.instanceMatrix.needsUpdate = true;
		}
	}
}
