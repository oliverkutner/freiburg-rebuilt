import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pointInPoly, principalAxis } from '#lib/engine/geo.ts';
import type { Vec2 } from '#lib/engine/types.ts';
import type { Universe } from '#lib/engine/universe.ts';
import { nightLit } from './nightlight';
import type { Terrain } from './terrain';

const mat = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
	new THREE.MeshStandardMaterial({ color, roughness: 0.78, flatShading: true, ...extra });

const UP = new THREE.Vector3(0, 1, 0);

function mergeBucket(geos: THREE.BufferGeometry[], m: THREE.Material, parent: THREE.Object3D, shadow = true) {
	if (!geos.length) return;
	const norm = geos.map((g) => {
		const g2 = g.index ? g.toNonIndexed() : g;
		g2.deleteAttribute('uv');
		return g2;
	});
	const mesh = new THREE.Mesh(mergeGeometries(norm), m);
	mesh.castShadow = shadow;
	mesh.receiveShadow = true;
	parent.add(mesh);
}

/** A tubular steel strut from a to b (local coordinates). */
function tube(a: THREE.Vector3, b: THREE.Vector3, r: number, segs = 7) {
	const d = new THREE.Vector3().subVectors(b, a);
	const g = new THREE.CylinderGeometry(r, r, d.length(), segs);
	g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.clone().normalize()));
	g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
	return g;
}

/** A rectangular beam from a to b with strictly horizontal width `w` and perpendicular thickness `h`. */
function beam(a: THREE.Vector3, b: THREE.Vector3, w: number, h = w) {
	const d = new THREE.Vector3().subVectors(b, a);
	const len = d.length();
	const yAxis = d.clone().normalize();
	let xAxis = new THREE.Vector3().crossVectors(UP, yAxis);
	if (xAxis.lengthSq() < 1e-6) xAxis = new THREE.Vector3(1, 0, 0);
	else xAxis.normalize();
	const zAxis = new THREE.Vector3().crossVectors(xAxis, yAxis).normalize();
	const g = new THREE.BoxGeometry(w, len, h);
	g.applyMatrix4(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis));
	g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
	return g;
}

function boxGeo(w: number, h: number, d: number, x = 0, y = 0, z = 0) {
	return new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
}

/**
 * Schlossbergturm (2002): iconic 33 m twisted hyperboloid galvanized-steel observation tower on the
 * Salzbüchsle — 6 straight inclined tubular struts (3 clockwise, 3 counter-clockwise) embracing an
 * open cylindrical spiral-staircase steel cage, with 3 circular viewing decks and summit mast.
 */
function createTower() {
	const g = new THREE.Group();
	const silver: THREE.BufferGeometry[] = [];
	const darkSteel: THREE.BufferGeometry[] = [];
	const deckGeo: THREE.BufferGeometry[] = [];

	const rBot = 5.2, rTop = 3.1, yBot = -2.0, yTop = 32.8, twist = 2.35;
	for (let k = 0; k < 3; k++) {
		const aCW = (k / 3) * Math.PI * 2;
		silver.push(
			tube(
				new THREE.Vector3(Math.cos(aCW) * rBot, yBot, Math.sin(aCW) * rBot),
				new THREE.Vector3(Math.cos(aCW + twist) * rTop, yTop, Math.sin(aCW + twist) * rTop),
				0.26, 8
			)
		);
		const aCCW = aCW + Math.PI / 3;
		silver.push(
			tube(
				new THREE.Vector3(Math.cos(aCCW) * rBot, yBot, Math.sin(aCCW) * rBot),
				new THREE.Vector3(Math.cos(aCCW - twist) * rTop, yTop, Math.sin(aCCW - twist) * rTop),
				0.26, 8
			)
		);
	}

	const coreR = 1.62;
	darkSteel.push(new THREE.CylinderGeometry(0.24, 0.24, 34, 8).translate(0, 16, 0));
	for (let k = 0; k < 6; k++) {
		const a = (k / 6) * Math.PI * 2;
		darkSteel.push(new THREE.CylinderGeometry(0.06, 0.06, 33.5, 5).translate(Math.cos(a) * coreR, 15.8, Math.sin(a) * coreR));
	}
	for (let y = 1.2; y <= 31.5; y += 2.4) {
		darkSteel.push(new THREE.TorusGeometry(coreR, 0.055, 5, 16).rotateX(Math.PI / 2).translate(0, y, 0));
	}
	for (let i = 0; i < 44; i++) {
		const y = 0.7 + i * 0.71;
		const a = i * 0.45;
		deckGeo.push(new THREE.BoxGeometry(1.35, 0.1, 0.48).translate(0.82, 0, 0).rotateY(a).translate(0, y, 0));
	}

	for (const [y, r] of [[11.2, 2.7], [29.0, 3.05], [32.2, 3.35]] as const) {
		deckGeo.push(new THREE.CylinderGeometry(r, r * 0.96, 0.34, 18).translate(0, y, 0));
		silver.push(new THREE.TorusGeometry(r - 0.05, 0.065, 5, 18).rotateX(Math.PI / 2).translate(0, y + 1.15, 0));
		silver.push(new THREE.TorusGeometry(r - 0.05, 0.04, 5, 18).rotateX(Math.PI / 2).translate(0, y + 0.62, 0));
		for (let k = 0; k < 12; k++) {
			const a = (k / 12) * Math.PI * 2;
			darkSteel.push(new THREE.CylinderGeometry(0.035, 0.035, 1.15, 4).translate(Math.cos(a) * (r - 0.06), y + 0.58, Math.sin(a) * (r - 0.06)));
		}
	}
	silver.push(new THREE.CylinderGeometry(0.05, 0.09, 3.8, 6).translate(0, 34.4, 0));

	mergeBucket(silver, nightLit(mat('#c4cdd4', { metalness: 0.45, roughness: 0.34 }), 'accent', 0.9), g);
	mergeBucket(darkSteel, nightLit(mat('#697178', { metalness: 0.4, roughness: 0.48 }), 'accent', 0.55), g);
	mergeBucket(deckGeo, nightLit(mat('#9da5ab', { metalness: 0.3, roughness: 0.55 }), 'glass', 0.75), g);
	return g;
}

