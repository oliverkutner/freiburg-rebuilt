<script lang="ts">
	import Cloud from '@lucide/svelte/icons/cloud';
	import Columns2 from '@lucide/svelte/icons/columns-2';
	import Dices from '@lucide/svelte/icons/dices';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Film from '@lucide/svelte/icons/film';
	import Footprints from '@lucide/svelte/icons/footprints';
	import Info from '@lucide/svelte/icons/info';
	import Moon from '@lucide/svelte/icons/moon';
	import Mountain from '@lucide/svelte/icons/mountain';
	import Orbit from '@lucide/svelte/icons/orbit';
	import Plane from '@lucide/svelte/icons/plane';
	import Play from '@lucide/svelte/icons/play';
	import Scan from '@lucide/svelte/icons/scan';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Square from '@lucide/svelte/icons/square';
	import Sun from '@lucide/svelte/icons/sun';
	import Sunrise from '@lucide/svelte/icons/sunrise';
	import Tag from '@lucide/svelte/icons/tag';
	import type { Component } from 'svelte';
	import { Button } from '@ui-sdk/svelte/button';
	import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from '@ui-sdk/svelte/popover';
	import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/svelte/segmented-control';
	import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from '@ui-sdk/svelte/slider';
	import { Switch, SwitchThumb } from '@ui-sdk/svelte/switch';
	import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/svelte/tooltip';
	import { LIGHTING, type LightingId } from '#lib/scene/lighting.ts';
	import { getApp, type Aspect } from '#lib/state/app.svelte.ts';

	const app = getApp();
	const aspects: Aspect[] = ['free', '16:9', '9:16'];
	const pathIcons: Record<string, Component> = { street: Footprints, orbit: Orbit, drone: Plane, schlossberg: Mountain, overview: Scan };
	const lightIcons: Record<LightingId, Component> = { day: Sun, golden: Sunrise, overcast: Cloud, night: Moon };

	let toursOpen = $state(false);
	const activePath = $derived(app.paths.find((p) => p.id === app.playing) ?? null);
</script>

