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

function normalizeImportedStructures(value) {
    if (Array.isArray(value)) {
        return value.filter(item => item && typeof item === "object" && !Array.isArray(item));
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
        return [value];
    }
    return [];
}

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
    return { id, createdAt: state.createdAt };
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
                planStatus: state.patientPlan?.status || "not_run",
                hasStructureReview: Boolean(state.roleReview),
                lastPlanAt: state.patientPlan?.completedAt || null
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
    if (activeImports.has(sessionId)) {
        const error = new Error("A matRad operation is active for this research case.");
        error.statusCode = 409;
        throw error;
    }

    state.label = label;
    state.labelUpdatedAt = new Date().toISOString();
    await writeSession(directory, state);
    return {
        id: state.id,
        label: state.label,
        labelUpdatedAt: state.labelUpdatedAt
    };
}

async function getSessionSummary(sessionId) {
    const { state } = await readSession(sessionId);
    if (state.status !== "imported" || !state.summary) {
        const error = new Error("This DICOM session has not been imported successfully.");
        error.statusCode = 409;
        throw error;
    }

    return {
        label: state.label || "Research case " + state.id.slice(0, 8),
        summary: state.summary,
        roleReview: state.roleReview || null,
        patientPlan: state.patientPlan || null
    };
}

async function saveStructureRoles(sessionId, submittedRoles) {
    const { directory, state } = await readSession(sessionId);

    if (state.status !== "imported" || !state.summary) {
        const error = new Error("Import CT and RTSTRUCT successfully before reviewing structure roles.");
        error.statusCode = 409;
        throw error;
    }

    if (activeImports.has(sessionId)) {
        const error = new Error("Structure roles cannot be changed while a matRad operation is running.");
        error.statusCode = 409;
        throw error;
    }

    const structures = normalizeImportedStructures(state.summary.structures);

    if (!structures.length) {
        const error = new Error("The imported dataset contains no structures to review.");
        error.statusCode = 409;
        throw error;
    }

    if (!Array.isArray(submittedRoles) || submittedRoles.length !== structures.length) {
        const error = new Error("Submit one role selection for every imported structure.");
        error.statusCode = 400;
        throw error;
    }

    const allowedRoles = new Set(["TARGET", "OAR", "IGNORE"]);
    const submittedByName = new Map();

    for (const item of submittedRoles) {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
            const error = new Error("Each structure role selection must be an object.");
            error.statusCode = 400;
            throw error;
        }

        const name = typeof item.name === "string" ? item.name : "";
        const role = typeof item.role === "string" ? item.role.toUpperCase() : "";

        if (!name || !allowedRoles.has(role)) {
            const error = new Error("Each structure must have a valid name and a role of TARGET, OAR or IGNORE.");
            error.statusCode = 400;
            throw error;
        }

        if (submittedByName.has(name)) {
            const error = new Error("A structure role was submitted more than once: " + name);
            error.statusCode = 400;
            throw error;
        }

        const alphaRaw = item.alphaX;
        const betaRaw = item.betaX;
        const alphaBlank = alphaRaw === undefined || alphaRaw === null || alphaRaw === "";
        const betaBlank = betaRaw === undefined || betaRaw === null || betaRaw === "";
        if (alphaBlank !== betaBlank) {
            const error = new Error("Enter both AlphaX and BetaX for " + name + ", or leave both blank.");
            error.statusCode = 400;
            throw error;
        }

        let alphaX = null;
        let betaX = null;
        if (!alphaBlank) {
            alphaX = Number(alphaRaw);
            betaX = Number(betaRaw);
            if (!Number.isFinite(alphaX) || alphaX < 0.000001 || alphaX > 100 ||
                !Number.isFinite(betaX) || betaX < 0.000001 || betaX > 100) {
                const error = new Error("AlphaX and BetaX for " + name + " must both be between 0.000001 and 100.");
                error.statusCode = 400;
                throw error;
            }
        }

        submittedByName.set(name, { role, alphaX, betaX });
    }

    const roles = structures.map(structure => {
        const name = String(structure.name || "");
        if (!submittedByName.has(name)) {
            const error = new Error("Missing role selection for imported structure: " + name);
            error.statusCode = 400;
            throw error;
        }

        const submitted = submittedByName.get(name);
        return {
            name,
            inferredType: String(structure.type || "Unclassified"),
            role: submitted.role,
            alphaX: submitted.alphaX,
            betaX: submitted.betaX
        };
    });

    const targetCount = roles.filter(item => item.role === "TARGET").length;
    const oarCount = roles.filter(item => item.role === "OAR").length;
    const ignoredCount = roles.filter(item => item.role === "IGNORE").length;

    state.roleReview = {
        status: targetCount > 0 ? "ready_for_planning_review" : "target_required",
        reviewedAt: new Date().toISOString(),
        roles,
        targetCount,
        oarCount,
        ignoredCount,
        planningReady: targetCount > 0,
        notice: targetCount > 0
            ? "Structure roles were explicitly reviewed. Dataset geometry, target contours, machine configuration and planning prerequisites still require separate review."
            : "No TARGET structure has been assigned. Target-directed planning remains disabled."
    };

    if (state.patientPlan && state.patientPlan.status === "completed") {
        state.patientPlan.status = "stale";
        state.patientPlan.staleReason = "Structure roles or tissue parameters were changed after this calculation.";
    }

    await writeSession(directory, state);

    return {
        summary: state.summary,
        roleReview: state.roleReview,
        patientPlan: state.patientPlan || null
    };
}

