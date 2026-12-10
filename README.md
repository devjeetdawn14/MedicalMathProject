# Medical Math

**A web-based medical computing and radiotherapy research platform integrating GNU Octave and matRad.**

Medical Math is an educational and research-oriented prototype for exploring medical imaging, photon treatment-planning workflows, dose visualization and quantitative radiotherapy analysis.

> **Project status:** Under development  
> **Project type:** Educational / research prototype  
> **Project ID:** MM-DEVJEET-2026

## Current application modules

- **CT imaging:** Browser-side DICOM CT folder import, slice navigation, window/level, zoom and patient-space geometry.
- **RT Structure Sets:** RTSTRUCT parsing, contour overlays, ROI visibility controls and structure inspection.
- **Multiplanar reconstruction:** Axial, coronal and sagittal CT review, synchronized crosshairs and LPS coordinate readout, plus an interactive WebGL2 3D CT volume renderer with rotation, zoom and window/level controls.
- **RT Dose visualization:** Browser-side RTDOSE import, geometry checks, dose overlays, isodose contours and dose profiles.
- **Photon planning configuration:** Select the bundled TG-119 benchmark or matRad CORT Prostate, Liver and Head-and-Neck datasets. The selected native CT/structure set is loaded from the pinned matRad 3.2.3 installation; its bundled objectives are retained unless advanced structure objectives are supplied. Photon planning also supports configurable fractions, gantry/couch angles, beamlet width, dose-grid resolution, explicit SVD photon pencil-beam dose engine, automatic or manually overridden LPS isocentre, IPOPT iteration limit and convergence tolerance, MLC sequencing, DAO, and an optional independent forward-dose verification pass from optimized fluence weights.
- **Imported CT research planning (experimental):** Imported CT + RTSTRUCT planning with explicit TARGET/OAR/IGNORE review, named-target safeguards, structure-specific objectives, hard dose constraints and manual isocentre override. The imported-case workflow supports photon IMRT (SVDPB) and Generic proton/carbon IMPT (HongPB), with IPOPT. Particle biological models (MCN/WED/CAR for protons and LEM/MKM for carbon) are only selectable when matRad's installed machine inventory reports the required quantities. Optimization quantities include physicalDose and model-derived effect/RBExDose/BED where supported. Photon effect/BED optimization uses the reviewed per-structure AlphaX/BetaX values; photon RBE is the reference value 1.0 and photon RBExDose optimization is disabled. Particle modes use configurable lateral/longitudinal spot spacing; MLC sequencing and DAO are disabled. Generic machine data are research defaults, not commissioned. An optional independent forward-dose pass is available. The optional synthetic 4D photon path uses matRad pull-DVF generation and DDM dose accumulation on the native CT grid; it uses uniform phase weighting, is not measured 4D CT or robust-motion optimization, and previews only the union of reviewed TARGET/OAR masks. The source imported MAT file is not overwritten.
- **Saved research cases:** De-identified local case labels, saved import sessions, reopening of imported cases and restoration of stored analysis results.
- **Treatment analysis:** DVH display, physical-dose statistics and quality indicators, custom Dₓ/Vₓ evaluation, full cumulative DVH-curve CSV export, target/OAR dose summaries, interactive axial/coronal/sagittal and WebGL2 3D dose views, display-only Target D95 scaling, session history, saved presets, run logs and saved-plan comparison. For imported structures with user-supplied positive AlphaX/BetaX values, the browser can derive research-only LQ BED and EQD2 DVH curves and metrics from the physical-dose DVH. This is not variable-RBE modelling or biological-effect optimization.
- **Research workspace:** Local sessions, planning presets and calculation history stored by the backend; captured Octave output can be copied or downloaded from the in-page execution panel.
- **Research support tools:** Read-only inventory of installed matRad machine files, discoverable dose engines, steering generators and biological model compatibility. A restricted same-grid arithmetic dose-preview sum is available for separate additive, non-patient-specific research contributions only; it does not perform DVF registration, phase-dose calculation or recalculate DVHs. The separate imported-CT synthetic 4D workflow uses matRad's own movement/DVF and dose accumulation functions.
- **Desktop packaging (experimental):** Windows Electron shell with local-only frontend/API servers, a writable matRad source copy and startup checks for a separately installed GNU Octave 8.4.x runtime.

