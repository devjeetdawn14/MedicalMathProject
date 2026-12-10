/*
 * Project: Medical Math
 * Author: Devjeet Kumar Dawn
 * Copyright (c) 2026 Devjeet Kumar Dawn
 * Project ID: MM-DEVJEET-2026
 *
 * Original source code. All rights reserved.
 * Third-party libraries retain their respective licenses.
 */

"use strict";

const express = require("express");
const cors = require("cors");

const matradRoutes = require("./routes/matrad");
const dicomRoutes = require("./routes/dicom");

const app = express();
const PORT = Number(process.env.PORT || 5000);
const HOST = process.env.HOST || "localhost";

const ALLOWED_UI_ORIGINS = new Set([
    "http://localhost:8080",
    "http://127.0.0.1:8080"
]);

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
}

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

app.get("/", (req, res) => {
    res.json({
        message: "Medical Math Backend is running!",
        status: "success",
        host: HOST,
        port: PORT
    });
});

// Register matRad API routes.
app.use("/api/matrad", matradRoutes);
app.use("/api/matrad/dicom", dicomRoutes);

app.listen(PORT, HOST, () => {
    console.log(`Server running at http://${HOST}:${PORT}`);
});
