/*
 * Medical Math desktop shell.
 * The browser window loads only the locally hosted application. GNU Octave
 * remains a separately installed runtime and is checked before startup.
 */
"use strict";

const { app, BrowserWindow, dialog, session } = require("electron");
const http = require("node:http");
const path = require("node:path");

const {
    resolveOctaveCandidate,
    verifyOctaveExecutable,
    prepareMatRadRoot
} = require("./runtime");

const FRONTEND_PORT = 8080;
const API_PORT = 5000;
const HOST = "localhost";

let mainWindow = null;
let frontendServer = null;
let apiServer = null;
let isQuitting = false;

function listen(server, port, host) {
    return new Promise((resolve, reject) => {
        const onError = error => {
            server.removeListener("listening", onListening);
            reject(error);
        };
        const onListening = () => {
            server.removeListener("error", onError);
            resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, host);
    });
}

function closeServer(server) {
    if (!server || !server.listening) return Promise.resolve();
    return new Promise(resolve => server.close(() => resolve()));
}

function installWindowSecurity(window) {
    const allowedOrigin = "http://" + HOST + ":" + FRONTEND_PORT;

    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));

    window.webContents.on("will-navigate", (event, targetUrl) => {
        let target;
        try {
            target = new URL(targetUrl);
        } catch (_) {
            event.preventDefault();
            return;
        }
        if (target.origin !== allowedOrigin) event.preventDefault();
    });

    window.webContents.on("will-redirect", (event, targetUrl) => {
        let target;
        try {
            target = new URL(targetUrl);
        } catch (_) {
            event.preventDefault();
            return;
        }
        if (target.origin !== allowedOrigin) event.preventDefault();
    });

    window.webContents.on("will-attach-webview", event => {
        event.preventDefault();
    });
}

async function startLocalServices() {
    process.env.FRONTEND_HOST = HOST;
    process.env.FRONTEND_PORT = String(FRONTEND_PORT);

    const { createApp } = require("../backend/server");
    const { createFrontendServer } = require("../scripts/frontend-server");

    const apiApp = createApp({ port: API_PORT, host: HOST });
    frontendServer = createFrontendServer();
    apiServer = http.createServer(apiApp);

    await listen(apiServer, API_PORT, HOST);
    try {
        await listen(frontendServer, FRONTEND_PORT, HOST);
    } catch (error) {
        await closeServer(apiServer);
        apiServer = null;
        throw error;
    }
}

async function prepareRuntime() {
    const octavePath = resolveOctaveCandidate({
        platform: process.platform,
        env: process.env
    });

    const octave = verifyOctaveExecutable(octavePath);

    const matRadRoot = await prepareMatRadRoot({
        isPackaged: app.isPackaged,
        resourcesPath: process.resourcesPath,
        userDataPath: app.getPath("userData"),
        projectRoot: path.resolve(__dirname, "..")
    });

    process.env.OCTAVE_PATH = octave.executable;
    process.env.MATRAD_ROOT = matRadRoot;

    return { octave, matRadRoot };
}

async function createMainWindow() {
    mainWindow = new BrowserWindow({
        width: 1480,
        height: 960,
        minWidth: 1024,
        minHeight: 720,
        show: false,
        autoHideMenuBar: true,
        backgroundColor: "#f3f6f8",
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webviewTag: false,
            allowRunningInsecureContent: false,
            spellcheck: false
        }
    });

    installWindowSecurity(mainWindow);

    mainWindow.once("ready-to-show", () => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.show();
    });

    mainWindow.on("closed", () => {
        mainWindow = null;
    });

    await mainWindow.loadURL("http://" + HOST + ":" + FRONTEND_PORT);
}

async function shutdownServices() {
    const api = apiServer;
    const frontend = frontendServer;
    apiServer = null;
    frontendServer = null;
    await Promise.all([closeServer(api), closeServer(frontend)]);
}

app.setAppUserModelId("org.medicalmath.researchworkstation");

app.whenReady().then(async () => {
    session.defaultSession.setPermissionRequestHandler(
        (_webContents, _permission, callback) => callback(false)
    );
    session.defaultSession.setPermissionCheckHandler(() => false);

    try {
        const runtime = await prepareRuntime();
        process.env.OCTAVE_PATH = runtime.octave.executable;
        process.env.MATRAD_ROOT = runtime.matRadRoot;

        await startLocalServices();
        await createMainWindow();
    } catch (error) {
        await shutdownServices();
        await dialog.showMessageBox({
            type: "error",
            title: "Medical Math could not start",
            message: "The desktop workstation could not complete its startup checks.",
            detail:
                error.message +
                "\n\nRequired: GNU Octave 8.4.x and the included matRad 3.2.3 source. " +
                "You may set OCTAVE_PATH to your octave.exe location.",
            buttons: ["Close"]
        });
        app.quit();
    }
});

app.on("activate", async () => {
    if (BrowserWindow.getAllWindows().length === 0 && !isQuitting) {
        try {
            if (!frontendServer || !apiServer) await startLocalServices();
            await createMainWindow();
        } catch (error) {
            await dialog.showErrorBox("Medical Math", error.message);
        }
    }
});

app.on("before-quit", event => {
    if (isQuitting) return;
    isQuitting = true;
    event.preventDefault();
    shutdownServices().finally(() => app.exit(0));
});

app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
});
