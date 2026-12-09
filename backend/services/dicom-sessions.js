/*
 * Medical Math local DICOM upload sessions.
 * Educational/research use only. Raw DICOM files are removed after a
 * successful import; the imported matRad dataset remains until deleted.
 */

const crypto = require("crypto");
const fs = require("fs/promises");
const path = require("path");
const { Transform } = require("stream");
const { pipeline } = require("stream/promises");
const { createWriteStream } = require("fs");

const DATA_ROOT = path.resolve(__dirname, "../data/dicom-imports");
const SESSION_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_FILE_BYTES = 64 * 1024 * 1024;
const MAX_CT_FILES = 2000;
const MAX_SESSION_BYTES = 1024 * 1024 * 1024;
const activeImports = new Set();

function assertSessionId(sessionId) {
    if (typeof sessionId !== "string" || !SESSION_PATTERN.test(sessionId)) {
        const error = new Error("Invalid DICOM import session identifier.");
        error.statusCode = 400;
        throw error;
    }
}

function sessionDirectory(sessionId) {
    assertSessionId(sessionId);
    return path.join(DATA_ROOT, sessionId);
}

async function readSession(sessionId) {
    const directory = sessionDirectory(sessionId);
    try {
        const text = await fs.readFile(path.join(directory, "session.json"), "utf8");
        return { directory, state: JSON.parse(text) };
    } catch (error) {
        if (error.code === "ENOENT") {
            const missing = new Error("DICOM import session was not found.");
            missing.statusCode = 404;
            throw missing;
        }
        throw error;
    }
}

async function writeSession(directory, state) {
    await fs.writeFile(
        path.join(directory, "session.json"),
        JSON.stringify(state, null, 2),
        "utf8"
    );
}

async function createSession() {
    const id = crypto.randomUUID();
    const directory = sessionDirectory(id);

    await fs.mkdir(path.join(directory, "input", "ct"), { recursive: true });
    await fs.mkdir(path.join(directory, "input", "rtstruct"), { recursive: true });

    const state = {
        id,
        label: "Research case " + id.slice(0, 8),
        createdAt: new Date().toISOString(),
        status: "uploading",
        files: { ct: [], rtstruct: [] },
        importedAt: null,
        summary: null
    };

    await writeSession(directory, state);
    return { id, label: state.label, createdAt: state.createdAt };
}

async function storeDicomFile(sessionId, kind, index, request) {
    if (!["ct", "rtstruct"].includes(kind)) {
        const error = new Error("File type must be ct or rtstruct.");
        error.statusCode = 400;
        throw error;
    }

    if (!Number.isInteger(index) || index < 0 ||
        (kind === "ct" && index >= MAX_CT_FILES) ||
        (kind === "rtstruct" && index !== 0)) {
        const error = new Error("Invalid DICOM file index.");
        error.statusCode = 400;
        throw error;
    }

    const { directory, state } = await readSession(sessionId);
    if (state.status !== "uploading") {
        const error = new Error("This DICOM session is no longer accepting uploads.");
        error.statusCode = 409;
        throw error;
    }

    const existing = state.files[kind];
    if (kind === "rtstruct" && existing.length >= 1) {
        const error = new Error("Only one RTSTRUCT file is accepted per session.");
        error.statusCode = 409;
        throw error;
    }
    if (existing.some(file => file.index === index)) {
        const error = new Error("This DICOM file index has already been uploaded.");
        error.statusCode = 409;
        throw error;
    }

    const contentType = String(request.headers["content-type"] || "").toLowerCase();
    if (!["application/dicom", "application/octet-stream"].includes(contentType)) {
        const error = new Error("Upload must use application/dicom or application/octet-stream.");
        error.statusCode = 415;
        throw error;
    }

    const declaredLength = Number(request.headers["content-length"] || 0);
    if (declaredLength > MAX_FILE_BYTES) {
        const error = new Error("A DICOM file exceeds the 64 MiB upload limit.");
        error.statusCode = 413;
        throw error;
    }

    const storedBytes = ["ct", "rtstruct"].reduce(
        (total, type) => total + state.files[type].reduce((sum, file) => sum + file.bytes, 0),
        0
    );
    if (storedBytes + declaredLength > MAX_SESSION_BYTES) {
        const error = new Error("The DICOM session exceeds the 1 GiB total upload limit.");
        error.statusCode = 413;
        throw error;
    }

    const subdirectory = kind === "ct" ? "ct" : "rtstruct";
    const filename = kind === "ct"
        ? "CT_" + String(index + 1).padStart(6, "0") + ".dcm"
        : "RTSTRUCT_000001.dcm";
    const destination = path.join(directory, "input", subdirectory, filename);

    let bytesReceived = 0;
    const limiter = new Transform({
        transform(chunk, encoding, callback) {
            bytesReceived += chunk.length;
            if (bytesReceived > MAX_FILE_BYTES) {
                const error = new Error("A DICOM file exceeds the 64 MiB upload limit.");
                error.statusCode = 413;
                callback(error);
                return;
            }
            if (storedBytes + bytesReceived > MAX_SESSION_BYTES) {
                const error = new Error("The DICOM session exceeds the 1 GiB total upload limit.");
                error.statusCode = 413;
                callback(error);
                return;
            }
            callback(null, chunk);
        }
    });

    try {
        await pipeline(
            request,
            limiter,
            createWriteStream(destination, { flags: "wx" })
        );
        if (bytesReceived === 0) {
            throw new Error("The uploaded DICOM file is empty.");
        }
    } catch (error) {
        await fs.rm(destination, { force: true }).catch(() => {});
        throw error;
    }

    state.files[kind].push({
        index,
        filename,
        bytes: bytesReceived
    });
    state.files[kind].sort((a, b) => a.index - b.index);
    await writeSession(directory, state);

    return {
        kind,
        index,
        bytes: bytesReceived,
        uploadedFiles: state.files[kind].length
    };
}

