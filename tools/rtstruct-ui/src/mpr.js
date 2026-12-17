import { Enums, volumeLoader } from '@cornerstonejs/core';

const MPR_VIEWPORTS = [
  { id: 'RTSTRUCT_CORONAL', elementId: 'coronalViewport', orientation: Enums.OrientationAxis.CORONAL },
  { id: 'RTSTRUCT_SAGITTAL', elementId: 'sagittalViewport', orientation: Enums.OrientationAxis.SAGITTAL }
];

let activeVolumeId = null;
const mprPositions = new Map();
const enabledMPRViewports = new Set();

/**
 * Add orthogonal reformatted views from the same original CT image IDs.
 * No resampling or altered source files are written; Cornerstone samples the
 * loaded volume for display. The axial stack remains the editing reference.
 */
export async function initializeOrthogonalMPR(renderingEngine, imageIds) {
  if (!Array.isArray(imageIds) || imageIds.length < 2) {
    throw new Error('At least two CT images are required for MPR.');
  }
  const volumeId = `cornerstoneStreamingImageVolume:rtstruct-mpr-${Date.now()}`;
  const volume = await volumeLoader.createAndCacheVolume(volumeId, { imageIds });
  await volume.load();

  for (const config of MPR_VIEWPORTS) {
    if (!document.getElementById(config.elementId)) continue;
    if (enabledMPRViewports.has(config.id)) {
      renderingEngine.disableElement(config.id);
      enabledMPRViewports.delete(config.id);
    }
    renderingEngine.enableElement({
      viewportId: config.id,
      type: Enums.ViewportType.ORTHOGRAPHIC,
      element: document.getElementById(config.elementId),
      defaultOptions: {
        orientation: config.orientation,
        background: [0, 0, 0]
      }
    });
    enabledMPRViewports.add(config.id);
    const viewport = renderingEngine.getViewport(config.id);
    await viewport.setVolumes([{ volumeId }], true);
    viewport.render();
    mprPositions.set(config.id, Math.floor((viewport.getNumberOfSlices?.() || 1) / 2));
  }
  activeVolumeId = volumeId;
  return { volumeId, sliceCounts: MPR_VIEWPORTS.map((item) =>
    renderingEngine.getViewport(item.id)?.getNumberOfSlices?.() ?? 0
  ) };
}

export function getActiveMPRVolumeId() {
  return activeVolumeId;
}

export function scrollMPRViewport(renderingEngine, viewportId, delta) {
  const viewport = renderingEngine?.getViewport(viewportId);
  if (!viewport || !Number.isFinite(delta) || delta === 0) return false;
  viewport.scroll(Math.trunc(delta));
  const actualIndex = viewport.getSliceIndex?.();
  if (Number.isFinite(actualIndex)) mprPositions.set(viewportId, actualIndex);
  return true;
}

export function getMPRViewportPosition(renderingEngine, viewportId) {
  const viewport = renderingEngine?.getViewport(viewportId);
  if (!viewport) return null;
  const actualIndex = viewport.getSliceIndex?.();
  const position = Number.isFinite(actualIndex)
    ? actualIndex
    : (mprPositions.get(viewportId) ?? 0);
  mprPositions.set(viewportId, position);
  return {
    position,
    total: viewport.getNumberOfSlices?.() ?? 0
  };
}

/** Convert a viewport-local CSS pixel coordinate to the patient world point. */
export function getMPRWorldPoint(renderingEngine, viewportId, canvasPoint) {
  const viewport = renderingEngine?.getViewport(viewportId);
  if (!viewport || !Array.isArray(canvasPoint) || canvasPoint.length !== 2 ||
      canvasPoint.some((value) => !Number.isFinite(value))) return null;
  const point = viewport.canvasToWorld(canvasPoint);
  return Array.from(point, Number);
}

/** Move an orthogonal viewport to the slice intersecting the supplied LPS point. */
export function jumpMPRToWorld(renderingEngine, viewportId, worldPoint) {
  const viewport = renderingEngine?.getViewport(viewportId);
  if (!viewport || !Array.isArray(worldPoint) || worldPoint.length !== 3 ||
      worldPoint.some((value) => !Number.isFinite(value)) ||
      typeof viewport.jumpToWorld !== 'function') return false;
  viewport.jumpToWorld(worldPoint);
  const actualIndex = viewport.getSliceIndex?.();
  if (Number.isFinite(actualIndex)) mprPositions.set(viewportId, actualIndex);
  return true;
}
