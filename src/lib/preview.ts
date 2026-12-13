import { IMPLEMENTATION_ALLOWANCES } from './gridfinitySpec';
import { maximumOccupiedRow, mirrorCut } from './coordinates';
import type { Bin, Cell, Cut, Design, Point2 } from './types';

/** One printable part, placed for the 3D preview. */
export interface PreviewPiece {
  binId: string;
  /** The part's position in its bin's list of parts, starting at 0. */
  pieceIndex: number;
  triangles: Float32Array;
  previewOffset: Point2;
}

/**
 * How far to move a part so a small gap shows at each cut: half the gap
 * away from every cut line it lies wholly on one side of.
 */
function previewOffsetFor(cells: Cell[], cuts: Cut[], pieceCount: number): Point2 {
  if (pieceCount <= 1) return { x: 0, y: 0 };
  const halfGap = IMPLEMENTATION_ALLOWANCES.multipartPreviewGap / 2;
  const verticalLines = new Set<number>();
  const horizontalLines = new Set<number>();
  for (const cut of cuts) {
    if (cut.start.x === cut.end.x) verticalLines.add(cut.start.x);
    else horizontalLines.add(cut.start.y);
  }
  let x = 0;
  let y = 0;
  for (const line of verticalLines) {
    if (cells.every((cell) => cell.x < line)) x -= halfGap;
    else if (cells.every((cell) => cell.x >= line)) x += halfGap;
  }
  for (const line of horizontalLines) {
    if (cells.every((cell) => cell.y < line)) y -= halfGap;
    else if (cells.every((cell) => cell.y >= line)) y += halfGap;
  }
  return { x, y };
}

/**
 * List every part of every bin, each moved slightly apart from its
 * neighbours across a cut, so the cuts are visible. Only the preview uses
 * this; exported files keep the parts where they were built.
 */
export function previewLayout(bins: Bin[], design: Design | null): PreviewPiece[] {
  const maximumRow = design ? maximumOccupiedRow(design) : 0;
  return bins.flatMap((bin) => {
    const designCuts = design?.bins.find((candidate) => candidate.id === bin.binId)?.cuts ?? [];
    // The parts were built in flipped coordinates, so flip the cuts to match.
    const cuts = designCuts.map((cut) => mirrorCut(cut, maximumRow));
    return bin.pieces.map((piece, pieceIndex) => ({
      binId: bin.binId,
      pieceIndex,
      triangles: piece.triangles,
      previewOffset: previewOffsetFor(piece.cells, cuts, bin.pieces.length),
    }));
  });
}
