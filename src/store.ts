import { create } from 'zustand';
import { cutsForPrinter, checkBedFit, PRINTER_PROFILES } from './lib/printers';
import { moveCut, partitionCells, toggleCut } from './lib/cuts';
import { cellKey, classifyEdge, edgeKey, perimeterEdges, sortEdges } from './lib/edges';
import { DESIGN_DEFAULTS } from './lib/gridfinitySpec';
import type {
  BinDesign,
  Cell,
  Cut,
  Design,
  Edge,
  FastenerSettings,
  PrinterSettings,
  Wall,
} from './lib/types';

export const PANEL_MIN_WIDTH = 220;
export const PANEL_MAX_WIDTH = 900;
export const MAX_GRID = 40;

export type PanelSide = 'sidebar' | 'settings';

const DEFAULT_PRINTER = PRINTER_PROFILES.find(
  (printer) => printer.name === DESIGN_DEFAULTS.printerName,
)!;

// Helpers for editing a design. Each returns a new object and leaves its
// input unchanged, as React and Zustand expect.

function emptyBin(id: string): BinDesign {
  return { id, cells: [], openings: [], walls: [], cuts: [] };
}

/** The first `bin-N` id not already in use. */
function nextBinId(bins: BinDesign[]): string {
  const ids = new Set(bins.map((bin) => bin.id));
  let index = 1;
  while (ids.has(`bin-${index}`)) index++;
  return `bin-${index}`;
}

function sharesAnEdge(cell: Cell, cells: Cell[]): boolean {
  return cells.some((other) => Math.abs(other.x - cell.x) + Math.abs(other.y - cell.y) === 1);
}

/**
 * Give a bin new cells. Its openings, walls, and cuts were drawn for the old
 * shape, so they are cleared, and the cuts the printer needs are added back.
 */
function withCells(bin: BinDesign, cells: Cell[], printer: PrinterSettings): BinDesign {
  const sorted = [...cells].sort((a, b) => a.y - b.y || a.x - b.x);
  return { ...bin, cells: sorted, openings: [], walls: [], cuts: cutsForPrinter(sorted, printer) };
}

function withoutCell(cells: Cell[], cell: Cell): Cell[] {
  return cells.filter((other) => cellKey(other) !== cellKey(cell));
}

function updateBins(design: Design, update: (bin: BinDesign) => BinDesign): Design {
  return { ...design, bins: design.bins.map(update) };
}

function updateBin(design: Design, id: string, update: (bin: BinDesign) => BinDesign): Design {
  return updateBins(design, (bin) => (bin.id === id ? update(bin) : bin));
}

function isPerimeterEdge(bin: BinDesign, edge: Edge): boolean {
  return classifyEdge(new Set(bin.cells.map(cellKey)), edge) === 'perimeter';
}

function partsFitPrinter(bin: BinDesign, printer: PrinterSettings): boolean {
  return partitionCells(bin.cells, bin.cuts).every((part) => checkBedFit(part.cells, printer).fits);
}

