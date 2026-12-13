import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import {
  GRIDFINITY_DERIVED,
  GRIDFINITY_SPEC,
} from '../gridfinitySpec';
import type {
  Bin,
  BinParameters,
  Cell,
  Edge,
  FastenerSettings,
  Wall,
} from '../types';
import { manifoldTriangles } from './manifold';

const PITCH = GRIDFINITY_SPEC.gridPitch;
const BASE = GRIDFINITY_SPEC.baseProfile;
const FILLET_SEGMENTS = 32;
/** Collapses sub-micron boolean slivers; far below visible or sliceable size. */
const SLIVER_EPSILON = 1e-3;
/** Far below the 1-micron output weld, so it never shows in the result. */
const EDGE_OVERLAP = 1e-4;
type Polygon = [number, number][];

function roundedRect(
  wasm: ManifoldToplevel,
  width: number,
  height: number,
  radius: number,
): CrossSection {
  return wasm.CrossSection.square([width - radius * 2, height - radius * 2], true)
    .offset(radius, 'Round', 2, FILLET_SEGMENTS);
}

function profilePoints(profile: CrossSection, z: number): [number, number, number][] {
  return profile.toPolygons().flatMap((polygon) =>
    polygon.map(([x, y]) => [x, y, z] as [number, number, number]));
}

function loft(
  wasm: ManifoldToplevel,
  lower: CrossSection,
  lowerZ: number,
  upper: CrossSection,
  upperZ: number,
): Manifold {
  return wasm.Manifold.hull([
    ...profilePoints(lower, lowerZ),
    ...profilePoints(upper, upperZ),
  ]);
}

/**
 * Configuration-independent solids rebuilt identically on every generation,
 * cached for the worker's lifetime. Cached manifolds are never deleted and
 * callers must not delete them or solids derived from them by translation.
 */
interface ConstantSolids {
  base?: Manifold;
  filletSpheres: Map<number, Manifold>;
}

const constantSolids = new WeakMap<ManifoldToplevel, ConstantSolids>();

function constantsFor(wasm: ManifoldToplevel): ConstantSolids {
  let constants = constantSolids.get(wasm);
  if (!constants) {
    constants = { filletSpheres: new Map() };
    constantSolids.set(wasm, constants);
  }
  return constants;
}

function filletSphere(wasm: ManifoldToplevel, radius: number): Manifold {
  const constants = constantsFor(wasm);
  let sphere = constants.filletSpheres.get(radius);
  if (!sphere) {
    sphere = wasm.Manifold.sphere(radius, FILLET_SEGMENTS);
    constants.filletSpheres.set(radius, sphere);
  }
  return sphere;
}

/** Canonical Gridfinity base centered on the origin. */
function canonicalBase(wasm: ManifoldToplevel): Manifold {
  const constants = constantsFor(wasm);
  if (constants.base) return constants.base;
  const bottom = roundedRect(wasm, BASE.bottomWidth, BASE.bottomWidth, BASE.bottomRadius);
  const middle = roundedRect(wasm, BASE.middleWidth, BASE.middleWidth, BASE.middleRadius);
  const top = roundedRect(
    wasm,
    GRIDFINITY_SPEC.outerTopWidth,
    GRIDFINITY_SPEC.outerTopWidth,
    GRIDFINITY_SPEC.outerCornerRadius,
  );
  constants.base = wasm.Manifold.union([
    loft(wasm, bottom, 0, middle, BASE.lowerChamferHeight),
    middle
      .extrude(BASE.upperChamferStart - BASE.lowerChamferHeight)
      .translate([0, 0, BASE.lowerChamferHeight]),
    loft(wasm, middle, BASE.upperChamferStart, top, BASE.height),
  ]);
  // Force evaluation now so later booleans reuse the cached mesh.
  constants.base.numVert();
  return constants.base;
}

function cellFootprint(wasm: ManifoldToplevel, cells: Cell[]): CrossSection {
  return wasm.CrossSection.union(cells.map((cell) =>
    wasm.CrossSection.square([PITCH, PITCH])
      .translate([cell.x * PITCH, cell.y * PITCH])));
}

function signedArea(polygon: Polygon): number {
  return polygon.reduce((area, point, index) => {
    const next = polygon[(index + 1) % polygon.length];
    return area + point[0] * next[1] - point[1] * next[0];
  }, 0) / 2;
}

/**
 * The sliver of material between a corner and a rounding arc: the area to
 * add to `shape` so the corner becomes an arc tangent to both of its edges.
 * The arc uses `radius` where the edges allow, and is smaller where an edge
 * is short, such as the end of a thin divider: each corner may only use
 * half of each neighbouring edge, so two corners never overlap or eat
 * through the material between them.
 */
