import { useEffect, useMemo, useRef, useState } from 'react';
import { Button, CloseButton, Group, NumberInput, Paper, Stack, Text } from '@mantine/core';
import { flattenBins } from '../../../lib/cuts';
import { cellKey, edgeKey, perimeterEdges } from '../../../lib/edges';
import { GRIDFINITY_SPEC } from '../../../lib/gridfinitySpec';
import type { Edge, Wall } from '../../../lib/types';
import {
  DEFAULT_WALL_WIDTH,
  isInCells,
  limitToCells,
  MIN_WALL_LENGTH,
  snapPoint,
  wallLength,
} from '../../../lib/walls';
import { useAppStore } from '../../../store';
import { Hint, Label } from '../../ui/Field';
import { EditorCanvas } from '../EditorCanvas';
import { CELL, gridToSvg, mmToSvg, pointerToMm } from '../editorCoords';

const WALL_WIDTH_INPUT = 64;

function edgeLine(edge: Edge) {
  const x = gridToSvg(edge.x);
  const y = gridToSvg(edge.y);
  return edge.orientation === 'h'
    ? { x1: x, y1: y, x2: x + CELL, y2: y }
    : { x1: x, y1: y, x2: x, y2: y + CELL };
}

function wallLine(wall: Wall) {
  return {
    x1: mmToSvg(wall.start.x),
    y1: mmToSvg(wall.start.y),
    x2: mmToSvg(wall.end.x),
    y2: mmToSvg(wall.end.y),
  };
}

/** Keep a click on an edge or wall from also starting a new wall. */
const stopPointerDown = (event: React.PointerEvent) => event.stopPropagation();

/**
 * Edit the selected bin's openings and internal walls. Click an edge on a
 * bin's outside to open or close it; drag inside the selected bin to draw a
 * wall; click a wall to select it, then press Delete to remove it.
 */
