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

The feature branch expands the **browser website**. Electron remains optional and is not part of the deployable website target.

- Read-only matRad resource inspection reports loadable machine files, dose engines, steering generators, biological model availability and per-machine provided/required quantities.
- A guarded same-grid arithmetic dose-preview sum is available for compatible saved non-patient-specific additive research contributions only. It is not a DVF registration or matRad phase-dose calculation.
- Completed/failed Octave logs can be viewed in-page, copied and downloaded; output is archived with each local run.
- The local browser launcher and static frontend server provide loopback-only access and local start/stop controls.
- Imported CT + RTSTRUCT planning supports Generic photon IMRT (SVDPB) and Generic proton/carbon IMPT (HongPB). The imported plan accepts a biological model and an optimization quantity from matRad 3.2.3. Particle models are shown only when the selected installed machine file reports the required quantities. Proton candidate models include MCN/WED/CAR; carbon candidate models include LEM/MKM. This is a code path, not machine commissioning.
- Photon LQ optimization supports effect and BED using per-structure AlphaX/BetaX; photon RBExDose optimization is explicitly rejected because the photon reference RBE is 1.0. Particle RBE/effect/BED/alpha/beta outputs are exported only when matRad creates those fields for the selected compatible model.
- Treatment Analysis can select physical dose, BED/EQD2, effect, RBExDose, RBE, alpha and beta curves when the output quantity exists in the result JSON. Calculated 2D MPR and 3D volume viewers can switch to exported biological volumes, retaining their declared units and keeping target-D95 display normalization restricted to physical dose.
- The base-data manager stages an installed machine MAT file as a separate immutable copy with SHA-256 and a manifest. It does not replace the installed source file or make staged data active in matRad.
- The biological profile manager stores named draft tissue AlphaX/BetaX profiles and can populate exact matching structure fields in the imported-structure review. Profiles do not edit the matRad biological kernel library and are not commissioned.

These additions are implemented in the branch and covered by Node/source-contract tests and JS syntax checks. The new Octave/biological workflows still need local end-to-end execution and independent reference checks before runtime acceptance.


## Implemented but requiring local acceptance by scenario

The following paths require a separate execution/browser check for each option before they should be marked as runtime-verified:

- CORT Prostate, CORT Liver and CORT Head-and-Neck dataset runs.
- Imported CT photon planning using a de-identified dataset with a genuine target contour.
- Advanced objective combinations and hard dose constraints on imported CT.
- Manual isocentre overrides.
- Optional independent forward-dose verification.
- Optional DAO and different MLC stratification settings.
- Generic proton IMPT and Generic carbon IMPT separately, using a de-identified target-containing CT + RTSTRUCT.
- Proton biological model runs (only for models and required quantities reported compatible by the installed Generic proton machine file).
- Carbon biological model runs (only for models and required quantities reported compatible by the installed Generic carbon machine file).
- Photon LQ effect/BED optimization with positive AlphaX/BetaX on every TARGET/OAR; compare the output to an independent LQ reference.
- 2D/3D biological visualizations for effect, RBExDose, RBE, alpha, beta and BED when present in the exported result.
- Base-data staging: stage a machine file, verify its SHA-256, delete the staged copy, and confirm the installed source file is unchanged.
- Biological profile manager: save a profile, apply it to exact matching structure names, verify the AlphaX/BetaX form fields, then save the structure-role review.
- 3D calculated-dose viewing against a completed local calculation.
- RTDOSE geometry validation and display using the intended datasets.

The standard TG-119 workflow being confirmed does not automatically validate these separate branches.

## Explicitly unavailable or out of scope in the current runtime

The following catalogue capabilities remain disabled until their machine data, engine path, algorithms, tests and validation evidence exist:

- Particle physical-dose and selected biological model paths are code-present for Generic proton/carbon imported cases; local Octave acceptance for each mode/model combination is pending. Other particle machines and commissioning are unsupported.
- Variable-RBE/LET outputs are model-specific and only enabled when the selected matRad model and machine quantities are compatible. No claim is made that every model in the global matRad registry works with Generic machine data.
- Editable/commissionable physical machine base-data and biological kernel-data authoring remain unsupported. The new manager stages immutable file copies and separate biological parameter profiles only; neither is installed as commissioned machine data.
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