const initialCells: Cell[] = [
  { x: 0, y: 0 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
];

export const DEFAULT_DESIGN: Design = {
  bins: [withCells(emptyBin('bin-1'), initialCells, DEFAULT_PRINTER)],
  heightUnits: DESIGN_DEFAULTS.heightUnits,
  perimeterThickness: DESIGN_DEFAULTS.perimeterThickness,
  filletRadius: DESIGN_DEFAULTS.filletRadius,
  fasteners: { ...DESIGN_DEFAULTS.fasteners },
  printer: { ...DEFAULT_PRINTER },
};

/** The smallest grid that still shows every cell, and never below 4 × 4. */
export function minGridSize(cells: Cell[]): { cols: number; rows: number } {
  return {
    cols: Math.max(4, ...cells.map((cell) => cell.x + 1)),
    rows: Math.max(4, ...cells.map((cell) => cell.y + 1)),
  };
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

interface AppState {
  design: Design;
  /** The bin the editors act on. It may not exist yet: see `startNewBin`. */
  selectedBinId: string;
  gridCols: number;
  gridRows: number;
  panelWidths: Record<PanelSide, number>;
  /** True while a paint stroke is held; generation waits for release. */
  gestureActive: boolean;
  setGestureActive: (active: boolean) => void;
  selectBin: (id: string) => void;
  startNewBin: () => void;
  paintCell: (cell: Cell, targetBinId?: string) => void;
  removeSelectedCell: (cell: Cell) => void;
  setHeightUnits: (heightUnits: number) => void;
  setPerimeterThickness: (perimeterThickness: number) => void;
  setFilletRadius: (filletRadius: number) => void;
  setFasteners: (patch: Partial<FastenerSettings>) => void;
  setPrinter: (printer: PrinterSettings) => void;
  toggleOpening: (edge: Edge) => void;
  resetSelectedWalls: () => void;
  addWall: (wall: Wall) => void;
  updateWall: (index: number, patch: Partial<Wall>) => void;
  removeWall: (index: number) => void;
  toggleCut: (binId: string, cut: Cut) => void;
  moveCut: (binId: string, index: number, direction: -1 | 1) => void;
  resetCuts: (binId: string) => void;
  setGridSize: (cols: number, rows: number) => void;
  setPanelWidth: (panel: PanelSide, width: number) => void;
}

export const useAppStore = create<AppState>((set) => {
  /** Replace the design using the current state. */
  const editDesign = (edit: (state: AppState) => Design) =>
    set((state) => ({ design: edit(state) }));

  /** Update the selected bin's walls. */
  const editSelectedWalls = (edit: (walls: Wall[]) => Wall[]) =>
    editDesign(({ design, selectedBinId }) =>
      updateBin(design, selectedBinId, (bin) => ({ ...bin, walls: edit(bin.walls) })));

  return {
    design: DEFAULT_DESIGN,
    selectedBinId: DEFAULT_DESIGN.bins[0].id,
    gridCols: 7,
    gridRows: 7,
    panelWidths: { sidebar: 360, settings: 300 },
    gestureActive: false,

    setGestureActive: (active) => set({ gestureActive: active }),

    selectBin: (id) => set({ selectedBinId: id }),

    /** Select an id with no cells yet; the next cell painted creates the bin. */
    startNewBin: () => set((state) => ({ selectedBinId: nextBinId(state.design.bins) })),

    /**
     * Paint a cell into a bin, taking it from any bin that had it. Without a
     * `targetBinId`, the cell joins the selected bin if it shares an edge
     * with it, and starts a new bin otherwise. A paint stroke passes its
     * first bin as `targetBinId`, so the whole stroke stays in that bin.
     */
    paintCell: (cell, targetBinId) => set((state) => {
      const { design, selectedBinId } = state;
      const owner = design.bins.find((bin) => bin.cells.some((other) => cellKey(other) === cellKey(cell)));
      if (owner && owner.id === (targetBinId ?? selectedBinId)) return state;

      const selected = design.bins.find((bin) => bin.id === selectedBinId);
      const startsNewBin = !targetBinId && selected && !sharesAnEdge(cell, selected.cells);
      const targetId = targetBinId ?? (startsNewBin ? nextBinId(design.bins) : selectedBinId);

      const bins = design.bins
        .map((bin) => {
          if (bin.id === owner?.id) return withCells(bin, withoutCell(bin.cells, cell), design.printer);
          if (bin.id === targetId) return withCells(bin, [...bin.cells, cell], design.printer);
          return bin;
        })
        .filter((bin) => bin.cells.length > 0);
      if (!bins.some((bin) => bin.id === targetId)) {
        bins.push(withCells(emptyBin(targetId), [cell], design.printer));
      }
      return { design: { ...design, bins }, selectedBinId: targetId };
    }),

    /** Remove a cell from the selected bin, deleting the bin if it was the last. */
    removeSelectedCell: (cell) => editDesign(({ design, selectedBinId }) => {
      const updated = updateBin(design, selectedBinId, (bin) =>
        withCells(bin, withoutCell(bin.cells, cell), design.printer));
      return { ...updated, bins: updated.bins.filter((bin) => bin.cells.length > 0) };
    }),

    setHeightUnits: (heightUnits) => editDesign(({ design }) => ({ ...design, heightUnits })),

    setPerimeterThickness: (perimeterThickness) =>
      editDesign(({ design }) => ({ ...design, perimeterThickness })),

    setFilletRadius: (filletRadius) => editDesign(({ design }) => ({ ...design, filletRadius })),

    setFasteners: (patch) => editDesign(({ design }) => ({
      ...design,
      fasteners: { ...design.fasteners, ...patch },
    })),

    /** Change printer, adding cuts only to bins with a part that no longer fits. */
    setPrinter: (printer) => editDesign(({ design }) => ({
      ...updateBins(design, (bin) => (partsFitPrinter(bin, printer)
        ? bin
        : { ...bin, cuts: cutsForPrinter(bin.cells, printer, bin.cuts) })),
      printer,
    })),

    /**
     * Open or close an edge on the outside of a bin. An edge between two bins
     * is on both of their outsides, so it changes on both. It opens unless
     * every bin it borders already has it open.
     */
    toggleOpening: (edge) => editDesign(({ design }) => {
      const bordering = design.bins.filter((bin) => isPerimeterEdge(bin, edge));
      const isOpen = (bin: BinDesign) => bin.openings.some((other) => edgeKey(other) === edgeKey(edge));
      const open = bordering.some((bin) => !isOpen(bin));
      return updateBins(design, (bin) => {
        if (!bordering.includes(bin)) return bin;
        const closed = bin.openings.filter((other) => edgeKey(other) !== edgeKey(edge));
        return { ...bin, openings: open ? sortEdges([...closed, edge]) : closed };
      });
    }),

    /**
     * Remove the selected bin's walls and close every opening on its outside,
     * including openings it shares with a neighbouring bin.
     */
    resetSelectedWalls: () => editDesign(({ design, selectedBinId }) => {
      const selected = design.bins.find((bin) => bin.id === selectedBinId);
      if (!selected) return design;
      const perimeter = new Set(perimeterEdges(selected.cells).map(edgeKey));
      return updateBins(design, (bin) => ({
        ...bin,
        openings: bin.openings.filter((edge) => !perimeter.has(edgeKey(edge))),
        walls: bin.id === selected.id ? [] : bin.walls,
      }));
    }),

    addWall: (wall) => editSelectedWalls((walls) => [...walls, wall]),

    updateWall: (index, patch) => editSelectedWalls((walls) =>
      walls.map((wall, wallIndex) => (wallIndex === index ? { ...wall, ...patch } : wall))),

    removeWall: (index) => editSelectedWalls((walls) =>
      walls.filter((_, wallIndex) => wallIndex !== index)),

    toggleCut: (binId, cut) => editDesign(({ design }) =>
      updateBin(design, binId, (bin) => ({ ...bin, cuts: toggleCut(bin.cuts, cut) }))),

    moveCut: (binId, index, direction) => editDesign(({ design }) =>
      updateBin(design, binId, (bin) => {
        const cuts = moveCut(bin.cells, bin.cuts, index, direction);
        return cuts === bin.cuts ? bin : { ...bin, cuts };
      })),

    /** Replace a bin's cuts with only the ones its printer needs. */
    resetCuts: (binId) => editDesign(({ design }) =>
      updateBin(design, binId, (bin) => ({ ...bin, cuts: cutsForPrinter(bin.cells, design.printer) }))),

    setGridSize: (cols, rows) => set((state) => {
      const min = minGridSize(state.design.bins.flatMap((bin) => bin.cells));
      return {
        gridCols: clamp(Math.round(cols), min.cols, MAX_GRID),
        gridRows: clamp(Math.round(rows), min.rows, MAX_GRID),
      };
    }),

    setPanelWidth: (panel, width) => set((state) => ({
      panelWidths: {
        ...state.panelWidths,
        [panel]: clamp(Math.round(width), PANEL_MIN_WIDTH, PANEL_MAX_WIDTH),
      },
    })),
  };
});
