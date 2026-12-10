import type { LightingId } from './lighting';
import type { SeasonId, WeatherId } from './weather';

export interface SoundContextState {
	systemId: string;
	carShare: number; // 0..100
	greenShare: number; // 0..100
	tramsOn: boolean;
	lighting: LightingId;
	weather: WeatherId;
	season: SeasonId;
	viewHeight: number; // ~160 street level .. ~1400 overview
}

/**
 * Zero-asset stereo procedural Web Audio city soundscape that adapts live to:
 * - Political system street reality (traffic, Bächle water, trams, helicopter hum)
 * - Weather & season (lush stereo rain + micro-drops, snow acoustic hush, autumn/winter wind)
 * - Lighting / time of day (daytime songbirds, golden-hour Münster bronze bells, warm night crickets)
 * - Camera altitude (warm intimate street detail close up, airy wind & distant city wash high up)
 */
export class CitySoundscape {
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private tap: MediaStreamAudioDestinationNode | null = null;
	private snowHush: BiquadFilterNode | null = null;
	private trafficGain: GainNode | null = null;
	private trafficFilt: BiquadFilterNode | null = null;
	private waterGain: GainNode | null = null;
	private windGain: GainNode | null = null;
	private windFilt: BiquadFilterNode | null = null;
	private rainGain: GainNode | null = null;
	private heliGain: GainNode | null = null;
	private eventTimer: ReturnType<typeof setTimeout> | null = null;
	private enabled = false;
	private volume = 0.65;
	private state: SoundContextState = {
		systemId: 'today',
		carShare: 26,
		greenShare: 23.5,
		tramsOn: true,
		lighting: 'day',
		weather: 'clear',
		season: 'summer',
		viewHeight: 620
	};

	private createStereoPinkBuffer(ctx: AudioContext, seconds: number): AudioBuffer {
		const len = Math.floor(ctx.sampleRate * seconds);
		const buf = ctx.createBuffer(2, len, ctx.sampleRate);
		for (let ch = 0; ch < 2; ch++) {
			const data = buf.getChannelData(ch);
			// Paul Kellet refined pink-noise filter for warm, natural non-hissy spectrum.
			let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
			for (let i = 0; i < len; i++) {
				const w = Math.random() * 2 - 1;
				b0 = 0.99886 * b0 + w * 0.0555179;
				b1 = 0.99332 * b1 + w * 0.0750759;
				b2 = 0.96900 * b2 + w * 0.1538520;
				b3 = 0.86650 * b3 + w * 0.3104856;
				b4 = 0.55000 * b4 + w * 0.5329522;
				b5 = -0.7616 * b5 - w * 0.0168980;
				data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.042;
				b6 = w * 0.115926;
			}
			// Crossfade loop ends (0.25 s) so the 8-second stereo buffer has zero audible seam.
			const fade = Math.min(Math.floor(ctx.sampleRate * 0.25), Math.floor(len / 8));
			for (let i = 0; i < fade; i++) {
				const t = i / fade;
				data[i] = data[i] * t + data[len - fade + i] * (1 - t);
			}
		}
		return buf;
	}

