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
