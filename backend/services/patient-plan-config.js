/*
 * Patient-data planning configuration validation.
 * This validates the separate imported CT + RTSTRUCT research workflow.
 */
"use strict";

function numberInRange(value, label, minimum, maximum, integer = false) {
    const number = Number(value);
    if (!Number.isFinite(number) ||
        number < minimum ||
        number > maximum ||
        (integer && !Number.isInteger(number))) {
        throw new Error(
            label + " must be " + (integer ? "an integer" : "a number") +
            " between " + minimum + " and " + maximum + "."
        );
    }
    return number;
}

function validateAngles(value, label, allowDuplicates = false) {
    if (!Array.isArray(value) || value.length < 1 || value.length > 12) {
        throw new Error(label + " must contain between 1 and 12 angles.");
    }

    const angles = value.map((item, index) =>
        numberInRange(item, label + "[" + (index + 1) + "]", -360, 360)
    );

    if (!allowDuplicates && new Set(angles).size !== angles.length) {
        throw new Error(label + " cannot contain duplicate angles.");
    }

    return angles;
}

function validateObjective(input, index, rolesByName) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new Error("Objective " + (index + 1) + " must be an object.");
    }

    const structureName = String(input.structureName || "").trim();
    if (!structureName || structureName.length > 128) {
        throw new Error("Objective " + (index + 1) + " must identify a structure name.");
    }

    const role = rolesByName.get(structureName);
    if (!role) {
        throw new Error('Objective ' + (index + 1) + ' references an unknown structure: "' + structureName + '".');
    }
    if (role === "IGNORE") {
        throw new Error('Objective ' + (index + 1) + ' cannot target an ignored structure: "' + structureName + '".');
    }

    const type = String(input.type || "");
    const supported = new Set([
        "squaredDeviation",
        "squaredUnderdosing",
        "squaredOverdosing",
        "meanDose",
        "eud"
    ]);
    if (!supported.has(type)) {
        throw new Error("Objective " + (index + 1) + " has an unsupported type.");
    }
    if (role === "TARGET" && !["squaredDeviation", "squaredUnderdosing"].includes(type)) {
        throw new Error("TARGET structures support squared deviation or squared underdosing objectives only.");
    }
    if (role === "OAR" && !["squaredOverdosing", "meanDose", "eud"].includes(type)) {
        throw new Error("OAR structures support squared overdosing, mean dose or EUD objectives only.");
    }

    if (type === "squaredUnderdosing" && role !== "TARGET") {
        throw new Error("Squared underdosing requires a TARGET structure: " + structureName + ".");
    }
    if (type === "squaredOverdosing" && role !== "OAR") {
        throw new Error("Squared overdosing requires an OAR structure: " + structureName + ".");
    }

    const meanDoseFunction = String(input.meanDoseFunction || "Quadratic").toLowerCase();
    if (!["linear", "quadratic"].includes(meanDoseFunction)) {
        throw new Error("Objective " + (index + 1) + " mean-dose function must be Linear or Quadratic.");
    }

    return {
        structureName,
        type,
        penalty: numberInRange(input.penalty ?? 1, "Objective " + (index + 1) + " penalty", 0.001, 100000),
        doseGy: numberInRange(input.doseGy ?? 1, "Objective " + (index + 1) + " dose in Gy per fraction", 0.01, 1000),
        meanDoseFunction: meanDoseFunction === "linear" ? "Linear" : "Quadratic",
        eudExponent: numberInRange(input.eudExponent ?? 3.5, "Objective " + (index + 1) + " EUD exponent", 0.1, 20)
    };
}

function isLikelyTargetName(name) {
    return /ptv|ctv|gtv|target|tumou?r|boost/i.test(String(name || ""));
}

