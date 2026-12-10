import * as THREE from 'three';
import { BlendFunction, BloomEffect, Effect, EffectAttribute, EffectComposer, EffectPass, Pass, SMAAEffect, SMAAPreset, ToneMappingEffect, ToneMappingMode } from 'postprocessing';
import { N8AOPostPass } from 'n8ao';
import { EXPLORED_GLSL, exploredUniforms } from './explored';

export const LAYER_CURRENT = 1;
export const LAYER_TODAY = 2;

/**
 * Renders the scene once (normal) or twice with scissors (compare): the left part shows layer 2
 * ("today") and the right part layer 1 (the selected system). Layer 0 is shared.
 */
class SplitRenderPass extends Pass {
	split: number | null = null;
	constructor(private sceneRef: THREE.Scene, private cam: THREE.Camera, private sun: THREE.DirectionalLight) {
		super('SplitRenderPass');
		this.needsSwap = false;
	}
	override render(renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget) {
		const target = this.renderToScreen ? null : inputBuffer;
		renderer.setRenderTarget(target);
		const cur = (1 << 0) | (1 << LAYER_CURRENT), today = (1 << 0) | (1 << LAYER_TODAY);
		if (this.split == null) {
			this.cam.layers.mask = cur;
			this.sun.shadow.camera.layers.mask = cur;
			renderer.clear();
			renderer.render(this.sceneRef, this.cam);
			return;
		}
		const w = target ? target.width : renderer.domElement.width / renderer.getPixelRatio();
		const h = target ? target.height : renderer.domElement.height / renderer.getPixelRatio();
		const sx = Math.round(w * this.split);
		const sides: [number, number, number][] = [[0, sx, today], [sx, w - sx, cur]];
		for (const [x, width, mask] of sides) {
			if (width <= 0) continue;
			this.cam.layers.mask = mask;
			this.sun.shadow.camera.layers.mask = mask;
			this.sun.shadow.needsUpdate = true;
			if (target) {
				target.scissor.set(x, 0, width, h);
				target.scissorTest = true;
				target.viewport.set(0, 0, w, h);
			} else {
				renderer.setScissor(x, 0, width, h);
				renderer.setScissorTest(true);
			}
			renderer.setRenderTarget(target);
			renderer.clear();
			renderer.render(this.sceneRef, this.cam);
		}
		if (target) target.scissorTest = false;
		renderer.setScissorTest(false);
		this.cam.layers.mask = cur;
	}
}

/**
 * Ink outlines from depth. Orthographic depth is linear in screen space, so any plane has a zero
 * second derivative: the Laplacian fires only on creases and silhouettes, never on sloped ground.
 */
class OutlineEffect extends Effect {
	constructor(private cam: THREE.OrthographicCamera) {
		super(
			'OutlineEffect',
			`uniform vec3 uColor;
			uniform float uStrength;
			uniform float uRange;
			uniform float uFull;
			float lap(vec2 uv, vec2 o, float d) {
				return abs(readDepth(uv + o) + readDepth(uv - o) - 2.0 * d) * uRange;
			}
			void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
				float e = max(lap(uv, vec2(texelSize.x, 0.0), depth), lap(uv, vec2(0.0, texelSize.y), depth));
				if (uFull > 0.5) {
					e = max(e, max(lap(uv, texelSize, depth), lap(uv, vec2(texelSize.x, -texelSize.y), depth)) * 0.7);
				}
				float a = smoothstep(0.6, 1.8, e) * uStrength;
				outputColor = vec4(mix(inputColor.rgb, uColor, a), inputColor.a);
			}`,
			{
				attributes: EffectAttribute.DEPTH,
				blendFunction: BlendFunction.NORMAL,
				uniforms: new Map<string, THREE.Uniform>([
					['uColor', new THREE.Uniform(new THREE.Color('#4f4038'))],
					['uStrength', new THREE.Uniform(0.55)],
					['uRange', new THREE.Uniform(1)],
					['uFull', new THREE.Uniform(0)]
				])
			}
		);
	}
	override update() {
		this.uniforms.get('uRange')!.value = this.cam.far - this.cam.near;
	}
	set color(c: THREE.ColorRepresentation) {
		(this.uniforms.get('uColor')!.value as THREE.Color).set(c);
	}
	set strength(v: number) {
		this.uniforms.get('uStrength')!.value = v;
	}
	set fullQuality(v: boolean) {
		this.uniforms.get('uFull')!.value = v ? 1 : 0;
	}
}

