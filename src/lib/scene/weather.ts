import * as THREE from 'three';

export type WeatherId = 'clear' | 'rain' | 'snow';
export type SeasonId = 'spring' | 'summer' | 'autumn' | 'winter';

export const SEASON_INDEX: Record<SeasonId, number> = {
	spring: 0,
	summer: 1,
	autumn: 2,
	winter: 3
};

export const weatherUniforms = {
	uRain: { value: 0 },
	uSnow: { value: 0 },
	/** 0 = spring, 1 = summer, 2 = autumn, 3 = winter */
	uSeason: { value: 1 }
};

/** Generate a tiny soft radial disc sprite texture so snow/leaves/petals never render as hard square pixels. */
function makeDiscTexture(): THREE.CanvasTexture | null {
	if (typeof document === 'undefined') return null;
	const c = document.createElement('canvas');
	c.width = 32;
	c.height = 32;
	const ctx = c.getContext('2d');
	if (!ctx) return null;
	const g = ctx.createRadialGradient(16, 16, 2, 16, 16, 15);
	g.addColorStop(0, 'rgba(255,255,255,1)');
	g.addColorStop(0.55, 'rgba(255,255,255,0.82)');
	g.addColorStop(1, 'rgba(255,255,255,0)');
	ctx.fillStyle = g;
	ctx.fillRect(0, 0, 32, 32);
	const tex = new THREE.CanvasTexture(c);
	tex.needsUpdate = true;
	return tex;
}

/**
 * Lightweight GPU-friendly weather & seasonal particle system anchored around the camera target:
 * - Angled wind-driven rain streaks (LineSegments)
 * - Soft circular swirling snowflakes
 * - Seasonal drifting autumn leaves & spring blossom petals
 */
export class WeatherSystem {
	readonly group = new THREE.Group();
	private rainLines: THREE.LineSegments;
	private rainPos: Float32Array;
	private rainSpeed: Float32Array;
	private snowPoints: THREE.Points;
	private snowPos: Float32Array;
	private snowDrift: Float32Array;
	private seasonPoints: THREE.Points;
	private seasonPos: Float32Array;
	private seasonCol: Float32Array;
	private seasonDrift: Float32Array;
	private weather: WeatherId = 'clear';
	private season: SeasonId = 'summer';
	private readonly rainCount = 1100;
	private readonly snowCount = 1350;
	private readonly seasonCount = 340;
	private readonly span = 960;
	private readonly topY = 270;