function validateConstraint(input, index, rolesByName) {
    if (!input || typeof input !== "object" || Array.isArray(input)) {
        throw new Error("Constraint " + (index + 1) + " must be an object.");
    }

    const structureName = String(input.structureName || "").trim();
    if (!structureName || structureName.length > 128) {
        throw new Error("Constraint " + (index + 1) + " must identify a structure name.");
    }

    const role = rolesByName.get(structureName);
    if (!role || role === "IGNORE") {
        throw new Error('Constraint ' + (index + 1) + ' references an unknown or ignored structure: "' + structureName + '".');
    }

    const type = String(input.type || "");
    if (!["minDose", "maxDose", "maxMeanDose"].includes(type)) {
        throw new Error("Constraint " + (index + 1) + " has an unsupported type.");
    }
    if (type === "minDose" && role !== "TARGET") {
        throw new Error("A minimum-dose constraint is only valid for a TARGET: " + structureName + ".");
    }
    if (["maxDose", "maxMeanDose"].includes(type) && role !== "OAR") {
        throw new Error("Maximum-dose constraints are only valid for an OAR: " + structureName + ".");
    }

    return {
        structureName,
        type,
        doseGyPerFraction: numberInRange(
            input.doseGyPerFraction ?? input.doseGy ?? 1,
            "Constraint " + (index + 1) + " dose in Gy per fraction",
            0.01,
            1000
        )
    };
}