export function WallsTab() {
  const design = useAppStore((state) => state.design);
  const selectedBinId = useAppStore((state) => state.selectedBinId);
  const gridCols = useAppStore((state) => state.gridCols);
  const gridRows = useAppStore((state) => state.gridRows);
  const toggleOpening = useAppStore((state) => state.toggleOpening);
  const resetSelectedWalls = useAppStore((state) => state.resetSelectedWalls);
  const addWall = useAppStore((state) => state.addWall);
  const removeWall = useAppStore((state) => state.removeWall);
  const selectedBin = design.bins.find((bin) => bin.id === selectedBinId);
  const walls = selectedBin?.walls ?? [];
  const cells = flattenBins(design.bins);
  const svgRef = useRef<SVGSVGElement>(null);
  /** The wall being drawn, before the pointer is released. */
  const [draft, setDraft] = useState<Wall | null>(null);
  const [selectedWall, setSelectedWall] = useState<number | null>(null);

  const selectedCells = useMemo(
    () => new Set((selectedBin?.cells ?? []).map(cellKey)),
    [selectedBin],
  );
  /** Every edge on the outside of any bin, once each. */
  const perimeter = useMemo(() => {
    const edges = new Map<string, Edge>();
    for (const bin of design.bins) {
      for (const edge of perimeterEdges(bin.cells)) edges.set(edgeKey(edge), edge);
    }
    return [...edges.values()];
  }, [design.bins]);
  const openEdges = useMemo(
    () => new Set(design.bins.flatMap((bin) => bin.openings.map(edgeKey))),
    [design.bins],
  );

  // Delete or Backspace removes the selected wall; Escape deselects it.
  useEffect(() => {
    if (selectedWall == null) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return;
      if (event.key === 'Delete' || event.key === 'Backspace') {
        removeWall(selectedWall);
        setSelectedWall(null);
      } else if (event.key === 'Escape') {
        setSelectedWall(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [removeWall, selectedWall]);

  if (cells.length === 0) return <Hint>Select cells in the Shape tab first.</Hint>;
  if (!selectedBin) return <Hint>Select an existing bin in the Shape tab to edit its walls.</Hint>;

  function beginWall(event: React.PointerEvent<SVGSVGElement>) {
    setSelectedWall(null);
    const point = pointerToMm(svgRef.current!, event);
    if (!isInCells(point, selectedCells)) return;
    const start = snapPoint(point, walls);
    setDraft({ start, end: start, width: DEFAULT_WALL_WIDTH });
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function moveWall(event: React.PointerEvent<SVGSVGElement>) {
    if (!draft) return;
    const end = snapPoint(pointerToMm(svgRef.current!, event), walls);
    setDraft({ ...draft, end: limitToCells(draft.start, end, selectedCells) });
  }

  function finishWall() {
    if (!draft) return;
    if (wallLength(draft) >= MIN_WALL_LENGTH) addWall(draft);
    setDraft(null);
  }

  return (
    <Stack className="no-select" gap="sm">
      <Hint>
        Click a perimeter—including an enclosed-hole perimeter—to toggle an opening.
        Shared coincident edges update both adjacent bins. Drag inside the selected bin
        to add a straight full-height wall.
      </Hint>
      <EditorCanvas
        ref={svgRef}
        className="editor-svg editor-svg--walls"
        gridCols={gridCols}
        gridRows={gridRows}
        cells={cells}
        onPointerDown={beginWall}
        onPointerMove={moveWall}
        onPointerUp={finishWall}
      >
        {perimeter.map((edge) => (
          <g
            key={edgeKey(edge)}
            className="edge"
            onPointerDown={stopPointerDown}
            onClick={() => toggleOpening(edge)}
          >
            {/* A wide invisible line makes the edge easier to click. */}
            <line {...edgeLine(edge)} stroke="transparent" strokeWidth={12} strokeLinecap="round" />
            <line
              {...edgeLine(edge)}
              className={`edge-line edge-line--${openEdges.has(edgeKey(edge)) ? 'open' : 'wall'}`}
            />
          </g>
        ))}
        {design.bins.flatMap((bin) => bin.walls.map((wall, index) => {
          const editable = bin.id === selectedBin.id;
          return (
            <g
              key={`${bin.id}:wall-${index}`}
              className="custom-wall-g"
              onPointerDown={stopPointerDown}
              onClick={() => editable && setSelectedWall(index)}
            >
              <line {...wallLine(wall)} className="custom-wall-hit" />
              <line
                {...wallLine(wall)}
                className={`custom-wall${editable && index === selectedWall ? ' custom-wall--selected' : ''}`}
                strokeWidth={Math.max(2.5, wall.width / GRIDFINITY_SPEC.gridPitch * CELL)}
              />
            </g>
          );
        }))}
        {draft && (
          <g>
            <line {...wallLine(draft)} className="custom-wall--draft" />
            {[draft.start, draft.end].map((point, index) => (
              <circle
                key={index}
                className="custom-wall-endpoint"
                cx={mmToSvg(point.x)}
                cy={mmToSvg(point.y)}
                r={4}
              />
            ))}
          </g>
        )}
      </EditorCanvas>

      <WallLegend />
      <Button
        variant="default"
        disabled={selectedBin.openings.length === 0 && walls.length === 0}
        onClick={resetSelectedWalls}
      >
        Reset selected bin walls
      </Button>
      <WallList walls={walls} selected={selectedWall} onSelect={setSelectedWall} />
    </Stack>
  );
}

function WallLegend() {
  const entries = [
    ['wall', 'perimeter'],
    ['open', 'opening'],
    ['custom', 'internal wall'],
  ];
  return (
    <Group gap="md">
      {entries.map(([kind, label]) => (
        <Group key={kind} gap={4} wrap="nowrap">
          <span className={`legend-swatch legend-swatch--${kind}`} />
          <Text>{label}</Text>
        </Group>
      ))}
    </Group>
  );
}

interface WallListProps {
  walls: Wall[];
  selected: number | null;
  onSelect: (index: number | null) => void;
}

/** The selected bin's internal walls, with their lengths and editable widths. */
function WallList({ walls, selected, onSelect }: WallListProps) {
  const updateWall = useAppStore((state) => state.updateWall);
  const removeWall = useAppStore((state) => state.removeWall);
  if (walls.length === 0) return null;
  return (
    <Stack gap="xs">
      <Label>Internal walls</Label>
      {walls.map((wall, index) => (
        <Paper
          key={`wall-${index}`}
          p={6}
          bg="dark.6"
          className={selected === index ? 'wall-row--selected' : undefined}
          onClick={() => onSelect(index)}
        >
          <Group gap="xs" wrap="nowrap">
            <Text flex={1} c="bright">
              #{index + 1} · {wallLength(wall).toFixed(0)} mm
            </Text>
            <Text>width</Text>
            <NumberInput
              w={WALL_WIDTH_INPUT}
              hideControls
              min={0.4}
              max={8}
              step={0.2}
              value={wall.width}
              onChange={(value) => {
                const width = typeof value === 'number' ? value : Number.parseFloat(value);
                if (Number.isFinite(width)) updateWall(index, { width });
              }}
              aria-label={`Width of wall ${index + 1}`}
            />
            <CloseButton
              aria-label={`Delete wall ${index + 1}`}
              onClick={(event) => {
                event.stopPropagation();
                removeWall(index);
                onSelect(null);
              }}
            />
          </Group>
        </Paper>
      ))}
      <Hint>Each wall reaches the flat top rim; widths are configured independently.</Hint>
    </Stack>
  );
}
