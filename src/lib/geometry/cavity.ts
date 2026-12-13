/**
 * The rounded cavity: the shape a ball carves by rolling around the bottom
 * of the cavity outline. See "The rounded cavity" in docs/geometry.md.
 */
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { GRIDFINITY_SPEC } from '../gridfinitySpec';
import { roundInsideCorners } from './cavityOutline';
import { constantsFor, FILLET_SEGMENTS, type Polygon } from './shared';

function filletSphere(wasm: ManifoldToplevel, radius: number): Manifold {
  const constants = constantsFor(wasm);
  let sphere = constants.filletSpheres.get(radius);
  if (!sphere) {
    sphere = wasm.Manifold.sphere(radius, FILLET_SEGMENTS);
    constants.filletSpheres.set(radius, sphere);
  }
  return sphere;
}

/** Latitude steps of the floor fillet, matching a 32-segment sphere. */
const FILLET_RINGS = FILLET_SEGMENTS / 4;

interface ContourPoint {
  point: [number, number];
  contour: number;
  /** Index of the segment the point lies on, from vertex `segment` to the next. */
  segment: number;
}

/** Nearest point on any contour segment to the given point. */
function nearestOnContours(
  contours: Polygon[],
  x: number,
  y: number,
): ContourPoint {
  let best: ContourPoint = { point: contours[0][0], contour: 0, segment: 0 };
  let bestDistance = Infinity;
  contours.forEach((contour, contourIndex) => {
    for (let index = 0; index < contour.length; index++) {
      const [ax, ay] = contour[index];
      const [bx, by] = contour[(index + 1) % contour.length];
      const dx = bx - ax;
      const dy = by - ay;
      const lengthSq = dx * dx + dy * dy;
      const t = lengthSq > 0
        ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / lengthSq))
        : 0;
      const px = ax + t * dx;
      const py = ay + t * dy;
      const distance = (x - px) * (x - px) + (y - py) * (y - py);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { point: [px, py], contour: contourIndex, segment: index };
      }
    }
  });
  return best;
}

/** How much farther than the fillet radius a fan's seed points may be from its pivot. */
const FAN_TOLERANCE = 0.1;

/**
 * Where a wall corner points into the cavity, such as the rounded end of a
 * divider, one wall point faces a whole arc of the seed, so neighbouring
 * wall points can be paired with seed points far apart. Returns the wall
 * point the arc pivots around and the seed points in between, or null when
 * the jump is a genuine narrow waist in the seed.
 */
function fanBetween(
  seedPolygons: Polygon[],
  wall: Polygon,
  from: number,
  to: number,
  start: ContourPoint,
  end: ContourPoint,
  radius: number,
): { pivot: number; points: [number, number][] } | null {
  if (start.contour !== end.contour) return null;
  const seed = seedPolygons[start.contour];
  const points: [number, number][] = [];
  for (let index = start.segment; index !== end.segment; index = (index + 1) % seed.length) {
    points.push(seed[(index + 1) % seed.length]);
    if (points.length > seed.length / 2) return null;
  }
  const reach = radius * (1 + FAN_TOLERANCE);
  for (const pivot of [from, to]) {
    const [px, py] = wall[pivot];
    if ([start.point, ...points, end.point].every(([x, y]) => Math.hypot(x - px, y - py) <= reach)) {
      return { pivot, points };
    }
  }
  return null;
}

/**
 * One cavity region as a single closed mesh: the floor fillet as latitude
 * rings interpolated along nearest-point projection fibers between the
 * region and its wall polygon, straight walls above, and triangulated caps.
 * Every wall vertex lies exactly the fillet radius from the region and
 * projection fibers never cross, so the ring interpolation q + (w − q)·sin φ
 * traces the exact spherical sweep surface, with sphere corners emerging
 * where fibers fan around a region vertex. A single mesh has no seams, so
 * the final subtract meets it transversally everywhere — no boolean chatter
 * and no floor terraces. Returns null when a wall vertex projects
 * discontinuously (a waist narrower than the sweep diameter); the caller
 * falls back to the Minkowski sweep for that region.
 */
