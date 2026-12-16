# Native CT + RTSTRUCT import integrity checks

## Scope

The native DICOM import workflow uses matRad's `matRad_DicomImporter` to convert one classic CT series and one matching RT Structure Set into matRad's native `ct` and `cst` structures. This document describes the additional integrity checks performed after matRad conversion and before the research dataset is saved.

These checks do not establish clinical suitability or replace independent DICOM validation.

## CT grid checks

Before writing `patient_data.mat`, the importer verifies:

- The CT voxel volume is non-empty and three-dimensional.
- CT voxel spacing `x/y/z` is finite and strictly positive.
- The patient-coordinate vectors `ct.x`, `ct.y`, and `ct.z` are finite.
- Coordinate-vector lengths agree with the native voxel-grid dimensions (matRad array order: rows, columns, slices).
- The patient-space origin can be read from the first coordinate on each axis.

No resampling, axis reordering, coordinate correction, or interpolation is performed by these checks.

## Structure-mask checks

For every matRad structure row, the importer verifies:

- ROI name is non-empty and unique.
- Exactly one supported 3D mask is present for the single imported CT volume.
- Every non-empty mask is a real numeric vector of finite integer linear indices.
- Every index lies within the imported CT voxel grid.
- A mask contains no duplicate voxel indices.

Empty masks are retained in the import summary and explicitly identified. They are not silently populated or removed. A TARGET role still requires a non-empty mask before planning.

## Import summary additions

A successful import summary now includes:

- `ct.voxelCount`
- `ct.geometryValidated`
- `ct.coordinateSystem`
- `structureMasksValidated`
- `nonEmptyStructureCount`
- Per-structure `empty` flag

The existing dimensions, spacing, origin, slice count, ROI names, voxel counts and physical volumes remain available to the UI.

## Required local verification

Run on the Windows workstation with the same Octave and matRad setup used for the import:

1. Import the original CT DICOM series and its matching RTSTRUCT through Medical Math.
2. Confirm the import completes and the summary reports `geometryValidated: true` and `structureMasksValidated: true`.
3. Confirm dimensions and slice count match the known CT dataset.
4. Confirm every expected ROI appears once and inspect its non-empty/empty state.
5. Confirm the original `patient_data.mat` remains unchanged when later planning runs; planning operates on a working copy.

If an import fails one of these checks, preserve the original DICOM inputs and logs. Do not bypass the validation or manually alter the coordinates to force an import.

## Limitation

The summary's coordinate-system label describes matRad's patient-coordinate mapping; it is not a formal proof that every imported voxel is anatomically correct. Continue to use the independent 3D Slicer review and research-only safeguards.