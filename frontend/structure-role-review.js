/*
 * Medical Math — Imported structure role review and patient-data planning.
 * Structure roles are saved as session metadata; patient plans use a working
 * copy of the native cst and never overwrite the imported patient_data.mat.
 */
(() => {
    "use strict";

    const panel = document.getElementById("matRadStructureRoleReview");
    const list = document.getElementById("matRadStructureRoleList");
    const saveButton = document.getElementById("saveMatRadStructureRoles");
    const status = document.getElementById("matRadRoleReviewStatus");
    const message = document.getElementById("matRadRoleReviewMessage");
    const runPlanButton = document.getElementById("runImportedCtPlan");
    const planStatus = document.getElementById("matRadPatientPlanStatus");
    const planSummary = document.getElementById("matRadPatientPlanSummary");

    if (!panel || !list || !saveButton || !status || !message ||
        !runPlanButton || !planStatus || !planSummary) return;

    const API_BASE = "/api/matrad/dicom/sessions";
    let activeSessionId = null;
    let activeSummary = null;
    let activeRoleReview = null;
    let activePatientPlan = null;
    let saving = false;
    let runningPlan = false;
    let restoredResultsSessionId = null;

    async function readResponse(response) {
        let payload;
        try {
            payload = await response.json();
        } catch {
            throw new Error("The backend returned an unreadable response.");
        }

        if (!response.ok || payload.status !== "success") {
            throw new Error(payload.message || "The DICOM session request failed.");
        }

        return payload;
    }

    function makeCell(className, text) {
        const node = document.createElement("div");
        node.className = className;
        node.textContent = text;
        return node;
    }

    function hasRecognizableTargetName() {
        const targets = (activeRoleReview?.roles || []).filter(
            item => String(item.role || "").toUpperCase() === "TARGET"
        );
        return targets.length > 0 && targets.every(item =>
            /ptv|ctv|gtv|target|tumou?r|boost/i.test(String(item.name || ""))
        );
    }

    function updatePlanControls() {
        const hasReviewedTarget = Boolean(
            activeSessionId &&
            activeRoleReview &&
            activeRoleReview.planningReady &&
            hasRecognizableTargetName()
        );

        runPlanButton.disabled = !hasReviewedTarget || runningPlan;

        if (!activeSessionId) {
            planStatus.textContent = "Import a CT + RTSTRUCT dataset to prepare an imported-data calculation.";
            return;
        }

        if (!activeRoleReview) {
            planStatus.textContent = "Save a structure-role review with at least one TARGET to enable this workflow.";
        } else if (!activeRoleReview.planningReady) {
            planStatus.textContent = "No TARGET structure is confirmed. Imported-data planning remains disabled.";
        } else if (!hasRecognizableTargetName()) {
            planStatus.textContent = "A TARGET name must identify a GTV, CTV, PTV, target, tumour/tumor or boost contour. Select the correct target ROI before planning.";
        } else if (activePatientPlan?.status === "completed") {
            planStatus.textContent = "Latest imported CT research calculation completed. Changing structure roles will mark these results stale.";
        } else if (activePatientPlan?.status === "stale") {
            planStatus.textContent = "Previous results are stale because the structure-role review changed. Run the imported-data calculation again.";
        } else if (activePatientPlan?.status === "failed") {
            planStatus.textContent = "The previous calculation failed: " + (activePatientPlan.message || "See the backend output.");
        } else if (runningPlan) {
            planStatus.textContent = "GNU Octave and matRad are calculating from the imported CT and reviewed structures...";
        } else {
            planStatus.textContent = "TARGET is present. Configure advanced objectives in Treatment Analysis below, then run the imported-data calculation.";
        }
    }

    function showPlanSummary(patientPlan) {
        if (!patientPlan) {
            planSummary.textContent = "";
            planSummary.hidden = true;
            return;
        }

        planSummary.textContent = JSON.stringify({
            status: patientPlan.status,
            completedAt: patientPlan.completedAt || null,
            dataset: patientPlan.dataset || null,
            plan: patientPlan.plan || null,
            resultsFile: patientPlan.resultsFile || null,
            message: patientPlan.message || patientPlan.staleReason || null
        }, null, 2);
        planSummary.hidden = false;
    }

    async function restorePlanResults(sessionId, patientPlan) {
        if (!sessionId || patientPlan?.status !== "completed" ||
            restoredResultsSessionId === sessionId) {
            return;
        }

        restoredResultsSessionId = sessionId;
        try {
            const response = await fetch(
                API_BASE + "/" + encodeURIComponent(sessionId) + "/plan/results"
            );
            const payload = await readResponse(response);
            window.medicalMathTreatmentAnalysis?.showExternalResults(
                payload.results,
                "Imported CT + RTSTRUCT research plan"
            );
        } catch (error) {
            planStatus.textContent = "The saved patient-plan metadata exists, but its result file could not be loaded: " + error.message;
            restoredResultsSessionId = null;
        }
    }

    function normalizeStructures(value) {
        // The DICOM import API historically returned a single ROI as an object,
        // while multi-ROI imports return an array. Normalize both shapes so a
        // valid one-structure case is not incorrectly treated as empty.
        if (Array.isArray(value)) {
            return value.filter(item => item && typeof item === "object");
        }
        if (value && typeof value === "object") {
            return [value];
        }
        return [];
    }

    function render(summary, roleReview, sessionId, patientPlan = null) {
        activeSessionId = sessionId || null;
        activeSummary = summary || null;
        activeRoleReview = roleReview || null;
        activePatientPlan = patientPlan || null;
        list.replaceChildren();

        const structures = normalizeStructures(summary?.structures);

        if (!sessionId || !structures.length) {
            panel.hidden = true;
            updatePlanControls();
            return;
        }

        panel.hidden = false;

        const savedRoles = new Map(
            (Array.isArray(roleReview?.roles) ? roleReview.roles : [])
                .map(item => [item.name, item])
        );

        structures.forEach((structure, index) => {
            const row = document.createElement("article");
            row.className = "matrad-role-row";

            const identity = document.createElement("div");
            identity.className = "matrad-role-identity";
            identity.appendChild(makeCell(
                "matrad-role-name",
                structure.name || ("Structure " + (index + 1))
            ));
            identity.appendChild(makeCell(
                "matrad-role-inferred",
                "matRad inferred: " + String(structure.type || "Unclassified")
            ));

            if (Number.isFinite(Number(structure.volumeMl))) {
                identity.appendChild(makeCell(
                    "matrad-role-volume",
                    Number(structure.volumeMl).toFixed(2) + " mL"
                ));
            }

            const selectLabel = document.createElement("label");
            selectLabel.className = "matrad-role-select-label";
            const caption = document.createElement("span");
            caption.textContent = "Reviewed role";

            const select = document.createElement("select");
            select.className = "matrad-role-select";
            select.dataset.structureName = String(structure.name || "");

            [
                ["", "Select role"],
                ["TARGET", "TARGET"],
                ["OAR", "OAR"],
                ["IGNORE", "Ignore for planning"]
            ].forEach(([value, label]) => {
                const option = document.createElement("option");
                option.value = value;
                option.textContent = label;
                select.appendChild(option);
            });

            const savedStructure = savedRoles.get(structure.name) || null;
            const savedRole = savedStructure?.role || "";
            const inferredRole = ["TARGET", "OAR"].includes(String(structure.type || "").toUpperCase())
                ? String(structure.type).toUpperCase()
                : "";
            select.value = savedRole || inferredRole;

            selectLabel.append(caption, select);

            const tissueFields = document.createElement("div");
            tissueFields.className = "matrad-role-tissue-fields";
            [
                ["alphaX", "AlphaX"],
                ["betaX", "BetaX"]
            ].forEach(([fieldName, labelText]) => {
                const fieldLabel = document.createElement("label");
                fieldLabel.className = "matrad-role-tissue-field";
                const fieldCaption = document.createElement("span");
                fieldCaption.textContent = labelText;
                const input = document.createElement("input");
                input.type = "number";
                input.min = "0.000001";
                input.max = "100";
                input.step = "any";
                input.inputMode = "decimal";
                input.dataset.tissueField = fieldName;
                input.dataset.structureName = String(structure.name || "");
                const savedValue = savedStructure?.[fieldName] ??
                    structure[fieldName] ?? "";
                input.value = savedValue === null ? "" : String(savedValue);
                fieldLabel.append(fieldCaption, input);
                tissueFields.appendChild(fieldLabel);
            });

            row.append(identity, selectLabel, tissueFields);
            list.appendChild(row);
        });

        syncPatientRadiationModeControls();
        saveButton.disabled = false;

        if (roleReview) {
            status.textContent = roleReview.planningReady
                ? "Roles saved · TARGET present"
                : "Roles saved · TARGET required";
            status.dataset.state = roleReview.planningReady ? "reviewed" : "incomplete";
            message.textContent = roleReview.notice || "";
        } else {
            status.textContent = "Review required";
            status.dataset.state = "pending";
            message.textContent =
                "The displayed roles are matRad's initial name-based suggestions. Confirm every structure and save the review.";
        }

        showPlanSummary(patientPlan);
        updatePlanControls();
        restorePlanResults(sessionId, patientPlan);
    }

    async function save() {
        if (saving || !activeSessionId || !activeSummary) return;

        const selects = Array.from(list.querySelectorAll(".matrad-role-select"));
        const roles = selects.map(select => {
            const row = select.closest(".matrad-role-row");
            const readParameter = name => {
                const field = row.querySelector(
                    '[data-tissue-field="' + name + '"]'
                );
                return field && field.value.trim() !== ""
                    ? Number(field.value)
                    : null;
            };
            return {
                name: select.dataset.structureName,
                role: select.value,
                alphaX: readParameter("alphaX"),
                betaX: readParameter("betaX")
            };
        });

        if (roles.some(item => !item.name || !item.role)) {
            message.textContent = "Select TARGET, OAR or Ignore for every imported structure.";
            status.textContent = "Review incomplete";
            status.dataset.state = "incomplete";
            return;
        }

        const invalidTissue = roles.find(item => {
            const hasAlpha = item.alphaX !== null;
            const hasBeta = item.betaX !== null;
            return hasAlpha !== hasBeta ||
                (hasAlpha && (!Number.isFinite(item.alphaX) || item.alphaX <= 0 || item.alphaX > 100)) ||
                (hasBeta && (!Number.isFinite(item.betaX) || item.betaX <= 0 || item.betaX > 100));
        });
        if (invalidTissue) {
            message.textContent = "Enter both AlphaX and BetaX between 0.000001 and 100 for " + invalidTissue.name + ", or leave both blank.";
            status.textContent = "Tissue parameters invalid";
            status.dataset.state = "incomplete";
            return;
        }

        saving = true;
        saveButton.disabled = true;
        saveButton.textContent = "Saving roles...";
        message.textContent = "Saving reviewed structure roles to the local import session...";

        try {
            const response = await fetch(
                API_BASE + "/" + encodeURIComponent(activeSessionId) + "/roles",
                {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ roles })
                }
            );

            const payload = await readResponse(response);
            restoredResultsSessionId = null;
            render(
                payload.summary,
                payload.roleReview,
                activeSessionId,
                payload.patientPlan || null
            );
        } catch (error) {
            message.textContent = error.message;
            status.textContent = "Could not save";
            status.dataset.state = "error";
        } finally {
            saving = false;
            saveButton.disabled = false;
            saveButton.textContent = "Save structure roles";
        }
    }

    async function runImportedPlan() {
        if (runningPlan || !activeSessionId || !activeRoleReview?.planningReady) return;

        const analysis = window.medicalMathTreatmentAnalysis;
        if (!analysis || typeof analysis.getPlanningConfig !== "function") {
            planStatus.textContent = "The Treatment Analysis planning controls are not available. Reload the application and try again.";
            return;
        }

        let config;
        try {
            config = analysis.getPlanningConfig();
        } catch (error) {
            planStatus.textContent = error.message;
            return;
        }

        if (!Array.isArray(config.objectiveDefinitions) ||
            config.objectiveDefinitions.length === 0) {
            planStatus.textContent = "Add advanced structure objectives in Treatment Analysis. Every TARGET needs at least one target-directed objective.";
            return;
        }
        if (!Array.isArray(config.constraintDefinitions)) {
            planStatus.textContent = "The hard dose-constraint configuration is unavailable. Reload the application and try again.";
            return;
        }

        const readSyntheticNumber = (id, fallback) => {
            const field = document.getElementById(id);
            const value = field ? Number(field.value) : fallback;
            return Number.isFinite(value) ? value : fallback;
        };
        const radiationMode =
            document.getElementById("taPatientRadiationMode")?.value || "photons";
        const particleMode = radiationMode === "protons" || radiationMode === "carbon";
        config.radiationMode = radiationMode;
        config.machine = "Generic";
        config.longitudinalSpotSpacingMm = readSyntheticNumber(
            "taPatientLongitudinalSpotSpacing",
            5
        );
        if (particleMode) {
            config.runSequencing = false;
            config.runDAO = false;
        }
        config.bioModel = document.getElementById("taPatientBioModel")?.value || "none";
        config.optimizationQuantity =
            document.getElementById("taPatientOptimizationQuantity")?.value || "physicalDose";
        config.syntheticMotion = {
            enabled: Boolean(document.getElementById("taSyntheticFourDEnabled")?.checked),
            phaseCount: readSyntheticNumber("taSyntheticFourDPhases", 5),
            motionPeriodSeconds: readSyntheticNumber("taSyntheticFourDPeriod", 2.5),
            amplitudeMmXYZ: [
                readSyntheticNumber("taSyntheticFourDAmplitudeX", 5),
                readSyntheticNumber("taSyntheticFourDAmplitudeY", 0),
                readSyntheticNumber("taSyntheticFourDAmplitudeZ", 0)
            ]
        };

        runningPlan = true;
        runPlanButton.disabled = true;
        const originalLabel = runPlanButton.textContent;
        runPlanButton.textContent = "Running imported CT plan...";
        updatePlanControls();

        try {
            const response = await fetch(
                API_BASE + "/" + encodeURIComponent(activeSessionId) + "/plan",
                {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ config })
                }
            );
            const payload = await readResponse(response);

            activePatientPlan = payload.patientPlan || null;
            showPlanSummary(activePatientPlan);
            if (payload.results) {
                window.medicalMathTreatmentAnalysis?.showExternalResults(
                    payload.results,
                    "Imported CT + RTSTRUCT research plan"
                );
            }

            planStatus.textContent = payload.message ||
                "Imported CT research calculation completed.";
        } catch (error) {
            planStatus.textContent = "Imported CT calculation failed: " + error.message;
        } finally {
            runningPlan = false;
            runPlanButton.textContent = originalLabel;
            updatePlanControls();
        }
    }

    function clear() {
        activeSessionId = null;
        activeSummary = null;
        activeRoleReview = null;
        activePatientPlan = null;
        saving = false;
        runningPlan = false;
        restoredResultsSessionId = null;
        list.replaceChildren();
        panel.hidden = true;
        message.textContent = "";
        planSummary.textContent = "";
        planSummary.hidden = true;
        updatePlanControls();
    }

    const patientRadiationMode = document.getElementById("taPatientRadiationMode");
    const longitudinalSpotSpacing = document.getElementById("taPatientLongitudinalSpotSpacing");
    const syntheticFourDToggle = document.getElementById("taSyntheticFourDEnabled");
    const patientBioModel = document.getElementById("taPatientBioModel");
    const patientOptimizationQuantity = document.getElementById("taPatientOptimizationQuantity");
    const patientBioModelStatus = document.getElementById("taPatientBioModelStatus");
    let biologicalInventoryPromise = null;

    async function getBiologicalInventory() {
        if (!biologicalInventoryPromise) {
            biologicalInventoryPromise = fetch("/api/matrad/resources")
                .then(async response => {
                    const payload = await readResponse(response);
                    return payload.resources || {};
                })
                .catch(error => {
                    biologicalInventoryPromise = null;
                    throw error;
                });
        }
        return biologicalInventoryPromise;
    }

    function photonTissueParametersAvailable() {
        const roleSelects = Array.from(list.querySelectorAll(".matrad-role-select"));
        const required = roleSelects.filter(select =>
            ["TARGET", "OAR"].includes(String(select.value).toUpperCase())
        );
        if (!required.length) return false;

        return required.every(select => {
            const structureName = select.dataset.structureName;
            const alpha = Array.from(list.querySelectorAll("[data-tissue-field]")).find(field =>
                field.dataset.structureName === structureName &&
                field.dataset.tissueField === "alphaX"
            );
            const beta = Array.from(list.querySelectorAll("[data-tissue-field]")).find(field =>
                field.dataset.structureName === structureName &&
                field.dataset.tissueField === "betaX"
            );
            const alphaValue = Number(alpha?.value);
            const betaValue = Number(beta?.value);
            return Number.isFinite(alphaValue) && alphaValue > 0 && alphaValue <= 100 &&
                Number.isFinite(betaValue) && betaValue > 0 && betaValue <= 100;
        });
    }

    function syncOptimizationQuantityAvailability(mode, modelName) {
        if (!patientOptimizationQuantity) return;
        const photonLqReady = mode === "photons" && photonTissueParametersAvailable();
        Array.from(patientOptimizationQuantity.options).forEach(option => {
            if (option.value === "physicalDose") {
                option.disabled = false;
                return;
            }
            if (mode === "photons") {
                option.disabled = !photonLqReady ||
                    !["effect", "BED"].includes(option.value);
                return;
            }
            option.disabled = !modelName || modelName === "none";
        });

        const selected = patientOptimizationQuantity.selectedOptions?.[0];
        if (selected?.disabled) patientOptimizationQuantity.value = "physicalDose";
    }

    async function syncPatientRadiationModeControls() {
        const mode = patientRadiationMode?.value || "photons";
        const isParticle = ["protons", "carbon"].includes(mode);
        if (longitudinalSpotSpacing) longitudinalSpotSpacing.disabled = !isParticle;
        if (syntheticFourDToggle) {
            syntheticFourDToggle.disabled = isParticle;
            if (isParticle) syntheticFourDToggle.checked = false;
        }

        if (!patientBioModel) return;
        const selectedModel = patientBioModel.value || "none";
        Array.from(patientBioModel.options).forEach(option => {
            const optionMode = option.value === "MCN" || option.value === "WED" || option.value === "CAR"
                ? "protons"
                : option.value === "LEM" || option.value === "MKM"
                    ? "carbon"
                    : "none";
            option.hidden = option.value !== "none" && optionMode !== mode;
            option.disabled = option.hidden;
        });

        if (mode === "photons") {
            patientBioModel.value = "none";
            syncOptimizationQuantityAvailability("photons", "none");
            if (patientBioModelStatus) {
                patientBioModelStatus.textContent =
                    "Photon LQ optimization uses the reviewed per-structure AlphaX/BetaX values. RBE is the photon reference (1.0); this is not a variable-RBE photon model.";
            }
            return;
        }

        if (patientBioModelStatus) {
            patientBioModelStatus.textContent =
                "Checking the installed matRad machine file and biological model requirements…";
        }
        patientBioModel.disabled = true;
        try {
            const resources = await getBiologicalInventory();
            const modality = mode === "carbon" ? "carbon" : "protons";
            const machine = (resources.physicalBaseData?.availableMachineFiles || []).find(entry =>
                entry.modality === modality && entry.machine === "Generic" && entry.loadable === true
            );
            const compatible = new Set(machine?.availableBiologicalModels || []);
            Array.from(patientBioModel.options).forEach(option => {
                const optionMode = option.value === "MCN" || option.value === "WED" || option.value === "CAR"
                    ? "protons"
                    : option.value === "LEM" || option.value === "MKM"
                        ? "carbon"
                        : "none";
                const modeMatch = option.value === "none" || optionMode === mode;
                const available = option.value === "none" || compatible.has(option.value);
                option.hidden = !modeMatch || !available;
                option.disabled = !modeMatch || !available;
            });

            const currentStillAvailable = Array.from(patientBioModel.options)
                .some(option => option.value === patientBioModel.value && !option.disabled && !option.hidden);
            if (!currentStillAvailable) patientBioModel.value = "none";

            if (patientBioModelStatus) {
                patientBioModelStatus.textContent = machine
                    ? "Compatible models are filtered using the installed Generic " + mode +
                        " machine file and its available quantities. Choose a model to calculate RBE/effect/alpha/beta outputs; choose Physical dose to keep optimization physical."
                    : "The Generic " + mode + " machine file is not loadable. Biological models are unavailable; physical-dose mode may still be tested separately.";
            }
        } catch (error) {
            Array.from(patientBioModel.options).forEach(option => {
                if (option.value !== "none") {
                    option.disabled = true;
                    option.hidden = true;
                }
            });
            patientBioModel.value = "none";
            if (patientBioModelStatus) {
                patientBioModelStatus.textContent =
                    "Could not query matRad resource compatibility: " + error.message +
                    ". Reload after the backend is running.";
            }
        } finally {
            patientBioModel.disabled = false;
        }

        syncOptimizationQuantityAvailability(mode, patientBioModel.value);
    }

    patientRadiationMode?.addEventListener("change", syncPatientRadiationModeControls);
    patientBioModel?.addEventListener("change", () => {
        const mode = patientRadiationMode?.value || "photons";
        syncOptimizationQuantityAvailability(mode, patientBioModel.value);
    });
    list.addEventListener("input", event => {
        if (event.target?.matches?.("[data-tissue-field]")) {
            const mode = patientRadiationMode?.value || "photons";
            syncOptimizationQuantityAvailability(mode, patientBioModel?.value || "none");
        }
    });
    list.addEventListener("change", event => {
        if (event.target?.matches?.(".matrad-role-select")) {
            const mode = patientRadiationMode?.value || "photons";
            syncOptimizationQuantityAvailability(mode, patientBioModel?.value || "none");
        }
    });
    syncPatientRadiationModeControls();

    saveButton.addEventListener("click", save);
    runPlanButton.addEventListener("click", runImportedPlan);

    window.medicalMathStructureRoleReview = {
        render,
        clear
    };
})();
