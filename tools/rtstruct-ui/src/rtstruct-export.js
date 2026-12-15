import dcmjs from 'dcmjs';
import { masksToPatientContours } from './rtstruct-contours.js';

const RTSTRUCT_SOP_CLASS = '1.2.840.10008.5.1.4.1.1.481.3';
const CT_IMAGE_STORAGE = '1.2.840.10008.5.1.4.1.1.2';
const STUDY_COMPONENT_MANAGEMENT = '1.2.840.10008.3.1.2.3.2';
const IMPLEMENTATION_UID = '2.25.80302813137786398554742050926734630921603366648225212145404';

function uid() {
  if (!globalThis.crypto?.randomUUID) throw new Error('Secure random UID generation is unavailable in this browser.');
  const hex = globalThis.crypto.randomUUID().replaceAll('-', '');
  return `2.25.${BigInt(`0x${hex}`).toString(10)}`;
}

function dateTimeParts(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return {
    date: `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`,
    time: `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  };
}

function colorComponents(hex) {
  const value = String(hex || '').replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(value)) return [255, 82, 82];
  return [0, 2, 4].map((index) => parseInt(value.slice(index, index + 2), 16));
}

/**
 * Create a classic single-frame RT Structure Set Part 10 Blob from the
 * workstation's binary masks. The source CT series identifiers are retained.
 */
export function createRTStructBlob({ segments, geometryRecords, rasterizeSegment }) {
  if (!Array.isArray(segments) || !segments.length ||
      !Array.isArray(geometryRecords) || geometryRecords.length < 2 ||
      typeof rasterizeSegment !== 'function') {
    throw new Error('A loaded CT series and at least one structure are required.');
  }
  const first = geometryRecords[0];
  const frameUID = first.frameUID;
  const seriesUID = first.seriesUID;
  const studyUID = first.studyUID;
  if (!frameUID || !seriesUID || !studyUID ||
      geometryRecords.some((record) =>
        record.frameUID !== frameUID || record.seriesUID !== seriesUID ||
        record.studyUID !== studyUID)) {
    throw new Error('CT source geometry must contain exactly one Study, Series and Frame of Reference.');
  }

  const sourceImages = geometryRecords.map((record) => ({
    ReferencedSOPClassUID: CT_IMAGE_STORAGE,
    ReferencedSOPInstanceUID: record.sopUID
  }));
  const structureSetROIs = [];
  const roiContours = [];
  const observations = [];
  let roiNumber = 1;
  let totalContours = 0;

  for (const segment of segments) {
    if (!segment || typeof segment.name !== 'string' || !segment.name.trim()) continue;
    const masks = rasterizeSegment(segment.id, geometryRecords);
    const contours = masksToPatientContours(masks, geometryRecords);
    if (!contours.length) continue;
    const roi = roiNumber++;
    structureSetROIs.push({
      ROINumber: roi,
      ReferencedFrameOfReferenceUID: frameUID,
      ROIName: segment.name.trim().slice(0, 64),
      ROIGenerationAlgorithm: 'MANUAL'
    });
    roiContours.push({
      ReferencedROINumber: roi,
      ROIDisplayColor: colorComponents(segment.color),
      ContourSequence: contours.map((contour) => ({
        ContourGeometricType: contour.geometricType,
        NumberOfContourPoints: contour.points.length,
        ContourData: contour.contourData,
        ContourImageSequence: [{
          ReferencedSOPClassUID: CT_IMAGE_STORAGE,
          ReferencedSOPInstanceUID: contour.sopInstanceUID
        }]
      }))
    });
    observations.push({
      ObservationNumber: roi,
      ReferencedROINumber: roi,
      RTROIInterpretedType: 'ORGAN',
      ROIInterpreter: ''
    });
    totalContours += contours.length;
  }

  if (!structureSetROIs.length) {
    throw new Error('No non-empty structures to export. Paint at least one structure first.');
  }

  const now = new Date();
  const { date, time } = dateTimeParts(now);
  const dataset = {
    SpecificCharacterSet: 'ISO_IR 192',
    PatientName: { Alphabetic: '' },
    PatientID: '',
    PatientBirthDate: '',
    PatientSex: '',
    AccessionNumber: '',
    StudyDate: '',
    StudyTime: '',
    ReferringPhysicianName: { Alphabetic: '' },
    StudyID: '',
    SOPClassUID: RTSTRUCT_SOP_CLASS,
    SOPInstanceUID: uid(),
    StudyInstanceUID: studyUID,
    SeriesInstanceUID: uid(),
    Modality: 'RTSTRUCT',
    SeriesNumber: '900',
    InstanceNumber: '1',
    Manufacturer: 'Medical Math',
    SeriesDescription: 'Medical Math RT Structure Set',
    StructureSetLabel: 'MEDMATH',
    StructureSetName: 'Medical Math Research Structures',
    StructureSetDate: date,
    StructureSetTime: time,
    ReferencedFrameOfReferenceSequence: [{
      FrameOfReferenceUID: frameUID,
      RTReferencedStudySequence: [{
        ReferencedSOPClassUID: STUDY_COMPONENT_MANAGEMENT,
        ReferencedSOPInstanceUID: studyUID,
        RTReferencedSeriesSequence: [{
          SeriesInstanceUID: seriesUID,
          ContourImageSequence: sourceImages
        }]
      }]
    }],
    StructureSetROISequence: structureSetROIs,
    ROIContourSequence: roiContours,
    RTROIObservationsSequence: observations
  };

  // Use the DICOM dictionary writer directly. dcmjs.data.datasetToBlob()
  // calls Node's Buffer.from(), which is not available in a browser bundle.
  // DicomDict.write() returns the encoded byte array needed by Blob.
  // dcmjs 1.x expects the transfer syntax inside the Part 10 metadata
  // envelope. datasetToDict reads dataset._meta.TransferSyntaxUID.
  dataset._meta = {
    FileMetaInformationVersion: new Uint8Array([0, 1]).buffer,
    MediaStorageSOPClassUID: RTSTRUCT_SOP_CLASS,
    MediaStorageSOPInstanceUID: dataset.SOPInstanceUID,
    TransferSyntaxUID: '1.2.840.10008.1.2.1',
    ImplementationClassUID: IMPLEMENTATION_UID,
    ImplementationVersionName: 'MEDMATH_1'
  };
  const dicomDict = dcmjs.data.datasetToDict(dataset);
  const dicomBytes = dicomDict.write();
  const blob = new Blob([dicomBytes], { type: 'application/dicom' });
  if (!(blob instanceof Blob) || blob.size < 132) {
    throw new Error('DICOM writer did not produce a valid Part 10 payload.');
  }
  return { blob, sopInstanceUID: dataset.SOPInstanceUID, structureCount: structureSetROIs.length, contourCount: totalContours };
}

export { RTSTRUCT_SOP_CLASS };
