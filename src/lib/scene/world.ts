import * as THREE from 'three';
import { pointInPoly } from '#lib/engine/geo.ts';
import { hex } from '#lib/engine/palette.ts';
import type { CityState, Fate } from '#lib/engine/types.ts';
import { LOT, STYLE, SURFACE } from '#lib/engine/types.ts';
import type { Universe } from '#lib/engine/universe.ts';
import { Agents } from './agents';
import { BuildingsLayer } from './buildings';
import { IsoCameraRig, type CameraPath } from './camera';
import { sharedUniforms } from './facade';
import { TRANSITION_SECONDS } from './transition';
import { FlatPolys, Ribbons, setGroundDrape, type RibbonTarget } from './ground';
import { ContextLayer } from './context';
import { createExploredField, exploredUniforms } from './explored';
import { createMonuments } from './monuments';
import { Schlossberg } from './schlossberg';
import { stadtbahnBridgeLift, Trains } from './trains';
import { applyTerrain, densify, Terrain, terrainUniforms } from './terrain';
import { Landmarks } from './landmarks';
import { LIGHTING, sweepLighting, type LightingId, type LightingPreset } from './lighting';
import { LAYER_CURRENT, LAYER_TODAY, Pipeline } from './pipeline';
import { createPropKinds, lampHeadMaterial } from './props';

export interface PickedSite {
	id: string;
	name: string;
	subtitle: string;
	x: number;
	z: number;
	historic: boolean;
	protectedSite: boolean;
	status: 'kept' | 'rebuilt' | 'demolished' | 'place';
	todayHeight: number | null;
	activeHeight: number | null;
	todayStyle: string | null;
	activeStyle: string | null;
	lotAfter: string | null;
	landmarkFate: Fate | null;
}

const STYLE_LABELS: Record<number, string> = {
	[STYLE.historic]: 'Historic Altstadt',
	[STYLE.modern]: 'Modern infill',
	[STYLE.plattenbau]: 'Plattenbau slab',
	[STYLE.glass]: 'Glass high-rise',
	[STYLE.baroque]: 'Baroque monumental',
	[STYLE.green]: 'Green timber / terrace'
};

const LOT_LABELS: Record<number, string> = {
	[LOT.none]: 'Open ground',
	[LOT.green]: 'Converted to park',
	[LOT.plaza]: 'Cleared for plaza / axis',
	[LOT.parking]: 'Converted to surface parking'
};

type RGB = [number, number, number];
const C = {
	asphalt: hex('#bdbbb6'), paving: hex('#ebe5da'), sidewalk: hex('#e2dcd0'), greenStreet: hex('#b7cf93'),
	tram: hex('#d3cbbd'), marking: hex('#fbfaf6'), water: hex('#8fc6cf'),
	lotGreen: hex('#b5cd8f'), lotPlaza: hex('#ece4d6'), lotParking: hex('#c9c6c0'), paved: hex('#e7e0d3')
};
const PARK: Record<string, RGB> = {
	park: hex('#b3cc8c'), grass: hex('#bdd39a'), playground: hex('#c9d9a2'), garden: hex('#acc785'), cemetery: hex('#aac38a'),
	recreation_ground: hex('#bdd39a'), meadow: hex('#c2d69d'), scrub: hex('#a3c07d'), wood: hex('#97b674'), forest: hex('#97b674'),
	vineyard: hex('#c4cf94'), allotments: hex('#bcd197'), village_green: hex('#bdd39a')
};

/** Stratify overlapping green polygons (giant forests under parks/meadows under lawns) so they never z-fight. */
function greenY(kind: string, index: number) {
	const tier = kind === 'forest' || kind === 'wood' ? 0 : kind === 'scrub' || kind === 'meadow' || kind === 'vineyard' || kind === 'recreation_ground' || kind === 'park' ? 1 : 2;
	return 0.015 + tier * 0.006 + (index % 5) * 0.0006;
}

