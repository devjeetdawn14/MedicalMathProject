import test from 'node:test';
import assert from 'node:assert/strict';
import { interpolateBetweenKeyframes } from './contour-interpolation.js';

function geometry(count = 5, rows = 9, columns = 9) {
  return Array.from({ length: count }, (_, z) => ({
    position: [0, 0, z * 2],
    orientation: [1, 0, 0, 0, 1, 0],
    pixelSpacing: [1, 1],
    rows, columns
  }));
}
function square(rows, columns, min, max) {
  const mask = new Uint8Array(rows * columns);
  for (let r = min; r <= max; r++) for (let c = min; c <= max; c++) mask[r * columns + c] = 1;
  return mask;
}

test('interpolates missing source slices between two manual keyframes', () => {
  const rows = 9, columns = 9;
  const keyframes = new Map([[0, square(rows, columns, 2, 4)], [4, square(rows, columns, 4, 6)]]);
  const result = interpolateBetweenKeyframes(keyframes, geometry());
  assert.deepEqual([...result.keys()], [1, 2, 3]);
  assert.equal(keyframes.has(0), true);
  assert.equal(keyframes.has(4), true);
  assert.ok(result.get(2).some(value => value === 1));
  assert.equal(result.get(1).length, rows * columns);
});

test('does not create masks outside keyframes or overwrite manually segmented slices', () => {
  const a = square(9, 9, 2, 3), b = square(9, 9, 5, 6);
  const keyframes = new Map([[1, a], [3, b]]);
  const result = interpolateBetweenKeyframes(keyframes, geometry());
  assert.deepEqual([...result.keys()], [2]);
  assert.equal(result.has(0), false);
  assert.equal(result.has(1), false);
  assert.equal(result.has(3), false);
  assert.deepEqual(keyframes.get(1), a);
});

test('returns no interpolated slices for fewer than two keyframes or adjacent keyframes', () => {
  assert.equal(interpolateBetweenKeyframes(new Map([[1, square(9, 9, 2, 3)]]), geometry()).size, 0);
  assert.equal(interpolateBetweenKeyframes(new Map([[1, square(9, 9, 2, 3)], [2, square(9, 9, 3, 4)]]), geometry()).size, 0);
});

test('rejects malformed masks, nonbinary values, and inconsistent source geometry', () => {
  assert.throws(() => interpolateBetweenKeyframes(new Map([[0, new Uint8Array(3)]]), geometry()), /invalid|original CT grid/i);
  const invalid = square(9, 9, 2, 3); invalid[0] = 2;
  assert.throws(() => interpolateBetweenKeyframes(new Map([[0, invalid], [2, square(9, 9, 3, 4)]]), geometry()), /invalid|original CT grid/i);
  const mismatched = geometry(); mismatched[2].pixelSpacing = [2, 2];
  assert.throws(() => interpolateBetweenKeyframes(new Map([[0, square(9, 9, 2, 3)], [4, square(9, 9, 3, 4)]]), mismatched), /inconsistent/);
});

test('accounts for anisotropic in-plane pixel spacing', () => {
  const g = geometry(); g.forEach(item => { item.pixelSpacing = [2, 1]; });
  const result = interpolateBetweenKeyframes(new Map([
    [0, square(9, 9, 2, 3)], [4, square(9, 9, 3, 4)]
  ]), g);
  assert.equal(result.size, 3);
  assert.ok(result.get(2) instanceof Uint8Array);
});
