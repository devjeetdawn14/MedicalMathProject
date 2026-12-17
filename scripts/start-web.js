/*
 * Medical Math browser workstation launcher.
 * Starts the loopback-only API and frontend proxy as separate Node processes.
 * No Electron runtime is required.
 */
"use strict";

const { spawn } = require("node:child_process");
const path = require("node:path");
const http = require("node:http");

const ROOT = path.resolve(__dirname, "..");
const HOST = "localhost";
const API_PORT = 5000;
const FRONTEND_PORT = 8080;
const children = [];
let stopping = false;

function start(name, script, cwd) {
    const child = spawn(process.execPath, [script], {
        cwd,
        env: { ...process.env },
        stdio: "inherit",
        windowsHide: true
    });
    child.name = name;
    children.push(child);
    child.once("error", error => {
        console.error("Medical Math " + name + " failed to start:", error.message);
        stop(1);
    });
    child.once("exit", (code, signal) => {
        if (!stopping) {
            console.error(
                "Medical Math " + name + " stopped unexpectedly (code " +
                code + ", signal " + signal + ")."
            );
            stop(code || 1);
        }
    });
    return child;
}

function stop(exitCode = 0) {
    if (stopping) return;
    stopping = true;
    for (const child of children) {
        if (child.exitCode === null && !child.killed) child.kill();
    }
    const timer = setTimeout(() => process.exit(exitCode), 1500);
    timer.unref();
    if (children.every(child => child.exitCode !== null)) process.exit(exitCode);
}

function getStatus(url) {
    return new Promise(resolve => {
        const request = http.get(url, response => {
            response.resume();
            resolve(response.statusCode >= 200 && response.statusCode < 400);
        });
        request.setTimeout(1500, () => request.destroy());
        request.on("error", () => resolve(false));
    });
}

async function waitForServices() {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && !stopping) {
        const [apiReady, frontendReady] = await Promise.all([
            getStatus("http://" + HOST + ":" + API_PORT + "/api/health"),
            getStatus("http://" + HOST + ":" + FRONTEND_PORT + "/")
        ]);
        if (apiReady && frontendReady) {
            console.log("");
            console.log("Medical Math is running at http://" + HOST + ":" + FRONTEND_PORT);
            console.log("Backend API is private at http://" + HOST + ":" + API_PORT);
            console.log("Open the frontend URL in your browser.");
            return;
        }
        await new Promise(resolve => setTimeout(resolve, 400));
    }
    if (!stopping) {
        console.error("Medical Math did not become ready. Check the service output above.");
        stop(1);
    }
}

process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

start("backend", path.join(ROOT, "backend", "server.js"), path.join(ROOT, "backend"));
start("frontend", path.join(ROOT, "scripts", "frontend-server.js"), ROOT);
waitForServices().catch(error => {
    console.error("Medical Math startup failed:", error);
    stop(1);
});
