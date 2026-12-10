"use strict";

const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");
const { createReadStream } = require("fs");

const ALLOWED_MODALITIES = new Set(["photons", "protons", "carbon", "helium", "oxygen"]);
const SAFE_MACHINE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const SAFE_ID = /^[a-z]+_[A-Za-z0-9_-]+_[a-f0-9]{12}$/;
const BIO_MODELS = new Set(["none", "MCN", "WED", "CAR", "LEM", "MKM", "MKM2", "LEMIV", "constRBE"]);

function sha256File(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash("sha256");
        const stream = createReadStream(filePath);
        stream.on("data", chunk => hash.update(chunk));
        stream.on("error", reject);
        stream.on("end", () => resolve(hash.digest("hex")));
    });
}

function normalizeMachineRequest(input = {}) {
    const modality = String(input.modality || "").toLowerCase();
    const machine = String(input.machine || "");
    if (!ALLOWED_MODALITIES.has(modality)) {
        throw new Error("Select a supported matRad modality.");
    }
    if (!SAFE_MACHINE.test(machine)) {
        throw new Error("Machine name contains unsupported characters.");
    }
    return { modality, machine, fileName: modality + "_" + machine + ".mat" };
}

function normalizeBiologicalProfile(input = {}) {
    const name = String(input.name || "").trim();
    const radiationMode = String(input.radiationMode || "").toLowerCase();
    const machine = String(input.machine || "Generic");
    const model = String(input.model || "").trim();
    if (!name || name.length > 80) throw new Error("Profile name must contain 1–80 characters.");
    if (!["photons", "protons", "carbon"].includes(radiationMode)) {
        throw new Error("Profile radiation mode must be photons, protons or carbon.");
    }
    if (!SAFE_MACHINE.test(machine)) throw new Error("Profile machine name is invalid.");
    if (!BIO_MODELS.has(model)) throw new Error("Select a recognized matRad biological model.");
    const compatibleModels = radiationMode === "photons"
        ? new Set(["none"])
        : radiationMode === "protons"
            ? new Set(["MCN", "WED", "CAR"])
            : new Set(["LEM", "MKM", "MKM2", "LEMIV"]);
    if (!compatibleModels.has(model)) {
        throw new Error("The selected biological model is not valid for " + radiationMode + ".");
    }
    if (!Array.isArray(input.tissueParameters) ||
        input.tissueParameters.length < 1 ||
        input.tissueParameters.length > 128) {
        throw new Error("A biological profile needs between 1 and 128 tissue parameter entries.");
    }

    const seen = new Set();
    const tissueParameters = input.tissueParameters.map((entry, index) => {
        const structureName = String(entry?.structureName || "").trim();
        if (!structureName || structureName.length > 128) {
            throw new Error("Tissue parameter " + (index + 1) + " needs a structure/tissue name.");
        }
        const key = structureName.toLowerCase();
        if (seen.has(key)) throw new Error("Duplicate tissue parameter name: " + structureName);
        seen.add(key);

        const alphaX = Number(entry.alphaX);
        const betaX = Number(entry.betaX);
        if (!Number.isFinite(alphaX) || alphaX <= 0 || alphaX > 100 ||
            !Number.isFinite(betaX) || betaX <= 0 || betaX > 100) {
            throw new Error("AlphaX and BetaX must be finite positive numbers for " + structureName + ".");
        }
        return { structureName, alphaX, betaX };
    });

    return {
        name,
        radiationMode,
        machine,
        model,
        tissueParameters,
        status: "draft",
        compatibility: "Not runtime-validated against the selected matRad machine file.",
        commissioningStatus: "Not commissioned; do not use for clinical treatment.",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
    };
}

