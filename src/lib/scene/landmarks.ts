import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { principalAxis } from '#lib/engine/geo.ts';
import type { Fate, LandmarkId, Vec2 } from '#lib/engine/types.ts';
import type { Universe } from '#lib/engine/universe.ts';
import { nightLit } from './nightlight';
import { delayFor, easeInOut, localT, TRANSITION_SECONDS } from './transition';

const mat = (color: string, extra: THREE.MeshStandardMaterialParameters = {}) =>
	new THREE.MeshStandardMaterial({ color, roughness: 0.82, flatShading: true, ...extra });

function mergeBucket(geos: THREE.BufferGeometry[], m: THREE.Material, parent: THREE.Group) {
	if (!geos.length) return;
	// ExtrudeGeometry is non-indexed while Box/Cylinder are indexed; normalise before merging.
	const norm = geos.map((geo) => {
		const g2 = geo.index ? geo.toNonIndexed() : geo;
		g2.deleteAttribute('uv');
		return g2;
	});
	const mesh = new THREE.Mesh(mergeGeometries(norm), m);
	mesh.castShadow = mesh.receiveShadow = true;
	parent.add(mesh);
}

/** Build a true open-vault ground floor with a central tramway arch and flanking pedestrian arches along local X. */
function openArchBase(
	depthX: number,
	widthZ: number,
	height: number,
	archW: number,
	archH: number,
	sideArchW: number,
	stone: THREE.BufferGeometry[],
	trim: THREE.BufferGeometry[],
	cx = 0,
	cz = 0
) {
	const halfW = widthZ / 2;
	const innerPierStart = archW / 2;
	const innerPierW = sideArchW > 0 ? 1.5 : halfW - innerPierStart;
	// Foundation piers reaching 2 m below ground.
	for (const s of [-1, 1]) {
		stone.push(boxGeo(depthX, height + 2, innerPierW, cx, -2, cz + s * (innerPierStart + innerPierW / 2)));
		if (sideArchW > 0) {
			const outerStart = innerPierStart + innerPierW + sideArchW;
			const outerW = Math.max(1.2, halfW - outerStart);
			stone.push(boxGeo(depthX, height + 2, outerW, cx, -2, cz + s * (outerStart + outerW / 2)));
			// Side arch lintel above pedestrian passage.
			stone.push(boxGeo(depthX, height - (archH - 1.6), sideArchW + 0.2, cx, archH - 1.6, cz + s * (innerPierStart + innerPierW + sideArchW / 2)));
		}
		// Pointed arch haunch spandrels at top corners of the central tram vault.
		trim.push(boxGeo(depthX + 0.25, 1.4, 0.9, cx, archH - 1.4, cz + s * (archW / 2 - 0.35)));
	}
	// Solid masonry above the tram arch vault.
	stone.push(boxGeo(depthX, height - archH, widthZ, cx, archH, cz));
	// Stone voussoir arch-ring highlight on both portals.
	for (const sx of [-1, 1]) {
		const px = cx + sx * (depthX / 2 + 0.08);
		trim.push(boxGeo(0.28, 0.65, archW + 1.2, px, archH - 0.1, cz));
	}
}

interface Built {
	group: THREE.Group;
	tinted: THREE.MeshStandardMaterial[];
	banner?: THREE.Mesh;
}

function frame(ring: Vec2[] | undefined, fallback: Vec2) {
	if (!ring) return { c: fallback, angle: 0, halfL: 10, halfW: 10 };
	const a = principalAxis(ring);
	const major = a.major[0] < 0 ? [-a.major[0], -a.major[1]] : a.major;
	return { c: a.c, angle: Math.atan2(-major[1], major[0]), halfL: a.halfL, halfW: a.halfW };
}

function bannerMesh(w: number, h: number, x: number, y: number, z: number, rotY: number) {
	const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h).translate(0, h / 2, 0), mat('#b23a2e', { side: THREE.DoubleSide }));
	m.position.set(x, y, z);
	m.rotation.y = rotY;
	m.visible = false;
	return m;
}

function beamGeo(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w: number, d = w) {
	const dir = new THREE.Vector3(bx - ax, by - ay, bz - az);
	const len = dir.length();
	const g = new THREE.BoxGeometry(w, len, d);
	g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize()));
	g.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
	return g;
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

/**
 * Freiburger Münster (1200–1513): Buntsandstein Gothic cathedral with its 116 m openwork west
 * tower, flying-buttressed nave, late-Romanesque rose-window transept with the 1620 Renaissance
 * south porch, twin Hahnentürme, and the taller High-Gothic choir with radiating ambulatory chapels.
 */
