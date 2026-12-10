import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pointInPoly, principalAxis } from '#lib/engine/geo.ts';
import type { Vec2 } from '#lib/engine/types.ts';
import type { Universe } from '#lib/engine/universe.ts';
import { sharedUniforms } from './facade';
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

function boxGeo(w: number, h: number, d: number, x = 0, y = 0, z = 0) {
	return new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z);
}

function prismGeo(r0: number, r1: number, h: number, sides: number, x = 0, y = 0, z = 0, rot = Math.PI / sides) {
	return new THREE.CylinderGeometry(r1, r0, h, sides).rotateY(rot).translate(x, y + h / 2, z);
}

function gableGeo(len: number, width: number, h: number, x = 0, y = 0, z = 0) {
	const s = new THREE.Shape([new THREE.Vector2(-width / 2, 0), new THREE.Vector2(width / 2, 0), new THREE.Vector2(0, h)]);
	return new THREE.ExtrudeGeometry(s, { depth: len, bevelEnabled: false }).rotateY(Math.PI / 2).translate(x - len / 2, y, z);
}

function beamGeo(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, d = w) {
	const dir = new THREE.Vector3(bx - ax, by - ay, bz - az);
	const len = dir.length();
	const g = new THREE.BoxGeometry(w, len, d);
	g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, dir.normalize()));
	g.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
	return g;
}

/**
 * Wiwilíbrücke ("Blaue Brücke", Max Meckel, 1886): iconic 168 m vivid cobalt-blue riveted 5-span
 * steel arched lattice truss pedestrian & bicycle bridge spanning the Hauptbahnhof railway tracks.
 */
function createWiwiliBridge(terrain: Terrain) {
	const g = new THREE.Group();
	// Real OSM bridge endpoints across the Hauptbahnhof rail corridor.
	const east: Vec2 = [-654.6, -84.5];
	const west: Vec2 = [-804.4, -161.1];
	const dx = west[0] - east[0], dz = west[1] - east[1];
	const len = Math.hypot(dx, dz);
	const mx = (east[0] + west[0]) / 2, mz = (east[1] + west[1]) / 2;
	const yaw = Math.atan2(-dz, dx); // local +X runs east → west across the tracks
	const trackGround = Math.min(terrain.heightAt(mx, mz), terrain.heightAt(east[0], east[1]), terrain.heightAt(west[0], west[1]));
	const deckY = trackGround + 6.8; // clears 4.3 m trains cleanly
	const W = 10.3;

	const blue: THREE.BufferGeometry[] = [];
	const deck: THREE.BufferGeometry[] = [];
	const stone: THREE.BufferGeometry[] = [];
	const lamp: THREE.BufferGeometry[] = [];

	// Main elevated bridge deck slab & side curbs.
	deck.push(boxGeo(len, 0.55, W - 0.8, 0, -0.55, 0));
	blue.push(boxGeo(len + 1, 0.85, 0.35, 0, -0.75, -W / 2), boxGeo(len + 1, 0.85, 0.35, 0, -0.75, W / 2));

	// Five unequal riveted arched steel lattice truss spans (matching the real 5-bay structure).
	const spanFracs = [0, 0.16, 0.40, 0.64, 0.84, 1.0];
	const trussZ = [-W / 2 + 0.15, W / 2 - 0.15];
	for (let sp = 0; sp < 5; sp++) {
		const x0 = -len / 2 + spanFracs[sp] * len;
		const x1 = -len / 2 + spanFracs[sp + 1] * len;
		const spanL = x1 - x0;
		const bays = Math.max(6, Math.round(spanL / 4.2));
		const archH = 2.6 + (spanL / 40) * 3.4; // taller arches on wider main track spans

		// Stone/steel pier at interior span junctions (reaches 9 m down below deck into ground).
		if (sp > 0) {
			stone.push(boxGeo(2.2, 9.5, W + 1.4, x0, -9.8, 0));
			blue.push(boxGeo(1.1, 2.2, W + 0.4, x0, -0.4, 0));
			// Historic arched overhead portal frame at each pier.
			blue.push(
				beamGeo(x0, 0, -W / 2 + 0.15, x0, 5.2, -W / 2 + 0.15, 0.38, 0.38),
				beamGeo(x0, 0, W / 2 - 0.15, x0, 5.2, W / 2 - 0.15, 0.38, 0.38),
				beamGeo(x0, 5.1, -W / 2 + 0.15, x0, 5.1, W / 2 - 0.15, 0.36, 0.42)
			);
		}

		for (const sz of trussZ) {
			for (let b = 0; b < bays; b++) {
				const t0 = b / bays, t1 = (b + 1) / bays;
				const bx0 = x0 + t0 * spanL, bx1 = x0 + t1 * spanL;
				const y0 = 1.3 + Math.sin(t0 * Math.PI) * archH;
				const y1 = 1.3 + Math.sin(t1 * Math.PI) * archH;
				// Curved parabolic upper chord, vertical posts, and X-diagonal lattice bracing.
				blue.push(beamGeo(bx0, y0, sz, bx1, y1, sz, 0.28, 0.28));
				blue.push(beamGeo(bx0, 0, sz, bx0, y0, sz, 0.2, 0.2));
				blue.push(beamGeo(bx0, 0, sz, bx1, y1, sz, 0.14, 0.14));
				blue.push(beamGeo(bx1, 0, sz, bx0, y0, sz, 0.14, 0.14));
				// Handrail bar at pedestrian height.
				blue.push(beamGeo(bx0, 1.15, sz, bx1, 1.15, sz, 0.1, 0.1));
			}
			// Overhead sway bracing on the central tall bays.
			if (sz === trussZ[0] && archH > 4.2) {
				for (const frac of [0.35, 0.5, 0.65]) {
					const bx = x0 + frac * spanL;
					const by = 1.3 + Math.sin(frac * Math.PI) * archH;
					blue.push(beamGeo(bx, by, trussZ[0], bx, by, trussZ[1], 0.24, 0.24));
				}
			}
		}
		// Historic bridge lamp globes mounted along the piers & mid-spans.
		for (const sz of trussZ) {
			const lx = (x0 + x1) / 2;
			blue.push(beamGeo(lx, 0, sz, lx, 3.6, sz, 0.12, 0.12));
			lamp.push(new THREE.SphereGeometry(0.28, 8, 6).translate(lx, 3.85, sz));
		}
	}

	// Sloping sandstone masonry abutment ramps descending cleanly onto the east & west street levels.
	for (const side of [-1, 1]) {
		const ax = side * (len / 2);
		const rampL = 22;
		const endX = ax + side * rampL;
		stone.push(boxGeo(3.6, 9.5, W + 2.0, ax, -9.5, 0));
		// Sloped ramp deck & masonry retaining walls.
		const rampShape = new THREE.Shape([
			new THREE.Vector2(0, -9.2),
			new THREE.Vector2(rampL, -9.2),
			new THREE.Vector2(rampL, -6.2),
			new THREE.Vector2(0, 0)
		]);
		const rampGeo = new THREE.ExtrudeGeometry(rampShape, { depth: W, bevelEnabled: false }).translate(0, 0, -W / 2);
		if (side < 0) rampGeo.rotateY(Math.PI);
		rampGeo.translate(ax, 0, 0);
		stone.push(rampGeo);
		// Ramp side railings.
		for (const sz of trussZ) blue.push(beamGeo(ax, 1.15, sz, endX, -5.0, sz, 0.12, 0.12));
	}

	mergeBucket(blue, nightLit(mat('#2c68a8', { metalness: 0.35, roughness: 0.45 }), 'accent', 0.85), g);
	mergeBucket(deck, nightLit(mat('#d8d0c2', { roughness: 0.92 }), 'accent', 0.45), g, false);
	mergeBucket(stone, nightLit(mat('#b8aa96', { roughness: 0.9 }), 'facade', 0.65), g);
	mergeBucket(lamp, nightLit(mat('#fff3d1', { emissive: new THREE.Color('#ffd38a'), emissiveIntensity: 0.25 }), 'arcade', 1.6), g, false);

	g.position.set(mx, deckY, mz);
	g.rotation.y = yaw;
	g.userData.terrain = 'none';
	return g;
}

