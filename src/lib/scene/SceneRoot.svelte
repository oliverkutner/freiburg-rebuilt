<script lang="ts">
	import { T, useTask, useThrelte } from '@threlte/core';
	import { untrack } from 'svelte';
	import { getApp } from '#lib/state/app.svelte.ts';
	import { cameraPaths } from './camera';
	import { World } from './world';

	const app = getApp();
	const { renderer, scene, size, renderStage, autoRender } = useThrelte();
	autoRender.set(false);

	const world = new World(app.universe, renderer, scene, app.today.state);
	app.paths = cameraPaths(app.universe, (x, z) => world.terrain.heightAt(x, z));
	app.rig = world.rig;
	app.home = structuredClone(world.rig.goal);
	app.captureSnapshot = () => world.capturePng(app.aspect);
	app.getCanvas = () => world.getCanvas();
	world.rig.onTap = (cx, cy) => {
		if (app.uiHidden) return;
		// Only signature sights open a card; clicking anything else dismisses it.
		app.selectedSight = world.pickSightAt(cx, cy, renderer.domElement);
	};
	world.setSystem(app.current.state, true);
	app.worldReady = true;

	if (import.meta.env.DEV)
		Object.assign(window, {
			__world: world,
			__app: app,
			/** Freeze a camera path at a fraction of its duration (for screenshots). */
			__shot: (id: string, frac: number) => {
				const p = app.paths.find((p) => p.id === id)!;
				world.rig.play(p);
				world.rig.pathTime = p.duration * frac;
				world.rig.frozen = true;
			}
		});

	$effect(() => () => {
		app.captureSnapshot = null;
		app.getCanvas = null;
		world.dispose();
	});
	$effect(() => world.rig.attach(renderer.domElement));
	$effect(() => world.setSize($size.width, $size.height));

	$effect(() => {
		world.setSystem(app.current.state);
		app.activeSights = world.getActiveSights();
		// A sight belongs to one system: drop the card when the system changes it away.
		const open = untrack(() => app.selectedSight);
		if (open && !app.activeSights.some((s) => s.id === open.id)) app.selectedSight = null;
	});
	$effect(() => world.setCompareState(app.compareState.state));
	$effect(() => world.setCompare(app.compare ? app.split : null));
	$effect(() => world.setLighting(app.lighting));
	$effect(() => world.setSeason(app.season));
	$effect(() => world.setWeather(app.weather));
	$effect(() => world.setLens(app.lens));
	$effect(() => world.setTimeSweep(app.timeSweep));
	$effect(() => world.setFog(app.fog));
	$effect(() => world.setQuality(app.hq));
	$effect(() => {
		void app.systemId;
		void app.lighting;
		void app.season;
		void app.weather;
		void app.soundOn;
		app.syncSound(world.rig.pose.viewHeight);
	});
	$effect(() => {
		const id = app.playing;
		const path = app.paths.find((p) => p.id === id);
		if (path) world.playPath(path, () => (app.playing = null));
		else world.rig.stop();
	});

	let frames = 0, acc = 0, audioAcc = 0;
	useTask(
		(delta) => {
			const dt = Math.min(delta, 1 / 20);
			world.update(dt);
			app.onRenderFrame?.(world.rig.camera, world.terrain, $size.width, $size.height);
			if (app.soundOn) {
				audioAcc += dt;
				if (audioAcc > 0.35) {
					audioAcc = 0;
					app.syncSound(world.rig.pose.viewHeight);
				}
			}
			frames++;
			acc += delta;
			if (acc > 0.5) { app.fps = Math.round(frames / acc); frames = 0; acc = 0; }
		},
		{ stage: renderStage, autoInvalidate: false }
	);
</script>

<T is={world.rig.camera} makeDefault />
