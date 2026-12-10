import type { LightingId } from '#lib/scene/lighting.ts';

export interface StoryChapter {
	id: string;
	title: string;
	caption: string;
	systemId: string;
	lighting: LightingId;
	target: [number, number];
	viewHeight: number;
	azimuth: number;
	duration: number;
}

export const STORY_CHAPTERS: StoryChapter[] = [
	{
		id: 'today',
		title: 'Freiburg today',
		caption: 'Real OpenStreetMap baseline: pedestrianised medieval Altstadt, Bächle streams, trams, and the 116 m Münster spire.',
		systemId: 'today',
		lighting: 'day',
		target: [170, -45],
		viewHeight: 390,
		azimuth: 45,
		duration: 7.5
	},
	{
		id: 'eco-social',
		title: 'Eco-social democracy',
		caption: 'A Vauban-inspired car-free core removes surface parking, widens green corridors, and preserves historic streetscapes.',
		systemId: 'social-democracy',
		lighting: 'day',
		target: [60, 15],
		viewHeight: 440,
		azimuth: 38,
		duration: 7.5
	},
	{
		id: 'capitalism',
		title: 'Unregulated capitalism',
		caption: 'Lifting height caps and adding 6-lane arterials replaces Martinstor and historic blocks with speculative high-rises and parking.',
		systemId: 'unregulated-capitalism',
		lighting: 'golden',
		target: [-35, 85],
		viewHeight: 540,
		azimuth: 52,
		duration: 8
	},
	{
		id: 'gdr',
		title: 'State socialism (GDR)',
		caption: 'Prefabricated Plattenbau slabs and a straightened ceremonial parade axis cut cleanly through the medieval street grid.',
		systemId: 'gdr-communism',
		lighting: 'overcast',
		target: [35, 25],
		viewHeight: 560,
		azimuth: 45,
		duration: 8
	},
	{
		id: 'monarchy',
		title: 'Absolute monarchy',
		caption: 'Symmetrical Baroque facades, a palace garden axis, and strict cornice heights frame the cathedral as the civic centerpiece.',
		systemId: 'absolute-monarchy',
		lighting: 'golden',
		target: [145, -45],
		viewHeight: 490,
		azimuth: 32,
		duration: 8
	},
	{
		id: 'dubai',
		title: 'Autocratic megaproject',
		caption: 'At night, 350 m supertall glass towers rise around the floodlit Gothic Münster while wide highways ring the island.',
		systemId: 'dubai-autocracy',
		lighting: 'night',
		target: [120, -25],
		viewHeight: 820,
		azimuth: 48,
		duration: 8.5
	}
];