/**
 * Herz-Jesu-Kirche (Stühlinger Kirche, Max Meckel, 1892–1897): Limburg-inspired Rotsandstein
 * Neo-Romanesque / early-Gothic cruciform basilica with twin 62 m front towers aligned on the
 * Wiwilíbrücke sightline, rose window portal, crossing flèche, and polygonal apse.
 */
function createHerzJesuKirche(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	const ax = principalAxis(ring);
	// Orient local +X eastward toward the Wiwilíbrücke (-729, -123) so the twin towers face the bridge!
	const major = ax.major[0] < 0 ? [-ax.major[0], -ax.major[1]] : ax.major;
	const angle = Math.atan2(-major[1], major[0]);
	const y = terrain.heightAt(ax.c[0], ax.c[1]);

	const redStone = nightLit(mat('#b66954'), 'cathedral', 1.2);
	const trim = nightLit(mat('#9d5542'), 'cathedral', 1.1);
	const roof = nightLit(mat('#515f6b'), 'accent', 0.35);
	const dark = nightLit(mat('#36241f'), 'window', 0.85);
	const dial = nightLit(mat('#e7dccb'), 'window', 0.9);

	const G = {
		redStone: [] as THREE.BufferGeometry[],
		trim: [] as THREE.BufferGeometry[],
		roof: [] as THREE.BufferGeometry[],
		dark: [] as THREE.BufferGeometry[],
		dial: [] as THREE.BufferGeometry[]
	};

	const addPinnacle = (x: number, py: number, z: number, r: number, h: number) => {
		G.trim.push(prismGeo(r, r * 0.85, h * 0.45, 4, x, py, z, Math.PI / 4));
		G.roof.push(prismGeo(r * 0.9, 0.06, h * 0.55, 4, x, py + h * 0.45, z, Math.PI / 4));
	};

	// Foundation plinth reaches 3 m below ground.
	G.trim.push(boxGeo(56, 3.2, 26, 0, -3.0, 0));

	// ---- 1. Twin 62 m front bell towers facing Wiwilíbrücke (+X)
	const fx = 21.0;
	for (const s of [-1, 1]) {
		const tz = s * 7.8;
		// Stepped square Rotsandstein shafts (0..38 m) with Romanesque Lombard bandings & belfry arches.
		G.redStone.push(boxGeo(8.4, 24, 8.4, fx, 0, tz));
		G.redStone.push(boxGeo(7.6, 14, 7.6, fx, 24, tz));
		for (const sy of [12, 23.6, 37.6]) G.trim.push(boxGeo(9.0, 0.7, 9.0, fx, sy, tz));
		for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
			G.trim.push(boxGeo(1.4, 38, 1.4, fx + sx * 4.0, 0, tz + sz * 4.0));
			addPinnacle(fx + sx * 4.0, 38, tz + sz * 4.0, 0.72, 6.2);
		}
		// Paired & triple Romanesque arched belfry sound openings on all 4 faces.
		for (const wy of [15.5, 27.5]) {
			for (const o of [-1.6, 0, 1.6]) {
				G.dark.push(boxGeo(8.6, 4.4, 1.0, fx, wy, tz + o));
				G.dark.push(boxGeo(1.0, 4.4, 8.6, fx + o, wy, tz));
			}
		}
		// Triangular gable pediments on all 4 sides of each tower top + tall Rhenish rhombic slate spire to 62 m!
		G.redStone.push(gableGeo(7.4, 7.6, 4.8, fx, 38, tz));
		const gCross = gableGeo(7.4, 7.6, 4.8, 0, 38, 0);
		gCross.rotateY(Math.PI / 2);
		gCross.translate(fx, 0, tz);
		G.redStone.push(gCross);
		G.roof.push(prismGeo(4.8, 0.25, 22.5, 8, fx, 38.5, tz));
		G.trim.push(boxGeo(0.24, 2.4, 0.24, fx, 60.5, tz), boxGeo(1.3, 0.24, 0.24, fx, 61.8, tz));
	}

	// Central portal bay, circular rose window & steep gable between the twin towers (+X).
	G.redStone.push(boxGeo(8.2, 24, 8.6, fx - 0.5, 0, 0));
	G.redStone.push(gableGeo(0.9, 10.2, 9.5, fx + 3.4, 24, 0));
	G.roof.push(gableGeo(8.4, 10.2, 9.5, fx - 0.5, 24, 0));
	G.dark.push(boxGeo(1.4, 7.2, 4.6, fx + 3.4, 0, 0));
	G.trim.push(gableGeo(1.6, 6.4, 4.6, fx + 3.7, 7.2, 0));
	// Rose window above the main portal.
	G.dial.push(new THREE.CylinderGeometry(2.8, 2.8, 0.5, 16).rotateZ(Math.PI / 2).translate(fx + 3.65, 16.5, 0));
	G.dark.push(new THREE.CylinderGeometry(2.1, 2.1, 0.6, 16).rotateZ(Math.PI / 2).translate(fx + 3.72, 16.5, 0));

	// ---- 2. Cruciform Basilica Nave, Side Aisles, Transept & Crossing Flèche
	G.redStone.push(boxGeo(38, 21.5, 12.0, -2, 0, 0));
	G.roof.push(gableGeo(38.6, 12.6, 10.5, -2, 21.5, 0));
	G.redStone.push(boxGeo(34, 11.5, 23.0, -1, 0, 0));
	G.roof.push(gableGeo(34, 23.4, 3.6, -1, 11.5, 0));
	// Projecting transept arms (north & south) with gables and rose windows.
	const trX = -7.5, trSpan = 34.0;
	G.redStone.push(boxGeo(11.0, 21.5, trSpan, trX, 0, 0));
	const trRoof = gableGeo(trSpan + 0.6, 11.6, 10.5, 0, 21.5, 0);
	trRoof.rotateY(Math.PI / 2);
	trRoof.translate(trX, 0, 0);
	G.roof.push(trRoof);
	for (const s of [-1, 1]) {
		const fz = s * (trSpan / 2);
		G.dial.push(new THREE.CylinderGeometry(2.5, 2.5, 0.5, 16).rotateX(Math.PI / 2).translate(trX, 15.8, fz + s * 0.1));
		G.dark.push(new THREE.CylinderGeometry(1.9, 1.9, 0.6, 16).rotateX(Math.PI / 2).translate(trX, 15.8, fz + s * 0.15));
	}
	// Rhythmic Romanesque nave & aisle windows + pilaster buttresses.
	for (let x = -16; x <= 14; x += 6) {
		if (Math.abs(x - trX) < 6) continue;
		for (const s of [-1, 1]) {
			G.trim.push(boxGeo(1.1, 12.2, 1.4, x, 0, s * 11.8));
			G.dark.push(boxGeo(2.2, 5.2, 0.4, x + 3, 3.6, s * 11.6));
			G.dark.push(boxGeo(2.2, 5.4, 0.4, x + 3, 14.5, s * 6.1));
		}
	}
	// Octagonal crossing lantern spire (Limburg-inspired flèche at crossing, 48 m).
	G.redStone.push(prismGeo(4.4, 4.2, 11.0, 8, trX, 25.5, 0));
	G.dark.push(prismGeo(3.6, 3.6, 4.5, 8, trX, 30.5, 0));
	G.roof.push(prismGeo(4.5, 0.18, 12.5, 8, trX, 36.2, 0));

	// ---- 3. Polygonal West Chancel Apse (-X)
	const apseX = -21.5;
	G.redStone.push(prismGeo(6.4, 6.4, 20.5, 8, apseX, 0, 0));
	G.roof.push(prismGeo(6.8, 0.3, 10.2, 8, apseX, 20.5, 0));
	G.redStone.push(prismGeo(10.5, 10.5, 11.0, 10, apseX, 0, 0));
	G.roof.push(prismGeo(10.8, 6.4, 3.2, 10, apseX, 11.0, 0));

	mergeBucket(G.redStone, redStone, g);
	mergeBucket(G.trim, trim, g);
	mergeBucket(G.roof, roof, g);
	mergeBucket(G.dark, dark, g, false);
	mergeBucket(G.dial, dial, g, false);

	g.position.set(ax.c[0], y, ax.c[1]);
	g.rotation.y = angle;
	g.userData.terrain = 'none';
	return g;
}