GNU Octave and matRad support two separate calculation paths: the TG-119 demonstration workflow and an experimental imported CT + RTSTRUCT research workflow. The imported-case path has not completed end-to-end validation on a target-containing dataset.

## Important workflow boundary

The browser CT/RTSTRUCT importer and the TG-119 benchmark remain separate workflows. Loading a CT or RTSTRUCT does **not** change the TG-119 calculation input. Imported-case planning is a distinct experimental workflow and requires a real target-containing dataset plus manually reviewed TARGET and OAR roles. The RTDOSE visualization module is also a separate DICOM inspection workflow; the synthetic aligned RTDOSE sample used during testing is not a clinical plan result.

Do not interpret the current application as a patient-specific, clinically commissioned treatment-planning system.

## Technology stack

| Layer | Technology |
|---|---|
| Frontend | HTML, CSS, JavaScript |
| DICOM parsing in browser | dicom-parser |
| Backend | Node.js, Express |
| Computational engine | GNU Octave 8.4.0 |
| Radiotherapy framework | matRad 3.2.3 (Git submodule) |
| Optimization | IPOPT |
| Version control | Git and GitHub |

## Repository structure

```text
MedicalMathProject/
├── backend/
│   ├── routes/
│   │   ├── matrad.js
│   │   └── dicom.js
│   ├── services/
│   │   ├── octave.js
│   │   ├── dicom-sessions.js
│   │   ├── patient-plan-config.js
│   │   └── workspace-store.js
│   ├── workflows/
│   │   ├── matRad_batch.m
│   │   ├── matRad_patient_batch.m
│   │   ├── import_patient_dicom.m
│   │   └── export_results.m
│   ├── package.json
│   └── server.js
├── docs/
│   ├── architecture.md
│   └── MedicalMath_matRad_Feature_Tracker.xlsx
├── frontend/
│   ├── index.html
│   ├── style.css
│   ├── script.js
│   ├── matrad-reference.js
│   ├── planning-objectives.js
│   ├── planning-objectives.css
│   ├── planning-constraints.js
│   ├── patient-cases.js
│   ├── dose-import.js
│   ├── dose-import.css
│   ├── plan-dose-viewer.js
│   ├── plan-dose-viewer.css
│   ├── volume3d-viewer.js
│   ├── volume3d-viewer.css
│   ├── treatment-analysis.js
│   ├── treatment-analysis.css
│   ├── app-shell.css
│   └── data/
├── matRad/                  # pinned upstream Git submodule
├── .gitmodules
└── README.md
```

## Requirements

- Git with submodule support.
- Node.js LTS and npm.
- GNU Octave 8.4.0.
- matRad 3.2.3, retrieved through the configured Git submodule.
- An Octave environment with the matRad-required dependencies. The DICOM importer requires the Octave Forge DICOM package.

The browser loads dicom-parser from a CDN, so the frontend needs network access to retrieve that library unless it is separately hosted locally.

## Setup on Windows

### 1. Clone the project with its matRad submodule

```powershell
git clone --recurse-submodules https://github.com/devjeetdawn14/MedicalMathProject.git
Set-Location MedicalMathProject
```

If the project was cloned without submodules:

```powershell
git submodule update --init --recursive
```

### 2. Install backend dependencies

```powershell
Set-Location .\backend
npm ci
```

### 3. Configure GNU Octave

The default Octave executable path in the backend is:

```text
C:\Program Files\GNU Octave\Octave-8.4.0\mingw64\bin\octave.exe
```

If Octave is installed elsewhere, set the environment variable before starting the backend:

```powershell
$env:OCTAVE_PATH = "C:\Path\To\Octave\bin\octave.exe"
```

Check that Octave starts from PowerShell and that the required matRad dependencies are installed before running a calculation.

### 4. Start the backend

Open a PowerShell terminal:

```powershell
Set-Location C:\MedicalMathProject\backend
node server.js
```

The API listens on `http://localhost:5000`.

### 5. Start the frontend and same-origin API proxy

Open a second PowerShell terminal:

