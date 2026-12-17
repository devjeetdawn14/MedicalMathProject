/**
 * Strict post-export RTSTRUCT validation using the independent dicom-parser
 * reader. This validates the Part 10 dataset against the exact loaded CT series.
 */
import { parseRTStructDataSet } from './rtstruct-import.js';

const RTSTRUCT_SOP_CLASS = '1.2.840.10008.5.1.4.1.1.481.3';
const CT_IMAGE_STORAGE = '1.2.840.10008.5.1.4.1.1.2';

function items(dataSet, tag) {
  const value = dataSet?.elements?.[tag]?.items;
  if (!Array.isArray(value)) return [];
  return value.map((entry) => entry?.dataSet).filter(Boolean);
}

function required(dataSet, tag, label) {
  const value = dataSet?.string?.(tag);
  if (value == null || !String(value).trim()) {
    throw new Error(`RTSTRUCT validation failed: missing ${label}.`);
  }
  return String(value).trim();
}

function expectEqual(actual, expected, label) {
  if (actual !== expected) {
    throw new Error(`RTSTRUCT validation failed: ${label} does not match.`);
  }
}

export function validateRTStructDataSet(dataSet, geometryRecords, expected = {}) {
  if (!dataSet || !Array.isArray(geometryRecords) || !geometryRecords.length) {
    throw new Error('RTSTRUCT validation failed: source CT geometry is unavailable.');
  }

  // Validate the Part 10 file-meta envelope against the encoded dataset.
  const sopClass = required(dataSet, 'x00080016', 'SOP Class UID');
  const sopInstance = required(dataSet, 'x00080018', 'SOP Instance UID');
  expectEqual(sopClass, RTSTRUCT_SOP_CLASS, 'dataset SOP Class UID');
  expectEqual(required(dataSet, 'x00080060', 'Modality'), 'RTSTRUCT', 'Modality');
  expectEqual(required(dataSet, 'x00020002', 'Media Storage SOP Class UID'), sopClass, 'file-meta SOP Class UID');
  expectEqual(required(dataSet, 'x00020003', 'Media Storage SOP Instance UID'), sopInstance, 'file-meta SOP Instance UID');
  required(dataSet, 'x00020010', 'Transfer Syntax UID');
  const sourceStudyUIDs = new Set(geometryRecords.map((record) => record.studyUID));
  if (sourceStudyUIDs.size !== 1) {
    throw new Error('RTSTRUCT validation failed: source CT geometry contains multiple Study Instance UIDs.');
  }
  expectEqual(required(dataSet, 'x0020000d', 'Study Instance UID'), [...sourceStudyUIDs][0], 'Study Instance UID');

  const parsed = parseRTStructDataSet(dataSet, geometryRecords);
  const frameItems = items(dataSet, 'x30060010');
  const referencedSopList = [];
  for (const frame of frameItems) {
    for (const study of items(frame, 'x30060012')) {
      for (const series of items(study, 'x30060014')) {
        for (const image of items(series, 'x30060016')) {
          expectEqual(required(image, 'x00081150', 'Referenced CT SOP Class UID'), CT_IMAGE_STORAGE, 'referenced CT SOP Class UID');
          referencedSopList.push(required(image, 'x00081155', 'Referenced CT SOP Instance UID'));
        }
      }
    }
  }

  const expectedSops = new Set(geometryRecords.map((record) => record.sopUID));
  const referencedSops = new Set(referencedSopList);
  if (referencedSopList.length !== referencedSops.size) {
    throw new Error('RTSTRUCT validation failed: duplicate referenced CT SOP instances were found.');
  }
  if (referencedSops.size !== expectedSops.size ||
      [...expectedSops].some((sop) => !referencedSops.has(sop))) {
    throw new Error('RTSTRUCT validation failed: referenced CT SOP instances do not exactly match the loaded CT series.');
  }

  // Each contour's own image reference must explicitly identify CT Image Storage.
  for (const roiContour of items(dataSet, 'x30060039')) {
    for (const contour of items(roiContour, 'x30060040')) {
      const imageRefs = items(contour, 'x30060016');
      if (imageRefs.length !== 1) {
        throw new Error('RTSTRUCT validation failed: every contour must reference exactly one source CT image.');
      }
      expectEqual(required(imageRefs[0], 'x00081150', 'Contour Referenced SOP Class UID'), CT_IMAGE_STORAGE, 'contour referenced SOP Class UID');
      const contourSop = required(imageRefs[0], 'x00081155', 'Contour Referenced SOP Instance UID');
      if (!expectedSops.has(contourSop)) {
        throw new Error('RTSTRUCT validation failed: a contour references a CT SOP instance outside the loaded series.');
      }
    }
  }

  const positiveInteger = (value, label) => {
    const number = Number(required(value.item, value.tag, label));
    if (!Number.isSafeInteger(number) || number < 1) {
      throw new Error(`RTSTRUCT validation failed: ${label} is not a positive integer.`);
    }
    return number;
  };
  const roiNumbers = items(dataSet, 'x30060020').map((item) =>
    positiveInteger({ item, tag: 'x30060022' }, 'ROI Number')
  );
  const contourNumbers = items(dataSet, 'x30060039').map((item) =>
    positiveInteger({ item, tag: 'x30060084' }, 'Referenced ROI Number')
  );
  const observationNumbers = items(dataSet, 'x30060080').map((item) =>
    positiveInteger({ item, tag: 'x30060084' }, 'Observation Referenced ROI Number')
  );

  const unique = (values) => new Set(values);
  if (unique(roiNumbers).size !== roiNumbers.length ||
      unique(contourNumbers).size !== contourNumbers.length ||
      unique(observationNumbers).size !== observationNumbers.length) {
    throw new Error('RTSTRUCT validation failed: duplicate ROI or observation references were found.');
  }
  const roiSet = unique(roiNumbers);
  if (roiSet.size !== parsed.structures.length ||
      contourNumbers.length !== roiNumbers.length ||
      observationNumbers.length !== roiNumbers.length ||
      [...roiSet].some((number) => !contourNumbers.includes(number) || !observationNumbers.includes(number)) ||
      contourNumbers.some((number) => !roiSet.has(number)) ||
      observationNumbers.some((number) => !roiSet.has(number))) {
    throw new Error('RTSTRUCT validation failed: ROI definitions, contours and observations are not one-to-one.');
  }

  const contourCount = parsed.structures.reduce((sum, structure) => sum + structure.contours.length, 0);
  if (expected.structureCount != null && parsed.structures.length !== expected.structureCount) {
    throw new Error('RTSTRUCT validation failed: exported structure count changed during serialization.');
  }
  if (expected.contourCount != null && contourCount !== expected.contourCount) {
    throw new Error('RTSTRUCT validation failed: exported contour count changed during serialization.');
  }

  return {
    valid: true,
    sopInstanceUID: sopInstance,
    transferSyntaxUID: required(dataSet, 'x00020010', 'Transfer Syntax UID'),
    structureCount: parsed.structures.length,
    contourCount,
    referencedCTInstances: referencedSops.size,
    frameOfReferenceUID: parsed.frameUID,
    studyInstanceUID: [...sourceStudyUIDs][0],
    seriesInstanceUID: parsed.seriesUID,
    structures: parsed.structures
  };
}
