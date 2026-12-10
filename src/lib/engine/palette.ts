import { STYLE, type StyleIndex } from './types';

// Vertex colours are read as linear by three.js, so convert the sRGB design values once here.
const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const hex = (h: string): [number, number, number] => [
	toLinear(parseInt(h.slice(1, 3), 16) / 255),
	toLinear(parseInt(h.slice(3, 5), 16) / 255),
	toLinear(parseInt(h.slice(5, 7), 16) / 255)
];

const WALLS: Record<StyleIndex, string[]> = {
	[STYLE.historic]: ['#f2d6c9', '#ecc7b5', '#f4e3d0', '#e8cdb8', '#f1dccd', '#efe6d8', '#e7c2b0', '#f5ebe0', '#e4d6c8', '#f0cdbd', '#eadbc4', '#f3e0d6'],
	[STYLE.modern]: ['#f1eee8', '#e6e2da', '#dcd8d0', '#ece5df', '#e9dfd6'],
	// Authentic GDR WBS 70 prefab concrete greys + weathered East German ochre/sage/terracotta ceramic panels.
	[STYLE.plattenbau]: ['#d5d1c7', '#cbc6bc', '#ded4bf', '#cdd3ca', '#d9c8b8', '#c6c3ba'],
	// Varied corporate & supertall skyline materials: smoked bronze, corporate slate-blue, champagne stone, silver glass, deep charcoal.
	[STYLE.glass]: ['#708ca3', '#7f766a', '#b6cbd8', '#cfbfa4', '#55687a', '#8aa5b8', '#968b7c', '#c4d4de'],
	// Schönbrunn warm butter-ochre & Versailles pale sandstone.
	[STYLE.baroque]: ['#f3e3c0', '#ecd6a9', '#f6ebd5', '#e7cd9e', '#f1dfba'],
	// Singapore HDB crisp white, biophilic sage, and warm Oasia terracotta-sand.
	[STYLE.green]: ['#f4f2ec', '#eae7de', '#deeae2', '#e4d5c6', '#f0ede4']
};
const ROOFS: Record<StyleIndex, string[]> = {
	[STYLE.historic]: ['#d98a68', '#e09a77', '#cf7f5f', '#e4a586', '#d6907a', '#dd9472'],
	[STYLE.modern]: ['#ebe8e2', '#e1ddd6', '#efe3dc'],
	[STYLE.plattenbau]: ['#b8b4aa', '#c2beb4', '#aeaaa1'],
	[STYLE.glass]: ['#8b9ba6', '#7e8e9a', '#a3b1bc', '#989086'],
	// French blue-slate Baroque mansard roofs.
	[STYLE.baroque]: ['#5c6b7c', '#667586', '#536172'],
	// Lush emerald biophilic green roofs.
	[STYLE.green]: ['#6ba159', '#5e964e', '#78ae66']
};

export function wallColor(style: StyleIndex, r: number) {
	const l = WALLS[style];
	return hex(l[Math.floor(r * l.length) % l.length]);
}
export function roofColor(style: StyleIndex, r: number, pitched: boolean) {
	const l = pitched && style === STYLE.modern ? ROOFS[STYLE.historic] : ROOFS[style];
	return hex(l[Math.floor(r * l.length) % l.length]);
}
export { hex };