/** Ribbon material for streets, tracks and streams draped on the terrain. */
function ribbonMaterial(kind: 'plain' | 'tram' | 'dash', bias = 3) {
	const m = new THREE.MeshStandardMaterial({
		vertexColors: true, roughness: 0.95, side: THREE.DoubleSide,
		// Layers stacked centimetres apart on a slope: pull each one towards the camera a little more.
		polygonOffset: true, polygonOffsetFactor: -bias, polygonOffsetUnits: -bias * 2
	});
	const pattern =
		kind === 'tram'
			? `float r = abs(abs(vAlong.y) - 0.55);
			diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.58, 0.54), 1.0 - smoothstep(0.04, 0.09, r));`
			: kind === 'dash'
				? `if (fract(vAlong.x / 9.0) > 0.5) discard;`
				: '';
	m.onBeforeCompile = (s) => {
		s.vertexShader = s.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec2 aAlong;\nvarying vec2 vAlong;\nvarying vec2 vWorldXZ;')
			.replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlong = aAlong;\nvWorldXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
		s.fragmentShader = s.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vAlong;\nvarying vec2 vWorldXZ;')
			// Ribbons are flat: pin the normal up so DoubleSide's back-face flip never lights them from below.
			.replace(
				'#include <normal_fragment_begin>',
				`#include <normal_fragment_begin>
				#ifdef TERRAIN_N
					normal = normalize((viewMatrix * vec4(vTerrainN, 0.0)).xyz);
				#else
					normal = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
				#endif`
			)
			.replace('#include <color_fragment>', `#include <color_fragment>\n${pattern}`);
	};
	m.customProgramCacheKey = () => `ribbon-${kind}`;
	return m;
}

function bias(mesh: THREE.Mesh, k: number) {
	const m = mesh.material as THREE.Material;
	m.polygonOffset = true;
	m.polygonOffsetFactor = -k;
	m.polygonOffsetUnits = -k * 2;
}

/** Everything whose look depends on a CityState, on one render layer. */
class CityLayer {
	readonly group = new THREE.Group();
	buildings: BuildingsLayer;
	lots: FlatPolys;
	parks: FlatPolys;
	plazas: FlatPolys;
	kerbs: Ribbons;
	roads: Ribbons;
	marks: Ribbons;
	trams: Ribbons;
	props: ReturnType<typeof createPropKinds>;
	landmarks: Landmarks;
	agents: Agents;
	state: CityState | null = null;
	private accent = '#e2573a';
	private areaIdx: number[];

	constructor(private u: Universe, layer: number, terrain: Terrain) {
		const R = u.radius;
		this.buildings = new BuildingsLayer(u);
		this.lots = new FlatPolys(u.buildings.map((b) => ({ ring: b.ring, holes: b.holes, id: b.id })), 0.03, R);
		this.parks = new FlatPolys(u.green.map((g, i) => ({ ring: g.ring, id: g.id, y: greenY(g.kind, i) })), 0.02, R);
		const areaRoads = u.roads.filter((r) => r.pts.length > 3 && isClosed(r.pts) && r.pedestrian);
		this.areaIdx = areaRoads.map((r) => r.index);
		this.plazas = new FlatPolys(areaRoads.map((r) => ({ ring: r.pts.slice(0, -1), id: r.id })), 0.052, R);
		const lines = u.roads.map((r) => densify(r.pts)), ids = u.roads.map((r) => r.id);
		// Subdivide road & kerb ribbons across width (4 strips) so widened highways drape smoothly over hills.
		this.kerbs = new Ribbons(lines, R, ribbonMaterial('plain', 2), ids, 4);
		this.roads = new Ribbons(lines, R, ribbonMaterial('plain', 3), ids, 4);
		this.marks = new Ribbons(lines, R, ribbonMaterial('dash', 4), ids);
		const stationPlace = u.places.find((p) => p.name === 'Hauptbahnhof');
		const stationPos = stationPlace ? ([stationPlace.x, stationPlace.z] as [number, number]) : null;
		const bridgeLift = (x: number, z: number) => stadtbahnBridgeLift(x, z, stationPos, terrain);
		this.trams = new Ribbons(u.trams.map((t) => densify(t, 4)), R, ribbonMaterial('tram', 4), undefined, 1, bridgeLift);
		bias(this.parks.mesh, 1);
		bias(this.lots.mesh, 2);
		bias(this.plazas.mesh, 2);
		this.props = createPropKinds(R, () => this.accent);
		this.landmarks = new Landmarks(u);
		// Landmarks are rigid models: stand each on the ground under its origin.
		for (const g of this.landmarks.group.children) g.position.y = terrain.heightAt(g.position.x, g.position.z);
		this.landmarks.group.userData.terrain = 'none';
		this.agents = new Agents(u, bridgeLift);
		const p = this.props;
		this.group.add(
			this.buildings.mesh, this.lots.mesh, this.parks.mesh, this.plazas.mesh, this.kerbs.mesh, this.roads.mesh,
			this.marks.mesh, this.trams.mesh, this.landmarks.group, this.agents.group,
			p.trees.group, p.parked.group, p.lamps.group, p.cameras.group, p.fences.group, p.banners.group
		);
		this.group.traverse((o) => o.layers.set(layer));
		applyTerrain(this.group, terrain);
	}

