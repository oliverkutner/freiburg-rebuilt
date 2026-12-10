import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Prop } from '#lib/engine/types.ts';
import { sharedUniforms } from './facade';
import { delayFor, easeInOut, localT, TRANSITION_SECONDS } from './transition';
import { thin } from './terrain';
import { weatherUniforms } from './weather';

export interface PropPart {
	geometry: THREE.BufferGeometry;
	material: THREE.Material;
	/** Colours by prop.c; omit to keep the material colour. */
	palette?: THREE.Color[];
	castShadow?: boolean;
}

/** One kind of prop (tree, car, lamp…) as instanced meshes that grow and shrink between states. */
export class PropLayer {
	readonly group = new THREE.Group();
	private meshes: THREE.InstancedMesh[] = [];
	private union: { a?: Prop; b?: Prop; delay: number }[] = [];
	private elapsed = Infinity;
	private dirty = false;
	private m = new THREE.Matrix4();
	private q = new THREE.Quaternion();
	private v = new THREE.Vector3();
	private sc = new THREE.Vector3();
	private up = new THREE.Vector3(0, 1, 0);

	constructor(
		private parts: PropPart[],
		private capacity: number,
		private radius: number,
		/** Maps prop.s to an instance scale; fences stretch along x instead of scaling uniformly. */
		private stretch = false
	) {
		for (const p of parts) {
			const mesh = new THREE.InstancedMesh(p.geometry, p.material, capacity);
			mesh.count = 0;
			mesh.castShadow = p.castShadow ?? true;
			mesh.receiveShadow = true;
			mesh.frustumCulled = false;
			mesh.userData.terrain = 'instance';
			mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
			if (p.palette) mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
			this.meshes.push(mesh);
			this.group.add(mesh);
		}
	}

	transition(from: Prop[], to: Prop[], instant = false) {
		const map = new Map<string, { a?: Prop; b?: Prop; delay: number }>();
		for (const a of from) map.set(a.id, { a, delay: 0 });
		for (const b of to) {
			const e = map.get(b.id);
			if (e) e.b = b; else map.set(b.id, { b, delay: 0 });
		}
		this.union = [...map.values()].slice(0, this.capacity);
		for (const e of this.union) {
			const p = (e.b ?? e.a)!;
			e.delay = delayFor([p.x, p.z], this.radius, p.id);
		}
		this.meshes.forEach((mesh, k) => {
			mesh.count = this.union.length;
			const pal = this.parts[k].palette;
			if (pal) this.union.forEach((e, i) => mesh.setColorAt(i, pal[(e.b ?? e.a)!.c % pal.length]));
			if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
		});
		this.elapsed = instant ? TRANSITION_SECONDS + 1 : 0;
		this.dirty = true;
	}

	update(dt: number) {
		if (!this.dirty) return;
		this.elapsed += dt;
		const done = this.elapsed >= TRANSITION_SECONDS + 0.05;
		const el = done ? TRANSITION_SECONDS + 1 : this.elapsed;
		this.union.forEach((e, i) => {
			const t = easeInOut(localT(el, e.delay));
			const a = e.a, b = e.b;
			const p = (b ?? a)!;
			const rot = p.rot;
			let x = p.x, z = p.z, s = p.s, k = 1;
			if (a && b) {
				x = a.x + (b.x - a.x) * t; z = a.z + (b.z - a.z) * t; s = a.s + (b.s - a.s) * t;
			} else k = a ? 1 - t : t;
			this.q.setFromAxisAngle(this.up, rot);
			if (this.stretch) this.sc.set(s * Math.max(k, 0.0001), Math.max(k, 0.0001), Math.max(k, 0.0001));
			else this.sc.setScalar(Math.max(s * k, 0.0001));
			this.m.compose(this.v.set(x, 0, z), this.q, this.sc);
			for (const mesh of this.meshes) mesh.setMatrixAt(i, this.m);
		});
		for (const mesh of this.meshes) mesh.instanceMatrix.needsUpdate = true;
		if (done) this.dirty = false;
	}
}

const std = (color: string, opts: THREE.MeshStandardMaterialParameters = {}) =>
	new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...opts });
const pal = (...c: string[]) => c.map((h) => new THREE.Color(h));

export const lampHeadMaterial = std('#fff4d6', { emissive: new THREE.Color('#ffd28a'), emissiveIntensity: 0 });

