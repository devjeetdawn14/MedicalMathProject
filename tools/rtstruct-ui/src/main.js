import './style.css';
import { createSegmentationModel } from './segmentation.js';
import { calculateSegmentMetrics } from './volume-operations.js';
import { parseRTStructDataSet } from './rtstruct-import.js';
import { validateRTStructDataSet } from './rtstruct-validation.js';
import { createRTStructBlob } from './rtstruct-export.js';
import { moveContourVertex, deleteContour, validateEditableContour } from './rtstruct-contour-edit.js';
import { masksToPatientContours } from './rtstruct-contours.js';
import { createVoxelSurfaceRenderer } from './voxel-surface.js';
import {
  initializeOrthogonalMPR,
  scrollMPRViewport,
  getMPRViewportPosition,
  getMPRWorldPoint,
  jumpMPRToWorld
} from './mpr.js';
import dicomParser from 'dicom-parser';
import {
  init as coreInit,
  RenderingEngine,
  Enums,
  imageLoader,
  metaData
} from '@cornerstonejs/core';

import {
  init as dicomImageLoaderInit,
  wadouri
} from '@cornerstonejs/dicom-image-loader';

import {
  init as toolsInit,
  addTool,
  WindowLevelTool,
  PanTool,
  ZoomTool,
  StackScrollTool,
  ToolGroupManager
} from '@cornerstonejs/tools';

const $ = (id) => document.getElementById(id);

let renderingEngine;
let viewport;
let toolGroup;
let imageIds = [];
let currentIndex = 0;
let segmentation = createSegmentationModel();
let drawingMode = 'paint';
let crosshairNavigationEnabled = false;
let activeStroke = null;
let loadedGeometry = [];
let importedRTStruct = null;
let importedEditStructureId = null;
let activeImportedVertex = null;
let selectedImportedContour = null;
let overlayCanvas;
let overlayContext;
let voxelSurfaceRenderer;

const renderingEngineId = 'RTSTRUCT_ENGINE';
const viewportId = 'RTSTRUCT_AXIAL';
const toolGroupId = 'RTSTRUCT_TOOLS';

function setStatus(message) {
  $('status').textContent = message;
}

function updateExportButtonState() {
  const button = $('generateRTStructButton');
  if (!button) return;
  const hasPaintedStructure = segmentation.segments.some((segment) =>
    segment.strokes.some((stroke) => stroke.mode === 'paint')
  );
  const hasImportedContours = Boolean(importedRTStruct?.structures?.some((structure) =>
    Array.isArray(structure.contours) && structure.contours.length
  ));
  button.disabled = !loadedGeometry.length || (!hasPaintedStructure && !hasImportedContours);
  button.title = !loadedGeometry.length
    ? 'Load a CT DICOM series first.'
    : !hasPaintedStructure && !hasImportedContours
      ? 'Paint a structure or import a non-empty RTSTRUCT first.'
      : 'Export painted structures and imported RTSTRUCT contours, including local edits.';
}

async function initialize() {
  setStatus('Initializing Cornerstone...');

  await coreInit();
  await dicomImageLoaderInit({
    maxWebWorkers: 4,
    useLegacyMetadataProvider: true
  });
  await toolsInit();

  renderingEngine = new RenderingEngine(renderingEngineId);

  renderingEngine.enableElement({
    viewportId,
    type: Enums.ViewportType.STACK,
    element: $('axialViewport'),
    defaultOptions: {
      background: [0, 0, 0]
    }
  });

  viewport = renderingEngine.getViewport(viewportId);
  overlayCanvas = $('segmentationOverlay');
  overlayContext = overlayCanvas.getContext('2d');
  voxelSurfaceRenderer = createVoxelSurfaceRenderer($('segmentation3DCanvas'));
  new ResizeObserver(() => voxelSurfaceRenderer?.resize()).observe($('segmentation3DCanvas'));
  resizeSegmentationOverlay();
  setDrawingMode('paint');
  new ResizeObserver(resizeSegmentationOverlay).observe($('axialViewport'));

  [
    WindowLevelTool,
    PanTool,
    ZoomTool,
    StackScrollTool
  ].forEach(addTool);

  toolGroup = ToolGroupManager.createToolGroup(toolGroupId);

  toolGroup.addViewport(viewportId, renderingEngineId);

  [
    WindowLevelTool,
    PanTool,
    ZoomTool,
    StackScrollTool
  ].forEach((tool) => toolGroup.addTool(tool.toolName));

  toolGroup.setToolActive(WindowLevelTool.toolName, {
    bindings: [{ mouseButton: 1 }]
  });

  toolGroup.setToolActive(PanTool.toolName, {
    bindings: [{ mouseButton: 2 }]
  });

  toolGroup.setToolActive(ZoomTool.toolName, {
    bindings: [{ mouseButton: 3 }]
  });

  toolGroup.setToolActive(StackScrollTool.toolName, {
    bindings: [{ mouseButton: 1, modifierKey: 1 }]
  });

  $('studyStatus').textContent = 'Viewer initialized';
  setStatus('Ready. Select a CT DICOM folder.');
}

function updateSliceLabel() {
  $('slicePosition').textContent =
    `Slice: ${currentIndex + 1} / ${imageIds.length}`;
}
// Keep the slice counter synchronized with Cornerstone scrolling and mouse-wheel events.
$('axialViewport')?.addEventListener(Enums.Events.STACK_NEW_IMAGE, () => {
  if (!viewport || !imageIds.length) return;

  const index = viewport.getCurrentImageIdIndex();
  if (!Number.isInteger(index) || index < 0 || index >= imageIds.length) return;

  if (currentIndex !== index) {
    currentIndex = index;
    updateSliceLabel();
    renderSegmentation();
  }
});

