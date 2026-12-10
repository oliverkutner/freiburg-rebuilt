import * as THREE from 'three';
import { centroid, toRing } from '#lib/engine/geo.ts';
import { hex, roofColor, wallColor } from '#lib/engine/palette.ts';
import { hashString } from '#lib/engine/rng.ts';
import type { Prop, Vec2 } from '#lib/engine/types.ts';
import { STYLE } from '#lib/engine/types.ts';
import type { Universe } from '#lib/engine/universe.ts';
import { EXPLORED_GLSL, exploredUniforms } from './explored';
import { FlatPolys, Ribbons, type RibbonTarget } from './ground';
import { createTrees } from './props';
import { densify } from './terrain';
import { weatherUniforms } from './weather';

const signed = (r: Vec2[]) => {
	let s = 0;
	for (let i = 0; i < r.length; i++) {
		const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length];
		s += x1 * z2 - x2 * z1;
	}
	return s;
};

/** Static, non-shadow-casting building mesh for the fog-blurred context ring (no animation or window shader). */
function buildContextBuildings(u: Universe) {
	const P: number[] = [], N: number[] = [], C: number[] = [], AN: number[] = [];
	const FOOTING = 5;
	for (const b of u.context.buildings) {
		const ring = toRing(b.poly);
		if (ring.length < 3) continue;
		const outer = signed(ring) < 0 ? ring : [...ring].reverse();
		const c = centroid(outer);
		const style = b.historic ? STYLE.historic : STYLE.modern;
		const r = (hashString(b.id) % 1000) / 1000;
		const wc = wallColor(style, r);
		const rc = roofColor(style, (r * 7.31) % 1, b.roofH > 0);
		const h = b.h + b.roofH * 0.45;
		const push = (x: number, y: number, z: number, nx: number, ny: number, nz: number, col: [number, number, number]) => {
			P.push(x, y, z);
			N.push(nx, ny, nz);
			C.push(col[0], col[1], col[2]);
			AN.push(c[0], c[1]);
		};
		for (let i = 0; i < outer.length; i++) {
			const [ax, az] = outer[i], [bx, bz] = outer[(i + 1) % outer.length];
			const len = Math.hypot(bx - ax, bz - az);
			if (len < 0.1) continue;
			const nx = -(bz - az) / len, nz = (bx - ax) / len;
			push(ax, -FOOTING, az, nx, 0, nz, wc);
			push(bx, -FOOTING, bz, nx, 0, nz, wc);
			push(bx, h, bz, nx, 0, nz, wc);
			push(ax, -FOOTING, az, nx, 0, nz, wc);
			push(bx, h, bz, nx, 0, nz, wc);
			push(ax, h, az, nx, 0, nz, wc);
		}
		const contour = outer.map(([x, z]) => new THREE.Vector2(x, z));
		for (const [ia, ib, ic] of THREE.ShapeUtils.triangulateShape(contour, [])) {
			const a = outer[ia], bb = outer[ib], cc = outer[ic];
			const up = (bb[1] - a[1]) * (cc[0] - a[0]) - (bb[0] - a[0]) * (cc[1] - a[1]) > 0;
			for (const p of up ? [a, bb, cc] : [a, cc, bb]) push(p[0], h, p[1], 0, 1, 0, rc);
		}
	}
	const geo = new THREE.BufferGeometry();
	geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(P), 3));
	geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(N), 3));
	geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(C), 3));
	geo.setAttribute('aAnchor', new THREE.BufferAttribute(new Float32Array(AN), 2));
	const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }));
	mesh.castShadow = false;
	mesh.receiveShadow = false;
	mesh.userData.terrain = 'anchor';
	return mesh;
}

type RGB = [number, number, number];
const GREEN: Record<string, RGB> = {
	park: hex('#b3cc8c'), grass: hex('#bdd39a'), garden: hex('#acc785'), playground: hex('#c9d9a2'), cemetery: hex('#aac38a'),
	recreation_ground: hex('#bdd39a'), meadow: hex('#c2d69d'), scrub: hex('#a3c07d'), wood: hex('#97b674'), forest: hex('#97b674'),
	vineyard: hex('#c4cf94'), allotments: hex('#bcd197'), village_green: hex('#bdd39a')
};

