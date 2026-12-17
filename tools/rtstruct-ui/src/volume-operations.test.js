import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateSegmentMetrics } from './volume-operations.js';

function geometry(zPositions = [0, 2, 4]) {
  return zPositions.map((z, index) => ({
    position: [10, 20, z],
    orientation: [1, 0, 0, 0, 1, 0],
    pixelSpacing: [0.5, 0.5],
    rows: 2,
    columns: 3,
    sopUID: `1.2.3.${index + 1}`
  }));
}

test('calculates voxel count, physical volume, per-slice area and patient-space centroid', () => {
  const masks = new Map([
    [0, Uint8Array.from([1, 0, 0, 0, 1, 0])],
    [2, Uint8Array.from([0, 0, 1, 0, 0, 0])]
  ]);
  const result = calculateSegmentMetrics(masks, geometry());

  assert.equal(result.voxelCount, 3);
  assert.equal(result.voxelVolumeMm3, 0.5);
  assert.equal(result.volumeMm3, 1.5);
  assert.equal(result.volumeCm3, 0.0015);
  assert.deepEqual(result.pixelSpacingMm, [0.5, 0.5]);
  assert.equal(result.sliceSpacingMm, 2);
  assert.deepEqual(result.bounds, {
    row: [0, 1], column: [0, 2], slice: [0, 2]
  });
  assert.deepEqual(result.perSlice.map((item) => item.voxelCount), [2, 0, 1]);
  assert.deepEqual(result.perSlice.map((item) => item.areaMm2), [0.5, 0, 0.25]);
  assert.ok(Math.abs(result.centroidLPS[0] - 10.5) < 1e-12);
  assert.ok(Math.abs(result.centroidLPS[1] - (20 + 0.5 / 6 * 2)) < 1e-12);
  assert.ok(Math.abs(result.centroidLPS[2] - (4 / 3)) < 1e-12);
  assert.equal(result.perSlice[0].sopInstanceUID, '1.2.3.1');
});

test('returns zero measurements and null spatial summaries for an empty structure', () => {
  const result = calculateSegmentMetrics(new Map(), geometry());
  assert.equal(result.voxelCount, 0);
  assert.equal(result.volumeMm3, 0);
  assert.equal(result.volumeCm3, 0);
  assert.equal(result.centroidLPS, null);
  assert.equal(result.bounds, null);
  assert.deepEqual(result.perSlice.map((item) => item.voxelCount), [0, 0, 0]);
});

test('rejects masks with the wrong dimensions, type, or non-binary values', () => {
  assert.throws(() => calculateSegmentMetrics(new Map([[0, new Uint8Array(5)]]), geometry()), /does not match/);
  assert.throws(() => calculateSegmentMetrics(new Map([[0, [1, 0, 0, 0, 0, 0]]]), geometry()), /does not match/);
  assert.throws(() => calculateSegmentMetrics(new Map([[0, Uint8Array.from([2, 0, 0, 0, 0, 0])]]), geometry()), /binary/);
});

test('rejects nonuniform slice spacing instead of silently estimating volume', () => {
  assert.throws(() => calculateSegmentMetrics(new Map(), geometry([0, 2, 5])), /Nonuniform CT slice spacing/);
});

test('rejects inconsistent geometry, duplicate positions and out-of-range masks', () => {
  const inconsistent = geometry();
  inconsistent[1].pixelSpacing = [1, 1];
  assert.throws(() => calculateSegmentMetrics(new Map(), inconsistent), /inconsistent/);

  assert.throws(() => calculateSegmentMetrics(new Map(), geometry([0, 0, 2])), /unique/);
  assert.throws(() => calculateSegmentMetrics(new Map([[3, new Uint8Array(6)]]), geometry()), /outside/);
});

test('rejects missing or insufficient CT geometry', () => {
  assert.throws(() => calculateSegmentMetrics(new Map(), []), /At least two/);
  assert.throws(() => calculateSegmentMetrics({}, geometry()), /Map/);
});
