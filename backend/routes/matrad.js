/*
 * Project: Medical Math
 * Author: Devjeet Kumar Dawn
 * Copyright (c) 2026 Devjeet Kumar Dawn
 * Project ID: MM-DEVJEET-2026
 *
 * Photon planning API.
 * Educational and research use only.
 */

const express = require("express");
const router = express.Router();

const { runMatRad, getMatRadResults, getExecutionStatus, inspectEngineResources } = require("../services/octave");
const workspaceStore = require("../services/workspace-store");
const { createBaseDataManager } = require("../services/base-data-manager");
const baseDataManager = createBaseDataManager();

const DEFAULT_PLAN = {
    dataset: "TG119",
    radiationMode: "photons",
    machine: "Generic",
    numOfFractions: 30,
    maxIterations: 500,
    convergenceTolerance: 1e-10,
    objectiveDefinitions: [],
    gantryAngles: [0, 72, 144, 216, 288],
    couchAngles: [0, 0, 0, 0, 0],
    beamletWidthMm: 5,
    doseGridResolutionMm: 5,
    isocenterMm: null,
    optimizer: "IPOPT",
    quantityOpt: "physicalDose",
    runSequencing: true,
    sequencingLevel: 5,
    runDAO: false,
    runForwardDoseCheck: false,
    objectives: {
        target: {
            enabled: false,
            structureName: "OuterTarget",
            penalty: 800,
            doseGy: 1.67
        },
        oar: {
            enabled: false,
            structureName: "Core",
            penalty: 400,
            doseGy: 1
        }
    }
};

function numberInRange(value, name, minimum, maximum, integer = false) {
    const number = Number(value);

    if (!Number.isFinite(number) ||
        number < minimum ||
        number > maximum ||
        (integer && !Number.isInteger(number))) {
        throw new Error(
            `${name} must be ${integer ? "an integer" : "a number"} between ${minimum} and ${maximum}.`
        );
    }

    return number;
}

function angleArray(value, fallback, name, allowDuplicates = false) {
    const input = value === undefined ? fallback : value;

    if (!Array.isArray(input) || input.length < 1 || input.length > 12) {
        throw new Error(`${name} must contain between 1 and 12 angles.`);
    }

    const angles = input.map((item, index) =>
        numberInRange(item, `${name}[${index + 1}]`, -360, 360)
    );

    if (!allowDuplicates && new Set(angles).size !== angles.length) {
        throw new Error(`${name} cannot contain duplicate angles.`);
    }

    return angles;
}

function validateObjective(input, kind) {
    const fallback = DEFAULT_PLAN.objectives[kind];
    const raw = input && typeof input === "object" ? input : {};

    const enabled = raw.enabled === true;

    if (!enabled) {
        return {
            enabled: false,
            structureName: fallback.structureName,
            penalty: fallback.penalty,
            doseGy: fallback.doseGy
        };
    }

    const structureName = String(
        raw.structureName || fallback.structureName
    ).trim();

    if (kind === "target" && structureName !== "OuterTarget") {
        throw new Error("The TG-119 target objective must use OuterTarget.");
    }

    if (kind === "oar" && !["Core", "BODY"].includes(structureName)) {
        throw new Error("The TG-119 OAR objective must use Core or BODY.");
    }

    return {
        enabled: true,
        structureName,
        penalty: numberInRange(
            raw.penalty,
            `${kind} objective penalty`,
            0.001,
            100000
        ),
        doseGy: numberInRange(
            raw.doseGy,
            `${kind} objective dose in Gy per fraction`,
            0.01,
            1000
        )
    };
}

