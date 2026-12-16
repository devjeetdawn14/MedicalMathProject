/**
 * Strict post-export RTSTRUCT validation using the independent dicom-parser
 * reader. This validates the Part 10 dataset against the exact loaded CT series.
 */
import { parseRTStructDataSet } from './rtstruct-import.js';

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

export function validateRTStructDataSet(dataSet, geometryRecords, expected = {}) {
  const parsed = parseRTStructDataSet(dataSet, geometryRecords);
  const frameItems = items(dataSet, 'x30060010');
  const referencedSops = new Set();
  for (const frame of frameItems) {
    for (const study of items(frame, 'x30060012')) {
      for (const series of items(study, 'x30060014')) {
        for (const image of items(series, 'x30060016')) {
          referencedSops.add(required(image, 'x00081155', 'Referenced CT SOP Instance UID'));
        }
      }
    }
  }

  const expectedSops = new Set(geometryRecords.map((record) => record.sopUID));
  if (referencedSops.size !== expectedSops.size ||
      [...expectedSops].some((sop) => !referencedSops.has(sop))) {
    throw new Error('RTSTRUCT validation failed: referenced CT SOP instances do not exactly match the loaded CT series.');
  }

  const roiNumbers = items(dataSet, 'x30060020').map((roi) =>
    required(roi, 'x30060022', 'ROI Number')
  );
  const contourNumbers = items(dataSet, 'x30060039').map((roi) =>
    required(roi, 'x30060084', 'Referenced ROI Number')
  );
  const observationNumbers = items(dataSet, 'x30060080').map((observation) =>
    required(observation, 'x30060084', 'Observation Referenced ROI Number')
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
    structureCount: parsed.structures.length,
    contourCount,
    referencedCTInstances: referencedSops.size,
    frameOfReferenceUID: parsed.frameUID,
    seriesInstanceUID: parsed.seriesUID,
    structures: parsed.structures
  };
}