function muenster(ring: Vec2[] | undefined, at: Vec2): Built {
	const f = frame(ring, at);
	const L = Math.max(f.halfL, 58);
	const stone = nightLit(mat('#c7876f'), 'cathedral', 1.25);
	const trim = nightLit(mat('#b3715a'), 'cathedral', 1.15);
	const dark = nightLit(mat('#473029'), 'window', 0.45);
	const roof = nightLit(mat('#a65640'), 'accent', 0.35);
	const porch = nightLit(mat('#e7dfd0'), 'cathedral', 1.15);
	const dial = nightLit(mat('#f4efe2'), 'window', 0.85);

	const G = {
		stone: [] as THREE.BufferGeometry[],
		trim: [] as THREE.BufferGeometry[],
		dark: [] as THREE.BufferGeometry[],
		roof: [] as THREE.BufferGeometry[],
		porch: [] as THREE.BufferGeometry[],
		dial: [] as THREE.BufferGeometry[]
	};

	const addPinnacle = (x: number, y: number, z: number, r: number, h: number) => {
		G.trim.push(prismGeo(r, r * 0.85, h * 0.45, 4, x, y, z, Math.PI / 4));
		G.trim.push(prismGeo(r * 0.9, 0.08, h * 0.55, 4, x, y + h * 0.45, z, Math.PI / 4));
	};

	// Foundation plinth reaches 2 m below origin so Münsterplatz slopes never expose a gap.
	G.trim.push(boxGeo(L * 1.92, 2.4, 30, 0, -2.0, 0));

	// ---- 1. West Tower (116 m) at local -X
	const tx = -L + 10;
	// Stepped square shaft (0..45 m) with heavy corner buttresses and flanking chapels.
	G.stone.push(boxGeo(16.8, 17, 16.8, tx, 0, 0));
	G.stone.push(boxGeo(15.2, 16, 15.2, tx, 17, 0));
	G.stone.push(boxGeo(13.8, 13, 13.8, tx, 33, 0));
	// Flanking west side-chapels hugging the tower base.
	for (const s of [-1, 1]) {
		G.stone.push(boxGeo(12, 13.5, 6.2, tx + 2, 0, s * 11.2));
		G.roof.push(gableGeo(12, 6.4, 3.2, tx + 2, 13.5, s * 11.2));
	}
	// Stepped corner buttresses on all 4 corners of the square shaft + setback pinnacles.
	for (const sx of [-1, 1]) {
		for (const sz of [-1, 1]) {
			G.trim.push(boxGeo(3.2, 17, 3.2, tx + sx * 8.4, 0, sz * 8.4));
			G.trim.push(boxGeo(2.5, 16, 2.5, tx + sx * 7.6, 17, sz * 7.6));
			G.trim.push(boxGeo(2.0, 14, 2.0, tx + sx * 6.9, 33, sz * 6.9));
			addPinnacle(tx + sx * 8.5, 17, sz * 8.5, 0.85, 6.5);
			addPinnacle(tx + sx * 7.7, 33, sz * 7.7, 0.75, 6.5);
			addPinnacle(tx + sx * 7.0, 46.5, sz * 7.0, 0.85, 8.5);
		}
	}
	// String courses & cantilevered star balustrade gallery (transition square → octagon).
	G.trim.push(boxGeo(17.6, 0.9, 17.6, tx, 16.6, 0));
	G.trim.push(boxGeo(16.2, 0.9, 16.2, tx, 32.6, 0));
	G.trim.push(boxGeo(16.4, 1.5, 16.4, tx, 45.2, 0));
	G.trim.push(prismGeo(8.2, 8.4, 1.6, 8, tx, 46.2, 0));

	// West portal, pointed Wimperg gable, lancet window, famous clock, and forecourt columns.
	const wf = tx - 8.4;
	G.dark.push(boxGeo(1.6, 10.5, 6.2, wf + 0.4, 0, 0));
	G.trim.push(boxGeo(2.0, 10.5, 1.0, wf, 0, -3.5), boxGeo(2.0, 10.5, 1.0, wf, 0, 3.5));
	G.trim.push(prismGeo(0.35, 0.35, 9.5, 6, wf - 0.3, 0, 0));
	// Triangular Wimperg gable over the west portal.
	G.trim.push(gableGeo(1.6, 8.2, 7.2, wf - 0.1, 10.5, 0));
	// Tall west lancet window above the portal.
	G.dark.push(boxGeo(0.7, 9.5, 3.6, tx - 7.7, 19.5, 0));
	G.dial.push(boxGeo(0.4, 8.6, 2.6, tx - 7.8, 19.9, 0));
	G.trim.push(boxGeo(0.5, 8.8, 0.3, tx - 7.9, 19.8, 0));
	// Circular clock face on west facade (white ring + terracotta inner disc).
	G.dial.push(new THREE.CylinderGeometry(2.6, 2.6, 0.5, 16).rotateZ(Math.PI / 2).translate(tx - 7.1, 35.8, 0));
	G.roof.push(new THREE.CylinderGeometry(1.7, 1.7, 0.6, 16).rotateZ(Math.PI / 2).translate(tx - 7.15, 35.8, 0));
	// Three iconic sandstone columns in front of the west portal.
	for (const z of [-4.2, 0, 4.2]) {
		G.trim.push(prismGeo(0.65, 0.55, 1.8, 8, wf - 3.6, 0, z));
		G.stone.push(prismGeo(0.38, 0.3, 8.2, 8, wf - 3.6, 1.8, z));
	}

	// Octagonal open belfry (y = 47..72 m): recessed dark core framed by 8 outer stone piers & arches.
	G.dark.push(prismGeo(5.6, 5.4, 24.5, 8, tx, 47.5, 0));
	const octR = 6.7;
	for (let i = 0; i < 8; i++) {
		const a0 = (i / 8) * Math.PI * 2 + Math.PI / 8;
		const a1 = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
		const px0 = tx + Math.cos(a0) * octR, pz0 = Math.sin(a0) * octR;
		const px1 = tx + Math.cos(a1) * octR, pz1 = Math.sin(a1) * octR;
		// Corner buttress pier & pinnacle turret around the octagon.
		G.stone.push(prismGeo(1.15, 0.95, 25, 6, px0, 47, pz0));
		addPinnacle(px0, 71.5, pz0, 0.85, 8.5);
		// Mid-level & upper pointed arch lintels bridging adjacent piers.
		G.trim.push(beamGeo(px0, 56, pz0, px1, 56, pz1, 0.75, 0.75));
		G.trim.push(beamGeo(px0, 71.2, pz0, px1, 71.2, pz1, 0.95, 0.95));
		// Central vertical tracery mullion in each belfry window.
		G.trim.push(beamGeo((px0 + px1) / 2, 47.5, (pz0 + pz1) / 2, (px0 + px1) / 2, 71, (pz0 + pz1) / 2, 0.42, 0.42));
	}
	G.trim.push(prismGeo(7.3, 7.1, 1.2, 8, tx, 71.2, 0));

	// Openwork filigree octagonal spire (y = 72..115 m): shadowed inner pyramid + 8 tapering ribs + rings + lattice.
	G.dark.push(prismGeo(4.8, 0.25, 42, 8, tx, 72.5, 0));
	const spireBase = 72.2, spireTop = 115.2, spireH = spireTop - spireBase;
	const spireR = (y: number) => 6.5 * (1 - (y - spireBase) / spireH) + 0.35 * ((y - spireBase) / spireH);
	for (let i = 0; i < 8; i++) {
		const a0 = (i / 8) * Math.PI * 2 + Math.PI / 8;
		const a1 = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
		// Main tapering corner stone rib.
		G.stone.push(
			beamGeo(
				tx + Math.cos(a0) * spireR(spireBase), spireBase, Math.sin(a0) * spireR(spireBase),
				tx + Math.cos(a0) * spireR(spireTop), spireTop, Math.sin(a0) * spireR(spireTop),
				0.72, 0.72
			)
		);
		// Horizontal tracery rings & diagonal filigree cross-bars.
		const rings = [77, 82.5, 88, 93.5, 99, 104.5, 110];
		for (let r = 0; r < rings.length; r++) {
			const y0 = rings[r], rad0 = spireR(y0);
			const x0 = tx + Math.cos(a0) * rad0, z0 = Math.sin(a0) * rad0;
			const x1 = tx + Math.cos(a1) * rad0, z1 = Math.sin(a1) * rad0;
			G.trim.push(beamGeo(x0, y0, z0, x1, y0, z1, 0.42, 0.42));
			if (r + 1 < rings.length) {
				const y1 = rings[r + 1], rad1 = spireR(y1);
				const xm = tx + Math.cos((a0 + a1) / 2) * rad1, zm = Math.sin((a0 + a1) / 2) * rad1;
				G.trim.push(beamGeo(x0, y0, z0, xm, y1, zm, 0.3, 0.3));
				G.trim.push(beamGeo(x1, y0, z1, xm, y1, zm, 0.3, 0.3));
			}
		}
	}
	// Kreuzblume finial & summit cross (115..118.5 m).
	G.trim.push(prismGeo(0.95, 0.25, 2.2, 8, tx, spireTop - 0.2, 0));
	G.trim.push(boxGeo(0.35, 2.6, 0.35, tx, spireTop + 1.5, 0));
	G.trim.push(boxGeo(1.7, 0.32, 0.32, tx, spireTop + 2.8, 0));

	// ---- 2. Nave (6 bays) between West Tower and Transept
	const naveStart = tx + 8.0, naveEnd = 1.0;
	const naveLen = naveEnd - naveStart, naveX = (naveStart + naveEnd) / 2;
	const naveW = 13.6, aisleW = 28.0;
	G.stone.push(boxGeo(naveLen, 25.0, naveW, naveX, 0, 0));
	G.stone.push(boxGeo(naveLen, 13.5, aisleW, naveX, 0, 0));
	G.roof.push(gableGeo(naveLen + 0.6, naveW + 0.8, 13.5, naveX, 25.0, 0));
	G.roof.push(gableGeo(naveLen, aisleW + 0.4, 4.4, naveX, 13.5, 0));
	// Nave flying buttresses, outer pinnacle piers, and pointed bay windows.
	const naveBays = 6;
	for (let b = 0; b <= naveBays; b++) {
		const bx = naveStart + (b / naveBays) * naveLen;
		for (const s of [-1, 1]) {
			// Outer aisle buttress pier + tall Gothic pinnacle.
			G.trim.push(boxGeo(1.7, 19.5, 3.0, bx, 0, s * (aisleW / 2 + 1.1)));
			addPinnacle(bx, 19.5, s * (aisleW / 2 + 1.2), 0.72, 7.2);
			// Double flying buttress arches leaping from outer pier to nave clerestory.
			G.trim.push(beamGeo(bx, 15.8, s * (aisleW / 2 + 0.5), bx, 21.0, s * (naveW / 2 - 0.2), 0.65, 0.95));
			G.trim.push(beamGeo(bx, 19.4, s * (aisleW / 2 + 0.5), bx, 24.4, s * (naveW / 2 - 0.2), 0.65, 0.95));
			if (b < naveBays) {
				const wx = bx + naveLen / naveBays / 2;
				G.dark.push(boxGeo(2.8, 8.2, 0.4, wx, 3.0, s * (aisleW / 2 + 0.1)));
				G.dark.push(boxGeo(2.6, 7.2, 0.4, wx, 16.2, s * (naveW / 2 + 0.1)));
			}
		}
	}

	// ---- 3. Late-Romanesque Transept (north & south rose-window gables) + Renaissance-Vorhalle (south)
	const trX = naveEnd + 6.0, trW = 12.0, trSpan = 38.0;
	G.stone.push(boxGeo(trW, 24.5, trSpan, trX, 0, 0));
	const trRoof = gableGeo(trSpan + 0.4, trW + 0.6, 12.5, 0, 24.5, 0);
	trRoof.rotateY(Math.PI / 2);
	trRoof.translate(trX, 0, 0);
	G.roof.push(trRoof);
	// Triangular stone gable walls + rose windows + Romanesque triple-arch windows on North & South faces.
	for (const s of [-1, 1]) {
		const fz = s * (trSpan / 2);
		const gableWall = gableGeo(0.7, trW, 12.0, 0, 24.5, 0);
		gableWall.rotateY(Math.PI / 2);
		gableWall.translate(trX, 0, fz - s * 0.25);
		G.stone.push(gableWall);
		// Circular rose window.
		G.trim.push(new THREE.CylinderGeometry(3.1, 3.1, 0.5, 16).rotateX(Math.PI / 2).translate(trX, 18.2, fz + s * 0.05));
		G.dark.push(new THREE.CylinderGeometry(2.4, 2.4, 0.6, 16).rotateX(Math.PI / 2).translate(trX, 18.2, fz + s * 0.12));
		G.dial.push(new THREE.CylinderGeometry(0.6, 0.6, 0.7, 8).rotateX(Math.PI / 2).translate(trX, 18.2, fz + s * 0.14));
		// Triple Romanesque arched windows below the rose.
		for (const dx of [-3.0, 0, 3.0]) {
			G.dark.push(boxGeo(1.7, 5.2, 0.45, trX + dx, 9.2, fz + s * 0.1));
		}
		// Transept corner buttresses.
		for (const sx of [-1, 1]) G.trim.push(boxGeo(1.6, 24.8, 1.6, trX + sx * (trW / 2), 0, fz));
	}
	// Iconic pale 1620 Renaissance-Vorhalle (3-arched portico) in front of the South Transept (+Z).
	const pz = trSpan / 2 + 2.8;
	G.porch.push(boxGeo(11.0, 0.9, 5.6, trX, 0, pz));
	G.porch.push(boxGeo(11.4, 2.2, 6.0, trX, 7.0, pz));
	G.porch.push(boxGeo(11.8, 1.1, 6.4, trX, 9.2, pz)); // balustrade parapet
	G.dark.push(boxGeo(8.8, 6.2, 3.8, trX, 0.9, pz - 0.5));
	for (const dx of [-4.6, -1.6, 1.6, 4.6]) {
		G.porch.push(prismGeo(0.42, 0.36, 6.2, 8, trX + dx, 0.9, pz + 2.4));
		G.porch.push(boxGeo(0.9, 1.4, 0.9, trX + dx, 9.5, pz + 2.5));
	}

	// ---- 4. Twin Hahnentürme (Cock Towers) flanking crossing/choir transition
	const htX = trX + trW / 2 + 2.2;
	for (const s of [-1, 1]) {
		const hz = s * 10.6;
		// Romanesque lower square shaft (0..38 m) with string courses and paired windows.
		G.stone.push(boxGeo(6.2, 38, 6.2, htX, 0, hz));
		for (const wy of [14, 23, 31]) {
			G.trim.push(boxGeo(6.7, 0.55, 6.7, htX, wy - 1.2, hz));
			for (const o of [-1.2, 1.2]) {
				G.dark.push(boxGeo(1.1, 3.6, 6.5, htX + o, wy, hz));
				G.dark.push(boxGeo(6.5, 3.6, 1.1, htX, wy, hz + o));
			}
		}
		// Gothic upper octagonal belfry (38..48 m) + 4 corner pinnacles.
		G.trim.push(boxGeo(6.9, 0.9, 6.9, htX, 37.6, hz));
		G.dark.push(prismGeo(2.6, 2.5, 10, 8, htX, 38.2, hz));
		for (const sx of [-1, 1]) for (const sz of [-1, 1]) addPinnacle(htX + sx * 3.1, 38.2, hz + sz * 3.1, 0.45, 7.5);
		for (let i = 0; i < 8; i++) {
			const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
			G.stone.push(prismGeo(0.55, 0.48, 10.2, 6, htX + Math.cos(a) * 3.1, 38.0, hz + Math.sin(a) * 3.1));
			// 8-ribbed openwork spire (48..64 m).
			G.stone.push(beamGeo(htX + Math.cos(a) * 3.0, 48.2, hz + Math.sin(a) * 3.0, htX, 64.0, hz, 0.36, 0.36));
		}
		G.dark.push(prismGeo(2.3, 0.15, 15.2, 8, htX, 48.2, hz));
		G.trim.push(boxGeo(0.22, 2.4, 0.22, htX, 63.6, hz), boxGeo(1.2, 0.22, 0.22, htX, 64.8, hz));
	}

	// ---- 5. High-Gothic Choir (taller & wider than the nave!) + Polygonal East Apse + Ambulatory Chapel Wreath
	const choirStart = trX + trW / 2, apseX = L - 15.5;
	const choirLen = apseX - choirStart, choirX = (choirStart + apseX) / 2;
	const choirW = 16.0, choirH = 28.0, choirRoofH = 15.8;
	G.stone.push(boxGeo(choirLen, choirH, choirW, choirX, 0, 0));
	G.roof.push(gableGeo(choirLen + 0.5, choirW + 0.8, choirRoofH, choirX, choirH, 0));
	// Polygonal east apse + hipped conical roof seamlessly joining the choir ridge.
	G.stone.push(prismGeo(choirW / 2, choirW / 2, choirH, 10, apseX, 0, 0));
	G.roof.push(prismGeo(choirW / 2 + 0.4, 0.35, choirRoofH, 10, apseX, choirH, 0));
	// Lower ambulatory aisles & radiating east chapels.
	const ambW = 31.0;
	G.stone.push(boxGeo(choirLen, 15.2, ambW, choirX, 0, 0));
	G.roof.push(gableGeo(choirLen, ambW + 0.4, 4.0, choirX, 15.2, 0));
	G.stone.push(prismGeo(ambW / 2, ambW / 2, 15.0, 12, apseX, 0, 0));
	G.roof.push(prismGeo(ambW / 2 + 0.3, choirW / 2, 4.2, 12, apseX, 15.0, 0));
	// Choir side flying buttresses & tall clerestory windows.
	const choirBays = 4;
	for (let b = 1; b <= choirBays; b++) {
		const bx = choirStart + (b / choirBays) * choirLen;
		for (const s of [-1, 1]) {
			G.trim.push(boxGeo(1.8, 22.0, 3.2, bx, 0, s * (ambW / 2 + 1.0)));
			addPinnacle(bx, 22.0, s * (ambW / 2 + 1.2), 0.78, 7.6);
			G.trim.push(beamGeo(bx, 17.5, s * (ambW / 2 + 0.3), bx, 23.2, s * (choirW / 2 - 0.2), 0.65, 0.95));
			G.trim.push(beamGeo(bx, 21.5, s * (ambW / 2 + 0.3), bx, 27.2, s * (choirW / 2 - 0.2), 0.65, 0.95));
			const wx = bx - choirLen / choirBays / 2;
			G.dark.push(boxGeo(2.8, 9.2, 0.4, wx, 3.4, s * (ambW / 2 + 0.1)));
			G.dark.push(boxGeo(2.8, 9.6, 0.4, wx, 17.2, s * (choirW / 2 + 0.1)));
		}
	}
	// Radial flying buttresses & chapel buttress piers wrapping the polygonal east apse.
	for (let i = -2; i <= 2; i++) {
		const a = (i / 3) * (Math.PI / 2);
		const ca = Math.cos(a), sa = Math.sin(a);
		const ox = apseX + ca * (ambW / 2 + 0.9), oz = sa * (ambW / 2 + 0.9);
		const ix = apseX + ca * (choirW / 2 - 0.2), iz = sa * (choirW / 2 - 0.2);
		G.trim.push(prismGeo(1.4, 1.3, 21.5, 4, ox, 0, oz, a + Math.PI / 4));
		addPinnacle(ox, 21.5, oz, 0.75, 7.4);
		G.trim.push(beamGeo(ox, 17.5, oz, ix, 23.2, iz, 0.65, 0.9));
		G.trim.push(beamGeo(ox, 21.2, oz, ix, 27.2, iz, 0.65, 0.9));
	}

	const g = new THREE.Group();
	for (const [geos, m] of [
		[G.stone, stone], [G.trim, trim], [G.dark, dark], [G.roof, roof], [G.porch, porch], [G.dial, dial]
	] as const) mergeBucket(geos, m, g);
	const banner = bannerMesh(9, 22, wf - 0.8, 12, 0, -Math.PI / 2);
	g.add(banner);
	g.position.set(f.c[0], 0, f.c[1]);
	g.rotation.y = f.angle;
	return { group: g, tinted: [stone, trim, dark, roof, porch], banner };
}

