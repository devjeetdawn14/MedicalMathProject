# Medical Math — Release Readiness

**Project ID:** MM-DEVJEET-2026  
**Product type:** Browser-based educational and research prototype (current runtime is local-first)  
**Runtime:** GNU Octave 8.4.0, matRad 3.2.3, Node.js, browser frontend

## Release position

Medical Math has a working photon-based research workflow and a substantial browser imaging and analysis interface. The developer has confirmed that the standard local matRad calculation works after correcting the MatRad_Config.matRadRoot property check.

This is not a clinically commissioned or validated treatment-planning system. "Implemented" means application code is present; it does not mean an algorithm is clinically commissioned or safe for treatment decisions.

## Supported application scope

The current calculation API supports two separate research calculation paths:

- Bundled planning: photons / Generic / IPOPT / physicalDose for TG-119 and the bundled CORT datasets.
- Imported CT + RTSTRUCT planning: photon IMRT with SVDPB, or Generic proton/carbon IMPT with HongPB; all use IPOPT and physical-dose optimization.
- Particle IMPT uses lateral beamlet width plus longitudinal energy-layer spot spacing. Particle MLC sequencing and DAO are not applicable and are rejected.
- RBE-weighted dose, LET reporting, variable-RBE models and biological-effect optimization remain disabled.
- The imported-case workflow keeps explicit TARGET/OAR/IGNORE review, target-directed objectives and OAR objective/constraint safeguards.

The browser application includes CT and RTSTRUCT import, CT multiplanar views, ROI review and overlays, a 3D CT volume view, a separate RTDOSE import/geometry inspection workflow, treatment analysis, DVH and D_x/V_x tools, saved research cases, calculation history, and 3D calculated-dose visualization.

The imported CT + RTSTRUCT planning route is experimental. It requires a non-empty, correctly identified target contour, explicit TARGET/OAR/IGNORE review, target-directed objectives and OAR control. The original imported MAT file is retained; planning uses an in-memory working copy. The existing LCTSC sample described in the feature tracker has no target contour and must not be used to bypass the target safeguards.

## Recent merged functionality

The following work is present on main:

- PR #15: display-only Target D95 dose scaling/reference.
- PR #16: configurable MLC stratification levels.
- PR #17: TG-119 and CORT dataset selection.
- PR #18: interactive 3D calculated-dose visualization.

The Target D95 control changes the display reference only. It does not rescale the exported physical-dose calculation or alter the optimization result.

## Proposed website research-support batch (draft PR #21)

The feature branch adds read-only matRad resource inspection, a restricted same-grid preview-dose sum, in-page Octave output copy/download, local browser launch scripts, and research-only extensions to the imported-CT workflow.

- Resource inspection loads available machine files and asks matRad which dose engines, steering generators and biological models pass its metadata checks. This is discovery only; it does not run particle plans, commission machine data or manage physical/biological base data.
- Same-grid dose-preview sum adds compatible non-patient-specific previews only when dataset, CT-grid dimensions and coordinate axes match. It is an arithmetic display helper and does not perform phase-based DVF accumulation or recalculate DVHs.
- Generic proton/carbon IMPT has been added for imported CT + RTSTRUCT cases using the pinned matRad 3.2.3 Generic machine files, HongPB analytical particle pencil-beam engine, IPOPT and physical-dose optimization only. Lateral spot spacing and longitudinal energy-layer spacing are configurable. Particle MLC sequencing and DAO are rejected. Generic base data are not commissioned machine data; each particle mode still needs local Octave end-to-end acceptance on a de-identified target-containing case.
- Optional synthetic 4D imported-CT mode uses matRad's `matRad_addMovement`, pull deformation fields, `matRad_multScen` and `matRad_calc4dDose(...,'DDM')`. The present implementation uses a nominal photon fluence optimization and uniformly distributes optimized beamlet weights over synthetic motion phases. It is not robust-motion optimization, measured patient motion, a measured 4D CT workflow or clinical deformable-dose validation. Its preview is on the native CT grid and covers only the union of reviewed TARGET/OAR structure masks. Local Octave acceptance is pending.
- Optional BED/EQD2 display transforms the physical-dose DVH using the reviewed per-structure AlphaX/BetaX values. Mean BED/EQD2 is derived by integrating the transformed cumulative DVH. It is an LQ research post-processing calculation, not variable RBE, RBE-weighted dose calculation or biological-effect optimization. It needs local comparison against a trusted reference before being marked verified.
- The Electron shell remains optional development packaging. The product acceptance target is the browser website; Electron packaging is not required for website completion.

