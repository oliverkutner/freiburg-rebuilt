import * as THREE from 'three';
import type { TerrainJSON, Vec2 } from '#lib/engine/types.ts';

/**
 * Real topography (EU-DEM 25 m). Each grid cell is split into two triangles along its
 * (i,j)→(i+1,j+1) diagonal, and the CPU, the GPU and the terrain mesh all use exactly that
 * piecewise-planar surface. Anything whose edges never cross a fold line therefore lies on the
 * ground exactly; that is what `drape` guarantees for flat ground polygons.
 */
export class Terrain {
	readonly texture: THREE.DataTexture;
	readonly grid: THREE.Vector4;

	constructor(readonly t: TerrainJSON) {
		this.texture = new THREE.DataTexture(new Float32Array(t.h), t.nx, t.nz, THREE.RedFormat, THREE.FloatType);
		this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
		this.texture.needsUpdate = true;
		this.grid = new THREE.Vector4(t.x0, t.z0, t.step, 0);
	}

	private at(i: number, j: number) {
		const t = this.t;
		i = Math.min(Math.max(i, 0), t.nx - 1);
		j = Math.min(Math.max(j, 0), t.nz - 1);
		return t.h[j * t.nx + i];
	}

	heightAt(x: number, z: number) {
		const t = this.t;
		const gx = Math.min(Math.max((x - t.x0) / t.step, 0), t.nx - 1.001);
		const gz = Math.min(Math.max((z - t.z0) / t.step, 0), t.nz - 1.001);
		const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j;
		const h00 = this.at(i, j), h11 = this.at(i + 1, j + 1);
		if (fx >= fz) {
			const h10 = this.at(i + 1, j);
			return h00 + (h10 - h00) * fx + (h11 - h10) * fz;
		}
		const h01 = this.at(i, j + 1);
		return h00 + (h11 - h01) * fx + (h01 - h00) * fz;
	}

	/** Smooth normal by central differences, one grid step wide (matches the shader). */
	normalAt(x: number, z: number, out = new THREE.Vector3()) {
		const s = this.t.step;
		return out.set(this.heightAt(x - s, z) - this.heightAt(x + s, z), 2 * s, this.heightAt(x, z - s) - this.heightAt(x, z + s)).normalize();
	}

	/** The ground surface itself: a mesh on the data grid, so it is the reference every layer drapes onto. */
	createMesh(material: THREE.Material) {
		const t = this.t;
		const pos = new Float32Array(t.nx * t.nz * 3), nrm = new Float32Array(t.nx * t.nz * 3);
		const n = new THREE.Vector3();
		for (let j = 0; j < t.nz; j++)
			for (let i = 0; i < t.nx; i++) {
				const k = j * t.nx + i, x = t.x0 + i * t.step, z = t.z0 + j * t.step;
				pos.set([x, t.h[k], z], k * 3);
				this.normalAt(x, z, n);
				nrm.set([n.x, n.y, n.z], k * 3);
			}
		const idx: number[] = [];
		for (let j = 0; j < t.nz - 1; j++)
			for (let i = 0; i < t.nx - 1; i++) {
				const a = j * t.nx + i, b = a + 1, c = a + t.nx, d = c + 1;
				// Same split as heightAt: triangles (a,b,d) and (a,d,c), wound to face up.
				idx.push(a, d, b, a, c, d);
			}
		const geo = new THREE.BufferGeometry();
		geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
		geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
		geo.setIndex(idx);
		const mesh = new THREE.Mesh(geo, material);
		mesh.receiveShadow = true;
		mesh.userData.terrain = 'none';
		return mesh;
	}

	/**
	 * Splits flat triangles (x,z) along the terrain's grid lines and diagonals, so every piece lies
	 * inside one terrain facet. Returns a flat [x0,z0, x1,z1, x2,z2, ...] list, winding preserved.
	 */
	drape(tris: number[]): number[] {
		const { x0, z0, step } = this.t;
		const out: number[] = [];
		for (let k = 0; k < tris.length; k += 6) {
			const tri: Vec2[] = [[tris[k], tris[k + 1]], [tris[k + 2], tris[k + 3]], [tris[k + 4], tris[k + 5]]];
			const xs = tri.map((p) => (p[0] - x0) / step), zs = tri.map((p) => (p[1] - z0) / step);
			const i0 = Math.floor(Math.min(...xs)), i1 = Math.floor(Math.max(...xs));
			const j0 = Math.floor(Math.min(...zs)), j1 = Math.floor(Math.max(...zs));
			if (i0 === i1 && j0 === j1) {
				// One cell: only the diagonal can cut it.
				emitHalves(tri, i0, j0, x0, z0, step, out);
				continue;
			}
			for (let i = i0; i <= i1; i++)
				for (let j = j0; j <= j1; j++) {
					const cx0 = x0 + i * step, cz0 = z0 + j * step;
					let poly = tri;
					poly = clipHalf(poly, 1, 0, -cx0);
					poly = clipHalf(poly, -1, 0, cx0 + step);
					poly = clipHalf(poly, 0, 1, -cz0);
					poly = clipHalf(poly, 0, -1, cz0 + step);
					if (poly.length >= 3) emitHalves(poly, i, j, x0, z0, step, out);
				}
		}
		return out;
	}
}

