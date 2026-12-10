import type { CityJSON } from '#lib/engine/types.ts';
import type { PageLoad } from './$types';

export const ssr = false;
export const prerender = true;

export const load: PageLoad = async ({ fetch }) => {
	const res = await fetch('/city.json');
	const city = (await res.json()) as CityJSON;
	return { city };
};