function validateObjectiveDefinition(input, index) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new Error(`Objective ${index + 1} must be an object.`);
    }

    const structureName = String(input.structureName || "").trim();
    if (!structureName || structureName.length > 128) {
        throw new Error(`Objective ${index + 1} must identify a structure name (1-128 characters).`);
    }

    const supportedTypes = new Set([
        "squaredDeviation",
        "squaredUnderdosing",
        "squaredOverdosing",
        "meanDose",
        "eud"
    ]);
    const type = String(input.type || "");
    if (!supportedTypes.has(type)) {
        throw new Error(`Objective ${index + 1} has an unsupported objective type.`);
    }

    const meanDoseFunction = String(input.meanDoseFunction || "Quadratic").toLowerCase();
    if (!["linear", "quadratic"].includes(meanDoseFunction)) {
        throw new Error(`Objective ${index + 1} mean-dose function must be Linear or Quadratic.`);
    }

    const result = {
        structureName,
        type,
        penalty: numberInRange(
            input.penalty ?? 1,
            `Objective ${index + 1} penalty`,
            0.001,
            100000
        ),
        doseGy: numberInRange(
            input.doseGy ?? 1,
            `Objective ${index + 1} dose in Gy per fraction`,
            0.01,
            1000
        ),
        meanDoseFunction: meanDoseFunction === "linear" ? "Linear" : "Quadratic",
        eudExponent: numberInRange(
            input.eudExponent ?? 3.5,
            `Objective ${index + 1} EUD exponent`,
            0.1,
            20
        )
    };

    return result;
}

function validatePlan(input) {
    const body = input && typeof input === "object" &&
        !Array.isArray(input) ? input : {};

    const dataset = body.dataset === undefined
        ? DEFAULT_PLAN.dataset
        : String(body.dataset).trim();
    const supportedDatasets = new Set([
        "TG119",
        "PROSTATE",
        "LIVER",
        "HEAD_AND_NECK"
    ]);
    if (!supportedDatasets.has(dataset)) {
        throw new Error("Select one of the bundled matRad datasets: TG-119, CORT Prostate, CORT Liver, or CORT Head and Neck.");
    }

    if (body.radiationMode !== undefined &&
        body.radiationMode !== "photons") {
        throw new Error("This planning workflow currently supports photons only.");
    }

    if (body.machine !== undefined && body.machine !== "Generic") {
        throw new Error("This planning workflow currently supports the Generic photon machine only.");
    }

    if (body.optimizer !== undefined && body.optimizer !== "IPOPT") {
        throw new Error("Only IPOPT is enabled in the current GNU Octave configuration.");
    }

    if (body.quantityOpt !== undefined &&
        body.quantityOpt !== "physicalDose") {
        throw new Error("Only physical-dose optimization is currently enabled.");
    }

    const gantryAngles = angleArray(
        body.gantryAngles,
        DEFAULT_PLAN.gantryAngles,
        "Gantry angles"
    );

    const couchAngles = angleArray(
        body.couchAngles,
        DEFAULT_PLAN.couchAngles,
        "Couch angles",
        true
    );

    if (gantryAngles.length !== couchAngles.length) {
        throw new Error("Gantry and couch angle arrays must have the same number of entries.");
    }

    if (body.runSequencing !== undefined &&
        typeof body.runSequencing !== "boolean") {
        throw new Error("runSequencing must be true or false.");
    }

    if (body.runDAO !== undefined &&
        typeof body.runDAO !== "boolean") {
        throw new Error("runDAO must be true or false.");
    }
    if (body.runForwardDoseCheck !== undefined &&
        typeof body.runForwardDoseCheck !== "boolean") {
        throw new Error("runForwardDoseCheck must be true or false.");
    }

    const runSequencing = body.runSequencing ?? true;
    const runDAO = body.runDAO ?? false;

    if (runDAO && !runSequencing) {
        throw new Error("Direct Aperture Optimization requires MLC sequencing to be enabled.");
    }

    let isocenterMm = null;
    if (body.isocenterMm !== undefined && body.isocenterMm !== null) {
        if (!Array.isArray(body.isocenterMm) || body.isocenterMm.length !== 3) {
            throw new Error("isocenterMm must contain exactly three LPS coordinates in millimetres.");
        }
        isocenterMm = body.isocenterMm.map((value, index) =>
            numberInRange(value, "Isocentre coordinate " + ["X", "Y", "Z"][index], -2000, 2000)
        );
    }

    const objectives = body.objectives || {};
    const objectiveDefinitions = body.objectiveDefinitions === undefined
        ? []
        : body.objectiveDefinitions;

    const legacyTargetEnabled = objectives.target && objectives.target.enabled === true;
    const legacyOarEnabled = objectives.oar && objectives.oar.enabled === true;
    if (dataset !== "TG119" && (legacyTargetEnabled || legacyOarEnabled)) {
        throw new Error("The quick Target/OAR objective controls are TG-119-specific. For CORT datasets, use Advanced structure objectives or retain the dataset's bundled native objectives.");
    }

    if (!Array.isArray(objectiveDefinitions) || objectiveDefinitions.length > 32) {
        throw new Error("objectiveDefinitions must contain no more than 32 objective entries.");
    }

    return {
        dataset,
        radiationMode: "photons",
        machine: "Generic",
        numOfFractions: numberInRange(
            body.numOfFractions ?? DEFAULT_PLAN.numOfFractions,
            "Number of fractions",
            1,
            100,
            true
        ),
        maxIterations: numberInRange(
            body.maxIterations ?? DEFAULT_PLAN.maxIterations,
            "Maximum optimizer iterations",
            1,
            10000,
            true
        ),
        convergenceTolerance: numberInRange(
            body.convergenceTolerance ?? DEFAULT_PLAN.convergenceTolerance,
            "IPOPT convergence tolerance",
            1e-12,
            1e-2
        ),
        objectiveDefinitions: objectiveDefinitions.map(validateObjectiveDefinition),
        gantryAngles,
        couchAngles,
        beamletWidthMm: numberInRange(
            body.beamletWidthMm ?? DEFAULT_PLAN.beamletWidthMm,
            "Beamlet width",
            1,
            20
        ),
        doseGridResolutionMm: numberInRange(
            body.doseGridResolutionMm ?? DEFAULT_PLAN.doseGridResolutionMm,
            "Dose-grid resolution",
            1,
            20
        ),
        isocenterMm,
        optimizer: "IPOPT",
        quantityOpt: "physicalDose",
        runSequencing,
        sequencingLevel: numberInRange(
            body.sequencingLevel ?? DEFAULT_PLAN.sequencingLevel,
            "MLC sequencing stratification levels",
            1,
            50,
            true
        ),
        runDAO,
        runForwardDoseCheck: body.runForwardDoseCheck ?? false,
        objectives: {
            target: validateObjective(objectives.target, "target"),
            oar: validateObjective(objectives.oar, "oar")
        }
    };
}

