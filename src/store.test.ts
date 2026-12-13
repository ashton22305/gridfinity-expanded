import { beforeEach, describe, expect, it } from 'vitest';
import { cutKey } from './lib/cuts';
import type { Design } from './lib/types';
import { DEFAULT_DESIGN, MAX_GRID, PANEL_MAX_WIDTH, PANEL_MIN_WIDTH, useAppStore } from './store';

function copyDesign(): Design {
  return structuredClone(DEFAULT_DESIGN);
}

beforeEach(() => {
  useAppStore.setState({ design: copyDesign(), selectedBinId: 'bin-1', gridCols: 7, gridRows: 7 });
});

function withBins(bins: Design['bins']) {
  useAppStore.setState({ design: { ...copyDesign(), bins } });
}

const row = (count: number, y = 0) => Array.from({ length: count }, (_, x) => ({ x, y }));
const verticalCut = (x: number, from: number, to: number) => ({ start: { x, y: from }, end: { x, y: to } });
const wall = (x: number) => ({ start: { x, y: 5 }, end: { x, y: 30 }, width: 1.2 });

describe('explicit design commands', () => {
  it('paints a user-selected new bin', () => {
    const state = useAppStore.getState();
    state.startNewBin();
    const newId = useAppStore.getState().selectedBinId;
    useAppStore.getState().paintCell({ x: 2, y: 0 });
    const design = useAppStore.getState().design;
    expect(design.bins.find((bin) => bin.id === newId)?.cells).toEqual([{ x: 2, y: 0 }]);
    expect(design.bins.find((bin) => bin.id === 'bin-1')?.cells).toHaveLength(4);
  });

  it('creates and selects a new bin when painting outside the selected footprint', () => {
    useAppStore.getState().paintCell({ x: 4, y: 0 });

    const state = useAppStore.getState();
    expect(state.selectedBinId).toBe('bin-2');
    expect(state.design.bins.find((bin) => bin.id === 'bin-2')?.cells).toEqual([{ x: 4, y: 0 }]);
    expect(state.design.bins.find((bin) => bin.id === 'bin-1')?.cells).toHaveLength(4);
  });

  it('keeps connected painting in the selected bin', () => {
    useAppStore.getState().paintCell({ x: 2, y: 0 });

    const state = useAppStore.getState();
    expect(state.selectedBinId).toBe('bin-1');
    expect(state.design.bins).toHaveLength(1);
    expect(state.design.bins[0].cells).toContainEqual({ x: 2, y: 0 });
  });

  it('starts a new bin when the painted cell only touches another bin', () => {
    const design = copyDesign();
    design.bins.push({ id: 'bin-2', cells: [{ x: 4, y: 0 }], openings: [], walls: [], cuts: [] });
    useAppStore.setState({ design });

    useAppStore.getState().paintCell({ x: 5, y: 0 });

    const state = useAppStore.getState();
    expect(state.selectedBinId).toBe('bin-3');
    expect(state.design.bins.find((bin) => bin.id === 'bin-2')?.cells).toEqual([{ x: 4, y: 0 }]);
    expect(state.design.bins.find((bin) => bin.id === 'bin-3')?.cells).toEqual([{ x: 5, y: 0 }]);
  });

  it('continues connected painting in an automatically created bin', () => {
    useAppStore.getState().paintCell({ x: 4, y: 0 });
    useAppStore.getState().paintCell({ x: 5, y: 0 });

    const state = useAppStore.getState();
    expect(state.selectedBinId).toBe('bin-2');
    expect(state.design.bins).toHaveLength(2);
    expect(state.design.bins.find((bin) => bin.id === 'bin-2')?.cells).toEqual([
      { x: 4, y: 0 },
      { x: 5, y: 0 },
    ]);
  });

  it('keeps a held paint gesture in its initial target bin', () => {
    useAppStore.getState().paintCell({ x: 4, y: 0 });
    const gestureBinId = useAppStore.getState().selectedBinId;
    useAppStore.getState().paintCell({ x: 5, y: 1 }, gestureBinId);

    const state = useAppStore.getState();
    expect(state.selectedBinId).toBe('bin-2');
    expect(state.design.bins).toHaveLength(2);
    expect(state.design.bins.find((bin) => bin.id === 'bin-2')?.cells).toEqual([
      { x: 4, y: 0 },
      { x: 5, y: 1 },
    ]);
  });

  it('reassigns a connected cell and resets both affected bins', () => {
    const design = copyDesign();
    design.bins[0] = {
      ...design.bins[0],
      openings: [{ orientation: 'h', x: 0, y: 0 }],
      walls: [{ start: { x: 5, y: 5 }, end: { x: 20, y: 5 }, width: 1.2 }],
      cuts: [{ start: { x: 1, y: 0 }, end: { x: 1, y: 2 } }],
    };
    design.bins.push({
      id: 'bin-2',
      cells: [{ x: 2, y: 0 }, { x: 3, y: 0 }],
      openings: [{ orientation: 'h', x: 2, y: 0 }],
      walls: [{ start: { x: 90, y: 5 }, end: { x: 110, y: 5 }, width: 1.2 }],
      cuts: [{ start: { x: 3, y: 0 }, end: { x: 3, y: 1 } }],
    });
    useAppStore.setState({ design });

    useAppStore.getState().paintCell({ x: 2, y: 0 });

    const bins = useAppStore.getState().design.bins;
    expect(bins.find((bin) => bin.id === 'bin-1')).toMatchObject({
      openings: [],
      walls: [],
      cuts: [],
    });
    expect(bins.find((bin) => bin.id === 'bin-1')?.cells).toContainEqual({ x: 2, y: 0 });
    expect(bins.find((bin) => bin.id === 'bin-2')).toEqual({
      id: 'bin-2',
      cells: [{ x: 3, y: 0 }],
      openings: [],
      walls: [],
      cuts: [],
    });
  });

  it('resets bin-owned walls, openings, and cuts after a shape change', () => {
    const design = copyDesign();
    design.bins[0] = {
      ...design.bins[0],
      openings: [{ orientation: 'h', x: 0, y: 0 }],
      walls: [{ start: { x: 5, y: 5 }, end: { x: 20, y: 5 }, width: 1.2 }],
      cuts: [{ start: { x: 1, y: 0 }, end: { x: 1, y: 2 } }],
    };
    useAppStore.setState({ design });
    useAppStore.getState().paintCell({ x: 2, y: 0 });
    const bin = useAppStore.getState().design.bins[0];
    expect(bin.openings).toEqual([]);
    expect(bin.walls).toEqual([]);
    expect(bin.cuts).toEqual([]);
  });

  it('updates a coincident opening on both adjacent bins', () => {
    const design = copyDesign();
    design.bins = [
      { id: 'bin-1', cells: [{ x: 0, y: 0 }], openings: [], walls: [], cuts: [] },
      { id: 'bin-2', cells: [{ x: 1, y: 0 }], openings: [], walls: [], cuts: [] },
    ];
    useAppStore.setState({ design });
    const shared = { orientation: 'v' as const, x: 1, y: 0 };
    useAppStore.getState().toggleOpening(shared);
    expect(useAppStore.getState().design.bins.map((bin) => bin.openings)).toEqual([
      [shared],
      [shared],
    ]);
  });

  it('preserves user cuts on printer changes and adds only required cuts', () => {
    const design = copyDesign();
    const cells = Array.from({ length: 6 }, (_, x) => ({ x, y: 0 }));
    const existing = { start: { x: 3, y: 0 }, end: { x: 3, y: 1 } };
    design.bins[0] = { ...design.bins[0], cells, cuts: [existing] };
    useAppStore.setState({ design });
    useAppStore.getState().setPrinter({ name: 'Custom', bedWidth: 100, bedDepth: 100 });
    const cuts = useAppStore.getState().design.bins[0].cuts;
    expect(cuts.map(cutKey)).toContain(cutKey(existing));
    expect(cuts.length).toBeGreaterThan(1);
  });
});

