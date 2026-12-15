/**
 * Convert binary masks on the original CT pixel grid into planar RTSTRUCT
 * contour loops. Coordinates are emitted in DICOM patient LPS millimetres.
 *
 * This module deliberately rejects ambiguous diagonal-touch topology rather
 * than guessing how separate regions should be connected.
 */
const finiteVector = (value, length) =>
  Array.isArray(value) && value.length === length && value.every(Number.isFinite);

function validateSliceGeometry(geometry, maskLength) {
  if (!geometry || !finiteVector(geometry.position, 3) ||
      !finiteVector(geometry.orientation, 6) ||
      !finiteVector(geometry.pixelSpacing, 2) ||
      !Number.isInteger(geometry.rows) || geometry.rows < 1 ||
      !Number.isInteger(geometry.columns) || geometry.columns < 1 ||
      geometry.rows * geometry.columns !== maskLength ||
      geometry.pixelSpacing.some((v) => !Number.isFinite(v) || v <= 0) ||
      typeof geometry.sopUID !== 'string' || !geometry.sopUID) {
    throw new Error('Invalid CT slice geometry or mask dimensions.');
  }

  const [a,b,c,d,e,f] = geometry.orientation;
  const rowDirection = [a,b,c];
  const columnDirection = [d,e,f];
  const dot = (x,y) => x.reduce((sum,v,i) => sum + v*y[i], 0);
  const cross = (x,y) => [
    x[1]*y[2]-x[2]*y[1],
    x[2]*y[0]-x[0]*y[2],
    x[0]*y[1]-x[1]*y[0]
  ];
  if (Math.abs(dot(rowDirection,rowDirection)-1)>1e-4 ||
      Math.abs(dot(columnDirection,columnDirection)-1)>1e-4 ||
      Math.abs(dot(rowDirection,columnDirection))>1e-4) {
    throw new Error('CT orientation is not orthonormal; contour export was stopped.');
  }
  // DICOM ImageOrientationPatient: first triplet is the direction of
  // increasing column index (first row); second triplet is increasing row.
  return { columnDirection: rowDirection, rowDirection: columnDirection };
}

function edgeKey(a,b) { return a.join(',') + '>' + b.join(','); }
function reverseEdgeKey(a,b) { return edgeKey(b,a); }

/**
 * Trace the boundary of a 2-D binary mask into closed grid-edge loops.
 * A pixel is treated as a unit square. Shared interior edges are cancelled.
 */
export function traceMaskContours(mask, rows, columns) {
  if (!(mask instanceof Uint8Array) || !Number.isInteger(rows) ||
      !Number.isInteger(columns) || rows < 1 || columns < 1 ||
      mask.length !== rows * columns) {
    throw new Error('Mask must be a Uint8Array matching the CT slice dimensions.');
  }

  const edges = new Map();
  const add = (a,b) => {
    const reverse = reverseEdgeKey(a,b);
    if (edges.has(reverse)) edges.delete(reverse);
    else edges.set(edgeKey(a,b), { a, b });
  };

  for (let r=0; r<rows; r++) {
    for (let c=0; c<columns; c++) {
      if (!mask[r*columns+c]) continue;
      add([r,c],[r,c+1]);
      add([r,c+1],[r+1,c+1]);
      add([r+1,c+1],[r+1,c]);
      add([r+1,c],[r,c]);
    }
  }
  if (!edges.size) return [];

  const outgoing = new Map();
  for (const edge of edges.values()) {
    const key=edge.a.join(',');
    if (!outgoing.has(key)) outgoing.set(key,[]);
    outgoing.get(key).push(edge);
  }
  for (const [vertex, list] of outgoing) {
    if (list.length !== 1) {
      throw new Error(`Ambiguous mask topology at grid vertex ${vertex}; separate diagonal-touching regions before export.`);
    }
  }

  const remaining = new Set(edges.keys());
  const loops=[];
  while (remaining.size) {
    const firstKey=remaining.values().next().value;
    const first=edges.get(firstKey);
    const points=[first.a];
    let edge=first;
    let guard=0;
    while (true) {
      remaining.delete(edgeKey(edge.a,edge.b));
      points.push(edge.b);
      if (edge.b[0]===first.a[0] && edge.b[1]===first.a[1]) break;
      const candidates=outgoing.get(edge.b.join(',')) || [];
      if (candidates.length!==1 || !remaining.has(edgeKey(candidates[0].a,candidates[0].b))) {
        throw new Error('Mask boundary did not form a simple closed contour.');
      }
      edge=candidates[0];
      if (++guard > edges.size) throw new Error('Mask contour tracing exceeded its safety limit.');
    }
    // Remove intermediate collinear grid vertices so rectangles and other
    // straight-edged boundaries are represented by their true corner points.
    const open = points.slice(0, -1);
    const simplified = open.filter((point, index) => {
      const previous = open[(index - 1 + open.length) % open.length];
      const next = open[(index + 1) % open.length];
      const cross = (point[0] - previous[0]) * (next[1] - point[1]) -
        (point[1] - previous[1]) * (next[0] - point[0]);
      return cross !== 0;
    });
    if (simplified.length >= 3) loops.push(simplified);
  }
  return loops;
}

/**
 * Convert masks to RTSTRUCT-ready contours. Each contour includes the exact
 * source CT SOP Instance UID. No interpolation or resampling is performed.
 */
export function masksToPatientContours(masks, geometryRecords) {
  if (!(masks instanceof Map) || !Array.isArray(geometryRecords) || !geometryRecords.length) {
    throw new Error('Masks and original CT geometry are required.');
  }

  const contours=[];
  for (const [sliceIndex, mask] of masks) {
    if (!Number.isInteger(sliceIndex) || sliceIndex<0 || sliceIndex>=geometryRecords.length) {
      throw new Error('A mask references a CT slice outside the loaded series.');
    }
    const geometry=geometryRecords[sliceIndex];
    const {rowDirection,columnDirection}=validateSliceGeometry(geometry,mask.length);
    const loops=traceMaskContours(mask,geometry.rows,geometry.columns);
    const [rowSpacing,columnSpacing]=geometry.pixelSpacing;

    for (const loop of loops) {
      // ImagePositionPatient is the centre of the first pixel. The traced
      // mask boundary uses pixel edges, so shift grid-edge coordinates by
      // half a pixel before converting to patient space.
      const points=loop.map(([row,col]) => geometry.position.map((v,i) =>
        v + columnDirection[i]*(col - 0.5)*columnSpacing +
            rowDirection[i]*(row - 0.5)*rowSpacing
      ));
      if (points.length<3) continue;
      const flat=points.flat();
      if (flat.some((v)=>!Number.isFinite(v))) {
        throw new Error('Non-finite patient coordinate encountered during contour export.');
      }
      contours.push({
        sliceIndex,
        sopInstanceUID: geometry.sopUID,
        geometricType: 'CLOSEDPLANAR_XOR',
        points,
        contourData: flat
      });
    }
  }
  return contours;
}