async function loadDicomFolder(files) {
  const selectedFiles = Array.from(files);

  if (!selectedFiles.length) {
    return;
  }

  const hasExistingWork = segmentation.segments.length > 0 || Boolean(importedRTStruct);
  if (hasExistingWork && !window.confirm(
    'Loading a different CT series will clear the current editable and imported structures because they belong to the existing CT geometry. Save your session first if you need to keep them. Continue?'
  )) {
    setStatus('CT loading cancelled. Your current study and structures are unchanged.');
    return;
  }

  setStatus(`Registering ${selectedFiles.length} files...`);

  try {
    // Inspect DICOM headers and retain only CT Image Storage instances.
    const ctFiles = [];

    for (const file of selectedFiles) {
      try {
        const buffer = await file.arrayBuffer();

        const dataSet = dicomParser.parseDicom(
          new Uint8Array(buffer),
          { untilTag: 'x7fe00010' }
        );

        const modality = dataSet.string('x00080060');
        const sopClassUID = dataSet.string('x00080016');

        if (
          modality === 'CT' &&
          sopClassUID === '1.2.840.10008.5.1.4.1.1.2'
        ) {
          ctFiles.push(file);
        }
      } catch {
        // Ignore files that are not readable DICOM CT instances.
      }
    }

    if (ctFiles.length < 2) {
      throw new Error(
        `Only ${ctFiles.length} valid CT images found. At least two are required.`
      );
    }

    setStatus(`Registering ${ctFiles.length} CT images...`);

    const ids = ctFiles.map((file) => wadouri.fileManager.add(file));

    // Decode images so Cornerstone's DICOM metadata provider is populated.
    await Promise.all(
      ids.map((id) => imageLoader.loadAndCacheImage(id))
    );

    // Read original DICOM metadata and validate the image geometry.
    const metadataRecords = ids.map((imageId) => {
      const imagePlane = metaData.get('imagePlaneModule', imageId);
      const series = metaData.get('generalSeriesModule', imageId);
      const generalImage = metaData.get('generalImageModule', imageId);
      const sopCommon = metaData.get('sopCommonModule', imageId);

      if (!imagePlane || !series) {
        throw new Error('Required DICOM metadata is unavailable.');
      }

      if (series.modality !== 'CT') {
        throw new Error('Only CT image series are supported.');
      }

      const position = imagePlane.imagePositionPatient;
      const orientation = imagePlane.imageOrientationPatient;
      const pixelSpacing = imagePlane.pixelSpacing;

      const sopUID =
        generalImage?.sopInstanceUID ||
        sopCommon?.sopInstanceUID;

      const rows = Number(imagePlane.rows);
      const columns = Number(imagePlane.columns);

      if (
        !position ||
        !orientation ||
        !pixelSpacing ||
        !imagePlane.frameOfReferenceUID ||
        !series.seriesInstanceUID ||
        !series.studyInstanceUID ||
        !sopUID
      ) {
        throw new Error(
          'A CT image is missing required DICOM identifiers or geometry.'
        );
      }

      const p = Array.from(position, Number);
      const o = Array.from(orientation, Number);
      const spacing = Array.from(pixelSpacing, Number);

      if (
        p.length !== 3 ||
        o.length !== 6 ||
        spacing.length !== 2 ||
        [...p, ...o, ...spacing].some((v) => !Number.isFinite(v)) ||
        spacing.some((v) => v <= 0) ||
        !Number.isInteger(rows) ||
        !Number.isInteger(columns) ||
        rows <= 0 ||
        columns <= 0
      ) {
        throw new Error('Invalid DICOM image geometry or dimensions.');
      }

      const row = o.slice(0, 3);
      const column = o.slice(3, 6);

      const rowLength = Math.hypot(...row);
      const columnLength = Math.hypot(...column);
      const dot = row.reduce(
        (sum, value, index) => sum + value * column[index],
        0
      );

      if (
        Math.abs(rowLength - 1) > 1e-4 ||
        Math.abs(columnLength - 1) > 1e-4 ||
        Math.abs(dot) > 1e-4
      ) {
        throw new Error(
          'Invalid DICOM orientation: direction cosines are not orthonormal.'
        );
      }

      const normal = [
        row[1] * column[2] - row[2] * column[1],
        row[2] * column[0] - row[0] * column[2],
        row[0] * column[1] - row[1] * column[0]
      ];

      const projection =
        p[0] * normal[0] +
        p[1] * normal[1] +
        p[2] * normal[2];

      return {
        imageId,
        position: p,
        orientation: o,
        pixelSpacing: spacing,
        frameUID: imagePlane.frameOfReferenceUID,
        seriesUID: series.seriesInstanceUID,
        studyUID: series.studyInstanceUID,
        sopUID,
        rows,
        columns,
        projection
      };
    });

    if (metadataRecords.length < 2) {
      throw new Error('At least two CT slices are required.');
    }

    const uniqueValues = (key) =>
      new Set(metadataRecords.map((record) => record[key]));

    if (
      uniqueValues('seriesUID').size !== 1 ||
      uniqueValues('studyUID').size !== 1 ||
      uniqueValues('frameUID').size !== 1
    ) {
      throw new Error(
        'Select CT images from exactly one Study, Series and Frame of Reference.'
      );
    }

    const first = metadataRecords[0];

    for (const record of metadataRecords) {
      if (
        record.rows !== first.rows ||
        record.columns !== first.columns
      ) {
        throw new Error('CT slices have inconsistent image dimensions.');
      }

      if (
        record.orientation.some(
          (value, index) =>
            Math.abs(value - first.orientation[index]) > 1e-4
        )
      ) {
        throw new Error('CT slices have inconsistent orientations.');
      }

      if (
        record.pixelSpacing.some(
          (value, index) =>
            Math.abs(value - first.pixelSpacing[index]) > 1e-4
        )
      ) {
        throw new Error('CT slices have inconsistent pixel spacing.');
      }
    }

    if (
      uniqueValues('sopUID').size !== metadataRecords.length
    ) {
      throw new Error('Duplicate SOP Instance UID detected.');
    }

    metadataRecords.sort(
      (a, b) => a.projection - b.projection
    );

    const sliceDistances = metadataRecords
      .slice(1)
      .map(
        (record, index) =>
          record.projection - metadataRecords[index].projection
      );

    if (sliceDistances.some((distance) => distance <= 1e-3)) {
      throw new Error(
        'Duplicate or invalid CT slice positions detected.'
      );
    }

    const sortedDistances = [...sliceDistances].sort(
      (a, b) => a - b
    );

    const medianSpacing =
      sortedDistances[Math.floor(sortedDistances.length / 2)];

    const spacingTolerance = Math.max(
      0.1,
      medianSpacing * 0.01
    );

    if (
      sliceDistances.some(
        (distance) =>
          Math.abs(distance - medianSpacing) > spacingTolerance
      )
    ) {
      throw new Error(
        'Nonuniform CT slice spacing detected. This dataset is not supported yet; no resampling was performed.'
      );
    }

    // A validated new source series invalidates all geometry-bound contours.
    // Reset only after the new CT headers pass validation, preserving the
    // current work if loading or validation fails.
    segmentation = createSegmentationModel();
    importedRTStruct = null;
    voxelSurfaceRenderer?.clear();
    if ($('surface3DStatus')) $('surface3DStatus').textContent = 'New CT study loaded. Select a structure to build its preview.';
    refreshSegmentList();
    refreshImportedStructureList();

    loadedGeometry = metadataRecords;
    refreshSegmentList();
    imageIds = metadataRecords.map((r) => r.imageId);
    currentIndex = Math.floor(imageIds.length / 2);
    setDrawingMode(drawingMode);

    await viewport.setStack(imageIds, currentIndex);

    // Build orthogonal reformats from the same CT series. The axial StackViewport
    // remains the editable reference so existing brush geometry is unchanged.
    try {
      const mpr = await initializeOrthogonalMPR(renderingEngine, imageIds);
      refreshMPRPosition('RTSTRUCT_CORONAL', 'coronalPosition');
      refreshMPRPosition('RTSTRUCT_SAGITTAL', 'sagittalPosition');
      setStatus(`CT loaded. Coronal and sagittal MPR ready (${mpr.sliceCounts.join(' / ')} slices).`);
    } catch (mprError) {
      console.error('MPR initialization failed:', mprError);
      setStatus(`CT loaded; MPR could not initialize: ${mprError.message}`);
    }

    viewport.setProperties({
      voiRange: {
        lower: -160,
        upper: 240
      }
    });

    viewport.render();
    renderSegmentation();

    $('studyStatus').textContent = 'CT series loaded';
    $('imageCount').textContent = `${imageIds.length} images`;
    $('seriesInfo').textContent = metadataRecords[0].seriesUID;
    $('geometryInfo').textContent =
      'One series and one Frame of Reference detected.';

    updateSliceLabel();
    $('saveSessionButton').disabled = false;
    updateExportButtonState();
    setStatus('CT images loaded. Add a structure, paint a region, then generate RTSTRUCT.');

  } catch (error) {
    console.error('CT loading error:', error);
    setStatus(`CT loading failed: ${error.message}`);
  }
}

$('loadButton').addEventListener('click', () => {
  $('folderInput').click();
});

$('folderInput').addEventListener('change', (event) => {
  loadDicomFolder(event.target.files);
});

$('previousSlice').addEventListener('click', () => {
  if (!imageIds.length) return;

  currentIndex = Math.max(0, currentIndex - 1);
  viewport.setImageIdIndex(currentIndex);
  updateSliceLabel();
  renderSegmentation();
});

