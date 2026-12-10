<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import { TODAY_ID } from '#lib/engine/engine.ts';
	import { getApp } from '#lib/state/app.svelte.ts';

	const app = getApp();

	const rows = $derived.by(() => {
		const entries = [
			{ id: TODAY_ID, name: 'Freiburg today', accent: '#627280', precedent: 'Real OSM baseline' },
			...app.systems.map((s) => ({ id: s.id, name: s.name, accent: s.accentColor, precedent: s.realWorldPrecedent }))
		];
		return entries.map((e) => ({ ...e, m: app.resolve(e.id).metrics }));
	});

	const maxPop = $derived(Math.max(...rows.map((r) => r.m.residentsPerHa.value), 1));
	const maxGreen = $derived(Math.max(...rows.map((r) => r.m.greenShare.value), 1));
	const maxHist = $derived(Math.max(...rows.map((r) => r.m.historicKept.value), 1));
</script>

{#if app.matrixOpen && !app.uiHidden}
	<div class="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center p-3">
		<button
			type="button"
			class="fixed inset-0 cursor-default bg-black/45 backdrop-blur-xs"
			aria-label="Close comparison matrix"
			onclick={() => (app.matrixOpen = false)}
		></button>
		<div
			class="panel relative z-10 flex max-h-[86dvh] w-full max-w-4xl flex-col overflow-hidden"
			role="dialog"
			aria-modal="true"
			aria-labelledby="matrix-title"
			tabindex="-1"
			{@attach (el: HTMLElement) => el.focus()}
		>
			<div class="flex items-center justify-between gap-3 border-b border-(--ui-border) px-4 py-3">
				<div>
					<h2 id="matrix-title" class="type-title">Compare all {app.scenarioCount} scenarios</h2>
					<p class="type-caption text-(--ui-muted-foreground)">Click any row to switch the 3D city immediately · illustrative model based on stated rules</p>
				</div>
				<button
					type="button"
					class="focus-ring flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg text-(--ui-muted-foreground) hover:bg-(--ui-muted) hover:text-(--ui-foreground)"
					aria-label="Close comparison matrix"
					onclick={() => (app.matrixOpen = false)}
				>
					<X class="size-4" aria-hidden="true" />
				</button>
			</div>

			<div class="overflow-x-auto overflow-y-auto p-3 sm:p-4">
				<table class="w-full min-w-[640px] border-collapse text-left">
					<thead>
						<tr class="type-caption border-b border-(--ui-border) text-(--ui-muted-foreground) uppercase">
							<th class="py-2 pr-3 font-semibold">System</th>
							<th class="px-2 py-2 font-semibold">Housing capacity</th>
							<th class="px-2 py-2 font-semibold">Green cover</th>
							<th class="px-2 py-2 font-semibold">Public vs. cars</th>
							<th class="px-2 py-2 font-semibold">Park walk</th>
							<th class="py-2 pl-2 font-semibold">Old Town kept</th>
						</tr>
					</thead>
					<tbody class="divide-y divide-(--ui-border)">
						{#each rows as r (r.id)}
							{@const active = r.id === app.systemId}
							<tr
								class="cursor-pointer transition-colors hover:bg-(--ui-muted) {active ? 'bg-(--ui-muted)' : ''}"
								onclick={() => {
									app.systemId = r.id;
									app.hasInteracted = true;
									app.matrixOpen = false;
								}}
							>
								<td class="py-2.5 pr-3">
									<div class="flex items-center gap-2">
										<span class="h-6 w-1 shrink-0 rounded-full" style:background={r.accent}></span>
										<div class="min-w-0">
											<!-- Click bubbles to the row handler; the button gives keyboard users a target. -->
											<button
												type="button"
												class="focus-ring type-body cursor-pointer rounded text-left font-semibold"
												aria-current={active || undefined}
											>
												{r.name}
											</button>
											<div class="type-caption truncate text-(--ui-muted-foreground)">{r.precedent}</div>
										</div>
									</div>
								</td>
								<td class="px-2 py-2.5">
									<div class="type-label font-mono font-semibold tabular-nums">{r.m.residentsPerHa.display}</div>
									<div class="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-(--ui-border)">
										<div class="h-full rounded-full" style:background={r.accent} style:width="{(r.m.residentsPerHa.value / maxPop) * 100}%"></div>
									</div>
								</td>
								<td class="px-2 py-2.5">
									<div class="type-label font-mono font-semibold tabular-nums">{r.m.greenShare.display}</div>
									<div class="mt-1 h-1.5 w-20 overflow-hidden rounded-full bg-(--ui-border)">
										<div class="h-full rounded-full bg-[#5f9658]" style:width="{(r.m.greenShare.value / maxGreen) * 100}%"></div>
									</div>
								</td>
								<td class="px-2 py-2.5">
									<div class="type-caption font-mono font-semibold tabular-nums">{100 - r.m.carSpace.value}% / {r.m.carSpace.value}%</div>
									<div class="mt-1 flex h-1.5 w-24 overflow-hidden rounded-full bg-(--ui-border)">
										<div class="h-full bg-[#6d9d66]" style:width="{100 - r.m.carSpace.value}%"></div>
										<div class="h-full bg-[#c46b4c]" style:width="{r.m.carSpace.value}%"></div>
									</div>
								</td>
								<td class="type-label px-2 py-2.5 font-mono font-semibold tabular-nums">{r.m.walkToPark.display}</td>
								<td class="py-2.5 pl-2">
									<div class="type-caption font-mono font-semibold tabular-nums">{r.m.historicKept.display}</div>
									<div class="mt-1 h-1.5 w-20 overflow-hidden rounded-full bg-(--ui-border)">
										<div class="h-full rounded-full bg-[#c99642]" style:width="{(r.m.historicKept.value / maxHist) * 100}%"></div>
									</div>
								</td>
							</tr>
						{/each}
					</tbody>
				</table>
			</div>
		</div>
	</div>
{/if}
