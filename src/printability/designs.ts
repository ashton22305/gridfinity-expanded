/** Example designs the printability tests build. Add one for any new kind of shape. */
import { gridfinityHeight, maximumFilletRadius } from '../lib/gridfinitySpec';
import { cutsForPrinter } from '../lib/printers';
import type { BinDesign, Cell, Design, Edge, Point2, Wall } from '../lib/types';

export interface Example {
  name: string;
  design: Design;
  /** How many printable parts the design makes, when that matters. */
  parts?: number;
  /** A divider crosses the middle of the bin, so its top must be there. */
  hasDividerTop?: boolean;
  /** Divider ends, in editor millimetres, that must reach the top of the bin. */
  dividerEnds?: Point2[];
  /** Allow the slow cavity method, which should only be needed for narrow gaps. */
  allowsSlowPath?: boolean;
}

export function rectangle(width: number, depth: number, offsetX = 0, offsetY = 0): Cell[] {
  return Array.from({ length: depth }, (_, y) =>
    Array.from({ length: width }, (_, x) => ({ x: x + offsetX, y: y + offsetY })),
  ).flat();
}

const irregular: Cell[] = [
  { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
  { x: 0, y: 1 }, { x: 1, y: 1 }, { x: 0, y: 2 },
];
const lShape: Cell[] = [
  { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 },
];
const uShape: Cell[] = [
  { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
  { x: 0, y: 1 }, { x: 2, y: 1 },
  { x: 0, y: 2 }, { x: 2, y: 2 },
];
const ring: Cell[] = [
  { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 },
  { x: 0, y: 1 }, { x: 2, y: 1 },
  { x: 0, y: 2 }, { x: 1, y: 2 }, { x: 2, y: 2 },
];
const staircase = Array.from({ length: 6 }, (_, y) =>
  Array.from({ length: 6 - y }, (_, x) => ({ x, y }))).flat();

const h = (x: number, y: number): Edge => ({ orientation: 'h', x, y });
const v = (x: number, y: number): Edge => ({ orientation: 'v', x, y });
const wall = (x1: number, y1: number, x2: number, y2: number, width = 1.6): Wall => ({
  start: { x: x1, y: y1 },
  end: { x: x2, y: y2 },
  width,
});

export const bin = (id: string, cells: Cell[], patch: Partial<BinDesign> = {}): BinDesign =>
  ({ id, cells, openings: [], walls: [], cuts: [], ...patch });

export const design = (bins: BinDesign[], patch: Partial<Design> = {}): Design => ({
  heightUnits: 3,
  perimeterThickness: 1.2,
  filletRadius: 2.8,
  fasteners: { magnets: false, m3: false },
  printer: { name: 'Validation bed', bedWidth: 300, bedDepth: 300 },
  bins,
  ...patch,
});

export const smallPrinter = { name: 'Small validation bed', bedWidth: 100, bedDepth: 100 };
export const wideCells = rectangle(6, 1);
export const wideCuts = cutsForPrinter(wideCells, smallPrinter);
const ringCuts = cutsForPrinter(ring, smallPrinter);
const square = rectangle(2, 2);

export const examples: Example[] = [
  { name: '1x1 default', design: design([bin('bin-1', rectangle(1, 1))]) },
  { name: 'irregular shape', design: design([bin('bin-1', irregular)]) },
  { name: 'L-shape', design: design([bin('bin-1', lShape)]) },
  { name: 'U-shape', design: design([bin('bin-1', uShape)]) },
  { name: 'ring with a hole', design: design([bin('bin-1', ring)]) },
  { name: '21-cell staircase', design: design([bin('bin-1', staircase)]) },
  { name: 'outer opening', design: design([bin('bin-1', square, { openings: [h(0, 0)] })]) },
  { name: 'opening into a hole', design: design([bin('bin-1', ring, { openings: [v(1, 1)] })]) },
  {
    name: 'full-height divider',
    design: design([bin('bin-1', square, { walls: [wall(6, 42, 78, 42, 2)] })]),
    hasDividerTop: true,
  },
  {
    name: 'T-shaped divider junction',
    design: design([bin('bin-1', square, { walls: [wall(5, 42, 79, 42, 2), wall(42, 5, 42, 42, 2)] })]),
    hasDividerTop: true,
  },
  {
    name: 'cross-shaped divider junction',
    design: design([bin('bin-1', square, { walls: [wall(5, 21, 79, 21), wall(42, 5, 42, 79, 2)] })]),
    hasDividerTop: true,
  },
  {
    name: 'divider with a free end',
    design: design([bin('bin-1', square, { walls: [wall(42, 0, 42, 60, 1.2)] })]),
    dividerEnds: [{ x: 42, y: 60 }],
  },
  {
    name: 'free-standing diagonal divider',
    design: design([bin('bin-1', square, { walls: [wall(15, 20, 65, 55, 1.2)] })]),
    dividerEnds: [{ x: 15, y: 20 }, { x: 65, y: 55 }],
  },
  {
    name: 'doorway between dividers',
    design: design([bin('bin-1', square, { walls: [wall(42, 0, 42, 36, 1.2), wall(42, 48, 42, 84, 1.2)] })]),
    dividerEnds: [{ x: 42, y: 36 }, { x: 42, y: 48 }],
  },
  {
    name: 'free divider ends, large fillet',
    design: design([bin('bin-1', square, { walls: [wall(20, 42, 64, 42, 1.2)] })], { filletRadius: 5 }),
    dividerEnds: [{ x: 20, y: 42 }, { x: 64, y: 42 }],
  },
  {
    name: 'thinnest free-standing divider',
    design: design([bin('bin-1', square, { walls: [wall(20, 42, 64, 42, 0.4)] })]),
    dividerEnds: [{ x: 20, y: 42 }, { x: 64, y: 42 }],
  },
  {
    name: 'free divider ends, largest fillet',
    design: design(
      [bin('bin-1', square, { walls: [wall(42, 0, 42, 27, 1.2), wall(42, 57, 42, 84, 1.2)] })],
      { filletRadius: 8 },
    ),
    dividerEnds: [{ x: 42, y: 27 }, { x: 42, y: 57 }],
  },
  {
    name: 'divider end too close to the side',
    design: design([bin('bin-1', lShape, { walls: [wall(10, 21, 35, 21, 1.2)] })], { filletRadius: 5 }),
    dividerEnds: [{ x: 35, y: 21 }],
    allowsSlowPath: true,
  },
  {
    name: 'magnet and M3 recesses',
    design: design([bin('bin-1', square)], { fasteners: { magnets: true, m3: true } }),
  },
  { name: 'no fillet', design: design([bin('bin-1', irregular)], { filletRadius: 0 }) },
  { name: 'large fillet', design: design([bin('bin-1', ring)], { filletRadius: 5 }) },
  {
    name: 'minimum height, largest fillet',
    design: design([bin('bin-1', uShape)], {
      heightUnits: 2,
      filletRadius: maximumFilletRadius(gridfinityHeight(2)),
    }),
  },
  {
    name: 'two bins',
    design: design([bin('bin-1', rectangle(1, 2)), bin('bin-2', rectangle(1, 2, 2, 0))]),
    parts: 2,
  },
  {
    name: 'row cut for a small printer',
    design: design([bin('bin-1', wideCells, { cuts: wideCuts })], { printer: smallPrinter }),
    parts: 4,
  },
  {
    name: 'ring cut for a small printer',
    design: design([bin('bin-1', ring, { cuts: ringCuts })], { printer: smallPrinter }),
  },
  {
    name: 'divider sliced by cuts',
    design: design(
      [bin('bin-1', wideCells, { cuts: wideCuts, walls: [wall(8, 21, 244, 21)] })],
      { printer: smallPrinter },
    ),
    parts: 4,
  },
];
