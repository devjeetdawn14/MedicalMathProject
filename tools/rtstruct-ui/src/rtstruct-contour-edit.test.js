import test from 'node:test';
import assert from 'node:assert/strict';
import { moveContourVertex, deleteContour, validateEditableContour } from './rtstruct-contour-edit.js';

const geometry = [{ sopUID: '1.2.3.4' }];
const contour = {
  sliceIndex: 0,
  sopInstanceUID: '1.2.3.4',
  geometricType: 'CLOSED_PLANAR',
  points: [[0, 0, 0], [2, 0, 0], [2, 2, 0], [0, 2, 0]]
};

test('moves one contour vertex in patient LPS coordinates without mutating source', () => {
  const updated = moveContourVertex(contour, 1, [3, 1, 0]);
  assert.deepEqual(updated.points[1], [3, 1, 0]);
  assert.deepEqual(contour.points[1], [2, 0, 0]);
  assert.equal(updated.sopInstanceUID, contour.sopInstanceUID);
});

test('rejects malformed or non-finite contour vertex edits', () => {
  assert.throws(() => moveContourVertex(contour, 8, [1, 2, 3]), /Invalid contour vertex/);
  assert.throws(() => moveContourVertex(contour, 0, [1, NaN, 3]), /Invalid contour vertex/);
});

test('deletes a selected contour without disturbing other contours', () => {
  const structure = { contours: [contour, { ...contour, points: contour.points.map(p => [...p]) }] };
  assert.equal(deleteContour(structure, 0), true);
  assert.equal(structure.contours.length, 1);
  assert.equal(deleteContour(structure, 9), false);
});

test('validates source slice and SOP identity before editing', () => {
  assert.equal(validateEditableContour(contour, geometry), true);
  assert.throws(() => validateEditableContour({ ...contour, sopInstanceUID: '9.9' }, geometry), /SOP Instance UID/);
});
