<script lang="ts">
	import { untrack } from 'svelte';
	import { buildUniverse } from '#lib/engine/universe.ts';
	import Scene from '#lib/scene/Scene.svelte';
	import { AppState, setApp } from '#lib/state/app.svelte.ts';
	import AiRulePanel from '#lib/ui/AiRulePanel.svelte';
	import CompareOverlay from '#lib/ui/CompareOverlay.svelte';
	import ControlBar from '#lib/ui/ControlBar.svelte';
	import LabelsOverlay from '#lib/ui/LabelsOverlay.svelte';
	import MapControls from '#lib/ui/MapControls.svelte';
	import SystemInspector from '#lib/ui/SystemInspector.svelte';
	import SystemPicker from '#lib/ui/SystemPicker.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const app = setApp(new AppState(buildUniverse(untrack(() => data.city))));
	const aiEnabled =
		import.meta.env.VITE_ENABLE_AI === 'true' ||
		(typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('ai') === '1');

	const frame = $derived(
		app.aspect === '16:9'
			? 'aspect-video w-[min(100vw,calc(100vh*16/9))]'
			: app.aspect === '9:16'
				? 'aspect-[9/16] w-[min(100vw,calc(100vh*9/16))]'
				: 'size-full'
	);

	const theme = $derived(app.lighting === 'night' ? 'night' : 'light');

	$effect(() => {
		void app.systemId;
		void app.compare;
		void app.compareId;
		void app.lighting;
		app.syncUrl();
	});

	function onkeydown(e: KeyboardEvent) {
		const t = e.target instanceof Element ? e.target : document.body;
		if (e.metaKey || e.ctrlKey || e.altKey || t.closest('input, textarea, select, [contenteditable]')) return;
		const k = e.key.toLowerCase();
		if (k === 'h' && e.shiftKey) app.captionHidden = !app.captionHidden;
		else if (k === 'h') app.uiHidden = !app.uiHidden;
		else if (k === 'c') {
			app.compare = !app.compare;
			app.hasInteracted = true;
		} else if (k === 'l') app.labels = !app.labels;
		else if (k === 'arrowright' && !t.closest('[role=radiogroup], [role=slider]')) app.cycle(1);
		else if (k === 'arrowleft' && !t.closest('[role=radiogroup], [role=slider]')) app.cycle(-1);
		else if (k === 'escape') app.playing = null;
		else if (k === 'q' || k === 'e') app.rig?.snapRotate(k === 'q' ? -1 : 1);
		else if (k === '=' || k === '+' || k === '-') app.rig?.zoomBy(k === '-' ? 1.25 : 0.8);
		else if ('wasd'.includes(k) && k.length === 1) {
			const s = 80;
			app.rig?.interrupt();
			app.rig?.panBy(k === 'a' ? s : k === 'd' ? -s : 0, k === 'w' ? s : k === 's' ? -s : 0, innerHeight);
		} else if (k === '0') app.resetView();
		else if (/^[1-9]$/.test(k) && app.paths[+k - 1]) app.playing = app.paths[+k - 1].id;
		else return;
		e.preventDefault();
	}
</script>

<svelte:head><title>Freiburg, rebuilt — an illustrative model</title></svelte:head>
<svelte:window {onkeydown} />

<main
	data-theme={theme}
	class="fixed inset-0 flex items-center justify-center transition-colors duration-300 {theme === 'night' ? 'bg-[#12161f]' : 'bg-[#ece8dd]'}"
>
	<div class="relative overflow-hidden {frame}">
		<Scene />
		<LabelsOverlay />

		{#if app.compare}
			<CompareOverlay />
		{/if}

		{#if app.safeArea}
			<div class="pointer-events-none absolute inset-[5%] rounded-sm border border-dashed border-white/80"></div>
			<div class="pointer-events-none absolute inset-[10%] rounded-sm border border-dashed border-white/40"></div>
		{/if}

		{#if !app.captionHidden}
			<div class="pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-4 px-2.5 py-1.5 text-[10px] text-(--ui-foreground)">
				<span class="rounded-md px-1.5 py-0.5 font-medium backdrop-blur-sm {theme === 'night' ? 'bg-black/50 text-white/85' : 'bg-white/75'}">
					Illustrative model based on stated rules, not a prediction.
				</span>
				<span class="pointer-events-auto rounded-md px-1.5 py-0.5 backdrop-blur-sm {theme === 'night' ? 'bg-black/50 text-white/85' : 'bg-white/75'}">
					© <a class="underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, ODbL · Terrain: EU-DEM (Copernicus)
				</span>
			</div>
		{/if}
	</div>

	{#if !app.uiHidden}
		<div class="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-3">
			<div class="flex items-start justify-between gap-3">
				<div class="pointer-events-auto flex flex-col gap-2.5">
					<SystemPicker />
					{#if aiEnabled}<AiRulePanel />{/if}
				</div>

				{#if !app.hasInteracted && !app.compare}
					<div class="panel pointer-events-none hidden items-center gap-2 px-3 py-1.5 text-xs text-(--ui-muted-foreground) lg:flex">
						<span>Pick a political system on the left, or press <kbd class="rounded border border-(--ui-border) px-1 font-mono text-[10.5px] text-(--ui-foreground)">C</kbd> to compare</span>
					</div>
				{/if}

				<div class="pointer-events-auto flex flex-col items-end gap-2.5">
					<SystemInspector />
				</div>
			</div>

			<div class="relative flex items-end justify-center pb-5">
				<div class="pointer-events-auto max-w-full">
					<ControlBar />
				</div>
				<div class="pointer-events-auto absolute right-0 bottom-5">
					<MapControls />
				</div>
			</div>
		</div>
	{/if}
</main>