/**
 * Schlossbergbahn (2008): terrain-hugging concave twin steel I-beam guideway on authentic short
 * (~3.5–5.5 m) splayed A-frame tubular steel piers, cantilevered concrete-and-glass stations,
 * and the horizontally-leveled Royal Blue & silver panoramic glass cabin.
 */
class Funicular {
	readonly group = new THREE.Group();
	private cabin = new THREE.Group();
	private chassisMesh: THREE.Object3D | null = null;
	private samples: THREE.Vector3[] = [];
	private pitches: number[] = [];

	constructor(pts: Vec2[], terrain: Terrain) {
		const p0 = pts[0], p1 = pts[pts.length - 1];
		const dx = p1[0] - p0[0], dz = p1[1] - p0[1];
		const hLen = Math.hypot(dx, dz) || 1;
		const yaw = Math.atan2(dx, dz);
		const rx = Math.cos(yaw), rz = -Math.sin(yaw);
		const fx = Math.sin(yaw), fz = Math.cos(yaw);

		// Build a smooth terrain-following vertical profile (28 samples) hugging ~3.6–5.2 m above the slope.
		const N = 28;
		const ys: number[] = [];
		for (let i = 0; i <= N; i++) {
			const t = i / N;
			const x = p0[0] + dx * t, z = p0[1] + dz * t;
			const clear = i === 0 || i === N ? 2.4 : 3.8;
			ys.push(terrain.heightAt(x, z) + clear);
		}
		// 6-pass smoothing keeping endpoints fixed and ensuring clearance >= 2.8 m everywhere.
		for (let pass = 0; pass < 6; pass++) {
			const next = ys.slice();
			for (let i = 1; i < N; i++) {
				const x = p0[0] + dx * (i / N), z = p0[1] + dz * (i / N);
				const minY = terrain.heightAt(x, z) + 2.8;
				next[i] = Math.max(minY, (ys[i - 1] + 2 * ys[i] + ys[i + 1]) / 4);
			}
			for (let i = 1; i < N; i++) ys[i] = next[i];
		}
		// Enforce smooth monotonic ascent from Talstation to Bergstation.
		for (let i = 1; i < N; i++) ys[i] = Math.max(ys[i], ys[i - 1] + 0.15);

		for (let i = 0; i <= N; i++) {
			const t = i / N;
			this.samples.push(new THREE.Vector3(p0[0] + dx * t, ys[i], p0[1] + dz * t));
		}
		for (let i = 0; i <= N; i++) {
			const a = this.samples[Math.max(0, i - 1)], b = this.samples[Math.min(N, i + 1)];
			const dh = Math.hypot(b.x - a.x, b.z - a.z) || 1;
			this.pitches.push(Math.atan2(b.y - a.y, dh));
		}

		const rails: THREE.BufferGeometry[] = [];
		const darkSteel: THREE.BufferGeometry[] = [];
		const pierSteel: THREE.BufferGeometry[] = [];
		const pierBase: THREE.BufferGeometry[] = [];
		const concrete: THREE.BufferGeometry[] = [];
		const glass: THREE.BufferGeometry[] = [];

		// Twin curved galvanized steel I-beam guideway rails + cross-ties following the smooth hillside spline.
		for (let i = 0; i < N; i++) {
			const a = this.samples[i], b = this.samples[i + 1];
			for (const side of [-0.95, 0.95]) {
				const off = new THREE.Vector3(rx * side, -0.26, rz * side);
				rails.push(beam(a.clone().add(off), b.clone().add(off), 0.28, 0.52));
			}
			const mid = a.clone().lerp(b, 0.5);
			for (const frac of [0.25, 0.75]) {
				const p = a.clone().lerp(b, frac);
				darkSteel.push(
					beam(
						new THREE.Vector3(p.x - rx * 1.15, p.y - 0.44, p.z - rz * 1.15),
						new THREE.Vector3(p.x + rx * 1.15, p.y - 0.44, p.z + rz * 1.15),
						0.22, 0.16
					)
				);
			}
			void mid;
		}
		mergeBucket(rails, mat('#a8b0b6', { metalness: 0.45, roughness: 0.38 }), this.group);
		mergeBucket(darkSteel, mat('#6f777e', { metalness: 0.4, roughness: 0.48 }), this.group);

		// Authentic short splayed A-frame tubular steel piers every ~15 m along the meadow slope.
		const pierStep = Math.max(1, Math.round(15 / (hLen / N)));
		for (let i = 2; i <= N - 2; i += pierStep) {
			const p = this.samples[i];
			const gY = terrain.heightAt(p.x, p.z) - 1.1;
			const h = p.y - 0.5 - gY;
			if (h <= 0.6) continue;
			const spread = Math.min(1.85, 0.55 + h * 0.22);
			for (const side of [-1, 1]) {
				const sx = rx * side * 0.95, sz = rz * side * 0.95;
				const topA = new THREE.Vector3(p.x + sx - fx * 0.42, p.y - 0.5, p.z + sz - fz * 0.42);
				const topB = new THREE.Vector3(p.x + sx + fx * 0.42, p.y - 0.5, p.z + sz + fz * 0.42);
				const botA = new THREE.Vector3(p.x + sx - fx * spread, gY, p.z + sz - fz * spread);
				const botB = new THREE.Vector3(p.x + sx + fx * spread, gY, p.z + sz + fz * spread);
				pierSteel.push(tube(topA, botA, 0.19, 7), tube(topB, botB, 0.19, 7));
				pierBase.push(
					new THREE.CylinderGeometry(0.4, 0.46, 0.85, 8).translate(botA.x, gY + 0.42, botA.z),
					new THREE.CylinderGeometry(0.4, 0.46, 0.85, 8).translate(botB.x, gY + 0.42, botB.z)
				);
			}
			const midY = (p.y - 0.5 + gY) / 2;
			pierSteel.push(
				beam(new THREE.Vector3(p.x - rx * 1.1, p.y - 0.6, p.z - rz * 1.1), new THREE.Vector3(p.x + rx * 1.1, p.y - 0.6, p.z + rz * 1.1), 0.22, 0.22),
				beam(new THREE.Vector3(p.x - fx * (spread * 0.52), midY, p.z - fz * (spread * 0.52)), new THREE.Vector3(p.x + fx * (spread * 0.52), midY, p.z + fz * (spread * 0.52)), 0.14, 0.14)
			);
		}
		mergeBucket(pierSteel, mat('#8f979e', { metalness: 0.38, roughness: 0.44 }), this.group);
		mergeBucket(pierBase, mat('#c5bfb4', { roughness: 0.9 }), this.group, false);

		// Modern cantilevered exposed-concrete & glass Talstation (t=0) and Bergstation (t=1).
		const stationRot = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
		const placeSt = (geo: THREE.BufferGeometry, origin: THREE.Vector3) => geo.applyQuaternion(stationRot).translate(origin.x, origin.y, origin.z);
		for (const p of [this.samples[0], this.samples[N]]) {
			const gY = terrain.heightAt(p.x, p.z);
			const hFloor = Math.max(2.2, p.y - gY);
			concrete.push(placeSt(new THREE.BoxGeometry(5.8, hFloor + 2.5, 6.4).translate(3.0, -hFloor / 2 - 1.25, 0), p));
			concrete.push(placeSt(new THREE.BoxGeometry(9.0, 0.55, 8.2).translate(1.4, 4.1, 0), p));
			glass.push(placeSt(new THREE.BoxGeometry(4.5, 3.8, 5.5).translate(3.2, 1.9, 0), p));
			pierSteel.push(
				placeSt(beam(new THREE.Vector3(0.4, -hFloor, -2.4), new THREE.Vector3(1.1, 0.1, -2.4), 0.24), p),
				placeSt(beam(new THREE.Vector3(0.4, -hFloor, 2.4), new THREE.Vector3(1.1, 0.1, 2.4), 0.24), p)
			);
		}
		mergeBucket(concrete, nightLit(mat('#ccc6ba', { roughness: 0.88 }), 'accent', 0.5), this.group);
		mergeBucket(glass, nightLit(mat('#9ab4c2', { roughness: 0.22, metalness: 0.25 }), 'glass', 0.9), this.group);

		// Horizontally-leveled Royal Blue & silver wedge panoramic glass cabin (like Photos 1 & 2).
		const chassisGroup = new THREE.Group();
		mergeBucket([new THREE.BoxGeometry(2.3, 0.58, 4.7).translate(0, 0.22, 0)], mat('#3b4147', { metalness: 0.4, roughness: 0.5 }), chassisGroup, false);
		this.chassisMesh = chassisGroup;
		this.cabin.add(chassisGroup);

		const silverWedge: THREE.BufferGeometry[] = [];
		const royalBlue: THREE.BufferGeometry[] = [];
		const cabGlass: THREE.BufferGeometry[] = [];
		const cabRoof: THREE.BufferGeometry[] = [];
		const meanPitch = this.pitches[Math.floor(N / 2)];
		const wedgeShape = new THREE.Shape([
			new THREE.Vector2(-2.2, 0.18),
			new THREE.Vector2(2.2, 0.18 + Math.tan(meanPitch) * 4.4),
			new THREE.Vector2(2.2, 1.48),
			new THREE.Vector2(-2.2, 1.48)
		]);
		silverWedge.push(new THREE.ExtrudeGeometry(wedgeShape, { depth: 2.35, bevelEnabled: false }).rotateY(Math.PI / 2).translate(-1.175, 0, 0));
		royalBlue.push(new THREE.BoxGeometry(2.55, 1.35, 4.4).translate(0, 2.08, 0));
		for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
			royalBlue.push(new THREE.BoxGeometry(0.24, 1.55, 0.24).translate(sx * 1.16, 3.38, sz * 2.05));
		}
		royalBlue.push(new THREE.BoxGeometry(2.5, 0.24, 4.35).translate(0, 4.08, 0));
		cabGlass.push(new THREE.BoxGeometry(2.44, 1.38, 4.24).translate(0, 3.38, 0));
		cabRoof.push(new THREE.BoxGeometry(2.48, 0.2, 4.28).translate(0, 4.28, 0));
		cabRoof.push(new THREE.BoxGeometry(1.1, 0.22, 1.5).translate(0, 4.45, 0));

