<script lang="ts">
	import Building2 from '@lucide/svelte/icons/building-2';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Crosshair from '@lucide/svelte/icons/crosshair';
	import Landmark from '@lucide/svelte/icons/landmark';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/state/app.svelte.ts';

	const app = getApp();
	const site = $derived(app.selectedSite);
	const sights = $derived(app.activeSights);
	const sightIdx = $derived(site?.sight ? sights.findIndex((s) => s.id === site.sight!.id) : -1);

	const statusMeta = $derived.by(() => {
		if (!site) return null;
		if (site.status === 'sight') return { label: 'System signature sight', tone: 'text-(--ui-primary)' };
		if (site.protectedSite) return { label: 'Protected site', tone: 'text-(--ui-positive)' };
		if (site.status === 'kept') return { label: 'Kept unchanged', tone: 'text-(--ui-positive)' };
		if (site.status === 'rebuilt') return { label: 'Rebuilt under rules', tone: 'text-(--ui-warning)' };
		if (site.status === 'demolished') return { label: 'Demolished', tone: 'text-(--ui-danger)' };
		return { label: 'Civic landmark', tone: 'text-(--ui-muted-foreground)' };
	});
</script>

{#if site && !app.uiHidden}
	<div
		class="panel pointer-events-auto flex max-h-[52dvh] w-[min(21rem,calc(100vw-1.5rem))] flex-col gap-2 overflow-y-auto p-3"
		role="region"
		aria-label="Selected sight or building details"
	>
		<div class="flex items-start justify-between gap-2">
			<div class="flex min-w-0 items-start gap-2">
				<span class="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-(--ui-muted) text-(--ui-primary)">
					{#if site.status === 'sight'}
						<Landmark class="size-4" aria-hidden="true" />
					{:else if site.protectedSite}
						<ShieldCheck class="size-4" aria-hidden="true" />
					{:else}
						<Building2 class="size-4" aria-hidden="true" />
					{/if}
				</span>
				<div class="min-w-0">
					<h3 class="type-body font-semibold leading-tight">{site.name}</h3>
					{#if !site.sight && site.subtitle}
						<p class="type-caption truncate text-(--ui-muted-foreground)">{site.subtitle}</p>
					{/if}
				</div>
			</div>
			<button
				type="button"
				class="focus-ring flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-(--ui-muted-foreground) hover:bg-(--ui-muted) hover:text-(--ui-foreground)"
				aria-label="Close details"
				onclick={() => (app.selectedSite = null)}
			>
				<X class="size-3.5" aria-hidden="true" />
			</button>
		</div>

		{#if site.sight}
			{@const s = site.sight}
			<div class="flex flex-wrap items-center gap-1.5">
				<span class="chip type-caption rounded-md px-2 py-0.5 font-medium text-(--ui-primary)">{s.typology}</span>
				<span class="chip type-caption rounded-md px-2 py-0.5 font-mono tabular-nums">{Math.round(s.height)} m</span>
			</div>
			<div class="type-caption text-(--ui-muted-foreground)">
				<span class="font-semibold text-(--ui-foreground)">Precedent:</span> {s.precedent}
			</div>
			<div class="rounded-lg bg-(--ui-muted) px-2.5 py-2">
				<div class="type-caption font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Why this system builds it</div>
				<p class="type-label mt-0.5 leading-snug text-(--ui-foreground)">{s.whyBuilt}</p>
			</div>
			<div class="rounded-lg border border-(--ui-border) px-2.5 py-2">
				<div class="type-caption font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Architectural features</div>
				<p class="type-caption mt-0.5 leading-snug text-(--ui-foreground)">{s.architecture}</p>
			</div>
			{#if sights.length > 1 && sightIdx >= 0}
				<div class="flex items-center justify-between gap-2 pt-0.5">
					<button
						type="button"
						class="focus-ring type-caption inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-(--ui-border) px-2 hover:bg-(--ui-muted)"
						onclick={() => app.inspectSight(sights[(sightIdx - 1 + sights.length) % sights.length])}
					>
						<ChevronLeft class="size-3.5" aria-hidden="true" />Prev sight
					</button>
					<span class="type-caption font-mono text-(--ui-muted-foreground) tabular-nums">{sightIdx + 1} / {sights.length}</span>
					<button
						type="button"
						class="focus-ring type-caption inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-(--ui-border) px-2 hover:bg-(--ui-muted)"
						onclick={() => app.inspectSight(sights[(sightIdx + 1) % sights.length])}
					>
						Next sight<ChevronRight class="size-3.5" aria-hidden="true" />
					</button>
				</div>
			{/if}
		{:else}
			<div class="flex flex-wrap items-center gap-1.5">
				{#if statusMeta}
					<span class="chip type-caption rounded-md px-2 py-0.5 font-medium {statusMeta.tone}">{statusMeta.label}</span>
				{/if}
				{#if site.landmarkFate && site.landmarkFate !== 'kept'}
					<span class="chip type-caption rounded-md px-2 py-0.5 capitalize">{site.landmarkFate}</span>
				{/if}
			</div>

			{#if site.status !== 'place'}
				<div class="grid grid-cols-2 gap-1.5 rounded-lg bg-(--ui-muted) px-2.5 py-2">
					<div>
						<div class="type-caption text-(--ui-muted-foreground)">Today</div>
						<div class="type-label font-mono font-semibold tabular-nums">
							{site.todayHeight != null ? `${site.todayHeight} m` : '—'}
						</div>
						{#if site.todayStyle}
							<div class="type-caption truncate text-(--ui-muted-foreground)">{site.todayStyle}</div>
						{/if}
					</div>
					<div>
						<div class="type-caption truncate text-(--ui-muted-foreground)">{app.system?.name ?? 'Today'}</div>
						<div class="type-label font-mono font-semibold tabular-nums">
							{site.activeHeight != null ? `${site.activeHeight} m` : 'Cleared'}
						</div>
						<div class="type-caption truncate text-(--ui-muted-foreground)">
							{site.activeStyle ?? site.lotAfter ?? '—'}
						</div>
					</div>
				</div>
			{/if}

			<button
				type="button"
				class="focus-ring type-label inline-flex h-7 w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-(--ui-border) bg-(--ui-background) font-medium transition-colors hover:border-(--ui-primary) hover:text-(--ui-primary)"
				onclick={() => app.flyTo(site.x, site.z, 220)}
			>
				<Crosshair class="size-3.5" aria-hidden="true" />Zoom closer
			</button>
		{/if}
	</div>
{/if}
