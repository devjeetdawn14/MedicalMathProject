# RTSTRUCT contour interpolation

## Purpose

The workstation can optionally generate intermediate 2D masks between manually painted axial keyframes for one selected structure. It uses signed in-plane distance fields and the physical row/column pixel spacing to estimate the contour shape on existing CT slices.

## Use

1. Load the original CT DICOM folder.
2. Add or select a structure.
3. Paint the structure on at least two different axial source slices. These manually painted slices are the interpolation keyframes.
4. Select **Interpolate between segmented slices** in the Structures panel.
5. Review the generated masks in the axial and orthogonal views.
6. Calculate volume/statistics if needed, then export the RTSTRUCT after reviewing every generated slice.
7. Disable interpolation to return to the manually painted masks only.

The interpolation setting is stored in the local segmentation session. No CT or segmentation data is uploaded by this feature.

## Geometry and safety constraints

- Generated masks are placed only on existing CT slices between manual keyframes.
- Original CT matrix dimensions, pixel spacing, orientation, slice order, and uniform slice spacing are checked.
- Inconsistent geometry, duplicate/reversed slice positions, and nonuniform slice spacing are rejected.
- No CT resampling, slice creation, or patient-coordinate transform is performed.
- Interpolation is a derived estimate, not a clinician-approved contour. It must be visually reviewed and independently validated before research calculations.
- The exported RTSTRUCT remains a classic RT Structure Set referencing the original CT SOP Instance UIDs.
- This feature is for educational/research use only and is not validated for clinical treatment planning.

## Algorithm

For each pair of consecutive manually painted keyframes, the implementation calculates signed in-plane distance fields using physical pixel spacing. It linearly blends the fields by the relative slice index and thresholds at zero to produce each intermediate binary mask. The keyframe masks are not modified. Interpolation is recomputed from the original editable strokes whenever the structure is rasterized, so subsequent edits are reflected in the derived result.

## Validation

Automated tests cover keyframe gap filling, preservation of keyframes, no extrapolation outside keyframes, adjacent/single keyframes, anisotropic in-plane spacing, malformed masks, and inconsistent geometry. Run the workstation test and build commands from `tools/rtstruct-ui`:

```powershell
npm ci
npm test
npm run build
```
