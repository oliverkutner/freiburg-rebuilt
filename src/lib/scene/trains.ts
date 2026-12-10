import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Vec2 } from '#lib/engine/types.ts';
import type { Terrain } from './terrain';

const CORRIDOR = { dx: 0.42, dz: -0.91, nx: 0.91, nz: 0.42 };
const BRIDGE_W = 15.5;
const RAMP_LEN = 28;

/** Compute shared Stadtbahnbrücke geometry from the station origin so bridge, tram tracks, and trams agree exactly. */
function stadtbahnSpec(station: Vec2, terrain: Terrain) {
	const toW = (along: number, across: number): Vec2 => [
		station[0] + CORRIDOR.dx * along + CORRIDOR.nx * across,
		station[1] + CORRIDOR.dz * along + CORRIDOR.nz * across
	];
	// Aligned dead-center with the real OSM twin tram tracks crossing Hauptbahnhof (Bismarckallee → Stühlinger).
	const east = toW(-189, 24);
	const west = toW(-200, -110);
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

interface Run {
	pts: Vec2[];
	cum: number[];
	len: number;
	stop: number;
	cars: number;
	carLen: number;
	offset: number;
	first: number;
	kind: number;
}

const KINDS = [
	{ body: '#f4f3ef', stripe: '#d1262c', carLen: 26, cars: 7 }, // ICE
	{ body: '#d8312b', stripe: '#f1efe9', carLen: 24, cars: 4 }, // regional
	{ body: '#e9e6df', stripe: '#3d6fb5', carLen: 22, cars: 3 } // local
];

/** Mainline trains at the Hauptbahnhof: they glide in, stop at the platforms and leave again. */
export class Trains {
	readonly group = new THREE.Group();
	private meshes: THREE.InstancedMesh[] = [];
	private runs: Run[] = [];
	private m = new THREE.Matrix4();
	private q = new THREE.Quaternion();
	private tmpP = new THREE.Vector3();
	private tmpD = new THREE.Vector3();
	private tmpSc = new THREE.Vector3();
	private zAxis = new THREE.Vector3(0, 0, 1);
	private counts = new Int32Array(KINDS.length * 2);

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
		let total = 0;
		lines.forEach((l, i) => {
			const kind = i % KINDS.length;
			// Stop where the line passes closest to the station building.
			let stop = l.len / 2;
			if (station) {
				let best = Infinity;
				for (let k = 0; k < l.pts.length; k++) {
					const d = Math.hypot(l.pts[k][0] - station[0], l.pts[k][1] - station[1]);
					if (d < best) { best = d; stop = l.cum[k]; }
				}
			}
			const k = KINDS[kind];
			this.runs.push({ ...l, stop, cars: k.cars, carLen: k.carLen, offset: i * 37, first: total, kind });
			total += k.cars;
		});

		const body = new THREE.BoxGeometry(2.9, 3.4, 1).translate(0, 2.2, 0);
		const roof = new THREE.BoxGeometry(2.6, 0.4, 1).translate(0, 4.1, 0);
		for (const k of KINDS) {
			const mats = [new THREE.MeshStandardMaterial({ color: k.body, roughness: 0.5, flatShading: true }), new THREE.MeshStandardMaterial({ color: k.stripe, roughness: 0.5 })];
			const stripe = new THREE.BoxGeometry(2.95, 0.5, 1).translate(0, 1.4, 0);
			const mesh = new THREE.InstancedMesh(mergeGeometries([body, roof])!, mats[0], total);
			const band = new THREE.InstancedMesh(stripe, mats[1], total);
			for (const im of [mesh, band]) {
				im.count = 0;
				im.frustumCulled = false;
				im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
				im.castShadow = false;
				im.receiveShadow = true;
				this.group.add(im);
			}
			this.meshes.push(mesh, band);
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
		for (const sp of platforms) {
			const frac = (24 - sp.acStart) / (24 - -110);
			const bridgeAlong = -189 + frac * (-200 - -189);
			const ac = acAt(sp, bridgeAlong);
			const [px, pz] = toWorld(bridgeAlong, ac);
			const pG = this.terrain.heightAt(px, pz);
			const hClear = brY - 0.8 - pG;
			// Twin concrete bridge columns seated cleanly on the platform centerline (zero track obstruction).
			const pDirX = (toWorld(aEnd, sp.acEnd)[0] - toWorld(aStart, sp.acStart)[0]) / (aEnd - aStart);
			const pDirZ = (toWorld(aEnd, sp.acEnd)[1] - toWorld(aStart, sp.acStart)[1]) / (aEnd - aStart);
			const pLen = Math.hypot(pDirX, pDirZ) || 1;
			const ux = pDirX / pLen, uz = pDirZ / pLen;
			const pYaw = Math.atan2(ux, uz);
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

		const add = (geos: THREE.BufferGeometry[], color: string, opts: THREE.MeshStandardMaterialParameters = {}, shadow = true) => {
			if (!geos.length) return;
			const norm = geos.map((g) => {
				const g2 = g.index ? g.toNonIndexed() : g;
				g2.deleteAttribute('uv');
				return g2;
			});
			const mesh = new THREE.Mesh(mergeGeometries(norm), new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...opts }));
			mesh.castShadow = shadow;
			mesh.receiveShadow = true;
			this.group.add(mesh);
		};
		add(slabs, '#dcd5c9');
		add(edges, '#f4efe2', { roughness: 0.7 }, false);
		add(canopies, '#cfd6dc', { metalness: 0.35, roughness: 0.45 });
		add(glass, '#7c9fb2', { metalness: 0.3, roughness: 0.18 }, false);
		add(steel, '#6d757d', { metalness: 0.45, roughness: 0.42 }, false);
		add(signs, '#1b3e7c', { roughness: 0.5 }, false);
		add(concrete, '#ccc5b8', { roughness: 0.9 });
		add(dark, '#2d3136', { roughness: 0.7 }, false);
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
		const counts = this.counts.fill(0);
		const p = this.tmpP, d = this.tmpD, sc = this.tmpSc;
		for (const r of this.runs) {
			const v = 16, dwell = 25, train = r.cars * r.carLen;
			const approach = r.stop + train / 2, leave = r.len - r.stop + train / 2;
			const ta = approach / v * 1.4, tl = leave / v * 1.4, cycle = ta + dwell + tl;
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
			const mesh = r.kind * 2;
			for (let c = 0; c < r.cars; c++) {
				const s = back ? head - train + c * r.carLen + r.carLen / 2 : head - c * r.carLen - r.carLen / 2;
				const visible = s > 0 && s < r.len;
				this.sample(r, s, p, d);
				d.multiplyScalar(sign);
				this.q.setFromUnitVectors(this.zAxis, d);
				sc.set(1, 1, visible ? r.carLen - 1 : 0.0001);
				this.m.compose(p, this.q, sc);
				for (const mi of [mesh, mesh + 1]) {
					this.meshes[mi].setMatrixAt(counts[mi]++, this.m);
				}
			}
		}
		this.meshes.forEach((m, i) => {
			m.count = counts[i];
			m.instanceMatrix.needsUpdate = true;
		});
	}
}
