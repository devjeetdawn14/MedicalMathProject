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
    let machineCopies = [];
    let biologicalProfiles = [];

    async function requestJSON(url, options = {}) {
        const response = await fetch(url, options);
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
            ". Compatible biological models are discovered per installed machine file. Resource inspection is read-only; staged copies are not automatically used for planning.";
        output.appendChild(boundary);

        const machineRows = machines.map(machine => [
            machine.modality,
            machine.machine,
            machine.file,
            machine.loadable ? "Loaded" : "Load failed",
            (machine.availableSteeringGenerators || []).join(", "),
            (machine.availableDoseEngines || []).join(", "),
            (machine.availableBiologicalModels || []).join(", "),
            (machine.providedBiologicalQuantities || []).join(", "),
            (machine.biologicalKernelFields || []).join(", "),
            machine.loadError || machine.doseEngineDiscoveryError ||
                machine.steeringGeneratorDiscoveryError ||
                machine.biologicalModelDiscoveryError || ""
        ]);

        const machineHeading = document.createElement("h5");
        machineHeading.textContent = "Physical machine base data and discovered calculation components";
        output.appendChild(machineHeading);
        output.appendChild(makeTable([
            "Mode", "Machine", "File", "Load", "Steering generators",
            "Dose engines", "Compatible biological models", "Machine quantities",
            "Detected biological kernel fields", "Warnings"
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
            "Machine and model discovery checks source classes and required quantities; they do not run a dose calculation or commission base data. Imported Generic proton/carbon plans can request biological models only when the installed machine file reports the model's required quantities. Photon LQ and selected particle biological calculations are code-present but require local Octave acceptance and independent research-reference checks. Staged machine files are immutable review copies, and biological tissue profiles are drafts rather than commissioned kernels.";
        output.appendChild(disclaimer);

        const physicalManagement = physical.management || {};
        const biologicalManagement = biological.management || {};
        const managementNote = document.createElement("p");
        managementNote.className = "ta-research-tool-note";
        managementNote.textContent =
            "Base-data manager: machine staging " +
            (physicalManagement.stagingSupported ? "available" : "unavailable") +
            " (source immutable; staged copies are not active in matRad). Biological tissue profiles " +
            (biologicalManagement.tissueProfilesSupported ? "available as local drafts" : "unavailable") +
            "; biological kernel editing/commissioning is not supported.";
        output.appendChild(managementNote);
    }

    function managerStatus(message, kind) {
        const element = $("taBaseDataStatus");
        if (!element) return;
        element.textContent = message;
        element.className = "ta-research-tool-status" + (kind ? " is-" + kind : "");
    }

    async function refreshBaseDataManager() {
        const button = $("taBaseDataRefreshButton");
        if (button) button.disabled = true;
        managerStatus("Loading staged machine copies and biological profiles…", "loading");
        try {
            const [machinePayload, profilePayload] = await Promise.all([
                requestJSON(API + "/base-data/managed"),
                requestJSON(API + "/base-data/biological-profiles")
            ]);
            machineCopies = machinePayload.items || [];
            biologicalProfiles = profilePayload.profiles || [];
            renderManagedMachineFiles();
            renderManagedBiologicalProfiles();
            managerStatus(
                machineCopies.length + " machine-file copy/copies · " +
                biologicalProfiles.length + " biological profile(s).",
                "success"
            );
        } catch (error) {
            managerStatus("Base-data manager could not load: " + error.message, "error");
        } finally {
            if (button) button.disabled = false;
        }
    }

    function renderManagedMachineFiles() {
        const container = $("taManagedMachineFiles");
        if (!container) return;
        container.replaceChildren();
        if (!machineCopies.length) {
            const empty = document.createElement("p");
            empty.className = "ta-history-empty";
            empty.textContent = "No staged machine files. Stage a copy above.";
            container.appendChild(empty);
            return;
        }

        machineCopies.forEach(item => {
            const row = document.createElement("div");
            row.className = "ta-base-data-item";
            const details = document.createElement("div");
            const title = document.createElement("strong");
            title.textContent = item.modality + " / " + item.machine;
            const meta = document.createElement("small");
            meta.textContent =
                item.stagedFileName + " · " +
                Number(item.byteSize || 0).toLocaleString() + " bytes · SHA-256 " +
                String(item.sha256 || "").slice(0, 16) + "…";
            const note = document.createElement("small");
            note.textContent = "Staged copy only · source preserved · not commissioned";
            details.append(title, meta, note);

            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "ta-button-secondary";
            remove.textContent = "Delete staged copy";
            remove.addEventListener("click", () => deleteManagedMachine(item.id, remove));
            row.append(details, remove);
            container.appendChild(row);
        });
    }

    async function stageMachineFile(button) {
        button.disabled = true;
        const modality = $("taBaseDataModality").value;
        const machine = $("taBaseDataMachine").value.trim();
        managerStatus("Checking and copying the installed machine file into the staging area…", "loading");
        try {
            const payload = await requestJSON(API + "/base-data/managed", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ modality, machine })
            });
            await refreshBaseDataManager();
            managerStatus(
                "Staged " + payload.item.originalFileName +
                " as an immutable review copy. SHA-256: " + payload.item.sha256,
                "success"
            );
        } catch (error) {
            managerStatus("Machine file was not staged: " + error.message, "error");
        } finally {
            button.disabled = false;
        }
    }

    async function deleteManagedMachine(id, button) {
        if (button) button.disabled = true;
        try {
            await requestJSON(API + "/base-data/managed/" + encodeURIComponent(id), {
                method: "DELETE"
            });
            await refreshBaseDataManager();
            managerStatus("Staged copy deleted. The installed matRad source file was preserved.", "success");
        } catch (error) {
            managerStatus("Could not delete staged copy: " + error.message, "error");
            if (button) button.disabled = false;
        }
    }

    function syncBioProfileModelOptions() {
        const mode = $("taBioProfileMode")?.value || "photons";
        const select = $("taBioProfileModel");
        if (!select) return;
        Array.from(select.options).forEach(option => {
            const compatibleMode = option.value === "none"
                ? "photons"
                : ["MCN", "WED", "CAR"].includes(option.value)
                    ? "protons"
                    : "carbon";
            option.hidden = compatibleMode !== mode;
            option.disabled = option.hidden;
        });
        const selected = select.selectedOptions[0];
        if (!selected || selected.disabled || selected.hidden) {
            select.value = mode === "photons" ? "none" : mode === "protons" ? "MCN" : "LEM";
        }
    }

    function renderManagedBiologicalProfiles() {
        const container = $("taManagedBiologicalProfiles");
        const select = $("taBioProfileSelect");
        if (container) container.replaceChildren();
        if (select) {
            select.replaceChildren();
            const placeholder = document.createElement("option");
            placeholder.value = "";
            placeholder.textContent = "Select a saved profile";
            select.appendChild(placeholder);
        }
        if (!biologicalProfiles.length) {
            if (container) {
                const empty = document.createElement("p");
                empty.className = "ta-history-empty";
                empty.textContent = "No biological profiles saved.";
                container.appendChild(empty);
            }
            if ($("taApplyBioProfileButton")) $("taApplyBioProfileButton").disabled = true;
            return;
        }

        biologicalProfiles.forEach(profile => {
            if (select) {
                const option = document.createElement("option");
                option.value = profile.id;
                option.textContent = profile.name + " · " + profile.radiationMode + " · " + profile.model;
                select.appendChild(option);
            }
            if (container) {
                const row = document.createElement("div");
                row.className = "ta-base-data-item";
                const details = document.createElement("div");
                const title = document.createElement("strong");
                title.textContent = profile.name;
                const meta = document.createElement("small");
                meta.textContent = profile.radiationMode + " / " + profile.machine +
                    " / " + profile.model + " · " +
                    (profile.tissueParameters || []).length + " tissue entries";
                const warning = document.createElement("small");
                warning.textContent = "Draft · not runtime-validated · not commissioned";
                details.append(title, meta, warning);
                const remove = document.createElement("button");
                remove.type = "button";
                remove.className = "ta-button-secondary";
                remove.textContent = "Delete profile";
                remove.addEventListener("click", () => deleteBiologicalProfile(profile.id, remove));
                row.append(details, remove);
                container.appendChild(row);
            }
        });
        updateBiologicalProfileActions();
    }

    function updateBiologicalProfileActions() {
        const select = $("taBioProfileSelect");
        const button = $("taApplyBioProfileButton");
        if (button) button.disabled = !select || !select.value || biologicalProfiles.length === 0;
    }

    async function saveBiologicalProfile(button) {
        button.disabled = true;
        try {
            const tissueParameters = JSON.parse($("taBioProfileParameters").value);
            if (!Array.isArray(tissueParameters)) {
                throw new Error("Tissue parameters must be a JSON array.");
            }
            const profile = {
                name: $("taBioProfileName").value,
                radiationMode: $("taBioProfileMode").value,
                machine: "Generic",
                model: $("taBioProfileModel").value,
                tissueParameters
            };
            const payload = await requestJSON(API + "/base-data/biological-profiles", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(profile)
            });
            await refreshBaseDataManager();
            $("taBioProfileSelect").value = payload.profile.id;
            updateBiologicalProfileActions();
            managerStatus("Biological profile saved as a draft. Review values before applying them to a case.", "success");
        } catch (error) {
            managerStatus("Biological profile was not saved: " + error.message, "error");
        } finally {
            button.disabled = false;
        }
    }

    async function deleteBiologicalProfile(id, button) {
        if (button) button.disabled = true;
        try {
            await requestJSON(API + "/base-data/biological-profiles/" + encodeURIComponent(id), {
                method: "DELETE"
            });
            await refreshBaseDataManager();
            managerStatus("Biological profile deleted.", "success");
        } catch (error) {
            managerStatus("Could not delete biological profile: " + error.message, "error");
            if (button) button.disabled = false;
        }
    }

    function applyBiologicalProfile() {
        const id = $("taBioProfileSelect")?.value;
        const profile = biologicalProfiles.find(item => item.id === id);
        if (!profile) {
            managerStatus("Select a saved biological profile first.", "error");
            return;
        }
        const selectedMode = $("taPatientRadiationMode")?.value || "photons";
        if (profile.radiationMode !== selectedMode) {
            managerStatus(
                "Profile mode is " + profile.radiationMode +
                " but the imported case is set to " + selectedMode +
                ". Change the case mode before applying this profile.",
                "error"
            );
            return;
        }

        let updated = 0;
        (profile.tissueParameters || []).forEach(parameter => {
            ["alphaX", "betaX"].forEach(fieldName => {
                const input = Array.from(document.querySelectorAll("[data-tissue-field]"))
                    .find(item =>
                        item.dataset.tissueField === fieldName &&
                        item.dataset.structureName === parameter.structureName
                    );
                if (input) {
                    input.value = String(parameter[fieldName]);
                    input.dispatchEvent(new Event("input", { bubbles: true }));
                    updated += 1;
                }
            });
        });

        const reviewMessage = $("matRadRoleReviewMessage");
        if (reviewMessage) {
            reviewMessage.textContent = updated
                ? "Applied " + (updated / 2) + " matching tissue-parameter entries from " +
                    profile.name + ". Review the values and click Save structure roles."
                : "No exact structure-name matches were found for " + profile.name + ".";
        }
        managerStatus(
            updated
                ? "Applied " + (updated / 2) + " exact structure matches. Save the structure-role review to persist them."
                : "No exact structure-name matches were found.",
            updated ? "success" : "error"
        );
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
        $("taBaseDataRefreshButton")?.addEventListener("click", refreshBaseDataManager);
        $("taStageMachineButton")?.addEventListener("click", event =>
            stageMachineFile(event.currentTarget)
        );
        $("taSaveBioProfileButton")?.addEventListener("click", event =>
            saveBiologicalProfile(event.currentTarget)
        );
        $("taDeleteBioProfileButton")?.addEventListener("click", event =>
            saveBiologicalProfile(event.currentTarget)
        );
        $("taBioProfileMode")?.addEventListener("change", syncBioProfileModelOptions);
        $("taBioProfileSelect")?.addEventListener("change", updateBiologicalProfileActions);
        $("taApplyBioProfileButton")?.addEventListener("click", applyBiologicalProfile);
        syncBioProfileModelOptions();
        refreshRuns();
        refreshBaseDataManager();
    }

    init();
})();
