/**
 * The outside of a bin: the stepped base under each cell, the outline of
 * its walls, and the magnet and screw holes in its base.
 */
import type { CrossSection, Manifold, ManifoldToplevel } from 'manifold-3d';
import { GRIDFINITY_DERIVED, GRIDFINITY_SPEC } from '../gridfinitySpec';
import type { Cell, FastenerSettings } from '../types';
import { constantsFor, FILLET_SEGMENTS, PITCH, signedArea, SLIVER_EPSILON } from './shared';

const BASE = GRIDFINITY_SPEC.baseProfile;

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

/** Canonical Gridfinity base centered on the origin. */
export function canonicalBase(wasm: ManifoldToplevel): Manifold {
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

export function outerFootprint(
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

export function hardwareCutters(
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