	private roadTargets(st: CityState) {
		const kerbs: RibbonTarget[] = [], roads: RibbonTarget[] = [], marks: RibbonTarget[] = [];
		const area = new Set(this.areaIdx);
		for (const r of this.u.roads) {
			const w = area.has(r.index) ? 0 : st.roads.width[r.index], s = st.roads.surface[r.index], car = st.roads.car[r.index];
			kerbs.push({ width: car && w > 0 ? w + 5 : 0, color: C.sidewalk, y: 0.045 });
			roads.push({
				width: s === SURFACE.removed ? 0 : w,
				color: s === SURFACE.asphalt ? C.asphalt : s === SURFACE.green ? C.greenStreet : C.paving,
				y: s === SURFACE.asphalt ? 0.07 : s === SURFACE.green ? 0.05 : 0.058
			});
			marks.push({ width: car && w >= 9 ? 0.25 : 0, color: C.marking, y: 0.075 });
		}
		return { kerbs, roads, marks };
	}

	private lotColors(st: CityState): (RGB | null)[] {
		return this.u.buildings.map((b) => {
			if (b.landmark && st.landmarks[b.landmark] === 'demolished') return C.lotPlaza;
			if (st.buildings.present[b.index]) return null;
			const lot = st.buildings.lot[b.index];
			return lot === LOT.green ? C.lotGreen : lot === LOT.plaza ? C.lotPlaza : lot === LOT.parking ? C.lotParking : null;
		});
	}

	setState(st: CityState, instant: boolean) {
		const prev = this.state ?? st;
		const instantNow = instant || !this.state;
		this.state = st;
		this.accent = st.accent;
		this.buildings.transition(prev, st, instantNow);
		this.lots.transition(this.lotColors(prev), this.lotColors(st), instantNow);
		const parkCol = (s: CityState) => this.u.green.map((g, i) => (s.green[i] ? PARK[g.kind] ?? PARK.grass : C.paved));
		this.parks.transition(parkCol(prev), parkCol(st), instantNow);
		const plazaCol = (s: CityState) => this.areaIdx.map((i) => (s.roads.surface[i] === SURFACE.asphalt ? C.asphalt : C.paving));
		this.plazas.transition(plazaCol(prev), plazaCol(st), instantNow);
		const a = this.roadTargets(prev), b = this.roadTargets(st);
		this.kerbs.transition(a.kerbs, b.kerbs, instantNow);
		this.roads.transition(a.roads, b.roads, instantNow);
		this.marks.transition(a.marks, b.marks, instantNow);
		const tram = (s: CityState) => this.u.trams.map(() => ({ width: s.tramKept ? 2.8 : 0, color: C.tram, y: 0.085 }));
		this.trams.transition(tram(prev), tram(st), instantNow);
		const p = this.props;
		p.setAccent();
		p.trees.transition(prev.trees, st.trees, instantNow);
		p.parked.transition(prev.parked, st.parked, instantNow);
		p.lamps.transition(prev.lamps, st.lamps, instantNow);
		p.cameras.transition(prev.cameras, st.cameras, instantNow);
		p.fences.transition(prev.fences, st.fences, instantNow);
		p.banners.transition(prev.banners, st.banners, instantNow);
		const hasMarket = (s: CityState) => s.tramKept && s.landmarks.muenster === 'kept' && s.agents.cars < 180;
		this.landmarks.transition(prev.landmarks, st.landmarks, st.accent, instantNow, hasMarket(prev), hasMarket(st));
		this.agents.setState(st);
	}

