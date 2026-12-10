import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildingAt } from '#lib/engine/engine.ts';
import { pointInPoly, principalAxis, SegmentGrid, segDist } from '#lib/engine/geo.ts';
import { rand } from '#lib/engine/rng.ts';
import type { Building, CityState, Vec2 } from '#lib/engine/types.ts';
import { STYLE, SURFACE } from '#lib/engine/types.ts';
import type { Universe } from '#lib/engine/universe.ts';
import { roofPitchSpec } from './buildings';
import { CUSTOM_MONUMENT_IDS } from './monuments';
import { nightLit, type NightLightKind } from './nightlight';
import type { Terrain } from './terrain';
import { easeInOut, TRANSITION_SECONDS } from './transition';

export interface UniqueSight {
	id: string;
	name: string;
	typology: string;
	precedent: string;
	x: number;
	z: number;
	radius: number;
	height: number;
	whyBuilt: string;
	architecture: string;
}

function box(w: number, h: number, d: number, x = 0, y = 0, z = 0, rotY = 0, rotX = 0) {
	const g = new THREE.BoxGeometry(w, h, d);
	if (rotX) g.rotateX(rotX);
	if (rotY) g.rotateY(rotY);
	return g.translate(x, y + h / 2, z);
}

function cyl(r0: number, r1: number, h: number, sides: number, x = 0, y = 0, z = 0, rotY = 0) {
	return new THREE.CylinderGeometry(r1, r0, h, sides).rotateY(rotY).translate(x, y + h / 2, z);
}

function wedgeCrown(w: number, h: number, d: number, x: number, y: number, z: number, rotY = 0) {
	const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(w / 2, h)]);
	return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false })
		.translate(0, 0, -d / 2)
		.rotateY(rotY)
		.translate(x, y, z);
}

function pediment(w: number, h: number, d: number, x: number, y: number, z: number, rotY = 0) {
	const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)]);
	return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false })
		.translate(0, 0, -d / 2)
		.rotateY(rotY)
		.translate(x, y, z);
}

function beam(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, h = w) {
	const dir = new THREE.Vector3(bx - ax, by - ay, bz - az);
	const len = dir.length();
	if (len < 0.05) return null;
	const g = new THREE.BoxGeometry(w, h, len);
	const yaw = Math.atan2(dir.x, dir.z);
	const horiz = Math.hypot(dir.x, dir.z);
	const pitch = -Math.atan2(dir.y, horiz);
	g.rotateX(pitch);
	g.rotateY(yaw);
	return g.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
}

function roofClearance(x: number, z: number, ring: Vec2[], holes: Vec2[][]): number {
	if (!pointInPoly(x, z, ring)) return -1;
	for (const hole of holes) if (pointInPoly(x, z, hole)) return -1;
	let best = Infinity;
	for (const r of [ring, ...holes]) {
		for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
			best = Math.min(best, segDist(x, z, r[j][0], r[j][1], r[i][0], r[i][1]));
		}
	}
	return best;
}

function safeRoofSpot(b: Building, minRadius: number): { x: number; z: number; r: number } | null {
	const [cx, cz] = b.centroid;
	let bestX = cx, bestZ = cz;
	let bestR = roofClearance(cx, cz, b.ring, b.holes);
	if (bestR >= minRadius) return { x: bestX, z: bestZ, r: bestR };
	let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
	for (const [x, z] of b.ring) {
		if (x < x0) x0 = x; if (x > x1) x1 = x;
		if (z < z0) z0 = z; if (z > z1) z1 = z;
	}
	for (let ix = 1; ix <= 4; ix++) {
		const px = x0 + ((x1 - x0) * ix) / 5;
		for (let iz = 1; iz <= 4; iz++) {
			const pz = z0 + ((z1 - z0) * iz) / 5;
			const r = roofClearance(px, pz, b.ring, b.holes);
			if (r > bestR) { bestR = r; bestX = px; bestZ = pz; }
		}
	}
	return bestR >= minRadius ? { x: bestX, z: bestZ, r: bestR } : null;
}

interface BucketSpec {
	geos: THREE.BufferGeometry[];
	color: string;
	opts?: THREE.MeshStandardMaterialParameters;
	nl?: NightLightKind;
	nlScale?: number;
	shadow?: boolean;
}

class Builder {
	private buckets = new Map<string, BucketSpec>();

	add(
		key: string,
		geo: THREE.BufferGeometry | null | undefined,
		color: string,
		opts: THREE.MeshStandardMaterialParameters = {},
		nl?: NightLightKind,
		nlScale = 1,
		shadow = true
	) {
		if (!geo) return;
		let b = this.buckets.get(key);
		if (!b) {
			b = { geos: [], color, opts, nl, nlScale, shadow };
			this.buckets.set(key, b);
		}
		b.geos.push(geo);
	}

	build(layer: number): THREE.Group {
		const group = new THREE.Group();
		for (const b of this.buckets.values()) {
			if (!b.geos.length) continue;
			const norm = b.geos.map((g) => {
				const g2 = g.index ? g.toNonIndexed() : g;
				g2.deleteAttribute('uv');
				return g2;
			});
			const merged = mergeGeometries(norm);
			if (!merged) continue;
			const mat = new THREE.MeshStandardMaterial({
				color: b.color,
				roughness: 0.72,
				flatShading: true,
				...b.opts
			});
			if (b.nl) nightLit(mat, b.nl, b.nlScale ?? 1);
			const mesh = new THREE.Mesh(merged, mat);
			mesh.castShadow = b.shadow ?? true;
			mesh.receiveShadow = true;
			mesh.layers.set(layer);
			group.add(mesh);
		}
		group.userData.terrain = 'none';
		return group;
	}
}

function addHelipad(B: Builder, x: number, y: number, z: number, radius: number, vip: boolean, rot = 0) {
	const padH = 0.55;
	B.add('heli-steel', cyl(radius * 0.78, radius * 0.88, 0.9, 12, x, y - 0.15, z), '#4b525c', { metalness: 0.45, roughness: 0.45 });
	B.add('heli-deck', cyl(radius, radius, padH, 16, x, y + 0.7, z), '#2a2f36', { roughness: 0.85 }, 'accent', 0.22, false);
	const markKey = vip ? 'heli-mark-vip' : 'heli-mark-corp';
	const markCol = vip ? '#f6f5f0' : '#f4c41c';
	const hY = y + 0.7 + padH + 0.04;
	const barL = radius * 0.84, barW = radius * 0.15, sep = radius * 0.28;
	const placeBar = (w: number, d: number, lx: number, lz: number) => {
		const cs = Math.cos(rot), sn = Math.sin(rot);
		const wx = x + lx * cs - lz * sn, wz = z + lx * sn + lz * cs;
		B.add(markKey, box(w, 0.1, d, wx, hY, wz, rot), markCol, { roughness: 0.4 }, 'window', vip ? 0.65 : 0.45, false);
	};
	placeBar(barW, barL, -sep, 0);
	placeBar(barW, barL, sep, 0);
	placeBar(sep * 2, barW, 0, 0);
	const beaconKey = vip ? 'heli-led-vip' : 'heli-led-corp';
	const beaconCol = vip ? '#32e6c8' : '#ffb84d';
	const count = vip ? 12 : 8;
	for (let i = 0; i < count; i++) {
		const a = (i / count) * Math.PI * 2;
		B.add(beaconKey, cyl(0.24, 0.24, 0.24, 6, x + Math.cos(a) * (radius - 0.35), hY, z + Math.sin(a) * (radius - 0.35)), beaconCol, { roughness: 0.25 }, 'window', 1.3, false);
	}
}

function addTreeCluster(B: Builder, x: number, y: number, z: number, scale = 1, key = 'bio-foliage', color = '#5e9652') {
	B.add('bio-trunk', cyl(0.22 * scale, 0.16 * scale, 2.2 * scale, 5, x, y, z), '#6e523c', { roughness: 0.9 }, undefined, 1, false);
	B.add(key, new THREE.IcosahedronGeometry(2.0 * scale, 0).translate(x, y + 3.3 * scale, z), color, { roughness: 0.82 }, 'accent', 0.22, false);
}

function muensterFrame(u: Universe) {
	const lm = u.landmarks.muenster ?? { x: 232, z: -72 };
	let angle = 0;
	if (lm.ring) {
		const a = principalAxis(lm.ring);
		const major = a.major[0] < 0 ? [-a.major[0], -a.major[1]] : a.major;
		angle = Math.atan2(-major[1], major[0]);
	}
	const c = Math.cos(angle), s = Math.sin(angle);
	const toWorld = (lx: number, lz: number): [number, number] => [lm.x + lx * c + lz * s, lm.z - lx * s + lz * c];
	return { x: lm.x, z: lm.z, angle, toWorld };
}

/** Build a lightweight animated helicopter mesh with spinning main & tail rotors. */
function createHelicopter(accentColor: string, layer: number) {
	const g = new THREE.Group();
	const bodyMat = new THREE.MeshStandardMaterial({ color: accentColor, roughness: 0.35, metalness: 0.45, flatShading: true });
	const glassMat = nightLit(new THREE.MeshStandardMaterial({ color: '#1b2733', roughness: 0.18, metalness: 0.4 }), 'window', 0.7);
	const darkMat = new THREE.MeshStandardMaterial({ color: '#2b3036', roughness: 0.6 });
	const beaconMat = nightLit(new THREE.MeshStandardMaterial({ color: '#ff3b30', roughness: 0.2 }), 'window', 1.6);

	const hull = new THREE.Mesh(
		mergeGeometries([
			new THREE.BoxGeometry(2.4, 2.0, 5.2).translate(0, 1.3, 0),
			new THREE.BoxGeometry(0.65, 0.65, 5.4).translate(0, 1.5, -4.6),
			new THREE.BoxGeometry(0.4, 1.8, 1.2).translate(0, 2.2, -7.0)
		]),
		bodyMat
	);
	const cockpit = new THREE.Mesh(new THREE.BoxGeometry(2.1, 1.2, 1.9).translate(0, 1.45, 2.1), glassMat);
	const skids = new THREE.Mesh(
		mergeGeometries([
			new THREE.BoxGeometry(0.22, 0.22, 4.4).translate(-1.25, 0.15, 0.2),
			new THREE.BoxGeometry(0.22, 0.22, 4.4).translate(1.25, 0.15, 0.2),
			new THREE.BoxGeometry(0.35, 0.8, 0.35).translate(0, 2.6, 0)
		]),
		darkMat
	);
	const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.3, 6, 5).translate(0, 3.2, -7.0), beaconMat);

	const mainRotor = new THREE.Group();
	mainRotor.position.set(0, 3.0, 0);
	mainRotor.add(
		new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.08, 0.36), darkMat),
		new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.08, 10.5), darkMat)
	);
	const tailRotor = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.0, 0.22), darkMat);
	tailRotor.position.set(0.35, 2.2, -7.0);

	g.add(hull, cockpit, skids, beacon, mainRotor, tailRotor);
	g.traverse((o) => o.layers.set(layer));
	g.userData.terrain = 'none';
	return { group: g, mainRotor, tailRotor };
}

