"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { accumulate } = require("../../frontend/dose-accumulation-core");

function makeResult({ id = "run-a", datasetId = "TG119", fractions = 30,
    xMm = [0, 5], yMm = [0, 5], zMm = [0, 5], dose = 1,
    patientSpecific = false, coordinateGrid = "ctGrid" } = {}) {
    const volume = Array.from({ length: yMm.length }, () =>
        Array.from({ length: xMm.length }, () => new Array(zMm.length).fill(dose))
    );
    return {
        id,
        name: id,
        results: {
            plan: {
                name: id,
                dataset: datasetId,
                datasetId,
                numOfFractions: fractions,
                radiationMode: "photons",
                quantity: "physicalDose"
            },
            dose: { unit: "Gy", convention: "per_fraction" },
            provenance: {
                patientSpecific,
                clinicallyValidated: false
            },
            dosePreview: {
                available: true,
                coordinateGrid,
                unit: "Gy",
                convention: "per_fraction",
                fractionCount: fractions,
                gridDimensionsXYZ: [xMm.length, yMm.length, zMm.length],
                sampledDimensionsXYZ: [xMm.length, yMm.length, zMm.length],
                xMm,
                yMm,
                zMm,
                physicalDoseGyPerFraction: volume
            }
        }
    };
}

test("same-grid accumulation converts each per-fraction input to complete-course Gy", () => {
    const result = accumulate([
        makeResult({ id: "run-a", fractions: 30, dose: 1.2 }),
        makeResult({ id: "run-b", fractions: 5, dose: 0.4 })
    ]);

    assert.equal(result.dosePreview.available, true);
    assert.equal(result.dosePreview.coordinateGrid, "ctGrid");
    assert.equal(result.dosePreview.fractionCount, 1);
    assert.equal(result.plan.numOfFractions, 1);
    assert.equal(result.dosePreview.maxGyPerFraction, 38);
    assert.equal(result.dosePreview.physicalDoseGyPerFraction[0][0][0], 38);
    assert.equal(result.accumulation.sourceCount, 2);
    assert.equal(result.accumulation.structureDvhRecalculated, false);
});

test("same-grid accumulation rejects different datasets", () => {
    assert.throws(
        () => accumulate([
            makeResult({ id: "a", datasetId: "TG119" }),
            makeResult({ id: "b", datasetId: "PROSTATE" })
        ]),
        /different datasets/
    );
});

test("same-grid accumulation rejects different coordinate axes", () => {
    assert.throws(
        () => accumulate([
            makeResult({ id: "a" }),
            makeResult({ id: "b", xMm: [0, 6] })
        ]),
        /coordinates do not match/
    );
});

test("same-grid accumulation rejects patient-specific results", () => {
    assert.throws(
        () => accumulate([
            makeResult({ id: "a" }),
            makeResult({ id: "b", patientSpecific: true })
        ]),
        /non-patient-specific/
    );
});

test("same-grid accumulation rejects non-CT-grid previews", () => {
    assert.throws(
        () => accumulate([
            makeResult({ id: "a" }),
            makeResult({ id: "b", coordinateGrid: "doseGrid" })
        ]),
        /CT-grid physical-dose preview/
    );
});

test("same-grid accumulation requires at least two unique runs and limits the selection", () => {
    const one = makeResult({ id: "a" });
    assert.throws(() => accumulate([one]), /between 2 and 4/);
    assert.throws(() => accumulate([one, one]), /more than once/);
    assert.throws(() => accumulate([
        makeResult({ id: "a" }),
        makeResult({ id: "b" }),
        makeResult({ id: "c" }),
        makeResult({ id: "d" }),
        makeResult({ id: "e" })
    ]), /between 2 and 4/);
});

test("same-grid accumulation rejects malformed and non-finite volume values", () => {
    const a = makeResult({ id: "a" });
    const b = makeResult({ id: "b" });
    b.results.dosePreview.physicalDoseGyPerFraction[0][0][0] = Infinity;
    assert.throws(() => accumulate([a, b]), /invalid or negative dose values/);
});