/**
 * Martinstor (1202, heightened 1901 by Carl Schäfer to ~63 m): weathered medieval stone base with
 * open central tramway vault and side pedestrian passages, cantilevered machicolation gallery, four
 * corner bartizan turrets, steep Neo-Gothic hipped roof with two tiers of dormers, and a ridge spirelet.
 */
function martinstor(at: Vec2): Built {
	// Align local +X along Kaiser-Joseph-Straße (0.26, -0.96) so the tramway arch runs straight through.
	const angle = Math.atan2(0.96, 0.26);
	const stone = nightLit(mat('#cfc3ad'), 'facade', 1.1);
	const trim = nightLit(mat('#b3a38b'), 'facade', 1.0);
	const roof = nightLit(mat('#984735'), 'accent', 0.35);
	const slate = nightLit(mat('#5d646b'), 'accent', 0.35);
	const dark = nightLit(mat('#322a26'), 'window', 0.85);
	const plaster = nightLit(mat('#e8e0cf'), 'facade', 1.25);

	const G = {
		stone: [] as THREE.BufferGeometry[],
		trim: [] as THREE.BufferGeometry[],
		roof: [] as THREE.BufferGeometry[],
		slate: [] as THREE.BufferGeometry[],
		dark: [] as THREE.BufferGeometry[],
		plaster: [] as THREE.BufferGeometry[]
	};

	const d = 11.0, w = 12.6, cx = -0.6, cz = 0.6;
	// Open central tramway arch (5.4 m wide × 7.4 m tall) + flanking pedestrian passages.
	openArchBase(d, w, 10.5, 5.4, 7.4, 1.9, G.stone, G.trim, cx, cz);
	// Lower medieval masonry shaft (10.5..24 m) with quoins and the famous blank St. Martin wall recess.
	G.stone.push(boxGeo(d, 13.5, w, cx, 10.5, cz));
	for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
		G.trim.push(boxGeo(1.1, 24.5, 1.1, cx + sx * (d / 2 - 0.35), 0, cz + sz * (w / 2 - 0.35)));
	}
	// Blank framed St. Martin mural recess on the city-facing (+X) wall & historic plaque.
	G.trim.push(boxGeo(0.4, 6.2, 4.4, cx + d / 2 + 0.05, 12.2, cz));
	G.plaster.push(boxGeo(0.45, 5.4, 3.6, cx + d / 2 + 0.08, 12.6, cz));
	// Small medieval lancet windows on sides & south wall.
	for (const wy of [13.5, 19.0]) {
		for (const sz of [-1, 1]) G.dark.push(boxGeo(1.4, 2.8, 0.4, cx, wy, cz + sz * (w / 2 + 0.05)));
		G.dark.push(boxGeo(0.4, 2.8, 1.6, cx - d / 2 - 0.05, wy, cz));
	}
	// 1901 cantilevered Neo-Gothic machicolation gallery & upper story (24..35 m).
	G.trim.push(boxGeo(d + 1.2, 1.2, w + 1.2, cx, 23.6, cz));
	G.stone.push(boxGeo(d + 0.8, 10.6, w + 0.8, cx, 24.8, cz));
	G.trim.push(boxGeo(d + 1.4, 0.8, w + 1.4, cx, 35.0, cz));
	for (const wy of [27.0, 31.4]) {
		for (const sx of [-1, 1]) for (const oz of [-2.8, 0, 2.8]) G.dark.push(boxGeo(0.45, 2.5, 1.2, cx + sx * (d / 2 + 0.4), wy, cz + oz));
		for (const sz of [-1, 1]) for (const ox of [-2.6, 0, 2.6]) G.dark.push(boxGeo(1.2, 2.5, 0.45, cx + ox, wy, cz + sz * (w / 2 + 0.4)));
	}
	// Four projecting corner bartizan turrets (Ecktürmchen) with sharp slate-capped spires.
	for (const sx of [-1, 1]) {
		for (const sz of [-1, 1]) {
			const tx = cx + sx * (d / 2 + 0.6), tz = cz + sz * (w / 2 + 0.6);
			G.trim.push(prismGeo(0.6, 1.45, 2.2, 8, tx, 22.8, tz));
			G.stone.push(prismGeo(1.45, 1.45, 11.2, 8, tx, 25.0, tz));
			G.slate.push(prismGeo(1.65, 0.12, 7.2, 8, tx, 36.0, tz));
		}
	}
	// Steep 1901 Neo-Gothic hipped terracotta roof (35.5..55 m) with two tiers of pitched dormers.
	G.roof.push(prismGeo(Math.max(d, w) * 0.78, 1.2, 19.5, 4, cx, 35.6, cz, Math.PI / 4));
	// Lower & upper pitched dormers (Gauben) on all 4 roof slopes.
	for (const [dy, inset, ds] of [[37.5, 4.4, 2.4], [44.2, 2.8, 1.9]] as const) {
		for (const sx of [-1, 1]) {
			G.stone.push(boxGeo(2.2, ds * 1.15, ds, cx + sx * inset, dy, cz));
			G.dark.push(boxGeo(2.3, ds * 0.7, ds * 0.55, cx + sx * (inset + 0.1), dy + 0.35, cz));
			G.roof.push(gableGeo(2.6, ds + 0.4, ds * 0.85, cx + sx * inset, dy + ds * 1.15, cz));
		}
		for (const sz of [-1, 1]) {
			G.stone.push(boxGeo(ds, ds * 1.15, 2.2, cx, dy, cz + sz * inset));
			G.dark.push(boxGeo(ds * 0.55, ds * 0.7, 2.3, cx, dy + 0.35, cz + sz * (inset + 0.1)));
			const dg = gableGeo(2.6, ds + 0.4, ds * 0.85, 0, dy + ds * 1.15, 0);
			dg.rotateY(Math.PI / 2);
			dg.translate(cx, 0, cz + sz * inset);
			G.roof.push(dg);
		}
	}
	// Slender Neo-Gothic ridge lantern & finial spire reaching ~63 m.
	G.slate.push(prismGeo(1.1, 0.95, 3.6, 8, cx, 54.4, cz));
	G.slate.push(prismGeo(1.05, 0.08, 5.2, 8, cx, 58.0, cz));

	const g = new THREE.Group();
	for (const [geos, m] of [
		[G.stone, stone], [G.trim, trim], [G.roof, roof], [G.slate, slate], [G.dark, dark], [G.plaster, plaster]
	] as const) mergeBucket(geos, m, g);
	const banner = bannerMesh(4.2, 12, cx + d / 2 + 0.45, 11.5, cz, Math.PI / 2);
	g.add(banner);
	g.position.set(at[0], 0, at[1]);
	g.rotation.y = angle;
	return { group: g, tinted: [stone, trim, roof, slate], banner };
}

