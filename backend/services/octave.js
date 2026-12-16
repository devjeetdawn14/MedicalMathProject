/*
 * Project: Medical Math
 * Author: Devjeet Dawn
 * Copyright (c) 2026 Devjeet Dawn
 * Project ID: MM-DEVJEET-2026
 *
 * Octave execution service for the tracked Medical Math workflows.
 * Educational and research use only.
 */

const { spawn } = require("child_process");
const fs = require("fs/promises");
const path = require("path");

const OCTAVE_PATH =
    process.env.OCTAVE_PATH ||
    "C:\\Program Files\\GNU Octave\\Octave-8.4.0\\mingw64\\bin\\octave.exe";

const MATRAD_ROOT = path.resolve(process.env.MATRAD_ROOT || path.resolve(__dirname, "../../matRad"));
const WORKFLOW_ROOT = path.resolve(__dirname, "../workflows");
const RUNTIME_SCRIPTS_ROOT = path.join(
    MATRAD_ROOT,
    "userdata",
    "scripts"
);

const BATCH_SOURCE = path.join(WORKFLOW_ROOT, "matRad_batch.m");
const EXPORT_SOURCE = path.join(WORKFLOW_ROOT, "export_results.m");
const RESOURCE_SOURCE = path.join(WORKFLOW_ROOT, "inspect_engine_resources.m");
const BATCH_RUNTIME = path.join(RUNTIME_SCRIPTS_ROOT, "matRad_batch.m");
const EXPORT_RUNTIME = path.join(RUNTIME_SCRIPTS_ROOT, "export_results.m");

const JSON_OUTPUT = path.join(
    RUNTIME_SCRIPTS_ROOT,
    "exports",
    "matRad_results.json"
);

const MAT_OUTPUT = path.join(
    RUNTIME_SCRIPTS_ROOT,
    "exports",
    "matRad_numeric_results.mat"
);

const CONFIG_OUTPUT = path.join(
    RUNTIME_SCRIPTS_ROOT,
    "planning_config.json"
);

const EXECUTION_TIMEOUT = 15 * 60 * 1000;
const MAX_LOG_BYTES = 2 * 1024 * 1024;

// Serialize computations to prevent output-file collisions.
let executionQueue = Promise.resolve();

let executionStatus = {
    active: false,
    stage: "idle",
    message: "No calculation is running.",
    startedAt: null,
    updatedAt: null,
    endedAt: null,
    durationMs: 0,
    lastError: null
};

function updateExecutionStage(stage, message) {
    executionStatus = {
        ...executionStatus,
        active: true,
        stage,
        message,
        updatedAt: new Date().toISOString()
    };
}

function getExecutionStatus() {
    const elapsedMs = executionStatus.active && executionStatus.startedAt
        ? Math.max(0, Date.now() - Date.parse(executionStatus.startedAt))
        : executionStatus.durationMs;

    return { ...executionStatus, elapsedMs };
}

function validatePatientResearchResults(results) {
    if (!results || typeof results !== "object" ||
        !results.plan || !results.dose ||
        !Array.isArray(results.structures) || results.structures.length === 0) {
        throw new Error("Research result JSON is missing its plan, dose or structure data.");
    }
    if (!results.provenance ||
        results.provenance.resultIntegrityValidated !== true) {
        throw new Error("Research result export is missing its integrity-validation provenance.");
    }
    if (results.dose.unit !== "Gy" ||
        !Number.isInteger(Number(results.dose.fractionCount)) ||
        Number(results.dose.fractionCount) < 1) {
        throw new Error("Research result dose units or fraction metadata are invalid.");
    }

    const names = new Set();
    for (const structure of results.structures) {
        if (!structure || typeof structure.name !== "string" ||
            !structure.name.trim() || names.has(structure.name.trim())) {
            throw new Error("Research result contains an empty or duplicate structure name.");
        }
        names.add(structure.name.trim());
        const dose = structure.dvh && structure.dvh.doseGridPerFractionGy;
        const volume = structure.dvh && structure.dvh.volumePoints;
        if (!Array.isArray(dose) || !Array.isArray(volume) ||
            dose.length === 0 || dose.length !== volume.length ||
            dose.some(value => !Number.isFinite(value) || value < 0) ||
            volume.some(value => !Number.isFinite(value) || value < 0 || value > 100)) {
            throw new Error("Research result contains an invalid DVH for structure " + structure.name + ".");
        }
        for (let index = 1; index < dose.length; index += 1) {
            if (dose[index] < dose[index - 1] - 1e-9 ||
                volume[index] > volume[index - 1] + 1e-7) {
                throw new Error("Research result contains a non-monotonic DVH for structure " + structure.name + ".");
            }
        }
    }
    return results;
}

