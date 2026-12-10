# Texture Studio

A minimal material & diffuse texture studio powered by Google **Nano Banana** (Gemini native image generation), designed for interior designers working with **SketchUp, V-Ray, and Enscape**.

## Features

- **Surface Sampling from Reference Photos**: Drop, upload, or paste (`⌘V`) any room photo or finish sample, zoom/pan, and click a surface (or drag a pattern region) to synthesize an orthographic diffuse/albedo map.
- **Physical Albedo De-Lighting & Reflection Removal**: Powered by **Nano Banana 3** (`gemini-nano-banana-3`) with configurable **De-Lighting Reasoning** (`Fast` / `Balanced` / `Deep De-Light`), explicitly analyzing full-room lighting to recover true unlit material tone from sunlit areas and strip environmental bounce reflections.
- **On-Demand PBR Map Suite (V-Ray / Enscape)**: Once a diffuse tile is approved, synthesize pixel-aligned **Normal** (OpenGL `+Y`), **Roughness**, and **Height / Bump** maps in parallel—previewed live on the Three.js 3D Cube and exportable together as a **PBR Material Pack (`.zip`)**.
- **Exact HEX Pigment Matching**: Lock or re-pigment materials to an exact paint, stain, or fabric HEX code while preserving natural wood grain, weave depth, and neutral mortar/grout lines.
- **1-Click Hero Upscaling (`2K` / `4K`)**: Iterate fast at `1000 × 1000 px`, then upscale an approved tile layout to `2048×2048` or `4096×4096` without altering the pattern.
- **Architectural Output Controls**: Configurable exact pixel resolution (default `1000 × 1000 px`, presets up to `4096 × 4096 px`, or custom dimensions) and seamless edge-to-edge tiling toggle.
- **Iterative Refinement**: Redo variations or apply supplemental requests (including quick de-lighting & seam-fixing chips) while preserving full version history.
- **Automatic Semantic Tagging & Render Specs**: Automatically extracts material category, color family, dominant hex palette, finish, pattern, estimated SketchUp physical tile dimensions (`in` / `cm` / `mm`), and V-Ray / Enscape roughness, reflection, and bump guidance.
- **Deduplicated Browser Cache & Version Control**: IndexedDB with SHA-256 content-addressed deduplication—shared reference photos and base texture blobs are never duplicated across multi-surface extractions, color adjustments, or library duplicates, with reference-counted garbage collection.
- **Material Inspector**:
  - **Non-destructive Adjustments**: Hue, Saturation, Brightness, Contrast, Warmth/Temp, and Exposure with live before/after split compare and zero-copy version snapshots.
  - **Seamless Tile Check**: `2×2`–`6×6` tiled view, **50% Seam Offset** verification, seam guides, real-time edge continuity & lighting evenness diagnostics, one-click **Nano Banana 3 hard-mask Roll-and-Heal** seam repair, and wrap-safe toroidal resampling + PBR border stitching.
  - **Interactive 3D Cube Preview**: Real-time Three.js WebGL cube (plus Sphere & Wall Plane), UV repeat scale, roughness preview, and `5500K` / `3000K` / `Neutral` studio lighting.
- **English & Korean Localization**: Switch cleanly between English (default) and Korean (`한국어`) in Settings.
- **SketchUp / V-Ray / Enscape Export**: Download full-resolution baked **PNG**, **JPG**, or native **SketchUp `.skm`** archives with real-world physical tile scale embedded in `document.xml`.

## Getting Started

```bash
npm install
npm run dev
```

### Connecting Gemini API (Nano Banana)

1. **In-App Settings** *(fastest)*: Click **Settings** in the top bar and enter your Gemini API key (stored locally in browser `localStorage`).
2. **Local `.env.local`** *(keeps key server-side during dev)*:
   ```bash
   cp .env.example .env.local
   # Add GEMINI_API_KEY=your-key-here
   ```

## Deployment (GitHub Pages)

Pushes to `main` automatically run typecheck, unit tests, and build via [deploy-pages.yml](.github/workflows/deploy-pages.yml) and publish the static bundle to **`https://texture-studio.nels.dev`**.

In the GitHub repository settings under **Settings → Pages → Build and deployment**, make sure **Source** is set to **GitHub Actions**. When accessed on GitHub Pages, users connect via their own Gemini API key in **Settings** (stored locally in browser `localStorage`).

## Scripts

```bash
npm run dev        # Start local dev server (http://localhost:5173)
npm run typecheck  # Strict TypeScript check
npm run test       # Run Vitest unit & IndexedDB deduplication test suite
npm run build      # Production build
```