	update(dt: number, simTime: number) {
		this.buildings.update(dt);
		this.lots.update(dt);
		this.parks.update(dt);
		this.plazas.update(dt);
		this.kerbs.update(dt);
		this.roads.update(dt);
		this.marks.update(dt);
		this.trams.update(dt);
		const p = this.props;
		for (const k of [p.trees, p.parked, p.lamps, p.cameras, p.fences, p.banners]) k.update(dt);
		this.landmarks.update(dt);
		this.agents.update(simTime);
	}
}

function isClosed(pts: [number, number][]) {
	const a = pts[0], b = pts[pts.length - 1];
	return Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.5;
}

export class World {
	readonly rig = new IsoCameraRig();
	readonly sun: THREE.DirectionalLight;
	readonly hemi: THREE.HemisphereLight;
	private muensterGlow: THREE.PointLight;
	readonly pipeline: Pipeline;
	private current: CityLayer;
	private today: CityLayer | null = null;
	private todayState: CityState;
	private bgCanvas = document.createElement('canvas');
	private bgTexture: THREE.CanvasTexture;
	simTime = 0;
	private fogAmount = 0.25;
	private lighting: LightingId = 'day';
	private activeFogColor = LIGHTING.day.fog;
	private timeSweep = false;
	private sweepPhase = 0;
	private sweepShadowTimer = 0;
	private raycaster = new THREE.Raycaster();
	private split: number | null = null;
	readonly terrain: Terrain;
	private schlossberg: Schlossberg;
	private trains: Trains;

