# Medical Math — Release Readiness

**Project ID:** MM-DEVJEET-2026  
**Product:** Browser-based educational and research workstation  
**Runtime:** GNU Octave 8.4.x, matRad 3.2.3, Node.js  
**Audit date:** 11 December 2026

## Current release position

The TG-119 photon workflow has been run successfully in the developer's local Octave/matRad environment. Research Support Tools batch PR #21 was merged into `main` on 11 December 2026 (merge commit `d3bb1f1d1c5bee0b3115bb8b08870a5591aa81cf`). The merge's GitHub backend and syntax checks passed. The developer reports that the latest research-support features work in the local browser.

Code presence, local functional acceptance and independent scientific validation are separate measures. This is not clinical commissioning or validation.

## Supported application scope

### Bundled planning
- TG-119 and bundled CORT datasets: photons / Generic / IPOPT / physical-dose optimization.
- Photon steering, dose influence calculation, fluence optimization, optional MLC sequencing/DAO, forward-dose verification and result export, subject to workflow configuration.

### Imported CT + RTSTRUCT planning
- Native matRad DICOM import for one CT series and one RTSTRUCT, followed by explicit TARGET/OAR/IGNORE review.
- Photon IMRT with SVDPB.
- Generic proton and carbon IMPT with HongPB, when required machine files and engine resources are installed.
- Per-structure objectives, hard dose constraints, beam/gantry/couch configuration, beamlet width, particle spot spacing, isocentre override, fractions and IPOPT options.
- Proton model candidates MCN/WED/CAR and carbon candidates LEM/MKM are conditional on the installed machine inventory and successful export of the required result fields.
- Photon LQ effect/BED use reviewed AlphaX/BetaX. Photon reference RBE is 1.0; photon variable-RBE optimization is not enabled.
- Physical dose, BED, effect, RBExDose, RBE, alpha and beta can be displayed where the selected workflow exports those quantities.

The imported workflow is experimental and separate from TG-119. It requires a genuine target contour and complete manually reviewed structure roles. Planning uses a working copy; the imported MAT file is retained.

### Imaging, analysis and research workspace
- CT/RTSTRUCT import and geometry/structure inspection; axial, sagittal and coronal reconstruction; ROI overlays; 3D CT volume.
- Separate RTDOSE import and geometry inspection, dose overlays, isodose contours and dose-profile inspection.
- DVHs, target/OAR metrics, custom D/V metrics, plan comparison, quality indicators, CSV/report export and 2D/3D calculated-dose viewers.
- Research sessions, presets, history and archived Octave output.
- Read-only matRad resource inventory.
- Same-grid arithmetic dose-preview sum for compatible separate additive research contributions only.
- Immutable machine-file staging with SHA-256 provenance and draft AlphaX/BetaX profiles.
- Optional synthetic photon 4D mode using matRad pull-DVF/DDM accumulation on the native CT grid.

The same-grid preview does not register images, warp dose, recalculate DVHs or perform general cross-geometry accumulation. Synthetic 4D is not measured motion, measured 4D CT or robust-motion optimization.

## Feature inventory audit

The original inventory has 156 retained entries; features 57 and 58 remain excluded. The audited workbook and [Feature Scope Audit](FEATURE_SCOPE_AUDIT.md) classify them as:

| Classification | Count |
|---|---:|
| Code path present in the current app or invoked matRad workflow | 152 |
| Partial, safe research-only base-data/profile management | 2 |
| MATLAB GUI — not part of the browser product | 1 |
| Optional Electron distribution — Windows installer acceptance pending | 1 |
| **Total** | **156** |

“Code path present” is not a claim that every upstream algorithm, machine/model combination or catalogue item has an independent end-to-end test. Features 148 and 149 provide non-destructive staging/draft profiles, not editing, calibration or commissioning. Feature 150 is out of scope because the product is a browser application. Feature 158 is optional for website delivery.

The overall project estimate remains **88% provisional**. It is a separate project-level estimate, not a percentage calculated from the 156 catalogue rows.

## Automated and manual verification

PR #21's merge commit passed both GitHub Actions checks: `backend-checks` and `syntax`. The developer reports that the latest Research Support batch works locally. Automated tests do not execute Octave dose calculations or certify scientific accuracy.

From `backend/` run:

~~~powershell
npm ci
npm run check
npm test
~~~

Then verify the local backend/frontend, TG-119 and CORT runs, imported photon/particle paths using suitable de-identified datasets, model-specific biology against independent research references, dose visualization/grid geometry, research-support tools, and optional synthetic 4D provenance. Run the Electron Windows installer check only if desktop distribution is required.

## Explicit limitations

- Imported planning is limited to Generic machine configurations.
- Biological model availability depends on installed machine data and exported result quantities.
- Particle IMPT uses pencil-beam spots; photon MLC sequencing/DAO are not used for particle plans.
- LET reporting, measured 4D CT, measured patient motion, robust-motion optimization and general deformable dose mapping are not enabled.
- Physical machine data editing/calibration/commissioning and biological kernel editing/commissioning are not provided.
- MATLAB desktop GUI support is not part of the browser application.
- Electron does not bundle GNU Octave.
- Medical Math is not a certified or clinically validated medical device. Use de-identified research data only. Do not use it for diagnosis, prescription, clinical planning, treatment decisions or dose delivery. Independent scientific and dosimetric validation is required before clinical interpretation.

## Deployment boundary

The current backend is local-first, binds to loopback and has no user authentication. Do not expose it directly to the public internet. See [Deployment Readiness](DEPLOYMENT_READINESS.md).
