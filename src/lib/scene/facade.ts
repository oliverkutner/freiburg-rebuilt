import * as THREE from 'three';
import { weatherUniforms } from './weather';

export type DataLens = 'normal' | 'diff' | 'height' | 'parks';

export const sharedUniforms = {
	uNight: { value: 0 },
	uTime: { value: 0 },
	/** 0 = normal model, 1 = change vs today, 2 = true per-building height (m), 3 = walk to nearest park (min) */
	uLens: { value: 0 }
};

// Per style: bay width (m), floor height (m), window width (share of bay), window height (share of floor).
// Order matches STYLE in engine/types.ts.
const STYLE_PARAMS = /* glsl */ `
vec4 styleParams(float s) {
	if (s < 0.5) return vec4(3.4, 3.3, 0.40, 0.50);   // historic
	if (s < 1.5) return vec4(3.0, 3.3, 0.58, 0.52);   // modern
	if (s < 2.5) return vec4(3.0, 2.9, 0.46, 0.44);   // plattenbau
	if (s < 3.5) return vec4(1.6, 3.7, 0.90, 0.78);   // glass
	if (s < 4.5) return vec4(3.8, 4.1, 0.34, 0.56);   // baroque
	return vec4(3.3, 3.3, 0.72, 0.58);                // green
}
`;

const PATTERN = /* glsl */ `
float hash12(vec2 p) {
	vec3 p3 = fract(vec3(p.xyx) * 0.1031);
	p3 += dot(p3, p3.yzx + 33.33);
	return fract((p3.x + p3.y) * p3.z);
}
// Returns (windowMask, litMask, accentMask, detailFade)
vec4 facade(float s, float u, float y, float seed) {
	vec4 p = styleParams(s);
	vec2 cell = vec2(u / p.x, y / p.y);
	vec2 f = fract(cell);
	vec2 w = max(fwidth(cell), vec2(1e-4));
	float fade = 1.0 - smoothstep(0.18, 0.45, max(w.x, w.y));
	vec2 half_ = vec2(p.z, p.w) * 0.5;
	vec2 d = abs(f - vec2(0.5, 0.55)) - half_;
	float win = 1.0 - smoothstep(-w.x, w.x, d.x);
	win *= 1.0 - smoothstep(-w.y, w.y, d.y);
	// Ground floor: shop fronts for historic/modern, rusticated plinth for baroque, concrete socle for plattenbau.
	float ground = step(y, p.y);
	if (s < 1.5) win = mix(win, (1.0 - smoothstep(-w.x, w.x, abs(f.x - 0.5) - 0.42)) * step(0.08, f.y) * step(f.y, 0.85), ground);
	if (s > 1.5 && s < 2.5) win *= 1.0 - ground * 0.75;
	if (s > 3.5 && s < 4.5) win *= 1.0 - ground * 0.55;
	float lit = step(0.52, hash12(floor(cell) + seed * 17.0));
	float accent = 0.0;
	// Plattenbau (WBS 70): crisp precast concrete panel joints + recessed loggia balcony parapet strips.
	if (s > 1.5 && s < 2.5) {
		float seamX = 1.0 - smoothstep(0.0, w.x * 1.6 + 0.025, min(f.x, 1.0 - f.x));
		float seamY = 1.0 - smoothstep(0.0, w.y * 1.6 + 0.025, min(f.y, 1.0 - f.y));
		float loggia = step(0.5, mod(floor(cell.x), 3.0)) * step(p.y, y) * step(f.y, 0.34);
		accent = max(max(seamX, seamY) * 0.85, loggia * 0.75);
	}
	// Glass skyscrapers: metallic horizontal spandrel bands + crisp vertical curtain-wall mullions.
	if (s > 2.5 && s < 3.5) {
		float spandrel = 1.0 - smoothstep(0.0, w.y * 1.6 + 0.035, abs(f.y - 0.08));
		float mullion = (1.0 - smoothstep(0.0, w.x * 1.4 + 0.02, min(f.x, 1.0 - f.x))) * 0.55;
		accent = max(spandrel, mullion);
	}
	// Baroque: classical horizontal stone cornice string-courses & rusticated ground plinth.
	if (s > 3.5 && s < 4.5) {
		float cornice = 1.0 - smoothstep(0.0, w.y * 1.8 + 0.03, abs(f.y - 0.05));
		accent = max(cornice * 0.7, ground * 0.45);
	}
	// Singapore green towers: lush continuous biophilic balcony planter bands & white sun-louvre fins.
	if (s > 4.5) {
		float planter = step(f.y, 0.22) * step(p.y, y);
		accent = planter;
	}
	return vec4(win * fade, lit, accent * fade, fade);
}
`;

