"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { validatePlan } = require("../routes/matrad");
const { validatePatientPlanConfig } = require("../services/patient-plan-config");

function makePatientInputs(overrides = {}) {
    const roleReview = {
        roles: [
            { name: "PTV_70", role: "TARGET" },
            { name: "Lung_L", role: "OAR" }
        ]
    };

    const structures = [
        { name: "PTV_70", voxelCount: 1200 },
        { name: "Lung_L", voxelCount: 8200 }
    ];

    const config = {
        objectiveDefinitions: [
            {
                structureName: "PTV_70",
                type: "squaredUnderdosing",
                penalty: 800,
                doseGy: 2
            },
            {
                structureName: "Lung_L",
                type: "squaredOverdosing",
                penalty: 300,
                doseGy: 1
            }
        ],
        constraintDefinitions: [],
        ...overrides
    };

    return { config, roleReview, structures };
}

test("TG-119 plan defaults to the supported photon research configuration", () => {
    const plan = validatePlan({});

    assert.equal(plan.dataset, "TG119");
    assert.equal(plan.radiationMode, "photons");
    assert.equal(plan.machine, "Generic");
    assert.equal(plan.optimizer, "IPOPT");
    assert.equal(plan.quantityOpt, "physicalDose");
    assert.equal(plan.numOfFractions, 30);
    assert.equal(plan.maxIterations, 500);
    assert.deepEqual(plan.gantryAngles, [0, 72, 144, 216, 288]);
    assert.deepEqual(plan.couchAngles, [0, 0, 0, 0, 0]);
    assert.equal(plan.runSequencing, true);
    assert.equal(plan.runDAO, false);
});

test("all bundled photon datasets are accepted", () => {
    for (const dataset of ["TG119", "PROSTATE", "LIVER", "HEAD_AND_NECK"]) {
        assert.equal(validatePlan({ dataset }).dataset, dataset);
    }
});

test("unknown datasets are rejected", () => {
    assert.throws(
        () => validatePlan({ dataset: "UNLISTED_DATASET" }),
        /bundled matRad datasets/
    );
});

test("particle modes and unsupported machine, optimizer, and dose quantity are rejected", () => {
    assert.throws(() => validatePlan({ radiationMode: "protons" }), /photons only/);
    assert.throws(() => validatePlan({ machine: "TrueBeam" }), /Generic photon machine only/);
    assert.throws(() => validatePlan({ optimizer: "OTHER" }), /Only IPOPT/);
    assert.throws(() => validatePlan({ quantityOpt: "biologicalDose" }), /physical-dose optimization/);
});

test("fraction and optimizer limits are range checked", () => {
    assert.throws(() => validatePlan({ numOfFractions: 0 }), /Number of fractions/);
    assert.throws(() => validatePlan({ numOfFractions: 1.5 }), /Number of fractions/);
    assert.throws(() => validatePlan({ maxIterations: 10001 }), /Maximum optimizer iterations/);
    assert.throws(() => validatePlan({ convergenceTolerance: 0 }), /IPOPT convergence tolerance/);
});

test("gantry and couch arrays must be valid and have matching lengths", () => {
    assert.throws(() => validatePlan({ gantryAngles: [] }), /Gantry angles/);
    assert.throws(() => validatePlan({ gantryAngles: [0, 0] }), /duplicate angles/);
    assert.throws(() => validatePlan({ gantryAngles: [400] }), /between -360 and 360/);
    assert.throws(
        () => validatePlan({ gantryAngles: [0, 90], couchAngles: [0] }),
        /same number of entries/
    );
});

test("DAO cannot be enabled when sequencing is disabled", () => {
    assert.throws(
        () => validatePlan({ runDAO: true, runSequencing: false }),
        /requires MLC sequencing/
    );
});

test("sequencing stratification level is constrained to the supported range", () => {
    assert.equal(validatePlan({ sequencingLevel: 1 }).sequencingLevel, 1);
    assert.equal(validatePlan({ sequencingLevel: 50 }).sequencingLevel, 50);
    assert.throws(() => validatePlan({ sequencingLevel: 0 }), /stratification levels/);
    assert.throws(() => validatePlan({ sequencingLevel: 51 }), /stratification levels/);
});

