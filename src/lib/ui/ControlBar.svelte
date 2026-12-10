<script lang="ts">
	import BookOpen from '@lucide/svelte/icons/book-open';
	import Camera from '@lucide/svelte/icons/camera';
	import CircleDot from '@lucide/svelte/icons/circle-dot';
	import Cloud from '@lucide/svelte/icons/cloud';
	import CloudRain from '@lucide/svelte/icons/cloud-rain';
	import Columns2 from '@lucide/svelte/icons/columns-2';
	import Dices from '@lucide/svelte/icons/dices';
	import Eye from '@lucide/svelte/icons/eye';
	import EyeOff from '@lucide/svelte/icons/eye-off';
	import Film from '@lucide/svelte/icons/film';
	import Footprints from '@lucide/svelte/icons/footprints';
	import Info from '@lucide/svelte/icons/info';
	import Layers from '@lucide/svelte/icons/layers';
	import Moon from '@lucide/svelte/icons/moon';
	import Mountain from '@lucide/svelte/icons/mountain';
	import Orbit from '@lucide/svelte/icons/orbit';
	import Plane from '@lucide/svelte/icons/plane';
	import Play from '@lucide/svelte/icons/play';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import Scan from '@lucide/svelte/icons/scan';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import Snowflake from '@lucide/svelte/icons/snowflake';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Square from '@lucide/svelte/icons/square';
	import Sun from '@lucide/svelte/icons/sun';
	import Sunrise from '@lucide/svelte/icons/sunrise';
	import Table2 from '@lucide/svelte/icons/table-2';
	import Tag from '@lucide/svelte/icons/tag';
	import Volume2 from '@lucide/svelte/icons/volume-2';
	import VolumeX from '@lucide/svelte/icons/volume-x';
	import type { Component } from 'svelte';
	import { Button } from '@ui-sdk/svelte/button';
	import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from '@ui-sdk/svelte/popover';
	import { SegmentedControl, SegmentedControlIndicator, SegmentedControlItem } from '@ui-sdk/svelte/segmented-control';
	import { Slider, SliderControl, SliderIndicator, SliderThumb, SliderTrack } from '@ui-sdk/svelte/slider';
	import { Switch, SwitchThumb } from '@ui-sdk/svelte/switch';
	import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/svelte/tooltip';
	import type { DataLens } from '#lib/scene/facade.ts';
	import { LIGHTING, type LightingId } from '#lib/scene/lighting.ts';
	import type { SeasonId, WeatherId } from '#lib/scene/weather.ts';
	import { getApp, type Aspect } from '#lib/state/app.svelte.ts';
	import { STORY_CHAPTERS } from '#lib/state/story.ts';

	const app = getApp();
	const aspects: Aspect[] = ['free', '16:9', '9:16'];
	const seasons: { id: SeasonId; label: string }[] = [
		{ id: 'spring', label: 'Spring' },
		{ id: 'summer', label: 'Summer' },
		{ id: 'autumn', label: 'Autumn' },
		{ id: 'winter', label: 'Winter' }
	];
	const weathers: { id: WeatherId; label: string; icon: Component }[] = [
		{ id: 'clear', label: 'Clear', icon: Sun },
		{ id: 'rain', label: 'Rain', icon: CloudRain },
		{ id: 'snow', label: 'Snow', icon: Snowflake }
	];
	const lenses: { id: DataLens; label: string }[] = [
		{ id: 'normal', label: 'Model' },
		{ id: 'diff', label: 'Diff' },
		{ id: 'height', label: 'Height' },
		{ id: 'parks', label: 'Parks' }
	];
	const pathIcons: Record<string, Component> = { street: Footprints, orbit: Orbit, drone: Plane, schlossberg: Mountain, overview: Scan };
	const lightIcons: Record<LightingId, Component> = { day: Sun, golden: Sunrise, overcast: Cloud, night: Moon };

	let toursOpen = $state(false);
	const activePath = $derived(app.paths.find((p) => p.id === app.playing) ?? null);
	const fmtRec = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
</script>

