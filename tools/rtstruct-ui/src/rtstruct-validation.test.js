import test from 'node:test';
import assert from 'node:assert/strict';
import dicomParser from 'dicom-parser';
import { createRTStructBlob } from './rtstruct-export.js';
import { validateRTStructDataSet } from './rtstruct-validation.js';

const geometryRecords = [
  { frameUID: '1.2.3.10', studyUID: '1.2.3.20', seriesUID: '1.2.3.30', sopUID: '1.2.3.40',
    position: [0, 0, 0], orientation: [1, 0, 0, 0, 1, 0], pixelSpacing: [1, 1], rows: 8, columns: 8 },
  { frameUID: '1.2.3.10', studyUID: '1.2.3.20', seriesUID: '1.2.3.30', sopUID: '1.2.3.41',
    position: [0, 0, 2], orientation: [1, 0, 0, 0, 1, 0], pixelSpacing: [1, 1], rows: 8, columns: 8 }
];

async function exportedDataSet() {
  const mask = new Uint8Array(64);
  mask[2 * 8 + 2] = 1;
  const result = createRTStructBlob({
    segments: [{ id: 'target', name: 'Target', color: '#00ff00' }],
    geometryRecords,
    rasterizeSegment: () => new Map([[0, mask]])
  });
  return dicomParser.parseDicom(new Uint8Array(await result.blob.arrayBuffer()));
}

test('validates Part 10 RTSTRUCT envelope and complete source CT series', async () => {
  const dataSet = await exportedDataSet();
  const result = validateRTStructDataSet(dataSet, geometryRecords, {
    structureCount: 1,
    contourCount: 1
  });
  assert.equal(result.valid, true);
  assert.equal(result.structureCount, 1);
  assert.equal(result.contourCount, 1);
  assert.equal(result.referencedCTInstances, 2);
  assert.equal(result.frameOfReferenceUID, geometryRecords[0].frameUID);
  assert.equal(result.studyInstanceUID, geometryRecords[0].studyUID);
  assert.equal(result.transferSyntaxUID, '1.2.840.10008.1.2.1');
  assert.ok(result.sopInstanceUID);
});

test('rejects a mismatched Part 10 Media Storage SOP Instance UID', async () => {
  const dataSet = await exportedDataSet();
  const originalString = dataSet.string.bind(dataSet);
  dataSet.string = (tag) => tag === 'x00020003' ? '1.2.3.999' : originalString(tag);
  assert.throws(() => validateRTStructDataSet(dataSet, geometryRecords), /file-meta SOP Instance UID/);
});

test('rejects a wrong referenced CT SOP Class UID', async () => {
  const dataSet = await exportedDataSet();
  const image = dataSet.elements.x30060010.items[0].dataSet
    .elements.x30060012.items[0].dataSet.elements.x30060014.items[0].dataSet
    .elements.x30060016.items[0].dataSet;
  const originalString = image.string.bind(image);
  image.string = (tag) => tag === 'x00081150' ? '1.2.3.999' : originalString(tag);
  assert.throws(() => validateRTStructDataSet(dataSet, geometryRecords), /referenced CT SOP Class UID/);
});

test('rejects an RTSTRUCT that references only part of the loaded CT series', async () => {
  const dataSet = await exportedDataSet();
  const series = dataSet.elements.x30060010.items[0].dataSet
    .elements.x30060012.items[0].dataSet.elements.x30060014.items[0].dataSet;
  series.elements.x30060016.items.pop();
  assert.throws(() => validateRTStructDataSet(dataSet, geometryRecords), /do not exactly match/);
});

test('rejects missing ROI observations and mismatched expected counts', async () => {
  const dataSet = await exportedDataSet();
  dataSet.elements.x30060080.items = [];
  assert.throws(() => validateRTStructDataSet(dataSet, geometryRecords), /not one-to-one/);

  const good = await exportedDataSet();
  assert.throws(
    () => validateRTStructDataSet(good, geometryRecords, { structureCount: 2 }),
    /structure count changed/
  );
});
