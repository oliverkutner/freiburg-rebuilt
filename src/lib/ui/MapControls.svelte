<script lang="ts">
	import House from '@lucide/svelte/icons/house';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import ZoomOut from '@lucide/svelte/icons/zoom-out';
	import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/svelte/tooltip';
	import { getApp } from '#lib/state/app.svelte.ts';

	const app = getApp();
	const actions = [
		{ label: 'Zoom in', key: '+', icon: ZoomIn, run: () => app.rig?.zoomBy(0.8) },
		{ label: 'Zoom out', key: '−', icon: ZoomOut, run: () => app.rig?.zoomBy(1.25) },
		{ label: 'Rotate left 45°', key: 'Q', icon: RotateCcw, run: () => app.rig?.snapRotate(-1) },
		{ label: 'Rotate right 45°', key: 'E', icon: RotateCw, run: () => app.rig?.snapRotate(1) },
		{ label: 'Reset overview', key: '0', icon: House, run: () => app.resetView() }
	];
</script>

<div class="panel flex flex-col gap-0.5 p-1" role="group" aria-label="Camera controls">
	{#each actions as a, i (a.label)}
		{#if i === 2 || i === 4}
			<span class="mx-1.5 my-0.5 h-px bg-(--ui-border)" aria-hidden="true"></span>
		{/if}
		<Tooltip delay={250} container={app.popupRoot}>
			<TooltipTrigger
				class="focus-ring flex size-8 items-center justify-center rounded-lg border-0 bg-transparent text-(--ui-foreground) shadow-none hover:bg-(--ui-muted)"
				aria-label={a.label}
				aria-keyshortcuts={a.key}
				onclick={a.run}
			>
				<a.icon class="size-4" aria-hidden="true" />
			</TooltipTrigger>
			<TooltipContent side="left" class="type-label">
				{a.label} <kbd class="type-caption ml-1 font-mono text-(--ui-muted-foreground)">{a.key}</kbd>
			</TooltipContent>
		</Tooltip>
	{/each}
</div>
