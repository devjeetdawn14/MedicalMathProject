/*
 * Project: Medical Math
 * Author: Devjeet Kumar Dawn
 * Copyright (c) 2026 Devjeet Kumar Dawn
 * Project ID: MM-DEVJEET-2026
 *
 * Local-first API server for the Medical Math research workstation.
 * Educational and research use only.
 */

"use strict";

const express = require("express");
const cors = require("cors");

const matradRoutes = require("./routes/matrad");
const dicomRoutes = require("./routes/dicom");

const DEFAULT_PORT = 5000;
const DEFAULT_HOST = "localhost";

const ALLOWED_UI_ORIGINS = new Set([
    "http://localhost:8080",
    "http://127.0.0.1:8080"
]);

function normalizeServerOptions(options = {}) {
    const port = Number(options.port ?? process.env.PORT ?? DEFAULT_PORT);
    const host = options.host || process.env.HOST || DEFAULT_HOST;

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("PORT must be an integer between 1 and 65535.");
    }

    return { port, host };
}

function createApp(options = {}) {
    const { port, host } = normalizeServerOptions(options);
    const app = express();

    // This workstation application is local-first. Do not expose the API to
    // other browser origins by default; requests without Origin (PowerShell/curl)
    // remain available for local diagnostics.
    app.use(cors({
        origin(origin, callback) {
            if (!origin || ALLOWED_UI_ORIGINS.has(origin)) {
                return callback(null, true);
            }

            return callback(new Error(
                "Origin is not allowed by the local Medical Math API."
            ));
        }
    }));

    app.use(express.json({ limit: "1mb" }));

    app.get("/api/health", (req, res) => {
        res.json({
            message: "Medical Math Backend is running!",
            status: "success",
            host,
            port
        });
    });

    app.get("/", (req, res) => {
        res.json({
            message: "Medical Math Backend is running!",
            status: "success",
            host,
            port
        });
    });

    app.use("/api/matrad", matradRoutes);
    app.use("/api/matrad/dicom", dicomRoutes);

    return app;
}

function startServer(options = {}) {
    const normalized = normalizeServerOptions(options);
    const app = createApp(normalized);
    const server = app.listen(normalized.port, normalized.host, () => {
        console.log(
            "Server running at http://" + normalized.host + ":" + normalized.port
        );
    });
    return server;
}

if (require.main === module) {
    const server = startServer();
    server.on("error", error => {
        console.error("Medical Math backend failed to start:", error.message);
        process.exitCode = 1;
    });
}

module.exports = {
    createApp,
    startServer,
    normalizeServerOptions
};
