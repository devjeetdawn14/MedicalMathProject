/*
 * Medical Math native DICOM import API.
 * Local educational/research workflow only. No treatment planning is run here.
 */

const express = require("express");
const router = express.Router();

// This development endpoint is intended for the local Medical Math UI only.
const ALLOWED_UI_ORIGINS = new Set([
    "http://localhost:8080",
    "http://127.0.0.1:8080"
]);

router.use((req, res, next) => {
    const origin = req.get("Origin");
    if (!origin || ALLOWED_UI_ORIGINS.has(origin)) {
        return next();
    }
    return res.status(403).json({
        status: "error",
        message: "The local DICOM import API only accepts requests from the Medical Math workstation UI."
    });
});

const {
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
} = require("../services/dicom-sessions");

const {
    runPatientDicomImport,
    runPatientDicomPlan
} = require("../services/octave");

function sendError(res, error) {
    const statusCode = Number.isInteger(error.statusCode)
        ? error.statusCode
        : 500;

    res.status(statusCode).json({
        status: "error",
        message: error.message || "DICOM import request failed."
    });
}

router.get("/sessions", async (req, res) => {
    try {
        res.json({
            status: "success",
            sessions: await listSessions()
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.post("/sessions", async (req, res) => {
    try {
        const session = await createSession();
        res.status(201).json({
            status: "success",
            sessionId: session.id,
            createdAt: session.createdAt,
            message: "Local DICOM import session created."
        });
    } catch (error) {
        sendError(res, error);
    }
});

// Each file is streamed as application/dicom. The API generates safe filenames;
// the browser does not control server-side paths or filenames.
router.put("/sessions/:id/files/:kind/:index", async (req, res) => {
    try {
        const index = Number(req.params.index);
        if (!Number.isInteger(index)) {
            const error = new Error("File index must be an integer.");
            error.statusCode = 400;
            throw error;
        }

        const uploaded = await storeDicomFile(
            req.params.id,
            req.params.kind,
            index,
            req
        );

        res.status(201).json({
            status: "success",
            message: "DICOM file uploaded.",
            uploaded
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.post("/sessions/:id/import", async (req, res) => {
    try {
        const summary = await importSession(
            req.params.id,
            runPatientDicomImport
        );

        res.json({
            status: "success",
            message: "CT and RTSTRUCT were imported by matRad.",
            summary
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.patch("/sessions/:id/label", async (req, res) => {
    try {
        const result = await renameSession(
            req.params.id,
            req.body && req.body.label
        );
        res.json({
            status: "success",
            message: "Research case label updated.",
            session: result
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.get("/sessions/:id", async (req, res) => {
    try {
        const details = await getSessionDetails(req.params.id);
        res.json({
            status: "success",
            ...details
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.put("/sessions/:id/structure-profile", async (req, res) => {
    try {
        const structureProfile = await saveStructureProfile(
            req.params.id,
            req.body
        );
        res.json({
            status: "success",
            message: "Structure roles and tissue parameters saved.",
            structureProfile
        });
    } catch (error) {
        sendError(res, error);
    }
});

function numberInRange(value, label, minimum, maximum, integer = false) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < minimum || number > maximum ||
        (integer && !Number.isInteger(number))) {
        const error = new Error(label + " must be " +
            (integer ? "an integer" : "a number") +
            " between " + minimum + " and " + maximum + ".");
        error.statusCode = 400;
        throw error;
    }
    return number;
}

function angleList(value, label) {
    if (!Array.isArray(value) || value.length < 1 || value.length > 12) {
        const error = new Error(label + " must contain between 1 and 12 angles.");
        error.statusCode = 400;
        throw error;
    }
    const values = value.map((entry, index) =>
        numberInRange(entry, label + "[" + (index + 1) + "]", -360, 360)
    );
    return values;
}

router.post("/sessions/:id/plan", async (req, res) => {
    try {
        const body = req.body && typeof req.body === "object" ? req.body : {};
        const gantryAngles = angleList(body.gantryAngles, "Gantry angles");
        const couchAngles = angleList(body.couchAngles, "Couch angles");

        if (gantryAngles.length !== couchAngles.length) {
            const error = new Error("Gantry and couch angle arrays must have the same number of entries.");
            error.statusCode = 400;
            throw error;
        }
        if (new Set(gantryAngles).size !== gantryAngles.length) {
            const error = new Error("Gantry angles cannot contain duplicates.");
            error.statusCode = 400;
            throw error;
        }
        if (body.runSequencing !== undefined && typeof body.runSequencing !== "boolean") {
            const error = new Error("runSequencing must be true or false.");
            error.statusCode = 400;
            throw error;
        }

        const config = {
            numOfFractions: numberInRange(body.numOfFractions, "Number of fractions", 1, 100, true),
            gantryAngles,
            couchAngles,
            beamletWidthMm: numberInRange(body.beamletWidthMm, "Beamlet width", 1, 20),
            doseGridResolutionMm: numberInRange(body.doseGridResolutionMm, "Dose-grid resolution", 1, 20),
            maxIterations: numberInRange(body.maxIterations, "Maximum iterations", 1, 5000, true),
            convergenceTolerance: numberInRange(body.convergenceTolerance, "Convergence tolerance", 1e-12, 1e-2),
            runSequencing: body.runSequencing !== false
        };

        const result = await runPatientPlan(
            req.params.id,
            config,
            runPatientDicomPlan
        );

        // Keep Octave stdout/stderr in the local backend process rather than
        // returning file paths or technical logs to browser clients.
        res.json({
            status: "success",
            results: result.results,
            message: "Imported CT/RTSTRUCT patient-case photon research planning completed."
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.delete("/sessions/:id", async (req, res) => {
    try {
        await deleteSession(req.params.id);
        res.json({
            status: "success",
            message: "Imported DICOM session and saved matRad data were deleted."
        });
    } catch (error) {
        sendError(res, error);
    }
});

module.exports = router;
