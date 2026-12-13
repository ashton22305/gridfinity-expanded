import { useEffect, useMemo, useRef } from 'react';
import { Button, Text } from '@mantine/core';
import type { Mesh } from '@babylonjs/core/Meshes/mesh.js';
import { previewLayout } from '../../lib/preview';
import type { Bin, Design } from '../../lib/types';
import { addParts, createViewerScene, frameMeshes, type ViewerScene } from './scene';

interface Props {
  bins: Bin[];
  /** The design that `bins` were built from. */
  design: Design | null;
  error: string | null;
}

/** The 3D preview. The scene itself is in scene.ts. */
export function BabylonViewer({ bins, design, error }: Props) {
  const parts = useMemo(() => previewLayout(bins, design), [bins, design]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<ViewerScene | null>(null);
  const meshesRef = useRef<Mesh[]>([]);

  // Create the scene once, and keep it sized to the canvas.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const view = createViewerScene(canvas);
    viewRef.current = view;
    view.engine.runRenderLoop(() => view.scene.render());
    const resize = () => view.engine.resize();
    window.addEventListener('resize', resize);
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    return () => {
      window.removeEventListener('resize', resize);
      observer.disconnect();
      view.engine.dispose();
      viewRef.current = null;
    };
  }, []);

  // Replace the meshes whenever new parts arrive, and frame them.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const { meshes, remove } = addParts(view, parts);
    meshesRef.current = meshes;
    frameMeshes(view, meshes, { animate: true });
    // If the scene is already gone, disposing the engine removed the meshes.
    return () => {
      if (viewRef.current === view) remove();
    };
  }, [parts]);

  function resetView() {
    if (viewRef.current) frameMeshes(viewRef.current, meshesRef.current, { animate: true, resetAngles: true });
  }

  return (
    <div
      className="viewer"
      data-part-count={parts.length}
      data-preview-offsets={parts.map((part) =>
        `${part.previewOffset.x.toFixed(2)},${part.previewOffset.y.toFixed(2)}`).join(';')}
    >
      <canvas ref={canvasRef} className="viewer-canvas" aria-label="3D bin preview" />
      <Button className="viewer-reset" size="compact-xs" variant="default" onClick={resetView}>
        Reset view
      </Button>
      {error && (
        <div className="viewer-overlay viewer-overlay--error">
          <Text size="sm" c="red">{error}</Text>
        </div>
      )}
    </div>
  );
}