/**
 * Procedural Degelo Architekten checkerboard reflective chrome & obsidian glass material for the
 * Universitätsbibliothek Freiburg: alternating glossy sky-mirror squares and dark-tinted reading
 * panes that react to each folded triangular crystal facet's angle, fading smoothly via fwidth
 * when zoomed out (zero shimmering) and glowing warmly from within at dusk/night.
 */
function ubFacadeMaterial() {
	const m = new THREE.MeshStandardMaterial({
		color: '#ffffff',
		metalness: 0.62,
		roughness: 0.2,
		flatShading: true
	});
	m.onBeforeCompile = (s) => {
		s.uniforms.uNight = sharedUniforms.uNight;
		s.vertexShader = s.vertexShader
			.replace(
				'#include <common>',
				`#include <common>
				attribute vec2 aUbUv;
				varying vec2 vUbUv;
				varying vec3 vUbNormal;`
			)
			.replace(
				'#include <begin_vertex>',
				`#include <begin_vertex>
				vUbUv = aUbUv;
				vUbNormal = normalize(mat3(modelMatrix) * objectNormal);`
			);
		s.fragmentShader = s.fragmentShader
			.replace(
				'#include <common>',
				`#include <common>
				uniform float uNight;
				varying vec2 vUbUv;
				varying vec3 vUbNormal;`
			)
			.replace(
				'#include <color_fragment>',
				`#include <color_fragment>
				vec2 ubCell = vUbUv / vec2(3.25, 3.25);
				vec2 ubId = floor(ubCell);
				vec2 ubF = fract(ubCell);
				float ubChecker = mod(ubId.x + ubId.y, 2.0);
				// Anti-alias detail fade so the checkerboard never shimmers when zoomed out.
				float ubFw = max(fwidth(ubCell.x), fwidth(ubCell.y));
				float ubDetail = 1.0 - smoothstep(0.28, 0.85, ubFw);
				// Crisp hairline mullion frame around every 3.25 m square module.
				float ubSeam = step(0.06, ubF.x) * step(ubF.x, 0.94) * step(0.06, ubF.y) * step(ubF.y, 0.94);
				// Facet-angle reflection: upward/east-tilted crystal planes catch bright Freiburg sky-blue,
				// while steep overhanging planes reflect deep obsidian charcoal & warm plaza stone.
				float skyFace = clamp(vUbNormal.y * 1.8 + 0.35 + vUbNormal.x * 0.22 - vUbNormal.z * 0.18, 0.0, 1.0);
				vec3 mirrorBright = mix(vec3(0.26, 0.36, 0.46), vec3(0.56, 0.72, 0.84), skyFace);
				vec3 obsidianDark = mix(vec3(0.04, 0.055, 0.075), vec3(0.11, 0.16, 0.22), skyFace);
				// Subtle height gradient: brighter sky reflection near the upper crystal crown, warmer lower base.
				float hGrad = smoothstep(2.0, 23.0, vUbUv.y);
				mirrorBright = mix(mirrorBright * 0.82 + vec3(0.04, 0.035, 0.025), mirrorBright * 1.15, hGrad);
				vec3 avgTone = mix(obsidianDark, mirrorBright, 0.48);
				vec3 paneCol = mix(obsidianDark, mirrorBright, ubChecker);
				paneCol = mix(vec3(0.03, 0.035, 0.042), paneCol, mix(1.0, ubSeam, ubDetail));
				// Dark recessed ground-floor entrance & bicycle colonnade band (y < 3.4 m).
				float groundBand = 1.0 - smoothstep(2.8, 3.6, vUbUv.y);
				vec3 ubFinal = mix(avgTone, paneCol, ubDetail);
				ubFinal = mix(ubFinal, vec3(0.035, 0.04, 0.048), groundBand * 0.72);
				diffuseColor.rgb *= ubFinal;`
			)
			.replace(
				'#include <emissivemap_fragment>',
				`#include <emissivemap_fragment>
				if (uNight > 0.01) {
					vec2 nCell = vUbUv / vec2(3.25, 3.25);
					vec2 nId = floor(nCell);
					float isGlass = 1.0 - mod(nId.x + nId.y, 2.0);
					float readingFloor = smoothstep(1.2, 4.0, vUbUv.y) * (1.0 - smoothstep(16.0, 22.0, vUbUv.y));
					float paneRnd = fract(sin(dot(nId, vec2(12.9898, 78.233))) * 43758.5453);
					float glow = isGlass * readingFloor * step(0.42, paneRnd) * (0.42 + 0.58 * paneRnd);
					totalEmissiveRadiance += vec3(1.0, 0.74, 0.40) * glow * uNight * 0.42;
				}`
			);
	};
	m.customProgramCacheKey = () => 'ub-degelo-checker-v3';
	return m;
}

/**
 * Universitätsbibliothek Freiburg (Heinrich Degelo, 2015): iconic folded crystal-diamond monolith
 * built from the real OSM footprint with bold alternating inward/outward triangular facets, an
 * undulating crystalline roofline, Degelo's signature chrome-and-obsidian checkerboard cladding,
 * and rooftop photovoltaic solar arrays framing glazed atrium skylights.
 */