async function importSession(sessionId, runPatientDicomImport) {
    const { directory, state } = await readSession(sessionId);

    if (state.status === "imported" && state.summary) {
        return state.summary;
    }

    // Recover a session left in "importing" after the backend process restarted.
    if (state.status === "importing" && !activeImports.has(sessionId)) {
        state.status = "uploading";
        await writeSession(directory, state);
    }

    if (state.status !== "uploading") {
        const error = new Error("This DICOM session cannot be imported in its current state.");
        error.statusCode = 409;
        throw error;
    }

    if (state.files.ct.length < 2) {
        const error = new Error("Upload at least two CT slices before importing.");
        error.statusCode = 400;
        throw error;
    }

    if (state.files.rtstruct.length !== 1) {
        const error = new Error("Upload exactly one RTSTRUCT file before importing.");
        error.statusCode = 400;
        throw error;
    }

    const ctIndices = state.files.ct.map(file => file.index);
    if (ctIndices.some((index, position) => index !== position)) {
        const error = new Error("CT uploads must be a continuous sequence starting at index zero.");
        error.statusCode = 400;
        throw error;
    }

    state.status = "importing";
    await writeSession(directory, state);
    activeImports.add(sessionId);

    try {
        const result = await runPatientDicomImport(directory);
        const summary = result.summary;

        state.status = "imported";
        state.importedAt = new Date().toISOString();
        state.summary = summary;
        await writeSession(directory, state);

        // Raw DICOM contains identifying header data. Remove it after success;
        // keep only the imported CT/structure MAT data and non-identifying summary.
        await fs.rm(path.join(directory, "input"), {
            recursive: true,
            force: true
        });

        return summary;
    } catch (error) {
        state.status = "uploading";
        await writeSession(directory, state);
        throw error;
    } finally {
        activeImports.delete(sessionId);
    }
}

async function listSessions() {
    await fs.mkdir(DATA_ROOT, { recursive: true });
    const entries = await fs.readdir(DATA_ROOT, { withFileTypes: true });
    const sessions = [];

    for (const entry of entries) {
        if (!entry.isDirectory() || !SESSION_PATTERN.test(entry.name)) continue;

        try {
            const { state } = await readSession(entry.name);
            if (state.status !== "imported" || !state.summary) continue;

            sessions.push({
                id: state.id,
                label: state.label || "Research case " + state.id.slice(0, 8),
                status: state.status,
                createdAt: state.createdAt,
                importedAt: state.importedAt,
                ctSliceCount: state.summary.ct?.sliceCount || 0,
                ctDimensions: state.summary.ct?.dimensionsYXZ || [],
                structureCount: state.summary.structureCount || 0,
                planStatus: state.planStatus || "not_run",
                hasStructureProfile: Boolean(state.structureProfile),
                lastPlanAt: state.lastPlan?.completedAt || null
            });
        } catch (error) {
            // Ignore malformed or partially deleted local session folders.
            continue;
        }
    }

    return sessions.sort((a, b) =>
        String(b.importedAt || b.createdAt).localeCompare(String(a.importedAt || a.createdAt))
    );
}

async function renameSession(sessionId, requestedLabel) {
    const label = String(requestedLabel || "").trim();
    if (!label || label.length > 80 || /[\u0000-\u001f\u007f]/.test(label)) {
        const error = new Error("Use a de-identified research label between 1 and 80 characters.");
        error.statusCode = 400;
        throw error;
    }

    const { directory, state } = await readSession(sessionId);
    if (state.status !== "imported" || !state.summary) {
        const error = new Error("Only an imported research case can be renamed.");
        error.statusCode = 409;
        throw error;
    }

    state.label = label;
    state.labelUpdatedAt = new Date().toISOString();
    await writeSession(directory, state);
    return { id: state.id, label: state.label, labelUpdatedAt: state.labelUpdatedAt };
}

