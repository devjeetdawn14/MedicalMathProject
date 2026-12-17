import test from 'node:test';
import assert from 'node:assert/strict';
import { traceMaskContours, masksToPatientContours } from './rtstruct-contours.js';

test('traces a single voxel as a closed four-corner contour', () => {
  const mask = new Uint8Array([1]);
  const loops = traceMaskContours(mask, 1, 1);
  assert.equal(loops.length, 1);
  assert.equal(loops[0].length, 4);
  assert.deepEqual(loops[0], [[0,0],[0,1],[1,1],[1,0]]);
});

test('preserves holes as separate XOR contours', () => {
  const mask = new Uint8Array([
    1,1,1,
    1,0,1,
    1,1,1
  ]);
  const loops = traceMaskContours(mask, 3, 3);
  assert.equal(loops.length, 2);
  assert.ok(loops.every((loop) => loop.length === 4));
});

test('traces diagonally touching foreground pixels as separate simple contours', () => {
  const mask = new Uint8Array([
    1,0,
    0,1
  ]);
  const loops = traceMaskContours(mask, 2, 2);
  assert.equal(loops.length, 2);
  assert.ok(loops.every((loop) => loop.length === 4));
});

test('traces the opposite diagonal pattern as separate simple contours', () => {
  const mask = new Uint8Array([
    0,1,
    1,0
  ]);
  const loops = traceMaskContours(mask, 2, 2);
  assert.equal(loops.length, 2);
  assert.ok(loops.every((loop) => loop.length === 4));
});

test('maps pixel-grid contour edges to original DICOM LPS coordinates and source SOP UID', () => {
  const mask = new Uint8Array([
    0,0,0,
    0,1,0,
    0,0,0
  ]);
  const geometry = [{
    position: [10,20,30],
    orientation: [1,0,0,0,1,0],
    pixelSpacing: [2,3],
    rows: 3,
    columns: 3,
    sopUID: '1.2.3.4'
  }];
  const result = masksToPatientContours(new Map([[0,mask]]), geometry);
  assert.equal(result.length, 1);
  assert.equal(result[0].sopInstanceUID, '1.2.3.4');
  assert.equal(result[0].geometricType, 'CLOSEDPLANAR_XOR');
  assert.deepEqual(result[0].points, [
    [11.5,21,30],
    [14.5,21,30],
    [14.5,23,30],
    [11.5,23,30]
  ]);
});

test('rejects masks that do not match source CT dimensions', () => {
  const geometry = [{
    position: [0,0,0],
    orientation: [1,0,0,0,1,0],
    pixelSpacing: [1,1],
    rows: 2,
    columns: 2,
    sopUID: '1.2.3'
  }];
  assert.throws(
    () => masksToPatientContours(new Map([[0,new Uint8Array(3)]]), geometry),
    /Invalid CT slice geometry or mask dimensions/
  );
});
