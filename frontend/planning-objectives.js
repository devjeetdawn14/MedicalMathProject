/*
 * Medical Math — Advanced planning objective editor.
 * Builds multiple structure-specific matRad objective definitions.
 * Educational and research use only.
 */
(() => {
    "use strict";

    const root = document.getElementById("taAdvancedObjectiveList");
    const addButton = document.getElementById("taAddObjectiveButton");

    if (!root || !addButton) return;

    const OBJECTIVE_TYPES = [
        ["squaredDeviation", "Squared deviation"],
        ["squaredUnderdosing", "Squared underdosing (TARGET)"],
        ["squaredOverdosing", "Squared overdosing (OAR)"],
        ["meanDose", "Mean dose"],
        ["eud", "Equivalent uniform dose (EUD)"]
    ];

    function makeField(labelText, control, className = "") {
        const label = document.createElement("label");
        label.className = "ta-advanced-objective-field" + (className ? " " + className : "");

        const caption = document.createElement("span");
        caption.textContent = labelText;

        label.append(caption, control);
        return label;
    }

    function makeInput(type, value, min, max, step, fieldName) {
        const input = document.createElement("input");
        input.type = type;
        input.value = String(value);
        input.dataset.objectiveField = fieldName;

        if (min !== undefined) input.min = String(min);
        if (max !== undefined) input.max = String(max);
        if (step !== undefined) input.step = String(step);

        return input;
    }

    function makeSelect(options, value, fieldName) {
        const select = document.createElement("select");
        select.dataset.objectiveField = fieldName;

        options.forEach(([optionValue, label]) => {
            const option = document.createElement("option");
            option.value = optionValue;
            option.textContent = label;
            select.appendChild(option);
        });

        select.value = value;
        return select;
    }

    function renderEmptyState() {
        if (root.querySelector(".ta-advanced-objective-empty")) return;
        const empty = document.createElement("p");
        empty.className = "ta-advanced-objective-empty";
        empty.textContent = "No advanced objectives added. The default TG-119 objective settings remain active.";
        root.appendChild(empty);
    }

    function addObjectiveRow(definition = {}) {
        root.querySelector(".ta-advanced-objective-empty")?.remove();

        const row = document.createElement("article");
        row.className = "ta-advanced-objective-row";

        const heading = document.createElement("div");
        heading.className = "ta-advanced-objective-row-heading";

        const title = document.createElement("strong");
        title.textContent = "Structure objective";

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

        const structure = makeInput(
            "text",
            definition.structureName || "",
            undefined,
            undefined,
            undefined,
            "structureName"
        );
        structure.maxLength = 128;
        structure.placeholder = "e.g. OuterTarget or Lung L";
        grid.appendChild(makeField("Structure name", structure));

        const type = makeSelect(
            OBJECTIVE_TYPES,
            definition.type || "squaredDeviation",
            "type"
        );
        grid.appendChild(makeField("Objective type", type));

        const dose = makeInput(
            "number",
            definition.doseGy ?? 1.67,
            0.01,
            1000,
            0.01,
            "doseGy"
        );
        const doseField = makeField("Reference / threshold dose (Gy per fraction)", dose);
        grid.appendChild(doseField);

        const penalty = makeInput(
            "number",
            definition.penalty ?? 100,
            0.001,
            100000,
            1,
            "penalty"
        );
        grid.appendChild(makeField("Penalty weight", penalty));

        const exponent = makeInput(
            "number",
            definition.eudExponent ?? 3.5,
            0.1,
            20,
            0.1,
            "eudExponent"
        );
        const exponentField = makeField("EUD exponent", exponent, "ta-objective-eud-field");
        grid.appendChild(exponentField);

        const meanFunction = makeSelect(
            [["Linear", "Linear difference"], ["Quadratic", "Quadratic difference"]],
            definition.meanDoseFunction || "Quadratic",
            "meanDoseFunction"
        );
        const meanFunctionField = makeField(
            "Mean-dose difference function",
            meanFunction,
            "ta-objective-mean-field"
        );
        grid.appendChild(meanFunctionField);

        function syncTypeFields() {
            const selected = type.value;
            exponentField.hidden = selected !== "eud";
            meanFunctionField.hidden = selected !== "meanDose";

            const labels = {
                squaredDeviation: "Reference dose (Gy per fraction)",
                squaredUnderdosing: "Minimum dose (Gy per fraction)",
                squaredOverdosing: "Maximum dose (Gy per fraction)",
                meanDose: "Reference mean dose (Gy per fraction)",
                eud: "Reference EUD (Gy per fraction)"
            };
            doseField.querySelector("span").textContent = labels[selected];
        }

        type.addEventListener("change", syncTypeFields);
        syncTypeFields();

        row.append(heading, grid);
        root.appendChild(row);
        return row;
    }

    function getField(row, name) {
        return row.querySelector('[data-objective-field="' + name + '"]');
    }

    function getDefinitions() {
        return Array.from(root.querySelectorAll(".ta-advanced-objective-row")).map((row, index) => {
            const definition = {
                structureName: getField(row, "structureName").value.trim(),
                type: getField(row, "type").value,
                doseGy: Number(getField(row, "doseGy").value),
                penalty: Number(getField(row, "penalty").value),
                eudExponent: Number(getField(row, "eudExponent").value),
                meanDoseFunction: getField(row, "meanDoseFunction").value
            };

            if (!definition.structureName) {
                throw new Error("Enter a structure name for advanced objective " + (index + 1) + ".");
            }
            if (!Number.isFinite(definition.doseGy) || definition.doseGy < 0.01 || definition.doseGy > 1000) {
                throw new Error("Objective " + (index + 1) + " dose must be between 0.01 and 1000 Gy per fraction.");
            }
            if (!Number.isFinite(definition.penalty) || definition.penalty < 0.001 || definition.penalty > 100000) {
                throw new Error("Objective " + (index + 1) + " penalty must be between 0.001 and 100000.");
            }
            if (definition.type === "eud" &&
                (!Number.isFinite(definition.eudExponent) || definition.eudExponent < 0.1 || definition.eudExponent > 20)) {
                throw new Error("Objective " + (index + 1) + " EUD exponent must be between 0.1 and 20.");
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

        definitions.slice(0, 32).forEach(addObjectiveRow);
    }

    function init() {
        addButton.addEventListener("click", () => addObjectiveRow());
        if (!root.querySelector(".ta-advanced-objective-row")) {
            renderEmptyState();
        }
    }

    window.medicalMathPlanningObjectives = {
        init,
        getDefinitions,
        setDefinitions
    };
})();
