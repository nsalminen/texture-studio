# Surface Studio

A minimal material & diffuse texture studio powered by Google **Nano Banana** (Gemini native image generation), designed for interior designers working with **SketchUp, V-Ray, and Enscape**.

## Features

- **Surface Sampling from Reference Photos**: Drop, upload, or paste (`⌘V`) any room photo or finish sample, zoom/pan, and click a surface point (or drag a pattern region) to extract an orthographic, evenly lit diffuse/albedo texture map.
- **Architectural Output Controls**: Configurable exact pixel resolution (default `1000 × 1000 px`, presets up to `4096 × 4096 px`, or custom dimensions) and seamless edge-to-edge tiling toggle.
- **Iterative Refinement**: Redo variations or apply supplemental requests (e.g. *"warmer undertone"*, *"narrower planks"*, *"fix tiling seams"*) while preserving full version history.
- **Automatic Semantic Tagging & Render Specs**: Automatically extracts material category, color family, dominant hex palette, finish, pattern, estimated SketchUp physical tile dimensions (`in` / `cm` / `mm`), and V-Ray / Enscape roughness, reflection, and bump guidance.
- **Deduplicated Browser Cache & Version Control**: Built on IndexedDB with SHA-256 content-addressed deduplication—multiple extracted materials from one photo, non-destructive color adjustments, and duplicated library textures share the same underlying source photos and base texture blobs with zero binary duplication and reference-counted garbage collection.
- **Material Inspector**:
  - **Non-destructive Adjustments**: Hue, Saturation, Brightness, Contrast, Warmth/Temp, and Exposure with live before/after split compare and zero-copy version snapshots.
  - **Seamless Tile Check**: `2×2`–`6×6` tiled view, **50% Seam Offset** verification, hairline seam guides, and one-click Nano Banana seam refinement.
  - **Interactive 3D Cube Preview**: Real-time Three.js WebGL cube (plus Sphere & Wall Plane), UV repeat scale, roughness sheen preview, and Daylight 5500K / Warm 3000K / Neutral studio lighting.
- **SketchUp / V-Ray / Enscape Export**: Download full-resolution baked **PNG**, **JPG**, or native **SketchUp `.skm`** archives (with real-world physical tile scale embedded in `document.xml`).

## Getting Started

```bash
npm install
npm run dev
```

### Connecting Gemini API (Nano Banana)

Choose either method:

1. **In-App Settings** *(fastest)*: Click **Settings** in the top bar and enter your Gemini API key (stored locally in browser `localStorage`).
2. **Local `.env.local`** *(keeps key server-side during dev)*:
   ```bash
   cp .env.example .env.local
   # Add GEMINI_API_KEY=your-key-here
   ```

## Scripts

```bash
npm run dev        # Start local dev server (http://localhost:5173)
npm run typecheck  # Strict TypeScript check
npm run test       # Run Vitest unit & IndexedDB deduplication test suite
npm run build      # Production build
```