These additions are code-present on a draft PR and must not be marked runtime-verified until local Octave acceptance completes.


## Implemented but requiring local acceptance by scenario

The following paths require a separate execution/browser check for each option before they should be marked as runtime-verified:

- CORT Prostate, CORT Liver and CORT Head-and-Neck dataset runs.
- Imported CT photon planning using a de-identified dataset with a genuine target contour.
- Advanced objective combinations and hard dose constraints on imported CT.
- Manual isocentre overrides.
- Optional independent forward-dose verification.
- Optional DAO and different MLC stratification settings.
- 3D calculated-dose viewing against a completed local calculation.
- RTDOSE geometry validation and display using the intended datasets.

The standard TG-119 workflow being confirmed does not automatically validate these separate branches.

## Explicitly unavailable or out of scope in the current runtime

The following catalogue capabilities remain disabled until their machine data, engine path, algorithms, tests and validation evidence exist:

- Proton/carbon Generic physical-dose IMPT code is present for imported CT + RTSTRUCT research cases, but full local acceptance on a target-containing dataset is pending. Other particle machines and commissioning are unsupported.
- Variable RBE models, alpha/beta spatial distributions, LET reporting, RBE-weighted dose calculation/optimization and biological-effect optimization. BED/EQD2 are separate LQ post-processing only.
- Robust motion optimization, measured 4D CT import and measured patient DVF registration. The optional synthetic 4D research calculation is not a replacement for these.
- Editable/commissionable physical or biological machine-base-data management.
- MATLAB desktop GUI; the main interface is a browser website using GNU Octave.
- Clinical commissioning, treatment planning validation and actual treatment use.

The feature inventory intentionally excludes features 57 and 58 as previously specified.

## Automated checks

From the backend directory:

~~~powershell
npm ci
npm run check
npm test
~~~

- npm run check performs Node syntax checks on the backend and browser JavaScript modules.
- npm test runs deterministic API configuration tests, same-grid dose-preview validation, local frontend-server/path-safety tests, Octave/matRad desktop-runtime preflight tests, and backend host/CORS boundary tests.
- GitHub Actions runs these checks on pushes to the final-stabilization branch and pull requests targeting main.

These checks do not execute Octave, calculate dose, validate machine commissioning data or certify clinical behaviour.

## Local acceptance checklist

1. Run npm ci, npm run check and npm test in backend.
2. Start the backend and confirm http://localhost:5000 responds.
3. Execute the TG-119 benchmark and confirm the latest result and calculation log are archived.
4. Test each CORT dataset individually; record the selected dataset and result.
5. Test imported CT planning only with a de-identified research dataset containing a genuine target contour and manually reviewed OARs.
6. Verify the 2D/3D dose displays using a completed calculation and inspect the dose-grid geometry and exported values.
7. Treat optional DAO and independent forward-dose checks as separate test cases.
8. On the research-support branch, call GET /api/matrad/resources and inspect each machine's load status, dose engines, steering generators and compatible biological model metadata.
9. Test the execution output panel's copy/download actions using a successful and a deliberately rejected calculation request.
10. Test the PowerShell launcher with ports 5000/8080 free, then verify the stop script only stops the PIDs it started.
11. With a de-identified imported CT + RTSTRUCT case that contains a real target contour, run the standard imported photon plan, then run the optional synthetic 4D mode separately and inspect its completion log plus native-CT-grid 4D preview. Record the output-grid dimensions and the covered ROI mask domain.
12. Enter valid AlphaX/BetaX values for at least one TARGET and one OAR, rerun/import a result, compare the displayed BED/EQD2 values with an independent LQ reference calculation, and confirm structures without parameters are omitted.
13. Verify the same browser workflow in the normal browser frontend. Electron packaging is optional and not part of website acceptance.

Do not use this application for diagnosis, prescription, clinical treatment planning, treatment decisions or dose delivery. Use only de-identified research data. Independent scientific and dosimetric validation is required before any clinical interpretation.