$('nextSlice').addEventListener('click', () => {
  if (!imageIds.length) return;

  currentIndex = Math.min(imageIds.length - 1, currentIndex + 1);
  viewport.setImageIdIndex(currentIndex);
  updateSliceLabel();
  renderSegmentation();
});

$('applyWindow').addEventListener('click', () => {
  if (!viewport) return;

  const width = Number($('windowWidth').value);
  const center = Number($('windowCenter').value);

  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(center)) {
    setStatus('Enter a valid positive window width and numeric center.');
    return;
  }

  const voiRange = { lower: center - width / 2, upper: center + width / 2 };
  viewport.setProperties({ voiRange });
  viewport.render();

  // Keep the orthogonal views on the same display window as the axial view.
  for (const id of ['RTSTRUCT_CORONAL', 'RTSTRUCT_SAGITTAL']) {
    const mprViewport = renderingEngine?.getViewport(id);
    if (!mprViewport) continue;
    mprViewport.setProperties({ voiRange });
    mprViewport.render();
  }
  setStatus(`Window/level applied to all views (W ${width}, L ${center}).`);
});

initialize().catch((error) => {
  console.error(error);
  setStatus(`Initialization failed: ${error.message}`);
});
function refreshMPRPosition(viewportId, outputId) {
  const info = getMPRViewportPosition(renderingEngine, viewportId);
  if (!info) return;
  const output = $(outputId);
  if (output) output.textContent = `${Math.max(1, info.position + 1)} / ${info.total}`;
}

function moveMPR(viewportId, outputId, delta) {
  if (!imageIds.length) return;
  if (scrollMPRViewport(renderingEngine, viewportId, delta)) {
    refreshMPRPosition(viewportId, outputId);
  }
}

/*
 * Clicking either reformatted plane selects the corresponding patient-space
 * location in the other MPR plane and the nearest original axial CT slice.
 * Navigation uses the same LPS coordinates; it never changes CT geometry.
 */
function navigateToWorldPoint(worldPoint) {
  if (!loadedGeometry.length || !renderingEngine || !worldPoint || worldPoint.length !== 3 || worldPoint.some((value) => !Number.isFinite(value))) return;

  const reference = loadedGeometry[0];
  const [r0, r1, r2, c0, c1, c2] = reference.orientation;
  const normal = [
    r1 * c2 - r2 * c1,
    r2 * c0 - r0 * c2,
    r0 * c1 - r1 * c0
  ];
  const targetProjection = worldPoint.reduce((sum, value, index) => sum + value * normal[index], 0);
  let nearestIndex = 0;
  let nearestDistance = Infinity;
  loadedGeometry.forEach((record, index) => {
    const distance = Math.abs(record.projection - targetProjection);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = index;
    }
  });

  if (viewport && nearestIndex !== currentIndex) {
    currentIndex = nearestIndex;
    viewport.setImageIdIndex(currentIndex);
    updateSliceLabel();
    renderSegmentation();
  }

  jumpMPRToWorld(renderingEngine, 'RTSTRUCT_CORONAL', worldPoint);
  jumpMPRToWorld(renderingEngine, 'RTSTRUCT_SAGITTAL', worldPoint);
  refreshMPRPosition('RTSTRUCT_CORONAL', 'coronalPosition');
  refreshMPRPosition('RTSTRUCT_SAGITTAL', 'sagittalPosition');
  setStatus('Cross-plane navigation moved to the selected patient-space location.');
}

function navigateFromMPR(viewportId, event) {
  if (!loadedGeometry.length || !renderingEngine) return;
  const element = event.currentTarget;
  const rect = element.getBoundingClientRect();
  const worldPoint = getMPRWorldPoint(renderingEngine, viewportId, [
    event.clientX - rect.left,
    event.clientY - rect.top
  ]);
  navigateToWorldPoint(worldPoint);
}

function navigateFromAxial(event) {
  if (!crosshairNavigationEnabled || !loadedGeometry.length || !viewport) return;
  const canvas = $('axialViewport').querySelector('canvas:not(#segmentationOverlay)');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const worldPoint = Array.from(viewport.canvasToWorld([
    event.clientX - rect.left,
    event.clientY - rect.top
  ]), Number);
  navigateToWorldPoint(worldPoint);
}

function activatePointerTool() {
  crosshairNavigationEnabled = true;
  if (overlayCanvas) overlayCanvas.classList.remove('drawing-enabled');
  if (toolGroup) {
    [WindowLevelTool, PanTool, ZoomTool, StackScrollTool].forEach((tool) => {
      try { toolGroup.setToolPassive(tool.toolName); } catch { /* no-op */ }
    });
  }
  ['windowTool', 'panTool', 'zoomTool', 'scrollTool', 'paintTool', 'eraseTool'].forEach((id) => $(id)?.classList.remove('tool-selected'));
  ['quickWindowTool', 'quickPanTool', 'quickZoomTool', 'quickScrollTool', 'quickPaintTool', 'quickEraseTool'].forEach((id) => $(id)?.classList.remove('is-active'));
  $('pointerTool')?.classList.add('tool-selected');
  $('quickPointerTool')?.classList.add('is-active');
  $('quickPointerTool')?.setAttribute('aria-pressed', 'true');
  setStatus('Pointer / crosshair active. Click any image plane to navigate the other views.');
}

$('axialViewport')?.addEventListener('click', navigateFromAxial);
$('pointerTool')?.addEventListener('click', activatePointerTool);
$('quickPointerTool')?.addEventListener('click', activatePointerTool);
$('coronalPrev')?.addEventListener('click', () => moveMPR('RTSTRUCT_CORONAL', 'coronalPosition', -1));
$('coronalNext')?.addEventListener('click', () => moveMPR('RTSTRUCT_CORONAL', 'coronalPosition', 1));
$('sagittalPrev')?.addEventListener('click', () => moveMPR('RTSTRUCT_SAGITTAL', 'sagittalPosition', -1));
$('sagittalNext')?.addEventListener('click', () => moveMPR('RTSTRUCT_SAGITTAL', 'sagittalPosition', 1));
$('coronalViewport')?.addEventListener('click', (event) => navigateFromMPR('RTSTRUCT_CORONAL', event));
$('sagittalViewport')?.addEventListener('click', (event) => navigateFromMPR('RTSTRUCT_SAGITTAL', event));

// Accessible open/close behaviour for the keyboard-shortcut dialog.
const shortcutsDialog = document.querySelector('.quick-shortcuts');
const shortcutsSummary = shortcutsDialog?.querySelector('summary');
const closeShortcutsDialog = () => {
  if (!shortcutsDialog?.open) return;
  shortcutsDialog.open = false;
  shortcutsSummary?.focus();
};
shortcutsDialog?.querySelector('.quick-shortcuts-close')?.addEventListener('click', closeShortcutsDialog);
shortcutsDialog?.querySelector('.quick-shortcuts-backdrop')?.addEventListener('click', closeShortcutsDialog);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && shortcutsDialog?.open) {
    event.preventDefault();
    event.stopPropagation();
    closeShortcutsDialog();
  }
});
shortcutsDialog?.addEventListener('click', (event) => {
  if (event.target === shortcutsDialog) closeShortcutsDialog();
});

/* Keyboard shortcuts: ignored while typing in a form field. */
function isTypingTarget(target) {
  return target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}