/** Soft additive warm golden ground pool under streetlamps at Golden Hour and Night (0 cost in daylight). */
function lampPoolMaterial() {
	const m = new THREE.MeshBasicMaterial({
		color: '#ffbe66',
		transparent: true,
		opacity: 0.42,
		blending: THREE.AdditiveBlending,
		depthWrite: false,
		polygonOffset: true,
		polygonOffsetFactor: -5,
		polygonOffsetUnits: -10
	});
	m.onBeforeCompile = (s) => {
		s.uniforms.uNight = sharedUniforms.uNight;
		s.vertexShader = s.vertexShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vPoolUv;')
			.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPoolUv = uv * 2.0 - 1.0;');
		s.fragmentShader = s.fragmentShader
			.replace('#include <common>', '#include <common>\nuniform float uNight;\nvarying vec2 vPoolUv;')
			.replace(
				'#include <dithering_fragment>',
				`float r2 = dot(vPoolUv, vPoolUv);
				if (uNight < 0.04 || r2 > 1.0) discard;
				float glow = pow(1.0 - r2, 2.2) * uNight;
				gl_FragColor.rgb *= glow * 0.85;
				gl_FragColor.a *= glow;
				#include <dithering_fragment>`
			);
	};
	m.customProgramCacheKey = () => 'lamp-pool-v1';
	return m;
}

/** Seasonal foliage shader for instanced trees: Spring blossoms, Summer greens, Autumn Black Forest amber/gold, Winter frosted evergreens + snow caps. */
function treeCrownMaterial(lite: boolean) {
	const m = std('#ffffff', { flatShading: true });
	m.onBeforeCompile = (s) => {
		s.uniforms.uSeason = weatherUniforms.uSeason;
		s.uniforms.uSnow = weatherUniforms.uSnow;
		s.uniforms.uRain = weatherUniforms.uRain;
		s.vertexShader = s.vertexShader
			.replace('#include <common>', '#include <common>\nvarying float vCrownTop;\nvarying float vTreeSeed;')
			.replace(
				'#include <begin_vertex>',
				`#include <begin_vertex>
				vCrownTop = smoothstep(6.2, 10.2, position.y);
				#ifdef USE_INSTANCING
					vTreeSeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
				#else
					vTreeSeed = 0.5;
				#endif`
			);
		s.fragmentShader = s.fragmentShader
			.replace('#include <common>', '#include <common>\nuniform float uSeason;\nuniform float uSnow;\nuniform float uRain;\nvarying float vCrownTop;\nvarying float vTreeSeed;')
			.replace(
				'#include <color_fragment>',
				`#include <color_fragment>
				// Spring (uSeason < 0.5): bright tender spring greens + ~22% cherry/magnolia blossom-pink crowns.
				if (uSeason < 0.5) {
					vec3 springGreen = diffuseColor.rgb * vec3(1.06, 1.12, 0.94);
					vec3 blossom = mix(vec3(0.86, 0.62, 0.70), vec3(0.95, 0.80, 0.84), vCrownTop);
					diffuseColor.rgb = mix(springGreen, blossom, step(0.78, vTreeSeed));
				} else if (uSeason > 1.5 && uSeason < 2.5) {
					// Autumn: warm Black Forest mosaic of burnt amber, golden ochre, russet copper, and evergreen conifers.
					vec3 gold = vec3(0.66, 0.42, 0.08);
					vec3 amber = vec3(0.58, 0.24, 0.06);
					vec3 russet = vec3(0.46, 0.14, 0.05);
					vec3 pine = vec3(0.14, 0.24, 0.12);
					vec3 aut = vTreeSeed < 0.30 ? gold : vTreeSeed < 0.58 ? amber : vTreeSeed < 0.78 ? russet : pine;
					diffuseColor.rgb = mix(diffuseColor.rgb, aut, 0.88);
				} else if (uSeason >= 2.5) {
					// Winter: cool frosted pine-slate conifers & crisp pale-silver winter crowns.
					vec3 winterTone = mix(vec3(0.18, 0.25, 0.20), vec3(0.42, 0.44, 0.42), step(0.52, vTreeSeed));
					diffuseColor.rgb = mix(diffuseColor.rgb, winterTone, 0.78);
				}
				if (uRain > 0.5) diffuseColor.rgb *= 0.84;
				if (uSnow > 0.05) {
					float cap = mix(0.28, 0.88, vCrownTop) * uSnow;
					diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.88, 0.94), cap);
				}`
			);
	};
	m.customProgramCacheKey = () => `tree-crown-v1-${lite ? 'lite' : 'full'}`;
	return m;
}

