/**
 * Builds finished bins from their parameters. Each bin is built whole and
 * then sliced into its parts, so walls and fillets line up across cuts.
 */
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import { GRIDFINITY_SPEC } from '../gridfinitySpec';
import type { Bin, BinParameters, Cell } from '../types';
import { canonicalBase, hardwareCutters, outerFootprint } from './body';
import { roundedCavity } from './cavity';
import { cavityFootprint } from './cavityOutline';
import { manifoldTriangles } from './manifold';
import { cellFootprint, PITCH, SLIVER_EPSILON } from './shared';

const BASE = GRIDFINITY_SPEC.baseProfile;

function buildBinSolid(
  wasm: ManifoldToplevel,
  bin: BinParameters,
  base: Manifold,
): Manifold {
  const footprint = cellFootprint(wasm, bin.cells);
  const bases = bin.cells.map((cell) => base.translate([
    cell.x * PITCH + PITCH / 2,
    cell.y * PITCH + PITCH / 2,
    0,
  ]));
  const body = outerFootprint(wasm, footprint)
    .extrude(bin.height - BASE.height)
    .translate([0, 0, BASE.height]);
  let solid = wasm.Manifold.union([...bases, body]);
  solid = solid.subtract(roundedCavity(
    wasm,
    cavityFootprint(wasm, bin, footprint, bin.perimeterThickness),
    bin.filletRadius,
    bin.height,
  ));
  const cutters = hardwareCutters(wasm, bin.fasteners, bin.cells);
  if (cutters.length > 0) solid = solid.subtract(wasm.Manifold.union(cutters));
  return solid;
}

/** Vertically overshoot the solid so cutter planes never coincide with its faces. */
function partCutter(
  wasm: ManifoldToplevel,
  cells: Cell[],
  height: number,
): Manifold {
  return cellFootprint(wasm, cells).extrude(height + 2).translate([0, 0, -1]);
}

/** Build finished solids from trusted parameters and return cut pieces grouped per bin. */
export function generateGeometry(
  wasm: ManifoldToplevel,
  bins: BinParameters[],
): Bin[] {
  const base = canonicalBase(wasm);
  return bins.map((bin) => {
    const solid = buildBinSolid(wasm, bin, base);
    return {
      binId: bin.binId,
      pieces: bin.pieces.map((cells) => {
        const piece = bin.pieces.length === 1
          ? solid
          : solid.intersect(partCutter(wasm, cells, bin.height));
        return {
          triangles: manifoldTriangles(piece.simplify(SLIVER_EPSILON)),
          cells,
        };
      }),
    };
  });
}
