"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { validatePatientResearchResults } = require("../services/octave");

function validResults() {
    return {
        plan: { name: "Imported CT research plan" },
        dose: { unit: "Gy", fractionCount: 30 },
        provenance: { resultIntegrityValidated: true },
        structures: [{
            name: "PTV",
            dvh: {
                doseGridPerFractionGy: [0, 1, 2, 3],
                volumePoints: [100, 90, 40, 0]
            }
        }]
    };
}

test("accepts a complete research result with validated provenance and monotonic DVH", () => {
    const results = validResults();
    assert.equal(validatePatientResearchResults(results), results);
});

test("rejects research results without integrity-validation provenance", () => {
    const results = validResults();
    delete results.provenance;
    assert.throws(() => validatePatientResearchResults(results), /integrity-validation provenance/);
});

test("rejects invalid dose units and fraction metadata", () => {
    const results = validResults();
    results.dose.unit = "cGy";
    assert.throws(() => validatePatientResearchResults(results), /dose units or fraction metadata/);
});

test("rejects empty or duplicate structure names", () => {
    const results = validResults();
    results.structures.push({ ...results.structures[0] });
    assert.throws(() => validatePatientResearchResults(results), /empty or duplicate structure name/);
});

test("rejects mismatched, non-finite or out-of-range DVH arrays", () => {
    const results = validResults();
    results.structures[0].dvh.volumePoints = [100, 90, NaN];
    assert.throws(() => validatePatientResearchResults(results), /invalid DVH/);
});

test("rejects non-monotonic cumulative DVH curves", () => {
    const results = validResults();
    results.structures[0].dvh.volumePoints = [100, 70, 80, 0];
    assert.throws(() => validatePatientResearchResults(results), /non-monotonic DVH/);
});

test("MATLAB/Octave planning revalidates native CT geometry and structure voxel indices", () => {
    const sourcePath = path.join(__dirname, "..", "workflows", "matRad_patient_batch.m");
    const source = fs.readFileSync(sourcePath, "utf8");
    assert.match(source, /MEDICALMATH_STAGE\\|integrity_validation\\|/);
    assert.match(source, /CT patient-coordinate axes do not match the native voxel grid/);
    assert.match(source, /structure .* has invalid or duplicate CT voxel indices/);
});

test("MATLAB/Octave exporter validates physical dose, DVHs and native CT-grid dimensions", () => {
    const sourcePath = path.join(__dirname, "..", "workflows", "export_results.m");
    const source = fs.readFileSync(sourcePath, "utf8");
    assert.match(source, /finite, non-negative real 3D volume/);
    assert.match(source, /not ordered by ascending dose and descending volume/);
    assert.match(source, /physical dose dimensions do not match the native CT grid/);
    assert.match(source, /resultIntegrityValidated = true/);
});
