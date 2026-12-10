<script lang="ts">
	import { onMount, untrack, type Component } from 'svelte';
	import { buildUniverse } from '#lib/engine/universe.ts';
	import { LIGHTING } from '#lib/scene/lighting.ts';
	import { AppState, setApp } from '#lib/state/app.svelte.ts';
	import BuildingInspector from '#lib/ui/BuildingInspector.svelte';
	import CompareMatrixModal from '#lib/ui/CompareMatrixModal.svelte';
	import CompareOverlay from '#lib/ui/CompareOverlay.svelte';
	import ControlBar from '#lib/ui/ControlBar.svelte';
	import LabelsOverlay from '#lib/ui/LabelsOverlay.svelte';
	import MapControls from '#lib/ui/MapControls.svelte';
	import PolicySandbox from '#lib/ui/PolicySandbox.svelte';
	import StoryBar from '#lib/ui/StoryBar.svelte';
	import SystemInspector from '#lib/ui/SystemInspector.svelte';
	import SystemPicker from '#lib/ui/SystemPicker.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const app = setApp(new AppState(buildUniverse(untrack(() => data.city))));
	const aiEnabled =
		import.meta.env.VITE_ENABLE_AI === 'true' ||
		(typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('ai') === '1');

	// Lazy-load the WebGL Three.js scene and optional AI panel so initial UI paints immediately.
	let SceneComp = $state<Component | null>(null);
	let AiRulePanelComp = $state<Component | null>(null);

	onMount(() => {
		void import('#lib/scene/Scene.svelte').then((m) => (SceneComp = m.default));
		if (aiEnabled) {
			void import('#lib/ui/AiRulePanel.svelte').then((m) => (AiRulePanelComp = m.default));
		}
		return () => app.disposeAudio();
	});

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
		else if (k === 'escape') {
			app.playing = null;
			app.stopStory();
			app.selectedSite = null;
			app.sandboxOpen = false;
			app.matrixOpen = false;
		} else if (k === 'q' || k === 'e') app.rig?.snapRotate(k === 'q' ? -1 : 1);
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

<svelte:head>
	<title>Freiburg, rebuilt — an illustrative 3D city model</title>
	<meta
		name="description"
		content="Explore Freiburg im Breisgau rebuilt under six political and urban-planning rule sets on real OpenStreetMap and EU-DEM terrain data."
	/>
	<meta property="og:title" content="Freiburg, rebuilt — 3D urban systems simulator" />
	<meta
		property="og:description"
		content="Interactive 3D architectural model comparing Freiburg im Breisgau under six political rule sets, live policy sandbox, and day-to-night lighting."
	/>
	<meta property="og:type" content="website" />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>
<svelte:window {onkeydown} />

<main
	data-theme={theme}
	class="fixed inset-0 flex items-center justify-center transition-colors duration-300"
	style:background={LIGHTING[app.lighting].background[1]}
