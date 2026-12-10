import * as THREE from 'three';
import { thin } from './terrain';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { hex } from '#lib/engine/palette.ts';
import { mulberry32 } from '#lib/engine/rng.ts';
import type { CityState, Vec2 } from '#lib/engine/types.ts';
import type { Universe } from '#lib/engine/universe.ts';
import { streetProfile } from '#lib/engine/streets.ts';
import { segDist } from '#lib/engine/geo.ts';
import { sharedUniforms } from './facade';
import { nightLit } from './nightlight';

interface Path {
	pts: Float32Array;
	cum: Float32Array;
	length: number;
	/** Loops ping-pong (cars, people); trams run edge to edge and pop in/out at the disc rim. */
	loop: boolean;
	speed: number;
	offset: number;
	/** Signed lateral offset per vertex, so a route keeps to each street's own lane. */
	lanes: Float32Array;
}

const CAR_SPEED = 8.5;
const key = (p: Vec2) => `${Math.round(p[0] * 2)},${Math.round(p[1] * 2)}`;

function buildGraph(lines: Vec2[][]) {
	const nodes = new Map<string, { p: Vec2; nb: Set<string> }>();
	for (const pts of lines)
		for (let i = 0; i < pts.length; i++) {
			const k = key(pts[i]);
			if (!nodes.has(k)) nodes.set(k, { p: pts[i], nb: new Set() });
			if (i > 0) {
				const j = key(pts[i - 1]);
				if (j !== k) { nodes.get(k)!.nb.add(j); nodes.get(j)!.nb.add(k); }
			}
		}
	return nodes;
}

function walk(nodes: ReturnType<typeof buildGraph>, start: string, minLen: number, rnd: () => number, stopAtEnd: boolean) {
	const out: Vec2[] = [nodes.get(start)!.p];
	let prev = '', cur = start, len = 0;
	for (let guard = 0; guard < 4000 && len < minLen; guard++) {
		const nb = [...nodes.get(cur)!.nb];
		const options = nb.length > 1 ? nb.filter((n) => n !== prev) : nb;
		if (!options.length || (stopAtEnd && nb.length === 1 && guard > 0)) break;
		const next = options[Math.floor(rnd() * options.length)];
		const p = nodes.get(next)!.p, q = out[out.length - 1];
		len += Math.hypot(p[0] - q[0], p[1] - q[1]);
		out.push(p);
		prev = cur; cur = next;
	}
	return out;
}

function toPath(pts: Vec2[], loop: boolean, speed: number, offset: number, laneAt: (p: Vec2) => number): Path | null {
	const all = loop ? [...pts, ...pts.slice(0, -1).reverse()] : pts;
	if (all.length < 2) return null;
	const arr = new Float32Array(all.length * 2), cum = new Float32Array(all.length);
	const lanes = Float32Array.from(all, laneAt);
	let L = 0;
	all.forEach((p, i) => {
		arr[i * 2] = p[0]; arr[i * 2 + 1] = p[1];
		if (i) L += Math.hypot(p[0] - all[i - 1][0], p[1] - all[i - 1][1]);
		cum[i] = L;
	});
	return L > 20 ? { pts: arr, cum, length: L, loop, speed, offset, lanes } : null;
}

function sample(p: Path, s: number, out: { x: number; z: number; ang: number }) {
	const d = p.loop ? ((s % p.length) + p.length) % p.length : Math.min(Math.max(s, 0), p.length);
	let lo = 0, hi = p.cum.length - 1;
	while (hi - lo > 1) { const m = (lo + hi) >> 1; if (p.cum[m] <= d) lo = m; else hi = m; }
	const seg = p.cum[hi] - p.cum[lo] || 1, t = (d - p.cum[lo]) / seg;
	const ax = p.pts[lo * 2], az = p.pts[lo * 2 + 1], bx = p.pts[hi * 2], bz = p.pts[hi * 2 + 1];
	const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1;
	const lane = p.lanes[lo] + (p.lanes[hi] - p.lanes[lo]) * t;
	out.x = ax + dx * t + (dz / l) * -lane;
	out.z = az + dz * t + (-dx / l) * -lane;
	out.ang = Math.atan2(dx, dz);
}