router.get("/progress", (req, res) => {
    res.json({
        status: "success",
        execution: getExecutionStatus()
    });
});

router.get("/status", (req, res) => {
    res.json({
        status: "success",
        message: "matRad photon planning API is available.",
        supported: {
            radiationMode: ["photons"],
            machine: ["Generic"],
            optimizer: ["IPOPT"],
            quantity: ["physicalDose"],
            datasets: [
                { id: "TG119", label: "TG-119 benchmark" },
                { id: "PROSTATE", label: "CORT — Prostate" },
                { id: "LIVER", label: "CORT — Liver" },
                { id: "HEAD_AND_NECK", label: "CORT — Head and Neck" }
            ],
            optimizerOptions: {
                maxIterations: { minimum: 1, maximum: 10000, default: 500 },
                convergenceTolerance: {
                    minimum: 1e-12,
                    maximum: 1e-2,
                    default: 1e-10
                }
            },
            objectiveTypes: [
                "squaredDeviation",
                "squaredUnderdosing",
                "squaredOverdosing",
                "meanDose",
                "eud"
            ],
            doseCalculations: { influenceMatrix: true, forwardDose: true, forwardDoseVerification: true },
            sequencing: {
                enabledForPhotonPlans: true,
                minimumStratificationLevels: 1,
                maximumStratificationLevels: 50,
                defaultStratificationLevels: 5
            },
            dataset: "TG-119"
        }
    });
});

