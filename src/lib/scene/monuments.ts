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

/** Shared railway corridor orientation for the Hauptbahnhof ensemble (+X = North along tracks, +Z = East toward Bismarckallee). */
const HBF_ANGLE = Math.atan2(0.882, 0.472);

/**
 * Freiburg Hauptbahnhof (Harter + Kanzler, 1999–2001): long elevated 4-storey silver-grey
 * aluminum-and-glass station bar on slender stilts above the transparent ground-floor shopping
 * concourse, white central vertical break, cantilevered pale-cream Bismarckallee entrance canopy
 * ("Bahnhofsvordach") on 4 tall columns with DB signage, trackside Gleis 1 canopy, and the south
 * ZOB podium with its sloped sky-blue skylight atrium & 3 tall cylindrical ventilation stacks.
 */
function createHauptbahnhof(ring: Vec2[], terrain: Terrain) {
	void ring;
	const g = new THREE.Group();
	const cx = -565.0, cz = -372.0;
	const y = terrain.heightAt(cx, cz);

	const glass: THREE.BufferGeometry[] = [];
	const blueGlass: THREE.BufferGeometry[] = [];
	const steel: THREE.BufferGeometry[] = [];
	const metalBar: THREE.BufferGeometry[] = [];
	const cream: THREE.BufferGeometry[] = [];
	const concrete: THREE.BufferGeometry[] = [];
	const dark: THREE.BufferGeometry[] = [];
	const redSign: THREE.BufferGeometry[] = [];

	// 1. Long elevated horizontal station bar along the tracks (along: -104..+105, across: -8..+11).
	// Ground-floor recessed transparent glass concourse & shopping arcade (y = 0..5.8 m).
	concrete.push(boxGeo(208, 4.0, 22, 0, -3.2, 1.5));
	glass.push(boxGeo(200, 5.6, 14.5, 0, 0.2, 0.5));
	// Slender stilts / columns supporting the cantilevered upper bar on both track & Bismarckallee sides.
	for (let x = -100; x <= 102; x += 8.4) {
		concrete.push(prismGeo(0.36, 0.38, 6.4, 10, x, -0.3, -7.2));
		concrete.push(prismGeo(0.36, 0.38, 6.4, 10, x, -0.3, 10.2));
	}

	// Elevated 3-storey silver-grey aluminum-and-glass bar split by the white central portal break (x = +12..+22).
	const barSections: [number, number][] = [
		[-104, 12],
		[22, 105]
	];
	for (const [x0, x1] of barSections) {
		const len = x1 - x0;
		const mx = (x0 + x1) / 2;
		// Solid silver-grey aluminum core + continuous horizontal reflective window ribbons.
		metalBar.push(boxGeo(len, 10.6, 18.4, mx, 5.8, 1.5));
		for (const wy of [6.9, 10.1, 13.3]) {
			glass.push(boxGeo(len + 0.16, 1.85, 18.7, mx, wy, 1.5));
		}
		// Horizontal crisp silver louver/spandrel bands + overhanging roof coping.
		for (const sy of [6.1, 9.2, 12.4, 15.6, 16.45]) {
			steel.push(boxGeo(len + 0.3, 0.35, 19.1, mx, sy, 1.5));
		}
		// Fine vertical aluminum facade mullions every 4.2 m.
		for (let x = x0 + 2; x < x1 - 1; x += 4.2) {
			steel.push(boxGeo(0.18, 10.4, 18.9, x, 5.9, 1.5));
		}
	}
	// Clean pale-white concrete vertical portal break dividing the two halves of the station bar.
	cream.push(boxGeo(10.2, 16.9, 19.2, 17, -0.2, 1.5));
	glass.push(boxGeo(5.6, 12.2, 19.45, 17, 2.2, 1.5));

	// 2. Bismarckallee East Main Entrance Hall & iconic cantilevered pale-cream roof canopy ("Bahnhofsvordach").
	//    Matches way/308486108 (along: -36..-11, across: +11..+31).
	glass.push(boxGeo(21.5, 7.1, 13.5, -23.5, 0.2, 17.5));
	for (let x = -34; x <= -13; x += 3.5) {
		dark.push(boxGeo(0.18, 7.1, 13.8, x, 0.2, 17.5));
	}
	dark.push(boxGeo(21.8, 0.24, 13.9, -23.5, 3.6, 17.5));
	// Iconic floating pale-cream flat cantilevered entrance roof slab on 4 tall cylindrical pale columns!
	cream.push(boxGeo(27.5, 0.92, 20.5, -23.5, 7.35, 21.0));
	for (const px of [-34.5, -27.2, -19.8, -12.5]) {
		cream.push(prismGeo(0.42, 0.44, 8.2, 12, px, -0.6, 29.4));
	}
	// Red DB emblem framed on the Bismarckallee entrance glass front.
	cream.push(boxGeo(2.8, 1.85, 0.28, -23.5, 4.9, 24.35));
	redSign.push(boxGeo(2.2, 1.35, 0.34, -23.5, 5.15, 24.42));

	// 3. North-East silver-grey office wing connecting the entrance hall to the 60 m Bahnhofsturm (way/308486107).
	metalBar.push(boxGeo(51, 19.2, 13.5, 28, -0.2, 21.8));
	for (let wy = 2.4; wy <= 16.2; wy += 3.3) {
		glass.push(boxGeo(51.2, 1.75, 13.75, 28, wy, 21.8));
	}
	steel.push(boxGeo(51.6, 0.45, 14.1, 28, 19.1, 21.8));

	// 4. Low connecting concourse podium bridging Hauptbahnhof south end to InterCityHotel (way/236503161).
	concrete.push(boxGeo(10, 6.2, 33, -109, -0.5, 11));
	glass.push(boxGeo(8.2, 4.4, 33.3, -109, 1.0, 11));
	steel.push(boxGeo(10.3, 0.4, 33.4, -109, 5.7, 11));

	// 5. Seamless station-to-tracks Gleis 1 silver gull-wing apron canopy along the west side (across: -8..-17.5).
	const apronW = 9.8, apronZ = -8.0 - apronW / 2;
	concrete.push(boxGeo(202, 3.4, apronW + 1.5, 0, -2.5, apronZ));
	steel.push(boxGeo(198, 0.28, apronW, 0, 5.35, apronZ));
	glass.push(boxGeo(196, 0.16, 3.2, 0, 5.45, apronZ));
	for (let x = -96; x <= 96; x += 12) {
		steel.push(boxGeo(0.32, 0.45, apronW + 0.5, x, 5.2, apronZ));
		steel.push(beamGeo(x, 8.2, -7.8, x, 5.4, -8.0 - apronW + 1.0, 0.15, 0.15));
	}

	mergeBucket(glass, nightLit(mat('#789cb0', { metalness: 0.34, roughness: 0.2 }), 'glass', 1.0), g);
	mergeBucket(blueGlass, nightLit(mat('#5a8db8', { metalness: 0.42, roughness: 0.16 }), 'glass', 0.95), g);
	mergeBucket(metalBar, nightLit(mat('#959fa7', { metalness: 0.32, roughness: 0.44 }), 'facade', 0.65), g);
	mergeBucket(steel, nightLit(mat('#d0d6dc', { metalness: 0.46, roughness: 0.36 }), 'accent', 0.65), g);
	mergeBucket(cream, nightLit(mat('#e2d7c2', { roughness: 0.78 }), 'facade', 0.95), g);
	mergeBucket(concrete, nightLit(mat('#cbc7bf', { roughness: 0.86 }), 'facade', 0.5), g);
	mergeBucket(dark, nightLit(mat('#2d343d', { roughness: 0.58 }), 'arcade', 0.9), g, false);
	mergeBucket(redSign, nightLit(mat('#cf272c', { roughness: 0.4 }), 'accent', 1.2), g, false);

	g.position.set(cx, y, cz);
	g.rotation.y = HBF_ANGLE;
	g.userData.terrain = 'none';
	return g;
}