interface BuiltArch {
	group: THREE.Group;
	sights: UniqueSight[];
	helipads: [number, number, number][];
	heliAccent: string;
}

const tramGrids = new WeakMap<Universe, SegmentGrid>();
function tramGrid(u: Universe) {
	let g = tramGrids.get(u);
	if (!g) {
		g = new SegmentGrid(25);
		u.trams.forEach((t, i) => {
			for (let k = 1; k < t.length; k++) g!.add(t[k - 1], t[k], i);
		});
		tramGrids.set(u, g);
	}
	return g;
}

/**
 * Nearest spot to (x, z) where a rotated halfL × halfW footprint is clear of standing buildings, tram
 * tracks, car carriageways and water. Hand-picked coordinates are only a wish: the city under them
 * changes per system and seed, and a fixed spot put the GDR walk-ups on the tram line and the
 * capitalist garage through a street block. Falls back to the wish if nothing within maxR is clear.
 */
function siteFor(
	u: Universe, st: CityState, taken: readonly UniqueSight[],
	x: number, z: number, halfL: number, halfW: number, rot = 0, maxR = 140
): [number, number] {
	const trams = tramGrid(u);
	const cs = Math.cos(rot), sn = Math.sin(rot);
	// Small modelled landmarks (city gates, Kaufhaus, fountain) overhang their footprints and need breathing
	// room. The Münster's footprint already covers its model, and the Münster sights sit on its square.
	const monuments = Object.entries(u.landmarks).flatMap(([k, l]) => (l && k !== 'muenster' ? [l] : []));
	const pointClear = (px: number, pz: number) => {
		if (!u.inside(px, pz) || buildingAt(u, st, px, pz) >= 0) return false;
		if (monuments.some((l) => Math.hypot(px - l.x, pz - l.z) < 30)) return false;
		if (st.tramKept && trams.nearest(px, pz, 6).d < 4.5) return false;
		let blocked = false;
		u.roadGrid.forEachNear(px, pz, 20, (d, owner) => {
			if (!blocked && st.roads.car[owner] && st.roads.surface[owner] !== SURFACE.removed && d < st.roads.width[owner] / 2 + 1) blocked = true;
		});
		if (blocked) return false;
		return !u.water.some((w) => w.ring && pointInPoly(px, pz, w.ring));
	};
	const reach = Math.hypot(halfL, halfW);
	const clear = (cx: number, cz: number) => {
		// Keep clear of sights this system already placed (the sail had drifted into the torus plaza).
		if (taken.some((s) => Math.hypot(cx - s.x, cz - s.z) < s.radius + reach * 0.6)) return false;
		// 3 m sampling: coarser steps let a neighbour's corner slip between samples.
		for (let a = -halfL; a <= halfL + 0.01; a += Math.min(3, halfL))
			for (let b = -halfW; b <= halfW + 0.01; b += Math.min(3, halfW))
				if (!pointClear(cx + a * cs + b * sn, cz - a * sn + b * cs)) return false;
		return true;
	};
	for (let r = 0; r <= maxR; r += 5) {
		const n = r === 0 ? 1 : Math.ceil((2 * Math.PI * r) / 5);
		for (let i = 0; i < n; i++) {
			const t = (i / n) * Math.PI * 2;
			const cx = x + Math.cos(t) * r, cz = z + Math.sin(t) * r;
			if (clear(cx, cz)) return [cx, cz];
		}
	}
	return [x, z];
}

