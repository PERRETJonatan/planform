# Planform

A floor-plan editor that runs entirely in the browser. Drop in a 3D room scan
(Polycam / Apple RoomPlan `.glb`) and get an editable plan: walls, doors,
windows, rooms with areas, and furniture swapped for clean parametric models.
You can also draw from scratch or trace an image. There is no backend and no
account. Projects are saved in the browser's IndexedDB.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # → dist/index.html, a single self-contained file
npm test           # unit + importer tests (Vitest)
npm run test:e2e   # Playwright smoke tests (see below)
```

`dist/index.html` has every script, style and worker inlined. Host it on any
static server, or just double-click it: it works from `file://`.

## Features

**Import**
- `.glb`, `.gltf` (JSON with embedded buffers) and Polycam `.zip` exports. Conversion runs in a Web Worker.
- Nodes are classified **by name only**, using one rules table (`src/importer/rules.ts`). Matching is case-insensitive, accepts `-`/`_`/camelCase, and doesn't need an index: `Wall_3`, `wall-3`, `WALL3` and `Wall` are all walls.
- Floors are thick slabs. The importer keeps only upward-facing triangles near the slab top, unions them and traces the outline.
- Walls are oriented boxes. Each becomes a centreline plus thickness; directions within 3° of square are squared up, and ends are joined at corners and T-junctions.
- Doors and windows become openings on their host wall, with width, sill and head heights. They cut the wall in 2D and 3D.
- Furniture boxes become library models matched by RoomPlan category (bed → single/double/queen by width, sofa → 2/3-seat or L, …), fitted to the scanned box and keeping the node's own orientation.
- An import report lists rooms with areas, wall/door/window counts, furniture by category, and warnings (for example "No door found into Bathroom", unconnected wall ends, objects of unknown category).
- A room-naming step suggests types from contents: a bed → bedroom, a bathtub or toilet → bathroom, appliances → kitchen, and so on.
- The original scan is kept with the project. It can stand in for the library furniture in 3D (Layers → 3D furniture → Scan), and the scanned outlines are available as a 2D layer.
- You can also open Planform JSON or the legacy compact JSON, and trace a PNG/JPG underlay calibrated by two points.

**Areas.** Every area is labelled with what it measures:
- *Interior*: the sum of room polygons, measured inside the walls.
- *Gross*: every room grown out to the centreline of its walls, then unioned, so partitions count once.

Spaces under 0.5 m² get no label on the plan but still count in the totals.

**2D editor** (SVG)
- Pan and zoom with the wheel, a trackpad pinch, two-finger touch or Space+drag. The metric grid adapts to the zoom level.
- Tools: Select, Wall, Room (polygon or click-to-detect), Door, Window, Opening, Furniture, Device, Measure and Text.
- Snapping to grid, endpoints, midpoints, walls, 0/45/90°, parallel/perpendicular and alignment guides. Hold Alt to disable it.
- Walls: dragging a corner moves the connected walls, dragging a wall moves it parallel, and typing a length ("3.45" + Enter) sets it. Walls can be split and merged. Poché fills have clean mitred joins.
- Openings slide along their wall and have resize handles. You can flip the hinge and swing; doors draw their swing arc.
- Rooms: edit vertices, name, type, floor material and colour. The area updates live, the label can be dragged, and "Rebuild rooms from walls" re-detects them.
- Furniture: place, move, rotate (15° snap; Q/E), resize or type W×D×H, duplicate, align and flip. Each catalogue type has its own plan symbol.
- Devices: ceiling light, lamp, LED strip (polyline), sensor, camera, speaker, lock, switch, plug and custom. Each has a height and colour, and is assigned to a room automatically. Devices can be grouped, and a group shows a count badge.
- Click, shift-click or marquee to select; an inspector shows the selection; layers can be hidden or locked; undo/redo is unlimited (300 steps).
- Wall length dimensions, auto-dimensioned exterior chains and manual dimensions. Press **?** for all shortcuts.

**3D** (three.js)
- Split view with a draggable divider, or 2D-only / 3D-only (keys 1/2/3). It updates live and rebuilds only the walls, rooms or furniture that changed.
- Camera presets: Iso (fitted by binary search), Top and Walk (eye height 1.6 m, WASD/arrows + drag to look).
- *Model* style:
  - Walls are cut at an adjustable height (default 1.05 m) with cream tops; translucent windows; procedural wood, tile and stone floors.
  - ACES tone mapping, a sun with soft shadows driven by a time-of-day slider, and lights as point lights with glow sprites (the 6 strongest cast shadows).
  - Ceilings are optional.
