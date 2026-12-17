import test from 'node:test';
import assert from 'node:assert/strict';
import { buildVoxelSurface } from './voxel-surface.js';

const geometry = [
  { position:[0,0,0], projection:0, orientation:[1,0,0,0,1,0], pixelSpacing:[2,3], rows:2, columns:2 },
  { position:[0,0,4], projection:4, orientation:[1,0,0,0,1,0], pixelSpacing:[2,3], rows:2, columns:2 }
];

test('builds six exposed faces for one voxel on the original grid', () => {
  const masks = new Map([[0,new Uint8Array([1,0,0,0])]]);
  const surface = buildVoxelSurface(masks,geometry,'#ff0000');
  assert.equal(surface.faces.length,6);
  assert.deepEqual(surface.bounds.min,[0,0,0]);
  assert.deepEqual(surface.bounds.max,[3,2,4]);
});

test('removes the shared face between adjacent voxels', () => {
  const masks = new Map([[0,new Uint8Array([1,1,0,0])]]);
  const surface = buildVoxelSurface(masks,geometry,'#00ff00');
  assert.equal(surface.faces.length,10);
});

test('rejects a mask that does not match the source CT matrix', () => {
  assert.throws(
    () => buildVoxelSurface(new Map([[0,new Uint8Array([1])]]),geometry,'#ffffff'),
    /does not match the original CT grid/
  );
});

test('rejects inconsistent source CT geometry', () => {
  const invalid = geometry.map((record,index)=>({...record, pixelSpacing:index===1?[1,1]:record.pixelSpacing}));
  assert.throws(
    () => buildVoxelSurface(new Map([[0,new Uint8Array([1,0,0,0])]]),invalid,'#ffffff'),
    /Inconsistent CT geometry/
  );
});
