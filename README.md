# Medical Math

**A web-based medical computing and radiotherapy research platform integrating GNU Octave and matRad.**

Medical Math is an educational and research-oriented prototype for exploring medical imaging, photon treatment-planning workflows, dose visualization and quantitative radiotherapy analysis.

> **Project status:** Under development  
> **Project type:** Educational / research prototype  
> **Project ID:** MM-DEVJEET-2026

## Current application modules

- **CT imaging:** Browser-side DICOM CT folder import, slice navigation, window/level, zoom and patient-space geometry.
- **RT Structure Sets:** RTSTRUCT parsing, contour overlays, ROI visibility controls and structure inspection.
- **Multiplanar reconstruction:** Axial, coronal and sagittal CT review, synchronized crosshairs and LPS coordinate readout.
- **RT Dose visualization:** Browser-side RTDOSE import, geometry checks, dose overlays, isodose contours and dose profiles.
- **Photon planning:** tested TG-119 demonstration workflow plus a separate experimental patient-case photon workflow with explicit ROI roles, objectives, constraints and IPOPT controls. The patient-case calculation has not yet been validated on a target-containing dataset.
- **Treatment analysis:** DVH display, dose statistics, quality indicators where exported, custom Dₓ/Vₓ evaluation, session history, saved presets, run logs and saved-plan comparison.
- **Research workspace:** Local sessions, planning presets and calculation history stored by the backend.

The calculation environment uses GNU Octave and matRad with photon mode, Generic machine, IPOPT and physical dose. TG-119 is the tested benchmark workflow. An additional experimental path accepts imported CT/RTSTRUCT cases but remains unvalidated for patient-case plan execution.

## Important workflow boundary

The browser CT/RTSTRUCT importer and the TG-119 benchmark remain separate workflows. Loading a CT or RTSTRUCT does **not** change the TG-119 calculation input. A separate experimental patient-case workflow can use the imported CT/CST, but patient planning has not been validated on a target-containing dataset. The RTDOSE visualization module remains a separate DICOM inspection workflow; the synthetic aligned RTDOSE sample used during testing is not a clinical plan result.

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
│   │   └── workspace-store.js
│   ├── workflows/
│   │   ├── matRad_batch.m
│   │   ├── export_results.m
│   │   ├── import_patient_dicom.m
│   │   └── plan_patient_dicom.m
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
│   ├── dose-import.js
│   ├── dose-import.css
│   ├── dicom-import.css
│   ├── patient-planning.js
│   ├── patient-cases.js
│   ├── patient-planning.css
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
- An Octave environment with the matRad-required dependencies. The native DICOM importer requires the Octave Forge DICOM and image packages.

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

### 5. Start the frontend

Open a second PowerShell terminal:

```powershell
Set-Location C:\MedicalMathProject\frontend
npx -y http-server -p 8080
```

Open `http://localhost:8080` in your browser.

Keep the backend terminal open while using the planning calculation.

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
| POST | `/api/matrad/dicom/sessions/:id/structure-profile` (PUT) | Save explicit patient-case ROI roles, tissue parameters, objectives and constraints |
| POST | `/api/matrad/dicom/sessions/:id/plan` | Run experimental patient-case photon research planning |
| GET | `/api/matrad/dicom/sessions/:id` | Retrieve imported CT summary, saved profile and patient plan result snapshot |
| GET / POST | `/api/matrad/workspace/sessions` | List or create research sessions |
| GET / POST | `/api/matrad/workspace/presets` | List or save planning presets |
| DELETE | `/api/matrad/workspace/presets/:id` | Delete a planning preset |
| GET | `/api/matrad/workspace/history` | List calculation history |
| GET | `/api/matrad/workspace/history/:id/results` | Load a saved result snapshot |
| GET | `/api/matrad/workspace/history/:id/logs` | Read a saved execution log |

Workspace records are stored locally under `backend/data/workspace/` and are excluded from Git.

## Validation and limitations

- The TG-119 demonstration calculation has been run in the configured local Octave/matRad environment.
- CT/RTSTRUCT import and visualization have been tested on the imaging datasets documented in the project feature tracker.
- RTDOSE visualization has been tested with a synthetic aligned RTDOSE sample.
- These separate tests do not establish an end-to-end patient-specific calculation workflow.
- Optional custom optimization objective configurations should be independently tested for each enabled combination.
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

### API routes

