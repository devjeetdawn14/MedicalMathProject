/*
 * Project: Medical Math
 * Author: Devjeet Kumar Dawn
 * Copyright (c) 2026 Devjeet Kumar Dawn
 * Project ID: MM-DEVJEET-2026
 *
 * Treatment Analysis interface.
 * Reads exported matRad results and renders cumulative DVHs.
 * Educational and research use only.
 */

(() => {
    "use strict";

    const API_BASE = "http://localhost:5000/api/matrad";

    const palette = [
        "#397d9b",
        "#b17a3f",
        "#4f8a6c",
        "#806ca1",
        "#b15f68",
        "#75838d",
        "#9a8a4e"
    ];

    const state = {
        results: null,
        selectedNames: new Set(),
        doseMode: "total_course",
        doseMetric: "physical",
busy: false,
        hasRunThisPage: false, 
        activeSessionId: " ".trim()
    };

    const $ = id => document.getElementById(id);

    const el = {
        dataStatus: $("taDataStatus"),
        status: $("taStatus"),
        planName: $("taPlanName"),
        planDataset: $("taPlanDataset"),
        fractionCount: $("taFractionCount"),
        radiationMode: $("taRadiationMode"),
        optimizer: $("taOptimizer"),
        structureCount: $("taStructureCount"),
        structureList: $("taStructureList"),
        chart: $("taDvhCanvas"),
        chartEmpty: $("taChartEmpty"),
        chartLegend: $("taChartLegend"),
        chartUnit: $("taChartUnit"),
        biologicalDoseMode: $("taBiologicalDoseMode"),
        biologicalDoseNote: $("taBiologicalDoseNote"),
        doseAxisLabel: $("taDvhDoseAxisLabel"),
        metricsBody: $("taMetricsBody"),
        provenance: $("taProvenance"),
        runButton: $("taRunButton"),
        refreshButton: $("taRefreshButton"),
        selectAll: $("taSelectAll"),
        clearAll: $("taClearAll")
    };

    function setChartLoading(visible, message = "", title = "") {
        const overlay = $("taChartLoading");
        if (!overlay) return;

        const heading = $("taChartLoadingTitle");
        const description = $("taChartLoadingText");

        if (heading && title) {
            heading.textContent = title;
        }

        if (description && message) {
            description.textContent = message;
        }

        overlay.hidden = !visible;
        overlay.setAttribute("aria-busy", String(visible));

        const canvas = $("taDvhCanvas");
        if (canvas) {
            canvas.setAttribute("aria-busy", String(visible));
        }
    }
    function setStatus(message, kind = "") {
        if (el.status) {
            el.status.textContent = message;
            el.status.className = "ta-status-line";
            if (kind) el.status.classList.add(`is-${kind}`);
        }

        if (el.dataStatus) {
            el.dataStatus.textContent =
                kind === "success" ? "Results available" :
                kind === "error" ? "Results unavailable" :
                kind === "loading" ? "Processing..." :
                "Checking results";

            el.dataStatus.classList.toggle("is-success", kind === "success");
            el.dataStatus.classList.toggle("is-error", kind === "error");
        }
    }

    async function requestJSON(url, options = {}) {
        const response = await fetch(url, options);
        let payload = {};

        try {
            payload = await response.json();
        } catch (_) {
            throw new Error(`The server returned an invalid response (HTTP ${response.status}).`);
        }

        if (!response.ok || payload.status === "error") {
            throw new Error(payload.message || `Request failed (HTTP ${response.status}).`);
        }

        return payload;
    }

    function optimizerSummary(results) {
        const optimization = results && results.optimization;
        const status = optimization
            ? (optimization.statusMessage || optimization.status || "status unavailable")
            : "";
        const iterations = optimization
            ? (optimization.iterations ?? optimization.iter ?? optimization.iter_count)
            : undefined;

        let summary = optimization
            ? " Optimizer: " + status +
                (Number.isFinite(Number(iterations))
                    ? " (" + Number(iterations) + " iterations)."
                    : ".")
            : "";

        const forward = results && results.forwardDoseVerification;
        if (forward && forward.requested) {
            if (forward.completed) {
                summary += " Forward-dose check RMS difference: " +
                    Number(forward.rootMeanSquareDifferenceGy || 0).toExponential(3) +
                    " Gy (" +
                    Number(forward.normalizedRmsDifferencePercent || 0).toFixed(4) +
                    "% of maximum dose).";
            } else {
                summary += " Forward-dose verification was requested but no completed comparison was exported.";
            }
        }

        return summary;
    }

    function structures() {
        return state.results && Array.isArray(state.results.structures)
            ? state.results.structures
            : [];
    }

    function getColor(index) {
        return palette[index % palette.length];
    }

    function getBiologicalQuantityKey(metric) {
        return metric === "bed" ? "BED" : metric;
    }

    function getDoseGrid(structure) {
        if (!structure || !structure.dvh) return [];

        const metric = state.doseMetric || "physical";
        const fractionCount = Number(state.results?.plan?.numOfFractions || 1);

        if (metric !== "physical" && metric !== "eqd2") {
            const key = getBiologicalQuantityKey(metric);
            const biological = structure.biologicalDvh?.[key];
            if (biological && Array.isArray(biological.doseGrid)) {
                const values = biological.doseGrid.map(Number);
                if (state.doseMode === "total_course" && biological.isDoseQuantity === true) {
                    return values.map(value => value * fractionCount);
                }
                return values;
            }
        }

        const isPhotonPlan = String(state.results?.plan?.radiationMode || "").toLowerCase() === "photons";
        const perFraction = structure.dvh.doseGridPerFractionGy ||
            structure.dvh.doseGrid || [];

        if (metric === "bed" || metric === "eqd2") {
            if (!isPhotonPlan) return [];
            const ratio = Number(structure.biologicalParameters?.alphaBetaRatioGy);
            if (!structure.biologicalParameters?.available ||
                !Number.isFinite(ratio) || ratio <= 0 ||
                !window.medicalMathBiologicalDose) {
                return [];
            }
            return window.medicalMathBiologicalDose.transformCurve(
                perFraction,
                fractionCount,
                ratio,
                metric
            );
        }

        if (state.doseMode === "total_course") {
            if (Array.isArray(structure.dvh.doseGridTotalCourseGy)) {
                return structure.dvh.doseGridTotalCourseGy;
            }
            return perFraction.map(value => Number(value) * fractionCount);
        }
        return perFraction;
    }

    function getVolumeGrid(structure) {
        const metric = state.doseMetric || "physical";
        if (metric !== "physical" && metric !== "eqd2") {
            const biological = structure?.biologicalDvh?.[getBiologicalQuantityKey(metric)];
            if (Array.isArray(biological?.volumePoints)) return biological.volumePoints;
        }
        return structure?.dvh?.volumePoints || [];
    }

    function getMetrics(structure) {
        const metric = state.doseMetric || "physical";
        const fractionCount = Number(state.results?.plan?.numOfFractions || 1);

        if (metric !== "physical" && metric !== "eqd2") {
            const key = getBiologicalQuantityKey(metric);
            const biological = structure.biologicalMetrics?.[key];
            if (biological) {
                const display = { ...biological };
                const isDoseQuantity = structure.biologicalDvh?.[key]?.isDoseQuantity === true;
                if (state.doseMode === "total_course" && isDoseQuantity) {
                    ["mean", "min", "max", "D_2", "D_5", "D_95", "D_98"].forEach(field => {
                        if (Number.isFinite(Number(display[field]))) {
                            display[field] = Number(display[field]) * fractionCount;
                        }
                    });
                }
                return display;
            }
        }

        if (metric === "bed" || metric === "eqd2") {
            const isPhotonPlan = String(state.results?.plan?.radiationMode || "").toLowerCase() === "photons";
            if (!isPhotonPlan) return {};
            const source = structure.metricsPerFractionGy || {};
            const ratio = Number(structure.biologicalParameters?.alphaBetaRatioGy);
            if (!structure.biologicalParameters?.available ||
                !Number.isFinite(ratio) || ratio <= 0 ||
                !window.medicalMathBiologicalDose) {
                return {};
            }

            const transformed = {};
            ["mean", "min", "max", "D_2", "D_5", "D_95", "D_98"].forEach(field => {
                if (field === "mean") {
                    transformed[field] = window.medicalMathBiologicalDose.transformMeanDose(
                        structure.dvh.doseGridPerFractionGy || structure.dvh.doseGrid || [],
                        structure.dvh.volumePoints || [],
                        fractionCount,
                        ratio,
                        metric
                    );
                } else if (Number.isFinite(Number(source[field]))) {
                    transformed[field] = window.medicalMathBiologicalDose.transformDose(
                        Number(source[field]), fractionCount, ratio, metric
                    );
                }
            });
            return transformed;
        }

        if (state.doseMode === "total_course") {
            return structure.metricsTotalCourseGy || structure.metrics || {};
        }
        return structure.metricsPerFractionGy || structure.metrics || {};
    }

    function updateBiologicalDoseNote() {
        const mode = state.doseMetric || "physical";
        const isPhotonPlan = String(state.results?.plan?.radiationMode || "").toLowerCase() === "photons";
        const model = String(state.results?.biologicalAnalysis?.model || "none");
        const exported = new Set(state.results?.biologicalAnalysis?.quantities || []);
        const photonLqAvailable = isPhotonPlan && structures().some(item =>
            item.biologicalParameters?.available === true &&
            Number(item.biologicalParameters.alphaBetaRatioGy) > 0
        );

        if (el.biologicalDoseMode) {
            Array.from(el.biologicalDoseMode.options).forEach(option => {
                if (option.value === "physical") option.disabled = false;
                else if (option.value === "bed") option.disabled = !(exported.has("BED") || photonLqAvailable);
                else if (option.value === "eqd2") option.disabled = !photonLqAvailable;
                else option.disabled = !exported.has(option.value);
            });
            const selected = el.biologicalDoseMode.selectedOptions?.[0];
            if (selected?.disabled) {
                state.doseMetric = "physical";
                el.biologicalDoseMode.value = "physical";
            }
        }

        if (!el.biologicalDoseNote) return;
        if (mode === "physical") {
            const summary = state.results?.biologicalAnalysis?.available
                ? " Native matRad biological outputs are available from model " + model + "."
                : "";
            el.biologicalDoseNote.textContent =
                "Physical dose is the matRad calculation output. Other dose quantities are enabled only when they were generated by a compatible biological model." +
                summary;
            return;
        }

        if (mode === "bed" || mode === "eqd2") {
            if (exported.has("BED") && mode === "bed") {
                el.biologicalDoseNote.textContent =
                    "BED is exported from the selected matRad biological model and is shown separately from physical dose. Values depend on the selected model and tissue parameters.";
            } else {
                el.biologicalDoseNote.textContent =
                    "Photon LQ-derived " + (mode === "bed" ? "BED" : "EQD2") +
                    " uses the reviewed per-structure AlphaX/BetaX values. Research post-processing only.";
            }
            return;
        }

        const units = {
            effect: "LQ effect (model units)",
            RBExDose: "Gy(RBE)",
            RBE: "dimensionless",
            alpha: "Gy^-1",
            beta: "Gy^-2"
        };
        el.biologicalDoseNote.textContent =
            "Showing native matRad " + mode + " output (" + (units[mode] || "model units") +
            ") from biological model " + model +
            ". Confirm the installed machine/model compatibility and parameter provenance; research use only.";
    }

    function formatNumber(value) {
        const number = Number(value);
        return Number.isFinite(number) ? number.toFixed(2) : "â€”";
    }

    function updatePlanSummary() {
        const plan = state.results?.plan || {};
        const provenance = state.results?.provenance || {};

        el.planName.textContent = plan.name || state.results?.project || "matRad plan";
        el.planDataset.textContent = `Dataset: ${plan.dataset || provenance.dataset || "Not specified"}`;
        el.fractionCount.textContent = plan.numOfFractions ?? "â€”";
        el.radiationMode.textContent = plan.radiationMode || "â€”";
        el.optimizer.textContent = plan.optimizer || "â€”";

        const machine = $("taMachine");
        const doseEngine = $("taDoseEngine");
        const spotSpacing = $("taSpotSpacing");
        if (machine) machine.textContent = plan.machine || "—";
        if (doseEngine) doseEngine.textContent = plan.doseEngine || "—";
        if (spotSpacing) {
            const lateralLabel = String(plan.radiationMode || "").toLowerCase() === "photons"
                ? "Beamlet"
                : "Lateral spot";
            const lateral = Number(plan.lateralSpotOrBeamletSpacingMm);
            const longitudinal = Number(plan.longitudinalSpotSpacingMm);
            const spacingParts = [];
            if (Number.isFinite(lateral) && lateral > 0) {
                spacingParts.push(lateralLabel + " " + lateral.toFixed(1) + " mm");
            }
            if (Number.isFinite(longitudinal) && longitudinal > 0) {
                spacingParts.push("Longitudinal " + longitudinal.toFixed(1) + " mm");
            }
            spotSpacing.textContent = spacingParts.join(" / ") || "—";
        }

        if (provenance.patientSpecific === false) {
            el.provenance.textContent =
                "These results were generated using the TG-119 demonstration dataset in matRad. " +
                "They are separate from the CT/RTSTRUCT dataset loaded in the browser and are not patient-specific results.";
        } else {
            el.provenance.textContent =
                provenance.disclaimer ||
                "Results are from the latest exported matRad computation. Verify dataset and plan provenance before interpretation.";
        }
    }

    function renderStructureList() {
        const list = structures();
        el.structureList.replaceChildren();

        el.structureCount.textContent =
            `${list.length} structure${list.length === 1 ? "" : "s"}`;

        if (!list.length) {
            const message = document.createElement("p");
            message.className = "ta-muted-text";
            message.textContent = "No structures are available.";
            el.structureList.appendChild(message);
            return;
        }

        list.forEach((structure, index) => {
            const label = document.createElement("label");
            label.className = "ta-structure-option";

            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.checked = state.selectedNames.has(structure.name);
            checkbox.setAttribute("aria-label", `Display ${structure.name} DVH`);

            const swatch = document.createElement("span");
            swatch.className = "ta-structure-swatch";
            swatch.style.backgroundColor = getColor(index);

            const name = document.createElement("span");
            name.textContent = structure.name;

            checkbox.addEventListener("change", () => {
                if (checkbox.checked) {
                    state.selectedNames.add(structure.name);
                } else {
                    state.selectedNames.delete(structure.name);
                }
                renderAnalysis();
            });

            label.append(checkbox, swatch, name);
            el.structureList.appendChild(label);
        });
    }

    function selectedStructures() {
        return structures().filter(item =>
            state.selectedNames.has(item.name)
        );
    }

    function renderLegend() {
        el.chartLegend.replaceChildren();

        structures().forEach((structure, index) => {
            if (!state.selectedNames.has(structure.name)) return;

            const item = document.createElement("span");
            item.className = "ta-legend-item";

            const line = document.createElement("span");
            line.className = "ta-legend-line";
            line.style.backgroundColor = getColor(index);

            const label = document.createElement("span");
            label.textContent = structure.name;

            item.append(line, label);
            el.chartLegend.appendChild(item);
        });
    }

    function niceMaximum(value) {
        if (!Number.isFinite(value) || value <= 0) return 1;

        const scaled = value * 1.04;
        const step = scaled <= 2.5 ? 0.25 :
            scaled <= 10 ? 1 :
            scaled <= 25 ? 2 :
            scaled <= 80 ? 5 : 10;

        return Math.ceil(scaled / step) * step;
    }

    function renderChart() {
        const canvas = el.chart;
        const context = canvas.getContext("2d");
        const rect = canvas.getBoundingClientRect();

        if (!context || rect.width < 100) return;

        const width = rect.width;
        const height = Math.max(290, Math.min(410, width * 0.43));
        const ratio = Math.min(window.devicePixelRatio || 1, 2);

        canvas.style.height = `${height}px`;
        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);

        context.setTransform(ratio, 0, 0, ratio, 0, 0);
        context.clearRect(0, 0, width, height);

        const chosen = selectedStructures();
        const series = chosen.map(structure => ({
            structure,
            dose: getDoseGrid(structure).map(Number),
            volume: getVolumeGrid(structure).map(Number),
            index: structures().indexOf(structure)
        })).filter(item =>
            item.dose.length > 1 &&
            item.dose.length === item.volume.length
        );

        if (!series.length) {
            el.chartEmpty.hidden = false;
            return;
        }

        el.chartEmpty.hidden = true;

        const maximumDose = Math.max(
            ...series.map(item => Math.max(...item.dose.filter(Number.isFinite)))
        );

        const xMax = niceMaximum(maximumDose);
        const margin = { top: 22, right: 18, bottom: 48, left: 57 };
        const plotWidth = width - margin.left - margin.right;
        const plotHeight = height - margin.top - margin.bottom;
        const x = dose => margin.left + (dose / xMax) * plotWidth;
        const y = volume => margin.top + (1 - volume / 100) * plotHeight;

        context.fillStyle = "#ffffff";
        context.fillRect(0, 0, width, height);

        context.font = "10px Segoe UI, Arial, sans-serif";
        context.textBaseline = "middle";
        context.lineWidth = 1;

        // Horizontal percentage grid.
        for (let value = 0; value <= 100; value += 20) {
            const py = y(value);
            context.strokeStyle = "#e8edf0";
            context.beginPath();
            context.moveTo(margin.left, py);
            context.lineTo(width - margin.right, py);
            context.stroke();

            context.fillStyle = "#78858e";
            context.textAlign = "right";
            context.fillText(String(value), margin.left - 10, py);
        }

        // Dose grid and tick labels.
        const tickCount = 5;
        for (let i = 0; i <= tickCount; i++) {
            const value = xMax * i / tickCount;
            const px = x(value);

            context.strokeStyle = "#eef1f3";
            context.beginPath();
            context.moveTo(px, margin.top);
            context.lineTo(px, margin.top + plotHeight);
            context.stroke();

            context.fillStyle = "#78858e";
            context.textAlign = "center";
            context.fillText(
                Number(value.toFixed(2)).toString(),
                px,
                height - margin.bottom + 17
            );
        }

        // Plot axes.
        context.strokeStyle = "#89959d";
        context.lineWidth = 1.1;
        context.beginPath();
        context.moveTo(margin.left, margin.top);
        context.lineTo(margin.left, margin.top + plotHeight);
        context.lineTo(width - margin.right, margin.top + plotHeight);
        context.stroke();

        // Axis titles.
        context.fillStyle = "#66747e";
        context.font = "11px Segoe UI, Arial, sans-serif";
        context.textAlign = "center";
        const doseAxisLabel = state.doseMetric === "bed"
            ? "BED (Gy)"
            : state.doseMetric === "eqd2"
                ? "EQD2 (Gy)"
                : state.doseMode === "total_course"
                    ? "Total-course dose (Gy)"
                    : "Per-fraction dose (Gy)";
        context.fillText(
            doseAxisLabel,
            margin.left + plotWidth / 2,
            height - 8
        );

        context.save();
        context.translate(14, margin.top + plotHeight / 2);
        context.rotate(-Math.PI / 2);
        context.fillText("Structure volume (%)", 0, 0);
        context.restore();

        // Draw one cumulative DVH curve per selected structure.
        series.forEach(item => {
            context.beginPath();
            context.strokeStyle = getColor(item.index);
            context.lineWidth = 2.25;
            context.lineJoin = "round";
            context.lineCap = "round";

            let started = false;

            item.dose.forEach((dose, index) => {
                const volume = item.volume[index];

                if (!Number.isFinite(dose) || !Number.isFinite(volume)) {
                    return;
                }

                const px = x(Math.min(Math.max(dose, 0), xMax));
                const py = y(Math.min(Math.max(volume, 0), 100));

                if (!started) {
                    context.moveTo(px, py);
                    started = true;
                } else {
                    context.lineTo(px, py);
                }
            });

            context.stroke();
        });
    }

    function renderMetrics() {
        el.metricsBody.replaceChildren();

        const chosen = selectedStructures();

        if (!chosen.length) {
            const row = document.createElement("tr");
            const cell = document.createElement("td");
            cell.colSpan = 8;
            cell.textContent = "Select at least one structure to view dose statistics.";
            row.appendChild(cell);
            el.metricsBody.appendChild(row);
            return;
        }

        const metricFields = [
            ["mean", "mean"],
            ["min", "min"],
            ["max", "max"],
            ["D_2", "D_2"],
            ["D_5", "D_5"],
            ["D_95", "D_95"],
            ["D_98", "D_98"]
        ];

        chosen.forEach(structure => {
            const row = document.createElement("tr");
            const name = document.createElement("td");
            name.textContent = structure.name;
            row.appendChild(name);

            const metrics = getMetrics(structure);

            metricFields.forEach(([field]) => {
                const cell = document.createElement("td");
                cell.textContent = formatNumber(metrics[field]);
                row.appendChild(cell);
            });

            el.metricsBody.appendChild(row);
        });
    }


    // --------------------------------------------------------
    // Custom DVH evaluation
    // --------------------------------------------------------

    const STRUCTURE_ROLE_STORAGE = "medicalMath.structureRoles.v1";
    let structureRoles = {};

    let lastCustomEvaluationRows = [];
    let lastCustomDPercent = 95;
    let lastCustomVDose = 50;

    function loadStructureRoles() {
        try {
            const saved = window.localStorage.getItem(STRUCTURE_ROLE_STORAGE);
            structureRoles = saved ? JSON.parse(saved) : {};

            if (!structureRoles || typeof structureRoles !== "object" ||
                Array.isArray(structureRoles)) {
                structureRoles = {};
            }
        } catch (_) {
            structureRoles = {};
        }
    }

    function saveStructureRoles() {
        try {
            window.localStorage.setItem(
                STRUCTURE_ROLE_STORAGE,
                JSON.stringify(structureRoles)
            );
        } catch (error) {
            setStatus(
                "Structure roles could not be saved in this browser.",
                "error"
            );
        }
    }

    function getStructureRoleKey(name) {
        const dataset = state.results &&
            state.results.plan &&
            state.results.plan.dataset
            ? state.results.plan.dataset
            : "default";

        return `${dataset}::${String(name).toLowerCase()}`;
    }

    function getStructureRole(name) {
        return structureRoles[getStructureRoleKey(name)] || "Unclassified";
    }

    function renderStructureRoleControls() {
        const container = $("taStructureRoles");
        if (!container) return;

        container.replaceChildren();

        const available = structures();

        if (!available.length) {
            const empty = document.createElement("p");
            empty.className = "ta-custom-empty";
            empty.textContent =
                "Load a saved calculation or run matRad to list structures.";
            container.appendChild(empty);
            $("taCalculateCustomButton").disabled = true;
            return;
        }

        const table = document.createElement("table");
        table.className = "ta-comparison-table";

        const thead = document.createElement("thead");
        const header = document.createElement("tr");

        ["Structure", "Assigned role"].forEach(label => {
            const th = document.createElement("th");
            th.textContent = label;
            header.appendChild(th);
        });

        thead.appendChild(header);
        table.appendChild(thead);

        const tbody = document.createElement("tbody");

        available.forEach(structure => {
            const row = document.createElement("tr");

            const nameCell = document.createElement("td");
            nameCell.textContent = structure.name;

            const roleCell = document.createElement("td");
            const select = document.createElement("select");
            select.className = "ta-role-select";
            select.setAttribute(
                "aria-label",
                `Role for ${structure.name}`
            );

            [
                "Unclassified",
                "Target",
                "OAR",
                "Other"
            ].forEach(role => {
                const option = document.createElement("option");
                option.value = role;
                option.textContent = role;
                select.appendChild(option);
            });

            select.value = getStructureRole(structure.name);

            select.addEventListener("change", () => {
                structureRoles[getStructureRoleKey(structure.name)] =
                    select.value;

                saveStructureRoles();
                publishDoseViewerData();

                if (lastCustomEvaluationRows.length) {
                    calculateCustomMetrics();
                }
            });

            roleCell.appendChild(select);
            row.append(nameCell, roleCell);
            tbody.appendChild(row);
        });

        table.appendChild(tbody);
        container.appendChild(table);

        $("taCalculateCustomButton").disabled = false;
    }

    function getCustomDvhPairs(structure) {
        const dose = getDoseGrid(structure).map(Number);
        const rawVolume = getVolumeGrid(structure).map(Number);

        if (dose.length < 2 || dose.length !== rawVolume.length) {
            return [];
        }

        const volumeMaximum = rawVolume.reduce(
            (maximum, value) =>
                Number.isFinite(value) ? Math.max(maximum, value) : maximum,
            0
        );

        // Exported volumePoints may be percentages (0–100)
        // or normalized fractions (0–1).
        const volumeMultiplier = volumeMaximum <= 1.000001 ? 100 : 1;

        return dose.map((doseValue, index) => ({
            dose: doseValue,
            volume: rawVolume[index] * volumeMultiplier
        }))
        .filter(point =>
            Number.isFinite(point.dose) &&
            Number.isFinite(point.volume)
        )
        .sort((a, b) => a.dose - b.dose);
    }

    function interpolateDoseAtVolume(pairs, requestedVolume) {
        if (!pairs || pairs.length < 2) return null;

        if (requestedVolume >= pairs[0].volume) {
            return pairs[0].dose;
        }

        const last = pairs[pairs.length - 1];

        if (requestedVolume <= last.volume) {
            return last.dose;
        }

        for (let index = 1; index < pairs.length; index++) {
            const previous = pairs[index - 1];
            const current = pairs[index];

            if (previous.volume >= requestedVolume &&
                current.volume <= requestedVolume) {

                const difference = previous.volume - current.volume;

                if (Math.abs(difference) < 1e-12) {
                    return previous.dose;
                }

                const fraction =
                    (previous.volume - requestedVolume) / difference;

                return previous.dose +
                    fraction * (current.dose - previous.dose);
            }
        }

        return null;
    }

    function interpolateVolumeAtDose(pairs, requestedDose) {
        if (!pairs || pairs.length < 2) return null;

        if (requestedDose <= pairs[0].dose) {
            return pairs[0].volume;
        }

        const last = pairs[pairs.length - 1];

        if (requestedDose >= last.dose) {
            return last.volume;
        }

        for (let index = 1; index < pairs.length; index++) {
            const previous = pairs[index - 1];
            const current = pairs[index];

            if (previous.dose <= requestedDose &&
                current.dose >= requestedDose) {

                const difference = current.dose - previous.dose;

                if (Math.abs(difference) < 1e-12) {
                    return previous.volume;
                }

                const fraction =
                    (requestedDose - previous.dose) / difference;

                return previous.volume +
                    fraction * (current.volume - previous.volume);
            }
        }

        return null;
    }

    function renderCustomMetricTable(rows, dPercent, vDose) {
        const container = $("taCustomMetricsResults");
        container.replaceChildren();

        if (!rows.length) {
            const empty = document.createElement("p");
            empty.className = "ta-custom-empty";
            empty.textContent = "No structure metrics could be calculated.";
            container.appendChild(empty);
            return;
        }

        const unit = state.doseMode === "total_course"
            ? "Gy"
            : "Gy/fraction";

        const heading = document.createElement("h4");
        heading.textContent =
            `Custom results: D${dPercent} and V${numericText(vDose)} ${unit}`;
        container.appendChild(heading);

        const tableRows = rows.map(row => [
            row.name,
            row.role,
            row.dx == null ? "—" : numericText(row.dx),
            row.vx == null ? "—" : `${numericText(row.vx)}%`
        ]);

        container.appendChild(makeComparisonTable(
            [
                "Structure",
                "Role",
                `D${dPercent} (${unit})`,
                `V${numericText(vDose)} ${unit} (%)`
            ],
            tableRows
        ));
    }

    function calculateCustomMetrics() {
        if (!state.results || !structures().length) {
            setStatus(
                "Load a saved DVH result or run matRad before calculating custom metrics.",
                "error"
            );
            return;
        }

        const dPercent = Number($("taCustomDPercent").value);
        const vDose = Number($("taCustomVDose").value);

        if (!Number.isFinite(dPercent) || dPercent < 0 || dPercent > 100) {
            setStatus("Dₓ volume percentage must be between 0 and 100.", "error");
            return;
        }

        if (!Number.isFinite(vDose) || vDose < 0) {
            setStatus("Vₓ dose threshold must be zero or greater.", "error");
            return;
        }

        lastCustomDPercent = dPercent;
        lastCustomVDose = vDose;

        const rows = structures().map(structure => {
            const pairs = getCustomDvhPairs(structure);

            return {
                name: structure.name,
                role: getStructureRole(structure.name),
                dx: interpolateDoseAtVolume(pairs, dPercent),
                vx: interpolateVolumeAtDose(pairs, vDose)
            };
        });

        lastCustomEvaluationRows = rows;

        renderCustomMetricTable(rows, dPercent, vDose);
        $("taExportCustomCSVButton").disabled = rows.length === 0;

        setStatus(
            `Custom DVH metrics calculated for ${rows.length} structures.`,
            "success"
        );
    }

    function csvEscape(value) {
        const text = value == null ? "" : String(value);
        return `"${text.replace(/"/g, '""')}"`;
    }

    function exportDvhCurvesCSV() {
        const currentResults = state.results;
        const sourceStructures = Array.isArray(currentResults?.structures)
            ? currentResults.structures
            : [];

        if (!sourceStructures.length) {
            setStatus("Load a completed matRad result before exporting DVH curves.", "error");
            return;
        }

        const fractions = Number(currentResults.plan?.numOfFractions || 1);
        const rows = [
            ["Medical Math - Cumulative DVH Curve Data"],
            ["Dataset", currentResults.plan?.dataset || currentResults.provenance?.dataset || "Not specified"],
            ["Plan", currentResults.plan?.name || "Not specified"],
            ["Fractions", fractions],
            ["Dose columns", "Physical dose per fraction and total-course dose are included"],
            ["Display metric", state.doseMetric === "bed" ? "BED selected; CSV retains physical dose" :
                state.doseMetric === "eqd2" ? "EQD2 selected; CSV retains physical dose" : "Physical dose"],
            [],
            [
                "Structure",
                "Curve point",
                "Dose per fraction (Gy)",
                "Total course dose (Gy)",
                "Volume remaining (%)"
            ]
        ];

        let exportedPoints = 0;
        sourceStructures.forEach(structure => {
            const dvh = structure?.dvh || {};
            const perFraction = dvh.doseGridPerFractionGy || dvh.doseGrid || [];
            const totalCourse = dvh.doseGridTotalCourseGy ||
                perFraction.map(value => Number(value) * fractions);
            const volume = dvh.volumePoints || [];

            if (!Array.isArray(perFraction) || !Array.isArray(totalCourse) ||
                !Array.isArray(volume) || perFraction.length < 2 ||
                perFraction.length !== totalCourse.length ||
                perFraction.length !== volume.length) {
                return;
            }

            for (let index = 0; index < perFraction.length; index += 1) {
                rows.push([
                    structure.name || "Unnamed structure",
                    index + 1,
                    perFraction[index],
                    totalCourse[index],
                    volume[index]
                ]);
                exportedPoints += 1;
            }
        });

        if (!exportedPoints) {
            setStatus("The loaded result does not contain exportable DVH curve arrays.", "error");
            return;
        }

        rows.push([]);
        rows.push([
            "Note",
            "Cumulative dose-volume data for descriptive educational/research analysis only. Not for clinical decision-making."
        ]);

        const csv = "\uFEFF" + rows
            .map(row => row.map(csvEscape).join(","))
            .join("\r\n");
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        const date = new Date().toISOString().slice(0, 10);

        link.href = url;
        link.download = "MedicalMath_DVH_Curves_" + date + ".csv";
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);

        setStatus(
            "Exported " + exportedPoints + " DVH points across the available structures.",
            "success"
        );
    }

    function exportCustomMetricsCSV() {
        if (!lastCustomEvaluationRows.length) {
            setStatus("Calculate custom metrics before exporting CSV.", "error");
            return;
        }

        const unit = state.doseMode === "total_course"
            ? "Gy"
            : "Gy_per_fraction";

        const rows = [
            ["Medical Math - Custom DVH Evaluation"],
            ["Dataset", state.results.plan?.dataset || "Not specified"],
            ["Plan", state.results.plan?.name || "Not specified"],
            ["Dose scale", unit],
            ["Fractions", state.results.plan?.numOfFractions || ""],
            ["D_x volume percentage", lastCustomDPercent],
            ["V_x dose threshold", lastCustomVDose],
            ["V_x dose unit", unit],
            [],
            [
                "Structure",
                "Role",
                `D${lastCustomDPercent}_${unit}`,
                `V${lastCustomVDose}_${unit}_percent`
            ]
        ];

        lastCustomEvaluationRows.forEach(item => {
            rows.push([
                item.name,
                item.role,
                item.dx,
                item.vx
            ]);
        });

        rows.push([]);
        rows.push([
            "Note",
            "Descriptive DVH measurements only. Not for clinical decision-making."
        ]);

        const csv = "\uFEFF" + rows
            .map(row => row.map(csvEscape).join(","))
            .join("\r\n");

        const blob = new Blob([csv], {
            type: "text/csv;charset=utf-8;"
        });

        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        const date = new Date().toISOString().slice(0, 10);

        link.href = url;
        link.download = `MedicalMath_Custom_DVH_${date}.csv`;

        document.body.appendChild(link);
        link.click();
        link.remove();

        URL.revokeObjectURL(url);

        setStatus("Custom DVH CSV export initiated.", "success");
    }

    function updateCustomDoseUnit() {
        const label = $("taCustomDoseUnit");
        if (!label) return;

        if (state.doseMetric === "bed") {
            label.textContent = "Dose threshold in Gy BED (total course).";
        } else if (state.doseMetric === "eqd2") {
            label.textContent = "Dose threshold in Gy EQD2 (total course).";
        } else {
            label.textContent = state.doseMode === "total_course"
                ? "Dose threshold in Gy (total course)."
                : "Dose threshold in Gy per fraction.";
        }
    }
    function renderAnalysis() {
        if (el.biologicalDoseMode && el.biologicalDoseMode.value !== state.doseMetric) {
            el.biologicalDoseMode.value = state.doseMetric;
        }
        updateBiologicalDoseNote();

        const metricLabels = {
            physical: { label: "Physical dose", unit: "Gy" },
            bed: { label: "BED", unit: "Gy BED" },
            eqd2: { label: "EQD2", unit: "Gy EQD2" },
            effect: { label: "Biological effect", unit: "LQ model units" },
            RBExDose: { label: "RBE-weighted dose", unit: "Gy(RBE)" },
            RBE: { label: "RBE", unit: "dimensionless" },
            alpha: { label: "Alpha", unit: "Gy^-1" },
            beta: { label: "Beta", unit: "Gy^-2" }
        };
        const info = metricLabels[state.doseMetric] || metricLabels.physical;
        const isDoseQuantity = ["physical", "bed", "eqd2", "RBExDose"].includes(state.doseMetric);
        if (state.doseMetric === "physical" || state.doseMetric === "eqd2") {
            el.chartUnit.textContent = state.doseMode === "total_course"
                ? "Total course · " + info.unit
                : "Per fraction · " + info.unit;
        } else if (isDoseQuantity && state.doseMode === "total_course") {
            el.chartUnit.textContent = "Total course · " + info.unit;
        } else {
            el.chartUnit.textContent = info.unit;
        }
        if (el.doseAxisLabel) {
            el.doseAxisLabel.textContent = info.label + " (" + info.unit + ")";
        }

        document.querySelectorAll("[data-dose-mode]").forEach(button => {
            const active = button.dataset.doseMode === state.doseMode;
            button.disabled = !isDoseQuantity || state.doseMetric !== "physical";
            button.classList.toggle("is-active", active);
            button.setAttribute("aria-pressed", String(active));
        });
        updateCustomDoseUnit();

        renderStructureList();
        renderChart();
        renderLegend();
        renderMetrics();
    }

    function publishDoseViewerData() {
        if (!state.results || !Array.isArray(state.results.structures)) return;

        const roles = {};
        state.results.structures.forEach(structure => {
            roles[structure.name] = getStructureRole(structure.name);
        });

        window.dispatchEvent(new CustomEvent("medicalmath:results-loaded", {
            detail: {
                results: state.results,
                structureRoles: roles
            }
        }));
    }

    function useResults(results) {
        if (!results || !Array.isArray(results.structures)) {
            throw new Error("The server returned results without a structures array.");
        }

        state.results = results;

        // Reset the analysis view to its default state on every reload.
        state.doseMode = "total_course";
        state.doseMetric = "physical";

        // Select every available structure.
        state.selectedNames = new Set(
            results.structures.map(item => item.name)
        );

        updatePlanSummary();
        renderAnalysis();
        lastCustomEvaluationRows = [];
        renderStructureRoleControls();
        updateCustomDoseUnit();
        taExportCustomCSVButton.disabled = true;
        const dvhExportButton = $("taExportDvhCSVButton");
        if (dvhExportButton) {
            dvhExportButton.disabled = !results.structures.some(structure => {
                const dose = structure?.dvh?.doseGridPerFractionGy ||
                    structure?.dvh?.doseGrid || [];
                const volume = structure?.dvh?.volumePoints || [];
                return dose.length > 1 && dose.length === volume.length;
            });
        }
        publishDoseViewerData();
    }

    async function loadResults() {
        setStatus("Loading the latest exported matRad results...", "loading");
        setChartLoading(
            true,
            "Retrieving dose-volume data and preparing the graph.",
            "Loading dose-volume graph"
        );
        el.refreshButton.disabled = true;

        try {
            const payload = await requestJSON(`${API_BASE}/results`);
            useResults(payload.results);
            setStatus(
                `Loaded ${structures().length} structures from ${state.results.plan?.name || "the latest matRad plan"}.` +
                    optimizerSummary(state.results),
                "success"
            );
        } catch (error) {
            setStatus(error.message, "error");
            el.dataStatus.textContent = "No readable results";
            el.dataStatus.classList.add("is-error");

            el.chartEmpty.hidden = false;
            el.chartEmpty.querySelector("strong").textContent =
                "Results could not be loaded";
            el.chartEmpty.querySelector("span").textContent =
                "Check that the backend is running and matRad results have been exported.";
        } finally {
            setChartLoading(false);
            el.refreshButton.disabled = !state.hasRunThisPage;
        }
    }

    function readNumber(id, label, min, max, integer = false) {
        const input = $(id);
        const raw = input.value.trim();
        const value = Number(raw);

        if (!raw || !Number.isFinite(value) ||
            value < min || value > max ||
            (integer && !Number.isInteger(value))) {
            throw new Error(
                `${label} must be between ${min} and ${max}${integer ? " and must be an integer" : ""}.`
            );
        }

        return value;
    }

    function readAngles(id, label) {
        const raw = $(id).value.trim();

        if (!raw) {
            throw new Error(`${label} are required.`);
        }

        const tokens = raw.split(",").map(value => value.trim());

        if (tokens.length < 1 || tokens.length > 12 ||
            tokens.some(value => value === "")) {
            throw new Error(`${label} must contain between 1 and 12 comma-separated values.`);
        }

        const values = tokens.map(Number);

        if (values.some(value =>
            !Number.isFinite(value) || value < -360 || value > 360
        )) {
            throw new Error(`${label} must be between -360 and 360 degrees.`);
        }

        return values;
    }

    function collectPlanningConfig() {
        const gantryAngles = readAngles(
            "taConfigGantry",
            "Gantry angles"
        );

        const couchAngles = readAngles(
            "taConfigCouch",
            "Couch angles"
        );

        if (gantryAngles.length !== couchAngles.length) {
            throw new Error("Gantry and couch angle lists must contain the same number of entries.");
        }

        if (new Set(gantryAngles).size !== gantryAngles.length) {
            throw new Error("Gantry angles cannot contain duplicates.");
        }

        const isoIds = ["taConfigIsoX", "taConfigIsoY", "taConfigIsoZ"];
        const isoValues = isoIds.map(id => $(id).value.trim());
        const anyIsocenterValue = isoValues.some(value => value !== "");
        const allIsocenterValues = isoValues.every(value => value !== "");
        if (anyIsocenterValue && !allIsocenterValues) {
            throw new Error("Enter all three isocentre coordinates or leave all three blank.");
        }
        const isocenterMm = allIsocenterValues
            ? isoIds.map((id, index) => readNumber(
                id,
                ["Isocentre X (LPS mm)", "Isocentre Y (LPS mm)", "Isocentre Z (LPS mm)"][index],
                -2000,
                2000
            ))
            : null;

        const targetEnabled = $("taTargetObjectiveEnabled").checked;
        const oarEnabled = $("taOarObjectiveEnabled").checked;

        return {
            dataset: $("taConfigDataset").value || "TG119",
            radiationMode: "photons",
            machine: "Generic",
            numOfFractions: readNumber(
                "taConfigFractions", "Number of fractions", 1, 100, true
            ),
            maxIterations: readNumber(
                "taConfigMaxIterations", "Maximum optimizer iterations", 1, 10000, true
            ),
            convergenceTolerance: readNumber(
                "taConfigTolerance", "IPOPT convergence tolerance", 1e-12, 1e-2
            ),
            objectiveDefinitions: window.medicalMathPlanningObjectives
                ? window.medicalMathPlanningObjectives.getDefinitions()
                : [],
            constraintDefinitions: window.medicalMathPlanningConstraints
                ? window.medicalMathPlanningConstraints.getDefinitions()
                : [],
            gantryAngles,
            couchAngles,
            isocenterMm,
            beamletWidthMm: readNumber(
                "taConfigBeamlet", "Beamlet width", 1, 20
            ),
            doseGridResolutionMm: readNumber(
                "taConfigGrid", "Dose-grid resolution", 1, 20
            ),
            optimizer: $("taConfigOptimizer").value,
            quantityOpt: "physicalDose",
            runSequencing: $("taConfigSequencing").checked,
            sequencingLevel: readNumber(
                "taConfigSequencingLevel", "MLC sequencing stratification levels", 1, 50, true
            ),
            runDAO: $("taConfigDAO").checked,
            runForwardDoseCheck: $("taConfigForwardDoseCheck").checked,
            objectives: {
                target: {
                    enabled: targetEnabled,
                    structureName: $("taTargetStructure").value,
                    doseGy: targetEnabled
                        ? readNumber("taTargetDose", "Target reference dose", 0.01, 1000)
                        : 1.67,
                    penalty: targetEnabled
                        ? readNumber("taTargetPenalty", "Target penalty", 0.001, 100000)
                        : 800
                },
                oar: {
                    enabled: oarEnabled,
                    structureName: $("taOarStructure").value,
                    doseGy: oarEnabled
                        ? readNumber("taOarDose", "OAR maximum dose", 0.01, 1000)
                        : 1,
                    penalty: oarEnabled
                        ? readNumber("taOarPenalty", "OAR penalty", 0.001, 100000)
                        : 400
                }
            }
        };
    }

    function syncDatasetControls() {
        const dataset = $("taConfigDataset").value || "TG119";
        const isTg119 = dataset === "TG119";
        const metadata = {
            TG119: {
                label: "TG-119 benchmark",
                note: "Loads matRad's bundled TG-119 CT and structure set. This is a demonstration dataset, not an imported patient case."
            },
            PROSTATE: {
                label: "CORT — Prostate",
                note: "Loads the native matRad CORT Prostate CT and structure set. The dataset's bundled objectives are retained unless Advanced structure objectives are supplied."
            },
            LIVER: {
                label: "CORT — Liver",
                note: "Loads the native matRad CORT Liver CT and structure set. The dataset's bundled objectives are retained unless Advanced structure objectives are supplied."
            },
            HEAD_AND_NECK: {
                label: "CORT — Head and Neck",
                note: "Loads the native matRad CORT Head and Neck CT and structure set. The dataset's bundled objectives are retained unless Advanced structure objectives are supplied."
            }
        };
        const selected = metadata[dataset] || metadata.TG119;

        $("taDatasetBadge").textContent = selected.label;
        $("taDatasetNote").textContent = selected.note;
        $("taTg119ObjectiveConfig").hidden = !isTg119;

        if (!isTg119) {
            $("taTargetObjectiveEnabled").checked = false;
            $("taOarObjectiveEnabled").checked = false;
            syncObjectiveInputs();
        }
    }

    function syncObjectiveInputs() {
        const targetEnabled = $("taTargetObjectiveEnabled").checked;
        const oarEnabled = $("taOarObjectiveEnabled").checked;

        ["taTargetDose", "taTargetPenalty", "taTargetStructure"].forEach(id => {
            $(id).disabled = !targetEnabled;
        });

        ["taOarDose", "taOarPenalty", "taOarStructure"].forEach(id => {
            $(id).disabled = !oarEnabled;
        });
    }

    // --------------------------------------------------------
    // Live Octave / matRad execution monitor
    // --------------------------------------------------------

    let executionPollTimer = null;
    let executionElapsedTimer = null;
    let executionMonitorStartedAt = 0;
    let executionMonitorSawActive = false;
    let executionPollBusy = false;

    function formatMonitorElapsed(milliseconds) {
        const seconds = Math.max(0, Math.floor(milliseconds / 1000));
        const minutes = Math.floor(seconds / 60);
        const remainder = seconds % 60;

        return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
    }

    function renderExecutionMonitor(execution) {
        if (!execution) return;

        const stage = $("taExecutionStage");
        const elapsed = $("taExecutionElapsed");

        if (stage) {
            stage.textContent =
                execution.message || "matRad is processing...";
        }

        if (elapsed) {
            elapsed.textContent =
                `Stage: ${execution.stage || "starting"} · Elapsed: ${formatMonitorElapsed(execution.elapsedMs || 0)}`;
        }

        if (execution.lastError) {
            const diagnostics = $("taExecutionDiagnostics");
            const diagnosticText = $("taExecutionDiagnosticText");

            if (diagnostics) {
                diagnostics.hidden = false;
                diagnostics.open = true;
            }

            if (diagnosticText) {
                diagnosticText.textContent = execution.lastError;
            }
        }
    }

    async function pollExecutionStatus() {
        if (executionPollBusy) return;

        executionPollBusy = true;

        try {
            const payload = await requestJSON(`${API_BASE}/progress`);
            const execution = payload.execution;

            if (!execution) return;

            if (execution.active) {
                executionMonitorSawActive = true;
                renderExecutionMonitor(execution);
            } else if (
                executionMonitorSawActive &&
                ["completed", "failed"].includes(execution.stage)
            ) {
                renderExecutionMonitor(execution);
            } else if (!executionMonitorSawActive) {
                $("taExecutionStage").textContent =
                    "Waiting for GNU Octave to begin...";
            }
        } catch (error) {
            $("taExecutionStage").textContent =
                "Waiting for the backend progress response...";
        } finally {
            executionPollBusy = false;
        }
    }

    function startExecutionMonitor() {
        stopExecutionMonitor();

        executionMonitorStartedAt = Date.now();
        executionMonitorSawActive = false;

        $("taExecutionStage").textContent =
            "Submitting calculation to GNU Octave...";

        $("taExecutionElapsed").textContent =
            "Stage: preparing · Elapsed: 00:00";

        $("taExecutionDiagnostics").hidden = true;
        $("taExecutionDiagnostics").open = false;
        $("taExecutionDiagnosticText").textContent = "";

        pollExecutionStatus();

        executionPollTimer = window.setInterval(
            pollExecutionStatus,
            1000
        );

        executionElapsedTimer = window.setInterval(() => {
            if (!executionMonitorStartedAt) return;

            if (executionMonitorSawActive) return;

            $("taExecutionElapsed").textContent =
                `Elapsed: ${formatMonitorElapsed(Date.now() - executionMonitorStartedAt)}`;
        }, 1000);
    }

    function stopExecutionMonitor() {
        if (executionPollTimer !== null) {
            window.clearInterval(executionPollTimer);
            executionPollTimer = null;
        }

        if (executionElapsedTimer !== null) {
            window.clearInterval(executionElapsedTimer);
            executionElapsedTimer = null;
        }

        executionMonitorStartedAt = 0;
        executionMonitorSawActive = false;
        executionPollBusy = false;
    }
    async function runCalculation() {
        if (state.busy) return;

        state.busy = true;
        el.runButton.disabled = true;
        el.refreshButton.disabled = true;

        const originalText = el.runButton.textContent;
        el.runButton.textContent = "Running matRad...";

        setStatus(
            "matRad calculation is running. Keep the backend terminal open; this may take several minutes.",
            "loading"
        );
        setChartLoading(
            true,
            "GNU Octave and matRad are calculating the plan. The graph will update when the results are ready.",
            "Calculating treatment plan"
        );

        try {
            const planningConfig = collectPlanningConfig();

            startExecutionMonitor();
            const payload = await requestJSON(`${API_BASE}/run`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    config: planningConfig,
                    sessionId: state.activeSessionId,
                    runName: $("taRunLabel").value.trim()
                })
            });

            let results = payload.results;

            if (!results) {
                const refreshed = await requestJSON(`${API_BASE}/results`);
                results = refreshed.results;
            }

            showExecutionLog(
                "Latest calculation output",
                payload.logs || payload.message || "matRad completed without captured console output."
            );
            useResults(results);
            state.hasRunThisPage = true;
            setStatus(
                `Calculation completed. ${structures().length} structures are now available for analysis.`,
                "success"
            );
            try {
                await refreshWorkspaceHistory();
            } catch (_) {
                // Calculation succeeded; history refresh can be retried separately.
            }
        } catch (error) {
            setStatus(`Calculation failed: ${error.message}`, "error");
            showExecutionLog("Failed calculation output", error.message);

            $("taExecutionStage").textContent = "Calculation failed.";
            $("taExecutionDiagnostics").hidden = false;
            $("taExecutionDiagnostics").open = true;
            $("taExecutionDiagnosticText").textContent = error.message;
        } finally {
            stopExecutionMonitor();
            state.busy = false;
            el.runButton.disabled = false;
            setChartLoading(false);
            el.refreshButton.disabled = !state.hasRunThisPage;
            el.runButton.textContent = originalText;
        }
    }

    function setDoseMode(mode) {
        if (mode !== "per_fraction" && mode !== "total_course") return;
        state.doseMode = mode;
        if (state.results) {
            renderAnalysis();
            updateCustomDoseUnit();

            if (lastCustomEvaluationRows.length) {
                calculateCustomMetrics();
            }
        }
    }


    // --------------------------------------------------------
    // Research workspace: sessions, presets, run history, logs
    // --------------------------------------------------------

    async function workspaceRequest(endpoint, options = {}) {
        return requestJSON(`${API_BASE}/workspace${endpoint}`, options);
    }

    function renderWorkspaceSessions(sessions) {
        const select = $("taSessionSelect");
        if (!select) return;

        const previous = state.activeSessionId;
        select.replaceChildren();

        sessions.forEach(session => {
            const option = document.createElement("option");
            option.value = session.id;
            option.textContent = session.name;
            select.appendChild(option);
        });

        const selected = sessions.find(item => item.id === previous);
        state.activeSessionId = selected
            ? selected.id
            : (sessions[0] ? sessions[0].id : "");

        select.value = state.activeSessionId;
    }

    function renderWorkspacePresets(presets) {
        const select = $("taPresetSelect");
        if (!select) return;

        const previous = select.value;
        select.replaceChildren();

        const empty = document.createElement("option");
        empty.value = "";
        empty.textContent = presets.length
            ? "Select a saved preset"
            : "No saved presets";
        select.appendChild(empty);

        presets.forEach(preset => {
            const option = document.createElement("option");
            option.value = preset.id;
            option.textContent = preset.name;
            select.appendChild(option);
        });

        if (presets.some(item => item.id === previous)) {
            select.value = previous;
        }
    }

    function renderWorkspaceHistory(history) {
        const container = $("taRunHistory");
        if (!container) return;

        container.replaceChildren();

        if (!history.length) {
            const empty = document.createElement("p");
            empty.className = "ta-history-empty";
            empty.textContent = "No calculations have been saved in this session yet.";
            container.appendChild(empty);
            return;
        }

        history.forEach(run => {
            const item = document.createElement("article");
            item.className = "ta-history-item";

            const main = document.createElement("div");
            main.className = "ta-history-main";

            const title = document.createElement("strong");
            title.textContent = run.name || "matRad calculation";

            const meta = document.createElement("span");
            meta.className = "ta-history-meta";

            const date = run.completedAt
                ? new Date(run.completedAt).toLocaleString()
                : "Date unavailable";

            const config = run.config || {};
            const fractions = config.numOfFractions || "--";

            meta.textContent =
                `${date} · ${fractions} fractions · ${run.structureCount || 0} structures · ` +
                `${Math.round((run.durationMs || 0) / 1000)} sec`;

            const status = document.createElement("span");
            status.className = `ta-history-status is-${run.status}`;
            status.textContent = run.status === "success"
                ? "Completed"
                : "Failed";

            main.append(title, meta, status);

            const actions = document.createElement("div");
            actions.className = "ta-history-actions";

            const logButton = document.createElement("button");
            logButton.type = "button";
            logButton.textContent = "View logs";
            logButton.addEventListener("click", () => showRunLogs(run.id));
            actions.appendChild(logButton);

            if (run.status === "success") {
                const loadButton = document.createElement("button");
                loadButton.type = "button";
                loadButton.textContent = "Load DVH";
                loadButton.addEventListener("click", () => loadHistoricalRun(run.id));
                actions.appendChild(loadButton);
            }

            item.append(main, actions);
            container.appendChild(item);
        });
    }


    // --------------------------------------------------------
    // Saved-plan comparison and printable report
    // --------------------------------------------------------

    let comparisonResultA = null;
    let comparisonResultB = null;
    let comparisonRunA = null;
    let comparisonRunB = null;

    function populateComparisonSelectors(history) {
        const successful = (history || []).filter(run =>
            run.status === "success"
        );

        const selectA = $("taComparePlanA");
        const selectB = $("taComparePlanB");

        const previousA = selectA.value;
        const previousB = selectB.value;

        [selectA, selectB].forEach((select, index) => {
            select.replaceChildren();

            const empty = document.createElement("option");
            empty.value = "";
            empty.textContent = successful.length
                ? "Select a completed run"
                : "No completed runs";
            select.appendChild(empty);

            successful.forEach(run => {
                const option = document.createElement("option");
                option.value = run.id;

                const date = run.completedAt
                    ? new Date(run.completedAt).toLocaleString()
                    : "Date unavailable";

                option.textContent =
                    `${run.name || "matRad calculation"} · ${date}`;

                select.appendChild(option);
            });

            const previous = index === 0 ? previousA : previousB;
            if (successful.some(run => run.id === previous)) {
                select.value = previous;
            } else if (successful.length > index) {
                select.selectedIndex = index + 1;
            }
        });

        const unavailable = successful.length < 2;
        $("taCompareButton").disabled = unavailable;
        $("taComparePlanA").disabled = successful.length === 0;
        $("taComparePlanB").disabled = successful.length < 2;

        if (unavailable) {
            $("taCompareButton").title =
                "At least two successful calculations are required.";
        } else {
            $("taCompareButton").removeAttribute("title");
        }
    }

    function addReportText(parent, tag, value, className = "") {
        const node = document.createElement(tag);
        node.textContent = value == null ? "" : String(value);
        if (className) node.className = className;
        parent.appendChild(node);
        return node;
    }

    function makeComparisonTable(headers, rows) {
        const table = document.createElement("table");
        table.className = "ta-comparison-table";

        const thead = document.createElement("thead");
        const headerRow = document.createElement("tr");

        headers.forEach(label => {
            const cell = document.createElement("th");
            cell.textContent = label;
            headerRow.appendChild(cell);
        });

        thead.appendChild(headerRow);
        table.appendChild(thead);

        const tbody = document.createElement("tbody");

        rows.forEach(values => {
            const row = document.createElement("tr");

            values.forEach(value => {
                const cell = document.createElement("td");
                cell.textContent = value == null ? "—" : String(value);
                row.appendChild(cell);
            });

            tbody.appendChild(row);
        });

        table.appendChild(tbody);
        return table;
    }

    function comparisonMetrics(structure, scale) {
        if (!structure) return {};

        if (scale === "fraction") {
            return structure.metricsPerFractionGy ||
                structure.metrics ||
                {};
        }

        return structure.metricsTotalCourseGy ||
            structure.metrics ||
            {};
    }

    function comparisonDoseGrid(structure, scale) {
        if (!structure || !structure.dvh) return [];

        const grid = scale === "fraction"
            ? structure.dvh.doseGridPerFractionGy
            : structure.dvh.doseGridTotalCourseGy;

        if (Array.isArray(grid)) return grid;

        return Array.isArray(structure.dvh.doseGrid)
            ? structure.dvh.doseGrid
            : [];
    }

    function comparisonVolumeGrid(structure) {
        return structure &&
            structure.dvh &&
            Array.isArray(structure.dvh.volumePoints)
            ? structure.dvh.volumePoints
            : [];
    }

    function numericText(value) {
        const number = Number(value);
        return Number.isFinite(number) ? number.toFixed(2) : "—";
    }

    function signedText(value) {
        const number = Number(value);
        if (!Number.isFinite(number)) return "—";
        return `${number > 0 ? "+" : ""}${number.toFixed(2)}`;
    }

    function commonComparisonStructures() {
        if (!comparisonResultA || !comparisonResultB) return [];

        const structuresA = comparisonResultA.structures || [];
        const structuresB = comparisonResultB.structures || [];

        const namesB = new Set(
            structuresB.map(item => String(item.name).toLowerCase())
        );

        return structuresA
            .filter(item => namesB.has(String(item.name).toLowerCase()))
            .map(item => item.name);
    }

    function findComparisonStructure(result, name) {
        return (result && Array.isArray(result.structures)
            ? result.structures
            : []).find(item =>
                String(item.name).toLowerCase() === String(name).toLowerCase()
            );
    }

    function renderComparisonPlanSummary() {
        const container = $("taComparePlanSummary");
        container.replaceChildren();

        const planA = comparisonResultA.plan || {};
        const planB = comparisonResultB.plan || {};

        const rows = [
            ["Saved run", comparisonRunA.name, comparisonRunB.name],
            ["Completed", comparisonRunA.completedAt
                ? new Date(comparisonRunA.completedAt).toLocaleString() : "—",
                comparisonRunB.completedAt
                    ? new Date(comparisonRunB.completedAt).toLocaleString() : "—"],
            ["Dataset", planA.dataset, planB.dataset],
            ["Fractions", planA.numOfFractions, planB.numOfFractions],
            ["Radiation mode", planA.radiationMode, planB.radiationMode],
            ["Machine", planA.machine, planB.machine],
            ["Optimizer", planA.optimizer, planB.optimizer],
            ["Gantry angles", (planA.gantryAngles || []).join(", "),
                (planB.gantryAngles || []).join(", ")],
            ["Couch angles", (planA.couchAngles || []).join(", "),
                (planB.couchAngles || []).join(", ")],
            ["Beamlet width (mm)", planA.beamletWidthMm, planB.beamletWidthMm],
            ["Dose-grid resolution (mm)",
                planA.doseGridResolutionMm, planB.doseGridResolutionMm],
            ["MLC sequencing", planA.runSequencing, planB.runSequencing],
            ["MLC stratification levels", planA.sequencingLevel, planB.sequencingLevel],
            ["DAO", planA.runDAO, planB.runDAO]
        ];

        const tableRows = rows.map(row => [
            row[0],
            row[1] == null ? "—" : String(row[1]),
            row[2] == null ? "—" : String(row[2])
        ]);

        const heading = document.createElement("h4");
        heading.textContent = "Plan configuration";
        container.appendChild(heading);

        container.appendChild(makeComparisonTable(
            ["Parameter", "Plan A — Reference", "Plan B — Comparison"],
            tableRows
        ));
    }

    function renderComparisonMetrics() {
        const container = $("taCompareMetrics");
        container.replaceChildren();

        const names = commonComparisonStructures();
        const scale = $("taCompareDoseScale").value;
        const rows = [];

        const metricFields = [
            ["Mean dose", "mean"],
            ["Minimum dose", "min"],
            ["Maximum dose", "max"],
            ["D₂", "D_2"],
            ["D₅", "D_5"],
            ["D₉₅", "D_95"],
            ["D₉₈", "D_98"]
        ];

        names.forEach(name => {
            const a = findComparisonStructure(comparisonResultA, name);
            const b = findComparisonStructure(comparisonResultB, name);

            const metricsA = comparisonMetrics(a, scale);
            const metricsB = comparisonMetrics(b, scale);

            metricFields.forEach(([label, key]) => {
                const valueA = Number(metricsA[key]);
                const valueB = Number(metricsB[key]);

                rows.push([
                    name,
                    label,
                    numericText(valueA),
                    numericText(valueB),
                    Number.isFinite(valueA) && Number.isFinite(valueB)
                        ? signedText(valueB - valueA)
                        : "—"
                ]);
            });
        });

        if (!rows.length) {
            addReportText(
                container,
                "p",
                "No matching structure metrics are available for these plans."
            );
            return;
        }

        const unit = scale === "fraction"
            ? "Gy/fraction"
            : "Gy total course";

        const heading = document.createElement("p");
        heading.textContent =
            `Dose metrics (${unit}). Difference = Plan B − Plan A.`;
        container.appendChild(heading);

        container.appendChild(makeComparisonTable(
            ["Structure", "Metric", "Plan A", "Plan B", "Difference"],
            rows
        ));
    }

    function renderComparisonQuality() {
        const container = $("taCompareQuality");
        const block = $("taCompareQualityBlock");

        container.replaceChildren();

        const structuresA = comparisonResultA.structures || [];
        const structuresB = comparisonResultB.structures || [];
        const rows = [];

        commonComparisonStructures().forEach(name => {
            const a = findComparisonStructure(comparisonResultA, name);
            const b = findComparisonStructure(comparisonResultB, name);

            const qa = a.qualityIndicators || {};
            const qb = b.qualityIndicators || {};

            const keys = [...new Set([
                ...Object.keys(qa),
                ...Object.keys(qb)
            ])];

            keys.forEach(key => {
                const av = Number(qa[key]);
                const bv = Number(qb[key]);

                if (!Number.isFinite(av) || !Number.isFinite(bv)) return;

                rows.push([
                    name,
                    key,
                    numericText(av),
                    numericText(bv),
                    signedText(bv - av)
                ]);
            });
        });

        if (!rows.length) {
            block.hidden = true;
            return;
        }

        block.hidden = false;

        container.appendChild(makeComparisonTable(
            ["Structure", "Indicator", "Plan A", "Plan B", "Difference"],
            rows
        ));
    }

    function drawComparisonDVH() {
        const canvas = $("taCompareDvhCanvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) return;

        const name = $("taCompareStructure").value;
        const scale = $("taCompareDoseScale").value;

        const a = findComparisonStructure(comparisonResultA, name);
        const b = findComparisonStructure(comparisonResultB, name);

        if (!a || !b) return;

        const doseA = comparisonDoseGrid(a, scale).map(Number);
        const doseB = comparisonDoseGrid(b, scale).map(Number);
        const volumeA = comparisonVolumeGrid(a).map(Number);
        const volumeB = comparisonVolumeGrid(b).map(Number);

        const validA = doseA.length > 1 && doseA.length === volumeA.length;
        const validB = doseB.length > 1 && doseB.length === volumeB.length;

        const width = Math.max(500, canvas.clientWidth || 760);
        const height = 330;
        const ratio = window.devicePixelRatio || 1;

        canvas.width = Math.round(width * ratio);
        canvas.height = Math.round(height * ratio);
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

        ctx.clearRect(0, 0, width, height);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);

        if (!validA || !validB) {
            ctx.fillStyle = "#64748b";
            ctx.font = "13px sans-serif";
            ctx.fillText("DVH arrays are not compatible for this structure.", 24, 35);
            return;
        }

        const margin = { left: 58, right: 20, top: 18, bottom: 48 };
        const plotWidth = width - margin.left - margin.right;
        const plotHeight = height - margin.top - margin.bottom;
        const maxDose = Math.max(...doseA, ...doseB, 0.001) * 1.05;

        const maxVolume = Math.max(
            ...volumeA.filter(Number.isFinite),
            ...volumeB.filter(Number.isFinite),
            1
        );

        const volumePercent = value =>
            maxVolume <= 1.00001 ? value * 100 : value;

        ctx.strokeStyle = "#dce4eb";
        ctx.lineWidth = 1;
        ctx.fillStyle = "#657789";
        ctx.font = "10px sans-serif";

        for (let tick = 0; tick <= 4; tick++) {
            const y = margin.top + plotHeight * tick / 4;
            const pct = 100 - tick * 25;

            ctx.beginPath();
            ctx.moveTo(margin.left, y);
            ctx.lineTo(width - margin.right, y);
            ctx.stroke();

            ctx.fillText(`${pct}%`, 14, y + 4);
        }

        for (let tick = 0; tick <= 5; tick++) {
            const x = margin.left + plotWidth * tick / 5;
            const dose = maxDose * tick / 5;

            ctx.beginPath();
            ctx.moveTo(x, margin.top);
            ctx.lineTo(x, margin.top + plotHeight);
            ctx.stroke();

            ctx.fillText(dose.toFixed(1), x - 10, height - 24);
        }

        ctx.fillStyle = "#44576a";
        ctx.font = "11px sans-serif";
        ctx.fillText(
            scale === "fraction" ? "Dose (Gy/fraction)" : "Dose (Gy total course)",
            margin.left + plotWidth / 2 - 55,
            height - 5
        );

        function drawSeries(dose, volume, color) {
            ctx.beginPath();
            ctx.strokeStyle = color;
            ctx.lineWidth = 2.2;

            let started = false;

            for (let i = 0; i < dose.length; i++) {
                if (!Number.isFinite(dose[i]) || !Number.isFinite(volume[i])) {
                    continue;
                }

                const x = margin.left + (dose[i] / maxDose) * plotWidth;
                const v = Math.max(0, Math.min(100, volumePercent(volume[i])));
                const y = margin.top + ((100 - v) / 100) * plotHeight;

                if (!started) {
                    ctx.moveTo(x, y);
                    started = true;
                } else {
                    ctx.lineTo(x, y);
                }
            }

            ctx.stroke();
        }

        drawSeries(doseA, volumeA, "#26749c");
        drawSeries(doseB, volumeB, "#c07a34");
    }

    function renderComparisonLegend() {
        const container = $("taCompareChartLegend");
        container.replaceChildren();

        [
            ["#26749c", `Plan A: ${comparisonRunA.name}`],
            ["#c07a34", `Plan B: ${comparisonRunB.name}`]
        ].forEach(([color, label]) => {
            const item = document.createElement("span");
            item.className = "ta-compare-legend-item";

            const swatch = document.createElement("i");
            swatch.style.background = color;

            const text = document.createElement("span");
            text.textContent = label;

            item.append(swatch, text);
            container.appendChild(item);
        });
    }

    function renderComparisonReport() {
        const names = commonComparisonStructures();

        $("taComparisonResults").hidden = false;

        const structureSelect = $("taCompareStructure");
        const previous = structureSelect.value;
        structureSelect.replaceChildren();

        names.forEach(name => {
            const option = document.createElement("option");
            option.value = name;
            option.textContent = name;
            structureSelect.appendChild(option);
        });

        if (names.includes(previous)) {
            structureSelect.value = previous;
        }

        $("taCompareReportDate").textContent =
            `Generated ${new Date().toLocaleString()} · Session: ${comparisonRunA.sessionName || "Research session"}`;

        $("taCompareChartCaption").textContent =
            `${names.length} matching structure(s) · ` +
            `${$("taCompareDoseScale").value === "fraction" ? "Per-fraction dose" : "Total-course dose"}`;

        renderComparisonPlanSummary();
        renderComparisonMetrics();
        renderComparisonQuality();
        renderComparisonLegend();

        if (names.length) {
            drawComparisonDVH();
        } else {
            const canvas = $("taCompareDvhCanvas");
            const ctx = canvas.getContext("2d");
            canvas.width = 700;
            canvas.height = 100;
            ctx.clearRect(0, 0, 700, 100);
            ctx.fillStyle = "#64748b";
            ctx.font = "13px sans-serif";
            ctx.fillText("No structures are shared between these saved plans.", 20, 35);
        }

        $("taPrintComparisonButton").disabled = false;
    }

    async function compareSavedPlans() {
        const idA = $("taComparePlanA").value;
        const idB = $("taComparePlanB").value;

        if (!idA || !idB) {
            setStatus("Select two completed plans to compare.", "error");
            return;
        }

        if (idA === idB) {
            setStatus("Choose two different saved calculations.", "error");
            return;
        }

        const historyPayload = await workspaceRequest(
            `/history?sessionId=${encodeURIComponent(state.activeSessionId)}`
        );

        const history = historyPayload.history || [];
        comparisonRunA = history.find(run => run.id === idA);
        comparisonRunB = history.find(run => run.id === idB);

        if (!comparisonRunA || !comparisonRunB) {
            setStatus("One of the selected runs is no longer available in this session.", "error");
            return;
        }

        try {
            $("taCompareButton").disabled = true;
            $("taCompareButton").textContent = "Comparing...";

            const [payloadA, payloadB] = await Promise.all([
                workspaceRequest(`/history/${encodeURIComponent(idA)}/results`),
                workspaceRequest(`/history/${encodeURIComponent(idB)}/results`)
            ]);

            comparisonResultA = payloadA.results;
            comparisonResultB = payloadB.results;

            if (!Array.isArray(comparisonResultA.structures) ||
                !Array.isArray(comparisonResultB.structures)) {
                throw new Error("A saved result does not contain a valid structures array.");
            }

            renderComparisonReport();
            setStatus("Saved treatment plans compared successfully.", "success");
        } catch (error) {
            $("taComparisonResults").hidden = true;
            $("taPrintComparisonButton").disabled = true;
            setStatus(`Plan comparison failed: ${error.message}`, "error");
        } finally {
            $("taCompareButton").disabled = false;
            $("taCompareButton").textContent = "Compare plans";
        }
    }

    function printComparisonReport() {
        if (!comparisonResultA || !comparisonResultB) return;

        document.body.classList.add("ta-print-comparison");
        window.print();
    }
    async function refreshWorkspaceHistory() {
        if (!state.activeSessionId) return;

        const payload = await workspaceRequest(
            `/history?sessionId=${encodeURIComponent(state.activeSessionId)}`
        );

        renderWorkspaceHistory(payload.history || []);
        populateComparisonSelectors(payload.history || []);
    }

    async function refreshWorkspaceData() {
        try {
            const [sessionPayload, presetPayload] = await Promise.all([
                workspaceRequest("/sessions"),
                workspaceRequest("/presets")
            ]);

            renderWorkspaceSessions(sessionPayload.sessions || []);
            renderWorkspacePresets(presetPayload.presets || []);
            await refreshWorkspaceHistory();
        } catch (error) {
            const container = $("taRunHistory");
            if (container) {
                container.textContent =
                    `Workspace unavailable: ${error.message}`;
            }
        }
    }

    async function createResearchSession() {
        const input = $("taNewSessionName");
        const name = input.value.trim();

        if (name.length < 2) {
            setStatus("Enter a research session alias with at least 2 characters.", "error");
            return;
        }

        try {
            const payload = await workspaceRequest("/sessions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name })
            });

            input.value = "";
            state.activeSessionId = payload.session.id;
            await refreshWorkspaceData();
            setStatus(`Research session "${payload.session.name}" created.`, "success");
        } catch (error) {
            setStatus(error.message, "error");
        }
    }

    async function savePlanningPreset() {
        const name = $("taPresetName").value.trim();

        if (name.length < 2) {
            setStatus("Enter a name for this planning preset.", "error");
            return;
        }

        try {
            await workspaceRequest("/presets", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name,
                    config: collectPlanningConfig()
                })
            });

            $("taPresetName").value = "";
            await refreshWorkspaceData();
            setStatus("Planning preset saved.", "success");
        } catch (error) {
            setStatus(`Could not save preset: ${error.message}`, "error");
        }
    }

    function applyPlanningPreset(config) {
        $("taConfigDataset").value = config.dataset || "TG119";
        syncDatasetControls();
        $("taConfigFractions").value = config.numOfFractions ?? 30;
        $("taConfigBeamlet").value = config.beamletWidthMm ?? 5;
        $("taConfigGrid").value = config.doseGridResolutionMm ?? 5;
        $("taConfigMaxIterations").value = config.maxIterations ?? 500;
        $("taConfigTolerance").value = config.convergenceTolerance ?? 1e-10;
        $("taConfigOptimizer").value = config.optimizer || "IPOPT";
        $("taConfigGantry").value = (config.gantryAngles || [0, 72, 144, 216, 288]).join(", ");
        $("taConfigCouch").value = (config.couchAngles || [0, 0, 0, 0, 0]).join(", ");
        $("taConfigSequencing").checked = config.runSequencing !== false;
        $("taConfigSequencingLevel").value = config.sequencingLevel ?? 5;
        $("taConfigDAO").checked = config.runDAO === true;

        const target = config.objectives && config.objectives.target
            ? config.objectives.target : {};
        const oar = config.objectives && config.objectives.oar
            ? config.objectives.oar : {};

        $("taTargetObjectiveEnabled").checked = target.enabled === true;
        $("taTargetStructure").value = target.structureName || "OuterTarget";
        $("taTargetDose").value = target.doseGy ?? 1.67;
        $("taTargetPenalty").value = target.penalty ?? 800;

        $("taOarObjectiveEnabled").checked = oar.enabled === true;
        $("taOarStructure").value = oar.structureName || "Core";
        $("taOarDose").value = oar.doseGy ?? 1;
        $("taOarPenalty").value = oar.penalty ?? 400;

        window.medicalMathPlanningObjectives?.setDefinitions(
            config.objectiveDefinitions || []
        );
        window.medicalMathPlanningConstraints?.setDefinitions(
            config.constraintDefinitions || []
        );

        syncObjectiveInputs();
        setStatus("Planning preset loaded into the configuration panel.", "success");
    }

    async function loadPlanningPreset() {
        const id = $("taPresetSelect").value;

        if (!id) {
            setStatus("Select a planning preset first.", "error");
            return;
        }

        try {
            const payload = await workspaceRequest("/presets");
            const preset = (payload.presets || []).find(item => item.id === id);

            if (!preset) throw new Error("The selected preset was not found.");

            applyPlanningPreset(preset.config);
        } catch (error) {
            setStatus(error.message, "error");
        }
    }

    async function deletePlanningPreset() {
        const id = $("taPresetSelect").value;

        if (!id) {
            setStatus("Select a planning preset to delete.", "error");
            return;
        }

        try {
            await workspaceRequest(`/presets/${encodeURIComponent(id)}`, {
                method: "DELETE"
            });

            await refreshWorkspaceData();
            setStatus("Planning preset deleted.", "success");
        } catch (error) {
            setStatus(error.message, "error");
        }
    }

    async function loadHistoricalRun(id) {
        try {
            setChartLoading(
                true,
                "Loading the saved result snapshot for this calculation.",
                "Loading historical DVH"
            );

            const payload = await workspaceRequest(
                `/history/${encodeURIComponent(id)}/results`
            );

            useResults(payload.results);
            state.hasRunThisPage = true;
            el.refreshButton.disabled = false;

            setStatus(
                "Historical calculation loaded. This is a saved research result, not a new matRad run.",
                "success"
            );
        } catch (error) {
            setStatus(`Could not load historical result: ${error.message}`, "error");
        } finally {
            setChartLoading(false);
        }
    }

    function showExecutionLog(title, content) {
        const panel = $("taRunLogsPanel");
        const output = $("taRunLogsOutput");
        if (!panel || !output) return;

        $("taRunLogsTitle").textContent = title || "Execution output";
        output.textContent = String(content || "No execution output was recorded.");
        panel.hidden = false;
        panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }

    async function copyExecutionLog() {
        const content = $("taRunLogsOutput").textContent || "";
        try {
            if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") {
                throw new Error("Clipboard access is unavailable in this browser context.");
            }
            await navigator.clipboard.writeText(content);
            setStatus("Execution output copied to the clipboard.", "success");
        } catch (error) {
            setStatus("Could not copy execution output: " + error.message, "error");
        }
    }

    function downloadExecutionLog() {
        const content = $("taRunLogsOutput").textContent || "";
        const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        const stamp = new Date().toISOString().replace(/[:.]/g, "-");
        link.href = url;
        link.download = "medical-math-execution-" + stamp + ".txt";
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    async function showRunLogs(id) {
        try {
            const payload = await workspaceRequest(
                `/history/${encodeURIComponent(id)}/logs`
            );
            showExecutionLog(
                "Archived calculation output",
                payload.logs || "No execution output was recorded."
            );
        } catch (error) {
            setStatus(`Could not load execution log: ${error.message}`, "error");
        }
    }
    function init() {
        document.querySelectorAll("[data-dose-mode]").forEach(button => {
            button.addEventListener("click", () => {
                setDoseMode(button.dataset.doseMode);
            });
        });

        el.selectAll.addEventListener("click", () => {
            state.selectedNames = new Set(
                structures().map(item => item.name)
            );
            renderAnalysis();
        });

        el.clearAll.addEventListener("click", () => {
            state.selectedNames.clear();
            renderAnalysis();
        });

        el.biologicalDoseMode?.addEventListener("change", () => {
            state.doseMetric = el.biologicalDoseMode.value || "physical";
            renderAnalysis();
        });

        $("taConfigDataset").addEventListener("change", syncDatasetControls);
        $("taTargetObjectiveEnabled").addEventListener("change", syncObjectiveInputs);
        $("taOarObjectiveEnabled").addEventListener("change", syncObjectiveInputs);
        window.medicalMathPlanningObjectives?.init();
        syncObjectiveInputs();
        syncDatasetControls();

        el.refreshButton.addEventListener("click", loadResults);
        el.runButton.addEventListener("click", runCalculation);

        $("taCreateSessionButton").addEventListener("click", createResearchSession);
        $("taSessionSelect").addEventListener("change", async event => {
            state.activeSessionId = event.target.value;
            try {
                await refreshWorkspaceHistory();
            } catch (error) {
                setStatus(`Could not refresh session history: ${error.message}`, "error");
            }
        });

        $("taSavePresetButton").addEventListener("click", savePlanningPreset);
        $("taLoadPresetButton").addEventListener("click", loadPlanningPreset);
        $("taDeletePresetButton").addEventListener("click", deletePlanningPreset);
        $("taHistoryRefreshButton").addEventListener("click", async () => {
            try {
                await refreshWorkspaceHistory();
            } catch (error) {
                setStatus(error.message, "error");
            }
        });
        $("taCloseLogsButton").addEventListener("click", () => {
            $("taRunLogsPanel").hidden = true;
        });
        $("taCopyLogsButton").addEventListener("click", copyExecutionLog);
        $("taDownloadLogsButton").addEventListener("click", downloadExecutionLog);
        $("taCompareButton").addEventListener("click", compareSavedPlans);
        $("taCompareStructure").addEventListener("change", drawComparisonDVH);
        $("taCompareDoseScale").addEventListener("change", () => {
            if (comparisonResultA && comparisonResultB) {
                renderComparisonReport();
            }
        });
        $("taPrintComparisonButton").addEventListener("click", printComparisonReport);
        window.addEventListener("afterprint", () => {
            document.body.classList.remove("ta-print-comparison");
        });
        $("taCalculateCustomButton").addEventListener(
            "click",
            calculateCustomMetrics
        );

        $("taExportCustomCSVButton").addEventListener(
            "click",
            exportCustomMetricsCSV
        );
        $("taExportDvhCSVButton").addEventListener(
            "click",
            exportDvhCurvesCSV
        );

        $("taCustomDPercent").addEventListener("change", () => {
            if (lastCustomEvaluationRows.length) {
                calculateCustomMetrics();
            }
        });

        $("taCustomVDose").addEventListener("change", () => {
            if (lastCustomEvaluationRows.length) {
                calculateCustomMetrics();
            }
        });

        loadStructureRoles();
        updateCustomDoseUnit();
        let resizeHandle;
        window.addEventListener("resize", () => {
            window.clearTimeout(resizeHandle);
            resizeHandle = window.setTimeout(renderChart, 120);
        });
        // Start every page session with an empty DVH workspace.
        state.results = null;
        state.selectedNames.clear();
        state.doseMode = "total_course";
        state.doseMetric = "physical";
        if (el.biologicalDoseMode) el.biologicalDoseMode.value = "physical";
        state.hasRunThisPage = false;

        setChartLoading(false);

        el.refreshButton.disabled = true;
        el.dataStatus.textContent = "Run calculation required";
        el.status.textContent =
            "Click Run matRad calculation to generate the dose-volume graph.";
        el.status.className = "ta-status-line";

        el.planName.textContent = "No calculation run yet";
        el.planDataset.textContent = "Dataset: TG-119";
        el.fractionCount.textContent = "--";
        el.radiationMode.textContent = "--";
        el.optimizer.textContent = "--";

        el.chartEmpty.hidden = false;
        el.chartEmpty.querySelector("strong").textContent =
            "No calculation run yet";
        el.chartEmpty.querySelector("span").textContent =
            "Click Run matRad calculation to generate the DVH graph.";

        el.chartUnit.textContent = "Awaiting calculation";
        refreshWorkspaceData();
    }

    window.medicalMathTreatmentAnalysis = {
        getPlanningConfig: collectPlanningConfig,
        showExternalResults(results, sourceLabel = "Imported CT + RTSTRUCT") {
            useResults(results);
            state.hasRunThisPage = true;
            setStatus(
                `Loaded ${structures().length} structures from ${sourceLabel}.` +
                    optimizerSummary(results),
                "success"
            );
            el.refreshButton.disabled = false;
        }
    };

    init();
})();


