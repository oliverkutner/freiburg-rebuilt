import { getContext, setContext } from 'svelte';
import { applySystem, baselineState, TODAY_ID } from '#lib/engine/engine.ts';
import { computeMetrics, type Metrics } from '#lib/engine/metrics.ts';
import type { SystemRules } from '#lib/engine/schema.ts';
import type { CityState } from '#lib/engine/types.ts';
import type { Universe } from '#lib/engine/universe.ts';
import type { OrthographicCamera } from 'three';
import type { CameraPath, IsoCameraRig } from '#lib/scene/camera.ts';
import { LIGHTING, type LightingId } from '#lib/scene/lighting.ts';
import type { Terrain } from '#lib/scene/terrain.ts';
import { systems as builtIn } from '#lib/systems/index.ts';

export type Aspect = 'free' | '16:9' | '9:16';
export type FrameProjector = (camera: OrthographicCamera, terrain: Terrain, width: number, height: number) => void;

export class AppState {
	systems = $state<SystemRules[]>([...builtIn]);
	systemId = $state(TODAY_ID);
	compareId = $state(TODAY_ID);
	seed = $state(1);
	compare = $state(false);
	split = $state(0.5);
	lighting = $state<LightingId>('day');
	fog = $state(0.2);
	aspect = $state<Aspect>('free');
	safeArea = $state(false);
	labels = $state(true);
	hq = $state(false);
	uiHidden = $state(false);
	captionHidden = $state(false);
	inspectorOpen = $state(true);
	hasInteracted = $state(false);
	playing = $state<string | null>(null);
	fps = $state(0);
	paths = $state.raw<CameraPath[]>([]);

	rig: IsoCameraRig | null = null;
	home: Parameters<IsoCameraRig['setGoal']>[0] | null = null;
	onRenderFrame: FrameProjector | null = null;

	private cache = new Map<string, { state: CityState; metrics: Metrics }>();

	constructor(readonly universe: Universe) {
		if (typeof window !== 'undefined') {
			const q = new URLSearchParams(window.location.search);
			const validIds = new Set([TODAY_ID, ...this.systems.map((s) => s.id)]);
			const sys = q.get('system');
			if (sys && validIds.has(sys)) {
				this.systemId = sys;
				this.hasInteracted = true;
			}
			const left = q.get('left');
			if (left && validIds.has(left)) this.compareId = left;
			if (q.get('compare') === '1') {
				this.compare = true;
				this.hasInteracted = true;
			}
			const light = q.get('light');
			if (light && light in LIGHTING) this.lighting = light as LightingId;
			if (window.innerWidth < 960) this.inspectorOpen = false;
		}
	}

	get system() {
		return this.systems.find((s) => s.id === this.systemId) ?? null;
	}

	get compareSystem() {
		return this.systems.find((s) => s.id === this.compareId) ?? null;
	}

	get compareLabel() {
		return this.compareSystem?.name ?? 'Freiburg today';
	}

	resolve(id: string) {
		const key = `${id}@${this.seed}`;
		let hit = this.cache.get(key);
		if (!hit) {
			const rules = this.systems.find((s) => s.id === id);
			const state = rules ? applySystem(this.universe, rules, this.seed) : baselineState(this.universe, this.seed);
			hit = { state, metrics: computeMetrics(this.universe, state) };
			this.cache.set(key, hit);
		}
		return hit;
	}

	get current() {
		return this.resolve(this.systemId);
	}

	get today() {
		return this.resolve(TODAY_ID);
	}

	get compareState() {
		return this.resolve(this.compareId);
	}

	get todayBuildingCount() {
		let count = 0;
		const p = this.today.state.buildings.present;
		for (let i = 0; i < p.length; i++) if (p[i]) count++;
		return count;
	}

	upsertSystem(rules: SystemRules) {
		for (const k of this.cache.keys()) if (k.startsWith(`${rules.id}@`)) this.cache.delete(k);
		const i = this.systems.findIndex((s) => s.id === rules.id);
		if (i >= 0) this.systems[i] = rules;
		else this.systems.push(rules);
		this.systemId = rules.id;
		this.hasInteracted = true;
	}

	flyTo(x: number, z: number, viewHeight = 320, azimuth?: number) {
		if (!this.rig) return;
		this.playing = null;
		this.rig.interrupt();
		const goal: Parameters<IsoCameraRig['setGoal']>[0] = {
			target: [x, this.rig.ground(x, z), z],
			viewHeight
		};
		if (azimuth !== undefined) goal.azimuth = azimuth;
		this.rig.setGoal(goal);
	}

	resetView() {
		if (!this.rig || !this.home) return;
		this.playing = null;
		this.rig.interrupt();
		this.rig.setGoal(structuredClone(this.home));
	}

	cycle(delta: number) {
		const ids = [TODAY_ID, ...this.systems.map((s) => s.id)];
		const i = ids.indexOf(this.systemId);
		this.systemId = ids[(i + delta + ids.length) % ids.length];
		this.hasInteracted = true;
	}

	syncUrl() {
		if (typeof window === 'undefined') return;
		const url = new URL(window.location.href);
		const set = (k: string, v: string | null) => (v ? url.searchParams.set(k, v) : url.searchParams.delete(k));
		set('system', this.systemId === TODAY_ID ? null : this.systemId);
		set('compare', this.compare ? '1' : null);
		set('left', this.compare && this.compareId !== TODAY_ID ? this.compareId : null);
		set('light', this.lighting === 'day' ? null : this.lighting);
		window.history.replaceState(null, '', url.pathname + url.search + url.hash);
	}
}

const KEY = Symbol('app');
export const setApp = (app: AppState) => setContext(KEY, app);
export const getApp = () => getContext<AppState>(KEY);
