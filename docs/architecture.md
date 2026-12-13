# How the app works

Gridfinity Expanded is a React app with no server. You edit a flat, 2D design. The app turns it into 3D triangles, then uses those same triangles for both the preview and the STL files.

## From design to STL

```mermaid
flowchart TD
  Editors["Editor panels"] -->|edit| Store["Store: the current Design"]
  Store --> Hook["useBinGeometry"]
  Hook --> Params["buildBinParameters: one request per bin"]
  Params --> Worker["Web worker: generateGeometry"]
  Worker --> Bins["Finished bins: lists of triangles"]
  Bins --> Viewer["BabylonViewer: 3D preview"]
  Bins --> Export["ExportMenu: STL files"]
```

1. **Edit.** The panels change the `Design` in the store by calling its commands, such as `paintCell` or `addWall`.
2. **Translate.** `buildBinParameters` turns the design into one self-contained request per bin. It converts heights to millimetres, splits the bin's cells into parts along its cuts, and flips the Y axis ([why](./geometry.md#coordinates)).
3. **Build.** `useBinGeometry` sends the requests to a background worker, so the page stays responsive. A typical bin takes 10–100 ms. [How a bin is built](./geometry.md) covers what happens there.
4. **Show and export.** The preview and the STL files use the same triangles. The preview also leaves a small gap between the parts of a cut bin, which never reaches the STL.

## The main types

They are all in [`src/lib/types.ts`](../src/lib/types.ts).

| Type | What it is |
| --- | --- |
| `Design` | Everything the user has chosen: the bins, plus settings shared by all of them |
| `BinDesign` | One bin in the editor: its cells, openings, walls, and cuts |
| `BinParameters` | One bin, translated into a request for the geometry code |
| `Bin` | One finished bin, made of one or more `BinPiece`s |
| `BinPiece` | One printable part: its triangles, and the cells it covers |
| `PrintableObject` | A part with its STL filename |

## Where to find things

| Path | What is there |
| --- | --- |
| `src/App.tsx` | Page layout, and the connection between the pieces |
| `src/store.ts` | The current design, and every command that changes it |
| `src/components/sidebar/` | The editors (left panel) and settings (right panel) |
| `src/components/viewer/` | The 3D preview. `scene.ts` sets up the Babylon.js scene, and `BabylonViewer.tsx` connects it to React |
| `src/hooks/useBinGeometry.ts` | When to generate, and which results to ignore |
| `src/workers/` | The background worker that runs the geometry code |
| `src/lib/` | Logic that does not depend on the UI: cuts, drawing walls, printer fit, coordinates |
| `src/lib/geometry/` | The 3D modelling. Start at `gridfinity.ts`, which puts a bin together from `body.ts` and `cavity.ts` |
| `src/lib/export/` | Naming and writing STL files |
| `src/printability/` | Tests that build example bins and check every part is printable |
| `e2e/` | Browser tests |

Styling comes from the [Mantine](https://mantine.dev/) theme in `src/theme.ts`. `src/index.css` handles page layout, and `src/components/sidebar/editor.css` styles the grid editors.

## Things that may surprise you

**Changing a bin's shape clears its openings, walls, and cuts.** They may not make sense on the new shape. The app then adds back any cuts needed to fit the printer.

**Painting away from the selected bin starts a new one.** This is decided when you press the pointer down, and the whole stroke then belongs to that bin.

**The geometry code does not check its input.** The controls are expected to allow only valid values. For example, lowering the height also lowers the fillet radius if it no longer fits. If you add a control, limit its range there.

**Edits can arrive faster than bins are built.** The worker can't be interrupted, so while it's busy, only the newest edit waits for its turn and older ones are dropped. Every edit also increases a revision number, and `useBinGeometry` ignores any result that isn't for the latest one. It also waits for a paint stroke to finish before building.

**Nothing is saved between visits.** Bins are rebuilt on every change and every page load. Earlier versions kept them in the browser's IndexedDB, and `src/main.tsx` deletes that old data.

**The preview gets a design along with its bins.** It is the design those bins were built from, which may be slightly behind the one being edited.