async function installWorkflowScripts() {
    await fs.mkdir(RUNTIME_SCRIPTS_ROOT, { recursive: true });

    // matRad intentionally ignores its userdata folder. Keep the source
    // scripts in this repository and copy them into the runtime folder.
    await fs.access(BATCH_SOURCE);
    await fs.access(EXPORT_SOURCE);

    await fs.copyFile(BATCH_SOURCE, BATCH_RUNTIME);
    await fs.copyFile(EXPORT_SOURCE, EXPORT_RUNTIME);

    await fs.access(BATCH_RUNTIME);
    await fs.access(EXPORT_RUNTIME);
}

function runOctaveProcess(config = {}) {
    return new Promise((resolve, reject) => {
        const startedAt = new Date();
        const startedClock = Date.now();

        executionStatus = {
            active: true,
            stage: "preparing",
            message: "Preparing tracked matRad workflow scripts.",
            startedAt: startedAt.toISOString(),
            updatedAt: startedAt.toISOString(),
            endedAt: null,
            durationMs: 0,
            lastError: null
        };

        let child = null;
        let timer = null;
        let stdout = "";
        let stderr = "";
        let progressBuffer = "";
        let settled = false;

        function appendLog(current, incoming) {
            const next = current + incoming;
            return next.length > MAX_LOG_BYTES
                ? next.slice(-MAX_LOG_BYTES)
                : next;
        }

        function parseProgressLine(line) {
            const match = line.trim().match(
                /^MEDICALMATH_STAGE\|([a-z0-9_-]+)\|(.+)$/i
            );

            if (match) {
                updateExecutionStage(match[1], match[2]);
            }
        }

        function consumeProgress(data) {
            progressBuffer += data;

            const lines = progressBuffer.split(/\r?\n/);
            progressBuffer = lines.pop() || "";

            lines.forEach(parseProgressLine);
        }

        function finish(error, result) {
            if (settled) return;
            settled = true;

            if (timer) clearTimeout(timer);

            const endedAt = new Date();
            executionStatus = {
                ...executionStatus,
                active: false,
                stage: error ? "failed" : "completed",
                message: error
                    ? "matRad calculation failed."
                    : "matRad calculation completed successfully.",
                updatedAt: endedAt.toISOString(),
                endedAt: endedAt.toISOString(),
                durationMs: Math.max(0, Date.now() - startedClock),
                lastError: error ? String(error.message || error) : null
            };

            if (error) {
                reject(error);
            } else {
                resolve(result);
            }
        }

        (async () => {
            try {
                await fs.access(OCTAVE_PATH);
                await installWorkflowScripts();
                await fs.mkdir(path.dirname(JSON_OUTPUT), { recursive: true });

                // Remove any previous JSON so stale results cannot be returned.
                await fs.rm(JSON_OUTPUT, { force: true });

                // The API validates the request before it reaches this service.
                await fs.writeFile(
                    CONFIG_OUTPUT,
                    JSON.stringify(config, null, 2),
                    "utf8"
                );

                const matRadPath = MATRAD_ROOT.replace(/\\/g, "/");

                const octaveCode = [
                    `cd('${matRadPath}')`,
                    "addpath(genpath(pwd))",
                    "run('userdata/scripts/matRad_batch.m')",
                    "run('userdata/scripts/export_results.m')"
                ].join("; ");

                child = spawn(
                    OCTAVE_PATH,
                    ["--no-gui", "--quiet", "--eval", octaveCode],
                    {
                        cwd: MATRAD_ROOT,
                        windowsHide: true,
                        shell: false
                    }
                );

                updateExecutionStage(
                    "starting",
                    "GNU Octave process started; waiting for matRad stages."
                );

                timer = setTimeout(() => {
                    if (child && !settled) {
                        child.kill();
                        finish(new Error("Octave execution timed out."));
                    }
                }, EXECUTION_TIMEOUT);

                child.stdout.on("data", data => {
                    const chunk = data.toString();
                    stdout = appendLog(stdout, chunk);
                    if (!settled) consumeProgress(chunk);
                });

                child.stderr.on("data", data => {
                    stderr = appendLog(stderr, data.toString());
                });

                child.on("error", error => {
                    finish(error);
                });

                child.on("close", async (code, signal) => {
                    if (settled) return;

                    if (progressBuffer) {
                        parseProgressLine(progressBuffer);
                        progressBuffer = "";
                    }

                    const exportCompleted = stdout.includes(
                        "MEDICALMATH_STAGE|export_complete|MAT and JSON exports completed."
                    );
                    const terminatedAfterExport = code === null &&
                        Boolean(signal) &&
                        exportCompleted;

                    // Some native Octave builds can fault during process shutdown
                    // after the workflow has fully written its output files. Do not
                    // label a completed calculation as failed unless both exported
                    // artifacts can be independently validated.
                    if (code !== 0 && !terminatedAfterExport) {
                        const termination = code === null
                            ? `Octave was terminated by signal ${signal || "unknown"}.`
                            : `Octave exited with code ${code}.`;
                        return finish(new Error(`${termination}\n${stderr}\n${stdout}`));
                    }

                    try {
                        const json = await fs.readFile(JSON_OUTPUT, "utf8");
                        const results = JSON.parse(json);

                        if (!results || typeof results !== "object" ||
                            !results.plan || !results.dose ||
                            !Array.isArray(results.structures) ||
                            results.structures.length === 0) {
                            throw new Error("The JSON export is missing required plan, dose, or structure data.");
                        }

                        const matStat = await fs.stat(MAT_OUTPUT);
                        if (!matStat.isFile() || matStat.size < 128) {
                            throw new Error("The numerical MAT export is missing or unexpectedly small.");
                        }

                        const matHandle = await fs.open(MAT_OUTPUT, "r");
                        let matHeader;
                        try {
                            const headerBuffer = Buffer.alloc(128);
                            const { bytesRead } = await matHandle.read(
                                headerBuffer, 0, headerBuffer.length, 0
                            );
                            matHeader = headerBuffer.subarray(0, bytesRead).toString("ascii");
                        } finally {
                            await matHandle.close();
                        }

                        if (!matHeader.startsWith("MATLAB 5.0 MAT-file")) {
                            throw new Error("The numerical MAT export does not have a valid MATLAB 5.0 MAT-file header.");
                        }

                        const shutdownWarning = terminatedAfterExport
                            ? `\nWARNING: Octave terminated with signal ${signal} after export completion. Both JSON and MAT artifacts passed validation.`
                            : "";

                        finish(null, {
                            status: "success",
                            message: terminatedAfterExport
                                ? `matRad computation and exports completed. Octave terminated with signal ${signal} during shutdown, but both result artifacts were validated.`
                                : "matRad computation completed.",
                            results,
                            logs: stdout + shutdownWarning
                        });
                    } catch (error) {
                        finish(
                            new Error(
                                `Could not validate complete matRad result artifacts: ${error.message}\n${stderr}\n${stdout}`
                            )
                        );
                    }
                });
            } catch (error) {
                finish(error);
            }
        })();
    });
}

