<script lang="ts">
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Pause from '@lucide/svelte/icons/pause';
	import Play from '@lucide/svelte/icons/play';
	import X from '@lucide/svelte/icons/x';
	import { getApp } from '#lib/state/app.svelte.ts';
	import { STORY_CHAPTERS } from '#lib/state/story.ts';

	const app = getApp();
	const chapter = $derived(app.storyIndex !== null ? STORY_CHAPTERS[app.storyIndex] : null);
</script>

{#if chapter && !app.uiHidden}
	<div
		class="panel pointer-events-auto flex w-[min(36rem,calc(100vw-1.5rem))] items-center gap-2.5 px-3 py-2 sm:gap-3 sm:px-3.5 sm:py-2.5"
		role="region"
		aria-label="Guided story tour"
	>
		<div class="flex min-w-0 flex-1 flex-col gap-1">
			<div class="flex items-center gap-2">
				<span class="type-caption font-mono font-semibold text-(--ui-primary)">
					{(app.storyIndex ?? 0) + 1}/{STORY_CHAPTERS.length}
				</span>
				<span class="type-body truncate font-semibold">{chapter.title}</span>
				<div class="ml-auto flex items-center gap-1">
					{#each STORY_CHAPTERS as c, i (c.id)}
						<button
							type="button"
							class="focus-ring h-1.5 cursor-pointer rounded-full transition-all {i === app.storyIndex
								? 'w-4 bg-(--ui-primary)'
								: 'w-1.5 bg-(--ui-border) hover:bg-(--ui-muted-foreground)'}"
							aria-label={`Jump to chapter ${i + 1}: ${c.title}`}
							onclick={() => app.applyStoryChapter(i, app.storyAuto)}
						></button>
					{/each}
				</div>
			</div>
			<p class="type-label text-(--ui-muted-foreground)">{chapter.caption}</p>
		</div>

		<div class="flex shrink-0 items-center gap-1">
			<button
				type="button"
				class="focus-ring flex size-7 cursor-pointer items-center justify-center rounded-md hover:bg-(--ui-muted)"
				aria-label="Previous chapter"
				onclick={() => app.applyStoryChapter((app.storyIndex ?? 0) - 1, false)}
			>
				<ChevronLeft class="size-4" aria-hidden="true" />
			</button>
			<button
				type="button"
				class="focus-ring flex size-7 cursor-pointer items-center justify-center rounded-md bg-(--ui-primary) text-(--ui-primary-foreground)"
				aria-label={app.storyAuto ? 'Pause story tour' : 'Resume story tour'}
				onclick={() => app.toggleStoryAuto()}
			>
				{#if app.storyAuto}
					<Pause class="size-3.5" aria-hidden="true" />
				{:else}
					<Play class="size-3.5" aria-hidden="true" />
				{/if}
			</button>
			<button
				type="button"
				class="focus-ring flex size-7 cursor-pointer items-center justify-center rounded-md hover:bg-(--ui-muted)"
				aria-label="Next chapter"
				onclick={() => app.applyStoryChapter((app.storyIndex ?? 0) + 1, false)}
			>
				<ChevronRight class="size-4" aria-hidden="true" />
			</button>
			<button
				type="button"
				class="focus-ring flex size-7 cursor-pointer items-center justify-center rounded-md text-(--ui-muted-foreground) hover:bg-(--ui-muted) hover:text-(--ui-foreground)"
				aria-label="Close story tour"
				onclick={() => app.stopStory()}
			>
				<X class="size-3.5" aria-hidden="true" />
			</button>
		</div>
	</div>
{/if}