function createBaseDataManager(options = {}) {
    const repositoryRoot = path.resolve(__dirname, "../..");
    const matRadRoot = path.resolve(
        options.matRadRoot || process.env.MATRAD_ROOT || path.join(repositoryRoot, "matRad")
    );
    const basedataRoot = path.resolve(
        options.basedataRoot || path.join(matRadRoot, "matRad", "basedata")
    );
    const storageRoot = path.resolve(
        options.storageRoot || path.join(repositoryRoot, "backend", "data", "base-data-management")
    );
    const stagedRoot = path.join(storageRoot, "staged-machine-files");
    const profileRoot = path.join(storageRoot, "biological-profiles");

    async function ensureDirectories() {
        await fs.mkdir(stagedRoot, { recursive: true });
        await fs.mkdir(profileRoot, { recursive: true });
    }

    async function stageMachineFile(input) {
        const request = normalizeMachineRequest(input);
        const sourcePath = path.resolve(basedataRoot, request.fileName);
        if (path.dirname(sourcePath) !== basedataRoot) {
            throw new Error("Machine file path is outside the matRad basedata directory.");
        }
        const stat = await fs.stat(sourcePath).catch(() => null);
        if (!stat || !stat.isFile() || stat.size < 1) {
            const error = new Error("The selected machine base-data file is not installed: " + request.fileName);
            error.statusCode = 404;
            throw error;
        }

        await ensureDirectories();
        const temporaryPath = path.join(stagedRoot, ".staging-" + crypto.randomUUID() + ".tmp");
        await fs.copyFile(sourcePath, temporaryPath);
        const digest = await sha256File(temporaryPath);
        const id = request.modality + "_" + request.machine + "_" + digest.slice(0, 12);
        const stagedPath = path.join(stagedRoot, id + ".mat");
        const manifestPath = path.join(stagedRoot, id + ".json");

        try {
            await fs.access(stagedPath);
            await fs.rm(temporaryPath, { force: true });
            return JSON.parse(await fs.readFile(manifestPath, "utf8"));
        } catch (_) {
            // The staged copy does not exist yet.
        }

        await fs.rename(temporaryPath, stagedPath);
        const manifest = {
            id,
            modality: request.modality,
            machine: request.machine,
            originalFileName: request.fileName,
            stagedFileName: id + ".mat",
            originalPathRelativeToMatRad: path.relative(matRadRoot, sourcePath).replace(/\\/g, "/"),
            stagedAt: new Date().toISOString(),
            byteSize: stat.size,
            sha256: digest,
            immutableSource: true,
            stagedCopyOnly: true,
            status: "staged_for_review",
            warning: "This copy is not commissioned or validated. It is not installed into matRad's active basedata directory."
        };
        await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), { flag: "wx" });
        return manifest;
    }

    async function listManagedMachineFiles() {
        await ensureDirectories();
        const entries = await fs.readdir(stagedRoot, { withFileTypes: true });
        const manifests = [];
        for (const entry of entries) {
            if (!entry.isFile() || !entry.name.endsWith(".json")) continue;
            try {
                const value = JSON.parse(await fs.readFile(path.join(stagedRoot, entry.name), "utf8"));
                if (value && SAFE_ID.test(value.id || "")) manifests.push(value);
            } catch (_) {
                // Ignore a partial/invalid manifest; never infer a machine path from it.
            }
        }
        return manifests.sort((a, b) => String(b.stagedAt).localeCompare(String(a.stagedAt)));
    }

    async function deleteManagedMachineFile(id) {
        const safeId = String(id || "");
        if (!SAFE_ID.test(safeId)) throw new Error("Invalid staged machine-file identifier.");
        const manifestPath = path.join(stagedRoot, safeId + ".json");
        const stagedPath = path.join(stagedRoot, safeId + ".mat");
        const manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
        if (manifest.id !== safeId || manifest.stagedFileName !== safeId + ".mat") {
            throw new Error("Staged machine-file manifest does not match the requested identifier.");
        }
        await fs.rm(stagedPath, { force: false });
        await fs.rm(manifestPath, { force: false });
        return { id: safeId, deleted: true, originalSourcePreserved: true };
    }

    async function saveBiologicalProfile(input) {
        await ensureDirectories();
        const profile = normalizeBiologicalProfile(input);
        const id = "bio_" + crypto.randomUUID();
        const filePath = path.join(profileRoot, id + ".json");
        const saved = { id, ...profile };
        await fs.writeFile(filePath, JSON.stringify(saved, null, 2), { flag: "wx" });
        return saved;
    }

    async function listBiologicalProfiles() {
        await ensureDirectories();
        const entries = await fs.readdir(profileRoot, { withFileTypes: true });
        const profiles = [];
        for (const entry of entries) {
            if (!entry.isFile() || !/^bio_[0-9a-f-]+\\.json$/i.test(entry.name)) continue;
            try {
                const profile = JSON.parse(await fs.readFile(path.join(profileRoot, entry.name), "utf8"));
                if (profile && profile.id === entry.name.slice(0, -5)) profiles.push(profile);
            } catch (_) {
                // Ignore malformed profile files.
            }
        }
        return profiles.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    }

    async function deleteBiologicalProfile(id) {
        const safeId = String(id || "");
        if (!/^bio_[0-9a-f-]{36}$/i.test(safeId)) {
            throw new Error("Invalid biological profile identifier.");
        }
        const filePath = path.join(profileRoot, safeId + ".json");
        await fs.rm(filePath, { force: false });
        return { id: safeId, deleted: true };
    }

    return {
        basedataRoot,
        storageRoot,
        stageMachineFile,
        listManagedMachineFiles,
        deleteManagedMachineFile,
        saveBiologicalProfile,
        listBiologicalProfiles,
        deleteBiologicalProfile
    };
}

module.exports = {
    createBaseDataManager,
    normalizeMachineRequest,
    normalizeBiologicalProfile
};
