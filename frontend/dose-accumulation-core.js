/*
 * Medical Math — same-grid course-dose sum (research display only).
 * This module performs arithmetic on already calculated dose preview arrays.
 * It does not perform registration, warping, 4D phase accumulation, DVH
 * recalculation, treatment planning, or DICOM RTDOSE generation.
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === "object" && module.exports) {
        module.exports = api;
    } else {
        root.MedicalMathDoseAccumulation = api;
    }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
    "use strict";

    const MAX_RUNS = 4;
    const MAX_VOXELS = 750000;
    const AXIS_TOLERANCE_MM = 1e-4;

    function fail(message) {
        throw new Error(message);
    }

    function isPositiveInteger(value) {
        return Number.isSafeInteger(value) && value > 0;
    }

    function assertAxisEqual(reference, candidate, name) {
        if (!Array.isArray(candidate) || candidate.length !== reference.length) {
            fail(name + " coordinates have different lengths.");
        }
        for (let i = 0; i < reference.length; i++) {
            const value = Number(candidate[i]);
            if (!Number.isFinite(value) ||
                Math.abs(value - Number(reference[i])) > AXIS_TOLERANCE_MM) {
                fail(name + " coordinates do not match. Dose summation requires identical grids.");
            }
        }
    }

    function inspectEntry(entry, reference) {
        if (!entry || typeof entry !== "object" ||
            typeof entry.id !== "string" || !entry.id.trim()) {
            fail("Each selected calculation must have a valid history record.");
        }

        const result = entry.results;
        if (!result || typeof result !== "object") {
            fail("A selected calculation has no saved result data.");
        }

        if (result.provenance?.patientSpecific !== false) {
            fail("Only the bundled, non-patient-specific research datasets are allowed in this same-grid summation tool.");
        }

        const plan = result.plan || {};
        if (plan.radiationMode !== "photons" ||
            plan.quantity !== "physicalDose" ||
            !plan.datasetId) {
            fail("Only saved photon physical-dose results from a named bundled dataset are supported.");
        }

        if (result.dose?.unit !== "Gy" ||
            result.dose?.convention !== "per_fraction") {
            fail("The selected result does not use the supported per-fraction Gy convention.");
        }

        const preview = result.dosePreview;
        if (!preview || preview.available !== true ||
            preview.coordinateGrid !== "ctGrid" ||
            preview.unit !== "Gy" ||
            preview.convention !== "per_fraction") {
            fail("Every selected run must contain a current CT-grid physical-dose preview.");
        }

        const fractions = Number(preview.fractionCount ?? plan.numOfFractions);
        if (!Number.isSafeInteger(fractions) || fractions < 1 || fractions > 1000) {
            fail("A selected run has an invalid treatment fraction count.");
        }

        const gridDimensions = preview.gridDimensionsXYZ;
        const sampledDimensions = preview.sampledDimensionsXYZ;
        if (!Array.isArray(gridDimensions) || gridDimensions.length !== 3 ||
            !gridDimensions.every(value => isPositiveInteger(Number(value))) ||
            !Array.isArray(sampledDimensions) || sampledDimensions.length !== 3 ||
            !sampledDimensions.every(value => isPositiveInteger(Number(value)))) {
            fail("A selected run has invalid dose-grid dimensions.");
        }

        const [nx, ny, nz] = sampledDimensions.map(Number);
        const voxelCount = nx * ny * nz;
        if (!Number.isSafeInteger(voxelCount) || voxelCount < 8 ||
            voxelCount > MAX_VOXELS) {
            fail("A selected dose preview is outside the supported voxel-count limit.");
        }

        const axes = {
            x: preview.xMm,
            y: preview.yMm,
            z: preview.zMm
        };
        if (!Array.isArray(axes.x) || axes.x.length !== nx ||
            !Array.isArray(axes.y) || axes.y.length !== ny ||
            !Array.isArray(axes.z) || axes.z.length !== nz) {
            fail("A selected run has incomplete CT-grid coordinate axes.");
        }
        for (const [axisName, values] of Object.entries(axes)) {
            if (!values.every(value => Number.isFinite(Number(value)))) {
                fail("The " + axisName.toUpperCase() + " axis contains invalid coordinates.");
            }
        }

        const raw = preview.physicalDoseGyPerFraction;
        if (!Array.isArray(raw) || raw.length !== ny) {
            fail("A selected dose volume has an invalid Y dimension.");
        }

        for (let y = 0; y < ny; y++) {
            if (!Array.isArray(raw[y]) || raw[y].length !== nx) {
                fail("A selected dose volume contains an incomplete X/Y plane.");
            }
            for (let x = 0; x < nx; x++) {
                const line = raw[y][x];
                if (!Array.isArray(line) || line.length !== nz) {
                    fail("A selected dose volume contains an incomplete Z line.");
                }
                for (let z = 0; z < nz; z++) {
                    const value = Number(line[z]);
                    if (!Number.isFinite(value) || value < 0) {
                        fail("A selected dose volume contains invalid or negative dose values.");
                    }
                }
            }
        }

        const metadata = {
            datasetId: String(plan.datasetId),
            datasetLabel: String(plan.dataset || plan.datasetId),
            gridDimensionsXYZ: gridDimensions.map(Number),
            sampledDimensionsXYZ: sampledDimensions.map(Number),
            axes,
            voxelCount
        };

        if (reference) {
            if (metadata.datasetId !== reference.datasetId) {
                fail("Selected runs use different datasets. Summation is restricted to the same bundled dataset.");
            }
            if (metadata.gridDimensionsXYZ.some((value, index) =>
                value !== reference.gridDimensionsXYZ[index])) {
                fail("Selected runs have different full-grid dimensions.");
            }
            if (metadata.sampledDimensionsXYZ.some((value, index) =>
                value !== reference.sampledDimensionsXYZ[index])) {
                fail("Selected runs have different preview dimensions.");
            }
            assertAxisEqual(reference.axes.x, axes.x, "X");
            assertAxisEqual(reference.axes.y, axes.y, "Y");
            assertAxisEqual(reference.axes.z, axes.z, "Z");
        }

        return {
            id: entry.id,
            name: String(entry.name || plan.name || "Research calculation"),
            fractions,
            metadata,
            preview
        };
    }

    function accumulate(entries) {
        if (!Array.isArray(entries) || entries.length < 2 || entries.length > MAX_RUNS) {
            fail("Select between 2 and " + MAX_RUNS + " completed calculations.");
        }

        const ids = new Set();
        let reference = null;
        const inspected = entries.map(entry => {
            if (entry && ids.has(entry.id)) {
                fail("The same calculation cannot be selected more than once.");
            }
            if (entry) ids.add(entry.id);

            const item = inspectEntry(entry, reference);
            if (!reference) reference = item.metadata;
            return item;
        });

        const [nx, ny, nz] = reference.sampledDimensionsXYZ;
        const summed = Array.from({ length: ny }, () =>
            Array.from({ length: nx }, () => new Array(nz).fill(0))
        );

        for (const item of inspected) {
            const raw = item.preview.physicalDoseGyPerFraction;
            for (let y = 0; y < ny; y++) {
                for (let x = 0; x < nx; x++) {
                    for (let z = 0; z < nz; z++) {
                        summed[y][x][z] += Number(raw[y][x][z]) * item.fractions;
                    }
                }
            }
        }

        let minimum = Infinity;
        let maximum = 0;
        for (let y = 0; y < ny; y++) {
            for (let x = 0; x < nx; x++) {
                for (let z = 0; z < nz; z++) {
                    const value = summed[y][x][z];
                    if (!Number.isFinite(value)) {
                        fail("The summed volume exceeded the supported numeric range.");
                    }
                    minimum = Math.min(minimum, value);
                    maximum = Math.max(maximum, value);
                }
            }
        }

        return {
            project: "Medical Math — same-grid research dose sum",
            plan: {
                name: "Same-grid dose sum (" + inspected.length + " course contributions)",
                dataset: inspected[0].metadata.datasetLabel,
                datasetId: reference.datasetId,
                numOfFractions: 1,
                radiationMode: "photons",
                quantity: "physicalDose",
                optimizer: "Post-processing sum — not optimized"
            },
            dose: {
                unit: "Gy",
                convention: "per_fraction",
                fractionCount: 1,
                totalCourseMultiplier: 1
            },
            provenance: {
                dataset: reference.datasetId,
                patientSpecific: false,
                clinicallyValidated: false,
                disclaimer: "Research visualization only. This same-grid arithmetic sum is not a clinical dose-accumulation result."
            },
            structures: [],
            dosePreview: {
                available: true,
                reason: "",
                coordinateGrid: "ctGrid",
                unit: "Gy",
                convention: "per_fraction",
                fractionCount: 1,
                gridDimensionsXYZ: reference.gridDimensionsXYZ.slice(),
                sampledDimensionsXYZ: reference.sampledDimensionsXYZ.slice(),
                samplingStride: null,
                xMm: reference.axes.x.slice(),
                yMm: reference.axes.y.slice(),
                zMm: reference.axes.z.slice(),
                minGyPerFraction: minimum,
                maxGyPerFraction: maximum,
                physicalDoseGyPerFraction: summed,
                arrayOrder: "Y,X,Z; array access is physicalDoseGyPerFraction[y][x][z]."
            },
            accumulation: {
                method: "same_grid_voxelwise_sum_of_complete_course_doses",
                sourceCount: inspected.length,
                sourceRunIds: inspected.map(item => item.id),
                sources: inspected.map(item => ({
                    id: item.id,
                    name: item.name,
                    fractions: item.fractions
                })),
                doseMeaning: "Summed complete-course Gy values from each selected calculation.",
                structureDvhRecalculated: false,
                registrationApplied: false,
                deformableMappingApplied: false,
                warning: "Only valid as an exploratory arithmetic sum when the selected runs represent separate additive contributions on the same CT grid. Do not sum alternative plan comparisons."
            }
        };
    }

    return {
        accumulate,
        MAX_RUNS,
        MAX_VOXELS,
        AXIS_TOLERANCE_MM
    };
});