/**
 * InterCityHotel / Leonardo Hotel Freiburg (way/17062369) immediately south of Hauptbahnhof:
 * iconic interlocking two-tone warm terracotta clinker-brick lower body & full-height south wing
 * paired with a reflective sky-blue glass curtain-wall upper corner and cantilevered steel rooftop pergola.
 */
function createInterCityHotel(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	let cx = 0, cz = 0;
	for (const [x, z] of ring) { cx += x; cz += z; }
	cx /= ring.length; cz /= ring.length;
	const y = terrain.heightAt(cx, cz);

	const brick: THREE.BufferGeometry[] = [];
	const blueGlass: THREE.BufferGeometry[] = [];
	const steel: THREE.BufferGeometry[] = [];
	const darkWin: THREE.BufferGeometry[] = [];
	const redSign: THREE.BufferGeometry[] = [];

	// Dimensions in HBF corridor frame: 20.6 m along tracks (+X = North, -X = South), 36.2 m across (+Z = East, -Z = West).
	const L = 20.6, W = 36.2;
	const lowerH = 16.4, totalH = 35.4;

	// 1. Warm reddish-brown terracotta clinker-brick lower 4 storeys across full footprint.
	brick.push(boxGeo(L, lowerH + 3.2, W, 0, -3.2, 0));

	// 2. Full-height warm terracotta brick SOUTH vertical wing (right third when viewed from tracks: z = +4..+W/2).
	const southW = 12.6;
	const southZ = W / 2 - southW / 2;
	brick.push(boxGeo(L, totalH - lowerH, southW, 0, lowerH, southZ));

	// 3. Reflective sky-blue curtain-wall glass inlaid into the upper 5 floors of the north/front-west corner!
	const glassW = W - southW;
	const glassZ = -W / 2 + glassW / 2;
	blueGlass.push(boxGeo(L - 0.15, totalH - lowerH, glassW - 0.1, 0, lowerH, glassZ));
	// Crisp white-silver curtain-wall mullion grid across the upper blue-glass volume.
	for (let fy = lowerH + 3.1; fy <= totalH; fy += 3.1) {
		steel.push(boxGeo(L + 0.2, 0.24, glassW + 0.15, 0, fy, glassZ));
	}
	for (let x = -L / 2 + 2.6; x <= L / 2 - 2.6; x += 2.6) {
		steel.push(boxGeo(0.18, totalH - lowerH, glassW + 0.22, x, lowerH, glassZ));
	}
	for (let z = -W / 2 + 2.8; z < southZ - southW / 2 - 0.5; z += 2.8) {
		steel.push(boxGeo(L + 0.22, totalH - lowerH, 0.18, 0, lowerH, z));
	}
	steel.push(boxGeo(L + 0.35, 0.45, glassW + 0.3, 0, totalH, glassZ));

	// 4. Punched dark hotel window grid across the terracotta brick walls (glowing warmly at night).
	for (const wy of [4.2, 7.6, 11.0, 14.1]) {
		for (let z = -W / 2 + 2.4; z <= W / 2 - 2.4; z += 3.2) {
			darkWin.push(boxGeo(L + 0.24, 1.8, 1.35, 0, wy, z));
		}
		for (let x = -L / 2 + 2.6; x <= L / 2 - 2.6; x += 3.4) {
			darkWin.push(boxGeo(1.35, 1.8, W + 0.24, x, wy, 0));
		}
	}
	for (let wy = lowerH + 1.8; wy <= totalH - 2.2; wy += 3.2) {
		for (let z = southZ - southW / 2 + 2.1; z <= W / 2 - 2.1; z += 3.1) {
			darkWin.push(boxGeo(L + 0.24, 1.9, 1.35, 0, wy, z));
		}
		for (let x = -L / 2 + 2.6; x <= L / 2 - 2.6; x += 3.4) {
			darkWin.push(boxGeo(1.35, 1.9, southW + 0.24, x, wy, southZ));
		}
	}

	// Red InterCityHotel sign bars on the brick facade (track & Bismarckallee sides).
	redSign.push(boxGeo(0.3, 0.95, 6.2, -L / 2 - 0.12, 26.8, southZ));
	redSign.push(boxGeo(5.2, 0.95, 0.3, 0, 14.8, -W / 2 - 0.12));

	// 5. Iconic cantilevered rooftop steel pergola canopy crowning the terracotta south wing + masts on glass wing.
	const pergY = totalH + 3.0;
	steel.push(boxGeo(L + 2.4, 0.38, southW + 3.2, 0, pergY, southZ));
	for (let x = -L / 2; x <= L / 2; x += 4.2) {
		steel.push(boxGeo(0.24, 0.32, southW + 2.8, x, pergY - 0.15, southZ));
	}
	for (const sx of [-L / 2 + 1.4, L / 2 - 1.4]) {
		for (const sz of [southZ - southW / 2 + 1.2, southZ + southW / 2 - 1.2]) {
			steel.push(boxGeo(0.45, 3.3, 0.45, sx, totalH, sz));
		}
	}
	// Slender rooftop telecom masts on the blue-glass wing.
	steel.push(prismGeo(0.14, 0.1, 6.5, 8, -L / 2 + 2.2, totalH, -W / 2 + 2.5));
	steel.push(prismGeo(0.14, 0.1, 5.2, 8, L / 2 - 2.2, totalH, -W / 2 + 2.5));

	// 6. Grounded trapezoidal brick-framed sky-blue glazed atrium pavilion & 3 tall silver ventilation stacks facing ZOB!
	const trapShape = new THREE.Shape([
		new THREE.Vector2(0.5, -1.4),
		new THREE.Vector2(-6.6, -1.4),
		new THREE.Vector2(-4.8, 7.2),
		new THREE.Vector2(0.5, 7.2)
	]);
	const extrudeTrap = (depth: number, zCenter: number, xOff = 0) =>
		new THREE.ExtrudeGeometry(trapShape, { depth, bevelEnabled: false })
			.translate(-L / 2 + xOff, 0, zCenter - depth / 2);
	// Flanking warm terracotta-brick tapered cheeks (matches photo!) + flush sloped sky-blue glass bay between them.
	brick.push(extrudeTrap(1.35, -6.2), extrudeTrap(1.35, 3.2));
	blueGlass.push(extrudeTrap(8.15, -1.5, -0.05));
	// Fine pale-silver vertical glazing mullions running flush along the sloped glass front + clean top cap.
	const slopeAng = Math.atan2(1.8, 8.6);
	for (let mz = -5.2; mz <= 2.2; mz += 1.48) {
		const bar = new THREE.BoxGeometry(0.16, 8.8, 0.14).rotateZ(-slopeAng).translate(-L / 2 - 5.75, 2.9, mz);
		steel.push(bar);
	}
	steel.push(boxGeo(5.6, 0.28, 10.9, -L / 2 - 2.3, 7.18, -1.5));
	// 3 iconic tall cylindrical silver ventilation stacks grounded on a clean ZOB base plinth.
	steel.push(boxGeo(3.2, 3.4, 7.8, -L / 2 - 5.2, -1.6, 8.7));
	for (let k = 0; k < 3; k++) {
		steel.push(prismGeo(0.78, 0.78, 15.2, 14, -L / 2 - 5.2, -1.4, 6.5 + k * 2.2));
	}

	mergeBucket(brick, nightLit(mat('#9c5a47', { roughness: 0.82 }), 'facade', 0.92), g);
	mergeBucket(blueGlass, nightLit(mat('#5a8db8', { metalness: 0.44, roughness: 0.16 }), 'glass', 1.0), g);
	mergeBucket(steel, nightLit(mat('#d4dce2', { metalness: 0.5, roughness: 0.34 }), 'accent', 0.6), g);
	mergeBucket(darkWin, nightLit(mat('#2d333b', { roughness: 0.45 }), 'window', 0.95), g, false);
	mergeBucket(redSign, nightLit(mat('#d02c2f', { roughness: 0.4 }), 'accent', 1.2), g, false);

	g.position.set(cx, y, cz);
	g.rotation.y = HBF_ANGLE;
	g.userData.terrain = 'none';
	return g;
}

