# Medical Math — Release Readiness

**Project ID:** MM-DEVJEET-2026  
**Product type:** Local educational and research prototype  
**Runtime:** GNU Octave 8.4.0, matRad 3.2.3, Node.js, browser frontend

## Release position

Medical Math has a working photon-based research workflow and a substantial browser imaging and analysis interface. The developer has confirmed that the standard local matRad calculation works after correcting the MatRad_Config.matRadRoot property check.

This is not a clinically commissioned or validated treatment-planning system. "Implemented" means application code is present; it does not mean an algorithm is clinically commissioned or safe for treatment decisions.

## Supported application scope

The current calculation API deliberately constrains planning to:

- Radiation mode: photons.
- Machine: Generic.
- Optimizer: IPOPT.
- Optimization quantity: physical dose.
- Bundled datasets: TG-119, CORT Prostate, CORT Liver and CORT Head and Neck.
- Photon workflow stages: steering generation, dose-influence calculation, fluence optimization, optional MLC sequencing, optional DAO, plan analysis and result export.

The browser application includes CT and RTSTRUCT import, CT multiplanar views, ROI review and overlays, a 3D CT volume view, a separate RTDOSE import/geometry inspection workflow, treatment analysis, DVH and D_x/V_x tools, saved research cases, calculation history, and 3D calculated-dose visualization.

The imported CT + RTSTRUCT planning route is experimental. It requires a non-empty, correctly identified target contour, explicit TARGET/OAR/IGNORE review, target-directed objectives and OAR control. The original imported MAT file is retained; planning uses an in-memory working copy. The existing LCTSC sample described in the feature tracker has no target contour and must not be used to bypass the target safeguards.

## Recent merged functionality

The following work is present on main:

- PR #15: display-only Target D95 dose scaling/reference.
- PR #16: configurable MLC stratification levels.
- PR #17: TG-119 and CORT dataset selection.
- PR #18: interactive 3D calculated-dose visualization.

The Target D95 control changes the display reference only. It does not rescale the exported physical-dose calculation or alter the optimization result.

## Proposed research-support batch (draft PR #21)

The feature branch adds a read-only matRad resource inventory, same-grid preview-dose arithmetic, an in-page Octave output panel with copy/download actions, local PowerShell launchers, and an experimental Electron desktop shell.

- Resource inspection loads each available machine file and asks matRad which dose engines, steering generators and biological models pass its metadata availability checks. This is discovery only; it does not run a particle or biological calculation, commission machine data, or edit physical/biological base data.
- Same-grid dose sum converts each selected non-patient-specific per-fraction preview to complete-course Gy and adds voxel values only when dataset, CT-grid dimensions and coordinate axes match. This is a limited visualization helper, not the matRad DVF-based 4D dose-accumulation workflow. It does not recalculate structure DVHs or metrics.
- The Electron shell provides a desktop window and Windows NSIS packaging configuration. GNU Octave 8.4.x is a separately installed prerequisite; the installer does not bundle the Octave runtime. The packaged matRad source is copied to a writable per-user directory on first launch.
- These additions have passed 44 Node tests and the GitHub Actions syntax/test workflows. Windows/Octave resource-inventory, launcher and Electron startup/installer acceptance remain pending.

This batch is in a draft pull request and is not yet merged into main.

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

The following catalogue capabilities must not be exposed as enabled planning options unless the required data, engine support and test evidence are added:

- Proton and carbon-ion radiotherapy planning, even where a source file or machine file is discoverable. Their end-to-end steering, dose-engine, optimization and exported-result paths are not enabled in the Medical Math API.
- Editable/commissionable physical machine-base-data management. The draft branch contains read-only inventory only.
- Particle spot generation/spacing, particle dose-influence matrices, particle pencil-beam calculation and particle fluence optimization.
- Biological-effect, BED/RBE and alpha/beta distribution calculations or their optimization/visualization. The draft branch inventories biological-model metadata and per-machine quantity compatibility only; it does not enable these calculation paths or manage/validate biological base data.
- Machine models other than Generic and optimizers other than IPOPT.
- A MATLAB desktop GUI. The product uses its own browser interface and GNU Octave backend.
- Clinical/full 4D dose accumulation, dose warping, image registration, or deformable dose mapping. The same-grid preview sum in the draft branch is not a substitute for these functions.

The feature inventory intentionally excludes features 57 and 58 as previously specified. Excluding those entries does not imply that other particle or biological features are supported.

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
11. Build and launch the Windows Electron package on a Windows x64 machine with GNU Octave 8.4.x installed; verify the writable matRad copy under Electron userData.

Do not use this application for diagnosis, prescription, clinical treatment planning, treatment decisions or dose delivery. Use only de-identified research data. Independent scientific and dosimetric validation is required before any clinical interpretation.