>
	<div class="relative overflow-hidden {frame}">
		{#if SceneComp}
			<SceneComp />
		{/if}
		{#if !app.worldReady}
			<div class="pointer-events-none absolute inset-0 z-30 flex items-center justify-center">
				<div class="panel flex items-center gap-3 px-4 py-3">
					<span class="size-3.5 animate-spin rounded-full border-2 border-(--ui-primary) border-t-transparent"></span>
					<span class="type-body font-medium">Building Freiburg in 3D…</span>
				</div>
			</div>
		{/if}
		<LabelsOverlay />

		{#if app.compare}
			<CompareOverlay />
		{/if}

		{#if app.safeArea}
			<div class="pointer-events-none absolute inset-[5%] rounded-sm border border-dashed border-white/80"></div>
			<div class="pointer-events-none absolute inset-[10%] rounded-sm border border-dashed border-white/40"></div>
		{/if}

		{#if !app.captionHidden}
			<div class="type-caption pointer-events-none absolute inset-x-0 bottom-0 z-10 flex items-end justify-between gap-2 px-2 py-1 text-(--ui-foreground) sm:gap-4 sm:px-2.5 sm:py-1.5">
				<span class="truncate rounded-md px-2 py-0.5 font-medium backdrop-blur-sm {theme === 'night' ? 'bg-black/55 text-white/90' : 'bg-white/80'}">
					<span class="hidden sm:inline">Illustrative model based on stated rules, not a prediction.</span>
					<span class="sm:hidden">Illustrative model · not a prediction</span>
				</span>
				<span class="pointer-events-auto shrink-0 rounded-md px-2 py-0.5 backdrop-blur-sm {theme === 'night' ? 'bg-black/55 text-white/90' : 'bg-white/80'}">
					© <a class="focus-ring rounded underline" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap contributors</a>, ODbL · EU-DEM
				</span>
			</div>
		{/if}
	</div>

	{#if !app.uiHidden}
		<div class="pointer-events-none fixed inset-0 z-20 flex flex-col justify-between p-2.5 sm:p-3">
			<div class="flex items-start justify-between gap-2 sm:gap-3">
				<div class="pointer-events-auto flex flex-col gap-2">
					<SystemPicker />
					{#if AiRulePanelComp}<AiRulePanelComp />{/if}
				</div>

				{#if app.lens !== 'normal'}
					<div class="panel pointer-events-auto hidden items-center gap-2.5 px-3 py-1.5 sm:flex">
						<span class="type-caption font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">
							{app.lens === 'height' ? 'Height scale' : 'Illustrative summer heat'}
						</span>
						<span class="flex items-center gap-1.5 type-caption">
							{#if app.lens === 'height'}
								<span class="size-2.5 rounded-full bg-[#246b85]"></span><span>Low</span>
								<span class="size-2.5 rounded-full bg-[#dba329]"></span><span>Mid</span>
								<span class="size-2.5 rounded-full bg-[#d1293d]"></span><span>150 m+</span>
							{:else}
								<span class="size-2.5 rounded-full bg-[#2e946b]"></span><span>Cool green</span>
								<span class="size-2.5 rounded-full bg-[#c29447]"></span><span>Stone</span>
								<span class="size-2.5 rounded-full bg-[#db3d2e]"></span><span>Hot asphalt / glass</span>
							{/if}
						</span>
						<button
							type="button"
							class="focus-ring type-caption cursor-pointer rounded px-1 font-medium text-(--ui-primary) hover:underline"
							onclick={() => (app.lens = 'normal')}
						>
							Reset
						</button>
					</div>
				{:else if !app.hasInteracted && !app.compare && app.storyIndex === null}
					<div class="panel type-label pointer-events-none hidden items-center gap-2 px-3.5 py-2 text-(--ui-muted-foreground) xl:flex">
						<span>Pick a system on the left, click any sight to learn why it exists, or press <kbd class="type-caption rounded border border-(--ui-border) px-1.5 py-0.5 font-mono text-(--ui-foreground)">C</kbd> to compare</span>
					</div>
				{/if}

				<div class="pointer-events-auto flex flex-col items-end gap-2">
					{#if app.sandboxOpen}
						<PolicySandbox />
					{:else}
						<SystemInspector />
					{/if}
				</div>
			</div>

			<div class="relative flex flex-col items-center gap-2 pb-6 sm:pb-5">
				{#if app.selectedSite}
					<div class="pointer-events-auto self-center sm:absolute sm:bottom-5 sm:left-0 sm:self-auto">
						<BuildingInspector />
					</div>
				{/if}
				<StoryBar />
				<div class="pointer-events-auto max-w-full">
					<ControlBar />
				</div>
				<div class="pointer-events-auto absolute right-0 bottom-5 hidden sm:block">
					<MapControls />
				</div>
			</div>
		</div>
		<CompareMatrixModal />
	{/if}
	<div bind:this={app.popupRoot} class="fixed top-0 left-0"></div>
</main>
