# RTSTRUCT workstation — feature guide

## Existing segmentation workflow

1. Open **RTSTRUCT Workstation** from the Medical Math dashboard.
2. Load the original classic single-frame CT DICOM folder.
3. Add a structure, select its color, and paint on axial source slices.
4. Use erase, undo/redo, visibility, duplicate and rename controls as needed.
5. Optionally interpolate between manually painted keyframe slices and review the derived contours.
6. Calculate voxel count, volume, centroid and bounds on the original CT grid.
7. Save a local JSON segmentation session if you need to continue editing later. Restore it only with the matching CT study, series, Frame of Reference and slice geometry.
8. Generate RTSTRUCT. The workstation performs internal Part 10 parsing and reference checks before download.

## 3D voxel-surface review

The **Voxel surface preview** panel provides an additional interactive view of the selected editable structure:

1. Select a painted structure in the Structures panel.
2. Click **Build / refresh surface**.
3. Drag the canvas to rotate the view.
4. Use the mouse wheel to zoom and **Reset view** to restore the default camera.
5. The panel reports the number of occupied voxels and exposed voxel faces.

The preview is built from the segmentation masks on the source CT grid. It uses original in-plane pixel spacing and validated slice spacing. It does not smooth, interpolate, resample or alter the editable segmentation. A 40,000-voxel limit protects browser responsiveness; larger structures can still be reviewed in the axial and orthogonal views and exported through the normal workflow.

This is a browser-rendered voxel-surface review aid. It is not a DICOM closed-surface representation, a clinical 3D segmentation workstation, or an independent validation of the contour.

## Current boundaries

- The 3D surface preview currently displays the selected editable painted structure. Imported RTSTRUCT reference contours remain available in their dedicated 2D overlay/editing workflow and are not included in this preview.
- Imported contour editing is vertex-based on the source axial slice. Freehand creation of new contours inside an imported ROI is not enabled.
- The supported source is a single classic CT series with consistent dimensions, orientation, pixel spacing and uniform slice spacing.
- The workstation does not repair missing DICOM references or silently resample mismatched geometry.

## Developer checks

From `tools/rtstruct-ui`, run:

```powershell
npm ci
npm test
npm run build
```

The tests include native-grid surface construction and geometry rejection cases. These software checks do not replace independent DICOM validation or scientific/dosimetric validation.

## Research-use notice

Use de-identified research data only. Medical Math is an educational/research prototype and must not be used for diagnosis, prescription, clinical treatment planning or dose delivery.