		mergeBucket(silverWedge, mat('#b7bdc2', { metalness: 0.3, roughness: 0.45 }), this.cabin, false);
		mergeBucket(royalBlue, nightLit(mat('#1f4b99', { roughness: 0.35 }), 'accent', 0.6), this.cabin);
		mergeBucket(cabGlass, nightLit(mat('#1f2f3f', { metalness: 0.25, roughness: 0.16 }), 'window', 1.0), this.cabin, false);
		mergeBucket(cabRoof, mat('#e6eaed', { roughness: 0.5 }), this.cabin, false);

		this.cabin.rotation.set(0, yaw, 0);
		this.group.add(this.cabin);
		this.group.userData.terrain = 'none';
	}

	/** One round trip per 90 s: ride smoothly along the terrain-hugging spline, pause at each end. */
	update(t: number) {
		const T = 90, ride = 35;
		const k = t % T;
		const s = k < ride ? k / ride : k < T / 2 ? 1 : k < T / 2 + ride ? 1 - (k - T / 2) / ride : 0;
		const e = s * s * (3 - 2 * s);
		const n = this.samples.length - 1;
		const f = e * n;
		const i = Math.min(n - 1, Math.floor(f));
		const frac = f - i;
		this.cabin.position.lerpVectors(this.samples[i], this.samples[i + 1], frac);
		if (this.chassisMesh) {
			const pitch = this.pitches[i] + (this.pitches[i + 1] - this.pitches[i]) * frac;
			this.chassisMesh.rotation.x = -pitch;
		}
	}
}

/**
 * Kanonenplatz: Vauban-era sandstone bastion terrace carved into the Schlossberg slope overlooking
 * the Altstadt and Münster, with battered retaining walls, parapet railing, benches and telescopes.
 */
