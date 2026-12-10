# Medical Math — Feature Scope Audit

**Audit date:** 11 December 2026  
**Repository baseline:** `main` at `d3bb1f1d1c5bee0b3115bb8b08870a5591aa81cf`  
**Inventory:** matRad v2.10.1 source catalogue mapped against the project's matRad 3.2.3 integration  
**Retained entries:** 156 (feature 57 and feature 58 excluded)

## Summary

| Classification | Count | Meaning |
|---|---:|---|
| Code path present | 152 | A corresponding browser/API workflow or invoked matRad capability exists in the repository. |
| Partial — safe research-only tools | 2 | Feature 148 stages immutable machine-file copies; feature 149 manages draft tissue parameter profiles. Neither is an editor or commissioning system. |
| Out of scope | 1 | Feature 150, MATLAB graphical user interface. The selected product is a browser workstation. |
| Optional acceptance pending | 1 | Feature 158, Electron distribution. The wrapper/build configuration exists; a Windows installer still needs local smoke testing. |
| **Total** | **156** | |

## Counting rule

“Code path present” does not mean every upstream algorithm has been independently reproduced, every machine/model combination is supported, or every feature row has its own end-to-end test. It means the corresponding calculation or display/integration path is present in the application or invoked through the matRad 3.2.3 submodule.

The accompanying workbook records row-level implementation classification, scope restrictions, backend/frontend paths, acceptance notes, remaining decisions and repository evidence URLs.

## The four non-complete catalogue rows

### Feature 148 — Physical base data management
Read-only inventory, immutable copy staging, SHA-256 provenance, list and delete are implemented. Direct editing, calibration, installation and commissioning are not. These should not be added without verified machine data and independent radiation-physics QA.

### Feature 149 — Biological base data management
Named AlphaX/BetaX research profiles, validation, storage, list/delete and exact-structure-name application are implemented. Editing or commissioning matRad biological kernel/base data is not. Profiles remain drafts, not a validated tissue library.

### Feature 150 — MATLAB graphical user interface
Not implemented by design. Medical Math is a browser application; HTML/CSS/JavaScript is the selected UI. This catalogue item is not a remaining website implementation.

### Feature 158 — Standalone GUI distribution
An optional Electron wrapper and Windows NSIS configuration exist. GNU Octave remains separately installed. A Windows installer build/install smoke test has not been recorded. This is optional for browser website delivery.

## Project completion

The **88%** overall project completion figure is a provisional project-level estimate from the development discussion. It is not calculated as a percentage of the 156 catalogue entries.

## Evidence
- Main repository: https://github.com/devjeetdawn14/MedicalMathProject
- Imported-plan validation: https://github.com/devjeetdawn14/MedicalMathProject/blob/main/backend/services/patient-plan-config.js
- Imported matRad workflow: https://github.com/devjeetdawn14/MedicalMathProject/blob/main/backend/workflows/matRad_patient_batch.m
- Result export: https://github.com/devjeetdawn14/MedicalMathProject/blob/main/backend/workflows/export_results.m
- Research tools: https://github.com/devjeetdawn14/MedicalMathProject/blob/main/frontend/research-tools.js
- Base-data/profile manager: https://github.com/devjeetdawn14/MedicalMathProject/blob/main/backend/services/base-data-manager.js
- Automated tests: https://github.com/devjeetdawn14/MedicalMathProject/tree/main/backend/tests

This is a code-scope audit, not clinical validation.
