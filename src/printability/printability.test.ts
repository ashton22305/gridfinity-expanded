/**
 * Builds every example design through the real pipeline, from design to
 * STL file, and checks that each part is a solid a slicer can print.
 */
import type { ManifoldToplevel } from 'manifold-3d';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildBinParameters } from '../lib/binParameters';
import { maximumOccupiedRow, mirrorMillimetrePoint } from '../lib/coordinates';
import { trianglesToStl } from '../lib/export/stl';
import { generateGeometry } from '../lib/geometry/gridfinity';
import { initManifold } from '../lib/geometry/manifold';
import { GRIDFINITY_SPEC, gridfinityHeight } from '../lib/gridfinitySpec';
import { previewLayout } from '../lib/preview';
import type { Design, Point2 } from '../lib/types';
import { bin, design, examples, smallPrinter, wideCells, wideCuts } from './designs';
import { meshDefects, stlEdgeDefects } from './meshChecks';

let wasm: ManifoldToplevel;
let slowPathRuns = 0;

beforeAll(async () => {
  wasm = await initManifold();
  // Count uses of the slow cavity method (a Minkowski sum). Manifold
  // objects share this prototype, not wasm.Manifold.prototype.
  const prototype = Object.getPrototypeOf(wasm.Manifold.cube([1, 1, 1]));
  const minkowskiSum = prototype.minkowskiSum;
  prototype.minkowskiSum = function (...args: unknown[]) {
    slowPathRuns++;
    return minkowskiSum.apply(this, args);
  };
});

beforeEach(() => {
  slowPathRuns = 0;
});

const generate = (value: Design) => generateGeometry(wasm, buildBinParameters(value));

/** Each kind of problem found in a part, with how often. Empty means printable. */
function problems(triangles: Float32Array, value: Design): Record<string, number> {
  const height = gridfinityHeight(value.heightUnits);
  const floorZ = GRIDFINITY_SPEC.baseHeight + GRIDFINITY_SPEC.floorThickness;
  const filletTop = floorZ + value.filletRadius;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let flatFilletFaces = 0;
  for (let index = 0; index < triangles.length; index += 9) {
    const z = [triangles[index + 2], triangles[index + 5], triangles[index + 8]];
    minZ = Math.min(minZ, ...z);
    maxZ = Math.max(maxZ, ...z);
    const zMid = (z[0] + z[1] + z[2]) / 3;
    if (zMid <= floorZ + 1e-4 || zMid >= filletTop - 1e-4) continue;
    // A flat triangle part-way up the fillet is a terrace step. A smooth
    // 32-segment fillet never gets this close to flat.
    const [a, b, c] = [index, index + 3, index + 6];
    const ux = triangles[b] - triangles[a];
    const uy = triangles[b + 1] - triangles[a + 1];
    const uz = triangles[b + 2] - triangles[a + 2];
    const vx = triangles[c] - triangles[a];
    const vy = triangles[c + 1] - triangles[a + 1];
    const vz = triangles[c + 2] - triangles[a + 2];
    const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    const length = Math.hypot(...normal);
    if (length > 1e-9 && Math.abs(normal[2]) / length > 0.9999) flatFilletFaces++;
  }
  const stl = stlEdgeDefects(trianglesToStl(triangles));
  const counts: Record<string, number> = {
    ...meshDefects(triangles),
    stlBoundaryEdges: stl.boundaryEdges,
    stlNonManifoldEdges: stl.nonManifoldEdges,
    flatFilletFaces,
    bottomNotAtZero: Math.abs(minZ) > 1e-4 ? 1 : 0,
    topNotAtBinHeight: Math.abs(maxZ - height) > 1e-3 ? 1 : 0,
    noTriangles: triangles.length === 0 ? 1 : 0,
  };
  return Object.fromEntries(Object.entries(counts).filter(([, count]) => count > 0));
}

/** Triangles flat on the top of the bin, away from its outside walls. */
function dividerTopFaces(triangles: Float32Array, height: number): number {
  let count = 0;
  for (let index = 0; index < triangles.length; index += 9) {
    const flatOnTop = [2, 5, 8].every((axis) => Math.abs(triangles[index + axis] - height) < 1e-4);
    const x = (triangles[index] + triangles[index + 3] + triangles[index + 6]) / 3;
    const y = (triangles[index + 1] + triangles[index + 4] + triangles[index + 7]) / 3;
    if (flatOnTop && x > 5 && x < 79 && y > 5 && y < 79) count++;
  }
  return count;
}

/** Divider ends with no point on the bin's top within 0.1 mm. */
function missingDividerEnds(value: Design, parts: Float32Array[], ends: Point2[]): Point2[] {
  const height = gridfinityHeight(value.heightUnits);
  const row = maximumOccupiedRow(value);
  return ends.filter((end) => {
    const target = mirrorMillimetrePoint(end, row);
    return !parts.some((triangles) => {
      for (let index = 0; index < triangles.length; index += 3) {
        if (Math.abs(triangles[index + 2] - height) < 1e-4 &&
            Math.hypot(triangles[index] - target.x, triangles[index + 1] - target.y) < 0.1) return true;
      }
      return false;
    });
  });
}

describe('every part of every example is printable', () => {
  it.each(examples)('$name', (example) => {
    const parts = generate(example.design).flatMap((generated) => generated.pieces);
    const triangles = parts.map((part) => part.triangles);

    if (example.parts !== undefined) expect(parts).toHaveLength(example.parts);
    triangles.forEach((part, index) => {
      expect(problems(part, example.design), `part ${index + 1}`).toEqual({});
    });
    if (example.hasDividerTop) {
      const height = gridfinityHeight(example.design.heightUnits);
      expect(dividerTopFaces(triangles[0], height), 'divider top').toBeGreaterThan(0);
    }
    if (example.dividerEnds) {
      expect(missingDividerEnds(example.design, triangles, example.dividerEnds), 'dividers stop short of')
        .toEqual([]);
    }
    if (!example.allowsSlowPath) expect(slowPathRuns, 'uses of the slow cavity method').toBe(0);
  });
});

describe('coordinates', () => {
  it('flips the design so the top row of the editor is at the back', () => {
    const value = design([bin('top', [{ x: 0, y: 0 }]), bin('bottom', [{ x: 0, y: 2 }])]);
    const parameters = buildBinParameters(value);
    expect(parameters.map((parameter) => parameter.cells[0].y)).toEqual([2, 0]);

    const [top, bottom] = generateGeometry(wasm, parameters);
    const minY = (triangles: Float32Array) =>
      Math.min(...triangles.filter((_, index) => index % 3 === 1));
    expect(minY(bottom.pieces[0].triangles)).toBeLessThan(minY(top.pieces[0].triangles));
  });

  it('spaces the parts of a cut bin 0.3 mm apart in the preview', () => {
    const value = design([bin('bin-1', wideCells, { cuts: wideCuts })], { printer: smallPrinter });
    const offsets = [...new Set(previewLayout(generate(value), value).map((piece) => piece.previewOffset.x))]
      .sort((a, b) => a - b);
    expect(offsets.length).toBeGreaterThanOrEqual(2);
    expect(offsets[1] - offsets[0]).toBeCloseTo(0.3, 6);
  });
});