/**
 * Bahnhofsturm ("Solar Tower", Bismarckallee 9, way/144908139): Freiburg's iconic 60 m 19-storey
 * slim high-rise with a full-height deep cobalt-blue photovoltaic solar panel facade on its
 * south-west shaft paired with bright pale-mint/sky-blue reflective curtain-wall glazing.
 */
function createBahnhofsturm(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	let cx = 0, cz = 0;
	for (const [x, z] of ring) { cx += x; cz += z; }
	cx /= ring.length; cz /= ring.length;
	const y = terrain.heightAt(cx, cz);

	const glass: THREE.BufferGeometry[] = [];
	const solar: THREE.BufferGeometry[] = [];
	const steel: THREE.BufferGeometry[] = [];
	const dark: THREE.BufferGeometry[] = [];

	// Footprint in HBF corridor frame: 23.0 m along tracks, 13.6 m across.
	const H = 58.0;
	// Main slender high-rise shaft (north/center portion: 15.5 x 13.4 m rising to 58 m).
	glass.push(boxGeo(15.5, H + 3.0, 13.4, 3.2, -3.0, 0));
	// Iconic full-height deep cobalt-blue photovoltaic solar panel cladding on the west & south-west vertical strip!
	solar.push(boxGeo(7.6, H + 0.5, 13.72, -1.2, 0.2, 0));
	solar.push(boxGeo(15.85, H + 0.5, 6.2, 3.2, 0.2, -3.75));
	// Lower stepped glass-and-solar annex wing on the south flank (7.8 x 12.2 m, 33 m tall).
	glass.push(boxGeo(7.8, 36.0, 12.2, -7.8, -3.0, 0));
	solar.push(boxGeo(8.0, 33.2, 5.2, -7.8, 0.2, -3.65));

	// Crisp white-aluminum horizontal floor spandrels every 3.05 m + vertical curtain-wall mullions.
	for (let fy = 3.2; fy <= H; fy += 3.05) {
		steel.push(boxGeo(15.9, 0.28, 13.85, 3.2, fy, 0));
		if (fy <= 33.2) steel.push(boxGeo(8.1, 0.26, 12.5, -7.8, fy, 0));
	}
	for (const ox of [3.2, 6.8, 10.6]) {
		steel.push(boxGeo(0.24, H, 13.9, ox, 0, 0));
	}
	for (const oz of [-3.2, 0.5, 4.2]) {
		steel.push(boxGeo(15.95, H, 0.24, 3.2, 0, oz));
	}
	// Dark ground-floor plinth colonnade & sharp overhanging anthracite roof cornice lip!
	dark.push(boxGeo(16.0, 4.4, 13.9, 3.2, 0, 0));
	dark.push(boxGeo(16.8, 1.05, 14.8, 3.2, H - 0.1, 0));
	steel.push(boxGeo(17.1, 0.28, 15.1, 3.2, H + 0.95, 0));

	mergeBucket(glass, nightLit(mat('#98c0cc', { metalness: 0.36, roughness: 0.18 }), 'glass', 1.05), g);
	mergeBucket(solar, nightLit(mat('#254278', { metalness: 0.48, roughness: 0.22 }), 'accent', 0.45), g);
	mergeBucket(steel, nightLit(mat('#dfe5ea', { metalness: 0.45, roughness: 0.32 }), 'accent', 0.65), g);
	mergeBucket(dark, nightLit(mat('#2d3540', { roughness: 0.5 }), 'accent', 0.35), g);

	g.position.set(cx, y, cz);
	g.rotation.y = HBF_ANGLE;
	g.userData.terrain = 'none';
	return g;
}

/**
 * Northern Bismarckallee Solar-Glass High-Rise (way/103258935, ~40 m): companion square tower
 * visible behind Hauptbahnhof in pale sky-blue glazing with a central cobalt-blue PV strip.
 */