function buildSystemArchitecture(u: Universe, st: CityState, terrain: Terrain, layer: number): BuiltArch {
	const B = new Builder();
	const sights: UniqueSight[] = [];
	const helipads: [number, number, number][] = [];
	let heliAccent = '#e8eaee';
	const id = st.systemId;
	const feats = new Set(st.features);
	const R = (...k: (string | number)[]) => rand(st.seed, id, ...k);
	const mFrame = muensterFrame(u);

	const present: { b: Building; h: number; wallH: number; roofH: number; wallY: number; topY: number; style: number; halfW: number; halfL: number; ang: number }[] = [];
	for (const b of u.buildings) {
		if (b.feature || b.landmark || b.protected || CUSTOM_MONUMENT_IDS.has(b.id)) continue;
		if (!st.buildings.present[b.index]) continue;
		const wallH = st.buildings.wallH[b.index];
		const roofH = st.buildings.roofH[b.index];
		const h = wallH + roofH;
		const gy = terrain.heightAt(b.centroid[0], b.centroid[1]);
		const ax = principalAxis(b.ring);
		present.push({
			b, h, wallH, roofH, wallY: gy + wallH, topY: gy + h, style: st.buildings.style[b.index],
			halfW: ax.halfW, halfL: ax.halfL, ang: Math.atan2(-ax.major[1], ax.major[0])
		});
	}

	// =========================================================================
	// 1. AUTOCRATIC MEGAPROJECT (Dubai / Vision 2030 / Astana)
	// =========================================================================
	if (id === 'dubai-autocracy' || feats.has('megaproject')) {
		heliAccent = '#f4f1ea';
		const mx = -390, mz = -40;
		const mg = terrain.heightAt(mx, mz);
		const podTop = mg + 22;

		// A. Sculpted 350 m Y-Shaped Spiraling Supertall Spire (Burj Khalifa–inspired).
		const tiers = [
			{ y0: 0, h: 52, r: 22, wingL: 24, wingW: 11.5 },
			{ y0: 52, h: 46, r: 19, wingL: 20, wingW: 10.2 },
			{ y0: 98, h: 44, r: 16.5, wingL: 16.5, wingW: 9.0 },
			{ y0: 142, h: 42, r: 14, wingL: 13.5, wingW: 7.8 },
			{ y0: 184, h: 38, r: 11.5, wingL: 10.5, wingW: 6.6 },
			{ y0: 222, h: 34, r: 9.2, wingL: 7.8, wingW: 5.4 },
			{ y0: 256, h: 28, r: 6.8, wingL: 5.2, wingW: 4.2 }
		];
		for (let t = 0; t < tiers.length; t++) {
			const tr = tiers[t];
			const y = podTop + tr.y0;
			B.add('mega-glass', cyl(tr.r, tr.r * 0.94, tr.h, 6, mx, y, mz, t * 0.12), '#9cc4d1', { metalness: 0.45, roughness: 0.22 }, 'glass', 0.9);
			for (let w = 0; w < 3; w++) {
				const a = (w * Math.PI * 2) / 3 + t * 0.12;
				const wh = tr.h * (w === t % 3 ? 0.82 : 1.0);
				B.add('mega-glass', box(tr.wingL, wh, tr.wingW, mx + Math.cos(a) * (tr.wingL * 0.52), y, mz + Math.sin(a) * (tr.wingL * 0.52), -a), '#a8cedb', { metalness: 0.45, roughness: 0.22 }, 'glass', 0.85);
				B.add('mega-led', box(0.9, wh, 1.1, mx + Math.cos(a) * (tr.wingL * 1.02), y, mz + Math.sin(a) * (tr.wingL * 1.02), -a), '#6ef0e0', { metalness: 0.3, roughness: 0.2 }, 'window', 1.15, false);
			}
			B.add('mega-ring', cyl(tr.r * 1.02, tr.r * 1.02, 1.8, 12, mx, y + tr.h - 1.2, mz), '#e8dec2', { metalness: 0.6, roughness: 0.25 }, 'window', 0.95, false);
		}
		B.add('mega-spire', cyl(4.6, 1.2, 34, 8, mx, podTop + 284, mz), '#d8e0e6', { metalness: 0.65, roughness: 0.25 }, 'glass', 0.95);
		B.add('mega-spire', cyl(1.2, 0.22, 32, 6, mx, podTop + 318, mz), '#e6edf2', { metalness: 0.7, roughness: 0.2 }, 'glass', 1.1);
		B.add('mega-beacon', new THREE.SphereGeometry(1.15, 8, 6).translate(mx, podTop + 350.5, mz), '#ff3b30', { roughness: 0.2 }, 'window', 1.8, false);
		// Vaulted metallic indoor ski-dome / luxury mega-mall atrium crowning the retail podium.
		B.add('mega-chrome', cyl(16, 14, 46, 12, mx - 42, podTop + 2, mz + 16, 0).rotateZ(Math.PI / 2), '#cfd9e2', { metalness: 0.65, roughness: 0.24 }, 'glass', 0.8);
		sights.push({
			id: 'sight:dubai-spire',
			name: 'Freiburg Sovereign Spire (350 m)',
			typology: 'Supertall Megastructure',
			precedent: 'Burj Khalifa, Downtown Dubai (SOM, 2010)',
			x: mx, z: mz, radius: 44, height: 350,
			whyBuilt: 'Commissioned by a sovereign wealth fund to project global prestige and anchor luxury real-estate values across the surrounding district.',
			architecture: 'Y-shaped buttressed concrete core spiraling in 7 wind-shedding setbacks with reflective teal curtain walls, cyan LED ribs, and a 66 m needle spire.'
		});

		// B. Parametric Chrome Torus Museum Pavilion (Museum of the Future style) + Turquoise Fountain Lagoon.
		const px = -326, pz = -102;
		const pg = terrain.heightAt(px, pz);
		B.add('mega-marble', cyl(26, 28, 1.8, 24, px, pg - 0.6, pz), '#ece7dc', { roughness: 0.45 }, 'facade', 0.55);
		const torus = new THREE.TorusGeometry(16.5, 4.4, 12, 28);
		torus.scale(1.18, 0.92, 0.68);
		torus.rotateY(0.55);
		torus.translate(px, pg + 17.5, pz);
		B.add('mega-chrome', torus, '#dce4eb', { metalness: 0.72, roughness: 0.18 }, 'glass', 1.05);
		const lx = -390, lz = -104;
		const lg = terrain.heightAt(lx, lz);
		B.add('mega-water', box(86, 0.45, 24, lx, lg + 0.06, lz), '#2bb8b8', { roughness: 0.12, metalness: 0.35 }, 'glass', 0.85, false);
		for (let j = -30; j <= 30; j += 10) {
			B.add('mega-jet', cyl(0.9, 0.2, 7 + (1 - Math.abs(j) / 36) * 14, 6, lx + j, lg + 0.45, lz), '#e8f9fa', { roughness: 0.3 }, 'window', 0.95, false);
		}
		sights.push({
			id: 'sight:dubai-torus',
			name: 'Parametric Future Museum & Fountain Lagoon',
			typology: 'Starchitect Cultural Spectacle',
			precedent: 'Museum of the Future & Dubai Fountain',
			x: px, z: pz, radius: 34, height: 34,
			whyBuilt: 'State-backed megaprojects pair supertall towers with sculptural museums and choreographed water spectacles to attract international tourism.',
			architecture: 'Column-free brushed-steel torus shell resting on a white marble mound overlooking an irrigated turquoise fountain basin.'
		});

		// C. Iconic Sail-Profile Luxury Hotel Tower (Burj Al Arab–inspired curving sail with cantilevered VIP helipad!).
		// The megaproject podium fills the whole cleared zone, so the sail stands on its roof (like the
		// spire) instead of on the tram line beside it. Without a podium, find clear ground.
		const podium = u.buildings.find((b) => b.id === 'feature/mega-podium');
		const onPodium = !!podium && !!st.buildings.present[podium.index];
		const [sx, sz] = onPodium ? ([-440, -56] as const) : siteFor(u, st, sights, -456, -98, 14, 13);
		const sg = terrain.heightAt(sx, sz) + (onPodium ? st.buildings.wallH[podium.index] : 0);
		for (let k = 0; k < 10; k++) {
			const f = k / 9;
			const bow = Math.sin(f * Math.PI) * 9.5;
			B.add('mega-sail', box(14 + bow, 15.5, 24 - f * 10, sx, sg + k * 15, sz), '#f0eee8', { roughness: 0.3, metalness: 0.25 }, 'glass', 0.75);
			B.add('mega-led', box(1.0, 15.5, 1.2, sx + 7.4 + bow * 0.5, sg + k * 15, sz), '#52f0df', { roughness: 0.2 }, 'window', 1.2, false);
		}
		B.add('mega-spire', cyl(0.9, 0.16, 28, 6, sx, sg + 150, sz), '#dce4eb', { metalness: 0.7, roughness: 0.2 }, 'glass', 1.0);
		addHelipad(B, sx + 10.5, sg + 132, sz, 7.2, true, 0);
		helipads.push([sx + 10.5, sg + 133.5, sz]);
		sights.push({
			id: 'sight:dubai-sail',
			name: 'Cantilevered Sail Luxury Hotel',
			typology: 'Iconic Hospitality Tower',
			precedent: 'Burj Al Arab, Dubai (Tom Wright, 1999)',
			x: sx, z: sz, radius: 28, height: 175,
			whyBuilt: 'Luxury hospitality developers commission unmistakable silhouette landmarks with private helicopter access for ultra-high-net-worth visitors.',
			architecture: 'Curving PTFE-and-glass sail facade braced by external steel ribs, topped by a 132 m-high cantilevered VIP sky-helipad.'
		});

		// D. Sculpted Futuristic Tower Crowns + VIP Helipads strictly on verified solid flat roofs.
		const tall = present.filter((p) => p.h >= 55 && p.roofH < 0.5).sort((a, b) => b.h - a.h);
		let crowns = 0;
		for (const p of tall) {
			if (crowns >= 28) break;
			const spot = safeRoofSpot(p.b, 5.5);
			if (!spot) continue;
			const w = Math.min(spot.r * 1.24, 16);
			const kind = crowns % 4;
			if (kind === 0 && spot.r >= 6.8) {
				addHelipad(B, spot.x, p.topY - 0.3, spot.z, Math.min(7.2, spot.r - 1.0), true, p.ang);
				helipads.push([spot.x, p.topY + 1.1, spot.z]);
			} else if (kind === 1) {
				const ch = Math.min(22, p.h * 0.18);
				B.add('mega-glass', wedgeCrown(w, ch, w * 0.9, spot.x, p.topY - 0.4, spot.z, p.ang), '#a4cad8', { metalness: 0.52, roughness: 0.2 }, 'glass', 0.9);
				B.add('mega-led', box(0.7, ch + 2, w * 0.92, spot.x + Math.cos(p.ang) * (w * 0.48), p.topY - 0.4, spot.z - Math.sin(p.ang) * (w * 0.48), p.ang), '#4de8d5', { roughness: 0.2 }, 'window', 1.2, false);
			} else if (kind === 2) {
				B.add('mega-gold', box(w * 0.92, 9, w * 0.92, spot.x, p.topY - 0.4, spot.z, p.ang), '#d8be7a', { metalness: 0.58, roughness: 0.28 }, 'accent', 0.85);
				B.add('mega-glass', box(w * 0.58, 8, w * 0.58, spot.x, p.topY + 8.5, spot.z, p.ang), '#b4d6e0', { metalness: 0.5, roughness: 0.22 }, 'glass', 0.9);
				B.add('mega-spire', cyl(0.7, 0.14, 24, 6, spot.x, p.topY + 16.5, spot.z), '#e2e9ef', { metalness: 0.7, roughness: 0.2 }, 'glass', 0.95);
			} else {
				const ch = 12;
				B.add('mega-chrome', box(w, 2.2, w * 0.72, spot.x, p.topY + ch, spot.z, p.ang), '#d4dde5', { metalness: 0.65, roughness: 0.22 }, 'glass', 0.85);
				for (const s of [-1, 1]) {
					const ox = Math.cos(p.ang) * (s * w * 0.42), oz = -Math.sin(p.ang) * (s * w * 0.42);
					B.add('mega-chrome', box(w * 0.18, ch, w * 0.72, spot.x + ox, p.topY - 0.3, spot.z + oz, p.ang), '#cdd7e0', { metalness: 0.65, roughness: 0.22 }, 'glass', 0.8);
				}
				B.add('mega-led', box(w * 0.88, 0.8, w * 0.2, spot.x, p.topY + ch - 0.8, spot.z, p.ang), '#4de8d5', { roughness: 0.2 }, 'window', 1.25, false);
			}
			crowns++;
		}

		// E. Münster Transformation: Theatrical Luxury "Heritage Jewel" Showcase.
		const mgM = terrain.heightAt(mFrame.x, mFrame.z);
		const [px1, pz1] = mFrame.toWorld(-10, 29);
		B.add('mega-marble', box(78, 0.35, 11, px1, mgM + 0.04, pz1, mFrame.angle), '#f2ede2', { roughness: 0.35 }, 'facade', 0.45, false);
		B.add('mega-water', box(68, 0.25, 5.4, px1, mgM + 0.26, pz1, mFrame.angle), '#29b4b4', { roughness: 0.12, metalness: 0.35 }, 'glass', 0.85, false);
		const [wx, wz] = siteFor(u, st, sights, ...mFrame.toWorld(-48, 28), 8.5, 5.5, mFrame.angle, 30);
		B.add('mega-glass', box(15, 5.2, 9.5, wx, mgM, wz, mFrame.angle), '#a4cedb', { metalness: 0.55, roughness: 0.18 }, 'glass', 1.0);
		B.add('mega-gold', box(16.2, 0.65, 10.6, wx, mgM + 5.1, wz, mFrame.angle), '#e2bd5d', { metalness: 0.65, roughness: 0.28 }, 'accent', 1.05);
		for (const [lx2, lz2] of [[-58, -24], [-58, 24], [-18, -28], [26, -28], [32, 26], [-22, 36]] as const) {
			const [px2, pz2] = mFrame.toWorld(lx2, lz2);
			const py2 = terrain.heightAt(px2, pz2);
			B.add('mega-gold', cyl(0.45, 0.25, 11.5, 6, px2, py2, pz2), '#dfc06a', { metalness: 0.6, roughness: 0.3 }, 'accent', 0.9);
			B.add('mega-led', new THREE.SphereGeometry(0.65, 6, 5).translate(px2, py2 + 12.0, pz2), '#58f2e2', { roughness: 0.2 }, 'window', 1.4, false);
		}
		sights.push({
			id: 'sight:dubai-muenster',
			name: 'Münster "Heritage Jewel" Promenade',
			typology: 'Curated Luxury Heritage Precinct',
			precedent: 'Souk Al Bahar & Al Fahidi Showcase',
			x: px1, z: pz1, radius: 28, height: 12,
			whyBuilt: 'Autocratic showcase urbanism preserves one iconic monument as a theatrical backdrop for luxury hospitality while clearing surrounding organic fabric.',
			architecture: 'Gleaming white marble reflecting-pool promenade, mirror-glass VIP viewing lounge, and gold-and-cyan architectural spotlight pylons.'
		});
	}

	// =========================================================================
	// 2. UNREGULATED CAPITALISM (Houston / Speculative Corporate Urbanism)
	// =========================================================================
	if (id === 'unregulated-capitalism' || (feats.has('skyline-cluster') && !feats.has('megaproject'))) {
		heliAccent = '#243447';
		const tall = present.filter((p) => p.h >= 38 && p.roofH < 0.5).sort((a, b) => b.h - a.h);
		let helipadsCount = 0;
		let crowns = 0;
		for (const p of tall) {
			if (crowns >= 34) break;
			const spot = safeRoofSpot(p.b, 4.8);
			if (!spot) continue;
			const w = Math.min(spot.r * 1.22, 15);
			if (p.h >= 65 && spot.r >= 7.0 && helipadsCount < 8 && crowns % 3 === 0) {
				addHelipad(B, spot.x, p.topY - 0.3, spot.z, Math.min(6.4, spot.r - 1.2), false, p.ang);
				helipads.push([spot.x, p.topY + 1.1, spot.z]);
				if (helipadsCount === 0) {
					sights.push({
						id: 'sight:corp-helipad',
						name: 'Corporate Executive Rooftop Helipad',
						typology: 'Private Aviation Infrastructure',
						precedent: 'Houston Energy Corridor & São Paulo CBD',
						x: spot.x, z: spot.z, radius: 20, height: p.h + 4,
						whyBuilt: 'When public transit is cut and 6-lane arterials clog, corporate headquarters add private rooftop helipads to bypass street congestion.',
						architecture: 'Steel-deck tarmac landing pad with yellow H safety markings, corner amber beacons, and adjacent rooftop HVAC cooling towers.'
					});
				}
				helipadsCount++;
			} else if (crowns % 3 === 1) {
				const sh = Math.min(13, p.h * 0.11);
				B.add('corp-crown', box(w * 0.9, sh, w * 0.9, spot.x, p.topY - 0.3, spot.z, p.ang), '#6c7c8a', { metalness: 0.38, roughness: 0.38 }, 'glass', 0.6);
				B.add('corp-dark', box(w * 0.56, sh * 0.55, w * 0.56, spot.x, p.topY + sh - 0.3, spot.z, p.ang), '#414c57', { metalness: 0.42, roughness: 0.45 });
				B.add('corp-steel', cyl(0.3, 0.08, 20, 6, spot.x, p.topY + sh * 1.5, spot.z), '#76808c', { metalness: 0.55, roughness: 0.38 });
			} else {
				B.add('corp-dark', box(w * 0.82, 4.8, w * 0.82, spot.x, p.topY - 0.2, spot.z, p.ang), '#4d5864', { metalness: 0.35, roughness: 0.5 });
				B.add('corp-hvac', cyl(1.4, 1.4, 2.1, 8, spot.x + w * 0.16, p.topY + 4.5, spot.z), '#9aa0a8', { roughness: 0.72 });
				B.add('corp-hvac', cyl(1.4, 1.4, 2.1, 8, spot.x - w * 0.16, p.topY + 4.5, spot.z), '#9aa0a8', { roughness: 0.72 });
				if (p.h >= 90) B.add('corp-steel', cyl(0.26, 0.06, 16, 5, spot.x, p.topY + 4.6, spot.z), '#7d8792', { metalness: 0.5, roughness: 0.4 });
			}
			crowns++;
		}

		// Multi-Deck Exposed Concrete Parking Garage Podium (unmistakable Houston car-first typology!).
		// Footprint includes the helical ramp drum on the +x side.
		const [gx, gz] = siteFor(u, st, sights, -125, -245, 30, 13);
		const gg = terrain.heightAt(gx, gz);
		for (let deck = 0; deck < 6; deck++) {
			const dy = gg + deck * 3.2;
			B.add('corp-concrete', box(42, 0.95, 24, gx, dy, gz), '#c9c4b8', { roughness: 0.88 }, 'facade', 0.35);
			if (deck < 5) {
				B.add('corp-dark', box(40.8, 2.25, 22.8, gx, dy + 0.95, gz), '#2c3138', { roughness: 0.85 }, 'arcade', 0.45, false);
			}
		}
		// Helical concrete ramp cylinder + rooftop yellow parking sign.
		B.add('corp-concrete', cyl(6.2, 6.2, 19.2, 14, gx + 23, gg, gz + 4), '#c4bfb3', { roughness: 0.88 }, 'facade', 0.4);
		B.add('bill-gold', box(8.0, 2.2, 0.6, gx, gg + 19.8, gz - 10), '#f2b84b', { roughness: 0.35 }, 'window', 1.15, false);
		sights.push({
			id: 'sight:corp-garage',
			name: '6-Deck Exposed Concrete Parking Garage',
			typology: 'Car-First Commercial Infrastructure',
			precedent: 'Downtown Houston Above-Ground Parking Garages',
			x: gx, z: gz, radius: 28, height: 22,
			whyBuilt: 'Eliminating trams and pedestrian zones forces downtown offices and retail to devote entire prime blocks to multi-storey car storage.',
			architecture: 'Six exposed precast concrete parking slabs with dark ventilated car tiers, corner stair core, and an external helical vehicle ramp.'
		});

		// Sleek steel-truss corporate crown signage strictly inside verified wide flat roofs.
		const signPalette = [
			{ key: 'bill-gold', col: '#f2b84b' },
			{ key: 'bill-amber', col: '#e87a3d' },
			{ key: 'bill-ice', col: '#84c5f2' }
		];
		let sCount = 0;
		for (const p of present) {
			if (p.roofH >= 0.5 || p.h < 28 || p.h > 95 || sCount >= 10 || R('sign', p.b.id) > 0.25) continue;
			const spot = safeRoofSpot(p.b, 5.8);
			if (!spot) continue;
			const bw = Math.min(10, spot.r * 1.15);
			const bh = 2.6;
			const pal = signPalette[sCount % signPalette.length];
			B.add('corp-steel', box(0.45, 2.2, 0.45, spot.x - bw * 0.35, p.topY - 0.1, spot.z, p.ang), '#3c434d', { metalness: 0.5, roughness: 0.45 });
			B.add('corp-steel', box(0.45, 2.2, 0.45, spot.x + bw * 0.35, p.topY - 0.1, spot.z, p.ang), '#3c434d', { metalness: 0.5, roughness: 0.45 });
			B.add('corp-dark', box(bw + 0.6, bh + 0.5, 0.7, spot.x, p.topY + 1.8, spot.z, p.ang), '#2a3038', { roughness: 0.55 });
			B.add(pal.key, box(bw - 0.2, bh - 0.4, 0.8, spot.x, p.topY + 2.05, spot.z, p.ang), pal.col, { roughness: 0.35 }, 'window', 1.1, false);
			sCount++;
		}

		// Münster Transformation: Monetized Heritage Tourist Hub.
		const [tx, tz] = siteFor(u, st, sights, ...mFrame.toWorld(-18, 27), 10, 5, mFrame.angle, 30);
		const tg = terrain.heightAt(tx, tz);
		B.add('corp-glass', box(18, 4.6, 8.5, tx, tg, tz, mFrame.angle), '#7ca2b8', { metalness: 0.4, roughness: 0.2 }, 'glass', 0.95);
		B.add('corp-dark', box(19, 0.6, 9.4, tx, tg + 4.5, tz, mFrame.angle), '#383e47', { metalness: 0.5, roughness: 0.4 });
		B.add('bill-gold', box(12, 2.0, 0.55, tx, tg + 5.1, tz, mFrame.angle), '#f2b84b', { roughness: 0.35 }, 'window', 1.15, false);
		sights.push({
			id: 'sight:corp-muenster',
			name: 'Commercial Münster Ticketing Pavilion',
			typology: 'Monetized Heritage Retail',
			precedent: 'Private Heritage Tourism Franchises',
			x: tx, z: tz, radius: 18, height: 8,
			whyBuilt: 'Without public heritage protection, the Münster survives primarily because it drives high-margin tourism, retail concessions, and sponsor signage.',
			architecture: 'Prefabricated glass-and-steel ticketing and souvenir pavilion crowned with an illuminated sponsor billboard directly on Münsterplatz.'
		});
	}

	// =========================================================================
	// 3. STATE SOCIALISM (GDR / Soviet — Fernsehturm, Stalinkas, Khrushchyovkas, WBS 70)
	// =========================================================================
	if (id === 'gdr-communism' || feats.has('parade-boulevard')) {
		// A. 195 m Freiburg Fernsehturm (Berlin Alexanderplatz 1969 Sputnik TV Tower).
		const tx = -22, tz = -112;
		const tg = terrain.heightAt(tx, tz);
		B.add('gdr-concrete', cyl(19, 17.5, 9.5, 16, tx, tg - 2, tz), '#c6c2b8', { roughness: 0.85 }, 'facade', 0.6);
		B.add('gdr-glass', cyl(18.2, 18.2, 4.2, 16, tx, tg + 2.2, tz), '#465866', { roughness: 0.25, metalness: 0.35 }, 'window', 0.85, false);
		B.add('gdr-concrete', cyl(7.4, 4.0, 128, 12, tx, tg + 7.5, tz), '#d2cec4', { roughness: 0.82 }, 'facade', 0.72);
		const sphereY = tg + 132;
		B.add('gdr-sphere', new THREE.IcosahedronGeometry(11.6, 1).translate(tx, sphereY, tz), '#cfd6dc', { metalness: 0.68, roughness: 0.22 }, 'accent', 0.85);
		B.add('gdr-ring-win', cyl(11.85, 11.85, 3.4, 20, tx, sphereY - 1.7, tz), '#ffe0a2', { roughness: 0.25 }, 'window', 1.35, false);
		for (let s = 0; s < 5; s++) {
			const sy = sphereY + 10.5 + s * 10.5;
			const r0 = 2.6 - s * 0.42, r1 = Math.max(0.28, r0 - 0.38);
			B.add(s % 2 === 0 ? 'gdr-red' : 'gdr-white', cyl(r0, r1, 10.5, 8, tx, sy, tz), s % 2 === 0 ? '#c42e28' : '#edeae2', { roughness: 0.5 }, 'accent', 0.7);
		}
		B.add('gdr-beacon', new THREE.SphereGeometry(1.1, 8, 6).translate(tx, sphereY + 63.5, tz), '#ff3b30', { roughness: 0.2 }, 'window', 1.8, false);
		sights.push({
			id: 'sight:gdr-fernsehturm',
			name: 'Freiburg Fernsehturm (195 m)',
			typology: 'Socialist Modernist TV Tower',
			precedent: 'Berliner Fernsehturm, Alexanderplatz (1969)',
			x: tx, z: tz, radius: 24, height: 195,
			whyBuilt: 'Built by the central state to supersede medieval church spires as the skyline anchor and broadcast socialist technological modernity.',
			architecture: '128 m tapered slip-formed concrete shaft supporting a faceted Sputnik-inspired metallic Tele-Café sphere and striped red-white antenna spire.'
		});

		// B. Stalinkas (Sozialistische Klassik — Karl-Marx-Allee / Frankfurter Tor Twin Gateway Towers & Wedding-Cake Palace)!
		const [nK, sK] = u.kjs;
		const kdx = sK[0] - nK[0], kdz = sK[1] - nK[1];
		const kLen = Math.hypot(kdx, kdz) || 1;
		const ux = kdx / kLen, uz = kdz / kLen;
		const nx = -uz, nz = ux;
		const kAng = Math.atan2(-uz, ux);
		for (const side of [-1, 1]) {
			const gx = nK[0] + kdx * 0.22 + nx * side * 36;
			const gz = nK[1] + kdz * 0.22 + nz * side * 36;
			const gg = terrain.heightAt(gx, gz);
			// Monumental Stalinka tiered wedding-cake tower (Zuckerbäckerstil): rusticated base, ceramic-clad body, classical cornice, cupola & gilded spire!
			B.add('gdr-base', box(20, 7.5, 20, gx, gg - 2, gz, kAng), '#b6ae9e', { roughness: 0.88 }, 'facade', 0.7);
			B.add('gdr-limestone', box(18.2, 28.5, 18.2, gx, gg + 5.5, gz, kAng), '#e2d6bc', { roughness: 0.78 }, 'facade', 0.85);
			B.add('gdr-trim', box(19.6, 1.4, 19.6, gx, gg + 33.4, gz, kAng), '#ede2cc', { roughness: 0.76 }, 'facade', 0.9);
			B.add('gdr-limestone', box(13, 12, 13, gx, gg + 34.5, gz, kAng), '#e6dbc4', { roughness: 0.78 }, 'facade', 0.85);
			// Classical turret corner obelisks + central rotunda cupola & gilded spire!
			for (const sx of [-5.8, 5.8]) for (const sz of [-5.8, 5.8]) {
				B.add('gdr-trim', cyl(0.9, 0.3, 4.5, 6, gx + sx, gg + 46.5, gz + sz), '#ebe0ca', { roughness: 0.76 });
			}
			B.add('gdr-concrete', cyl(5.6, 5.2, 10, 12, gx, gg + 46.5, gz), '#d9d0bd', { roughness: 0.75 }, 'facade', 0.85);
			B.add('gdr-copper', cyl(5.4, 1.4, 8, 12, gx, gg + 56.5, gz), '#547f72', { metalness: 0.35, roughness: 0.45 }, 'accent', 0.7);
			B.add('gdr-gold', cyl(0.9, 0.12, 12, 6, gx, gg + 64.5, gz), '#e2be58', { metalness: 0.65, roughness: 0.28 }, 'cathedral', 1.0);
		}
		const stX = nK[0] + kdx * 0.22 + nx * 36, stZ = nK[1] + kdz * 0.22 + nz * 36;
		sights.push({
			id: 'sight:gdr-stalinka',
			name: 'Stalinka "Palaces for the Workers" Gateway',
			typology: 'Stalinka · Socialist Classicism (1950s)',
			precedent: 'Frankfurter Tor & Karl-Marx-Allee, Berlin (Hermann Henselmann)',
			x: stX, z: stZ, radius: 34, height: 76,
			whyBuilt: 'Early 1950s socialist planning rejected austere modernism in favor of grand neoclassical "workers\' palaces" to stage state parades and prestige housing.',
			architecture: 'Tiered wedding-cake ("Zuckerbäckerstil") limestone towers with rusticated stone bases, heavy cornices, classical rotunda drums, and copper-gold spires.'
		});

		// C. Khrushchyovka 5-Storey Standardized Linear Walk-Up Courtyard Block (1958–1965 mass housing typology!).
		// Two bars in a row along the parade, on the west/east side nearest the original wish point, so the
		// estate lines the boulevard beside the tram instead of straddling it.
		const wish: Vec2 = [-95, 195];
		const along = (wish[0] - nK[0]) * ux + (wish[1] - nK[1]) * uz;
		const kSide = Math.sign((wish[0] - nK[0]) * nx + (wish[1] - nK[1]) * nz) || 1;
		const [kx, kz] = siteFor(u, st, sights, nK[0] + ux * along + nx * kSide * 13.5, nK[1] + uz * along + nz * kSide * 13.5, 48, 6.5, kAng, 70);
		const kg = terrain.heightAt(kx, kz);
		for (const offset of [-25, 25]) {
			const bx = kx + ux * offset, bz = kz + uz * offset;
			B.add('gdr-khrush', box(44, 16.5, 11.5, bx, kg - 1, bz, kAng), '#c9c4ba', { roughness: 0.9 }, 'facade', 0.42);
			// Stark horizontal flat roof parapet + 3 bare recessed concrete stairwell entries (classic 5-storey no-elevator walk-up!).
			B.add('gdr-concrete', box(44.4, 0.7, 11.9, bx, kg + 15.4, bz, kAng), '#a9a59d', { roughness: 0.92 });
			for (const ex of [-14, 0, 14]) {
				// Stairwells face the parade (toward the tram axis).
				const sx = bx + ux * ex - nx * kSide * 5.8, sz = bz + uz * ex - nz * kSide * 5.8;
				B.add('gdr-glass', box(2.4, 14.5, 0.5, sx, kg + 0.5, sz, kAng), '#3b4854', { roughness: 0.3 }, 'window', 0.7, false);
			}
		}
		sights.push({
			id: 'sight:gdr-khrushchyovka',
			name: 'Khrushchyovka 5-Storey Walk-Up Estate',
			typology: 'Khrushchyovka · Industrial Mass Housing',
			precedent: 'Soviet K-7 / GDR Q3A 5-Storey Walk-Ups (1958–1965)',
			x: kx, z: kz, radius: 34, height: 17,
			whyBuilt: 'To end severe post-war housing shortages fast, planners abandoned Stalinist ornament for low-cost 5-storey blocks — the maximum height allowed without elevators.',
			architecture: 'Parallel bare precast-panel walk-up bars with flat roofs, zero facade ornament, identical ribbon windows, and communal courtyard lawns.'
		});

		// D. Ceremonial Red Flag Pylons along Kaiser-Joseph-Straße Parade Boulevard.
		for (let f = 0.14; f <= 0.86; f += 0.12) {
			const bx = nK[0] + kdx * f, bz = nK[1] + kdz * f;
			for (const side of [-1, 1]) {
				const px = bx + nx * side * 26, pz = bz + nz * side * 26;
				const py = terrain.heightAt(px, pz);
				B.add('gdr-concrete', box(1.3, 13.5, 1.3, px, py, pz, kAng), '#c2beb4', { roughness: 0.88 });
				B.add('gdr-red', box(0.35, 7.2, 2.2, px, py + 5.8, pz, kAng), '#b82822', { roughness: 0.65 }, 'accent', 0.75, false);
			}
		}

		// E. WBS 70 / Brezhnevka Plattenbau Rooftops strictly inside verified solid flat roofs!
		let neonCount = 0;
		for (const p of present) {
			if (p.style !== STYLE.plattenbau || p.h < 15 || p.roofH >= 0.5) continue;
			const spot = safeRoofSpot(p.b, 3.6);
			if (!spot) continue;
			B.add('gdr-concrete', box(4.2, 2.5, 3.2, spot.x, p.topY - 0.2, spot.z, p.ang), '#b8b5ad', { roughness: 0.88 });
			B.add('gdr-steel', cyl(0.11, 0.07, 4.8, 4, spot.x + 1.6, p.topY, spot.z), '#5a5f66', { roughness: 0.6 }, undefined, 1, false);
			if (spot.r >= 5.5 && neonCount < 14 && R('neon', p.b.id) < 0.4) {
				const sw = Math.min(10, spot.r * 1.18);
				B.add('gdr-steel', box(sw, 0.7, 0.3, spot.x, p.topY + 2.3, spot.z, p.ang), '#4a4d52', { roughness: 0.6 });
				B.add('gdr-neon', box(sw - 0.6, 1.4, 0.42, spot.x, p.topY + 3.0, spot.z, p.ang), '#d83228', { roughness: 0.35 }, 'window', 1.1, false);
				neonCount++;
			}
		}

		// F. Münster Transformation: Secularized "Haus des Volkes / Kulturmuseum".
		const [ex, ez] = mFrame.toWorld(-56, 0);
		const eg = terrain.heightAt(ex, ez);
		B.add('gdr-concrete', box(11, 6.2, 22, ex, eg, ez, mFrame.angle), '#c2beb4', { roughness: 0.86 }, 'facade', 0.65);
		B.add('gdr-glass', box(11.3, 3.6, 17, ex, eg + 1.2, ez, mFrame.angle), '#3d4c59', { roughness: 0.25 }, 'window', 0.85, false);
		B.add('gdr-red', box(0.6, 1.4, 15, ex - 5.6, eg + 5.2, ez, mFrame.angle), '#b82822', { roughness: 0.5 }, 'accent', 0.9, false);
		for (const lz of [-25, 25]) {
			for (let lx = -38; lx <= 16; lx += 18) {
				const [px, pz] = mFrame.toWorld(lx, lz);
				const py = terrain.heightAt(px, pz);
				B.add('gdr-concrete', box(0.8, 4.2, 5.2, px, py, pz, mFrame.angle), '#beb9af', { roughness: 0.85 });
				B.add('gdr-red', box(0.95, 2.4, 4.4, px, py + 1.3, pz, mFrame.angle), '#b82822', { roughness: 0.6 }, 'accent', 0.75, false);
			}
		}
		sights.push({
			id: 'sight:gdr-muenster',
			name: '"Haus des Volkes" Secularized Münster Pavilion',
			typology: 'Repurposed Heritage Monument',
			precedent: 'GDR State Cultural Repurposing of Historic Churches',
			x: ex, z: ez, radius: 22, height: 10,
			whyBuilt: 'Rather than triggering backlash through demolition, secular state authorities often repurposed major churches into state archives or museums.',
			architecture: 'Stark prefab concrete-and-glass exhibition foyer bolted onto the Gothic west portal, flanked by red cultural display monoliths.'
		});
	}

	// =========================================================================
	// 4. ABSOLUTE MONARCHY (Karlsruhe 1715 / Versailles — Residenzschloss, Orangerie & Triumphal Arch)
	// =========================================================================
	if (id === 'absolute-monarchy' || feats.has('palace-axis')) {
		const mx = mFrame.x;
		const palaceZ = -430;
		const pg = terrain.heightAt(mx, palaceZ);

		// A. Versailles/Karlsruhe Residenzschloss Central Pavilion, Pediment & Ribbed French-Slate + Gilded Lantern Dome.
		B.add('baroque-stone', box(36, 26, 29, mx, pg, palaceZ), '#f1e2c2', { roughness: 0.78 }, 'facade', 0.95);
		B.add('baroque-trim', box(37.2, 1.4, 30.2, mx, pg + 25.4, palaceZ), '#f5ead4', { roughness: 0.74 }, 'facade', 0.95);
		B.add('baroque-trim', pediment(26, 6.2, 2.2, mx, pg + 26.5, palaceZ + 14.8), '#f5ead4', { roughness: 0.74 }, 'facade', 0.95);
		for (let cx = -11; cx <= 11; cx += 4.4) {
			B.add('baroque-trim', cyl(0.68, 0.58, 17, 8, mx + cx, pg, palaceZ + 15.6), '#f5ead4', { roughness: 0.76 }, 'facade', 0.95);
		}
		B.add('baroque-slate', box(31, 6.5, 24, mx, pg + 26.8, palaceZ), '#586778', { roughness: 0.64 }, 'accent', 0.35);
		B.add('baroque-slate', cyl(11.0, 7.6, 8.2, 12, mx, pg + 33.2, palaceZ), '#536273', { roughness: 0.62 }, 'accent', 0.42);
		B.add('baroque-trim', cyl(4.2, 3.8, 5.2, 12, mx, pg + 41.2, palaceZ), '#f4e8ce', { roughness: 0.72 }, 'facade', 0.95);
		B.add('baroque-gold', cyl(4.4, 2.2, 3.6, 12, mx, pg + 46.2, palaceZ), '#dfb74c', { metalness: 0.65, roughness: 0.26 }, 'cathedral', 1.0);
		B.add('baroque-gold', cyl(1.2, 0.14, 7.2, 8, mx, pg + 49.6, palaceZ), '#e4be55', { metalness: 0.7, roughness: 0.24 }, 'cathedral', 1.1);
		sights.push({
			id: 'sight:mon-palace',
			name: 'Freiburg Residenzschloss (Court Palace)',
			typology: 'Baroque Absolutist Residence',
			precedent: 'Karlsruhe Palace (1715) & Château de Versailles',
			x: mx, z: palaceZ, radius: 42, height: 57,
			whyBuilt: 'The absolute ruler positions the court residence as the city\'s geometric center of gravity, projecting divine order down a straight vista to the cathedral.',
			architecture: 'Three-winged Schönbrunn-ochre court palace with a classical triangular pediment, colonnade portico, French blue-slate mansard dome, and gilded lantern.'
		});

		// B. Royal Orangerie Glass-and-Stone Conservatory Pavilion flanking the eastern palace court!
		const ox = mx + 52, oz = -370;
		const og2 = terrain.heightAt(ox, oz);
		B.add('baroque-trim', box(12, 8.2, 28, ox, og2, oz), '#f2e6ce', { roughness: 0.76 }, 'facade', 0.85);
		B.add('baroque-water', box(12.4, 5.4, 23, ox, og2 + 1.2, oz), '#7eb0bf', { roughness: 0.2, metalness: 0.3 }, 'window', 0.85, false);
		B.add('baroque-slate', box(12.6, 2.4, 28.6, ox, og2 + 8.1, oz), '#586778', { roughness: 0.65 });
		sights.push({
			id: 'sight:mon-orangerie',
			name: 'Royal Orangerie Conservatory',
			typology: 'Court Botanical Pavilion',
			precedent: 'Schloss Schönbrunn & Versailles Orangerie',
			x: ox, z: oz, radius: 18, height: 11,
			whyBuilt: 'Baroque courts cultivated exotic citrus trees in heated glass conservatories as a winter symbol of royal mastery over nature.',
			architecture: 'Tall arched glass-and-limestone conservatory wing capped with a dark French slate balustrade.'
		});

		// C. Road-Free Versailles / Karlsruhe Formal Parterre Garden Axis + Golden Fountain + Marble Obelisk.
		for (let gz = -392; gz <= -152; gz += 24) {
			const gg = terrain.heightAt(mx, gz);
			B.add('baroque-gravel', box(12, 0.18, 24.4, mx, gg + 0.08, gz), '#ebe1cc', { roughness: 0.9 }, undefined, 1, false);
		}
		for (let gz = -376; gz <= -168; gz += 34) {
			if (Math.abs(gz - -268) < 20) continue;
			const gg = terrain.heightAt(mx, gz);
			for (const sx of [-16, 16]) {
				B.add('baroque-hedge', box(14, 0.85, 22, mx + sx, gg + 0.1, gz), '#4e7c44', { roughness: 0.88 }, undefined, 1, false);
				B.add('baroque-gravel', box(9.5, 0.94, 16, mx + sx, gg + 0.1, gz), '#ece2cc', { roughness: 0.92 }, undefined, 1, false);
				B.add('baroque-hedge', box(5, 1.1, 9.5, mx + sx, gg + 0.1, gz), '#5d8e50', { roughness: 0.86 }, undefined, 1, false);
				B.add('baroque-hedge', cyl(1.3, 0.22, 5.2, 6, mx + sx * 1.58, gg, gz), '#3f6a39', { roughness: 0.88 });
			}
		}
		const fg = terrain.heightAt(mx, -268);
		B.add('baroque-trim', cyl(12.5, 13.0, 1.3, 20, mx, fg, -268), '#f0e4cd', { roughness: 0.75 }, 'facade', 0.7);
		B.add('baroque-water', cyl(11.2, 11.2, 1.4, 20, mx, fg + 0.05, -268), '#68a6b5', { roughness: 0.18, metalness: 0.3 }, 'glass', 0.55, false);
		B.add('baroque-gold', cyl(2.6, 0.8, 5.6, 8, mx, fg + 1.2, -268), '#dfb74c', { metalness: 0.6, roughness: 0.3 }, 'accent', 0.95);
		const og = terrain.heightAt(mx, -332);
		B.add('baroque-trim', box(5.4, 3.2, 5.4, mx, og, -332), '#f0e4cd', { roughness: 0.78 }, 'facade', 0.85);
		B.add('baroque-trim', cyl(1.9, 0.85, 18.5, 4, mx, og + 3.2, -332, Math.PI / 4), '#f4ead6', { roughness: 0.72 }, 'facade', 0.9);
		B.add('baroque-gold', cyl(0.95, 0.06, 2.8, 4, mx, og + 21.7, -332, Math.PI / 4), '#e5bf52', { metalness: 0.7, roughness: 0.25 }, 'cathedral', 1.1);

		// D. Baroque Triumphal Arch (Ehrenpforte) framing the Royal Garden's entry into Münsterplatz!
		const axZ = -146;
		const ag = terrain.heightAt(mx, axZ);
		B.add('baroque-trim', box(4.6, 13.5, 5.6, mx - 7.8, ag, axZ), '#f0e4cd', { roughness: 0.76 }, 'facade', 0.9);
		B.add('baroque-trim', box(4.6, 13.5, 5.6, mx + 7.8, ag, axZ), '#f0e4cd', { roughness: 0.76 }, 'facade', 0.9);
		B.add('baroque-trim', box(20.6, 4.6, 5.8, mx, ag + 11.2, axZ), '#f3e8d2', { roughness: 0.74 }, 'facade', 0.95);
		B.add('baroque-gold', box(11, 2.6, 2.4, mx, ag + 15.8, axZ), '#dfb74c', { metalness: 0.62, roughness: 0.28 }, 'cathedral', 1.0);
		sights.push({
			id: 'sight:mon-arch',
			name: 'Royal Triumphal Arch (Ehrenpforte)',
			typology: 'Ceremonial Axial Gateway',
			precedent: 'Arc de Triomphe du Carrousel & Baroque Court Gates',
			x: mx, z: axZ, radius: 18, height: 18,
			whyBuilt: 'Marks the ceremonial threshold where the sovereign\'s private palace garden opens onto the Hofkirche (Münster) square.',
			architecture: 'Twin classical sandstone piers spanning the royal gravel promenade beneath a heavy attic cornice and gilded quadriga crest.'
		});

		// E. Baroque Cupola Finials strictly on verified solid roofs + Münster Hofkirche obelisks.
		let cupolas = 0;
		for (const p of present) {
			if (p.style !== STYLE.baroque || cupolas >= 14 || R('cup', p.b.id) > 0.24) continue;
			const spot = safeRoofSpot(p.b, 4.2);
			if (!spot) continue;
			B.add('baroque-slate', cyl(2.2, 1.4, 3.4, 8, spot.x, p.topY - 0.5, spot.z), '#536273', { roughness: 0.65 });
			B.add('baroque-gold', cyl(1.3, 0.12, 3.4, 8, spot.x, p.topY + 2.8, spot.z), '#dfb74c', { metalness: 0.65, roughness: 0.28 }, 'accent', 0.9);
			cupolas++;
		}
		for (const [lx, lz] of [[-58, -18], [-58, 18], [0, -32], [28, -32]] as const) {
			const [px, pz] = mFrame.toWorld(lx, lz);
			const py = terrain.heightAt(px, pz);
			B.add('baroque-trim', box(2.8, 2.2, 2.8, px, py, pz, mFrame.angle), '#f0e4cd', { roughness: 0.75 }, 'facade', 0.85);
			B.add('baroque-trim', cyl(1.0, 0.45, 10.5, 4, px, py + 2.2, pz, mFrame.angle + Math.PI / 4), '#f4ead6', { roughness: 0.72 }, 'facade', 0.9);
			B.add('baroque-gold', cyl(0.5, 0.05, 1.8, 4, px, py + 12.7, pz, mFrame.angle + Math.PI / 4), '#e6c052', { metalness: 0.7, roughness: 0.25 }, 'cathedral', 1.05);
		}
		for (const lz of [-28, 28]) {
			const [px, pz] = mFrame.toWorld(-14, lz);
			const py = terrain.heightAt(px, pz);
			B.add('baroque-trim', box(56, 1.15, 0.9, px, py, pz, mFrame.angle), '#f0e4cd', { roughness: 0.78 }, 'facade', 0.75);
			B.add('baroque-crimson', box(1.2, 6.2, 0.4, px - 24, py + 1.1, pz, mFrame.angle), '#9e2624', { roughness: 0.7 }, 'accent', 0.6, false);
			B.add('baroque-crimson', box(1.2, 6.2, 0.4, px + 24, py + 1.1, pz, mFrame.angle), '#9e2624', { roughness: 0.7 }, 'accent', 0.6, false);
		}
	}

	// =========================================================================
	// 5. TECHNOCRACY (Singapore — Pinnacle Skybridges, CapitaSpring, Supertree Skyway & Cloud-Forest Dome)
	// =========================================================================
	if (id === 'singapore-technocracy' || present.some((p) => p.style === STYLE.green && p.h >= 45)) {
		const greenTowers: { p: (typeof present)[number]; spot: { x: number; z: number; r: number } }[] = [];
		for (const p of present) {
			if (p.style !== STYLE.green || p.h < 34 || p.roofH >= 0.5) continue;
			const spot = safeRoofSpot(p.b, 4.2);
			if (spot) greenTowers.push({ p, spot });
		}
		greenTowers.sort((a, b) => b.p.h - a.p.h);

		for (const { p, spot } of greenTowers.slice(0, 42)) {
			const w = Math.min(spot.r * 1.22, 15);
			B.add('sg-lawn', box(w, 0.65, w, spot.x, p.topY - 0.1, spot.z, p.ang), '#5e9b52', { roughness: 0.85 }, 'accent', 0.22, false);
			if (spot.r >= 5.2) {
				B.add('sg-glass', box(w * 0.58, 3.2, w * 0.48, spot.x, p.topY + 0.5, spot.z, p.ang), '#a8d5c2', { metalness: 0.25, roughness: 0.25 }, 'glass', 0.85);
			}
			addTreeCluster(B, spot.x + w * 0.22, p.topY + 0.35, spot.z, 0.88);
			addTreeCluster(B, spot.x - w * 0.22, p.topY + 0.35, spot.z, 0.8, 'sg-foliage2', '#4c8844');
		}

		// Elevated Pinnacle@Duxton skybridges connecting verified solid roofs!
		const linked = new Set<number>();
		let bridges = 0;
		for (let i = 0; i < greenTowers.length && bridges < 12; i++) {
			const a = greenTowers[i];
			if (a.p.h < 42 || linked.has(a.p.b.index)) continue;
			let bestJ = -1, bestD = 78;
			for (let j = i + 1; j < greenTowers.length; j++) {
				const c = greenTowers[j];
				if (c.p.h < 40 || linked.has(c.p.b.index)) continue;
				const d = Math.hypot(a.spot.x - c.spot.x, a.spot.z - c.spot.z);
				if (d >= 20 && d < bestD) { bestD = d; bestJ = j; }
			}
			if (bestJ >= 0) {
				const c = greenTowers[bestJ];
				linked.add(a.p.b.index);
				linked.add(c.p.b.index);
				const by = Math.min(a.p.topY, c.p.topY) - 4;
				B.add('sg-bridge', beam(a.spot.x, by, a.spot.z, c.spot.x, by, c.spot.z, 5.2, 2.4), '#dce4df', { roughness: 0.45, metalness: 0.25 }, 'glass', 0.65);
				B.add('sg-lawn', beam(a.spot.x, by + 1.45, a.spot.z, c.spot.x, by + 1.45, c.spot.z, 4.4, 0.85), '#5b994f', { roughness: 0.85 }, 'accent', 0.3, false);
				B.add('sg-glow', beam(a.spot.x, by - 1.3, a.spot.z, c.spot.x, by - 1.3, c.spot.z, 3.6, 0.35), '#ffd996', { roughness: 0.3 }, 'window', 1.15, false);
				addTreeCluster(B, (a.spot.x + c.spot.x) / 2, by + 1.8, (a.spot.z + c.spot.z) / 2, 0.8);
				if (bridges === 0) {
					sights.push({
						id: 'sight:sg-skybridge',
						name: 'Pinnacle-Style Biophilic Skybridge',
						typology: 'Vertical Public Park Infrastructure',
						precedent: 'The Pinnacle@Duxton HDB, Singapore (2009)',
						x: (a.spot.x + c.spot.x) / 2, z: (a.spot.z + c.spot.z) / 2, radius: 24, height: Math.min(a.p.h, c.p.h),
						whyBuilt: 'Mandatory green-plot-ratio rules require high-density towers to replace ground space lost to footprints with elevated public sky-gardens.',
						architecture: 'Long-span steel-and-glass structural skybridge topped with planted turf, running paths, sky-trees, and warm architectural under-lighting.'
					});
				}
				bridges++;
			}
		}

		// Gardens-by-the-Bay Supertree Grove + Elevated Canopy Skyway + Sculptural Cloud-Forest Glass Conservatory Dome!
		// Verified 40-86 m clear of all buildings, roads, and bridges inside Stadtgarten & Colombipark lawns.
		const supertreeSpots: [number, number, number][] = [
			[575, -355, 34], [602, -335, 30], [552, -322, 27], [580, -310, 32],
			[-241, -261, 29], [-277, -261, 25]
		];
		for (const [sx, sz, sh] of supertreeSpots) {
			const sg = terrain.heightAt(sx, sz);
			B.add('sg-supertree-trunk', cyl(3.4, 1.6, sh * 0.78, 8, sx, sg - 1.0, sz), '#487d52', { roughness: 0.78 }, 'accent', 0.45);
			B.add('sg-supertree-canopy', cyl(2.2, 9.8, sh * 0.26, 8, sx, sg + sh * 0.74, sz), '#64a86e', { roughness: 0.55 }, 'facade', 0.65);
			B.add('sg-supertree-led', cyl(9.6, 10.1, 0.85, 8, sx, sg + sh - 0.4, sz), '#64f0c8', { roughness: 0.25 }, 'window', 1.35, false);
		}
		// Elevated OCBC-style pedestrian skyway linking the Stadtgarten Supertrees!
		for (const [i, j] of [[0, 1], [1, 3], [3, 2], [2, 0]] as const) {
			const a = supertreeSpots[i], c = supertreeSpots[j];
			const ay = terrain.heightAt(a[0], a[1]) + a[2] * 0.68;
			const cy = terrain.heightAt(c[0], c[1]) + c[2] * 0.68;
			B.add('sg-bridge', beam(a[0], ay, a[1], c[0], cy, c[1], 2.4, 0.7), '#d5e4dc', { roughness: 0.4 }, 'glass', 0.85, false);
		}
		// Sculptural Glass Cloud-Forest Conservatory Dome on open Stadtgarten lawn (52 m clear of buildings)!
		const dx = 540, dz = -358;
		const dg = terrain.heightAt(dx, dz);
		const dome = new THREE.SphereGeometry(20, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
		dome.scale(1.22, 0.88, 0.92);
		dome.translate(dx, dg - 1.2, dz);
		B.add('sg-glass', dome, '#9fd4cb', { metalness: 0.35, roughness: 0.18 }, 'glass', 0.95);
		B.add('sg-lawn', cyl(13, 13, 1.0, 14, dx, dg, dz), '#4b8a48', { roughness: 0.85 }, undefined, 1, false);
		sights.push({
			id: 'sight:sg-supertrees',
			name: 'Solar Supertree Grove & Cloud-Forest Dome',
			typology: 'Biophilic Civic Eco-Infrastructure',
			precedent: 'Gardens by the Bay, Singapore (WilkinsonEyre & Grant Associates)',
			x: 568, z: -335, radius: 44, height: 34,
			whyBuilt: 'Long-horizon technocratic planners treat vertical botanical structures as climatic infrastructure — shading parks, harvesting solar energy, and cooling the city.',
			architecture: 'Flaring 30 m vertical garden towers linked by an aerial pedestrian skyway beside a curved diagrid glass conservatory dome in Stadtgarten.'
		});

		// Münster Transformation: "Heritage-in-Nature" Bioclimatic Eco-Sanctuary.
		for (const [lx, lz] of [[-46, 26], [10, 28], [-44, -26]] as const) {
			const [px, pz] = mFrame.toWorld(lx, lz);
			const py = terrain.heightAt(px, pz);
			B.add('sg-timber', box(14, 0.55, 6.5, px, py + 4.4, pz, mFrame.angle), '#b88b5a', { roughness: 0.7 }, 'facade', 0.55);
			B.add('sg-glass', box(12.5, 0.35, 5.2, px, py + 4.85, pz, mFrame.angle), '#a2d4c4', { metalness: 0.3, roughness: 0.2 }, 'glass', 0.9, false);
			for (const sx of [-5.5, 5.5]) {
				const [cx2, cz2] = mFrame.toWorld(lx + sx, lz);
				B.add('sg-timber', cyl(0.28, 0.24, 4.4, 6, cx2, py, cz2), '#9c7146', { roughness: 0.78 });
			}
			B.add('sg-lawn', box(13, 0.85, 4.6, px, py, pz, mFrame.angle), '#58944d', { roughness: 0.86 }, undefined, 1, false);
		}
		const [mxS, mzS] = mFrame.toWorld(-46, 26);
		sights.push({
			id: 'sight:sg-muenster',
			name: 'Bioclimatic Münster Eco-Canopies',
			typology: 'Conserved Heritage-in-Nature Precinct',
			precedent: 'Singapore Conservation Shophouses & Canopy Walkways',
			x: mxS, z: mzS, radius: 22, height: 6,
			whyBuilt: 'Strict conservation zones protect historic landmarks while wrapping public squares in climate-adaptive shade canopies and stormwater rain gardens.',
			architecture: 'Timber-and-glass solar shade pavilions hovering above tiered botanical rain-garden planters around Münsterplatz.'
		});
	}

	// =========================================================================
	// 6. ECO-SOCIAL DEMOCRACY (Freiburg Vauban / Copenhagen — Solar Roofs, Mass-Timber & Bike Hubs)
	// =========================================================================
	if (id === 'social-democracy') {
		// Helper: build a thin flush 3D quad panel lying strictly in a roof slope plane (offset along exact normal).
		const slopePanel = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, n: THREE.Vector3) => {
			const g = new THREE.BufferGeometry();
			const lift = 0.16;
			const p0 = a.clone().addScaledVector(n, lift);
			const p1 = b.clone().addScaledVector(n, lift);
			const p2 = c.clone().addScaledVector(n, lift);
			const p3 = d.clone().addScaledVector(n, lift);
			const pos = new Float32Array([
				p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z,
				p0.x, p0.y, p0.z, p2.x, p2.y, p2.z, p3.x, p3.y, p3.z
			]);
			const nrm = new Float32Array([
				n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z,
				n.x, n.y, n.z, n.x, n.y, n.z, n.x, n.y, n.z
			]);
			g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
			g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
			return g;
		};
		const insideFlat = (x: number, z: number, outer: Vec2[], holes: Vec2[][], margin: number) => {
			if (!pointInPoly(x, z, outer)) return false;
			if (holes.some((h) => pointInPoly(x, z, h))) return false;
			for (const ring of [outer, ...holes]) {
				for (let i = 0; i < ring.length; i++) {
					const a = ring[i], b = ring[(i + 1) % ring.length];
					if (segDist(x, z, a[0], a[1], b[0], b[1]) < margin) return false;
				}
			}
			return true;
		};

		let flatSolarBldgs = 0;
		let pitchedSolarBldgs = 0;
		for (const p of present) {
			const { outer, holes, rOuter, pitched } = roofPitchSpec(p.b);
			const isFlat = !pitched || p.roofH < 0.35;
			const roll = R('sol', p.b.id);

			if (isFlat) {
				// Flat roofs & flat-roofed courtyard blocks: tile generous multi-row Vauban PV arrays or green sedum roofs!
				if (roll < 0.72 && flatSolarBldgs < 420) {
					const ax = principalAxis(outer);
					const ux = ax.major[0], uz = ax.major[1];
					const vx = ax.minor[0], vz = ax.minor[1];
					let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
					for (const [x, z] of outer) {
						const dx = x - ax.c[0], dz = z - ax.c[1];
						const u = dx * ux + dz * uz, v = dx * vx + dz * vz;
						if (u < uMin) uMin = u;
						if (u > uMax) uMax = u;
						if (v < vMin) vMin = v;
						if (v > vMax) vMax = v;
					}
					const panelW = 5.2, panelD = 1.85, stepU = 6.2, stepV = 3.2;
					let placed = 0;
					for (let v = vMin + 2.6; v <= vMax - 2.6 && placed < 28; v += stepV) {
						for (let u = uMin + 3.4; u <= uMax - 3.4 && placed < 28; u += stepU) {
							const px = ax.c[0] + ux * u + vx * v;
							const pz = ax.c[1] + uz * u + vz * v;
							// Check all 4 corners + center strictly inside roof & away from walls/courtyard edges.
							let ok = insideFlat(px, pz, outer, holes, 1.2);
							if (ok) {
								for (const su of [-panelW * 0.48, panelW * 0.48]) {
									for (const sv of [-panelD * 0.48, panelD * 0.48]) {
										const cx2 = px + ux * su + vx * sv;
										const cz2 = pz + uz * su + vz * sv;
										if (!insideFlat(cx2, cz2, outer, holes, 0.9)) { ok = false; break; }
									}
									if (!ok) break;
								}
							}
							if (!ok) continue;
							B.add('eco-solar', box(panelW, 0.16, panelD, px, p.wallY + 0.12, pz, p.ang, 0.2), '#213a5e', { metalness: 0.56, roughness: 0.24 }, undefined, 1, false);
							B.add('eco-frame', box(panelW + 0.18, 0.08, 0.14, px, p.wallY + 0.04, pz, p.ang), '#cfd6dd', { metalness: 0.5, roughness: 0.4 }, undefined, 1, false);
							placed++;
						}
					}
					if (placed > 0) flatSolarBldgs++;
				} else if (roll < 0.94) {
					const spot = safeRoofSpot(p.b, 3.6);
					if (spot) {
						const w = Math.min(13, spot.r * 1.3);
						B.add('eco-greenroof', box(w, 0.28, w, spot.x, p.wallY + 0.05, spot.z, p.ang), '#6ea158', { roughness: 0.9 }, undefined, 1, false);
					}
				}
			} else if (roll < 0.58 && pitchedSolarBldgs < 650) {
				// Pitched terracotta roofs: mount flush coplanar solar modules directly on sun-facing (S/E/W) slopes!
				let placedOnBldg = false;
				for (let i = 0; i < outer.length; i++) {
					const j = (i + 1) % outer.length;
					const e0 = new THREE.Vector3(outer[i][0], p.wallY, outer[i][1]);
					const e1 = new THREE.Vector3(outer[j][0], p.wallY, outer[j][1]);
					const r0 = new THREE.Vector3(rOuter[i][0], p.topY, rOuter[i][1]);
					const r1 = new THREE.Vector3(rOuter[j][0], p.topY, rOuter[j][1]);
					const eaveLen = e0.distanceTo(e1);
					const ridgeLen = r0.distanceTo(r1);
					const midE = e0.clone().lerp(e1, 0.5);
					const midR = r0.clone().lerp(r1, 0.5);
					const runLen = midE.distanceTo(midR);
					if (eaveLen < 4.8 || ridgeLen < 2.2 || runLen < 2.5) continue;

					// Exact upward-pointing outward roof-slope normal.
					const n = new THREE.Vector3().subVectors(e1, e0).cross(new THREE.Vector3().subVectors(r1, e0));
					if (n.y < 0) n.negate();
					if (n.lengthSq() < 1e-6) continue;
					n.normalize();
					// Prefer sun-facing South (+Z), East (+X), and West (-X) slopes; skip steep pure-North (-Z) slopes.
					if (n.z < -0.22) continue;

					// Subdivide wide slopes into crisp 2-row solar bands, strictly inset inside the roof slope trapezoid!
					const interp = (u: number, v: number) => {
						const eb = e0.clone().lerp(e1, u);
						const rb = r0.clone().lerp(r1, u);
						return eb.lerp(rb, v);
					};
					const cols = Math.min(3, Math.max(1, Math.floor(eaveLen / 6.5)));
					for (let c = 0; c < cols; c++) {
						const u0 = 0.14 + (c / cols) * 0.72 + 0.02;
						const u1 = 0.14 + ((c + 1) / cols) * 0.72 - 0.02;
						if (u1 - u0 < 0.14) continue;
						const q0 = interp(u0, 0.2);
						const q1 = interp(u1, 0.2);
						const q2 = interp(u1, 0.78);
						const q3 = interp(u0, 0.78);
						// Ensure consistent upward winding matching normal n.
						const wCheck = new THREE.Vector3().subVectors(q1, q0).cross(new THREE.Vector3().subVectors(q2, q0));
						if (wCheck.dot(n) >= 0) B.add('eco-solar-pitch', slopePanel(q0, q1, q2, q3, n), '#213a5e', { metalness: 0.56, roughness: 0.24 }, undefined, 1, false);
						else B.add('eco-solar-pitch', slopePanel(q0, q3, q2, q1, n), '#213a5e', { metalness: 0.56, roughness: 0.24 }, undefined, 1, false);
						placedOnBldg = true;
					}
				}
				if (placedOnBldg) pitchedSolarBldgs++;
			}
		}

		// Copenhagen-Style Circular Timber Bicycle Mobility Hub & Community Greenhouse on open Colombipark lawn!
		const bx = -253, bz = -261;
		const bg = terrain.heightAt(bx, bz);
		B.add('eco-timber', cyl(11.5, 12.2, 0.7, 18, bx, bg + 3.8, bz), '#c4945e', { roughness: 0.75 }, 'facade', 0.5);
		B.add('eco-solar', cyl(10.6, 10.6, 0.25, 18, bx, bg + 4.45, bz), '#243a59', { metalness: 0.55, roughness: 0.25 }, undefined, 1, false);
		B.add('eco-greenroof', cyl(5.2, 5.2, 0.6, 14, bx, bg + 4.4, bz), '#6ba054', { roughness: 0.88 }, undefined, 1, false);
		for (let i = 0; i < 8; i++) {
			const a = (i / 8) * Math.PI * 2;
			B.add('eco-timber', cyl(0.24, 0.24, 4.8, 6, bx + Math.cos(a) * 9.8, bg - 1.0, bz + Math.sin(a) * 9.8), '#966c42', { roughness: 0.82 });
		}
		sights.push({
			id: 'sight:eco-bikehub',
			name: 'Circular Timber Solar Bicycle Hub',
			typology: 'Car-Free Civic Mobility Pavilion',
			precedent: 'Freiburg Vauban Solarsiedlung & Copenhagen Cykelslangen',
			x: bx, z: bz, radius: 16, height: 6,
			whyBuilt: 'When private cars are removed from the centre, municipalities and Baugruppen co-ops invest in neighborhood cargo-bike hubs powered by rooftop solar.',
			architecture: 'Circular cross-laminated timber (CLT) ring canopy combining photovoltaic power generation, a sedum green center, and sheltered bike parking.'
		});

		// Münster Transformation: Timber Solar-Canopy Cargo-Bike & Market Hubs.
		for (const [lx, lz] of [[-62, -16], [-62, 16]] as const) {
			const [px, pz] = mFrame.toWorld(lx, lz);
			const py = terrain.heightAt(px, pz);
			B.add('eco-timber', box(6.5, 0.4, 11, px, py + 3.4, pz, mFrame.angle), '#b98956', { roughness: 0.78 }, 'facade', 0.45);
			B.add('eco-solar', box(5.8, 0.18, 10, px, py + 3.78, pz, mFrame.angle, 0.15), '#243a59', { metalness: 0.55, roughness: 0.25 }, undefined, 1, false);
			for (const sz of [-4.5, 4.5]) {
				const [cx2, cz2] = mFrame.toWorld(lx, lz + sz);
				B.add('eco-timber', cyl(0.2, 0.2, 3.4, 6, cx2, py, cz2), '#8c643c', { roughness: 0.85 });
			}
			addTreeCluster(B, px, py, pz + (lz > 0 ? 7.5 : -7.5), 0.8, 'eco-greenroof', '#699c54');
		}
		const [mxE, mzE] = mFrame.toWorld(-62, 16);
		sights.push({
			id: 'sight:eco-muenster',
			name: 'Münsterplatz Solar Bike Hubs & Market',
			typology: 'Shared Civic Market Square',
			precedent: 'Freiburg Münstermarkt & Vauban Play-Streets',
			x: mxE, z: mzE, radius: 22, height: 6,
			whyBuilt: 'Eco-social democracy keeps the medieval core car-free and human-scale, reinforcing daily local farmers\' markets with clean solar transit hubs.',
			architecture: 'Low-slung timber pergolas topped with tilted solar modules framing the daily market canopies without obstructing views of the Münster.'
		});
	}

	return { group: B.build(layer), sights, helipads, heliAccent };
}

