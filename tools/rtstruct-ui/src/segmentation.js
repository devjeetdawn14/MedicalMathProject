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

  function setColor(id, color) {
    const segment = segments.find((item) => item.id === id);
    if (!segment || !/^#[0-9a-fA-F]{6}$/.test(String(color))) return false;
    segment.color = String(color).toLowerCase();
    return true;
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

  function exportState() {
    return {
      activeIndex: segments.findIndex((segment) => segment.id === activeSegmentId),
      segments: segments.map((segment) => ({
        name: segment.name,
        color: segment.color,
        visible: segment.visible,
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
    deleteSegment,
    addStroke,
    undo,
    redo,
    clearActive,
    visibleStrokes,
    exportState,
    replaceState,
    get activeSegmentId() { return activeSegmentId; },
    get canUndo() { return history.length > 0; },
    get canRedo() { return redoStack.length > 0; }
  };
}
