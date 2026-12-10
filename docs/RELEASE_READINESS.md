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

- Proton and carbon-ion radiotherapy planning and machine base data.
- Particle spot generation/spacing, particle dose-influence matrices, particle pencil-beam calculation and particle fluence optimization.
- Biological-effect, BED/RBE and alpha/beta distribution calculations or their optimization/visualization.
- Machine models other than Generic and optimizers other than IPOPT.
- A MATLAB desktop GUI. The product uses its own browser interface and GNU Octave backend.
- A packaged standalone desktop installer.
- Deformable dose accumulation or dose summation across different geometries. The application does not perform image registration or dose warping.

The feature inventory intentionally excludes features 57 and 58 as previously specified. Excluding those entries does not imply that other particle or biological features are supported.

## Automated checks

From the backend directory:

~~~powershell
npm ci
npm run check
npm test
~~~

- npm run check performs Node syntax checks on the backend and browser JavaScript modules.
- npm test runs deterministic API configuration-validation tests, including photon-mode restrictions, dataset allowlisting, target/OAR role validation, objective/constraint validation and a regression test for matRad root-property handling.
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

Do not use this application for diagnosis, prescription, clinical treatment planning, treatment decisions or dose delivery. Use only de-identified research data. Independent scientific and dosimetric validation is required before any clinical interpretation.
