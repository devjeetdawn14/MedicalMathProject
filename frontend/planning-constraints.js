/*
 * Medical Math — hard dose-constraint editor for imported-case research plans.
 * Dose thresholds are entered in Gy per fraction.
 */
(() => {
    "use strict";

    const root = document.getElementById("taAdvancedConstraintList");
    const addButton = document.getElementById("taAddConstraintButton");
    if (!root || !addButton) return;

    const CONSTRAINT_TYPES = [
        ["minDose", "Minimum dose (TARGET)"],
        ["maxDose", "Maximum dose (OAR)"],
        ["maxMeanDose", "Maximum mean dose (OAR)"]
    ];

    function makeField(labelText, control) {
        const label = document.createElement("label");
        label.className = "ta-advanced-objective-field";
        const caption = document.createElement("span");
        caption.textContent = labelText;
        label.append(caption, control);
        return label;
    }

    function addConstraintRow(definition = {}) {
        root.querySelector(".ta-advanced-objective-empty")?.remove();

        const row = document.createElement("article");
        row.className = "ta-advanced-objective-row";

        const heading = document.createElement("div");
        heading.className = "ta-advanced-objective-row-heading";
        const title = document.createElement("strong");
        title.textContent = "Hard dose constraint";

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "ta-advanced-objective-remove";
        remove.textContent = "Remove";
        remove.addEventListener("click", () => {
            row.remove();
            if (!root.querySelector(".ta-advanced-objective-row")) {
                renderEmptyState();
            }
        });
        heading.append(title, remove);

        const grid = document.createElement("div");
        grid.className = "ta-advanced-objective-grid";

        const structure = document.createElement("input");
        structure.type = "text";
        structure.maxLength = 128;
        structure.placeholder = "Exact imported structure name";
        structure.value = String(definition.structureName || "");
        structure.dataset.constraintField = "structureName";
        grid.appendChild(makeField("Structure name", structure));

        const type = document.createElement("select");
        type.dataset.constraintField = "type";
        CONSTRAINT_TYPES.forEach(([value, label]) => {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = label;
            type.appendChild(option);
        });
        type.value = definition.type || "maxDose";
        grid.appendChild(makeField("Constraint type", type));

        const dose = document.createElement("input");
        dose.type = "number";
        dose.min = "0.01";
        dose.max = "1000";
        dose.step = "0.01";
        dose.value = String(definition.doseGyPerFraction ?? 1);
        dose.dataset.constraintField = "doseGyPerFraction";
        grid.appendChild(makeField("Dose threshold (Gy per fraction)", dose));

        row.append(heading, grid);
        root.appendChild(row);
        return row;
    }

    function renderEmptyState() {
        if (root.querySelector(".ta-advanced-objective-empty")) return;
        const empty = document.createElement("p");
        empty.className = "ta-advanced-objective-empty";
        empty.textContent = "No hard dose constraints added.";
        root.appendChild(empty);
    }

    function getDefinitions() {
        return Array.from(root.querySelectorAll(".ta-advanced-objective-row"))
            .map((row, index) => {
                const field = name => row.querySelector(
                    '[data-constraint-field="' + name + '"]'
                );
                const definition = {
                    structureName: field("structureName").value.trim(),
                    type: field("type").value,
                    doseGyPerFraction: Number(field("doseGyPerFraction").value)
                };

                if (!definition.structureName) {
                    throw new Error("Enter a structure name for hard dose constraint " + (index + 1) + ".");
                }
                if (!Number.isFinite(definition.doseGyPerFraction) ||
                    definition.doseGyPerFraction < 0.01 ||
                    definition.doseGyPerFraction > 1000) {
                    throw new Error("Constraint " + (index + 1) + " dose must be between 0.01 and 1000 Gy per fraction.");
                }
                return definition;
            });
    }

    function setDefinitions(definitions) {
        root.replaceChildren();
        if (!Array.isArray(definitions) || definitions.length === 0) {
            renderEmptyState();
            return;
        }
        definitions.slice(0, 32).forEach(addConstraintRow);
    }

    addButton.addEventListener("click", () => addConstraintRow());
    renderEmptyState();

    window.medicalMathPlanningConstraints = {
        getDefinitions,
        setDefinitions
    };
})();