test("advanced objective definitions are normalized and validated", () => {
    const plan = validatePlan({
        objectiveDefinitions: [{
            structureName: "Core",
            type: "eud",
            penalty: 10,
            doseGy: 1.5,
            eudExponent: 2.5
        }]
    });

    assert.equal(plan.objectiveDefinitions.length, 1);
    assert.equal(plan.objectiveDefinitions[0].structureName, "Core");
    assert.equal(plan.objectiveDefinitions[0].type, "eud");
    assert.equal(plan.objectiveDefinitions[0].eudExponent, 2.5);
    assert.equal(plan.objectiveDefinitions[0].meanDoseFunction, "Quadratic");
});

test("invalid advanced objectives are rejected", () => {
    assert.throws(
        () => validatePlan({ objectiveDefinitions: [{ structureName: "Core", type: "unknown" }] }),
        /unsupported objective type/
    );
    assert.throws(
        () => validatePlan({ objectiveDefinitions: [{ structureName: "", type: "eud" }] }),
        /structure name/
    );
    assert.throws(
        () => validatePlan({ objectiveDefinitions: [{ structureName: "Core", type: "eud", eudExponent: 0 }] }),
        /EUD exponent/
    );
});

test("legacy TG-119 objective controls cannot be applied to CORT datasets", () => {
    assert.throws(
        () => validatePlan({
            dataset: "PROSTATE",
            objectives: { target: { enabled: true } }
        }),
        /TG-119-specific/
    );
});

test("forward-dose verification requires a boolean", () => {
    assert.equal(validatePlan({ runForwardDoseCheck: true }).runForwardDoseCheck, true);
    assert.throws(
        () => validatePlan({ runForwardDoseCheck: "yes" }),
        /runForwardDoseCheck must be true or false/
    );
});

test("a valid imported-patient photon plan is accepted", () => {
    const { config, roleReview, structures } = makePatientInputs();
    const plan = validatePatientPlanConfig(config, roleReview, structures);

    assert.equal(plan.radiationMode, "photons");
    assert.equal(plan.machine, "Generic");
    assert.equal(plan.optimizer, "IPOPT");
    assert.equal(plan.quantityOpt, "physicalDose");
    assert.equal(plan.objectiveDefinitions.length, 2);
    assert.equal(plan.runSequencing, true);
    assert.equal(plan.runDAO, false);
    assert.equal(plan.sequencingLevel, 5);
});

test("imported-patient planning accepts Generic physical-dose photon, proton and carbon modes", () => {
    const args = makePatientInputs();
    const photon = validatePatientPlanConfig(args.config, args.roleReview, args.structures);
    assert.equal(photon.radiationMode, "photons");
    assert.equal(photon.runSequencing, true);

    for (const radiationMode of ["protons", "carbon"]) {
        const plan = validatePatientPlanConfig(
            { ...args.config, radiationMode },
            args.roleReview,
            args.structures
        );
        assert.equal(plan.radiationMode, radiationMode);
        assert.equal(plan.machine, "Generic");
        assert.equal(plan.quantityOpt, "physicalDose");
        assert.equal(plan.runSequencing, false);
        assert.equal(plan.runDAO, false);
        assert.equal(plan.longitudinalSpotSpacingMm, 5);
    }

    assert.throws(
        () => validatePatientPlanConfig(
            { ...args.config, radiationMode: "helium" },
            args.roleReview,
            args.structures
        ),
        /photons, protons or carbon/
    );
    assert.throws(
        () => validatePatientPlanConfig(
            { ...args.config, machine: "Other" },
            args.roleReview,
            args.structures
        ),
        /matRad Generic base data only/
    );
    assert.throws(
        () => validatePatientPlanConfig(
            { ...args.config, optimizer: "Other" },
            args.roleReview,
            args.structures
        ),
        /Only IPOPT/
    );
});