	constructor(
		private u: Universe,
		private renderer: THREE.WebGLRenderer,
		readonly scene: THREE.Scene,
		todayState: CityState
	) {
		const before = new Set(scene.children);
		this.todayState = todayState;
		this.bgCanvas.width = 4;
		this.bgCanvas.height = 256;
		this.bgTexture = new THREE.CanvasTexture(this.bgCanvas);
		this.bgTexture.colorSpace = THREE.SRGBColorSpace;
		this.scene.background = this.bgTexture;

		this.hemi = new THREE.HemisphereLight('#ffffff', '#888888', 1);
		this.terrain = new Terrain(u.terrain);
		setGroundDrape((t) => this.terrain.drape(t));
		const field = createExploredField(u);
		exploredUniforms.uExplored.value = field.texture;
		exploredUniforms.uExploredGrid.value.copy(field.grid);
		this.rig.ground = (x, z) => this.terrain.heightAt(x, z);

		this.sun = new THREE.DirectionalLight('#ffffff', 2);
		this.sun.castShadow = true;
		// The shadow frustum follows the view (see fitShadows); start it on the island.
		const sc = this.sun.shadow.camera;
		sc.near = 50; sc.far = 5000;
		this.sun.shadow.bias = -0.0004;
		this.sun.shadow.normalBias = 0.6;
		this.sun.shadow.intensity = 0.62;
		// Nothing moving casts shadows, so the map is only re-rendered while a transition or
		// setting change is in flight, or when the view has moved far enough to need a new frustum.
		this.sun.shadow.autoUpdate = false;
		const mPos = u.landmarks.muenster ?? { x: 232, z: -72 };
		this.muensterGlow = new THREE.PointLight('#ffbd68', 0, 170, 1.6);
		this.muensterGlow.position.set(mPos.x - 10, this.terrain.heightAt(mPos.x, mPos.z) + 18, mPos.z + 24);
		for (const l of [this.hemi, this.sun, this.muensterGlow]) l.layers.enableAll();
		this.scene.add(this.hemi, this.sun, this.sun.target, this.muensterGlow);

		const ground = this.terrain.createMesh(new THREE.MeshStandardMaterial({ color: '#e6e1d6', roughness: 1 }));
		// Rivers/canals sit below road bridges (y 0.036, bias 2); Bächle sit on top of Altstadt paving (y 0.092, bias 5).
		const riverLines = u.water.filter((w) => w.pts && w.kind !== 'baechle');
		const rivers = new Ribbons(riverLines.map((w) => densify(w.pts!)), u.radius, ribbonMaterial('plain', 2));
		const riverT = riverLines.map((w) => ({ width: Math.max(w.width, 3), color: C.water, y: 0.036 }));
		rivers.transition(riverT, riverT, true);
		rivers.update(0);
		const baechleLines = u.water.filter((w) => w.pts && w.kind === 'baechle');
		const baechle = new Ribbons(baechleLines.map((w) => densify(w.pts!)), u.radius, ribbonMaterial('plain', 5));
		const baechleT = baechleLines.map(() => ({ width: 0.9, color: C.water, y: 0.092 }));
		baechle.transition(baechleT, baechleT, true);
		baechle.update(0);
		const pools = new FlatPolys(u.water.filter((w) => w.ring).map((w) => ({ ring: w.ring!, id: w.id })), 0.038, u.radius);
		bias(pools.mesh, 2);
		const poolC = u.water.filter((w) => w.ring).map(() => C.water);
		pools.transition(poolC, poolC, true);
		pools.update(0);
		// Mainline tracks at the Hauptbahnhof: static, the same in every system.
		const rail = new Ribbons(u.rail.map((l) => densify(l)), u.radius, ribbonMaterial('tram', 4));
		const railT = u.rail.map(() => ({ width: 3.6, color: hex('#b3a99b'), y: 0.085 }));
		rail.transition(railT, railT, true);
		rail.update(0);
		const statics = new THREE.Group();
		statics.add(rivers.mesh, baechle.mesh, pools.mesh, rail.mesh, new ContextLayer(u, (b = 3) => ribbonMaterial('plain', b)).group);
		applyTerrain(statics, this.terrain);
		this.schlossberg = new Schlossberg(u, this.terrain);
		const station = u.places.find((p) => p.name === 'Hauptbahnhof');
		this.trains = new Trains(u.rail, station ? [station.x, station.z] : null, this.terrain);
		const monuments = createMonuments(u, this.terrain);
		this.scene.add(ground, statics, this.schlossberg.group, this.trains.group, monuments);

		this.current = new CityLayer(u, LAYER_CURRENT, this.terrain);
		this.scene.add(this.current.group);
		this.pipeline = new Pipeline(renderer, this.scene, this.rig.camera, this.sun);
		// Start on the whole island.
		this.rig.goal = { target: [110, this.terrain.heightAt(110, -20), -20], azimuth: 45, elevation: this.rig.goal.elevation, viewHeight: 1350 };
		this.rig.pose = structuredClone(this.rig.goal);
		this.setQuality(false);
		this.setLighting('day');
		this.owned = scene.children.filter((o) => !before.has(o));
	}

	private owned: THREE.Object3D[] = [];

	/**
	 * Take everything this world added back out of the (shared, Threlte-owned) scene. Without
	 * this a remount leaves the previous world's meshes behind and every frame draws the city twice.
	 */
	dispose() {
		for (const o of this.owned) this.scene.remove(o);
		if (this.today) this.scene.remove(this.today.group);
		this.pipeline.composer.dispose();
	}

	private shadowHold = 1;
	private shadowCentre = new THREE.Vector3();
	private sunDir = new THREE.Vector3(0, 1, 0);
	private shadowHalf = 0;
	private tmpTarget = new THREE.Vector3();
	private tmpRight = new THREE.Vector3();
	private tmpUp = new THREE.Vector3();
	private yAxis = new THREE.Vector3(0, 1, 0);

