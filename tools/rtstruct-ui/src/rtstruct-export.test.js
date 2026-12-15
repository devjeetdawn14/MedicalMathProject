import test from 'node:test';
import assert from 'node:assert/strict';
import dicomParser from 'dicom-parser';
import { createRTStructBlob, RTSTRUCT_SOP_CLASS } from './rtstruct-export.js';

const geometryRecords = [
  {
    frameUID: '1.2.3.10',
    studyUID: '1.2.3.20',
    seriesUID: '1.2.3.30',
    sopUID: '1.2.3.40',
    position: [0, 0, 0],
    orientation: [1, 0, 0, 0, 1, 0],
    pixelSpacing: [1, 1],
    rows: 8,
    columns: 8
  },
  {
    frameUID: '1.2.3.10',
    studyUID: '1.2.3.20',
    seriesUID: '1.2.3.30',
    sopUID: '1.2.3.41',
    position: [0, 0, 2],
    orientation: [1, 0, 0, 0, 1, 0],
    pixelSpacing: [1, 1],
    rows: 8,
    columns: 8
  }
];

test('writes a Part 10 RTSTRUCT retaining original CT references and frame UID', async () => {
  const mask = new Uint8Array(64);
  mask[2 * 8 + 2] = 1;
  const result = createRTStructBlob({
    segments: [{ id: 'segment-1', name: 'Target', color: '#00ff00' }],
    geometryRecords,
    rasterizeSegment: () => new Map([[0, mask]])
  });
  const buffer = await result.blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  assert.equal(String.fromCharCode(...bytes.slice(128, 132)), 'DICM');
  const dataSet = dicomParser.parseDicom(bytes);
  assert.equal(dataSet.string('x00080016'), RTSTRUCT_SOP_CLASS);
  assert.equal(dataSet.string('x00080060'), 'RTSTRUCT');
  const frameItem = dataSet.elements.x30060010.items[0].dataSet;
  assert.equal(frameItem.string('x00200052'), geometryRecords[0].frameUID);
  const studyItem = frameItem.elements.x30060012.items[0].dataSet;
  const seriesItem = studyItem.elements.x30060014.items[0].dataSet;
  assert.equal(seriesItem.string('x0020000e'), geometryRecords[0].seriesUID);
  assert.equal(seriesItem.elements.x30060016.items.length, 2);
  assert.ok(dataSet.elements.x30060010, 'Referenced Frame of Reference Sequence exists');
  assert.ok(dataSet.elements.x30060020, 'Structure Set ROI Sequence exists');
  assert.ok(dataSet.elements.x30060039, 'ROI Contour Sequence exists');
  assert.equal(result.structureCount, 1);
  assert.equal(result.contourCount, 1);
});
