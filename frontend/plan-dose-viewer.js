(() => {
    "use strict";

    const $ = id => document.getElementById(id);
    const elements = {
        empty: $("planDoseEmpty"),
        views: $("planDoseViews"),
        legend: $("planDoseLegend"),
        scale: $("taPlanDoseScale"),
        previewSource: $("planDosePreviewSource"),
        axialCanvas: $("planDoseAxialCanvas"),
        coronalCanvas: $("planDoseCoronalCanvas"),
        sagittalCanvas: $("planDoseSagittalCanvas"),
        axialSlice: $("planDoseAxialSlice"),
        coronalSlice: $("planDoseCoronalSlice"),
        sagittalSlice: $("planDoseSagittalSlice"),
        axialPosition: $("planDoseAxialPosition"),
        coronalPosition: $("planDoseCoronalPosition"),
        sagittalPosition: $("planDoseSagittalPosition"),
        maximum: $("planDoseMaximumLabel"),
        gridInfo: $("planDoseGridInfo"),
        roleMetrics: $("taPlanRoleDoseMetricsBody"),
        normalizationEnabled: $("planDoseNormalizeEnabled"),
        normalizationTarget: $("planDoseNormalizeTarget"),
        normalizationReference: $("planDoseNormalizeReference"),
        normalizationStatus: $("planDoseNormalizeStatus")
    };

    let currentResults = null;
    let currentRoles = {};
    let currentPreview = null;
    let volume = null;
    let xCount = 0;
    let yCount = 0;
    let zCount = 0;
    let xIndex = 0;
    let yIndex = 0;
    let zIndex = 0;
    let maximumPerFraction = 0;
    let fractionCount = 1;

    function showEmpty(message) {
        if (elements.empty) {
            elements.empty.textContent = message;
            elements.empty.hidden = false;
        }
        if (elements.views) elements.views.hidden = true;
        if (elements.legend) elements.legend.hidden = true;
    }

    function clamp(value, minimum, maximum) {
        return Math.min(maximum, Math.max(minimum, value));
    }

    function formatNumber(value, digits = 1) {
        const number = Number(value);
        return Number.isFinite(number) ? number.toFixed(digits) : "—";
    }

    function normalizeRole(value) {
        const role = String(value || "").trim().toLowerCase();
        if (role === "target") return "Target";
        if (role === "oar") return "OAR";
        return "Unclassified";
    }

    function getReviewedRoles(results) {
        const roles = { ...currentRoles };
        const entries = results?.plan?.reviewedStructureRoles;

        if (Array.isArray(entries)) {
            entries.forEach(entry => {
                if (entry && entry.name) {
                    const role = normalizeRole(entry.role);
                    if (role !== "Unclassified") roles[entry.name] = role;
                }
            });
        } else if (entries && typeof entries === "object") {
            Object.entries(entries).forEach(([name, roleValue]) => {
                const role = normalizeRole(
                    typeof roleValue === "object" ? roleValue.role : roleValue
                );
                if (role !== "Unclassified") roles[name] = role;
            });
        }

        return roles;
    }

    function updateNormalizationTargets(results, roleAssignments) {
        const select = elements.normalizationTarget;
        if (!select) return;

        const previous = select.value;
        const targets = (results?.structures || [])
            .filter(structure =>
                normalizeRole(roleAssignments?.[structure.name]) === "Target"
            )
            .map(structure => structure.name);

        select.replaceChildren();
        const placeholder = document.createElement("option");
        placeholder.value = "";
        placeholder.textContent = targets.length
            ? "Select a Target structure"
            : "No Target structure available";
        select.appendChild(placeholder);

        targets.forEach(name => {
            const option = document.createElement("option");
            option.value = name;
            option.textContent = name;
            select.appendChild(option);
        });

        if (targets.includes(previous)) {
            select.value = previous;
        } else if (targets.length === 1) {
            select.value = targets[0];
        }

        select.disabled = targets.length === 0 || !elements.normalizationEnabled?.checked;
        if (elements.normalizationReference) {
            elements.normalizationReference.disabled =
                !elements.normalizationEnabled?.checked || targets.length === 0;
        }
        updateDoseNormalizationStatus();
    }

    function getDoseNormalization() {
        if (elements.previewSource?.value !== "physical") {
            return { valid: true, enabled: false, factor: 1 };
        }
        if (!elements.normalizationEnabled?.checked) {
            return { valid: true, enabled: false, factor: 1 };
        }

        const targetName = String(elements.normalizationTarget?.value || "");
        const referenceDose = Number(elements.normalizationReference?.value);
        if (!targetName) {
            return { valid: false, enabled: true, factor: 1, message: "Select a Target structure before applying display normalization." };
        }
        if (!Number.isFinite(referenceDose) || referenceDose <= 0) {
            return { valid: false, enabled: true, factor: 1, message: "Enter a positive reference D95 in total-course Gy." };
        }

        const target = (currentResults?.structures || []).find(
            structure => structure.name === targetName
        );
        const observedD95 = Number(target?.metricsTotalCourseGy?.D_95);
        if (!Number.isFinite(observedD95) || observedD95 <= 0) {
            return { valid: false, enabled: true, factor: 1, message: "The selected Target has no positive, finite exported total-course D95." };
        }

        const factor = referenceDose / observedD95;
        if (!Number.isFinite(factor) || factor <= 0) {
            return { valid: false, enabled: true, factor: 1, message: "The requested normalization factor is not finite and positive." };
        }
        return { valid: true, enabled: true, factor, targetName, observedD95, referenceDose };
    }

    function updateDoseNormalizationStatus() {
        const status = elements.normalizationStatus;
        if (!status) return;

        const normalization = getDoseNormalization();
        if (!normalization.enabled) {
            status.textContent =
                "Unscaled dose display. The original calculation and MAT/JSON exports are unchanged.";
            status.classList.remove("is-warning", "is-active");
            return;
        }

        if (!normalization.valid) {
            status.textContent = normalization.message +
                " The viewer remains on unscaled dose until the inputs are valid.";
            status.classList.add("is-warning");
            status.classList.remove("is-active");
            return;
        }

        status.textContent =
            "Display-only scaling: " + normalization.targetName +
            " D95 " + formatNumber(normalization.observedD95, 3) +
            " Gy → " + formatNumber(normalization.referenceDose, 3) +
            " Gy; factor " + formatNumber(normalization.factor, 5) +
            "×. Original dose data and optimization are unchanged.";
        status.classList.remove("is-warning");
        status.classList.add("is-active");
    }

    function renderRoleDoseAnalysis(results, roleAssignments) {
        const body = elements.roleMetrics;
        if (!body) return;
        body.replaceChildren();

        const scale = elements.scale?.value === "per_fraction"
            ? "metricsPerFractionGy"
            : "metricsTotalCourseGy";

        const normalization = getDoseNormalization();
        const normalizationFactor = normalization.valid ? normalization.factor : 1;
        const rows = (results?.structures || []).filter(structure =>
            ["Target", "OAR"].includes(normalizeRole(roleAssignments[structure.name]))
        );

        if (!rows.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");
            cell.colSpan = 9;
            cell.textContent =
                "No structures are assigned Target or OAR. Assign roles in Custom Dose–Volume Evaluation, then review this summary.";
            row.appendChild(cell);
            body.appendChild(row);
            return;
        }

        rows.forEach(structure => {
            const metrics = structure[scale] || structure.metrics || {};
            const row = document.createElement("tr");
            const values = [
                structure.name,
                normalizeRole(roleAssignments[structure.name]),
                metrics.mean,
                metrics.min,
                metrics.max,
                metrics.D_2,
                metrics.D_5,
                metrics.D_95,
                metrics.D_98
            ];

            values.forEach((value, index) => {
                const cell = document.createElement("td");
                const displayedValue = index < 2
                    ? value
                    : (Number.isFinite(Number(value))
                        ? Number(value) * normalizationFactor
                        : value);
                cell.textContent = index < 2
                    ? String(displayedValue ?? "—")
                    : formatNumber(displayedValue, 2);
                row.appendChild(cell);
            });

            body.appendChild(row);
        });
    }

    function doseValue(y, x, z) {
        const yPlane = volume?.[y];
        const xLine = Array.isArray(yPlane) ? yPlane[x] : null;
        const value = Array.isArray(xLine) ? Number(xLine[z]) : Number.NaN;
        return Number.isFinite(value) ? value : 0;
    }

    function colorForDose(value, maximum) {
        const t = maximum > 0 ? clamp(value / maximum, 0, 1) : 0;
        const channel = offset =>
            Math.round(255 * clamp(1.5 - Math.abs(4 * t - offset), 0, 1));
        return [channel(3), channel(2), channel(1)];
    }

    function axisValue(name, index) {
        const axis = currentPreview?.[name];
        const value = Array.isArray(axis) ? Number(axis[index]) : Number.NaN;
        return Number.isFinite(value) ? value : null;
    }

    function selectedDoseScale() {
        return elements.scale?.value === "per_fraction" ? 1 : fractionCount;
    }

    function renderDoseViews() {
        if (!currentPreview || !volume) return;
        const normalization = getDoseNormalization();
        const normalizationFactor = normalization.valid ? normalization.factor : 1;
        const doseQuantity = currentPreview.isDoseQuantity !== false;
        const multiplier = (doseQuantity ? selectedDoseScale() : 1) * normalizationFactor;
        const maximum = maximumPerFraction * multiplier;
        updateDoseNormalizationStatus();

        const unitSuffix = doseQuantity
            ? (elements.scale?.value === "per_fraction"
                ? currentPreview.unit + " / fraction"
                : currentPreview.unit + " total course")
            : currentPreview.unit;

        drawHeatmap(elements.axialCanvas, xCount, yCount,
            (x, y) => doseValue(y, x, zIndex) * multiplier, xIndex, yIndex, maximum);
        drawHeatmap(elements.coronalCanvas, xCount, zCount,
            (x, z) => doseValue(yIndex, x, z) * multiplier, xIndex, zIndex, maximum);
        drawHeatmap(elements.sagittalCanvas, yCount, zCount,
            (y, z) => doseValue(y, xIndex, z) * multiplier, yIndex, zIndex, maximum);

        elements.axialPosition.textContent = "Z " + formatNumber(axisValue("zMm", zIndex), 2) + " mm";
        elements.coronalPosition.textContent = "Y " + formatNumber(axisValue("yMm", yIndex), 2) + " mm";
        elements.sagittalPosition.textContent = "X " + formatNumber(axisValue("xMm", xIndex), 2) + " mm";
        elements.maximum.textContent = formatNumber(maximum, 3) + " " + unitSuffix;

        const selectedSource = elements.previewSource?.value || "physical";
        const sourceLabel = selectedSource === "four_d"
            ? " · synthetic 4D accumulated dose"
            : selectedSource.startsWith("biological:")
                ? " · matRad biological quantity: " + (currentPreview.label || selectedSource.split(":")[1])
                : " · optimized static physical dose";
        elements.gridInfo.textContent =
            "Grid " + (currentPreview.gridDimensionsXYZ || []).join(" × ") +
            " · preview " + xCount + " × " + yCount + " × " + zCount + sourceLabel;
    }

    function drawHeatmap(canvas, width, height, sample, crosshairX, crosshairY, maxDose) {
        if (!canvas || width < 1 || height < 1) return;

        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext("2d");
        if (!context) return;

        const image = context.createImageData(width, height);
        let offset = 0;

        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const value = sample(x, y);
                const [red, green, blue] = colorForDose(value, maxDose);
                image.data[offset++] = red;
                image.data[offset++] = green;
                image.data[offset++] = blue;
                image.data[offset++] = 255;
            }
        }

        context.putImageData(image, 0, 0);
        context.save();
        context.strokeStyle = "rgba(255,255,255,0.92)";
        context.lineWidth = Math.max(1, Math.min(width, height) / 220);
        context.setLineDash([4, 3]);
        context.beginPath();
        const cx = clamp(crosshairX, 0, width - 1) + 0.5;
        const cy = clamp(crosshairY, 0, height - 1) + 0.5;
        context.moveTo(cx, 0);
        context.lineTo(cx, height);
        context.moveTo(0, cy);
        context.lineTo(width, cy);
        context.stroke();
        context.restore();
    }

    function syncPreviewSource(results) {
        const select = elements.previewSource;
        if (!select) return;

        const fourDOption = Array.from(select.options).find(item => item.value === "four_d");
        const fourDAvailable = results?.dosePreviewFourD?.available === true;
        if (fourDOption) {
            fourDOption.disabled = !fourDAvailable;
            fourDOption.hidden = !fourDAvailable;
        }

        const previews = results?.dosePreviewBiological || {};
        Array.from(select.options).filter(item => item.value.startsWith("biological:")).forEach(option => {
            const key = option.value.slice("biological:".length);
            const available = previews[key]?.available === true;
            option.disabled = !available;
            option.hidden = !available;
        });

        const selected = Array.from(select.options).find(item => item.value === select.value);
        if (!selected || selected.disabled || selected.hidden) select.value = "physical";

        if (elements.normalizationEnabled) {
            elements.normalizationEnabled.disabled = select.value !== "physical";
            if (select.value !== "physical") elements.normalizationEnabled.checked = false;
        }
        if (elements.normalizationTarget) {
            elements.normalizationTarget.disabled = select.value !== "physical" ||
                !elements.normalizationEnabled?.checked;
        }
        if (elements.normalizationReference) {
            elements.normalizationReference.disabled = select.value !== "physical" ||
                !elements.normalizationEnabled?.checked;
        }

        const info = $("planDoseFourDInfo");
        if (!info) return;
        const metadata = results?.fourD || {};
        if (select.value.startsWith("biological:")) {
            const key = select.value.slice("biological:".length);
            const preview = previews[key];
            info.textContent = "Biological visualization: " +
                (preview?.label || key) + " · " + (preview?.unit || "model units") +
                ". Model: " + (results?.biologicalAnalysis?.model || "matRad") +
                ". Research output only; inspect model and base-data provenance.";
        } else if (select.value === "four_d" && metadata.completed === true) {
            const amplitude = Array.isArray(metadata.amplitudeMmXYZ)
                ? metadata.amplitudeMmXYZ.map(value => Number(value).toFixed(1)).join(", ")
                : "not recorded";
            info.textContent = "Synthetic 4D research result: " +
                Number(metadata.phaseCount || 0) + " phases · period " +
                Number(metadata.motionPeriodSeconds || 0).toFixed(2) +
                " s · amplitude X/Y/Z " + amplitude + " mm. " +
                (metadata.optimizationModel || "") + " " +
                (metadata.accumulationDomain || "") + " " + (metadata.note || "");
        } else {
            info.textContent = "Static calculated physical-dose preview.";
        }
    }

    function configurePreview(results) {
        const selectedSource = elements.previewSource?.value || "physical";
        let preview = results?.dosePreview;
        if (selectedSource === "four_d") {
            preview = results?.dosePreviewFourD;
        } else if (selectedSource.startsWith("biological:")) {
            const key = selectedSource.slice("biological:".length);
            preview = results?.dosePreviewBiological?.[key];
        }

        if (!preview || preview.available !== true ||
            !Array.isArray(preview.physicalDoseGyPerFraction) ||
            !Array.isArray(preview.sampledDimensionsXYZ) ||
            preview.sampledDimensionsXYZ.length !== 3) {
            showEmpty(preview?.reason ||
                "This result does not contain the selected volume preview. Run a new calculation with the updated exporter.");
            return false;
        }

        const dimensions = preview.sampledDimensionsXYZ.map(Number);
        const [nextX, nextY, nextZ] = dimensions;
        const candidateVolume = preview.physicalDoseGyPerFraction;
        if (!Number.isInteger(nextX) || !Number.isInteger(nextY) ||
            !Number.isInteger(nextZ) || nextX < 2 || nextY < 2 || nextZ < 2 ||
            candidateVolume.length !== nextY) {
            showEmpty("The exported volume preview has an unexpected shape and cannot be displayed.");
            return false;
        }

        for (let y = 0; y < nextY; y++) {
            if (!Array.isArray(candidateVolume[y]) || candidateVolume[y].length !== nextX) {
                showEmpty("The exported volume preview is incomplete.");
                return false;
            }
            for (let x = 0; x < nextX; x++) {
                if (!Array.isArray(candidateVolume[y][x]) || candidateVolume[y][x].length !== nextZ) {
                    showEmpty("The exported volume preview is incomplete.");
                    return false;
                }
            }
        }

        currentPreview = preview;
        volume = candidateVolume;
        xCount = nextX;
        yCount = nextY;
        zCount = nextZ;
        fractionCount = Math.max(1, Number(preview.fractionCount || results.plan?.numOfFractions || 1));
        if (preview.isDoseQuantity === false) fractionCount = 1;
        maximumPerFraction = Math.max(0, Number(preview.maxGyPerFraction ?? preview.maximum ?? 0));

        if (!maximumPerFraction) {
            let maximum = 0;
            for (let y = 0; y < yCount; y++) {
                for (let x = 0; x < xCount; x++) {
                    for (let z = 0; z < zCount; z++) {
                        maximum = Math.max(maximum, doseValue(y, x, z));
                    }
                }
            }
            maximumPerFraction = maximum;
        }

        if (elements.scale) {
            elements.scale.disabled = preview.isDoseQuantity === false;
            if (preview.isDoseQuantity === false) elements.scale.value = "per_fraction";
        }
        xIndex = Math.floor((xCount - 1) / 2);
        yIndex = Math.floor((yCount - 1) / 2);
        zIndex = Math.floor((zCount - 1) / 2);

        elements.axialSlice.max = String(zCount - 1);
        elements.coronalSlice.max = String(yCount - 1);
        elements.sagittalSlice.max = String(xCount - 1);
        elements.axialSlice.value = String(zIndex);
        elements.coronalSlice.value = String(yIndex);
        elements.sagittalSlice.value = String(xIndex);
        elements.axialSlice.disabled = false;
        elements.coronalSlice.disabled = false;
        elements.sagittalSlice.disabled = false;
        elements.empty.hidden = true;
        elements.views.hidden = false;
        elements.legend.hidden = false;
        renderDoseViews();
        return true;
    }

    function handleResults(event) {
        const detail = event?.detail || {};
        currentResults = detail.results || null;
        currentRoles = detail.structureRoles || {};
        if (!currentResults) return;

        const roleAssignments = getReviewedRoles(currentResults);
        updateNormalizationTargets(currentResults, roleAssignments);
        renderRoleDoseAnalysis(currentResults, roleAssignments);
        syncPreviewSource(currentResults);
        configurePreview(currentResults);
    }

    elements.axialSlice?.addEventListener("input", () => {
        zIndex = Number(elements.axialSlice.value);
        renderDoseViews();
    });

    elements.coronalSlice?.addEventListener("input", () => {
        yIndex = Number(elements.coronalSlice.value);
        renderDoseViews();
    });

    elements.sagittalSlice?.addEventListener("input", () => {
        xIndex = Number(elements.sagittalSlice.value);
        renderDoseViews();
    });

    elements.scale?.addEventListener("change", () => {
        renderDoseViews();
        if (currentResults) {
            renderRoleDoseAnalysis(currentResults, getReviewedRoles(currentResults));
        }
    });

    elements.previewSource?.addEventListener("change", () => {
        if (currentResults) configurePreview(currentResults);
    });

    elements.normalizationEnabled?.addEventListener("change", () => {
        const hasTargets = Boolean(elements.normalizationTarget?.options?.length > 1);
        if (elements.normalizationTarget) {
            elements.normalizationTarget.disabled = !elements.normalizationEnabled.checked || !hasTargets;
        }
        if (elements.normalizationReference) {
            elements.normalizationReference.disabled = !elements.normalizationEnabled.checked || !hasTargets;
        }
        updateDoseNormalizationStatus();
        renderDoseViews();
        if (currentResults) {
            renderRoleDoseAnalysis(currentResults, getReviewedRoles(currentResults));
        }
    });

    elements.normalizationTarget?.addEventListener("change", () => {
        updateDoseNormalizationStatus();
        renderDoseViews();
        if (currentResults) {
            renderRoleDoseAnalysis(currentResults, getReviewedRoles(currentResults));
        }
    });

    elements.normalizationReference?.addEventListener("input", () => {
        updateDoseNormalizationStatus();
        renderDoseViews();
        if (currentResults) {
            renderRoleDoseAnalysis(currentResults, getReviewedRoles(currentResults));
        }
    });

    window.addEventListener("medicalmath:results-loaded", handleResults);

    showEmpty("Run or load a matRad calculation to display its calculated physical-dose grid.");
})();
