/// <reference lib="webworker" />
// Builds bins off the main thread, so the page stays responsive. Messages
// are handled one at a time, in order; useBinGeometry decides what to send.
import wasmUrl from 'manifold-3d/manifold.wasm?url';
import { generateGeometry } from '../lib/geometry/gridfinity';
import { initManifold } from '../lib/geometry/manifold';
import type { GenerateGeometryRequest, GenerateGeometryResponse } from '../lib/types';

const manifoldReady = initManifold(() => wasmUrl);

self.onmessage = async (event: MessageEvent<GenerateGeometryRequest>) => {
  try {
    const bins = generateGeometry(await manifoldReady, event.data.bins);
    const response: GenerateGeometryResponse = { ok: true, bins };
    // Hand over the triangle buffers instead of copying them.
    const buffers = bins.flatMap((bin) => bin.pieces.map((piece) => piece.triangles.buffer as ArrayBuffer));
    self.postMessage(response, buffers);
  } catch (error) {
    console.error(error);
    const response: GenerateGeometryResponse = { ok: false };
    self.postMessage(response);
  }
};
