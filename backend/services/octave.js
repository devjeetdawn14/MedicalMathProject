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

const MATRAD_ROOT = path.resolve(__dirname, "../../matRad");
const WORKFLOW_ROOT = path.resolve(__dirname, "../workflows");
const RUNTIME_SCRIPTS_ROOT = path.join(
    MATRAD_ROOT,
    "userdata",
    "scripts"
);

const BATCH_SOURCE = path.join(WORKFLOW_ROOT, "matRad_batch.m");
const EXPORT_SOURCE = path.join(WORKFLOW_ROOT, "export_results.m");
const BATCH_RUNTIME = path.join(RUNTIME_SCRIPTS_ROOT, "matRad_batch.m");
const EXPORT_RUNTIME = path.join(RUNTIME_SCRIPTS_ROOT, "export_results.m");

const JSON_OUTPUT = path.join(
    RUNTIME_SCRIPTS_ROOT,
    "exports",
    "matRad_results.json"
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

                child.on("close", async code => {
                    if (settled) return;

                    if (progressBuffer) {
                        parseProgressLine(progressBuffer);
                        progressBuffer = "";
                    }

                    if (code !== 0) {
                        return finish(
                            new Error(
                                `Octave exited with code ${code}.\n${stderr}\n${stdout}`
                            )
                        );
                    }

                    try {
                        const json = await fs.readFile(JSON_OUTPUT, "utf8");
                        const results = JSON.parse(json);

                        finish(null, {
                            status: "success",
                            message: "matRad computation completed.",
                            results,
                            logs: stdout
                        });
                    } catch (error) {
                        finish(
                            new Error(
                                `Could not read valid matRad JSON output: ${error.message}`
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

function runPatientDicomImport(sessionDirectory) {
    const currentExecution = executionQueue.then(
        () => runDicomImportProcess(sessionDirectory)
    );
    executionQueue = currentExecution.catch(() => {});
    return currentExecution;
}

function runPatientDicomPlanProcess(sessionDirectory, structureProfile, planConfig) {
    return new Promise((resolve, reject) => {
        const planSource = path.join(WORKFLOW_ROOT, "plan_patient_dicom.m");
        const planRuntime = path.join(RUNTIME_SCRIPTS_ROOT, "plan_patient_dicom.m");
        const configPath = path.join(sessionDirectory, "patient_plan_config.json");
        const patientDataPath = path.join(sessionDirectory, "patient_data.mat");
        const outputMatPath = path.join(sessionDirectory, "patient_plan.mat");
        const outputJsonPath = path.join(sessionDirectory, "patient_plan_results.json");

        const startedAt = new Date();
        const startedClock = Date.now();

        executionStatus = {
            active: true,
            stage: "preparing",
            message: "Preparing patient-case photon research planning.",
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
                    ? "Patient photon research planning failed."
                    : "Patient photon research planning completed successfully.",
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
                await fs.access(planSource);
                await fs.access(patientDataPath);
                await fs.mkdir(RUNTIME_SCRIPTS_ROOT, { recursive: true });
                await fs.copyFile(planSource, planRuntime);
                await fs.rm(outputJsonPath, { force: true });
                await fs.rm(outputMatPath, { force: true });

                await fs.writeFile(configPath, JSON.stringify({
                    patientDataPath,
                    outputMatPath,
                    outputJsonPath,
                    structures: structureProfile.structures,
                    numOfFractions: planConfig.numOfFractions,
                    gantryAngles: planConfig.gantryAngles,
                    couchAngles: planConfig.couchAngles,
                    beamletWidthMm: planConfig.beamletWidthMm,
                    doseGridResolutionMm: planConfig.doseGridResolutionMm,
                    maxIterations: planConfig.maxIterations,
                    convergenceTolerance: planConfig.convergenceTolerance,
                    runSequencing: planConfig.runSequencing
                }, null, 2), "utf8");

                const matRadPath = MATRAD_ROOT.replace(/\\/g, "/");
                const octaveCode = [
                    "cd('" + matRadPath + "')",
                    "addpath(genpath(pwd))",
                    "run('userdata/scripts/plan_patient_dicom.m')"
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
                    "GNU Octave started for patient-case photon research planning."
                );

                timer = setTimeout(() => {
                    if (child && !settled) {
                        child.kill();
                        finish(new Error("Patient photon planning timed out."));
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
                            "matRad patient planning failed with Octave exit code " + code +
                            ". Verify target/OAR masks and plan inputs, then inspect the backend terminal."
                        ));
                    }

                    try {
                        const resultText = await fs.readFile(outputJsonPath, "utf8");
                        const results = JSON.parse(resultText);
                        await fs.access(outputMatPath);
                        finish(null, {
                            status: "success",
                            message: "Patient-case photon research plan completed.",
                            results,
                            logs: stdout
                        });
                    } catch (error) {
                        finish(new Error(
                            "Could not read valid patient plan output: " + error.message
                        ));
                    }
                });
            } catch (error) {
                finish(error);
            }
        })();
    });
}

function runPatientDicomPlan(sessionDirectory, structureProfile, planConfig) {
    const currentExecution = executionQueue.then(
        () => runPatientDicomPlanProcess(sessionDirectory, structureProfile, planConfig)
    );
    executionQueue = currentExecution.catch(() => {});
    return currentExecution;
}

module.exports = {
    runMatRad,
    getMatRadResults,
    getExecutionStatus,
    runPatientDicomImport,
    runPatientDicomPlan
};
