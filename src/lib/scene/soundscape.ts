/**
 * Zero-asset procedural Web Audio city soundscape that adapts live to each political system.
 * Muted by default; starts cleanly only on explicit user click (browser autoplay compliant).
 */
export class CitySoundscape {
	private ctx: AudioContext | null = null;
	private master: GainNode | null = null;
	private trafficGain: GainNode | null = null;
	private waterGain: GainNode | null = null;
	private windGain: GainNode | null = null;
	private chimeTimer: ReturnType<typeof setInterval> | null = null;
	private enabled = false;
	private systemId = 'today';

	private init() {
		if (this.ctx || typeof window === 'undefined') return;
		const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
		if (!AC) return;
		const ctx = new AC();
		const master = ctx.createGain();
		master.gain.value = 0;
		master.connect(ctx.destination);

		// Shared looped white-noise buffer filtered into 3 distinct ambient stems: traffic rumble, Bächle water, breeze.
		const len = ctx.sampleRate * 3;
		const buf = ctx.createBuffer(1, len, ctx.sampleRate);
		const data = buf.getChannelData(0);
		for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

		const makeStem = (type: BiquadFilterType, freq: number, q: number) => {
			const src = ctx.createBufferSource();
			src.buffer = buf;
			src.loop = true;
			const filt = ctx.createBiquadFilter();
			filt.type = type;
			filt.frequency.value = freq;
			filt.Q.value = q;
			const g = ctx.createGain();
			g.gain.value = 0;
			src.connect(filt).connect(g).connect(master);
			src.start();
			return g;
		};

		this.trafficGain = makeStem('lowpass', 155, 0.9);
		this.waterGain = makeStem('bandpass', 1250, 1.4);
		this.windGain = makeStem('bandpass', 480, 0.7);
		this.ctx = ctx;
		this.master = master;
	}

	private playSoftBell() {
		if (!this.ctx || !this.master || !this.enabled) return;
		const quietTram = this.systemId === 'today' || this.systemId === 'social-democracy' || this.systemId === 'singapore-technocracy' || this.systemId === 'gdr-communism';
		if (!quietTram && this.systemId !== 'absolute-monarchy') return;
		const now = this.ctx.currentTime;
		const osc = this.ctx.createOscillator();
		const g = this.ctx.createGain();
		// Soft tram ding (high) or warm court/cathedral chime (low) depending on system.
		osc.type = 'sine';
		osc.frequency.value = this.systemId === 'absolute-monarchy' ? 293.66 : 880;
		g.gain.setValueAtTime(0.0001, now);
		g.gain.exponentialRampToValueAtTime(0.025, now + 0.03);
		g.gain.exponentialRampToValueAtTime(0.0001, now + (this.systemId === 'absolute-monarchy' ? 1.8 : 0.65));
		osc.connect(g).connect(this.master);
		osc.start(now);
		osc.stop(now + 2.0);
	}

	setEnabled(on: boolean) {
		this.enabled = on;
		if (on) {
			this.init();
			void this.ctx?.resume();
			if (!this.chimeTimer) {
				this.chimeTimer = setInterval(() => this.playSoftBell(), 9500);
			}
		} else if (this.chimeTimer) {
			clearInterval(this.chimeTimer);
			this.chimeTimer = null;
		}
		this.applyMix();
	}

	setSystem(systemId: string) {
		this.systemId = systemId;
		this.applyMix();
	}

	private applyMix() {
		if (!this.ctx || !this.master || !this.trafficGain || !this.waterGain || !this.windGain) return;
		const now = this.ctx.currentTime;
		this.master.gain.setTargetAtTime(this.enabled ? 0.24 : 0, now, 0.35);

		// Per-system sonic profile reflecting street reality:
		const mix: Record<string, [number, number, number]> = {
			today: [0.14, 0.16, 0.1], // light traffic + Bächle canals + breeze
			'social-democracy': [0.02, 0.24, 0.14], // car-free quiet + lush Bächle water & breeze
			'unregulated-capitalism': [0.46, 0.02, 0.08], // heavy 6-lane highway hum
			'gdr-communism': [0.22, 0.04, 0.14], // wide parade avenue + transit hum
			'absolute-monarchy': [0.05, 0.22, 0.16], // court fountain water + calm garden breeze
			'singapore-technocracy': [0.16, 0.16, 0.15], // sleek transit + sky-garden foliage breeze
			'dubai-autocracy': [0.42, 0.08, 0.18] // 8-lane boulevard + high-altitude skyscraper wind + fountain
		};
		const [tr, wa, wi] = mix[this.systemId] ?? mix.today;
		this.trafficGain.gain.setTargetAtTime(tr, now, 0.5);
		this.waterGain.gain.setTargetAtTime(wa, now, 0.5);
		this.windGain.gain.setTargetAtTime(wi, now, 0.5);
	}

	dispose() {
		if (this.chimeTimer) clearInterval(this.chimeTimer);
		this.chimeTimer = null;
		void this.ctx?.close();
		this.ctx = null;
	}
}
