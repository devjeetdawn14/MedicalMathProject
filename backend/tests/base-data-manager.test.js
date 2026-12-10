"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createBaseDataManager } = require("../services/base-data-manager");

async function makeFixture() {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "medicalmath-base-data-"));
    const matRadRoot = path.join(root, "matRad");
    const basedataRoot = path.join(matRadRoot, "matRad", "basedata");
    const storageRoot = path.join(root, "storage");
    await fs.mkdir(basedataRoot, { recursive: true });
    const photonPath = path.join(basedataRoot, "photons_Generic.mat");
    const protonPath = path.join(basedataRoot, "protons_Generic.mat");
    await fs.writeFile(photonPath, Buffer.from("FAKE PHOTON MACHINE DATA"));
    await fs.writeFile(protonPath, Buffer.from("FAKE PROTON MACHINE DATA"));
    return {
        root,
        matRadRoot,
        basedataRoot,
        storageRoot,
        photonPath,
        manager: createBaseDataManager({ matRadRoot, storageRoot })
    };
}

test("stages an immutable copy of a known matRad machine file with SHA-256 provenance", async () => {
    const fixture = await makeFixture();
    try {
        const original = await fs.readFile(fixture.photonPath);
        const item = await fixture.manager.stageMachineFile({ modality: "photons", machine: "Generic" });
        const staged = await fs.readFile(path.join(
            fixture.storageRoot, "staged-machine-files", item.stagedFileName
        ));
        const after = await fs.readFile(fixture.photonPath);

        assert.equal(item.modality, "photons");
        assert.equal(item.machine, "Generic");
        assert.equal(item.immutableSource, true);
        assert.equal(item.stagedCopyOnly, true);
        assert.match(item.sha256, /^[a-f0-9]{64}$/);
        assert.deepEqual(staged, original);
        assert.deepEqual(after, original);
        assert.match(item.warning, /not commissioned/i);
    } finally {
        await fs.rm(fixture.root, { recursive: true, force: true });
    }
});

test("staging the same file is idempotent and lists one managed copy", async () => {
    const fixture = await makeFixture();
    try {
        const first = await fixture.manager.stageMachineFile({ modality: "protons", machine: "Generic" });
        const second = await fixture.manager.stageMachineFile({ modality: "protons", machine: "Generic" });
        const items = await fixture.manager.listManagedMachineFiles();
        assert.equal(first.id, second.id);
        assert.equal(items.length, 1);
    } finally {
        await fs.rm(fixture.root, { recursive: true, force: true });
    }
});

test("rejects unsafe modality and machine-name path traversal", async () => {
    const fixture = await makeFixture();
    try {
        await assert.rejects(
            fixture.manager.stageMachineFile({ modality: "../", machine: "Generic" }),
            /supported matRad modality/
        );
        await assert.rejects(
            fixture.manager.stageMachineFile({ modality: "photons", machine: "../secrets" }),
            /Machine name/
        );
    } finally {
        await fs.rm(fixture.root, { recursive: true, force: true });
    }
});

test("missing source machine file fails without creating a staged copy", async () => {
    const fixture = await makeFixture();
    try {
        await assert.rejects(
            fixture.manager.stageMachineFile({ modality: "carbon", machine: "Generic" }),
            /not installed/
        );
        assert.deepEqual(await fixture.manager.listManagedMachineFiles(), []);
    } finally {
        await fs.rm(fixture.root, { recursive: true, force: true });
    }
});

test("deleting a staged machine copy never deletes the bundled matRad original", async () => {
    const fixture = await makeFixture();
    try {
        const original = await fs.readFile(fixture.photonPath);
        const item = await fixture.manager.stageMachineFile({ modality: "photons", machine: "Generic" });
        const deleted = await fixture.manager.deleteManagedMachineFile(item.id);
        assert.equal(deleted.deleted, true);
        assert.equal(deleted.originalSourcePreserved, true);
        assert.deepEqual(await fs.readFile(fixture.photonPath), original);
        assert.deepEqual(await fixture.manager.listManagedMachineFiles(), []);
        await assert.rejects(
            fixture.manager.deleteManagedMachineFile("../photons_Generic"),
            /Invalid staged machine-file identifier/
        );
    } finally {
        await fs.rm(fixture.root, { recursive: true, force: true });
    }
});

test("saves, lists and deletes draft biological parameter profiles", async () => {
    const fixture = await makeFixture();
    try {
        const profile = await fixture.manager.saveBiologicalProfile({
            name: "Thorax LQ research profile",
            radiationMode: "photons",
            machine: "Generic",
            model: "none",
            tissueParameters: [
                { structureName: "PTV_60", alphaX: 0.15, betaX: 0.03 },
                { structureName: "Lung_L", alphaX: 0.08, betaX: 0.02 }
            ]
        });
        assert.equal(profile.status, "draft");
        assert.match(profile.compatibility, /Not runtime-validated/);
        const listed = await fixture.manager.listBiologicalProfiles();
        assert.equal(listed.length, 1);
        assert.equal(listed[0].tissueParameters.length, 2);

        const deleted = await fixture.manager.deleteBiologicalProfile(profile.id);
        assert.equal(deleted.deleted, true);
        assert.deepEqual(await fixture.manager.listBiologicalProfiles(), []);
    } finally {
        await fs.rm(fixture.root, { recursive: true, force: true });
    }
});

test("biological profiles reject invalid tissue parameters and duplicate names", async () => {
    const fixture = await makeFixture();
    try {
        await assert.rejects(
            fixture.manager.saveBiologicalProfile({
                name: "Bad",
                radiationMode: "carbon",
                model: "LEM",
                tissueParameters: [{ structureName: "PTV", alphaX: 0, betaX: 0.02 }]
            }),
            /finite positive/
        );
        await assert.rejects(
            fixture.manager.saveBiologicalProfile({
                name: "Duplicate",
                radiationMode: "protons",
                model: "MCN",
                tissueParameters: [
                    { structureName: "PTV", alphaX: 0.1, betaX: 0.02 },
                    { structureName: "ptv", alphaX: 0.2, betaX: 0.03 }
                ]
            }),
            /Duplicate tissue parameter/
        );
        await assert.rejects(
            fixture.manager.saveBiologicalProfile({
                name: "Unknown model",
                radiationMode: "protons",
                model: "unknown",
                tissueParameters: [{ structureName: "PTV", alphaX: 0.1, betaX: 0.02 }]
            }),
            /recognized matRad biological model/
        );
        await assert.rejects(
            fixture.manager.saveBiologicalProfile({
                name: "Mismatched model",
                radiationMode: "carbon",
                model: "MCN",
                tissueParameters: [{ structureName: "PTV", alphaX: 0.1, betaX: 0.02 }]
            }),
            /not valid for carbon/
        );
    } finally {
        await fs.rm(fixture.root, { recursive: true, force: true });
    }
});
