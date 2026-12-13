import { describe, expect, it } from 'vitest';
import { isInCells, limitToCells, snapPoint } from './walls';

const wall = { start: { x: 10, y: 10 }, end: { x: 30, y: 10 }, width: 1.2 };

describe('snapPoint', () => {
  it('snaps to a nearby wall end', () => {
    expect(snapPoint({ x: 12, y: 13 }, [wall])).toEqual({ x: 10, y: 10 });
  });

  it('prefers a grid corner at the same distance as a wall end', () => {
    const end = { start: { x: 0, y: 0 }, end: { x: 46, y: 42 }, width: 1.2 };
    expect(snapPoint({ x: 44, y: 42 }, [end])).toEqual({ x: 42, y: 42 });
  });

  it('rounds to the nearest half millimetre when nothing is close', () => {
    expect(snapPoint({ x: 20.3, y: 21.8 }, [wall])).toEqual({ x: 20.5, y: 22 });
  });
});

describe('limiting a wall to its bin', () => {
  const cells = new Set(['0,0', '1,0']);

  it('counts the outer edge of a cell as inside', () => {
    expect(isInCells({ x: 84, y: 20 }, cells)).toBe(true);
    expect(isInCells({ x: 85, y: 20 }, cells)).toBe(false);
  });

  it('stops a wall at the side of the bin', () => {
    expect(limitToCells({ x: 10, y: 20 }, { x: 120, y: 20 }, cells).x).toBeCloseTo(84, 0);
  });

  it('keeps an end that is already inside', () => {
    expect(limitToCells({ x: 10, y: 20 }, { x: 60, y: 30 }, cells)).toEqual({ x: 60, y: 30 });
  });
});
