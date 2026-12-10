<script lang="ts">
	import { Canvas } from '@threlte/core';
	import * as THREE from 'three';
	import SceneRoot from './SceneRoot.svelte';

	const createRenderer = (canvas: HTMLCanvasElement) =>
		new THREE.WebGLRenderer({ canvas, antialias: false, stencil: false, powerPreference: 'high-performance' });
</script>

<Canvas renderMode="always" autoRender={false} toneMapping={THREE.NoToneMapping} shadows={THREE.PCFShadowMap} dpr={[1, 1.5]} {createRenderer}>
	<SceneRoot />
</Canvas>
