import * as THREE from 'three';
import type { Vec2 } from '#lib/engine/types.ts';
import { centroid } from '#lib/engine/geo.ts';
import { delayFor, easeInOut, localT, TRANSITION_SECONDS } from './transition';

type RGB = [number, number, number];

/** Splits flat triangles so they follow the terrain exactly (set by the World before building layers). */
let drapeFn: ((tris: number[]) => number[]) | null = null;
export function setGroundDrape(fn: ((tris: number[]) => number[]) | null) {
	drapeFn = fn;
}

/** Flat filled polygons (parks, lots, plazas) whose colour animates per polygon. */
export class FlatPolys {
	readonly mesh: THREE.Mesh;
	private geo = new THREE.BufferGeometry();
	private col: Float32Array;
	private vPoly: Uint32Array;
	private polyY: Float32Array;
	private delays: Float32Array;
	private from: Float32Array;
	private to: Float32Array;
	private visFrom: Uint8Array;
	private visTo: Uint8Array;
	private elapsed = Infinity;
	private dirty = false;

	constructor(polys: { ring: Vec2[]; holes?: Vec2[][]; id: string; y?: number }[], y: number, radius: number, material?: THREE.Material) {
		const P: number[] = [], V: number[] = [];
		this.polyY = new Float32Array(polys.length);
		polys.forEach((p, i) => {
			const py = p.y ?? y;
			this.polyY[i] = py;
			const contour = p.ring.map(([x, z]) => new THREE.Vector2(x, z));
			const holes = (p.holes ?? []).map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
			const all = [...p.ring, ...(p.holes ?? []).flat()];
			let flat: number[] = [];
			for (const tri of THREE.ShapeUtils.triangulateShape(contour, holes)) for (const k of tri) flat.push(all[k][0], all[k][1]);
			if (drapeFn) flat = drapeFn(flat);
			for (let t = 0; t < flat.length; t += 6) {
				const a: Vec2 = [flat[t], flat[t + 1]], b: Vec2 = [flat[t + 2], flat[t + 3]], c: Vec2 = [flat[t + 4], flat[t + 5]];
				const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0;
				for (const q of up ? [a, b, c] : [a, c, b]) { P.push(q[0], py, q[1]); V.push(i); }
			}
		});
		this.col = new Float32Array(P.length);
		this.vPoly = new Uint32Array(V);
		this.delays = new Float32Array(polys.map((p) => delayFor(centroid(p.ring), radius, p.id)));
		this.from = new Float32Array(polys.length * 3);
		this.to = new Float32Array(polys.length * 3);
		this.visFrom = new Uint8Array(polys.length);
		this.visTo = new Uint8Array(polys.length);
		this.geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
		this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
		this.geo.computeVertexNormals();
		this.mesh = new THREE.Mesh(this.geo, material ?? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
		this.mesh.receiveShadow = true;
	}

	/** colours: one RGB per polygon (or null to hide it deep below ground). */
	transition(from: (RGB | null)[], to: (RGB | null)[], instant = false) {
		const write = (dst: Float32Array, vis: Uint8Array, src: (RGB | null)[]) =>
			src.forEach((c, i) => {
				vis[i] = c ? 1 : 0;
				dst.set(c ?? [0, 0, 0], i * 3);
			});
		write(this.from, this.visFrom, from);
		write(this.to, this.visTo, to);
		this.elapsed = instant ? TRANSITION_SECONDS + 1 : 0;
		this.dirty = true;
	}

	update(dt: number) {
		if (!this.dirty) return;
		this.elapsed += dt;
		const done = this.elapsed >= TRANSITION_SECONDS + 0.05;
		const e = done ? TRANSITION_SECONDS + 1 : this.elapsed;
		const pos = this.geo.getAttribute('position') as THREE.BufferAttribute;
		const n = this.delays.length;
		const cur = new Float32Array(n * 4);
		for (let i = 0; i < n; i++) {
			const t = easeInOut(localT(e, this.delays[i]));
			const v0 = this.visFrom[i] === 1, v1 = this.visTo[i] === 1;
			const show = t < 0.5 ? v0 : v1;
			for (let k = 0; k < 3; k++) {
				const a = !v0 ? this.to[i * 3 + k] : this.from[i * 3 + k];
				const b = !v1 ? this.from[i * 3 + k] : this.to[i * 3 + k];
				cur[i * 4 + k] = Math.max(0, a + (b - a) * t);
			}
			cur[i * 4 + 3] = show ? 1 : 0;
		}
		const p = pos.array as Float32Array;
		for (let v = 0; v < this.vPoly.length; v++) {
			const i = this.vPoly[v];
			this.col[v * 3] = cur[i * 4];
			this.col[v * 3 + 1] = cur[i * 4 + 1];
			this.col[v * 3 + 2] = cur[i * 4 + 2];
			// Sink hidden polygons well below polygonOffset range so they can never poke through terrain.
			p[v * 3 + 1] = cur[i * 4 + 3] ? this.polyY[i] : -50;
		}
		pos.needsUpdate = true;
		this.geo.getAttribute('color').needsUpdate = true;
		if (done) this.dirty = false;
	}
}

export interface RibbonTarget {
	width: number;
	color: RGB;
	y: number;
}

/** Polylines extruded into flat strips; width, colour and height animate per line. */
export class Ribbons {
	readonly mesh: THREE.Mesh;
	private geo = new THREE.BufferGeometry();
	private center: Float32Array;
	private miter: Float32Array;
	private side: Float32Array;
	private vLine: Uint32Array;
	private lift: Float32Array;
	private pos: Float32Array;
	private col: Float32Array;
	private delays: Float32Array;
	private from: RibbonTarget[] = [];
	private to: RibbonTarget[] = [];
	private elapsed = Infinity;
	private dirty = false;