async function getMatRadResults() {
    const json = await fs.readFile(JSON_OUTPUT, "utf8");
    return JSON.parse(json);
}

function runMatRad(config = {}) {
    const currentExecution = executionQueue.then(
        () => runOctaveProcess(config)
    );

    // Keep the queue usable even if one computation fails.
    executionQueue = currentExecution.catch(() => {});

    return currentExecution;
}


function inspectEngineResourcesProcess() {
    return new Promise((resolve, reject) => {
        let child = null;
        let timer = null;
        let stdout = "";
        let stderr = "";
        let settled = false;

        const appendLog = (current, incoming) => {
            const next = current + incoming;
            return next.length > MAX_LOG_BYTES
                ? next.slice(-MAX_LOG_BYTES)
                : next;
        };

        const finish = (error, result) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            if (error) reject(error);
            else resolve(result);
        };

        (async () => {
            try {
                await fs.access(OCTAVE_PATH);
                await fs.access(RESOURCE_SOURCE);
                await fs.mkdir(RUNTIME_SCRIPTS_ROOT, { recursive: true });

                const runtimeSource = path.join(
                    RUNTIME_SCRIPTS_ROOT,
                    "inspect_engine_resources.m"
                );
                await fs.copyFile(RESOURCE_SOURCE, runtimeSource);

                const matRadPath = MATRAD_ROOT.replace(/\\/g, "/");
                const octaveCode = [
                    "cd('" + matRadPath + "')",
                    "addpath(genpath(pwd))",
                    "run('userdata/scripts/inspect_engine_resources.m')"
                ].join("; ");

                child = spawn(
                    OCTAVE_PATH,
                    ["--no-gui", "--quiet", "--eval", octaveCode],
                    {
                        cwd: MATRAD_ROOT,
                        windowsHide: true,
                        shell: false
                    }
                );

                timer = setTimeout(() => {
                    if (child && !settled) {
                        child.kill();
                        finish(new Error("matRad resource inspection timed out."));
                    }
                }, 120000);

                child.stdout.on("data", data => {
                    stdout = appendLog(stdout, data.toString());
                });
                child.stderr.on("data", data => {
                    stderr = appendLog(stderr, data.toString());
                });
                child.on("error", error => finish(error));
                child.on("close", code => {
                    if (settled) return;
                    if (code !== 0) {
                        return finish(new Error(
                            "matRad resource inspection failed with Octave exit code " +
                            code + ". " + stderr + "\n" + stdout
                        ));
                    }

                    const prefix = "MEDICALMATH_RESOURCES_JSON:";
                    const markerLine = stdout.split(/\r?\n/)
                        .find(line => line.startsWith(prefix));

                    if (!markerLine) {
                        return finish(new Error(
                            "Octave completed but did not return a resource inventory. " +
                            (stderr || stdout).slice(-4000)
                        ));
                    }

                    try {
                        const resources = JSON.parse(markerLine.slice(prefix.length));
                        finish(null, {
                            status: "success",
                            resources,
                            logs: stdout.slice(-20000)
                        });
                    } catch (error) {
                        finish(new Error(
                            "Could not parse the matRad resource inventory: " + error.message
                        ));
                    }
                });
            } catch (error) {
                finish(error);
            }
        })();
    });
}

