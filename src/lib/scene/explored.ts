import * as THREE from 'three';
import { segDist, pointInPoly } from '#lib/engine/geo.ts';
import type { Universe } from '#lib/engine/universe.ts';

const STEP = 10;

/** Signed distance (m) to the explored island's edge, negative inside, on a 10 m grid. */
export function createExploredField(u: Universe) {
	const { x0, x1, z0, z1 } = u.box;
	const pad = 200;
	const ox = x0 - pad, oz = z0 - pad;
	const nx = Math.ceil((x1 - x0 + 2 * pad) / STEP) + 1, nz = Math.ceil((z1 - z0 + 2 * pad) / STEP) + 1;
	const data = new Uint16Array(nx * nz);
	const ring = u.explored;
	for (let j = 0; j < nz; j++)
		for (let i = 0; i < nx; i++) {
			const x = ox + i * STEP, z = oz + j * STEP;
			let d = Infinity;
			for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) d = Math.min(d, segDist(x, z, ring[b][0], ring[b][1], ring[a][0], ring[a][1]));
			data[j * nx + i] = THREE.DataUtils.toHalfFloat(pointInPoly(x, z, ring) ? -d : d);
		}
	const texture = new THREE.DataTexture(data, nx, nz, THREE.RedFormat, THREE.HalfFloatType);
	texture.minFilter = texture.magFilter = THREE.LinearFilter;
	texture.needsUpdate = true;
	// xy: grid origin; zw: 1 / (grid extent) so uv = (p - origin) * zw, sampled at texel centres.
	const grid = new THREE.Vector4(ox - STEP / 2, oz - STEP / 2, 1 / (nx * STEP), 1 / (nz * STEP));
	return { texture, grid };
}

export const exploredUniforms = {
	uExplored: { value: null as THREE.Texture | null },
	uExploredGrid: { value: new THREE.Vector4() }
};

/** GLSL: signed distance to the island edge with a hand-drawn wobble, in metres. */
export const EXPLORED_GLSL = /* glsl */ `
uniform sampler2D uExplored;
uniform vec4 uExploredGrid;
float exHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float exNoise(vec2 p) {
	vec2 i = floor(p), f = fract(p);
	vec2 u = f * f * (3.0 - 2.0 * f);
	return mix(mix(exHash(i), exHash(i + vec2(1, 0)), u.x), mix(exHash(i + vec2(0, 1)), exHash(i + vec2(1, 1)), u.x), u.y);
}
float exploredD(vec2 p) {
	float d = texture2D(uExplored, (p - uExploredGrid.xy) * uExploredGrid.zw).r;
	// Past the field the texture clamps; keep counting distance so the fade can finish.
	vec2 hi = uExploredGrid.xy + 1.0 / uExploredGrid.zw;
	d += length(p - clamp(p, uExploredGrid.xy, hi));
	float wob = (exNoise(p * 0.006) - 0.5) * 90.0 + (exNoise(p * 0.025 + 7.0) - 0.5) * 24.0;
	return d + wob;
}
`;