function cornerFill(
  previous: [number, number],
  corner: [number, number],
  next: [number, number],
  radius: number,
): Polygon | null {
  const inX = corner[0] - previous[0];
  const inY = corner[1] - previous[1];
  const outX = next[0] - corner[0];
  const outY = next[1] - corner[1];
  const inLength = Math.hypot(inX, inY);
  const outLength = Math.hypot(outX, outY);
  // How far the outline turns at this corner: 90 degrees for a square corner.
  const turn = Math.atan2(
    Math.abs(inX * outY - inY * outX),
    inX * outX + inY * outY,
  );
  const tangentLength = Math.min(
    radius * Math.tan(turn / 2),
    inLength / 2,
    outLength / 2,
  );
  if (tangentLength < 1e-6) return null;
  const arcRadius = tangentLength / Math.tan(turn / 2);

  const inUnit = [inX / inLength, inY / inLength];
  const outUnit = [outX / outLength, outY / outLength];
  const start: [number, number] = [
    corner[0] - inUnit[0] * tangentLength,
    corner[1] - inUnit[1] * tangentLength,
  ];
  const end: [number, number] = [
    corner[0] + outUnit[0] * tangentLength,
    corner[1] + outUnit[1] * tangentLength,
  ];
  // The corner turns clockwise, so the arc's centre is to the right of the
  // incoming edge, outside the shape.
  const centre = [start[0] + inUnit[1] * arcRadius, start[1] - inUnit[0] * arcRadius];
  const startAngle = Math.atan2(start[1] - centre[1], start[0] - centre[0]);
  const segments = Math.max(1, Math.ceil(turn / (2 * Math.PI) * FILLET_SEGMENTS));
  // The arc's end points lie on the shape's edges, but rounding can place
  // them a hair outside, leaving a sliver of material along the edge. Nudge
  // them into the shape so the fill overlaps it; the overlap merges away.
  const fill: Polygon = [
    corner,
    [start[0] - inUnit[1] * EDGE_OVERLAP, start[1] + inUnit[0] * EDGE_OVERLAP],
  ];
  for (let step = 1; step < segments; step++) {
    const angle = startAngle - turn * step / segments;
    fill.push([centre[0] + Math.cos(angle) * arcRadius, centre[1] + Math.sin(angle) * arcRadius]);
  }
  fill.push([end[0] - outUnit[1] * EDGE_OVERLAP, end[1] + outUnit[0] * EDGE_OVERLAP]);
  return signedArea(fill) < 0 ? fill.reverse() : fill;
}

/**
 * Round every inside corner of the cavity outline, where it turns clockwise,
 * by adding a small fill of area. This rounds the material that pokes into
 * the cavity, such as the inner corner of an L-shaped bin or the end of a
 * divider, without ever removing more than half of any edge.
 */
function roundInsideCorners(
  wasm: ManifoldToplevel,
  shape: CrossSection,
  radius: number,
): CrossSection {
  const fills: Polygon[] = [];
  for (const polygon of shape.toPolygons()) {
    polygon.forEach((corner, index) => {
      const previous = polygon[(index + polygon.length - 1) % polygon.length];
      const next = polygon[(index + 1) % polygon.length];
      const turnsClockwise = (corner[0] - previous[0]) * (next[1] - corner[1]) -
        (corner[1] - previous[1]) * (next[0] - corner[0]) < -1e-9;
      const fill = turnsClockwise ? cornerFill(previous, corner, next, radius) : null;
      if (fill) fills.push(fill);
    });
  }
  if (fills.length === 0) return shape;
  return shape.add(new wasm.CrossSection(fills, 'Positive'));
}

/**
 * Round the inside corners of the bin's outline, such as the notch of an
 * L-shape, by growing and shrinking each corner region by `radius`. Only
 * suitable for outlines without thin parts: anything narrower than twice
 * the radius near a corner is filled in. The cavity uses
 * roundInsideCorners instead, because its dividers are thin.
 */
function closeOutlineNotches(
  wasm: ManifoldToplevel,
  footprint: CrossSection,
  radius: number,
): CrossSection {
  return wasm.CrossSection.union(footprint.decompose().map((region) => {
    const corners = region.toPolygons().flatMap((polygon) => {
      if (signedArea(polygon) < 0) return [];
      return polygon.filter((point, index) => {
        const previous = polygon[(index + polygon.length - 1) % polygon.length];
        const next = polygon[(index + 1) % polygon.length];
        return (point[0] - previous[0]) * (next[1] - point[1]) -
          (point[1] - previous[1]) * (next[0] - point[0]) < -1e-9;
      });
    });
    if (corners.length === 0) return region;

    const closed = region
      .offset(radius, 'Round', 2, FILLET_SEGMENTS)
      .offset(-radius, 'Round', 2, FILLET_SEGMENTS);
    const cornerEnvelope = wasm.CrossSection.union(corners.map((corner) =>
      wasm.CrossSection.circle(radius + SLIVER_EPSILON, FILLET_SEGMENTS).translate(corner)));
    return region.add(closed.intersect(cornerEnvelope));
  }));
}

