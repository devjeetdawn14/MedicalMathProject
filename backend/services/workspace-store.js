/*
 * Project: Medical Math
 * Project ID: MM-DEVJEET-2026
 * Research workspace persistence.
 * Educational and research use only.
 */

const fs = require("fs/promises");
const path = require("path");
const crypto = require("crypto");

const DATA_ROOT = path.join(__dirname, "..", "data", "workspace");
const RUNS_ROOT = path.join(DATA_ROOT, "runs");

const SESSIONS_FILE = path.join(DATA_ROOT, "sessions.json");
const PRESETS_FILE = path.join(DATA_ROOT, "presets.json");
const HISTORY_FILE = path.join(DATA_ROOT, "history.json");

async function ensureStorage() {
    await fs.mkdir(RUNS_ROOT, { recursive: true });
}

async function readJson(file, fallback) {
    try {
        const content = await fs.readFile(file, "utf8");
        return JSON.parse(content);
    } catch (error) {
        if (error.code === "ENOENT") return fallback;
        throw error;
    }
}

async function writeJson(file, value) {
    await ensureStorage();

    const temporaryFile = `${file}.${crypto.randomUUID()}.tmp`;
    await fs.writeFile(
        temporaryFile,
        JSON.stringify(value, null, 2),
        "utf8"
    );

    await fs.rename(temporaryFile, file);
}

function cleanLabel(value, fallback, maxLength = 60) {
    const label = String(value || "")
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .trim()
        .slice(0, maxLength);

    return label || fallback;
}

function validId(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
        .test(String(value || ""));
}

async function createSession(name) {
    const label = cleanLabel(name, "", 50);

    if (label.length < 2) {
        throw new Error("Research session name must contain at least 2 characters.");
    }

    await ensureStorage();

    const sessions = await readJson(SESSIONS_FILE, []);
    const now = new Date().toISOString();

    const session = {
        id: crypto.randomUUID(),
        name: label,
        createdAt: now,
        updatedAt: now
    };

    sessions.unshift(session);
    await writeJson(SESSIONS_FILE, sessions);

    return session;
}

async function ensureDefaultSession() {
    const sessions = await readJson(SESSIONS_FILE, []);

    if (sessions.length) return sessions[0];

    return createSession("General Research Session");
}

async function listSessions() {
    await ensureStorage();
    await ensureDefaultSession();
    return readJson(SESSIONS_FILE, []);
}

async function getSession(id) {
    if (!validId(id)) return null;

    const sessions = await readJson(SESSIONS_FILE, []);
    return sessions.find(session => session.id === id) || null;
}

async function listPresets() {
    await ensureStorage();
    return readJson(PRESETS_FILE, []);
}

async function savePreset(name, config) {
    const label = cleanLabel(name, "", 50);

    if (label.length < 2) {
        throw new Error("Preset name must contain at least 2 characters.");
    }

    const presets = await listPresets();
    const preset = {
        id: crypto.randomUUID(),
        name: label,
        config,
        createdAt: new Date().toISOString()
    };

    presets.unshift(preset);
    await writeJson(PRESETS_FILE, presets);

    return preset;
}

async function deletePreset(id) {
    if (!validId(id)) {
        throw new Error("Invalid preset ID.");
    }

    const presets = await listPresets();
    const updated = presets.filter(item => item.id !== id);

    if (updated.length === presets.length) {
        throw new Error("Preset not found.");
    }

    await writeJson(PRESETS_FILE, updated);
    return true;
}

async function recordRun(data) {
    await ensureStorage();

    const session = data.sessionId
        ? await getSession(data.sessionId)
        : await ensureDefaultSession();

    if (!session) {
        throw new Error("The selected research session no longer exists.");
    }

    const id = crypto.randomUUID();
    const runDirectory = path.join(RUNS_ROOT, id);

    await fs.mkdir(runDirectory, { recursive: true });

    const resultsFile = path.join(runDirectory, "results.json");
    const logsFile = path.join(runDirectory, "logs.txt");

    if (data.results) {
        await fs.writeFile(
            resultsFile,
            JSON.stringify(data.results, null, 2),
            "utf8"
        );
    }

    const logs = String(data.logs || "").slice(-500000);
    await fs.writeFile(logsFile, logs, "utf8");

    const record = {
        id,
        sessionId: session.id,
        sessionName: session.name,
        name: cleanLabel(data.name, "matRad calculation", 70),
        status: data.status === "success" ? "success" : "error",
        startedAt: data.startedAt || new Date().toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Math.max(0, Number(data.durationMs) || 0),
        structureCount: data.results &&
            Array.isArray(data.results.structures)
            ? data.results.structures.length
            : 0,
        planName: data.results &&
            data.results.plan &&
            data.results.plan.name
            ? String(data.results.plan.name)
            : "matRad plan",
        config: data.config || {},
        message: String(data.message || "").slice(0, 1000)
    };

    const history = await readJson(HISTORY_FILE, []);
    history.unshift(record);
    await writeJson(HISTORY_FILE, history.slice(0, 250));

    return record;
}

async function listRuns(sessionId) {
    const history = await readJson(HISTORY_FILE, []);

    const filtered = sessionId
        ? history.filter(item => item.sessionId === sessionId)
        : history;

    return filtered.slice(0, 100);
}

async function getRun(id) {
    if (!validId(id)) return null;

    const history = await readJson(HISTORY_FILE, []);
    return history.find(item => item.id === id) || null;
}

async function getRunResults(id) {
    const record = await getRun(id);
    if (!record || record.status !== "success") return null;

    const file = path.join(RUNS_ROOT, id, "results.json");

    try {
        return JSON.parse(await fs.readFile(file, "utf8"));
    } catch (error) {
        if (error.code === "ENOENT") return null;
        throw error;
    }
}

async function getRunLogs(id) {
    const record = await getRun(id);
    if (!record) return null;

    const file = path.join(RUNS_ROOT, id, "logs.txt");

    try {
        return await fs.readFile(file, "utf8");
    } catch (error) {
        if (error.code === "ENOENT") return "";
        throw error;
    }
}

module.exports = {
    createSession,
    listSessions,
    getSession,
    ensureDefaultSession,
    listPresets,
    savePreset,
    deletePreset,
    recordRun,
    listRuns,
    getRun,
    getRunResults,
    getRunLogs
};
