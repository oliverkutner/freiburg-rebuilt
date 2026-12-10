# Freiburg, rebuilt

An interactive 3D architectural city simulator exploring **Freiburg im Breisgau** under six different political and urban-planning rule sets. Built on real OpenStreetMap building footprints, streets, tram/rail lines, and EU-DEM terrain, the engine deterministically transforms the Altstadt, Hauptbahnhof, and Schlossberg according to explicit, inspectable rules.

> **Illustrative model based on stated rules, not a prediction.**

## Quick start

Requirements: [Bun](https://bun.sh/) (`>= 1.3`).

```sh
bun install
bun run dev
```

Open `http://localhost:5173/`.

### Verification & build

```sh
bun test src
bunx svelte-check --tsconfig ./tsconfig.json --threshold error
bun run build
```

## Stack

- **Framework**: SvelteKit + TypeScript (Svelte 5 runes), deployed to Vercel via `@sveltejs/adapter-vercel`
- **3D & rendering**: Threlte v8, Three.js (`r0.187`), `postprocessing`, `n8ao`
- **UI**: `@ui-sdk/svelte`, Tailwind CSS v4, `@lucide/svelte`, Geist / Geist Mono
- **Validation**: Zod (`SystemSchema`)
- **Data**: static `static/city.json` (no backend required)

## Data pipeline

City geometry and elevation are precomputed offline into `static/city.json`. Public Overpass endpoints are **not** used.

1. **Install `osmium-tool`** and download the Geofabrik Baden-Württemberg / Freiburg extract:
   ```sh
   brew install osmium-tool
   curl -LO https://download.geofabrik.de/europe/germany/baden-wuerttemberg/freiburg-regbez-latest.osm.pbf
   ```
2. **Extract OSM layers** (`buildings`, `roads`, `trams`, `rail`, `green`, `water`, `trees`, `landmarks`) into `data/osm/*.geojson`:
   ```sh
   bun scripts/fetch-osm.ts /path/to/freiburg-regbez-latest.osm.pbf
   ```
3. **Fetch EU-DEM 25 m terrain** from [opentopodata.org](https://www.opentopodata.org/) (100 points/request, ~1 req/s, cached to `data/terrain.json`):
   ```sh
   bun scripts/fetch-terrain.ts
   ```
4. **Build `static/city.json`** (projects to local metres around the Bertoldsbrunnen, clips into the detailed `EXPLORED` island vs. blurred `context` layer, and smooths DEM noise):
   ```sh
   bun scripts/build-city.ts
   ```

The study region and local projection live in `scripts/region.ts`.

## How to add a political system

Every `*.json` file in `src/lib/systems/` is automatically loaded and validated against `SystemSchema` (`src/lib/engine/schema.ts`). To add a new system:

1. Create `src/lib/systems/<your-id>.json` matching `SystemSchema`:
   ```json
   {
     "id": "alpine-cooperative",
     "name": "Alpine Cooperative",
     "shortDescription": "Mid-rise timber infill with car-free centre and dense parks",
     "description": "Strict heritage preservation paired with cooperative mid-rise infill outside the medieval ring, expanded trams, and green corridors.",
     "realWorldPrecedent": "Zurich & Basel cooperative housing",
     "accentColor": "#2d7d5e",
     "heritageProtection": 0.92,
     "redevelopmentRate": 0.35,
     "maxBuildingHeight": 28,
     "densityMultiplier": 1.3,
     "architectureStyle": "modernist-green",
     "roadPolicy": {
       "carLanes": 1,
       "parkingShare": 0.1,
       "tramKept": true,
       "pedestrianZones": true
     },
     "greenShare": 0.36,
     "landmarkFate": {
       "muenster": "kept",
       "martinstor": "kept",
       "schwabentor": "kept",
       "kaufhaus": "kept",
       "rathaus": "kept",
       "bertoldsbrunnen": "kept"
     },
     "publicSpaceSurveillance": 0.08,
     "signatureFeatures": ["green-corridors"]
   }
   ```
2. Supported `architectureStyle` values: `current`, `plattenbau`, `glass-tower`, `baroque-axis`, `modernist-green`.
3. Supported `signatureFeatures`: `parade-boulevard`, `palace-axis`, `megaproject`, `skyline-cluster`, `green-corridors`.
4. **Content constraint**: `SystemSchema` explicitly rejects extremist ideologies (Nazism, fascism, hate symbols). Do not add extremist rule sets.
5. Run `bun test src` to verify schema compliance, determinism, and protected-site invariants.

## Filming mode & controls

The viewer includes a built-in filming mode for recording crisp architectural shots:

| Control | Action |
| --- | --- |
| `H` | Toggle interface and place labels (clean frame) |
| `Shift + H` | Toggle bottom model disclaimer & attribution bar |
| `1`–`5` | Play camera presets: **Street walk** (Kaiser-Joseph-Straße), **Münsterplatz orbit**, **Drone fly-over**, **Schlossberg** (funicular to tower), **Overview** |
| `Esc` | Stop active camera path |
| **Frame** (`Free`, `16:9`, `9:16`) | Crop viewport to widescreen or vertical video aspect ratios |
| **PNG photo & Record WebM** | One-click aspect-cropped PNG snapshot and 60 fps WebM video recorder inside **Studio** |
| **Time-of-day sweep & Auto-cycle** | Smooth Day → Golden Hour → Night sweep and automatic 6-second system cycling for reels |
| **Safe area** | Toggle 5 % / 10 % broadcast safe-area guides |
| **Labels** (`L`) | Toggle projected clickable place labels (hidden automatically in fog and when `H` hides UI) |
| **Click-to-inspect** | Click any building or landmark on the 3D map to inspect its OSM identity, height/style change, and fate |
| **Live rule sandbox** | Open **Sandbox** to tune max height, heritage protection, green share, car lanes, parking, trams, and architectural style in real time |
| **Guided story tour** | Launch the 6-chapter narrated walkthrough from **Tours** |
| **Compare** (`C`) | Split-screen comparison between any two systems with a draggable divider |
| **HQ** | Enable full-quality post-processing (N8AO ambient occlusion, 8-tap ink outlines, SMAA, bloom, 12-tap fog blur, soft shadows) for capture; leave off for 60 fps interactive navigation |
| `←` / `→` | Cycle political systems |
| `WASD` / Drag | Pan camera |
| `Q` / `E` / Right-drag / `⌥`-drag | Rotate camera (45° snap or free orbit) |
| `+` / `-` / Scroll / Pinch | Zoom |
| `0` | Reset view to overview |

## Protected memorial & synagogue handling

Memorial sites and synagogues are **never** altered, redeveloped, or demolished by any political system:

- During `scripts/build-city.ts`, any building whose name matches `Synagoge|Mahnmal|Dokumentationszentrum|Gedenk` is tagged with `protected: 1`.
- In `src/lib/engine/engine.ts`, `applySystem()` preserves every `b.protected` building verbatim (`keepAsIs()`) before applying clearances, road widening, heritage rolls, or redevelopment.
- `src/lib/engine/engine.test.ts` asserts across every system that all protected sites retain their exact baseline presence and height.

## Optional AI rule-proposal layer

An optional AI rule proposer is gated behind a feature flag (disabled by default):

- Set `VITE_ENABLE_AI=true` (exposes the **Custom rules (AI)** panel in the UI; you can also append `?ai=1` in the browser to validate/import custom rule JSON locally).
- For live LLM proposals via `/api/propose-system`, also set `ENABLE_AI=true` and either `GEMINI_API_KEY` or `OPENAI_API_KEY` on the server / Vercel project.
- **Strict boundary**: the LLM never touches Three.js or scene objects. It may only return JSON validated both server-side and client-side against `SystemSchema` (`src/lib/engine/ai-rules.ts`), and passes into the same deterministic `applySystem()` engine as built-in systems.

## Attributions

- **Map & building data**: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), licensed under [ODbL](https://opendatacommons.org/licenses/odbl/).
- **Elevation / terrain data**: EU-DEM v1.1 (Copernicus), sampled via [Open Topo Data](https://www.opentopodata.org/).