test("particle IMPT rejects MLC sequencing, DAO and invalid longitudinal spot spacing", () => {
    const args = makePatientInputs({ radiationMode: "protons" });
    assert.equal(
        validatePatientPlanConfig(args.config, args.roleReview, args.structures)
            .longitudinalSpotSpacingMm,
        5
    );
    assert.equal(
        validatePatientPlanConfig(
            { ...args.config, longitudinalSpotSpacingMm: 1 },
            args.roleReview,
            args.structures
        ).longitudinalSpotSpacingMm,
        1
    );
    assert.equal(
        validatePatientPlanConfig(
            { ...args.config, longitudinalSpotSpacingMm: 20 },
            args.roleReview,
            args.structures
        ).longitudinalSpotSpacingMm,
        20
    );
    assert.throws(
        () => validatePatientPlanConfig(
            { ...args.config, runSequencing: true },
            args.roleReview,
            args.structures
        ),
        /does not support photon MLC sequencing or DAO/
    );
    assert.throws(
        () => validatePatientPlanConfig(
            { ...args.config, runDAO: true },
            args.roleReview,
            args.structures
        ),
        /does not support photon MLC sequencing or DAO/
    );
    assert.throws(
        () => validatePatientPlanConfig(
            { ...args.config, longitudinalSpotSpacingMm: 0.5 },
            args.roleReview,
            args.structures
        ),
        /Longitudinal particle spot spacing/
    );
});

test("imported-patient planning requires a complete role review and a recognizable non-empty target", () => {
    const args = makePatientInputs();
    assert.throws(
        () => validatePatientPlanConfig(args.config, null, args.structures),
        /Review and save the role/
    );
    assert.throws(
        () => validatePatientPlanConfig(
            args.config,
            { roles: [
                { name: "PTV_70", role: "TARGET" },
                { name: "Lung_R", role: "OAR" }
            ] },
            args.structures
        ),
        /does not cover every structure/
    );

    const wrongNameReview = {
        roles: [
            { name: "Liver", role: "TARGET" },
            { name: "Lung_L", role: "OAR" }
        ]
    };
    assert.throws(
        () => validatePatientPlanConfig(
            args.config,
            wrongNameReview,
            [
                { name: "Liver", voxelCount: 1200 },
                { name: "Lung_L", voxelCount: 8200 }
            ]
        ),
        /recognizable GTV, CTV, PTV/
    );

    assert.throws(
        () => validatePatientPlanConfig(
            args.config,
            args.roleReview,
            [{ name: "PTV_70", voxelCount: 0 }, args.structures[1]]
        ),
        /no imported voxels/
    );
});

test("every imported TARGET must have a target-directed objective", () => {
    const args = makePatientInputs({
        objectiveDefinitions: [{
            structureName: "Lung_L",
            type: "squaredOverdosing",
            doseGy: 1
        }]
    });

    assert.throws(
        () => validatePatientPlanConfig(args.config, args.roleReview, args.structures),
        /target-directed dose objective/
    );
});

test("imported objectives must match the reviewed TARGET/OAR role", () => {
    const args = makePatientInputs({
        objectiveDefinitions: [
            { structureName: "PTV_70", type: "squaredOverdosing", doseGy: 1 },
            { structureName: "Lung_L", type: "squaredUnderdosing", doseGy: 1 }
        ]
    });

    assert.throws(
        () => validatePatientPlanConfig(args.config, args.roleReview, args.structures),
        /TARGET structures support|OAR structures support|requires a TARGET/
    );
});

test("imported plans require OAR control through an objective or hard constraint", () => {
    const args = makePatientInputs({
        objectiveDefinitions: [{
            structureName: "PTV_70",
            type: "squaredUnderdosing",
            doseGy: 2
        }]
    });

    assert.throws(
        () => validatePatientPlanConfig(args.config, args.roleReview, args.structures),
        /at least one OAR objective or an OAR maximum-dose constraint/
    );

    const withOarConstraint = {
        ...args.config,
        constraintDefinitions: [{
            structureName: "Lung_L",
            type: "maxMeanDose",
            doseGyPerFraction: 1.2
        }]
    };
    const plan = validatePatientPlanConfig(
        withOarConstraint,
        args.roleReview,
        args.structures
    );
    assert.equal(plan.constraintDefinitions.length, 1);
    assert.equal(plan.constraintDefinitions[0].type, "maxMeanDose");
});

test("hard dose constraints must match structure roles", () => {
    const args = makePatientInputs({
        constraintDefinitions: [{
            structureName: "Lung_L",
            type: "minDose",
            doseGyPerFraction: 1
        }]
    });

    assert.throws(
        () => validatePatientPlanConfig(args.config, args.roleReview, args.structures),
        /only valid for a TARGET/
    );
});

