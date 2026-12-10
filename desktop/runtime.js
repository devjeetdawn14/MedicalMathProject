"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function defaultOctaveCandidate(platform = process.platform, env = process.env) {
    if (platform !== "win32") return "octave";
    const programFiles = env.ProgramFiles || "C:\\Program Files";
    return path.join(
        programFiles,
        "GNU Octave",
        "Octave-8.4.0",
        "mingw64",
        "bin",
        "octave.exe"
    );
}

function resolveOctaveCandidate(options = {}) {
    const platform = options.platform || process.platform;
    const env = options.env || process.env;
    const override = String(env.OCTAVE_PATH || "").trim();
    return override || defaultOctaveCandidate(platform, env);
}

function verifyOctaveExecutable(executable, options = {}) {
    const runner = options.spawnSync || spawnSync;
    const result = runner(executable, ["--version"], {
        encoding: "utf8",
        windowsHide: true,
        timeout: 12000
    });

    if (result.error) {
        throw new Error("GNU Octave could not be started: " + result.error.message);
    }
    if (result.status !== 0) {
        throw new Error(
            "GNU Octave returned a non-zero version-check status. " +
            String(result.stderr || result.stdout || "").slice(0, 1200)
        );
    }

    const output = String(result.stdout || "") + "\n" + String(result.stderr || "");
    const match = output.match(/GNU Octave, version (\d+)\.(\d+)(?:\.(\d+))?/i);
    if (!match) {
        throw new Error("The selected executable did not identify itself as GNU Octave.");
    }

    if (Number(match[1]) !== 8 || Number(match[2]) !== 4) {
        throw new Error(
            "Medical Math desktop currently targets GNU Octave 8.4.x; found " +
            match[1] + "." + match[2] + (match[3] ? "." + match[3] : "") + "."
        );
    }

    return {
        executable,
        version: match[1] + "." + match[2] + (match[3] ? "." + match[3] : "")
    };
}

async function verifyMatRadRoot(rootPath) {
    const root = path.resolve(rootPath);
    const sourceRoot = path.join(root, "matRad");
    const [rootStat, rcStat, sourceStat, configStat, baseDataStat] = await Promise.all([
        fs.stat(root).catch(() => null),
        fs.stat(path.join(root, "matRad_rc.m")).catch(() => null),
        fs.stat(sourceRoot).catch(() => null),
        fs.stat(path.join(sourceRoot, "MatRad_Config.m")).catch(() => null),
        fs.stat(path.join(sourceRoot, "basedata")).catch(() => null)
    ]);

    // matRad 3.2.3 keeps matRad_rc.m at the repository root, while its
    // implementation and basedata module live inside the nested matRad folder.
    if (!rootStat || !rootStat.isDirectory() ||
        !rcStat || !rcStat.isFile() ||
        !sourceStat || !sourceStat.isDirectory() ||
        !configStat || !configStat.isFile() ||
        !baseDataStat || !baseDataStat.isDirectory()) {
        throw new Error(
            "The matRad installation is incomplete. Expected matRad_rc.m at the repository root and " +
            "matRad/MatRad_Config.m plus matRad/basedata under " + root
        );
    }

    return root;
}

async function copyPackagedMatRad(sourceRoot, targetRoot, options = {}) {
    const cp = options.cp || fs.cp;
    const source = await verifyMatRadRoot(sourceRoot);
    const target = path.resolve(targetRoot);

    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.cp(source, target, {
        recursive: true,
        force: true,
        filter(sourcePath) {
            const relative = path.relative(source, sourcePath);
            if (!relative) return true;
            const firstPart = relative.split(path.sep)[0].toLowerCase();
            return firstPart !== ".git" && firstPart !== "userdata";
        }
    });

    const marker = path.join(target, ".medicalmath-matrad-version");
    await fs.writeFile(marker, "3.2.3\n", "utf8");
    return verifyMatRadRoot(target);
}

async function prepareMatRadRoot(options = {}) {
    const isPackaged = options.isPackaged === true;
    const projectRoot = options.projectRoot || path.resolve(__dirname, "..");
    if (!isPackaged) {
        return verifyMatRadRoot(path.join(projectRoot, "matRad"));
    }

    const sourceRoot = path.join(options.resourcesPath, "matRad");
    const targetRoot = path.join(options.userDataPath, "matRad");
    const markerPath = path.join(targetRoot, ".medicalmath-matrad-version");

    let marker = "";
    try {
        marker = await fs.readFile(markerPath, "utf8");
    } catch (_) {
        // A first install or an interrupted previous copy is repaired below.
    }

    if (marker.trim() !== "3.2.3") {
        await copyPackagedMatRad(sourceRoot, targetRoot);
    }

    return verifyMatRadRoot(targetRoot);
}

module.exports = {
    defaultOctaveCandidate,
    resolveOctaveCandidate,
    verifyOctaveExecutable,
    verifyMatRadRoot,
    copyPackagedMatRad,
    prepareMatRadRoot
};
