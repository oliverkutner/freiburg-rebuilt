import * as THREE from 'three';
import type { Universe } from '#lib/engine/universe.ts';

export const ISO_ELEVATION = THREE.MathUtils.radToDeg(Math.atan(1 / Math.SQRT2)); // 35.26°

export interface CamPose {
	target: [number, number, number];
	/** Degrees, 45 = classic isometric. */
	azimuth: number;
	/** Degrees above the horizon. */
	elevation: number;
	/** Visible height of the view in metres (orthographic zoom). */
	viewHeight: number;
}

export interface CameraPath {
	id: string;
	label: string;
	duration: number;
	keys: CamPose[];
}

const DIST = 2500;

/** Orthographic isometric camera with pan/rotate/zoom and exact, time-based path playback. */
export class IsoCameraRig {
	readonly camera: THREE.OrthographicCamera;
	pose: CamPose = { target: [40, 0, 0], azimuth: 45, elevation: ISO_ELEVATION, viewHeight: 1050 };
	goal: CamPose = structuredClone(this.pose);
	private aspect = 16 / 9;
	path: CameraPath | null = null;
	pathTime = 0;
	/** Dev aid: hold the current path time. */
	frozen = false;
	onPathEnd?: () => void;
	/** Called when the user clicks/taps the canvas without dragging (used for click-to-inspect). */
	onTap?: (clientX: number, clientY: number) => void;
	/** Terrain height; the free camera's target rides on the ground. */
	ground: (x: number, z: number) => number = () => 0;
	/** Where the target may go: the explored island plus a margin. */
	bounds = { x0: -1150, x1: 1150, z0: -700, z1: 700 };