- *Hologram* style: cyan edge lines over faint faces, room floors that brighten when a light in them is on, a sweeping scan plane, a ring and slow rotation. It runs at about 30 fps and pauses when the tab is hidden.
- Clicking works in both views: selecting in 3D selects in 2D, and clicking a light in 3D switches it (or its group) on and off.

**Library.** 45 procedural, parametric models across seating, tables, beds, storage, kitchen, bathroom, lighting and decor. Each has a default, minimum and maximum size, a 3D builder and a plan symbol. The library offers search, category filters, thumbnails rendered offscreen (cached in IndexedDB), and click or drag to place. You can add your own `.glb` models; they are stored in IndexedDB and scaled to the size you give them.

**Save and export**
- Projects autosave to IndexedDB; the project list shows thumbnails.
- Exports:
  - Save as `name.planform.json`.
  - Planform JSON, legacy compact JSON, and a room schedule (CSV).
  - Print SVG at 1:20–1:200, with dimensions, a scale bar and a title block.
  - PNG of the plan or of the 3D view at 1×/2×/4×, and GLB of the 3D model.
- Files that fail validation show readable errors (zod), with the path of each problem.

## Scanning tips

- Use a RoomPlan-based app (e.g. Polycam's *Room* mode on a LiDAR iPhone/iPad) and export **GLB**. Planform reads the structure from node names (`Wall_0`, `Door_1`, `Floor_Bedroom`, `Bed_0`…), not from the textured mesh.
- Scan each room until the app closes the outline. Walk through doorways slowly so the doors are detected; missing doors show up as warnings in the report.
- Name rooms in the scanning app if it lets you. Floors named `Floor_<Room>` become room names.
- Several rooms in one session give one connected plan. Separate sessions can be imported one at a time.
- If the walls don't close (for example open-plan spaces), the room outlines come from the scanned floors instead. Draw a wall across the gap and use *Rebuild rooms*.

## Planform JSON (schemaVersion 1)

All lengths are in metres. The plan lives in the X/Z plane (screen +X right, +Z down) and Y is up. Angles are in radians, counter-clockwise seen from above.

```jsonc
{
  "schemaVersion": 1,
  "units": "m",
  "meta": { "name": "Flat", "createdAt": "…", "sourceFile": "scan.glb", "importedAt": "…", "scannerApp": "Polycam" },
  "levels": [{ "id": 0, "name": "Ground floor", "elevation": 0 }],
  "nodes": [{ "id": "n1", "x": 0, "z": 0 }],
  "walls": [{ "id": "w1", "a": "n1", "b": "n2", "thickness": 0.12, "height": 2.5 }],
  "openings": [{ "id": "o1", "wallId": "w1", "kind": "door", "offset": 1.2, "width": 0.8, "bottom": 0, "top": 2.05,
                 "hinge": "start", "swing": "left" }],
  "rooms": [{ "id": "r1", "name": "Bedroom", "type": "bedroom", "poly": [[0.06, 0.06], …], "floorMaterial": "oak" }],
  "furniture": [{ "id": "f1", "libraryId": "bed_queen", "position": { "x": 2, "y": 0, "z": 1.5 }, "rotationY": 0,
                  "size": { "w": 1.65, "d": 2.1, "h": 0.95 }, "color": "#e9e4dc", "sourceScanNode": "Bed_0" }],
  "devices": [{ "id": "d1", "kind": "ceiling_light", "name": "Bedroom ceiling", "position": { "x": 2, "y": 2.45, "z": 2 },
                "roomId": "r1", "groupId": "g1", "on": true, "color": "#ffd29a", "intensity": 1 }],
  "deviceGroups": [{ "id": "g1", "name": "Bedroom lights" }],
  "labels": [], "dimensions": []
  // optional: "underlay" (traced image + calibration), "scan" (scanned outlines kept for the overlay layer)
}
```

- Walls form a graph: nodes plus walls between node ids. Rooms hold their *interior* outline.
- `opening.offset` is measured from wall node `a` to the opening's centre.
- Furniture `position` is the footprint centre; `y` is the height of its base. In the piece's own frame, +X is the width and +Z is the front.
- Every element may carry `level`; a single floor is edited at a time.
- Older files are upgraded by migrations in `src/model/schema.ts`. Newer schema versions are refused with a clear message.

### Legacy compact format

This is the original interchange format, about 5 KB per apartment. Planform reads it and writes it exactly (*Export → Legacy compact JSON*):

```jsonc
{
  "rooms":     [{ "area": "bedroom", "poly": [[x, z], …] }],
  "walls":     [[x1, z1, x2, z2], …],               // centrelines, cut at door gaps
  "doors":     [{ "id": "Door_0", "seg": [x1, z1, x2, z2], "y": [bottom, top] }],
  "windows":   [{ "id": "Window_0", "seg": [x1, z1, x2, z2], "y": [sill, head] }],
  "furniture": [{ "t": "bed", "r": [[x, z] ×4], "y": [bottom, top] }]
}
```

On import, door gaps are bridged back into continuous walls, and furniture types (`t`) go through the same category matcher as scans.

## Architecture

```
src/
  model/       types, pure document operations (ops.ts), zod schema + migrations, legacy format, sample apartment
  geometry/    polygon ops, segments, wall mitring/pieces, room detection (planar face walk), areas, slab outline, snapping
  state/       signals store, immer-based undo/redo with transactions for drags, UI prefs
  editor2d/    viewport, SVG renderer (PlanLayers — also used for SVG/PNG export), pointer/tool interaction
  view3d/      Viewer (three.js scene diffing, cameras, picking, lights, hologram), builders, procedural textures
  library/     catalogue (metadata + plan symbols), procedural 3D models, name→category matching, thumbnails, custom GLBs
  importer/    rules table, extraction (three-free), loading pipeline, worker, synthetic fixture
  persistence/ IndexedDB (projects, blobs, cache), autosave
  export/      JSON/legacy/CSV/SVG/PNG/GLB
  ui/          shell, inspector, panels, dialogs, keyboard
```

- The document is one immutable `PlanDoc` held in a signal. Every edit goes through `apply(label, recipe)` (immer), so undo/redo just steps through snapshots, which share structure.
- The 2D view, the 3D view and the exports are all pure renderers of the document.
- The 3D view caches each wall, room, furniture item and device by a key derived from its data. Only entries whose key changed are rebuilt, and frames are drawn on demand.

## Decisions

- **Preact + signals** for a small, fast UI. **Metric only.** **One floor at a time**; every element carries a `level` field so multi-storey support can come later without changing the format.
- **Joints** (RoomPlan corner fillers) are not added to the wall graph: walls are already joined at their centreline intersections, and joints show only in the scan overlay.
- **Windows don't split walls in the legacy export.** Legacy walls are cut only at doors and openings, matching the original format.
- **Single-file build** (`vite-plugin-singlefile`, with the worker inlined as a blob), so `dist/index.html` works from `file://` as well as from any static host. The price is one ~1.5 MB file (415 kB gzipped) with no code splitting. If workers are unavailable, the importer falls back to the main thread.
- **Textures are stripped** from scans before parsing. The importer needs only geometry and names, and decoding images in a worker isn't portable.
- **Rooms aren't re-detected automatically** after wall edits, so names and colours never jump around. *Rebuild rooms from walls* re-detects them and keeps names by matching.
- Everything is procedural: no downloaded furniture assets or textures. Dependencies use permissive licences (MIT/ISC/BSD): three, preact, @preact/signals, immer, zod, polygon-clipping, fflate.

## Testing

- `npm test` runs geometry, model, schema/migration, legacy round-trip and importer tests. The importer test builds a synthetic RoomPlan-style scene, exports it to GLB with `GLTFExporter` and imports it back through the full pipeline, including a Polycam zip.
- `npm run test:e2e` runs Playwright: loading the sample, drawing a wall, undo/redo, exporting JSON, and importing the fixture scan through the worker.
  - Run `npx playwright install chromium` once, or point it at an installed Chromium with `PW_CHROMIUM=/usr/bin/chromium npm run test:e2e`.
  - Refresh the fixture with `WRITE_FIXTURE=1 npx vitest run src/importer`.
