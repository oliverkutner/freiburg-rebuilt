import * as THREE from 'three';
import { sharedUniforms } from './facade';
import { terrainUniforms } from './terrain';

export type NightLightKind = 'cathedral' | 'facade' | 'arcade' | 'window' | 'glass' | 'accent';

const PRESETS: Record<NightLightKind, { color: string; strength: number; wallOnly: number; gradH: number }> = {
	// Dramatic sculpted golden architectural uplighting (Münster, Herz-Jesu-Kirche).
	cathedral: { color: '#ffc870', strength: 0.95, wallOnly: 0.88, gradH: 115 },
	// Warm directional facade floodlighting (Kaufhaus, Martinstor, Schwabentor, KG I, Colombischlössle, Bismarckturm).
	facade: { color: '#ffcd78', strength: 0.78, wallOnly: 0.9, gradH: 42 },
	// Deep warm golden spill inside arcades, open gate vaults, and loggias (Kaufhaus arches, gate passages).
	arcade: { color: '#ffbe5e', strength: 1.05, wallOnly: 0.0, gradH: 14 },
	// Lit interior reading rooms, historic windows, train cabins, and restaurant conservatories.
	window: { color: '#ffd488', strength: 0.92, wallOnly: 0.0, gradH: 30 },
	// Subtle warm-white architectural glow for modern glass halls, canopies & elevators (Hauptbahnhof, VAG stop).
	glass: { color: '#ffe0aa', strength: 0.52, wallOnly: 0.0, gradH: 36 },
	// Soft warm highlight for bridges, towers, and fountains (Wiwilíbrücke, Schlossbergturm, Bertoldsbrunnen).
	accent: { color: '#ffca72', strength: 0.62, wallOnly: 0.55, gradH: 36 }
};

const NL_TERRAIN_GLSL = /* glsl */ `
uniform sampler2D uNlTerrain;
uniform vec4 uNlTerrainGrid;
float nlTerrainH(vec2 p) {
	if (uNlTerrainGrid.z <= 0.0) return 0.0;
	ivec2 size = textureSize(uNlTerrain, 0);
	vec2 g = clamp((p - uNlTerrainGrid.xy) / uNlTerrainGrid.z, vec2(0.0), vec2(size) - 1.001);
	ivec2 i = ivec2(floor(g));
	vec2 f = g - vec2(i);
	float h00 = texelFetch(uNlTerrain, i, 0).r;
	float h11 = texelFetch(uNlTerrain, i + ivec2(1, 1), 0).r;
	if (f.x >= f.y) {
		float h10 = texelFetch(uNlTerrain, i + ivec2(1, 0), 0).r;
		return h00 + (h10 - h00) * f.x + (h11 - h10) * f.y;
	}
	float h01 = texelFetch(uNlTerrain, i + ivec2(0, 1), 0).r;
	return h00 + (h11 - h01) * f.x + (h01 - h00) * f.y;
}
`;

/**
 * Adds zero-cost GPU directional architectural floodlighting / warm interior glow to landmark
 * materials driven by sharedUniforms.uNight, preserving full 3D sculptural light/shadow relief.
 */
export function nightLit<T extends THREE.MeshStandardMaterial>(mat: T, kind: NightLightKind, scale = 1): T {
	const p = PRESETS[kind];
	const col = new THREE.Color(p.color);
	const key = `nightlit-v3-${kind}-${scale.toFixed(2)}`;
	const prev = mat.onBeforeCompile.bind(mat);
	const prevKey = mat.customProgramCacheKey.bind(mat);
	mat.onBeforeCompile = (shader, renderer) => {
		prev(shader, renderer);
		shader.uniforms.uNight = sharedUniforms.uNight;
		shader.uniforms.uNlTerrain = terrainUniforms.uTerrain;
		shader.uniforms.uNlTerrainGrid = terrainUniforms.uTerrainGrid;
		shader.uniforms.uNlColor = { value: col };
		shader.uniforms.uNlStrength = { value: p.strength * scale };
		shader.uniforms.uNlWall = { value: p.wallOnly };
		shader.uniforms.uNlH = { value: p.gradH };
		shader.vertexShader = shader.vertexShader
			.replace(
				'#include <common>',
				`#include <common>
				${NL_TERRAIN_GLSL}
				varying float vNlY;
				varying vec3 vNlN;`
			)
			.replace(
				'#include <begin_vertex>',
				`#include <begin_vertex>
				vec4 nlWp = vec4(transformed, 1.0);
				#ifdef USE_INSTANCING
					nlWp = instanceMatrix * nlWp;
				#endif
				nlWp = modelMatrix * nlWp;
				vNlY = nlWp.y - nlTerrainH(nlWp.xz);
				vNlN = normalize(mat3(modelMatrix) * objectNormal);`
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				'#include <common>',
				`#include <common>
				uniform float uNight;
				uniform vec3 uNlColor;
				uniform float uNlStrength;
				uniform float uNlWall;
				uniform float uNlH;
				varying float vNlY;
				varying vec3 vNlN;`
			)
			.replace(
				'#include <emissivemap_fragment>',
				`#include <emissivemap_fragment>
				if (uNight > 0.01) {
					vec3 nlN = normalize(vNlN);
					// Dual ground-mounted architectural uplights give crisp 3D light/shadow contrast on buttresses, spires & corners.
					vec3 nlKey = normalize(vec3(-0.56, -0.34, 0.75));
					vec3 nlFill = normalize(vec3(0.62, -0.30, -0.72));
					float nlSculpt = 0.22 + 0.78 * max(dot(nlN, nlKey), 0.0) + 0.34 * max(dot(nlN, nlFill), 0.0);
					// Keep pitched & flat roofs dark against illuminated walls & spires.
					float nlWall = mix(1.0, smoothstep(0.74, 0.22, abs(nlN.y)), uNlWall);
					float nlH = clamp(vNlY / max(uNlH, 1.0), 0.0, 1.0);
					// Bright ground floodlight wash tapering smoothly up facades, plus renewed glow on tall spire tips.
					float nlGrad = mix(1.15, 0.68, nlH) * smoothstep(-1.2, 0.9, vNlY);
					float nlDir = mix(0.75 + 0.25 * nlSculpt, nlSculpt, uNlWall);
					float nlAmt = uNlStrength * nlWall * nlDir * mix(1.0, nlGrad, uNlWall) * uNight;
					// Lift dark sandstone/crimson slightly so floodlights warm stone to amber-gold without blowing out highlights.
					float nlLuma = dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15));
					vec3 nlBase = mix(diffuseColor.rgb, vec3(nlLuma + 0.10), 0.32);
					totalEmissiveRadiance += nlBase * uNlColor * nlAmt * 0.92 + uNlColor * (1.0 - uNlWall) * nlAmt * 0.42;
				}`
			);
	};
	mat.customProgramCacheKey = () => `${prevKey()}|${key}`;
	return mat;
}