	private init() {
		if (this.ctx || typeof window === 'undefined') return;
		const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
		if (!AC) return;
		const ctx = new AC();
		const master = ctx.createGain();
		master.gain.value = 0;

		// Master snow-absorption low-pass filter (open in clear weather, gently hushed in snow/winter).
		const snowHush = ctx.createBiquadFilter();
		snowHush.type = 'lowpass';
		snowHush.frequency.value = 14000;
		snowHush.Q.value = 0.5;
		snowHush.connect(master).connect(ctx.destination);

		// Two uncorrelated 8-second stereo pink buffers so overlapping stems never phase-cancel.
		const pinkA = this.createStereoPinkBuffer(ctx, 8);
		const pinkB = this.createStereoPinkBuffer(ctx, 8);

		const makeStem = (buf: AudioBuffer, type: BiquadFilterType, freq: number, q: number, offset = 0) => {
			const src = ctx.createBufferSource();
			src.buffer = buf;
			src.loop = true;
			const filt = ctx.createBiquadFilter();
			filt.type = type;
			filt.frequency.value = freq;
			filt.Q.value = q;
			const g = ctx.createGain();
			g.gain.value = 0;
			src.connect(filt).connect(g).connect(snowHush);
			src.start(0, offset);
			return { g, filt };
		};

		// 1. Urban traffic rumble (warm low-pass bed).
		const traffic = makeStem(pinkA, 'lowpass', 180, 0.7, 0);
		this.trafficGain = traffic.g;
		this.trafficFilt = traffic.filt;

		// 2. Freiburg Bächle & Dreisam babbling water (LFO-modulated bandpass shimmer).
		const water = makeStem(pinkB, 'bandpass', 1150, 1.35, 1.7);
		const waterLfo = ctx.createOscillator();
		const waterLfoDepth = ctx.createGain();
		waterLfo.frequency.value = 0.24;
		waterLfoDepth.gain.value = 240;
		waterLfo.connect(waterLfoDepth).connect(water.filt.frequency);
		waterLfo.start();
		this.waterGain = water.g;

		// 3. Altitude wind & Black Forest foliage breeze (slow sweeping stereo bandpass).
		const wind = makeStem(pinkA, 'bandpass', 420, 0.85, 3.9);
		const windLfo = ctx.createOscillator();
		const windLfoDepth = ctx.createGain();
		windLfo.frequency.value = 0.11;
		windLfoDepth.gain.value = 140;
		windLfo.connect(windLfoDepth).connect(wind.filt.frequency);
		windLfo.start();
		this.windGain = wind.g;
		this.windFilt = wind.filt;

		// 4. Lush stereo rain curtain (wide high-passed pink wash).
		const rain = makeStem(pinkB, 'bandpass', 2400, 0.55, 5.1);
		this.rainGain = rain.g;

		// 5. Distant corporate/VIP helicopter rotor pulse (12.5 Hz AM low-pass thrum for Dubai & Capitalism).
		const heli = makeStem(pinkA, 'bandpass', 95, 2.2, 2.3);
		const heliMod = ctx.createGain();
		heliMod.gain.value = 0.55;
		const heliLfo = ctx.createOscillator();
		const heliLfoDepth = ctx.createGain();
		heliLfo.frequency.value = 12.5;
		heliLfoDepth.gain.value = 0.45;
		heliLfo.connect(heliLfoDepth).connect(heliMod.gain);
		heliLfo.start();
		heli.g.disconnect();
		heli.g.connect(heliMod).connect(snowHush);
		this.heliGain = heli.g;

		this.ctx = ctx;
		this.master = master;
		this.snowHush = snowHush;
	}

	/** Authentic multi-partial bronze church bell (Freiburg Münster harmonic series: hum, prime, minor-third tierce, fifth). */
	private playMuensterBell() {
		if (!this.ctx || !this.snowHush || !this.enabled) return;
		const now = this.ctx.currentTime;
		const base = this.state.systemId === 'absolute-monarchy' ? 196.0 : 220.0; // G3 / A3
		const partials: [number, number, number][] = [
			[0.5, 0.018, 3.6], // hum
			[1.0, 0.026, 2.8], // prime
			[1.189, 0.015, 2.2], // minor third tierce
			[1.498, 0.011, 1.7], // fifth
			[2.0, 0.008, 1.3] // nominal octave
		];
		const pan = this.ctx.createStereoPanner();
		pan.pan.value = (Math.random() - 0.5) * 0.45;
		pan.connect(this.snowHush);
		for (const [ratio, amp, dur] of partials) {
			const osc = this.ctx.createOscillator();
			const g = this.ctx.createGain();
			osc.type = 'sine';
			osc.frequency.value = base * ratio;
			g.gain.setValueAtTime(0.0001, now);
			g.gain.exponentialRampToValueAtTime(amp, now + 0.025);
			g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
			osc.connect(g).connect(pan);
			osc.start(now);
			osc.stop(now + dur + 0.05);
		}
	}

