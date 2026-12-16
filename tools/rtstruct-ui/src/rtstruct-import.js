/**
 * Strict RTSTRUCT reader for the workstation.
 *
 * Reads classic single-frame CT references only. It does not resample, infer
 * missing references, or silently accept contours from another Frame of
 * Reference. Returned contour coordinates remain DICOM patient LPS mm.
 */
const RTSTRUCT_SOP_CLASS = '1.2.840.10008.5.1.4.1.1.481.3';

function elementString(dataSet, tag) {
  const value = dataSet?.string?.(tag);
  return value == null ? '' : String(value).trim();
}

function sequenceItems(dataSet, tag) {
  const items = dataSet?.elements?.[tag]?.items;
  if (items == null) return [];
  if (!Array.isArray(items)) throw new Error(`Malformed DICOM sequence ${tag}.`);
  return items.map((item) => item?.dataSet).filter(Boolean);
}

function requiredString(dataSet, tag, label) {
  const value = elementString(dataSet, tag);
  if (!value) throw new Error(`RTSTRUCT is missing ${label} (${tag}).`);
  return value;
}

function parseDsValues(raw, expectedMultiple) {
  const values = String(raw ?? '').split('\\').map((part) => Number(part.trim()));
  if (values.length !== expectedMultiple || values.some((v) => !Number.isFinite(v))) {
    throw new Error('RTSTRUCT contains malformed Contour Data.');
  }
  return values;
}

function parseColor(raw) {
  const values = String(raw ?? '').split('\\').map((v) => Number(v.trim()));
  if (values.length !== 3 || values.some((v) => !Number.isInteger(v) || v < 0 || v > 255)) {
    return '#ff5252';
  }
  return '#' + values.map((v) => v.toString(16).padStart(2, '0')).join('');
}

/**
 * @param {object} dataSet dicom-parser DataSet from a Part 10 RTSTRUCT file.
 * @param {Array<object>} geometryRecords validated CT slice metadata.
 * @returns {{label:string,frameUID:string,seriesUID:string,structures:Array}}
 */