/**
 * Fog of war: outside the explored island the city blurs, loses colour and fades into paper, with
 * a thin inked coastline at the edge, like the unsurveyed margin of an old map.
 */
class FogOfWarEffect extends Effect {
	private inv = new THREE.Matrix4();
	constructor(private cam: THREE.OrthographicCamera) {
		super(
			'FogOfWarEffect',
			`${EXPLORED_GLSL}
			uniform mat4 uInvViewProj;
			uniform vec3 uPaper;
			uniform vec3 uInk;
			uniform float uMpp;
			uniform vec3 uCamDir;
			uniform int uBlurTaps;
			vec3 worldAt(vec2 uv, float depth) {
				vec4 p = uInvViewProj * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
				p.xyz /= p.w;
				if (depth >= 0.9999) {
					// Sky: continue the view ray down to the ground plane.
					vec4 o = uInvViewProj * vec4(uv * 2.0 - 1.0, -1.0, 1.0);
					o.xyz /= o.w;
					return o.xyz + uCamDir * ((0.0 - o.y) / uCamDir.y);
				}
				return p.xyz;
			}
			void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
				vec3 w = worldAt(uv, depth);
				float d = exploredD(w.xz);
				if (d < -60.0) { outputColor = inputColor; return; }
				// One long, soft ramp: sharp at the island edge, gradually softer, greyer and
				// paler over ~1 km, so there is no visible boundary, just a fading map.
				float blur = smoothstep(-60.0, 450.0, d);
				blur *= blur * (3.0 - 2.0 * blur) * 0.5 + blur * 0.5;
				vec3 col = inputColor.rgb;
				if (blur > 0.01) {
					vec3 acc = col;
					float r = blur * 6.0;
					float taps = float(uBlurTaps);
					for (int i = 0; i < 12; i++) {
						if (i >= uBlurTaps) break;
						float a = float(i) * 2.39996;
						float rr = r * sqrt((float(i) + 0.5) / taps);
						acc += texture2D(inputBuffer, uv + vec2(cos(a), sin(a)) * rr * texelSize).rgb;
					}
					col = acc / (taps + 1.0);
					float grey = dot(col, vec3(0.299, 0.587, 0.114));
					col = mix(col, mix(vec3(grey), uPaper, 0.35), blur * 0.6);
				}
				col = mix(col, uPaper, smoothstep(0.0, 800.0, d));
				outputColor = vec4(col, inputColor.a);
			}`,
			{
				attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
				blendFunction: BlendFunction.NORMAL,
				uniforms: new Map<string, THREE.Uniform>([
					['uExplored', exploredUniforms.uExplored as THREE.Uniform],
					['uExploredGrid', exploredUniforms.uExploredGrid as THREE.Uniform],
					['uInvViewProj', new THREE.Uniform(new THREE.Matrix4())],
					['uPaper', new THREE.Uniform(new THREE.Color('#efe9dc'))],
					['uInk', new THREE.Uniform(new THREE.Color('#8a6f5a'))],
					['uMpp', new THREE.Uniform(1)],
					['uCamDir', new THREE.Uniform(new THREE.Vector3())],
					['uBlurTaps', new THREE.Uniform(6)]
				])
			}
		);
	}
	override update(_r: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget) {
		const c = this.cam;
		this.inv.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse).invert();
		(this.uniforms.get('uInvViewProj')!.value as THREE.Matrix4).copy(this.inv);
		this.uniforms.get('uMpp')!.value = (c.top - c.bottom) / c.zoom / Math.max(1, input.height);
		c.getWorldDirection(this.uniforms.get('uCamDir')!.value as THREE.Vector3);
	}
	set paper(color: THREE.ColorRepresentation) {
		// Paper is compared with scene colours before tone mapping: linear.
		(this.uniforms.get('uPaper')!.value as THREE.Color).set(color);
	}
	set blurTaps(n: number) {
		this.uniforms.get('uBlurTaps')!.value = n;
	}
}

export class Pipeline {
	readonly composer: EffectComposer;
	private split: SplitRenderPass;
	private ao: N8AOPostPass | null = null;
	private bloom: BloomEffect;
	private outlinePass: EffectPass;
	private smaaPass: EffectPass | null = null;
	private bloomPass: EffectPass;
	private bloomLevel = 0;
	private aoColor = new THREE.Color('#5a4636');
	readonly outline: OutlineEffect;
	private fog: FogOfWarEffect;
	private hq = false;
	private sizeW = 1;
	private sizeH = 1;