/**
 * Schwabentor (1250, 1572 stair turret, 1954 historic tented roof & 1913 onion-dome bell turret):
 * open tramway arch, warm ochre-stone tower, green-tiled mural canopy on the city face, projecting
 * side stair turret, steep tented terracotta roof, and crowning Zwiebelturm onion spire (~39 m).
 */
function schwabentor(at: Vec2): Built {
	// Align local +X along Oberlinden tramway (0.29, 0.96) so the tram passes cleanly through the vault.
	const angle = Math.atan2(-0.96, 0.29);
	const stone = nightLit(mat('#dfd1b8'), 'facade', 1.15);
	const baseStone = nightLit(mat('#bfb199'), 'facade', 1.0);
	const roof = nightLit(mat('#9c4c38'), 'accent', 0.35);
	const greenTile = nightLit(mat('#4e7c5a'), 'facade', 0.85);
	const copper = nightLit(mat('#5c7b72'), 'accent', 0.65);
	const dark = nightLit(mat('#302824'), 'window', 0.8);
	const dial = nightLit(mat('#f4efe2'), 'window', 0.95);

	const G = {
		stone: [] as THREE.BufferGeometry[],
		baseStone: [] as THREE.BufferGeometry[],
		roof: [] as THREE.BufferGeometry[],
		greenTile: [] as THREE.BufferGeometry[],
		copper: [] as THREE.BufferGeometry[],
		dark: [] as THREE.BufferGeometry[],
		dial: [] as THREE.BufferGeometry[]
	};

	const d = 10.6, w = 12.2, cx = 2.4, cz = -3.4;
	// Open central tramway vault (5.2 m wide × 7.2 m tall) + one pedestrian passage.
	openArchBase(d, w, 10.0, 5.2, 7.2, 1.8, G.baseStone, G.stone, cx, cz);
	// Upper plastered medieval tower shaft (10..21.5 m) with corner stone quoins.
	G.stone.push(boxGeo(d, 11.5, w, cx, 10.0, cz));
	for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
		G.baseStone.push(boxGeo(1.0, 21.6, 1.0, cx + sx * (d / 2 - 0.3), 0, cz + sz * (w / 2 - 0.3)));
	}
	// Iconic 1572 projecting octagonal stair turret on the side wall (-Z).
	const stX = cx - 1.2, stZ = cz - w / 2 - 1.3;
	G.stone.push(prismGeo(1.85, 1.85, 22.8, 8, stX, -1.5, stZ));
	G.roof.push(prismGeo(2.05, 0.12, 4.8, 8, stX, 21.3, stZ));
	// City-facing (-X) merchant mural & green-glazed Biberschwanzziegel protective canopy.
	G.dial.push(boxGeo(0.25, 4.2, 4.6, cx - d / 2 - 0.08, 10.8, cz));
	G.greenTile.push(boxGeo(1.5, 0.45, 5.6, cx - d / 2 - 0.65, 15.1, cz));
	// Outer-facing (+X) St. George fresco panel & upper tower clock.
	G.dial.push(boxGeo(0.25, 4.6, 3.8, cx + d / 2 + 0.08, 10.6, cz));
	G.dial.push(new THREE.CylinderGeometry(1.3, 1.3, 0.3, 16).rotateZ(Math.PI / 2).translate(cx - d / 2 - 0.12, 18.2, cz));
	G.dial.push(new THREE.CylinderGeometry(1.3, 1.3, 0.3, 16).rotateZ(Math.PI / 2).translate(cx + d / 2 + 0.12, 18.2, cz));
	// Upper medieval windows.
	for (const sz of [-1, 1]) for (const ox of [-2.4, 2.4]) G.dark.push(boxGeo(1.3, 2.4, 0.4, cx + ox, 15.6, cz + sz * (w / 2 + 0.05)));

	// 1954 classic steep tented terracotta roof (21.5..31 m) with overhanging eaves & small dormers.
	G.baseStone.push(boxGeo(d + 0.9, 0.6, w + 0.9, cx, 21.2, cz));
	G.roof.push(prismGeo(Math.max(d, w) * 0.77, 1.8, 9.8, 4, cx, 21.6, cz, Math.PI / 4));
	for (const sx of [-1, 1]) {
		G.stone.push(boxGeo(1.8, 2.2, 1.8, cx + sx * 3.8, 23.0, cz));
		G.dark.push(boxGeo(1.9, 1.3, 1.0, cx + sx * 3.9, 23.3, cz));
		G.roof.push(gableGeo(2.2, 2.1, 1.4, cx + sx * 3.8, 25.2, cz));
	}
	// Crowning octagonal bell lantern (Dachreiter) + iconic copper-patina onion dome (Zwiebelturm, 31..39 m).
	G.baseStone.push(prismGeo(1.65, 1.55, 3.2, 8, cx, 30.8, cz));
	G.dark.push(prismGeo(1.35, 1.35, 2.2, 8, cx, 31.3, cz));
	// Onion dome profile: wide bulb + tapered neck + slender finial spire.
	G.copper.push(prismGeo(1.5, 2.15, 1.4, 10, cx, 34.0, cz));
	G.copper.push(prismGeo(2.15, 0.65, 1.9, 10, cx, 35.4, cz));
	G.copper.push(prismGeo(0.65, 0.08, 2.4, 10, cx, 37.3, cz));

	const g = new THREE.Group();
	for (const [geos, m] of [
		[G.stone, stone], [G.baseStone, baseStone], [G.roof, roof], [G.greenTile, greenTile], [G.copper, copper], [G.dark, dark], [G.dial, dial]
	] as const) mergeBucket(geos, m, g);
	const banner = bannerMesh(4.0, 10, cx - d / 2 - 0.45, 10.5, cz, -Math.PI / 2);
	g.add(banner);
	g.position.set(at[0], 0, at[1]);
	g.rotation.y = angle;
	return { group: g, tinted: [stone, baseStone, roof, copper], banner };
}

