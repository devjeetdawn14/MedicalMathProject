/*
 * Medical Math patient-case structure profile and photon research planning UI.
 * Explicit role assignment is required; no clinical prescriptions are supplied.
 */
(() => {
    "use strict";

    const API = "http://localhost:5000/api/matrad/dicom";
    const $ = id => document.getElementById(id);

    const panel = $("patientStructureProfile");
    const tableHost = $("patientStructureRoleTable");
    const warning = $("patientStructureWarning");
    const saveButton = $("savePatientStructureProfile");
    const runButton = $("runPatientPlan");
    const resultBox = $("patientPlanResult");

    if (!panel || !tableHost || !saveButton || !runButton) return;

    let sessionId = null;
    let summary = null;
    let savedProfile = null;
    let busy = false;
    let profileDirty = true;
    let executionPollTimer = null;
    let executionPollBusy = false;

    function setMessage(message, kind = "") {
        if (!warning) return;
        warning.textContent = message;
        warning.dataset.kind = kind;
    }

    function updateActionButtons() {
        saveButton.disabled = busy || !sessionId;
        runButton.disabled = busy || !savedProfile ||
            !hasNamedTargetProfile(savedProfile) ||
            !hasOarObjectiveOrConstraint(savedProfile) ||
            profileDirty;
    }

    function markProfileDirty(resetConfirmation = true) {
        if (busy) return;
        profileDirty = true;
        if (resetConfirmation && $("patientProfileReviewed")) {
            $("patientProfileReviewed").checked = false;
        }
        updateActionButtons();
        setMessage(
            "The structure profile has unsaved changes. Save the reviewed roles and objective/constraint settings before running the plan.",
            "loading"
        );
    }

    async function parseResponse(response) {
        let payload;
        try {
            payload = await response.json();
        } catch {
            throw new Error("The local planning API returned an unreadable response.");
        }
        if (!response.ok || payload.status !== "success") {
            throw new Error(payload.message || "The local planning API request failed.");
        }
        return payload;
    }

    function isLikelyTargetName(name) {
        return /(^|[^a-z])(ptv|ctv|gtv|target|tumou?r|boost)([^a-z]|$)/i.test(String(name || ""));
    }

    function hasNamedTargetProfile(profile) {
        return Boolean(profile?.structures?.some(item =>
            item.role === "TARGET" && isLikelyTargetName(item.name)
        ));
    }

    function hasOarObjectiveOrConstraint(profile) {
        return Boolean(profile?.structures?.some(item =>
            item.role === "OAR" &&
            (item.objectiveType !== "none" || item.constraintType !== "none")
        ));
    }

    function getSavedStructure(name) {
        return savedProfile?.structures?.find(item => item.name === name) || null;
    }

    function createInput(type, value, min, max, step, label) {
        const input = document.createElement("input");
        input.type = type;
        if (value !== null && value !== undefined) input.value = String(value);
        if (min !== undefined) input.min = String(min);
        if (max !== undefined) input.max = String(max);
        if (step !== undefined) input.step = String(step);
        input.setAttribute("aria-label", label);
        return input;
    }

    function createSelect(options, selected, label) {
        const select = document.createElement("select");
        select.setAttribute("aria-label", label);
        for (const entry of options) {
            const option = document.createElement("option");
            option.value = entry.value;
            option.textContent = entry.label;
            select.appendChild(option);
        }
        select.value = selected;
        return select;
    }

    function renderProfile() {
        if (!summary || !Array.isArray(summary.structures)) return;

        panel.hidden = false;
        tableHost.replaceChildren();

        const tableWrap = document.createElement("div");
        tableWrap.className = "patient-plan-table-wrap";

        const table = document.createElement("table");
        table.className = "patient-plan-table";

        const header = document.createElement("tr");
        [
            "Structure / volume",
            "Role",
            "αX (Gy⁻¹)",
            "βX (Gy⁻²)",
            "Objective",
            "Dose (Gy/fraction)",
            "Penalty",
            "EUD exponent",
            "Dose constraint",
            "Constraint dose"
        ].forEach(label => {
            const th = document.createElement("th");
            th.textContent = label;
            header.appendChild(th);
        });

        const thead = document.createElement("thead");
        thead.appendChild(header);
        table.appendChild(thead);

        const tbody = document.createElement("tbody");

        for (const structure of summary.structures) {
            const saved = getSavedStructure(structure.name);
            const row = document.createElement("tr");

            const nameCell = document.createElement("td");
            nameCell.textContent =
                structure.name + " · " +
                Number(structure.volumeMl || 0).toFixed(2) + " mL";

            const roleCell = document.createElement("td");
            const role = createSelect([
                {value:"ANATOMY",label:"Anatomy only"},
                {value:"TARGET",label:"Target"},
                {value:"OAR",label:"OAR"}
            ], saved?.role || "ANATOMY", "Role for " + structure.name);
            role.dataset.field = "role";
            roleCell.appendChild(role);

            const alphaCell = document.createElement("td");
            const alpha = createInput(
                "number", saved?.alphaX ?? structure.alphaX ?? 0.1,
                0.000001, 100, "any", "Alpha X for " + structure.name
            );
            alpha.dataset.field = "alphaX";
            alphaCell.appendChild(alpha);

            const betaCell = document.createElement("td");
            const beta = createInput(
                "number", saved?.betaX ?? structure.betaX ?? 0.05,
                0.000001, 100, "any", "Beta X for " + structure.name
            );
            beta.dataset.field = "betaX";
            betaCell.appendChild(beta);

            const objectiveCell = document.createElement("td");
            const objective = createSelect([
                {value:"none",label:"No objective"},
                {value:"squaredDeviation",label:"Squared deviation (target)"},
                {value:"squaredUnderdosing",label:"Squared underdosing (target)"},
                {value:"squaredOverdosing",label:"Squared overdosing"},
                {value:"meanDose",label:"Mean dose"},
                {value:"eud",label:"EUD"}
            ], saved?.objectiveType || "none", "Objective for " + structure.name);
            objective.dataset.field = "objectiveType";
            objectiveCell.appendChild(objective);

            const doseCell = document.createElement("td");
            const dose = createInput(
                "number", saved?.doseGyPerFraction ?? "",
                0.01, 100, "any", "Objective dose per fraction for " + structure.name
            );
            dose.dataset.field = "doseGyPerFraction";
            doseCell.appendChild(dose);

            const penaltyCell = document.createElement("td");
            const penalty = createInput(
                "number", saved?.penalty ?? "",
                0.001, 100000, "any", "Objective penalty for " + structure.name
            );
            penalty.dataset.field = "penalty";
            penaltyCell.appendChild(penalty);

            const exponentCell = document.createElement("td");
            const exponent = createInput(
                "number", saved?.eudExponent ?? 3.5,
                0.1, 20, "any", "EUD exponent for " + structure.name
            );
            exponent.dataset.field = "eudExponent";
            exponentCell.appendChild(exponent);

            const constraintCell = document.createElement("td");
            const constraint = createSelect([
                {value:"none",label:"No constraint"},
                {value:"minDose",label:"Minimum dose (target)"},
                {value:"maxDose",label:"Maximum dose (OAR)"},
                {value:"maxMeanDose",label:"Maximum mean dose (OAR)"}
            ], saved?.constraintType || "none", "Dose constraint for " + structure.name);
            constraint.dataset.field = "constraintType";
            constraintCell.appendChild(constraint);

            const constraintDoseCell = document.createElement("td");
            const constraintDose = createInput(
                "number", saved?.constraintDoseGyPerFraction ?? "",
                0.01, 100, "any", "Constraint dose per fraction for " + structure.name
            );
            constraintDose.dataset.field = "constraintDoseGyPerFraction";
            constraintDoseCell.appendChild(constraintDose);

            row.addEventListener("input", markProfileDirty);
            row.addEventListener("change", () => {
                updateRowControls(row);
                markProfileDirty();
            });

            row.dataset.structureName = structure.name;
            row.append(
                nameCell, roleCell, alphaCell, betaCell,
                objectiveCell, doseCell, penaltyCell, exponentCell,
                constraintCell, constraintDoseCell
            );
            tbody.appendChild(row);
            updateRowControls(row);
        }

        table.appendChild(tbody);
        tableWrap.appendChild(table);
        tableHost.appendChild(tableWrap);

        const hasNamedTarget = summary.structures.some(item => isLikelyTargetName(item.name));
        if (!hasNamedTarget) {
            setMessage(
                "No contour name indicates a GTV, CTV, PTV, target, tumour or boost in this dataset. The current LCTSC case contains normal anatomy only; do not relabel a lung, heart, oesophagus or spinal cord as a tumour target. Import a separate research case with a real target contour before patient-case planning.",
                "warning"
            );
        } else {
            setMessage(
                "Review every role. A target name is only a screening clue; confirm it is genuinely the intended research target contour. Enter objective doses and penalties from your approved research protocol.",
                "warning"
            );
        }

        profileDirty = !savedProfile;
        if ($("patientProfileReviewed")) {
            $("patientProfileReviewed").checked = Boolean(savedProfile?.reviewedAt);
            $("patientProfileReviewed").disabled = busy;
        }
        updateActionButtons();
    }

    function updateRowControls(row) {
        const role = row.querySelector('[data-field="role"]').value;
        const objective = row.querySelector('[data-field="objectiveType"]');
        const dose = row.querySelector('[data-field="doseGyPerFraction"]');
        const penalty = row.querySelector('[data-field="penalty"]');
        const exponent = row.querySelector('[data-field="eudExponent"]');
        const constraint = row.querySelector('[data-field="constraintType"]');
        const constraintDose = row.querySelector('[data-field="constraintDoseGyPerFraction"]');

        const targetObjectiveValues = ["squaredDeviation", "squaredUnderdosing"];
        const oarObjectiveValues = ["none", "squaredOverdosing", "meanDose", "eud"];

        [...objective.options].forEach(option => {
            option.disabled = role === "TARGET"
                ? !targetObjectiveValues.includes(option.value)
                : role === "OAR"
                    ? !oarObjectiveValues.includes(option.value)
                    : option.value !== "none";
        });

        if (role === "TARGET") {
            objective.disabled = false;
            if (!targetObjectiveValues.includes(objective.value)) {
                objective.value = "squaredDeviation";
            }
        } else if (role === "ANATOMY") {
            objective.value = "none";
            objective.disabled = true;
        } else {
            objective.disabled = false;
            if (!oarObjectiveValues.includes(objective.value)) {
                objective.value = "none";
            }
        }

        const requiresDose = objective.value !== "none";
        dose.disabled = !requiresDose;
        penalty.disabled = !requiresDose;
        exponent.disabled = objective.value !== "eud";

        const allowedConstraints = role === "TARGET"
            ? ["none", "minDose"]
            : role === "OAR"
                ? ["none", "maxDose", "maxMeanDose"]
                : ["none"];

        [...constraint.options].forEach(option => {
            option.disabled = !allowedConstraints.includes(option.value);
        });
        if (!allowedConstraints.includes(constraint.value)) {
            constraint.value = "none";
        }
        constraint.disabled = role === "ANATOMY";
        constraintDose.disabled = constraint.value === "none" || role === "ANATOMY";
    }

    function collectProfile() {
        const rows = [...tableHost.querySelectorAll("tbody tr")];
        return rows.map(row => {
            const value = field => row.querySelector('[data-field="' + field + '"]')?.value;
            const role = value("role");
            const objectiveType = value("objectiveType");

            return {
                name: row.dataset.structureName,
                role,
                alphaX: Number(value("alphaX")),
                betaX: Number(value("betaX")),
                objectiveType,
                doseGyPerFraction: objectiveType === "none"
                    ? null : Number(value("doseGyPerFraction")),
                penalty: objectiveType === "none"
                    ? null : Number(value("penalty")),
                eudExponent: objectiveType === "eud"
                    ? Number(value("eudExponent")) : null,
                constraintType: value("constraintType"),
                constraintDoseGyPerFraction: value("constraintType") === "none"
                    ? null : Number(value("constraintDoseGyPerFraction"))
            };
        });
    }

    function parseAngles(id, label) {
        const raw = $(id)?.value || "";
        if (!raw.trim()) {
            throw new Error(label + " are required. Enter one angle per beam.");
        }

        const values = raw.split(",").map(value => Number(value.trim()));
        if (!values.length || values.length > 12 ||
            values.some(value => !Number.isFinite(value) || value < -360 || value > 360)) {
            throw new Error(label + " must contain 1–12 comma-separated angles between -360 and 360 degrees.");
        }
        return values;
    }

    function collectPlanConfig() {
        const gantryAngles = parseAngles("patientPlanGantry", "Gantry angles");
        const couchAngles = parseAngles("patientPlanCouch", "Couch angles");

        if (gantryAngles.length !== couchAngles.length) {
            throw new Error("Gantry and couch angle lists must contain the same number of values.");
        }
        if (new Set(gantryAngles).size !== gantryAngles.length) {
            throw new Error("Gantry angles cannot contain duplicates.");
        }

        const config = {
            numOfFractions: Number($("patientPlanFractions").value),
            beamletWidthMm: Number($("patientPlanBeamlet").value),
            doseGridResolutionMm: Number($("patientPlanGrid").value),
            maxIterations: Number($("patientPlanMaxIterations").value),
            convergenceTolerance: Number($("patientPlanTolerance").value),
            gantryAngles,
            couchAngles,
            runSequencing: $("patientPlanSequencing").checked
        };

        if (!Number.isInteger(config.numOfFractions) ||
            config.numOfFractions < 1 || config.numOfFractions > 100) {
            throw new Error("Fractions must be an integer from 1 to 100.");
        }
        for (const [key, label] of [
            ["beamletWidthMm","Beamlet width"],
            ["doseGridResolutionMm","Dose-grid resolution"]
        ]) {
            if (!Number.isFinite(config[key]) || config[key] < 1 || config[key] > 20) {
                throw new Error(label + " must be between 1 and 20 mm.");
            }
        }
        if (!Number.isInteger(config.maxIterations) ||
            config.maxIterations < 1 || config.maxIterations > 5000) {
            throw new Error("Maximum IPOPT iterations must be an integer from 1 to 5000.");
        }
        if (!Number.isFinite(config.convergenceTolerance) ||
            config.convergenceTolerance < 1e-12 ||
            config.convergenceTolerance > 1e-2) {
            throw new Error("IPOPT convergence tolerance must be between 1e-12 and 1e-2.");
        }
        return config;
    }

    async function saveProfile() {
        if (!sessionId) return;
        if (!$("patientProfileReviewed")?.checked) {
            throw new Error("Confirm that you reviewed the CT/RTSTRUCT masks and structure-role assignments before saving.");
        }
        const structures = collectProfile();

        const response = await fetch(
            API + "/sessions/" + encodeURIComponent(sessionId) + "/structure-profile",
            {
                method: "PUT",
                headers: {"Content-Type":"application/json"},
                body: JSON.stringify({
                    structures,
                    confirmedReview: true
                })
            }
        );
        const payload = await parseResponse(response);
        savedProfile = payload.structureProfile;
        profileDirty = false;
        if (!hasNamedTargetProfile(savedProfile)) {
            setMessage(
                "Structure profile saved for anatomy/OAR review. No target-like ROI is present, so patient optimization remains disabled.",
                "warning"
            );
        } else if (!hasOarObjectiveOrConstraint(savedProfile)) {
            setMessage(
                "Structure profile saved. Add at least one OAR objective or dose constraint before running the research calculation.",
                "warning"
            );
        } else {
            setMessage(
                "Structure profile saved. Review the objective and constraint values before running a research calculation.",
                "success"
            );
        }
        updateActionButtons();
    }

    async function runPlan() {
        if (!sessionId || !savedProfile || busy) return;
        if (!hasNamedTargetProfile(savedProfile)) {
            throw new Error("Patient planning is disabled because this dataset has no identified GTV/CTV/PTV/target/tumour contour.");
        }
        if (!hasOarObjectiveOrConstraint(savedProfile)) {
            throw new Error("Configure at least one OAR dose objective or dose constraint before running the patient plan.");
        }
        if (profileDirty) {
            throw new Error("Save the modified structure profile before running the patient plan.");
        }

        const config = collectPlanConfig();
        busy = true;
        saveButton.disabled = true;
        runButton.disabled = true;
        runButton.textContent = "Running patient photon plan...";
        resultBox.hidden = true;

        try {
            setMessage(
                "GNU Octave and matRad are calculating this imported case. This can take several minutes; keep the backend terminal open.",
                "loading"
            );
            startExecutionProgressPolling();

            const response = await fetch(
                API + "/sessions/" + encodeURIComponent(sessionId) + "/plan",
                {
                    method: "POST",
                    headers: {"Content-Type":"application/json"},
                    body: JSON.stringify(config)
                }
            );
            const payload = await parseResponse(response);

            resultBox.textContent = JSON.stringify({
                plan: payload.results?.plan,
                provenance: payload.results?.provenance,
                dose: payload.results?.dose,
                structures: payload.results?.structures
            }, null, 2);
            resultBox.hidden = false;

            if (typeof window.medicalMathUseTreatmentResults === "function") {
                window.medicalMathUseTreatmentResults(payload.results);
            }

            setMessage(
                "Patient-case photon research calculation completed. Review the DVH and dose metrics in Treatment Analysis. These results are not clinically validated.",
                "success"
            );
        } catch (error) {
            console.error("Patient photon planning failed:", error);
            setMessage(error.message, "error");
        } finally {
            stopExecutionProgressPolling();
            busy = false;
            saveButton.disabled = false;
            updateActionButtons();
            runButton.textContent = "Run patient photon research plan";
        }
    }

    async function restoreSession() {
        let storedId = window.medicalMathMatRadDicomSessionId;
        try {
            storedId = storedId || localStorage.getItem("medicalMathMatRadDicomSessionId");
        } catch (error) {
            console.warn("Could not access the saved local DICOM session ID.", error);
        }
        if (!storedId || !/^[0-9a-f-]{36}$/i.test(storedId)) return;

        sessionId = storedId;
        try {
            const response = await fetch(API + "/sessions/" + encodeURIComponent(sessionId));
            const payload = await parseResponse(response);
            summary = payload.summary;
            savedProfile = payload.structureProfile;
            renderProfile();

            if (savedProfile) {
                setMessage(
                    "Saved structure profile restored. Review it before starting another research calculation.",
                    "success"
                );
            }

            if (payload.planStatus === "running") {
                setMessage(
                    "A patient-case calculation is still running in the backend. Progress will be restored below.",
                    "loading"
                );
                startExecutionProgressPolling(true);
            }

            if (payload.planResults &&
                typeof window.medicalMathUseTreatmentResults === "function") {
                window.medicalMathUseTreatmentResults(payload.planResults);
                resultBox.textContent = JSON.stringify({
                    plan: payload.planResults.plan,
                    dose: payload.planResults.dose,
                    provenance: payload.planResults.provenance
                }, null, 2);
                resultBox.hidden = false;
            } else if (payload.lastPlan) {
                resultBox.textContent = JSON.stringify(payload.lastPlan, null, 2);
                resultBox.hidden = false;
            }
        } catch (error) {
            console.warn("Could not restore patient planning session.", error);
        }
    }

    function activateSession(detail) {
        stopExecutionProgressPolling();
        sessionId = detail.sessionId;
        summary = detail.summary;
        savedProfile = detail.structureProfile || null;
        profileDirty = !savedProfile;
        resultBox.hidden = true;
        resultBox.textContent = "";
        renderProfile();

        if (detail.planResults) {
            if (typeof window.medicalMathUseTreatmentResults === "function") {
                window.medicalMathUseTreatmentResults(detail.planResults);
            }
            resultBox.textContent = JSON.stringify({
                plan: detail.planResults.plan,
                dose: detail.planResults.dose,
                provenance: detail.planResults.provenance
            }, null, 2);
            resultBox.hidden = false;
        } else if (detail.lastPlan) {
            resultBox.textContent = JSON.stringify(detail.lastPlan, null, 2);
            resultBox.hidden = false;
        }

        if (savedProfile) {
            setMessage(
                "Saved structure profile loaded for this research case. Review it before editing or running another calculation.",
                "success"
            );
        } else {
            setMessage(
                "This saved case has no structure profile yet. Review and assign every imported structure before planning.",
                "warning"
            );
        }

        if (detail.planStatus === "running") {
            startExecutionProgressPolling(true);
        }
        updateActionButtons();
    }

    function clearPatientPlanningSession() {
        stopExecutionProgressPolling();
        sessionId = null;
        summary = null;
        savedProfile = null;
        profileDirty = true;
        panel.hidden = true;
        tableHost.replaceChildren();
        resultBox.hidden = true;
        resultBox.textContent = "";
        updateActionButtons();
    }

    function startExecutionProgressPolling(recoverExisting = false) {
        stopExecutionProgressPolling();
        let elapsedWithoutActive = 0;

        executionPollTimer = window.setInterval(async () => {
            if (executionPollBusy) return;
            executionPollBusy = true;
            try {
                const progressResponse = await fetch("http://localhost:5000/api/matrad/progress");
                const progress = await parseResponse(progressResponse);
                const execution = progress.execution || {};

                if (execution.active) {
                    elapsedWithoutActive = 0;
                    const seconds = Math.round(Number(execution.elapsedMs || 0) / 1000);
                    setMessage(
                        "matRad " + execution.stage + ": " + execution.message +
                        " · " + seconds + " s elapsed",
                        "loading"
                    );
                    return;
                }

                elapsedWithoutActive += 1;
                if (recoverExisting && elapsedWithoutActive < 2) return;

                const detailResponse = await fetch(
                    API + "/sessions/" + encodeURIComponent(sessionId)
                );
                const detail = await parseResponse(detailResponse);

                if (detail.planStatus === "completed" && detail.planResults) {
                    if (typeof window.medicalMathUseTreatmentResults === "function") {
                        window.medicalMathUseTreatmentResults(detail.planResults);
                    }
                    resultBox.textContent = JSON.stringify({
                        plan: detail.planResults.plan,
                        dose: detail.planResults.dose,
                        provenance: detail.planResults.provenance
                    }, null, 2);
                    resultBox.hidden = false;
                    setMessage(
                        "Patient-case photon research calculation completed. Review the DVH and dose metrics. These results are not clinically validated.",
                        "success"
                    );
                    stopExecutionProgressPolling();
                } else if (["failed", "interrupted"].includes(detail.planStatus)) {
                    setMessage(
                        detail.lastPlan?.error || "The patient-case calculation did not complete. Review the backend terminal before retrying.",
                        "error"
                    );
                    stopExecutionProgressPolling();
                }
            } catch (error) {
                if (recoverExisting) {
                    console.warn("Could not restore patient-plan progress.", error);
                }
            } finally {
                executionPollBusy = false;
            }
        }, 2000);
    }

    function stopExecutionProgressPolling() {
        if (executionPollTimer !== null) {
            window.clearInterval(executionPollTimer);
            executionPollTimer = null;
        }
    }

    $("patientProfileReviewed")?.addEventListener("change", () => {
        markProfileDirty(false);
    });

    saveButton.addEventListener("click", async () => {
        try {
            busy = true;
            saveButton.disabled = true;
            await saveProfile();
        } catch (error) {
            setMessage(error.message, "error");
        } finally {
            busy = false;
            updateActionButtons();
        }
    });

    runButton.addEventListener("click", async () => {
        try {
            await runPlan();
        } catch (error) {
            setMessage(error.message, "error");
        }
    });

    document.addEventListener("medicalmath:dicom-import-complete", event => {
        if (event.detail) activateSession(event.detail);
    });

    document.addEventListener("medicalmath:dicom-session-selected", event => {
        if (event.detail) activateSession(event.detail);
    });

    document.addEventListener("medicalmath:dicom-session-deleted", clearPatientPlanningSession);

    restoreSession();
})();