```powershell
Set-Location C:\MedicalMathProject
node scripts\frontend-server.js
```

Open `http://localhost:8080` in your browser.

Use the project frontend server rather than a generic static server: it serves the UI and proxies browser `/api/*` requests to the backend on loopback. Keep both terminals open while using the application.

For the local one-click browser launcher, run `Start-MedicalMath.bat` from the project root. It starts the backend and a loopback-only static frontend server, performs health checks, and opens the browser. Use `scripts/Stop-MedicalMath.ps1` to stop only the processes it recorded.

## Tracked matRad workflow scripts

matRad excludes its `userdata/` directory from version control. To keep the Medical Math-specific batch and exporter scripts reproducible, their source files are stored in:

- `backend/workflows/matRad_batch.m`
- `backend/workflows/export_results.m`

Before each calculation, the backend copies these tracked files into:

`matRad/userdata/scripts/`

The planning configuration is written to the same runtime scripts directory. Numerical and JSON exports are written under `matRad/userdata/scripts/exports/`. These are runtime artifacts and are not source-controlled.

## Main API routes

| Method | Route | Purpose |
|---|---|---|
| GET | `/` | Backend health check |
| GET | `/api/matrad/status` | Supported planning configuration |
| GET | `/api/matrad/progress` | Current execution stage and elapsed time |
| POST | `/api/matrad/run` | Execute the configured TG-119 matRad workflow |
| GET | `/api/matrad/results` | Read the latest exported results |
| GET | `/api/matrad/resources` | Read-only inventory of matRad machine, dose-engine, steering-generator and biological-model availability |
| GET / POST | `/api/matrad/workspace/sessions` | List or create research sessions |
| GET / POST | `/api/matrad/workspace/presets` | List or save planning presets |
| DELETE | `/api/matrad/workspace/presets/:id` | Delete a planning preset |
| GET | `/api/matrad/workspace/history` | List calculation history |
| GET | `/api/matrad/workspace/history/:id/results` | Load a saved result snapshot |
| GET | `/api/matrad/workspace/history/:id/logs` | Read a saved execution log |

Workspace records are stored locally under `backend/data/workspace/` and are excluded from Git.


## Experimental Windows desktop application

The repository includes an Electron wrapper for the same local research workstation. It is an optional desktop shell; it does not replace GNU Octave or the matRad computation engine.

Requirements: Windows x64, Node.js/npm for building, GNU Octave 8.4.x installed locally, and the matRad submodule. The installer bundles the application and matRad source but **does not bundle GNU Octave**. At launch, the app checks the Octave executable and copies matRad source into Electron's writable user-data folder, leaving matRad's generated `userdata/` results outside the packaged application.

Development from the repository root:

~~~powershell
git submodule update --init --recursive
npm install
npm run desktop:dev
~~~

Build the Windows NSIS installer on a Windows x64 machine:

~~~powershell
npm run desktop:build:win
~~~

The installer is written to `release/`. See [desktop/README.md](desktop/README.md) for runtime, security and data-location details. The desktop build still requires local acceptance testing before distribution.

## Validation and limitations

