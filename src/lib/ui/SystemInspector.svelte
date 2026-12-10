<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Compass from '@lucide/svelte/icons/compass';
	import Info from '@lucide/svelte/icons/info';
	import MapPin from '@lucide/svelte/icons/map-pin';
	import PanelRightClose from '@lucide/svelte/icons/panel-right-close';
	import PanelRightOpen from '@lucide/svelte/icons/panel-right-open';
	import Ruler from '@lucide/svelte/icons/ruler';
	import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from '@ui-sdk/svelte/collapsible';
	import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/svelte/tooltip';
	import { TODAY_ID } from '#lib/engine/engine.ts';
	import { getApp } from '#lib/state/app.svelte.ts';
	import StreetSection from './StreetSection.svelte';

	const app = getApp();

	interface EditorialBrief {
		takeaway: string;
		gains: string;
		givesUp: string;
		spots: { label: string; x: number; z: number; h: number }[];
	}

	const BRIEFS: Record<string, EditorialBrief> = {
		today: {
			takeaway: 'A pedestrian medieval centre ringed by trams, Bächle canals, and forested Schlossberg slopes.',
			gains: 'Walkable historic charm, trams, and a 90-second walk to green space.',
			givesUp: 'Modest housing supply capped by historic rooflines.',
			spots: [
				{ label: 'Münster & market', x: 222, z: -66, h: 240 },
				{ label: 'Hauptbahnhof', x: -570, z: -260, h: 360 },
				{ label: 'Schlossberg', x: 740, z: -40, h: 480 }
			]
		},
		'social-democracy': {
			takeaway: 'Car-free quiet streets, Vauban solar rooftops, and pocket parks across the entire core.',
			gains: 'Zero kerbside cars, 31% green cover, and 97% of Old Town preserved.',
			givesUp: 'Private car convenience and high-rise housing capacity.',
			spots: [
				{ label: 'Solar bike hubs', x: 185, z: -66, h: 250 },
				{ label: 'Green corridors', x: 90, z: 70, h: 340 }
			]
		},
		'unregulated-capitalism': {
			takeaway: 'Housing capacity more than doubles — while 87% of Old Town yields to corporate towers, 6-lane roads, and parking.',
			gains: 'Rapid speculative density and unrestricted drive-up access.',
			givesUp: 'Trams, Martinstor, urban parks, and medieval street life.',
			spots: [
				{ label: 'Helipads & skyline', x: -320, z: -120, h: 460 },
				{ label: 'Commercial Münster', x: 215, z: -55, h: 240 }
			]
		},
		'gdr-communism': {
			takeaway: 'Nearly 3× as many residents fit into WBS 70 prefab slabs beside a 60 m parade boulevard and 195 m TV tower.',
			gains: 'High public housing capacity paired with strong tram transit.',
			givesUp: 'Fine-grained medieval blocks, independent commerce, and church autonomy.',
			spots: [
				{ label: '195 m Fernsehturm', x: -22, z: -112, h: 440 },
				{ label: 'Kulturpalast gate', x: 10, z: -160, h: 340 },
				{ label: 'Secularized Münster', x: 205, z: -72, h: 250 }
			]
		},
		'absolute-monarchy': {
			takeaway: 'One royal sightline cuts a Versailles garden axis from the gilded Residenzschloss straight into the Münster.',
			gains: 'Monumental harmony, tranquil gardens, and preserved court order.',
			givesUp: 'Mass transit, everyday density, and organic street evolution.',
			spots: [
				{ label: 'Residenzschloss', x: 232, z: -380, h: 420 },
				{ label: 'Garden & fountain', x: 232, z: -268, h: 340 },
				{ label: 'Royal Hofkirche', x: 210, z: -72, h: 250 }
			]
		},
		'singapore-technocracy': {
			takeaway: 'Vertical density without losing nature: 2.6× more residents AND 35% green cover via skybridges and green towers.',
			gains: 'Dense public housing, lush biophilic towers, and car-lite trams.',
			givesUp: 'Low-rise skyline intimacy and lighter public-space oversight.',
			spots: [
				{ label: 'Pinnacle skybridges', x: -160, z: -40, h: 420 },
				{ label: 'Supertree grove', x: 465, z: -305, h: 340 },
				{ label: 'Eco Münsterplatz', x: 215, z: -55, h: 240 }
			]
		},
		'dubai-autocracy': {
			takeaway: 'A 350 m Y-shaped supertall spire, chrome torus pavilion, and VIP helipads turn Freiburg into a prestige showcase.',
			gains: 'Triple housing/office capacity and global landmark spectacle.',
			givesUp: 'Medieval fabric, public parks, and low-surveillance street life.',
			spots: [
				{ label: '350 m Y-spire', x: -370, z: -60, h: 580 },
				{ label: 'Torus & lagoon', x: -345, z: -100, h: 300 },
				{ label: 'Luxury Münsterplatz', x: 215, z: -55, h: 240 }
			]
		}
	};

	const accent = $derived(app.system?.accentColor ?? '#627280');
	const brief = $derived(BRIEFS[app.systemId] ?? null);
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

	const fmtDelta = (d: number) => `${d > 0 ? '+' : ''}${Math.round(d * 100)}%`;

	function deltaTone(key: string, d: number) {
		const goodUp = key === 'greenShare' || key === 'historicKept';
		const goodDown = key === 'carSpace' || key === 'walkToPark';
		if (goodUp) return d > 0 ? 'text-(--ui-positive)' : 'text-(--ui-warning)';
		if (goodDown) return d < 0 ? 'text-(--ui-positive)' : 'text-(--ui-warning)';
		return 'text-(--ui-muted-foreground)';
	}
