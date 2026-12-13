/**
 * How the Walls editor turns pointer positions into walls. All positions
 * are millimetres in editor coordinates.
 */
import { GRIDFINITY_SPEC } from './gridfinitySpec';
import type { Point2, Wall } from './types';

const PITCH = GRIDFINITY_SPEC.gridPitch;
/** How close the pointer must be to snap to a wall end or grid corner. */
const SNAP_DISTANCE = 5;
/** Walls shorter than this when the pointer is released are dropped. */
export const MIN_WALL_LENGTH = 5;
export const DEFAULT_WALL_WIDTH = 1.2;

export function wallLength(wall: Wall): number {
  return Math.hypot(wall.end.x - wall.start.x, wall.end.y - wall.start.y);
}

/**
 * Snap a point to the nearest grid corner or existing wall end within
 * 5 mm, preferring a grid corner when both are equally close. Otherwise
 * round it to the nearest 0.5 mm.
 */
export function snapPoint(point: Point2, walls: Wall[]): Point2 {
  const corner = { x: Math.round(point.x / PITCH) * PITCH, y: Math.round(point.y / PITCH) * PITCH };
  const targets = [...walls.flatMap((wall) => [wall.start, wall.end]), corner];
  let nearest: Point2 | null = null;
  let nearestDistance = SNAP_DISTANCE;
  for (const target of targets) {
    const distance = Math.hypot(point.x - target.x, point.y - target.y);
    if (distance <= nearestDistance) {
      nearest = target;
      nearestDistance = distance;
    }
  }
  return nearest ?? { x: Math.round(point.x * 2) / 2, y: Math.round(point.y * 2) / 2 };
}

/**
 * Whether a point is in or on the edge of one of the cells, given as
 * `cellKey` strings. A point on a cell's edge counts, so walls can reach
 * the bin's sides.
 */
export function isInCells(point: Point2, cellKeys: Set<string>): boolean {
  const epsilon = 0.01;
  for (const dx of [-epsilon, epsilon]) {
    for (const dy of [-epsilon, epsilon]) {
      const x = Math.floor((point.x + dx) / PITCH);
      const y = Math.floor((point.y + dy) / PITCH);
      if (cellKeys.has(`${x},${y}`)) return true;
    }
  }
  return false;
}

/**
 * Walk from `start` towards `end` in 0.5 mm steps and stop at the last
 * point still inside the cells, so a wall can't be drawn out of its bin.
 */
export function limitToCells(start: Point2, end: Point2, cellKeys: Set<string>): Point2 {
  const steps = Math.max(1, Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / 0.5));
  let last = start;
  for (let index = 1; index <= steps; index++) {
    const amount = index / steps;
    const point = { x: start.x + (end.x - start.x) * amount, y: start.y + (end.y - start.y) * amount };
    if (!isInCells(point, cellKeys)) return last;
    last = point;
  }
  return end;
}
