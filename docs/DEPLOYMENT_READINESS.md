# Medical Math — Deployment Readiness

**Status:** Full computational website is currently a local workstation, not a public multi-user service.  
**Audit date:** 11 December 2026

## What can be deployed today

### Local workstation
The supported full application mode runs on the user's Windows workstation:
- Backend: Node.js/Express at `http://localhost:5000`.
- Frontend: static browser server at `http://localhost:8080`.
- Compute engine: GNU Octave 8.4.x plus the pinned matRad 3.2.3 submodule.
- Imported cases, history, staged files and research profiles are stored locally under runtime folders excluded from Git.

Use `Start-MedicalMath.bat` or the PowerShell launcher for local operation. Use the stop script to stop only the processes it recorded.

### Static showcase
A static-only copy of the UI can be hosted as a showcase, but calculations, DICOM import, history, resource inspection and research-support APIs will not work unless the backend is separately reachable. Do not present a static-only deployment as the full computational application.

## Why the current API must not be exposed publicly

The current backend binds to loopback by default, has no authentication or account isolation, executes local Octave/matRad processes, reads and writes local research files, and accepts DICOM uploads. It has a narrow development CORS allowlist for the local frontend.

Changing the host or broadening CORS is not sufficient to make this a safe public service. Do not deploy the current unauthenticated API directly to a public host or expose it to a LAN.

## Required work before full remote deployment

A hosted multi-user version needs a separate architecture, including:
1. Authenticated users and authorization for every API and stored resource.
2. Per-user/per-study storage isolation and strict file lifecycle/retention rules.
3. HTTPS, secure upload/download handling, secrets management and hardened CORS.
4. Isolated Octave worker execution, job queueing, timeouts, resource limits and safe cancellation.
5. Protected DICOM/MAT storage, audit logs, backups and deletion workflows.
6. Server-side validation, monitoring, health checks, error reporting and recovery.
7. Privacy/security review for medical imaging data and jurisdiction-specific compliance assessment.
8. Scientific validation of every supported calculation path before claims beyond educational/research use.

These are architecture and deployment requirements, not just hosting settings.

## Website release recommendation

For now, keep the full calculation workstation local. A public static showcase can be prepared separately, but it must clearly state that computational functions require the locally installed Octave/matRad backend. A secure hosted computational service is a separate milestone and should not be treated as a routine static-site deployment.

Medical Math is an educational/research prototype, not a clinical service or certified medical device.
