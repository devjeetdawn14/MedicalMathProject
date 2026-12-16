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


test('exports imported planar contours with their original CT SOP references', async () => {
  const importedStructures = [{
    number: 7,
    name: 'Imported Target - edited',
    color: '#00aaff',
    contours: [{
      sliceIndex: 1,
      sopInstanceUID: geometryRecords[1].sopUID,
      geometricType: 'CLOSED_PLANAR',
      points: [[1, 1, 2], [4, 1, 2], [4, 4, 2], [1, 4, 2]]
    }]
  }];
  const result = createRTStructBlob({
    segments: [],
    importedStructures,
    geometryRecords,
    rasterizeSegment: () => new Map()
  });
  const bytes = new Uint8Array(await result.blob.arrayBuffer());
  const dataSet = dicomParser.parseDicom(bytes);
  const roiContour = dataSet.elements.x30060039.items[0].dataSet;
  const contour = roiContour.elements.x30060040.items[0].dataSet;
  assert.equal(result.structureCount, 1);
  assert.equal(result.contourCount, 1);
  assert.equal(contour.string('x30060042'), 'CLOSED_PLANAR');
  assert.equal(contour.string('x30060046'), '4');
  assert.deepEqual(
    contour.string('x30060050').split('\\').map(Number),
    [1, 1, 2, 4, 1, 2, 4, 4, 2, 1, 4, 2]
  );
  const imageRef = contour.elements.x30060016.items[0].dataSet;
  assert.equal(imageRef.string('x00081155'), geometryRecords[1].sopUID);
});

test('refuses to export an imported contour moved off its referenced CT plane', () => {
  assert.throws(() => createRTStructBlob({
    segments: [],
    importedStructures: [{
      name: 'Invalid',
      color: '#ff0000',
      contours: [{
        sliceIndex: 0,
        sopInstanceUID: geometryRecords[0].sopUID,
        geometricType: 'CLOSED_PLANAR',
        points: [[1, 1, 1], [4, 1, 1], [4, 4, 1]]
      }]
    }],
    geometryRecords,
    rasterizeSegment: () => new Map()
  }), /outside its referenced CT plane/);
});
