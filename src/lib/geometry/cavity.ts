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

/** A line from a point on the cavity wall to a point on the seed, which a quarter circle will follow. */
interface Fiber {
  /** Index of the wall vertex. */
  wall: number;
  seed: [number, number];
}

/**
 * Pair each vertex of one wall contour with its nearest seed point. Where
 * neighbouring vertices pair with seed points far apart, either add a fan
 * of extra fibers around one wall vertex, or return null for a gap
 * narrower than the ball, which only the slow method can build.
 */
function fibersFor(contour: Polygon, seedPolygons: Polygon[], radius: number): Fiber[] | null {
  const projections = contour.map(([x, y]) => nearestOnContours(seedPolygons, x, y));
  const fibers: Fiber[] = [];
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
    // A bigger jump is either a fan around one wall vertex, or a gap
    // narrower than the ball, which stitching would bridge.
    if (seedStep > 2.5 * wallStep + radius / 2) {
      const fan = fanBetween(
        seedPolygons, contour, index, next, projections[index], projections[next], radius,
      );
      if (!fan) return null;
      for (const point of fan.points) fibers.push({ wall: fan.pivot, seed: point });
    }
  }
  return fibers;
}

/** Collects the vertices and triangles of a mesh. */
function meshBuilder() {
  const vertices: number[] = [];
  const triangles: number[] = [];
  return {
    vertices,
    triangles,
    addVertex(x: number, y: number, z: number): number {
      vertices.push(x, y, z);
      return vertices.length / 3 - 1;
    },
    /** Add a triangle, skipping it if two of its corners are the same vertex. */
    addTriangle(a: number, b: number, c: number) {
      if (a !== b && b !== c && a !== c) triangles.push(a, b, c);
    },
    pointOf(vertex: number): [number, number] {
      return [vertices[vertex * 3], vertices[vertex * 3 + 1]];
    },
  };
}
type MeshBuilder = ReturnType<typeof meshBuilder>;

/**
 * Add the fillet and straight wall for one wall contour, and return the
 * vertices of its floor and top outlines.
 *
 * Each fiber gets FILLET_RINGS + 1 vertices, from the seed point on the
 * floor (latitude 0) up to the wall point (the top latitude), placed at
 * q + (w − q)·sin φ for seed point q and wall point w, and then one more at
 * the top of the cavity. Fibers that meet at one point share its vertex:
 * on the floor where several reach one seed vertex (a corner of the bin),
 * and at the top latitude where several leave one wall vertex (a fan around
 * a divider end). Sharing indices, rather than placing vertices at the same
 * coordinates, keeps the mesh closed.
 */
function addSweptWall(
  mesh: MeshBuilder,
  contour: Polygon,
  fibers: Fiber[],
  radius: number,
  floorZ: number,
  topZ: number,
): { floor: number[]; top: number[] } {
  const upperZ = floorZ + radius;
  // rings[k][f]: the vertex at latitude k on fiber f.
  const rings: number[][] = [];
  const floorVertices = new Map<string, number>();
  const wallVertices = new Map<number, number>();
  const shared = <K>(map: Map<K, number>, key: K, x: number, y: number, z: number) => {
    let vertex = map.get(key);
    if (vertex === undefined) {
      vertex = mesh.addVertex(x, y, z);
      map.set(key, vertex);
    }
    return vertex;
  };
  for (let k = 0; k <= FILLET_RINGS; k++) {
    const phi = (k * Math.PI) / (2 * FILLET_RINGS);
    const scale = Math.sin(phi);
    const z = upperZ - radius * Math.cos(phi);
    rings.push(fibers.map(({ wall, seed: [qx, qy] }) => {
      const [x, y] = contour[wall];
      if (k === FILLET_RINGS) return shared(wallVertices, wall, x, y, z);
      const vx = qx + (x - qx) * scale;
      const vy = qy + (y - qy) * scale;
      if (k === 0) return shared(floorVertices, `${vx},${vy}`, vx, vy, z);
      return mesh.addVertex(vx, vy, z);
    }));
  }
  const top = contour.map(([x, y]) => mesh.addVertex(x, y, topZ));

  // Join each fiber to the next with a strip of triangles up the fillet,
  // then a quad up the straight wall to the top.
  for (let fiber = 0; fiber < fibers.length; fiber++) {
    const next = (fiber + 1) % fibers.length;
    for (let k = 0; k < FILLET_RINGS; k++) {
      mesh.addTriangle(rings[k][fiber], rings[k][next], rings[k + 1][next]);
      mesh.addTriangle(rings[k][fiber], rings[k + 1][next], rings[k + 1][fiber]);
    }
    const topHere = top[fibers[fiber].wall];
    const topNext = top[fibers[next].wall];
    mesh.addTriangle(rings[FILLET_RINGS][fiber], rings[FILLET_RINGS][next], topNext);
    mesh.addTriangle(rings[FILLET_RINGS][fiber], topNext, topHere);
  }

  // The floor outline is ring 0, without the repeats where fibers share a vertex.
  const floor: number[] = [];
  for (const vertex of rings[0]) {
    if (floor[floor.length - 1] !== vertex) floor.push(vertex);
  }
  while (floor.length > 1 && floor[0] === floor[floor.length - 1]) floor.pop();
  return { floor, top };
}

/** Fill flat outlines with triangles, facing up or down. */
function addCaps(wasm: ManifoldToplevel, mesh: MeshBuilder, outlines: number[][], upward: boolean) {
  if (outlines.length === 0) return;
  const vertices = outlines.flat();
  const polygons = outlines.map((outline) => outline.map(mesh.pointOf));
  for (const [a, b, c] of wasm.triangulate(polygons)) {
    if (upward) mesh.addTriangle(vertices[a], vertices[b], vertices[c]);
    else mesh.addTriangle(vertices[c], vertices[b], vertices[a]);
  }
}

/**
 * Build one cavity region as a single closed mesh: the rounded fillet
 * along fibers between the seed and the wall, straight walls above it, and
 * flat caps. A single mesh has no seams, so subtracting it from the bin
 * leaves no floor terraces. Returns null for a gap narrower than the ball;
 * the caller then uses the slow Minkowski sum for this region.
 */
function sweptRegionMesh(
  wasm: ManifoldToplevel,
  region: CrossSection,
  radius: number,
  floorZ: number,
  topZ: number,
): Manifold | null {
  const seedPolygons = region.toPolygons();
  const rawWall = region.offset(radius, 'Round', 2, FILLET_SEGMENTS);
  const wall = rawWall.simplify();
  rawWall.delete();
  const contours = wall.toPolygons().filter((contour) => contour.length >= 3);
  wall.delete();

  const fibers = contours.map((contour) => fibersFor(contour, seedPolygons, radius));
  if (fibers.some((contourFibers) => contourFibers === null)) return null;

  const mesh = meshBuilder();
  const floors: number[][] = [];
  const tops: number[][] = [];
  contours.forEach((contour, index) => {
    const { floor, top } = addSweptWall(mesh, contour, fibers[index]!, radius, floorZ, topZ);
    if (floor.length >= 3) floors.push(floor);
    tops.push(top);
  });
  addCaps(wasm, mesh, floors, false);
  addCaps(wasm, mesh, tops, true);

  const solid = new wasm.Manifold(new wasm.Mesh({
    numProp: 3,
    vertProperties: new Float32Array(mesh.vertices),
    triVerts: new Uint32Array(mesh.triangles),
  }));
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