/**
 * Historisches Kaufhaus (1520–1532, Münsterplatz): iconic deep crimson Late-Gothic merchants' hall
 * with 4 open ground-floor stone arcades facing the Münster (-Z), projecting stone balcony, 4 Habsburg
 * emperor statues under baldachins, two floating glazed-tile octagonal corner turrets (Erkertürme),
 * crow-stepped gables (Treppengiebel), and a steep double-dormer terracotta roof.
 */
function kaufhaus(at: Vec2): Built {
	// Align local +X along the real Münsterplatz front edge (0.96, 0.28) so -Z faces the Münster directly!
	const angle = Math.atan2(-0.28, 0.96);
	const crimson = nightLit(mat('#9e2b25'), 'facade', 1.25);
	const roof = nightLit(mat('#8f4733'), 'accent', 0.35);
	const glazed = nightLit(mat('#c85a32'), 'accent', 0.75);
	const stone = nightLit(mat('#dfd1ba'), 'facade', 1.15);
	const gold = nightLit(mat('#dfb44c'), 'window', 0.95);
	const dark = nightLit(mat('#2f221e'), 'arcade', 1.05);

	const G = {
		crimson: [] as THREE.BufferGeometry[],
		roof: [] as THREE.BufferGeometry[],
		glazed: [] as THREE.BufferGeometry[],
		stone: [] as THREE.BufferGeometry[],
		gold: [] as THREE.BufferGeometry[],
		dark: [] as THREE.BufferGeometry[]
	};

	// Main historic front hall facing Münsterplatz (-Z edge at z = -10.6, width 23.6 m, depth 12.6 m).
	const cx = -1.6, fz = -10.6, d = 12.6, cz = fz + d / 2, L = 23.6, H = 13.8, roofH = 12.2;
	// Ground-floor recessed dark arcade loggia behind 5 heavy stone piers (4 open arches, cleanly separated in Z).
	G.crimson.push(boxGeo(L, H + 2, d - 2.4, cx, -2, cz + 1.2));
	G.dark.push(boxGeo(L - 1.4, 5.1, 1.4, cx, 0, fz + 1.65)); // front face at fz + 0.95, well behind the stone piers
	const pierXs: number[] = [];
	for (let i = 0; i <= 4; i++) {
		const px = cx - L / 2 + 0.7 + (i / 4) * (L - 1.4);
		pierXs.push(px);
		G.stone.push(boxGeo(1.15, 6.2, 1.0, px, -1.5, fz + 0.45)); // front face at fz - 0.05
	}
	// Pointed Late-Gothic arcade arch spandrels between the 5 stone piers.
	for (let i = 0; i < 4; i++) {
		const midX = (pierXs[i] + pierXs[i + 1]) / 2;
		const span = pierXs[i + 1] - pierXs[i] - 1.1;
		G.stone.push(boxGeo(span + 0.2, 0.7, 0.9, midX, 4.45, fz + 0.45));
		for (const s of [-1, 1]) G.stone.push(boxGeo(0.75, 1.15, 0.85, midX + s * (span / 2 - 0.35), 3.45, fz + 0.45));
	}
	// Upper crimson hall wall cantilevered over the ground-floor arcade.
	G.crimson.push(boxGeo(L, H - 5.2, 2.3, cx, 5.2, fz + 1.15));
	// Prominent projecting stone balcony & carved balustrade running the full Münsterplatz front.
	G.stone.push(boxGeo(L + 0.6, 0.65, 1.35, cx, 5.1, fz - 0.45));
	G.stone.push(boxGeo(L + 0.5, 1.05, 0.28, cx, 5.75, fz - 1.0));
	// Four paired Late-Gothic Vorhangbogenfenster (curtain-arch windows) + 4 Habsburg emperor statues & baldachins.
	for (let i = 0; i < 4; i++) {
		const wx = cx - L / 2 + 3.2 + i * ((L - 6.4) / 3);
		// Pale sandstone surround + dark recessed window glass.
		G.stone.push(boxGeo(2.9, 4.3, 0.35, wx, 7.2, fz - 0.05));
		G.dark.push(boxGeo(2.1, 3.5, 0.42, wx, 7.6, fz - 0.08));
		G.stone.push(boxGeo(0.22, 3.6, 0.45, wx, 7.55, fz - 0.1));
		// Coat of arms shield under the cornice above each window.
		G.gold.push(boxGeo(0.95, 1.1, 0.28, wx, 12.1, fz - 0.1));
	}
	// 4 Habsburg ruler statues standing on corbels under Gothic baldachin canopies between the windows.
	for (let i = 0; i < 4; i++) {
		const sx = cx - L / 2 + 5.8 + i * ((L - 11.6) / 3);
		G.stone.push(prismGeo(0.28, 0.45, 0.8, 6, sx, 6.6, fz - 0.35)); // corbel
		G.gold.push(prismGeo(0.32, 0.28, 2.3, 6, sx, 7.4, fz - 0.35)); // gilded figure
		G.stone.push(prismGeo(0.58, 0.12, 1.9, 6, sx, 9.7, fz - 0.35)); // Gothic canopy baldachin
	}
	// Ornate projecting stone eaves cornice.
	G.stone.push(boxGeo(L + 0.6, 0.55, d + 0.6, cx, H - 0.3, cz));

	// Two iconic hanging octagonal corner bay turrets (Erkertürme) on the front corners!
	for (const s of [-1, 1]) {
		const ex = cx + s * (L / 2 + 0.35), ez = fz - 0.45;
		// Corbelled stone cone supporting the floating turret from y = 5.4 m.
		G.stone.push(prismGeo(0.35, 1.65, 2.2, 8, ex, 5.4, ez));
		// Crimson octagonal turret body with heraldic shields and narrow window slits.
		G.crimson.push(prismGeo(1.65, 1.65, 6.8, 8, ex, 7.6, ez));
		G.gold.push(prismGeo(1.72, 1.72, 0.9, 8, ex, 8.2, ez));
		G.dark.push(boxGeo(0.45, 1.8, 3.4, ex, 10.6, ez), boxGeo(3.4, 1.8, 0.45, ex, 10.6, ez));
		// Tall needle-sharp conical glazed-tile spire + golden finial.
		G.glazed.push(prismGeo(1.9, 0.12, 7.6, 8, ex, 14.3, ez));
		G.gold.push(prismGeo(0.22, 0.05, 1.6, 6, ex, 21.8, ez));
	}

	// Steep Late-Gothic pitched roof (13.8..26 m) + authentic crow-stepped gables (Treppengiebel) at both ends!
	G.roof.push(gableGeo(L - 0.4, d + 0.4, roofH, cx, H, cz));
	for (const s of [-1, 1]) {
		const gx = cx + s * (L / 2 - 0.25);
		const steps = 6;
		for (let k = 0; k < steps; k++) {
			const frac = k / steps;
			const sw = d * (1 - frac * 0.88);
			const sy = H + frac * (roofH + 0.8);
			G.crimson.push(boxGeo(0.75, roofH / steps + 0.8, sw, gx, sy, cz));
			G.stone.push(boxGeo(0.85, 0.28, sw + 0.2, gx, sy + roofH / steps + 0.7, cz));
		}
	}
	// Two tiers of attic dormers on the Münsterplatz roof slope (-Z).
	for (const dx of [-6.8, 0, 6.8]) {
		G.crimson.push(boxGeo(2.0, 2.4, 2.4, cx + dx, H + 1.4, fz + 2.3));
		G.dark.push(boxGeo(1.2, 1.6, 2.5, cx + dx, H + 1.7, fz + 2.2));
		const dg = gableGeo(2.6, 2.3, 1.6, 0, H + 3.8, 0);
		dg.rotateY(Math.PI / 2);
		dg.translate(cx + dx, 0, fz + 2.3);
		G.roof.push(dg);
	}
	for (const dx of [-3.6, 3.6]) {
		G.crimson.push(boxGeo(1.6, 1.9, 2.0, cx + dx, H + 6.4, fz + 4.4));
		G.dark.push(boxGeo(0.95, 1.2, 2.1, cx + dx, H + 6.6, fz + 4.3));
		const dg = gableGeo(2.2, 1.9, 1.3, 0, H + 8.3, 0);
		dg.rotateY(Math.PI / 2);
		dg.translate(cx + dx, 0, fz + 4.4);
		G.roof.push(dg);
	}

	// Rear historical courtyard wing (+Z, z = +2..+14) completing the true OSM footprint.
	const rearW = L - 2.0, rearH = 11.2, rearZ = fz + d + 5.8;
	G.crimson.push(boxGeo(rearW, rearH + 2, 11.4, cx, -2, rearZ));
	G.roof.push(gableGeo(rearW, 11.6, 6.4, cx, rearH, rearZ));

	const g = new THREE.Group();
	for (const [geos, m] of [
		[G.crimson, crimson], [G.roof, roof], [G.glazed, glazed], [G.stone, stone], [G.gold, gold], [G.dark, dark]
	] as const) mergeBucket(geos, m, g);
	const banner = bannerMesh(6, 7, cx, 6.2, fz - 1.25, 0);
	g.add(banner);
	g.position.set(at[0], 0, at[1]);
	g.rotation.y = angle;
	return { group: g, tinted: [crimson, roof, glazed, stone], banner };
}