async function runPatientPlan(sessionId, planConfig, runPatientMatRad) {
    const { directory, state } = await readSession(sessionId);

    if (state.status !== "imported" || !state.summary) {
        const error = new Error("Import CT and RTSTRUCT successfully before planning.");
        error.statusCode = 409;
        throw error;
    }

    if (!state.roleReview || !state.roleReview.planningReady) {
        const error = new Error("Review all structure roles and confirm at least one TARGET before planning.");
        error.statusCode = 409;
        throw error;
    }

    if (activeImports.has(sessionId)) {
        const error = new Error("Another matRad operation is already running for this import session.");
        error.statusCode = 409;
        throw error;
    }

    const targetRoles = state.roleReview.roles.filter(item => item.role === "TARGET");
    for (const target of targetRoles) {
        const structure = normalizeImportedStructures(state.summary.structures).find(
            item => String(item.name || "").trim() === String(target.name || "").trim()
        );
        if (!structure || !(Number(structure.voxelCount) > 0)) {
            const error = new Error("TARGET structure has no imported contour voxels: " + target.name);
            error.statusCode = 400;
            throw error;
        }
    }

    const startedAt = new Date().toISOString();
    state.patientPlan = {
        status: "running",
        startedAt,
        message: "Imported CT research calculation is running."
    };
    await writeSession(directory, state);
    activeImports.add(sessionId);

    try {
        const execution = await runPatientMatRad(directory, planConfig, state.roleReview);
        const logsPath = path.join(directory, "patient_plan", "execution.log");
        await fs.writeFile(logsPath, execution.logs || "", "utf8");

        state.patientPlan = {
            status: "completed",
            startedAt,
            completedAt: new Date().toISOString(),
            dataset: state.summary.dataset,
            plan: execution.results.plan || {},
            resultsFile: "patient_plan/matRad_results.json",
            numericResultsFile: "patient_plan/matRad_numeric_results.mat",
            message: "Imported CT research calculation completed."
        };
        await writeSession(directory, state);

        return {
            patientPlan: state.patientPlan,
            results: execution.results
        };
    } catch (error) {
        state.patientPlan = {
            status: "failed",
            startedAt,
            completedAt: new Date().toISOString(),
            message: String(error.message || error).slice(0, 4000)
        };
        await writeSession(directory, state);
        throw error;
    } finally {
        activeImports.delete(sessionId);
    }
}

async function getPatientPlanResults(sessionId) {
    const { directory, state } = await readSession(sessionId);
    if (!state.patientPlan || state.patientPlan.status !== "completed") {
        const error = new Error("No completed imported CT research calculation is available.");
        error.statusCode = 409;
        throw error;
    }

    const resultsPath = path.join(directory, "patient_plan", "matRad_results.json");
    try {
        const text = await fs.readFile(resultsPath, "utf8");
        return JSON.parse(text);
    } catch (error) {
        if (error.code === "ENOENT") {
            const missing = new Error("The saved imported CT planning result file was not found.");
            missing.statusCode = 404;
            throw missing;
        }
        throw error;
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
    saveStructureRoles,
    runPatientPlan,
    getPatientPlanResults,
    deleteSession
};