test("imported plan angles and sequencing dependencies are validated", () => {
    const args = makePatientInputs({
        gantryAngles: [0, 90],
        couchAngles: [0]
    });
    assert.throws(
        () => validatePatientPlanConfig(args.config, args.roleReview, args.structures),
        /same number of entries/
    );

    const daoArgs = makePatientInputs({
        runDAO: true,
        runSequencing: false
    });
    assert.throws(
        () => validatePatientPlanConfig(daoArgs.config, daoArgs.roleReview, daoArgs.structures),
        /requires MLC sequencing/
    );
});


test("TG-119 batch protects the matRad_Config root-property regression", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const batchPath = path.join(__dirname, "..", "workflows", "matRad_batch.m");
    const source = fs.readFileSync(batchPath, "utf8");

    assert.match(
        source,
        /isprop\(matRadRuntimeConfig,\s*'matRadRoot'\)/
    );
    assert.doesNotMatch(
        source,
        /isfield\(matRadRuntimeConfig,\s*'matRadRoot'\)/
    );
});


test("imported patient plans disable synthetic 4D motion by default", () => {
    const args = makePatientInputs();
    const plan = validatePatientPlanConfig(args.config, args.roleReview, args.structures);
    assert.deepEqual(plan.syntheticMotion, {
        enabled: false,
        phaseCount: 5,
        motionPeriodSeconds: 2.5,
        amplitudeMmXYZ: [5, 0, 0]
    });
});

test("imported patient plans accept bounded synthetic 4D photon motion settings", () => {
    const args = makePatientInputs({
        syntheticMotion: {
            enabled: true,
            phaseCount: 6,
            motionPeriodSeconds: 3,
            amplitudeMmXYZ: [4, 1, 0]
        }
    });
    const plan = validatePatientPlanConfig(args.config, args.roleReview, args.structures);
    assert.deepEqual(plan.syntheticMotion, {
        enabled: true,
        phaseCount: 6,
        motionPeriodSeconds: 3,
        amplitudeMmXYZ: [4, 1, 0]
    });
});

test("synthetic 4D motion rejects invalid controls", () => {
    const args = makePatientInputs();
    const invalidSettings = [
        { enabled: "yes" },
        { enabled: true, phaseCount: 1 },
        { enabled: true, phaseCount: 9 },
        { enabled: true, motionPeriodSeconds: 0.1 },
        { enabled: true, amplitudeMmXYZ: [0, 0] },
        { enabled: true, amplitudeMmXYZ: [0, 0, 0] },
        { enabled: true, amplitudeMmXYZ: [21, 0, 0] }
    ];
    invalidSettings.forEach(syntheticMotion => {
        assert.throws(
            () => validatePatientPlanConfig(
                { ...args.config, syntheticMotion },
                args.roleReview,
                args.structures
            )
        );
    });
});


test("synthetic 4D workflow uses matRad movement and pull-DVF dose accumulation", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const batchPath = path.join(__dirname, "..", "workflows", "matRad_patient_batch.m");
    const source = fs.readFileSync(batchPath, "utf8");

    assert.match(source, /matRad_addMovement\([\s\S]*?'dvfType',\s*'pull'\)/);
    assert.match(source, /matRad_multScen\(ct,\s*'nomScen'\)/);
    assert.match(source, /matRad_calc4dDose\([\s\S]*?'DDM'\)/);
    assert.match(source, /accPhysicalDose/);
    assert.match(source, /not robust-motion optimization/i);
});

test("4D preview export derives axes from native CT geometry when no matching dij grid is found", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const exportPath = path.join(__dirname, "..", "workflows", "export_results.m");
    const source = fs.readFileSync(exportPath, "utf8");

    assert.match(source, /dosePreviewFourD/);
    assert.match(source, /matRad_getWorldAxes\(ct\)/);
    assert.match(source, /union of reviewed structure masks/i);
});


test("synthetic 4D motion remains photon-only", () => {
    const args = makePatientInputs({
        radiationMode: "carbon",
        syntheticMotion: {
            enabled: true,
            phaseCount: 5,
            motionPeriodSeconds: 2.5,
            amplitudeMmXYZ: [5, 0, 0]
        }
    });
    assert.throws(
        () => validatePatientPlanConfig(args.config, args.roleReview, args.structures),
        /limited to the photon research workflow/
    );
});