async function getSessionDetails(sessionId) {
    const { directory, state } = await readSession(sessionId);
    if (state.status !== "imported" || !state.summary) {
        const error = new Error("This DICOM session has not been imported successfully.");
        error.statusCode = 409;
        throw error;
    }

    // Detect a planning process interrupted by a backend restart.
    if (state.planStatus === "running" && !activeImports.has(sessionId)) {
        state.planStatus = "interrupted";
        state.lastPlan = {
            completedAt: new Date().toISOString(),
            error: "The backend restarted before the patient-case planning run completed."
        };
        await writeSession(directory, state);
    }

    let planResults = null;
    if (state.lastPlan && state.planStatus === "completed") {
        try {
            planResults = JSON.parse(
                await fs.readFile(path.join(directory, "patient_plan_results.json"), "utf8")
            );
        } catch (error) {
            if (error.code !== "ENOENT") throw error;
        }
    }

    return {
        label: state.label || "Research case " + state.id.slice(0, 8),
        summary: state.summary,
        structureProfile: state.structureProfile || null,
        lastPlan: state.lastPlan || null,
        planStatus: state.planStatus || "not_run",
        planResults
    };
}

function boundedNumber(value, label, minimum, maximum) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < minimum || number > maximum) {
        const error = new Error(label + " must be between " + minimum + " and " + maximum + ".");
        error.statusCode = 400;
        throw error;
    }
    return number;
}

async function saveStructureProfile(sessionId, submitted) {
    const { directory, state } = await readSession(sessionId);

    if (!submitted || submitted.confirmedReview !== true) {
        const error = new Error("Confirm that you have reviewed the imported CT/RTSTRUCT masks and structure-role assignments.");
        error.statusCode = 400;
        throw error;
    }
    if (state.status !== "imported" || !state.summary) {
        const error = new Error("Import the CT and RTSTRUCT before assigning structure roles.");
        error.statusCode = 409;
        throw error;
    }
    if (activeImports.has(sessionId)) {
        const error = new Error("A matRad operation is active for this session.");
        error.statusCode = 409;
        throw error;
    }

    const source = submitted && Array.isArray(submitted.structures)
        ? submitted.structures
        : [];
    const expected = state.summary.structures || [];

    if (source.length !== expected.length) {
        const error = new Error("Assign an explicit role to every imported structure.");
        error.statusCode = 400;
        throw error;
    }

    const seen = new Set();
    const normalized = [];
    let targetCount = 0;
    let oarCount = 0;

    for (const entry of source) {
        const name = String(entry && entry.name || "").trim();
        const match = expected.find(item => item.name === name);
        if (!match || seen.has(name)) {
            const error = new Error("Structure list contains an unknown or duplicate structure name.");
            error.statusCode = 400;
            throw error;
        }
        seen.add(name);

        const role = String(entry.role || "");
        if (!["TARGET", "OAR", "ANATOMY"].includes(role)) {
            const error = new Error("Each structure role must be TARGET, OAR, or ANATOMY.");
            error.statusCode = 400;
            throw error;
        }

        const alphaX = boundedNumber(entry.alphaX, name + " alphaX", 0.000001, 100);
        const betaX = boundedNumber(entry.betaX, name + " betaX", 0.000001, 100);

        const objectiveType = String(entry.objectiveType || "none");
        const permittedObjectives = role === "TARGET"
            ? ["squaredDeviation", "squaredUnderdosing"]
            : role === "OAR"
                ? ["none", "squaredOverdosing", "meanDose", "eud"]
                : ["none"];

        if (!permittedObjectives.includes(objectiveType)) {
            const error = new Error("The selected objective is not permitted for " + role + " structure " + name + ".");
            error.statusCode = 400;
            throw error;
        }

        let doseGyPerFraction = null;
        let penalty = null;
        let eudExponent = null;

        if (objectiveType !== "none") {
            doseGyPerFraction = boundedNumber(
                entry.doseGyPerFraction,
                name + " objective dose per fraction",
                0.01,
                100
            );
            penalty = boundedNumber(entry.penalty, name + " objective penalty", 0.001, 100000);
        }

        if (objectiveType === "eud") {
            eudExponent = boundedNumber(entry.eudExponent, name + " EUD exponent", 0.1, 20);
        }

        const constraintType = String(entry.constraintType || "none");
        const permittedConstraints = role === "TARGET"
            ? ["none", "minDose"]
            : role === "OAR"
                ? ["none", "maxDose", "maxMeanDose"]
                : ["none"];

        if (!permittedConstraints.includes(constraintType)) {
            const error = new Error("The selected constraint is not permitted for " + role + " structure " + name + ".");
            error.statusCode = 400;
            throw error;
        }

        const constraintDoseGyPerFraction = constraintType === "none"
            ? null
            : boundedNumber(
                entry.constraintDoseGyPerFraction,
                name + " constraint dose per fraction",
                0.01,
                100
            );

        if (role === "TARGET") targetCount += 1;
        if (role === "OAR") {
            oarCount += 1;
        }

        normalized.push({
            name,
            role,
            alphaX,
            betaX,
            objectiveType,
            doseGyPerFraction,
            penalty,
            eudExponent,
            constraintType,
            constraintDoseGyPerFraction
        });
    }

    if (oarCount < 1) {
        const error = new Error("At least one structure must be classified as OAR.");
        error.statusCode = 400;
        throw error;
    }
    state.structureProfile = {
        structures: normalized,
        savedAt: new Date().toISOString(),
        reviewedAt: new Date().toISOString(),
        targetCount,
        oarCount
    };
    await writeSession(directory, state);

    return state.structureProfile;
}

