"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");

const {
    defaultOctaveCandidate,
    resolveOctaveCandidate,
    verifyOctaveExecutable,
    verifyMatRadRoot,
    copyPackagedMatRad,
    prepareMatRadRoot
} = require("../../desktop/runtime");

test("Windows default Octave path targets the configured 8.4 installation", () => {
    assert.equal(
        defaultOctaveCandidate("win32", { ProgramFiles: "C:\\Program Files" }),
        path.join(
            "C:\\Program Files",
            "GNU Octave",
            "Octave-8.4.0",
            "mingw64",
            "bin",
            "octave.exe"
        )
    );
});

test("OCTAVE_PATH overrides the default executable", () => {
    assert.equal(
        resolveOctaveCandidate({
            platform: "win32",
            env: { OCTAVE_PATH: "D:\\Apps\\Octave\\bin\\octave.exe" }
        }),
        "D:\\Apps\\Octave\\bin\\octave.exe"
    );
});

test("GNU Octave executable verification accepts 8.4.x", () => {
    const result = verifyOctaveExecutable("octave.exe", {
        spawnSync: () => ({
            status: 0,
            stdout: "GNU Octave, version 8.4.0",
            stderr: ""
        })
    });
    assert.equal(result.version, "8.4.0");
});

test("GNU Octave executable verification rejects unsupported versions", () => {
    assert.throws(
        () => verifyOctaveExecutable("octave.exe", {
            spawnSync: () => ({
                status: 0,
                stdout: "GNU Octave, version 9.1.0",
                stderr: ""
            })
        }),
        /targets GNU Octave 8\.4\.x/
    );
});

test("GNU Octave executable verification rejects non-Octave executables", () => {
    assert.throws(
        () => verifyOctaveExecutable("not-octave.exe", {
            spawnSync: () => ({
                status: 0,
                stdout: "Microsoft Windows version",
                stderr: ""
            })
        }),
        /did not identify itself as GNU Octave/
    );
});

async function makeMatRadRoot(t) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "medical-math-matrad-"));
    const sourceRoot = path.join(root, "matRad");
    await fs.mkdir(path.join(sourceRoot, "basedata"), { recursive: true });
    await fs.writeFile(path.join(root, "matRad_rc.m"), "% test matRad root\n", "utf8");
    await fs.writeFile(path.join(sourceRoot, "MatRad_Config.m"), "% test matRad config\n", "utf8");
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    return root;
}

test("matRad root verification requires the source entry point and base-data folder", async t => {
    const root = await makeMatRadRoot(t);
    assert.equal(await verifyMatRadRoot(root), path.resolve(root));

    const invalid = await fs.mkdtemp(path.join(os.tmpdir(), "medical-math-invalid-"));
    t.after(() => fs.rm(invalid, { recursive: true, force: true }));
    await assert.rejects(() => verifyMatRadRoot(invalid), /matRad installation is incomplete/);
});

test("packaged matRad copy excludes runtime userdata and Git metadata", async t => {
    const source = await makeMatRadRoot(t);
    await fs.mkdir(path.join(source, "userdata", "scripts"), { recursive: true });
    await fs.mkdir(path.join(source, ".git"), { recursive: true });
    await fs.writeFile(path.join(source, "userdata", "scripts", "planning_config.json"), "local runtime", "utf8");
    await fs.writeFile(path.join(source, ".git", "config"), "git metadata", "utf8");
    await fs.writeFile(path.join(source, "matRad", "basedata", "photons_Generic.mat"), "machine data", "utf8");

    const destinationParent = await fs.mkdtemp(path.join(os.tmpdir(), "medical-math-copy-"));
    t.after(() => fs.rm(destinationParent, { recursive: true, force: true }));
    const destination = path.join(destinationParent, "matRad");

    await copyPackagedMatRad(source, destination);

    assert.equal(await fs.readFile(path.join(destination, "matRad", "basedata", "photons_Generic.mat"), "utf8"), "machine data");
    await assert.rejects(() => fs.access(path.join(destination, "userdata")));
    await assert.rejects(() => fs.access(path.join(destination, ".git")));
    assert.equal(
        (await fs.readFile(path.join(destination, ".medicalmath-matrad-version"), "utf8")).trim(),
        "3.2.3"
    );
});

test("development runtime uses the project matRad source without copying", async t => {
    const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "medical-math-dev-"));
    t.after(() => fs.rm(projectRoot, { recursive: true, force: true }));
    const matRad = path.join(projectRoot, "matRad");
    const sourceRoot = path.join(matRad, "matRad");
    await fs.mkdir(path.join(sourceRoot, "basedata"), { recursive: true });
    await fs.writeFile(path.join(matRad, "matRad_rc.m"), "% test\n", "utf8");
    await fs.writeFile(path.join(sourceRoot, "MatRad_Config.m"), "% test config\n", "utf8");

    const result = await prepareMatRadRoot({
        isPackaged: false,
        projectRoot
    });
    assert.equal(result, path.resolve(matRad));
});