function sweptRegionMesh(
  wasm: ManifoldToplevel,
  region: CrossSection,
  radius: number,
  floorZ: number,
  topZ: number,
): Manifold | null {
  const upperZ = floorZ + radius;
  const seedPolygons = region.toPolygons();
  const rawWall = region.offset(radius, 'Round', 2, FILLET_SEGMENTS);
  const wall = rawWall.simplify();
  rawWall.delete();
  const wallPolygons = wall.toPolygons();
  wall.delete();

  const vertices: number[] = [];
  const addVertex = (x: number, y: number, z: number): number => {
    vertices.push(x, y, z);
    return vertices.length / 3 - 1;
  };
  const triangles: number[] = [];
  const emit = (a: number, b: number, c: number) => {
    if (a !== b && b !== c && a !== c) triangles.push(a, b, c);
  };

  const floorPolygons: Polygon[] = [];
  const floorIndices: number[][] = [];
  const topPolygons: Polygon[] = [];
  const topIndices: number[][] = [];

  for (const contour of wallPolygons) {
    if (contour.length < 3) continue;
    const projections = contour.map(([x, y]) => nearestOnContours(seedPolygons, x, y));
    // Each fiber joins a wall vertex to a seed point. Usually there is one
    // per wall vertex; a fan adds several for one wall vertex.
    const fibers: { wall: number; seed: [number, number] }[] = [];
    for (let index = 0; index < contour.length; index++) {
      const next = (index + 1) % contour.length;
      fibers.push({ wall: index, seed: projections[index].point });
      const wallStep = Math.hypot(
        contour[next][0] - contour[index][0],
        contour[next][1] - contour[index][1],
      );
      const seedStep = Math.hypot(
        projections[next].point[0] - projections[index].point[0],
        projections[next].point[1] - projections[index].point[1],
      );
      // Concave trims stretch and skip projections by a few chord lengths.
      // A bigger jump is either a fan around one wall vertex, which gets
      // extra fibers, or a waist narrower than the sweep diameter, which
      // stitching would bridge.
      if (seedStep > 2.5 * wallStep + radius / 2) {
        const fan = fanBetween(
          seedPolygons, contour, index, next, projections[index], projections[next], radius,
        );
        if (!fan) return null;
        for (const point of fan.points) fibers.push({ wall: fan.pivot, seed: point });
      }
    }

    // rings[k][f]: vertex at latitude k on fiber f. Fibers that meet at one
    // point share its vertex, closing fans by index instead of by
    // coincident vertices: on ring 0 where several fibers reach one seed
    // vertex (a corner of the bin), and on the top ring where several leave
    // one wall vertex (a fan around a divider end).
    const rings: number[][] = [];
    const floorKeys = new Map<string, number>();
    const wallRing = new Map<number, number>();
    for (let k = 0; k <= FILLET_RINGS; k++) {
      const phi = (k * Math.PI) / (2 * FILLET_RINGS);
      const scale = Math.sin(phi);
      const z = upperZ - radius * Math.cos(phi);
      rings.push(fibers.map(({ wall: wallIndex, seed: [qx, qy] }) => {
        const [x, y] = contour[wallIndex];
        if (k === FILLET_RINGS) {
          let existing = wallRing.get(wallIndex);
          if (existing === undefined) {
            existing = addVertex(x, y, z);
            wallRing.set(wallIndex, existing);
          }
          return existing;
        }
        const vx = qx + (x - qx) * scale;
        const vy = qy + (y - qy) * scale;
        if (k > 0) return addVertex(vx, vy, z);
        const key = `${vx},${vy}`;
        let existing = floorKeys.get(key);
        if (existing === undefined) {
          existing = addVertex(vx, vy, z);
          floorKeys.set(key, existing);
        }
        return existing;
      }));
    }
    const top = contour.map(([x, y]) => addVertex(x, y, topZ));

    for (let fiber = 0; fiber < fibers.length; fiber++) {
      const next = (fiber + 1) % fibers.length;
      for (let k = 0; k < FILLET_RINGS; k++) {
        emit(rings[k][fiber], rings[k][next], rings[k + 1][next]);
        emit(rings[k][fiber], rings[k + 1][next], rings[k + 1][fiber]);
      }
      const topHere = top[fibers[fiber].wall];
      const topNext = top[fibers[next].wall];
      emit(rings[FILLET_RINGS][fiber], rings[FILLET_RINGS][next], topNext);
      emit(rings[FILLET_RINGS][fiber], topNext, topHere);
    }

    const floorContour: number[] = [];
    for (const ringIndex of rings[0]) {
      if (floorContour[floorContour.length - 1] !== ringIndex) floorContour.push(ringIndex);
    }
    while (floorContour.length > 1 && floorContour[0] === floorContour[floorContour.length - 1]) {
      floorContour.pop();
    }
    if (floorContour.length >= 3) {
      floorPolygons.push(floorContour.map((v) =>
        [vertices[v * 3], vertices[v * 3 + 1]] as [number, number]));
      floorIndices.push(floorContour);
    }
    topPolygons.push(contour);
    topIndices.push(top);
  }

  for (const [polygons, indices, upward] of [
    [floorPolygons, floorIndices, false],
    [topPolygons, topIndices, true],
  ] as const) {
    if (polygons.length === 0) continue;
    const flat = indices.flat();
    for (const triangle of wasm.triangulate(polygons)) {
      const [a, b, c] = [flat[triangle[0]], flat[triangle[1]], flat[triangle[2]]];
      if (upward) emit(a, b, c);
      else emit(c, b, a);
    }
  }

  const mesh = new wasm.Mesh({
    numProp: 3,
    vertProperties: new Float32Array(vertices),
    triVerts: new Uint32Array(triangles),
  });
  const solid = new wasm.Manifold(mesh);
  if (solid.numVert() === 0) {
    solid.delete();
    return null;
  }
  return solid;
}

