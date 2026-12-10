<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Compass from '@lucide/svelte/icons/compass';
	import Info from '@lucide/svelte/icons/info';
	import MapPin from '@lucide/svelte/icons/map-pin';
	import PanelRightClose from '@lucide/svelte/icons/panel-right-close';
	import PanelRightOpen from '@lucide/svelte/icons/panel-right-open';
	import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/svelte/collapsible';
	import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/svelte/tooltip';
	import { TODAY_ID } from '#lib/engine/engine.ts';
	import { getApp } from '#lib/state/app.svelte.ts';

	const app = getApp();

	const featureMeta: Record<string, { label: string; target: () => [number, number, number] }> = {
		'parade-boulevard': { label: 'Parade boulevard', target: () => [20, 40, 340] },
		'palace-axis': {
			label: 'Palace & garden axis',
			target: () => {
				const c = app.universe.features['palace-axis']?.clear[0]?.c;
				return c ? [c[0], c[1] - 40, 460] : [232, -260, 460];
			}
		},
		megaproject: {
			label: 'Supertall megaproject',
			target: () => {
				const c = app.universe.features.megaproject?.clear[0]?.c;
				return c ? [c[0], c[1], 460] : [-120, -40, 460];
			}
		},
		'skyline-cluster': {
			label: 'High-rise cluster',
			target: () => {
				const c = app.universe.features['skyline-cluster']?.clear[0]?.c;
				return c ? [c[0], c[1], 520] : [-250, -60, 520];
			}
		},
		'green-corridors': { label: 'Green corridors', target: () => [110, 80, 360] }
	};

	const quickPlaces = [
		{ name: 'Münster', x: 232, z: -72, h: 250 },
		{ name: 'Hauptbahnhof', x: -570, z: -339, h: 360 },
		{ name: 'Schlossberg', x: 740, z: -40, h: 480 }
	];

	const accent = $derived(app.system?.accentColor ?? '#627280');
	const compareBaseline = $derived(app.compare ? app.compareState : app.today);
	const comparingToDifferent = $derived(
		app.compare ? app.compareId !== app.systemId : app.systemId !== TODAY_ID
	);

	const rows = $derived.by(() => {
		const cur = app.current.metrics;
		const base = compareBaseline.metrics;
		return (Object.keys(cur) as (keyof typeof cur)[]).map((key) => {
			const delta =
				!comparingToDifferent || base[key].value === 0
					? null
					: (cur[key].value - base[key].value) / Math.abs(base[key].value);
			return { key, ...cur[key], delta };
		});
	});

	const ruleTags = $derived.by(() => {
		const s = app.system;
		if (!s) return ['Pedestrian Altstadt', 'Tram network', 'Protected heritage'];
		const tags: string[] = [];
		const rp = s.roadPolicy;
		tags.push(rp.carLanes === 0 ? 'Car-free streets' : `${rp.carLanes}-lane main roads`);
		tags.push(rp.tramKept ? 'Trams kept' : 'No trams');
		tags.push(rp.pedestrianZones ? 'Pedestrian core' : 'Cars in centre');
		if (s.publicSpaceSurveillance >= 0.6) tags.push('Heavy surveillance');
		else if (s.publicSpaceSurveillance <= 0.15) tags.push('Low surveillance');
		for (const [k, fate] of Object.entries(s.landmarkFate)) {
			if (fate === 'demolished') tags.push(`${k[0].toUpperCase()}${k.slice(1)} demolished`);
			else if (fate === 'centerpiece') tags.push(`${k[0].toUpperCase()}${k.slice(1)} centrepiece`);
		}
		return tags.slice(0, 5);
	});

	const fmtDelta = (d: number) => `${d > 0 ? '+' : ''}${Math.round(d * 100)}%`;

	function deltaTone(key: string, d: number) {
		const goodUp = key === 'greenShare' || key === 'historicKept';
		const goodDown = key === 'carSpace' || key === 'walkToPark';
		if (goodUp) return d > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400';
		if (goodDown) return d < 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400';
		return 'text-(--ui-muted-foreground)';
	}
</script>