export function parseRTStructDataSet(dataSet, geometryRecords) {
  if (!dataSet || !Array.isArray(geometryRecords) || !geometryRecords.length) {
    throw new Error('Load a CT series before importing an RTSTRUCT.');
  }
  const sopClass = requiredString(dataSet, 'x00080016', 'SOP Class UID');
  if (sopClass !== RTSTRUCT_SOP_CLASS) {
    throw new Error('The selected DICOM file is not an RT Structure Set Storage object.');
  }
  const frameItems = sequenceItems(dataSet, 'x30060010');
  if (!frameItems.length) throw new Error('RTSTRUCT has no Referenced Frame of Reference Sequence.');
  const frameUIDs = new Set(frameItems.map((item) => requiredString(item, 'x00200052', 'Referenced Frame of Reference UID')));
  if (frameUIDs.size !== 1) throw new Error('RTSTRUCT references multiple Frames of Reference; this import mode supports exactly one.');
  const frameUID = [...frameUIDs][0];
  const ctFrameUIDs = new Set(geometryRecords.map((record) => record.frameUID));
  if (ctFrameUIDs.size !== 1 || !ctFrameUIDs.has(frameUID)) {
    throw new Error('RTSTRUCT Frame of Reference does not match the loaded CT series.');
  }

  const referencedSeries = [];
  for (const frameItem of frameItems) {
    for (const studyItem of sequenceItems(frameItem, 'x30060012')) {
      for (const seriesItem of sequenceItems(studyItem, 'x30060014')) {
        referencedSeries.push({
          studyUID: requiredString(studyItem, 'x00081155', 'Referenced Study Instance UID'),
          seriesUID: requiredString(seriesItem, 'x0020000e', 'Referenced Series Instance UID'),
          imageUIDs: sequenceItems(seriesItem, 'x30060016')
            .map((image) => requiredString(image, 'x00081155', 'Referenced SOP Instance UID'))
        });
      }
    }
  }
  if (referencedSeries.length !== 1) {
    throw new Error('RTSTRUCT must reference exactly one CT series in this workstation.');
  }
  const seriesUID = referencedSeries[0].seriesUID;
  const studyUID = referencedSeries[0].studyUID;
  if (new Set(geometryRecords.map((record) => record.studyUID)).size !== 1 ||
      geometryRecords[0].studyUID !== studyUID) {
    throw new Error('RTSTRUCT references a different CT Study Instance UID.');
  }
  if (new Set(geometryRecords.map((record) => record.seriesUID)).size !== 1 ||
      geometryRecords[0].seriesUID !== seriesUID) {
    throw new Error('RTSTRUCT references a different CT Series Instance UID.');
  }

  const ctSops = new Set(geometryRecords.map((record) => record.sopUID));
  const referencedSops = new Set(referencedSeries[0].imageUIDs);
  if (!referencedSops.size || [...referencedSops].some((uid) => !ctSops.has(uid))) {
    throw new Error('RTSTRUCT references CT SOP instances that are not present in the loaded series.');
  }

  const roiByNumber = new Map();
  for (const roi of sequenceItems(dataSet, 'x30060020')) {
    const number = Number(requiredString(roi, 'x30060022', 'ROI Number'));
    const name = requiredString(roi, 'x30060026', 'ROI Name');
    const roiFrame = requiredString(roi, 'x30060024', 'ROI Referenced Frame of Reference UID');
    if (!Number.isInteger(number) || number < 1 || roiFrame !== frameUID || roiByNumber.has(number)) {
      throw new Error('RTSTRUCT contains an invalid or duplicate ROI definition.');
    }
    roiByNumber.set(number, { number, name, contours: [], color: '#ff5252' });
  }

  for (const roiContour of sequenceItems(dataSet, 'x30060039')) {
    const roiNumber = Number(requiredString(roiContour, 'x30060084', 'Referenced ROI Number'));
    const roi = roiByNumber.get(roiNumber);
    if (!roi) throw new Error('RTSTRUCT contour references an undefined ROI Number.');
    roi.color = parseColor(elementString(roiContour, 'x3006002a'));
    for (const contour of sequenceItems(roiContour, 'x30060040')) {
      const geometricType = requiredString(contour, 'x30060042', 'Contour Geometric Type');
      if (!['CLOSED_PLANAR', 'CLOSEDPLANAR_XOR'].includes(geometricType)) {
        throw new Error(`Unsupported contour type ${geometricType}; only planar closed contours are supported.`);
      }
      const pointCount = Number(requiredString(contour, 'x30060046', 'Number of Contour Points'));
      const rawContour = elementString(contour, 'x30060050');
      const values = parseDsValues(rawContour, pointCount * 3);
      if (!Number.isInteger(pointCount) || pointCount < 3) throw new Error('RTSTRUCT contour has fewer than three points.');
      const points = [];
      for (let i = 0; i < values.length; i += 3) points.push(values.slice(i, i + 3));
      const imageRefs = sequenceItems(contour, 'x30060016').map((image) =>
        requiredString(image, 'x00081155', 'Contour Image SOP Instance UID'));
      if (imageRefs.length !== 1 || !ctSops.has(imageRefs[0])) {
        throw new Error('Each imported contour must reference exactly one CT image in the loaded series.');
      }
      const sliceIndex = geometryRecords.findIndex((record) => record.sopUID === imageRefs[0]);
      if (sliceIndex < 0) throw new Error('Contour source CT image could not be matched.');
      const sourceGeometry = geometryRecords[sliceIndex];
      const orientation = sourceGeometry.orientation;
      const normal = [
        orientation[1] * orientation[5] - orientation[2] * orientation[4],
        orientation[2] * orientation[3] - orientation[0] * orientation[5],
        orientation[0] * orientation[4] - orientation[1] * orientation[3]
      ];
      const planeOffset = sourceGeometry.position.reduce((sum, value, index) => sum + value * normal[index], 0);
      for (const point of points) {
        const pointOffset = point.reduce((sum, value, index) => sum + value * normal[index], 0);
        if (Math.abs(pointOffset - planeOffset) > 0.5) {
          throw new Error('RTSTRUCT contour points do not lie on their referenced CT image plane.');
        }
      }
      roi.contours.push({ sliceIndex, sopInstanceUID: imageRefs[0], geometricType, points });
    }
  }

  if (!roiByNumber.size) throw new Error('RTSTRUCT contains no Structure Set ROI definitions.');
  return {
    label: elementString(dataSet, 'x30060002') || 'Imported RTSTRUCT',
    frameUID,
    seriesUID,
    structures: [...roiByNumber.values()]
  };
}

export { RTSTRUCT_SOP_CLASS };
