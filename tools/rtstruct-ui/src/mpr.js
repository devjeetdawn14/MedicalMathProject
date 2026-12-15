import { Enums, volumeLoader } from '@cornerstonejs/core';

const MPR_VIEWPORTS = [
  { id: 'RTSTRUCT_CORONAL', elementId: 'coronalViewport', orientation: Enums.OrientationAxis.CORONAL },
  { id: 'RTSTRUCT_SAGITTAL', elementId: 'sagittalViewport', orientation: Enums.OrientationAxis.SAGITTAL }
];

let activeVolumeId = null;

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
    try {
      renderingEngine.disableElement(config.id);
    } catch { /* viewport has not been enabled yet */ }
    renderingEngine.enableElement({
      viewportId: config.id,
      type: Enums.ViewportType.ORTHOGRAPHIC,
      element: document.getElementById(config.elementId),
      defaultOptions: {
        orientation: config.orientation,
        background: [0, 0, 0]
      }
    });
    const viewport = renderingEngine.getViewport(config.id);
    await viewport.setVolumes([{ volumeId }], true);
    viewport.render();
  }
  activeVolumeId = volumeId;
  return { volumeId, sliceCounts: MPR_VIEWPORTS.map((item) =>
    renderingEngine.getViewport(item.id)?.getNumberOfSlices?.() ?? 0
  ) };
}

export function getActiveMPRVolumeId() {
  return activeVolumeId;
}