	constructor(renderer: THREE.WebGLRenderer, private sceneRef: THREE.Scene, private cam: THREE.OrthographicCamera, sun: THREE.DirectionalLight) {
		// No MSAA: resolving a multisampled depth buffer for the outline cost ~16 ms/frame; SMAA covers edges in HQ.
		this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
		this.split = new SplitRenderPass(sceneRef, cam, sun);
		this.bloom = new BloomEffect({ intensity: 0.3, luminanceThreshold: 0.92, luminanceSmoothing: 0.22, mipmapBlur: true, radius: 0.58 });
		this.outline = new OutlineEffect(cam);
		this.bloomPass = new EffectPass(cam, this.bloom);
		this.fog = new FogOfWarEffect(cam);
		// Fast 4-tap outlines always run; N8AO + 8-tap outlines + 3-pass SMAA are lazily created on first HQ toggle.
		// The fog must stay the final pass: an SMAA pass after it drops its output.
		this.outlinePass = new EffectPass(cam, this.outline);
		this.composer.addPass(this.split);
		this.composer.addPass(this.bloomPass);
		this.composer.addPass(this.outlinePass);
		this.composer.addPass(new EffectPass(cam, this.fog, new ToneMappingEffect({ mode: ToneMappingMode.NEUTRAL })));
		this.setQuality(false);
	}

	private ensureHqPasses() {
		if (this.ao && this.smaaPass) return;
		this.ao = new N8AOPostPass(this.sceneRef, this.cam, this.sizeW, this.sizeH);
		Object.assign(this.ao.configuration, { aoRadius: 7, distanceFalloff: 1.5, intensity: 2.6, aoSamples: 8, denoiseSamples: 4, halfRes: true, color: this.aoColor.clone() });
		this.smaaPass = new EffectPass(this.cam, new SMAAEffect({ preset: SMAAPreset.MEDIUM }));
		// Keep exact pass order: split → ao → bloom → outline → smaa → [fog + toneMapping].
		this.composer.addPass(this.ao, 1);
		this.composer.addPass(this.smaaPass, this.composer.passes.length - 1);
		this.composer.setSize(this.sizeW, this.sizeH);
		this.boundDepth = null;
	}

	setQuality(hq: boolean) {
		this.hq = hq;
		if (hq) this.ensureHqPasses();
		if (this.ao) this.ao.enabled = hq;
		if (this.smaaPass) this.smaaPass.enabled = hq;
		this.outline.fullQuality = hq;
		this.fog.blurTaps = hq ? 12 : 6;
		this.syncBloom();
	}

	setBloom(intensity: number, threshold = 0.92) {
		this.bloom.intensity = intensity;
		this.bloom.luminanceMaterial.threshold = threshold;
		this.bloomLevel = intensity;
		this.syncBloom();
	}

	setOutline(color: THREE.ColorRepresentation, strength: number) {
		this.outline.color = color;
		this.outline.strength = strength;
	}

	setAoColor(color: THREE.ColorRepresentation) {
		this.aoColor.set(color);
		if (this.ao) Object.assign(this.ao.configuration, { color: this.aoColor.clone() });
	}

	/** Bloom runs in HQ or whenever lighting preset calls for visible glow (Golden hour & Night). */
	private syncBloom() {
		this.bloomPass.enabled = this.hq || this.bloomLevel >= 0.3;
	}

	setPaper(color: THREE.ColorRepresentation) {
		this.fog.paper = color;
	}

	setSplit(split: number | null) {
		this.split.split = split;
	}

	setSize(w: number, h: number) {
		this.sizeW = Math.max(1, w);
		this.sizeH = Math.max(1, h);
		this.composer.setSize(w, h);
	}

	private boundDepth: THREE.Texture | null = null;

	render(dt: number) {
		// The composer can reallocate its depth texture (resize, MSAA); passes keep the stale one unless rebound.
		const depth = this.composer.inputBuffer.depthTexture;
		if (depth && depth !== this.boundDepth) {
			for (const p of this.composer.passes) p.setDepthTexture(depth);
			this.boundDepth = depth;
		}
		this.composer.render(dt);
	}

	get highQuality() {
		return this.hq;
	}
}