/** Per-CityLayer custom architectural overlays + animated helicopters + clickable UniqueSight registry. */
export class SystemArchitecture {
	readonly group = new THREE.Group();
	private cache = new Map<string, BuiltArch>();
	private activeKey = '';
	private active: BuiltArch | null = null;
	private prev: BuiltArch | null = null;
	private elapsed = Infinity;
	private heli: ReturnType<typeof createHelicopter> | null = null;
	/** Uncached sandbox builds; freed as soon as they are neither active nor fading out. */
	private transient = new Set<BuiltArch>();

	constructor(private u: Universe, private terrain: Terrain, private layer: number) {
		this.group.userData.terrain = 'none';
	}

	get activeSights(): UniqueSight[] {
		return this.active?.sights ?? [];
	}

	setState(st: CityState, instant = false) {
		const isCustom = st.systemId === 'custom-sandbox';
		const key = isCustom ? `${st.systemId}@${Date.now()}` : `${st.systemId}@${st.seed}@${st.features.join(',')}`;
		if (key === this.activeKey) return;
		this.activeKey = key;
		if (this.prev && this.prev !== this.active) this.prev.group.visible = false;
		this.prev = this.active;

		let next = isCustom ? undefined : this.cache.get(key);
		if (!next) {
			next = buildSystemArchitecture(this.u, st, this.terrain, this.layer);
			if (isCustom) this.transient.add(next);
			else this.cache.set(key, next);
			this.group.add(next.group);
		}
		this.active = next;
		this.active.group.visible = true;
		this.elapsed = instant ? TRANSITION_SECONDS + 1 : 0;
		if (instant) {
			if (this.prev && this.prev !== this.active) this.prev.group.visible = false;
			this.active.group.scale.set(1, 1, 1);
			this.prev = null;
		}
		this.reapTransient();
		// Lazy-create animated helicopter whenever the active system has rooftop helipads.
		if (next.helipads.length > 0 && !this.heli) {
			this.heli = createHelicopter(next.heliAccent, this.layer);
			this.group.add(this.heli.group);
		}
		if (this.heli) this.heli.group.visible = next.helipads.length > 0;
	}

