// Every random decision is a pure function of (seed, system, entity id, purpose), so results do not
// depend on iteration order and the same seed + system always produces the same city.

export function hashString(s: string, h = 2166136261) {
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
	h ^= h >>> 13;
	h = Math.imul(h, 0x5bd1e995);
	h ^= h >>> 15;
	return h >>> 0;
}

/** Deterministic value in [0, 1) for the given keys. */
export function rand(...keys: (string | number)[]) {
	return hashString(keys.join('|')) / 4294967296;
}

export function mulberry32(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}
