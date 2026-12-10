/*
 * Medical Math — Imported structure role review.
 * Saves explicit TARGET / OAR / IGNORE assignments as local session metadata.
 * This does not alter CT, RTSTRUCT or the native matRad MAT file.
 */
(() => {
    "use strict";

    const panel = document.getElementById("matRadStructureRoleReview");
    const list = document.getElementById("matRadStructureRoleList");
    const saveButton = document.getElementById("saveMatRadStructureRoles");
    const status = document.getElementById("matRadRoleReviewStatus");
    const message = document.getElementById("matRadRoleReviewMessage");

    if (!panel || !list || !saveButton || !status || !message) return;

    const API_BASE = "http://localhost:5000/api/matrad/dicom/sessions";
    let activeSessionId = null;
    let activeSummary = null;
    let saving = false;

    async function readResponse(response) {
        let payload;
        try {
            payload = await response.json();
        } catch {
            throw new Error("The backend returned an unreadable structure-role response.");
        }

        if (!response.ok || payload.status !== "success") {
            throw new Error(payload.message || "Could not save structure roles.");
        }

        return payload;
    }

    function makeCell(className, text) {
        const node = document.createElement("div");
        node.className = className;
        node.textContent = text;
        return node;
    }

    function render(summary, roleReview, sessionId) {
        activeSessionId = sessionId || null;
        activeSummary = summary || null;
        list.replaceChildren();

        const structures = Array.isArray(summary?.structures)
            ? summary.structures
            : [];

        if (!sessionId || !structures.length) {
            panel.hidden = true;
            return;
        }

        panel.hidden = false;

        const savedRoles = new Map(
            (Array.isArray(roleReview?.roles) ? roleReview.roles : [])
                .map(item => [item.name, item.role])
        );

        structures.forEach((structure, index) => {
            const row = document.createElement("article");
            row.className = "matrad-role-row";

            const identity = document.createElement("div");
            identity.className = "matrad-role-identity";
            identity.appendChild(makeCell("matrad-role-name", structure.name || ("Structure " + (index + 1))));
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

            const savedRole = savedRoles.get(structure.name);
            const inferredRole = ["TARGET", "OAR"].includes(String(structure.type || "").toUpperCase())
                ? String(structure.type).toUpperCase()
                : "";
            select.value = savedRole || inferredRole;

            selectLabel.append(caption, select);
            row.append(identity, selectLabel);
            list.appendChild(row);
        });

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
    }

    async function save() {
        if (saving || !activeSessionId || !activeSummary) return;

        const selects = Array.from(list.querySelectorAll(".matrad-role-select"));
        const roles = selects.map(select => ({
            name: select.dataset.structureName,
            role: select.value
        }));

        const missing = roles.find(item => !item.name || !item.role);
        if (missing) {
            message.textContent = "Select TARGET, OAR or Ignore for every imported structure.";
            status.textContent = "Review incomplete";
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
            render(payload.summary, payload.roleReview, activeSessionId);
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

    function clear() {
        activeSessionId = null;
        activeSummary = null;
        list.replaceChildren();
        panel.hidden = true;
        message.textContent = "";
    }

    saveButton.addEventListener("click", save);

    window.medicalMathStructureRoleReview = {
        render,
        clear
    };
})();