	/** Dispose sandbox builds that are no longer on screen (each slider tick makes a new one). */
	private reapTransient() {
		for (const b of this.transient) {
			if (b === this.active || b === this.prev) continue;
			this.group.remove(b.group);
			b.group.traverse((o) => {
				if (o instanceof THREE.Mesh) {
					(o.geometry as THREE.BufferGeometry).dispose();
					for (const m of Array.isArray(o.material) ? o.material : [o.material]) (m as THREE.Material).dispose();
				}
			});
			this.transient.delete(b);
		}
	}

	update(dt: number, simTime = 0) {
		if (this.elapsed <= TRANSITION_SECONDS + 0.1) {
			this.elapsed += dt;
			const t = easeInOut(Math.min(1, this.elapsed / (TRANSITION_SECONDS * 0.85)));
			if (this.active) {
				this.active.group.scale.set(1, Math.max(0.001, t), 1);
				this.active.group.visible = t > 0.01;
			}
			if (this.prev && this.prev !== this.active) {
				const s = 1 - t;
				this.prev.group.scale.set(1, Math.max(0.001, s), 1);
				this.prev.group.visible = s > 0.01;
				if (t >= 1) {
					this.prev = null;
					this.reapTransient();
				}
			}
		}

		// Animate executive/VIP helicopter gently orbiting & descending to hover over active rooftop helipads!
		if (this.heli && this.active && this.active.helipads.length > 0) {
			const pad = this.active.helipads[0];
			const ang = simTime * 0.28;
			const hoverPulse = Math.pow(Math.max(0, Math.sin(simTime * 0.22)), 3);
			const r = 68 * (1 - hoverPulse * 0.92);
			const hx = pad[0] + Math.cos(ang) * r;
			const hz = pad[2] + Math.sin(ang) * r;
			const hy = pad[1] + 5 + (1 - hoverPulse) * 34;
			this.heli.group.position.set(hx, hy, hz);
			this.heli.group.rotation.y = -ang;
			this.heli.mainRotor.rotation.y = simTime * 22;
			this.heli.tailRotor.rotation.x = simTime * 28;
		}
	}
}