function inspectEngineResources() {
    const currentExecution = executionQueue.then(
        () => inspectEngineResourcesProcess()
    );
    executionQueue = currentExecution.catch(() => {});
    return currentExecution;
}

function runDicomImportProcess(sessionDirectory) {
    return new Promise((resolve, reject) => {
        const importSource = path.join(WORKFLOW_ROOT, "import_patient_dicom.m");
        const importRuntime = path.join(RUNTIME_SCRIPTS_ROOT, "import_patient_dicom.m");
        const configPath = path.join(sessionDirectory, "dicom_import_config.json");
        const outputJsonPath = path.join(sessionDirectory, "import_summary.json");
        const outputMatPath = path.join(sessionDirectory, "patient_data.mat");
        const inputDirectory = path.join(sessionDirectory, "input");

        const startedAt = new Date();
        const startedClock = Date.now();

        executionStatus = {
            active: true,
            stage: "preparing",
            message: "Preparing native matRad DICOM import.",
            startedAt: startedAt.toISOString(),
            updatedAt: startedAt.toISOString(),
            endedAt: null,
            durationMs: 0,
            lastError: null
        };

        let child = null;
        let timer = null;
        let stdout = "";
        let stderr = "";
        let progressBuffer = "";
        let settled = false;

        function appendLog(current, incoming) {
            const next = current + incoming;
            return next.length > MAX_LOG_BYTES ? next.slice(-MAX_LOG_BYTES) : next;
        }

        function parseProgressLine(line) {
            const match = line.trim().match(/^MEDICALMATH_STAGE\|([a-z0-9_-]+)\|(.+)$/i);
            if (match) updateExecutionStage(match[1], match[2]);
        }

        function consumeProgress(data) {
            progressBuffer += data;
            const lines = progressBuffer.split(/\r?\n/);
            progressBuffer = lines.pop() || "";
            lines.forEach(parseProgressLine);
        }

        function finish(error, result) {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);

            const endedAt = new Date();
            executionStatus = {
                ...executionStatus,
                active: false,
                stage: error ? "failed" : "completed",
                message: error
                    ? "matRad DICOM import failed."
                    : "matRad DICOM import completed successfully.",
                updatedAt: endedAt.toISOString(),
                endedAt: endedAt.toISOString(),
                durationMs: Math.max(0, Date.now() - startedClock),
                lastError: error ? String(error.message || error) : null
            };

            if (error) reject(error);
            else resolve(result);
        }

        (async () => {
            try {
                await fs.access(OCTAVE_PATH);
                await fs.access(importSource);
                await fs.access(inputDirectory);

                await fs.mkdir(RUNTIME_SCRIPTS_ROOT, { recursive: true });
                await fs.copyFile(importSource, importRuntime);
                await fs.rm(outputJsonPath, { force: true });
                await fs.rm(outputMatPath, { force: true });

                await fs.writeFile(configPath, JSON.stringify({
                    inputDirectory,
                    outputMatPath,
                    outputJsonPath
                }, null, 2), "utf8");

                const matRadPath = MATRAD_ROOT.replace(/\\/g, "/");
                const octaveCode = [
                    "cd('" + matRadPath + "')",
                    "addpath(genpath(pwd))",
                    "run('userdata/scripts/import_patient_dicom.m')"
                ].join("; ");

                child = spawn(
                    OCTAVE_PATH,
                    ["--no-gui", "--quiet", "--eval", octaveCode],
                    {
                        cwd: MATRAD_ROOT,
                        windowsHide: true,
                        shell: false,
                        env: {
                            ...process.env,
                            MEDICALMATH_DICOM_CONFIG: configPath
                        }
                    }
                );

                updateExecutionStage(
                    "starting",
                    "GNU Octave started for native DICOM import."
                );

                timer = setTimeout(() => {
                    if (child && !settled) {
                        child.kill();
                        finish(new Error("Octave DICOM import timed out."));
                    }
                }, EXECUTION_TIMEOUT);

                child.stdout.on("data", data => {
                    const chunk = data.toString();
                    stdout = appendLog(stdout, chunk);
                    if (!settled) consumeProgress(chunk);
                });

                child.stderr.on("data", data => {
                    stderr = appendLog(stderr, data.toString());
                });

                child.on("error", error => finish(error));

                child.on("close", async code => {
                    if (settled) return;

                    if (progressBuffer) {
                        parseProgressLine(progressBuffer);
                        progressBuffer = "";
                    }

                    if (code !== 0) {
                        return finish(new Error(
                            "matRad DICOM import failed with Octave exit code " + code +
                            ". Verify the DICOM series, RTSTRUCT references, and installed Octave packages."
                        ));
                    }

                    try {
                        const summaryText = await fs.readFile(outputJsonPath, "utf8");
                        const summary = JSON.parse(summaryText);
                        await fs.access(outputMatPath);
                        finish(null, { summary, logs: stdout });
                    } catch (error) {
                        finish(new Error(
                            "Could not read valid DICOM import output: " + error.message
                        ));
                    }
                });
            } catch (error) {
                finish(error);
            }
        })();
    });
}