	constructor() {
		const disc = makeDiscTexture();

		// 1. Angled rain streaks (LineSegments: 2 vertices per streak).
		this.rainPos = new Float32Array(this.rainCount * 6);
		this.rainSpeed = new Float32Array(this.rainCount);
		for (let i = 0; i < this.rainCount; i++) {
			const rx = Math.abs((Math.sin(i * 12.9898) * 43758.5453) % 1);
			const rz = Math.abs((Math.sin(i * 78.233 + 1.3) * 24634.6345) % 1);
			const ry = Math.abs((Math.sin(i * 39.425 + 4.7) * 19283.1234) % 1);
			const x = (rx - 0.5) * this.span;
			const y = ry * this.topY;
			const z = (rz - 0.5) * this.span;
			const streak = 9.5 + (i % 5) * 1.4;
			this.rainSpeed[i] = 185 + (i % 7) * 14;
			this.rainPos[i * 6] = x;
			this.rainPos[i * 6 + 1] = y;
			this.rainPos[i * 6 + 2] = z;
			this.rainPos[i * 6 + 3] = x + streak * 0.16;
			this.rainPos[i * 6 + 4] = y + streak;
			this.rainPos[i * 6 + 5] = z + streak * 0.08;
		}
		const rainGeo = new THREE.BufferGeometry();
		rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3));
		this.rainLines = new THREE.LineSegments(
			rainGeo,
			new THREE.LineBasicMaterial({ color: '#bfd6ea', transparent: true, opacity: 0.42, depthWrite: false })
		);
		this.rainLines.frustumCulled = false;
		this.rainLines.visible = false;

		// 2. Soft circular drifting snowflakes.
		this.snowPos = new Float32Array(this.snowCount * 3);
		this.snowDrift = new Float32Array(this.snowCount);
		for (let i = 0; i < this.snowCount; i++) {
			const rx = Math.abs((Math.sin(i * 17.13 + 0.4) * 31415.9265) % 1);
			const rz = Math.abs((Math.sin(i * 63.71 + 2.1) * 27182.8182) % 1);
			const ry = Math.abs((Math.sin(i * 29.87 + 5.2) * 16180.3398) % 1);
			this.snowPos[i * 3] = (rx - 0.5) * this.span;
			this.snowPos[i * 3 + 1] = ry * this.topY;
			this.snowPos[i * 3 + 2] = (rz - 0.5) * this.span;
			this.snowDrift[i] = (i % 23) * 0.41;
		}
		const snowGeo = new THREE.BufferGeometry();
		snowGeo.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3));
		this.snowPoints = new THREE.Points(
			snowGeo,
			new THREE.PointsMaterial({
				color: '#f8fbff',
				map: disc ?? undefined,
				size: 4.8,
				sizeAttenuation: false,
				transparent: true,
				opacity: 0.88,
				alphaTest: 0.04,
				depthWrite: false
			})
		);
		this.snowPoints.frustumCulled = false;
		this.snowPoints.visible = false;

		// 3. Delicate drifting seasonal particles (autumn amber leaves / spring cherry-blossom petals).
		this.seasonPos = new Float32Array(this.seasonCount * 3);
		this.seasonCol = new Float32Array(this.seasonCount * 3);
		this.seasonDrift = new Float32Array(this.seasonCount);
		for (let i = 0; i < this.seasonCount; i++) {
			const rx = Math.abs((Math.sin(i * 21.7 + 0.8) * 19384.2) % 1);
			const rz = Math.abs((Math.sin(i * 53.3 + 1.9) * 48271.5) % 1);
			const ry = Math.abs((Math.sin(i * 11.4 + 3.1) * 12938.7) % 1);
			this.seasonPos[i * 3] = (rx - 0.5) * 680;
			this.seasonPos[i * 3 + 1] = ry * 140;
			this.seasonPos[i * 3 + 2] = (rz - 0.5) * 680;
			this.seasonDrift[i] = (i % 19) * 0.53;
		}
		const seasonGeo = new THREE.BufferGeometry();
		seasonGeo.setAttribute('position', new THREE.BufferAttribute(this.seasonPos, 3));
		seasonGeo.setAttribute('color', new THREE.BufferAttribute(this.seasonCol, 3));
		this.seasonPoints = new THREE.Points(
			seasonGeo,
			new THREE.PointsMaterial({
				vertexColors: true,
				map: disc ?? undefined,
				size: 4.4,
				sizeAttenuation: false,
				transparent: true,
				opacity: 0.78,
				alphaTest: 0.05,
				depthWrite: false
			})
		);
		this.seasonPoints.frustumCulled = false;
		this.seasonPoints.visible = false;

		this.group.add(this.rainLines, this.snowPoints, this.seasonPoints);
		this.group.userData.terrain = 'none';
	}

	private recolorSeasonal(palette: string[]) {
		const c = new THREE.Color();
		for (let i = 0; i < this.seasonCount; i++) {
			c.set(palette[i % palette.length]);
			this.seasonCol[i * 3] = c.r;
			this.seasonCol[i * 3 + 1] = c.g;
			this.seasonCol[i * 3 + 2] = c.b;
		}
		(this.seasonPoints.geometry.getAttribute('color') as THREE.BufferAttribute).needsUpdate = true;
	}

	private syncState() {
		this.rainLines.visible = this.weather === 'rain';
		this.snowPoints.visible = this.weather === 'snow';
		const showLeaves = this.weather === 'clear' && (this.season === 'autumn' || this.season === 'spring');
		this.seasonPoints.visible = showLeaves;
		if (showLeaves) {
			this.recolorSeasonal(
				this.season === 'autumn'
					? ['#d9822b', '#c4542c', '#e6b13c', '#a94828', '#d49a38']
					: ['#f7d2dc', '#fbe6ec', '#f2bed0', '#fff5f7']
			);
		}
		weatherUniforms.uRain.value = this.weather === 'rain' ? 1 : 0;
		// Snowfall gives full 1.0 snow blanket; clear Winter still gives crisp 0.42 frost/light snow dusting.
		weatherUniforms.uSnow.value = this.weather === 'snow' ? 1 : this.season === 'winter' ? 0.42 : 0;
		weatherUniforms.uSeason.value = SEASON_INDEX[this.season];
	}

	setWeather(mode: WeatherId) {
		this.weather = mode;
		this.syncState();
	}

	setSeason(season: SeasonId) {
		this.season = season;
		this.syncState();
	}

	update(dt: number, simTime: number, target: [number, number, number]) {
		this.group.position.set(target[0], target[1], target[2]);
		if (this.weather === 'rain') {
			const arr = this.rainPos;
			for (let i = 0; i < this.rainCount; i++) {
				const drop = this.rainSpeed[i] * dt;
				const driftX = -drop * 0.16;
				const driftZ = -drop * 0.08;
				let x = arr[i * 6] + driftX;
				let y = arr[i * 6 + 1] - drop;
				let z = arr[i * 6 + 2] + driftZ;
				if (y < -25) {
					y += this.topY + 25;
					x += this.topY * 0.16;
					z += this.topY * 0.08;
				}
				if (x < -this.span / 2) x += this.span;
				if (x > this.span / 2) x -= this.span;
				if (z < -this.span / 2) z += this.span;
				if (z > this.span / 2) z -= this.span;
				const streak = 9.5 + (i % 5) * 1.4;
				arr[i * 6] = x;
				arr[i * 6 + 1] = y;
				arr[i * 6 + 2] = z;
				arr[i * 6 + 3] = x + streak * 0.16;
				arr[i * 6 + 4] = y + streak;
				arr[i * 6 + 5] = z + streak * 0.08;
			}
			(this.rainLines.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
		} else if (this.weather === 'snow') {
			const arr = this.snowPos;
			for (let i = 0; i < this.snowCount; i++) {
				const d = this.snowDrift[i];
				const fall = (14 + (i % 5) * 2.8) * dt;
				let y = arr[i * 3 + 1] - fall;
				if (y < -15) y += this.topY + 15;
				let x = arr[i * 3] + (Math.sin(simTime * 0.75 + d) * 6.5 + 3.2) * dt;
				let z = arr[i * 3 + 2] + Math.cos(simTime * 0.55 + d * 1.3) * 4.2 * dt;
				if (x > this.span / 2) x -= this.span;
				if (x < -this.span / 2) x += this.span;
				if (z > this.span / 2) z -= this.span;
				if (z < -this.span / 2) z += this.span;
				arr[i * 3] = x;
				arr[i * 3 + 1] = y;
				arr[i * 3 + 2] = z;
			}
			(this.snowPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
		} else if (this.seasonPoints.visible) {
			const arr = this.seasonPos;
			const fallRate = this.season === 'autumn' ? 8.5 : 6.2;
			for (let i = 0; i < this.seasonCount; i++) {
				const d = this.seasonDrift[i];
				let y = arr[i * 3 + 1] - fallRate * dt;
				if (y < -10) y += 150;
				let x = arr[i * 3] + (Math.sin(simTime * 1.1 + d) * 8.5 + 4.5) * dt;
				let z = arr[i * 3 + 2] + Math.cos(simTime * 0.8 + d) * 5.0 * dt;
				if (x > 340) x -= 680;
				if (x < -340) x += 680;
				if (z > 340) z -= 680;
				if (z < -340) z += 680;
				arr[i * 3] = x;
				arr[i * 3 + 1] = y;
				arr[i * 3 + 2] = z;
			}
			(this.seasonPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
		}
	}
}