function createKanonenplatz(at: Vec2, terrain: Terrain) {
	const g = new THREE.Group();
	const y = terrain.heightAt(at[0], at[1]);
	const yaw = Math.atan2(232 - at[0], -72 - at[1]);

	const stone: THREE.BufferGeometry[] = [];
	const gravel: THREE.BufferGeometry[] = [];
	const iron: THREE.BufferGeometry[] = [];
	const wood: THREE.BufferGeometry[] = [];

	const R = 13.5;
	stone.push(new THREE.CylinderGeometry(R, R + 2.4, 9.5, 20).translate(0, -4.45, 0));
	gravel.push(new THREE.CylinderGeometry(R - 0.5, R - 0.5, 0.25, 20).translate(0, 0.32, 0));
	const segs = 16;
	for (let i = 0; i < segs; i++) {
		const a0 = -Math.PI * 0.62 + (i / segs) * Math.PI * 1.24;
		const a1 = -Math.PI * 0.62 + ((i + 1) / segs) * Math.PI * 1.24;
		const p0 = new THREE.Vector3(Math.sin(a0) * (R - 0.45), 0.75, Math.cos(a0) * (R - 0.45));
		const p1 = new THREE.Vector3(Math.sin(a1) * (R - 0.45), 0.75, Math.cos(a1) * (R - 0.45));
		stone.push(beam(p0, p1, 0.65, 0.7));
		iron.push(beam(p0.clone().setY(1.38), p1.clone().setY(1.38), 0.08, 0.08));
		iron.push(new THREE.CylinderGeometry(0.04, 0.04, 0.65, 4).translate(p0.x, 1.05, p0.z));
	}
	for (const a of [-0.28, 0.28]) {
		const tx = Math.sin(a) * (R - 1.7), tz = Math.cos(a) * (R - 1.7);
		iron.push(new THREE.CylinderGeometry(0.08, 0.12, 1.35, 6).translate(tx, 1.0, tz));
		iron.push(new THREE.CylinderGeometry(0.11, 0.09, 0.85, 8).rotateX(Math.PI / 2).rotateY(a).translate(tx, 1.72, tz));
	}
	for (const a of [-0.75, -0.45, 0.45, 0.75]) {
		const bx = Math.sin(a) * (R - 4.2), bz = Math.cos(a) * (R - 4.2);
		wood.push(new THREE.BoxGeometry(2.2, 0.45, 0.65).rotateY(a).translate(bx, 0.65, bz));
	}
	stone.push(new THREE.BoxGeometry(2.4, 2.2, 1.4).translate(0, 1.4, -R + 3.2));

	mergeBucket(stone, nightLit(mat('#b59f88', { roughness: 0.9 }), 'facade', 0.7), g);
	mergeBucket(gravel, nightLit(mat('#dfd7c8', { roughness: 0.96 }), 'accent', 0.35), g, false);
	mergeBucket(iron, mat('#3d4248', { metalness: 0.45, roughness: 0.45 }), g, false);
	mergeBucket(wood, mat('#9e7450', { roughness: 0.85 }), g, false);

	g.position.set(at[0], y, at[1]);
	g.rotation.y = yaw;
	g.userData.terrain = 'none';
	return g;
}

/**
 * Bismarckturm (Oskar Geiges, 1900): 12.6 m square red-sandstone ceremonial flame pillar (Feuersäule)
 * perched on the rocky St.-Peter-Felsen crag on the Schlossberg — stepped rock plinth, battered
 * Rotsandstein shaft with corner pilasters, overhanging cornice, and bronze fire-bowl brazier.
 */
function createBismarckturm(at: Vec2, terrain: Terrain) {
	const g = new THREE.Group();
	const y = terrain.heightAt(at[0], at[1]);
	const redStone: THREE.BufferGeometry[] = [];
	const darkStone: THREE.BufferGeometry[] = [];
	const bronze: THREE.BufferGeometry[] = [];

	// Craggy rock & stepped sandstone plinth extending deep into the hillside.
	darkStone.push(boxGeo(8.2, 6.2, 8.2, 0, -5.0, 0));
	redStone.push(boxGeo(6.4, 1.4, 6.4, 0, 1.2, 0));
	redStone.push(boxGeo(5.4, 1.2, 5.4, 0, 2.6, 0));
	// Battered main square sandstone shaft (3.8 m → 3.2 m) + 4 engaged corner pilasters.
	redStone.push(new THREE.CylinderGeometry(2.25, 2.75, 7.6, 4).rotateY(Math.PI / 4).translate(0, 7.6, 0));
	for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
		redStone.push(boxGeo(0.95, 7.6, 0.95, sx * 1.65, 3.8, sz * 1.65));
	}
	// Recessed dark arched doorway facing the path.
	darkStone.push(boxGeo(1.3, 2.6, 0.3, 0, 3.8, 1.9));
	// Bold overhanging bracketed sandstone entablature + stepped cap.
	redStone.push(boxGeo(4.4, 0.9, 4.4, 0, 11.4, 0));
	redStone.push(boxGeo(3.5, 0.7, 3.5, 0, 12.3, 0));
	// Summit iron/bronze fire-brazier bowl (Feuerschale).
	bronze.push(new THREE.CylinderGeometry(1.35, 0.85, 0.75, 10).translate(0, 13.35, 0));

	mergeBucket(redStone, nightLit(mat('#a8634f', { roughness: 0.9 }), 'facade', 1.05), g);
	mergeBucket(darkStone, mat('#6f6760', { roughness: 0.92 }), g);
	mergeBucket(bronze, nightLit(mat('#444b48', { metalness: 0.4, roughness: 0.5 }), 'arcade', 1.2), g, false);

	g.position.set(at[0], y, at[1]);
	g.userData.terrain = 'none';
	return g;
}

/**
 * Greiffenegg-Schlössle (1805) & Kastaniengarten terrace: neoclassical Empire-style ochre/cream
 * hilltop residence built atop Vauban fortress walls overlooking Schwabentor and the Altstadt,
 * with a pedimented facade, steep hipped terracotta roof, and stone beer-garden terrace.
 */