/**
 * Trees. `lite` is for the blurred context city: one 20-triangle blob, no shadow, instead of
 * four subdivided blobs (320 triangles); there are thousands of them and nobody sees the detail.
 */
export function createTrees(radius: number, lite = false, capacity = 6000) {
	const trunk = new THREE.CylinderGeometry(0.3, 0.42, 4.2, lite ? 4 : 5).translate(0, 2.1, 0);
	const crown = lite
		? new THREE.IcosahedronGeometry(4.3, 0).translate(0, 7.8, 0)
		: mergeGeometries([
				new THREE.IcosahedronGeometry(3.6, 1).translate(0, 7.6, 0),
				new THREE.IcosahedronGeometry(2.7, 1).translate(1.9, 6.3, 0.9),
				new THREE.IcosahedronGeometry(2.6, 1).translate(-1.7, 6.6, -1.0),
				new THREE.IcosahedronGeometry(2.3, 1).translate(0.3, 9.6, -0.4)
			]);
	return new PropLayer(
		[
			{ geometry: trunk, material: thin(std('#7a5c46'), 0.4), castShadow: !lite },
			{ geometry: crown, material: treeCrownMaterial(lite), palette: pal('#8fb36a', '#7ea65a', '#a3c27a', '#6e9a52', '#b4cc86', '#99b86c'), castShadow: !lite }
		],
		capacity, radius
	);
}

export function createPropKinds(radius: number, accent: () => string) {
	const trees = createTrees(radius);

	const carBody = new THREE.BoxGeometry(1.7, 0.75, 4.3).translate(0, 0.55, 0);
	const carCabin = new THREE.BoxGeometry(1.5, 0.6, 2.3).translate(0, 1.2, -0.2);
	const car = mergeGeometries([carBody, carCabin]);
	const carPalette = pal('#f4f2ee', '#e2573a', '#c9cfd4', '#e9b44c', '#8fa8c0', '#f0ede6', '#d8d3c9', '#6f7a83');
	const parked = new PropLayer([{ geometry: car, material: std('#ffffff', { roughness: 0.5 }), palette: carPalette }], 8000, radius);

	const lamps = new PropLayer(
		[
			{ geometry: new THREE.CylinderGeometry(0.08, 0.1, 5.5, 4).translate(0, 2.75, 0), material: thin(std('#3c3f44'), 0.1) },
			{ geometry: new THREE.BoxGeometry(0.5, 0.25, 0.9).translate(0, 5.6, 0.35), material: lampHeadMaterial, castShadow: false },
			{
				geometry: new THREE.PlaneGeometry(9.0, 9.0).rotateX(-Math.PI / 2).translate(0, 0.18, 0.35),
				material: lampPoolMaterial(),
				castShadow: false
			}
		],
		4000, radius
	);

	const cameras = new PropLayer(
		[
			{ geometry: new THREE.CylinderGeometry(0.1, 0.12, 5, 4).translate(0, 2.5, 0), material: thin(std('#4a4d52'), 0.12) },
			{ geometry: new THREE.BoxGeometry(0.35, 0.35, 0.9).translate(0, 5, 0.45), material: std('#e9e9e4', { emissive: new THREE.Color('#ff3b30'), emissiveIntensity: 0.4 }) }
		],
		1500, radius
	);

	// Slight below-ground footing (-0.8 m..+1.7 m) keeps ≤10 m segments grounded across gentle park slopes.
	const fences = new PropLayer(
		[{ geometry: new THREE.BoxGeometry(1, 2.5, 0.08).translate(0, 0.45, 0), material: std('#5a5f66', { metalness: 0.4, roughness: 0.5 }), castShadow: false }],
		6000, radius, true
	);

	const bannerMat = thin(std('#e2573a', { side: THREE.DoubleSide }), 0.6);
	const banners = new PropLayer(
		[
			{ geometry: new THREE.CylinderGeometry(0.07, 0.07, 11, 4).translate(0, 5.5, 0), material: thin(std('#d9d6cf', { metalness: 0.5 }), 0.07) },
			{ geometry: new THREE.PlaneGeometry(1.6, 4.5).translate(0, 8, 0).rotateY(Math.PI / 2), material: bannerMat }
		],
		600, radius
	);
	const setAccent = () => bannerMat.color.set(accent());

	return { trees, parked, lamps, cameras, fences, banners, setAccent };
}