	/** Crisp metallic VAG Freiburg tram dual-tone warning bell (inharmonic brass chime). */
	private playTramBell() {
		if (!this.ctx || !this.snowHush || !this.enabled) return;
		const now = this.ctx.currentTime;
		const pan = this.ctx.createStereoPanner();
		pan.pan.value = (Math.random() - 0.5) * 0.7;
		pan.connect(this.snowHush);
		for (const [delay, boost] of [[0, 1.0], [0.22, 0.75]] as const) {
			const t0 = now + delay;
			for (const [freq, amp] of [[1165, 0.014], [2410, 0.009]] as const) {
				const osc = this.ctx.createOscillator();
				const g = this.ctx.createGain();
				osc.type = 'triangle';
				osc.frequency.value = freq;
				g.gain.setValueAtTime(0.0001, t0);
				g.gain.exponentialRampToValueAtTime(amp * boost, t0 + 0.008);
				g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.42);
				osc.connect(g).connect(pan);
				osc.start(t0);
				osc.stop(t0 + 0.48);
			}
		}
	}

	/** Gentle park songbird double-chirp during clear daytime in green seasons. */
	private playBirdChirp() {
		if (!this.ctx || !this.snowHush || !this.enabled) return;
		const now = this.ctx.currentTime;
		const pan = this.ctx.createStereoPanner();
		pan.pan.value = (Math.random() - 0.5) * 0.85;
		pan.connect(this.snowHush);
		const f0 = 2600 + Math.random() * 1100;
		for (const offset of [0, 0.14]) {
			const t0 = now + offset;
			const osc = this.ctx.createOscillator();
			const g = this.ctx.createGain();
			osc.type = 'sine';
			osc.frequency.setValueAtTime(f0, t0);
			osc.frequency.exponentialRampToValueAtTime(f0 * 1.28, t0 + 0.05);
			osc.frequency.exponentialRampToValueAtTime(f0 * 0.92, t0 + 0.11);
			g.gain.setValueAtTime(0.0001, t0);
			g.gain.exponentialRampToValueAtTime(0.009, t0 + 0.02);
			g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
			osc.connect(g).connect(pan);
			osc.start(t0);
			osc.stop(t0 + 0.15);
		}
	}

	/** Subtle warm summer/spring evening cricket pulse at night. */
	private playNightCricket() {
		if (!this.ctx || !this.snowHush || !this.enabled) return;
		const now = this.ctx.currentTime;
		const pan = this.ctx.createStereoPanner();
		pan.pan.value = (Math.random() - 0.5) * 0.9;
		pan.connect(this.snowHush);
		for (let i = 0; i < 3; i++) {
			const t0 = now + i * 0.065;
			const osc = this.ctx.createOscillator();
			const g = this.ctx.createGain();
			osc.type = 'sine';
			osc.frequency.value = 4250 + (i % 2) * 90;
			g.gain.setValueAtTime(0.0001, t0);
			g.gain.exponentialRampToValueAtTime(0.0045, t0 + 0.015);
			g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.05);
			osc.connect(g).connect(pan);
			osc.start(t0);
			osc.stop(t0 + 0.06);
		}
	}

	private scheduleEvent() {
		if (this.eventTimer) clearTimeout(this.eventTimer);
		this.eventTimer = null;
		if (!this.enabled) return;
		const waitMs = 3200 + Math.random() * 4400;
		this.eventTimer = setTimeout(() => {
			if (!this.enabled) return;
			const s = this.state;
			const roll = Math.random();
			const isWarmSeason = s.season === 'spring' || s.season === 'summer';
			const isDay = s.lighting === 'day' || s.lighting === 'golden';
			if (s.lighting === 'night' && isWarmSeason && s.weather === 'clear' && s.greenShare >= 15 && roll < 0.52) {
				this.playNightCricket();
			} else if (isDay && s.weather === 'clear' && s.season !== 'winter' && s.greenShare >= 18 && roll < 0.42) {
				this.playBirdChirp();
			} else if (s.tramsOn && s.viewHeight < 950 && roll < 0.68) {
				this.playTramBell();
			} else if ((s.systemId === 'today' || s.systemId === 'social-democracy' || s.systemId === 'absolute-monarchy') && roll < 0.88) {
				this.playMuensterBell();
			}
			this.scheduleEvent();
		}, waitMs);
	}

	setEnabled(on: boolean) {
		this.enabled = on;
		if (on) {
			this.init();
			void this.ctx?.resume();
			this.scheduleEvent();
		} else if (this.eventTimer) {
			clearTimeout(this.eventTimer);
			this.eventTimer = null;
		}
		this.applyMix();
	}

	setVolume(v: number) {
		this.volume = Math.max(0, Math.min(1, v));
		this.applyMix();
	}

	updateContext(next: Partial<SoundContextState>) {
		this.state = { ...this.state, ...next };
		this.applyMix();
	}

	private applyMix() {
		if (
			!this.ctx || !this.master || !this.snowHush ||
			!this.trafficGain || !this.trafficFilt || !this.waterGain ||
			!this.windGain || !this.windFilt || !this.rainGain || !this.heliGain
		) return;
		const now = this.ctx.currentTime;
		const s = this.state;

		this.master.gain.setTargetAtTime(this.enabled ? this.volume * 0.48 : 0, now, 0.35);

		// Snow hushes high frequencies acoustically (classic winter stillness).
		const hushHz = s.weather === 'snow' ? 3200 : s.season === 'winter' ? 7500 : 14500;
		this.snowHush.frequency.setTargetAtTime(hushHz, now, 0.8);

		// Camera altitude factor: 0 = intimate street level (~200 m), 1 = high overview (~1300 m).
		const alt = Math.max(0, Math.min(1, (s.viewHeight - 220) / 980));
		const nightDim = s.lighting === 'night' ? 0.58 : s.lighting === 'golden' ? 0.85 : 1.0;

		// 1. Traffic scales genuinely with the active system's real carSpace percentage!
		const carNorm = Math.max(0, Math.min(1, s.carShare / 60));
		const trafficLevel = (0.04 + carNorm * 0.58) * nightDim * (1.12 - alt * 0.32);
		this.trafficGain.gain.setTargetAtTime(trafficLevel, now, 0.55);
		this.trafficFilt.frequency.setTargetAtTime(240 - alt * 95, now, 0.55);

		// 2. Bächle & Dreisam water: strongest when zoomed closer & in water/green-rich systems.
		const hasCanals = s.systemId === 'today' || s.systemId === 'social-democracy' || s.systemId === 'absolute-monarchy' || s.systemId === 'singapore-technocracy';
		const waterLevel = (hasCanals ? 0.24 : 0.05) * (1.15 - alt * 0.55) * (s.weather === 'snow' ? 0.45 : 1.0);
		this.waterGain.gain.setTargetAtTime(waterLevel, now, 0.55);

		// 3. Wind rises cleanly at high altitude, around Dubai supertalls, and in Autumn/Winter!
		const windBoost = (s.systemId === 'dubai-autocracy' ? 1.35 : 1.0) * (s.season === 'autumn' || s.season === 'winter' ? 1.35 : 1.0);
		const windLevel = (0.07 + alt * 0.18) * windBoost;
		this.windGain.gain.setTargetAtTime(windLevel, now, 0.6);
		this.windFilt.frequency.setTargetAtTime(360 + alt * 260, now, 0.6);

		// 4. Lush stereo rain bed.
		this.rainGain.gain.setTargetAtTime(s.weather === 'rain' ? 0.38 : 0, now, 0.65);

		// 5. Ultra-subtle executive helicopter rotor hum ONLY in Dubai / Unregulated Capitalism.
		const heliActive = (s.systemId === 'dubai-autocracy' || s.systemId === 'unregulated-capitalism') && s.weather !== 'snow';
		this.heliGain.gain.setTargetAtTime(heliActive ? 0.14 * nightDim : 0, now, 0.8);
	}

	/**
	 * Audio track of the live mix for screen recordings, or null when sound is off/unavailable.
	 * The tap hangs off the master gain, so it follows the volume slider and weather hush exactly.
	 */
	captureTrack(): MediaStreamTrack | null {
		if (!this.enabled || !this.ctx || !this.master) return null;
		if (!this.tap) {
			this.tap = this.ctx.createMediaStreamDestination();
			this.master.connect(this.tap);
		}
		return this.tap.stream.getAudioTracks()[0] ?? null;
	}

	dispose() {
		if (this.eventTimer) clearTimeout(this.eventTimer);
		this.eventTimer = null;
		this.tap = null;
		void this.ctx?.close();
		this.ctx = null;
	}
}
