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
