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
    saveStructureRoles,
    runPatientPlan,
    getPatientPlanResults,
    deleteSession
} = require("../services/dicom-sessions");

const { runPatientDicomImport, runPatientMatRad } = require("../services/octave");
const { validatePatientPlanConfig } = require("../services/patient-plan-config");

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
        const session = await renameSession(
            req.params.id,
            req.body && req.body.label
        );
        res.json({
            status: "success",
            message: "Research case label updated.",
            session
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.get("/sessions/:id", async (req, res) => {
    try {
        const session = await getSessionSummary(req.params.id);
        res.json({
            status: "success",
            label: session.label,
            summary: session.summary,
            roleReview: session.roleReview,
            patientPlan: session.patientPlan
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.put("/sessions/:id/roles", async (req, res) => {
    try {
        const session = await saveStructureRoles(
            req.params.id,
            req.body && req.body.roles
        );

        res.json({
            status: "success",
            message: session.roleReview.planningReady
                ? "Structure roles saved. Target-directed planning prerequisites still require review."
                : "Structure roles saved. A TARGET structure is still required before target-directed planning.",
            summary: session.summary,
            roleReview: session.roleReview,
            patientPlan: session.patientPlan
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.post("/sessions/:id/plan", async (req, res) => {
    try {
        const session = await getSessionSummary(req.params.id);
        let config;
        try {
            config = validatePatientPlanConfig(
                req.body && req.body.config,
                session.roleReview,
                session.summary.structures || []
            );
        } catch (validationError) {
            validationError.statusCode = 400;
            throw validationError;
        }

        const execution = await runPatientPlan(
            req.params.id,
            config,
            runPatientMatRad
        );

        res.json({
            status: "success",
            message: "Imported CT research calculation completed.",
            patientPlan: execution.patientPlan,
            results: execution.results
        });
    } catch (error) {
        sendError(res, error);
    }
});

router.get("/sessions/:id/plan/results", async (req, res) => {
    try {
        const results = await getPatientPlanResults(req.params.id);
        res.json({
            status: "success",
            results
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