describe('removing cells', () => {
  it('removes a cell from the selected bin and resets that bin', () => {
    withBins([
      { id: 'bin-1', cells: row(3), openings: [{ orientation: 'h', x: 0, y: 0 }], walls: [wall(10)], cuts: [] },
    ]);
    useAppStore.getState().removeSelectedCell({ x: 2, y: 0 });
    expect(useAppStore.getState().design.bins).toEqual([
      { id: 'bin-1', cells: row(2), openings: [], walls: [], cuts: [] },
    ]);
  });

  it('ignores cells of other bins', () => {
    withBins([
      { id: 'bin-1', cells: row(2), openings: [], walls: [], cuts: [] },
      { id: 'bin-2', cells: [{ x: 4, y: 0 }], openings: [], walls: [], cuts: [] },
    ]);
    useAppStore.getState().removeSelectedCell({ x: 4, y: 0 });
    expect(useAppStore.getState().design.bins.map((bin) => bin.cells)).toEqual([row(2), [{ x: 4, y: 0 }]]);
  });

  it('deletes a bin when its last cell is removed', () => {
    withBins([
      { id: 'bin-1', cells: [{ x: 0, y: 0 }], openings: [], walls: [], cuts: [] },
      { id: 'bin-2', cells: [{ x: 4, y: 0 }], openings: [], walls: [], cuts: [] },
    ]);
    useAppStore.getState().removeSelectedCell({ x: 0, y: 0 });
    expect(useAppStore.getState().design.bins.map((bin) => bin.id)).toEqual(['bin-2']);
  });
});

