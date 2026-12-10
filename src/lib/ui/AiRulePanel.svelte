<script lang="ts">
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import { Button } from '@ui-sdk/svelte/button';
	import { parseProposedSystem, proposeSystem } from '#lib/engine/ai-rules.ts';
	import { getApp } from '#lib/state/app.svelte.ts';

	const app = getApp();
	let open = $state(false);
	let mode = $state<'prompt' | 'json'>('prompt');
	let prompt = $state('');
	let rawJson = $state('');
	let busy = $state(false);
	let error = $state<string | null>(null);

	async function submitPrompt() {
		error = null;
		busy = true;
		const res = await proposeSystem(prompt);
		busy = false;
		if (!res.ok) {
			error = res.error;
			return;
		}
		app.upsertSystem(res.rules);
		prompt = '';
		open = false;
	}

	function submitJson() {
		error = null;
		const res = parseProposedSystem(rawJson);
		if (!res.ok) {
			error = res.error;
			return;
		}
		app.upsertSystem(res.rules);
		rawJson = '';
		open = false;
	}
</script>

<section class="panel flex w-60 flex-col gap-2 p-3">
	<div class="flex items-center justify-between gap-2">
		<h2 class="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-(--ui-muted-foreground) uppercase">
			<Sparkles class="size-3.5" aria-hidden="true" />Custom rules (AI)
		</h2>
		<Button class="h-6 px-2 text-[11px]" onclick={() => (open = !open)}>{open ? 'Close' : 'Add'}</Button>
	</div>

	{#if open}
		<div class="flex gap-1">
			<Button class="flex-1 text-xs" data-active={mode === 'prompt' || undefined} onclick={() => ((mode = 'prompt'), (error = null))}>
				Prompt
			</Button>
			<Button class="flex-1 text-xs" data-active={mode === 'json' || undefined} onclick={() => ((mode = 'json'), (error = null))}>
				JSON
			</Button>
		</div>

		{#if mode === 'prompt'}
			<textarea
				class="min-h-16 w-full rounded-md border border-(--ui-input) bg-(--ui-background) p-2 text-xs text-(--ui-foreground)"
				placeholder="e.g. Swiss cantonal federation with strict height limits and tram priority"
				value={prompt}
				oninput={(e) => (prompt = e.currentTarget.value)}
				aria-label="Describe a political or urban planning system"
			></textarea>
			<Button class="w-full text-xs" disabled={busy || !prompt.trim()} onclick={submitPrompt}>
				{busy ? 'Proposing…' : 'Propose validated rules'}
			</Button>
		{:else}
			<textarea
				class="min-h-24 w-full rounded-md border border-(--ui-input) bg-(--ui-background) p-2 font-mono text-[11px] text-(--ui-foreground)"
				placeholder="Paste a SystemSchema JSON object"
				value={rawJson}
				oninput={(e) => (rawJson = e.currentTarget.value)}
				aria-label="Rule set JSON"
			></textarea>
			<Button class="w-full text-xs" disabled={!rawJson.trim()} onclick={submitJson}>Validate & apply</Button>
		{/if}

		{#if error}
			<p class="text-[11px] text-[#b42318]" role="alert">{error}</p>
		{/if}
		<p class="text-[10px] text-(--ui-muted-foreground)">
			Validated against the Zod rule schema only; never touches the 3D scene directly.
		</p>
	{/if}
</section>
