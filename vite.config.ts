import { svelteDevtools } from '@sveltejs/vite-devtools-svelte';
import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-vercel';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		svelteDevtools(),
		tailwindcss(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) => filename.split(/[/\\]/).includes('node_modules') ? undefined : true,
				experimental: { async: true }
			},
			adapter: adapter(),
			experimental: { remoteFunctions: true, forkPreloads: true }
		})
	],
	devtools: { apply: 'serve', clientAuth: true },
	build: {
		rolldownOptions: {
			output: {
				// three.js + post-processing change far less often than app code: a separate chunk stays
				// cached across deploys. It is only requested by the lazily imported 3D scene.
				codeSplitting: { groups: [{ name: 'three-vendor', test: /node_modules[\\/](three|postprocessing|n8ao)[\\/]/ }] }
			}
		},
		// The 3D vendor chunk is inherently ~1.1 MB raw (~300 kB gzip); it loads after first paint, so don't warn about it.
		chunkSizeWarningLimit: 1200
	}
});
