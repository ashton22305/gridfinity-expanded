/**
 * The cavity's outline from above: the space inside the walls, plus the
 * openings, minus the dividers, with inside corners rounded.
 */
import type { CrossSection, ManifoldToplevel } from 'manifold-3d';
import { GRIDFINITY_DERIVED } from '../gridfinitySpec';
import type { BinParameters, Edge, Wall } from '../types';
import { FILLET_SEGMENTS, PITCH, signedArea, type Polygon } from './shared';

/** Far below the 1-micron output weld, so it never shows in the result. */
const EDGE_OVERLAP = 1e-4;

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
export function cavityFootprint(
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
export function roundInsideCorners(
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
