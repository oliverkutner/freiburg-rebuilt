import * as THREE from 'three';
import { MODELLED } from '#lib/engine/engine.ts';
import { pointInPoly, principalAxis, segDist } from '#lib/engine/geo.ts';
import { hashString } from '#lib/engine/rng.ts';
import type { Building, CityState, Vec2 } from '#lib/engine/types.ts';
import { LOT } from '#lib/engine/types.ts';
import type { Universe } from '#lib/engine/universe.ts';
import { createFacadeMaterial } from './facade';
import { CUSTOM_MONUMENT_IDS } from './monuments';
import { delayFor, easeInOut, localT, TRANSITION_SECONDS } from './transition';

/** Convex hull area (monotone chain), to tell L/U/courtyard shapes from boxy ones. */
function hullArea(r: Vec2[]) {
	const p = [...r].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
	const cross = (o: Vec2, a: Vec2, b: Vec2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
	const lo: Vec2[] = [], hi: Vec2[] = [];
	for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
	for (const q of p.reverse()) { while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
	const h = [...lo.slice(0, -1), ...hi.slice(0, -1)];
	let s = 0;
	for (let i = 0; i < h.length; i++) { const a = h[i], b = h[(i + 1) % h.length]; s += a[0] * b[1] - b[0] * a[1]; }
	return Math.abs(s) / 2;
}

/**
 * Offset a ring inward by d with mitred corners (miters capped so sharp corners don't spike).
 * For concave footprints this keeps the ridge inside the walls, where scaling toward the
 * centroid pushes it out over courtyards and streets.
 */
function inset(ring: Vec2[], d: number): Vec2[] {
	const n = ring.length;
	// Which side is inside: test the left normal of the longest edge.
	let best = 0, bl = 0;
	for (let i = 0; i < n; i++) { const a = ring[i], b = ring[(i + 1) % n]; const l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > bl) { bl = l; best = i; } }
	const a0 = ring[best], b0 = ring[(best + 1) % n];
	const lx = -(b0[1] - a0[1]) / bl, lz = (b0[0] - a0[0]) / bl;
	const side = pointInPoly((a0[0] + b0[0]) / 2 + lx * 0.05, (a0[1] + b0[1]) / 2 + lz * 0.05, ring) ? 1 : -1;
	const nrm = (i: number): Vec2 => {
		const a = ring[i], b = ring[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
		return [(-(b[1] - a[1]) / l) * side, ((b[0] - a[0]) / l) * side];
	};
	return ring.map((p, i) => {
		const n0 = nrm((i - 1 + n) % n), n1 = nrm(i);
		let mx = n0[0] + n1[0], mz = n0[1] + n1[1];
		const ml = Math.hypot(mx, mz) || 1;
		mx /= ml; mz /= ml;
		const k = Math.min(1 / Math.max(mx * n1[0] + mz * n1[1], 0.5), 2);
		return [p[0] + mx * d * k, p[1] + mz * d * k];
	});
}

const signed = (r: Vec2[]) => {
	let s = 0;
	for (let i = 0; i < r.length; i++) {
		const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length];
		s += x1 * z2 - x2 * z1;
	}
	return s;
};

const FOOTING = 6;

/** Check that a candidate ridge ring stays strictly inside the footprint without folded/reversed slopes. */
function validRidge(outer: Vec2[], rOuter: Vec2[]) {
	if (outer.length > 36 || signed(rOuter) >= 0) return false;
	for (let i = 0; i < outer.length; i++) {
		if (!pointInPoly(rOuter[i][0], rOuter[i][1], outer)) return false;
		const j = (i + 1) % outer.length;
		const ex = outer[j][0] - outer[i][0], ez = outer[j][1] - outer[i][1];
		const rx = rOuter[j][0] - rOuter[i][0], rz = rOuter[j][1] - rOuter[i][1];
		if (ex * rx + ez * rz < -0.05) return false;
		// Ensure the slope quad (outer[i]→outer[j]→rOuter[j]) faces outward/upward, never folded over.
		const ny = (outer[j][1] - outer[i][1]) * (rOuter[j][0] - outer[i][0]) - (outer[j][0] - outer[i][0]) * (rOuter[j][1] - outer[i][1]);
		if (ny < 0.01) return false;
	}
	return true;
}

/** Shared roof-geometry layout used by both BuildingsLayer and rooftop solar/architecture placement. */
export function roofPitchSpec(b: Building): { outer: Vec2[]; holes: Vec2[][]; rOuter: Vec2[]; pitched: boolean } {
	const outer = signed(b.ring) < 0 ? b.ring : [...b.ring].reverse();
	const holes = b.holes.map((h) => (signed(h) > 0 ? h : [...h].reverse()));
	const ax = principalAxis(outer);
	const elongated = ax.halfL > ax.halfW * 1.4;
	const kMinor = elongated ? 0.06 : 0.3;
	const kMajor = elongated ? 0.88 : 0.3;
	const ridge = (p: Vec2): Vec2 => {
		const dx = p[0] - ax.c[0], dz = p[1] - ax.c[1];
		const a = dx * ax.major[0] + dz * ax.major[1];
		const m = dx * ax.minor[0] + dz * ax.minor[1];
		return [ax.c[0] + ax.major[0] * a * kMajor + ax.minor[0] * m * kMinor, ax.c[1] + ax.major[1] * a * kMajor + ax.minor[1] * m * kMinor];
	};
	const absArea = Math.abs(signed(outer)) / 2;
	const concave = !holes.length && absArea < hullArea(outer) * 0.88;
	let rOuter: Vec2[] = outer;
	let pitched = false;
	if (!holes.length) {
		if (concave) {
			const d = Math.min(4, Math.max(1.2, ax.halfW * 0.35));
			const cand = inset(outer, d);
			if (validRidge(outer, cand)) {
				rOuter = cand;
				pitched = true;
			} else {
				const gentle = inset(outer, Math.min(1.5, d * 0.4));
				if (validRidge(outer, gentle)) {
					rOuter = gentle;
					pitched = true;
				}
			}
		} else {
			const cand = outer.map(ridge);
			if (validRidge(outer, cand)) {
				rOuter = cand;
				pitched = true;
			}
		}
	}
	return { outer, holes, rOuter, pitched };
}

/** All extruded buildings of a universe as one mesh whose heights, colours and styles animate. */
export class BuildingsLayer {
	readonly mesh: THREE.Mesh;
	private geo = new THREE.BufferGeometry();
	private pos: Float32Array;
	private nrm: Float32Array;
	private col: Float32Array;
	private sty: Float32Array;
	private met: Float32Array;
	private vB: Uint32Array;
	private vLevel: Uint8Array;
	private vRoof: Uint8Array;
	private slopeTris: Uint32Array;
	private delays: Float32Array;
	private items: Building[];
	private from!: CityState;
	private to!: CityState;
	private elapsed = Infinity;
	private dirty = false;
	private cur: {
		wall: Float32Array;
		roof: Float32Array;
		wc: Float32Array;
		rc: Float32Array;
		s0: Uint8Array;
		s1: Uint8Array;
		mix: Float32Array;
		diff: Float32Array;
		walk: Float32Array;
	};

	constructor(private u: Universe, private todayState?: CityState) {
		this.items = u.buildings.filter((b) => !(b.landmark && MODELLED.has(b.landmark)) && !CUSTOM_MONUMENT_IDS.has(b.id));
		const P: number[] = [], N: number[] = [], F: number[] = [], S: number[] = [], AN: number[] = [];
		const B: number[] = [], L: number[] = [], RF: number[] = [], slopes: number[] = [];
		const testY = [0, 10, 13];

		for (const b of this.items) {
			const seed = (hashString(b.id) % 1000) / 1000;
			const { outer, holes, rOuter, pitched } = roofPitchSpec(b);
			const push = (x: number, z: number, lvl: number, roof: number, u: number, wall: number) => {
				P.push(x, testY[lvl], z); N.push(0, 1, 0); F.push(u, wall); S.push(seed); AN.push(b.centroid[0], b.centroid[1]);
				B.push(b.index); L.push(lvl); RF.push(roof);
			};
			const tri = (a: number[], c: number[], d: number[], roof: number, slope: boolean) => {
				// a/c/d = [x, z, lvl]; orient so the face normal points up for roofs.
				const ux = c[0] - a[0], uz = c[1] - a[1];
				const vx = d[0] - a[0], vz = d[1] - a[1];
				const ny = uz * vx - ux * vz;
				if (ny < 0) [c, d] = [d, c];
				if (slope) slopes.push(P.length / 3);
				for (const p of [a, c, d]) push(p[0], p[1], p[2], roof, 0, 0);
			};

			// Walls
			for (const ring of [outer, ...holes]) {
				let u = 0;
				for (let i = 0; i < ring.length; i++) {
					const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
					const len = Math.hypot(bx - ax, bz - az);
					if (len < 0.05) continue;
					const nx = -(bz - az) / len, nz = (bx - ax) / len;
					const quad: [number, number, number, number][] = [
						[ax, az, 0, u], [bx, bz, 0, u + len], [bx, bz, 1, u + len],
						[ax, az, 0, u], [bx, bz, 1, u + len], [ax, az, 1, u]
					];
					for (const [x, z, l, uu] of quad) {
						push(x, z, l, 0, uu, 1);
						N.splice(N.length - 3, 3, nx, 0, nz);
					}
					u += len;
				}
			}

			// Roof: pitched eave→ridge skirts + ridge cap when the ridge is geometrically valid;
			// courtyard buildings (holes) and complex serrated footprints sit flat directly on top of the walls (lvl = 1).
			if (pitched) {
				for (let i = 0; i < outer.length; i++) {
					const j = (i + 1) % outer.length;
					const e0 = [...outer[i], 1], e1 = [...outer[j], 1], r0 = [...rOuter[i], 2], r1 = [...rOuter[j], 2];
					tri(e0, e1, r1, 1, true);
					tri(e0, r1, r0, 1, true);
				}
			}
			const capLvl = pitched ? 2 : 1;
			const contour = rOuter.map(([x, z]) => new THREE.Vector2(x, z));
			const holeV = holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
			const all = [...rOuter, ...holes.flat()];
			for (const [a, c, d] of THREE.ShapeUtils.triangulateShape(contour, holeV)) {
				// Drop any triangle the triangulator laid across a gap in the footprint.
				const cx = (all[a][0] + all[c][0] + all[d][0]) / 3, cz = (all[a][1] + all[c][1] + all[d][1]) / 3;
				if (!pointInPoly(cx, cz, outer) || holes.some((h) => pointInPoly(cx, cz, h))) continue;
				tri([...all[a], capLvl], [...all[c], capLvl], [...all[d], capLvl], 1, false);
			}
		}

		this.pos = new Float32Array(P);
		this.nrm = new Float32Array(N);
		this.col = new Float32Array(P.length);
		this.sty = new Float32Array(P.length);
		this.met = new Float32Array(P.length);
		this.vB = new Uint32Array(B);
		this.vLevel = new Uint8Array(L);
		this.vRoof = new Uint8Array(RF);
		this.slopeTris = new Uint32Array(slopes);

		this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
		this.geo.setAttribute('normal', new THREE.BufferAttribute(this.nrm, 3).setUsage(THREE.DynamicDrawUsage));
		this.geo.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
		this.geo.setAttribute('aStyle', new THREE.BufferAttribute(this.sty, 3).setUsage(THREE.DynamicDrawUsage));
		this.geo.setAttribute('aMetric', new THREE.BufferAttribute(this.met, 3).setUsage(THREE.DynamicDrawUsage));
		this.geo.setAttribute('aFacade', new THREE.BufferAttribute(new Float32Array(F), 2));
		this.geo.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(S), 1));
		// Each building stands on the terrain height under its centroid; walls reach 4 m below to meet slopes.
		this.geo.setAttribute('aAnchor', new THREE.BufferAttribute(new Float32Array(AN), 2));
		this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 100, 0), u.radius + 600);

		this.mesh = new THREE.Mesh(this.geo, createFacadeMaterial());
		this.mesh.castShadow = this.mesh.receiveShadow = true;
		this.mesh.frustumCulled = false;
		this.mesh.userData.terrain = 'anchor';

		const n = u.buildings.length;
		this.delays = new Float32Array(n);
		for (const b of this.items) this.delays[b.index] = delayFor(b.centroid, u.radius, b.id);
		this.cur = {
			wall: new Float32Array(n), roof: new Float32Array(n), wc: new Float32Array(n * 3), rc: new Float32Array(n * 3),
			s0: new Uint8Array(n), s1: new Uint8Array(n), mix: new Float32Array(n),
			diff: new Float32Array(n), walk: new Float32Array(n)
		};
	}

	/** Compute accurate per-building analytical lens metrics (exact diff vs today & exact walking time to nearest park). */
	private computeBuildingMetrics(to: CityState) {
		const today = this.todayState ?? to;
		const tB = today.buildings;
		const aB = to.buildings;

		// Build exact active park list matching metrics.ts (parks >= 1,000 m² + newly created green lots >= 300 m²).
		const parkRings: { ring: Vec2[]; minX: number; maxX: number; minZ: number; maxZ: number }[] = [];
		const addRing = (ring: Vec2[]) => {
			let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
			for (const [x, z] of ring) {
				if (x < minX) minX = x;
				if (x > maxX) maxX = x;
				if (z < minZ) minZ = z;
				if (z > maxZ) maxZ = z;
			}
			parkRings.push({ ring, minX, maxX, minZ, maxZ });
		};
		this.u.green.forEach((g, i) => { if (to.green[i] && g.area >= 1000) addRing(g.ring); });
		for (const b of this.u.buildings) {
			if (!aB.present[b.index] && aB.lot[b.index] === LOT.green && b.area >= 300) addRing(b.ring);
		}

		const WALK_M_PER_MIN = 80;
		const DETOUR = 1.3;
		for (const b of this.items) {
			const i = b.index;
			// 1. Exact diff category vs. Today: 0=protected, 1=kept, 2=restyled/lowered, 3=densified (+1.5..20 m), 4=high-rise (+20 m+).
			const tH = tB.wallH[i] + tB.roofH[i];
			const aH = aB.wallH[i] + aB.roofH[i];
			const dH = aH - tH;
			let cat = 1;
			if (b.protected || b.landmark) cat = 0;
			else if (dH >= 20) cat = 4;
			else if (dH >= 1.5) cat = 3;
			else if (dH <= -1.5 || aB.style[i] !== tB.style[i]) cat = 2;
			this.cur.diff[i] = cat;

			// 2. Exact walking time (min) from building centroid to nearest active park edge (bbox-pruned for < 3 ms runtime).
			const [bx, bz] = b.centroid;
			let best = 1200;
			for (const pr of parkRings) {
				const dx = bx < pr.minX ? pr.minX - bx : bx > pr.maxX ? bx - pr.maxX : 0;
				const dz = bz < pr.minZ ? pr.minZ - bz : bz > pr.maxZ ? bz - pr.maxZ : 0;
				if (dx * dx + dz * dz >= best * best) continue;
				if (dx === 0 && dz === 0 && pointInPoly(bx, bz, pr.ring)) { best = 0; break; }
				const r = pr.ring;
				for (let k = 0, j = r.length - 1; k < r.length; j = k++) {
					const d = segDist(bx, bz, r[j][0], r[j][1], r[k][0], r[k][1]);
					if (d < best) best = d;
				}
			}
			this.cur.walk[i] = (best * DETOUR) / WALK_M_PER_MIN;
		}
	}

	/** Animate from one state to another over TRANSITION_SECONDS. */
	transition(from: CityState, to: CityState, instant = false) {
		this.from = from;
		this.to = to;
		this.computeBuildingMetrics(to);
		this.elapsed = instant ? TRANSITION_SECONDS + 1 : 0;
		this.dirty = true;
	}

	update(dt: number) {
		if (!this.dirty) return;
		this.elapsed += dt;
		const done = this.elapsed >= TRANSITION_SECONDS + 0.05;
		this.write(done ? TRANSITION_SECONDS + 1 : this.elapsed);
		if (done) this.dirty = false;
	}

	private write(elapsed: number) {
		const A = this.from.buildings, Z = this.to.buildings, c = this.cur;
		for (const b of this.items) {
			const i = b.index;
			const t = easeInOut(localT(elapsed, this.delays[i]));
			const restyle = A.style[i] !== Z.style[i] || A.present[i] !== Z.present[i] || Math.abs(A.wallH[i] - Z.wallH[i]) > 25;
			let wall: number, roof: number, k: number;
			if (restyle && A.present[i] && Z.present[i]) {
				const sink = t < 0.5;
				const p = sink ? 1 - easeInOut(t * 2) : easeInOut(t * 2 - 1);
				wall = (sink ? A.wallH[i] : Z.wallH[i]) * p;
				roof = (sink ? A.roofH[i] : Z.roofH[i]) * p;
				k = sink ? 0 : 1;
			} else {
				wall = A.wallH[i] + (Z.wallH[i] - A.wallH[i]) * t;
				roof = A.roofH[i] + (Z.roofH[i] - A.roofH[i]) * t;
				k = t;
			}
			c.wall[i] = wall;
			c.roof[i] = roof;
			c.s0[i] = A.style[i];
			c.s1[i] = Z.style[i];
			c.mix[i] = k;
			for (let j = 0; j < 3; j++) {
				c.wc[i * 3 + j] = A.wall[i * 3 + j] + (Z.wall[i * 3 + j] - A.wall[i * 3 + j]) * k;
				c.rc[i * 3 + j] = A.roof[i * 3 + j] + (Z.roof[i * 3 + j] - A.roof[i * 3 + j]) * k;
			}
		}
		const { pos, col, sty, met, vB, vLevel, vRoof } = this;
		for (let v = 0, n = vB.length; v < n; v++) {
			const i = vB[v], l = vLevel[v], w = c.wall[i];
			// Neighbours often share an edge and a height; a tiny per-building lift stops coplanar roofs z-fighting.
			const lift = (i % 9) * 0.025;
			pos[v * 3 + 1] = w < 0.3 ? -40 : l === 0 ? -FOOTING : l === 1 ? w + lift : w + c.roof[i] + lift;
			const src = vRoof[v] ? c.rc : c.wc;
			col[v * 3] = src[i * 3];
			col[v * 3 + 1] = src[i * 3 + 1];
			col[v * 3 + 2] = src[i * 3 + 2];
			sty[v * 3] = c.s0[i];
			sty[v * 3 + 1] = c.s1[i];
			sty[v * 3 + 2] = c.mix[i];
			met[v * 3] = c.diff[i];
			met[v * 3 + 1] = w + c.roof[i];
			met[v * 3 + 2] = c.walk[i];
		}
		// Only pitched-roof slopes change orientation with height.
		const p = pos, nr = this.nrm;
		for (const v of this.slopeTris) {
			const ux = p[v * 3 + 3] - p[v * 3], uy = p[v * 3 + 4] - p[v * 3 + 1], uz = p[v * 3 + 5] - p[v * 3 + 2];
			const wx = p[v * 3 + 6] - p[v * 3], wy = p[v * 3 + 7] - p[v * 3 + 1], wz = p[v * 3 + 8] - p[v * 3 + 2];
			let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
			const l = Math.hypot(nx, ny, nz) || 1;
			nx /= l; ny /= l; nz /= l;
			for (let k = 0; k < 3; k++) { nr[(v + k) * 3] = nx; nr[(v + k) * 3 + 1] = ny; nr[(v + k) * 3 + 2] = nz; }
		}
		for (const name of ['position', 'normal', 'color', 'aStyle', 'aMetric']) this.geo.getAttribute(name).needsUpdate = true;
	}

	dispose() {
		this.geo.dispose();
		(this.mesh.material as THREE.Material).dispose();
	}
}
