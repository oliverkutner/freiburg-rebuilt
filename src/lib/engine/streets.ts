import type { CityState, Road } from './types';
import type { Universe } from './universe';

/** Width of a parked car plus a little clearance, measured from the kerb. */
export const PARKING_STRIP = 1.85;
export const CAR_HALF_WIDTH = 0.85;
const TRAM_HALF_WIDTH = 1.35;

/**
 * One cross-section per street, shared by prop placement and moving traffic so they can never
 * claim the same strip of road: parked cars sit in the kerb strip, moving cars in the lane centre
 * beside it, and trams on the centreline with lanes pushed clear of them.
 */
export function streetProfile(r: Road, st: CityState) {
	const w = st.roads.width[r.index];
	const car = Boolean(st.roads.car[r.index]) && r.kind !== 'service' && !r.area;
	const tram = r.tram && st.tramKept;
	// Restrict kerbside parking to linear car roads (never area=yes plazas, pedestrian zones, or footways).
	const linearCarRoad = r.car && !r.area && !r.pedestrian && r.kind !== 'pedestrian' && r.kind !== 'footway' && r.kind !== 'cycleway';
	const parking = car && linearCarRoad && !r.main && !tram && w >= 7;
	const drive = w / 2 - (parking ? PARKING_STRIP : 0.3);
	// On a 7 m street: lane 0.86 puts a moving car's outer edge at 1.71 m; a parked car starts at 1.75 m.
	let lane = parking ? Math.max(drive / 2, CAR_HALF_WIDTH + 0.01) : r.main ? w / 4 : Math.max(1.2, w / 4);
	if (tram) lane = Math.max(lane, TRAM_HALF_WIDTH + CAR_HALF_WIDTH + 0.3);
	if (!parking) lane = Math.min(lane, Math.max(0.6, w / 2 - CAR_HALF_WIDTH - 0.2));
	return { width: w, car, parking, lane, parkOffset: w / 2 - CAR_HALF_WIDTH - 0.05 };
}

/** True when (x, z) lies on any carriageway (car road surface) other than `except`, with `margin` to spare. */
export function onCarriageway(u: Universe, st: CityState, x: number, z: number, margin: number, except = -1) {
	let hit = false;
	u.roadGrid.forEachNear(x, z, 30, (d, owner) => {
		if (hit || owner === except || !st.roads.car[owner]) return;
		if (d < st.roads.width[owner] / 2 + margin) hit = true;
	});
	return hit;
}