	constructor() {
		this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 8000);
		this.camera.layers.enable(1);
		this.apply(this.pose);
	}

	setAspect(aspect: number) {
		this.aspect = aspect;
		this.apply(this.pose);
	}

	apply(p: CamPose) {
		const c = this.camera, h = p.viewHeight / 2, w = h * this.aspect;
		c.left = -w; c.right = w; c.top = h; c.bottom = -h;
		const az = THREE.MathUtils.degToRad(p.azimuth), el = THREE.MathUtils.degToRad(p.elevation);
		const [tx, ty, tz] = p.target;
		c.position.set(tx + DIST * Math.cos(el) * Math.sin(az), ty + DIST * Math.sin(el), tz + DIST * Math.cos(el) * Math.cos(az));
		c.lookAt(tx, ty, tz);
		c.updateProjectionMatrix();
		c.updateMatrixWorld();
	}

	play(path: CameraPath) {
		this.path = path;
		this.pathTime = 0;
	}

	stop() {
		this.frozen = false;
		if (this.path) this.goal = structuredClone(this.pose);
		this.path = null;
	}

	/** Advance by dt seconds (free mode damps toward the goal; path mode is exact in time). */
	update(dt: number) {
		if (this.path) {
			if (!this.frozen) this.pathTime += dt;
			const t = Math.min(this.pathTime / this.path.duration, 1);
			this.pose = evaluatePath(this.path, t);
			if (t >= 1) {
				const done = this.onPathEnd;
				this.stop();
				done?.();
			}
		} else {
			const k = 1 - Math.exp(-dt * 9);
			const p = this.pose, g = this.goal;
			for (let i = 0; i < 3; i++) p.target[i] += (g.target[i] - p.target[i]) * k;
			p.azimuth += (g.azimuth - p.azimuth) * k;
			p.elevation += (g.elevation - p.elevation) * k;
			p.viewHeight *= Math.pow(g.viewHeight / p.viewHeight, k);
		}
		this.apply(this.pose);
	}

	setGoal(p: Partial<CamPose>) {
		this.goal = { ...this.goal, ...p };
	}

	// ---- pointer controls: left drag pans, right drag (or shift) rotates, wheel zooms toward cursor
	/** Hand control back to the user: a playing path stops where it is. */
	interrupt() {
		if (!this.path) return;
		const done = this.onPathEnd;
		this.onPathEnd = undefined;
		this.stop();
		done?.();
	}

	private basis() {
		const az = THREE.MathUtils.degToRad(this.goal.azimuth);
		const sinEl = Math.sin(THREE.MathUtils.degToRad(this.goal.elevation));
		return { rx: Math.cos(az), rz: -Math.sin(az), fx: -Math.sin(az), fz: -Math.cos(az), sinEl };
	}

	private clampTarget() {
		const g = this.goal, b = this.bounds;
		g.target[0] = Math.min(Math.max(g.target[0], b.x0), b.x1);
		g.target[2] = Math.min(Math.max(g.target[2], b.z0), b.z1);
		g.target[1] = this.ground(g.target[0], g.target[2]);
	}

	/** Pan by a screen-space drag in pixels. */
	panBy(dx: number, dy: number, viewportH: number) {
		const g = this.goal, m = g.viewHeight / viewportH, { rx, rz, fx, fz, sinEl } = this.basis();
		const mx = -dx * m, my = (dy * m) / sinEl;
		g.target[0] += rx * mx + fx * my;
		g.target[2] += rz * mx + fz * my;
		this.clampTarget();
	}

	/** Zoom by a factor, keeping the ground point under (sx, sy) px from the viewport centre fixed. */
	zoomBy(k: number, sx = 0, sy = 0, viewportH = 1) {
		const g = this.goal;
		const next = THREE.MathUtils.clamp(g.viewHeight * k, 30, 2200);
		k = next / g.viewHeight;
		const m = g.viewHeight / viewportH, { rx, rz, fx, fz, sinEl } = this.basis();
		const ox = rx * sx * m - fx * (sy * m) / sinEl, oz = rz * sx * m - fz * (sy * m) / sinEl;
		g.target[0] += ox * (1 - k);
		g.target[2] += oz * (1 - k);
		g.viewHeight = next;
		this.clampTarget();
	}

	rotateBy(dAz: number, dEl = 0) {
		this.goal.azimuth += dAz;
		this.goal.elevation = THREE.MathUtils.clamp(this.goal.elevation + dEl, 18, 72);
	}

	/** Rotate to the next 45° step, so the classic isometric angles are one key press away. */
	snapRotate(dir: 1 | -1) {
		const a = this.goal.azimuth, step = 45;
		this.goal.azimuth = dir > 0 ? Math.floor(a / step + 1e-3) * step + step : Math.ceil(a / step - 1e-3) * step - step;
	}

	attach(el: HTMLElement) {
		const pts = new Map<number, { x: number; y: number }>();
		let mode: 'pan' | 'rot' | null = null;
		let tapStart: { id: number; x: number; y: number; moved: boolean } | null = null;
		const local = (x: number, y: number) => {
			const r = el.getBoundingClientRect();
			return [x - r.left - r.width / 2, y - r.top - r.height / 2] as const;
		};
		const pair = () => {
			const [a, b] = [...pts.values()];
			return { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, d: Math.hypot(b.x - a.x, b.y - a.y), ang: Math.atan2(b.y - a.y, b.x - a.x) };
		};
		const down = (e: PointerEvent) => {
			this.interrupt();
			pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
			mode = e.button === 2 || e.button === 1 || e.shiftKey || e.altKey || e.ctrlKey ? 'rot' : 'pan';
			if (pts.size === 1 && mode === 'pan' && e.button === 0) {
				tapStart = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false };
			} else {
				tapStart = null;
			}
			try {
				el.setPointerCapture(e.pointerId);
			} catch {
				// Capture fails for pointers the browser no longer tracks; dragging still works without it.
			}
			if (e.button === 1) e.preventDefault();
		};
		const move = (e: PointerEvent) => {
			const prev = pts.get(e.pointerId);
			if (!prev) return;
			if (pts.size === 2) {
				tapStart = null;
				const before = pair();
				prev.x = e.clientX; prev.y = e.clientY;
				const after = pair();
				const [sx, sy] = local(after.mx, after.my);
				this.panBy(after.mx - before.mx, after.my - before.my, el.clientHeight);
				if (before.d > 0 && after.d > 0) this.zoomBy(before.d / after.d, sx, sy, el.clientHeight);
				this.rotateBy(THREE.MathUtils.radToDeg(after.ang - before.ang));
				return;
			}
			if (tapStart && tapStart.id === e.pointerId && Math.hypot(e.clientX - tapStart.x, e.clientY - tapStart.y) > 5) {
				tapStart.moved = true;
			}
			const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
			prev.x = e.clientX; prev.y = e.clientY;
			if (mode === 'rot') this.rotateBy(-dx * 0.3, dy * 0.15);
			else this.panBy(dx, dy, el.clientHeight);
		};
		const up = (e: PointerEvent) => {
			if (tapStart && tapStart.id === e.pointerId && !tapStart.moved && pts.size === 1) {
				this.onTap?.(e.clientX, e.clientY);
			}
			tapStart = null;
			pts.delete(e.pointerId);
			if (!pts.size) mode = null;
		};
		const wheel = (e: WheelEvent) => {
			e.preventDefault();
			this.interrupt();
			const [sx, sy] = local(e.clientX, e.clientY);
			const unit = e.deltaMode === 1 ? 16 : 1;
			const dx = e.deltaX * unit, dy = e.deltaY * unit;
			// Trackpad pinch arrives as ctrl+wheel; a mostly horizontal two-finger swipe rotates.
			if (e.ctrlKey) this.zoomBy(Math.exp(dy * 0.01), sx, sy, el.clientHeight);
			else if (Math.abs(dx) > Math.abs(dy) * 1.2) this.rotateBy(-dx * 0.2);
			else this.zoomBy(Math.exp(dy * 0.0015), sx, sy, el.clientHeight);
		};
		const ctx = (e: Event) => e.preventDefault();
		el.style.touchAction = 'none';
		el.addEventListener('pointerdown', down);
		el.addEventListener('pointermove', move);
		el.addEventListener('pointerup', up);
		el.addEventListener('pointercancel', up);
		el.addEventListener('wheel', wheel, { passive: false });
		el.addEventListener('contextmenu', ctx);
		return () => {
			el.removeEventListener('pointerdown', down);
			el.removeEventListener('pointermove', move);
			el.removeEventListener('pointerup', up);
			el.removeEventListener('pointercancel', up);
			el.removeEventListener('wheel', wheel);
			el.removeEventListener('contextmenu', ctx);
		};
	}
}

