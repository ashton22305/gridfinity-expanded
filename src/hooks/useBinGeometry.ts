import { useEffect, useRef, useState } from 'react';
import { buildBinParameters } from '../lib/binParameters';
import type {
  Bin,
  Design,
  GenerateGeometryRequest,
  GenerateGeometryResponse,
} from '../lib/types';

export interface GeometryState {
  bins: Bin[];
  /** The design snapshot that produced `bins`, for viewer layout. */
  design: Design | null;
  generating: boolean;
  error: string | null;
}

interface Job {
  revision: number;
  design: Design;
}

/**
 * Builds the design's bins in a background worker, and returns the latest
 * result.
 *
 * The worker builds one design at a time and can't be interrupted. While
 * it is busy, only the newest edit waits for its turn; older ones are
 * dropped. Every edit gets a new revision number, and a result is only
 * shown if it is for the latest one. While `holdGeneration` is true, such
 * as during a paint stroke, nothing new starts.
 */
export function useBinGeometry(design: Design, holdGeneration = false): GeometryState {
  const [state, setState] = useState<GeometryState>({
    bins: [],
    design: null,
    generating: false,
    error: null,
  });
  const workerRef = useRef<Worker | null>(null);
  const revisionRef = useRef(0);
  /** The job the worker is building, if any. */
  const runningRef = useRef<Job | null>(null);
  /** The newest job waiting for the worker. */
  const waitingRef = useRef<Job | null>(null);

  function start(job: Job) {
    runningRef.current = job;
    setState((current) => ({ ...current, generating: true, error: null }));
    const request: GenerateGeometryRequest = {
      revision: job.revision,
      bins: buildBinParameters(job.design),
    };
    workerRef.current?.postMessage(request);
  }

  function finish(result: Partial<GeometryState>) {
    const job = runningRef.current;
    runningRef.current = null;
    if (job?.revision === revisionRef.current) {
      setState((current) => ({ ...current, ...result, generating: false }));
    }
    const next = waitingRef.current;
    waitingRef.current = null;
    if (next) start(next);
  }

  useEffect(() => {
    const worker = new Worker(
      new URL('../workers/geometry.worker.ts', import.meta.url),
      { type: 'module' },
    );
    worker.onmessage = (event: MessageEvent<GenerateGeometryResponse>) => {
      const response = event.data;
      if (response.ok) {
        finish({ bins: response.bins, design: runningRef.current?.design ?? null, error: null });
      } else {
        finish({ error: 'Geometry generation failed.' });
      }
    };
    worker.onerror = () => finish({ error: 'Geometry generation failed.' });
    workerRef.current = worker;
    return () => {
      worker.terminate();
      workerRef.current = null;
      runningRef.current = null;
      waitingRef.current = null;
    };
    // finish and start only use refs and setState, so the worker is created once.
  }, []);

  useEffect(() => {
    const revision = ++revisionRef.current;
    waitingRef.current = null;
    if (holdGeneration) return;
    if (design.bins.length === 0) {
      setState({ bins: [], design, generating: false, error: null });
      return;
    }
    const job = { revision, design };
    if (runningRef.current) waitingRef.current = job;
    else start(job);
  }, [design, holdGeneration]);

  return state;
}