/** Keep the part of a convex polygon where a·x + b·z + c ≥ 0. */
function clipHalf(poly: Vec2[], a: number, b: number, c: number): Vec2[] {
	const out: Vec2[] = [];
	for (let i = 0; i < poly.length; i++) {
		const p = poly[i], q = poly[(i + 1) % poly.length];
		const dp = a * p[0] + b * p[1] + c, dq = a * q[0] + b * q[1] + c;
		if (dp >= 0) out.push(p);
		if ((dp >= 0) !== (dq >= 0)) {
			const t = dp / (dp - dq);
			out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
		}
	}
	return out;
}

/** Split a convex polygon inside cell (i,j) by the cell diagonal and fan-triangulate both halves. */
function emitHalves(poly: Vec2[], i: number, j: number, x0: number, z0: number, step: number, out: number[]) {
	const cx = x0 + i * step, cz = z0 + j * step;
	// Diagonal through (cx,cz)-(cx+s,cz+s): fx - fz = 0.
	for (const s of [1, -1]) {
		const half = clipHalf(poly, s, -s, s * (cz - cx));
		for (let k = 1; k + 1 < half.length; k++) {
			const area = (half[k][0] - half[0][0]) * (half[k + 1][1] - half[0][1]) - (half[k][1] - half[0][1]) * (half[k + 1][0] - half[0][0]);
			if (Math.abs(area) < 1e-4) continue;
			out.push(half[0][0], half[0][1], half[k][0], half[k][1], half[k + 1][0], half[k + 1][1]);
		}
	}
}

/** Insert points so no segment is longer than `max` metres (ribbons follow the ground between them). */
export function densify(pts: Vec2[], max = 6): Vec2[] {
	const out: Vec2[] = [pts[0]];
	for (let i = 1; i < pts.length; i++) {
		const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
		const n = Math.ceil(Math.hypot(bx - ax, bz - az) / max);
		for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, az + ((bz - az) * k) / n]);
	}
	return out;
}

// ---------------------------------------------------------------- GPU side

export const terrainUniforms = {
	uTerrain: { value: null as THREE.Texture | null },
	uTerrainGrid: { value: new THREE.Vector4() },
	/** World metres per screen pixel (orthographic camera), for the minimum-width rule below. */
	uPixel: { value: 1 }
};

/**
 * Sub-pixel geometry (lamp posts, poles, people) flickers as the camera moves: it lands on a
 * pixel centre in one frame and misses it in the next. Materials marked with `thin(mat, w)`
 * are widened on the GPU so they never get narrower than about one pixel.
 */
export function thin<M extends THREE.Material>(mat: M, halfWidth: number, uniform = false): M {
	mat.defines = { ...mat.defines, [uniform ? 'THIN_ALL' : 'THIN_W']: halfWidth.toFixed(3) };
	return mat;
}

/**
 * How an object follows the ground:
 * - vertex:   every vertex sits on the terrain (ground polygons, ribbons) and takes its normal
 * - instance: each instance is lifted by the height under its origin (props, agents)
 * - anchor:   lifted by the height under the `aAnchor` attribute (merged buildings: one per building)
 * - none:     placed on the CPU already
 */
export type TerrainMode = 'vertex' | 'instance' | 'anchor' | 'none';
const MODE_ID: Record<TerrainMode, number> = { none: 0, vertex: 1, instance: 2, anchor: 3 };

const GLSL = /* glsl */ `
uniform sampler2D uTerrain;
uniform vec4 uTerrainGrid;
float terrainH(vec2 p) {
	ivec2 size = textureSize(uTerrain, 0);
	vec2 g = clamp((p - uTerrainGrid.xy) / uTerrainGrid.z, vec2(0.0), vec2(size) - 1.001);
	ivec2 i = ivec2(floor(g));
	vec2 f = g - vec2(i);
	float h00 = texelFetch(uTerrain, i, 0).r;
	float h11 = texelFetch(uTerrain, i + ivec2(1, 1), 0).r;
	if (f.x >= f.y) {
		float h10 = texelFetch(uTerrain, i + ivec2(1, 0), 0).r;
		return h00 + (h10 - h00) * f.x + (h11 - h10) * f.y;
	}
	float h01 = texelFetch(uTerrain, i + ivec2(0, 1), 0).r;
	return h00 + (h11 - h01) * f.x + (h01 - h00) * f.y;
}
vec3 terrainN(vec2 p) {
	float s = uTerrainGrid.z;
	return normalize(vec3(terrainH(p - vec2(s, 0.0)) - terrainH(p + vec2(s, 0.0)), 2.0 * s, terrainH(p - vec2(0.0, s)) - terrainH(p + vec2(0.0, s))));
}
`;