const easeInOutSine = (t: number) => -(Math.cos(Math.PI * t) - 1) / 2;

function catmull(p0: number, p1: number, p2: number, p3: number, t: number) {
	const t2 = t * t, t3 = t2 * t;
	return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/** Pose at normalised time t ∈ [0, 1], eased in and out, Catmull-Rom between keys. */
export function evaluatePath(path: CameraPath, t: number): CamPose {
	const k = path.keys;
	const u = easeInOutSine(t) * (k.length - 1);
	const i = Math.min(Math.floor(u), k.length - 2), f = u - i;
	const K = (j: number) => k[Math.max(0, Math.min(k.length - 1, j))];
	const a = K(i - 1), b = K(i), c = K(i + 1), d = K(i + 2);
	const s = (get: (p: CamPose) => number) => catmull(get(a), get(b), get(c), get(d), f);
	return {
		target: [s((p) => p.target[0]), s((p) => p.target[1]), s((p) => p.target[2])],
		azimuth: s((p) => p.azimuth),
		elevation: s((p) => p.elevation),
		// Interpolate zoom in log space so zooming feels uniform.
		viewHeight: Math.exp(s((p) => Math.log(p.viewHeight)))
	};
}

/** Filming presets, derived from the city data so they follow the real streets. */
export function cameraPaths(u: Universe, ground: (x: number, z: number) => number = () => 0): CameraPath[] {
	const on = (x: number, z: number, up = 0): [number, number, number] => [x, ground(x, z) + up, z];
	const [n, s] = u.kjs;
	const dir = [s[0] - n[0], s[1] - n[1]];
	const streetAz = THREE.MathUtils.radToDeg(Math.atan2(dir[0], dir[1]));
	const along = (t: number) => on(n[0] + dir[0] * t, n[1] + dir[1] * t, 6);
	const fa = u.funicular[0] ?? [560, -250], fb = u.funicular[u.funicular.length - 1] ?? [780, -130];
	const tower = u.places.find((p) => p.name === 'Schlossbergturm') ?? { x: 904, z: -18 };
	const fAz = THREE.MathUtils.radToDeg(Math.atan2(fb[0] - fa[0], fb[1] - fa[1]));
	const m = u.landmarks.muenster ?? { x: 232, z: -72 };
	const mt = u.landmarks.martinstor ?? { x: -68, z: 129 };
	const iso = ISO_ELEVATION;
	return [
		{
			id: 'street',
			label: 'Street walk · Kaiser-Joseph-Straße',
			duration: 24,
			keys: [0.04, 0.3, 0.55, 0.8, 0.97].map((t, i) => ({
				target: along(t), azimuth: streetAz + 180 + 12 - i * 5, elevation: 40 - i, viewHeight: 85 + i * 8
			}))
		},
		{
			id: 'orbit',
			label: 'Münsterplatz orbit',
			duration: 30,
			keys: [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({
				target: on(m.x - 15, m.z, 28), azimuth: 20 + i * 45, elevation: iso - 4 + Math.sin(i) * 3, viewHeight: 250 - Math.sin((i / 8) * Math.PI) * 40
			}))
		},
		{
			id: 'drone',
			label: 'Drone fly-over',
			duration: 26,
			keys: [
				{ target: on(mt.x, mt.z + 40, 10), azimuth: 200, elevation: 28, viewHeight: 140 },
				{ target: on(-20, 20, 10), azimuth: 175, elevation: 32, viewHeight: 230 },
				{ target: on(m.x - 40, m.z, 20), azimuth: 120, elevation: 36, viewHeight: 380 },
				{ target: on(220, -60), azimuth: 70, elevation: iso, viewHeight: 900 },
				{ target: on(110, -20), azimuth: 45, elevation: iso, viewHeight: 1450 }
			]
		},
		{
			id: 'schlossberg',
			label: 'Schlossberg · funicular to the tower',
			duration: 28,
			keys: [
				{ target: on(fa[0], fa[1], 4), azimuth: fAz + 200, elevation: 30, viewHeight: 120 },
				{ target: on((fa[0] + fb[0]) / 2, (fa[1] + fb[1]) / 2, 4), azimuth: fAz + 230, elevation: 28, viewHeight: 150 },
				{ target: on(fb[0], fb[1], 4), azimuth: fAz + 260, elevation: 30, viewHeight: 180 },
				{ target: on(tower.x, tower.z, 16), azimuth: fAz + 300, elevation: 26, viewHeight: 140 },
				{ target: on(tower.x - 200, tower.z - 40, 0), azimuth: fAz + 330, elevation: 22, viewHeight: 700 }
			]
		},
		{
			id: 'overview',
			label: 'Overview',
			duration: 6,
			keys: [
				{ target: on(110, -20), azimuth: 45, elevation: iso, viewHeight: 1450 },
				{ target: on(110, -20), azimuth: 45, elevation: iso, viewHeight: 1350 }
			]
		}
	];
}