function runUndo() {
  if (segmentation.undo()) { refreshSegmentList(); renderSegmentation(); }
}
function runRedo() {
  if (segmentation.redo()) { refreshSegmentList(); renderSegmentation(); }
}
window.addEventListener('keydown', (event) => {
  if (isTypingTarget(event.target) || event.altKey || event.metaKey) return;
  const key = event.key.toLowerCase();
  if ((event.ctrlKey || event.shiftKey) && key === 'z') {
    event.preventDefault();
    if (event.shiftKey) runRedo(); else runUndo();
    return;
  }
  if (event.ctrlKey && key === 'y') { event.preventDefault(); runRedo(); return; }
  if (event.ctrlKey) return;
  if (key === 'b') { event.preventDefault(); setDrawingMode('paint'); }
  else if (key === 'e') { event.preventDefault(); setDrawingMode('erase'); }
  else if (key === 'w') { event.preventDefault(); activateNavigationTool(WindowLevelTool, 'windowTool'); }
  else if (key === 'h') { event.preventDefault(); activateNavigationTool(PanTool, 'panTool'); }
  else if (key === 'z') { event.preventDefault(); activateNavigationTool(ZoomTool, 'zoomTool'); }
  else if (key === 's') { event.preventDefault(); activateNavigationTool(StackScrollTool, 'scrollTool'); }
  else if (key === 'ArrowLeft' || key === 'ArrowDown') {
    if (!imageIds.length) return;
    event.preventDefault();
    currentIndex = Math.max(0, currentIndex - 1);
    viewport.setImageIdIndex(currentIndex);
    updateSliceLabel(); renderSegmentation();
  } else if (key === 'ArrowRight' || key === 'ArrowUp') {
    if (!imageIds.length) return;
    event.preventDefault();
    currentIndex = Math.min(imageIds.length - 1, currentIndex + 1);
    viewport.setImageIdIndex(currentIndex);
    updateSliceLabel(); renderSegmentation();
  } else if (key === '[') {
    event.preventDefault(); moveMPR('RTSTRUCT_CORONAL', 'coronalPosition', -1);
  } else if (key === ']') {
    event.preventDefault(); moveMPR('RTSTRUCT_CORONAL', 'coronalPosition', 1);
  } else if (key === ',') {
    event.preventDefault(); moveMPR('RTSTRUCT_SAGITTAL', 'sagittalPosition', -1);
  } else if (key === '.') {
    event.preventDefault(); moveMPR('RTSTRUCT_SAGITTAL', 'sagittalPosition', 1);
  }
});





// --- Session-only 2D segmentation editor ---------------------------------
function resizeSegmentationOverlay() {
  if (!overlayCanvas) return;
  const rect = $('axialViewport').getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  overlayCanvas.width = Math.max(1, Math.round(rect.width * dpr));
  overlayCanvas.height = Math.max(1, Math.round(rect.height * dpr));
  overlayContext = overlayCanvas.getContext('2d');
  overlayContext.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderSegmentation();
}

function getCanvasMetrics() {
  const cornerstoneCanvas = $('axialViewport').querySelector('canvas:not(#segmentationOverlay)');
  const overlayRect = overlayCanvas.getBoundingClientRect();
  if (!cornerstoneCanvas || !viewport || !overlayRect.width || !overlayRect.height) return null;
  const sourceRect = cornerstoneCanvas.getBoundingClientRect();
  return { sourceRect, overlayRect };
}

// Cornerstone's canvasToWorld/worldToCanvas APIs use CSS-pixel canvas
// coordinates. Do not multiply by the canvas backing-store size or device
// pixel ratio: that caused pointer positions to drift away from the cursor.
function patientToOverlay(patientPoint, metrics) {
  const point = viewport.worldToCanvas(patientPoint);
  return [
    point[0] + (metrics.sourceRect.left - metrics.overlayRect.left),
    point[1] + (metrics.sourceRect.top - metrics.overlayRect.top)
  ];
}

function refreshImportedStructureList() {
  const panel = $('importedStructuresPanel');
  const host = $('importedStructureList');
  if (!panel || !host) return;
  panel.hidden = !importedRTStruct;
  host.replaceChildren();
  if (!importedRTStruct) return;
  $('importedRTStructLabel').textContent = importedRTStruct.label || 'Imported RTSTRUCT';
  for (const structure of importedRTStruct.structures) {
    const item = document.createElement('div');
    item.className = 'segment-item';
    const color = document.createElement('input');
    color.type = 'color';
    color.className = 'segment-color-picker';
    color.value = structure.color;
    color.setAttribute('aria-label', `Reference colour for ${structure.name}`);
    color.addEventListener('input', () => {
      structure.color = color.value;
      renderSegmentation();
    });
    const name = document.createElement('span');
    name.className = 'segment-select';
    name.textContent = structure.name;
    name.title = `${structure.contours.length} imported contours (read-only)`;
    const visibilityLabel = document.createElement('label');
    visibilityLabel.className = 'segment-switch-label';
    const visible = document.createElement('input');
    visible.type = 'checkbox';
    visible.className = 'segment-switch';
    visible.checked = structure.visible !== false;
    visible.addEventListener('change', () => {
      structure.visible = visible.checked;
      renderSegmentation();
    });
    visibilityLabel.append(visible, document.createTextNode('Show'));

    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'segment-duplicate';
    edit.textContent = importedEditStructureId === structure.number ? 'Editing' : 'Edit';
    edit.setAttribute('aria-pressed', String(importedEditStructureId === structure.number));
    edit.title = 'Enable axial contour vertex editing for this imported structure';
    edit.addEventListener('click', () => {
      importedEditStructureId = importedEditStructureId === structure.number ? null : structure.number;
      activeImportedVertex = null;
      selectedImportedContour = null;
      refreshImportedStructureList();
      renderSegmentation();
      setStatus(importedEditStructureId === null
        ? 'Imported contour editing disabled.'
        : 'Contour editing enabled. Drag an existing contour vertex on its source axial slice.');
    });

    const removeContour = document.createElement('button');
    removeContour.type = 'button';
    removeContour.className = 'segment-delete';
    removeContour.textContent = 'Del contour';
    removeContour.disabled = !selectedImportedContour || selectedImportedContour.structureNumber !== structure.number;
    removeContour.title = 'Delete the currently selected contour from this imported structure';
    removeContour.addEventListener('click', () => {
      if (!selectedImportedContour || selectedImportedContour.structureNumber !== structure.number) return;
      if (!window.confirm('Delete this imported contour? This edit is local until you export a revised RTSTRUCT.')) return;
      deleteContour(structure, selectedImportedContour.contourIndex);
      selectedImportedContour = null;
      refreshImportedStructureList();
      renderSegmentation();
      setStatus('Imported contour deleted from the in-memory editing session.');
    });

    item.append(color, name, visibilityLabel, edit, removeContour);
    host.append(item);
  }
  updateExportButtonState();
}

$('clearImportedRTStruct')?.addEventListener('click', () => {
  importedRTStruct = null;
  refreshImportedStructureList();
  renderSegmentation();
  setStatus('Imported RTSTRUCT reference cleared. Your editable structures were not changed.');
});