<nav class="panel flex items-center gap-1.5 px-2 py-1.5" aria-label="Scene controls">
	{#if activePath}
		<Button
			class="h-7 gap-1.5 px-2.5 text-xs"
			data-active=""
			aria-label="Stop {activePath.label} tour"
			onclick={() => (app.playing = null)}
		>
			<Square class="size-3 fill-current" aria-hidden="true" />
			<span>{activePath.label.split(' · ')[0]}</span>
		</Button>
	{:else}
		<Popover bind:open={toursOpen}>
			<PopoverTrigger class="h-7 gap-1.5 px-2.5 text-xs" aria-label="Camera tours">
				<Play class="size-3.5" aria-hidden="true" />
				<span>Tours</span>
			</PopoverTrigger>
			<PopoverContent side="top" align="start" sideOffset={10} class="w-60 p-2.5">
				<PopoverTitle class="px-1.5 pb-1 text-xs font-semibold">Camera tours</PopoverTitle>
				<div class="flex flex-col gap-0.5">
					{#each app.paths as p, i (p.id)}
						{@const Icon = pathIcons[p.id] ?? Scan}
						<button
							type="button"
							class="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-(--ui-muted)"
							onclick={() => {
								app.playing = p.id;
								toursOpen = false;
							}}
						>
							<span class="flex items-center gap-2 font-medium">
								<Icon class="size-3.5 text-(--ui-muted-foreground)" aria-hidden="true" />
								{p.label.split(' · ')[0]}
							</span>
							<span class="flex items-center gap-1.5 text-[11px] text-(--ui-muted-foreground) tabular-nums">
								{p.duration}s
								<kbd class="rounded border border-(--ui-border) px-1 font-mono text-[10px]">{i + 1}</kbd>
							</span>
						</button>
					{/each}
				</div>
			</PopoverContent>
		</Popover>
	{/if}

	<span class="mx-0.5 h-4 w-px bg-(--ui-border)" aria-hidden="true"></span>

	<SegmentedControl
		value={app.lighting}
		onValueChange={(v) => v && (app.lighting = v as LightingId)}
		aria-label="Lighting"
		class="h-7"
	>
		<SegmentedControlIndicator />
		{#each Object.values(LIGHTING) as l (l.id)}
			{@const Icon = lightIcons[l.id]}
			<Tooltip delay={250}>
				<TooltipTrigger>
					{#snippet render({ props })}
						<SegmentedControlItem {...props} value={l.id} class="h-6 px-2 text-xs" aria-label="{l.label} lighting">
							<Icon class="size-3.5" aria-hidden="true" />
						</SegmentedControlItem>
					{/snippet}
				</TooltipTrigger>
				<TooltipContent side="top" class="text-xs">{l.label}</TooltipContent>
			</Tooltip>
		{/each}
	</SegmentedControl>

	<span class="mx-0.5 h-4 w-px bg-(--ui-border)" aria-hidden="true"></span>

	<Tooltip delay={250}>
		<TooltipTrigger>
			{#snippet render({ props })}
				<Button
					{...props}
					class="h-7 gap-1.5 px-2.5 text-xs"
					data-active={app.compare || undefined}
					aria-pressed={app.compare}
					aria-keyshortcuts="c"
					onclick={() => {
						app.compare = !app.compare;
						app.hasInteracted = true;
					}}
				>
					<Columns2 class="size-3.5" aria-hidden="true" />
					<span>Compare</span>
				</Button>
			{/snippet}
		</TooltipTrigger>
		<TooltipContent side="top" class="text-xs">Split comparison <kbd class="ml-1 font-mono text-(--ui-muted-foreground)">C</kbd></TooltipContent>
	</Tooltip>

	<Tooltip delay={250}>
		<TooltipTrigger>
			{#snippet render({ props })}
				<Button
					{...props}
					class="h-7 gap-1.5 px-2.5 text-xs"
					data-active={app.labels || undefined}
					aria-pressed={app.labels}
					aria-keyshortcuts="l"
					onclick={() => (app.labels = !app.labels)}
				>
					<Tag class="size-3.5" aria-hidden="true" />
					<span class="hidden sm:inline">Labels</span>
				</Button>
			{/snippet}
		</TooltipTrigger>
		<TooltipContent side="top" class="text-xs">Toggle place labels <kbd class="ml-1 font-mono text-(--ui-muted-foreground)">L</kbd></TooltipContent>
	</Tooltip>

	<span class="mx-0.5 h-4 w-px bg-(--ui-border)" aria-hidden="true"></span>

	<Popover>
		<PopoverTrigger class="h-7 gap-1.5 px-2.5 text-xs" aria-label="Studio and filming settings">
			<Film class="size-3.5" aria-hidden="true" />
			<span class="hidden sm:inline">Studio</span>
		</PopoverTrigger>
		<PopoverContent side="top" align="end" sideOffset={10} class="flex w-72 flex-col gap-3 p-3.5">
			<div class="flex items-center justify-between">
				<PopoverTitle class="text-xs font-semibold">Studio & filming</PopoverTitle>
				<span class="font-mono text-[11px] text-(--ui-muted-foreground) tabular-nums">{app.fps} fps</span>
			</div>

			<div class="flex flex-col gap-1.5">
				<span class="text-[11px] font-medium text-(--ui-muted-foreground)">Aspect frame</span>
				<SegmentedControl value={app.aspect} onValueChange={(v) => v && (app.aspect = v as Aspect)} aria-label="Frame aspect">
					<SegmentedControlIndicator />
					{#each aspects as a (a)}
						<SegmentedControlItem value={a} class="flex-1 text-xs tabular-nums">{a === 'free' ? 'Free' : a}</SegmentedControlItem>
					{/each}
				</SegmentedControl>
			</div>

			<div class="flex flex-col gap-1.5">
				<div class="flex items-center justify-between text-[11px]">
					<span class="font-medium text-(--ui-muted-foreground)">Atmospheric fog</span>
					<span class="font-mono text-(--ui-muted-foreground) tabular-nums">{Math.round(app.fog * 100)}%</span>
				</div>
				<Slider min={0} max={1} step={0.05} value={app.fog} onValueChange={(v) => (app.fog = v as number)}>
					<SliderControl>
						<SliderTrack>
							<SliderIndicator />
							<SliderThumb aria-label="Atmospheric fog" />
						</SliderTrack>
					</SliderControl>
				</Slider>
			</div>

			<div class="flex flex-col gap-2 border-t border-(--ui-border) pt-2.5 text-xs">
				<label class="flex cursor-pointer items-center justify-between">
					<span class="flex items-center gap-1.5"><Sparkles class="size-3.5 text-(--ui-muted-foreground)" aria-hidden="true" />High quality (AO + SMAA)</span>
					<Switch bind:checked={app.hq}><SwitchThumb /></Switch>
				</label>
				<label class="flex cursor-pointer items-center justify-between">
					<span>Safe-area guides</span>
					<Switch bind:checked={app.safeArea}><SwitchThumb /></Switch>
				</label>
			</div>

			<div class="flex items-center justify-between gap-2 border-t border-(--ui-border) pt-2.5">
				<Button class="h-7 gap-1.5 px-2.5 text-xs" onclick={() => app.seed++} aria-label="New random seed, current seed {app.seed}">
					<Dices class="size-3.5" aria-hidden="true" />
					<span>Seed <span class="font-mono tabular-nums">#{app.seed}</span></span>
				</Button>
				<Button class="h-7 gap-1.5 px-2.5 text-xs" onclick={() => (app.uiHidden = true)}>
					<EyeOff class="size-3.5" aria-hidden="true" />
					<span>Hide UI <kbd class="ml-0.5 font-mono text-[10px] text-(--ui-muted-foreground)">H</kbd></span>
				</Button>
			</div>
		</PopoverContent>
	</Popover>

	<Popover>
		<PopoverTrigger class="flex size-7 items-center justify-center px-0 text-xs" aria-label="Controls and shortcuts">
			<Info class="size-3.5" aria-hidden="true" />
		</PopoverTrigger>
		<PopoverContent side="top" align="end" sideOffset={10} class="flex w-72 flex-col gap-2.5 p-3.5">
			<PopoverTitle class="text-xs font-semibold">Navigation & shortcuts</PopoverTitle>
			<PopoverDescription class="text-[11px] leading-relaxed text-(--ui-muted-foreground)">
				Drag to pan · right-drag or ⌥-drag to rotate · scroll or pinch to zoom · click any map label to fly there.
			</PopoverDescription>
			<dl class="grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 border-t border-(--ui-border) pt-2 text-[11px]">
				<dt><kbd class="rounded border border-(--ui-border) px-1.5 py-0.5 font-mono text-[10px]">← →</kbd></dt>
				<dd>Switch political system</dd>
				<dt><kbd class="rounded border border-(--ui-border) px-1.5 py-0.5 font-mono text-[10px]">C</kbd></dt>
				<dd>Toggle split comparison</dd>
				<dt><kbd class="rounded border border-(--ui-border) px-1.5 py-0.5 font-mono text-[10px]">Q / E</kbd></dt>
				<dd>Rotate camera 45°</dd>
				<dt><kbd class="rounded border border-(--ui-border) px-1.5 py-0.5 font-mono text-[10px]">+ / −</kbd></dt>
				<dd>Zoom in or out</dd>
				<dt><kbd class="rounded border border-(--ui-border) px-1.5 py-0.5 font-mono text-[10px]">0</kbd></dt>
				<dd>Reset overview</dd>
				<dt><kbd class="rounded border border-(--ui-border) px-1.5 py-0.5 font-mono text-[10px]">1–5</kbd></dt>
				<dd>Start camera tour (Esc stops)</dd>
				<dt><kbd class="rounded border border-(--ui-border) px-1.5 py-0.5 font-mono text-[10px]">H</kbd></dt>
				<dd>Hide UI (Shift+H hides caption)</dd>
			</dl>
		</PopoverContent>
	</Popover>
</nav>
