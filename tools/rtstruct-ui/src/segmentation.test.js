import test from 'node:test';
import assert from 'node:assert/strict';
import { createSegmentationModel } from './segmentation.js';

test('creates, selects, renames and toggles structures', () => {
  const model = createSegmentationModel();
  const first = model.addSegment('Target');
  const second = model.addSegment('Organ');
  assert.equal(model.activeSegmentId, second);
  assert.equal(model.selectSegment(first), true);
  assert.equal(model.renameSegment(first, 'PTV'), true);
  assert.equal(model.segments[0].name, 'PTV');
  assert.equal(model.setVisibility(first, false), true);
  assert.equal(model.segments[0].visible, false);
});

test('duplicates a structure with independent copied strokes and metadata', () => {
  const model = createSegmentationModel();
  const sourceId = model.addSegment('Target', '#12abef');
  model.setVisibility(sourceId, false);
  model.addStroke({ sliceIndex: 2, mode: 'paint', radiusMm: 1.5, points: [[1, 2, 3], [4, 5, 6]] });
  const copyId = model.duplicateSegment(sourceId);
  assert.ok(copyId);
  assert.notEqual(copyId, sourceId);
  assert.equal(model.activeSegmentId, copyId);
  assert.equal(model.activeSegment().name, 'Target copy');
  assert.equal(model.activeSegment().color, '#12abef');
  assert.equal(model.activeSegment().visible, false);
  assert.deepEqual(model.activeSegment().strokes, model.segments[0].strokes);
  model.activeSegment().strokes[0].points[0][0] = 99;
  assert.equal(model.segments[0].strokes[0].points[0][0], 1);
});

test('refuses to duplicate an unknown structure or exceed the structure limit', () => {
  const model = createSegmentationModel();
  assert.equal(model.duplicateSegment('missing'), null);
  for (let i = 0; i < 100; i++) model.addSegment(`ROI ${i}`);
  assert.throws(() => model.duplicateSegment(model.activeSegmentId), /maximum of 100/);
});

test('stores patient-coordinate strokes and supports undo/redo', () => {
  const model = createSegmentationModel();
  const id = model.addSegment('Target');
  const stroke = { sliceIndex: 4, mode: 'paint', radiusMm: 2.5, points: [[1, 2, 3], [2, 3, 4]] };
  assert.equal(model.addStroke(stroke), true);
  assert.equal(model.visibleStrokes(4).length, 1);
  assert.equal(model.undo(), true);
  assert.equal(model.visibleStrokes(4).length, 0);
  assert.equal(model.redo(), true);
  assert.equal(model.visibleStrokes(4).length, 1);
  assert.equal(model.activeSegmentId, id);
});

test('rejects malformed stroke coordinates and clears only the active structure', () => {
  const model = createSegmentationModel();
  const first = model.addSegment('A');
  assert.equal(model.addStroke({ sliceIndex: 0, radiusMm: 2, points: [[1, 2]] }), false);
  model.addStroke({ sliceIndex: 0, radiusMm: 2, points: [[1, 2, 3]] });
  model.addSegment('B');
  model.addStroke({ sliceIndex: 0, radiusMm: 2, points: [[4, 5, 6]] });
  assert.equal(model.clearActive(), true);
  assert.equal(model.segments[0].strokes.length, 1);
  assert.equal(model.segments[1].strokes.length, 0);
  assert.equal(model.undo(), true);
  assert.equal(model.segments[1].strokes.length, 1);
  assert.equal(model.redo(), true);
  assert.equal(model.segments[1].strokes.length, 0);
  assert.equal(model.selectSegment(first), true);
});