const ORIGIN = /* glsl */ `
#ifdef USE_INSTANCING
	vec2 tOrigin = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
#else
	vec2 tOrigin = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz;
#endif
`;

function patchShader(s: THREE.WebGLProgramParametersWithUniforms, mode: TerrainMode) {
	s.uniforms.uTerrain = terrainUniforms.uTerrain;
	s.uniforms.uTerrainGrid = terrainUniforms.uTerrainGrid;
	s.uniforms.uPixel = terrainUniforms.uPixel;
	const m = MODE_ID[mode];
	const vary = m === 1 ? 'varying vec3 vTerrainN;\n' : '';
	s.vertexShader = s.vertexShader
		.replace('#include <common>', `#include <common>\nuniform float uPixel;\n${GLSL}${vary}${m === 3 ? 'attribute vec2 aAnchor;\n' : ''}`)
		.replace(
			'#include <begin_vertex>',
			`#include <begin_vertex>
			#ifdef THIN_W
				transformed.xz *= max(1.0, uPixel * 0.55 / THIN_W);
			#endif
			#ifdef THIN_ALL
				transformed *= max(1.0, uPixel * 0.6 / THIN_ALL);
			#endif
			float tH = 0.0;
			${
				m === 1
					? `vec2 tP = (modelMatrix * vec4(transformed, 1.0)).xz; tH = terrainH(tP); vTerrainN = terrainN(tP);`
					: m === 2
						? `${ORIGIN} tH = terrainH(tOrigin);`
						: `tH = terrainH((modelMatrix * vec4(aAnchor.x, 0.0, aAnchor.y, 1.0)).xz);`
			}`
		)
		.replace(
			'#include <project_vertex>',
			`vec4 mvPosition = vec4(transformed, 1.0);
			#ifdef USE_INSTANCING
				mvPosition = instanceMatrix * mvPosition;
			#endif
			mvPosition = modelMatrix * mvPosition;
			mvPosition.y += tH;
			mvPosition = viewMatrix * mvPosition;
			gl_Position = projectionMatrix * mvPosition;`
		)
		.replace(
			'#include <worldpos_vertex>',
			`#if defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0
				vec4 worldPosition = vec4(transformed, 1.0);
				#ifdef USE_INSTANCING
					worldPosition = instanceMatrix * worldPosition;
				#endif
				worldPosition = modelMatrix * worldPosition;
				worldPosition.y += tH;
			#endif`
		);
	if (m === 1) {
		// Ground layers are flat sheets; their shading normal is the terrain's.
		s.vertexShader = s.vertexShader.replace(
			'#include <defaultnormal_vertex>',
			`objectNormal = terrainN((modelMatrix * vec4(position, 1.0)).xz);\n#include <defaultnormal_vertex>`
		);
		s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${vary}`);
	}
}

const patched = new WeakMap<THREE.Material, TerrainMode>();

function patchMaterial<M extends THREE.Material>(mat: M, mode: TerrainMode): M {
	const had = patched.get(mat);
	if (had === mode) return mat;
	if (had) mat = mat.clone(); // shared by objects that follow the ground differently
	const prev = mat.onBeforeCompile.bind(mat);
	const prevKey = mat.customProgramCacheKey.bind(mat);
	mat.onBeforeCompile = (s, r) => {
		prev(s, r);
		patchShader(s, mode);
	};
	mat.customProgramCacheKey = () => `${prevKey()}|terrain-${mode}`;
	if (mode === 'vertex') mat.defines = { ...mat.defines, TERRAIN_N: '' };
	patched.set(mat, mode);
	return mat;
}

const depthMats = new Map<TerrainMode, THREE.MeshDepthMaterial>();

/** Make every mesh under `root` follow the terrain. Call once after building a layer. */
export function applyTerrain(root: THREE.Object3D, terrain: Terrain) {
	terrainUniforms.uTerrain.value = terrain.texture;
	terrainUniforms.uTerrainGrid.value.copy(terrain.grid);
	root.traverse((o) => {
		const mesh = o as THREE.Mesh;
		if (!mesh.isMesh) return;
		let mode: TerrainMode = (o.userData.terrain as TerrainMode | undefined) ?? ((o as THREE.InstancedMesh).isInstancedMesh ? 'instance' : 'vertex');
		for (let p = o.parent; p && mode !== 'none'; p = p.parent) if (p.userData.terrain === 'none') mode = 'none';
		if (mode === 'none') return;
		mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => patchMaterial(m, mode)) : patchMaterial(mesh.material, mode);
		if (mesh.castShadow) {
			let d = depthMats.get(mode);
			if (!d) depthMats.set(mode, (d = patchMaterial(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), mode)));
			mesh.customDepthMaterial = d;
		}
	});
}