- GET /api/matrad/dicom/sessions — list saved local research cases (de-identified labels and summary metadata).
- POST /api/matrad/dicom/sessions — create a local import session.
- PATCH /api/matrad/dicom/sessions/:id/label — rename a saved case with a de-identified research label.
- PUT /api/matrad/dicom/sessions/:id/files/ct/:index — stream one CT DICOM file (application/dicom).
- PUT /api/matrad/dicom/sessions/:id/files/rtstruct/0 — stream the RTSTRUCT.
- POST /api/matrad/dicom/sessions/:id/import — run matRad's native DICOM importer.
- GET /api/matrad/dicom/sessions/:id — retrieve the import summary.
- DELETE /api/matrad/dicom/sessions/:id — delete the saved imported dataset and session.

### Data handling and limits

- The upload is for the local educational/research workstation. Do not expose this unauthenticated development API to the public internet or use it as a clinical service.
- Uploads accept one CT series and exactly one RTSTRUCT per session, with at least two CT slices. Files are limited to 64 MiB each, 2,000 CT slices, and 1 GiB total per session.
- The server generates file names and does not accept client-controlled paths.
- On successful import, raw DICOM upload files are deleted. The imported CT/structure MAT file and summary remain under backend/data/dicom-imports/ until **Delete saved import** is used. This directory is ignored by Git. The summary retains ROI names; do not use identifying text as an ROI name.
- The workflow removes the full DICOM metadata struct and PatientName/PatientID fields from the retained matRad CT object before saving it. Structure names are preserved and may themselves contain user-entered identifying text. The source DICOM is still processed locally by Octave during import.
- The import result includes CT dimensions, spacing, origin, structure names, matRad's initial name-derived target/OAR classification, α/β placeholders, voxel counts, and approximate volumes.

### Important planning boundary

The native DICOM importer is locally validated for the imported LCTSC case. Patient-case dose calculation and optimization are a separate experimental workflow and have not yet completed an end-to-end run on a target-containing DICOM dataset. The imported LCTSC case contains five normal-anatomy structures and no explicit GTV/CTV/PTV target; patient planning is intentionally blocked for that case. The tested TG-119 workflow remains unchanged.

## Patient-case photon research planning (experimental)

After importing a CT series and its matching RTSTRUCT through the native importer, the CT workspace exposes a separate patient-case planning setup. This path is distinct from the tested TG-119 demonstration workflow.

### Structure profile

- Every imported ROI must be explicitly assigned as TARGET, OAR, or ANATOMY.
- A TARGET name must identify a GTV, CTV, PTV, target, tumour/tumor, or boost contour. This is a conservative guard against treating normal anatomy as a tumour target.
- AlphaX and betaX tissue parameters are retained in the native matRad CST for later biological-model research. The current photon physical-dose calculation does not use them to compute an effect/RBE result.
- Target objectives: squared deviation and squared underdosing.
- OAR objectives: squared overdosing, mean dose, or EUD; a structure can also have no objective.
- Optional constraints: minimum dose for TARGET, maximum dose or maximum mean dose for OAR.
- Objective and constraint doses in the browser are entered in Gy per fraction. The Octave workflow converts those values to course-dose parameters because matRad applies its own fraction scaling internally.

### Photon plan configuration

- Mode: photons only.
- Machine: Generic only.
- Quantity: physical dose only.
- Optimizer: IPOPT only.
- Beam geometry: gantry and couch angles, with matching list lengths.
- Beamlet width, isotropic dose-grid resolution, number of fractions, MLC sequencing, IPOPT maximum iterations and convergence tolerance are configurable.
- DAO is disabled in this first patient-case workflow.

### Outputs and limitations

- The workflow saves native patient-case plan data in patient_plan.mat and DVH/quality-indicator results in patient_plan_results.json.
- Completed patient-case results can be displayed in Treatment Analysis and are restored from the local DICOM research session after a browser refresh.
- This is an experimental research workflow and has not yet completed a local end-to-end planning run against a target-containing CT/RTSTRUCT dataset.
- The LCTSC dataset previously imported in this project contains Lung L, Lung R, Esophagus, SpinalCord and Heart. It has no explicit tumour/PTV contour, so the application must not run a patient-case plan from that dataset.
- Only use a dataset containing a real target contour and manually reviewed OAR structures. Do not relabel normal organs as a target to bypass the guard.
- Patient-case planning is not clinically validated and must not be used for diagnosis, prescription, treatment decisions, or dose delivery. TG-119 remains an independent synthetic benchmark workflow.
