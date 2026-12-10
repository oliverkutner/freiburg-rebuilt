import type { Vec2 } from '#lib/engine/types.ts';
import { rand } from '#lib/engine/rng.ts';

export const TRANSITION_SECONDS = 2.2;
const LOCAL = 1.0;

export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const clamp01 = (t: number) => (t < 0 ? 0 : t > 1 ? 1 : t);

/** Per-object start delay: a wave from the centre outward plus seeded jitter, so changes ripple. */
export function delayFor(c: Vec2, radius: number, id: string | number) {
	return (Math.hypot(c[0], c[1]) / radius) * 0.8 + rand('delay', id) * 0.4;
}

export function localT(elapsed: number, delay: number) {
	return clamp01((elapsed - delay) / LOCAL);
}