function createUniBibliothek(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	let cx = 0, cz = 0;
	for (const [x, z] of ring) { cx += x; cz += z; }
	cx /= ring.length; cz /= ring.length;
	const y = terrain.heightAt(cx, cz);

	// Consistent winding (signed < 0).
	let s = 0;
	for (let i = 0; i < ring.length; i++) {
		const [x1, z1] = ring[i], [x2, z2] = ring[(i + 1) % ring.length];
		s += x1 * z2 - x2 * z1;
	}
	const rawLocal: Vec2[] = (s < 0 ? ring : [...ring].reverse()).map(([x, z]) => [x - cx, z - cz]);

	// Simplify tiny < 4.5 m micro-segments so every wall plane is a bold architectural crystal facet.
	const base: Vec2[] = [];
	for (const pt of rawLocal) {
		const prev = base[base.length - 1];
		if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 4.5) base.push(pt);
	}
	if (base.length > 3 && Math.hypot(base[0][0] - base[base.length - 1][0], base[0][1] - base[base.length - 1][1]) < 4.5) {
		base.pop();
	}

	// Build sculpted top polygon: alternating inward/outward crystal cants & undulating diamond ridge height!
	const n = base.length;
	const topPts: [number, number, number][] = base.map(([lx, lz], i) => {
		const r = Math.hypot(lx, lz) || 1;
		const rx = lx / r, rz = lz / r;
		const cant = i % 2 === 0 ? -3.6 : 3.2;
		const northBias = Math.max(-1, Math.min(1, (-lz + lx * 0.45) / 55));
		const ridgeWave = i % 3 === 0 ? 1.1 : i % 3 === 1 ? -0.9 : 0.3;
		const topY = 22.6 + northBias * 2.8 + ridgeWave;
		return [lx + rx * cant, topY, lz + rz * cant];
	});

	// Emit folded triangular crystal facade facets with distortion-free per-edge UV (uAlong, yLocal).
	const fPos: number[] = [];
	const fUv: number[] = [];
	const edgeTrim: THREE.BufferGeometry[] = [];
	const pushTri = (a: [number, number, number], au: Vec2, b: [number, number, number], bu: Vec2, c: [number, number, number], cu: Vec2) => {
		fPos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
		fUv.push(au[0], au[1], bu[0], bu[1], cu[0], cu[1]);
	};

	let uAcc = 0;
	for (let i = 0; i < n; i++) {
		const j = (i + 1) % n;
		const a0: [number, number, number] = [base[i][0], -3.0, base[i][1]];
		const b0: [number, number, number] = [base[j][0], -3.0, base[j][1]];
		const a1 = topPts[i];
		const b1 = topPts[j];
		const edgeLen = Math.hypot(base[j][0] - base[i][0], base[j][1] - base[i][1]);
		const u0 = uAcc, u1 = uAcc + edgeLen;
		uAcc = u1;

		// Split alternating diagonals so neighboring facets fold into crisp sweeping crystal triangles (Photos 1–4)!
		if (i % 2 === 0) {
			pushTri(a0, [u0, -3], b0, [u1, -3], b1, [u1, b1[1]]);
			pushTri(a0, [u0, -3], b1, [u1, b1[1]], a1, [u0, a1[1]]);
		} else {
			pushTri(a0, [u0, -3], b0, [u1, -3], a1, [u0, a1[1]]);
			pushTri(b0, [u1, -3], b1, [u1, b1[1]], a1, [u0, a1[1]]);
		}
		edgeTrim.push(beamGeo(a1[0], a1[1], a1[2], b1[0], b1[1], b1[2], 0.34, 0.34));
	}

	const facadeGeo = new THREE.BufferGeometry();
	facadeGeo.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
	facadeGeo.setAttribute('aUbUv', new THREE.Float32BufferAttribute(fUv, 2));
	facadeGeo.computeVertexNormals();
	const facadeMesh = new THREE.Mesh(facadeGeo, ubFacadeMaterial());
	facadeMesh.castShadow = true;
	facadeMesh.receiveShadow = true;
	g.add(facadeMesh);

	// Sculpted dark rooftop plane matching the undulating crystal topPts.
	const roofTop: THREE.BufferGeometry[] = [];
	const solarPanels: THREE.BufferGeometry[] = [];
	const skylights: THREE.BufferGeometry[] = [];
	const skyFrames: THREE.BufferGeometry[] = [];

	const top2d: Vec2[] = topPts.map(([x, , z]) => [x, z]);
	const contour = top2d.map(([x, z]) => new THREE.Vector2(x, z));
	const capPos: number[] = [];
	for (const [ia, ib, ic] of THREE.ShapeUtils.triangulateShape(contour, [])) {
		const a = topPts[ia], b = topPts[ib], c = topPts[ic];
		const up = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]) > 0;
		for (const p of up ? [a, b, c] : [a, c, b]) capPos.push(p[0], p[1] - 0.15, p[2]);
	}
	const capGeo = new THREE.BufferGeometry();
	capGeo.setAttribute('position', new THREE.Float32BufferAttribute(capPos, 3));
	capGeo.computeVertexNormals();
	roofTop.push(capGeo);

	const roofYAt = (x: number, z: number) => 22.6 + Math.max(-1, Math.min(1, (-z + x * 0.45) / 55)) * 2.8;
	const innerTop2d: Vec2[] = top2d.map(([x, z]) => [x * 0.86, z * 0.86]);

	// Rooftop photovoltaic solar array strips (Photo 1 aerial view!) strictly clipped inside the crystal roof edge.
	const ax = principalAxis(base);
	const rAng = Math.atan2(-ax.major[1], ax.major[0]);
	const rCos = Math.cos(rAng), rSin = Math.sin(rAng);
	const toRoofLocal = (u: number, v: number): Vec2 => [u * rCos + v * rSin, -u * rSin + v * rCos];
	for (let u = -42; u <= 42; u += 4.2) {
		for (let v = -15; v <= 15; v += 6.2) {
			if (Math.abs(v) < 4.4 && Math.abs(u) < 25) continue;
			const [rx, rz] = toRoofLocal(u, v);
			if (!pointInPoly(rx, rz, innerTop2d)) continue;
			const ry = roofYAt(rx, rz);
			const panel = new THREE.BoxGeometry(2.8, 0.16, 4.8);
			panel.rotateZ(0.14);
			panel.rotateY(rAng);
			panel.translate(rx, ry + 0.18, rz);
			solarPanels.push(panel);
		}
	}

	// Four crisp light-silver glazed rectangular atrium skylight lanterns along the central spine (Photo 1!).
	for (const u of [-20, -6.5, 7.0, 20.5]) {
		const [rx, rz] = toRoofLocal(u, 0);
		if (!pointInPoly(rx, rz, innerTop2d)) continue;
		const ry = roofYAt(rx, rz);
		const frame = new THREE.BoxGeometry(8.6, 0.95, 5.8);
		frame.rotateY(rAng);
		frame.translate(rx, ry + 0.35, rz);
		skyFrames.push(frame);
		const pane = new THREE.BoxGeometry(7.8, 0.35, 5.0);
		pane.rotateY(rAng);
		pane.translate(rx, ry + 0.88, rz);
		skylights.push(pane);
	}

	mergeBucket(edgeTrim, mat('#303841', { metalness: 0.6, roughness: 0.3 }), g, false);
	mergeBucket(roofTop, mat('#2a3138', { metalness: 0.4, roughness: 0.46 }), g, false);
	mergeBucket(solarPanels, mat('#162436', { metalness: 0.55, roughness: 0.22 }), g, false);
	mergeBucket(skyFrames, mat('#c5ccd2', { metalness: 0.4, roughness: 0.4 }), g, false);
	mergeBucket(skylights, nightLit(mat('#8db0c4', { metalness: 0.35, roughness: 0.16 }), 'glass', 0.75), g, false);

	g.position.set(cx, y, cz);
	g.userData.terrain = 'none';
	return g;
}

/**
 * Freiburg Hauptbahnhof (Harter + Kanzler, 1999–2001): sleek transparent glass-and-steel station
 * concourse along Bismarckallee with a floating cantilevered roof, skylight clerestory spine, and
 * the iconic south-side photovoltaic solar tower (Bahnhofsturm).
 */
function createHauptbahnhof(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	const ax = principalAxis(ring);
	// Orient local +X northward along the railway corridor (0.42, -0.91); -X is the south tower end.
	const major = ax.major[1] > 0 ? [-ax.major[0], -ax.major[1]] : ax.major;
	const angle = Math.atan2(-major[1], major[0]);
	const y = terrain.heightAt(ax.c[0], ax.c[1]);

	const glass: THREE.BufferGeometry[] = [];
	const steel: THREE.BufferGeometry[] = [];
	const concrete: THREE.BufferGeometry[] = [];
	const solar: THREE.BufferGeometry[] = [];
	const dark: THREE.BufferGeometry[] = [];

	const L = 196, W = 32;
	// Foundation plinth + sleek concrete/stone ground podium.
	concrete.push(boxGeo(L, 4.5, W, 0, -3.5, 0));
	// Transparent double-height structural glass concourse volume (13.5 m tall) along the tracks.
	glass.push(boxGeo(L - 8, 12.6, W - 2.6, 2, 1.0, 0));
	// Structural silver-steel portal ribs & facade mullions every 8 m along both street & track faces.
	for (let x = -L / 2 + 8; x <= L / 2 - 4; x += 8) {
		steel.push(boxGeo(0.45, 14.2, 0.65, x, 0.5, -W / 2 + 1.1), boxGeo(0.45, 14.2, 0.65, x, 0.5, W / 2 - 1.1));
		steel.push(boxGeo(0.45, 0.5, W + 4.4, x, 14.2, 0)); // cantilevered roof brise-soleil rib
	}
	// Horizontal mid-level concourse transom bands.
	for (const hy of [5.4, 9.6, 13.5]) {
		steel.push(boxGeo(L - 6, 0.38, 0.55, 2, hy, -W / 2 + 1.05), boxGeo(L - 6, 0.38, 0.55, 2, hy, W / 2 - 1.05));
	}
	// Floating cantilevered light-metal station roof + long glazed central skylight spine.
	steel.push(boxGeo(L + 2, 0.85, W + 4.0, 2, 13.7, 0));
	glass.push(gableGeo(L - 26, 9.5, 3.2, 8, 14.5, 0));
	dark.push(boxGeo(L - 30, 1.2, 5.0, 8, 14.4, 0));

	// Iconic South Station Tower ("Bahnhofsturm", ~56 m) with award-winning dark-blue photovoltaic facade!
	const tx = -L / 2 + 14, tz = 1.5;
	concrete.push(boxGeo(20, 16, 22, tx, -2, tz));
	// Tall slender curved-prow glass & silver-aluminum tower shaft rising to 54 m.
	glass.push(boxGeo(16.5, 42, 18.5, tx, 13, tz));
	glass.push(prismGeo(9.2, 9.2, 42, 14, tx - 8.2, 13, tz));
	// Signature vertical dark-blue photovoltaic solar panel facade facing south/east with silver grid!
	solar.push(boxGeo(17.1, 38, 11.0, tx, 15.5, tz + 4.2));
	solar.push(prismGeo(9.45, 9.45, 38, 14, tx - 8.4, 15.5, tz));
	for (let fy = 16; fy <= 53; fy += 3.6) {
		steel.push(boxGeo(17.5, 0.32, 19.3, tx, fy, tz));
		steel.push(prismGeo(9.6, 9.6, 0.32, 14, tx - 8.3, fy, tz));
	}
	// Vertical silver structural fins & crowning rooftop pergola/antenna frame.
	for (const ox of [-6, 0, 6]) steel.push(boxGeo(0.42, 42, 19.4, tx + ox, 13, tz));
	steel.push(boxGeo(17.6, 1.1, 19.6, tx, 54.6, tz));
	steel.push(prismGeo(9.6, 9.6, 1.1, 14, tx - 8.3, 54.6, tz));
	steel.push(boxGeo(0.4, 5.5, 0.4, tx - 4, 55.6, tz));

	// Seamless station-to-tracks transition: wide cantilevered glass-and-steel apron canopy bridging
	// the Hauptbahnhof west concourse wall directly over Platform 1 (Gleis 1) + paved concourse apron.
	const apronW = 10.5, apronZ = -W / 2 - apronW / 2;
	concrete.push(boxGeo(L - 12, 3.6, apronW + 2, 4, -2.6, apronZ));
	glass.push(boxGeo(L - 22, 0.32, apronW - 0.6, 4, 5.4, apronZ));
	steel.push(boxGeo(L - 20, 0.36, 0.45, 4, 5.35, -W / 2 - apronW + 0.3));
	for (let x = -L / 2 + 16; x <= L / 2 - 12; x += 12) {
		steel.push(boxGeo(0.32, 0.42, apronW + 0.6, x, 5.35, apronZ));
		steel.push(beamGeo(x, 8.6, -W / 2 + 0.4, x, 5.45, -W / 2 - apronW + 1.4, 0.16, 0.16)); // tension tie rod
	}
	// Highlighted main west exit portals from the station concourse onto Gleis 1 & the underpass.
	for (const px of [-24, 24]) {
		dark.push(boxGeo(10, 4.4, 1.0, px, 0.9, -W / 2 + 1.1));
		steel.push(boxGeo(11, 0.45, 1.4, px, 5.3, -W / 2 + 0.6));
	}

	mergeBucket(glass, nightLit(mat('#7498ad', { metalness: 0.35, roughness: 0.18 }), 'glass', 1.0), g);
	mergeBucket(steel, nightLit(mat('#cfd6dc', { metalness: 0.45, roughness: 0.38 }), 'accent', 0.65), g);
	mergeBucket(concrete, nightLit(mat('#d4cec3', { roughness: 0.88 }), 'facade', 0.45), g);
	mergeBucket(solar, nightLit(mat('#1f3452', { metalness: 0.5, roughness: 0.22 }), 'accent', 0.35), g);
	mergeBucket(dark, nightLit(mat('#343d46', { roughness: 0.6 }), 'arcade', 0.95), g, false);

	g.position.set(ax.c[0], y, ax.c[1]);
	g.rotation.y = angle;
	g.userData.terrain = 'none';
	return g;
}