/** Build a vertex-colored box helper (linear colors) for multi-tone instanced vehicles. */
function vBox(w: number, h: number, l: number, x: number, y: number, z: number, color: string): THREE.BufferGeometry {
	let g: THREE.BufferGeometry = new THREE.BoxGeometry(w, h, l).translate(x, y, z);
	g = g.index ? g.toNonIndexed() : g;
	g.deleteAttribute('uv');
	const [r, gr, b] = hex(color);
	const n = g.attributes.position.count;
	const col = new Float32Array(n * 3);
	for (let i = 0; i < n; i++) { col[i * 3] = r; col[i * 3 + 1] = gr; col[i * 3 + 2] = b; }
	g.setAttribute('color', new THREE.BufferAttribute(col, 3));
	return g;
}

/** Emissive-only material for car headlights/taillights that fades in smoothly with uNight. */
function carLightsMaterial() {
	const m = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 1, depthWrite: false });
	m.onBeforeCompile = (s) => {
		s.uniforms.uNight = sharedUniforms.uNight;
		s.fragmentShader = s.fragmentShader
			.replace('#include <common>', '#include <common>\nuniform float uNight;')
			.replace(
				'#include <dithering_fragment>',
				`if (uNight < 0.05) discard;
				gl_FragColor.rgb *= (1.4 * uNight);
				gl_FragColor.a = smoothstep(0.05, 0.45, uNight);
				#include <dithering_fragment>`
			);
	};
	m.customProgramCacheKey = () => 'car-lights-v1';
	return m;
}

/** Pedestrians, cars and VAG Freiburg trams as instanced meshes moving along the state's networks. */
export class Agents {
	readonly group = new THREE.Group();
	private cars: Path[] = [];
	private peds: Path[] = [];
	private trams: Path[] = [];
	private carMesh: THREE.InstancedMesh;
	private carLightsMesh: THREE.InstancedMesh;
	private pedMesh: THREE.InstancedMesh;
	private tramMesh: THREE.InstancedMesh;
	private tramWinMesh: THREE.InstancedMesh;
	private m = new THREE.Matrix4();
	private q = new THREE.Quaternion();
	private e = new THREE.Euler(0, 0, 0, 'YXZ');
	private up = new THREE.Vector3(0, 1, 0);
	private tmpS = new THREE.Vector3();
	private tmpV = new THREE.Vector3();
	private o = { x: 0, z: 0, ang: 0 };
	private visible = { cars: 0, peds: 0, trams: 0 };
	private carS = new Float64Array(0);
	private carStuck = new Float32Array(0);
	private simT = 0;
	private cx = new Float32Array(0);
	private cz = new Float32Array(0);
	private ch = new Float32Array(0);

