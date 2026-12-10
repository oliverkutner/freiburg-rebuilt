<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import Copy from '@lucide/svelte/icons/copy';
	import Link from '@lucide/svelte/icons/link';
	import RotateCcw from '@lucide/svelte/icons/rotate-ccw';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import X from '@lucide/svelte/icons/x';
	import { Switch, SwitchThumb } from '@ui-sdk/svelte/switch';
	import { ARCHITECTURE_STYLES, SystemSchema, type SystemRules } from '#lib/engine/schema.ts';
	import { getApp } from '#lib/state/app.svelte.ts';
	import StreetSection from './StreetSection.svelte';

	const app = getApp();

	const STYLE_NAMES: Record<(typeof ARCHITECTURE_STYLES)[number], string> = {
		current: 'Historic',
		'modernist-green': 'Green timber',
		plattenbau: 'Plattenbau',
		'baroque-axis': 'Baroque',
		'glass-tower': 'Glass tower'
	};

	const DEFAULT_SANDBOX: SystemRules = SystemSchema.parse({
		id: 'custom-sandbox',
		name: 'Custom sandbox',
		shortDescription: 'Live policy rules tuned in real time',
		description: 'User-configured rule set created with the live policy sandbox. Every change re-runs the deterministic city engine.',
		realWorldPrecedent: 'Interactive custom rule set',
		accentColor: '#c95b3c',
		heritageProtection: 0.72,
		redevelopmentRate: 0.4,
		maxBuildingHeight: 45,
		densityMultiplier: 1.4,
		architectureStyle: 'modernist-green',
		roadPolicy: { carLanes: 1, parkingShare: 0.1, tramKept: true, pedestrianZones: true },
		greenShare: 0.3,
		landmarkFate: { muenster: 'kept', martinstor: 'kept', schwabentor: 'kept', kaufhaus: 'kept', rathaus: 'kept', bertoldsbrunnen: 'kept' },
		publicSpaceSurveillance: 0.1,
		signatureFeatures: ['green-corridors']
	});

	const SANDBOX_ID = 'custom-sandbox';

	function forkOf(base: SystemRules): SystemRules {
		return {
			...structuredClone($state.snapshot<SystemRules>(base)),
			id: SANDBOX_ID,
			name: 'Custom sandbox',
			shortDescription: `Tuned from ${base.name}`,
			realWorldPrecedent: `Modified ${base.name}`
		};
	}

	// Start from what's on screen: an existing sandbox (e.g. from a shared link or an earlier session of
	// this panel), else the active system. Previously the panel always reset to defaults on reopen while
	// the city kept showing the edited rules, so the sliders lied.
	const existing = app.systems.find((s) => s.id === SANDBOX_ID);
	const active = app.system;
	let draft = $state<SystemRules>(
		structuredClone(
			existing ? $state.snapshot<SystemRules>(existing) : active ? forkOf(active) : DEFAULT_SANDBOX
		)
	);
	const applied = $derived(app.systemId === SANDBOX_ID);
	let copied = $state<'json' | 'link' | null>(null);

	function commit(next: SystemRules) {
		draft = next;
		const parsed = SystemSchema.safeParse(next);
		if (parsed.success) app.upsertSystem(parsed.data);
	}

	function patch(fn: (d: SystemRules) => void) {
		const next = structuredClone($state.snapshot(draft));
		fn(next);
		commit(next);
	}

	function seedFromActive() {
		commit(app.system && app.system.id !== SANDBOX_ID ? forkOf(app.system) : structuredClone(DEFAULT_SANDBOX));
	}

	let copyTimer: ReturnType<typeof setTimeout> | undefined;
	function flash(kind: 'json' | 'link') {
		copied = kind;
		clearTimeout(copyTimer);
		copyTimer = setTimeout(() => (copied = null), 1800);
	}

	async function copyJson() {
		try {
			await navigator.clipboard.writeText(JSON.stringify(draft, null, 2));
			flash('json');
		} catch {
			// Clipboard unavailable in restricted contexts.
		}
	}

	async function copyLink() {
		// Make sure the link carries the sandbox rules even if nothing was tweaked yet.
		if (!applied) commit($state.snapshot<SystemRules>(draft));
		if (await app.copyShareLink()) flash('link');
	}
</script>