function createGreiffenegg(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	const ax = principalAxis(ring);
	const y = terrain.heightAt(ax.c[0], ax.c[1]);
	// Orient front facade (+Z) facing west-northwest toward Schwabentor & Münster.
	const yaw = Math.atan2(232 - ax.c[0], -72 - ax.c[1]);

	const stone: THREE.BufferGeometry[] = [];
	const cream: THREE.BufferGeometry[] = [];
	const trim: THREE.BufferGeometry[] = [];
	const roof: THREE.BufferGeometry[] = [];
	const dark: THREE.BufferGeometry[] = [];

	const W = 23, D = 14.5;
	// Deep Vauban sandstone retaining bastion + spacious Kastaniengarten beer-garden terrace.
	stone.push(boxGeo(W + 12, 8.5, D + 10, 0, -7.5, 2.0));
	stone.push(boxGeo(W + 12.6, 1.0, 0.65, 0, 1.0, D / 2 + 6.7));
	// 2-story Empire-style warm cream/ochre neoclassical villa body.
	cream.push(boxGeo(W, 8.4, D, 0, 1.0, 0));
	// Slightly projecting central 3-bay portico risalit + classical triangular pediment.
	cream.push(boxGeo(8.2, 8.6, 1.2, 0, 1.0, D / 2 + 0.4));
	const ped = new THREE.Shape([new THREE.Vector2(-4.4, 0), new THREE.Vector2(4.4, 0), new THREE.Vector2(0, 2.3)]);
	cream.push(new THREE.ExtrudeGeometry(ped, { depth: 1.5, bevelEnabled: false }).translate(0, 9.6, D / 2 - 0.2));
	// Classical stringcourse, roof cornice, and pilasters.
	trim.push(boxGeo(W + 0.7, 0.45, D + 0.7, 0, 5.1, 0));
	trim.push(boxGeo(W + 0.9, 0.55, D + 0.9, 0, 9.2, 0));
	// Symmetrical Empire windows & ground-floor arched openings on front/rear/sides.
	for (let x = -9; x <= 9; x += 3.0) {
		for (const fz of [D / 2 + 0.08, -D / 2 - 0.08]) {
			const pz = Math.abs(x) <= 3.2 && fz > 0 ? fz + 0.95 : fz;
			dark.push(boxGeo(1.25, 2.1, 0.25, x, 1.9, pz));
			dark.push(boxGeo(1.25, 2.1, 0.25, x, 6.1, pz));
		}
	}
	for (let z = -4.5; z <= 4.5; z += 3.0) {
		for (const fx of [-W / 2 - 0.08, W / 2 + 0.08]) {
			dark.push(boxGeo(0.25, 2.1, 1.25, fx, 1.9, z));
			dark.push(boxGeo(0.25, 2.1, 1.25, fx, 6.1, z));
		}
	}
	// Steep terracotta hipped roof + twin stone chimneys.
	const hip = new THREE.CylinderGeometry(0.55, 1.0, 4.8, 4).rotateY(Math.PI / 4);
	hip.scale((W + 1.4) / Math.SQRT2, 1, (D + 1.4) / Math.SQRT2);
	hip.translate(0, 9.75 + 2.4, 0);
	roof.push(hip);
	for (const cx of [-5.5, 5.5]) stone.push(boxGeo(1.0, 2.4, 1.0, cx, 13.0, 0));

	mergeBucket(stone, nightLit(mat('#b59f88', { roughness: 0.9 }), 'facade', 0.65), g);
	mergeBucket(cream, nightLit(mat('#e6d1a8', { roughness: 0.84 }), 'facade', 0.9), g);
	mergeBucket(trim, nightLit(mat('#ede4d2', { roughness: 0.82 }), 'facade', 0.9), g, false);
	mergeBucket(roof, mat('#a85038', { roughness: 0.78 }), g);
	mergeBucket(dark, nightLit(mat('#34373c', { roughness: 0.6 }), 'window', 0.95), g, false);

	g.position.set(ax.c[0], y, ax.c[1]);
	g.rotation.y = yaw;
	g.userData.terrain = 'none';
	return g;
}

/**
 * Dattler Schlossbergrestaurant (way/281013861): terraced panoramic hillside restaurant right next
 * to the Bergstation Schlossbergbahn — stone retaining podium, wide glazed west-facing dining wing,
 * cantilevered sun terrace, and pitched regional roofs.
 */
function createDattler(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	const ax = principalAxis(ring);
	const y = terrain.heightAt(ax.c[0], ax.c[1]);
	const angle = Math.atan2(-ax.major[1], ax.major[0]);

	const stone: THREE.BufferGeometry[] = [];
	const cream: THREE.BufferGeometry[] = [];
	const wood: THREE.BufferGeometry[] = [];
	const glass: THREE.BufferGeometry[] = [];
	const roof: THREE.BufferGeometry[] = [];

	const L = 40, W = 20;
	// Deep hillside stone retaining substructure + cantilevered panoramic terrace deck.
	stone.push(boxGeo(L + 4, 12.0, W + 4, 0, -10.5, 0));
	wood.push(boxGeo(L - 4, 0.5, 8.5, 0, 1.5, -W / 2 - 4.0));
	glass.push(boxGeo(L - 4.4, 1.1, 0.16, 0, 2.0, -W / 2 - 8.1));
	// Main 2-story dining hall & panoramic conservatory wing.
	cream.push(boxGeo(L - 4, 7.6, W - 4, 0, 1.5, 1.0));
	glass.push(boxGeo(L - 10, 5.2, 5.0, -2, 2.0, -W / 2 + 1.0));
	// Warm pitched terracotta/slate roofs over the main and side wings.
	const mainRoof = new THREE.CylinderGeometry(0.5, 1.0, 4.2, 4).rotateY(Math.PI / 4);
	mainRoof.scale((L - 2) / Math.SQRT2, 1, (W - 2) / Math.SQRT2);
	mainRoof.translate(0, 9.1 + 2.1, 1.0);
	roof.push(mainRoof);
	roof.push(boxGeo(L - 8, 0.45, 7.2, -2, 7.2, -W / 2 + 0.5));

	mergeBucket(stone, nightLit(mat('#b8b0a3', { roughness: 0.9 }), 'facade', 0.5), g);
	mergeBucket(cream, nightLit(mat('#e8e0d0', { roughness: 0.85 }), 'facade', 0.75), g);
	mergeBucket(wood, nightLit(mat('#a8835e', { roughness: 0.86 }), 'accent', 0.55), g, false);
	mergeBucket(glass, nightLit(mat('#7c9db0', { metalness: 0.3, roughness: 0.18 }), 'window', 1.0), g, false);
	mergeBucket(roof, mat('#9e523d', { roughness: 0.8 }), g);

	g.position.set(ax.c[0], y, ax.c[1]);
	g.rotation.y = angle;
	g.userData.terrain = 'none';
	return g;
}

/**
 * Schlossberg Vineyards (relation/3296189 + sunny south-west Schlossberg terrace above Schwabentor):
 * contour-aligned dry-stone retaining terrace walls, wooden trellis posts, and dense deep-green
 * grapevine rows draped across the sunny south slopes of the Schlossberg.
 */