	/**
	 * Fit the shadow frustum to what the camera sees. A fixed frustum over the whole 2 km map
	 * gave half-metre shadow texels: jagged edges that crawl as the view moves. The frustum is
	 * sized in steps of 1.25x and re-centred only after the view moves a fifth of its size, and
	 * its centre snaps to whole shadow texels so edges never swim between re-renders.
	 */
	private fitShadows() {
		const p = this.rig.pose, cam = this.rig.camera;
		const w = cam.right - cam.left, h = cam.top - cam.bottom;
		const want = Math.max(w, h / Math.sin(THREE.MathUtils.degToRad(Math.max(p.elevation, 15)))) * 0.6 + 40;
		const half = Math.min(1500, 120 * Math.pow(1.25, Math.ceil(Math.log(Math.max(want, 120) / 120) / Math.log(1.25))));
		const t = this.tmpTarget.set(p.target[0], p.target[1], p.target[2]);
		if (half === this.shadowHalf && t.distanceTo(this.shadowCentre) < half * 0.2) return;
		const texel = (2 * half) / this.sun.shadow.mapSize.x;
		const d = this.sunDir;
		const right = this.tmpRight.crossVectors(this.yAxis, d).normalize();
		if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
		const up = this.tmpUp.crossVectors(d, right).normalize();
		const snap = (v: number) => Math.round(v / texel) * texel;
		this.shadowCentre
			.copy(right).multiplyScalar(snap(t.dot(right)))
			.addScaledVector(up, snap(t.dot(up)))
			.addScaledVector(d, t.dot(d));
		this.shadowHalf = half;
		const sc = this.sun.shadow.camera;
		sc.left = sc.bottom = -half; sc.right = sc.top = half;
		sc.updateProjectionMatrix();
		this.sun.target.position.copy(this.shadowCentre);
		this.sun.position.copy(this.shadowCentre).addScaledVector(d, 2000);
		this.sun.shadow.needsUpdate = true;
	}

	private invalidateShadows(seconds = TRANSITION_SECONDS + 1.5) {
		this.shadowHold = Math.max(this.shadowHold, seconds);
	}

	setSystem(st: CityState, instant = false) {
		this.current.setState(st, instant);
		this.invalidateShadows();
	}

	setCompareState(st: CityState) {
		this.todayState = st;
		if (this.today) {
			this.today.setState(st, true);
			this.invalidateShadows(0.2);
		}
	}

	setCompare(split: number | null) {
		this.split = split;
		if (split != null && !this.today) {
			this.today = new CityLayer(this.u, LAYER_TODAY, this.terrain);
			this.today.setState(this.todayState, true);
			this.scene.add(this.today.group);
		}
		if (this.today) this.today.group.visible = split != null;
		this.pipeline.setSplit(split);
		this.invalidateShadows(0.2);
	}

	setQuality(hq: boolean) {
		this.pipeline.setQuality(hq);
		this.sun.shadow.mapSize.setScalar(hq ? 4096 : 2048);
		this.sun.shadow.map?.dispose();
		this.sun.shadow.map = null;
		this.renderer.shadowMap.type = hq ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
		this.setLighting(this.lighting);
		this.invalidateShadows(0.2);
	}

	setLighting(id: LightingId) {
		this.lighting = id;
		this.applyLightingPreset(LIGHTING[id], true);
	}

	setTimeSweep(on: boolean) {
		this.timeSweep = on;
		if (!on) this.setLighting(this.lighting);
		else this.sweepPhase = this.lighting === 'golden' ? 0.34 : this.lighting === 'night' ? 0.68 : 0;
	}

	private applyLightingPreset(L: LightingPreset, reFitShadow: boolean) {
		const ctx = this.bgCanvas.getContext('2d')!;
		const g = ctx.createLinearGradient(0, 0, 0, 256);
		g.addColorStop(0, L.background[0]);
		g.addColorStop(1, L.background[1]);
		ctx.fillStyle = g;
		ctx.fillRect(0, 0, 4, 256);
		this.bgTexture.needsUpdate = true;
		const az = THREE.MathUtils.degToRad(L.sun.azimuth), el = THREE.MathUtils.degToRad(L.sun.elevation);
		this.sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
		if (reFitShadow) {
			this.shadowHalf = 0;
			this.invalidateShadows(0.2);
		}
		this.sun.position.copy(this.shadowCentre).addScaledVector(this.sunDir, 2000);
		this.activeFogColor = L.fog;
		this.pipeline.setPaper(L.fog);
		this.pipeline.setOutline(L.outline.color, L.outline.strength);
		this.pipeline.setAoColor(L.aoColor);
		this.sun.color.set(L.sun.color);
		this.sun.intensity = L.sun.intensity;
		this.sun.shadow.intensity = L.sun.shadow;
		this.hemi.color.set(L.hemi.sky);
		this.hemi.groundColor.set(L.hemi.ground);
		this.hemi.intensity = L.hemi.intensity;
		sharedUniforms.uNight.value = L.night;
		lampHeadMaterial.emissiveIntensity = L.night * 5.2;
		this.muensterGlow.intensity = L.night * 14;
		this.renderer.toneMappingExposure = L.exposure;
		this.pipeline.setBloom(L.bloom, L.bloomThreshold);
		this.setFog(this.fogAmount);
	}

