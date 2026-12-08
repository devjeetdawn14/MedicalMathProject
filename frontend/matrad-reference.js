(() => {
    "use strict";

    const state = {
        reference: null,
        rois: [],
        ctVolume: null,
        rtStruct: null,
        geometryValid: false,
        lastMPR: null,
        comparing: false,
        comparisonComplete: false
    };

    const $ = id => document.getElementById(id);

    const normalizeName = value =>
        String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");

    function ensurePanel() {
        if ($("matRadReferencePanel")) return;

        const anchor = document.querySelector(".mpr-disclaimer");
        if (!anchor) return;

        const panel = document.createElement("section");
        panel.id = "matRadReferencePanel";
        panel.style.cssText = [
            "margin:18px 0",
            "padding:16px",
            "border:1px solid var(--border-color,#777)",
            "border-radius:10px",
            "background:var(--panel-background,rgba(127,127,127,.06))",
            "color:inherit",
            "font-size:13px"
        ].join(";");

        panel.innerHTML = `
            <h3 style="margin:0 0 8px">matRad Reference Validation</h3>
            <p id="matRadReferenceStatus" style="margin:0 0 12px">
                Loading reference data...
            </p>
            <div id="matRadReferenceLegend"
                 style="display:flex;flex-wrap:wrap;gap:12px;margin-bottom:12px">
            </div>
            <div style="overflow-x:auto">
                <table style="width:100%;border-collapse:collapse;text-align:left">
                    <thead>
                        <tr>
                            <th style="padding:7px">ROI</th>
                            <th style="padding:7px">matRad voxels</th>
                            <th style="padding:7px">RTSTRUCT voxels</th>
                            <th style="padding:7px">Dice</th>
                            <th style="padding:7px">IoU</th>
                        </tr>
                    </thead>
                    <tbody id="matRadReferenceResults">
                    </tbody>
                </table>
            </div>
            <p style="margin:12px 0 0;opacity:.75;font-size:11px">
                Translucent overlays show native matRad voxel masks.
                Dice and IoU compare these masks against an independent
                scanline rasterization of the browser RTSTRUCT polygons.
                Boundary differences may reflect polygon-to-voxel
                rasterization conventions.
            </p>
        `;

        anchor.insertAdjacentElement("beforebegin", panel);
    }

    function setStatus(message) {
        ensurePanel();
        const node = $("matRadReferenceStatus");
        if (node) node.textContent = message;
    }

    function lowerBound(array, target) {
        let low = 0;
        let high = array.length;

        while (low < high) {
            const middle = (low + high) >>> 1;

            if (array[middle] < target) {
                low = middle + 1;
            } else {
                high = middle;
            }
        }

        return low;
    }

    function containsSorted(array, value) {
        const at = lowerBound(array, value);
        return at < array.length && array[at] === value;
    }

    function normalizeColor(input, fallback) {
        if (!Array.isArray(input) || input.length < 3) {
            return fallback;
        }

        const values = input.slice(0, 3).map(Number);
        const scale = Math.max(...values) <= 1 ? 255 : 1;

        return values.map(value =>
            Math.max(0, Math.min(255, Math.round(value * scale)))
        );
    }

    function applyDicomColors() {
        if (!state.rtStruct || !state.rois.length) {
            return 0;
        }

        const dicomROIs = new Map(
            state.rtStruct.rois.map(roi => [
                normalizeName(roi.name),
                roi
            ])
        );

        let matched = 0;

        for (const referenceROI of state.rois) {
            const dicomROI = dicomROIs.get(
                normalizeName(referenceROI.name)
            );

            if (
                !dicomROI ||
                !dicomROI.color ||
                dicomROI.color.length < 3
            ) {
                continue;
            }

            referenceROI.color = normalizeColor(
                Array.from(dicomROI.color),
                referenceROI.color
            );

            matched++;
        }

        console.log(
            `matRad reference colours matched to DICOM: ${matched}/${state.rois.length}`
        );

        return matched;
    }
    function showLegend() {
        const legend = $("matRadReferenceLegend");
        if (!legend) return;

        legend.replaceChildren();

        for (const roi of state.rois) {
            const item = document.createElement("span");
            item.style.cssText = "display:inline-flex;align-items:center;gap:5px";

            const swatch = document.createElement("span");
            swatch.style.cssText = [
                "width:11px",
                "height:11px",
                "display:inline-block",
                "border-radius:2px",
                `background:rgb(${roi.color.join(",")})`
            ].join(";");

            const name = document.createElement("span");
            name.textContent = roi.name;

            item.append(swatch, name);
            legend.appendChild(item);
        }
    }

    function validateGeometry() {
        if (!state.reference || !state.ctVolume) return false;

        const ref = state.reference.ct;
        const ct = state.ctVolume;

        const dimensionsMatch =
            ref.dimensions.length === ct.dimensions.length &&
            ref.dimensions.every((value, i) =>
                Number(value) === Number(ct.dimensions[i])
            );

        const spacingMatch =
            ref.resolutionMm.every((value, i) =>
                Math.abs(Number(value) - Number(ct.spacing[i])) < 0.005
            );

        const originMatch =
            ref.originMm.every((value, i) =>
                Math.abs(Number(value) - Number(ct.origin[i])) < 0.1
            );

        const orientationMatch =
            ref.imageOrientationPatient.every((value, i) =>
                Math.abs(Number(value) - Number(ct.orientation[i])) < 0.0001
            );

        const checks = {
            dimensionsMatch,
            spacingMatch,
            originMatch,
            orientationMatch
        };

        state.geometryValid = Object.values(checks).every(Boolean);

        if (!state.geometryValid) {
            const failed = Object.entries(checks)
                .filter(([, passed]) => !passed)
                .map(([name]) => name);

            setStatus("CT geometry mismatch: " + failed.join(", "));
            console.error("matRad reference geometry mismatch", {
                checks,
                reference: ref,
                browser: ct
            });

            return false;
        }

        setStatus(
            "CT geometry matched · " +
            ref.dimensions.join(" × ") +
            " voxels · LPS coordinates"
        );

        return true;
    }

    function patientToVoxel(point, ct) {
        const origin = ct.origin;
        const orientation = ct.orientation;
        const normal = ct.sliceNormal;
        const [spacingX, spacingY, spacingZ] = ct.spacing;

        const delta = point.map((value, axis) =>
            value - origin[axis]
        );

        const dot = (a, b) =>
            a.reduce((sum, value, i) => sum + value * b[i], 0);

        return {
            col: dot(delta, orientation.slice(0, 3)) / spacingX,
            row: dot(delta, orientation.slice(3, 6)) / spacingY,
            z: dot(delta, normal) / spacingZ
        };
    }

    /*
     * Rasterize a CLOSED_PLANAR RTSTRUCT polygon onto the browser
     * voxel grid using pixel-centre scanline filling.
     */
    function rasterizeROI(rtRoi, ct, totalVoxels) {
        const [cols, rows, depth] = ct.dimensions;
        const planeSize = cols * rows;
        const mask = new Uint8Array(totalVoxels);

        let browserCount = 0;
        let acceptedContours = 0;
        let skippedContours = 0;

        for (const contour of (rtRoi.contours || [])) {
            const type = String(contour.geometricType || "").toUpperCase();

            if (
                type !== "CLOSED_PLANAR" &&
                type !== "CLOSEDPLANAR_XOR"
            ) {
                skippedContours++;
                continue;
            }

            if (!Array.isArray(contour.points) || contour.points.length < 3) {
                skippedContours++;
                continue;
            }

            const points = contour.points.map(point =>
                patientToVoxel(point, ct)
            );

            const zValues = points.map(point => point.z);
            const zMin = Math.min(...zValues);
            const zMax = Math.max(...zValues);
            const zMean = zValues.reduce((a, b) => a + b, 0) / zValues.length;
            const zIndex = Math.round(zMean);

            if (
                zMax - zMin > 0.1 ||
                Math.abs(zMean - zIndex) > 0.1 ||
                zIndex < 0 ||
                zIndex >= depth
            ) {
                skippedContours++;
                continue;
            }

            const minY = Math.max(
                0,
                Math.floor(Math.min(...points.map(point => point.row)))
            );

            const maxY = Math.min(
                rows - 1,
                Math.ceil(Math.max(...points.map(point => point.row)))
            );

            const useXor = type === "CLOSEDPLANAR_XOR";

            for (let y = minY; y <= maxY; y++) {
                const scanY = y + 0.5;
                const intersections = [];

                for (let i = 0; i < points.length; i++) {
                    const a = points[i];
                    const b = points[(i + 1) % points.length];

                    if (
                        (a.row <= scanY && b.row > scanY) ||
                        (b.row <= scanY && a.row > scanY)
                    ) {
                        const x = a.col +
                            (scanY - a.row) *
                            (b.col - a.col) /
                            (b.row - a.row);

                        intersections.push(x);
                    }
                }

                intersections.sort((a, b) => a - b);

                for (let p = 0; p + 1 < intersections.length; p += 2) {
                    const left = intersections[p];
                    const right = intersections[p + 1];

                    const startX = Math.max(0, Math.ceil(left - 0.5));
                    const endX = Math.min(
                        cols - 1,
                        Math.ceil(right - 0.5) - 1
                    );

                    for (let x = startX; x <= endX; x++) {
                        const index =
                            zIndex * planeSize +
                            y * cols +
                            x;

                        if (useXor) {
                            if (mask[index]) {
                                mask[index] = 0;
                                browserCount--;
                            } else {
                                mask[index] = 1;
                                browserCount++;
                            }
                        } else if (!mask[index]) {
                            mask[index] = 1;
                            browserCount++;
                        }
                    }
                }
            }

            acceptedContours++;
        }

        return {
            mask,
            browserCount,
            acceptedContours,
            skippedContours
        };
    }

    async function compareROIs() {
        if (
            state.comparing ||
            state.comparisonComplete ||
            !state.reference ||
            !state.rtStruct ||
            !state.geometryValid
        ) {
            return;
        }

        state.comparing = true;
        setStatus("Rasterizing browser RTSTRUCT contours and comparing masks...");

        // Allow the status message to paint before computation begins.
        await new Promise(resolve => setTimeout(resolve, 30));

        const rtByName = new Map(
            state.rtStruct.rois.map(roi => [
                normalizeName(roi.name),
                roi
            ])
        );

        const results = [];

        for (const refROI of state.rois) {
            const rtROI = rtByName.get(normalizeName(refROI.name));

            if (!rtROI) {
                results.push({
                    name: refROI.name,
                    nativeCount: refROI.voxelCount,
                    browserCount: 0,
                    dice: null,
                    iou: null,
                    note: "Matching RTSTRUCT ROI not found"
                });
                continue;
            }

            const raster = rasterizeROI(
                rtROI,
                state.ctVolume,
                state.reference.ct.totalVoxels
            );

            let truePositive = 0;

            for (let i = 0; i < refROI.indices.length; i++) {
                if (raster.mask[refROI.indices[i]]) {
                    truePositive++;
                }
            }

            const nativeCount = refROI.indices.length;
            const browserCount = raster.browserCount;
            const denominator = nativeCount + browserCount;

            const dice = denominator
                ? (2 * truePositive) / denominator
                : 1;

            const union = nativeCount + browserCount - truePositive;

            const iou = union
                ? truePositive / union
                : 1;

            results.push({
                name: refROI.name,
                nativeCount,
                browserCount,
                dice,
                iou,
                truePositive,
                acceptedContours: raster.acceptedContours,
                skippedContours: raster.skippedContours
            });

            // Release the large temporary mask before the next ROI.
            raster.mask.fill(0);

            await new Promise(resolve => setTimeout(resolve, 0));
        }

        state.comparing = false;
        state.comparisonComplete = true;

        renderResults(results);

        setStatus(
            "Comparison complete · " +
            results.filter(result => result.dice !== null).length +
            " of " + state.rois.length +
            " ROIs compared"
        );

        console.table(results);
    }

    function renderResults(results) {
        const body = $("matRadReferenceResults");
        if (!body) return;

        body.replaceChildren();

        for (const result of results) {
            const row = document.createElement("tr");

            const values = [
                result.name,
                result.nativeCount.toLocaleString(),
                result.browserCount.toLocaleString(),
                result.dice === null ? result.note :
                    (result.dice * 100).toFixed(2) + "%",
                result.iou === null ? "—" :
                    (result.iou * 100).toFixed(2) + "%"
            ];

            for (let i = 0; i < values.length; i++) {
                const cell = document.createElement(i === 0 ? "th" : "td");
                cell.textContent = values[i];
                cell.style.cssText = "padding:7px;border-top:1px solid rgba(127,127,127,.2)";
                row.appendChild(cell);
            }

            body.appendChild(row);
        }
    }

    function paintPixel(data, width, height, x, y, color) {
        if (
            x < 0 || x >= width ||
            y < 0 || y >= height
        ) {
            return;
        }

        const offset = (y * width + x) * 4;

        data[offset] = color[0];
        data[offset + 1] = color[1];
        data[offset + 2] = color[2];
        data[offset + 3] = 105;
    }

    function lowerBoundForROI(roi, value) {
        return lowerBound(roi.indices, value);
    }

    function drawPlaneOverlay(canvasId, plane, selectedIndex) {
        const canvas = $(canvasId);

        if (!canvas || !canvas.width || !canvas.height) return;

        const ct = state.ctVolume;
        const [cols, rows, depth] = ct.dimensions;
        const planeSize = cols * rows;

        const width = canvas.width;
        const height = canvas.height;

        const context = canvas.getContext("2d");
        const image = context.createImageData(width, height);
        const pixels = image.data;

        for (const roi of state.rois) {
            const indices = roi.indices;
            const color = roi.color;

            if (plane === "axial") {
                const z = Math.max(0, Math.min(depth - 1, selectedIndex));
                const base = z * planeSize;

                const start = lowerBoundForROI(roi, base);
                const end = lowerBoundForROI(roi, base + planeSize);

                for (let i = start; i < end; i++) {
                    const local = indices[i] - base;
                    const x = local % cols;
                    const y = Math.floor(local / cols);

                    paintPixel(pixels, width, height, x, y, color);
                }
            }

            if (plane === "coronal") {
                const row = Math.max(0, Math.min(rows - 1, selectedIndex));

                for (let z = 0; z < depth; z++) {
                    const base = z * planeSize + row * cols;

                    const start = lowerBoundForROI(roi, base);
                    const end = lowerBoundForROI(roi, base + cols);

                    const screenYStart = Math.ceil(
                        (depth - 1 - z) * height / depth
                    );

                    const screenYEnd = Math.ceil(
                        (depth - z) * height / depth
                    ) - 1;

                    for (let i = start; i < end; i++) {
                        const x = indices[i] - base;

                        for (let y = screenYStart; y <= screenYEnd; y++) {
                            paintPixel(pixels, width, height, x, y, color);
                        }
                    }
                }
            }

            if (plane === "sagittal") {
                const col = Math.max(0, Math.min(cols - 1, selectedIndex));

                for (let z = 0; z < depth; z++) {
                    const screenYStart = Math.ceil(
                        (depth - 1 - z) * height / depth
                    );

                    const screenYEnd = Math.ceil(
                        (depth - z) * height / depth
                    ) - 1;

                    for (let row = 0; row < rows; row++) {
                        const voxelIndex =
                            z * planeSize +
                            row * cols +
                            col;

                        if (!containsSorted(indices, voxelIndex)) {
                            continue;
                        }

                        for (let y = screenYStart; y <= screenYEnd; y++) {
                            paintPixel(pixels, width, height, row, y, color);
                        }
                    }
                }
            }
        }

        const overlay = document.createElement("canvas");
        overlay.width = width;
        overlay.height = height;

        const overlayContext = overlay.getContext("2d");
        overlayContext.putImageData(image, 0, 0);

        // Alpha-composite the reference mask over the existing CT and contours.
        context.drawImage(overlay, 0, 0);
    }

    function renderMPR(indices) {
        state.lastMPR = indices;

        if (!state.geometryValid) return;

        drawPlaneOverlay(
            "mprAxialCanvas",
            "axial",
            indices.axialIndex
        );

        drawPlaneOverlay(
            "mprCoronalCanvas",
            "coronal",
            indices.coronalIndex
        );

        drawPlaneOverlay(
            "mprSagittalCanvas",
            "sagittal",
            indices.sagittalIndex
        );
    }

    async function loadReference() {
        ensurePanel();
        setStatus("Loading native matRad reference JSON...");

        try {
            const response = await fetch(
                "data/lctsc_roi_reference.json",
                { cache: "no-store" }
            );

            if (!response.ok) {
                throw new Error("HTTP " + response.status);
            }

            const reference = await response.json();

            if (
                reference.schema !== "medical-math-roi-reference-v1" ||
                !reference.ct ||
                !Array.isArray(reference.rois)
            ) {
                throw new Error("Unrecognized reference JSON schema.");
            }

            const fallbackColors = [
                [255, 160, 40],
                [50, 190, 255],
                [255, 70, 180],
                [80, 230, 130],
                [230, 210, 70]
            ];

            state.reference = reference;

            state.rois = reference.rois.map((roi, i) => {
                if (!Array.isArray(roi.linearIndices0)) {
                    throw new Error("Missing voxel indices for " + roi.name);
                }

                const indices = Uint32Array.from(roi.linearIndices0);
                indices.sort();

                if (indices.length !== Number(roi.voxelCount)) {
                    throw new Error("Voxel count mismatch for " + roi.name);
                }

                const total = Number(reference.ct.totalVoxels);

                if (
                    indices.length &&
                    (indices[0] >= total || indices[indices.length - 1] >= total)
                ) {
                    throw new Error("Out-of-range indices in " + roi.name);
                }

                return {
                    name: roi.name,
                    voxelCount: indices.length,
                    indices,
                    color: normalizeColor(
                        roi.color,
                        fallbackColors[i % fallbackColors.length]
                    )
                };
            });

            if (state.rtStruct) {
                applyDicomColors();
            }

            showLegend();

            setStatus(
                "Reference loaded · " + state.rois.length +
                " ROIs · awaiting matching CT volume"
            );

            if (state.ctVolume) {
                validateGeometry();

                if (state.geometryValid && state.lastMPR) {
                    renderMPR(state.lastMPR);
                }

                compareROIs();
            }

        } catch (error) {
            console.error("matRad reference load failed:", error);
            setStatus("Reference load failed: " + error.message);
        }
    }

    function onCTVolumeLoaded(volume) {
        state.ctVolume = volume;

        if (!state.reference) return;

        validateGeometry();

        if (state.geometryValid && state.lastMPR) {
            renderMPR(state.lastMPR);
        }

        compareROIs();
    }

    function onRTStructLoaded(data) {
        state.rtStruct = data;

        const matched = applyDicomColors();

        showLegend();

        state.comparisonComplete = false;
        compareROIs();

        console.log(
            "Reference overlay colours now use original RTSTRUCT colours:",
            matched
        );
    }

    window.medicalMathReference = {
        onCTVolumeLoaded,
        onRTStructLoaded,
        renderMPR
    };

    ensurePanel();
    loadReference();
})();