function runPatientPlanningProcess(sessionDirectory, planConfig, roleReview) {
    return new Promise((resolve, reject) => {
        const batchSource = path.join(WORKFLOW_ROOT, "matRad_patient_batch.m");
        const batchRuntime = path.join(RUNTIME_SCRIPTS_ROOT, "matRad_patient_batch.m");
        const exporterSource = path.join(WORKFLOW_ROOT, "export_results.m");
        const exporterRuntime = path.join(RUNTIME_SCRIPTS_ROOT, "export_results.m");
        const configPath = path.join(sessionDirectory, "patient_plan_config.json");
        const matPath = path.join(sessionDirectory, "patient_data.mat");
        const outputDirectory = path.join(sessionDirectory, "patient_plan");
        const outputJsonPath = path.join(outputDirectory, "matRad_results.json");
        const outputMatPath = path.join(outputDirectory, "matRad_numeric_results.mat");

        const startedAt = new Date();
        const startedClock = Date.now();

        executionStatus = {
            active: true,
            stage: "preparing",
            message: "Preparing imported CT photon research calculation.",
            startedAt: startedAt.toISOString(),
            updatedAt: startedAt.toISOString(),
            endedAt: null,
            durationMs: 0,
            lastError: null
        };

        let child = null;
        let timer = null;
        let stdout = "";
        let stderr = "";
        let progressBuffer = "";
        let settled = false;

        function appendLog(current, incoming) {
            const next = current + incoming;
            return next.length > MAX_LOG_BYTES ? next.slice(-MAX_LOG_BYTES) : next;
        }

        function parseProgressLine(line) {
            const match = line.trim().match(/^MEDICALMATH_STAGE\|([a-z0-9_-]+)\|(.+)$/i);
            if (match) updateExecutionStage(match[1], match[2]);
        }

        function consumeProgress(data) {
            progressBuffer += data;
            const lines = progressBuffer.split(/\r?\n/);
            progressBuffer = lines.pop() || "";
            lines.forEach(parseProgressLine);
        }

        function finish(error, result) {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);

            const endedAt = new Date();
            executionStatus = {
                ...executionStatus,
                active: false,
                stage: error ? "failed" : "completed",
                message: error
                    ? "Imported CT research calculation failed."
                    : "Imported CT research calculation completed.",
                updatedAt: endedAt.toISOString(),
                endedAt: endedAt.toISOString(),
                durationMs: Math.max(0, Date.now() - startedClock),
                lastError: error ? String(error.message || error) : null
            };

            if (error) reject(error);
            else resolve(result);
        }

        (async () => {
            try {
                await fs.access(OCTAVE_PATH);
                await fs.access(batchSource);
                await fs.access(exporterSource);
                await fs.access(matPath);

                await fs.mkdir(RUNTIME_SCRIPTS_ROOT, { recursive: true });
                await fs.mkdir(outputDirectory, { recursive: true });
                await fs.copyFile(batchSource, batchRuntime);
                await fs.copyFile(exporterSource, exporterRuntime);
                await fs.rm(outputJsonPath, { force: true });
                await fs.rm(outputMatPath, { force: true });

                await fs.writeFile(configPath, JSON.stringify({
                    matPath,
                    outputDirectory,
                    plan: planConfig,
                    roleReview
                }, null, 2), "utf8");

                const matRadPath = MATRAD_ROOT.replace(/\\/g, "/");
                const octaveCode = [
                    "cd('" + matRadPath + "')",
                    "addpath(genpath(pwd))",
                    "run('userdata/scripts/matRad_patient_batch.m')",
                    "run('userdata/scripts/export_results.m')"
                ].join("; ");

                child = spawn(
                    OCTAVE_PATH,
                    ["--no-gui", "--quiet", "--eval", octaveCode],
                    {
                        cwd: MATRAD_ROOT,
                        windowsHide: true,
                        shell: false,
                        env: {
                            ...process.env,
                            MEDICALMATH_PATIENT_PLAN_CONFIG: configPath
                        }
                    }
                );

                updateExecutionStage(
                    "starting",
                    "GNU Octave started for imported CT research calculation."
                );

                timer = setTimeout(() => {
                    if (child && !settled) {
                        child.kill();
                        finish(new Error("Octave imported CT calculation timed out."));
                    }
                }, EXECUTION_TIMEOUT);

                child.stdout.on("data", data => {
                    const chunk = data.toString();
                    stdout = appendLog(stdout, chunk);
                    if (!settled) consumeProgress(chunk);
                });

                child.stderr.on("data", data => {
                    stderr = appendLog(stderr, data.toString());
                });

                child.on("error", error => finish(error));

                child.on("close", async code => {
                    if (settled) return;

                    if (progressBuffer) {
                        parseProgressLine(progressBuffer);
                        progressBuffer = "";
                    }

                    if (code !== 0) {
                        return finish(new Error(
                            "Imported CT matRad calculation failed with Octave exit code " +
                            code + ".\\n" + stderr + "\\n" + stdout
                        ));
                    }

                    try {
                        const resultText = await fs.readFile(outputJsonPath, "utf8");
                        const results = validatePatientResearchResults(JSON.parse(resultText));
                        await fs.access(outputMatPath);

                        finish(null, {
                            status: "success",
                            results,
                            logs: stdout,
                            outputDirectory
                        });
                    } catch (error) {
                        finish(new Error(
                            "Could not read valid imported CT planning results: " + error.message
                        ));
                    }
                });
            } catch (error) {
                finish(error);
            }
        })();
    });
}

function runPatientMatRad(sessionDirectory, planConfig, roleReview) {
    const currentExecution = executionQueue.then(
        () => runPatientPlanningProcess(sessionDirectory, planConfig, roleReview)
    );
    executionQueue = currentExecution.catch(() => {});
    return currentExecution;
}

function runPatientDicomImport(sessionDirectory) {
    const currentExecution = executionQueue.then(
        () => runDicomImportProcess(sessionDirectory)
    );
    executionQueue = currentExecution.catch(() => {});
    return currentExecution;
}

module.exports = {
    runMatRad,
    getMatRadResults,
    getExecutionStatus,
    inspectEngineResources,
    runPatientDicomImport,
    runPatientMatRad,
    validatePatientResearchResults
};