/**
 * Colombischlössle (Georg Jakob Schneider, 1859–1861): romantic English Tudor / Neo-Gothic villa
 * elevated on Bastion Saint Louis in Colombipark — warm carved buff sandstone, crenellated battlements,
 * corner octagonal castle tower, central glass skylight cupola, and double garden staircase.
 */
function createColombischloessle(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	const ax = principalAxis(ring);
	const major = ax.major[0] < 0 ? [-ax.major[0], -ax.major[1]] : ax.major;
	const angle = Math.atan2(-major[1], major[0]);
	const y = terrain.heightAt(ax.c[0], ax.c[1]);

	const stone: THREE.BufferGeometry[] = [];
	const trim: THREE.BufferGeometry[] = [];
	const roof: THREE.BufferGeometry[] = [];
	const glass: THREE.BufferGeometry[] = [];
	const dark: THREE.BufferGeometry[] = [];

	const L = 23.5, W = 18.0, H = 11.4;
	// Elevated Bastion Saint Louis stone terrace plinth (extends 4 m below into the park mound).
	trim.push(boxGeo(L + 4.5, 4.6, W + 4.5, 0, -4.0, 0));
	// Main 2.5-story Tudor-Gothic manor body in warm carved buff sandstone.
	stone.push(boxGeo(L, H, W, 0, 0.5, 0));
	// Slightly projecting central cross-wing & bay windows (oriels).
	stone.push(boxGeo(10.5, H + 1.2, W + 2.4, 0, 0.5, 0));
	stone.push(boxGeo(L + 2.0, 8.2, 6.8, 0, 0.5, 0));
	// Horizontal ashlar belt courses & crenellated Tudor battlements all around the roofline!
	trim.push(boxGeo(L + 0.6, 0.5, W + 0.6, 0, 5.8, 0), boxGeo(L + 0.7, 0.65, W + 0.7, 0, H + 0.2, 0));
	for (let x = -L / 2 + 0.8; x <= L / 2 - 0.8; x += 2.2) {
		for (const sz of [-1, 1]) trim.push(boxGeo(1.1, 1.0, 0.55, x, H + 0.8, sz * (W / 2 + 0.1)));
	}
	for (let z = -W / 2 + 0.8; z <= W / 2 - 0.8; z += 2.2) {
		for (const sx of [-1, 1]) trim.push(boxGeo(0.55, 1.0, 1.1, sx * (L / 2 + 0.1), H + 0.8, z));
	}
	// Pointed Tudor-arch windows on both stories.
	for (const wy of [2.2, 7.2]) {
		for (const ox of [-8.2, -3.2, 3.2, 8.2]) {
			for (const sz of [-1, 1]) dark.push(boxGeo(1.7, 3.1, 0.4, ox, wy, sz * (Math.abs(ox) < 4.5 ? W / 2 + 1.25 : W / 2 + 0.05)));
		}
		for (const oz of [-5.2, 0, 5.2]) {
			for (const sx of [-1, 1]) dark.push(boxGeo(0.4, 3.1, 1.7, sx * (Math.abs(oz) < 3 ? L / 2 + 1.05 : L / 2 + 0.05), wy, oz));
		}
	}
	// Prominent asymmetrical octagonal corner castle tower (19.5 m) with crenellations & slender turret!
	const tx = L / 2 - 1.2, tz = -W / 2 + 1.2;
	stone.push(prismGeo(3.2, 3.1, 18.8, 8, tx, 0.5, tz));
	trim.push(prismGeo(3.55, 3.55, 0.8, 8, tx, 18.8, tz));
	for (let i = 0; i < 8; i++) {
		const a = (i / 8) * Math.PI * 2;
		trim.push(boxGeo(1.1, 1.1, 0.65, tx + Math.cos(a) * 3.15, 19.6, tz + Math.sin(a) * 3.15));
	}
	roof.push(prismGeo(2.8, 0.2, 3.8, 8, tx, 19.6, tz));
	// Miniature corner watch turret on the opposite corner.
	stone.push(prismGeo(1.35, 1.35, 14.5, 8, -L / 2 - 0.2, 0.5, W / 2 + 0.2));
	roof.push(prismGeo(1.5, 0.12, 3.4, 8, -L / 2 - 0.2, 15.0, W / 2 + 0.2));

	// Dark slate hipped roof + luminous central glass skylight cupola crowning the grand stairwell!
	roof.push(gableGeo(L - 1.5, W - 1.5, 4.2, 0, H + 0.6, 0));
	trim.push(boxGeo(7.6, 1.6, 7.6, 0, H + 3.6, 0));
	glass.push(prismGeo(3.6, 1.6, 2.8, 8, 0, H + 5.2, 0));

	// Pointed-arch Tudor garden veranda portico & sweeping double stone staircase on the park front (+Z).
	const pz = W / 2 + 2.6;
	trim.push(boxGeo(10.5, 0.9, 3.6, 0, 0.5, pz));
	stone.push(boxGeo(10.5, 1.4, 3.6, 0, 5.2, pz));
	for (const ox of [-4.4, -1.6, 1.6, 4.4]) trim.push(boxGeo(0.65, 4.2, 0.65, ox, 1.3, pz + 1.3));
	// Sweeping symmetrical stone stair flights descending into Colombipark.
	for (const s of [-1, 1]) {
		trim.push(boxGeo(5.2, 1.4, 2.0, s * 5.2, -0.3, pz + 2.6));
		trim.push(boxGeo(3.6, 0.8, 1.8, s * 7.6, -0.6, pz + 2.6));
	}

	mergeBucket(stone, nightLit(mat('#e1d3bd', { roughness: 0.84 }), 'facade', 1.0), g);
	mergeBucket(trim, nightLit(mat('#c8b498', { roughness: 0.88 }), 'facade', 0.9), g);
	mergeBucket(roof, mat('#666d74', { roughness: 0.72 }), g);
	mergeBucket(glass, nightLit(mat('#8fb3c4', { metalness: 0.3, roughness: 0.18 }), 'window', 0.95), g, false);
	mergeBucket(dark, nightLit(mat('#352e29', { roughness: 0.7 }), 'window', 0.85), g, false);

	g.position.set(ax.c[0], y, ax.c[1]);
	g.rotation.y = angle;
	g.userData.terrain = 'none';
	return g;
}