	constructor(
		lines: Vec2[][],
		radius: number,
		material: THREE.Material,
		ids?: string[],
		across = 1,
		yLift?: (x: number, z: number) => number
	) {
		const C: number[] = [], M: number[] = [], S: number[] = [], L: number[] = [], A: number[] = [], Y: number[] = [], idx: number[] = [];
		const cols = Math.max(1, Math.round(across)) + 1;
		const sides = Array.from({ length: cols }, (_, k) => -1 + (2 * k) / (cols - 1));
		lines.forEach((pts, li) => {
			const base = C.length / 2;
			let along = 0;
			for (let i = 0; i < pts.length; i++) {
				const prev = pts[Math.max(0, i - 1)], next = pts[Math.min(pts.length - 1, i + 1)];
				const n1 = norm(pts[i === 0 ? 0 : i - 1], pts[i === 0 ? 1 : i]);
				const n2 = norm(pts[i === pts.length - 1 ? i - 1 : i], pts[i === pts.length - 1 ? i : i + 1]);
				let mx = n1[0] + n2[0], mz = n1[1] + n2[1];
				const ml = Math.hypot(mx, mz) || 1;
				mx /= ml; mz /= ml;
				const scale = Math.min(2.5, 1 / Math.max(0.2, mx * n1[0] + mz * n1[1]));
				if (i > 0) along += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
				const dy = yLift ? yLift(pts[i][0], pts[i][1]) : 0;
				for (const s of sides) {
					C.push(pts[i][0], pts[i][1]); M.push(mx * scale, mz * scale); S.push(s); L.push(li); A.push(along, s); Y.push(dy);
				}
				void prev; void next;
				if (i > 0) {
					const r0 = base + (i - 1) * cols, r1 = base + i * cols;
					for (let k = 0; k < cols - 1; k++) {
						const a = r0 + k, b = a + 1, c = r1 + k, d = c + 1;
						idx.push(a, c, b, b, c, d);
					}
				}
			}
		});
		this.center = new Float32Array(C);
		this.miter = new Float32Array(M);
		this.side = new Float32Array(S);
		this.vLine = new Uint32Array(L);
		this.lift = new Float32Array(Y);
		this.pos = new Float32Array((C.length / 2) * 3);
		this.col = new Float32Array((C.length / 2) * 3);
		this.delays = new Float32Array(lines.map((pts, i) => delayFor(pts[Math.floor(pts.length / 2)], radius, ids?.[i] ?? i)));
		this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
		this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
		this.geo.setAttribute('aAlong', new THREE.BufferAttribute(new Float32Array(A), 2));
		const nrm = new Float32Array(this.pos.length);
		for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
		this.geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
		this.geo.setIndex(idx);
		this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius + 50);
		this.mesh = new THREE.Mesh(this.geo, material);
		this.mesh.receiveShadow = true;
		this.mesh.frustumCulled = false;
	}

	transition(from: RibbonTarget[], to: RibbonTarget[], instant = false) {
		this.from = from;
		this.to = to;
		this.elapsed = instant ? TRANSITION_SECONDS + 1 : 0;
		this.dirty = true;
	}

	update(dt: number) {
		if (!this.dirty) return;
		this.elapsed += dt;
		const done = this.elapsed >= TRANSITION_SECONDS + 0.05;
		const e = done ? TRANSITION_SECONDS + 1 : this.elapsed;
		const n = this.delays.length;
		const w = new Float32Array(n), y = new Float32Array(n), c = new Float32Array(n * 3);
		for (let i = 0; i < n; i++) {
			const t = easeInOut(localT(e, this.delays[i]));
			const a = this.from[i], b = this.to[i];
			w[i] = a.width + (b.width - a.width) * t;
			y[i] = t < 0.5 ? a.y : b.y;
			for (let k = 0; k < 3; k++) c[i * 3 + k] = a.color[k] + (b.color[k] - a.color[k]) * t;
		}
		for (let v = 0; v < this.vLine.length; v++) {
			const i = this.vLine[v], half = (w[i] / 2) * this.side[v];
			this.pos[v * 3] = this.center[v * 2] + this.miter[v * 2] * half;
			// Micro per-line tie-breaker prevents z-fighting where widened dual carriageways overlap.
			this.pos[v * 3 + 1] = w[i] < 0.05 ? -50 : y[i] + this.lift[v] + (i % 9) * 0.0022;
			this.pos[v * 3 + 2] = this.center[v * 2 + 1] + this.miter[v * 2 + 1] * half;
			this.col[v * 3] = c[i * 3];
			this.col[v * 3 + 1] = c[i * 3 + 1];
			this.col[v * 3 + 2] = c[i * 3 + 2];
		}
		this.geo.getAttribute('position').needsUpdate = true;
		this.geo.getAttribute('color').needsUpdate = true;
		if (done) this.dirty = false;
	}
}

function norm(a: Vec2, b: Vec2): Vec2 {
	const dx = b[0] - a[0], dz = b[1] - a[1];
	const l = Math.hypot(dx, dz) || 1;
	return [-dz / l, dx / l];
}
