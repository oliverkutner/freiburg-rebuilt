<script lang="ts">
	import Building2 from '@lucide/svelte/icons/building-2';
	import Crosshair from '@lucide/svelte/icons/crosshair';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/state/app.svelte.ts';

	const app = getApp();
	const site = $derived(app.selectedSite);

	const statusMeta = $derived.by(() => {
		if (!site) return null;
		if (site.protectedSite) return { label: 'Protected site', tone: 'text-(--ui-positive)' };
		if (site.status === 'kept') return { label: 'Kept unchanged', tone: 'text-(--ui-positive)' };
		if (site.status === 'rebuilt') return { label: 'Rebuilt under rules', tone: 'text-(--ui-warning)' };
		if (site.status === 'demolished') return { label: 'Demolished', tone: 'text-(--ui-danger)' };
		return { label: 'Civic landmark', tone: 'text-(--ui-muted-foreground)' };
	});
</script>

{#if site && !app.uiHidden}
	<div
		class="panel pointer-events-auto flex w-72 flex-col gap-2 p-3"
		role="region"
		aria-label="Selected building details"
	>
		<div class="flex items-start justify-between gap-2">
			<div class="flex min-w-0 items-start gap-2">
				<span class="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-(--ui-muted) text-(--ui-primary)">
					{#if site.protectedSite}
						<ShieldCheck class="size-4" aria-hidden="true" />
					{:else}
						<Building2 class="size-4" aria-hidden="true" />
					{/if}
				</span>
				<div class="min-w-0">
					<h3 class="type-body truncate font-semibold">{site.name}</h3>
					<p class="type-caption truncate text-(--ui-muted-foreground)">{site.subtitle}</p>
				</div>
			</div>
			<button
				type="button"
				class="focus-ring flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-(--ui-muted-foreground) hover:bg-(--ui-muted) hover:text-(--ui-foreground)"
				aria-label="Close building details"
				onclick={() => (app.selectedSite = null)}
			>
				<X class="size-3.5" aria-hidden="true" />
			</button>
		</div>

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
	</div>
{/if}