/**
 * Universität Freiburg — Kollegiengebäude I (KG I, Ratzel & Billing, 1906–1911): monumental
 * Jugendstil courtyard palace in deep Red Vosges Sandstone (Roter Sandstein) with steep terracotta
 * mansard roofs, sweeping Zwerchgiebel gables, and iconic verdigris green copper dome & corner cupolas.
 */
function createKollegiengebaeudeI(ring: Vec2[], holes: Vec2[][], terrain: Terrain) {
	const g = new THREE.Group();
	const ax = principalAxis(ring);
	const major = ax.major[0] < 0 ? [-ax.major[0], -ax.major[1]] : ax.major;
	const angle = Math.atan2(-major[1], major[0]);
	const cx = ax.c[0], cz = ax.c[1];
	const y = terrain.heightAt(cx, cz);

	const redStone: THREE.BufferGeometry[] = [];
	const trim: THREE.BufferGeometry[] = [];
	const roof: THREE.BufferGeometry[] = [];
	const copper: THREE.BufferGeometry[] = [];
	const dark: THREE.BufferGeometry[] = [];

	// Extrude the true 66-vertex OSM courtyard footprint (outer + hole) to its real 3.5-story height (16.5 m)
	// in Red Vosges Sandstone, plus a pitched terracotta mansard attic around the exact courtyard ring.
	const signed = (r: Vec2[]) => {
		let s = 0;
		for (let i = 0; i < r.length; i++) {
			const [x1, z1] = r[i], [x2, z2] = r[(i + 1) % r.length];
			s += x1 * z2 - x2 * z1;
		}
		return s;
	};
	const outer = (signed(ring) < 0 ? ring : [...ring].reverse()).map(([x, z]): Vec2 => [x - cx, z - cz]);
	const innerHoles = holes.map((h) => (signed(h) > 0 ? h : [...h].reverse()).map(([x, z]): Vec2 => [x - cx, z - cz]));

	const wallH = 16.0, FOOTING = 4.0;
	const wallPos: number[] = [];
	const roofPos: number[] = [];
	const addQuad = (arr: number[], ax0: number, ay0: number, az0: number, bx0: number, by0: number, bz0: number, bx1: number, by1: number, bz1: number, ax1: number, ay1: number, az1: number) => {
		arr.push(ax0, ay0, az0, bx0, by0, bz0, bx1, by1, bz1, ax0, ay0, az0, bx1, by1, bz1, ax1, ay1, az1);
	};

	// Outer & courtyard walls + window rhythm along straight wall runs.
	for (const r of [outer, ...innerHoles]) {
		for (let i = 0; i < r.length; i++) {
			const [ax0, az0] = r[i], [bx0, bz0] = r[(i + 1) % r.length];
			const len = Math.hypot(bx0 - ax0, bz0 - az0);
			if (len < 0.2) continue;
			addQuad(wallPos, ax0, -FOOTING, az0, bx0, -FOOTING, bz0, bx0, wallH, bz0, ax0, wallH, az0);
			const nx = -(bz0 - az0) / len, nz = (bx0 - ax0) / len;
			// Sandstone cornice parapet & rhythmic tall Jugendstil windows along longer facade segments.
			if (len >= 4.5) {
				const bays = Math.max(1, Math.floor(len / 4.4));
				const wYaw = Math.atan2(-(bz0 - az0), bx0 - ax0);
				for (let b = 0; b < bays; b++) {
					const t = (b + 0.5) / bays;
					const wx = ax0 + (bx0 - ax0) * t + nx * 0.14, wz = az0 + (bz0 - az0) * t + nz * 0.14;
					for (const wy of [3.2, 8.0, 12.4]) {
						dark.push(new THREE.BoxGeometry(1.8, 2.9, 0.35).rotateY(wYaw).translate(wx, wy, wz));
					}
				}
			}
		}
	}
	const wGeo = new THREE.BufferGeometry();
	wGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3));
	wGeo.computeVertexNormals();
	redStone.push(wGeo);

	// Flush terracotta roof deck directly on top of the exact 66-vertex courtyard walls (zero overhang).
	const contour = outer.map(([x, z]) => new THREE.Vector2(x, z));
	const holeV = innerHoles.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
	const all = [...outer, ...innerHoles.flat()];
	for (const [ia, ib, ic] of THREE.ShapeUtils.triangulateShape(contour, holeV)) {
		const a = all[ia], b = all[ib], c = all[ic];
		const up = (b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) > 0;
		for (const p of up ? [a, b, c] : [a, c, b]) roofPos.push(p[0], wallH + 0.05, p[1]);
	}
	const rGeo = new THREE.BufferGeometry();
	rGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3));
	rGeo.computeVertexNormals();
	roof.push(rGeo);

	// Iconic Jugendstil architectural roofscape seated strictly on solid KG I wings!
	const rotQ = new THREE.Quaternion().setFromAxisAngle(UP, angle);
	const align = (geo: THREE.BufferGeometry) => geo.applyQuaternion(rotQ);

	// Pitched terracotta roofs crowning the solid north, west, south, and east wings.
	roof.push(align(gableGeo(40, 13, 5.2, -36, wallH, -28))); // north Platz der Uni wing
	roof.push(align(gableGeo(40, 12, 4.8, 26, wallH, -4)));   // east wing toward Platz der Weißen Rose
	const westWing = gableGeo(42, 12, 4.8, 0, wallH, 0);
	westWing.rotateY(Math.PI / 2);
	westWing.translate(-52, 0, -2);
	roof.push(align(westWing));
	roof.push(align(gableGeo(36, 13, 5.0, -34, wallH, 19)));  // south wing

	// Sweeping main Jugendstil pavilion, Zwerchgiebel gable & iconic verdigris green copper bell dome!
	const domeX = -35, domeZ = -28;
	trim.push(align(boxGeo(18, wallH + 2.6, 12.5, domeX, 0, domeZ)));
	trim.push(align(gableGeo(13.0, 16, 7.2, domeX, wallH + 2.2, domeZ)));
	trim.push(align(prismGeo(5.4, 5.0, 3.6, 12, domeX, wallH + 5.0, domeZ)));
	copper.push(align(prismGeo(5.6, 3.8, 3.4, 12, domeX, wallH + 8.4, domeZ)));
	copper.push(align(prismGeo(3.8, 1.5, 3.0, 12, domeX, wallH + 11.8, domeZ)));
	copper.push(align(prismGeo(1.5, 1.25, 2.6, 8, domeX, wallH + 14.8, domeZ))); // lantern
	copper.push(align(prismGeo(1.4, 0.12, 3.2, 8, domeX, wallH + 17.4, domeZ))); // finial spire

	// Flanking Jugendstil turrets capped with green-patinated copper cupolas (all seated on solid wings).
	for (const [kx, kz] of [[-54, -24], [-18, -22], [-38, 22], [24, -4]] as const) {
		trim.push(align(prismGeo(3.6, 3.4, wallH + 4.4, 8, kx, 0, kz)));
		copper.push(align(prismGeo(3.9, 2.2, 3.0, 8, kx, wallH + 4.2, kz)));
		copper.push(align(prismGeo(2.2, 0.18, 3.6, 8, kx, wallH + 7.2, kz)));
	}

	mergeBucket(redStone, nightLit(mat('#b86e5a', { roughness: 0.85 }), 'facade', 1.05), g);
	mergeBucket(trim, nightLit(mat('#a55e4b', { roughness: 0.86 }), 'facade', 0.95), g);
	mergeBucket(roof, nightLit(mat('#9a4f3b', { roughness: 0.78 }), 'accent', 0.3), g);
	mergeBucket(copper, nightLit(mat('#598e7c', { metalness: 0.3, roughness: 0.46 }), 'accent', 0.8), g);
	mergeBucket(dark, nightLit(mat('#352824', { roughness: 0.65 }), 'window', 0.85), g, false);

	g.position.set(cx, y, cz);
	g.userData.terrain = 'none';
	return g;
}

