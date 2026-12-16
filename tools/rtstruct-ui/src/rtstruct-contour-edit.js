/**
 * Safe editing primitives for imported planar RTSTRUCT contours.
 * Coordinates remain patient LPS millimetres; no projection or resampling.
 */
export function moveContourVertex(contour, vertexIndex, patientPoint) {
  if (!contour || !Array.isArray(contour.points) ||
      !Number.isInteger(vertexIndex) || vertexIndex < 0 ||
      vertexIndex >= contour.points.length ||
      !Array.isArray(patientPoint) || patientPoint.length !== 3 ||
      patientPoint.some((value) => !Number.isFinite(value))) {
    throw new Error('Invalid contour vertex edit.');
  }
  if (!['CLOSED_PLANAR', 'CLOSEDPLANAR_XOR'].includes(contour.geometricType)) {
    throw new Error('Only closed planar contours can be edited.');
  }
  const next = {
    ...contour,
    points: contour.points.map((point, index) =>
      index === vertexIndex ? [...patientPoint] : [...point])
  };
  if (next.points.some((point) => !Array.isArray(point) || point.length !== 3 ||
      point.some((value) => !Number.isFinite(value)))) {
    throw new Error('Contour contains invalid patient coordinates.');
  }
  return next;
}

export function deleteContour(structure, contourIndex) {
  if (!structure || !Array.isArray(structure.contours) ||
      !Number.isInteger(contourIndex) || contourIndex < 0 ||
      contourIndex >= structure.contours.length) return false;
  structure.contours.splice(contourIndex, 1);
  return true;
}

export function validateEditableContour(contour, geometryRecords) {
  if (!contour || !Array.isArray(geometryRecords) ||
      !Number.isInteger(contour.sliceIndex) ||
      contour.sliceIndex < 0 || contour.sliceIndex >= geometryRecords.length) {
    throw new Error('Contour does not reference a loaded CT slice.');
  }
  const geometry = geometryRecords[contour.sliceIndex];
  if (!geometry || geometry.sopUID !== contour.sopInstanceUID) {
    throw new Error('Contour source SOP Instance UID does not match the loaded CT slice.');
  }
  if (!Array.isArray(contour.points) || contour.points.length < 3 ||
      contour.points.some((point) => !Array.isArray(point) || point.length !== 3 ||
        point.some((value) => !Number.isFinite(value)))) {
    throw new Error('Contour must contain at least three valid LPS points.');
  }
  return true;
}