describe('walls', () => {
  beforeEach(() => {
    withBins([
      { id: 'bin-1', cells: row(2), openings: [], walls: [wall(10)], cuts: [] },
      { id: 'bin-2', cells: [{ x: 2, y: 0 }], openings: [], walls: [wall(100)], cuts: [] },
    ]);
  });

  it('adds, updates, and removes walls of the selected bin only', () => {
    const { addWall } = useAppStore.getState();
    addWall(wall(20));
    useAppStore.getState().updateWall(1, { width: 3 });
    useAppStore.getState().removeWall(0);
    const bins = useAppStore.getState().design.bins;
    expect(bins[0].walls).toEqual([{ ...wall(20), width: 3 }]);
    expect(bins[1].walls).toEqual([wall(100)]);
  });

  it('resets the selected bin\'s walls and the openings on its perimeter, including shared ones', () => {
    const shared = { orientation: 'v' as const, x: 2, y: 0 };
    const elsewhere = { orientation: 'h' as const, x: 2, y: 1 };
    withBins([
      { id: 'bin-1', cells: row(2), openings: [shared, { orientation: 'h', x: 0, y: 0 }], walls: [wall(10)], cuts: [] },
      { id: 'bin-2', cells: [{ x: 2, y: 0 }], openings: [shared, elsewhere], walls: [wall(100)], cuts: [] },
    ]);
    useAppStore.getState().resetSelectedWalls();
    const bins = useAppStore.getState().design.bins;
    expect(bins[0]).toMatchObject({ openings: [], walls: [] });
    expect(bins[1]).toMatchObject({ openings: [elsewhere], walls: [wall(100)] });
  });

  it('only opens perimeter edges', () => {
    useAppStore.getState().toggleOpening({ orientation: 'v', x: 1, y: 0 });
    expect(useAppStore.getState().design.bins[0].openings).toEqual([]);
    useAppStore.getState().toggleOpening({ orientation: 'h', x: 1, y: 0 });
    useAppStore.getState().toggleOpening({ orientation: 'h', x: 0, y: 0 });
    expect(useAppStore.getState().design.bins[0].openings).toEqual([
      { orientation: 'h', x: 0, y: 0 },
      { orientation: 'h', x: 1, y: 0 },
    ]);
    useAppStore.getState().toggleOpening({ orientation: 'h', x: 1, y: 0 });
    expect(useAppStore.getState().design.bins[0].openings).toEqual([{ orientation: 'h', x: 0, y: 0 }]);
  });
});