function createVineyards(u: Universe, terrain: Terrain) {
	const g = new THREE.Group();
	// Cover both the official OSM vineyard polygon and the sunny southern half of the lower Schlossberg park slope.
	const targets = u.green.filter((p) => p.kind === 'vineyard' || p.id === 'way/1208779314');
	if (!targets.length) return g;

	const vines: THREE.BufferGeometry[] = [];
	const posts: THREE.BufferGeometry[] = [];
	const walls: THREE.BufferGeometry[] = [];
	const rowStep = 4.2, segStep = 6.0;

	const bldgBoxes = u.buildings.map((b) => {
		let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
		for (const [bx, bz] of b.ring) { x0 = Math.min(x0, bx); x1 = Math.max(x1, bx); z0 = Math.min(z0, bz); z1 = Math.max(z1, bz); }
		return { ring: b.ring, x0: x0 - 2.5, x1: x1 + 2.5, z0: z0 - 2.5, z1: z1 + 2.5 };
	});
	const inBuilding = (x: number, z: number) => {
		for (const b of bldgBoxes) {
			if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && pointInPoly(x, z, b.ring)) return true;
		}
		return false;
	};

	const seen = new Set<string>();
	for (const poly of targets) {
		const isPark = poly.id === 'way/1208779314';
		let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
		for (const [x, z] of poly.ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
		// On the lower park slope, confine vineyards to the sunny south-facing hillside (z >= 120) clear of Kanonenplatz.
		if (isPark) z0 = Math.max(z0, 122);

		for (let z = Math.ceil(z0 / rowStep) * rowStep; z < z1; z += rowStep) {
			const rowIdx = Math.round(z / rowStep);
			const isWall = rowIdx % 5 === 0;
			for (let x = Math.ceil(x0 / segStep) * segStep; x < x1; x += segStep) {
				const key = `${Math.round(x)},${Math.round(z)}`;
				if (seen.has(key)) continue;
				const mx = x + segStep / 2;
				if (!pointInPoly(x, z, poly.ring) || !pointInPoly(x + segStep, z, poly.ring)) continue;
				if (inBuilding(mx, z) || inBuilding(x, z) || inBuilding(x + segStep, z)) continue;
				// Keep walking trails, steps, and Greiffenegg/Kastaniengarten terrace cleanly clear.
				if (Math.hypot(mx - 421, z - 243) < 22) continue;
				let onPath = false;
				u.roadGrid.forEachNear(mx, z, 8, (d) => { if (d < 3.4) onPath = true; });
				if (onPath) continue;
				seen.add(key);

				const yA = terrain.heightAt(x, z), yB = terrain.heightAt(x + segStep, z);
				if (isWall) {
					walls.push(beam(new THREE.Vector3(x, yA + 0.45, z), new THREE.Vector3(x + segStep, yB + 0.45, z), 0.7, 1.55));
				} else {
					vines.push(beam(new THREE.Vector3(x, yA + 0.95, z), new THREE.Vector3(x + segStep, yB + 0.95, z), 1.05, 1.45));
					if (Math.round(x / segStep) % 2 === 0) {
						posts.push(new THREE.CylinderGeometry(0.08, 0.1, 1.75, 4).translate(x, yA + 0.85, z));
					}
				}
			}
		}
	}
	mergeBucket(vines, mat('#4e7835', { roughness: 0.92 }), g);
	mergeBucket(posts, mat('#785a3d', { roughness: 0.9 }), g, false);
	mergeBucket(walls, mat('#c8bba3', { roughness: 0.94 }), g, false);
	g.userData.terrain = 'none';
	return g;
}

/**
 * Schwabentorsteg: Freiburg's iconic covered timber pedestrian bridge right behind Schwabentor
 * spanning Schlossbergring — weathered verdigris-green standing-seam copper gable roof, heavy
 * exposed brown timber cross-beams & vertical posts, wire-mesh railings, white concrete Altstadt
 * stair tower, and ivy-clad sandstone retaining abutment into the Schlossberg slope.
 */