function renderSegmentation() {
  if (!overlayContext || !viewport || !imageIds.length) return;
  const rect = overlayCanvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  overlayContext.setTransform(dpr, 0, 0, dpr, 0, 0);
  overlayContext.clearRect(0, 0, rect.width, rect.height);
  const metrics = getCanvasMetrics();
  if (!metrics) return;

  // Imported RTSTRUCT contours are displayed as a separate read-only layer.
  if (importedRTStruct) {
    for (const structure of importedRTStruct.structures.filter((item) => item.visible !== false)) {
      overlayContext.save();
      overlayContext.strokeStyle = structure.color;
      overlayContext.lineWidth = 2;
      overlayContext.setLineDash([6, 3]);
      for (const [contourIndex, contour] of structure.contours.entries()) {
        if (contour.sliceIndex !== currentIndex) continue;
        const points = contour.points.map((point) => patientToOverlay(point, metrics));
        if (points.length < 3) continue;
        overlayContext.beginPath();
        overlayContext.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i++) overlayContext.lineTo(points[i][0], points[i][1]);
        overlayContext.closePath();
        overlayContext.stroke();
        if (importedEditStructureId === structure.number) {
          overlayContext.setLineDash([]);
          overlayContext.fillStyle = structure.color;
          points.forEach((point) => {
            overlayContext.beginPath();
            overlayContext.arc(point[0], point[1], 4, 0, Math.PI * 2);
            overlayContext.fill();
          });
          if (selectedImportedContour?.structureNumber === structure.number &&
              selectedImportedContour.contourIndex === contourIndex) {
            overlayContext.strokeStyle = '#ffffff';
            overlayContext.lineWidth = 1;
            overlayContext.stroke();
          }
        }
      }
      overlayContext.restore();
    }
  }

  // Render derived interpolation masks as a distinct review layer. Manual
  // keyframe slices remain represented by their editable brush strokes below.
  const activeSegment = segmentation.activeSegment();
  if (activeSegment?.visible !== false && activeSegment?.interpolationEnabled) {
    try {
      const manualKeyframes = new Set(activeSegment.strokes
        .filter((stroke) => stroke.mode === 'paint' && stroke.points?.length)
        .map((stroke) => stroke.sliceIndex));
      const masks = segmentation.rasterizeSegment(activeSegment.id, loadedGeometry);
      const derivedContours = masksToPatientContours(masks, loadedGeometry)
        .filter((contour) => contour.sliceIndex === currentIndex &&
          !manualKeyframes.has(contour.sliceIndex));
      if (derivedContours.length) {
        overlayContext.save();
        overlayContext.strokeStyle = activeSegment.color;
        overlayContext.fillStyle = activeSegment.color;
        overlayContext.lineWidth = 2;
        overlayContext.setLineDash([5, 3]);
        overlayContext.globalAlpha = 0.9;
        for (const contour of derivedContours) {
          const points = contour.points.map((point) => patientToOverlay(point, metrics));
          if (points.length < 3) continue;
          overlayContext.beginPath();
          overlayContext.moveTo(points[0][0], points[0][1]);
          for (let i = 1; i < points.length; i++) {
            overlayContext.lineTo(points[i][0], points[i][1]);
          }
          overlayContext.closePath();
          overlayContext.stroke();
        }
        overlayContext.restore();
      }
    } catch (error) {
      setStatus(`Could not render interpolated review contours: ${error.message}`);
    }
  }

  for (const stroke of segmentation.visibleStrokes(currentIndex)) {
    if (!stroke.points.length) continue;
    const first = patientToOverlay(stroke.points[0], metrics);
    const geometry = loadedGeometry[currentIndex];
    const orientation = geometry?.orientation;
    if (!orientation) continue;
    const offsetPoint = [
      stroke.points[0][0] + orientation[0] * stroke.radiusMm,
      stroke.points[0][1] + orientation[1] * stroke.radiusMm,
      stroke.points[0][2] + orientation[2] * stroke.radiusMm
    ];
    const offset = patientToOverlay(offsetPoint, metrics);
    const radiusPx = Math.max(1, Math.hypot(offset[0] - first[0], offset[1] - first[1]));
    overlayContext.save();
    overlayContext.globalCompositeOperation = stroke.mode === 'erase' ? 'destination-out' : 'source-over';
    overlayContext.strokeStyle = stroke.color;
    overlayContext.fillStyle = stroke.color;
    overlayContext.lineWidth = Math.max(1, radiusPx * 2);
    overlayContext.lineCap = 'round';
    overlayContext.lineJoin = 'round';
    overlayContext.beginPath();
    const points = stroke.points.map((point) => patientToOverlay(point, metrics));
    overlayContext.moveTo(points[0][0], points[0][1]);
    if (points.length === 1) {
      overlayContext.lineTo(points[0][0] + 0.01, points[0][1] + 0.01);
    } else {
      for (let i = 1; i < points.length; i++) overlayContext.lineTo(points[i][0], points[i][1]);
    }
    overlayContext.stroke();
    overlayContext.restore();
  }
}

function calculateActiveSegmentMetrics() {
  const segment = segmentation.activeSegment();
  if (!segment || !loadedGeometry.length) {
    setStatus('Load a CT series and select a structure before calculating measurements.');
    return;
  }
  try {
    const masks = segmentation.rasterizeSegment(segment.id, loadedGeometry);
    const result = calculateSegmentMetrics(masks, loadedGeometry);
    const host = $('segmentMetrics');
    host.hidden = false;
    host.replaceChildren();
    const rows = [
      ['Structure', segment.name],
      ['Voxels', result.voxelCount.toLocaleString()],
      ['Volume', `${result.volumeCm3.toFixed(4)} cm³ (${result.volumeMm3.toFixed(2)} mm³)`],
      ['Voxel dimensions', `${result.pixelSpacingMm[0]} × ${result.pixelSpacingMm[1]} × ${result.sliceSpacingMm.toFixed(3)} mm`],
      ['Centroid (LPS)', result.centroidLPS ? result.centroidLPS.map((value) => value.toFixed(2)).join(', ') + ' mm' : '—'],
      ['Slice range', result.bounds ? `${result.bounds.slice[0] + 1}–${result.bounds.slice[1] + 1}` : 'Empty'],
      ['Pixel bounds', result.bounds ? `Rows ${result.bounds.row[0]}–${result.bounds.row[1]}, columns ${result.bounds.column[0]}–${result.bounds.column[1]}` : '—']
    ];
    for (const [label, value] of rows) {
      const row = document.createElement('div');
      row.className = 'segment-metric-row';
      const name = document.createElement('span');
      name.textContent = label;
      const output = document.createElement('strong');
      output.textContent = value;
      row.append(name, output);
      host.append(row);
    }
    setStatus(`Calculated original-grid measurements for "${segment.name}". No resampling or interpolation was performed.`);
  } catch (error) {
    setStatus(`Could not calculate structure measurements: ${error.message}`);
  }
}

