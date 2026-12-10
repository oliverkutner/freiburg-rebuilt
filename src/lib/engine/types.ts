export type Fate = 'kept' | 'repurposed' | 'demolished' | 'centerpiece';
export type LandmarkId = 'muenster' | 'martinstor' | 'schwabentor' | 'kaufhaus' | 'rathaus' | 'bertoldsbrunnen';

/** Shape of static/city.json as written by scripts/build-city.ts (metres, x east, z south). */
export interface CityJSON {
	attribution: string;
	center: { lat: number; lon: number };
	radius: number;
	altstadt: number[];
	landmarks: Record<string, { x: number; z: number; poly?: number[]; id?: string }>;
	buildings: {
		id: string;
		name?: string;
		type: string;
		poly: number[];
		holes?: number[][];
		h: number;
		roofH: number;
		historic: 0 | 1;
		landmark?: string;
		protected?: 1;
		area: number;
	}[];
	roads: { id: string; kind: string; name?: string; width: number; area?: 1; noCars?: 1; pts: number[] }[];
	trams: { id: string; pts: number[] }[];
	green: { id: string; kind: string; name?: string; poly: number[]; area: number }[];
	water: { id: string; kind: string; name?: string; width?: number; pts?: number[]; poly?: number[] }[];
	trees: number[];
	memorials: number[];
	/** Convex outline of the explored island; systems only act inside it. */
	explored: number[];
	box: { x0: number; x1: number; z0: number; z1: number };
	/** Mainline tracks (Hauptbahnhof) and the Schlossbergbahn funicular. */
	rail: number[][];
	funicular: number[];
	places: { name: string; kind: 'landmark' | 'place' | 'transit' | 'hill'; x: number; z: number }[];
	terrain: TerrainJSON;
	/** The unexplored city around the island: static, fades into the fog. */
	context: {
		buildings: { id: string; poly: number[]; h: number; roofH: number; historic?: 1 }[];
		roads: { w: number; pts: number[] }[];
		trams: number[][];
		green: { kind: string; poly: number[] }[];
		water: { w?: number; pts?: number[]; poly?: number[] }[];
		trees: number[];
	};
}

/** Heights in metres relative to the Bertoldsbrunnen on a regular grid (row-major, z rows). */
export interface TerrainJSON {
	attribution: string;
	ref: number;
	x0: number;
	z0: number;
	step: number;
	nx: number;
	nz: number;
	h: number[];
}

export type Vec2 = [number, number];

export const STYLE = {
	historic: 0,
	modern: 1,
	plattenbau: 2,
	glass: 3,
	baroque: 4,
	green: 5
} as const;
export type StyleIndex = (typeof STYLE)[keyof typeof STYLE];

export const LOT = { none: 0, green: 1, plaza: 2, parking: 3 } as const;
export const SURFACE = { asphalt: 0, paving: 1, green: 2, removed: 3 } as const;

export interface Building {
	index: number;
	id: string;
	name?: string;
	type: string;
	ring: Vec2[];
	holes: Vec2[][];
	centroid: Vec2;
	area: number;
	h: number;
	roofH: number;
	historic: boolean;
	protected: boolean;
	landmark?: LandmarkId;
	/** Set for buildings that only exist when a signature feature is active. */
	feature?: string;
	featureStyle?: StyleIndex;
	featureH?: number;
	/** Minimum distance (m) from footprint to a main-road centreline, and that road's index. */
	mainRoadDist: number;
	mainRoad: number;
	kjsDist: number;
	/** OSM part mostly (≥50%) inside a larger OSM footprint (e.g. a building:part); follows that building's fate. */
	nestedIn?: number;
	/** Feature buildings (tribunes, palace wings, podium) that cover ≥20% of this footprint. */
	underFeatures?: number[];
}

export interface Road {
	index: number;
	id: string;
	kind: string;
	name?: string;
	width: number;
	pts: Vec2[];
	length: number;
	area: boolean;
	car: boolean;
	main: boolean;
	pedestrian: boolean;
	/** Most of the road carries tram track on its centreline. */
	tram: boolean;
}

export interface Prop {
	/** Stable id: the same prop in two states animates instead of popping. */
	id: string;
	x: number;
	z: number;
	rot: number;
	s: number;
	c: number;
}

export interface CityState {
	systemId: string;
	seed: number;
	buildings: {
		present: Uint8Array;
		wallH: Float32Array;
		roofH: Float32Array;
		style: Uint8Array;
		wall: Float32Array;
		roof: Float32Array;
		lot: Uint8Array;
	};
	roads: { width: Float32Array; surface: Uint8Array; car: Uint8Array };
	green: Uint8Array;
	tramKept: boolean;
	trees: Prop[];
	parked: Prop[];
	lamps: Prop[];
	cameras: Prop[];
	fences: Prop[];
	banners: Prop[];
	landmarks: Record<LandmarkId, Fate>;
	agents: { cars: number; pedestrians: number; trams: number };
	accent: string;
	features: string[];
}