function createSchwabentorsteg(terrain: Terrain) {
	const g = new THREE.Group();
	const a: Vec2 = [341, 203.5];
	const b: Vec2 = [379, 211];
	const dx = b[0] - a[0], dz = b[1] - a[1];
	const len = Math.hypot(dx, dz);
	const yaw = Math.atan2(-dz, dx); // local +X runs west (Altstadt) → east (Schlossberg)
	const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
	const gWest = terrain.heightAt(a[0], a[1]);
	const gEast = terrain.heightAt(b[0], b[1]);
	const deckY = Math.max(gEast + 0.55, terrain.heightAt(mx, mz) + 5.7);

	const timber: THREE.BufferGeometry[] = [];
	const darkTimber: THREE.BufferGeometry[] = [];
	const copperRoof: THREE.BufferGeometry[] = [];
	const deckWood: THREE.BufferGeometry[] = [];
	const meshRail: THREE.BufferGeometry[] = [];
	const concrete: THREE.BufferGeometry[] = [];
	const stoneWall: THREE.BufferGeometry[] = [];
	const ivy: THREE.BufferGeometry[] = [];

	const W = 3.8;
	const postH = 2.85;
	const roofOver = 0.65;
	const roofHalfW = W / 2 + roofOver;
	const roofRise = 1.45;

	// Heavy longitudinal laminated timber girders + weathered deck + edge metal flashing.
	for (const sz of [-W / 2 + 0.35, W / 2 - 0.35]) {
		timber.push(boxGeo(len + 1.2, 0.72, 0.38, 0, -0.78, sz));
	}
	deckWood.push(boxGeo(len + 0.8, 0.22, W, 0, -0.1, 0));
	// Projecting transverse timber cross-joists underneath & vertical timber roof posts every 2.7 m.
	const bays = Math.round(len / 2.7);
	for (let i = 0; i <= bays; i++) {
		const x = -len / 2 + (i / bays) * len;
		timber.push(boxGeo(0.32, 0.38, W + 1.1, x, -0.58, 0)); // stepped cross-beam projecting past deck
		for (const side of [-1, 1]) {
			const sz = side * (W / 2 - 0.14);
			timber.push(boxGeo(0.22, postH + 0.35, 0.22, x, -0.25, sz));
		}
		// Exposed dark-timber horizontal tie-beam & roof rafter truss under the pitched roof.
		darkTimber.push(boxGeo(0.18, 0.22, W + 0.3, x, postH - 0.18, 0));
	}
	// Longitudinal timber eaves purlins, handrails (top, mid, kickboard), and wire-mesh guardrails.
	for (const side of [-1, 1]) {
		const sz = side * (W / 2 - 0.14);
		timber.push(boxGeo(len + 1.6, 0.24, 0.24, 0, postH - 0.08, sz)); // eave beam
		timber.push(boxGeo(len, 0.14, 0.16, 0, 1.18, sz)); // top wooden handrail
		timber.push(boxGeo(len, 0.1, 0.12, 0, 0.65, sz)); // mid rail
		timber.push(boxGeo(len, 0.16, 0.12, 0, 0.12, sz)); // bottom timber kick rail
		meshRail.push(boxGeo(len, 1.0, 0.05, 0, 0.22, sz)); // dark wire-mesh balustrade infill
	}

	// Signature weathered verdigris-green standing-seam copper/zinc pitched gable roof (Photos 2 & 3).
	const slopeLen = Math.hypot(roofHalfW, roofRise);
	const slopeAng = Math.atan2(roofRise, roofHalfW);
	for (const side of [-1, 1]) {
		const panel = new THREE.BoxGeometry(len + 2.2, 0.14, slopeLen + 0.18);
		panel.rotateX(side * slopeAng);
		panel.translate(0, postH + roofRise / 2 + 0.04, side * (roofHalfW / 2));
		copperRoof.push(panel);
		// Dark-timber ceiling soffit visible under the roof overhang.
		const soff = new THREE.BoxGeometry(len + 1.8, 0.08, slopeLen - 0.1);
		soff.rotateX(side * slopeAng);
		soff.translate(0, postH + roofRise / 2 - 0.08, side * (roofHalfW / 2));
		darkTimber.push(soff);
		// Standing-seam metal roof ribs every 1.4 m.
		for (let x = -len / 2 - 0.6; x <= len / 2 + 0.6; x += 1.4) {
			const seam = new THREE.BoxGeometry(0.06, 0.09, slopeLen + 0.1);
			seam.rotateX(side * slopeAng);
			seam.translate(x, postH + roofRise / 2 + 0.13, side * (roofHalfW / 2));
			copperRoof.push(seam);
		}
	}
	// Ridge cap along the apex.
	copperRoof.push(boxGeo(len + 2.3, 0.16, 0.24, 0, postH + roofRise + 0.06, 0));

	// West (Altstadt) white/cream concrete stair pavilion tower descending beside the Schwabentor row houses.
	const dropW = Math.max(4.5, deckY - gWest + 1.4);
	concrete.push(boxGeo(4.6, dropW + postH + 0.4, W + 1.6, -len / 2 - 2.1, -dropW, 0));
	// Stair opening & dark steel staircase rails on the Altstadt approach.
	meshRail.push(boxGeo(0.25, dropW - 0.5, W + 0.4, -len / 2 - 4.45, -dropW + 0.5, 0));
	const capW = new THREE.CylinderGeometry(0.4, 1.0, 1.3, 4).rotateY(Math.PI / 4);
	capW.scale((4.8) / Math.SQRT2, 1, (W + 2.0) / Math.SQRT2);
	capW.translate(-len / 2 - 2.1, postH + 1.05, 0);
	copperRoof.push(capW);

	// East (Schlossberg) ivy-clad sandstone retaining wall & abutment anchoring the bridge into the hillside.
	stoneWall.push(boxGeo(4.2, 8.5, 13.5, len / 2 + 1.8, -8.3, 0));
	ivy.push(boxGeo(0.55, 6.4, 12.2, len / 2 - 0.35, -6.5, 0));
	ivy.push(boxGeo(1.2, 1.1, 13.0, len / 2 + 0.2, -0.3, 0));

	mergeBucket(timber, nightLit(mat('#7c5234', { roughness: 0.86 }), 'accent', 0.75), g);
	mergeBucket(darkTimber, nightLit(mat('#443326', { roughness: 0.9 }), 'arcade', 0.5), g, false);
	mergeBucket(deckWood, nightLit(mat('#8f7f6b', { roughness: 0.9 }), 'accent', 0.55), g, false);
	mergeBucket(copperRoof, mat('#597d70', { metalness: 0.32, roughness: 0.44 }), g);
	mergeBucket(meshRail, mat('#353a3f', { metalness: 0.35, roughness: 0.55 }), g, false);
	mergeBucket(concrete, mat('#e4ddd0', { roughness: 0.86 }), g);
	mergeBucket(stoneWall, mat('#b5ab9a', { roughness: 0.92 }), g);
	mergeBucket(ivy, mat('#436e38', { roughness: 0.92 }), g, false);

	g.position.set(mx, deckY, mz);
	g.rotation.y = yaw;
	g.userData.terrain = 'none';
	return g;
}

/**
 * Concrete & steel pedestrian bridges linking the Altstadt & Stadtgarten across Schlossbergring:
 * Schlossbergsteg (Emil Wachter concrete relief bridge, 1979) and Karlssteg (Karlsplatz → Stadtgarten).
 */