function refreshSegmentList() {
  const host = $('segmentList');
  if (!host) return;

  host.replaceChildren();

  for (const segment of segmentation.segments) {
    const item = document.createElement('div');
    item.className = `segment-item${segment.id === segmentation.activeSegmentId ? ' active' : ''}`;

    const color = document.createElement('input');
    color.type = 'color';
    color.className = 'segment-color-picker';
    color.value = segment.color;
    color.title = `Change colour of ${segment.name}`;
    color.setAttribute('aria-label', `Colour for ${segment.name}`);
    color.addEventListener('input', () => {
      if (segmentation.setColor(segment.id, color.value)) {
        renderSegmentation();
      }
    });

    const select = document.createElement('button');
    select.type = 'button';
    select.className = 'segment-select';
    select.textContent = segment.name;
    select.title = 'Select and rename structure';
    select.addEventListener('click', () => {
      segmentation.selectSegment(segment.id);
      voxelSurfaceRenderer?.clear();
      if ($('surface3DStatus')) $('surface3DStatus').textContent = `Selected ${segment.name}. Build its 3D preview when ready.`;
      const renamed = window.prompt('Structure name', segment.name);
      if (renamed !== null) segmentation.renameSegment(segment.id, renamed);
      refreshSegmentList();
      renderSegmentation();
    });

    const visibilityLabel = document.createElement('label');
    visibilityLabel.className = 'segment-switch-label';
    visibilityLabel.title = `Show or hide ${segment.name}`;

    const visibility = document.createElement('input');
    visibility.type = 'checkbox';
    visibility.className = 'segment-switch';
    visibility.checked = segment.visible;
    visibility.setAttribute('role', 'switch');
    visibility.setAttribute('aria-label', `Show ${segment.name}`);
    visibility.addEventListener('change', () => {
      segmentation.setVisibility(segment.id, visibility.checked);
      refreshSegmentList();
      renderSegmentation();
    });

    const visibilityText = document.createElement('span');
    visibilityText.textContent = segment.visible ? 'On' : 'Off';
    visibilityLabel.append(visibility, visibilityText);

    const duplicate = document.createElement('button');
    duplicate.type = 'button';
    duplicate.className = 'segment-duplicate';
    duplicate.textContent = 'Copy';
    duplicate.title = `Duplicate ${segment.name} with its current contours`;
    duplicate.addEventListener('click', () => {
      try {
        const copyId = segmentation.duplicateSegment(segment.id);
        if (!copyId) return;
        refreshSegmentList();
        renderSegmentation();
        setStatus(`Created editable copy of "${segment.name}". The original structure is unchanged.`);
      } catch (error) {
        setStatus(`Could not duplicate structure: ${error.message}`);
      }
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'segment-delete';
    remove.textContent = 'Delete';
    remove.title = `Delete ${segment.name}`;
    remove.addEventListener('click', () => {
      const confirmed = window.confirm(`Delete "${segment.name}" and all its painted strokes?`);
      if (!confirmed) return;

      segmentation.deleteSegment(segment.id);
      refreshSegmentList();
      renderSegmentation();
      setStatus(`Structure "${segment.name}" deleted.`);
    });

    item.append(color, select, visibilityLabel, duplicate, remove);
    host.append(item);
  }

  if ($('calculateMetricsButton')) $('calculateMetricsButton').disabled = !loadedGeometry.length || !segmentation.activeSegment();
  const interpolationButton = $('interpolateContoursButton');
  if (interpolationButton) {
    const active = segmentation.activeSegment();
    interpolationButton.disabled = !loadedGeometry.length || !active;
    interpolationButton.textContent = active?.interpolationEnabled ? 'Disable contour interpolation' : 'Interpolate between segmented slices';
    interpolationButton.setAttribute('aria-pressed', String(active?.interpolationEnabled === true));
  }
  $('undoButton').disabled = !segmentation.canUndo;
  $('redoButton').disabled = !segmentation.canRedo;
  if ($('quickUndoButton')) $('quickUndoButton').disabled = !segmentation.canUndo;
  if ($('quickRedoButton')) $('quickRedoButton').disabled = !segmentation.canRedo;
  updateExportButtonState();
}
function setDrawingMode(mode) {
  drawingMode = mode;
  crosshairNavigationEnabled = false;
  $('pointerTool')?.classList.remove('tool-selected');
  $('quickPointerTool')?.classList.remove('is-active');
  $('quickPointerTool')?.setAttribute('aria-pressed', 'false');
  if (overlayCanvas) overlayCanvas.classList.toggle('drawing-enabled', Boolean(imageIds.length));
  ['windowTool', 'panTool', 'zoomTool', 'scrollTool'].forEach((id) => $(id)?.classList.remove('tool-selected'));
  $('paintTool').classList.toggle('tool-selected', mode === 'paint');
  $('eraseTool').classList.toggle('tool-selected', mode === 'erase');
  $('quickPaintTool')?.classList.toggle('is-active', mode === 'paint');
  $('quickEraseTool')?.classList.toggle('is-active', mode === 'erase');
  $('quickPaintTool')?.setAttribute('aria-pressed', String(mode === 'paint'));
  $('quickEraseTool')?.setAttribute('aria-pressed', String(mode === 'erase'));
  if (toolGroup) {
    [WindowLevelTool, PanTool, ZoomTool, StackScrollTool].forEach((tool) => {
      try { toolGroup.setToolPassive(tool.toolName); } catch { /* tool may not be active */ }
    });
  }
}

function pointerToPatient(event) {
  const metrics = getCanvasMetrics();
  if (!metrics) return null;
  const xCss = event.clientX - metrics.sourceRect.left;
  const yCss = event.clientY - metrics.sourceRect.top;
  const world = viewport.canvasToWorld([xCss, yCss]);
  return Array.from(world, Number);
}

$("segmentationOverlay")?.addEventListener('pointerdown', (event) => {
  if (importedEditStructureId !== null && importedRTStruct) {
    const structure = importedRTStruct.structures.find((item) => item.number === importedEditStructureId);
    const metrics = getCanvasMetrics();
    if (!structure || !metrics) return;
    const x = event.clientX - metrics.overlayRect.left;
    const y = event.clientY - metrics.overlayRect.top;
    let nearest = null;
    let nearestDistance = 11;
    structure.contours.forEach((contour, contourIndex) => {
      if (contour.sliceIndex !== currentIndex) return;
      validateEditableContour(contour, loadedGeometry);
      contour.points.forEach((point, vertexIndex) => {
        const screen = patientToOverlay(point, metrics);
        const distance = Math.hypot(screen[0] - x, screen[1] - y);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearest = { structureNumber: structure.number, contourIndex, vertexIndex };
        }
      });
    });
    if (!nearest) {
      setStatus('Select an existing contour vertex to edit; freehand imported-contour creation is not enabled.');
      return;
    }
    activeImportedVertex = nearest;
    selectedImportedContour = { structureNumber: nearest.structureNumber, contourIndex: nearest.contourIndex };
    overlayCanvas.setPointerCapture(event.pointerId);
    event.preventDefault();
    refreshImportedStructureList();
    renderSegmentation();
    return;
  }
  if (!imageIds.length || !segmentation.activeSegment()) {
    setStatus('Load a CT series and add a structure before drawing.');
    return;
  }
  const radiusMm = Number($('brushSize').value) / 2;
  if (!Number.isFinite(radiusMm) || radiusMm <= 0 || radiusMm > 25) {
    setStatus('Brush diameter must be between 1 and 50 mm.');
    return;
  }
  const point = pointerToPatient(event);
  if (!point || point.some((value) => !Number.isFinite(value))) return;
  activeStroke = { sliceIndex: currentIndex, mode: drawingMode, radiusMm, points: [point] };
  overlayCanvas.setPointerCapture(event.pointerId);
  event.preventDefault();
  renderPreviewStroke();
});

$("segmentationOverlay")?.addEventListener('pointermove', (event) => {
  if (activeImportedVertex && importedRTStruct) {
    const point = pointerToPatient(event);
    if (!point || point.some((value) => !Number.isFinite(value))) return;
    const structure = importedRTStruct.structures.find((item) => item.number === activeImportedVertex.structureNumber);
    const contour = structure?.contours[activeImportedVertex.contourIndex];
    if (!contour) return;
    const geometry = loadedGeometry[currentIndex];
    const [a,b,c,d,e,f] = geometry.orientation;
    const normal = [b*f-c*e, c*d-a*f, a*e-b*d];
    const offset = point.map((value,index) => value - geometry.position[index]);
    const planeDistance = Math.abs(offset.reduce((sum,value,index) => sum + value*normal[index],0));
    if (planeDistance > 0.25) return;
    structure.contours[activeImportedVertex.contourIndex] =
      moveContourVertex(contour, activeImportedVertex.vertexIndex, point);
    renderSegmentation();
    return;
  }
  if (!activeStroke) return;
  const point = pointerToPatient(event);
  if (point && point.every(Number.isFinite)) {
    activeStroke.points.push(point);
    renderPreviewStroke();
  }
});

function renderPreviewStroke() {
  renderSegmentation();
  if (!activeStroke) return;
  const metrics = getCanvasMetrics();
  if (!metrics) return;
  const points = activeStroke.points.map((point) => patientToOverlay(point, metrics));
  const geometry = loadedGeometry[currentIndex];
  const o = geometry.orientation;
  const offset = patientToOverlay([
    activeStroke.points[0][0] + o[0] * activeStroke.radiusMm,
    activeStroke.points[0][1] + o[1] * activeStroke.radiusMm,
    activeStroke.points[0][2] + o[2] * activeStroke.radiusMm
  ], metrics);
  const radius = Math.max(1, Math.hypot(offset[0] - points[0][0], offset[1] - points[0][1]));
  overlayContext.save();
  overlayContext.globalCompositeOperation = activeStroke.mode === 'erase' ? 'destination-out' : 'source-over';
  overlayContext.strokeStyle = segmentation.activeSegment()?.color || '#ff5252';
  overlayContext.lineWidth = radius * 2;
  overlayContext.lineCap = 'round';
  overlayContext.lineJoin = 'round';
  overlayContext.beginPath();
  overlayContext.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) overlayContext.lineTo(points[i][0], points[i][1]);
  if (points.length === 1) overlayContext.lineTo(points[0][0] + 0.01, points[0][1] + 0.01);
  overlayContext.stroke();
  overlayContext.restore();
}

