/* Medical Math — research-only LQ BED/EQD2 transforms. */
(function (root, factory) {
    "use strict";
    const api = factory();
    if (typeof module === "object" && module.exports) {
        module.exports = api;
    } else {
        root.medicalMathBiologicalDose = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    function validateInputs(dosePerFractionGy, fractionCount, alphaBetaRatioGy) {
        const dose = Number(dosePerFractionGy);
        const fractions = Number(fractionCount);
        const alphaBeta = Number(alphaBetaRatioGy);

        if (!Number.isFinite(dose) || dose < 0) {
            throw new Error("Dose per fraction must be a finite, non-negative number.");
        }
        if (!Number.isFinite(fractions) || fractions < 1 || !Number.isInteger(fractions)) {
            throw new Error("Fraction count must be a positive integer.");
        }
        if (!Number.isFinite(alphaBeta) || alphaBeta <= 0) {
            throw new Error("Alpha/beta ratio must be finite and greater than zero.");
        }

        return { dose, fractions, alphaBeta };
    }

    function transformDose(dosePerFractionGy, fractionCount, alphaBetaRatioGy, metric) {
        const { dose, fractions, alphaBeta } = validateInputs(
            dosePerFractionGy,
            fractionCount,
            alphaBetaRatioGy
        );

        const normalizedMetric = String(metric || "").toUpperCase();
        if (normalizedMetric === "PHYSICAL") {
            return dose * fractions;
        }

        const bedGy = fractions * dose * (1 + dose / alphaBeta);
        if (normalizedMetric === "BED") return bedGy;
        if (normalizedMetric === "EQD2") return bedGy / (1 + 2 / alphaBeta);
        throw new Error("Dose metric must be physical, BED or EQD2.");
    }

    function transformCurve(doseGridPerFractionGy, fractionCount, alphaBetaRatioGy, metric) {
        if (!Array.isArray(doseGridPerFractionGy)) {
            throw new Error("Dose curve must be an array.");
        }
        return doseGridPerFractionGy.map(value =>
            transformDose(value, fractionCount, alphaBetaRatioGy, metric)
        );
    }

    return { transformDose, transformCurve };
});
