/*
 * Medical Math saved local patient research case registry.
 * Case labels must be de-identified. Raw DICOM files are not retained.
 */
(() => {
    "use strict";

    const API = "http://localhost:5000/api/matrad/dicom";
    const $ = id => document.getElementById(id);

    const select = $("patientCaseSelect");
    const labelInput = $("patientCaseLabel");
    const refreshButton = $("refreshPatientCases");
    const openButton = $("openPatientCase");
    const renameButton = $("renamePatientCase");
    const status = $("patientCaseManagerStatus");

    if (!select || !labelInput || !refreshButton || !openButton || !renameButton || !status) {
        return;
    }

    let sessions = [];
    let busy = false;

    async function parseResponse(response) {
        let payload;
        try {
            payload = await response.json();
        } catch {
            throw new Error("The local case registry returned an unreadable response.");
        }
        if (!response.ok || payload.status !== "success") {
            throw new Error(payload.message || "The local case registry request failed.");
        }
        return payload;
    }

    function selectedSession() {
        return sessions.find(item => item.id === select.value) || null;
    }

    function updateControls() {
        const hasSelection = Boolean(selectedSession());
        openButton.disabled = busy || !hasSelection;
        renameButton.disabled = busy || !hasSelection ||
            !labelInput.value.trim();
        refreshButton.disabled = busy;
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

        for (const session of sessions) {
            const option = document.createElement("option");
            option.value = session.id;

            const date = session.importedAt
                ? new Date(session.importedAt).toLocaleString()
                : "Import date unavailable";

            option.textContent =
                session.label + " · " +
                session.ctSliceCount + " CT · " +
                session.structureCount + " ROIs · " +
                date;

            select.appendChild(option);
        }

        const currentId = window.medicalMathMatRadDicomSessionId || "";
        const desiredId = preferredId || currentId;
        if (desiredId && sessions.some(item => item.id === desiredId)) {
            select.value = desiredId;
        } else {
            select.selectedIndex = 0;
        }

        const selected = selectedSession();
        labelInput.value = selected?.label || "";
        updateControls();
    }

    async function refreshList(preferredId = "") {
        if (busy) return;
        busy = true;
        updateControls();
        status.textContent = "Loading locally saved research cases...";

        try {
            const response = await fetch(API + "/sessions");
            const payload = await parseResponse(response);
            sessions = Array.isArray(payload.sessions) ? payload.sessions : [];
            renderSessions(preferredId);
            status.textContent = sessions.length
                ? sessions.length + " imported research case(s) are saved locally. Select one to reopen it for planning."
                : "No imported research cases are saved locally yet.";
        } catch (error) {
            status.textContent = error.message;
        } finally {
            busy = false;
            updateControls();
        }
    }

    async function openSelectedCase() {
        const selected = selectedSession();
        if (!selected || busy) return;

        busy = true;
        updateControls();
        status.textContent = "Opening the saved matRad case...";

        try {
            const response = await fetch(
                API + "/sessions/" + encodeURIComponent(selected.id)
            );
            const details = await parseResponse(response);

            window.medicalMathActivateDicomSession?.({
                sessionId: selected.id,
                ...details
            });

            status.textContent =
                "Opened " + selected.label + " for planning. " +
                "The native CT/CST dataset is available to matRad; reload the matching DICOM files in the viewer if you need to inspect the original images.";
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
        status.textContent = "Saving the research case label...";

        try {
            const response = await fetch(
                API + "/sessions/" + encodeURIComponent(selected.id) + "/label",
                {
                    method: "PATCH",
                    headers: {"Content-Type":"application/json"},
                    body: JSON.stringify({label})
                }
            );
            const payload = await parseResponse(response);

            sessions = sessions.map(item =>
                item.id === selected.id
                    ? {...item, label: payload.session.label}
                    : item
            );
            renderSessions(selected.id);
            status.textContent =
                "Saved the de-identified case label: " + payload.session.label;
        } catch (error) {
            status.textContent = error.message;
        } finally {
            busy = false;
            updateControls();
        }
    }

    window.medicalMathActivateDicomSession = detail => {
        if (!detail || !detail.sessionId || !detail.summary) return;

        window.medicalMathMatRadDicomSessionId = detail.sessionId;
        try {
            localStorage.setItem(
                "medicalMathMatRadDicomSessionId",
                detail.sessionId
            );
        } catch (error) {
            console.warn("Could not persist the active research case ID.", error);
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
                dataset: detail.summary.dataset,
                ct: detail.summary.ct,
                structures: detail.summary.structures,
                notice: detail.summary.notice,
                planningEnabled: detail.summary.planningEnabled
            }, null, 2);
            summaryBox.hidden = false;
        }

        const importStatus = $("matRadDicomStatus");
        if (importStatus) {
            importStatus.textContent =
                "Saved matRad case selected: " +
                detail.summary.ct.sliceCount + " CT slices and " +
                detail.summary.structureCount + " structures. " +
                "Planning eligibility depends on the reviewed structure profile.";
        }

        document.dispatchEvent(new CustomEvent("medicalmath:dicom-session-selected", {
            detail
        }));
    };

    refreshButton.addEventListener("click", () => {
        refreshList(select.value);
    });

    select.addEventListener("change", () => {
        const selected = selectedSession();
        labelInput.value = selected?.label || "";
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