async function runPatientPlan(sessionId, planConfig, runPatientDicomPlan) {
    const { directory, state } = await readSession(sessionId);
    if (state.status !== "imported" || !state.summary) {
        const error = new Error("Import the CT and RTSTRUCT before running a patient-case plan.");
        error.statusCode = 409;
        throw error;
    }
    if (!state.structureProfile || !Array.isArray(state.structureProfile.structures)) {
        const error = new Error("Save a reviewed target/OAR structure profile before running a plan.");
        error.statusCode = 409;
        throw error;
    }
    if (activeImports.has(sessionId)) {
        const error = new Error("Another matRad operation is already active for this case.");
        error.statusCode = 409;
        throw error;
    }

    const targetCount = state.structureProfile.structures.filter(item => item.role === "TARGET").length;
    const oarCount = state.structureProfile.structures.filter(item => item.role === "OAR").length;
    if (targetCount < 1 || oarCount < 1) {
        const error = new Error("The saved structure profile needs at least one TARGET and one OAR.");
        error.statusCode = 400;
        throw error;
    }

    const hasNamedTarget = state.structureProfile.structures.some(item =>
        item.role === "TARGET" &&
        /(^|[^a-z])(ptv|ctv|gtv|target|tumou?r|boost)([^a-z]|$)/i.test(item.name)
    );
    if (!hasNamedTarget) {
        const error = new Error(
            "No manually assigned TARGET structure has a target-like ROI name (GTV/CTV/PTV/target/tumour/boost). Patient planning remains blocked; do not relabel normal anatomy as a target."
        );
        error.statusCode = 400;
        throw error;
    }

    const hasOarObjectiveOrConstraint = state.structureProfile.structures.some(item =>
        item.role === "OAR" &&
        (item.objectiveType !== "none" || item.constraintType !== "none")
    );
    if (!hasOarObjectiveOrConstraint) {
        const error = new Error("Configure at least one OAR dose objective or dose constraint before running the patient plan.");
        error.statusCode = 400;
        throw error;
    }

    activeImports.add(sessionId);
    state.planStatus = "running";
    await writeSession(directory, state);

    try {
        const result = await runPatientDicomPlan(
            directory,
            state.structureProfile,
            planConfig
        );

        state.planStatus = "completed";
        state.lastPlan = {
            completedAt: new Date().toISOString(),
            dataset: "Imported CT + RTSTRUCT",
            planName: result.results && result.results.plan
                ? result.results.plan.name
                : "Patient-case photon research plan",
            resultsFile: "patient_plan_results.json",
            matFile: "patient_plan.mat"
        };
        await writeSession(directory, state);
        return result;
    } catch (error) {
        state.planStatus = "failed";
        state.lastPlan = {
            completedAt: new Date().toISOString(),
            error: String(error.message || error).slice(0, 1000)
        };
        await writeSession(directory, state);
        throw error;
    } finally {
        activeImports.delete(sessionId);
    }
}

async function deleteSession(sessionId) {
    const { directory } = await readSession(sessionId);
    if (activeImports.has(sessionId)) {
        const error = new Error("Cannot delete a DICOM session while matRad is importing it.");
        error.statusCode = 409;
        throw error;
    }
    await fs.rm(directory, { recursive: true, force: true });
}

module.exports = {
    createSession,
    listSessions,
    renameSession,
    storeDicomFile,
    importSession,
    getSessionSummary,
    getSessionDetails,
    saveStructureProfile,
    runPatientPlan,
    deleteSession
};
