import type { Vec2 } from './types';

export function toRing(flat: number[]): Vec2[] {
	const out: Vec2[] = [];
	for (let i = 0; i < flat.length; i += 2) out.push([flat[i], flat[i + 1]]);
	return out;
}

export function polyArea(ring: Vec2[]) {
	let a = 0;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
		a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
	return a / 2;
}

export function centroid(ring: Vec2[]): Vec2 {
	let x = 0, z = 0;
	for (const p of ring) { x += p[0]; z += p[1]; }
	return [x / ring.length, z / ring.length];
}

export function pointInPoly(x: number, z: number, ring: Vec2[]) {
	let c = false;
	for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
		const [xi, zi] = ring[i], [xj, zj] = ring[j];
		if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
	}
	return c;
}

export function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
	const dx = bx - ax, dz = bz - az;
	const l2 = dx * dx + dz * dz;
	const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)) : 0;
	return Math.hypot(px - ax - t * dx, pz - az - t * dz);
}

export function polylineLength(pts: Vec2[]) {
	let l = 0;
	for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
	return l;
}

/** Principal axis of a footprint, used to orient roofs and landmark models. */
export function principalAxis(ring: Vec2[]): { c: Vec2; major: Vec2; minor: Vec2; halfL: number; halfW: number } {
	const c = centroid(ring);
	let sxx = 0, szz = 0, sxz = 0;
	for (const [x, z] of ring) {
		const dx = x - c[0], dz = z - c[1];
		sxx += dx * dx; szz += dz * dz; sxz += dx * dz;
	}
	const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
	const major: Vec2 = [Math.cos(ang), Math.sin(ang)];
	const minor: Vec2 = [-major[1], major[0]];
	let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
	for (const [x, z] of ring) {
		const a = (x - c[0]) * major[0] + (z - c[1]) * major[1];
		const b = (x - c[0]) * minor[0] + (z - c[1]) * minor[1];
		minA = Math.min(minA, a); maxA = Math.max(maxA, a);
		minB = Math.min(minB, b); maxB = Math.max(maxB, b);
	}
	const mid: Vec2 = [
		c[0] + major[0] * (minA + maxA) / 2 + minor[0] * (minB + maxB) / 2,
		c[1] + major[1] * (minA + maxA) / 2 + minor[1] * (minB + maxB) / 2
	];
	return { c: mid, major, minor, halfL: (maxA - minA) / 2, halfW: (maxB - minB) / 2 };
}

/** Uniform grid over line segments for fast "distance to nearest road" queries. */
export class SegmentGrid {
	private cells = new Map<number, number[]>();
	private segs: number[] = [];
	private owner: number[] = [];
	constructor(private cell = 25) {}
	private key(ix: number, iz: number) {
		return (ix + 1000) * 4000 + (iz + 1000);
	}
	add(a: Vec2, b: Vec2, owner: number) {
		const i = this.owner.length;
		this.segs.push(a[0], a[1], b[0], b[1]);
		this.owner.push(owner);
		const x0 = Math.floor(Math.min(a[0], b[0]) / this.cell), x1 = Math.floor(Math.max(a[0], b[0]) / this.cell);
		const z0 = Math.floor(Math.min(a[1], b[1]) / this.cell), z1 = Math.floor(Math.max(a[1], b[1]) / this.cell);
		for (let x = x0; x <= x1; x++)
			for (let z = z0; z <= z1; z++) {
				const k = this.key(x, z);
				let list = this.cells.get(k);
				if (!list) this.cells.set(k, (list = []));
				list.push(i);
			}
	}
	/** Visit every segment within maxR (a segment may be visited once per grid cell it spans). */
	forEachNear(x: number, z: number, maxR: number, fn: (d: number, owner: number) => void) {
		const r = Math.ceil(maxR / this.cell);
		const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
		for (let ix = cx - r; ix <= cx + r; ix++)
			for (let iz = cz - r; iz <= cz + r; iz++) {
				const list = this.cells.get(this.key(ix, iz));
				if (!list) continue;
				for (const i of list) {
					const s = this.segs;
					const d = segDist(x, z, s[i * 4], s[i * 4 + 1], s[i * 4 + 2], s[i * 4 + 3]);
					if (d <= maxR) fn(d, this.owner[i]);
				}
			}
	}

	nearest(x: number, z: number, maxR: number): { d: number; owner: number } {
		const r = Math.ceil(maxR / this.cell);
		const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
		let best = Infinity, owner = -1;
		for (let ix = cx - r; ix <= cx + r; ix++)
			for (let iz = cz - r; iz <= cz + r; iz++) {
				const list = this.cells.get(this.key(ix, iz));
				if (!list) continue;
				for (const i of list) {
					const s = this.segs;
					const d = segDist(x, z, s[i * 4], s[i * 4 + 1], s[i * 4 + 2], s[i * 4 + 3]);
					if (d < best) { best = d; owner = this.owner[i]; }
				}
			}
		return { d: best, owner };
	}
}
