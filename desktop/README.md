# Medical Math desktop application

The Windows desktop application is a local Electron shell around the existing Medical Math browser workstation. It starts a local API and frontend server and opens the UI in a sandboxed BrowserWindow.

## Runtime requirements

- Windows 10/11 x64.
- GNU Octave **8.4.x** installed locally.
- matRad 3.2.3 source (the repository submodule is bundled as application resources and copied to the current user's writable application-data directory on first packaged launch).
- Internet access on first load for the existing `dicom-parser` CDN script in the browser UI.

**GNU Octave is not bundled by the installer.** The app checks the executable before opening the workstation. The default path is:

```text
C:\Program Files\GNU Octave\Octave-8.4.0\mingw64\bin\octave.exe
```

To use a different location, set `OCTAVE_PATH` to the full path of `octave.exe` before launching the app.

## Development

Run from the repository root after updating the matRad submodule:

```powershell
git submodule update --init --recursive
npm install
npm run desktop:dev
```

The desktop shell opens the same local UI at `http://localhost:8080`; its API listens on `http://localhost:5000`. Both servers bind to loopback only.

## Windows installer

Run on a Windows x64 build machine:

```powershell
npm run desktop:build:win
```

The NSIS installer is written under `release\`. The build may download Electron and electron-builder build tools and requires network access.

## Runtime data

- Packaged matRad source is copied to `%APPDATA%\medical-math-desktop\matRad` (Electron's `userData\matRad` directory).
- matRad's runtime `userdata\` folder, planning scripts, generated results and application workspace are kept in that writable copy.
- Desktop application logs are managed by the Electron process; the browser-based launcher also writes under `.medicalmath-runtime\`.

## Security and use boundary

The desktop renderer has Node integration disabled, context isolation enabled, sandboxing enabled, a local-origin navigation allowlist, denied browser permissions, and a restrictive content security policy. The UI/API are served only from loopback addresses.

The application continues to expose only the existing photon / Generic / IPOPT / physicalDose calculation path. Discovery of other matRad dose engines or biological models does not enable those workflows.

Medical Math is an educational and research prototype. It is not a commissioned or clinically validated treatment-planning system and must not be used for diagnosis, prescribing, clinical treatment decisions or dose delivery.
