<script lang="ts">
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { Radio, RadioGroup, RadioIndicator } from '@ui-sdk/svelte/radio';
	import { TODAY_ID } from '#lib/engine/engine.ts';
	import { getApp } from '#lib/state/app.svelte.ts';

	const app = getApp();
	let open = $state(true);

	const options = $derived([
		{ id: TODAY_ID, name: 'Freiburg today', short: 'Real OpenStreetMap baseline', accent: '#627280' },
		...app.systems.map((s) => ({ id: s.id, name: s.name, short: s.shortDescription, accent: s.accentColor }))
	]);
	const active = $derived(options.find((o) => o.id === app.systemId) ?? options[0]);
</script>

<section class="panel flex w-60 flex-col overflow-hidden" aria-label="Political systems">
	<div class="flex items-center justify-between gap-2 px-3 py-2.5">
		<div class="min-w-0">
			<h1 class="text-[13px] font-semibold tracking-tight leading-tight">Freiburg, rebuilt</h1>
			<p class="text-[11px] text-(--ui-muted-foreground) leading-snug">Same city · six political rule sets</p>
		</div>
		<button
			type="button"
			class="flex size-6 shrink-0 items-center justify-center rounded-md text-(--ui-muted-foreground) hover:bg-(--ui-muted) hover:text-(--ui-foreground)"
			aria-label={open ? 'Collapse system list' : 'Expand system list'}
			aria-expanded={open}
			onclick={() => (open = !open)}
		>
			<ChevronDown class="size-3.5 transition-transform duration-150 {open ? '' : '-rotate-90'}" aria-hidden="true" />
		</button>
	</div>

	{#if open}
		<div class="border-t border-(--ui-border) px-1.5 py-1.5">
			<RadioGroup
				value={app.systemId}
				onValueChange={(v) => {
					if (!v) return;
					app.systemId = v;
					app.hasInteracted = true;
				}}
				aria-label="Political system"
				class="flex flex-col gap-0.5"
			>
				{#each options as o (o.id)}
					{@const selected = app.systemId === o.id}
					<label
						class="group relative flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-(--ui-muted) {selected ? 'bg-(--ui-muted)' : ''}"
					>
						<Radio value={o.id} class="sr-only"><RadioIndicator /></Radio>
						<span
							class="h-6 w-1 shrink-0 rounded-full transition-opacity"
							style:background={o.accent}
							style:opacity={selected ? 1 : 0.32}
						></span>
						<span class="flex min-w-0 flex-1 flex-col">
							<span class="truncate text-[12.5px] leading-tight {selected ? 'font-semibold' : 'font-medium'}">{o.name}</span>
							<span class="truncate text-[11px] leading-snug text-(--ui-muted-foreground)">{o.short}</span>
						</span>
					</label>
				{/each}
			</RadioGroup>
		</div>
	{:else}
		<div class="flex items-center gap-2 border-t border-(--ui-border) px-3 py-2 text-xs">
			<span class="size-2 shrink-0 rounded-full" style:background={active.accent}></span>
			<span class="truncate font-medium">{active.name}</span>
		</div>
	{/if}
</section>