The Research Support Tools batch (PR #21) is merged into `main`. The audited 156-entry feature inventory and the separate deployment boundary are documented in [Feature Scope Audit](docs/FEATURE_SCOPE_AUDIT.md), [Release Readiness](docs/RELEASE_READINESS.md) and [Deployment Readiness](docs/DEPLOYMENT_READINESS.md).


- The TG-119 demonstration calculation has been run in the configured local Octave/matRad environment.
- CT/RTSTRUCT import and visualization have been tested on the imaging datasets documented in the project feature tracker.
- RTDOSE visualization has been tested with a synthetic aligned RTDOSE sample.
- These separate tests do not establish an end-to-end patient-specific calculation workflow.
- Optional custom optimization objective configurations should be independently tested for each enabled combination.
- The read-only capability inventory reports which installed machine files, dose engines, steering generators and biological models are discoverable; discovery is not proof of successful full-plan execution.
- Same-grid course-dose sum is a display-only arithmetic helper for separate additive research contributions. It is not a replacement for matRad's multi-phase CT and deformation-vector-field-based 4D dose accumulation pipeline.
- Imported CT + RTSTRUCT planning supports Generic proton/carbon physical-dose IMPT through HongPB. Selected particle biological models (proton MCN/WED/CAR; carbon LEM/MKM) and RBExDose/effect/BED quantities are conditionally enabled only when the installed machine file reports the required quantities and matRad exports the requested result fields. This is model- and machine-dependent; it is not universal biological-model coverage or machine commissioning.
- Photon LQ effect/BED outputs are derived from reviewed AlphaX/BetaX values. Photon reference RBE is 1.0, so photon variable-RBE optimization is not enabled.
- Optional synthetic 4D is limited to photon physical-dose research calculations. It is not measured patient motion, measured 4D CT, robust-motion optimization or clinical deformable-dose validation.
- The optional synthetic 4D mode is not a measured patient motion model, measured 4D CT workflow, robust-motion optimization or clinical deformable-dose validation. Local Octave acceptance remains required.
- The Electron desktop wrapper and PowerShell launcher are experimental and require local Windows acceptance testing.
- Functionality depends on the local Octave installation, matRad version, installed dependencies and supported input data.

Medical Math is **not a certified or clinically validated medical device**. It must not be used for diagnosis, clinical treatment planning, treatment decisions or actual patient treatment. All outputs require independent scientific and dosimetric validation before any clinical interpretation.

## Third-party acknowledgements

Medical Math integrates [matRad](https://github.com/e0404/matRad), an open-source radiotherapy research framework. matRad remains subject to its own license and attribution terms. Its source code and license are maintained by its respective contributors.

## Developer

**Devjeet Kumar Dawn**

- GitHub: [@devjeetdawn14](https://github.com/devjeetdawn14)
- LinkedIn: [Devjeet Dawn](https://www.linkedin.com/in/devjeet-dawn-183b2026b/)

**Project ID:** MM-DEVJEET-2026

---

Copyright © 2026 Devjeet Kumar Dawn.  
Medical Math — Educational and Research Prototype.


## Native CT + RTSTRUCT import (separate from TG-119 planning)

The imaging workspace can send the already validated browser-loaded CT series and matching RTSTRUCT to matRad's native DICOM importer.

### Workflow

1. Load one CT DICOM series in the browser.
2. Load the RTSTRUCT that references that CT series. The browser checks Study Instance UID, referenced Series Instance UID, Frame of Reference UID, and contour CT SOP Instance references.
3. Select **Import CT + RTSTRUCT into matRad**.
4. The backend streams the CT slices and the single RTSTRUCT into a temporary local session, then invokes the native matRad DICOM importer.
5. matRad converts the CT into its native CT representation and converts RTSTRUCT contours into a native structure set (cst).
6. The page displays CT geometry and a summary of the imported structures.
7. Review every imported structure as TARGET, OAR or Ignore, then save the role review to the local import session.
8. Reopen previously imported cases from **Saved local research cases** and assign a de-identified label.
9. Configure named structure objectives and optional hard dose constraints in Treatment Analysis, then use the separate imported CT research calculation action.

### API routes

- GET /api/matrad/dicom/sessions — list locally saved imported research cases.
- POST /api/matrad/dicom/sessions — create a local import session.
- PATCH /api/matrad/dicom/sessions/:id/label — save a de-identified research-case label.
- PUT /api/matrad/dicom/sessions/:id/files/ct/:index — stream one CT DICOM file (application/dicom).
- PUT /api/matrad/dicom/sessions/:id/files/rtstruct/0 — stream the RTSTRUCT.
- POST /api/matrad/dicom/sessions/:id/import — run matRad's native DICOM importer.
- GET /api/matrad/dicom/sessions/:id — retrieve the import summary and any saved role review.
- PUT /api/matrad/dicom/sessions/:id/roles — save explicit TARGET/OAR/IGNORE assignments for every imported structure.
- POST /api/matrad/dicom/sessions/:id/plan — run the separate imported-case photon research calculation.
- GET /api/matrad/dicom/sessions/:id/plan/results — retrieve the latest completed imported-case result.
- DELETE /api/matrad/dicom/sessions/:id — delete the saved imported dataset and session.

### Data handling and limits

- The upload is for the local educational/research workstation. Do not expose this unauthenticated development API to the public internet or use it as a clinical service.
- Uploads accept one CT series and exactly one RTSTRUCT per session, with at least two CT slices. Files are limited to 64 MiB each, 2,000 CT slices, and 1 GiB total per session.
- The server generates file names and does not accept client-controlled paths.
- On successful import, raw DICOM upload files are deleted. The imported CT/structure MAT file and summary remain under backend/data/dicom-imports/ until **Delete saved import** is used. This directory is ignored by Git. The summary retains ROI names; do not use identifying text as an ROI name.
- The workflow removes the full DICOM metadata struct and PatientName/PatientID fields from the retained matRad CT object before saving it. Structure names are preserved and may themselves contain user-entered identifying text. The source DICOM is still processed locally by Octave during import.
- The import result includes CT dimensions, spacing, origin, structure names, initial matRad target/OAR classification, voxel counts, and approximate volumes.
- Explicit structure-role assignments are stored in session.json with a review timestamp. They do not modify the original DICOM or patient_data.mat; imported-case planning applies reviewed roles to an in-memory working cst copy and excludes IGNORE structures. AlphaX/BetaX values can be entered per structure or populated from a saved research profile. Photon LQ effect/BED and compatible particle matRad biological models can use these values; model compatibility is checked against the installed machine quantities, but parameter validity and calculation accuracy still need independent research checks.
- Saved cases can be reopened by session ID and assigned a de-identified display label. Labels are metadata only; do not include names, dates of birth, identifiers or other protected health information.
- At least one non-empty TARGET contour and one OAR role are required. Every TARGET name must identify a GTV, CTV, PTV, target, tumour/tumor or boost contour. Do not relabel normal anatomy to bypass this guard.
- Every TARGET requires a target-directed objective. The imported workflow supports squared deviation and squared underdosing objectives for TARGETs; OARs support squared overdosing, mean-dose and EUD objectives. Optional hard constraints support target minimum dose and OAR maximum dose or maximum mean dose.
- Objective and constraint doses are entered in Gy per fraction and converted to course-dose parameters before matRad receives them. The imported-case calculation uses Generic machine data and IPOPT; physical or model-derived biological quantities are exposed only when compatible with the selected mode/engine. Maximum iterations and IPOPT convergence tolerance are passed through matRad's optimizer options structure; optimizer status and exported dose quantities are included where available.

### Important planning boundary

The imported CT photon/particle and biological calculation workflows are experimental and separate from the bundled TG-119 benchmark. The developer reports local functional acceptance of the latest integrated workflows; independent model/reference comparisons and scientific/dosimetric validation remain necessary. The previously imported LCTSC sample has no explicit target contour and must remain blocked from planning. Use only de-identified research data with correctly reviewed contours. The application is not clinically validated and must not be used for diagnosis, prescription, treatment decisions or dose delivery.

The importer and native MAT structure data have been exercised on the local Windows installation. Local functional acceptance remains distinct from independent scientific validation. Medical Math is an educational/research prototype and is not clinically validated.

## Automated quality checks and local API boundary

Run the backend checks from the backend folder:

~~~powershell
npm ci
npm run check
npm test
~~~

The syntax check covers the Node backend and browser JavaScript modules. The automated test suite covers request/configuration validation and the matRad installation-root regression; it does not execute Octave or validate dose calculations. GitHub Actions runs the same checks for pushes to the final-stabilization branch and pull requests targeting main.

The backend API binds to localhost by default and limits JSON request bodies to 1 MiB. The frontend server now proxies same-origin `/api/*` requests to that private API, allowing a protected remote tunnel to publish only the frontend origin. Do not expose port 5000 directly or run an unprotected public tunnel. See [Deployment Readiness](docs/DEPLOYMENT_READINESS.md) for the no-hosting-fee personal-access option and its limitations.

See [docs/RELEASE_READINESS.md](docs/RELEASE_READINESS.md) for supported features, runtime acceptance items and explicitly unavailable modalities. The current Generic machine configurations and biological tissue profiles are research resources only. The base-data manager stages immutable machine-file copies and stores draft biological profiles; it does not edit, commission or install machine/kernel data.