</script>

{#if app.inspectorOpen}
	<aside
		class="panel flex max-h-[calc(100dvh-8.5rem)] min-h-0 w-[min(22.5rem,calc(100vw-1.5rem))] flex-col overflow-hidden"
		style:border-top="3px solid {accent}"
		aria-label="System inspector"
	>
		<div class="flex items-start justify-between gap-2 px-3.5 pt-3 pb-2">
			<div class="min-w-0">
				<h2 class="type-title truncate">{app.system?.name ?? 'Freiburg today'}</h2>
				<p class="type-caption truncate text-(--ui-muted-foreground)">
					{app.system
						? app.system.realWorldPrecedent
						: `${app.todayBuildingCount.toLocaleString()} buildings · Altstadt, Bahnhof & Schlossberg`}
				</p>
			</div>
			<Tooltip delay={250} container={app.popupRoot}>
				<TooltipTrigger
					class="focus-ring flex size-8 shrink-0 items-center justify-center rounded-lg border-0 bg-transparent text-(--ui-muted-foreground) shadow-none hover:bg-(--ui-muted) hover:text-(--ui-foreground)"
					aria-label="Collapse inspector"
					onclick={() => app.openInspector(false)}
				>
					<PanelRightClose class="size-4" aria-hidden="true" />
				</TooltipTrigger>
				<TooltipContent side="left" class="type-label">Collapse inspector</TooltipContent>
			</Tooltip>
		</div>

		<div class="flex flex-col gap-2.5 overflow-y-auto px-3.5 pb-3">
			{#if brief}
				<p class="type-label leading-snug text-(--ui-foreground)">{brief.takeaway}</p>

				{#if app.activeSights.length > 0}
					<div class="flex flex-col gap-1">
						<span class="type-caption font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Unique sights (click to explain)</span>
						<div class="flex flex-wrap items-center gap-1.5">
							{#each app.activeSights as sight (sight.id)}
								<button
									type="button"
									class="focus-ring type-caption inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-(--ui-border) bg-(--ui-background) px-2.5 font-medium transition-colors hover:border-(--ui-primary) hover:text-(--ui-primary) active:scale-[0.97]"
									onclick={() => app.inspectSight(sight)}
								>
									<Compass class="size-3 shrink-0" style="color: {accent}" aria-hidden="true" />
									<span class="max-w-[11rem] truncate">{sight.name.replace(/ \(.*\)$/, '')}</span>
								</button>
							{/each}
						</div>
					</div>
				{:else}
					<div class="flex flex-wrap items-center gap-1.5">
						{#each brief.spots as sp (sp.label)}
							<button
								type="button"
								class="focus-ring type-caption inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border border-(--ui-border) bg-(--ui-background) px-2.5 font-medium transition-colors hover:border-(--ui-primary) hover:text-(--ui-primary) active:scale-[0.97]"
								onclick={() => app.flyTo(sp.x, sp.z, sp.h)}
							>
								<MapPin class="size-3 shrink-0 text-(--ui-muted-foreground)" aria-hidden="true" />
								{sp.label}
							</button>
						{/each}
					</div>
				{/if}
			{/if}

			<div class="border-t border-(--ui-border) pt-2">
				<div class="mb-1 flex items-center justify-between gap-2">
					<span class="type-caption font-semibold tracking-wider text-(--ui-muted-foreground) uppercase">City outcome</span>
					<div class="flex items-center gap-2">
						{#if comparingToDifferent}
							<span class="type-caption text-(--ui-muted-foreground)">vs {app.compare ? app.compareLabel : 'today'}</span>
						{/if}
						<button
							type="button"
							class="focus-ring type-caption cursor-pointer rounded px-1 font-medium text-(--ui-primary) hover:underline"
							onclick={() => (app.matrixOpen = true)}
						>
							All {app.scenarioCount} →
						</button>
					</div>
				</div>

				<ul class="flex flex-col gap-0.5">
					{#each rows as r (r.key)}
						<li>
							<Tooltip delay={120} container={app.popupRoot}>
								<TooltipTrigger class="focus-ring flex h-auto w-full flex-col gap-1 rounded-lg border-0 bg-transparent px-1.5 py-1 text-left font-normal shadow-none hover:bg-(--ui-muted)">
									<span class="flex w-full items-baseline justify-between gap-2">
										<span class="type-label shrink-0 text-(--ui-muted-foreground) underline decoration-dotted underline-offset-2">{r.label}</span>
										<span class="type-label flex min-w-0 items-baseline justify-end gap-1.5 font-semibold tabular-nums">
											<span class="truncate">{r.display}</span>
											{#if r.delta !== null && Math.abs(r.delta) >= 0.01}
												<span class="type-caption shrink-0 font-semibold {deltaTone(r.key, r.delta)}">{fmtDelta(r.delta)}</span>
											{/if}
										</span>
									</span>
									{#if r.key === 'carSpace'}
										<span class="flex h-1.5 w-full overflow-hidden rounded-full bg-(--ui-border)">
											<span class="h-full bg-[#6d9d66] transition-[width] duration-300" style:width="{100 - r.value}%"></span>
											<span class="h-full bg-[#c46b4c] transition-[width] duration-300" style:width="{r.value}%"></span>
										</span>
									{:else if r.key === 'greenShare'}
										<span class="flex h-1.5 w-full overflow-hidden rounded-full bg-(--ui-border)">
											<span class="h-full bg-[#5f9658] transition-[width] duration-300" style:width="{Math.min(100, r.value * 2)}%"></span>
										</span>
									{/if}
								</TooltipTrigger>
								<TooltipContent side="left" class="type-label max-w-72 leading-relaxed">{r.formula}</TooltipContent>
							</Tooltip>
						</li>
					{/each}
				</ul>
			</div>

			{#if brief}
				<div class="grid grid-cols-2 gap-1.5 rounded-lg bg-(--ui-muted) p-2">
					<div>
						<div class="type-caption font-semibold text-(--ui-positive)">Gains</div>
						<p class="type-caption mt-0.5 leading-snug text-(--ui-foreground)">{brief.gains}</p>
					</div>
					<div>
						<div class="type-caption font-semibold text-(--ui-warning)">Trade-off</div>
						<p class="type-caption mt-0.5 leading-snug text-(--ui-foreground)">{brief.givesUp}</p>
					</div>
				</div>
			{/if}

			<Collapsible class="border-t border-(--ui-border) pt-1.5">
				<CollapsibleTrigger class="focus-ring type-label flex h-8 w-full cursor-pointer items-center justify-between rounded-lg border-0 bg-transparent px-1.5 font-medium text-(--ui-muted-foreground) shadow-none hover:bg-(--ui-muted) hover:text-(--ui-foreground)">
					<span class="flex items-center gap-1.5"><Ruler class="size-3.5" aria-hidden="true" />Street cross-section</span>
					<ChevronDown class="chevron-rot size-4 transition-transform duration-150" aria-hidden="true" />
				</CollapsibleTrigger>
				<CollapsiblePanel>
					<div class="pt-2">
						<StreetSection rules={app.system} />
					</div>
				</CollapsiblePanel>
			</Collapsible>

			<Collapsible class="border-t border-(--ui-border) pt-1.5">
				<CollapsibleTrigger class="focus-ring type-label flex h-8 w-full cursor-pointer items-center justify-between rounded-lg border-0 bg-transparent px-1.5 font-medium text-(--ui-muted-foreground) shadow-none hover:bg-(--ui-muted) hover:text-(--ui-foreground)">
					<span class="flex items-center gap-1.5"><Info class="size-3.5" aria-hidden="true" />Stakeholders, Münster & rules</span>
					<ChevronDown class="chevron-rot size-4 transition-transform duration-150" aria-hidden="true" />
				</CollapsibleTrigger>
				<CollapsiblePanel>
					<div class="type-body flex flex-col gap-2 pt-2">
						{#if app.system}
							{@const s = app.system}
							{#if s.stakeholders?.length}
								<div>
									<div class="type-caption mb-1 font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Who decides</div>
									<div class="flex flex-wrap gap-1">
										{#each s.stakeholders as st (st)}
											<span class="chip type-caption rounded-md px-2 py-0.5 font-medium">{st}</span>
										{/each}
									</div>
								</div>
							{/if}
							{#if s.muensterNote}
								<div class="rounded-lg border border-(--ui-border) px-2.5 py-2">
									<div class="flex items-center justify-between gap-2">
										<span class="type-caption font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Münster & square</span>
										<button
											type="button"
											class="focus-ring type-caption cursor-pointer rounded px-1 font-medium text-(--ui-primary) hover:underline"
											onclick={() => app.flyTo(222, -62, 240)}
										>
											View →
										</button>
									</div>
									<p class="type-caption mt-0.5 leading-snug text-(--ui-foreground)">{s.muensterNote}</p>
								</div>
							{/if}
							<dl class="type-caption grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg bg-(--ui-muted) p-2.5">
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
							<p class="type-label text-(--ui-muted-foreground)">
								Built from real OpenStreetMap footprints ({app.todayBuildingCount.toLocaleString()} buildings) and Copernicus EU-DEM elevation across Freiburg's Altstadt, Hauptbahnhof, Stühlinger, and Schlossberg.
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
		class="panel focus-ring type-label inline-flex h-9 cursor-pointer items-center gap-2 px-3 font-medium active:scale-[0.97]"
		aria-label="Open system inspector"
		onclick={() => app.openInspector(true)}
	>
		<span class="size-2.5 rounded-full" style:background={accent}></span>
		<span class="hidden sm:inline">{app.system?.name ?? 'Freiburg today'}</span>
		<span class="sm:hidden">Impact</span>
		<PanelRightOpen class="size-4 text-(--ui-muted-foreground)" aria-hidden="true" />
	</button>
{/if}
