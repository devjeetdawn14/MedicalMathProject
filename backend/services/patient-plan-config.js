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

function validatePatientPlanConfig(input, roleReview, structures) {
    const body = input && typeof input === "object" && !Array.isArray(input)
        ? input
        : {};

    if (body.radiationMode !== undefined && body.radiationMode !== "photons") {
        throw new Error("The imported-dataset planning workflow currently supports photons only.");
    }
    if (body.machine !== undefined && body.machine !== "Generic") {
        throw new Error("The imported-dataset planning workflow currently supports the Generic photon machine only.");
    }
    if (body.optimizer !== undefined && body.optimizer !== "IPOPT") {
        throw new Error("Only IPOPT is enabled in the current GNU Octave configuration.");
    }
    if (body.quantityOpt !== undefined && body.quantityOpt !== "physicalDose") {
        throw new Error("Only physical-dose optimization is currently enabled.");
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

    const targetMaskMissing = targets.find(target => {
        const structure = structures.find(item => String(item.name || "").trim() === String(target.name || "").trim());
        return !structure || !(Number(structure.voxelCount) > 0);
    });
    if (targetMaskMissing) {
        throw new Error("The selected TARGET structure has no imported voxels: " + targetMaskMissing.name + ".");
    }

    const runSequencing = body.runSequencing ?? true;
    const runDAO = body.runDAO ?? false;
    if (typeof runSequencing !== "boolean" || typeof runDAO !== "boolean") {
        throw new Error("runSequencing and runDAO must be true or false.");
    }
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
            ["squaredDeviation", "squaredUnderdosing", "meanDose", "eud"].includes(item.type)
        );
        if (!hasTargetObjective) {
            throw new Error("Add at least one target-directed dose objective for TARGET structure: " + targetName + ".");
        }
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
        radiationMode: "photons",
        machine: "Generic",
        numOfFractions: numberInRange(body.numOfFractions ?? 30, "Number of fractions", 1, 100, true),
        maxIterations: numberInRange(body.maxIterations ?? 500, "Maximum optimizer iterations", 1, 10000, true),
        gantryAngles,
        couchAngles,
        beamletWidthMm: numberInRange(body.beamletWidthMm ?? 5, "Beamlet width", 1, 20),
        doseGridResolutionMm: numberInRange(body.doseGridResolutionMm ?? 5, "Dose-grid resolution", 1, 20),
        optimizer: "IPOPT",
        quantityOpt: "physicalDose",
        runSequencing,
        runDAO,
        objectiveDefinitions
    };
}

module.exports = {
    validatePatientPlanConfig
};