{#if app.inspectorOpen}
	<aside
		class="panel flex max-h-[calc(100vh-8.5rem)] w-80 flex-col overflow-hidden"
		style:border-top="3px solid {accent}"
		aria-label="System inspector"
	>
		<div class="flex items-start justify-between gap-2 px-3.5 pt-3 pb-2">
			<div class="min-w-0">
				<h2 class="truncate text-sm font-semibold tracking-tight">{app.system?.name ?? 'Freiburg today'}</h2>
				<p class="truncate text-[11px] text-(--ui-muted-foreground)">
					{app.system
						? `Precedent: ${app.system.realWorldPrecedent}`
						: `${app.todayBuildingCount.toLocaleString()} buildings · Altstadt, Bahnhof & Schlossberg`}
				</p>
			</div>
			<Tooltip delay={250}>
				<TooltipTrigger
					class="flex size-6 shrink-0 items-center justify-center rounded-md border-0 bg-transparent text-(--ui-muted-foreground) shadow-none hover:bg-(--ui-muted) hover:text-(--ui-foreground)"
					aria-label="Hide inspector"
					onclick={() => (app.inspectorOpen = false)}
				>
					<PanelRightClose class="size-3.5" aria-hidden="true" />
				</TooltipTrigger>
				<TooltipContent side="left" class="text-xs">Collapse inspector</TooltipContent>
			</Tooltip>
		</div>

		<div class="flex flex-col gap-3 overflow-y-auto px-3.5 pb-3">
			<div class="flex flex-wrap gap-1">
				{#each ruleTags as tag (tag)}
					<span class="chip rounded-md px-1.5 py-0.5 text-[10.5px] font-medium leading-tight">{tag}</span>
				{/each}
			</div>

			{#if app.system && app.system.signatureFeatures.length > 0}
				<div class="flex flex-wrap items-center gap-1.5">
					<span class="text-[10.5px] font-medium text-(--ui-muted-foreground)">Inspect:</span>
					{#each app.system.signatureFeatures as fid (fid)}
						{@const fm = featureMeta[fid]}
						{#if fm}
							<button
								type="button"
								class="inline-flex cursor-pointer items-center gap-1 rounded-full border border-(--ui-border) bg-(--ui-background) px-2 py-0.5 text-[11px] font-medium transition-colors hover:border-(--ui-primary) hover:text-(--ui-primary) active:scale-[0.97]"
								onclick={() => {
									const [x, z, h] = fm.target();
									app.flyTo(x, z, h);
								}}
							>
								<Compass class="size-3 shrink-0" style="color: {accent}" aria-hidden="true" />{fm.label}
							</button>
						{/if}
					{/each}
				</div>
			{:else if !app.system}
				<div class="flex flex-wrap items-center gap-1.5">
					<span class="text-[10.5px] font-medium text-(--ui-muted-foreground)">Jump to:</span>
					{#each quickPlaces as qp (qp.name)}
						<button
							type="button"
							class="inline-flex cursor-pointer items-center gap-1 rounded-full border border-(--ui-border) bg-(--ui-background) px-2 py-0.5 text-[11px] font-medium transition-colors hover:border-(--ui-primary) hover:text-(--ui-primary) active:scale-[0.97]"
							onclick={() => app.flyTo(qp.x, qp.z, qp.h)}
						>
							<MapPin class="size-3 shrink-0 text-(--ui-muted-foreground)" aria-hidden="true" />{qp.name}
						</button>
					{/each}
				</div>
			{/if}

			<div class="border-t border-(--ui-border) pt-2.5">
				<div class="mb-1 flex items-center justify-between">
					<span class="text-[10.5px] font-semibold tracking-wider text-(--ui-muted-foreground) uppercase">Measured impact</span>
					{#if comparingToDifferent}
						<span class="text-[10px] text-(--ui-muted-foreground)">vs {app.compare ? app.compareLabel : 'today'}</span>
					{/if}
				</div>

				<ul class="flex flex-col gap-1">
					{#each rows as r (r.key)}
						<li>
							<Tooltip delay={120}>
								<TooltipTrigger class="flex h-auto w-full flex-col gap-1 rounded-lg border-0 bg-transparent px-1.5 py-1 text-left font-normal shadow-none hover:bg-(--ui-muted)">
									<span class="flex w-full items-baseline justify-between gap-2">
										<span class="text-[11.5px] text-(--ui-muted-foreground) underline decoration-dotted underline-offset-2">{r.label}</span>
										<span class="flex items-baseline gap-1.5 text-[12.5px] font-semibold tabular-nums">
											{r.display}
											{#if r.delta !== null && Math.abs(r.delta) >= 0.01}
												<span class="text-[10.5px] font-medium {deltaTone(r.key, r.delta)}">{fmtDelta(r.delta)}</span>
											{/if}
										</span>
									</span>
									{#if r.key === 'carSpace'}
										<span class="flex h-1.5 w-full overflow-hidden rounded-full bg-(--ui-border)">
											<span class="h-full bg-[#c46b4c] transition-[width] duration-300" style:width="{r.value}%"></span>
											<span class="h-full bg-[#6d9d66] transition-[width] duration-300" style:width="{100 - r.value}%"></span>
										</span>
									{:else if r.key === 'greenShare'}
										<span class="flex h-1 w-full overflow-hidden rounded-full bg-(--ui-border)">
											<span class="h-full bg-[#5f9658] transition-[width] duration-300" style:width="{Math.min(100, r.value * 2)}%"></span>
										</span>
									{/if}
								</TooltipTrigger>
								<TooltipContent side="left" class="max-w-72 text-xs leading-snug">{r.formula}</TooltipContent>
							</Tooltip>
						</li>
					{/each}
				</ul>
			</div>

			<Collapsible class="border-t border-(--ui-border) pt-2">
				<CollapsibleTrigger class="flex w-full cursor-pointer items-center justify-between rounded-md border-0 bg-transparent px-1 py-1 text-[11.5px] font-medium text-(--ui-muted-foreground) shadow-none hover:bg-(--ui-muted) hover:text-(--ui-foreground)">
					<span class="flex items-center gap-1.5"><Info class="size-3.5" aria-hidden="true" />About & rule parameters</span>
					<ChevronDown class="chevron-rot size-3.5 transition-transform duration-150" aria-hidden="true" />
				</CollapsibleTrigger>
				<CollapsiblePanel>
					<div class="flex flex-col gap-2.5 pt-2 text-[11.5px] leading-relaxed">
						{#if app.system}
							{@const s = app.system}
							<p class="text-(--ui-foreground)">{s.description}</p>
							<dl class="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg bg-(--ui-muted) p-2.5 text-[11px]">
								<div>
									<dt class="text-(--ui-muted-foreground)">Height cap</dt>
									<dd class="font-semibold tabular-nums">{s.maxBuildingHeight} m</dd>
								</div>
								<div>
									<dt class="text-(--ui-muted-foreground)">Heritage kept</dt>
									<dd class="font-semibold tabular-nums">{Math.round(s.heritageProtection * 100)}%</dd>
								</div>
								<div>
									<dt class="text-(--ui-muted-foreground)">Redevelopment</dt>
									<dd class="font-semibold tabular-nums">{Math.round(s.redevelopmentRate * 100)}%</dd>
								</div>
								<div>
									<dt class="text-(--ui-muted-foreground)">Green target</dt>
									<dd class="font-semibold tabular-nums">{Math.round(s.greenShare * 100)}%</dd>
								</div>
							</dl>
						{:else}
							<p class="text-(--ui-foreground)">
								OpenStreetMap baseline across {app.todayBuildingCount.toLocaleString()} buildings spanning the historic
								Altstadt, Hauptbahnhof, Stühlinger (Herz-Jesu-Kirche), Stadtgarten, and Schlossberg. Pick any political
								system on the left to watch the same streets rebuild under its rules.
							</p>
						{/if}
					</div>
				</CollapsiblePanel>
			</Collapsible>
		</div>
	</aside>
{:else}
	<button
		type="button"
		class="panel inline-flex cursor-pointer items-center gap-2 px-3 py-2 text-xs font-medium active:scale-[0.97]"
		aria-label="Open system inspector"
		onclick={() => (app.inspectorOpen = true)}
	>
		<span class="size-2 rounded-full" style:background={accent}></span>
		<span>{app.system?.name ?? 'Freiburg today'}</span>
		<PanelRightOpen class="size-3.5 text-(--ui-muted-foreground)" aria-hidden="true" />
	</button>
{/if}
