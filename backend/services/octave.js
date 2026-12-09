/*
 * Project: Medical Math
 * Author: Devjeet Dawn
 * Copyright (c) 2026 Devjeet Dawn
 * Project ID: MM-DEVJEET-2026
 *
 * Original source code. All rights reserved.
 * Third-party libraries retain their respective licenses.
 */

const { spawn } = require("child_process");
const fs = require("fs/promises");
const path = require("path");

const OCTAVE_PATH =
    process.env.OCTAVE_PATH ||
    "C:\\Program Files\\GNU Octave\\Octave-8.4.0\\mingw64\\bin\\octave.exe";

const MATRAD_ROOT = path.resolve(__dirname, "../../matRad");

const JSON_OUTPUT = path.join(
    MATRAD_ROOT,
    "userdata",
    "scripts",
    "exports",
    "matRad_results.json"
);

const CONFIG_OUTPUT = path.join(
    MATRAD_ROOT,
    "userdata",
    "scripts",
    "planning_config.json"
);

const EXECUTION_TIMEOUT = 15 * 60 * 1000;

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

function runOctaveProcess(config = {}) {
    return new Promise(async (resolve, reject) => {
        try {
            await fs.access(OCTAVE_PATH);
            await fs.access(
                path.join(MATRAD_ROOT, "userdata", "scripts", "matRad_batch.m")
            );
            await fs.access(
                path.join(MATRAD_ROOT, "userdata", "scripts", "export_results.m")
            );

            // Remove any previous JSON so stale results cannot be returned.
            await fs.rm(JSON_OUTPUT, { force: true });

            // The request is validated by the API before reaching this service.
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

            const process = spawn(
                OCTAVE_PATH,
                ["--no-gui", "--quiet", "--eval", octaveCode],
                {
                    cwd: MATRAD_ROOT,
                    windowsHide: true,
                    shell: false
                }
            );

            let stdout = "";
            let stderr = "";
            let progressBuffer = "";
            let settled = false;

            const timer = setTimeout(() => {
                process.kill();
                finish(new Error("Octave execution timed out."));
            }, EXECUTION_TIMEOUT);

            function finish(error, result) {
                if (settled) return;

                settled = true;
                clearTimeout(timer);

                if (error) {
                    reject(error);
                } else {
                    resolve(result);
                }
            }

            process.stdout.on("data", data => {
                stdout += data.toString();
            });

            process.stderr.on("data", data => {
                stderr += data.toString();
            });

            process.on("error", error => {
                finish(error);
            });

            process.on("close", async code => {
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
            reject(error);
        }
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

module.exports = {
    runMatRad,
    getMatRadResults,
    getExecutionStatus
};
