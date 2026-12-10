import * as THREE from 'three';

export const sharedUniforms = {
	uNight: { value: 0 },
	uTime: { value: 0 }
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
	// Ground floor: shop fronts for historic/modern, plinth for baroque, none for plattenbau.
	float ground = step(y, p.y);
	if (s < 1.5) win = mix(win, (1.0 - smoothstep(-w.x, w.x, abs(f.x - 0.5) - 0.42)) * step(0.08, f.y) * step(f.y, 0.85), ground);
	if (s > 3.5 && s < 4.5) win *= 1.0 - ground * 0.6;
	float lit = step(0.52, hash12(floor(cell) + seed * 17.0));
	float accent = 0.0;
	if (s > 1.5 && s < 2.5) accent = 1.0 - smoothstep(0.0, w.x * 1.5 + 0.02, min(f.x, 1.0 - f.x));        // panel seams
	if (s > 2.5 && s < 3.5) accent = 1.0 - smoothstep(0.0, w.y * 1.5 + 0.03, abs(f.y - 0.06));            // spandrels
	if (s > 4.5) accent = step(f.y, 0.14) * step(p.y, y);                                                // planters
	return vec4(win * fade, lit, accent * fade, fade);
}
`;

/** MeshStandardMaterial with a procedural window pattern driven by vertex attributes. */
export function createFacadeMaterial() {
	const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.0 });
	mat.onBeforeCompile = (shader) => {
		shader.uniforms.uNight = sharedUniforms.uNight;
		shader.vertexShader = shader.vertexShader
			.replace(
				'#include <common>',
				`#include <common>
				attribute vec2 aFacade;
				attribute vec3 aStyle;
				attribute float aSeed;
				varying vec2 vFacade;
				varying vec3 vStyle;
				varying float vY;
				varying float vSeed;`
			)
			.replace(
				'#include <begin_vertex>',
				`#include <begin_vertex>
				vFacade = aFacade; vStyle = aStyle; vY = position.y; vSeed = aSeed;`
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				'#include <common>',
				`#include <common>
				uniform float uNight;
				varying vec2 vFacade;
				varying vec3 vStyle;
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
				// Below the building's anchor height is plinth (only shows on the downhill side).
				if (vFacade.y > 0.5 && vY < 0.0) diffuseColor.rgb *= 0.82;
				if (vFacade.y > 0.5 && vY >= 0.0) {
					vec4 a = facade(vStyle.x, vFacade.x, vY, vSeed);
					vec4 b = facade(vStyle.y, vFacade.x, vY, vSeed);
					vec4 m = mix(a, b, vStyle.z);
					float glassStyle = mix(step(2.5, vStyle.x) * step(vStyle.x, 3.5), step(2.5, vStyle.y) * step(vStyle.y, 3.5), vStyle.z);
					vec3 glassCol = mix(vec3(0.20, 0.24, 0.28), diffuseColor.rgb * 0.55, glassStyle);
					vec3 accentCol = mix(diffuseColor.rgb * 0.78, vec3(0.42, 0.6, 0.3), step(4.5, mix(vStyle.x, vStyle.y, vStyle.z)));
					diffuseColor.rgb = mix(diffuseColor.rgb, accentCol, m.z * 0.8);
					diffuseColor.rgb = mix(diffuseColor.rgb, glassCol, m.x);
					// Far away: darken slightly to the average of wall + windows instead of shimmering.
					diffuseColor.rgb *= mix(0.9, 1.0, m.w);
					facadeLit = m.x * m.y + (1.0 - m.w) * 0.35;
					isGlass = m.x;
				}`
			)
			.replace(
				'#include <roughnessmap_fragment>',
				`#include <roughnessmap_fragment>
				roughnessFactor = mix(roughnessFactor, 0.25, isGlass);`
			)
			.replace(
				'#include <emissivemap_fragment>',
				`#include <emissivemap_fragment>
				totalEmissiveRadiance += vec3(1.0, 0.74, 0.42) * facadeLit * uNight * 1.6;`
			);
	};
	mat.customProgramCacheKey = () => 'facade-v1';
	return mat;
}
