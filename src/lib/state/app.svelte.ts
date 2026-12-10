import { getContext, setContext } from 'svelte';
import { applySystem, baselineState, TODAY_ID } from '#lib/engine/engine.ts';
import { computeMetrics, type Metrics } from '#lib/engine/metrics.ts';
import type { SystemRules } from '#lib/engine/schema.ts';
import type { CityState } from '#lib/engine/types.ts';
import type { Universe } from '#lib/engine/universe.ts';
import type { OrthographicCamera } from 'three';
import type { UniqueSight } from '#lib/scene/architecture.ts';
import type { CameraPath, IsoCameraRig } from '#lib/scene/camera.ts';
import type { DataLens } from '#lib/scene/facade.ts';
import { LIGHTING, type LightingId } from '#lib/scene/lighting.ts';
import { CitySoundscape } from '#lib/scene/soundscape.ts';
import type { Terrain } from '#lib/scene/terrain.ts';
import type { WeatherId } from '#lib/scene/weather.ts';
import type { PickedSite } from '#lib/scene/world.ts';
import { STORY_CHAPTERS } from './story';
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
	weather = $state<WeatherId>('clear');
	lens = $state<DataLens>('normal');
	soundOn = $state(false);
	fog = $state(0.2);
	aspect = $state<Aspect>('free');
	safeArea = $state(false);
	labels = $state(true);
	hq = $state(false);
	uiHidden = $state(false);
	captionHidden = $state(false);
	pickerOpen = $state(true);
	inspectorOpen = $state(true);
	sandboxOpen = $state(false);
	matrixOpen = $state(false);
	hasInteracted = $state(false);
	playing = $state<string | null>(null);
	fps = $state(0);
	paths = $state.raw<CameraPath[]>([]);
	activeSights = $state.raw<UniqueSight[]>([]);
	worldReady = $state(false);

	// Click-to-inspect building / landmark card
	selectedSite = $state<PickedSite | null>(null);

	// Narrated guided story tour
	storyIndex = $state<number | null>(null);
	storyAuto = $state(false);

	// Studio filming automation
	timeSweep = $state(false);
	autoCycle = $state(false);
	recording = $state(false);
	recordingSeconds = $state(0);

	// Portal host inside <main data-theme={theme}> so popovers/tooltips stay out of flex toolbars (fixes Safari flex stretch)
	popupRoot = $state<HTMLElement | null>(null);

	rig: IsoCameraRig | null = null;
	home: Parameters<IsoCameraRig['setGoal']>[0] | null = null;
	onRenderFrame: FrameProjector | null = null;
	captureSnapshot: (() => string | null) | null = null;
	getCanvas: (() => HTMLCanvasElement | null) | null = null;

	private cache = new Map<string, { state: CityState; metrics: Metrics }>();
	private sound = new CitySoundscape();
	private mediaRecorder: MediaRecorder | null = null;
	private recordChunks: Blob[] = [];
	private recordTimer: ReturnType<typeof setInterval> | null = null;
	private storyTimer: ReturnType<typeof setTimeout> | null = null;
	private cycleTimer: ReturnType<typeof setInterval> | null = null;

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
			if (window.innerWidth < 1024) this.inspectorOpen = false;
			if (window.innerWidth < 768) this.pickerOpen = false;
		}
	}

	/** Keep side drawers mutually exclusive on phones/tablets (< 960px) so panels never collide. */
	private isCompactViewport() {
		return typeof window !== 'undefined' && window.innerWidth < 960;
	}

	openPicker(next: boolean) {
		this.pickerOpen = next;
		if (next && this.isCompactViewport()) {
			this.inspectorOpen = false;
			this.sandboxOpen = false;
		}
	}

	openInspector(next: boolean) {
		this.inspectorOpen = next;
		if (next) this.sandboxOpen = false;
		if (next && this.isCompactViewport()) this.pickerOpen = false;
	}

	openSandbox(next: boolean) {
		this.sandboxOpen = next;
		if (next && this.isCompactViewport()) {
			this.pickerOpen = false;
			this.inspectorOpen = false;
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

	flyTo(x: number, z: number, viewHeight = 320, azimuth?: number, elevation?: number) {
		if (!this.rig) return;
		this.playing = null;
		this.rig.interrupt();
		const goal: Parameters<IsoCameraRig['setGoal']>[0] = {
			target: [x, this.rig.ground(x, z), z],
			viewHeight
		};
		if (azimuth !== undefined) goal.azimuth = azimuth;
		if (elevation !== undefined) goal.elevation = elevation;
		this.rig.setGoal(goal);
	}

	/** Drop to low-angle human street scale to feel street canyons vs. pedestrian lanes. */
	flyStreetLevel(spot: 'kjs' | 'muenster') {
		this.stopStory();
		if (spot === 'muenster') this.flyTo(212, -52, 85, 32, 19);
		else this.flyTo(15, 22, 82, 12, 18);
	}

	/** Fly directly to one of the active system's unique sights and open its architectural explainer card. */
	inspectSight(s: UniqueSight) {
		this.selectedSite = {
			id: s.id,
			name: s.name,
			subtitle: s.typology,
			x: s.x,
			z: s.z,
			historic: false,
			protectedSite: false,
			status: 'sight',
			todayHeight: null,
			activeHeight: Math.round(s.height),
			todayStyle: null,
			activeStyle: s.precedent,
			lotAfter: null,
			landmarkFate: null,
			sight: s
		};
		this.flyTo(s.x, s.z, Math.max(220, Math.min(540, s.height * 1.9 + 180)));
	}

	toggleSound() {
		this.soundOn = !this.soundOn;
		this.sound.setSystem(this.systemId);
		this.sound.setEnabled(this.soundOn);
	}

	syncSound() {
		this.sound.setSystem(this.systemId);
	}

	disposeAudio() {
		this.sound.dispose();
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

	// ---- Guided Story Tour
	private scheduleStoryAdvance() {
		if (this.storyTimer) clearTimeout(this.storyTimer);
		this.storyTimer = null;
		if (!this.storyAuto || this.storyIndex === null) return;
		const ch = STORY_CHAPTERS[this.storyIndex];
		if (!ch) return;
		this.storyTimer = setTimeout(() => {
			if (this.storyIndex === null || !this.storyAuto) return;
			this.applyStoryChapter((this.storyIndex + 1) % STORY_CHAPTERS.length, true);
		}, ch.duration * 1000);
	}

	applyStoryChapter(idx: number, auto = this.storyAuto) {
		const clamped = ((idx % STORY_CHAPTERS.length) + STORY_CHAPTERS.length) % STORY_CHAPTERS.length;
		const ch = STORY_CHAPTERS[clamped];
		this.storyIndex = clamped;
		this.storyAuto = auto;
		this.selectedSite = null;
		this.compare = false;
		this.timeSweep = false;
		this.systemId = ch.systemId;
		this.lighting = ch.lighting;
		this.hasInteracted = true;
		this.flyTo(ch.target[0], ch.target[1], ch.viewHeight, ch.azimuth);
		this.scheduleStoryAdvance();
	}

	startStory(idx = 0) {
		this.applyStoryChapter(idx, true);
	}

	toggleStoryAuto() {
		if (this.storyIndex === null) {
			this.startStory(0);
			return;
		}
		this.storyAuto = !this.storyAuto;
		this.scheduleStoryAdvance();
	}

	stopStory() {
		if (this.storyTimer) clearTimeout(this.storyTimer);
		this.storyTimer = null;
		this.storyIndex = null;
		this.storyAuto = false;
	}

	// ---- Studio Filming Automation (Auto-cycle systems, PNG snapshot, WebM recorder)
	setAutoCycle(on: boolean) {
		this.autoCycle = on;
		if (this.cycleTimer) clearInterval(this.cycleTimer);
		this.cycleTimer = null;
		if (on) {
			this.cycleTimer = setInterval(() => this.cycle(1), 6000);
		}
	}

	downloadSnapshot() {
		const url = this.captureSnapshot?.();
		if (!url) return;
		const a = document.createElement('a');
		a.href = url;
		a.download = `freiburg-${this.systemId}-${this.lighting}.png`;
		a.click();
	}

	toggleRecording() {
		if (this.recording) {
			this.mediaRecorder?.stop();
			return;
		}
		const canvas = this.getCanvas?.();
		if (!canvas || typeof MediaRecorder === 'undefined') return;
		const stream = canvas.captureStream(60);
		const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
			? 'video/webm;codecs=vp9'
			: MediaRecorder.isTypeSupported('video/webm')
				? 'video/webm'
				: '';
		const rec = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 8_000_000 }) : new MediaRecorder(stream);
		this.recordChunks = [];
		rec.ondataavailable = (ev) => {
			if (ev.data.size > 0) this.recordChunks.push(ev.data);
		};
		rec.onstop = () => {
			if (this.recordTimer) clearInterval(this.recordTimer);
			this.recordTimer = null;
			this.recording = false;
			this.recordingSeconds = 0;
			const blob = new Blob(this.recordChunks, { type: mime || 'video/webm' });
			const url = URL.createObjectURL(blob);
			const a = document.createElement('a');
			a.href = url;
			a.download = `freiburg-${this.systemId}-${Date.now()}.webm`;
			a.click();
			setTimeout(() => URL.revokeObjectURL(url), 5000);
		};
		rec.start(250);
		this.mediaRecorder = rec;
		this.recording = true;
		this.recordingSeconds = 0;
		this.recordTimer = setInterval(() => {
			this.recordingSeconds += 1;
		}, 1000);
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