function sphericalSweep(
  seed: CrossSection,
  sphere: Manifold,
  height: number,
  upperZ: number,
): Manifold {
  const rawExtrusion = seed.extrude(height - upperZ);
  const extrusion = rawExtrusion.translate([0, 0, upperZ]);
  const result = extrusion.minkowskiSum(sphere);
  rawExtrusion.delete();
  extrusion.delete();
  return result;
}

export function roundedCavity(
  wasm: ManifoldToplevel,
  footprint: CrossSection,
  radius: number,
  height: number,
): Manifold {
  const floorZ = GRIDFINITY_SPEC.baseHeight + GRIDFINITY_SPEC.floorThickness;
  if (radius === 0) {
    return footprint.extrude(height - floorZ).translate([0, 0, floorZ]);
  }

  const upperZ = floorZ + radius;
  const roundedFootprint = roundInsideCorners(wasm, footprint, radius);
  const rawSeed = roundedFootprint.offset(-radius, 'Round', 2, FILLET_SEGMENTS);
  const seed = rawSeed.simplify();
  roundedFootprint.delete();
  rawSeed.delete();

  const regions = seed.decompose();
  if (regions.length === 0) {
    const empty = seed.extrude(radius);
    seed.delete();
    return empty;
  }
  const cavities = regions.map((region) => {
    const swept = sweptRegionMesh(wasm, region, radius, floorZ, height + 1);
    if (swept) return swept;
    return sphericalSweep(region, filletSphere(wasm, radius), height, upperZ);
  });
  regions.forEach((region) => region.delete());
  seed.delete();
  if (cavities.length === 1) return cavities[0];
  const result = wasm.Manifold.union(cavities);
  cavities.forEach((cavity) => cavity.delete());
  return result;
}