function createSchlossbergBridges(terrain: Terrain) {
	const g = new THREE.Group();
	g.add(createSchwabentorsteg(terrain));
	const concrete: THREE.BufferGeometry[] = [];
	const deck: THREE.BufferGeometry[] = [];
	const parapetGlass: THREE.BufferGeometry[] = [];
	const steel: THREE.BufferGeometry[] = [];

	const bridges: { pts: Vec2[]; w: number; deckY: number; relief: boolean; rampStart: boolean; rampEnd: boolean }[] = [
		// Schlossbergsteg (1979 Emil Wachter concrete bridge): clears Schlossbergring (gY≈12.6) at +6.4 m into hillside.
		{ pts: [[428, 80], [456, 101]], w: 5.2, deckY: terrain.heightAt(428, 80) + 6.4, relief: true, rampStart: true, rampEnd: false },
		// Karlssteg: long elevated footbridge over Schlossbergring linking Karlsplatz (-4.7) to Stadtgarten (-7.5).
		{ pts: [[401, -239], [457, -269], [521, -303]], w: 4.6, deckY: terrain.heightAt(457, -269) + 6.0, relief: false, rampStart: true, rampEnd: true }
	];

	for (const br of bridges) {
		const deckY = br.deckY;

		for (let i = 0; i < br.pts.length - 1; i++) {
			const [ax, az] = br.pts[i], [bx, bz] = br.pts[i + 1];
			const dx = bx - ax, dz = bz - az;
			const len = Math.hypot(dx, dz) || 1;
			const nx = -dz / len, nz = dx / len;
			const a = new THREE.Vector3(ax, deckY, az);
			const b = new THREE.Vector3(bx, deckY, bz);

			// Structural box-girder underside + pedestrian walkway slab.
			concrete.push(beam(a.clone().setY(deckY - 0.55), b.clone().setY(deckY - 0.55), br.w, 0.85));
			deck.push(beam(a.clone().setY(deckY + 0.05), b.clone().setY(deckY + 0.05), br.w - 0.6, 0.16));

			// Solid anti-alias-friendly parapets (no sub-pixel wireframe bars that shimmer when zoomed out).
			for (const side of [-1, 1]) {
				const ox = nx * side * (br.w / 2 - 0.18), oz = nz * side * (br.w / 2 - 0.18);
				const pa = new THREE.Vector3(ax + ox, deckY + 0.65, az + oz);
				const pb = new THREE.Vector3(bx + ox, deckY + 0.65, bz + oz);
				if (br.relief) {
					concrete.push(beam(pa, pb, 0.34, 1.25));
					for (let s = 3; s < len - 2; s += 3.5) {
						const rx = ax + (dx / len) * s + nx * side * (br.w / 2 + 0.02);
						const rz = az + (dz / len) * s + nz * side * (br.w / 2 + 0.02);
						concrete.push(new THREE.BoxGeometry(0.45, 1.15, 0.45).translate(rx, deckY + 0.65, rz));
					}
				} else {
					// Solid translucent-look steel/glass parapet panel + substantial top handrail (zero shimmer).
					parapetGlass.push(beam(pa.clone().setY(deckY + 0.58), pb.clone().setY(deckY + 0.58), 0.24, 0.96));
					steel.push(beam(pa.clone().setY(deckY + 1.12), pb.clone().setY(deckY + 1.12), 0.3, 0.18));
				}
			}
		}

		// Cleanly spaced single support piers at every bridge vertex (start, midpoint, end — never bunched).
		for (let i = 0; i < br.pts.length; i++) {
			const [px, pz] = br.pts[i];
			const gY = terrain.heightAt(px, pz) - 1.5;
			const ph = deckY - 0.8 - gY;
			if (ph > 2.2) {
				concrete.push(new THREE.CylinderGeometry(0.55, 0.72, ph, 8).translate(px, gY + ph / 2, pz));
			}
		}

		// Sloped approach ramps/stairs connecting elevated bridge ends smoothly down to ground level.
		const addRamp = (endPt: Vec2, awayPt: Vec2) => {
			const dx = endPt[0] - awayPt[0], dz = endPt[1] - awayPt[1];
			const l = Math.hypot(dx, dz) || 1;
			const ux = dx / l, uz = dz / l;
			const rampLen = 14;
			const botX = endPt[0] + ux * rampLen, botZ = endPt[1] + uz * rampLen;
			const botY = terrain.heightAt(botX, botZ) - 0.1;
			if (deckY - botY < 1.2) return;
			const topV = new THREE.Vector3(endPt[0], deckY - 0.25, endPt[1]);
			const botV = new THREE.Vector3(botX, botY, botZ);
			concrete.push(beam(topV, botV, br.w - 0.4, 0.65));
			deck.push(beam(topV.clone().setY(deckY + 0.06), botV.clone().setY(botY + 0.3), br.w - 0.9, 0.14));
			const nx = -uz, nz = ux;
			for (const side of [-1, 1]) {
				const ox = nx * side * (br.w / 2 - 0.32), oz = nz * side * (br.w / 2 - 0.32);
				parapetGlass.push(
					beam(
						new THREE.Vector3(endPt[0] + ox, deckY + 0.56, endPt[1] + oz),
						new THREE.Vector3(botX + ox, botY + 0.78, botZ + oz),
						0.24, 0.92
					)
				);
				steel.push(
					beam(
						new THREE.Vector3(endPt[0] + ox, deckY + 1.08, endPt[1] + oz),
						new THREE.Vector3(botX + ox, botY + 1.3, botZ + oz),
						0.28, 0.16
					)
				);
			}
		};
		if (br.rampStart) addRamp(br.pts[0], br.pts[1]);
		if (br.rampEnd) addRamp(br.pts[br.pts.length - 1], br.pts[br.pts.length - 2]);
	}

	mergeBucket(concrete, mat('#cdc6b9', { roughness: 0.9 }), g);
	mergeBucket(deck, nightLit(mat('#e1d9ca', { roughness: 0.88 }), 'accent', 0.45), g, false);
	mergeBucket(parapetGlass, nightLit(mat('#8ca4b3', { metalness: 0.28, roughness: 0.32 }), 'glass', 0.5), g, false);
	mergeBucket(steel, mat('#505860', { metalness: 0.38, roughness: 0.45 }), g, false);
	g.userData.terrain = 'none';
	return g;
}

export class Schlossberg {
	readonly group = new THREE.Group();
	private funicular: Funicular | null = null;

	constructor(u: Universe, terrain: Terrain) {
		const tower = u.places.find((p) => p.name === 'Schlossbergturm');
		if (tower) {
			const t = createTower();
			t.position.set(tower.x, terrain.heightAt(tower.x, tower.z) - 0.5, tower.z);
			this.group.add(t);
		}
		if (u.funicular.length >= 2) {
			this.funicular = new Funicular(u.funicular, terrain);
			this.group.add(this.funicular.group);
		}
		const kanonen = u.places.find((p) => p.name === 'Kanonenplatz');
		if (kanonen) {
			this.group.add(createKanonenplatz([kanonen.x, kanonen.z], terrain));
		}
		const byId = (id: string) => u.buildings.find((b) => b.id === id);
		const bismarck = byId('way/429699075');
		if (bismarck) this.group.add(createBismarckturm(bismarck.centroid, terrain));
		const greiffen = byId('way/118656365');
		if (greiffen) this.group.add(createGreiffenegg(greiffen.ring, terrain));
		const dattler = byId('way/281013861');
		if (dattler) this.group.add(createDattler(dattler.ring, terrain));

		this.group.add(createVineyards(u, terrain));
		this.group.add(createSchlossbergBridges(terrain));
		this.group.userData.terrain = 'none';
	}

	update(t: number) {
		this.funicular?.update(t);
	}
}
