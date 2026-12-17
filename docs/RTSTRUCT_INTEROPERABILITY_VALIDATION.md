# RTSTRUCT interoperability validation protocol

## Status and scope

This protocol is for independent, manual interoperability review of RTSTRUCT files exported by the Medical Math research workstation. The browser's `dicom-parser` round-trip checks are internal structural checks; they are not a substitute for an independent DICOM IOD validator or clinical-system acceptance testing.

Supported input scope for this workstation is classic single-frame CT with one Study, one Series, and one Frame of Reference. The workstation does not silently resample images or repair missing references.

## Required free tools

- 3D Slicer (open source): https://www.slicer.org/
- Optional independent command-line DICOM checks: DCMTK (open source): https://dcmtk.org/

Use a de-identified test study. Do not upload identifiable patient data to public services.

## Test procedure in 3D Slicer

1. Start a clean 3D Slicer session.
2. Open the **DICOM** module and import the original CT DICOM folder into the local DICOM database.
3. Load the CT series and confirm the expected study and series are shown.
4. Load `medical-math-rtstruct.dcm` from the workstation using the DICOM browser or drag-and-drop.
5. Confirm that the segmentation/RT structure object is associated with the same CT study and Frame of Reference. If Slicer reports a geometry mismatch, stop; do not use a manual transform to conceal it.
6. Show the CT and each imported structure. Compare axial slices at:
   - every manually painted keyframe;
   - at least two intermediate slices created by interpolation;
   - the first and last slice containing a contour;
   - slices immediately outside the interpolated keyframe interval.
7. Check the contour location against the CT anatomy. Inspect the axial, coronal, and sagittal views. Confirm no left-right, anterior-posterior, or superior-inferior shift, flip, scale change, or unexpected contour outside the intended interval.
8. Inspect every ROI name and color. Confirm no structure is missing, duplicated, or unexpectedly empty.
9. Save a Slicer scene only if needed for reproducibility; do not overwrite the original CT or RTSTRUCT.

## Acceptance checklist

Record each item as Pass, Fail, or Not applicable.

| Check | Acceptance condition |
|---|---|
| DICOM load | Slicer loads the RTSTRUCT without a parse/import error |
| Study association | RTSTRUCT is associated with the intended source CT study |
| Frame of Reference | Slicer reports/uses the same patient coordinate frame; no manual transform is needed |
| ROI inventory | ROI names and count match the workstation export |
| Axial geometry | Contours align with anatomy on keyframe and intermediate slices |
| Orthogonal geometry | Coronal and sagittal review shows no axis flip or displacement |
| Interpolation extent | Derived contours occur only between manual keyframes |
| Source references | Contours are associated with the intended CT series/images |
| Visual integrity | No unexpected gaps, spikes, self-intersections, or missing regions |

A failed check means the export is not accepted for the next integration stage. Preserve the source CT, exported RTSTRUCT, screenshots, and the exact workstation commit for investigation.

## Optional DCMTK inspection

After installing DCMTK, run the following in PowerShell from the folder containing the exported file:

```powershell
dcmdump .\medical-math-rtstruct.dcm > .\medical-math-rtstruct-dump.txt
```

Review at minimum:
- SOP Class UID (RT Structure Set Storage: `1.2.840.10008.5.1.4.1.1.481.3`)
- SOP Instance UID and file-meta Media Storage SOP Instance UID agreement
- Modality `RTSTRUCT`
- Study Instance UID
- Referenced Frame of Reference, Study, Series, and CT SOP Instance UIDs
- Structure Set ROI, ROI Contour, and RT ROI Observation sequences
- Contour Geometric Type, Number of Contour Points, Contour Data, and Contour Image Sequence

`dcmdump` is a dump/inspection tool; successful output alone does not certify full RTSTRUCT IOD conformance. Use an actual IOD validator where available and record its version and complete report.

## Validation record template

- Workstation feature-branch commit:
- Test dataset identifier (de-identified):
- CT series description / slice count:
- Exported RTSTRUCT filename and SHA-256:
- 3D Slicer version:
- DCMTK version (if used):
- ROI count:
- Manual keyframe slices reviewed:
- Interpolated slices reviewed:
- Result for each acceptance item:
- Issues / screenshots:
- Reviewer and date:

## Research-use limitation

Passing this protocol demonstrates only that the tested file could be loaded and visually reviewed in the tested software/version with the selected test dataset. It does not establish full DICOM conformance, clinical suitability, contour correctness, treatment-planning-system compatibility, or dosimetric validity. This workstation remains an educational/research prototype and is not for clinical treatment decisions.
