<script lang="ts">
	import type { SystemRules } from '#lib/engine/schema.ts';
	import { frontageStats, kjsSection, ringSection, SEG_LABEL, type SegKind, type StreetId } from '#lib/engine/street.ts';
	import { getApp } from '#lib/state/app.svelte.ts';

	let { rules }: { rules: SystemRules | null } = $props();
	const app = getApp();
	const uid = $props.id();

	let street = $state<StreetId>('kjs');

	const section = $derived(street === 'kjs' ? kjsSection(rules) : ringSection(rules));
	// Heights come from the city those rules actually produce: a stored rule set resolves (cached) by id;
	// an unsaved sandbox fork is identical to the active system, so the current city stands in for it.
	const cityState = $derived(rules && app.systems.some((s) => s.id === rules.id) ? app.resolve(rules.id).state : app.current.state);
	const stats = $derived(frontageStats(app.universe, cityState, street));
	const todayStats = $derived(frontageStats(app.universe, app.today.state, street));

	const FILL: Record<SegKind, string> = {
		baechle: '#4f8fbf',
		walk: '#d9cdb5',
		plaza: '#e6dcc6',
		parking: '#9a9da3',
		lane: '#5d6168',
		tram: '#c9a24a'
	};

	// One uniform metres → px scale for widths and heights, so proportions are honest.
	const W = 320, H = 132, PAD = 8, GROUND = H - 22;
	const facadeW = 10; // drawn depth of the building wall on each side (m)
	const maxH = $derived(Math.max(stats.median ?? 0, todayStats.median ?? 0, 12));
	const scale = $derived(Math.min((W - PAD * 2) / (section.total + facadeW * 2), (GROUND - 14) / maxH));
	const x0 = $derived(W / 2 - ((section.total + facadeW * 2) * scale) / 2);

	const rects = $derived.by(() => {
		let x = x0 + facadeW * scale;
		return section.segs.map((s) => {
			const r = { kind: s.kind, w: s.w, x, px: s.w * scale };
			x += r.px;
			return r;
		});
	});
	const legend = $derived.by(() => {
		const seen: Record<string, number> = {};
		for (const s of section.segs) seen[s.kind] = (seen[s.kind] ?? 0) + s.w;
		return Object.entries(seen) as [SegKind, number][];
	});
	const fmt = (m: number) => (m >= 10 ? Math.round(m).toString() : m.toFixed(1).replace(/\.0$/, ''));
	const accent = $derived(rules?.accentColor ?? '#8c7e6e');
</script>

<section class="flex flex-col gap-1.5" aria-labelledby="{uid}-title">
	<div class="flex items-center justify-between gap-2">
		<h3 id="{uid}-title" class="type-caption font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Street cross-section</h3>
		<div class="flex rounded-md border border-(--ui-border) p-0.5" role="group" aria-label="Street">
			{#each [['kjs', 'Kaiser-Joseph-Str.'], ['ring', 'Ring road']] as const as [id, label] (id)}
				<button
					type="button"
					class="focus-ring type-caption h-6 cursor-pointer rounded px-1.5 font-medium transition-colors {street === id
						? 'bg-(--ui-muted) text-(--ui-foreground)'
						: 'text-(--ui-muted-foreground) hover:text-(--ui-foreground)'}"
					aria-pressed={street === id}
					onclick={() => (street = id)}
				>
					{label}
				</button>
			{/each}
		</div>
	</div>

	<svg viewBox="0 0 {W} {H}" class="w-full rounded-lg bg-(--ui-muted)" role="img" aria-label="{section.note} {fmt(section.total)} m between facades; frontage {stats.median === null ? 'cleared' : `about ${stats.median} m tall`}.">
		<!-- Facades: model's median frontage height; dashed outline = today. -->
		{#each [x0, x0 + (facadeW + section.total) * scale] as fx, i (i)}
			{#if todayStats.median !== null && todayStats.median !== stats.median}
				<rect x={fx} y={GROUND - todayStats.median * scale} width={facadeW * scale} height={todayStats.median * scale} fill="none" stroke="var(--ui-muted-foreground)" stroke-dasharray="3 2" stroke-width="1" />
			{/if}
			{#if stats.median !== null}
				<rect x={fx} y={GROUND - stats.median * scale} width={facadeW * scale} height={stats.median * scale} fill={accent} fill-opacity="0.32" stroke={accent} stroke-width="1" />
				<text x={fx + (facadeW * scale) / 2} y={GROUND - stats.median * scale - 3} text-anchor="middle" class="fill-(--ui-foreground) font-mono" font-size="8.5">{stats.median} m</text>
			{/if}
		{/each}
		<!-- Carriageway segments -->
		{#each rects as r, i (i)}
			<rect x={r.x} y={GROUND} width={Math.max(0.5, r.px)} height="6" fill={FILL[r.kind]} />
			{#if r.kind === 'tram'}
				<line x1={r.x + r.px * 0.3} x2={r.x + r.px * 0.3} y1={GROUND - 14} y2={GROUND} stroke="var(--ui-muted-foreground)" stroke-width="0.75" />
				<line x1={r.x + r.px * 0.7} x2={r.x + r.px * 0.7} y1={GROUND - 14} y2={GROUND} stroke="var(--ui-muted-foreground)" stroke-width="0.75" />
				<line x1={r.x + r.px * 0.2} x2={r.x + r.px * 0.8} y1={GROUND - 14} y2={GROUND - 14} stroke="var(--ui-muted-foreground)" stroke-width="0.75" />
			{/if}
		{/each}
		<line x1={x0} x2={x0 + (section.total + facadeW * 2) * scale} y1={GROUND} y2={GROUND} stroke="var(--ui-border)" />
		<text x={W / 2} y={H - 4} text-anchor="middle" class="fill-(--ui-muted-foreground) font-mono" font-size="9">{fmt(section.total)} m facade to facade</text>
		{#if stats.median === null}
			<text x={W / 2} y={GROUND - 30} text-anchor="middle" class="fill-(--ui-muted-foreground)" font-size="9">Frontage cleared ({stats.standing}/{stats.total} buildings left)</text>
		{/if}
	</svg>

	<ul class="type-caption flex flex-wrap gap-x-2.5 gap-y-0.5 text-(--ui-muted-foreground)">
		{#each legend as [kind, w] (kind)}
			<li class="inline-flex items-center gap-1">
				<span class="size-2 rounded-sm" style:background={FILL[kind]}></span>{SEG_LABEL[kind]}
				<span class="font-mono tabular-nums text-(--ui-foreground)">{fmt(w)} m</span>
			</li>
		{/each}
	</ul>
	<p class="type-caption leading-snug text-(--ui-muted-foreground)">
		{section.note} Widths are a schematic from the rules (3.25 m lanes, 7 m tram); facade heights are the model's median for the street's frontage.
	</p>
</section>