/**
 * Bertoldsbrunnen (1965, Nikolaus Rösslmeir): flush street-level square water basin, Gothic-arch
 * sculpted light-limestone monolith pedestal, and abstract angular bronze equestrian monument.
 */
function fountain(at: Vec2): Built {
	const stone = nightLit(mat('#cfc6b6'), 'accent', 0.9);
	const water = nightLit(mat('#7bb8c4', { roughness: 0.25 }), 'glass', 0.7);
	const bronze = nightLit(mat('#5c4a32', { metalness: 0.55, roughness: 0.42 }), 'accent', 0.95);
	const dark = mat('#6e6559');

	const G = {
		stone: [] as THREE.BufferGeometry[],
		water: [] as THREE.BufferGeometry[],
		bronze: [] as THREE.BufferGeometry[],
		dark: [] as THREE.BufferGeometry[]
	};

	// Shallow flush street-level basin rim + shimmering water surface.
	G.stone.push(boxGeo(5.6, 0.35, 5.6, 0, -0.05, 0));
	G.water.push(boxGeo(4.8, 0.12, 4.8, 0, 0.24, 0));
	// Tall stepped light-limestone monolith pedestal (~3.5 m) with Gothic pointed-arch recessed niches.
	G.stone.push(boxGeo(1.9, 0.7, 1.9, 0, 0.2, 0));
	G.stone.push(boxGeo(1.45, 2.9, 1.45, 0, 0.9, 0));
	G.dark.push(boxGeo(1.52, 1.9, 0.72, 0, 1.2, 0), boxGeo(0.72, 1.9, 1.52, 0, 1.2, 0));
	G.stone.push(prismGeo(1.05, 0.85, 0.45, 4, 0, 3.75, 0, Math.PI / 4));
	// Abstract angular bronze equestrian sculpture (stylized horse + Zähringen duke rider & upright lance).
	G.bronze.push(boxGeo(0.7, 1.2, 2.2, 0, 4.5, 0)); // stylized horse torso
	G.bronze.push(beamGeo(0, 4.2, -0.75, 0, 4.9, -0.75, 0.24, 0.24)); // forelegs
	G.bronze.push(beamGeo(0, 4.2, 0.75, 0, 4.9, 0.75, 0.24, 0.24)); // hindlegs
	G.bronze.push(beamGeo(0, 5.3, -0.8, 0, 6.3, -1.25, 0.32, 0.48)); // angular horse neck & head
	G.bronze.push(boxGeo(0.55, 1.5, 0.7, 0, 5.6, 0.05)); // stylized armored rider torso
	G.bronze.push(prismGeo(0.28, 0.14, 0.55, 6, 0, 7.1, 0.05)); // helmeted head
	G.bronze.push(beamGeo(0.32, 5.4, -0.1, 0.32, 8.2, -0.35, 0.1, 0.1)); // upright bronze lance

	const g = new THREE.Group();
	for (const [geos, m] of [[G.stone, stone], [G.water, water], [G.bronze, bronze], [G.dark, dark]] as const) mergeBucket(geos, m, g);
	g.position.set(at[0], 0, at[1]);
	return { group: g, tinted: [stone] };
}