router.get("/resources", async (req, res) => {
    try {
        const inventory = await inspectEngineResources();
        res.json({
            status: "success",
            message: "Read-only matRad resource inventory completed.",
            resources: inventory.resources,
            logs: inventory.logs
        });
    } catch (error) {
        res.status(500).json({
            status: "error",
            message: "Could not inspect installed matRad resources.",
            error: error.message
        });
    }
});

router.get("/base-data/managed", async (req, res) => {
    try {
        const items = await baseDataManager.listManagedMachineFiles();
        res.json({
            status: "success",
            items,
            sourceDirectory: "matRad/matRad/basedata",
            stagedDirectory: "backend/data/base-data-management/staged-machine-files",
            warning: "Staged copies only. The original matRad machine files are not modified or commissioned."
        });
    } catch (error) {
        res.status(500).json({ status: "error", message: "Could not list staged machine files.", error: error.message });
    }
});

router.post("/base-data/managed", async (req, res) => {
    try {
        const item = await baseDataManager.stageMachineFile(req.body || {});
        res.status(201).json({
            status: "success",
            message: "Machine base-data file staged as an immutable review copy.",
            item
        });
    } catch (error) {
        res.status(error.statusCode || 400).json({
            status: "error",
            message: error.message
        });
    }
});

router.delete("/base-data/managed/:id", async (req, res) => {
    try {
        const result = await baseDataManager.deleteManagedMachineFile(req.params.id);
        res.json({ status: "success", message: "Staged copy deleted; original matRad source preserved.", result });
    } catch (error) {
        res.status(error.code === "ENOENT" ? 404 : 400).json({ status: "error", message: error.message });
    }
});

router.get("/base-data/biological-profiles", async (req, res) => {
    try {
        const profiles = await baseDataManager.listBiologicalProfiles();
        res.json({
            status: "success",
            profiles,
            warning: "Profiles are research drafts. They do not edit machine kernel/base data and are not validated for clinical use."
        });
    } catch (error) {
        res.status(500).json({ status: "error", message: "Could not list biological parameter profiles.", error: error.message });
    }
});

router.post("/base-data/biological-profiles", async (req, res) => {
    try {
        const profile = await baseDataManager.saveBiologicalProfile(req.body || {});
        res.status(201).json({
            status: "success",
            message: "Biological tissue-parameter profile saved as a draft.",
            profile
        });
    } catch (error) {
        res.status(400).json({ status: "error", message: error.message });
    }
});

router.delete("/base-data/biological-profiles/:id", async (req, res) => {
    try {
        const result = await baseDataManager.deleteBiologicalProfile(req.params.id);
        res.json({ status: "success", message: "Biological profile deleted.", result });
    } catch (error) {
        res.status(error.code === "ENOENT" ? 404 : 400).json({ status: "error", message: error.message });
    }
});

router.get("/results", async (req, res) => {
    try {
        const results = await getMatRadResults();

        res.json({
            status: "success",
            message: "Latest matRad results retrieved.",
            results
        });
    } catch (error) {
        const statusCode = error.code === "ENOENT" ? 404 : 500;

        res.status(statusCode).json({
            status: "error",
            message: statusCode === 404
                ? "No exported matRad results are available yet."
                : "Could not read matRad results."
        });
    }
});

// Research sessions
router.get("/workspace/sessions", async (req, res) => {
    try {
        res.json({
            status: "success",
            sessions: await workspaceStore.listSessions()
        });
    } catch (error) {
        res.status(500).json({
            status: "error",
            message: "Could not retrieve research sessions."
        });
    }
});

router.post("/workspace/sessions", async (req, res) => {
    try {
        const session = await workspaceStore.createSession(
            req.body && req.body.name
        );

        res.status(201).json({
            status: "success",
            session
        });
    } catch (error) {
        res.status(400).json({
            status: "error",
            message: error.message
        });
    }
});