test("imported photon and particle workflows pass validated biological settings to matRad", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const batchPath = path.join(__dirname, "..", "workflows", "matRad_patient_batch.m");
    const source = fs.readFileSync(batchPath, "utf8");

    assert.match(source, /pln\.bioModel = char\(planConfig\.bioModel\)/);
    assert.match(source, /pln\.propOpt\.quantityOpt = char\(planConfig\.optimizationQuantity\)/);
    assert.match(source, /pln\.propDoseCalc\.engine = 'HongPB'/);
    assert.match(source, /pln\.propDoseCalc\.engine = 'SVDPB'/);
    assert.match(source, /matRad_getPhotonLQMParameters/);
    assert.match(source, /did not produce the required %s volume/);
    assert.match(source, /resultGUI\.RBExDose/);
    assert.match(source, /resultGUI\.effect/);
});


test("photon LQ and native particle biological quantities are exported separately", () => {
    const fs = require("node:fs");
    const path = require("node:path");
    const exporterPath = path.join(__dirname, "..", "workflows", "export_results.m");
    const batchPath = path.join(__dirname, "..", "workflows", "matRad_patient_batch.m");
    const exporter = fs.readFileSync(exporterPath, "utf8");
    const batch = fs.readFileSync(batchPath, "utf8");

    assert.match(batch, /strcmp\(radiationMode, 'photons'\)/);
    assert.match(batch, /matRad_getPhotonLQMParameters/);
    assert.match(batch, /Native matRad 3\.2\.3 biological model outputs/);
    assert.match(exporter, /biologicalQuantityNames = \{'effect', 'RBExDose', 'RBE', 'alpha', 'beta', 'BED'\}/);
    assert.match(exporter, /entry\.biologicalDvh/);
    assert.match(exporter, /entry\.biologicalMetrics/);
    assert.match(exporter, /biologicalParameters\.alphaBetaRatioGy/);
});


test("photon LQ optimization requires AlphaX and BetaX values for every TARGET and OAR", () => {
    const missing = makePatientInputs({
        optimizationQuantity: "effect"
    });
    assert.throws(
        () => validatePatientPlanConfig(missing.config, missing.roleReview, missing.structures),
        /positive AlphaX and BetaX values/
    );

    const complete = makePatientInputs({
        optimizationQuantity: "BED",
        objectiveDefinitions: [
            { structureName: "PTV_70", type: "squaredUnderdosing", penalty: 800, doseGy: 2 },
            { structureName: "Lung_L", type: "squaredOverdosing", penalty: 300, doseGy: 1 }
        ]
    });
    complete.roleReview.roles.forEach(item => {
        item.alphaX = 0.15;
        item.betaX = 0.03;
    });
    const plan = validatePatientPlanConfig(complete.config, complete.roleReview, complete.structures);
    assert.equal(plan.radiationMode, "photons");
    assert.equal(plan.bioModel, "none");
    assert.equal(plan.optimizationQuantity, "BED");
});

test("photon RBE-weighted optimization is rejected because photon reference RBE is one", () => {
    const args = makePatientInputs({ optimizationQuantity: "RBExDose" });
    assert.throws(
        () => validatePatientPlanConfig(args.config, args.roleReview, args.structures),
        /Photon plans use RBE=1.0/
    );
});

test("particle biological optimization requires a biological model and tissue parameters", () => {
    const noModel = makePatientInputs({
        radiationMode: "protons",
        optimizationQuantity: "RBExDose"
    });
    assert.throws(
        () => validatePatientPlanConfig(noModel.config, noModel.roleReview, noModel.structures),
        /requires a compatible biological model/
    );

    const incomplete = makePatientInputs({
        radiationMode: "carbon",
        bioModel: "LEM",
        optimizationQuantity: "effect"
    });
    assert.throws(
        () => validatePatientPlanConfig(incomplete.config, incomplete.roleReview, incomplete.structures),
        /positive AlphaX and BetaX values/
    );

    const complete = makePatientInputs({
        radiationMode: "carbon",
        bioModel: "LEM",
        optimizationQuantity: "effect"
    });
    complete.roleReview.roles.forEach(item => {
        item.alphaX = 0.15;
        item.betaX = 0.03;
    });
    const plan = validatePatientPlanConfig(complete.config, complete.roleReview, complete.structures);
    assert.equal(plan.bioModel, "LEM");
    assert.equal(plan.optimizationQuantity, "effect");
});
