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
	[STYLE.plattenbau]: ['#e2ddd1', '#d7d2c4', '#dcd6ca', '#e6e0d3'],
	[STYLE.glass]: ['#a9c6d4', '#9cbccc', '#b8d1dc', '#8fb2c4', '#c2d7df'],
	[STYLE.baroque]: ['#f5ead6', '#f2e2c6', '#f6efe1', '#efdcc0'],
	[STYLE.green]: ['#f3f1ea', '#ebe8df', '#e9e2d3']
};
const ROOFS: Record<StyleIndex, string[]> = {
	[STYLE.historic]: ['#d98a68', '#e09a77', '#cf7f5f', '#e4a586', '#d6907a', '#dd9472'],
	[STYLE.modern]: ['#ebe8e2', '#e1ddd6', '#efe3dc'],
	[STYLE.plattenbau]: ['#d3cec4', '#dad5cb'],
	[STYLE.glass]: ['#cdd7dc', '#c3cfd5'],
	[STYLE.baroque]: ['#8d9aa8', '#97a3b0', '#a2adb8'],
	[STYLE.green]: ['#a9c48a', '#b4cc93', '#9fbd80']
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
