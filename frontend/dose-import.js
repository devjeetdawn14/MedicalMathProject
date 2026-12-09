/*
 * Project: Medical Math
 * Author: Devjeet Kumar Dawn
 * Copyright (c) 2026 Devjeet Kumar Dawn
 * Project ID: MM-DEVJEET-2026
 *
 * DICOM RT Dose importer and geometry validator.
 * Educational and research use only.
 */

(() => {
    "use strict";

    const $ = id => document.getElementById(id);

    const state = {
        dose: null,
        maximumVoxels: 40_000_000,
        geometryValid: false,
        overlayEnabled: false,
        overlayOpacity: 0.45,
        threshold: 0,
        colorMap: "spectrum",
        lastSliceIndex: null,
        lastRender: null,
        lastCT: null,
        overlayCanvas: null,
        isodoseCanvas: null,
        isodoseEnabled: false,
        isodoseDoseObject: null,
        observer: null
    };

    const fields = [
        "doseFileInput",
        "doseStatus",
        "doseResult",
        "doseFileName",
        "doseUnits",
        "doseType",
        "doseSummation",
        "doseDimensions",
        "doseMinimum",
        "doseMaximum",
        "doseMean",
        "doseScaling",
        "doseGeometryStatus",
        "doseGeometryDetails",
        "doseRecheckButton"
    ];

    if (!fields.every(id => $(id))) {
        console.error("RTDOSE workspace elements are missing.");
        return;
    }

    function setStatus(message, kind = "") {
        const node = $("doseStatus");
        node.textContent = message;
        node.className = "dose-status";

        if (kind) node.classList.add(`is-${kind}`);
    }

    function readText(ds, tag) {
        try {
            const value = ds.string(tag);
            return value == null
                ? ""
                : String(value).replace(/\0/g, "").trim();
        } catch (_) {
            return "";
        }
    }

    function readUS(ds, tag) {
        try {
            const value = ds.uint16(tag);
            return Number.isFinite(value) ? value : null;
        } catch (_) {
            return null;
        }
    }

    function parseValues(value, label) {
        if (!value) {
            throw new Error(`${label} is missing.`);
        }

        const result = value.split("\\").map(Number);

        if (!result.length || result.some(v => !Number.isFinite(v))) {
            throw new Error(`${label} contains invalid numeric values.`);
        }

        return result;
    }

    function normalize(vector) {
        const length = Math.hypot(...vector);
        if (!Number.isFinite(length) || length < 1e-8) {
            throw new Error("Invalid DICOM direction vector.");
        }
        return vector.map(value => value / length);
    }

    function cross(a, b) {
        return [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0]
        ];
    }

    function dot(a, b) {
        return a.reduce((sum, value, i) => sum + value * b[i], 0);
    }

    function addScaled(origin, direction, distance) {
        return origin.map((value, i) =>
            value + direction[i] * distance
        );
    }

    function nearlyEqual(a, b, tolerance = 0.001) {
        return Math.abs(a - b) <= tolerance;
    }

    function parseTransferSyntax(uid) {
        const syntaxes = {
            "1.2.840.10008.1.2": {
                name: "Implicit VR Little Endian",
                littleEndian: true
            },
            "1.2.840.10008.1.2.1": {
                name: "Explicit VR Little Endian",
                littleEndian: true
            },
            "1.2.840.10008.1.2.2": {
                name: "Explicit VR Big Endian",
                littleEndian: false
            }
        };

        const syntax = syntaxes[uid];

        if (!syntax) {
            throw new Error(
                `Unsupported or compressed transfer syntax: ${uid || "missing"}. ` +
                "This importer currently supports uncompressed explicit/implicit VR little-endian and explicit VR big-endian."
            );
        }

        return syntax;
    }

    function parseFrameOffsets(ds, frameCount, position, normal) {
        const raw = readText(ds, "x3004000c");

        if (!raw) {
            if (frameCount === 1) return [0];

            throw new Error(
                "Grid Frame Offset Vector is required for a multi-frame RTDOSE object."
            );
        }

        const offsets = parseValues(raw, "Grid Frame Offset Vector");

        if (offsets.length !== frameCount) {
            throw new Error(
                `Frame offset count (${offsets.length}) does not match Number of Frames (${frameCount}).`
            );
        }

        let relativeOffsets;

        if (nearlyEqual(offsets[0], 0, 1e-8)) {
            relativeOffsets = offsets.slice();
        } else {
            // Legacy absolute patient-z interpretation is only valid
            // for axial transverse dose grids.
            const axial = Math.abs(normal[0]) < 1e-4 &&
                Math.abs(normal[1]) < 1e-4 &&
                Math.abs(Math.abs(normal[2]) - 1) < 1e-4;

            if (!axial) {
                throw new Error(
                    "Non-zero first frame offset is not supported for non-axial orientation."
                );
            }

            if (!nearlyEqual(offsets[0], position[2], 0.1)) {
                throw new Error(
                    "Absolute frame offsets do not agree with Image Position Patient."
                );
            }

            relativeOffsets = offsets.map(value =>
                (value - position[2]) / normal[2]
            );
        }

        if (frameCount > 1) {
            const differences = relativeOffsets.slice(1).map(
                (value, index) => value - relativeOffsets[index]
            );

            const ascending = differences.every(value => value > 0);
            const descending = differences.every(value => value < 0);

            if (!ascending && !descending) {
                throw new Error(
                    "Grid Frame Offset Vector must be strictly monotonic."
                );
            }
        }

        return relativeOffsets;
    }

    async function parseRTDose(file) {
        if (!window.dicomParser) {
            throw new Error("The DICOM parser library did not load.");
        }

        const buffer = await file.arrayBuffer();
        const bytes = new Uint8Array(buffer);

        let ds;
        try {
            ds = dicomParser.parseDicom(bytes);
        } catch (error) {
            throw new Error(`DICOM parsing failed: ${error.message}`);
        }

        const modality = readText(ds, "x00080060");
        if (modality !== "RTDOSE") {
            throw new Error(
                `Selected file modality is ${modality || "unknown"}, not RTDOSE.`
            );
        }

        const syntaxUID = readText(ds, "x00020010");
        const syntax = parseTransferSyntax(syntaxUID);

        const rows = readUS(ds, "x00280010");
        const columns = readUS(ds, "x00280011");

        const frameText = readText(ds, "x00280008");
        const frameCount = frameText ? Number.parseInt(frameText, 10) : 1;

        if (!rows || !columns || !Number.isInteger(frameCount) || frameCount < 1) {
            throw new Error("Invalid RTDOSE image dimensions or frame count.");
        }

        const voxelCount = rows * columns * frameCount;

        if (!Number.isSafeInteger(voxelCount) ||
            voxelCount > state.maximumVoxels) {
            throw new Error(
                `Dose grid has ${voxelCount.toLocaleString()} voxels; the current browser import limit is ${state.maximumVoxels.toLocaleString()}.`
            );
        }

        const bitsAllocated = readUS(ds, "x00280100");
        const bitsStored = readUS(ds, "x00280101");
        const highBit = readUS(ds, "x00280102");
        const pixelRepresentation = readUS(ds, "x00280103");

        if (bitsAllocated !== 16 && bitsAllocated !== 32) {
            throw new Error("Only 16-bit and 32-bit integer RTDOSE are supported.");
        }

        if (pixelRepresentation !== 0) {
            throw new Error("Signed RTDOSE pixel data is not supported by this importer.");
        }

        if (!bitsStored || bitsStored > bitsAllocated ||
            highBit === null ||
            highBit < bitsStored - 1 ||
            highBit >= bitsAllocated) {
            throw new Error("Invalid RTDOSE pixel bit configuration.");
        }

        const scalingText = readText(ds, "x3004000e");
        const scaling = Number(scalingText);

        if (!Number.isFinite(scaling) || scaling <= 0) {
            throw new Error("Dose Grid Scaling must be a positive finite number.");
        }

        const units = readText(ds, "x30040002").toUpperCase();
        if (units !== "GY" && units !== "RELATIVE") {
            throw new Error(
                `Unsupported Dose Units: ${units || "missing"}.`
            );
        }

        const doseType = readText(ds, "x30040004") || "UNSPECIFIED";
        const summationType = readText(ds, "x3004000a") || "UNSPECIFIED";

        const position = parseValues(
            readText(ds, "x00200032"),
            "Image Position Patient"
        );

        const orientation = parseValues(
            readText(ds, "x00200037"),
            "Image Orientation Patient"
        );

        const pixelSpacing = parseValues(
            readText(ds, "x00280030"),
            "Pixel Spacing"
        );

        if (position.length !== 3 || orientation.length !== 6 ||
            pixelSpacing.length !== 2 ||
            pixelSpacing.some(value => value <= 0)) {
            throw new Error("RTDOSE spatial geometry is invalid.");
        }

        const rowDirection = orientation.slice(0, 3);
        const columnDirection = orientation.slice(3, 6);

        if (!nearlyEqual(Math.hypot(...rowDirection), 1, 1e-3) ||
            !nearlyEqual(Math.hypot(...columnDirection), 1, 1e-3) ||
            Math.abs(dot(rowDirection, columnDirection)) > 1e-3) {
            throw new Error("Image Orientation Patient is not orthonormal.");
        }

        const normal = normalize(cross(rowDirection, columnDirection));
        const frameOffsets = parseFrameOffsets(
            ds,
            frameCount,
            position,
            normal
        );

        const pixelElement = ds.elements.x7fe00010;

        if (!pixelElement ||
            !Number.isSafeInteger(pixelElement.dataOffset) ||
            !Number.isSafeInteger(pixelElement.length)) {
            throw new Error("Integer Pixel Data is missing or has an unsupported encoding.");
        }

        if (pixelElement.length === 0xffffffff) {
            throw new Error("Encapsulated or undefined-length Pixel Data is not supported.");
        }

        const bytesPerSample = bitsAllocated / 8;
        const expectedBytes = voxelCount * bytesPerSample;

        if (pixelElement.length !== expectedBytes ||
            pixelElement.dataOffset + expectedBytes > bytes.byteLength) {
            throw new Error(
                "Pixel Data length does not match the declared dose-grid dimensions."
            );
        }

        const view = new DataView(
            buffer,
            pixelElement.dataOffset,
            expectedBytes
        );

        const doseGrid = new Float32Array(voxelCount);

        const shift = highBit + 1 - bitsStored;
        const modulus = 2 ** bitsStored;

        let minimum = Infinity;
        let maximum = -Infinity;
        let sum = 0;

        for (let i = 0; i < voxelCount; i++) {
            let value = bitsAllocated === 16
                ? view.getUint16(i * bytesPerSample, syntax.littleEndian)
                : view.getUint32(i * bytesPerSample, syntax.littleEndian);

            if (shift > 0) {
                value = Math.floor(value / (2 ** shift));
            } else if (shift < 0) {
                value *= 2 ** (-shift);
            }

            value %= modulus;

            const dose = value * scaling;

            if (!Number.isFinite(dose) || dose < 0) {
                throw new Error("Decoded dose grid contains invalid values.");
            }

            doseGrid[i] = dose;
            minimum = Math.min(minimum, dose);
            maximum = Math.max(maximum, dose);
            sum += dose;
        }

        const framePositions = frameOffsets.map(offset =>
            addScaled(position, normal, offset)
        );

        return {
            fileName: file.name,
            fileSize: file.size,
            modality,
            transferSyntaxUID: syntaxUID,
            transferSyntaxName: syntax.name,
            sopClassUID: readText(ds, "x00080016"),
            sopInstanceUID: readText(ds, "x00080018"),
            studyUID: readText(ds, "x0020000d"),
            seriesUID: readText(ds, "x0020000e"),
            frameOfReferenceUID: readText(ds, "x00200052"),
            rows,
            columns,
            frames: frameCount,
            dimensions: [columns, rows, frameCount],
            pixelSpacing,
            position,
            orientation,
            normal,
            frameOffsets: frameOffsets,
            framePositions,
            bitsAllocated,
            bitsStored,
            doseUnits: units,
            doseType,
            summationType,
            doseGridScaling: scaling,
            doseGrid,
            voxelCount,
            minimum,
            maximum,
            mean: sum / voxelCount
        };
    }

    function compareWithCT(dose, ct) {
        const reasons = [];

        if (!ct) {
            return {
                matches: false,
                reasons: ["No CT volume is loaded. Load CT before checking geometry."]
            };
        }

        if (!Array.isArray(ct.dimensions) ||
            !Array.isArray(ct.spacing) ||
            !Array.isArray(ct.origin) ||
            !Array.isArray(ct.orientation)) {
            return {
                matches: false,
                reasons: ["Loaded CT volume does not expose complete geometry metadata."]
            };
        }

        if (!dose.frameOfReferenceUID ||
            !ct.frameOfReferenceUid ||
            dose.frameOfReferenceUID !== ct.frameOfReferenceUid) {
            reasons.push("Frame of Reference UID is missing or does not match.");
        }

        if (dose.columns !== ct.dimensions[0] ||
            dose.rows !== ct.dimensions[1] ||
            dose.frames !== ct.dimensions[2]) {
            reasons.push("Dose-grid dimensions differ from the CT volume.");
        }

        if (!nearlyEqual(dose.pixelSpacing[1], ct.spacing[0], 0.001) ||
            !nearlyEqual(dose.pixelSpacing[0], ct.spacing[1], 0.001)) {
            reasons.push("Dose-grid in-plane pixel spacing differs from CT.");
        }

        if (dose.orientation.some((value, index) =>
            !nearlyEqual(value, ct.orientation[index], 1e-4))) {
            reasons.push("Dose-grid orientation differs from CT.");
        }

        if (dose.normal.some((value, index) =>
            !nearlyEqual(value, ct.sliceNormal[index], 1e-4))) {
            reasons.push("Dose-grid slice normal differs from CT.");
        }

        const firstDosePosition = dose.framePositions[0];

        if (firstDosePosition.some((value, index) =>
            !nearlyEqual(value, ct.origin[index], 0.1))) {
            reasons.push("First dose-frame origin differs from CT origin.");
        }

        if (dose.frames === ct.dimensions[2]) {
            const offsetsMatch = dose.frameOffsets.every(
                (offset, index) =>
                    nearlyEqual(offset, index * ct.spacing[2], 0.1)
            );

            if (!offsetsMatch) {
                reasons.push("Dose-frame offsets do not match the CT slice positions.");
            }
        }

        return {
            matches: reasons.length === 0,
            reasons: reasons.length
                ? reasons
                : ["Dimensions, spacing, orientation, origin, frame offsets and Frame of Reference UID match."]
        };
    }

        function getOverlayCanvas() {
        if (state.overlayCanvas) return state.overlayCanvas;

        const viewer = document.getElementById("viewer");
        if (!viewer) return null;

        const canvas = document.createElement("canvas");
        canvas.id = "doseOverlayCanvas";
        canvas.className = "dose-overlay-canvas";
        canvas.hidden = true;
        canvas.setAttribute("aria-hidden", "true");

        viewer.appendChild(canvas);
        state.overlayCanvas = canvas;

        return canvas;
    }

    function getIsodoseCanvas() {
        if (state.isodoseCanvas) return state.isodoseCanvas;

        const viewer = document.getElementById("viewer");
        if (!viewer) return null;

        const canvas = document.createElement("canvas");
        canvas.id = "doseIsodoseCanvas";
        canvas.className = "dose-isodose-canvas";
        canvas.hidden = true;
        canvas.setAttribute("aria-hidden", "true");

        viewer.appendChild(canvas);
        state.isodoseCanvas = canvas;

        return canvas;
    }

    function syncOverlayPlacement(sourceCanvas, targetCanvas) {
        const overlay = targetCanvas || getOverlayCanvas();
        const source = sourceCanvas || document.getElementById("imageCanvas");

        if (!overlay || !source || source.hidden ||
            !source.style.width || !source.style.height) {
            if (overlay) overlay.hidden = true;
            return;
        }

        overlay.style.width = source.style.width;
        overlay.style.height = source.style.height;

        const transform = source.style.transform || "";
        const match = transform.match(
            /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px\s*\)/
        );

        const panX = match ? Number(match[1]) : 0;
        const panY = match ? Number(match[2]) : 0;

        overlay.style.transform =
            `translate(calc(-50% + ${panX}px), calc(-50% + ${panY}px))`;

        overlay.style.opacity = overlay === state.overlayCanvas ? String(state.overlayOpacity) : "1";
    }

    function interpolateColor(value, mapName) {
        const spectrum = [
            [0.00, 35, 75, 190],
            [0.25, 0, 175, 210],
            [0.50, 55, 175, 105],
            [0.75, 245, 205, 45],
            [1.00, 205, 45, 45]
        ];

        const heat = [
            [0.00, 45, 20, 100],
            [0.25, 150, 25, 100],
            [0.50, 225, 45, 35],
            [0.75, 250, 145, 30],
            [1.00, 255, 245, 180]
        ];

        const stops = mapName === "hot" ? heat : spectrum;
        const t = Math.max(0, Math.min(1, value));

        let upper = stops.findIndex(stop => stop[0] >= t);
        if (upper < 0) upper = stops.length - 1;

        const lower = Math.max(0, upper - 1);
        const a = stops[lower];
        const b = stops[upper];

        const span = b[0] - a[0];
        const amount = span > 0 ? (t - a[0]) / span : 0;

        return [
            Math.round(a[1] + (b[1] - a[1]) * amount),
            Math.round(a[2] + (b[2] - a[2]) * amount),
            Math.round(a[3] + (b[3] - a[3]) * amount)
        ];
    }

    function updateOverlayControls(geometry) {
        const panel = $("doseOverlayControls");
        if (!panel || !state.dose) return;

        panel.hidden = false;

        state.geometryValid = Boolean(geometry && geometry.matches);

        const toggle = $("doseOverlayToggle");
        const opacity = $("doseOverlayOpacity");
        const threshold = $("doseOverlayThreshold");
        const colorMap = $("doseOverlayColorMap");

        const controls = [toggle, opacity, threshold, colorMap, $("doseIsodoseToggle"), $("doseIsodoseLevels")];

        controls.forEach(control => {
            control.disabled = !state.geometryValid;
        });

        if (!state.geometryValid) {
            state.overlayEnabled = false;
            toggle.checked = false;

            const overlay = getOverlayCanvas();
            if (overlay) overlay.hidden = true;
        }

        $("doseOverlayMessage").textContent = state.geometryValid
            ? `Geometry validated. Overlay uses ${state.dose.doseUnits} values from the imported RTDOSE grid.`
            : "Overlay unavailable. Load the matching CT volume and pass all geometry checks.";

        opacity.value = Math.round(state.overlayOpacity * 100);
        $("doseOverlayOpacityValue").textContent =
            `${opacity.value}%`;

        const maximum = Math.max(state.dose.maximum, 0.001);
        threshold.min = "0";
        threshold.max = maximum;
        threshold.step = maximum / 500;

        if (!Number.isFinite(state.threshold) || state.threshold > maximum) {
            state.threshold = maximum * 0.08;
        }

        threshold.value = state.threshold;
        $("doseOverlayThresholdValue").textContent =
            `${Number(state.threshold).toFixed(3)} ${state.dose.doseUnits}`;

        colorMap.value = state.colorMap;

        const isodoseUnits = $("doseIsodoseUnits");
        const isodoseLevels = $("doseIsodoseLevels");
        const isodoseToggle = $("doseIsodoseToggle");

        if (isodoseUnits && state.dose) {
            isodoseUnits.textContent = state.dose.doseUnits;
        }

        if (isodoseLevels && state.dose &&
            (state.isodoseDoseObject !== state.dose || !isodoseLevels.value.trim())) {

            const maximumDose = Math.max(Number(state.dose.maximum) || 1, 1e-9);

            isodoseLevels.value = Array.from({ length: 5 }, (_, index) =>
                Number((maximumDose * (index + 1) / 6).toPrecision(3)).toString()
            ).join(", ");

            state.isodoseDoseObject = state.dose;
            state.isodoseEnabled = false;

            if (isodoseToggle) isodoseToggle.checked = false;
        }

        $("doseOverlayLegendUnit").textContent =
            state.dose.doseUnits;

        updateOverlayGradient();
    }

    function updateOverlayGradient() {
        const gradient = $("doseOverlayGradient");
        if (!gradient) return;

        if (state.colorMap === "hot") {
            gradient.style.background =
                "linear-gradient(to right,#2d1464,#961964,#e12d23,#fa911e,#fff5b4)";
        } else {
            gradient.style.background =
                "linear-gradient(to right,#234bbe,#00afd2,#37af69,#f5ce30,#cd2d2d)";
        }
    }

    function drawDoseOverlay(sliceIndex, sourceCanvas) {
        state.lastSliceIndex = sliceIndex;

        const overlay = getOverlayCanvas();
        const dose = state.dose;

        if (!overlay || !dose || !state.overlayEnabled ||
            !state.geometryValid ||
            !Number.isInteger(sliceIndex) ||
            sliceIndex < 0 || sliceIndex >= dose.frames) {
            if (overlay) overlay.hidden = true;
            return;
        }

        const source = sourceCanvas || document.getElementById("imageCanvas");

        if (!source || source.hidden) {
            overlay.hidden = true;
            return;
        }

        const expectedCount = dose.rows * dose.columns;
        const start = sliceIndex * expectedCount;
        const end = start + expectedCount;

        if (end > dose.doseGrid.length) {
            overlay.hidden = true;
            setStatus("Dose overlay slice is outside the imported dose grid.", "error");
            return;
        }

        if (overlay.width !== dose.columns || overlay.height !== dose.rows) {
            overlay.width = dose.columns;
            overlay.height = dose.rows;
        }

        const context = overlay.getContext("2d");
        if (!context) {
            overlay.hidden = true;
            return;
        }

        const image = context.createImageData(dose.columns, dose.rows);
        const values = dose.doseGrid;
        const maximum = Math.max(dose.maximum, 1e-12);
        const threshold = state.threshold;

        for (let i = 0; i < expectedCount; i++) {
            const doseValue = values[start + i];

            if (!Number.isFinite(doseValue) ||
                doseValue <= 0 ||
                doseValue < threshold) {
                continue;
            }

            const normalized = Math.min(1, doseValue / maximum);
            const rgb = interpolateColor(normalized, state.colorMap);
            const pixel = i * 4;

            image.data[pixel] = rgb[0];
            image.data[pixel + 1] = rgb[1];
            image.data[pixel + 2] = rgb[2];
            image.data[pixel + 3] = 255;
        }

        context.putImageData(image, 0, 0);

        overlay.hidden = false;
        syncOverlayPlacement(source);
    }

    function addIsodoseCrossing(points, x1, y1, x2, y2, v1, v2, level) {
        const above1 = v1 >= level;
        const above2 = v2 >= level;

        if (above1 === above2) return;

        const denominator = v2 - v1;
        if (Math.abs(denominator) < 1e-12) return;

        const t = Math.max(0, Math.min(1, (level - v1) / denominator));

        points.push([
            x1 + (x2 - x1) * t,
            y1 + (y2 - y1) * t
        ]);
    }

    function drawIsodoseLevel(context, values, start, rows, columns, level, color) {
        context.beginPath();
        context.strokeStyle = color;
        context.lineWidth = 1.35;
        context.lineCap = "round";
        context.lineJoin = "round";

        function segment(a, b) {
            context.moveTo(a[0], a[1]);
            context.lineTo(b[0], b[1]);
        }

        for (let y = 0; y < rows - 1; y++) {
            const row = start + y * columns;
            const nextRow = row + columns;

            for (let x = 0; x < columns - 1; x++) {
                const v0 = values[row + x];
                const v1 = values[row + x + 1];
                const v2 = values[nextRow + x + 1];
                const v3 = values[nextRow + x];

                if (![v0, v1, v2, v3].every(Number.isFinite)) continue;

                const points = [];

                // Edge order: top, right, bottom, left.
                addIsodoseCrossing(points, x, y, x + 1, y, v0, v1, level);
                addIsodoseCrossing(points, x + 1, y, x + 1, y + 1, v1, v2, level);
                addIsodoseCrossing(points, x + 1, y + 1, x, y + 1, v2, v3, level);
                addIsodoseCrossing(points, x, y + 1, x, y, v3, v0, level);

                if (points.length === 2) {
                    segment(points[0], points[1]);
                } else if (points.length === 4) {
                    // Resolve ambiguous saddle cells using the cell centre.
                    const centreAbove = (v0 + v1 + v2 + v3) / 4 >= level;
                    const cornerAbove = v0 >= level;

                    if (centreAbove === cornerAbove) {
                        segment(points[0], points[1]);
                        segment(points[2], points[3]);
                    } else {
                        segment(points[3], points[0]);
                        segment(points[1], points[2]);
                    }
                }
            }
        }

        context.stroke();
    }

    function drawIsodoseContours(sliceIndex, sourceCanvas) {
        const canvas = getIsodoseCanvas();
        const dose = state.dose;

        if (!canvas || !dose || !state.isodoseEnabled ||
            !state.geometryValid ||
            !Number.isInteger(sliceIndex) ||
            sliceIndex < 0 || sliceIndex >= dose.frames) {
            if (canvas) canvas.hidden = true;
            return;
        }

        const source = sourceCanvas || document.getElementById("imageCanvas");

        if (!source || source.hidden) {
            canvas.hidden = true;
            return;
        }

        const rows = dose.rows;
        const columns = dose.columns;
        const expectedCount = rows * columns;
        const start = sliceIndex * expectedCount;

        if (start + expectedCount > dose.doseGrid.length) {
            canvas.hidden = true;
            return;
        }

        const input = $("doseIsodoseLevels");
        const message = $("doseIsodoseMessage");
        const tokens = input
            ? input.value.split(",").map(value => value.trim()).filter(Boolean)
            : [];

        const levels = tokens.map(Number);
        const maximum = Number(dose.maximum);

        if (!levels.length || levels.length > 10 ||
            levels.some(value =>
                !Number.isFinite(value) || value <= 0 || value >= maximum
            )) {
            canvas.hidden = true;

            if (message) {
                message.textContent =
                    `Enter 1–10 comma-separated values greater than 0 and below ${maximum.toPrecision(4)} ${dose.doseUnits}.`;
            }

            return;
        }

        const uniqueLevels = Array.from(new Set(levels)).sort((a, b) => a - b);

        if (canvas.width !== columns || canvas.height !== rows) {
            canvas.width = columns;
            canvas.height = rows;
        }

        const context = canvas.getContext("2d");

        if (!context) {
            canvas.hidden = true;
            return;
        }

        context.clearRect(0, 0, columns, rows);

        const palette = [
            "#ffffff",
            "#38bdf8",
            "#facc15",
            "#fb923c",
            "#f472b6",
            "#a78bfa",
            "#34d399",
            "#f8fafc",
            "#60a5fa",
            "#fda4af"
        ];

        uniqueLevels.forEach((level, index) => {
            drawIsodoseLevel(
                context,
                dose.doseGrid,
                start,
                rows,
                columns,
                level,
                palette[index]
            );
        });

        canvas.hidden = false;
        syncOverlayPlacement(source, canvas);

        if (message) {
            message.textContent =
                `Visible contours: ${uniqueLevels.map(v => Number(v.toPrecision(4))).join(", ")} ${dose.doseUnits}.`;
        }
    }
    function getMPRDoseCanvas(viewName, layerName, baseCanvas) {
        if (!state.mprDoseCanvases) {
            state.mprDoseCanvases = {};
        }

        if (!state.mprDoseCanvases[viewName]) {
            state.mprDoseCanvases[viewName] = {};
        }

        let canvas = state.mprDoseCanvases[viewName][layerName];

        if (!canvas) {
            canvas = document.createElement("canvas");
            canvas.id = `doseMPR${viewName}${layerName}`;
            canvas.className = `dose-mpr-overlay dose-mpr-${layerName}`;
            canvas.hidden = true;
            canvas.setAttribute("aria-hidden", "true");

            baseCanvas.parentElement.appendChild(canvas);
            state.mprDoseCanvases[viewName][layerName] = canvas;
        }

        if (canvas.width !== baseCanvas.width ||
            canvas.height !== baseCanvas.height) {
            canvas.width = baseCanvas.width;
            canvas.height = baseCanvas.height;
        }

        canvas.style.width =
            baseCanvas.style.width || `${baseCanvas.width}px`;

        canvas.style.height =
            baseCanvas.style.height || `${baseCanvas.height}px`;

        return canvas;
    }

    function buildMPRDosePlane(viewName, options, width, height, dose) {
        const plane = new Float32Array(width * height);

        const rows = dose.rows;
        const columns = dose.columns;
        const depth = dose.frames;
        const values = dose.doseGrid;

        const axialZ = Math.max(
            0, Math.min(depth - 1, Math.round(options.axialIndex))
        );

        const coronalY = Math.max(
            0, Math.min(rows - 1, Math.round(options.coronalIndex))
        );

        const sagittalX = Math.max(
            0, Math.min(columns - 1, Math.round(options.sagittalIndex))
        );

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                let z;
                let row;
                let column;

                if (viewName === "axial") {
                    z = axialZ;
                    row = y;
                    column = x;
                } else {
                    z = depth - 1 - Math.min(
                        depth - 1,
                        Math.floor(y * depth / height)
                    );

                    if (viewName === "coronal") {
                        row = coronalY;
                        column = x;
                    } else {
                        row = x;
                        column = sagittalX;
                    }
                }

                const sourceIndex =
                    (z * rows + row) * columns + column;

                plane[y * width + x] = values[sourceIndex];
            }
        }

        return plane;
    }

    function hideMPRDoseCanvases() {
        if (!state.mprDoseCanvases) return;

        Object.values(state.mprDoseCanvases).forEach(layers => {
            Object.values(layers).forEach(canvas => {
                if (canvas) canvas.hidden = true;
            });
        });
    }

    function drawDoseProfileChart(canvasId, values, spacing, selectedIndex, units) {
        const canvas = $(canvasId);
        if (!canvas) return;

        const context = canvas.getContext("2d");
        if (!context) return;

        const width = canvas.width;
        const height = canvas.height;

        const left = 52;
        const right = 16;
        const top = 25;
        const bottom = 36;

        const plotWidth = width - left - right;
        const plotHeight = height - top - bottom;

        const valid = Array.from(values).filter(Number.isFinite);

        if (!valid.length) return;

        const minimum = Math.min(0, ...valid);
        const maximum = Math.max(...valid, 1e-9);
        const range = Math.max(maximum - minimum, 1e-9);

        context.clearRect(0, 0, width, height);
        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);

        context.font = "11px Arial";
        context.fillStyle = "#526477";
        context.strokeStyle = "#e2e8f0";
        context.lineWidth = 1;

        // Horizontal grid and dose labels.
        for (let tick = 0; tick <= 4; tick++) {
            const ratio = tick / 4;
            const y = top + plotHeight * ratio;
            const value = maximum - range * ratio;

            context.beginPath();
            context.moveTo(left, y);
            context.lineTo(width - right, y);
            context.stroke();

            context.textAlign = "right";
            context.fillText(value.toFixed(1), left - 7, y + 4);
        }

        // Dose profile.
        context.beginPath();

        values.forEach((value, index) => {
            const x = left + (
                values.length <= 1
                    ? 0
                    : index / (values.length - 1) * plotWidth
            );

            const y = top + (
                maximum - value
            ) / range * plotHeight;

            if (index === 0) {
                context.moveTo(x, y);
            } else {
                context.lineTo(x, y);
            }
        });

        context.strokeStyle = "#1677c8";
        context.lineWidth = 2;
        context.stroke();

        // Selected MPR crosshair position.
        if (Number.isFinite(selectedIndex) &&
            selectedIndex >= 0 &&
            selectedIndex < values.length) {

            const x = left + (
                values.length <= 1
                    ? 0
                    : selectedIndex / (values.length - 1) * plotWidth
            );

            const y = top + (
                maximum - values[selectedIndex]
            ) / range * plotHeight;

            context.beginPath();
            context.moveTo(x, top);
            context.lineTo(x, top + plotHeight);
            context.strokeStyle = "#e07a24";
            context.setLineDash([4, 3]);
            context.stroke();
            context.setLineDash([]);

            context.beginPath();
            context.arc(x, y, 4, 0, Math.PI * 2);
            context.fillStyle = "#e07a24";
            context.fill();
        }

        context.fillStyle = "#526477";
        context.textAlign = "center";
        context.fillText(
            `Position from grid origin (mm; spacing ${spacing.toFixed(3)} mm)`,
            left + plotWidth / 2,
            height - 8
        );

        context.textAlign = "left";
        context.fillText(`Dose (${units})`, 7, 14);
    }

    function doseProfileStatistics(values) {
        const valid = Array.from(values).filter(Number.isFinite);

        if (!valid.length) {
            return { minimum: 0, maximum: 0, mean: 0 };
        }

        let minimum = Infinity;
        let maximum = -Infinity;
        let sum = 0;

        for (const value of valid) {
            minimum = Math.min(minimum, value);
            maximum = Math.max(maximum, value);
            sum += value;
        }

        return {
            minimum,
            maximum,
            mean: sum / valid.length
        };
    }

    function drawDoseProfiles(options) {
        const panel = $("doseProfilePanel");
        const dose = state.dose;

        if (!panel) return;

        if (!dose || !state.geometryValid || !options) {
            panel.hidden = true;
            return;
        }

        panel.hidden = false;

        const rows = dose.rows;
        const columns = dose.columns;
        const depth = dose.frames;

        const x = Math.max(
            0,
            Math.min(columns - 1, Math.round(options.sagittalIndex))
        );

        const y = Math.max(
            0,
            Math.min(rows - 1, Math.round(options.coronalIndex))
        );

        const z = Math.max(
            0,
            Math.min(depth - 1, Math.round(options.axialIndex))
        );

        const planeStart = z * rows * columns;
        const values = dose.doseGrid;

        // Lateral profile: X axis through the selected axial/coronal point.
        const lateral = new Float32Array(columns);

        for (let column = 0; column < columns; column++) {
            lateral[column] =
                values[planeStart + y * columns + column];
        }

        // Longitudinal profile: Z axis through the selected X/Y point.
        const longitudinal = new Float32Array(depth);

        for (let frame = 0; frame < depth; frame++) {
            longitudinal[frame] =
                values[(frame * rows + y) * columns + x];
        }

        const spacing = state.lastCT?.spacing || [];

        const spacingX =
            Number(spacing[0]) || Number(dose.pixelSpacing?.[1]) || 1;

        const spacingZ =
            Number(spacing[2]) ||
            (depth > 1
                ? Math.abs(dose.frameOffsets[depth - 1] - dose.frameOffsets[0]) / (depth - 1)
                : 1);

        const cursorValue =
            values[(z * rows + y) * columns + x];

        $("doseCursorValue").textContent =
            `${cursorValue.toFixed(4)} ${dose.doseUnits}`;

        $("doseCursorVoxel").textContent =
            `Column ${x + 1}, Row ${y + 1}, Slice ${z + 1}`;

        $("doseLateralProfileSummary").textContent = (() => {
            const stats = doseProfileStatistics(lateral);
            return `Min ${stats.minimum.toFixed(3)} · Mean ${stats.mean.toFixed(3)} · Max ${stats.maximum.toFixed(3)} ${dose.doseUnits}`;
        })();

        $("doseLongitudinalProfileSummary").textContent = (() => {
            const stats = doseProfileStatistics(longitudinal);
            return `Min ${stats.minimum.toFixed(3)} · Mean ${stats.mean.toFixed(3)} · Max ${stats.maximum.toFixed(3)} ${dose.doseUnits}`;
        })();

        drawDoseProfileChart(
            "doseLateralProfileCanvas",
            lateral,
            spacingX,
            x,
            dose.doseUnits
        );

        drawDoseProfileChart(
            "doseLongitudinalProfileCanvas",
            longitudinal,
            spacingZ,
            z,
            dose.doseUnits
        );
    }

    function updateIsodoseLevelLegend() {
        const container = $("doseIsodoseLegend");
        const input = $("doseIsodoseLevels");

        if (!container || !input || !state.dose) return;

        container.replaceChildren();

        const palette = [
            "#ffffff",
            "#38bdf8",
            "#facc15",
            "#fb923c",
            "#f472b6",
            "#a78bfa",
            "#34d399",
            "#60a5fa",
            "#fda4af",
            "#c4b5fd"
        ];

        const values = Array.from(new Set(
            input.value
                .split(",")
                .map(value => Number(value.trim()))
                .filter(value =>
                    Number.isFinite(value) &&
                    value > 0 &&
                    value < state.dose.maximum
                )
        )).sort((a, b) => a - b);

        values.slice(0, 10).forEach((value, index) => {
            const item = document.createElement("span");
            item.className = "dose-isodose-legend-item";

            const swatch = document.createElement("span");
            swatch.className = "dose-isodose-legend-line";
            swatch.style.backgroundColor = palette[index];

            const label = document.createElement("span");
            label.textContent = `${value} ${state.dose.doseUnits}`;

            item.append(swatch, label);
            container.appendChild(item);
        });
    }

    function refreshMPRDoseSuite(options) {
        if (!options) return;

        drawMPRDoseViews(options);
        drawDoseProfiles(options);
        updateIsodoseLevelLegend();
    }
    function drawMPRDoseViews(options) {
        const dose = state.dose;

        if (!dose || !state.geometryValid || !options) {
            hideMPRDoseCanvases();
            return;
        }

        if (state.lastCT) {
            const dimensions = state.lastCT.dimensions;

            if (dose.columns !== dimensions[0] ||
                dose.rows !== dimensions[1] ||
                dose.frames !== dimensions[2]) {
                hideMPRDoseCanvases();
                return;
            }
        }

        state.lastMPRRender = options;

        if (!state.overlayEnabled && !state.isodoseEnabled) {
            hideMPRDoseCanvases();
            return;
        }

        const viewDefinitions = [
            {
                name: "axial",
                canvasId: "mprAxialCanvas"
            },
            {
                name: "coronal",
                canvasId: "mprCoronalCanvas"
            },
            {
                name: "sagittal",
                canvasId: "mprSagittalCanvas"
            }
        ];

        const levelsInput = $("doseIsodoseLevels");
        const message = $("doseIsodoseMessage");

        const levelTokens = levelsInput
            ? levelsInput.value.split(",").map(v => v.trim()).filter(Boolean)
            : [];

        const levels = levelTokens.map(Number);
        const maximum = Math.max(Number(dose.maximum) || 0, 1e-12);

        const levelsValid =
            levels.length >= 1 &&
            levels.length <= 10 &&
            levels.every(v =>
                Number.isFinite(v) && v > 0 && v < maximum
            );

        const uniqueLevels = Array.from(new Set(levels))
            .sort((a, b) => a - b);

        const palette = [
            "#ffffff",
            "#38bdf8",
            "#facc15",
            "#fb923c",
            "#f472b6",
            "#a78bfa",
            "#34d399",
            "#60a5fa",
            "#fda4af",
            "#c4b5fd"
        ];

        for (const view of viewDefinitions) {
            const base = document.getElementById(view.canvasId);

            if (!base || !base.width || !base.height) continue;

            const width = base.width;
            const height = base.height;

            const plane = buildMPRDosePlane(
                view.name,
                options,
                width,
                height,
                dose
            );

            // Dose heatmap layer.
            const heat = getMPRDoseCanvas(view.name, "heat", base);

            if (state.overlayEnabled) {
                const context = heat.getContext("2d");
                const image = context.createImageData(width, height);

                for (let i = 0; i < plane.length; i++) {
                    const value = plane[i];

                    if (!Number.isFinite(value) ||
                        value <= 0 ||
                        value < state.threshold) {
                        continue;
                    }

                    const rgb = interpolateColor(
                        Math.min(1, value / maximum),
                        state.colorMap
                    );

                    const pixel = i * 4;

                    image.data[pixel] = rgb[0];
                    image.data[pixel + 1] = rgb[1];
                    image.data[pixel + 2] = rgb[2];
                    image.data[pixel + 3] = 255;
                }

                context.putImageData(image, 0, 0);
                heat.style.opacity = String(state.overlayOpacity);
                heat.hidden = false;
            } else {
                heat.hidden = true;
            }

            // Isodose contour layer.
            const contour = getMPRDoseCanvas(
                view.name,
                "isodose",
                base
            );

            if (state.isodoseEnabled && levelsValid) {
                const context = contour.getContext("2d");

                context.clearRect(0, 0, width, height);

                uniqueLevels.forEach((level, index) => {
                    drawIsodoseLevel(
                        context,
                        plane,
                        0,
                        height,
                        width,
                        level,
                        palette[index % palette.length]
                    );
                });

                contour.style.opacity = "1";
                contour.hidden = false;
            } else {
                contour.hidden = true;
            }
        }

        if (state.isodoseEnabled && !levelsValid && message) {
            message.textContent =
                `Enter 1–10 comma-separated levels greater than 0 and below ${maximum.toPrecision(4)} ${dose.doseUnits}.`;
        } else if (state.isodoseEnabled && message) {
            message.textContent =
                `Isodose contours rendered in axial, coronal and sagittal views: ${uniqueLevels.join(", ")} ${dose.doseUnits}.`;
        }
    }
    function refreshDoseOverlay() {
        if (state.lastRender) {
            drawDoseOverlay(
                state.lastRender.sliceIndex,
                state.lastRender.sourceCanvas
            );

            drawIsodoseContours(
                state.lastRender.sliceIndex,
                state.lastRender.sourceCanvas
            );
        } else {
            const overlay = getOverlayCanvas();
            const isodose = getIsodoseCanvas();

            if (overlay) overlay.hidden = true;
            if (isodose) isodose.hidden = true;
        }
    }
    function formatDose(value, units) {
        return `${value.toFixed(4)} ${units}`;
    }

    function renderGeometry(result) {
        const status = $("doseGeometryStatus");
        const details = $("doseGeometryDetails");

        details.replaceChildren();

        if (!result) {
            status.textContent = "Load a CT volume and check geometry.";
            return;
        }

        status.textContent = result.matches
            ? "Dose and CT geometry match the tested grid checks."
            : "Dose and CT grids are not yet verified as congruent.";

        status.className = result.matches
            ? "is-match"
            : "is-mismatch";

        result.reasons.forEach(reason => {
            const item = document.createElement("li");
            item.textContent = reason;
            details.appendChild(item);
        });
    }

    function renderDose(dose) {
        $("doseResult").hidden = false;

        $("doseFileName").textContent = dose.fileName;
        $("doseUnits").textContent = dose.doseUnits;
        $("doseType").textContent = dose.doseType;
        $("doseSummation").textContent = dose.summationType;
        $("doseDimensions").textContent =
            `${dose.columns} × ${dose.rows} × ${dose.frames}`;

        $("doseMinimum").textContent =
            formatDose(dose.minimum, dose.doseUnits);

        $("doseMaximum").textContent =
            formatDose(dose.maximum, dose.doseUnits);

        $("doseMean").textContent =
            formatDose(dose.mean, dose.doseUnits);

        $("doseScaling").textContent =
            dose.doseGridScaling.toExponential(5);

        const ct = window.medicalMathCTVolume || null;
        const geometry = compareWithCT(dose, ct);

        renderGeometry(geometry);

        state.overlayEnabled = false;
        state.threshold = dose.maximum * 0.08;
        $("doseOverlayToggle").checked = false;
        updateOverlayControls(geometry);
        refreshDoseOverlay();

        if (geometry.matches) {
            setStatus(
                "RTDOSE imported and decoded. Grid geometry matches the currently loaded CT.",
                "success"
            );
        } else {
            setStatus(
                "RTDOSE imported and decoded. CT alignment has not been established.",
                "warning"
            );
        }
    }

    $("doseFileInput").addEventListener("change", async event => {
        const file = event.target.files?.[0];
        if (!file) return;

        setStatus(`Reading ${file.name}...`, "loading");

        try {
            const dose = await parseRTDose(file);

            // Commit only after successful complete decoding.
            state.dose = dose;
            window.medicalMathRTDose = dose;

            renderDose(dose);
        } catch (error) {
            console.error("RTDOSE import failed:", error);
            setStatus(error.message, "error");
        } finally {
            event.target.value = "";
        }
    });

    $("doseRecheckButton").addEventListener("click", () => {
        if (!state.dose) return;

        const result = compareWithCT(
            state.dose,
            window.medicalMathCTVolume || null
        );

        renderGeometry(result);
    });

    $("doseOverlayToggle").addEventListener("change", event => {
        if (!state.geometryValid) {
            event.target.checked = false;
            state.overlayEnabled = false;
            refreshDoseOverlay();
            return;
        }

        state.overlayEnabled = event.target.checked;
        refreshDoseOverlay();
    });

    $("doseOverlayOpacity").addEventListener("input", event => {
        state.overlayOpacity = Number(event.target.value) / 100;
        $("doseOverlayOpacityValue").textContent =
            `${event.target.value}%`;

        const overlay = getOverlayCanvas();
        if (overlay) overlay.style.opacity = String(state.overlayOpacity);
    });

    $("doseOverlayThreshold").addEventListener("input", event => {
        state.threshold = Number(event.target.value);
        $("doseOverlayThresholdValue").textContent =
            `${state.threshold.toFixed(3)} ${state.dose?.doseUnits || ""}`;

        refreshDoseOverlay();
    });

    $("doseOverlayColorMap").addEventListener("change", event => {
        state.colorMap = event.target.value;
        updateOverlayGradient();
        refreshDoseOverlay();
    });

    $("doseIsodoseToggle").addEventListener("change", event => {
        if (!state.geometryValid) {
            event.target.checked = false;
            state.isodoseEnabled = false;
            refreshDoseOverlay();
            return;
        }

        state.isodoseEnabled = event.target.checked;
        refreshDoseOverlay();
    });

    $("doseIsodoseLevels").addEventListener("change", () => {
        refreshDoseOverlay();
    });
    // Refresh MPR dose layers when shared dose controls change.
    $("doseOverlayToggle").addEventListener("change", () => {
        if (state.lastMPRRender) {
            refreshMPRDoseSuite(state.lastMPRRender);
        }
    });

    $("doseOverlayOpacity").addEventListener("input", () => {
        if (!state.mprDoseCanvases) return;

        Object.values(state.mprDoseCanvases).forEach(layers => {
            if (layers.heat) {
                layers.heat.style.opacity = String(state.overlayOpacity);
            }
        });
    });

    $("doseOverlayThreshold").addEventListener("input", () => {
        if (state.lastMPRRender) {
            refreshMPRDoseSuite(state.lastMPRRender);
        }
    });

    $("doseOverlayColorMap").addEventListener("change", () => {
        if (state.lastMPRRender) {
            refreshMPRDoseSuite(state.lastMPRRender);
        }
    });

    $("doseIsodoseToggle").addEventListener("change", () => {
        if (state.lastMPRRender) {
            refreshMPRDoseSuite(state.lastMPRRender);
        }
    });

    $("doseIsodoseLevels").addEventListener("change", () => {
        if (state.lastMPRRender) {
            refreshMPRDoseSuite(state.lastMPRRender);
        }
    });
    // The CT canvas changes its CSS transform while the user pans.
    // Mirror those style changes without modifying the CT renderer.
    const sourceCanvas = document.getElementById("imageCanvas");

    if (sourceCanvas && window.MutationObserver) {
        state.observer = new MutationObserver(() => {
            if (state.overlayEnabled) {
                syncOverlayPlacement(sourceCanvas);
            }

            if (state.isodoseEnabled) {
                syncOverlayPlacement(sourceCanvas, getIsodoseCanvas());
            }
        });

        state.observer.observe(sourceCanvas, {
            attributes: true,
            attributeFilter: ["style", "hidden"]
        });
    }
    window.medicalMathDoseImporter = {
        getDose: () => state.dose,

        recheckGeometry: () => {
            if (!state.dose) return null;

            const result = compareWithCT(
                state.dose,
                window.medicalMathCTVolume || null
            );

            renderGeometry(result);
            updateOverlayControls(result);

            if (!result.matches) {
                state.overlayEnabled = false;
                $("doseOverlayToggle").checked = false;
            }

            refreshDoseOverlay();
            return result;
        },

        onCTVolumeLoaded: ct => {
            state.lastCT = ct;

            if (!state.dose) return;

            const result = compareWithCT(state.dose, ct);
            renderGeometry(result);

            // A newly loaded CT must be explicitly revalidated.
            state.overlayEnabled = false;
            $("doseOverlayToggle").checked = false;
            state.isodoseEnabled = false;
            $("doseIsodoseToggle").checked = false;

            updateOverlayControls(result);
            refreshDoseOverlay();
        },

        onCTRender: (sliceIndex, slice, sourceCanvas) => {
            state.lastRender = {
                sliceIndex,
                slice,
                sourceCanvas
            };

            drawDoseOverlay(sliceIndex, sourceCanvas);
        },

        renderMPR: options => refreshMPRDoseSuite(options),
    };

    console.log("Medical Math RTDOSE importer initialized.");
})();