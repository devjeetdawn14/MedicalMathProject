"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { transformDose, transformCurve, transformMeanDose } = require("../../frontend/biological-dose-core");

test("BED uses n × d × (1 + d / alpha-beta)", () => {
    assert.equal(transformDose(2, 30, 10, "BED"), 72);
});

test("EQD2 converts BED using the 2 Gy reference fraction", () => {
    const bed = transformDose(2, 30, 10, "BED");
    assert.equal(transformDose(2, 30, 10, "EQD2"), bed / 1.2);
});

test("physical total-course dose remains a simple fraction sum", () => {
    assert.equal(transformDose(1.8, 25, 3, "physical"), 45);
});

test("BED and EQD2 curves retain their input order and length", () => {
    assert.deepEqual(
        transformCurve([0, 1, 2], 30, 10, "BED"),
        [0, 33, 72]
    );
});

test("invalid LQ inputs are rejected", () => {
    assert.throws(() => transformDose(-1, 30, 10, "BED"), /non-negative/);
    assert.throws(() => transformDose(2, 0, 10, "BED"), /positive integer/);
    assert.throws(() => transformDose(2, 30, 0, "BED"), /greater than zero/);
    assert.throws(() => transformDose(2, 30, 10, "RBE"), /physical, BED or EQD2/);
});

test("mean BED is integrated from the cumulative DVH rather than transforming mean physical dose", () => {
    assert.equal(transformMeanDose([0, 2], [100, 0], 30, 10, "BED"), 36);
});