<nav class="panel flex max-w-[calc(100vw-1rem)] items-center gap-1 overflow-x-auto p-1.5 sm:gap-1.5" aria-label="Scene controls">
	{#if activePath}
		<Button
			class="type-label h-8 shrink-0 gap-1.5 px-2.5 font-medium"
			data-active=""
			aria-label="Stop {activePath.label} tour"
			onclick={() => (app.playing = null)}
		>
			<Square class="size-3.5 fill-current" aria-hidden="true" />
			<span>{activePath.label.split(' · ')[0]}</span>
		</Button>
	{:else}
		<Popover bind:open={toursOpen} container={app.popupRoot}>
			<PopoverTrigger class="type-label h-8 shrink-0 gap-1.5 px-2.5 font-medium" aria-label="Camera, street and story tours">
				<Play class="size-3.5" aria-hidden="true" />
				<span class="hidden sm:inline">Tours</span>
			</PopoverTrigger>
			<PopoverContent side="top" align="start" sideOffset={10} class="w-[min(18rem,calc(100vw-1.5rem))] p-2.5">
				<PopoverTitle class="type-label px-2 pb-1.5 font-semibold">Guided story</PopoverTitle>
				<button
					type="button"
					class="focus-ring type-label mb-2 flex h-9 w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-(--ui-border) bg-(--ui-muted) px-2.5 text-left font-medium transition-colors hover:border-(--ui-primary)"
					onclick={() => {
						app.startStory(0);
						toursOpen = false;
					}}
				>
					<span class="flex items-center gap-2">
						<BookOpen class="size-3.5 text-(--ui-primary)" aria-hidden="true" />
						{STORY_CHAPTERS.length}-stop narrated tour
					</span>
					<span class="type-caption text-(--ui-muted-foreground)">~{Math.round(STORY_CHAPTERS.reduce((t, c) => t + c.duration, 0))} s</span>
				</button>

				<div class="type-caption px-2 pb-1 font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Street-level scale</div>
				<div class="mb-2 grid grid-cols-2 gap-1">
					<button
						type="button"
						class="focus-ring type-caption flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-(--ui-border) bg-(--ui-background) px-2 font-medium hover:bg-(--ui-muted)"
						onclick={() => {
							app.flyStreetLevel('kjs');
							toursOpen = false;
						}}
					>
						<Eye class="size-3.5 text-(--ui-muted-foreground)" aria-hidden="true" />Kaiser-Joseph-Str.
					</button>
					<button
						type="button"
						class="focus-ring type-caption flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-(--ui-border) bg-(--ui-background) px-2 font-medium hover:bg-(--ui-muted)"
						onclick={() => {
							app.flyStreetLevel('muenster');
							toursOpen = false;
						}}
					>
						<Eye class="size-3.5 text-(--ui-muted-foreground)" aria-hidden="true" />Münsterplatz
					</button>
				</div>

				<div class="type-caption px-2 pb-1 font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Camera flights</div>
				<div class="flex flex-col gap-0.5">
					{#each app.paths as p, i (p.id)}
						{@const Icon = pathIcons[p.id] ?? Scan}
						<button
							type="button"
							class="focus-ring type-label flex h-8 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 text-left transition-colors hover:bg-(--ui-muted)"
							onclick={() => {
								app.stopStory();
								app.playing = p.id;
								toursOpen = false;
							}}
						>
							<span class="flex items-center gap-2 font-medium">
								<Icon class="size-3.5 text-(--ui-muted-foreground)" aria-hidden="true" />
								{p.label.split(' · ')[0]}
							</span>
							<span class="type-caption flex items-center gap-1.5 text-(--ui-muted-foreground) tabular-nums">
								{p.duration}s
								<kbd class="rounded border border-(--ui-border) px-1 font-mono">{i + 1}</kbd>
							</span>
						</button>
					{/each}
				</div>
			</PopoverContent>
		</Popover>
	{/if}

	<span class="mx-0.5 h-5 w-px shrink-0 bg-(--ui-border)" aria-hidden="true"></span>

	<SegmentedControl
		value={app.lighting}
		onValueChange={(v) => {
			if (!v) return;
			app.timeSweep = false;
			app.lighting = v as LightingId;
		}}
		aria-label="Lighting"
		class="h-8 shrink-0"
	>
		<SegmentedControlIndicator />
		{#each Object.values(LIGHTING) as l (l.id)}
			{@const Icon = lightIcons[l.id]}
			<Tooltip delay={250} container={app.popupRoot}>
				<TooltipTrigger>
					{#snippet render({ props })}
						<SegmentedControlItem {...props} value={l.id} class="h-7 px-2 sm:px-2.5" aria-label="{l.label} lighting">
							<Icon class="size-4" aria-hidden="true" />
						</SegmentedControlItem>
					{/snippet}
				</TooltipTrigger>
				<TooltipContent side="top" class="type-label">{l.label}</TooltipContent>
			</Tooltip>
		{/each}
	</SegmentedControl>

	<span class="mx-0.5 h-5 w-px shrink-0 bg-(--ui-border)" aria-hidden="true"></span>

	<Tooltip delay={250} container={app.popupRoot}>
		<TooltipTrigger>
			{#snippet render({ props })}
				<Button
					{...props}
					class="type-label h-8 shrink-0 gap-1.5 px-2 font-medium sm:px-2.5"
					data-active={app.compare || undefined}
					aria-pressed={app.compare}
					aria-keyshortcuts="c"
					aria-label="Split comparison"
					onclick={() => {
						app.compare = !app.compare;
						app.hasInteracted = true;
					}}
				>
					<Columns2 class="size-3.5" aria-hidden="true" />
					<span class="hidden sm:inline">Compare</span>
				</Button>
			{/snippet}
		</TooltipTrigger>
		<TooltipContent side="top" class="type-label">Split comparison <kbd class="ml-1 font-mono text-(--ui-muted-foreground)">C</kbd></TooltipContent>
	</Tooltip>

	<Tooltip delay={250} container={app.popupRoot}>
		<TooltipTrigger>
			{#snippet render({ props })}
				<Button
					{...props}
					class="type-label h-8 shrink-0 gap-1.5 px-2 font-medium sm:px-2.5"
					data-active={app.matrixOpen || undefined}
					aria-label="Compare all {app.scenarioCount} scenarios"
					onclick={() => (app.matrixOpen = !app.matrixOpen)}
				>
					<Table2 class="size-3.5" aria-hidden="true" />
					<span class="hidden lg:inline">Matrix</span>
				</Button>
			{/snippet}
		</TooltipTrigger>
		<TooltipContent side="top" class="type-label">Compare all {app.scenarioCount} scenarios</TooltipContent>
	</Tooltip>

	<Tooltip delay={250} container={app.popupRoot}>
		<TooltipTrigger>
			{#snippet render({ props })}
				<Button
					{...props}
					class="type-label h-8 shrink-0 gap-1.5 px-2 font-medium sm:px-2.5"
					data-active={app.sandboxOpen || undefined}
					aria-pressed={app.sandboxOpen}
					aria-label="Live rule sandbox"
					onclick={() => {
						app.openSandbox(!app.sandboxOpen);
						app.hasInteracted = true;
					}}
				>
					<SlidersHorizontal class="size-3.5" aria-hidden="true" />
					<span class="hidden md:inline">Sandbox</span>
				</Button>
			{/snippet}
		</TooltipTrigger>
		<TooltipContent side="top" class="type-label">Live rule sandbox</TooltipContent>
	</Tooltip>

	<Tooltip delay={250} container={app.popupRoot}>
		<TooltipTrigger>
			{#snippet render({ props })}
				<Button
					{...props}
					class="type-label h-8 shrink-0 gap-1.5 px-2 font-medium sm:px-2.5"
					data-active={app.labels || undefined}
					aria-pressed={app.labels}
					aria-keyshortcuts="l"
					aria-label="Toggle place labels"
					onclick={() => (app.labels = !app.labels)}
				>
					<Tag class="size-3.5" aria-hidden="true" />
					<span class="hidden lg:inline">Labels</span>
				</Button>
			{/snippet}
		</TooltipTrigger>
		<TooltipContent side="top" class="type-label">Toggle place labels <kbd class="ml-1 font-mono text-(--ui-muted-foreground)">L</kbd></TooltipContent>
	</Tooltip>

	<Tooltip delay={250} container={app.popupRoot}>
		<TooltipTrigger>
			{#snippet render({ props })}
				<Button
					{...props}
					class="flex size-8 shrink-0 items-center justify-center px-0"
					data-active={app.soundOn || undefined}
					aria-pressed={app.soundOn}
					aria-label={app.soundOn ? 'Mute ambient city soundscape' : 'Enable ambient city soundscape'}
					onclick={() => app.toggleSound()}
				>
					{#if app.soundOn}
						<Volume2 class="size-4" aria-hidden="true" />
					{:else}
						<VolumeX class="size-4 text-(--ui-muted-foreground)" aria-hidden="true" />
					{/if}
				</Button>
			{/snippet}
		</TooltipTrigger>
		<TooltipContent side="top" class="type-label">{app.soundOn ? 'Mute city ambience' : 'Adaptive city soundscape'}</TooltipContent>
	</Tooltip>

	<span class="mx-0.5 h-5 w-px shrink-0 bg-(--ui-border)" aria-hidden="true"></span>

	{#if app.recording}
		<Button
			class="type-label h-8 shrink-0 gap-1.5 px-2.5 font-mono font-semibold text-(--ui-danger)"
			aria-label="Stop recording video"
			onclick={() => app.toggleRecording()}
		>
			<CircleDot class="size-3.5 animate-pulse" aria-hidden="true" />
			<span>{fmtRec(app.recordingSeconds)}</span>
		</Button>
	{/if}

	<Popover container={app.popupRoot}>
		<PopoverTrigger
			class="type-label h-8 shrink-0 gap-1.5 px-2 font-medium sm:px-2.5"
			data-active={app.lens !== 'normal' || app.weather !== 'clear' || app.season !== 'summer' ? '' : undefined}
			aria-label="Studio, weather and data lenses"
		>
			<Film class="size-3.5" aria-hidden="true" />
			<span class="hidden sm:inline">Studio</span>
		</PopoverTrigger>
		<PopoverContent side="top" align="end" sideOffset={10} class="flex max-h-[75dvh] w-[min(21rem,calc(100vw-1.5rem))] flex-col gap-3 overflow-y-auto p-3.5">
			<div class="flex items-center justify-between">
				<PopoverTitle class="type-body font-semibold">Atmosphere, lens & filming</PopoverTitle>
				<span class="type-caption font-mono text-(--ui-muted-foreground) tabular-nums">{app.fps} fps</span>
			</div>

			<div class="flex flex-col gap-1.5">
				<span class="type-label flex items-center gap-1.5 font-medium text-(--ui-muted-foreground)">
					<Layers class="size-3.5" aria-hidden="true" />3D Data lens
				</span>
				<SegmentedControl value={app.lens} onValueChange={(v) => v && (app.lens = v as DataLens)} aria-label="3D data lens">
					<SegmentedControlIndicator />
					{#each lenses as ln (ln.id)}
						<SegmentedControlItem value={ln.id} class="type-caption flex-1 px-1.5 font-medium">{ln.label}</SegmentedControlItem>
					{/each}
				</SegmentedControl>
			</div>

			<div class="flex flex-col gap-1.5">
				<span class="type-label font-medium text-(--ui-muted-foreground)">Season</span>
				<SegmentedControl value={app.season} onValueChange={(v) => v && (app.season = v as SeasonId)} aria-label="Season">
					<SegmentedControlIndicator />
					{#each seasons as s (s.id)}
						<SegmentedControlItem value={s.id} class="type-caption flex-1 px-1.5 font-medium">{s.label}</SegmentedControlItem>
					{/each}
				</SegmentedControl>
			</div>

			<div class="flex flex-col gap-1.5">
				<span class="type-label font-medium text-(--ui-muted-foreground)">Precipitation</span>
				<SegmentedControl value={app.weather} onValueChange={(v) => v && (app.weather = v as WeatherId)} aria-label="Precipitation">
					<SegmentedControlIndicator />
					{#each weathers as w (w.id)}
						{@const WIcon = w.icon}
						<SegmentedControlItem value={w.id} class="type-label flex flex-1 items-center justify-center gap-1">
							<WIcon class="size-3.5" aria-hidden="true" />{w.label}
						</SegmentedControlItem>
					{/each}
				</SegmentedControl>
			</div>

			<div class="flex flex-col gap-1.5">
				<div class="type-label flex items-center justify-between">
					<span class="flex items-center gap-1.5 font-medium text-(--ui-muted-foreground)">
						<Volume2 class="size-3.5" aria-hidden="true" />Soundscape volume
					</span>
					<span class="font-mono text-(--ui-muted-foreground) tabular-nums">
						{app.soundOn ? `${Math.round(app.soundVolume * 100)}%` : 'Muted'}
					</span>
				</div>
				<Slider min={0} max={1} step={0.05} value={app.soundVolume} onValueChange={(v) => app.setSoundVolume(v as number)}>
					<SliderControl>
						<SliderTrack>
							<SliderIndicator />
							<SliderThumb aria-label="Soundscape volume" />
						</SliderTrack>
					</SliderControl>
				</Slider>
			</div>

			<div class="grid grid-cols-2 gap-1.5 border-t border-(--ui-border) pt-2.5">
				<Button class="type-label h-8 gap-1.5 px-2.5" onclick={() => app.downloadSnapshot()}>
					<Camera class="size-3.5" aria-hidden="true" />
					<span>PNG photo</span>
				</Button>
				<Button
					class="type-label h-8 gap-1.5 px-2.5"
					data-active={app.recording || undefined}
					onclick={() => app.toggleRecording()}
				>
					<CircleDot class="size-3.5 {app.recording ? 'animate-pulse text-(--ui-danger)' : ''}" aria-hidden="true" />
					<span>{app.recording ? `Stop ${fmtRec(app.recordingSeconds)}` : 'Record video'}</span>
				</Button>
			</div>

			<div class="flex flex-col gap-1.5">
				<span class="type-label font-medium text-(--ui-muted-foreground)">Aspect frame</span>
				<SegmentedControl value={app.aspect} onValueChange={(v) => v && (app.aspect = v as Aspect)} aria-label="Frame aspect">
					<SegmentedControlIndicator />
					{#each aspects as a (a)}
						<SegmentedControlItem value={a} class="type-label flex-1 tabular-nums">{a === 'free' ? 'Free' : a}</SegmentedControlItem>
					{/each}
				</SegmentedControl>
			</div>

			<div class="flex flex-col gap-1.5">
				<div class="type-label flex items-center justify-between">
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

			<div class="type-label flex flex-col gap-2.5 border-t border-(--ui-border) pt-2.5">
				<label class="flex cursor-pointer items-center justify-between">
					<span class="flex items-center gap-1.5"><Sunrise class="size-3.5 text-(--ui-muted-foreground)" aria-hidden="true" />Time-of-day sweep</span>
					<Switch bind:checked={app.timeSweep}><SwitchThumb /></Switch>
				</label>
				<label class="flex cursor-pointer items-center justify-between">
					<span class="flex items-center gap-1.5"><RefreshCw class="size-3.5 text-(--ui-muted-foreground)" aria-hidden="true" />Auto-cycle systems (6s)</span>
					<Switch checked={app.autoCycle} onCheckedChange={(v) => app.setAutoCycle(v)}><SwitchThumb /></Switch>
				</label>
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
				<Button class="type-label h-8 gap-1.5 px-2.5" onclick={() => app.seed++} aria-label="New random seed, current seed {app.seed}">
					<Dices class="size-3.5" aria-hidden="true" />
					<span>Seed <span class="font-mono tabular-nums">#{app.seed}</span></span>
				</Button>
				<Button class="type-label h-8 gap-1.5 px-2.5" onclick={() => (app.uiHidden = true)}>
					<EyeOff class="size-3.5" aria-hidden="true" />
					<span>Hide UI <kbd class="type-caption ml-0.5 font-mono text-(--ui-muted-foreground)">H</kbd></span>
				</Button>
			</div>
		</PopoverContent>
	</Popover>

	<Popover container={app.popupRoot}>
		<PopoverTrigger class="flex size-8 shrink-0 items-center justify-center px-0" aria-label="Controls and shortcuts">
			<Info class="size-4" aria-hidden="true" />
		</PopoverTrigger>
		<PopoverContent side="top" align="end" sideOffset={10} class="flex w-[min(19rem,calc(100vw-1.5rem))] flex-col gap-2.5 p-3.5">
			<PopoverTitle class="type-body font-semibold">Navigation & shortcuts</PopoverTitle>
			<PopoverDescription class="type-label text-(--ui-muted-foreground)">
				Click a system's signature sight to read why it exists · drag to pan · right-drag or ⌥-drag to rotate · scroll or pinch to zoom.
			</PopoverDescription>
			<dl class="type-label grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 border-t border-(--ui-border) pt-2">
				<dt><kbd class="type-caption rounded border border-(--ui-border) px-1.5 py-0.5 font-mono">← →</kbd></dt>
				<dd>Switch political system</dd>
				<dt><kbd class="type-caption rounded border border-(--ui-border) px-1.5 py-0.5 font-mono">C</kbd></dt>
				<dd>Toggle split comparison</dd>
				<dt><kbd class="type-caption rounded border border-(--ui-border) px-1.5 py-0.5 font-mono">Q / E</kbd></dt>
				<dd>Rotate camera 45°</dd>
				<dt><kbd class="type-caption rounded border border-(--ui-border) px-1.5 py-0.5 font-mono">+ / −</kbd></dt>
				<dd>Zoom in or out</dd>
				<dt><kbd class="type-caption rounded border border-(--ui-border) px-1.5 py-0.5 font-mono">0</kbd></dt>
				<dd>Reset overview</dd>
				<dt><kbd class="type-caption rounded border border-(--ui-border) px-1.5 py-0.5 font-mono">1–5</kbd></dt>
				<dd>Start camera tour (Esc stops)</dd>
				<dt><kbd class="type-caption rounded border border-(--ui-border) px-1.5 py-0.5 font-mono">H</kbd></dt>
				<dd>Hide UI (Shift+H hides caption)</dd>
			</dl>
		</PopoverContent>
	</Popover>
</nav>