describe('cuts', () => {
  beforeEach(() => {
    withBins([{ id: 'bin-1', cells: row(3), openings: [], walls: [], cuts: [verticalCut(1, 0, 1)] }]);
  });

  const cuts = () => useAppStore.getState().design.bins[0].cuts;

  it('toggles a cut on and off', () => {
    useAppStore.getState().toggleCut('bin-1', verticalCut(2, 1, 0));
    expect(cuts()).toEqual([verticalCut(1, 0, 1), verticalCut(2, 0, 1)]);
    useAppStore.getState().toggleCut('bin-1', verticalCut(2, 0, 1));
    expect(cuts()).toEqual([verticalCut(1, 0, 1)]);
  });

  it('moves a cut to the next available line, stopping at the last one', () => {
    useAppStore.getState().moveCut('bin-1', 0, 1);
    expect(cuts()).toEqual([verticalCut(2, 0, 1)]);
    useAppStore.getState().moveCut('bin-1', 0, 1);
    expect(cuts()).toEqual([verticalCut(2, 0, 1)]);
    useAppStore.getState().moveCut('bin-1', 0, -1);
    expect(cuts()).toEqual([verticalCut(1, 0, 1)]);
  });

  it('snaps a partial cut to the nearest full line before moving it', () => {
    withBins([{ id: 'bin-1', cells: [...row(3), ...row(3, 1)], openings: [], walls: [], cuts: [verticalCut(1, 0, 1)] }]);
    useAppStore.getState().moveCut('bin-1', 0, 1);
    expect(cuts()).toEqual([verticalCut(2, 0, 2)]);
  });

  it('ignores a cut index that does not exist', () => {
    useAppStore.getState().moveCut('bin-1', 5, 1);
    expect(cuts()).toEqual([verticalCut(1, 0, 1)]);
  });

  it('resets cuts to the ones the printer needs', () => {
    useAppStore.getState().resetCuts('bin-1');
    expect(cuts()).toEqual([]);
  });

  it('keeps cuts unchanged when every part already fits a new printer', () => {
    const before = cuts();
    useAppStore.getState().setPrinter({ name: 'Custom', bedWidth: 300, bedDepth: 300 });
    expect(cuts()).toBe(before);
  });
});

describe('settings and layout', () => {
  it('updates the shared dimensions and fasteners', () => {
    const state = useAppStore.getState();
    state.setHeightUnits(5);
    state.setPerimeterThickness(2);
    state.setFilletRadius(1.4);
    state.setFasteners({ magnets: true });
    expect(useAppStore.getState().design).toMatchObject({
      heightUnits: 5,
      perimeterThickness: 2,
      filletRadius: 1.4,
      fasteners: { magnets: true, m3: false },
    });
  });

  it('keeps the grid between the occupied cells and the maximum size', () => {
    withBins([{ id: 'bin-1', cells: [{ x: 5, y: 2 }], openings: [], walls: [], cuts: [] }]);
    useAppStore.getState().setGridSize(2, 1);
    expect(useAppStore.getState()).toMatchObject({ gridCols: 6, gridRows: 4 });
    useAppStore.getState().setGridSize(99, 10.6);
    expect(useAppStore.getState()).toMatchObject({ gridCols: MAX_GRID, gridRows: 11 });
  });

  it('keeps panel widths within their limits', () => {
    useAppStore.getState().setPanelWidth('sidebar', 10);
    useAppStore.getState().setPanelWidth('settings', 5000);
    expect(useAppStore.getState().panelWidths).toEqual({ sidebar: PANEL_MIN_WIDTH, settings: PANEL_MAX_WIDTH });
  });
});