function finishStroke() {
  if (activeImportedVertex) {
    activeImportedVertex = null;
    refreshImportedStructureList();
    renderSegmentation();
    setStatus('Imported contour vertex updated in patient LPS coordinates. Remember to export/save a revised RTSTRUCT separately.');
    return;
  }
  if (!activeStroke) return;
  segmentation.addStroke(activeStroke);
  activeStroke = null;
  refreshSegmentList();
  renderSegmentation();
  updateExportButtonState();
  setStatus('Segmentation stroke saved in this browser session.');
}

$("segmentationOverlay")?.addEventListener('pointerup', finishStroke);
$("segmentationOverlay")?.addEventListener('pointercancel', finishStroke);


function refreshActive3DSurface() {
  const segment = segmentation.activeSegment();
  if (!segment || !loadedGeometry.length || !voxelSurfaceRenderer) {
    setStatus('Load a CT series and select a painted structure before building the 3D preview.');
    return;
  }
  try {
    const masks = segmentation.rasterizeSegment(segment.id, loadedGeometry);
    const result = voxelSurfaceRenderer.update(masks, loadedGeometry, segment.color);
    $('surface3DStatus').textContent = `${segment.name} · ${result.voxelCount.toLocaleString()} voxels · ${result.faceCount.toLocaleString()} exposed faces`;
    setStatus(`3D voxel surface updated for "${segment.name}". The original CT grid was preserved.`);
  } catch (error) {
    $('surface3DStatus').textContent = error.message;
    setStatus(`3D surface preview unavailable: ${error.message}`);
  }
}

$('refresh3DSurface')?.addEventListener('click', refreshActive3DSurface);
$('reset3DSurface')?.addEventListener('click', () => {
  voxelSurfaceRenderer?.reset();
  setStatus('3D surface camera reset.');
});

$('calculateMetricsButton')?.addEventListener('click', calculateActiveSegmentMetrics);

$('interpolateContoursButton')?.addEventListener('click', () => {
  const segment = segmentation.activeSegment();
  if (!segment || !loadedGeometry.length) {
    setStatus('Load a CT series and select a structure before interpolation.');
    return;
  }
  try {
    if (!segment.interpolationEnabled) {
      const keyframeSlices = new Set(segment.strokes
        .filter((stroke) => stroke.mode === 'paint')
        .map((stroke) => stroke.sliceIndex));
      if (keyframeSlices.size < 2) {
        throw new Error('Paint the structure on at least two different axial slices before interpolation.');
      }
      segmentation.setInterpolation(segment.id, true);
      // Run once now so geometry and mask errors are reported before export.
      const masks = segmentation.rasterizeSegment(segment.id, loadedGeometry);
      const generatedSlices = [...masks.keys()].filter((index) => !keyframeSlices.has(index));
      if (!generatedSlices.length) {
        segmentation.setInterpolation(segment.id, false);
        throw new Error('No empty slices exist between the manually segmented keyframes.');
      }
      setStatus(`Interpolated ${generatedSlices.length} intermediate CT slice(s) for "${segment.name}". Review the result before export.`);
    } else {
      segmentation.setInterpolation(segment.id, false);
      setStatus(`Contour interpolation disabled for "${segment.name}".`);
    }
    refreshSegmentList();
    renderSegmentation();
    if ($('segmentMetrics') && !$('segmentMetrics').hidden) calculateActiveSegmentMetrics();
  } catch (error) {
    segmentation.setInterpolation(segment.id, false);
    refreshSegmentList();
    setStatus(`Contour interpolation failed: ${error.message}`);
  }
});

$('addSegmentButton')?.addEventListener('click', () => {
  const name = $('segmentName').value.trim();
  if (!name) { setStatus('Enter a structure name first.'); return; }
  segmentation.addSegment(name);
  $('segmentName').value = '';
  refreshSegmentList();
  setStatus(`Structure “${name}” added.`);
});
$('paintTool')?.addEventListener('click', () => setDrawingMode('paint'));
$('eraseTool')?.addEventListener('click', () => setDrawingMode('erase'));

function activateNavigationTool(toolClass, buttonId) {
  if (!toolGroup) return;
  crosshairNavigationEnabled = false;
  $('pointerTool')?.classList.remove('tool-selected');
  $('quickPointerTool')?.classList.remove('is-active');
  $('quickPointerTool')?.setAttribute('aria-pressed', 'false');
  if (overlayCanvas) overlayCanvas.classList.remove('drawing-enabled');
  [WindowLevelTool, PanTool, ZoomTool, StackScrollTool].forEach((tool) => {
    try { toolGroup.setToolPassive(tool.toolName); } catch { /* no-op */ }
  });
  toolGroup.setToolActive(toolClass.toolName, { bindings: [{ mouseButton: 1 }] });
  ['windowTool', 'panTool', 'zoomTool', 'scrollTool', 'paintTool', 'eraseTool'].forEach((id) => $(id)?.classList.remove('tool-selected'));
  $(buttonId)?.classList.add('tool-selected');
  const quickIds = { windowTool: 'quickWindowTool', panTool: 'quickPanTool', zoomTool: 'quickZoomTool', scrollTool: 'quickScrollTool' };
  Object.values(quickIds).forEach((id) => $(id)?.classList.remove('is-active'));
  if (quickIds[buttonId]) $(quickIds[buttonId])?.classList.add('is-active');
  $('quickPaintTool')?.classList.remove('is-active');
  $('quickEraseTool')?.classList.remove('is-active');
}
$('windowTool')?.addEventListener('click', () => activateNavigationTool(WindowLevelTool, 'windowTool'));
$('panTool')?.addEventListener('click', () => activateNavigationTool(PanTool, 'panTool'));
$('zoomTool')?.addEventListener('click', () => activateNavigationTool(ZoomTool, 'zoomTool'));
$('scrollTool')?.addEventListener('click', () => activateNavigationTool(StackScrollTool, 'scrollTool')); 
$('quickPaintTool')?.addEventListener('click', () => setDrawingMode('paint'));
$('quickEraseTool')?.addEventListener('click', () => setDrawingMode('erase'));
$('quickUndoButton')?.addEventListener('click', () => { segmentation.undo(); refreshSegmentList(); renderSegmentation(); });
$('quickRedoButton')?.addEventListener('click', () => { segmentation.redo(); refreshSegmentList(); renderSegmentation(); });
$('quickWindowTool')?.addEventListener('click', () => activateNavigationTool(WindowLevelTool, 'windowTool'));
$('quickPanTool')?.addEventListener('click', () => activateNavigationTool(PanTool, 'panTool'));
$('quickZoomTool')?.addEventListener('click', () => activateNavigationTool(ZoomTool, 'zoomTool'));
$('quickScrollTool')?.addEventListener('click', () => activateNavigationTool(StackScrollTool, 'scrollTool'));
$('quickBrushSize')?.addEventListener('input', () => { $('brushSize').value = $('quickBrushSize').value; });
$('brushSize')?.addEventListener('input', () => { if ($('quickBrushSize')) $('quickBrushSize').value = $('brushSize').value; });
$('undoButton')?.addEventListener('click', () => { segmentation.undo(); refreshSegmentList(); renderSegmentation(); });
$('redoButton')?.addEventListener('click', () => { segmentation.redo(); refreshSegmentList(); renderSegmentation(); });
$('clearSegmentButton')?.addEventListener('click', () => {
  if (segmentation.clearActive()) { refreshSegmentList(); renderSegmentation(); setStatus('Active structure cleared.'); }
});