	setFog(amount: number) {
		this.fogAmount = amount;
		if (amount <= 0.001) { this.scene.fog = null; return; }
		const near = 2500 - 900 + (1 - amount) * 1400;
		const far = near + 300 + (1 - amount) * 2600;
		this.scene.fog = new THREE.Fog(this.activeFogColor, near, far);
	}

	/** Pick the building or landmark under screen coordinates (clientX, clientY). */
	pickAt(clientX: number, clientY: number, el: HTMLElement, todayState: CityState, activeState: CityState): PickedSite | null {
		const rect = el.getBoundingClientRect();
		const ndc = new THREE.Vector2(
			((clientX - rect.left) / rect.width) * 2 - 1,
			-(((clientY - rect.top) / rect.height) * 2 - 1)
		);
		this.raycaster.setFromCamera(ndc, this.rig.camera);
		const ro = this.raycaster.ray.origin;
		const rd = this.raycaster.ray.direction;
		if (Math.abs(rd.y) < 1e-4) return null;

		let bestT = Infinity;
		let bestB: (typeof this.u.buildings)[number] | null = null;
		const aB = activeState.buildings;
		const tB = todayState.buildings;

		for (const b of this.u.buildings) {
			const h = aB.present[b.index] ? aB.wallH[b.index] + aB.roofH[b.index] : tB.present[b.index] ? 2 : 0;
			if (h <= 0) continue;
			const [bx, bz] = b.centroid;
			const gy = this.terrain.heightAt(bx, bz);
			// Check ray at roof top, mid-height, and base against exact 2D polygon footprint.
			const levels = aB.present[b.index] ? [gy + h, gy + h * 0.55, gy + 0.5] : [gy + 0.3];
			for (const yPlane of levels) {
				const t = (yPlane - ro.y) / rd.y;
				if (t <= 0 || t >= bestT) continue;
				const hx = ro.x + rd.x * t;
				const hz = ro.z + rd.z * t;
				const rad = Math.sqrt(b.area) * 1.4 + 8;
				if (Math.abs(hx - bx) > rad || Math.abs(hz - bz) > rad) continue;
				if (pointInPoly(hx, hz, b.ring)) {
					bestT = t;
					bestB = b;
					break;
				}
			}
		}

		if (bestB) {
			const i = bestB.index;
			const present = !!aB.present[i];
			const th = Math.round(tB.wallH[i] + tB.roofH[i]);
			const ah = present ? Math.round(aB.wallH[i] + aB.roofH[i]) : 0;
			const rebuilt = present && (aB.style[i] !== tB.style[i] || Math.abs(ah - th) >= 2);
			const status: PickedSite['status'] = !present ? 'demolished' : rebuilt ? 'rebuilt' : 'kept';
			const lmFate = bestB.landmark ? activeState.landmarks[bestB.landmark] : null;
			const kindLabel = bestB.type && bestB.type !== 'yes' ? bestB.type.replace(/_/g, ' ') : 'building';
			return {
				id: bestB.id,
				name: bestB.name || (bestB.historic ? `Historic ${kindLabel}` : `Freiburg ${kindLabel}`),
				subtitle: bestB.protected
					? 'Protected memorial / synagogue'
					: bestB.landmark
						? 'Tracked Altstadt landmark'
						: bestB.historic
							? 'Historic Altstadt building'
							: `${Math.round(bestB.area).toLocaleString()} m² footprint`,
				x: bestB.centroid[0],
				z: bestB.centroid[1],
				historic: bestB.historic,
				protectedSite: bestB.protected,
				status,
				todayHeight: th,
				activeHeight: present ? ah : null,
				todayStyle: STYLE_LABELS[tB.style[i]] ?? 'Historic',
				activeStyle: present ? (STYLE_LABELS[aB.style[i]] ?? 'Modern') : null,
				lotAfter: present ? null : (LOT_LABELS[aB.lot[i]] ?? 'Cleared lot'),
				landmarkFate: lmFate
			};
		}

		// Fallback: check named landmarks & places (parks, bridges, Schlossbergturm, Kanonenplatz).
		const gT = (this.rig.pose.target[1] - ro.y) / rd.y;
		if (gT > 0) {
			const gx = ro.x + rd.x * gT;
			const gz = ro.z + rd.z * gT;
			let bestPlace: (typeof this.u.places)[number] | null = null;
			let bestDist = 42;
			for (const p of this.u.places) {
				const d = Math.hypot(p.x - gx, p.z - gz);
				if (d < bestDist) { bestDist = d; bestPlace = p; }
			}
			if (bestPlace) {
				return {
					id: `place:${bestPlace.name}`,
					name: bestPlace.name,
					subtitle: `Freiburg ${bestPlace.kind}`,
					x: bestPlace.x,
					z: bestPlace.z,
					historic: bestPlace.kind === 'landmark',
					protectedSite: false,
					status: 'place',
					todayHeight: null,
					activeHeight: null,
					todayStyle: null,
					activeStyle: null,
					lotAfter: null,
					landmarkFate: null
				};
			}
		}
		return null;
	}

