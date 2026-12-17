import { interpolateBetweenKeyframes } from './contour-interpolation.js';

/**
 * Lightweight world-coordinate stroke model for the RTSTRUCT research UI.
 * Strokes are stored in DICOM patient coordinates (LPS as supplied by
 * Cornerstone's imagePlane metadata), grouped by source CT slice.
 * This is an editing prototype, not a DICOM SEG/RTSTRUCT exporter.
 */
export function createSegmentationModel() {
  const segments = [];
  const history = [];
  const redoStack = [];
  let activeSegmentId = null;
  let nextId = 1;

  function addSegment(name = `Structure ${nextId}`, color) {
    const id = `segment-${nextId++}`;
    segments.push({
      id,
      name: String(name).trim() || `Structure ${nextId - 1}`,
      color: color || ['#ff5252', '#40c4ff', '#69f0ae', '#ffd740', '#e040fb'][segments.length % 5],
      visible: true,
      interpolationEnabled: false,
      strokes: []
    });
    activeSegmentId = id;
    return id;
  }

  function activeSegment() {
    return segments.find((segment) => segment.id === activeSegmentId) || null;
  }

  function selectSegment(id) {
    if (!segments.some((segment) => segment.id === id)) return false;
    activeSegmentId = id;
    return true;
  }

  function renameSegment(id, name) {
    const segment = segments.find((item) => item.id === id);
    if (!segment || !String(name).trim()) return false;
    segment.name = String(name).trim().slice(0, 64);
    return true;
  }

  function setVisibility(id, visible) {
    const segment = segments.find((item) => item.id === id);
    if (!segment) return false;
    segment.visible = Boolean(visible);
    return true;
  }

  function setInterpolation(id, enabled) {
    const segment = segments.find((item) => item.id === id);
    if (!segment) return false;
    segment.interpolationEnabled = Boolean(enabled);
    return true;
  }

  function setColor(id, color) {
    const segment = segments.find((item) => item.id === id);
    if (!segment || !/^#[0-9a-fA-F]{6}$/.test(String(color))) return false;
    segment.color = String(color).toLowerCase();
    return true;
  }

  function duplicateSegment(id) {
    const source = segments.find((item) => item.id === id);
    if (!source) return null;
    if (segments.length >= 100) throw new Error('A maximum of 100 structures is supported.');
    const copyNumber = segments.filter((item) => item.name.startsWith(`${source.name} copy`)).length + 1;
    const name = copyNumber === 1 ? `${source.name} copy` : `${source.name} copy ${copyNumber}`;
    const newId = addSegment(name.slice(0, 64));
    const duplicate = activeSegment();
    duplicate.color = source.color;
    duplicate.visible = source.visible;
    duplicate.interpolationEnabled = source.interpolationEnabled;
    duplicate.strokes = source.strokes.map((stroke) => ({
      ...stroke,
      points: stroke.points.map((point) => [...point])
    }));
    return newId;
  }

  function deleteSegment(id) {
    const index = segments.findIndex((item) => item.id === id);
    if (index < 0) return false;

    segments.splice(index, 1);

    // Remove history entries belonging to the deleted structure.
    for (let i = history.length - 1; i >= 0; i--) {
      if (history[i].segmentId === id) history.splice(i, 1);
    }
    for (let i = redoStack.length - 1; i >= 0; i--) {
      if (redoStack[i].segmentId === id) redoStack.splice(i, 1);
    }

    if (activeSegmentId === id) {
      activeSegmentId = segments.length
        ? segments[Math.min(index, segments.length - 1)].id
        : null;
    }

    return true;
  }

  function addStroke(stroke) {
    const segment = activeSegment();
    if (!segment || !Array.isArray(stroke.points) || stroke.points.length < 1) return false;
    const entry = {
      segmentId: segment.id,
      sliceIndex: stroke.sliceIndex,
      mode: stroke.mode === 'erase' ? 'erase' : 'paint',
      radiusMm: stroke.radiusMm,
      points: stroke.points.map((point) => point.map(Number))
    };
    if (!Number.isInteger(entry.sliceIndex) || !Number.isFinite(entry.radiusMm) || entry.radiusMm <= 0) return false;
    if (entry.points.some((point) => point.length !== 3 || point.some((v) => !Number.isFinite(v)))) return false;
    segment.strokes.push(entry);
    history.push({ segmentId: segment.id, stroke: entry });
    redoStack.length = 0;
    return true;
  }

  function undo() {
    const item = history.pop();
    if (!item) return false;
    const segment = segments.find((entry) => entry.id === item.segmentId);
    if (!segment) return false;
    if (item.clear) {
      segment.strokes.push(...item.clear);
    } else {
      const index = segment.strokes.lastIndexOf(item.stroke);
      if (index < 0) return false;
      segment.strokes.splice(index, 1);
    }
    redoStack.push(item);
    return true;
  }

  function redo() {
    const item = redoStack.pop();
    if (!item) return false;
    const segment = segments.find((entry) => entry.id === item.segmentId);
    if (!segment) return false;
    if (item.clear) {
      segment.strokes.splice(0, item.clear.length);
    } else {
      segment.strokes.push(item.stroke);
    }
    history.push(item);
    return true;
  }

  function clearActive() {
    const segment = activeSegment();
    if (!segment || !segment.strokes.length) return false;
    const removed = segment.strokes.splice(0);
    history.push({ segmentId: segment.id, clear: removed });
    redoStack.length = 0;
    return true;
  }

  function visibleStrokes(sliceIndex) {
    return segments.filter((segment) => segment.visible).flatMap((segment) =>
      segment.strokes.filter((stroke) => stroke.sliceIndex === sliceIndex)
        .map((stroke) => ({ ...stroke, color: segment.color }))
    );
  }


  // Convert the editable patient-coordinate brush history into per-slice
  // binary masks on the ORIGINAL CT pixel grid. No resampling is performed.
  function rasterizeSegment(id, geometryRecords) {
    const segment = segments.find((item) => item.id === id);
    if (!segment) throw new Error('Unknown structure.');
    if (!Array.isArray(geometryRecords) || !geometryRecords.length) {
      throw new Error('Original CT geometry is required.');
    }

    const masks = new Map();
    const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
    const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

    for (const stroke of segment.strokes) {
      const g = geometryRecords[stroke.sliceIndex];
      if (!g) throw new Error('A contour references a CT slice outside the loaded series.');
      const [r0, r1, r2, c0, c1, c2] = g.orientation;
      const rowDir = [r0, r1, r2];
      const colDir = [c0, c1, c2];
      const normal = [
        rowDir[1] * colDir[2] - rowDir[2] * colDir[1],
        rowDir[2] * colDir[0] - rowDir[0] * colDir[2],
        rowDir[0] * colDir[1] - rowDir[1] * colDir[0]
      ];
      const [rowSpacing, colSpacing] = g.pixelSpacing;
      const rows = Number(g.rows), columns = Number(g.columns);
      if (!g.position || !g.orientation || !g.pixelSpacing ||
          !Number.isInteger(rows) || !Number.isInteger(columns) ||
          rows < 1 || columns < 1 || rowSpacing <= 0 || colSpacing <= 0) {
        throw new Error('Invalid original CT geometry for mask generation.');
      }

      const toPixel = (p) => {
        const delta = p.map((v, i) => v - g.position[i]);
        return [dot(delta, colDir) / rowSpacing, dot(delta, rowDir) / colSpacing];
      };
      const pixelPoints = stroke.points.map(toPixel);
      const radiusRow = stroke.radiusMm / rowSpacing;
      const radiusCol = stroke.radiusMm / colSpacing;
      const minRow = clamp(Math.floor(Math.min(...pixelPoints.map(p => p[0])) - radiusRow - 1), 0, rows - 1);
      const maxRow = clamp(Math.ceil(Math.max(...pixelPoints.map(p => p[0])) + radiusRow + 1), 0, rows - 1);
      const minCol = clamp(Math.floor(Math.min(...pixelPoints.map(p => p[1])) - radiusCol - 1), 0, columns - 1);
      const maxCol = clamp(Math.ceil(Math.max(...pixelPoints.map(p => p[1])) + radiusCol + 1), 0, columns - 1);
      if (!masks.has(stroke.sliceIndex)) masks.set(stroke.sliceIndex, new Uint8Array(rows * columns));
      const mask = masks.get(stroke.sliceIndex);

      const pointSegmentDistanceSquared = (p, a, b) => {
        const ab = b.map((v, i) => v - a[i]);
        const ap = p.map((v, i) => v - a[i]);
        const length2 = dot(ab, ab);
        const t = length2 ? clamp(dot(ap, ab) / length2, 0, 1) : 0;
        return p.reduce((sum, v, i) => sum + (v - (a[i] + t * ab[i])) ** 2, 0);
      };

      for (let row = minRow; row <= maxRow; row++) {
        for (let col = minCol; col <= maxCol; col++) {
          const patient = g.position.map((v, i) =>
            v + rowDir[i] * col * colSpacing + colDir[i] * row * rowSpacing
          );
          const planeDistance = Math.abs(dot(patient.map((v, i) => v - stroke.points[0][i]), normal));
          if (planeDistance > 0.25) continue;
          let distance2 = Infinity;
          if (stroke.points.length === 1) {
            distance2 = patient.reduce((sum, v, i) => sum + (v - stroke.points[0][i]) ** 2, 0);
          } else {
            for (let i = 1; i < stroke.points.length; i++) {
              distance2 = Math.min(distance2, pointSegmentDistanceSquared(patient, stroke.points[i - 1], stroke.points[i]));
            }
          }
          if (distance2 <= stroke.radiusMm ** 2) {
            mask[row * columns + col] = stroke.mode === 'erase' ? 0 : 1;
          }
        }
      }
    }

    if (segment.interpolationEnabled) {
      // Only slices with a manual paint stroke are interpolation keyframes.
      // Erase-only slices must not become artificial empty keyframes.
      const paintedSlices = new Set(segment.strokes
        .filter((stroke) => stroke.mode === 'paint')
        .map((stroke) => stroke.sliceIndex));
      const keyframes = new Map([...masks].filter(([sliceIndex]) => paintedSlices.has(sliceIndex)));
      const interpolated = interpolateBetweenKeyframes(keyframes, geometryRecords);
      for (const [sliceIndex, mask] of interpolated) masks.set(sliceIndex, mask);
    }
    return masks;
  }

  function exportState() {
    return {
      activeIndex: segments.findIndex((segment) => segment.id === activeSegmentId),
      segments: segments.map((segment) => ({
        name: segment.name,
        color: segment.color,
        visible: segment.visible,
        interpolationEnabled: segment.interpolationEnabled === true,
        strokes: segment.strokes.map((stroke) => ({
          sliceIndex: stroke.sliceIndex,
          mode: stroke.mode,
          radiusMm: stroke.radiusMm,
          points: stroke.points.map((point) => [...point])
        }))
      }))
    };
  }

  function replaceState(state) {
    if (!state || !Array.isArray(state.segments) || state.segments.length > 100) {
      throw new Error('Invalid segmentation session: structure list is missing or too large.');
    }

    const prepared = state.segments.map((segment) => {
      if (!segment || typeof segment.name !== 'string' || !segment.name.trim() ||
          !/^#[0-9a-fA-F]{6}$/.test(String(segment.color)) ||
          !Array.isArray(segment.strokes) || segment.strokes.length > 100000) {
        throw new Error('Invalid segmentation session: a structure record is malformed.');
      }

      const strokes = segment.strokes.map((stroke) => {
        if (!stroke || !Number.isInteger(stroke.sliceIndex) || stroke.sliceIndex < 0 ||
            !Number.isFinite(stroke.radiusMm) || stroke.radiusMm <= 0 || stroke.radiusMm > 25 ||
            !Array.isArray(stroke.points) || stroke.points.length < 1 || stroke.points.length > 100000 ||
            !['paint', 'erase'].includes(stroke.mode)) {
          throw new Error('Invalid segmentation session: a stroke record is malformed.');
        }
        const points = stroke.points.map((point) => {
          if (!Array.isArray(point) || point.length !== 3 ||
              point.some((value) => !Number.isFinite(Number(value)))) {
            throw new Error('Invalid segmentation session: patient coordinates are invalid.');
          }
          return point.map(Number);
        });
        return { sliceIndex: stroke.sliceIndex, mode: stroke.mode, radiusMm: stroke.radiusMm, points };
      });

      return {
        name: segment.name.trim().slice(0, 64),
        color: segment.color.toLowerCase(),
        visible: segment.visible !== false,
        interpolationEnabled: segment.interpolationEnabled === true,
        strokes
      };
    });

    segments.splice(0, segments.length);
    history.length = 0;
    redoStack.length = 0;
    activeSegmentId = null;
    nextId = 1;

    for (const item of prepared) {
      const id = addSegment(item.name, item.color);
      const segment = activeSegment();
      segment.visible = item.visible;
      segment.interpolationEnabled = item.interpolationEnabled;
      segment.strokes = item.strokes;
    }

    const requestedIndex = Number.isInteger(state.activeIndex) ? state.activeIndex : prepared.length - 1;
    if (prepared.length) activeSegmentId = segments[Math.max(0, Math.min(prepared.length - 1, requestedIndex))].id;
    return true;
  }

  return {
    segments,
    addSegment,
    activeSegment,
    selectSegment,
    renameSegment,
    setVisibility,
    setColor,
    setInterpolation,
    deleteSegment,
    duplicateSegment,
    addStroke,
    undo,
    redo,
    clearActive,
    visibleStrokes,
    rasterizeSegment,
    exportState,
    replaceState,
    get activeSegmentId() { return activeSegmentId; },
    get canUndo() { return history.length > 0; },
    get canRedo() { return redoStack.length > 0; }
  };
}
