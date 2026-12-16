/**
 * Quantitative measurements for binary segment masks on the original CT grid.
 *
 * Inputs are the Map returned by createSegmentationModel().rasterizeSegment()
 * and the matching, projection-sorted DICOM geometry records. This module
 * deliberately performs no interpolation, resampling, or gap filling.
 */

function dot(a, b) {
  return a.reduce((sum, value, index) => sum + value * b[index], 0);
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
}

function finiteVector(value, length) {
  return Array.isArray(value) && value.length === length &&
    value.every((item) => Number.isFinite(Number(item)));
}

function validateGeometry(geometryRecords) {
  if (!Array.isArray(geometryRecords) || geometryRecords.length < 2) {
    throw new Error('At least two original CT geometry records are required for volume measurements.');
  }

  const first = geometryRecords[0];
  if (!first || !finiteVector(first.position, 3) ||
      !finiteVector(first.orientation, 6) ||
      !finiteVector(first.pixelSpacing, 2) ||
      !Number.isInteger(first.rows) || !Number.isInteger(first.columns) ||
      first.rows < 1 || first.columns < 1) {
    throw new Error('Invalid original CT geometry.');
  }

  const rowDirection = first.orientation.slice(0, 3).map(Number);
  const columnDirection = first.orientation.slice(3, 6).map(Number);
  const normal = cross(rowDirection, columnDirection);
  const rowSpacing = Number(first.pixelSpacing[0]);
  const columnSpacing = Number(first.pixelSpacing[1]);
  if (rowSpacing <= 0 || columnSpacing <= 0 ||
      Math.abs(Math.hypot(...rowDirection) - 1) > 1e-4 ||
      Math.abs(Math.hypot(...columnDirection) - 1) > 1e-4 ||
      Math.abs(dot(rowDirection, columnDirection)) > 1e-4) {
    throw new Error('Invalid CT pixel spacing or orientation.');
  }

  const records = geometryRecords.map((record) => {
    if (!record || !finiteVector(record.position, 3) ||
        !finiteVector(record.orientation, 6) ||
        !finiteVector(record.pixelSpacing, 2) ||
        !Number.isInteger(record.rows) || !Number.isInteger(record.columns)) {
      throw new Error('Invalid original CT geometry record.');
    }
    if (record.rows !== first.rows || record.columns !== first.columns ||
        record.orientation.some((value, i) => Math.abs(Number(value) - Number(first.orientation[i])) > 1e-4) ||
        record.pixelSpacing.some((value, i) => Math.abs(Number(value) - Number(first.pixelSpacing[i])) > 1e-4)) {
      throw new Error('CT geometry is inconsistent; volume measurement was stopped.');
    }
    const position = record.position.map(Number);
    return { record, position, projection: dot(position, normal) };
  });

  const gaps = records.slice(1).map((item, index) =>
    item.projection - records[index].projection
  );
  if (gaps.some((gap) => !Number.isFinite(gap) || gap <= 1e-3)) {
    throw new Error('CT slices must be ordered with unique, increasing positions.');
  }
  const sortedGaps = [...gaps].sort((a, b) => a - b);
  const sliceSpacingMm = sortedGaps[Math.floor(sortedGaps.length / 2)];
  const tolerance = Math.max(0.1, sliceSpacingMm * 0.01);
  if (gaps.some((gap) => Math.abs(gap - sliceSpacingMm) > tolerance)) {
    throw new Error('Nonuniform CT slice spacing is unsupported; no interpolation or resampling was performed.');
  }

  return {
    records,
    rows: first.rows,
    columns: first.columns,
    rowSpacing,
    columnSpacing,
    sliceSpacingMm,
    voxelVolumeMm3: rowSpacing * columnSpacing * sliceSpacingMm,
    rowDirection,
    columnDirection
  };
}

/**
 * Measure a binary mask volume. Missing slice masks are treated as empty;
 * masks must otherwise match the exact CT matrix dimensions.
 */
export function calculateSegmentMetrics(masks, geometryRecords) {
  if (!(masks instanceof Map)) {
    throw new Error('Segment masks must be supplied as a Map keyed by CT slice index.');
  }
  const geometry = validateGeometry(geometryRecords);
  const { records, rows, columns, rowSpacing, columnSpacing,
    sliceSpacingMm, voxelVolumeMm3, rowDirection, columnDirection } = geometry;

  for (const [sliceIndex, mask] of masks) {
    if (!Number.isInteger(sliceIndex) || sliceIndex < 0 || sliceIndex >= records.length) {
      throw new Error('A segment mask references a CT slice outside the loaded series.');
    }
    if (!(mask instanceof Uint8Array) || mask.length !== rows * columns) {
      throw new Error('A segment mask does not match the original CT pixel grid.');
    }
    if (mask.some((value) => value !== 0 && value !== 1)) {
      throw new Error('Segment masks must contain only binary 0/1 values.');
    }
  }

  let voxelCount = 0;
  let rowMin = Infinity, rowMax = -Infinity;
  let columnMin = Infinity, columnMax = -Infinity;
  let sliceMin = Infinity, sliceMax = -Infinity;
  const centroidSum = [0, 0, 0];
  const perSlice = [];

  records.forEach(({ record, position }, sliceIndex) => {
    const mask = masks.get(sliceIndex);
    let sliceVoxelCount = 0;
    if (mask) {
      for (let offset = 0; offset < mask.length; offset++) {
        if (mask[offset] !== 1) continue;
        const row = Math.floor(offset / columns);
        const column = offset % columns;
        sliceVoxelCount++;
        voxelCount++;
        rowMin = Math.min(rowMin, row);
        rowMax = Math.max(rowMax, row);
        columnMin = Math.min(columnMin, column);
        columnMax = Math.max(columnMax, column);
        sliceMin = Math.min(sliceMin, sliceIndex);
        sliceMax = Math.max(sliceMax, sliceIndex);

        // Match the established rasterizer's mapping from mask indices to
        // patient coordinates. DICOM patient coordinates are LPS in this app.
        for (let axis = 0; axis < 3; axis++) {
          centroidSum[axis] += position[axis] +
            rowDirection[axis] * column * columnSpacing +
            columnDirection[axis] * row * rowSpacing;
        }
      }
    }
    perSlice.push({
      sliceIndex,
      sopInstanceUID: record.sopUID || null,
      voxelCount: sliceVoxelCount,
      areaMm2: sliceVoxelCount * rowSpacing * columnSpacing,
      volumeMm3: sliceVoxelCount * voxelVolumeMm3
    });
  });

  const empty = voxelCount === 0;
  return {
    voxelCount,
    voxelVolumeMm3,
    volumeMm3: voxelCount * voxelVolumeMm3,
    volumeCm3: voxelCount * voxelVolumeMm3 / 1000,
    sliceSpacingMm,
    pixelSpacingMm: [rowSpacing, columnSpacing],
    centroidLPS: empty ? null : centroidSum.map((value) => value / voxelCount),
    bounds: empty ? null : {
      row: [rowMin, rowMax],
      column: [columnMin, columnMax],
      slice: [sliceMin, sliceMax]
    },
    perSlice
  };
}
