// Sun azimuth: 0 = from the south (+z), positive toward east (+x).
export type LightingId = 'day' | 'golden' | 'overcast' | 'night';

export interface LightingPreset {
	id: LightingId;
	label: string;
	background: [string, string];
	sun: { color: string; intensity: number; azimuth: number; elevation: number };
	hemi: { sky: string; ground: string; intensity: number };
	fog: string;
	exposure: number;
	night: number;
	bloom: number;
}

export const LIGHTING: Record<LightingId, LightingPreset> = {
	day: {
		id: 'day', label: 'Day', background: ['#efebe1', '#e6e1d5'],
		sun: { color: '#fff4e2', intensity: 2.3, azimuth: -35, elevation: 50 },
		hemi: { sky: '#fbf7ee', ground: '#cdbfa6', intensity: 1.6 },
		fog: '#ece8dd', exposure: 1.0, night: 0, bloom: 0.15
	},
	golden: {
		id: 'golden', label: 'Golden hour', background: ['#f4e1c8', '#e8cdb9'],
		sun: { color: '#ffb36b', intensity: 3.4, azimuth: -75, elevation: 13 },
		hemi: { sky: '#f3c9a7', ground: '#6d5a58', intensity: 0.85 },
		fog: '#e9c3a6', exposure: 1.05, night: 0.15, bloom: 0.35
	},
	overcast: {
		id: 'overcast', label: 'Overcast', background: ['#e3e2dd', '#d3d3cf'],
		sun: { color: '#eef1f4', intensity: 0.9, azimuth: -15, elevation: 62 },
		hemi: { sky: '#d5dade', ground: '#8f8c86', intensity: 1.9 },
		fog: '#dcdcd7', exposure: 0.95, night: 0.05, bloom: 0.05
	},
	night: {
		id: 'night', label: 'Night', background: ['#1b2436', '#0b0f19'],
		sun: { color: '#8fa6d9', intensity: 0.35, azimuth: 25, elevation: 42 },
		hemi: { sky: '#33415e', ground: '#151821', intensity: 0.45 },
		fog: '#141b2a', exposure: 1.15, night: 1, bloom: 0.9
	}
};
