<script lang="ts">
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import { TODAY_ID } from '#lib/engine/engine.ts';
	import { getApp } from '#lib/state/app.svelte.ts';

	const app = getApp();

	let dragging = $state(false);
	let trackEl: HTMLDivElement | undefined = $state();

	const leftOptions = $derived([
		{ id: TODAY_ID, name: 'Freiburg today', accent: '#627280' },
		...app.systems.map((s) => ({ id: s.id, name: s.name, accent: s.accentColor }))
	]);
	const leftAccent = $derived(app.compareSystem?.accentColor ?? '#627280');
	const rightAccent = $derived(app.system?.accentColor ?? '#627280');

	function updateSplit(clientX: number) {
		if (!trackEl) return;
		const rect = trackEl.getBoundingClientRect();
		const frac = (clientX - rect.left) / Math.max(1, rect.width);
		app.split = Math.min(0.95, Math.max(0.05, frac));
	}

	function onPointerDown(e: PointerEvent) {
		if (e.button !== 0) return;
		dragging = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		updateSplit(e.clientX);
		e.stopPropagation();
	}

	function onPointerMove(e: PointerEvent) {
		if (!dragging) return;
		updateSplit(e.clientX);
		e.stopPropagation();
	}

	function onPointerUp(e: PointerEvent) {
		if (!dragging) return;
		dragging = false;
		(e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
		e.stopPropagation();
	}

	function onKeyDown(e: KeyboardEvent) {
		const step = e.shiftKey ? 0.1 : 0.03;
		if (e.key === 'ArrowLeft') {
			app.split = Math.max(0.05, app.split - step);
			e.preventDefault();
		} else if (e.key === 'ArrowRight') {
			app.split = Math.min(0.95, app.split + step);
			e.preventDefault();
		}
	}
</script>

<div bind:this={trackEl} class="pointer-events-none absolute inset-0 z-10 select-none">
	<div
		class="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.45)]"
		style:left="{app.split * 100}%"
	></div>

	<div
		role="slider"
		tabindex="0"
		aria-label="Comparison split position"
		aria-valuemin={5}
		aria-valuemax={95}
		aria-valuenow={Math.round(app.split * 100)}
		class="pointer-events-auto absolute top-1/2 flex h-11 w-7 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border border-white/80 bg-black/65 text-white shadow-lg backdrop-blur-md transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--ui-primary) {dragging ? 'scale-105 bg-black/80' : ''}"
		style:left="{app.split * 100}%"
		onpointerdown={onPointerDown}
		onpointermove={onPointerMove}
		onpointerup={onPointerUp}
		onpointercancel={onPointerUp}
		onkeydown={onKeyDown}
	>
		<GripVertical class="size-3.5" aria-hidden="true" />
	</div>

	<div
		class="pointer-events-auto absolute top-3 flex items-center gap-1.5 rounded-full bg-black/65 py-1 pr-2 pl-2.5 text-xs font-medium text-white shadow backdrop-blur-md"
		style:right="calc({(1 - app.split) * 100}% + 10px)"
	>
		<span class="size-2 shrink-0 rounded-full" style:background={leftAccent}></span>
		<label class="sr-only" for="compare-left-select">Left comparison system</label>
		<select
			id="compare-left-select"
			class="cursor-pointer bg-transparent pr-0.5 text-xs font-medium text-white outline-none"
			value={app.compareId}
			onchange={(e) => (app.compareId = e.currentTarget.value)}
		>
			{#each leftOptions as opt (opt.id)}
				<option value={opt.id} class="bg-[#1b2029] text-white">{opt.name}</option>
			{/each}
		</select>
	</div>

	<div
		class="pointer-events-none absolute top-3 flex items-center gap-1.5 rounded-full bg-black/65 px-2.5 py-1 text-xs font-medium text-white shadow backdrop-blur-md"
		style:left="calc({app.split * 100}% + 10px)"
	>
		<span class="size-2 shrink-0 rounded-full" style:background={rightAccent}></span>
		<span>{app.system?.name ?? 'Freiburg today'}</span>
	</div>
</div>
