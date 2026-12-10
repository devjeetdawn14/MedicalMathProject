/*
 * Medical Math — local research support tools.
 * Resource discovery is read-only. Dose summation is a guarded arithmetic
 * preview utility, not matRad's DVF-based 4D dose accumulation pipeline.
 */
(() => {
    "use strict";

    const API = "http://localhost:5000/api/matrad";
    const $ = id => document.getElementById(id);
    if (!$("taResearchTools")) return;

    let runs = [];
    let busy = false;

    async function requestJSON(url) {
        const response = await fetch(url);
        let payload;
        try {
            payload = await response.json();
        } catch (_) {
            throw new Error("Invalid server response (HTTP " + response.status + ").");
        }
        if (!response.ok || payload.status === "error") {
            throw new Error(payload.message || "Request failed (HTTP " + response.status + ").");
        }
        return payload;
    }

    function selectedRunIds() {
        return Array.from(document.querySelectorAll(".ta-accumulation-run-choice:checked"))
            .map(input => input.value);
    }

    function setStatus(message, kind) {
        const element = $("taAccumulationStatus");
        element.textContent = message;
        element.className = "ta-research-tool-status" + (kind ? " is-" + kind : "");
    }

    function updateAccumulationControls() {
        const selected = selectedRunIds();
        const acknowledged = $("taAccumulationAck").checked;

        $("taAccumulateButton").disabled =
            busy || selected.length < 2 || selected.length > 4 || !acknowledged;

        document.querySelectorAll(".ta-accumulation-run-choice").forEach(input => {
            input.disabled = busy || (!input.checked && selected.length >= 4);
        });
    }

    function updateSelectionStatus() {
        const count = selectedRunIds().length;
        if (count < 2) {
            setStatus("Select at least two completed calculations from the active session.");
        } else if (count > 4) {
            setStatus("A maximum of four calculations can be selected.", "error");
        } else if (!$("taAccumulationAck").checked) {
            setStatus("Confirm that these runs are separate additive contributions, not alternative plans.");
        } else {
            setStatus(count + " calculation(s) selected. Grid and dose checks run before any values are combined.");
        }
    }

    function renderRunChoices() {
        const container = $("taAccumulationRuns");
        container.replaceChildren();

        const successful = runs.filter(run => run.status === "success");
        if (!successful.length) {
            const empty = document.createElement("p");
            empty.className = "ta-history-empty";
            empty.textContent = "No completed calculations are saved in the active research session.";
            container.appendChild(empty);
            updateAccumulationControls();
            updateSelectionStatus();
            return;
        }

        successful.slice(0, 30).forEach(run => {
            const label = document.createElement("label");
            label.className = "ta-accumulation-run";

            const input = document.createElement("input");
            input.type = "checkbox";
            input.value = run.id;
            input.className = "ta-accumulation-run-choice";
            input.addEventListener("change", () => {
                updateAccumulationControls();
                updateSelectionStatus();
            });

            const copy = document.createElement("span");
            copy.className = "ta-accumulation-run-copy";

            const title = document.createElement("strong");
            title.textContent = run.name || run.planName || "matRad calculation";

            const meta = document.createElement("small");
            const dataset = run.config && run.config.dataset
                ? run.config.dataset : "Dataset unavailable";
            const date = run.completedAt
                ? new Date(run.completedAt).toLocaleString()
                : "Date unavailable";
            const fractions = run.config && run.config.numOfFractions
                ? run.config.numOfFractions : "—";
            meta.textContent = dataset + " · " + fractions + " fractions · " + date;

            copy.append(title, meta);
            label.append(input, copy);
            container.appendChild(label);
        });

        if (successful.length > 30) {
            const note = document.createElement("p");
            note.className = "ta-research-tool-note";
            note.textContent = "Showing the 30 most recent completed runs.";
            container.appendChild(note);
        }

        updateAccumulationControls();
        updateSelectionStatus();
    }

    async function refreshRuns() {
        const sessionId = $("taSessionSelect") ? $("taSessionSelect").value : "";
        if (!sessionId) {
            runs = [];
            renderRunChoices();
            return;
        }

        $("taAccumulationRefreshButton").disabled = true;
        try {
            const payload = await requestJSON(
                API + "/workspace/history?sessionId=" + encodeURIComponent(sessionId)
            );
            runs = payload.history || [];
            renderRunChoices();
        } catch (error) {
            $("taAccumulationRuns").textContent =
                "Could not load saved calculations: " + error.message;
            setStatus(error.message, "error");
        } finally {
            $("taAccumulationRefreshButton").disabled = false;
        }
    }

    function publishDoseVolume(results) {
        const scale = $("taPlanDoseScale");
        if (scale) {
            scale.value = "total_course";
            scale.dispatchEvent(new Event("change", { bubbles: true }));
        }

        window.dispatchEvent(new CustomEvent("medicalmath:results-loaded", {
            detail: { results, structureRoles: {} }
        }));
    }

    async function accumulateSelectedRuns() {
        if (busy) return;

        const ids = selectedRunIds();
        if (ids.length < 2 || ids.length > 4 || !$("taAccumulationAck").checked) {
            updateAccumulationControls();
            updateSelectionStatus();
            return;
        }

        if (!window.MedicalMathDoseAccumulation ||
            typeof window.MedicalMathDoseAccumulation.accumulate !== "function") {
            setStatus("Dose summation module did not load. Refresh the page and try again.", "error");
            return;
        }

        busy = true;
        updateAccumulationControls();
        $("taRestoreDoseVolumeButton").disabled = true;
        $("taAccumulationRefreshButton").disabled = true;
        setStatus("Loading saved dose volumes and checking dataset, CT axes, dimensions and numeric integrity…", "loading");

        try {
            const entries = await Promise.all(ids.map(async id => {
                const payload = await requestJSON(
                    API + "/workspace/history/" + encodeURIComponent(id) + "/results"
                );
                const record = runs.find(run => run.id === id);
                return {
                    id,
                    name: record ? (record.name || record.planName) : "Research calculation",
                    results: payload.results
                };
            }));

            const accumulated = window.MedicalMathDoseAccumulation.accumulate(entries);
            publishDoseVolume(accumulated);

            const summary = $("taAccumulationSummary");
            summary.replaceChildren();
            summary.hidden = false;

            const heading = document.createElement("strong");
            heading.textContent = "Same-grid course-dose sum displayed";

            const details = document.createElement("p");
            details.textContent =
                accumulated.accumulation.sourceCount + " course contributions · " +
                accumulated.plan.dataset + " · CT grid " +
                accumulated.dosePreview.gridDimensionsXYZ.join(" × ") + " · maximum " +
                accumulated.dosePreview.maxGyPerFraction.toFixed(3) + " Gy.";

            const note = document.createElement("p");
            note.textContent =
                "Only the 2D/3D dose viewers were updated. Structure DVHs and dose metrics were not recalculated or saved.";

            summary.append(heading, details, note);
            setStatus(
                "Summed preview volume displayed. This is not matRad's DVF-based 4D dose accumulation.",
                "success"
            );
        } catch (error) {
            setStatus("Dose summation was refused: " + error.message, "error");
        } finally {
            busy = false;
            $("taRestoreDoseVolumeButton").disabled = false;
            $("taAccumulationRefreshButton").disabled = false;
            updateAccumulationControls();
        }
    }

    async function restoreLatestDoseVolume() {
        $("taRestoreDoseVolumeButton").disabled = true;
        try {
            const payload = await requestJSON(API + "/results");
            if (!payload.results || !payload.results.dosePreview ||
                payload.results.dosePreview.available !== true) {
                throw new Error(
                    payload.results && payload.results.dosePreview
                        ? payload.results.dosePreview.reason
                        : "The latest calculation has no dose preview."
                );
            }

            publishDoseVolume(payload.results);
            $("taAccumulationSummary").hidden = true;
            setStatus("Latest saved matRad calculation restored in the 2D/3D dose viewers.", "success");
        } catch (error) {
            setStatus("Could not restore the latest dose volume: " + error.message, "error");
        } finally {
            $("taRestoreDoseVolumeButton").disabled = false;
        }
    }

    function makeCell(row, value, className) {
        const cell = document.createElement("td");
        if (className) cell.className = className;
        cell.textContent = value == null || value === "" ? "—" : String(value);
        row.appendChild(cell);
        return cell;
    }

    function makeTable(headers, rows) {
        const wrapper = document.createElement("div");
        wrapper.className = "ta-resource-table-scroll";

        const table = document.createElement("table");
        table.className = "ta-resource-table";
        const thead = document.createElement("thead");
        const headerRow = document.createElement("tr");
        headers.forEach(value => {
            const cell = document.createElement("th");
            cell.scope = "col";
            cell.textContent = value;
            headerRow.appendChild(cell);
        });
        thead.appendChild(headerRow);

        const tbody = document.createElement("tbody");
        rows.forEach(values => {
            const row = document.createElement("tr");
            values.forEach(value => makeCell(row, value));
            tbody.appendChild(row);
        });

        table.append(thead, tbody);
        wrapper.appendChild(table);
        return wrapper;
    }

    function renderResourceInventory(resources) {
        const output = $("taResourceOutput");
        output.replaceChildren();
        output.hidden = false;

        const physical = resources.physicalBaseData || {};
        const biological = resources.biologicalModelRegistry || {};
        const capability = resources.capabilitySummary || {};
        const runtime = resources.runtime || {};
        const machines = Array.isArray(physical.availableMachineFiles)
            ? physical.availableMachineFiles : [];
        const models = Array.isArray(biological.models)
            ? biological.models : [];
        const modalities = Array.isArray(capability.modalities)
            ? capability.modalities : [];

        const summary = document.createElement("div");
        summary.className = "ta-resource-summary";
        [
            ["Machine files", physical.machineFileCount || 0],
            ["Loadable files", physical.machineLoadableCount || 0],
            ["Detected modalities", (physical.supportedModesDetected || []).join(", ") || "—"],
            ["Biological models", models.length]
        ].forEach(([label, value]) => {
            const item = document.createElement("div");
            item.className = "ta-resource-kpi";
            const strong = document.createElement("strong");
            strong.textContent = String(value);
            const small = document.createElement("span");
            small.textContent = label;
            item.append(strong, small);
            summary.appendChild(item);
        });
        output.appendChild(summary);

        const boundary = document.createElement("p");
        boundary.className = "ta-research-tool-note";
        boundary.textContent =
            "Current planning API: " +
            (runtime.radiationModeEnabledInMedicalMath || "photons") + " / " +
            (runtime.machineEnabledInMedicalMath || "Generic") + " / " +
            (runtime.optimizerEnabledInMedicalMath || "IPOPT") + " / " +
            (runtime.optimizationQuantityEnabledInMedicalMath || "physicalDose") +
            ". Resource discovery is read-only. Imported proton/carbon IMPT is limited to Generic HongPB physical dose and still requires local Octave acceptance.";
        output.appendChild(boundary);

        const machineRows = machines.map(machine => [
            machine.modality,
            machine.machine,
            machine.file,
            machine.loadable ? "Loaded" : "Load failed",
            (machine.availableSteeringGenerators || []).join(", "),
            (machine.availableDoseEngines || []).join(", "),
            (machine.availableBiologicalModels || []).join(", "),
            machine.loadError || machine.doseEngineDiscoveryError ||
                machine.steeringGeneratorDiscoveryError ||
                machine.biologicalModelDiscoveryError || ""
        ]);

        const machineHeading = document.createElement("h5");
        machineHeading.textContent = "Physical machine base data and discovered calculation components";
        output.appendChild(machineHeading);
        output.appendChild(makeTable([
            "Mode", "Machine", "File", "Load", "Steering generators",
            "Dose engines", "Compatible biological models", "Warnings"
        ], machineRows));

        const modeRows = modalities.map(mode => [
            mode.modality,
            mode.machineCount,
            mode.loadableMachineCount,
            (mode.machines || []).join(", "),
            (mode.steeringGenerators || []).join(", "),
            (mode.doseEngines || []).join(", "),
            (mode.biologicalModels || []).join(", ")
        ]);
        const modeHeading = document.createElement("h5");
        modeHeading.textContent = "Modality capability summary";
        output.appendChild(modeHeading);
        output.appendChild(makeTable([
            "Mode", "Files", "Loadable", "Machines", "Steering generators",
            "Dose engines", "Biological models"
        ], modeRows));

        const modelRows = models.map(model => [
            model.name,
            model.className,
            (model.possibleRadiationModes || []).join(", "),
            (model.requiredQuantities || []).join(", "),
            model.defaultReportQuantity
        ]);
        const biologicalHeading = document.createElement("h5");
        biologicalHeading.textContent = "Biological model registry";
        output.appendChild(biologicalHeading);
        output.appendChild(makeTable([
            "Model", "Class", "Possible radiation modes",
            "Required machine quantities", "Default report quantity"
        ], modelRows));

        const disclaimer = document.createElement("p");
        disclaimer.className = "ta-research-tool-note";
        disclaimer.textContent =
            "These are source/class and machine-metadata compatibility checks only. They do not run a dose calculation, commission machine data, verify tissue parameters, or establish clinical suitability. Generic proton/carbon physical-dose IMPT and synthetic photon 4D are code-present but pending local end-to-end Octave acceptance. Variable RBE, biological-effect optimization and particle 4D remain disabled. BED/EQD2 are photon-only LQ post-processing.";
        output.appendChild(disclaimer);
    }

    function parseOctaveTimestamp(value) {
        const textValue = String(value || "");
        const match = textValue.match(
            /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/
        );

        if (match) {
            return new Date(
                Number(match[1]), Number(match[2]) - 1, Number(match[3]),
                Number(match[4]), Number(match[5]), Number(match[6])
            );
        }

        return new Date(textValue || Date.now());
    }

    async function inspectResources() {
        const button = $("taInspectResourcesButton");
        button.disabled = true;
        button.textContent = "Inspecting…";
        $("taResourceStatus").textContent =
            "Octave is inspecting machine files, steering generators, dose engines and biological model metadata. This is read-only.";

        try {
            const payload = await requestJSON(API + "/resources");
            renderResourceInventory(payload.resources);

            const date = parseOctaveTimestamp(payload.resources.generatedAt);
            $("taResourceStatus").textContent =
                "Inventory completed: " +
                (Number.isNaN(date.getTime()) ? "date unavailable" : date.toLocaleString());
        } catch (error) {
            $("taResourceStatus").textContent =
                "Resource inventory failed: " + error.message;
            $("taResourceOutput").hidden = true;
        } finally {
            button.disabled = false;
            button.textContent = "Inspect resources";
        }
    }

    function init() {
        $("taAccumulationRefreshButton").addEventListener("click", refreshRuns);
        $("taSessionSelect")?.addEventListener("change", refreshRuns);
        $("taHistoryRefreshButton")?.addEventListener("click", refreshRuns);
        $("taAccumulationAck").addEventListener("change", updateSelectionStatus);
        $("taAccumulateButton").addEventListener("click", accumulateSelectedRuns);
        $("taRestoreDoseVolumeButton").addEventListener("click", restoreLatestDoseVolume);
        $("taInspectResourcesButton").addEventListener("click", inspectResources);
        refreshRuns();
    }

    init();
})();