/** Helper to extrude a local 2D footprint (with optional courtyard holes) from y0..y0+h. */
function extrudeLocal(local: Vec2[], holesLocal: Vec2[][], y0: number, h: number) {
	const shape = new THREE.Shape(local.map(([x, z]) => new THREE.Vector2(x, -z)));
	for (const hole of holesLocal) {
		if (hole.length >= 3) shape.holes.push(new THREE.Path(hole.map(([x, z]) => new THREE.Vector2(x, -z))));
	}
	return new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y0, 0);
}

/**
 * Altes Rathaus (1557–1559): Freiburg's crimson-red Renaissance Town Hall on Rathausplatz with
 * twin stepped gables, gilded clock balcony, ornate stone portal, and steep ridge roof with cupola.
 */
function createAltesRathaus(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	const ax = principalAxis(ring);
	const [cx, cz] = ax.c;
	const y = terrain.heightAt(cx, cz);
	const local: Vec2[] = ring.map(([x, z]) => [x - cx, z - cz]);
	const yaw = Math.atan2(-ax.major[1], ax.major[0]);
	const align = (geo: THREE.BufferGeometry) => geo.rotateY(yaw);

	const crimson: THREE.BufferGeometry[] = [];
	const trim: THREE.BufferGeometry[] = [];
	const roof: THREE.BufferGeometry[] = [];
	const gold: THREE.BufferGeometry[] = [];
	const dark: THREE.BufferGeometry[] = [];

	const wallH = 12.6;
	crimson.push(extrudeLocal(local, [], -3.0, wallH + 3.0));
	// Steep Renaissance pitched roof along major axis + stepped gables at both ends.
	const L = ax.halfL * 1.9, W = ax.halfW * 1.85;
	roof.push(align(gableGeo(L, W, 8.2, 0, wallH - 0.1, 0)));
	for (const sx of [-1, 1]) {
		for (let step = 0; step < 5; step++) {
			const sw = W * (1 - step * 0.17);
			crimson.push(align(boxGeo(0.95, 1.85, sw, sx * (L / 2 + 0.1), wallH + step * 1.65, 0)));
			trim.push(align(boxGeo(1.1, 0.25, sw + 0.3, sx * (L / 2 + 0.1), wallH + (step + 1) * 1.65, 0)));
		}
	}
	// Slender ridge fleche cupola & gilded astronomical clock / Renaissance balcony on Rathausplatz side.
	roof.push(align(prismGeo(1.1, 0.9, 2.8, 8, 0, wallH + 7.4, 0)));
	gold.push(align(prismGeo(1.15, 0.1, 3.4, 8, 0, wallH + 10.2, 0)));
	trim.push(align(boxGeo(6.4, 1.3, 1.4, 0, 5.2, -W / 2 - 0.45)));
	gold.push(align(new THREE.CylinderGeometry(1.0, 1.0, 0.35, 14).rotateX(Math.PI / 2).translate(0, 9.6, -W / 2 - 0.15)));
	// Warm illuminated Renaissance arched portal & upper casement windows.
	for (let x = -L * 0.36; x <= L * 0.36; x += 3.6) {
		dark.push(align(boxGeo(1.3, 2.4, 0.35, x, 3.6, -W / 2 - 0.05)));
		dark.push(align(boxGeo(1.3, 2.4, 0.35, x, 8.0, -W / 2 - 0.05)));
		dark.push(align(boxGeo(1.3, 2.4, 0.35, x, 8.0, W / 2 + 0.05)));
	}

	mergeBucket(crimson, nightLit(mat('#a83c30', { roughness: 0.8 }), 'facade', 1.05), g);
	mergeBucket(trim, nightLit(mat('#d9ccb5', { roughness: 0.78 }), 'facade', 0.95), g);
	mergeBucket(roof, nightLit(mat('#6f3a2e', { roughness: 0.82 }), 'accent', 0.25), g);
	mergeBucket(gold, nightLit(mat('#d8b156', { metalness: 0.55, roughness: 0.35 }), 'accent', 1.15), g);
	mergeBucket(dark, nightLit(mat('#322620', { roughness: 0.6 }), 'window', 0.9), g, false);

	g.position.set(cx, y, cz);
	g.userData.terrain = 'none';
	return g;
}

/**
 * Neues Rathaus (former Old University / Gerichtslaube wing on Rathausplatz): warm ochre-sandstone
 * historic complex with central Renaissance turret, copper cupola, and dormer terracotta roofs.
 */
function createNeuesRathaus(ring: Vec2[], holes: Vec2[][] | undefined, terrain: Terrain) {
	const g = new THREE.Group();
	const ax = principalAxis(ring);
	const [cx, cz] = ax.c;
	const y = terrain.heightAt(cx, cz);
	const local: Vec2[] = ring.map(([x, z]) => [x - cx, z - cz]);
	const holesLocal = (holes ?? []).map((h) => h.map(([x, z]): Vec2 => [x - cx, z - cz]));
	const yaw = Math.atan2(-ax.major[1], ax.major[0]);
	const align = (geo: THREE.BufferGeometry) => geo.rotateY(yaw);

	const stone: THREE.BufferGeometry[] = [];
	const trim: THREE.BufferGeometry[] = [];
	const roof: THREE.BufferGeometry[] = [];
	const copper: THREE.BufferGeometry[] = [];
	const dark: THREE.BufferGeometry[] = [];

	const wallH = 12.2;
	stone.push(extrudeLocal(local, holesLocal, -3.0, wallH + 3.0));
	// Terracotta roof mass + pitched front ridge.
	roof.push(extrudeLocal(local.map(([x, z]) => [x * 0.95, z * 0.95]), holesLocal, wallH - 0.1, 3.2));
	const L = ax.halfL * 1.7, W = ax.halfW * 1.45;
	roof.push(align(gableGeo(L * 0.88, W * 0.62, 5.2, 0, wallH + 2.4, 0)));
	// Ornate Renaissance stair turret with verdigris copper dome.
	trim.push(align(prismGeo(2.8, 2.6, wallH + 5.5, 8, -L * 0.12, 0, -W * 0.25)));
	copper.push(align(prismGeo(3.0, 1.2, 3.4, 8, -L * 0.12, wallH + 5.4, -W * 0.25)));
	copper.push(align(prismGeo(1.1, 0.12, 3.2, 8, -L * 0.12, wallH + 8.8, -W * 0.25)));
	// Lit civic windows along front facade.
	for (let x = -L * 0.4; x <= L * 0.4; x += 4.2) {
		dark.push(align(boxGeo(1.4, 2.4, 0.4, x, 4.0, -W * 0.62)));
		dark.push(align(boxGeo(1.4, 2.4, 0.4, x, 8.2, -W * 0.62)));
	}

	mergeBucket(stone, nightLit(mat('#dfd0b6', { roughness: 0.82 }), 'facade', 0.95), g);
	mergeBucket(trim, nightLit(mat('#c6b091', { roughness: 0.82 }), 'facade', 0.9), g);
	mergeBucket(roof, nightLit(mat('#a3543d', { roughness: 0.78 }), 'accent', 0.28), g);
	mergeBucket(copper, nightLit(mat('#5a907d', { metalness: 0.3, roughness: 0.45 }), 'accent', 0.85), g);
	mergeBucket(dark, nightLit(mat('#322923', { roughness: 0.6 }), 'window', 0.85), g, false);

	g.position.set(cx, y, cz);
	g.userData.terrain = 'none';
	return g;
}

/**
 * Theater Freiburg (Stadttheater, Heinrich Seeling, 1910): monumental Neo-Baroque sandstone civic
 * theatre on Platz der Alten Synagoge with grand curved colonnaded portico, illuminated foyer
 * arches, high stage fly-tower, and verdigris copper-green mansard crown.
 */
