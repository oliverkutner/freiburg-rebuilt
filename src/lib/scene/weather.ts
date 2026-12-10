import * as THREE from 'three';

export type WeatherId = 'clear' | 'rain' | 'snow';

export const weatherUniforms = {
	uRain: { value: 0 },
	uSnow: { value: 0 }
};

/** Lightweight GPU-friendly rain & snow particle curtain anchored around the camera target. */
export class WeatherSystem {
	readonly group = new THREE.Group();
	private rainPoints: THREE.Points;
	private snowPoints: THREE.Points;
	private rainPos: Float32Array;
	private snowPos: Float32Array;
	private snowDrift: Float32Array;
	private mode: WeatherId = 'clear';
	private readonly count = 1400;
	private readonly span = 900;
	private readonly topY = 260;

	constructor() {
		this.rainPos = new Float32Array(this.count * 3);
		this.snowPos = new Float32Array(this.count * 3);
		this.snowDrift = new Float32Array(this.count);
		for (let i = 0; i < this.count; i++) {
			const rx = (Math.sin(i * 12.9898) * 43758.5453) % 1;
			const rz = (Math.sin(i * 78.233 + 1.3) * 24634.6345) % 1;
			const ry = (Math.sin(i * 39.425 + 4.7) * 19283.1234) % 1;
			const x = (Math.abs(rx) - 0.5) * this.span;
			const y = Math.abs(ry) * this.topY;
			const z = (Math.abs(rz) - 0.5) * this.span;
			this.rainPos[i * 3] = x;
			this.rainPos[i * 3 + 1] = y;
			this.rainPos[i * 3 + 2] = z;
			this.snowPos[i * 3] = x;
			this.snowPos[i * 3 + 1] = y;
			this.snowPos[i * 3 + 2] = z;
			this.snowDrift[i] = (i % 17) * 0.37;
		}

		const rainGeo = new THREE.BufferGeometry();
		rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
		this.rainPoints = new THREE.Points(
			rainGeo,
			new THREE.PointsMaterial({ color: '#c4d8ea', size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.52, depthWrite: false })
		);
		this.rainPoints.frustumCulled = false;
		this.rainPoints.visible = false;

		const snowGeo = new THREE.BufferGeometry();
		snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
		this.snowPoints = new THREE.Points(
			snowGeo,
			new THREE.PointsMaterial({ color: '#f7f9fc', size: 3.4, sizeAttenuation: false, transparent: true, opacity: 0.85, depthWrite: false })
		);
		this.snowPoints.frustumCulled = false;
		this.snowPoints.visible = false;

		this.group.add(this.rainPoints, this.snowPoints);
		this.group.userData.terrain = 'none';
	}

	setWeather(mode: WeatherId) {
		this.mode = mode;
		this.rainPoints.visible = mode === 'rain';
		this.snowPoints.visible = mode === 'snow';
		weatherUniforms.uRain.value = mode === 'rain' ? 1 : 0;
		weatherUniforms.uSnow.value = mode === 'snow' ? 1 : 0;
	}

	update(dt: number, simTime: number, target: [number, number, number]) {
		if (this.mode === 'clear') return;
		this.group.position.set(target[0], target[1], target[2]);
		if (this.mode === 'rain') {
			const arr = this.rainPos;
			const drop = 165 * dt;
			for (let i = 0; i < this.count; i++) {
				let y = arr[i * 3 + 1] - drop;
				if (y < -15) y += this.topY + 15;
				arr[i * 3 + 1] = y;
			}
			(this.rainPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
		} else if (this.mode === 'snow') {
			const arr = this.snowPos;
			const fall = 18 * dt;
			for (let i = 0; i < this.count; i++) {
				let y = arr[i * 3 + 1] - fall;
				if (y < -10) y += this.topY + 10;
				arr[i * 3 + 1] = y;
				arr[i * 3] += Math.sin(simTime * 0.9 + this.snowDrift[i]) * 5.5 * dt;
				if (arr[i * 3] > this.span / 2) arr[i * 3] -= this.span;
				if (arr[i * 3] < -this.span / 2) arr[i * 3] += this.span;
			}
			(this.snowPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
		}
	}
}
