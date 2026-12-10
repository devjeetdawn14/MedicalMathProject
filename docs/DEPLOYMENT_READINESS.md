# Medical Math — Deployment Readiness

**Status:** Full computational website is currently a local workstation, not a public multi-user service.  
**Audit date:** 11 December 2026

## What can be deployed today

### Zero-cost remote access from the existing laptop (personal/testing use)

The least expensive way to make the complete existing workstation accessible from another device is to keep the compute and storage on the HP laptop and publish only the local frontend through a protected Cloudflare Quick Tunnel.

The application now supports a same-origin API route:
- Browser devices call `/api/*` on the website hostname.
- The local frontend server proxies those API requests to `http://localhost:5000`.
- Express and GNU Octave remain bound to localhost; the tunnel points only to `http://localhost:8080`.
- DICOM uploads, research sessions, MAT results, logs and staged profiles remain on the laptop's local disk.

### One-time preparation

1. Update the repository to the branch containing the remote-access proxy after it has been merged to `main`.
2. Install a current Windows 64-bit `cloudflared` release from [Cloudflare Downloads](https://developers.cloudflare.com/tunnel/downloads/). Email allow-list support for Quick Tunnels requires cloudflared 2026.9.2 or later.
3. Verify the version:

~~~powershell
cloudflared --version
~~~

### Start the workstation

Keep the backend and frontend in separate PowerShell windows:

**Terminal 1 — backend**

~~~powershell
cd C:\MedicalMathProject\backend
npm start
~~~

**Terminal 2 — frontend and same-origin API proxy**

~~~powershell
cd C:\MedicalMathProject
node scripts\frontend-server.js
~~~

Check locally that `http://localhost:8080` loads and that Test connection reports the backend as running.

### Publish a protected temporary URL

**Terminal 3 — Quick Tunnel**

~~~powershell
cloudflared tunnel --url http://localhost:8080 --allowed-mail "YOUR-EMAIL-ADDRESS"
~~~

Replace the placeholder with the one email address that should be allowed to access the workstation. Cloudflare sends a one-time PIN to that address before opening the site. The phone/tablet browser can then use the generated `https://….trycloudflare.com` URL; it does not need a Cloudflare account.

### What this does and does not provide

- Cloudflare Quick Tunnels are available without a Cloudflare account or purchased domain, but are explicitly intended for testing/development rather than production.
- The hostname changes when the Quick Tunnel is restarted. The URL stops working if the tunnel process stops.
- The HP laptop must remain powered on, awake, connected to the internet, and running both Medical Math servers. If Windows sleeps, the backend stops, or the broadband connection drops, the remote website becomes unavailable.
- Calculations execute on the HP laptop. Other devices are browser clients; they do not receive a separate local Octave installation.
- All users admitted by the email allow-list share the same research data and calculation workspace on that laptop. Do not add other email addresses unless they are trusted.
- Use de-identified research data only. Do not expose patient-identifying DICOM files or personal health information through this tunnel.
- Quick Tunnels have no uptime guarantee, a limit of 200 in-flight requests, no Server-Sent Events support, and a temporary hostname. This is not a 24/7 production hosting service.
- The frontend proxy streams API bodies, but Cloudflare's Free plan has a 100 MB maximum request-body size. The application's DICOM uploader caps each file at 64 MiB, so each individual upload is below that limit; the per-session upload cap is applied across multiple separate file requests.

Cloudflare documentation: [Quick Tunnels](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/), [Windows downloads](https://developers.cloudflare.com/tunnel/downloads/), [HTTP 413 upload limits](https://developers.cloudflare.com/support/troubleshooting/http-status-codes/4xx-client-error/error-413/).

## Why free generic app hosts do not preserve the complete workstation

A static-site host can display the frontend but cannot run the local Octave/matRad process. Render's free web instances have 512 MB RAM, spin down after 15 minutes idle and use ephemeral local filesystems. Google's always-free e2-micro VM has 1 GB RAM. Those are not drop-in replacements for the current 16 GB Windows research workstation and its local DICOM/MAT storage.

Oracle OCI Always Free offers an Ampere A1 allowance equivalent to 2 OCPUs and 12 GB RAM, plus limited block/object storage, but it is an ARM Linux environment rather than this Windows setup. Octave/IPOPT/matRad dependencies and every workflow would need a separate Linux/ARM compatibility and memory acceptance pass. Oracle also documents capacity shortages and reclamation of low-utilization Always Free instances. Treat this as an experiment, not a guaranteed no-cost production equivalent.

This is why the existing laptop + protected Quick Tunnel is the closest zero-hosting-fee route to preserving current local calculation behavior on phones/tablets. It trades 24/7 availability and a permanent URL for zero cloud compute charges.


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