function createStadttheater(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	const ax = principalAxis(ring);
	const [cx, cz] = ax.c;
	const y = terrain.heightAt(cx, cz);
	const local: Vec2[] = ring.map(([x, z]) => [x - cx, z - cz]);
	const yaw = Math.atan2(-ax.major[1], ax.major[0]);
	const align = (geo: THREE.BufferGeometry) => geo.rotateY(yaw);

	const stone: THREE.BufferGeometry[] = [];
	const trim: THREE.BufferGeometry[] = [];
	const copper: THREE.BufferGeometry[] = [];
	const roof: THREE.BufferGeometry[] = [];
	const foyer: THREE.BufferGeometry[] = [];

	const wallH = 15.8;
	stone.push(extrudeLocal(local, [], -3.5, wallH + 3.5));
	// Sweeping Neo-Baroque copper-green mansard roof & high theatrical fly-tower.
	roof.push(extrudeLocal(local.map(([x, z]) => [x * 0.92, z * 0.92]), [], wallH - 0.1, 4.2));
	const L = ax.halfL * 1.85, W = ax.halfW * 1.7;
	// Grand stage fly-tower rising behind the auditorium.
	stone.push(align(boxGeo(L * 0.36, 11.5, W * 0.54, -L * 0.08, wallH, 0)));
	copper.push(align(gableGeo(L * 0.38, W * 0.56, 5.2, -L * 0.08, wallH + 11.4, 0)));
	// Iconic curved Neo-Baroque foyer rotunda & colonnade facing east toward Platz der Alten Synagoge.
	const fx = L * 0.36;
	trim.push(align(prismGeo(W * 0.36, W * 0.34, wallH + 1.8, 14, fx, 0, 0)));
	copper.push(align(prismGeo(W * 0.37, W * 0.24, 5.4, 14, fx, wallH + 1.6, 0)));
	copper.push(align(prismGeo(W * 0.24, 2.2, 3.6, 14, fx, wallH + 6.8, 0)));
	// Colonnade pilasters & warm glowing foyer arches around the grand front rotunda.
	for (let i = -3; i <= 3; i++) {
		const a = i * 0.34;
		const px = fx + Math.cos(a) * (W * 0.35), pz = Math.sin(a) * (W * 0.35);
		trim.push(align(prismGeo(0.55, 0.48, 12.4, 8, px, 1.0, pz)));
		if (i < 3) {
			const am = (i + 0.5) * 0.34;
			foyer.push(align(boxGeo(1.2, 8.2, 2.6, fx + Math.cos(am) * (W * 0.32), 2.2, Math.sin(am) * (W * 0.32))));
		}
	}

	mergeBucket(stone, nightLit(mat('#dcd0bc', { roughness: 0.84 }), 'facade', 0.95), g);
	mergeBucket(trim, nightLit(mat('#cfc0a6', { roughness: 0.8 }), 'facade', 1.05), g);
	mergeBucket(copper, nightLit(mat('#548a78', { metalness: 0.28, roughness: 0.46 }), 'accent', 0.72), g);
	mergeBucket(roof, nightLit(mat('#4f5c5c', { roughness: 0.72 }), 'accent', 0.28), g);
	mergeBucket(foyer, nightLit(mat('#4a3728', { roughness: 0.55 }), 'arcade', 1.05), g, false);

	g.position.set(cx, y, cz);
	g.userData.terrain = 'none';
	return g;
}

/**
 * Platz der Alten Synagoge Memorial Water Basin (protected memorial): honed dark-granite curb
 * and tranquil mirror pool tracing the exact 1870 synagogue footprint with a respectful warm night glow.
 */
function createSynagogeMemorial(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	let cx = 0, cz = 0;
	for (const [x, z] of ring) { cx += x; cz += z; }
	cx /= ring.length; cz /= ring.length;
	const y = terrain.heightAt(cx, cz);
	const local: Vec2[] = ring.map(([x, z]) => [x - cx, z - cz]);

	const granite: THREE.BufferGeometry[] = [];
	const water: THREE.BufferGeometry[] = [];
	const light: THREE.BufferGeometry[] = [];

	// Subtle dark reflective water mirror sitting just proud of plaza paving.
	water.push(extrudeLocal(local, [], 0.08, 0.24));
	// Low honed granite perimeter curb & subtle recessed warm perimeter memorial light line.
	for (let i = 0; i < local.length; i++) {
		const [ax, az] = local[i], [bx, bz] = local[(i + 1) % local.length];
		const len = Math.hypot(bx - ax, bz - az);
		if (len < 0.2) continue;
		const ang = Math.atan2(-(bz - az), bx - ax);
		const mx = (ax + bx) / 2, mz = (az + bz) / 2;
		granite.push(new THREE.BoxGeometry(len + 0.15, 0.44, 0.52).rotateY(ang).translate(mx, 0.22, mz));
		light.push(new THREE.BoxGeometry(len, 0.08, 0.12).rotateY(ang).translate(mx, 0.45, mz));
	}

	mergeBucket(granite, nightLit(mat('#5c5a57', { roughness: 0.55, metalness: 0.1 }), 'accent', 0.45), g, false);
	mergeBucket(water, mat('#2c4452', { roughness: 0.12, metalness: 0.45 }), g, false);
	mergeBucket(light, nightLit(mat('#d8c8a8', { roughness: 0.4 }), 'arcade', 0.65), g, false);

	g.position.set(cx, y, cz);
	g.userData.terrain = 'none';
	return g;
}

/** Building IDs rendered as bespoke architectural monuments or transit infrastructure instead of generic extrusions. */
export const CUSTOM_MONUMENT_IDS = new Set([
	'way/146291827', // Herz-Jesu-Kirche
	'way/219971985', // Universitätsbibliothek
	'way/233444291', // Hauptbahnhof
	'way/146291591', // Colombischlössle
	'relation/5626', // Kollegiengebäude I
	'way/23226923', // Altes Rathaus
	'relation/6824', // Neues Rathaus
	'way/113767229', // Theater Freiburg (Stadttheater)
	// Hauptbahnhof Stadtbahnbrücke platform elevator towers (modeled as glass shafts in trains.ts)
	'way/233444332',
	'way/233444334',
	'way/233444335',
	'way/233444336',
	// Schlossberg bespoke structures (modeled in schlossberg.ts)
	'way/281013904', // Bergstation Schlossbergbahn
	'way/220410904', // Talstation Schlossbergbahn
	'way/118656365', // Greiffenegg-Schlössle
	'way/281013861', // Dattler Schlossbergrestaurant
	'way/429699075'  // Bismarckturm
]);

/** Static iconic Freiburg monuments: Wiwilíbrücke, Herz-Jesu-Kirche, UB, Hauptbahnhof, Colombischlössle, KG I, Rathäuser, Stadttheater & Synagogue Memorial. */
export function createMonuments(u: Universe, terrain: Terrain) {
	const group = new THREE.Group();
	group.add(createWiwiliBridge(terrain));
	const byId = (id: string) => u.buildings.find((b) => b.id === id);
	const hjk = byId('way/146291827');
	if (hjk) group.add(createHerzJesuKirche(hjk.ring, terrain));
	const ub = byId('way/219971985');
	if (ub) group.add(createUniBibliothek(ub.ring, terrain));
	const hbf = byId('way/233444291');
	if (hbf) group.add(createHauptbahnhof(hbf.ring, terrain));
	const colombi = byId('way/146291591');
	if (colombi) group.add(createColombischloessle(colombi.ring, terrain));
	const kgi = byId('relation/5626');
	if (kgi) group.add(createKollegiengebaeudeI(kgi.ring, kgi.holes, terrain));
	const altRathaus = byId('way/23226923');
	if (altRathaus) group.add(createAltesRathaus(altRathaus.ring, terrain));
	const neuRathaus = byId('relation/6824');
	if (neuRathaus) group.add(createNeuesRathaus(neuRathaus.ring, neuRathaus.holes, terrain));
	const theater = byId('way/113767229');
	if (theater) group.add(createStadttheater(theater.ring, terrain));
	const synPool = u.water.find((w) => w.id === 'relation/9385342' && w.ring);
	if (synPool?.ring) group.add(createSynagogeMemorial(synPool.ring, terrain));
	group.userData.terrain = 'none';
	return group;
}
