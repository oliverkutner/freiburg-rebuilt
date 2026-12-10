<script lang="ts">
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Landmark from '@lucide/svelte/icons/landmark';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/state/app.svelte.ts';

	const app = getApp();
	const sight = $derived(app.selectedSight);
	const sights = $derived(app.activeSights);
	const idx = $derived(sight ? sights.findIndex((s) => s.id === sight.id) : -1);
</script>

{#if sight && !app.uiHidden}
	<div
		class="panel pointer-events-auto flex max-h-[52dvh] w-[min(21rem,calc(100vw-1.5rem))] flex-col gap-2 overflow-y-auto p-3"
		role="region"
		aria-label="Signature sight details"
	>
		<div class="flex items-start justify-between gap-2">
			<div class="flex min-w-0 items-start gap-2">
				<span class="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-(--ui-muted) text-(--ui-primary)">
					<Landmark class="size-4" aria-hidden="true" />
				</span>
				<h3 class="type-body min-w-0 pt-1 font-semibold leading-tight">{sight.name}</h3>
			</div>
			<button
				type="button"
				class="focus-ring flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-(--ui-muted-foreground) hover:bg-(--ui-muted) hover:text-(--ui-foreground)"
				aria-label="Close sight details"
				onclick={() => (app.selectedSight = null)}
			>
				<X class="size-3.5" aria-hidden="true" />
			</button>
		</div>

		<div class="flex flex-wrap items-center gap-1.5">
			<span class="chip type-caption rounded-md px-2 py-0.5 font-medium text-(--ui-primary)">{sight.typology}</span>
			<span class="chip type-caption rounded-md px-2 py-0.5 font-mono tabular-nums">{Math.round(sight.height)} m</span>
		</div>
		<div class="type-caption text-(--ui-muted-foreground)">
			<span class="font-semibold text-(--ui-foreground)">Precedent:</span> {sight.precedent}
		</div>
		<div class="rounded-lg bg-(--ui-muted) px-2.5 py-2">
			<div class="type-caption font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Why this system builds it</div>
			<p class="type-label mt-0.5 leading-snug text-(--ui-foreground)">{sight.whyBuilt}</p>
		</div>
		<div class="rounded-lg border border-(--ui-border) px-2.5 py-2">
			<div class="type-caption font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Architectural features</div>
			<p class="type-caption mt-0.5 leading-snug text-(--ui-foreground)">{sight.architecture}</p>
		</div>

		{#if sights.length > 1 && idx >= 0}
			<div class="flex items-center justify-between gap-2 pt-0.5">
				<button
					type="button"
					class="focus-ring type-caption inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-(--ui-border) px-2 hover:bg-(--ui-muted)"
					onclick={() => app.inspectSight(sights[(idx - 1 + sights.length) % sights.length])}
				>
					<ChevronLeft class="size-3.5" aria-hidden="true" />Prev sight
				</button>
				<span class="type-caption font-mono text-(--ui-muted-foreground) tabular-nums">{idx + 1} / {sights.length}</span>
				<button
					type="button"
					class="focus-ring type-caption inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border border-(--ui-border) px-2 hover:bg-(--ui-muted)"
					onclick={() => app.inspectSight(sights[(idx + 1) % sights.length])}
				>
					Next sight<ChevronRight class="size-3.5" aria-hidden="true" />
				</button>
			</div>
		{/if}
	</div>
{/if}
