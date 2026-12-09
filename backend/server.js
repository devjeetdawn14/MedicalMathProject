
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
const cors = require("cors");

const matradRoutes = require("./routes/matrad");
const dicomRoutes = require("./routes/dicom");

const app = express();
const PORT = 5000;

app.use(cors());
app.use(express.json());

app.get("/", (req, res) => {
    res.json({
        message: "Medical Math Backend is running!",
        status: "success"
    });
});

// Register matRad API routes
app.use("/api/matrad", matradRoutes);
app.use("/api/matrad/dicom", dicomRoutes);

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});