/** Münstermarkt canopy stalls arranged cleanly along the north & south market lanes of Münsterplatz. */
function muensterMarket(ring: Vec2[] | undefined, fallback: Vec2): THREE.Group {
	const f = frame(ring, fallback);
	const g = new THREE.Group();
	const red: THREE.BufferGeometry[] = [];
	const cream: THREE.BufferGeometry[] = [];
	const ochre: THREE.BufferGeometry[] = [];
	const green: THREE.BufferGeometry[] = [];
	const wood: THREE.BufferGeometry[] = [];

	const addStall = (x: number, z: number, rotY: number, bucket: THREE.BufferGeometry[]) => {
		const w = 3.2, d = 2.4;
		const roof = gableGeo(w + 0.3, d + 0.3, 0.85, 0, 2.35, 0).rotateY(rotY).translate(x, 0, z);
		bucket.push(roof);
		wood.push(boxGeo(w - 0.3, 0.95, d - 0.4, 0, 0, 0).rotateY(rotY).translate(x, 0, z));
		for (const sx of [-w / 2 + 0.15, w / 2 - 0.15]) {
			for (const sz of [-d / 2 + 0.15, d / 2 - 0.15]) {
				wood.push(boxGeo(0.1, 2.4, 0.1, sx, 0, sz).rotateY(rotY).translate(x, 0, z));
			}
		}
	};
	const palettes = [red, cream, ochre, green, cream, red];
	let idx = 0;
	// North farmers' market row (Nordseite) & South flower/craft row (Südseite), clear of nave & Vorhalle.
	for (let x = -34; x <= 28; x += 5.2) {
		addStall(x, -26.5, 0, palettes[idx++ % palettes.length]);
		if (x < -4 || x > 14) addStall(x, 27.5, 0, palettes[idx++ % palettes.length]);
	}
	// West forecourt stalls flanking the Hauptportal approach.
	for (const z of [-13.5, -8.5, 8.5, 13.5]) {
		addStall(-56.5, z, Math.PI / 2, palettes[idx++ % palettes.length]);
	}

	mergeBucket(red, nightLit(mat('#c24738', { roughness: 0.78 }), 'accent', 0.45), g);
	mergeBucket(cream, nightLit(mat('#efe5d1', { roughness: 0.8 }), 'accent', 0.55), g);
	mergeBucket(ochre, nightLit(mat('#d89c42', { roughness: 0.78 }), 'accent', 0.5), g);
	mergeBucket(green, nightLit(mat('#4f7c54', { roughness: 0.8 }), 'accent', 0.42), g);
	mergeBucket(wood, mat('#7c5a3e', { roughness: 0.88 }), g);

	g.position.set(f.c[0], 0, f.c[1]);
	g.rotation.y = f.angle;
	return g;
}