// Keep the overlay aligned after Cornerstone viewport changes.
$('axialViewport')?.addEventListener('cornerstoneimagerendered', renderSegmentation);
window.addEventListener('resize', resizeSegmentationOverlay);

 
// --- Local segmentation-session save/load (never uploads patient data) ----
function sessionGeometry() {
  if (!loadedGeometry.length) throw new Error('Load a CT DICOM series before saving or loading a session.');
  const first = loadedGeometry[0];
  return {
    studyUID: first.studyUID,
    seriesUID: first.seriesUID,
    frameUID: first.frameUID,
    slices: loadedGeometry.map((record) => ({
      sopUID: record.sopUID,
      position: [...record.position],
      orientation: [...record.orientation],
      pixelSpacing: [...record.pixelSpacing],
      rows: record.rows,
      columns: record.columns
    }))
  };
}

function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

$('saveSessionButton')?.addEventListener('click', () => {
  try {
    const session = {
      format: 'MedicalMath-RTSTRUCT-Session',
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      geometry: sessionGeometry(),
      segmentation: segmentation.exportState()
    };
    downloadJson('medical-math-segmentation-session.json', session);
    setStatus('Segmentation session saved locally as JSON.');
  } catch (error) {
    setStatus(error.message);
  }
});

$('loadSessionButton')?.addEventListener('click', () => {
  if (!imageIds.length) {
    setStatus('Load the matching CT DICOM folder before restoring a segmentation session.');
    return;
  }
  $('sessionInput').click();
});

$('sessionInput')?.addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;

  try {
    if (file.size > 50 * 1024 * 1024) throw new Error('Session file exceeds the 50 MB safety limit.');
    const session = JSON.parse(await file.text());
    if (session.format !== 'MedicalMath-RTSTRUCT-Session' || session.schemaVersion !== 1) {
      throw new Error('Unsupported segmentation-session file or version.');
    }

    const current = sessionGeometry();
    const saved = session.geometry;
    if (!saved || saved.studyUID !== current.studyUID ||
        saved.seriesUID !== current.seriesUID || saved.frameUID !== current.frameUID ||
        !Array.isArray(saved.slices) || saved.slices.length !== current.slices.length) {
      throw new Error('This session does not match the currently loaded CT study and series.');
    }

    const sameArray = (a, b) => Array.isArray(a) && Array.isArray(b) &&
      a.length === b.length && a.every((value, index) =>
        Number.isFinite(Number(value)) && Math.abs(Number(value) - Number(b[index])) <= 1e-4);

    for (let i = 0; i < current.slices.length; i++) {
      const a = current.slices[i], b = saved.slices[i];
      if (!b || a.sopUID !== b.sopUID || a.rows !== b.rows || a.columns !== b.columns ||
          !sameArray(a.position, b.position) ||
          !sameArray(a.orientation, b.orientation) ||
          !sameArray(a.pixelSpacing, b.pixelSpacing)) {
        throw new Error('CT slice references or geometry differ. Session was not applied.');
      }
    }

    segmentation.replaceState(session.segmentation);
    refreshSegmentList();
    renderSegmentation();
    setStatus('Segmentation session restored. Verify all contours before further use.');
  } catch (error) {
    console.error('Session import failed:', error);
    setStatus(`Session import failed: ${error.message}`);
  }
});



// --- Strict, read-only RTSTRUCT import -------------------------------------
$('importRTStructButton')?.addEventListener('click', () => {
  if (!loadedGeometry.length) {
    setStatus('Load the matching CT DICOM series before importing an RTSTRUCT.');
    return;
  }
  $('rtstructInput').click();
});

$('rtstructInput')?.addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 512 * 1024 * 1024) throw new Error('RTSTRUCT file exceeds the 512 MB safety limit.');
    const buffer = await file.arrayBuffer();
    const dataSet = dicomParser.parseDicom(new Uint8Array(buffer));
    const parsed = parseRTStructDataSet(dataSet, loadedGeometry);
    importedRTStruct = parsed;
    refreshImportedStructureList();
    renderSegmentation();
    const count = parsed.structures.reduce((sum, structure) => sum + structure.contours.length, 0);
    updateExportButtonState();
    setStatus(`Imported ${parsed.structures.length} structure(s), ${count} contour(s). You can edit vertices and export a revised RTSTRUCT.`);
  } catch (error) {
    console.error('RTSTRUCT import failed:', error);
    setStatus(`RTSTRUCT import failed: ${error.message}`);
  }
});


// --- RTSTRUCT generation ---------------------------------------------------
$('generateRTStructButton')?.addEventListener('click', async () => {
  const button = $('generateRTStructButton');
  try {
    if (!loadedGeometry.length) throw new Error('Load a CT DICOM series before generating RTSTRUCT.');
    const hasPaintedStructure = segmentation.segments.some((segment) => segment.strokes.some((stroke) => stroke.mode === 'paint'));
    const importedStructures = importedRTStruct?.structures || [];
    const hasImportedContours = importedStructures.some((structure) => structure.contours?.length);
    if (!hasPaintedStructure && !hasImportedContours) {
      throw new Error('No contours to export. Paint a structure or import a non-empty RTSTRUCT first.');
    }
    button.disabled = true;
    setStatus('Rasterizing structures and creating DICOM RTSTRUCT...');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const result = createRTStructBlob({
      segments: segmentation.segments,
      geometryRecords: loadedGeometry,
      rasterizeSegment: (id, geometry) => segmentation.rasterizeSegment(id, geometry),
      importedStructures
    });

    // Round-trip parse the actual Part 10 bytes and validate all source
    // references before offering the download to the user.
    const bytes = new Uint8Array(await result.blob.arrayBuffer());
    if (bytes.length < 132 || String.fromCharCode(...bytes.slice(128, 132)) !== 'DICM') {
      throw new Error('Generated file is missing the DICOM Part 10 preamble. Download cancelled.');
    }
    const generatedDataSet = dicomParser.parseDicom(bytes);
    const verified = validateRTStructDataSet(generatedDataSet, loadedGeometry, {
      structureCount: result.structureCount,
      contourCount: result.contourCount
    });
    if (!verified.valid) {
      throw new Error('Generated RTSTRUCT failed strict DICOM interoperability validation. Download cancelled.');
    }
    const url = URL.createObjectURL(result.blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'medical-math-rtstruct.dcm';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus(`RTSTRUCT generated and internally validated: ${verified.structureCount} structure(s), ${verified.contourCount} contour(s), ${verified.referencedCTInstances} CT references. Independent external validation is still required.`);
  } catch (error) {
    console.error('RTSTRUCT generation failed:', error);
    setStatus(`RTSTRUCT generation failed: ${error.message}`);
  } finally {
    updateExportButtonState();
  }
});
