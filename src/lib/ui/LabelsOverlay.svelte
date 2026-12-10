<script lang="ts">
	import * as THREE from 'three';
	import { pointInPoly, segDist } from '#lib/engine/geo.ts';
	import type { Terrain } from '#lib/scene/terrain.ts';
	import { getApp } from '#lib/state/app.svelte.ts';

	const app = getApp();
	const ring = app.universe.explored;

	function placeOffset(name: string, kind: string) {
		if (name === 'Münster') return 58;
		if (name === 'Herz-Jesu-Kirche') return 64;
		if (name === 'Schlossbergturm') return 39;
		if (name === 'Universität · KG I') return 36;
		if (name === 'Universitätsbibliothek') return 27;
		if (name === 'Hauptbahnhof') return 24;
		if (name === 'Wiwilíbrücke') return 16;
		if (kind === 'landmark') return 25;
		if (kind === 'transit') return 16;
		if (kind === 'hill') return 14;
		if (name === 'Stadtgarten' || name === 'Colombipark' || name === 'Kanonenplatz') return 10;
		return 15;
	}

	function focusHeight(kind: string) {
		if (kind === 'hill') return 540;
		if (kind === 'landmark') return 260;
		if (kind === 'transit') return 340;
		return 300;
	}

	function signedDistToExplored(x: number, z: number) {
		let d = Infinity;
		for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
			d = Math.min(d, segDist(x, z, ring[b][0], ring[b][1], ring[a][0], ring[a][1]));
		}
		return pointInPoly(x, z, ring) ? -d : d;
	}

	const items = app.universe.places.map((p) => {
		const sd = signedDistToExplored(p.x, p.z);
		return {
			...p,
			offset: placeOffset(p.name, p.kind),
			focusH: focusHeight(p.kind),
			inExplored: app.universe.inside(p.x, p.z) && sd <= 0
		};
	});

	let els: (HTMLButtonElement | undefined)[] = [];
	const v = new THREE.Vector3();

	function project(camera: THREE.OrthographicCamera, terrain: Terrain, width: number, height: number) {
		const show = app.labels && !app.uiHidden;
		for (let i = 0; i < items.length; i++) {
			const el = els[i];
			if (!el) continue;
			const p = items[i];
			if (!show || !p.inExplored) {
				el.style.opacity = '0';
				el.style.pointerEvents = 'none';
				continue;
			}
			v.set(p.x, terrain.heightAt(p.x, p.z) + p.offset, p.z).project(camera);
			if (v.z < -1 || v.z > 1 || Math.abs(v.x) > 1.02 || Math.abs(v.y) > 1.02) {
				el.style.opacity = '0';
				el.style.pointerEvents = 'none';
				continue;
			}
			const sx = (v.x * 0.5 + 0.5) * width;
			const sy = (-v.y * 0.5 + 0.5) * height;
			el.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0) translate(-50%, -100%)`;
			el.style.opacity = '1';
			el.style.pointerEvents = 'auto';
		}
	}

	$effect(() => {
		app.onRenderFrame = project;
		return () => {
			if (app.onRenderFrame === project) app.onRenderFrame = null;
		};
	});

	const isNight = $derived(app.lighting === 'night');
</script>

<div class="pointer-events-none absolute inset-0 overflow-hidden select-none">
	{#each items as p, i (p.name)}
		<button
			type="button"
			bind:this={els[i]}
			class="map-label map-label-btn focus-ring absolute top-0 left-0 cursor-pointer rounded-md border-0 bg-transparent px-1.5 py-0.5 whitespace-nowrap font-sans will-change-transform {isNight ? 'map-label-night' : ''} {p.kind === 'landmark'
				? 'type-label font-semibold tracking-tight'
				: p.kind === 'hill'
					? 'type-caption font-medium tracking-wider uppercase italic'
					: 'type-caption font-medium tracking-tight'}"
			style:opacity="0"
			style:pointer-events="none"
			aria-label="Fly to {p.name}"
			onclick={() => app.flyTo(p.x, p.z, p.focusH)}
		>
			{p.name}
		</button>
	{/each}
</div>