// Saved planning configurations
router.get("/workspace/presets", async (req, res) => {
    try {
        res.json({
            status: "success",
            presets: await workspaceStore.listPresets()
        });
    } catch (error) {
        res.status(500).json({
            status: "error",
            message: "Could not retrieve planning presets."
        });
    }
});

router.post("/workspace/presets", async (req, res) => {
    try {
        const config = validatePlan(req.body && req.body.config);
        const preset = await workspaceStore.savePreset(
            req.body && req.body.name,
            config
        );

        res.status(201).json({
            status: "success",
            preset
        });
    } catch (error) {
        res.status(400).json({
            status: "error",
            message: error.message
        });
    }
});

router.delete("/workspace/presets/:id", async (req, res) => {
    try {
        await workspaceStore.deletePreset(req.params.id);

        res.json({
            status: "success",
            message: "Planning preset deleted."
        });
    } catch (error) {
        res.status(400).json({
            status: "error",
            message: error.message
        });
    }
});

// Calculation history
router.get("/workspace/history", async (req, res) => {
    try {
        const sessionId = req.query.sessionId
            ? String(req.query.sessionId)
            : "";

        res.json({
            status: "success",
            history: await workspaceStore.listRuns(sessionId)
        });
    } catch (error) {
        res.status(500).json({
            status: "error",
            message: "Could not retrieve calculation history."
        });
    }
});

router.get("/workspace/history/:id/results", async (req, res) => {
    try {
        const results = await workspaceStore.getRunResults(req.params.id);

        if (!results) {
            return res.status(404).json({
                status: "error",
                message: "A successful result snapshot was not found for this run."
            });
        }

        res.json({
            status: "success",
            results
        });
    } catch (error) {
        res.status(500).json({
            status: "error",
            message: "Could not retrieve the saved result snapshot."
        });
    }
});

router.get("/workspace/history/:id/logs", async (req, res) => {
    try {
        const logs = await workspaceStore.getRunLogs(req.params.id);

        if (logs === null) {
            return res.status(404).json({
                status: "error",
                message: "Calculation run not found."
            });
        }

        res.json({
            status: "success",
            logs
        });
    } catch (error) {
        res.status(500).json({
            status: "error",
            message: "Could not retrieve calculation logs."
        });
    }
});

// Run matRad and archive each execution independently.
router.post("/run", async (req, res) => {
    const body = req.body && typeof req.body === "object"
        ? req.body
        : {};

    let config;
    let session;
    const startedAt = new Date().toISOString();
    const startedClock = Date.now();

    try {
        config = validatePlan(body.config || body);

        session = body.sessionId
            ? await workspaceStore.getSession(String(body.sessionId))
            : await workspaceStore.ensureDefaultSession();

        if (!session) {
            return res.status(400).json({
                status: "error",
                message: "The selected research session was not found. Refresh the workspace and try again."
            });
        }
    } catch (error) {
        return res.status(400).json({
            status: "error",
            message: error.message
        });
    }

    try {
        const result = await runMatRad(config);
        const record = await workspaceStore.recordRun({
            sessionId: session.id,
            name: body.runName,
            config,
            status: "success",
            startedAt,
            durationMs: Date.now() - startedClock,
            results: result.results,
            logs: result.logs,
            message: result.message
        });

        return res.json({
            ...result,
            run: record
        });
    } catch (error) {
        console.error("matRad execution failed:", error);

        let record = null;

        try {
            record = await workspaceStore.recordRun({
                sessionId: session.id,
                name: body.runName,
                config,
                status: "error",
                startedAt,
                durationMs: Date.now() - startedClock,
                logs: error.message,
                message: error.message
            });
        } catch (archiveError) {
            console.error("Could not archive failed run:", archiveError);
        }

        return res.status(500).json({
            status: "error",
            message: "matRad computation failed.",
            error: error.message,
            run: record
        });
    }
});

module.exports = router;
module.exports.validatePlan = validatePlan;