/** MeshStandardMaterial with a procedural window pattern driven by vertex attributes. */
export function createFacadeMaterial() {
	const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.0 });
	mat.onBeforeCompile = (shader) => {
		shader.uniforms.uNight = sharedUniforms.uNight;
		shader.uniforms.uLens = sharedUniforms.uLens;
		shader.uniforms.uSnow = weatherUniforms.uSnow;
		shader.uniforms.uRain = weatherUniforms.uRain;
		shader.vertexShader = shader.vertexShader
			.replace(
				'#include <common>',
				`#include <common>
				attribute vec2 aFacade;
				attribute vec3 aStyle;
				attribute vec3 aMetric;
				attribute float aSeed;
				varying vec2 vFacade;
				varying vec3 vStyle;
				varying vec3 vMetric;
				varying float vY;
				varying float vSeed;`
			)
			.replace(
				'#include <begin_vertex>',
				`#include <begin_vertex>
				vFacade = aFacade; vStyle = aStyle; vMetric = aMetric; vY = position.y; vSeed = aSeed;`
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				'#include <common>',
				`#include <common>
				uniform float uNight;
				uniform float uLens;
				uniform float uSnow;
				uniform float uRain;
				varying vec2 vFacade;
				varying vec3 vStyle;
				varying vec3 vMetric;
				varying float vY;
				varying float vSeed;
				${STYLE_PARAMS}
				${PATTERN}`
			)
			.replace(
				'#include <color_fragment>',
				`#include <color_fragment>
				float facadeLit = 0.0;
				float isGlass = 0.0;
				vec3 litColor = vec3(1.0, 0.74, 0.42);
				// Below the building's anchor height is plinth (only shows on the downhill side).
				if (vFacade.y > 0.5 && vY < 0.0) diffuseColor.rgb *= 0.82;
				if (vFacade.y > 0.5 && vY >= 0.0) {
					vec4 a = facade(vStyle.x, vFacade.x, vY, vSeed);
					vec4 b = facade(vStyle.y, vFacade.x, vY, vSeed);
					vec4 m = mix(a, b, vStyle.z);
					float glassStyle = mix(step(2.5, vStyle.x) * step(vStyle.x, 3.5), step(2.5, vStyle.y) * step(vStyle.y, 3.5), vStyle.z);
					float greenStyle = step(4.5, mix(vStyle.x, vStyle.y, vStyle.z));
					float skyLift = smoothstep(10.0, 180.0, vY) * 0.18 * glassStyle;
					vec3 glassCol = mix(vec3(0.20, 0.24, 0.28), diffuseColor.rgb * 0.52 + vec3(0.08, 0.12, 0.16) * (0.5 + skyLift), glassStyle);
					vec3 accentCol = mix(diffuseColor.rgb * 0.74, vec3(0.26, 0.52, 0.22), greenStyle);
					diffuseColor.rgb = mix(diffuseColor.rgb, accentCol, m.z * 0.85);
					diffuseColor.rgb = mix(diffuseColor.rgb, glassCol, m.x);
					// Subtle vertical sky reflection gradient on tall glass towers so skyscrapers feel sleek & dimensional.
					diffuseColor.rgb += vec3(0.06, 0.09, 0.12) * skyLift * (1.0 - uNight * 0.8);
					// Far away: darken slightly to the average of wall + windows instead of shimmering.
					diffuseColor.rgb *= mix(0.9, 1.0, m.w);
					float shopFloor = 1.0 - smoothstep(2.6, 3.8, vY);
					float tintH = hash12(floor(vec2(vFacade.x * 0.3, vY * 0.3)) + vSeed * 13.0);
					vec3 warmLit = mix(vec3(1.0, 0.68, 0.32), vec3(1.0, 0.85, 0.58), tintH);
					vec3 winTint = mix(warmLit, vec3(0.74, 0.88, 1.0), glassStyle * step(0.58, tintH) * 0.78);
					// Near/mid LOD: individual windows + lively warm shopfronts.
					float nearLit = m.x * max(m.y, shopFloor * 0.75 * step(0.24, tintH)) * (1.0 + shopFloor * 0.32);
					// Far/overview LOD: sparse macro-scale lit window bands & office strips on DARK walls (never flat beige wash!).
					vec2 macroScale = mix(vec2(8.5, 5.2), vec2(12.0, 7.2), glassStyle);
					vec2 cCell = vec2(vFacade.x, vY) / macroScale;
					vec2 cId = floor(cCell);
					vec2 cF = fract(cCell);
					vec2 cW = max(fwidth(cCell), vec2(0.02));
					float cBandY = (1.0 - smoothstep(-cW.y, cW.y, abs(cF.y - 0.52) - mix(0.22, 0.28, glassStyle)));
					float cBandX = (1.0 - smoothstep(-cW.x, cW.x, abs(cF.x - 0.5) - mix(0.30, 0.38, glassStyle)));
					float cHash = hash12(cId + vSeed * 23.0);
					float cOn = step(mix(0.68, 0.58, glassStyle), cHash) * (0.55 + 0.45 * hash12(cId * 1.7 + vSeed * 7.0));
					float cFade = 1.0 - smoothstep(0.42, 0.95, max(cW.x, cW.y));
					float farShop = shopFloor * step(0.48, hash12(vec2(floor(vFacade.x / 7.0), vSeed * 11.0))) * 0.55;
					float farLit = max(cBandX * cBandY * cOn * cFade * mix(0.82, 0.95, glassStyle), farShop);
					vec3 farTint = mix(vec3(1.0, 0.74, 0.38), vec3(0.78, 0.89, 1.0), glassStyle * step(0.55, cHash) * 0.72);
					litColor = mix(farTint, winTint, m.w);
					facadeLit = mix(farLit, nearLit, m.w);
					isGlass = m.x;
				}
				// Weather roof effects: winter snow blanket (scaled smoothly by uSnow) and damp darkened rain roofs.
				if (uRain > 0.5 && vFacade.y < 0.5) {
					diffuseColor.rgb *= 0.80;
				}
				if (uSnow > 0.05 && vFacade.y < 0.5) {
					diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.88, 0.94), uSnow * 0.78);
				}
				// Accurate engine-driven 3D Data Lenses (aMetric = vec3(diffCat, totalBuildingH, walkToParkMin)):
				// 1 = Change vs. Today (exact building fate/delta), 2 = True Per-Building Total Height (m), 3 = Walk to Nearest Park (min).
				if (uLens > 0.5 && uLens < 1.5) {
					float cat = vMetric.x;
					vec3 dCol = cat < 0.5
						? vec3(0.11, 0.34, 0.58)   // Protected landmark / memorial
						: cat < 1.5
							? vec3(0.68, 0.66, 0.61) // Kept unchanged
							: cat < 2.5
								? vec3(0.42, 0.31, 0.60) // Restyled / lowered
								: cat < 3.5
									? vec3(0.85, 0.54, 0.10) // Densified (+1.5..20 m)
									: vec3(0.78, 0.16, 0.18); // High-rise replacement (+20 m+)
					diffuseColor.rgb = mix(diffuseColor.rgb * 0.16, dCol, 0.90);
					facadeLit *= 0.22;
				} else if (uLens >= 1.5 && uLens < 2.5) {
					// Uniform per-building total height (vMetric.y = wallH + roofH) + subtle 10 m elevation contour ticks!
					float h = vMetric.y;
					vec3 c1 = vec3(0.14, 0.38, 0.52); // <= 12 m (1-3 floors)
					vec3 c2 = vec3(0.24, 0.58, 0.52); // 13-24 m (4-6 floors)
					vec3 c3 = vec3(0.86, 0.65, 0.16); // 25-55 m (mid/high-rise)
					vec3 c4 = vec3(0.88, 0.34, 0.15); // 56-120 m (tower)
					vec3 c5 = vec3(0.66, 0.10, 0.22); // 120 m+ (supertall)
					vec3 hCol = h < 12.0
						? c1
						: h < 24.0
							? mix(c1, c2, (h - 12.0) / 12.0)
							: h < 55.0
								? mix(c2, c3, (h - 24.0) / 31.0)
								: h < 120.0
									? mix(c3, c4, (h - 55.0) / 65.0)
									: mix(c4, c5, clamp((h - 120.0) / 120.0, 0.0, 1.0));
					// Subtle 10 m elevation contour ticks on walls so users can count heights in 3D!
					float tick = vFacade.y > 0.5 && vY > 1.0 ? (1.0 - smoothstep(0.0, 0.35, abs(fract(vY / 10.0) - 0.02) * 10.0)) : 0.0;
					hCol = mix(hCol, vec3(0.95, 0.94, 0.90), tick * 0.35);
					diffuseColor.rgb = mix(diffuseColor.rgb * 0.15, hCol, 0.90);
					facadeLit *= 0.22;
				} else if (uLens >= 2.5) {
					// Deterministic walking time (min at 80 m/min * 1.3 detour) to nearest public park >= 1,000 m² or green lot!
					float wm = vMetric.z;
					vec3 p1 = vec3(0.14, 0.58, 0.36); // <= 1.2 min (at park edge)
					vec3 p2 = vec3(0.56, 0.72, 0.24); // ~2.2 min (easy walk)
					vec3 p3 = vec3(0.88, 0.56, 0.14); // ~3.4 min (moderate)
					vec3 p4 = vec3(0.78, 0.18, 0.18); // 4.5+ min (park deficit)
					vec3 pCol = wm < 1.2
						? p1
						: wm < 2.2
							? mix(p1, p2, (wm - 1.2) / 1.0)
							: wm < 3.4
								? mix(p2, p3, (wm - 2.2) / 1.2)
								: mix(p3, p4, clamp((wm - 3.4) / 1.4, 0.0, 1.0));
					diffuseColor.rgb = mix(diffuseColor.rgb * 0.16, pCol, 0.90);
					facadeLit *= 0.22;
				}`
			)
			.replace(
				'#include <roughnessmap_fragment>',
				`#include <roughnessmap_fragment>
				roughnessFactor = mix(roughnessFactor, 0.25, isGlass);
				if (uRain > 0.5 && vFacade.y < 0.5) roughnessFactor = min(roughnessFactor, 0.34);`
			)
			.replace(
				'#include <emissivemap_fragment>',
				`#include <emissivemap_fragment>
				totalEmissiveRadiance += litColor * facadeLit * uNight * 1.38;`
			);
	};
	mat.customProgramCacheKey = () => 'facade-v6';
	return mat;
}
