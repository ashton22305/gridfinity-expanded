/**
 * Checks that a triangle soup is a solid a slicer can print: closed, with
 * every edge shared by exactly two triangles facing opposite ways, and no
 * flat, repeated, or zero-thickness parts.
 */

/** Counts of each kind of defect in a mesh. All zero means printable. */
export interface MeshDefects {
  /** Triangles with no area, or two corners at the same point. */
  degenerate: number;
  /** Edges with only one triangle: holes in the surface. */
  boundaryEdges: number;
  /** Edges shared by more than two triangles. */
  nonManifoldEdges: number;
  /** Edges whose two triangles face the same way. */
  orientationErrors: number;
  /** Triangles that repeat another's corners. */
  duplicateFaces: number;
  /** Triangles in the same place as another, even with different corners. */
  coincidentFaces: number;
  /** Planes where surfaces facing opposite ways overlap: a sheet with no thickness. */
  membranes: number;
}

/** Each triangle is nine floats: three corners of x, y, z. */
export function meshDefects(positions: Float32Array): MeshDefects {
  const indices = new Uint32Array(positions.length / 3);
  const vertices = new Map<string, number>();
  const vertexKeyAt = (vertex: number) => [0, 1, 2]
    .map((axis) => positions[vertex * 3 + axis])
    .join(',');
  for (let vertex = 0; vertex < indices.length; vertex++) {
    const key = vertexKeyAt(vertex);
    let id = vertices.get(key);
    if (id === undefined) {
      id = vertices.size;
      vertices.set(key, id);
    }
    indices[vertex] = id;
  }
  const undirected = new Map<string, number>();
  const directed = new Map<string, number>();
  const indexedFaces = new Map<string, number>();
  const geometricFaces = new Map<string, number>();
  let degenerate = 0;
  for (let index = 0; index < indices.length; index += 3) {
    const face = [indices[index], indices[index + 1], indices[index + 2]];
    const [a, b, c] = [index, index + 1, index + 2].map((vertex) => vertex * 3);
    const ux = positions[b] - positions[a];
    const uy = positions[b + 1] - positions[a + 1];
    const uz = positions[b + 2] - positions[a + 2];
    const vx = positions[c] - positions[a];
    const vy = positions[c + 1] - positions[a + 1];
    const vz = positions[c + 2] - positions[a + 2];
    const area = Math.hypot(
      uy * vz - uz * vy,
      uz * vx - ux * vz,
      ux * vy - uy * vx,
    ) / 2;
    if (new Set(face).size < 3 || area === 0) degenerate++;

    const indexedKey = [...face].sort((left, right) => left - right).join(',');
    indexedFaces.set(indexedKey, (indexedFaces.get(indexedKey) ?? 0) + 1);
    const geometricKey = [index, index + 1, index + 2]
      .map(vertexKeyAt).sort().join('|');
    geometricFaces.set(geometricKey, (geometricFaces.get(geometricKey) ?? 0) + 1);

    for (let edge = 0; edge < 3; edge++) {
      const from = face[edge];
      const to = face[(edge + 1) % 3];
      const key = from < to ? `${from}|${to}` : `${to}|${from}`;
      undirected.set(key, (undirected.get(key) ?? 0) + 1);
      directed.set(`${from}>${to}`, (directed.get(`${from}>${to}`) ?? 0) + 1);
    }
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  let orientationErrors = 0;
  for (const [edge, count] of undirected) {
    if (count < 2) {
      boundaryEdges++;
      continue;
    }
    if (count > 2) {
      nonManifoldEdges++;
      continue;
    }
    const [a, b] = edge.split('|');
    if ((directed.get(`${a}>${b}`) ?? 0) !== 1 ||
        (directed.get(`${b}>${a}`) ?? 0) !== 1) orientationErrors++;
  }
  const duplicates = (faces: Map<string, number>) =>
    [...faces.values()].reduce((total, count) => total + Math.max(0, count - 1), 0);
  return {
    degenerate,
    boundaryEdges,
    nonManifoldEdges,
    orientationErrors,
    duplicateFaces: duplicates(indexedFaces),
    coincidentFaces: duplicates(geometricFaces),
    membranes: countMembranes(positions),
  };
}

/**
 * Count planes where triangles facing opposite ways overlap. Pairing edges
 * can't see these zero-thickness sheets inside a solid.
 */
function countMembranes(positions: Float32Array): number {
  type Triangle2 = [number, number, number, number, number, number];
  const planes = new Map<string, [Triangle2[], Triangle2[]]>();

  for (let index = 0; index < positions.length / 3; index += 3) {
    const [p, q, r] = [index * 3, (index + 1) * 3, (index + 2) * 3];
    const ux = positions[q] - positions[p];
    const uy = positions[q + 1] - positions[p + 1];
    const uz = positions[q + 2] - positions[p + 2];
    const vx = positions[r] - positions[p];
    const vy = positions[r + 1] - positions[p + 1];
    const vz = positions[r + 2] - positions[p + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (length < 1e-9) continue;
    nx /= length;
    ny /= length;
    nz /= length;
    const flip = nx < -1e-6 ||
      (nx <= 1e-6 && (ny < -1e-6 || (ny <= 1e-6 && nz < 0)));
    const sign = flip ? -1 : 1;
    const distance = nx * positions[p] + ny * positions[p + 1] + nz * positions[p + 2];
    const key = [nx, ny, nz, distance]
      .map((value) => Math.round(sign * value * 1e3))
      .join(',');
    // Project onto the two axes the plane is least steep against.
    const dominant = Math.abs(nx) >= Math.abs(ny)
      ? (Math.abs(nx) >= Math.abs(nz) ? 0 : 2)
      : (Math.abs(ny) >= Math.abs(nz) ? 1 : 2);
    const [axis1, axis2] = dominant === 0 ? [1, 2] : dominant === 1 ? [0, 2] : [0, 1];
    let pair = planes.get(key);
    if (!pair) {
      pair = [[], []];
      planes.set(key, pair);
    }
    pair[flip ? 1 : 0].push([
      positions[p + axis1], positions[p + axis2],
      positions[q + axis1], positions[q + axis2],
      positions[r + axis1], positions[r + axis2],
    ]);
  }

  const containsInterior = (triangle: Triangle2, x: number, y: number, margin: number): boolean => {
    let sign = 0;
    for (let edge = 0; edge < 3; edge++) {
      const x1 = triangle[edge * 2 % 6];
      const y1 = triangle[(edge * 2 + 1) % 6];
      const x2 = triangle[(edge * 2 + 2) % 6];
      const y2 = triangle[(edge * 2 + 3) % 6];
      const edgeLength = Math.hypot(x2 - x1, y2 - y1);
      if (edgeLength < 1e-12) return false;
      const distance = ((x2 - x1) * (y - y1) - (y2 - y1) * (x - x1)) / edgeLength;
      if (Math.abs(distance) < margin) return false;
      if (sign === 0) sign = Math.sign(distance);
      else if (Math.sign(distance) !== sign) return false;
    }
    return true;
  };

  let membranes = 0;
  for (const [front, back] of planes.values()) {
    if (front.length === 0 || back.length === 0) continue;
    const [probe, cover] = front.length <= back.length ? [front, back] : [back, front];
    if (probe.some((triangle) => {
      const x = (triangle[0] + triangle[2] + triangle[4]) / 3;
      const y = (triangle[1] + triangle[3] + triangle[5]) / 3;
      return cover.some((candidate) => containsInterior(candidate, x, y, 1e-3));
    })) membranes++;
  }
  return membranes;
}

/** Open and over-shared edges in a binary STL file, as a slicer would read it. */
export function stlEdgeDefects(buffer: ArrayBuffer): { boundaryEdges: number; nonManifoldEdges: number } {
  const view = new DataView(buffer);
  const triangleCount = view.getUint32(80, true);
  const edges = new Map<string, number>();
  let offset = 84;
  const read = () => {
    const value = view.getFloat32(offset, true);
    offset += 4;
    return value;
  };
  for (let triangle = 0; triangle < triangleCount; triangle++) {
    offset += 12; // normal
    const points = [0, 1, 2].map(() => `${read()},${read()},${read()}`);
    offset += 2; // attribute bytes
    for (let edge = 0; edge < 3; edge++) {
      const from = points[edge];
      const to = points[(edge + 1) % 3];
      const key = from < to ? `${from}|${to}` : `${to}|${from}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const count of edges.values()) {
    if (count < 2) boundaryEdges++;
    else if (count > 2) nonManifoldEdges++;
  }
  return { boundaryEdges, nonManifoldEdges };
}