const FATE_TINT: Record<Fate, number> = { kept: 0, centerpiece: 0, repurposed: 0.55, demolished: 0 };
const GREY = new THREE.Color('#9a9790');

/** The modelled landmarks and their fate transitions. */
export class Landmarks {
	readonly group = new THREE.Group();
	private items: (Built & { id: LandmarkId; base: THREE.Color[]; delay: number; from: Fate; to: Fate })[] = [];
	private market: THREE.Group;
	private marketFrom = true;
	private marketTo = true;
	private elapsed = Infinity;
	private accent = new THREE.Color('#b23a2e');

	constructor(u: Universe) {
		const L = u.landmarks;
		const at = (id: LandmarkId, fb: Vec2): Vec2 => (L[id] ? [L[id]!.x, L[id]!.z] : fb);
		const add = (id: LandmarkId, b: Built) => {
			this.group.add(b.group);
			this.items.push({ ...b, id, base: b.tinted.map((m) => m.color.clone()), delay: delayFor([b.group.position.x, b.group.position.z], u.radius, id), from: 'kept', to: 'kept' });
		};
		add('muenster', muenster(L.muenster?.ring, at('muenster', [232, -72])));
		add('martinstor', martinstor(at('martinstor', [-68, 129])));
		add('schwabentor', schwabentor(at('schwabentor', [311, 217])));
		add('kaufhaus', kaufhaus(at('kaufhaus', [211, -8])));
		add('bertoldsbrunnen', fountain(at('bertoldsbrunnen', [0, 0])));
		this.market = muensterMarket(L.muenster?.ring, at('muenster', [232, -72]));
		this.group.add(this.market);
	}

	transition(from: Record<LandmarkId, Fate>, to: Record<LandmarkId, Fate>, accent: string, instant = false, marketFrom = true, marketTo = true) {
		for (const it of this.items) { it.from = from[it.id]; it.to = to[it.id]; }
		this.marketFrom = marketFrom;
		this.marketTo = marketTo;
		this.accent.set(accent);
		this.elapsed = instant ? TRANSITION_SECONDS + 1 : 0;
	}

	update(dt: number) {
		this.elapsed += dt;
		const el = Math.min(this.elapsed, TRANSITION_SECONDS + 1);
		for (const it of this.items) {
			const t = easeInOut(localT(el, it.delay));
			const fate = t < 0.5 ? it.from : it.to;
			const gone0 = it.from === 'demolished', gone1 = it.to === 'demolished';
			const s = gone0 && gone1 ? 0 : gone1 ? 1 - t : gone0 ? t : 1;
			it.group.scale.set(1, Math.max(s, 0.001), 1);
			it.group.visible = s > 0.002;
			const tint = FATE_TINT[it.from] + (FATE_TINT[it.to] - FATE_TINT[it.from]) * t;
			const glow0 = it.from === 'centerpiece' ? 1 : 0, glow1 = it.to === 'centerpiece' ? 1 : 0;
			const glow = glow0 + (glow1 - glow0) * t;
			it.tinted.forEach((m, k) => {
				m.color.copy(it.base[k]).lerp(GREY, tint);
				// Subtle warm accent only — nightLit provides sculpted 3D floodlighting without flattening relief.
				m.emissive.setRGB(1, 0.78, 0.5).multiplyScalar(glow * 0.04);
			});
			if (it.banner) {
				it.banner.visible = fate === 'repurposed';
				(it.banner.material as THREE.MeshStandardMaterial).color.copy(this.accent);
			}
		}
		const mt = easeInOut(localT(el, 0.18));
		const ms = this.marketFrom && this.marketTo ? 1 : !this.marketFrom && !this.marketTo ? 0 : this.marketTo ? mt : 1 - mt;
		this.market.scale.set(1, Math.max(ms, 0.001), 1);
		this.market.visible = ms > 0.01;
	}
}