function outerFootprint(
  wasm: ManifoldToplevel,
  sharedFootprint: CrossSection,
): CrossSection {
  const footprint = sharedFootprint
    .offset(
      -(GRIDFINITY_DERIVED.perimeterClearancePerSide + GRIDFINITY_SPEC.outerCornerRadius),
      'Square',
      2,
    )
    .offset(GRIDFINITY_SPEC.outerCornerRadius, 'Round', 2, FILLET_SEGMENTS);
  return closeOutlineNotches(wasm, footprint, GRIDFINITY_SPEC.outerCornerRadius);
}

function openingChannel(wasm: ManifoldToplevel, edge: Edge): CrossSection {
  return edge.orientation === 'h'
    ? wasm.CrossSection.square([PITCH, PITCH])
      .translate([edge.x * PITCH, edge.y * PITCH - PITCH / 2])
    : wasm.CrossSection.square([PITCH, PITCH])
      .translate([edge.x * PITCH - PITCH / 2, edge.y * PITCH]);
}

function wallFootprint(wasm: ManifoldToplevel, wall: Wall): CrossSection {
  const dx = wall.end.x - wall.start.x;
  const dy = wall.end.y - wall.start.y;
  const length = Math.hypot(dx, dy);
  const nx = -dy / length * wall.width / 2;
  const ny = dx / length * wall.width / 2;
  return new wasm.CrossSection([[
    [wall.start.x - nx, wall.start.y - ny],
    [wall.end.x - nx, wall.end.y - ny],
    [wall.end.x + nx, wall.end.y + ny],
    [wall.start.x + nx, wall.start.y + ny],
  ]]);
}

/** Complete trusted cavity footprint before its vertical floor fillet. */
function cavityFootprint(
  wasm: ManifoldToplevel,
  bin: BinParameters,
  sharedFootprint: CrossSection,
  perimeterThickness: number,
): CrossSection {
  let cavity = sharedFootprint.offset(
    -(GRIDFINITY_DERIVED.perimeterClearancePerSide + perimeterThickness),
    'Miter',
    2,
  );
  if (bin.openings.length > 0) {
    cavity = wasm.CrossSection.union([
      cavity,
      ...bin.openings.map((edge) => openingChannel(wasm, edge)),
    ]);
  }
  if (bin.walls.length > 0) {
    cavity = cavity.subtract(wasm.CrossSection.union(
      bin.walls.map((wall) => wallFootprint(wasm, wall)),
    ));
  }
  return cavity;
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

function roundedCavity(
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

const HARDWARE_OFFSET = GRIDFINITY_SPEC.hardware.centerOffset;
const HARDWARE_OFFSETS: [number, number][] = [
  [-HARDWARE_OFFSET, -HARDWARE_OFFSET],
  [-HARDWARE_OFFSET, HARDWARE_OFFSET],
  [HARDWARE_OFFSET, -HARDWARE_OFFSET],
  [HARDWARE_OFFSET, HARDWARE_OFFSET],
];

function canonicalHardwareCutter(
  wasm: ManifoldToplevel,
  radius: number,
  depth: number,
  segments: number,
): Manifold {
  return wasm.Manifold.union(HARDWARE_OFFSETS.map(([x, y]) =>
    wasm.Manifold.cylinder(depth, radius, radius, segments).translate([x, y, 0])));
}

function hardwareCutters(
  wasm: ManifoldToplevel,
  fasteners: FastenerSettings,
  cells: Cell[],
): Manifold[] {
  const hardware = GRIDFINITY_SPEC.hardware;
  const canonical = [
    ...(fasteners.magnets ? [canonicalHardwareCutter(
      wasm,
      hardware.magnet.recessDiameter / 2,
      hardware.magnet.recessDepth,
      32,
    )] : []),
    ...(fasteners.m3 ? [canonicalHardwareCutter(
      wasm,
      hardware.m3.recessDiameter / 2,
      hardware.m3.recessDepth,
      16,
    )] : []),
  ];
  return cells.flatMap((cell) => canonical.map((cutter) => cutter.translate([
    cell.x * PITCH + PITCH / 2,
    cell.y * PITCH + PITCH / 2,
    0,
  ])));
}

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
