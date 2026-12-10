/*
 * Medical Math saved local research-case registry.
 * Case labels must be de-identified. Raw DICOM files are not retained.
 */
(() => {
    "use strict";

    const API = "http://localhost:5000/api/matrad/dicom/sessions";
    const $ = id => document.getElementById(id);
    const select = $("patientCaseSelect");
    const labelInput = $("patientCaseLabel");
    const refreshButton = $("refreshPatientCases");
    const openButton = $("openPatientCase");
    const renameButton = $("renamePatientCase");
    const status = $("patientCaseManagerStatus");

    if (!select || !labelInput || !refreshButton || !openButton ||
        !renameButton || !status) return;

    let sessions = [];
    let busy = false;

    async function parseResponse(response) {
        let payload;
        try {
            payload = await response.json();
        } catch {
            throw new Error("The local research-case registry returned an unreadable response.");
        }
        if (!response.ok || payload.status !== "success") {
            throw new Error(payload.message || "The research-case request failed.");
        }
        return payload;
    }

    function selectedSession() {
        return sessions.find(item => item.id === select.value) || null;
    }

    function updateControls() {
        const selected = selectedSession();
        openButton.disabled = busy || !selected;
        renameButton.disabled = busy || !selected || !labelInput.value.trim();
        refreshButton.disabled = busy;
        select.disabled = busy || !sessions.length;
        labelInput.disabled = busy || !selected;
    }

    function renderSessions(preferredId = "") {
        select.replaceChildren();

        if (!sessions.length) {
            const option = document.createElement("option");
            option.value = "";
            option.textContent = "No saved imported research cases";
            select.appendChild(option);
            labelInput.value = "";
            updateControls();
            return;
        }

        sessions.forEach(session => {
            const option = document.createElement("option");
            option.value = session.id;
            const importedAt = session.importedAt
                ? new Date(session.importedAt).toLocaleString()
                : "Import date unavailable";
            option.textContent = session.label + " · " +
                session.ctSliceCount + " CT slices · " +
                session.structureCount + " ROIs · " + importedAt;
            select.appendChild(option);
        });

        const currentId = window.medicalMathMatRadDicomSessionId || "";
        const desiredId = preferredId || currentId;
        if (desiredId && sessions.some(item => item.id === desiredId)) {
            select.value = desiredId;
        } else {
            select.selectedIndex = 0;
        }

        labelInput.value = selectedSession()?.label || "";
        updateControls();
    }

    async function refreshList(preferredId = "") {
        if (busy) return;
        busy = true;
        updateControls();
        status.textContent = "Loading locally saved research cases...";

        try {
            const payload = await parseResponse(await fetch(API));
            sessions = Array.isArray(payload.sessions) ? payload.sessions : [];
            renderSessions(preferredId);
            status.textContent = sessions.length
                ? sessions.length + " imported research case(s) are stored on this workstation."
                : "No imported research cases are saved locally yet.";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            busy = false;
            updateControls();
        }
    }

    function activateSession(sessionId, details) {
        const summary = details.summary;
        if (!summary || !summary.ct) {
            throw new Error("The saved research case does not contain a valid imported CT summary.");
        }

        window.medicalMathMatRadDicomSessionId = sessionId;
        try {
            localStorage.setItem("medicalMathMatRadDicomSessionId", sessionId);
        } catch (error) {
            console.warn("Could not persist the active research-case ID.", error);
        }

        const deleteButton = $("deleteMatRadDicomSession");
        if (deleteButton) {
            deleteButton.hidden = false;
            deleteButton.disabled = false;
        }

        const importButton = $("importMatRadDicom");
        if (importButton) {
            importButton.disabled = true;
            importButton.textContent = "Saved matRad case selected";
        }

        const summaryBox = $("matRadDicomSummary");
        if (summaryBox) {
            summaryBox.textContent = JSON.stringify({
                dataset: summary.dataset,
                ct: summary.ct,
                structures: summary.structures,
                notice: summary.notice
            }, null, 2);
            summaryBox.hidden = false;
        }

        const importStatus = $("matRadDicomStatus");
        if (importStatus) {
            importStatus.textContent = "Saved case selected: " +
                summary.ct.sliceCount + " CT slices and " +
                summary.structureCount + " structures. Review its structure roles before preparing a research plan.";
        }

        window.medicalMathStructureRoleReview?.render(
            summary,
            details.roleReview || null,
            sessionId,
            details.patientPlan || null
        );

        document.dispatchEvent(new CustomEvent("medicalmath:dicom-session-selected", {
            detail: { sessionId, ...details }
        }));
    }

    async function openSelectedCase() {
        const selected = selectedSession();
        if (!selected || busy) return;

        busy = true;
        updateControls();
        status.textContent = "Opening saved research case...";

        try {
            const details = await parseResponse(await fetch(
                API + "/" + encodeURIComponent(selected.id)
            ));
            activateSession(selected.id, details);
            status.textContent = "Opened " + selected.label + " from local storage.";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            busy = false;
            updateControls();
        }
    }

    async function renameSelectedCase() {
        const selected = selectedSession();
        if (!selected || busy) return;

        const label = labelInput.value.trim();
        if (!label || label.length > 80) {
            status.textContent = "Enter a de-identified label between 1 and 80 characters.";
            return;
        }

        busy = true;
        updateControls();
        status.textContent = "Saving the de-identified research-case label...";

        try {
            const payload = await parseResponse(await fetch(
                API + "/" + encodeURIComponent(selected.id) + "/label",
                {
                    method: "PATCH",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ label })
                }
            ));

            sessions = sessions.map(item => item.id === selected.id
                ? { ...item, label: payload.session.label }
                : item);
            renderSessions(selected.id);
            status.textContent = "Saved case label: " + payload.session.label;
        } catch (error) {
            status.textContent = error.message;
        } finally {
            busy = false;
            updateControls();
        }
    }

    refreshButton.addEventListener("click", () => refreshList(select.value));
    select.addEventListener("change", () => {
        labelInput.value = selectedSession()?.label || "";
        updateControls();
    });
    labelInput.addEventListener("input", updateControls);
    openButton.addEventListener("click", openSelectedCase);
    renameButton.addEventListener("click", renameSelectedCase);

    document.addEventListener("medicalmath:dicom-import-complete", event => {
        refreshList(event.detail?.sessionId || "");
    });
    document.addEventListener("medicalmath:dicom-session-deleted", () => {
        refreshList("");
    });
    document.addEventListener("medicalmath:dicom-session-selected", event => {
        refreshList(event.detail?.sessionId || "");
    });

    refreshList();
})();
