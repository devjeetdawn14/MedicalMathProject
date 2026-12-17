/**
 * Geometry-preserving interpolation between manually segmented CT slices.
 * Interpolated masks are generated only on existing source CT planes. The
 * algorithm uses signed distance fields in physical in-plane millimetres;
 * it never changes CT geometry or invents new image slices.
 */
function validateInputs(keyframeMasks, geometryRecords) {
  if (!(keyframeMasks instanceof Map) || !Array.isArray(geometryRecords) || geometryRecords.length < 2) {
    throw new Error('Keyframe masks and at least two CT geometry records are required.');
  }
  const first = geometryRecords[0];
  if (!first || !Number.isInteger(first.rows) || !Number.isInteger(first.columns) ||
      first.rows < 1 || first.columns < 1 || !Array.isArray(first.position) || first.position.length !== 3 ||
      first.position.some(v => !Number.isFinite(Number(v))) ||
      !Array.isArray(first.orientation) || first.orientation.length !== 6 ||
      first.orientation.some(v => !Number.isFinite(Number(v))) ||
      !Array.isArray(first.pixelSpacing) || first.pixelSpacing.length !== 2 ||
      first.pixelSpacing.some(v => !Number.isFinite(Number(v)) || Number(v) <= 0)) {
    throw new Error('Invalid CT matrix dimensions or geometry for interpolation.');
  }
  const [r0, r1, r2, c0, c1, c2] = first.orientation.map(Number);
  const rowDirection = [r0, r1, r2], columnDirection = [c0, c1, c2];
  const normal = [r1*c2-r2*c1, r2*c0-r0*c2, r0*c1-r1*c0];
  const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
  if (Math.abs(Math.hypot(...rowDirection) - 1) > 1e-4 ||
      Math.abs(Math.hypot(...columnDirection) - 1) > 1e-4 ||
      Math.abs(dot(rowDirection, columnDirection)) > 1e-4) {
    throw new Error('CT orientation is not orthonormal; interpolation was stopped.');
  }
  for (const g of geometryRecords) {
    if (!g || g.rows !== first.rows || g.columns !== first.columns ||
        !Array.isArray(g.position) || g.position.length !== 3 || g.position.some(v => !Number.isFinite(Number(v))) ||
        !Array.isArray(g.orientation) || g.orientation.length !== 6 ||
        !Array.isArray(g.pixelSpacing) || g.pixelSpacing.length !== 2 ||
        g.pixelSpacing.some((v, i) => Math.abs(Number(v) - Number(first.pixelSpacing[i])) > 1e-4) ||
        g.orientation.some((v, i) => Math.abs(Number(v) - Number(first.orientation[i])) > 1e-4)) {
      throw new Error('CT geometry is inconsistent; interpolation was stopped.');
    }
  }
  const projections = geometryRecords.map(g => dot(g.position.map(Number), normal));
  const gaps = projections.slice(1).map((value, i) => value - projections[i]);
  if (gaps.some(value => !Number.isFinite(value) || value <= 1e-3)) {
    throw new Error('CT slices must have ordered, unique positions for interpolation.');
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];
  if (gaps.some(value => Math.abs(value - median) > Math.max(0.1, median * 0.01))) {
    throw new Error('Nonuniform CT slice spacing is unsupported for interpolation.');
  }
  for (const [index, mask] of keyframeMasks) {
    if (!Number.isInteger(index) || index < 0 || index >= geometryRecords.length ||
        !(mask instanceof Uint8Array) || mask.length !== first.rows * first.columns ||
        mask.some(value => value !== 0 && value !== 1)) {
      throw new Error('A keyframe mask is invalid or does not match the original CT grid.');
    }
  }
  return { rows: first.rows, columns: first.columns,
    rowSpacing: Number(first.pixelSpacing[0]), columnSpacing: Number(first.pixelSpacing[1]) };
}

function distanceField(mask, rows, columns, target, rowSpacing, columnSpacing) {
  const size = rows * columns;
  const distance = new Float64Array(size);
  const heap = [];
  const push = (node) => {
    let i = heap.length; heap.push(node);
    while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= node[0]) break; heap[i] = heap[p]; i = p; }
    heap[i] = node;
  };
  const pop = () => {
    const root = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      while (true) {
        let child = i * 2 + 1;
        if (child >= heap.length) break;
        if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child++;
        if (heap[child][0] >= last[0]) break;
        heap[i] = heap[child]; i = child;
      }
      heap[i] = last;
    }
    return root;
  };
  let seeds = 0;
  for (let i = 0; i < size; i++) {
    if (mask[i] === target) { distance[i] = 0; push([0, i]); seeds++; }
    else distance[i] = Infinity;
  }
  if (!seeds) {
    distance.fill(Math.hypot(rows * rowSpacing, columns * columnSpacing));
    return distance;
  }
  const neighbors = [
    [-1,0,rowSpacing],[1,0,rowSpacing],[0,-1,columnSpacing],[0,1,columnSpacing],
    [-1,-1,Math.hypot(rowSpacing,columnSpacing)],[-1,1,Math.hypot(rowSpacing,columnSpacing)],
    [1,-1,Math.hypot(rowSpacing,columnSpacing)],[1,1,Math.hypot(rowSpacing,columnSpacing)]
  ];
  while (heap.length) {
    const [d, index] = pop();
    if (d !== distance[index]) continue;
    const row = Math.floor(index / columns), col = index % columns;
    for (const [dr, dc, cost] of neighbors) {
      const r = row + dr, c = col + dc;
      if (r < 0 || r >= rows || c < 0 || c >= columns) continue;
      const next = r * columns + c, candidate = d + cost;
      if (candidate < distance[next]) { distance[next] = candidate; push([candidate, next]); }
    }
  }
  return distance;
}

function signedDistance(mask, geometry) {
  const inside = distanceField(mask, geometry.rows, geometry.columns, 1, geometry.rowSpacing, geometry.columnSpacing);
  const outside = distanceField(mask, geometry.rows, geometry.columns, 0, geometry.rowSpacing, geometry.columnSpacing);
  const signed = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i++) signed[i] = mask[i] ? outside[i] : -inside[i];
  return signed;
}

/**
 * Returns only the newly interpolated slices. Existing keyframes are never
 * modified. Gaps are interpolated independently between consecutive keyframes.
 */
export function interpolateBetweenKeyframes(keyframeMasks, geometryRecords) {
  const geometry = validateInputs(keyframeMasks, geometryRecords);
  const indices = [...keyframeMasks.keys()].sort((a, b) => a - b);
  const output = new Map();
  if (indices.length < 2) return output;

  for (let pair = 0; pair < indices.length - 1; pair++) {
    const start = indices[pair], end = indices[pair + 1];
    if (end - start <= 1) continue;
    const a = keyframeMasks.get(start), b = keyframeMasks.get(end);
    const fieldA = signedDistance(a, geometry), fieldB = signedDistance(b, geometry);
    for (let slice = start + 1; slice < end; slice++) {
      const t = (slice - start) / (end - start);
      const mask = new Uint8Array(a.length);
      for (let i = 0; i < mask.length; i++) {
        if (fieldA[i] * (1 - t) + fieldB[i] * t >= 0) mask[i] = 1;
      }
      output.set(slice, mask);
    }
  }
  return output;
}