function createNorthSolarTower(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	let cx = 0, cz = 0;
	for (const [x, z] of ring) { cx += x; cz += z; }
	cx /= ring.length; cz /= ring.length;
	const y = terrain.heightAt(cx, cz);

	const glass: THREE.BufferGeometry[] = [];
	const solar: THREE.BufferGeometry[] = [];
	const steel: THREE.BufferGeometry[] = [];

	const L = 19.6, W = 19.6, H = 40.2;
	glass.push(boxGeo(L, H + 3.0, W, 0, -3.0, 0));
	// Vertical cobalt-blue photovoltaic band on the west/south-west face matching Bahnhofsturm.
	solar.push(boxGeo(5.8, H + 0.2, W + 0.35, -3.5, 0.2, 0));
	solar.push(boxGeo(L + 0.35, H + 0.2, 5.8, 0, 0.2, -3.5));
	for (let fy = 3.4; fy <= H; fy += 3.3) {
		steel.push(boxGeo(L + 0.4, 0.3, W + 0.4, 0, fy, 0));
	}
	for (const o of [-6.5, 0, 6.5]) {
		steel.push(boxGeo(0.28, H, W + 0.45, o, 0, 0));
		steel.push(boxGeo(L + 0.45, H, 0.28, 0, 0, o));
	}
	steel.push(boxGeo(L + 0.6, 0.7, W + 0.6, 0, H, 0));
	steel.push(prismGeo(0.14, 0.08, 4.8, 8, 2, H + 0.7, 0));

	mergeBucket(glass, nightLit(mat('#96becb', { metalness: 0.36, roughness: 0.18 }), 'glass', 1.0), g);
	mergeBucket(solar, nightLit(mat('#284780', { metalness: 0.48, roughness: 0.22 }), 'accent', 0.45), g);
	mergeBucket(steel, nightLit(mat('#e0e5ea', { metalness: 0.45, roughness: 0.32 }), 'accent', 0.65), g);

	g.position.set(cx, y, cz);
	g.rotation.y = HBF_ANGLE;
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
	// Steep Renaissance pitched roof along major axis + stepped gables kept flush inside footprint.
	const L = ax.halfL * 1.82, W = ax.halfW * 1.8;
	roof.push(align(gableGeo(L, W, 8.2, 0, wallH - 0.1, 0)));
	for (const sx of [-1, 1]) {
		for (let step = 0; step < 5; step++) {
			const sw = W * (1 - step * 0.17);
			crimson.push(align(boxGeo(0.95, 1.85, sw, sx * (L / 2 - 0.15), wallH + step * 1.65, 0)));
			trim.push(align(boxGeo(1.1, 0.25, sw + 0.3, sx * (L / 2 - 0.15), wallH + (step + 1) * 1.65, 0)));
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
 * Theater Freiburg (Stadttheater, Heinrich Seeling, 1910): monumental Neo-Baroque carved
 * ochre-buff sandstone theatre on Platz der Alten Synagoge with 5 grand arched entrance portals,
 * 5 tall white-mullioned arched foyer windows, flanking square sandstone corner piers, a circular
 * upper clerestory window gallery, steep conical dark brown-terracotta clay-tile auditorium roof,
 * and a matching pitched brown-tiled stage fly-tower behind.
 */
function createStadttheater(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	let cx = 0, cz = 0;
	for (const [x, z] of ring) { cx += x; cz += z; }
	cx /= ring.length; cz /= ring.length;
	const y = terrain.heightAt(cx, cz);
	const local: Vec2[] = ring.map(([x, z]) => [x - cx, z - cz]);

	// Exact auditorium drum & stage fly-tower centers (verified 0 pts outside the 98-vertex OSM polygon).
	const drumX = -358 - cx, drumZ = -32 - cz;
	const flyX = -390 - cx, flyZ = -39 - cz;
	// Exact east facade normal from (-336.5,-45) to (-342,-15) -> (+0.984, +0.180) directly onto Platz der Alten Synagoge!
	const frontYaw = Math.atan2(-0.18, 0.984);
	const align = (geo: THREE.BufferGeometry) => geo.rotateY(frontYaw);

	const stone: THREE.BufferGeometry[] = [];
	const trim: THREE.BufferGeometry[] = [];
	const tileRoof: THREE.BufferGeometry[] = [];
	const copperTrim: THREE.BufferGeometry[] = [];
	const winGlass: THREE.BufferGeometry[] = [];
	const mullion: THREE.BufferGeometry[] = [];
	const portalDark: THREE.BufferGeometry[] = [];

	const baseH = 14.6;
	// 1. Exact 98-vertex OSM footprint body in warm ochre-buff sandstone + recessed dark-brown flat workshop roof.
	stone.push(extrudeLocal(local, [], -3.5, baseH + 3.5));
	tileRoof.push(extrudeLocal(local.map(([x, z]): Vec2 => [x * 0.98, z * 0.98]), [], baseH - 0.05, 0.35));

	// 2. Monumental Neo-Baroque East Front Facade facing Platz der Alten Synagoge (aligned flush with east wall!).
	const fcx = -338.8 - cx, fcz = -30.5 - cz;

	// Broad classical sandstone entrance steps stepping up from Platz der Alten Synagoge.
	for (let st = 0; st < 3; st++) {
		trim.push(align(boxGeo(4.8 - st * 1.1, 0.45, 28.5 - st * 0.8, 4.6 - st * 0.55, st * 0.42, 0)).translate(fcx, 0, fcz));
	}
	// Gently curved 5-bay foyer front wall + classical projecting stone cornice & frieze.
	stone.push(align(boxGeo(5.2, 15.6, 25.0, 0.2, 0, 0)).translate(fcx, 0, fcz));
	trim.push(align(boxGeo(6.4, 0.95, 36.8, 0.6, 15.1, 0)).translate(fcx, 0, fcz));
	trim.push(align(boxGeo(5.8, 0.55, 26.0, 0.6, 5.7, 0)).translate(fcx, 0, fcz));

	// Two solid square flanking sandstone corner pavilions (left & right of the 5 arched bays, Photos 1 & 3!).
	for (const sz of [-14.4, 14.4]) {
		stone.push(align(boxGeo(7.6, 15.6, 7.4, -0.6, 0, sz)).translate(fcx, 0, fcz));
		trim.push(align(boxGeo(8.3, 0.85, 8.1, -0.6, 15.2, sz)).translate(fcx, 0, fcz));
	}
	// Crisp white exhibition poster banner mounted on the right (north-east) flanking sandstone pier (Photo 1!).
	mullion.push(align(boxGeo(0.24, 5.4, 3.4, 3.35, 8.6, -14.4)).translate(fcx, 0, fcz));

	// 5 monumental arched foyer windows with bright cream-white multipane mullions over 5 dark arched entrance portals!
	for (let i = -2; i <= 2; i++) {
		const bz = i * 4.35;
		// Subtle gentle curve outward proud of the base east wall so every arch & mullion reads crisply!
		const bowX = 2.65 + Math.cos(i * 0.42) * 0.95;
		// Ground-floor arched dark-wood entrance portal (y = 1.2..5.2 m).
		portalDark.push(align(boxGeo(0.75, 3.8, 2.35, bowX, 1.2, bz)).translate(fcx, 0, fcz));
		portalDark.push(align(new THREE.CylinderGeometry(1.18, 1.18, 0.75, 14).rotateZ(Math.PI / 2).translate(bowX, 5.0, bz)).translate(fcx, 0, fcz));
		// Tall monumental arched foyer window above (y = 6.5..12.8 m) with semicircular arched head!
		winGlass.push(align(boxGeo(0.65, 5.4, 2.65, bowX, 6.5, bz)).translate(fcx, 0, fcz));
		winGlass.push(align(new THREE.CylinderGeometry(1.32, 1.32, 0.65, 16).rotateZ(Math.PI / 2).translate(bowX, 11.9, bz)).translate(fcx, 0, fcz));
		// Bright cream-white multipane window mullions (vertical + horizontal transoms, Photos 1 & 3!).
		for (const mz of [-0.65, 0, 0.65]) {
			mullion.push(align(boxGeo(0.2, 6.4, 0.14, bowX + 0.34, 6.6, bz + mz)).translate(fcx, 0, fcz));
		}
		for (const my of [8.2, 9.8, 11.4]) {
			mullion.push(align(boxGeo(0.2, 0.16, 2.7, bowX + 0.34, my, bz)).translate(fcx, 0, fcz));
		}
		// Stone balustrade sill below each arched window.
		trim.push(align(boxGeo(0.75, 0.85, 2.9, bowX + 0.15, 5.7, bz)).translate(fcx, 0, fcz));
	}
	// 6 carved sandstone pilasters framing the 5 bays.
	for (let i = -2.5; i <= 2.5; i += 1) {
		const pz = i * 4.35;
		const bowX = 2.85 + Math.cos(i * 0.42) * 0.95;
		trim.push(align(boxGeo(1.05, 14.8, 1.05, bowX, 0.4, pz)).translate(fcx, 0, fcz));
	}

	// 3. Recessed circular upper clerestory drum & steep CONICAL DARK BROWN-TERRACOTTA CLAY-TILE ROOF (Photos 1 & 3!).
	const drumR = 15.6;
	stone.push(prismGeo(drumR, drumR, 4.4, 32, drumX, baseH + 0.2, drumZ));
	// Continuous ring of 24 rhythmic upper clerestory windows & pale stone piers right beneath the conical roof!
	for (let k = 0; k < 24; k++) {
		const a = (k / 24) * Math.PI * 2;
		const wx = drumX + Math.cos(a) * (drumR + 0.08);
		const wz = drumZ + Math.sin(a) * (drumR + 0.08);
		const wAng = Math.atan2(-Math.cos(a), -Math.sin(a));
		winGlass.push(new THREE.BoxGeometry(2.1, 2.5, 0.28).rotateY(wAng).translate(wx, baseH + 2.8, wz));
		const pa = ((k + 0.5) / 24) * Math.PI * 2;
		mullion.push(new THREE.BoxGeometry(0.45, 3.1, 0.48).rotateY(Math.atan2(-Math.cos(pa), -Math.sin(pa))).translate(drumX + Math.cos(pa) * (drumR + 0.12), baseH + 2.8, drumZ + Math.sin(pa) * (drumR + 0.12)));
	}
	// Thin verdigris-copper eave gutter ring right below the dark-brown clay tiles (Photo 3!).
	copperTrim.push(prismGeo(drumR + 1.05, drumR + 0.95, 0.55, 32, drumX, baseH + 4.35, drumZ));
	// Steep iconic CONICAL DARK BROWN-TERRACOTTA TILED ROOF rising sharply to a peak!
	tileRoof.push(prismGeo(drumR + 1.15, 0.65, 9.4, 32, drumX, baseH + 4.85, drumZ));

	// 4. High Neo-Baroque sandstone stage fly-tower ("Bühnenturm") behind the auditorium with pitched brown-tile roof (Photo 3!).
	stone.push(align(boxGeo(24, 12.2, 22, 0, baseH - 0.5, 0)).translate(flyX, 0, flyZ));
	trim.push(align(boxGeo(24.8, 0.75, 22.8, 0, baseH + 11.4, 0)).translate(flyX, 0, flyZ));
	tileRoof.push(align(gableGeo(25.2, 23.2, 6.2, 0, baseH + 12.0, 0)).translate(flyX, 0, flyZ));

	mergeBucket(stone, nightLit(mat('#d4bc92', { roughness: 0.84 }), 'facade', 0.98), g);
	mergeBucket(trim, nightLit(mat('#c5ac81', { roughness: 0.8 }), 'facade', 1.05), g);
	mergeBucket(tileRoof, nightLit(mat('#6c4234', { roughness: 0.82 }), 'accent', 0.25), g);
	mergeBucket(copperTrim, nightLit(mat('#527c6e', { metalness: 0.28, roughness: 0.45 }), 'accent', 0.45), g);
	mergeBucket(winGlass, nightLit(mat('#324554', { roughness: 0.25, metalness: 0.35 }), 'window', 1.25), g, false);
	mergeBucket(mullion, nightLit(mat('#edeae2', { roughness: 0.68 }), 'facade', 1.0), g, false);
	mergeBucket(portalDark, nightLit(mat('#382920', { roughness: 0.62 }), 'arcade', 1.05), g, false);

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

/**
 * Konzerthaus Freiburg (Dietrich Bangert, 1996) on Konrad-Adenauer-Platz:
 * iconic sweeping triangular cantilevered "Stadtloggia" canopy with crisp white bullnose fascia,
 * dark gravel deck & circular column oculus skylights over 14 tall slender white pillars, curved
 * white NW concrete wing wall, deeply recessed glass foyer with floating entrance porch, bright
 * white stepped Rolf-Böhme-Saal acoustic hall, crisp white Runder Saal & foyer drums, warm
 * rose-beige granite Bertoldstraße colonnade, and twin dark-bronze spiral cone plaza sculptures.
 */
function createKonzerthaus(ring: Vec2[], terrain: Terrain) {
	const g = new THREE.Group();
	let cx = 0, cz = 0;
	for (const [x, z] of ring) { cx += x; cz += z; }
	cx /= ring.length; cz /= ring.length;
	const y = terrain.heightAt(cx, cz);
	const local: Vec2[] = ring.map(([x, z]) => [x - cx, z - cz]);

	let signedArea = 0;
	for (let i = 0; i < local.length; i++) {
		const [x1, z1] = local[i], [x2, z2] = local[(i + 1) % local.length];
		signedArea += x1 * z2 - x2 * z1;
	}
	const outSign = signedArea > 0 ? 1 : -1;

	const granite: THREE.BufferGeometry[] = [];
	const white: THREE.BufferGeometry[] = [];
	const roofDark: THREE.BufferGeometry[] = [];
	const glass: THREE.BufferGeometry[] = [];
	const steel: THREE.BufferGeometry[] = [];
	const bronze: THREE.BufferGeometry[] = [];

	const wallH = 14.2;
	// 1. Base enclosed building volume in warm beige-rose granite (deep footing for sloping west plaza) + dark-gravel roof deck.
	granite.push(extrudeLocal(local, [], -4.6, wallH + 4.4));
	roofDark.push(extrudeLocal(local, [], wallH - 0.1, 0.55));

	// 2. Perimeter facades: Bertoldstraße warm granite colonnade, crisp white overhanging roof fascia,
	//    recessed western transparent foyer glazing, pale curved Runder Saal wall with slit windows, and white East apse.
	let slitAccum = 0;
	for (let i = 0; i < local.length; i++) {
		const [ax, az] = local[i], [bx, bz] = local[(i + 1) % local.length];
		const dx = bx - ax, dz = bz - az;
		const len = Math.hypot(dx, dz);
		if (len < 0.25) continue;
		const mx = (ax + bx) / 2, mz = (az + bz) / 2;
		const nx = (outSign * dz) / len;
		const nz = (-outSign * dx) / len;
		const edgeAng = Math.atan2(-dz, dx);

		// Crisp white concrete cornice fascia around exposed edges (skip edges buried under the Stadtloggia canopy).
		if (!(mx < -15 && mz < 19 && nx < 0.15)) {
			white.push(new THREE.BoxGeometry(len + 0.24, 0.9, 0.85).rotateY(edgeAng).translate(mx + nx * 0.25, wallH + 0.1, mz + nz * 0.25));
		}

		const isWestFoyer = mx < -14 && mx > -34 && mz < -10 && nx < -0.2;
		const isWestRotunda = mx <= -33 && mz >= -12 && mz < 19 && nx < 0.1;
		const isNorthBertold = mx >= -16 && mx <= 47 && mz < -18 && nz < -0.3;
		const isEastApse = mx > 47 && mz < -4 && mz > -20;

		if (isWestFoyer) {
			// Full-height transparent 2-storey foyer curtain wall grounded cleanly to the sloping plaza.
			const fBase = -3.4, fTop = wallH - 0.55, fH = fTop - fBase;
			glass.push(new THREE.BoxGeometry(len + 0.1, fH, 0.3).rotateY(edgeAng).translate(mx + nx * 0.24, fBase + fH / 2, mz + nz * 0.24));
			const mullions = Math.max(1, Math.round(len / 3.0));
			for (let s = 0; s <= mullions; s++) {
				const t = s / mullions;
				steel.push(boxGeo(0.16, fH - 0.1, 0.36, ax + dx * t + nx * 0.28, fBase, az + dz * t + nz * 0.28));
			}
		} else if (isWestRotunda) {
			// Smooth pale-white concrete curved Runder Saal wall wrapping the western arc with tall narrow slit windows (Photo 1!).
			const rBase = -4.2, rTop = wallH - 0.45, rH = rTop - rBase;
			white.push(new THREE.BoxGeometry(len + 0.32, rH, 0.52).rotateY(edgeAng).translate(mx + nx * 0.2, rBase + rH / 2, mz + nz * 0.2));
			slitAccum += len;
			if (slitAccum >= 3.2) {
				slitAccum = 0;
				const pGround = terrain.heightAt(cx + mx, cz + mz) - y;
				glass.push(new THREE.BoxGeometry(0.95, 5.2, 0.26).rotateY(edgeAng).translate(mx + nx * 0.42, pGround + 2.8, mz + nz * 0.42));
				glass.push(new THREE.BoxGeometry(0.7, 2.4, 0.26).rotateY(edgeAng).translate(mx + nx * 0.42, pGround + 8.6, mz + nz * 0.42));
			}
		} else if (isNorthBertold) {
			// Rhythmic recessed granite colonnade piers & dark window bays along Bertoldstraße (Photo 4 left).
			for (const wy of [3.2, 8.8]) {
				glass.push(new THREE.BoxGeometry(Math.max(0.4, len - 0.2), 2.8, 0.26).rotateY(edgeAng).translate(mx + nx * 0.18, wy, mz + nz * 0.18));
			}
			const bays = Math.max(1, Math.floor(len / 3.4));
			for (let b = 0; b <= bays; b++) {
				const t = b / bays;
				granite.push(new THREE.BoxGeometry(0.95, wallH + 2.5, 0.72).rotateY(edgeAng).translate(ax + dx * t + nx * 0.25, (wallH - 2.5) / 2, az + dz * t + nz * 0.25));
			}
		} else if (isEastApse) {
			// Crisp white semicircular East apse with vertical window slits & cantilevered white roof lip (Photo 4 far left).
			white.push(new THREE.BoxGeometry(len + 0.2, wallH + 2.0, 0.55).rotateY(edgeAng).translate(mx + nx * 0.22, (wallH - 2.0) / 2, mz + nz * 0.22));
			glass.push(new THREE.BoxGeometry(Math.max(0.3, len * 0.6), 4.2, 0.35).rotateY(edgeAng).translate(mx + nx * 0.44, 8.6, mz + nz * 0.44));
		}
	}
	// Clean continuous upper white gallery balcony & floating main entrance porch along the west glass foyer (Photo 1 & 3).
	const foyerYaw = Math.atan2(-27.7, -17.1);
	white.push(boxGeo(27.0, 0.45, 2.2, 0, 5.2, 0.6).rotateY(foyerYaw).translate(-24.0, 0, -25.8));
	glass.push(boxGeo(26.8, 0.95, 0.12, 0, 5.7, 1.65).rotateY(foyerYaw).translate(-24.0, 0, -25.8));
	white.push(boxGeo(11.2, 0.72, 3.8, 0, 2.2, 1.4).rotateY(foyerYaw).translate(-25.2, 0, -25.6));

	// 3. MASSIVE RAZOR-SHARP TRIANGULAR CANTILEVERED "STADTLOGGIA" CANOPY (Photos 1, 3, 4, 5)!
	//    One bold straight 79 m front edge from NW blade wall A=[-20,-42] to sharp SW prow tip B=[-64,24],
	//    sweeping back cleanly to C=[-36,17] (clear of Bismarckallee & Novotel!).
	const canopyA: Vec2 = [-20.0, -42.0];
	const canopyB: Vec2 = [-64.0, 24.0];
	const canopyC: Vec2 = [-36.0, 17.0];
	const canopyPoly: Vec2[] = [canopyA, canopyB, canopyC, [-26.0, -4.0], [-15.0, -39.5]];
	// Crisp bright-white soffit & bullnose outer slab + seamless dark-gravel roof deck on top!
	white.push(extrudeLocal(canopyPoly, [], wallH - 0.55, 1.0));
	roofDark.push(extrudeLocal(
		[[-20.8, -40.8], [-62.0, 22.8], [-36.2, 16.2], [-26.5, -4.0], [-15.8, -38.8]],
		[], wallH + 0.44, 0.16
	));
	// Thick rounded white bullnose edge beam along the dramatic 79 m straight west front edge A→B & return B→C.
	for (const [p0, p1] of [[canopyA, canopyB], [canopyB, canopyC]] as [Vec2, Vec2][]) {
		const dx = p1[0] - p0[0], dz = p1[1] - p0[1];
		const len = Math.hypot(dx, dz);
		const ang = Math.atan2(-dz, dx);
		white.push(new THREE.BoxGeometry(len + 0.3, 1.15, 1.1).rotateY(ang).translate((p0[0] + p1[0]) / 2, wallH, (p0[1] + p1[1]) / 2));
	}
	// Iconic full-height curved-nose white exposed-concrete NW wing blade wall at corner A, grounded deeply into plaza!
	const wingBase = terrain.heightAt(cx + canopyA[0], cz + canopyA[1]) - y - 1.5;
	const wingH = wallH + 0.55 - wingBase;
	const wingDx = -15.2 - canopyA[0], wingDz = -40.2 - canopyA[1];
	const wingLen = Math.hypot(wingDx, wingDz);
	const wingAng = Math.atan2(-wingDz, wingDx);
	white.push(new THREE.BoxGeometry(wingLen + 0.6, wingH, 1.55).rotateY(wingAng).translate((canopyA[0] - 15.2) / 2, wingBase + wingH / 2, (canopyA[1] - 40.2) / 2));
	white.push(prismGeo(0.78, 0.78, wingH, 14, canopyA[0], wingBase, canopyA[1]));

	// 4. Forest of 13 tall slender white columns grounded into the sloping plaza + circular roof oculus skylights (Photo 3 & 4)!
	const abDx = canopyB[0] - canopyA[0], abDz = canopyB[1] - canopyA[1];
	const abLen = Math.hypot(abDx, abDz);
	const inX = abDz / abLen, inZ = -abDx / abLen; // (+0.832, +0.555) points inward under the canopy toward the building!
	const colPositions: Vec2[] = [];
	// Outer row hugging the dramatic 79 m straight canopy edge.
	for (const t of [0.07, 0.19, 0.31, 0.44, 0.56, 0.68, 0.79, 0.89]) {
		colPositions.push([canopyA[0] + abDx * t + inX * 2.6, canopyA[1] + abDz * t + inZ * 2.6]);
	}
	// Inner staggered row framing the entrance foyer and the sharp triangular prow (skipping where Runder Saal sits).
	for (const t of [0.12, 0.24, 0.36, 0.66, 0.76]) {
		colPositions.push([canopyA[0] + abDx * t + inX * 8.5, canopyA[1] + abDz * t + inZ * 8.5]);
	}
	for (const [px, pz] of colPositions) {
		const colBase = terrain.heightAt(cx + px, cz + pz) - y - 1.2;
		white.push(prismGeo(0.42, 0.44, wallH - 0.05 - colBase, 12, px, colBase, pz));
		// Cruciform steel collar under the ceiling & crisp white-rimmed circular oculus skylight dome on the roof (Photo 3 & 4!).
		steel.push(boxGeo(2.3, 0.16, 0.18, px, wallH - 0.62, pz));
		steel.push(boxGeo(0.18, 0.16, 2.3, px, wallH - 0.62, pz));
		white.push(prismGeo(1.38, 1.48, 0.36, 16, px, wallH + 0.45, pz));
		glass.push(prismGeo(1.12, 1.24, 0.48, 16, px, wallH + 0.5, pz));
	}

	// 5. Two iconic dark-bronze inverted spiral cone ("Kreisel") sculptures grounded strictly on Konrad-Adenauer-Platz!
	const addSpiralSculpture = (sx: number, sz: number, tiltZ: number) => {
		const baseY = terrain.heightAt(cx + sx, cz + sz) - y - 0.05;
		const tiers = 6;
		for (let t = 0; t < tiers; t++) {
			const r0 = 0.22 + (t / tiers) * 1.42;
			const r1 = 0.22 + ((t + 1) / tiers) * 1.52;
			const disc = prismGeo(r0, r1, 0.46, 16, 0, t * 0.44, 0);
			disc.rotateZ(tiltZ).translate(sx, baseY, sz);
			bronze.push(disc);
		}
	};
	addSpiralSculpture(-49.0, 2.0, 0.14);
	addSpiralSculpture(-54.0, 13.0, -0.2);

	// 6. ICONIC BRIGHT-WHITE SCULPTURAL ROOFTOP VOLUMES (Photo 4 aerial silhouette!!):
	const hallYaw = Math.atan2(-18.3, 59.7);
	const alignHall = (geo: THREE.BufferGeometry) => geo.rotateY(hallYaw);

	// 6a. Huge BRIGHT-WHITE stepped Rolf-Böhme-Saal acoustic hall (44 x 22 m, rising to ~23 m) with dark recessed roof deck!
	//     Twin white stepped side-ribs + bright white end walls + warm north clerestory glazing gallery (Photo 4 top-left!).
	white.push(alignHall(boxGeo(44, 7.6, 21.5, 0, wallH + 0.1, 0)).translate(15.5, 0, -3.5));
	// Raised stepped bright-white parapet wings flanking the dark charcoal center roof!
	white.push(alignHall(boxGeo(44.4, 1.65, 3.6, 0, wallH + 7.5, -9.0)).translate(15.5, 0, -3.5));
	white.push(alignHall(boxGeo(44.4, 1.65, 3.6, 0, wallH + 7.5, 9.0)).translate(15.5, 0, -3.5));
	// Recessed dark charcoal flat hall roof deck + 3 skylight hatches.
	roofDark.push(alignHall(boxGeo(42.5, 0.5, 14.5, 0, wallH + 7.45, 0)).translate(15.5, 0, -3.5));
	for (const hx of [-11, 2, 13]) {
		steel.push(alignHall(boxGeo(4.8, 0.9, 3.4, hx, wallH + 7.9, 0)).translate(15.5, 0, -3.5));
	}
	// Warm illuminated upper vertical clerestory window gallery on the north side of Rolf-Böhme-Saal (Photo 4!).
	glass.push(alignHall(boxGeo(26, 2.8, 0.32, 3, wallH + 4.3, -10.85)).translate(15.5, 0, -3.5));
	for (let gx = -9; gx <= 15; gx += 2.4) {
		white.push(alignHall(boxGeo(0.28, 2.9, 0.42, gx, wallH + 4.3, -10.88)).translate(15.5, 0, -3.5));
	}

	// 6b. Iconic BRIGHT-WHITE cylindrical "Runder Saal" drum rising boldly from plaza level right through the dark roof!
	//     Visible both underneath the canopy (with vertical slit windows, Photo 1) AND as the big white ring on the roof (Photo 4!).
	const rsX = -27.5, rsZ = -0.5, rsR = 10.2;
	white.push(prismGeo(rsR, rsR, wallH + 6.0, 32, rsX, -0.8, rsZ));
	// Vertical tall slit windows along the exposed western side of the Runder Saal cylinder (Photo 1!).
	for (let k = -4; k <= 3; k++) {
		const a = Math.PI + k * 0.24;
		const wx = rsX + Math.cos(a) * (rsR + 0.08);
		const wz = rsZ + Math.sin(a) * (rsR + 0.08);
		const wAng = Math.atan2(-Math.cos(a), -Math.sin(a));
		glass.push(new THREE.BoxGeometry(0.95, 5.2, 0.26).rotateY(wAng).translate(wx, 3.6, wz));
		glass.push(new THREE.BoxGeometry(0.75, 2.2, 0.26).rotateY(wAng).translate(wx, 9.6, wz));
	}
	// Recessed dark inner circle + raised white outer ring lip + square glazed oculus skylight on top of Runder Saal (Photo 4!).
	roofDark.push(prismGeo(rsR - 1.3, rsR - 1.3, 0.45, 28, rsX, wallH + 5.15, rsZ));
	for (let i = 0; i < 24; i++) {
		const a = (i / 24) * Math.PI * 2;
		const px = rsX + Math.cos(a) * (rsR - 0.55);
		const pz = rsZ + Math.sin(a) * (rsR - 0.55);
		white.push(boxGeo(1.15, 1.15, 2.8, 0, 0, 0).rotateY(-a).translate(px, wallH + 5.2, pz));
	}
	steel.push(boxGeo(6.4, 0.9, 6.4, 0, 0, 0).rotateY(hallYaw).translate(rsX, wallH + 5.55, rsZ));
	glass.push(boxGeo(5.6, 1.05, 5.6, 0, 0, 0).rotateY(hallYaw).translate(rsX, wallH + 5.6, rsZ));

	// 6c. Secondary BRIGHT-WHITE circular foyer drum & twin stair cylinders behind Runder Saal (Photo 4 center-top!).
	white.push(prismGeo(7.0, 7.0, 4.6, 26, -11.0, wallH, 13.5));
	roofDark.push(prismGeo(6.2, 6.2, 0.4, 24, -11.0, wallH + 4.35, 13.5));
	glass.push(boxGeo(4.8, 0.7, 3.8, 0, 0, 0).rotateY(hallYaw).translate(-11.0, wallH + 4.65, 13.5));
	// Twin smaller bright-white circular stair/acoustic shafts beside it.
	white.push(prismGeo(2.8, 2.8, 5.6, 18, -17.5, wallH, 11.2));
	white.push(prismGeo(2.5, 2.5, 6.2, 18, -3.5, wallH, 18.2));

	mergeBucket(granite, nightLit(mat('#c5b2a2', { roughness: 0.8 }), 'facade', 0.88), g);
	mergeBucket(white, nightLit(mat('#f0ede6', { roughness: 0.72 }), 'facade', 1.05), g);
	mergeBucket(roofDark, nightLit(mat('#54534e', { roughness: 0.85 }), 'accent', 0.22), g);
	mergeBucket(glass, nightLit(mat('#658599', { roughness: 0.18, metalness: 0.42 }), 'window', 1.15), g, false);
	mergeBucket(steel, nightLit(mat('#434952', { roughness: 0.42, metalness: 0.52 }), 'accent', 0.35), g, false);
	mergeBucket(bronze, nightLit(mat('#3d3835', { roughness: 0.48, metalness: 0.55 }), 'accent', 0.4), g);

	g.position.set(cx, y, cz);
	g.userData.terrain = 'none';
	return g;
}

/** Building IDs rendered as bespoke architectural monuments or transit infrastructure instead of generic extrusions. */
export const CUSTOM_MONUMENT_IDS = new Set([
	'way/146291827', // Herz-Jesu-Kirche
	'way/219971985', // Universitätsbibliothek
	'way/233444291', // Hauptbahnhof main concourse & elevated bar
	'way/308486107', // Hauptbahnhof north-east office wing (integrated into createHauptbahnhof)
	'way/308486108', // Hauptbahnhof Bismarckallee entrance hall & cream canopy (integrated into createHauptbahnhof)
	'way/236503161', // Hauptbahnhof south connecting podium (integrated into createHauptbahnhof)
	'way/17062369', // InterCityHotel / Leonardo Hotel Freiburg
	'way/144908139', // Bahnhofsturm (60 m Solar Tower, Bismarckallee 9)
	'way/103258935', // Northern Bismarckallee Solar-Glass Tower
	'way/146291591', // Colombischlössle
	'relation/5626', // Kollegiengebäude I
	'way/23226923', // Altes Rathaus
	'relation/6824', // Neues Rathaus
	'way/23226919', // Neues Rathaus duplicate OSM outer way (prevents z-fighting with relation/6824)
	'way/551176977', // Connecting passage between Altes & Neues Rathaus (overlaps corner)
	'way/113767229', // Theater Freiburg (Stadttheater)
	'way/17062362', // Konzerthaus Freiburg (Dietrich Bangert, 1996)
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
	'way/429699075', // Bismarckturm
	// Sculpted 350 m spiraling Y-core megaproject spire (modeled in architecture.ts)
	'feature/mega-tower'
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
	const intercity = byId('way/17062369');
	if (intercity) group.add(createInterCityHotel(intercity.ring, terrain));
	const solarTower = byId('way/144908139');
	if (solarTower) group.add(createBahnhofsturm(solarTower.ring, terrain));
	const northTower = byId('way/103258935');
	if (northTower) group.add(createNorthSolarTower(northTower.ring, terrain));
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
	const konzerthaus = byId('way/17062362');
	if (konzerthaus) group.add(createKonzerthaus(konzerthaus.ring, terrain));
	const synPool = u.water.find((w) => w.id === 'relation/9385342' && w.ring);
	if (synPool?.ring) group.add(createSynagogeMemorial(synPool.ring, terrain));
	group.userData.terrain = 'none';
	return group;
}