test('exports and restores a segmentation session without losing structure metadata', () => {
  const source = createSegmentationModel();
  const target = source.addSegment('PTV', '#aabbcc');
  source.setVisibility(target, false);
  source.addStroke({ sliceIndex: 3, mode: 'paint', radiusMm: 2, points: [[1, 2, 3], [4, 5, 6]] });
  source.addSegment('Cord', '#112233');
  const snapshot = source.exportState();

  const restored = createSegmentationModel();
  assert.equal(restored.replaceState(snapshot), true);
  assert.equal(restored.segments.length, 2);
  assert.equal(restored.segments[0].name, 'PTV');
  assert.equal(restored.segments[0].color, '#aabbcc');
  assert.equal(restored.segments[0].visible, false);
  assert.equal(restored.segments[0].strokes.length, 1);
  assert.equal(restored.activeSegment().name, 'Cord');
});

test('rejects malformed imported sessions without replacing current structures', () => {
  const model = createSegmentationModel();
  model.addSegment('Keep me');
  assert.throws(() => model.replaceState({ segments: [{ name: 'Bad', color: 'red', strokes: [] }] }));
  assert.equal(model.segments.length, 1);
  assert.equal(model.segments[0].name, 'Keep me');
});


test('rasterizes brush strokes onto the original CT pixel grid and applies erasing in order', () => {
  const model = createSegmentationModel();
  const id = model.addSegment('PTV');
  const geometry = [{
    position: [0, 0, 0],
    orientation: [1, 0, 0, 0, 1, 0],
    pixelSpacing: [1, 1],
    rows: 10,
    columns: 10
  }];

  model.addStroke({
    sliceIndex: 0,
    mode: 'paint',
    radiusMm: 1.1,
    points: [[4, 4, 0]]
  });
  let masks = model.rasterizeSegment(id, geometry);
  assert.equal(masks.get(0)[4 * 10 + 4], 1);
  assert.equal(masks.get(0)[0], 0);

  model.addStroke({
    sliceIndex: 0,
    mode: 'erase',
    radiusMm: 1.1,
    points: [[4, 4, 0]]
  });
  masks = model.rasterizeSegment(id, geometry);
  assert.equal(masks.get(0)[4 * 10 + 4], 0);
});

test('rejects rasterization when a stroke references a missing CT slice', () => {
  const model = createSegmentationModel();
  const id = model.addSegment('PTV');
  model.addStroke({
    sliceIndex: 2,
    mode: 'paint',
    radiusMm: 1,
    points: [[1, 1, 2]]
  });
  assert.throws(() => model.rasterizeSegment(id, []), /Original CT geometry/);
});


test('optional interpolation fills only slices between manually painted keyframes and survives session restore', () => {
  const model = createSegmentationModel();
  const id = model.addSegment('PTV');
  const geometry = Array.from({ length: 5 }, (_, sliceIndex) => ({
    position: [0, 0, sliceIndex * 2],
    orientation: [1, 0, 0, 0, 1, 0],
    pixelSpacing: [1, 1],
    rows: 9,
    columns: 9,
    sopUID: `1.2.3.${sliceIndex + 1}`
  }));
  model.addStroke({ sliceIndex: 0, mode: 'paint', radiusMm: 2.5, points: [[3, 3, 0]] });
  model.addStroke({ sliceIndex: 4, mode: 'paint', radiusMm: 2.5, points: [[5, 5, 8]] });

  const without = model.rasterizeSegment(id, geometry);
  assert.deepEqual([...without.keys()].sort((a, b) => a - b), [0, 4]);
  assert.equal(model.setInterpolation(id, true), true);
  const withInterpolation = model.rasterizeSegment(id, geometry);
  assert.deepEqual([...withInterpolation.keys()].sort((a, b) => a - b), [0, 1, 2, 3, 4]);
  assert.ok(withInterpolation.get(2).some(value => value === 1));

  const snapshot = model.exportState();
  const restored = createSegmentationModel();
  restored.replaceState(snapshot);
  assert.equal(restored.activeSegment().interpolationEnabled, true);
  assert.deepEqual([...restored.rasterizeSegment(restored.activeSegmentId, geometry).keys()].sort((a, b) => a - b), [0, 1, 2, 3, 4]);
  assert.equal(model.setInterpolation(id, false), true);
  assert.deepEqual([...model.rasterizeSegment(id, geometry).keys()].sort((a, b) => a - b), [0, 4]);
});
