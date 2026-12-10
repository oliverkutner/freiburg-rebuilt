// Sun azimuth: 0 = from the south (+z), positive toward east (+x).
export type LightingId = 'day' | 'golden' | 'overcast' | 'night';

export interface LightingPreset {
	id: LightingId;
	label: string;
	background: [string, string];
	sun: { color: string; intensity: number; azimuth: number; elevation: number; shadow: number };
	hemi: { sky: string; ground: string; intensity: number };
	outline: { color: string; strength: number };
	aoColor: string;
	fog: string;
	exposure: number;
	night: number;
	bloom: number;
	bloomThreshold: number;
}

export const LIGHTING: Record<LightingId, LightingPreset> = {
	day: {
		id: 'day',
		label: 'Day',
		background: ['#efebe1', '#e6e1d5'],
		sun: { color: '#fff4e2', intensity: 2.3, azimuth: -35, elevation: 50, shadow: 0.62 },
		hemi: { sky: '#fbf7ee', ground: '#cdbfa6', intensity: 1.6 },
		outline: { color: '#4f4038', strength: 0.52 },
		aoColor: '#5a4636',
		fog: '#ece8dd',
		exposure: 1.0,
		night: 0,
		bloom: 0.14,
		bloomThreshold: 0.95
	},
	golden: {
		id: 'golden',
		label: 'Golden hour',
		background: ['#f2dec6', '#e6c8aa'],
		sun: { color: '#ffb86c', intensity: 2.75, azimuth: -72, elevation: 21, shadow: 0.72 },
		hemi: { sky: '#9bb6d9', ground: '#735756', intensity: 1.08 },
		outline: { color: '#472e26', strength: 0.48 },
		aoColor: '#4a2d24',
		fog: '#ebd2b7',
		exposure: 1.02,
		night: 0.24,
		bloom: 0.34,
		bloomThreshold: 0.92
	},
	overcast: {
		id: 'overcast',
		label: 'Overcast',
		background: ['#e8ecef', '#dbe0e5'],
		sun: { color: '#f4f7fb', intensity: 0.85, azimuth: -18, elevation: 58, shadow: 0.24 },
		hemi: { sky: '#edf2f7', ground: '#b6b2aa', intensity: 2.15 },
		outline: { color: '#464d56', strength: 0.44 },
		aoColor: '#3d444e',
		fog: '#e1e5e9',
		exposure: 1.04,
		night: 0.04,
		bloom: 0.05,
		bloomThreshold: 0.98
	},
	night: {
		id: 'night',
		label: 'Night',
		background: ['#18233a', '#0a101d'],
		sun: { color: '#9ab9f5', intensity: 0.44, azimuth: 35, elevation: 38, shadow: 0.46 },
		hemi: { sky: '#344973', ground: '#151b29', intensity: 0.52 },
		outline: { color: '#050912', strength: 0.7 },
		aoColor: '#050811',
		fog: '#101829',
		exposure: 1.08,
		night: 1,
		bloom: 0.72,
		bloomThreshold: 0.86
	}
};

// Same result as THREE.Color.set().lerp().getHexString() with colour management on (blend in linear
// light, write back as sRGB), without importing three.js: the page imports LIGHTING eagerly, and that
// import used to drag all of three into the first-paint bundle.
const toLin = (c: number) => (c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4));
const toSrgb = (c: number) => (c < 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 0.41666) - 0.055);
const channels = (hex: string) => [0, 2, 4].map((i) => toLin(parseInt(hex.slice(1 + i, 3 + i), 16) / 255));
const lerpHex = (a: string, b: string, t: number) => {
	const ca = channels(a), cb = channels(b);
	return `#${ca
		.map((v, i) => Math.round(Math.max(0, Math.min(1, toSrgb(v + (cb[i] - v) * t))) * 255).toString(16).padStart(2, '0'))
		.join('')}`;
};
const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;

/** Smoothly interpolate between two lighting presets for cinematic time-of-day sweeps. */
export function blendLighting(a: LightingPreset, b: LightingPreset, t: number): LightingPreset {
	const u = Math.max(0, Math.min(1, t));
	const s = u * u * (3 - 2 * u);
	return {
		id: s < 0.5 ? a.id : b.id,
		label: s < 0.5 ? a.label : b.label,
		background: [lerpHex(a.background[0], b.background[0], s), lerpHex(a.background[1], b.background[1], s)],
		sun: {
			color: lerpHex(a.sun.color, b.sun.color, s),
			intensity: lerpN(a.sun.intensity, b.sun.intensity, s),
			azimuth: lerpN(a.sun.azimuth, b.sun.azimuth, s),
			elevation: lerpN(a.sun.elevation, b.sun.elevation, s),
			shadow: lerpN(a.sun.shadow, b.sun.shadow, s)
		},
		hemi: {
			sky: lerpHex(a.hemi.sky, b.hemi.sky, s),
			ground: lerpHex(a.hemi.ground, b.hemi.ground, s),
			intensity: lerpN(a.hemi.intensity, b.hemi.intensity, s)
		},
		outline: {
			color: lerpHex(a.outline.color, b.outline.color, s),
			strength: lerpN(a.outline.strength, b.outline.strength, s)
		},
		aoColor: lerpHex(a.aoColor, b.aoColor, s),
		fog: lerpHex(a.fog, b.fog, s),
		exposure: lerpN(a.exposure, b.exposure, s),
		night: lerpN(a.night, b.night, s),
		bloom: lerpN(a.bloom, b.bloom, s),
		bloomThreshold: lerpN(a.bloomThreshold, b.bloomThreshold, s)
	};
}

/** Continuous Day → Golden Hour → Night → Day lighting cycle for phase ∈ [0, 1). */
export function sweepLighting(phase: number): LightingPreset {
	const p = ((phase % 1) + 1) % 1;
	if (p < 0.34) return blendLighting(LIGHTING.day, LIGHTING.golden, p / 0.34);
	if (p < 0.68) return blendLighting(LIGHTING.golden, LIGHTING.night, (p - 0.34) / 0.34);
	return blendLighting(LIGHTING.night, LIGHTING.day, (p - 0.68) / 0.32);
}
