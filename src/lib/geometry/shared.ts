/**
 * Values and helpers used by several steps of building a bin.
 */
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { GRIDFINITY_SPEC } from '../gridfinitySpec';
import type { Cell } from '../types';

export const PITCH = GRIDFINITY_SPEC.gridPitch;
export const FILLET_SEGMENTS = 32;
/** Collapses sub-micron boolean slivers; far below visible or sliceable size. */
export const SLIVER_EPSILON = 1e-3;
export type Polygon = [number, number][];

/**
 * Solids that are the same for every bin, such as the stepped base, built
 * once and kept for as long as the worker runs. Never delete them, or any
 * copy of them made with translate().
 */
interface ConstantSolids {
  base?: Manifold;
  filletSpheres: Map<number, Manifold>;
}

const constantSolids = new WeakMap<ManifoldToplevel, ConstantSolids>();

export function constantsFor(wasm: ManifoldToplevel): ConstantSolids {
  let constants = constantSolids.get(wasm);
  if (!constants) {
    constants = { filletSpheres: new Map() };
    constantSolids.set(wasm, constants);
  }
  return constants;
}

export function cellFootprint(wasm: ManifoldToplevel, cells: Cell[]): CrossSection {
  return wasm.CrossSection.union(cells.map((cell) =>
    wasm.CrossSection.square([PITCH, PITCH])
      .translate([cell.x * PITCH, cell.y * PITCH])));
}

export function signedArea(polygon: Polygon): number {
  return polygon.reduce((area, point, index) => {
    const next = polygon[(index + 1) % polygon.length];
    return area + point[0] * next[1] - point[1] * next[0];
  }, 0) / 2;
}