/** Discard the parts of a context ground layer that lie on the explored island. */
function outsideOnly(m: THREE.Material, key: string) {
	const prev = m.onBeforeCompile.bind(m);
	m.onBeforeCompile = (s, r) => {
		prev(s, r);
		s.uniforms.uExplored = exploredUniforms.uExplored;
		s.uniforms.uExploredGrid = exploredUniforms.uExploredGrid;
		s.vertexShader = s.vertexShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vCtxXZ;')
			.replace('#include <begin_vertex>', '#include <begin_vertex>\nvCtxXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
		s.fragmentShader = s.fragmentShader
			.replace('#include <common>', `#include <common>\nvarying vec2 vCtxXZ;\n${EXPLORED_GLSL}`)
			.replace('#include <color_fragment>', '#include <color_fragment>\nif (texture2D(uExplored, (vCtxXZ - uExploredGrid.xy) * uExploredGrid.zw).r < 0.0) discard;');
	};
	m.customProgramCacheKey = () => `ctx-${key}`;
	return m;
}

const groundMat = (key: string, extra: THREE.MeshStandardMaterialParameters = {}) => {
	const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2, ...extra });
	if (key === 'green') {
		m.onBeforeCompile = (s) => {
			s.uniforms.uSeason = weatherUniforms.uSeason;
			s.uniforms.uSnow = weatherUniforms.uSnow;
			s.uniforms.uRain = weatherUniforms.uRain;
			s.fragmentShader = s.fragmentShader
				.replace('#include <common>', '#include <common>\nuniform float uSeason;\nuniform float uSnow;\nuniform float uRain;')
				.replace(
					'#include <color_fragment>',
					`#include <color_fragment>
					if (uSeason < 0.5) diffuseColor.rgb *= vec3(0.98, 1.08, 0.92);
					else if (uSeason > 1.5 && uSeason < 2.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.54, 0.42, 0.16), 0.48);
					else if (uSeason >= 2.5) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.48, 0.52, 0.48), 0.52);
					if (uRain > 0.5) diffuseColor.rgb *= 0.86;
					if (uSnow > 0.05) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.88, 0.93), uSnow * 0.72);`
				);
		};
	}
	return outsideOnly(m, `${key}-v2`);
};

/**
 * The city around the explored island, as it is today. Never changes with the system; the fog
 * effect blurs and fades it, like the unsurveyed edge of an old map.
 */
export class ContextLayer {
	readonly group = new THREE.Group();

	constructor(
		u: Universe,
		ribbonMaterial: (bias?: number, kind?: 'plain' | 'water') => THREE.Material,
		waterPoolMat?: () => THREE.Material
	) {
		const c = u.context;
		const buildings = buildContextBuildings(u);

		// Ground: parks and forest (stratified by kind so overlapping OSM polygons never z-fight), water, then streets on top.
		const greenY = (kind: string, i: number) =>
			0.015 + (kind === 'forest' || kind === 'wood' ? 0 : kind === 'scrub' || kind === 'meadow' || kind === 'vineyard' || kind === 'recreation_ground' || kind === 'park' ? 1 : 2) * 0.006 + (i % 5) * 0.0006;
		const green = new FlatPolys(c.green.map((g, i) => ({ ring: toRing(g.poly), id: `cg${i}`, y: greenY(g.kind, i) })), 0.02, u.radius, groundMat('green'));
		const gc = c.green.map((g) => GREEN[g.kind] ?? GREEN.grass);
		green.transition(gc, gc, true);
		green.update(0);

		const pools = c.water.filter((w) => w.poly);
		const waterMat = waterPoolMat ? outsideOnly(waterPoolMat(), 'water-pool') : groundMat('water', { polygonOffsetUnits: -4 });
		const water = new FlatPolys(pools.map((w, i) => ({ ring: toRing(w.poly!), id: `cw${i}` })), 0.038, u.radius, waterMat);
		const wc = pools.map(() => hex('#8fc6cf'));
		water.transition(wc, wc, true);
		water.update(0);

		const isClosedLoop = (pts?: number[]) =>
			!!pts && pts.length >= 6 && Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]) < 0.5;
		const lines = (list: { w?: number; pts?: number[] }[], color: RGB, y: number, minW = 0, bias = 3, kind: 'plain' | 'water' = 'plain') => {
			const keep = list.filter((l) => l.pts && l.pts.length >= 4);
			const rib = new Ribbons(keep.map((l) => densify(toRing(l.pts!))), u.radius, ribbonMaterial(bias, kind));
			const t: RibbonTarget[] = keep.map((l) => ({ width: Math.max(l.w ?? 3, minW), color, y }));
			rib.transition(t, t, true);
			rib.update(0);
			return rib.mesh;
		};
		const streams = lines(c.water.filter((w) => w.pts && !isClosedLoop(w.pts)), hex('#8fc6cf'), 0.036, 3, 2, 'water');
		const roads = lines(c.roads, hex('#c3c0ba'), 0.07, 0, 3);
		const trams = lines(c.trams.map((pts) => ({ w: 2.8, pts })), hex('#d3cbbd'), 0.085, 0, 4);

		// Street trees, for texture.
		const treeLayer = createTrees(u.radius, true, Math.max(1, c.trees.length / 2));
		const trees: Prop[] = [];
		for (let i = 0; i < c.trees.length; i += 2) {
			const id = `ct${i}`;
			trees.push({ id, x: c.trees[i], z: c.trees[i + 1], rot: (hashString(id) % 628) / 100, s: 0.8 + ((hashString(id) >> 8) % 40) / 100, c: hashString(id) % 5 });
		}
		treeLayer.transition(trees, trees, true);
		treeLayer.update(0);

		this.group.add(buildings, green.mesh, water.mesh, streams, roads, trams, treeLayer.group);
		this.group.userData.layer = 'context';
	}
}