function validatePatientPlanConfig(input, roleReview, structures) {
    const body = input && typeof input === "object" && !Array.isArray(input)
        ? input
        : {};

    const radiationMode = String(body.radiationMode || "photons").toLowerCase();
    if (!["photons", "protons", "carbon"].includes(radiationMode)) {
        throw new Error("Imported research planning supports photons, protons or carbon with Generic matRad base data only.");
    }
    if (body.machine !== undefined && body.machine !== "Generic") {
        throw new Error("Imported research planning currently supports matRad Generic base data only.");
    }
    if (body.optimizer !== undefined && body.optimizer !== "IPOPT") {
        throw new Error("Only IPOPT is enabled in the current GNU Octave configuration.");
    }

    const bioModel = String(body.bioModel || "none").trim();
    const optimizationQuantity = String(
        body.optimizationQuantity || body.quantityOpt || "physicalDose"
    );
    const supportedQuantities = new Set([
        "physicalDose", "RBExDose", "effect", "BED"
    ]);
    if (!supportedQuantities.has(optimizationQuantity)) {
        throw new Error("Optimization quantity must be physicalDose, RBExDose, effect or BED.");
    }
    if (radiationMode === "photons" && optimizationQuantity === "RBExDose") {
        throw new Error("Photon plans use RBE=1.0; photon RBE-weighted optimization is not enabled.");
    }

    const supportedBiologicalModels = radiationMode === "photons"
        ? new Set(["none"])
        : radiationMode === "protons"
            ? new Set(["none", "MCN", "WED", "CAR"])
            : new Set(["none", "LEM", "MKM"]);

    if (!supportedBiologicalModels.has(bioModel)) {
        throw new Error(
            "Selected biological model is not enabled for " + radiationMode +
            " in this Generic-machine research workflow."
        );
    }

    const usesBiologicalOptimization = optimizationQuantity !== "physicalDose";
    if (usesBiologicalOptimization && radiationMode !== "photons" && bioModel === "none") {
        throw new Error("Particle biological optimization requires a compatible biological model.");
    }

    if (body.runForwardDoseCheck !== undefined &&
        typeof body.runForwardDoseCheck !== "boolean") {
        throw new Error("runForwardDoseCheck must be true or false.");
    }

    const syntheticMotionInput = body.syntheticMotion === undefined
        ? {}
        : body.syntheticMotion;
    if (!syntheticMotionInput || typeof syntheticMotionInput !== "object" ||
        Array.isArray(syntheticMotionInput)) {
        throw new Error("syntheticMotion must be an object.");
    }
    const syntheticMotionEnabled = syntheticMotionInput.enabled ?? false;
    if (typeof syntheticMotionEnabled !== "boolean") {
        throw new Error("Synthetic 4D motion enabled must be true or false.");
    }
    const syntheticMotion = {
        enabled: syntheticMotionEnabled,
        phaseCount: numberInRange(
            syntheticMotionInput.phaseCount ?? 5,
            "Synthetic 4D phase count",
            2,
            8,
            true
        ),
        motionPeriodSeconds: numberInRange(
            syntheticMotionInput.motionPeriodSeconds ?? 2.5,
            "Synthetic respiratory motion period",
            0.5,
            10
        ),
        amplitudeMmXYZ: (() => {
            const amplitude = syntheticMotionInput.amplitudeMmXYZ ?? [5, 0, 0];
            if (!Array.isArray(amplitude) || amplitude.length !== 3) {
                throw new Error("Synthetic 4D amplitude must contain X, Y and Z millimetres.");
            }
            return amplitude.map((value, index) =>
                numberInRange(
                    value,
                    "Synthetic 4D amplitude " + ["X", "Y", "Z"][index],
                    -20,
                    20
                )
            );
        })()
    };
    if (syntheticMotion.enabled &&
        syntheticMotion.amplitudeMmXYZ.every(value => value === 0)) {
        throw new Error("Synthetic 4D motion requires a non-zero displacement amplitude.");
    }
    if (syntheticMotion.enabled && radiationMode !== "photons") {
        throw new Error("Synthetic 4D motion is currently limited to the photon research workflow.");
    }
    if (syntheticMotion.enabled &&
        (body.bioModel && String(body.bioModel) !== "none" ||
         (body.optimizationQuantity && String(body.optimizationQuantity) !== "physicalDose") ||
         (body.quantityOpt && String(body.quantityOpt) !== "physicalDose"))) {
        throw new Error("Synthetic 4D mode currently supports physical-dose optimization only; disable synthetic motion for biological calculations.");
    }

    if (!roleReview || !Array.isArray(roleReview.roles) || roleReview.roles.length !== structures.length) {
        throw new Error("Review and save the role of every imported structure before planning.");
    }

    const rolesByName = new Map();
    roleReview.roles.forEach(item => {
        const name = String(item.name || "").trim();
        const role = String(item.role || "").toUpperCase();
        if (!name || !["TARGET", "OAR", "IGNORE"].includes(role)) {
            throw new Error("The saved structure-role review contains an invalid entry.");
        }
        if (rolesByName.has(name)) {
            throw new Error("Two imported structures have the same name after trimming whitespace: " + name);
        }
        rolesByName.set(name, role);
    });

    const summaryNames = structures.map(item => String(item.name || "").trim());
    if (summaryNames.some(name => !rolesByName.has(name))) {
        throw new Error("The saved role review does not cover every structure in the imported dataset.");
    }

    const targets = roleReview.roles.filter(item => String(item.role).toUpperCase() === "TARGET");
    if (!targets.length) {
        throw new Error("No TARGET structure has been confirmed. Imported-dataset planning is unavailable.");
    }
    const unnamedTarget = targets.find(target => !isLikelyTargetName(target.name));
    if (unnamedTarget) {
        throw new Error(
            'TARGET "' + unnamedTarget.name +
            '" does not have a recognizable GTV, CTV, PTV, target, tumour/tumor or boost name. ' +
            "Confirm the correct target contour in the source dataset before planning."
        );
    }
    if (!roleReview.roles.some(item => String(item.role).toUpperCase() === "OAR")) {
        throw new Error("Assign at least one imported structure as an OAR before planning.");
    }

    const needsLqParameters = usesBiologicalOptimization || bioModel !== "none";
    if (needsLqParameters) {
        const missingParameters = roleReview.roles.filter(item => {
            const role = String(item.role || "").toUpperCase();
            if (!["TARGET", "OAR"].includes(role)) return false;
            const alphaX = Number(item.alphaX);
            const betaX = Number(item.betaX);
            return !Number.isFinite(alphaX) || alphaX <= 0 ||
                !Number.isFinite(betaX) || betaX <= 0;
        });
        if (missingParameters.length) {
            throw new Error(
                "Biological calculation requires positive AlphaX and BetaX values for every TARGET/OAR. Missing: " +
                missingParameters.map(item => item.name).join(", ")
            );
        }
    }

    const targetMaskMissing = targets.find(target => {
        const structure = structures.find(item => String(item.name || "").trim() === String(target.name || "").trim());
        return !structure || !(Number(structure.voxelCount) > 0);
    });
    if (targetMaskMissing) {
        throw new Error("The selected TARGET structure has no imported voxels: " + targetMaskMissing.name + ".");
    }

    const requestedSequencing = body.runSequencing ?? (radiationMode === "photons");
    const requestedDAO = body.runDAO ?? false;
    if (typeof requestedSequencing !== "boolean" || typeof requestedDAO !== "boolean") {
        throw new Error("runSequencing and runDAO must be true or false.");
    }
    if (radiationMode !== "photons" && (requestedSequencing || requestedDAO)) {
        throw new Error("Particle IMPT uses pencil-beam spots and does not support photon MLC sequencing or DAO.");
    }
    const runSequencing = radiationMode === "photons" && requestedSequencing;
    const runDAO = radiationMode === "photons" && requestedDAO;
    if (runDAO && !runSequencing) {
        throw new Error("Direct Aperture Optimization requires MLC sequencing to be enabled.");
    }

    const objectiveInputs = body.objectiveDefinitions;
    if (!Array.isArray(objectiveInputs) || objectiveInputs.length < 1 || objectiveInputs.length > 32) {
        throw new Error("Add between 1 and 32 advanced objective definitions for the imported dataset.");
    }

    const objectiveDefinitions = objectiveInputs.map((item, index) =>
        validateObjective(item, index, rolesByName)
    );

    const targetNames = targets.map(item => String(item.name || "").trim());
    for (const targetName of targetNames) {
        const hasTargetObjective = objectiveDefinitions.some(item =>
            item.structureName === targetName &&
            ["squaredDeviation", "squaredUnderdosing"].includes(item.type)
        );
        if (!hasTargetObjective) {
            throw new Error("Add at least one target-directed dose objective for TARGET structure: " + targetName + ".");
        }
    }

    const constraintInputs = body.constraintDefinitions ?? [];
    if (!Array.isArray(constraintInputs) || constraintInputs.length > 32) {
        throw new Error("Add no more than 32 hard dose constraints.");
    }
    const constraintDefinitions = constraintInputs.map((item, index) =>
        validateConstraint(item, index, rolesByName)
    );

    const hasOarObjective = objectiveDefinitions.some(item =>
        rolesByName.get(item.structureName) === "OAR"
    );
    const hasOarConstraint = constraintDefinitions.some(item =>
        rolesByName.get(item.structureName) === "OAR"
    );
    if (!hasOarObjective && !hasOarConstraint) {
        throw new Error("Add at least one OAR objective or an OAR maximum-dose constraint.");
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

    const gantryAngles = validateAngles(
        body.gantryAngles || [0, 72, 144, 216, 288],
        "Gantry angles"
    );
    const couchAngles = validateAngles(
        body.couchAngles || [0, 0, 0, 0, 0],
        "Couch angles",
        true
    );
    if (gantryAngles.length !== couchAngles.length) {
        throw new Error("Gantry and couch angle arrays must have the same number of entries.");
    }

    return {
        radiationMode,
        machine: "Generic",
        numOfFractions: numberInRange(body.numOfFractions ?? 30, "Number of fractions", 1, 100, true),
        maxIterations: numberInRange(body.maxIterations ?? 500, "Maximum optimizer iterations", 1, 10000, true),
        convergenceTolerance: numberInRange(
            body.convergenceTolerance ?? 1e-10,
            "IPOPT convergence tolerance",
            1e-12,
            1e-2
        ),
        gantryAngles,
        couchAngles,
        beamletWidthMm: numberInRange(body.beamletWidthMm ?? 5, "Beamlet width / lateral spot spacing", 1, 20),
        longitudinalSpotSpacingMm: numberInRange(
            body.longitudinalSpotSpacingMm ?? 5,
            "Longitudinal particle spot spacing",
            1,
            20
        ),
        doseGridResolutionMm: numberInRange(body.doseGridResolutionMm ?? 5, "Dose-grid resolution", 1, 20),
        isocenterMm,
        optimizer: "IPOPT",
        bioModel,
        optimizationQuantity,
        quantityOpt: optimizationQuantity,
        runSequencing,
        sequencingLevel: numberInRange(
            body.sequencingLevel ?? 5,
            "MLC sequencing stratification levels",
            1,
            50,
            true
        ),
        runDAO,
        runForwardDoseCheck: body.runForwardDoseCheck ?? false,
        syntheticMotion,
        objectiveDefinitions,
        constraintDefinitions
    };
}

module.exports = {
    validatePatientPlanConfig
};
