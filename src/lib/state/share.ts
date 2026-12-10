import { SystemSchema, type SystemRules } from '#lib/engine/schema.ts';
import type { DataLens } from '#lib/scene/facade.ts';
import type { SeasonId, WeatherId } from '#lib/scene/weather.ts';

// Kept as plain string lists (not imported from the scene modules) so URL parsing never pulls three.js
// into the initial bundle. `satisfies` keeps them in sync with the scene's union types.
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const satisfies readonly SeasonId[];
export const WEATHERS = ['clear', 'rain', 'snow'] as const satisfies readonly WeatherId[];
export const LENSES = ['normal', 'diff', 'height', 'parks'] as const satisfies readonly DataLens[];

/** Hard cap so a hostile link can't make us parse megabytes of JSON. */
const MAX_ENCODED = 8000;

function toBase64Url(bytes: Uint8Array) {
	let bin = '';
	for (const b of bytes) bin += String.fromCharCode(b);
	return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string) {
	const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
	const bin = atob(b64);
	return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Rule set → compact URL-safe string (UTF-8 safe, so "Münster" survives). */
export function encodeRules(rules: SystemRules): string {
	return toBase64Url(new TextEncoder().encode(JSON.stringify(rules)));
}

/** URL string → validated rule set, or null. Everything goes through the same Zod schema as AI proposals. */
export function decodeRules(encoded: string): SystemRules | null {
	if (!encoded || encoded.length > MAX_ENCODED) return null;
	try {
		const json: unknown = JSON.parse(new TextDecoder().decode(fromBase64Url(encoded)));
		const parsed = SystemSchema.safeParse(json);
		return parsed.success ? parsed.data : null;
	} catch {
		return null;
	}
}

export function pick<T extends string>(list: readonly T[], v: string | null): T | null {
	return v !== null && (list as readonly string[]).includes(v) ? (v as T) : null;
}