	constructor(private u: Universe, private liftAt: (x: number, z: number) => number = () => 0) {
		const body = new THREE.BoxGeometry(1.7, 0.75, 4.3).translate(0, 0.55, 0);
		const cabin = new THREE.BoxGeometry(1.5, 0.6, 2.3).translate(0, 1.2, -0.2);
		const std = (c: string) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, flatShading: true });
		this.carMesh = new THREE.InstancedMesh(mergeGeometries([body, cabin])!, std('#ffffff'), 800);
		// Warm-white front headlights & crimson rear taillights that glow automatically at Golden Hour & Night.
		const lightsGeo = mergeGeometries([
			vBox(0.38, 0.24, 0.16, -0.56, 0.58, 2.18, '#fff4cf'),
			vBox(0.38, 0.24, 0.16, 0.56, 0.58, 2.18, '#fff4cf'),
			vBox(0.42, 0.22, 0.14, -0.56, 0.6, -2.18, '#ff2d24'),
			vBox(0.42, 0.22, 0.14, 0.56, 0.6, -2.18, '#ff2d24')
		])!;
		this.carLightsMesh = new THREE.InstancedMesh(lightsGeo, carLightsMaterial(), 800);

		const person = new THREE.CapsuleGeometry(0.32, 1.1, 2, 6).translate(0, 0.9, 0).scale(1.5, 1.5, 1.5);
		this.pedMesh = new THREE.InstancedMesh(person, thin(std('#ffffff'), 0.48, true), 900);

		// Authentic VAG Freiburg Combino/Urbos articulated tram livery: VAG crimson red, white upper frieze, dark skirt & roof HVAC.
		const tramHullGeo = mergeGeometries([
			vBox(2.55, 0.45, 9.9, 0, 0.38, 0, '#2a2d33'), // underframe bogie skirt
			vBox(2.65, 1.38, 10.1, 0, 1.3, 0, '#c82628'), // VAG crimson lower body
			vBox(2.65, 1.42, 10.1, 0, 2.7, 0, '#f3f1eb'), // crisp white upper cabin band
			vBox(2.68, 0.34, 10.12, 0, 3.44, 0, '#c82628'), // crimson roof cantrail stripe
			vBox(2.24, 0.32, 8.6, 0, 3.74, 0, '#363b42') // charcoal rooftop equipment pod
		])!;
		const tramWinGeo = new THREE.BoxGeometry(2.7, 1.08, 9.2).translate(0, 2.66, 0);
		this.tramMesh = new THREE.InstancedMesh(
			tramHullGeo,
			new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, flatShading: true }),
			120
		);
		this.tramWinMesh = new THREE.InstancedMesh(
			tramWinGeo,
			nightLit(new THREE.MeshStandardMaterial({ color: '#1e262f', roughness: 0.2, metalness: 0.35 }), 'window', 0.72),
			120
		);

		const carCols = ['#e6e5e0', '#2b2f36', '#a0302a', '#3d5f8f', '#c9c2b2', '#5c6168', '#f0eee8', '#1f262b'].map((c) => new THREE.Color(c));
		const pedCols = ['#2f3e5a', '#7b3b3b', '#d9c9a8', '#3c5a41', '#e0e0dc', '#a2643a', '#4b4b55', '#c0a03a'].map((c) => new THREE.Color(c));
		for (let i = 0; i < 800; i++) this.carMesh.setColorAt(i, carCols[i % carCols.length]);
		for (let i = 0; i < 900; i++) this.pedMesh.setColorAt(i, pedCols[(i * 7) % pedCols.length]);
		for (const mesh of [this.carMesh, this.carLightsMesh, this.pedMesh, this.tramMesh, this.tramWinMesh]) {
			mesh.castShadow = false;
			mesh.frustumCulled = false;
			mesh.count = 0;
			mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
			this.group.add(mesh);
		}
	}

	/** Rebuild routes for a state. Deterministic: same state + seed gives the same routes. */
	setState(st: CityState) {
		const rnd = mulberry32(st.seed * 7919 + 17);
		const carLines: Vec2[][] = [], pedLines: Vec2[][] = [];
		const carLane = new Map<string, number>(), pedHalf = new Map<string, number>();
		const keepMin = (m: Map<string, number>, k: string, v: number) => m.set(k, Math.min(m.get(k) ?? Infinity, v));
		for (const r of this.u.roads) {
			const prof = streetProfile(r, st);
			if (prof.car) {
				carLines.push(r.pts);
				for (const p of r.pts) keepMin(carLane, key(p), prof.lane);
			} else if (!st.roads.car[r.index] && r.kind !== 'cycleway') {
				pedLines.push(r.pts);
				for (const p of r.pts) keepMin(pedHalf, key(p), Math.max(0, prof.width / 2 - 0.7));
			}
		}
		const carG = buildGraph(carLines), pedG = buildGraph(pedLines);
		const carKeys = [...carG.keys()], pedKeys = [...pedG.keys()];
		this.cars = [];
		for (let i = 0; i < st.agents.cars && carKeys.length; i++) {
			const start = carKeys[Math.floor(rnd() * carKeys.length)];
			// One shared speed: same-direction cars then never need to overtake through each other.
			const p = toPath(walk(carG, start, 900, rnd, false), true, CAR_SPEED, rnd() * 5000, (q) => carLane.get(key(q)) ?? 1.5);
			if (p) this.cars.push(p);
		}
		this.peds = [];
		for (let i = 0; i < st.agents.pedestrians && pedKeys.length; i++) {
			const start = pedKeys[Math.floor(rnd() * pedKeys.length)];
			const f = rnd() * 2 - 1;
			const p = toPath(walk(pedG, start, 300, rnd, false), true, 1.1 + rnd() * 0.5, rnd() * 3000, (q) => f * (pedHalf.get(key(q)) ?? 0.5));
			if (p) this.peds.push(p);
		}
		this.trams = [];
		if (st.tramKept && st.agents.trams) {
			const tramG = buildGraph(this.u.trams);
			const ends = [...tramG.entries()].filter(([, n]) => n.nb.size === 1 && edgeDist(this.u.explored, n.p) < 40).map(([k]) => k);
			for (let i = 0; i < st.agents.trams && ends.length; i++) {
				const start = ends[Math.floor(rnd() * ends.length)];
				const p = toPath(walk(tramG, start, 3000, rnd, true), false, 7, rnd() * 400, () => 0);
				if (p) this.trams.push(p);
			}
		}
		this.carS = Float64Array.from(this.cars, (c) => c.offset);
		this.carStuck = new Float32Array(this.cars.length);
		this.simT = 0;
		this.carMesh.count = this.cars.length;
		this.carLightsMesh.count = this.cars.length;
		this.pedMesh.count = this.peds.length;
		this.tramMesh.count = this.trams.length * 3;
		this.tramWinMesh.count = this.trams.length * 3;
		this.visible = { cars: this.cars.length, peds: this.peds.length, trams: this.trams.length };
	}

	/**
	 * Car following in fixed 1/30 s steps from t = 0: a car waits while another car (same direction)
	 * or a tram is just ahead in its lane. Fixed steps keep it a function of time alone, so a replay
	 * from t = 0 is identical; seeking backwards restarts from zero.
	 */
	private simulateCars(time: number) {
		const n = this.cars.length;
		if (time < this.simT - 1e-6) {
			this.carS = Float64Array.from(this.cars, (c) => c.offset);
			this.carStuck.fill(0);
			this.simT = 0;
		}
		if (this.cx.length !== n) { this.cx = new Float32Array(n); this.cz = new Float32Array(n); this.ch = new Float32Array(n); }
		const H = 1 / 30, o = this.o;
		for (let guard = 0; this.simT + H <= time && guard < 900; guard++) {
			const grid = new Map<number, number[]>();
			const cell = (x: number, z: number) => (Math.floor(x / 10) + 500) * 1000 + Math.floor(z / 10) + 500;
			for (let i = 0; i < n; i++) {
				sample(this.cars[i], this.carS[i], o);
				this.cx[i] = o.x; this.cz[i] = o.z; this.ch[i] = o.ang;
				const k = cell(o.x, o.z);
				(grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
			}
			const trams: number[] = [];
			const t = this.simT;
			for (const p of this.trams) {
				const d = ((p.offset + t * p.speed) % (p.length + 160)) - 30;
				for (let k = 0; k < 3; k++) {
					const dk = d - k * 10.6;
					if (dk > -6 && dk < p.length + 6) { sample(p, dk, o); trams.push(o.x, o.z); }
				}
			}
			for (let i = 0; i < n; i++) {
				const hx = Math.sin(this.ch[i]), hz = Math.cos(this.ch[i]);
				let blocked = false;
				const bx = Math.floor(this.cx[i] / 10), bz = Math.floor(this.cz[i] / 10);
				for (let ix = bx - 1; ix <= bx + 1 && !blocked; ix++)
					for (let iz = bz - 1; iz <= bz + 1 && !blocked; iz++) {
						const l = grid.get((ix + 500) * 1000 + iz + 500);
						if (!l) continue;
						for (const j of l) {
							if (j === i) continue;
							const dx = this.cx[j] - this.cx[i], dz = this.cz[j] - this.cz[i];
							const ahead = dx * hx + dz * hz, side = Math.abs(dx * hz - dz * hx);
							const same = Math.sin(this.ch[j]) * hx + Math.cos(this.ch[j]) * hz > 0.3;
							if (ahead > 0 && ahead < 7 && side < 1.7 && same) { blocked = true; break; }
						}
					}
				for (let k = 0; k < trams.length && !blocked; k += 2) {
					const dx = trams[k] - this.cx[i], dz = trams[k + 1] - this.cz[i];
					const ahead = dx * hx + dz * hz, side = Math.abs(dx * hz - dz * hx);
					if (ahead > -2 && ahead < 10 && side < 2.6) blocked = true;
				}
				// After 3 s of waiting (a jam at a junction), creep on so traffic never locks up for good.
				if (blocked && (this.carStuck[i] += H) < 3) continue;
				if (!blocked) this.carStuck[i] = 0;
				this.carS[i] += this.cars[i].speed * H;
			}
			this.simT += H;
		}
	}

	/** Positions are a function of simulation time alone, so recordings replay exactly. */
	update(time: number, fade = 1) {
		const o = this.o, m = this.m, q = this.q, e = this.e;
		const s = this.tmpS.set(fade, fade, fade), v = this.tmpV;
		this.simulateCars(time);
		this.cars.forEach((p, i) => {
			sample(p, this.carS[i], o);
			m.compose(v.set(o.x, 0.07, o.z), q.setFromAxisAngle(this.up, o.ang), s);
			this.carMesh.setMatrixAt(i, m);
			this.carLightsMesh.setMatrixAt(i, m);
		});
		this.peds.forEach((p, i) => {
			sample(p, p.offset + time * p.speed, o);
			m.compose(v.set(o.x, 0.05 + this.liftAt(o.x, o.z), o.z), q.setFromAxisAngle(this.up, o.ang), s);
			this.pedMesh.setMatrixAt(i, m);
		});
		this.trams.forEach((p, i) => {
			const period = p.length + 160;
			const d = ((p.offset + time * p.speed) % period) - 30;
			for (let k = 0; k < 3; k++) {
				const dk = d - k * 10.6;
				const inside = dk > 0 && dk < p.length;
				sample(p, dk, o);
				const sc = inside ? fade : 0.0001;
				const lift = this.liftAt(o.x, o.z);
				if (lift > 0.01) {
					const fx = Math.sin(o.ang) * 4, fz = Math.cos(o.ang) * 4;
					const yAhead = this.liftAt(o.x + fx, o.z + fz);
					const yBehind = this.liftAt(o.x - fx, o.z - fz);
					const pitch = -Math.atan2(yAhead - yBehind, 8);
					q.setFromEuler(e.set(pitch, o.ang, 0, 'YXZ'));
				} else {
					q.setFromAxisAngle(this.up, o.ang);
				}
				m.compose(v.set(o.x, 0.1 + lift, o.z), q, s.set(sc, sc, sc));
				this.tramMesh.setMatrixAt(i * 3 + k, m);
				this.tramWinMesh.setMatrixAt(i * 3 + k, m);
			}
			s.set(fade, fade, fade);
		});
		for (const mesh of [this.carMesh, this.carLightsMesh, this.pedMesh, this.tramMesh, this.tramWinMesh]) mesh.instanceMatrix.needsUpdate = true;
	}
}

/** Distance from a point to the nearest edge of a ring. */
function edgeDist(ring: [number, number][], [x, z]: [number, number]) {
	let d = Infinity;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) d = Math.min(d, segDist(x, z, ring[j][0], ring[j][1], ring[i][0], ring[i][1]));
	return d;
}