{#if app.sandboxOpen && !app.uiHidden}
	<aside
		class="panel flex max-h-[calc(100dvh-9rem)] min-h-0 w-[min(20.5rem,calc(100vw-1.5rem))] flex-col overflow-hidden"
		aria-label="Live policy sandbox"
	>
		<div class="flex items-center justify-between gap-2 border-b border-(--ui-border) px-3.5 py-2.5">
			<div class="flex items-center gap-2">
				<SlidersHorizontal class="size-4 text-(--ui-primary)" aria-hidden="true" />
				<div>
					<h2 class="type-body font-semibold">Live rule sandbox</h2>
					<p class="type-caption text-(--ui-muted-foreground)">Rebuild Freiburg in real time</p>
				</div>
			</div>
			<button
				type="button"
				class="focus-ring flex size-7 cursor-pointer items-center justify-center rounded-md text-(--ui-muted-foreground) hover:bg-(--ui-muted) hover:text-(--ui-foreground)"
				aria-label="Close rule sandbox"
				onclick={() => (app.sandboxOpen = false)}
			>
				<X class="size-4" aria-hidden="true" />
			</button>
		</div>

		<div class="flex flex-col gap-3 overflow-y-auto px-3.5 py-3">
			{#if !applied}
				<p class="type-caption rounded-md bg-(--ui-muted) px-2 py-1.5 leading-snug text-(--ui-muted-foreground)" role="status">
					Showing {existing ? 'your last sandbox rules' : active ? `${active.name}'s rules` : 'a starter preset'}. Change any control to apply them as your sandbox.
				</p>
			{/if}
			<div class="flex flex-col gap-1">
				<span class="type-caption font-semibold uppercase tracking-wider text-(--ui-muted-foreground)">Architecture style</span>
				<div class="grid grid-cols-2 gap-1">
					{#each ARCHITECTURE_STYLES as style (style)}
						<button
							type="button"
							class="focus-ring type-caption h-7 cursor-pointer rounded-md border px-2 font-medium transition-colors {draft.architectureStyle === style
								? 'border-(--ui-primary) bg-(--ui-primary) text-(--ui-primary-foreground)'
								: 'border-(--ui-border) bg-(--ui-background) text-(--ui-foreground) hover:bg-(--ui-muted)'}"
							onclick={() => patch((d) => (d.architectureStyle = style))}
						>
							{STYLE_NAMES[style]}
						</button>
					{/each}
				</div>
			</div>

			<label class="flex flex-col gap-1">
				<span class="flex items-center justify-between">
					<span class="type-label text-(--ui-muted-foreground)">Max height</span>
					<span class="type-label font-mono font-semibold tabular-nums">{draft.maxBuildingHeight} m</span>
				</span>
				<input
					type="range"
					min="14"
					max="320"
					step="2"
					value={draft.maxBuildingHeight}
					class="accent-(--ui-primary)"
					oninput={(e) => patch((d) => (d.maxBuildingHeight = Number(e.currentTarget.value)))}
				/>
			</label>

			<label class="flex flex-col gap-1">
				<span class="flex items-center justify-between">
					<span class="type-label text-(--ui-muted-foreground)">Heritage protection</span>
					<span class="type-label font-mono font-semibold tabular-nums">{Math.round(draft.heritageProtection * 100)}%</span>
				</span>
				<input
					type="range"
					min="0"
					max="100"
					step="5"
					value={Math.round(draft.heritageProtection * 100)}
					class="accent-(--ui-primary)"
					oninput={(e) => patch((d) => (d.heritageProtection = Number(e.currentTarget.value) / 100))}
				/>
			</label>

			<label class="flex flex-col gap-1">
				<span class="flex items-center justify-between">
					<span class="type-label text-(--ui-muted-foreground)">Redevelopment rate</span>
					<span class="type-label font-mono font-semibold tabular-nums">{Math.round(draft.redevelopmentRate * 100)}%</span>
				</span>
				<input
					type="range"
					min="0"
					max="100"
					step="5"
					value={Math.round(draft.redevelopmentRate * 100)}
					class="accent-(--ui-primary)"
					oninput={(e) => patch((d) => (d.redevelopmentRate = Number(e.currentTarget.value) / 100))}
				/>
			</label>

			<label class="flex flex-col gap-1">
				<span class="flex items-center justify-between">
					<span class="type-label text-(--ui-muted-foreground)">Green space target</span>
					<span class="type-label font-mono font-semibold tabular-nums">{Math.round(draft.greenShare * 100)}%</span>
				</span>
				<input
					type="range"
					min="10"
					max="45"
					step="1"
					value={Math.round(draft.greenShare * 100)}
					class="accent-(--ui-primary)"
					oninput={(e) => patch((d) => (d.greenShare = Number(e.currentTarget.value) / 100))}
				/>
			</label>

			<label class="flex flex-col gap-1">
				<span class="flex items-center justify-between">
					<span class="type-label text-(--ui-muted-foreground)">Main road lanes</span>
					<span class="type-label font-mono font-semibold tabular-nums">
						{draft.roadPolicy.carLanes === 0 ? 'Car-free' : `${draft.roadPolicy.carLanes} lanes`}
					</span>
				</span>
				<input
					type="range"
					min="0"
					max="6"
					step="1"
					value={draft.roadPolicy.carLanes}
					class="accent-(--ui-primary)"
					oninput={(e) => patch((d) => (d.roadPolicy.carLanes = Number(e.currentTarget.value)))}
				/>
			</label>

			<label class="flex flex-col gap-1">
				<span class="flex items-center justify-between">
					<span class="type-label text-(--ui-muted-foreground)">Kerbside parking</span>
					<span class="type-label font-mono font-semibold tabular-nums">{Math.round(draft.roadPolicy.parkingShare * 100)}%</span>
				</span>
				<input
					type="range"
					min="0"
					max="40"
					step="2"
					value={Math.round(draft.roadPolicy.parkingShare * 100)}
					class="accent-(--ui-primary)"
					oninput={(e) => patch((d) => (d.roadPolicy.parkingShare = Number(e.currentTarget.value) / 100))}
				/>
			</label>

			<div class="flex flex-col gap-2 border-t border-(--ui-border) pt-2">
				<label class="flex cursor-pointer items-center justify-between">
					<span class="type-label">Keep tram network</span>
					<Switch
						checked={draft.roadPolicy.tramKept}
						onCheckedChange={(v) => patch((d) => (d.roadPolicy.tramKept = v))}
					><SwitchThumb /></Switch>
				</label>
				<label class="flex cursor-pointer items-center justify-between">
					<span class="type-label">Pedestrian zones</span>
					<Switch
						checked={draft.roadPolicy.pedestrianZones}
						onCheckedChange={(v) => patch((d) => (d.roadPolicy.pedestrianZones = v))}
					><SwitchThumb /></Switch>
				</label>
			</div>

			<div class="flex items-center gap-1.5 border-t border-(--ui-border) pt-2">
				<button
					type="button"
					class="focus-ring type-caption inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1 rounded-md border border-(--ui-border) bg-(--ui-background) font-medium hover:bg-(--ui-muted)"
					onclick={seedFromActive}
				>
					<RotateCcw class="size-3" aria-hidden="true" />Clone active
				</button>
				<button
					type="button"
					class="focus-ring type-caption inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1 rounded-md border border-(--ui-border) bg-(--ui-background) font-medium hover:bg-(--ui-muted)"
					onclick={copyJson}
				>
					{#if copied === 'json'}
						<Check class="size-3 text-(--ui-positive)" aria-hidden="true" />Copied
					{:else}
						<Copy class="size-3" aria-hidden="true" />JSON
					{/if}
				</button>
				<button
					type="button"
					class="focus-ring type-caption inline-flex h-7 flex-1 cursor-pointer items-center justify-center gap-1 rounded-md border border-(--ui-border) bg-(--ui-background) font-medium hover:bg-(--ui-muted)"
					onclick={copyLink}
				>
					{#if copied === 'link'}
						<Check class="size-3 text-(--ui-positive)" aria-hidden="true" />Copied
					{:else}
						<Link class="size-3" aria-hidden="true" />Share link
					{/if}
				</button>
			</div>
			<p aria-live="polite" class="sr-only">{copied ? 'Copied to clipboard' : ''}</p>

			<div class="border-t border-(--ui-border) pt-2.5">
				<StreetSection rules={draft} />
			</div>
		</div>
	</aside>
{/if}
