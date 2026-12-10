# Medical Math — System Architecture

## 1. Overview

Medical Math is a local-first browser research workstation. The browser frontend communicates with a Node.js/Express API, which validates requests and orchestrates GNU Octave workflows invoking matRad 3.2.3. The application also provides imaging inspection, research-session management, result analysis and non-destructive research support tools.

## 2. Technology layers

### Browser frontend
- HTML, CSS and JavaScript.
- DICOM parsing and CT/RTSTRUCT/RTDOSE visualization.
- Structure-role review, treatment configuration, result analysis and research tools.

### Local API
- Node.js and Express.
- Request validation, local session/workspace management, DICOM upload/import, Octave process control and result/log retrieval.
- Loopback-only by default; the current API is a workstation API, not a public multi-user service.

### Computational layer
- GNU Octave 8.4.x.
- matRad 3.2.3 source submodule.
- IPOPT optimizer.
- Supported paths include bundled photon planning and imported CT+RTSTRUCT photon/Generic proton/Generic carbon research workflows, subject to installed machine files and model quantities.

### Research data layer
- Local DICOM import sessions and native MAT data.
- Saved research sessions, presets, result snapshots and execution logs.
- Immutable staged copies of machine files with SHA-256 provenance.
- Draft AlphaX/BetaX tissue profiles.
- No editing, installation or commissioning of physical machine or biological kernel data.

## 3. Calculation data flow

1. The user loads a CT/RTSTRUCT study and reviews structure roles.
2. The browser sends a validated request to the local API.
3. The API checks dataset, structure roles, objective/constraint definitions, mode, model/quantity and numeric limits.
4. The backend creates a runtime configuration and launches the appropriate Octave workflow.
5. matRad loads the native CT/structure data, generates steering geometry and dose influence data, performs optimization and calculates dose outputs.
6. Results, dose previews, metadata and process output are archived locally.
7. The frontend renders DVHs, metrics, physical/biological dose views and research-session history.

## 4. Supporting workflows

- Bundled TG-119/CORT photon calculation.
- Imported CT + RTSTRUCT planning and role review.
- Separate RTDOSE inspection and display.
- 2D multiplanar and 3D CT/dose viewing.
- Biological output selection when a compatible model/quantity is exported.
- Synthetic photon 4D research mode using matRad pull-DVF/DDM functions.
- Same-grid arithmetic dose-preview sum for compatible additive research contributions; this does not perform image registration or recalculate DVHs.
- Read-only matRad resource inventory, immutable machine-file staging, draft biological profiles and archived Octave logs.

## 5. Architecture diagram

```text
BROWSER FRONTEND
HTML / CSS / JavaScript
       |
       | HTTP (loopback only by default)
       v
LOCAL NODE / EXPRESS API
       |
       +---- DICOM/session/workspace storage
       |
       +---- Octave process / execution logs
                    |
                    v
              GNU OCTAVE
                    |
                    v
             matRad 3.2.3
                    |
                    v
                 IPOPT
                    |
                    v
       Results / dose previews / metadata
                    |
                    v
             BROWSER VIEWERS
```

## 6. Deployment boundary

The current API binds to localhost and has no user authentication or tenant isolation. It must not be exposed directly to the public internet. A hosted multi-user service would require a separate authenticated API, isolated compute workers, protected storage, secure upload handling and operational hardening. See [DEPLOYMENT_READINESS.md](DEPLOYMENT_READINESS.md).

## 7. Safety and validation

Medical Math is an educational/research prototype. It is not clinically commissioned or validated. Use de-identified research data only. Code presence and local functional acceptance do not establish clinical safety or dosimetric accuracy. Independent scientific and dosimetric validation is required before any clinical interpretation.
