
/*
 * Project: Medical Math
 * Author: Devjeet Kumar Dawn
 * Copyright (c) 2026 Devjeet Kumar Dawn
 * Project ID: MM-DEVJEET-2026
 *
 * Original source code. All rights reserved.
 * Third-party libraries retain their respective licenses.
 */

const express = require("express");
const router = express.Router();

const { runMatRad } = require("../services/octave");

// Health check for matRad integration
router.get("/status", (req, res) => {
    res.json({
        status: "success",
        message: "matRad API is available."
    });
});

// Execute matRad computation
router.post("/run", async (req, res) => {
    try {
        const result = await runMatRad();

        res.json(result);

    } catch (error) {
        console.error("matRad execution failed:", error);

        res.status(500).json({
            status: "error",
            message: "matRad computation failed.",
            error: error.message
        });
    }
});

module.exports = router;