	getCanvas(): HTMLCanvasElement {
		return this.renderer.domElement;
	}

	/** Render a clean frame and export a PNG data URL cropped to the active aspect ratio. */
	capturePng(aspect: 'free' | '16:9' | '9:16'): string {
		this.pipeline.render(0);
		const src = this.renderer.domElement;
		const sw = src.width, sh = src.height;
		let cw = sw, ch = sh;
		if (aspect !== 'free') {
			const target = aspect === '16:9' ? 16 / 9 : 9 / 16;
			if (sw / sh > target) cw = Math.round(sh * target);
			else ch = Math.round(sw / target);
		}
		const out = document.createElement('canvas');
		out.width = cw;
		out.height = ch;
		const ctx = out.getContext('2d')!;
		ctx.drawImage(src, Math.round((sw - cw) / 2), Math.round((sh - ch) / 2), cw, ch, 0, 0, cw, ch);
		return out.toDataURL('image/png');
	}

	playPath(path: CameraPath, onEnd?: () => void) {
		this.simTime = 0;
		this.rig.onPathEnd = onEnd;
		this.rig.play(path);
	}

	private pxHeight = 1;

	setSize(w: number, h: number) {
		this.pxHeight = Math.max(1, h);
		this.rig.setAspect(w / h);
		this.pipeline.setSize(w, h);
	}

	update(dt: number) {
		this.simTime += dt;
		if (this.timeSweep) {
			this.sweepPhase = (this.sweepPhase + dt / 26) % 1;
			this.sweepShadowTimer += dt;
			const updateShadow = this.sweepShadowTimer >= 0.14;
			if (updateShadow) this.sweepShadowTimer = 0;
			this.applyLightingPreset(sweepLighting(this.sweepPhase), updateShadow);
		}
		this.rig.update(dt);
		terrainUniforms.uPixel.value = this.rig.pose.viewHeight / this.pxHeight;
		this.current.update(dt, this.simTime);
		this.schlossberg.update(this.simTime);
		this.trains.update(this.simTime);
		if (this.today && this.split != null) this.today.update(dt, this.simTime);
		this.fitShadows();
		if (this.shadowHold > 0) {
			this.shadowHold -= dt;
			this.sun.shadow.needsUpdate = true;
		}
		this.pipeline.render(dt);
	}
}
