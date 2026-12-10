/*
 * Project: Medical Math
 * Author: Devjeet Kumar Dawn
 * Copyright (c) 2026 Devjeet Kumar Dawn
 * Project ID: MM-DEVJEET-2026
 *
 * Original source code. All rights reserved.
 * Third-party libraries retain their respective licenses.
 */


/* =========================================
   BACKEND CONNECTION
========================================= */

const connectButton = document.getElementById("connectButton");
const connectionStatus = document.getElementById("connectionStatus");

if (connectButton && connectionStatus) {
    connectButton.addEventListener("click", async () => {

        connectionStatus.textContent = "Connecting...";
        connectionStatus.style.color = "#94a3b8";

        try {
            const response = await fetch("http://localhost:5000");

            if (!response.ok) {
                throw new Error("Backend request failed");
            }

            const data = await response.json();

            connectionStatus.textContent = data.message;
            connectionStatus.style.color = "#4ade80";

        } catch (error) {

            connectionStatus.textContent = "Backend connection failed";
            connectionStatus.style.color = "#f87171";

            console.error(error);
        }
    });
}


/* =========================================
   CT DICOM VIEWER
========================================= */

(() => {

    const $ = id => document.getElementById(id);

    const canvas = $("imageCanvas");

    // Allows this script to be reused on pages without the viewer.
    if (!canvas) return;

    const ctx = canvas.getContext("2d", {
        alpha: false
    });

    let slices = [];
    let index = 0;
    let ctVolume = null;
    let rtStructData = null;
    let ctFilesForMatRad = [];
    let rtStructFileForMatRad = null;
    let matRadImportBusy = false;
    let roiVisibility = new Map();

    function updateMatRadImportAvailability() {
        const button = $("importMatRadDicom");
        if (!button) return;
        const hasSavedSession = Boolean(window.medicalMathMatRadDicomSessionId);
        button.disabled = matRadImportBusy ||
            hasSavedSession ||
            ctFilesForMatRad.length < 2 ||
            !rtStructFileForMatRad;
    }
    let mprCoronalIndex = 0;
    let mprSagittalIndex = 0;

    let ww = 400;
    let wl = 40;

    let zoom = 1;

    let panX = 0;
    let panY = 0;

    let dragging = false;
    let lastX = 0;
    let lastY = 0;


    /* Enable or disable viewer controls */

    const setEnabled = enabled => {

        [
            "slice",
            "ww",
            "wl",
            "zoom",
            "prev",
            "next",
            "reset",
            "mprAxialSlice",
            "mprCoronalSlice",
            "mprSagittalSlice"
        ].forEach(id => {

            $(id).disabled = !enabled;

        });

    };


    /* Read DICOM string values */

    function getText(ds, tag) {

        try {
            return ds.string(tag) || "";
        } catch {
            return "";
        }

    }


    /* Read DICOM numeric values */

    function getNumber(ds, tag, fallback = 0) {

        try {

            const value = ds.floatString(tag);

            return Number.isFinite(value)
                ? value
                : fallback;

        } catch {

            return fallback;

        }

    }


    /* Parse an individual DICOM file */

    /* =========================================
   DICOM FILE PARSER
========================================= */

function parseDicomFile(file) {

    return new Promise((resolve, reject) => {

        const reader = new FileReader();

        reader.onerror = () => {
            reject(new Error("Could not read " + file.name));
        };

        reader.onload = () => {

            try {

                if (!window.dicomParser) {
                    throw new Error(
                        "DICOM parser library did not load."
                    );
                }

                const bytes = new Uint8Array(reader.result);

                const ds = dicomParser.parseDicom(bytes);


                /* STEP 1: CHECK MODALITY FIRST */

                const modality = getText(ds, "x00080060");

                // Ignore Secondary Capture and non-CT objects.
                // This happens BEFORE pixel and geometry validation.

                if (modality !== "CT") {
                    resolve(null);
                    return;
                }


                /* STEP 2: IMAGE DIMENSIONS */

                const rows = ds.uint16("x00280010");
                const cols = ds.uint16("x00280011");

                const bits = ds.uint16("x00280100");

                const signed =
                    ds.uint16("x00280103") === 1;

                const bitsStored =
                    ds.uint16("x00280101") || bits;

                const highBit =
                    ds.uint16("x00280102");


                if (!rows || !cols) {
                    throw new Error("Invalid CT dimensions.");
                }

                if (bits !== 8 && bits !== 16) {
                    throw new Error(
                        "Unsupported pixel format. Expected 8-bit or 16-bit."
                    );
                }

                if (
                    !bitsStored ||
                    bitsStored > bits ||
                    highBit < bitsStored - 1 ||
                    highBit >= bits
                ) {
                    throw new Error("Invalid pixel bit configuration.");
                }


                /* STEP 3: PIXEL DATA */

                const pixelElement = ds.elements.x7fe00010;

                if (!pixelElement) {
                    throw new Error("CT pixel data missing.");
                }

                const count = rows * cols;

                const bytesPerPixel = bits / 8;

                if (
                    pixelElement.length <
                    count * bytesPerPixel
                ) {
                    throw new Error("Incomplete CT pixel data.");
                }

                const view = new DataView(
                    bytes.buffer,
                    bytes.byteOffset,
                    bytes.byteLength
                );

                const raw = new Float32Array(count);

                const shift = highBit + 1 - bitsStored;

                const sign = 2 ** (bitsStored - 1);

                const modulus = 2 ** bitsStored;

                const mask = modulus - 1;


                /* STEP 4: DECODE PIXELS */

                for (let i = 0; i < count; i++) {

                    let value = bits === 16
                        ? view.getUint16(
                            pixelElement.dataOffset + i * 2,
                            true
                        )
                        : view.getUint8(
                            pixelElement.dataOffset + i
                        );

                    if (shift > 0) {
                        value >>= shift;
                    } else if (shift < 0) {
                        value <<= -shift;
                    }

                    value &= mask;

                    if (signed && value >= sign) {
                        value -= modulus;
                    }

                    raw[i] = value;
                }


                /* STEP 5: HU CONVERSION */

                const slope = getNumber(
                    ds,
                    "x00281053",
                    1
                );

                const intercept = getNumber(
                    ds,
                    "x00281052",
                    0
                );

                for (let i = 0; i < count; i++) {

                    raw[i] =
                        raw[i] * slope + intercept;

                }


                /* STEP 6: DICOM SPATIAL GEOMETRY */

                const position = getText(
                    ds,
                    "x00200032"
                ).split("\\").map(Number);

                const orientation = getText(
                    ds,
                    "x00200037"
                ).split("\\").map(Number);

                const pixelSpacing = getText(
                    ds,
                    "x00280030"
                ).split("\\").map(Number);


                // Validate position.

                if (
                    position.length !== 3 ||
                    position.some(v => !Number.isFinite(v))
                ) {
                    throw new Error("Invalid CT image position.");
                }


                // Validate orientation.

                if (
                    orientation.length !== 6 ||
                    orientation.some(v => !Number.isFinite(v))
                ) {
                    throw new Error("Invalid CT orientation.");
                }


                // Validate pixel spacing.

                if (
                    pixelSpacing.length !== 2 ||
                    pixelSpacing.some(
                        v => !Number.isFinite(v) || v <= 0
                    )
                ) {
                    throw new Error("Invalid CT pixel spacing.");
                }


                const z = position[2];


                /* STEP 7: RETURN CT DATA */

                resolve({

                    file: file.name,

                    sopInstanceUid: getText(
                        ds,
                        "x00080018"
                    ),

                    studyUid: getText(
                        ds,
                        "x0020000d"
                    ),

                    frameOfReferenceUid: getText(
                        ds,
                        "x00200052"
                    ),

                    rows,
                    cols,

                    raw,

                    z,

                    position,

                    orientation,

                    pixelSpacing,

                    modality,

                    seriesUid: getText(
                        ds,
                        "x0020000e"
                    ),

                    spacing: getText(
                        ds,
                        "x00280030"
                    ),

                    thickness: getText(
                        ds,
                        "x00180050"
                    ),

                    slope,

                    intercept

                });

            } catch (error) {

                reject(
                    new Error(
                        file.name + ": " + error.message
                    )
                );

            }

        };

        reader.readAsArrayBuffer(file);

    });

}


/* =========================================
   RTSTRUCT DICOM PARSER
========================================= */

// Retrieve the datasets contained in a DICOM sequence.
function getSequenceDataSets(ds, tag) {

    const element = ds?.elements?.[tag];

    if (!element || !Array.isArray(element.items)) {
        return [];
    }

    return element.items
        .map(item => item.dataSet)
        .filter(Boolean);
}


// Read multi-valued DICOM numeric attributes.
function getDicomNumberValues(ds, tag) {

    if (!ds?.elements?.[tag]) {
        return [];
    }

    try {

        const count = ds.numStringValues(tag);

        return Array.from(
            { length: count },
            (_, index) => ds.floatString(tag, index)
        );

    } catch (error) {

        return getText(ds, tag)
            .split("\\")
            .map(value => Number(value.trim()));

    }
}


// Parse an RT Structure Set DICOM dataset.
function parseRTStructDataSet(ds) {

    const modality = getText(ds, "x00080060");

    if (modality !== "RTSTRUCT") {
        throw new Error("Selected file is not an RTSTRUCT.");
    }

    const sopInstanceUid = getText(ds, "x00080018");
    const studyUid = getText(ds, "x0020000d");

    if (!sopInstanceUid || !studyUid) {
        throw new Error("RTSTRUCT identifiers are missing.");
    }

    /* STEP 1: REFERENCED FRAME OF REFERENCE */

    const referencedFrameUids = new Set();
    const referencedSeriesUids = new Set();

    const frameItems = getSequenceDataSets(
        ds,
        "x30060010"
    );

    for (const frame of frameItems) {

        const frameUid = getText(frame, "x00200052");

        if (frameUid) {
            referencedFrameUids.add(frameUid);
        }

        const studyItems = getSequenceDataSets(
            frame,
            "x30060012"
        );

        for (const study of studyItems) {

            const seriesItems = getSequenceDataSets(
                study,
                "x30060014"
            );

            for (const series of seriesItems) {

                const seriesUid = getText(
                    series,
                    "x0020000e"
                );

                if (seriesUid) {
                    referencedSeriesUids.add(seriesUid);
                }
            }
        }
    }

    /* STEP 2: ROI DEFINITIONS */

    const roiDefinitions = new Map();

    const definitionItems = getSequenceDataSets(
        ds,
        "x30060020"
    );

    for (const item of definitionItems) {

        const roiNumber = Number(
            getText(item, "x30060022")
        );

        const name = getText(item, "x30060026");

        const frameUid = getText(
            item,
            "x30060024"
        );

        if (!Number.isInteger(roiNumber) || !name) {
            throw new Error("Invalid ROI definition.");
        }

        roiDefinitions.set(roiNumber, {
            roiNumber,
            name,
            frameOfReferenceUid: frameUid
        });
    }

    /* STEP 3: ROI CONTOURS */

    const roiContourItems = getSequenceDataSets(
        ds,
        "x30060039"
    );

    const rois = [];

    let totalContours = 0;
    let totalPoints = 0;

    for (const roiItem of roiContourItems) {

        const roiNumber = Number(
            getText(roiItem, "x30060084")
        );

        const definition = roiDefinitions.get(roiNumber);

        if (!definition) {
            throw new Error(
                `ROI definition missing for number ${roiNumber}.`
            );
        }

        const color = getDicomNumberValues(
            roiItem,
            "x3006002a"
        );

        if (
            color.length !== 3 ||
            color.some(
                value => !Number.isFinite(value) ||
                    value < 0 || value > 255
            )
        ) {
            throw new Error(
                `Invalid display colour for ${definition.name}.`
            );
        }

        const contourItems = getSequenceDataSets(
            roiItem,
            "x30060040"
        );

        const contours = [];

        for (const contourItem of contourItems) {

            const geometricType = getText(
                contourItem,
                "x30060042"
            );

            const values = getDicomNumberValues(
                contourItem,
                "x30060050"
            );

            if (
                values.length < 9 ||
                values.length % 3 !== 0 ||
                values.some(value => !Number.isFinite(value))
            ) {
                throw new Error(
                    `Invalid contour data in ${definition.name}.`
                );
            }

            const declaredPointCount = Number(
                getText(contourItem, "x30060046")
            );

            const actualPointCount = values.length / 3;

            if (
                Number.isInteger(declaredPointCount) &&
                declaredPointCount !== actualPointCount
            ) {
                throw new Error(
                    `Contour point count mismatch in ${definition.name}.`
                );
            }

            const imageItems = getSequenceDataSets(
                contourItem,
                "x30060016"
            );

            const referencedSopInstanceUid = imageItems.length
                ? getText(imageItems[0], "x00081155")
                : "";

            const points = [];

            for (let i = 0; i < values.length; i += 3) {

                points.push([
                    values[i],
                    values[i + 1],
                    values[i + 2]
                ]);

            }

            contours.push({
                geometricType,
                referencedSopInstanceUid,
                points
            });

            totalContours++;
            totalPoints += points.length;
        }

        rois.push({
            ...definition,
            color,
            contours
        });
    }

    if (!rois.length || !totalContours) {
        throw new Error("No ROI contours found in RTSTRUCT.");
    }

    return {
        modality,
        sopInstanceUid,
        studyUid,
        referencedFrameUids: [...referencedFrameUids],
        referencedSeriesUids: [...referencedSeriesUids],
        rois,
        totalContours,
        totalPoints
    };
}


/* =========================================
   3D CT VOLUME CONSTRUCTOR
========================================= */

function buildCTVolume(images) {

    if (!images || images.length < 2) {
        throw new Error("At least two CT slices are required.");
    }

    const first = images[0];

    const rows = first.rows;
    const cols = first.cols;

    const seriesUid = first.seriesUid;

    // Validate dimensions and series consistency.
    for (const image of images) {

        if (
            image.rows !== rows ||
            image.cols !== cols
        ) {
            throw new Error("Inconsistent CT dimensions.");
        }

        if (image.seriesUid !== seriesUid) {
            throw new Error("Multiple CT series detected.");
        }

        if (
            image.orientation.some(
                (value, i) =>
                    Math.abs(value - first.orientation[i]) > 0.0001
            )
        ) {
            throw new Error("Inconsistent CT orientation.");
        }

        if (
            image.pixelSpacing.some(
                (value, i) =>
                    Math.abs(value - first.pixelSpacing[i]) > 0.0001
            )
        ) {
            throw new Error("Inconsistent pixel spacing.");
        }
    }

    // Calculate slice normal.
    const row = first.orientation.slice(0, 3);
    const column = first.orientation.slice(3, 6);

    const normal = [
        row[1] * column[2] - row[2] * column[1],
        row[2] * column[0] - row[0] * column[2],
        row[0] * column[1] - row[1] * column[0]
    ];

    const dot = (a, b) =>
        a.reduce((sum, value, i) => sum + value * b[i], 0);

    // Sort by physical position.
    images.sort(
        (a, b) =>
            dot(a.position, normal) -
            dot(b.position, normal)
    );

    const positions = images.map(
        image => dot(image.position, normal)
    );

    const differences = [];

    for (let i = 1; i < positions.length; i++) {

        const distance = positions[i] - positions[i - 1];

        if (distance <= 0) {
            throw new Error("Invalid CT slice ordering.");
        }

        differences.push(distance);
    }

    const sorted = [...differences].sort((a, b) => a - b);

    const middle = Math.floor(sorted.length / 2);

    const sliceSpacing = sorted.length % 2
        ? sorted[middle]
        : (sorted[middle - 1] + sorted[middle]) / 2;

    if (
        differences.some(
            distance => Math.abs(distance - sliceSpacing) > 0.01
        )
    ) {
        throw new Error("Non-uniform slice spacing detected.");
    }

    // Allocate volume.
    const voxelCount = rows * cols * images.length;

    const volumeData = new Float32Array(voxelCount);

    images.forEach((image, z) => {
        volumeData.set(image.raw, z * rows * cols);
    });

    return {

        data: volumeData,

        dimensions: [
            cols,
            rows,
            images.length
        ],

        spacing: [
            first.pixelSpacing[1],
            first.pixelSpacing[0],
            sliceSpacing
        ],

        origin: [...images[0].position],

        orientation: [...first.orientation],

        sliceNormal: normal,

        seriesUid,

        frameOfReferenceUid: first.frameOfReferenceUid,

        units: "HU",

        voxelCount,

        memoryBytes: volumeData.byteLength

    };
}


/* =========================================
   CORONAL AND SAGITTAL RTSTRUCT OVERLAYS
========================================= */


/* =========================================
   CORONAL AND SAGITTAL RTSTRUCT OVERLAYS
   Corrected per-contour intersections
========================================= */

function drawRTStructMPRContours() {

    if (!ctVolume || !rtStructData || !slices.length) {
        return;
    }

    const [cols, rows, depth] = ctVolume.dimensions;
    const [spacingX, spacingY, spacingZ] = ctVolume.spacing;

    const origin = ctVolume.origin;
    const orientation = ctVolume.orientation;

    const xDirection = orientation.slice(0, 3);
    const yDirection = orientation.slice(3, 6);
    const normal = ctVolume.sliceNormal;

    const coronalCanvas = $("mprCoronalCanvas");
    const sagittalCanvas = $("mprSagittalCanvas");

    if (!coronalCanvas || !sagittalCanvas) return;

    const coronalContext = coronalCanvas.getContext("2d");
    const sagittalContext = sagittalCanvas.getContext("2d");

    const dot = (a, b) =>
        a.reduce((sum, value, i) => sum + value * b[i], 0);

    // Convert patient-space LPS coordinates into voxel coordinates.
    function patientToVoxel(point) {

        const delta = point.map(
            (value, axis) => value - origin[axis]
        );

        return {
            col: dot(delta, xDirection) / spacingX,
            row: dot(delta, yDirection) / spacingY,
            z: dot(delta, normal) / spacingZ
        };
    }

    // Map each referenced CT SOP Instance UID to its actual slice.
    const sliceIndexByUid = new Map(
        slices.map((slice, sliceIndex) => [
            slice.sopInstanceUid,
            sliceIndex
        ])
    );

    /*
       Calculate intersections for one contour polygon
       independently. Never connect unrelated polygons
       or intersection points from different contours.
    */

    function getPolygonPlaneIntersections(
        points,
        planeAxis,
        targetIndex,
        horizontalAxis
    ) {

        const intersections = [];
        const epsilon = 0.00001;

        function addIntersection(value) {

            if (!Number.isFinite(value)) return;

            if (
                !intersections.some(
                    existing =>
                        Math.abs(existing - value) < 0.001
                )
            ) {
                intersections.push(value);
            }
        }

        for (let i = 0; i < points.length; i++) {

            const a = points[i];
            const b = points[(i + 1) % points.length];

            const da = a[planeAxis] - targetIndex;
            const db = b[planeAxis] - targetIndex;

            // Edge lies on the selected plane.
            if (
                Math.abs(da) <= epsilon &&
                Math.abs(db) <= epsilon
            ) {
                addIntersection(a[horizontalAxis]);
                addIntersection(b[horizontalAxis]);
                continue;
            }

            // Half-open crossing rule avoids counting
            // the same polygon vertex twice.
            if (
                (da <= 0 && db > 0) ||
                (db <= 0 && da > 0)
            ) {

                const t = da / (da - db);

                const value =
                    a[horizontalAxis] +
                    t * (
                        b[horizontalAxis] -
                        a[horizontalAxis]
                    );

                addIntersection(value);
            }
        }

        intersections.sort((a, b) => a - b);

        return intersections;
    }

    /*
       Draw the polygon-plane intersection at the
       physical axial slice position.

       The horizontal segments are rendered as
       translucent bands representing the ROI cross-section.
    */

    function drawPlaneIntersections(
        context,
        canvas,
        roi,
        planeAxis,
        targetIndex,
        horizontalAxis
    ) {

        let segmentsDrawn = 0;

        const bandHeight = canvas.height / depth;

        context.save();

        context.fillStyle =
            `rgba(${roi.color.map(Math.round).join(",")},0.38)`;

        context.strokeStyle =
            `rgba(${roi.color.map(Math.round).join(",")},0.9)`;

        context.lineWidth = 1;

        for (const contour of roi.contours) {

            if (contour.geometricType !== "CLOSED_PLANAR") {
                continue;
            }

            const sliceIndex = sliceIndexByUid.get(
                contour.referencedSopInstanceUid
            );

            if (
                sliceIndex === undefined ||
                !contour.points ||
                contour.points.length < 3
            ) {
                continue;
            }

            // Process this polygon independently.
            const voxelPoints = contour.points.map(
                patientToVoxel
            );

            const intersections = getPolygonPlaneIntersections(
                voxelPoints,
                planeAxis,
                targetIndex,
                horizontalAxis
            );

            if (intersections.length < 2) continue;

            // Each pair represents one interior interval
            // under the polygon's even-odd intersection rule.
            for (
                let i = 0;
                i + 1 < intersections.length;
                i += 2
            ) {

                const start = intersections[i];
                const end = intersections[i + 1];

                if (end - start < 0.05) continue;

                const top =
                    (depth - 1 - sliceIndex) *
                    bandHeight;

                // Draw only this contour's own intersection.
                // Draw the ROI intersection without a boundary stroke.
                // This reduces visible horizontal scan-line artifacts.
                context.fillRect(
                    start,
                    top,
                    end - start,
                    Math.max(1, bandHeight)
                );

                segmentsDrawn++;
            }
        }

        context.restore();

        return segmentsDrawn;
    }

    let coronalSegments = 0;
    let sagittalSegments = 0;

    // Respect existing individual ROI visibility settings.
    for (const roi of rtStructData.rois) {

        if (roiVisibility.get(roi.roiNumber) === false) {
            continue;
        }

        // Coronal: fixed row, horizontal axis = column.
        coronalSegments += drawPlaneIntersections(
            coronalContext,
            coronalCanvas,
            roi,
            "row",
            mprCoronalIndex,
            "col"
        );

        // Sagittal: fixed column, horizontal axis = row.
        sagittalSegments += drawPlaneIntersections(
            sagittalContext,
            sagittalCanvas,
            roi,
            "col",
            mprSagittalIndex,
            "row"
        );
    }

    console.log("MPR contour intersections:", {
        coronalSegments,
        sagittalSegments
    });
}


/* =========================================
   MULTIPLANAR RECONSTRUCTION ENGINE
========================================= */

function renderMPR() {

    if (!ctVolume) return;

    const [cols, rows, depth] = ctVolume.dimensions;
    const [spacingX, spacingY, spacingZ] = ctVolume.spacing;

    const volume = ctVolume.data;
    const planeSize = rows * cols;

    const low = wl - ww / 2;

    const grayValue = value => {
        return Math.max(
            0,
            Math.min(
                255,
                Math.round(((value - low) / ww) * 255)
            )
        );
    };

    function drawPlane(canvasId, width, height, sample) {

        const target = $(canvasId);

        if (!target) return;

        target.width = width;
        target.height = height;

        const context = target.getContext("2d", {
            alpha: false
        });

        const image = context.createImageData(width, height);

        for (let y = 0; y < height; y++) {

            for (let x = 0; x < width; x++) {

                const value = sample(x, y);
                const gray = grayValue(value);

                const pixel = (y * width + x) * 4;

                image.data[pixel] = gray;
                image.data[pixel + 1] = gray;
                image.data[pixel + 2] = gray;
                image.data[pixel + 3] = 255;
            }
        }

        context.putImageData(image, 0, 0);

        // Fit the reconstructed image while preserving
        // its physical aspect ratio.

        const viewport = target.parentElement;

        const availableWidth = viewport.clientWidth - 24;
        const availableHeight = viewport.clientHeight - 24;

        const fit = Math.min(
            availableWidth / width,
            availableHeight / height
        );

        target.style.width = (width * fit) + "px";
        target.style.height = (height * fit) + "px";
    }

    /* AXIAL PLANE */

    const axialZ = Math.max(
        0,
        Math.min(depth - 1, index)
    );
    $("mprAxialSlice").value = axialZ;

    drawPlane(
        "mprAxialCanvas",
        cols,
        rows,
        (x, y) => {
            return volume[
                axialZ * planeSize +
                y * cols +
                x
            ];
        }
    );

    /* CORONAL PLANE */

    mprCoronalIndex = Math.max(
        0,
        Math.min(rows - 1, mprCoronalIndex)
    );
    $("mprCoronalSlice").value = mprCoronalIndex;

    const reconstructedHeight = Math.max(
        1,
        Math.round((depth * spacingZ) / spacingY)
    );

    drawPlane(
        "mprCoronalCanvas",
        cols,
        reconstructedHeight,
        (x, y) => {

            const z = depth - 1 - Math.min(
                depth - 1,
                Math.floor(y * depth / reconstructedHeight)
            );

            return volume[
                z * planeSize +
                mprCoronalIndex * cols +
                x
            ];
        }
    );

    /* SAGITTAL PLANE */

    mprSagittalIndex = Math.max(
        0,
        Math.min(cols - 1, mprSagittalIndex)
    );
    $("mprSagittalSlice").value = mprSagittalIndex;

    drawPlane(
        "mprSagittalCanvas",
        rows,
        reconstructedHeight,
        (x, y) => {

            const z = depth - 1 - Math.min(
                depth - 1,
                Math.floor(y * depth / reconstructedHeight)
            );

            return volume[
                z * planeSize +
                x * cols +
                mprSagittalIndex
            ];
        }
    );

// Draw reconstructed RTSTRUCT boundaries.
// This runs after grayscale rendering and before crosshairs.
drawRTStructMPRContours();
window.medicalMathReference?.renderMPR({
    axialIndex: axialZ,
    coronalIndex: mprCoronalIndex,
    sagittalIndex: mprSagittalIndex
});

/* =========================================
   SYNCHRONIZED MPR CROSSHAIRS
========================================= */

function drawMPRCrosshair(canvasId, x, y) {

    const target = $(canvasId);
    if (!target) return;

    const context = target.getContext("2d");

    context.save();
    context.strokeStyle = "#00ff9d";
    context.lineWidth = 1.5;

    context.beginPath();

    // Vertical crosshair
    context.moveTo(x, 0);
    context.lineTo(x, target.height);

    // Horizontal crosshair
    context.moveTo(0, y);
    context.lineTo(target.width, y);

    context.stroke();
    context.restore();
}

// Convert the selected axial slice into the
// corresponding displayed row in the reconstructed views.
const crosshairZ =
    ((depth - 1 - axialZ) + 0.5) *
    reconstructedHeight / depth;

// Axial: X and Y
drawMPRCrosshair(
    "mprAxialCanvas",
    mprSagittalIndex + 0.5,
    mprCoronalIndex + 0.5
);

// Coronal: X and Z
drawMPRCrosshair(
    "mprCoronalCanvas",
    mprSagittalIndex + 0.5,
    crosshairZ
);

// Sagittal: Y and Z
drawMPRCrosshair(
    "mprSagittalCanvas",
    mprCoronalIndex + 0.5,
    crosshairZ
);
// Render aligned RTDOSE heatmaps and isodose contours in all MPR planes.
window.medicalMathDoseImporter?.renderMPR({
    axialIndex: axialZ,
    coronalIndex: mprCoronalIndex,
    sagittalIndex: mprSagittalIndex,
    depth,
    reconstructedHeight
});


    /* UPDATE MPR LABELS */

    $("mprAxialInfo").textContent =
        `Slice ${axialZ + 1} / ${depth}`;

    $("mprCoronalInfo").textContent =
        `Row ${mprCoronalIndex + 1} / ${rows}`;

    $("mprSagittalInfo").textContent =
        `Column ${mprSagittalIndex + 1} / ${cols}`;

    $("mprAxialValue").textContent =
        `${axialZ + 1} / ${depth}`;

    $("mprCoronalValue").textContent =
        `${mprCoronalIndex + 1} / ${rows}`;

    $("mprSagittalValue").textContent =
        `${mprSagittalIndex + 1} / ${cols}`;
    
/* =========================================
   PATIENT-SPACE COORDINATE CALCULATION
========================================= */

// DICOM patient coordinate system: LPS
const origin = ctVolume.origin;
const orientation = ctVolume.orientation;
const normal = ctVolume.sliceNormal;

// Selected voxel:
// X = column, Y = row, Z = axial slice.
const columnIndex = mprSagittalIndex;
const rowIndex = mprCoronalIndex;
const sliceIndex = axialZ;

// Convert voxel indices to physical patient coordinates.
const patientPoint = origin.map(
    (coordinate, axis) => {

        return coordinate
            + columnIndex * spacingX * orientation[axis]
            + rowIndex * spacingY * orientation[axis + 3]
            + sliceIndex * spacingZ * normal[axis];
    }
);

// Update physical coordinates in millimetres.
$("mprPatientX").textContent =
    patientPoint[0].toFixed(3);

$("mprPatientY").textContent =
    patientPoint[1].toFixed(3);

$("mprPatientZ").textContent =
    patientPoint[2].toFixed(3);

// Display selected voxel indices (zero-based).
$("mprVoxelIndex").textContent =
    `Column ${columnIndex}, Row ${rowIndex}, Slice ${sliceIndex}`;

$("mprCoordinateStatus").textContent =
    "DICOM LPS coordinates \u00B7 millimetres";

}


/* =========================================
   ROI STRUCTURE MANAGEMENT
========================================= */

function buildROIControls(rois) {

    const panel = $("roiManagementPanel");
    const list = $("roiList");

    list.replaceChildren();

    for (const roi of rois) {

        // Each ROI gets an individual visibility checkbox.
        const item = document.createElement("label");
        item.className = "roi-item";

        const checkbox = document.createElement("input");

        checkbox.type = "checkbox";
        checkbox.checked =
            roiVisibility.get(roi.roiNumber) !== false;

        checkbox.dataset.roiNumber = String(roi.roiNumber);

        // Use an event listener for individual visibility.
        checkbox.addEventListener("change", () => {

            roiVisibility.set(
                roi.roiNumber,
                checkbox.checked
            );

            render();
        });

        // Display the original DICOM ROI colour.
        const colour = document.createElement("span");
        colour.className = "roi-color";

        colour.style.backgroundColor =
            `rgb(${roi.color.map(Math.round).join(",")})`;

        // ROI name from the RTSTRUCT dataset.
        const name = document.createElement("span");
        name.className = "roi-name";
        name.textContent = roi.name;

        // Number of contours in the structure.
        const count = document.createElement("span");
        count.className = "roi-contour-count";
        count.textContent = `${roi.contours.length} contours`;

        item.append(
            checkbox,
            colour,
            name,
            count
        );

        list.appendChild(item);
    }

    $("roiCount").textContent =
        `${rois.length} structures`;

    panel.hidden = rois.length === 0;
}


/* SHOW ALL / HIDE ALL */

function setAllROIVisibility(visible) {

    if (!rtStructData) return;

    for (const roi of rtStructData.rois) {

        roiVisibility.set(
            roi.roiNumber,
            visible
        );
    }

    // Update the checkboxes to match visibility state.
    $("roiList")
        .querySelectorAll('input[type="checkbox"]')
        .forEach(checkbox => {
            checkbox.checked = visible;
        });

    render();
}


/* REGISTER MANAGEMENT BUTTONS */

$("showAllROIs").addEventListener(
    "click",
    () => setAllROIVisibility(true)
);

$("hideAllROIs").addEventListener(
    "click",
    () => setAllROIVisibility(false)
);


/* =========================================
   RTSTRUCT AXIAL CONTOUR RENDERER
========================================= */

function drawRTStructAxialContours(slice) {

    if (!rtStructData || !slice || !slice.sopInstanceUid) {
        return;
    }

    const rowDirection = slice.orientation.slice(0, 3);
    const columnDirection = slice.orientation.slice(3, 6);

    // DICOM PixelSpacing = [row spacing, column spacing].
    const rowSpacing = slice.pixelSpacing[0];
    const columnSpacing = slice.pixelSpacing[1];

    if (
        !rowSpacing ||
        !columnSpacing ||
        !Number.isFinite(rowSpacing) ||
        !Number.isFinite(columnSpacing)
    ) {
        console.warn("Invalid CT pixel spacing for contour overlay.");
        return;
    }

    const dot = (a, b) =>
        a.reduce((sum, value, i) => sum + value * b[i], 0);

    ctx.save();

    ctx.lineWidth = 1.5;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";

    let drawnContours = 0;

    for (const roi of rtStructData.rois) {
        // Skip structures that have been hidden.
        if (roiVisibility.get(roi.roiNumber) === false) {
            continue;
        }
        ctx.strokeStyle = `rgb(${roi.color.join(",")})`;

        for (const contour of roi.contours) {

            // Only draw contours belonging to this exact CT image.
            if (
                contour.referencedSopInstanceUid !==
                slice.sopInstanceUid
            ) {
                continue;
            }

            if (contour.geometricType !== "CLOSED_PLANAR") {
                console.warn(
                    "Unsupported contour geometry:",
                    contour.geometricType
                );
                continue;
            }

            if (!contour.points || contour.points.length < 3) {
                continue;
            }

            ctx.beginPath();

            contour.points.forEach((point, pointIndex) => {

                const delta = point.map(
                    (value, axis) =>
                        value - slice.position[axis]
                );

                // Patient-space coordinates to image pixels.
                const pixelX =
                    dot(delta, rowDirection) / columnSpacing;

                const pixelY =
                    dot(delta, columnDirection) / rowSpacing;

                if (pointIndex === 0) {
                    ctx.moveTo(pixelX, pixelY);
                } else {
                    ctx.lineTo(pixelX, pixelY);
                }

            });

            ctx.closePath();
            ctx.stroke();

            drawnContours++;
        }
    }

    ctx.restore();

    console.log(
        `RTSTRUCT contours drawn on ${slice.file}:`,
        drawnContours
    );
}

/* =========================================
       RENDER CT IMAGE
    ========================================= */

    function render() {

        if (!slices.length) return;

        const slice = slices[index];


        /* Create image */

        const image = ctx.createImageData(
            slice.cols,
            slice.rows
        );


        /* Window and level */

        const low = wl - ww / 2;
        const high = wl + ww / 2;


        for (let i = 0; i < slice.raw.length; i++) {

            const value = Math.max(
                0,
                Math.min(
                    255,
                    Math.round(
                        (slice.raw[i] - low) /
                        (high - low) * 255
                    )
                )
            );

            const pixel = i * 4;

            image.data[pixel] = value;
            image.data[pixel + 1] = value;
            image.data[pixel + 2] = value;
            image.data[pixel + 3] = 255;

        }


        canvas.width = slice.cols;
        canvas.height = slice.rows;

        ctx.putImageData(image, 0, 0);
        // Draw RTSTRUCT contours over the CT image.
        drawRTStructAxialContours(slice);


        /* Fit image inside viewer */

        const fit = Math.min(

            ($("viewer").clientWidth - 30) /
                slice.cols,

            ($("viewer").clientHeight - 30) /
                slice.rows

        );


        canvas.style.width =
            (slice.cols * fit * zoom) + "px";

        canvas.style.height =
            (slice.rows * fit * zoom) + "px";

        canvas.style.transform =
            `translate(${panX}px, ${panY}px)`;


        $("empty").hidden = true;
        canvas.hidden = false;


        /* Update slice controls */

        $("slice").max = slices.length - 1;
        $("slice").value = index;

        $("sliceValue").textContent =
            `${index + 1} / ${slices.length}`;


        /* Update window controls */

        $("ww").value = ww;
        $("wl").value = wl;

        $("wwValue").textContent = ww;
        $("wlValue").textContent = wl;


        /* Update zoom */

        $("zoom").value = Math.round(zoom * 100);

        $("zoomValue").textContent =
            Math.round(zoom * 100) + "%";


        /* Update image overlays */

        $("overlayTL").textContent =
            `${slice.modality || "CT"} | ${slice.cols} \u00D7 ${slice.rows}`;

        $("overlayTR").textContent =
            `W ${ww}  L ${wl}`;

        $("overlayBL").textContent =
            `${slice.file} | ${slice.z.toFixed(1)} mm`;

        $("overlayBR").textContent =
            `${(slice.spacing || "").replaceAll("\\", " \u00D7 ")} mm`;


        /* Update metadata */

        $("position").textContent =
            slice.z.toFixed(1) + " mm";


        $("ctStatus").textContent =
            `${slices.length} images loaded`;

        // Refresh all three MPR views.
        renderMPR();
        window.medicalMathDoseImporter?.onCTRender(index, slice, canvas);

    }


    /* =========================================
       LOAD DICOM SERIES
    ========================================= */

    $("dicomFiles").addEventListener(
        "change",
        async event => {

            const files = [...event.target.files].filter(
                file =>
                    file.size > 0 &&
                    file.name.toLowerCase().endsWith(".dcm")
            );


            if (!files.length) return;

            // A new CT series invalidates the previously selected RTSTRUCT.
            ctFilesForMatRad = [];
            rtStructFileForMatRad = null;
            rtStructData = null;
            roiVisibility.clear();
            window.medicalMathRTStruct = null;
            buildROIControls([]);
            $("rtstructStatus").textContent = "Select the RTSTRUCT matching this CT series.";
            updateMatRadImportAvailability();

            $("ctStatus").textContent =
                "Reading DICOM files\u2026";


            try {

                const loaded = await Promise.all(
                    files.map(parseDicomFile)
                );
                console.log("STEP A: DICOM parsing completed");

                console.log("Total files:", loaded.length);

                console.log(
                    "CT slices:",
                    loaded.filter(slice => slice !== null && slice.modality === "CT").length
                );


                /* Keep CT images and sort by position */

                /* Keep only valid CT images */

                slices = loaded.filter(
                    slice => slice !== null && slice.modality === "CT"
                );

                if (!slices.length) {
                    throw new Error("No CT image slices found.");
                }

                /* Construct the 3D CT volume */
                console.log("STEP B: Starting 3D volume construction");
                ctVolume = buildCTVolume(slices);
                ctFilesForMatRad = loaded.reduce((result, slice, fileIndex) => {
                    if (slice && slice.modality === "CT") result.push(files[fileIndex]);
                    return result;
                }, []);
                updateMatRadImportAvailability();
                console.log("STEP C: 3D volume construction completed");

                /* Expose volume for browser inspection */

                window.medicalMathCTVolume = ctVolume;
                window.medicalMathVolume3D?.onCTVolumeLoaded(ctVolume);
                window.medicalMathDoseImporter?.onCTVolumeLoaded(ctVolume);
                window.medicalMathReference?.onCTVolumeLoaded(ctVolume);

                console.log("Medical Math 3D CT Volume:", ctVolume);

                console.log("Dimensions:", ctVolume.dimensions);

                console.log("Voxel spacing:", ctVolume.spacing);

                console.log("Origin:", ctVolume.origin);

                console.log("Voxel count:", ctVolume.voxelCount);

                console.log(
                    "Memory:",
                    (ctVolume.memoryBytes / (1024 * 1024)).toFixed(2),
                    "MiB"
                );


                if (!slices.length) {

                    throw new Error(
                        "No CT image slices found in the selected folder."
                    );

                }


                const first = slices[0];

                index = Math.floor(slices.length / 2);

                ww = 400;
                wl = 40;

                zoom = 1;

                panX = 0;
                panY = 0;

                /* Initialize MPR positions from volume dimensions */

                const [volumeCols, volumeRows, volumeDepth] =
                    ctVolume.dimensions;

                mprCoronalIndex = Math.floor(volumeRows / 2);
                mprSagittalIndex = Math.floor(volumeCols / 2);

                /* Configure axial slider */

                $("mprAxialSlice").min = 0;
                $("mprAxialSlice").max = volumeDepth - 1;
                $("mprAxialSlice").value = index;

                /* Configure coronal slider */

                $("mprCoronalSlice").min = 0;
                $("mprCoronalSlice").max = volumeRows - 1;
                $("mprCoronalSlice").value = mprCoronalIndex;

                /* Configure sagittal slider */

                $("mprSagittalSlice").min = 0;
                $("mprSagittalSlice").max = volumeCols - 1;
                $("mprSagittalSlice").value = mprSagittalIndex;


/* =========================================
   LINKED MPR CLICK NAVIGATION
========================================= */

function getMPRCanvasPoint(event, canvas) {

    const rect = canvas.getBoundingClientRect();

    return {
        x: Math.max(
            0,
            Math.min(
                canvas.width - 1,
                Math.floor(
                    (event.clientX - rect.left) *
                    canvas.width / rect.width
                )
            )
        ),

        y: Math.max(
            0,
            Math.min(
                canvas.height - 1,
                Math.floor(
                    (event.clientY - rect.top) *
                    canvas.height / rect.height
                )
            )
        )
    };
}

// AXIAL CLICK: select X and Y
$("mprAxialCanvas").addEventListener(
    "click",
    event => {

        if (!ctVolume) return;

        const point = getMPRCanvasPoint(
            event,
            $("mprAxialCanvas")
        );

        mprSagittalIndex = point.x;
        mprCoronalIndex = point.y;

        renderMPR();
    }
);

// CORONAL CLICK: select X and Z
$("mprCoronalCanvas").addEventListener(
    "click",
    event => {

        if (!ctVolume) return;

        const point = getMPRCanvasPoint(
            event,
            $("mprCoronalCanvas")
        );

        const depth = ctVolume.dimensions[2];

        const zOffset = Math.min(
            depth - 1,
            Math.floor(
                point.y * depth /
                $("mprCoronalCanvas").height
            )
        );

        mprSagittalIndex = point.x;
        index = depth - 1 - zOffset;

        render();
    }
);

// SAGITTAL CLICK: select Y and Z
$("mprSagittalCanvas").addEventListener(
    "click",
    event => {

        if (!ctVolume) return;

        const point = getMPRCanvasPoint(
            event,
            $("mprSagittalCanvas")
        );

        const depth = ctVolume.dimensions[2];

        const zOffset = Math.min(
            depth - 1,
            Math.floor(
                point.y * depth /
                $("mprSagittalCanvas").height
            )
        );

        mprCoronalIndex = point.x;
        index = depth - 1 - zOffset;

        render();
    }
);


                /* Update series information */

                $("modality").textContent =
                    first.modality;

                $("matrix").textContent =
                    `${first.cols} \u00D7 ${first.rows}`;

                $("spacing").textContent =
                    first.spacing.replaceAll("\\", " \u00D7 ") + " mm";

                $("thickness").textContent =
                    first.thickness + " mm";

                $("rescale").textContent =
                    `${first.slope} \u00D7 pixel + (${first.intercept}) HU`;

                $("seriesUid").textContent =
                    first.seriesUid
                        ? first.seriesUid.slice(0, 22) + "\u2026"
                        : "\u2014";


                setEnabled(true);

                render();


            } catch (error) {

                $("ctStatus").textContent =
                    "Import failed";

                $("empty").hidden = false;

                $("empty").textContent =
                    "Could not load this series: " + error.message;

                canvas.hidden = true;

                console.error(error);

            }

        }
    );


/* =========================================
   RTSTRUCT FILE IMPORT
========================================= */

$("rtstructFile").addEventListener(
    "change",
    async event => {

        const file = event.target.files?.[0];

        if (!file) return;

        try {

            $("rtstructStatus").textContent =
                "Reading RTSTRUCT...";

            if (!ctVolume || !slices.length) {
                throw new Error(
                    "Load the matching CT series before RTSTRUCT."
                );
            }

            if (!window.dicomParser) {
                throw new Error(
                    "DICOM parser library did not load."
                );
            }

            // Parse the selected RTSTRUCT file.
            const bytes = new Uint8Array(
                await file.arrayBuffer()
            );

            const ds = dicomParser.parseDicom(bytes);

            const parsed = parseRTStructDataSet(ds);

            /* VALIDATE STUDY UID */

            const ctStudyUids = new Set(
                slices
                    .map(slice => slice.studyUid)
                    .filter(Boolean)
            );

            if (!ctStudyUids.has(parsed.studyUid)) {
                throw new Error(
                    "RTSTRUCT belongs to a different CT study."
                );
            }

            /* VALIDATE SERIES UID */

            if (
                !parsed.referencedSeriesUids.includes(
                    ctVolume.seriesUid
                )
            ) {
                throw new Error(
                    "RTSTRUCT does not reference the loaded CT series."
                );
            }

            /* VALIDATE FRAME OF REFERENCE */

            const ctFrameUids = new Set(
                slices
                    .map(slice => slice.frameOfReferenceUid)
                    .filter(Boolean)
            );

            const matchingFrame =
                parsed.referencedFrameUids.some(
                    uid => ctFrameUids.has(uid)
                );

            if (!matchingFrame) {
                throw new Error(
                    "RTSTRUCT Frame of Reference does not match CT."
                );
            }

            /* VALIDATE CONTOUR IMAGE REFERENCES */

            const ctSopUids = new Set(
                slices
                    .map(slice => slice.sopInstanceUid)
                    .filter(Boolean)
            );

            const contourReferences = parsed.rois.flatMap(
                roi => roi.contours.map(
                    contour => contour.referencedSopInstanceUid
                )
            );

            if (
                !contourReferences.length ||
                contourReferences.some(uid => !uid)
            ) {
                throw new Error(
                    "Some contours have missing CT image references."
                );
            }

            const missingReferences = [
                ...new Set(
                    contourReferences.filter(
                        uid => !ctSopUids.has(uid)
                    )
                )
            ];

            if (missingReferences.length) {
                throw new Error(
                    `${missingReferences.length} contour references ` +
                    "do not match the loaded CT series."
                );
            }

            /* STORE VERIFIED RTSTRUCT DATA */

            rtStructData = parsed;
            rtStructFileForMatRad = file;
            updateMatRadImportAvailability();

            window.medicalMathRTStruct = rtStructData;
            window.medicalMathReference?.onRTStructLoaded(rtStructData);

            // Make all imported structures visible initially.
            roiVisibility = new Map(
                parsed.rois.map(
                    roi => [roi.roiNumber, true]
                )
            );

            // Generate the structure management interface.
            buildROIControls(parsed.rois);

            // Refresh the current CT image with the imported contours.
                render();

            const roiSummary = rtStructData.rois.map(
                roi => ({
                    name: roi.name,
                    contours: roi.contours.length,
                    colour: roi.color
                })
            );

            $("rtstructStatus").textContent =
                `${parsed.rois.length} ROIs \u00B7 ` +
                `${parsed.totalContours} contours loaded`;

            console.log(
                "Medical Math RTSTRUCT imported:",
                rtStructData
            );

            console.table(roiSummary);

            console.log(
                "Total contour points:",
                parsed.totalPoints
            );

            console.log(
                "CT references validated:",
                contourReferences.length
            );

        } catch (error) {

            rtStructData = null;
            rtStructFileForMatRad = null;
            updateMatRadImportAvailability();

            window.medicalMathRTStruct = null;

            $("rtstructStatus").textContent =
                "RTSTRUCT import failed";

            console.error(
                "RTSTRUCT import error:",
                error
            );

        }

    }
);

/* =========================================
   SEND VERIFIED CT + RTSTRUCT TO NATIVE MATRAD
========================================= */

(() => {
    const importButton = $("importMatRadDicom");
    const deleteButton = $("deleteMatRadDicomSession");
    const status = $("matRadDicomStatus");
    const summaryElement = $("matRadDicomSummary");

    if (!importButton || !deleteButton || !status || !summaryElement) return;

    async function readApiResponse(response) {
        let payload;
        try {
            payload = await response.json();
        } catch {
            throw new Error("The backend returned an unreadable response.");
        }
        if (!response.ok || payload.status !== "success") {
            throw new Error(payload.message || "The DICOM API request failed.");
        }
        return payload;
    }

    importButton.addEventListener("click", async () => {
        if (ctFilesForMatRad.length < 2 || !rtStructFileForMatRad) {
            status.textContent = "Load a CT series and its matching RTSTRUCT first.";
            return;
        }

        if (window.medicalMathMatRadDicomSessionId) {
            status.textContent = "Delete the previous saved import before importing another dataset.";
            return;
        }

        matRadImportBusy = true;
        deleteButton.disabled = true;
        updateMatRadImportAvailability();
        importButton.textContent = "Preparing DICOM import";

        let sessionId = null;
        let progressTimer = null;

        try {
            status.textContent = "Creating a local DICOM import session...";
            const createdResponse = await fetch("http://localhost:5000/api/matrad/dicom/sessions", {
                method: "POST"
            });
            const created = await readApiResponse(createdResponse);
            sessionId = created.sessionId;
            window.medicalMathMatRadDicomSessionId = sessionId;
            try {
                localStorage.setItem("medicalMathMatRadDicomSessionId", sessionId);
            } catch (storageError) {
                console.warn("Could not persist the local DICOM session ID.", storageError);
            }
            deleteButton.hidden = false;
            deleteButton.disabled = true;

            for (let fileIndex = 0; fileIndex < ctFilesForMatRad.length; fileIndex++) {
                const file = ctFilesForMatRad[fileIndex];
                status.textContent =
                    "Uploading CT slice " + (fileIndex + 1) + " of " + ctFilesForMatRad.length + "...";

                const uploadResponse = await fetch(
                    "http://localhost:5000/api/matrad/dicom/sessions/" +
                    encodeURIComponent(sessionId) + "/files/ct/" + fileIndex,
                    {
                        method: "PUT",
                        headers: { "Content-Type": "application/dicom" },
                        body: file
                    }
                );
                await readApiResponse(uploadResponse);
            }

            status.textContent = "Uploading matching RTSTRUCT...";
            const rtstructResponse = await fetch(
                "http://localhost:5000/api/matrad/dicom/sessions/" +
                encodeURIComponent(sessionId) + "/files/rtstruct/0",
                {
                    method: "PUT",
                    headers: { "Content-Type": "application/dicom" },
                    body: rtStructFileForMatRad
                }
            );
            await readApiResponse(rtstructResponse);

            status.textContent =
                "GNU Octave and matRad are importing the CT volume and converting RTSTRUCT contours...";
            importButton.textContent = "Importing with matRad";
            progressTimer = window.setInterval(async () => {
                try {
                    const progressResponse = await fetch("http://localhost:5000/api/matrad/progress");
                    if (!progressResponse.ok) return;
                    const progressPayload = await progressResponse.json();
                    const execution = progressPayload.execution;
                    if (execution && execution.active) {
                        const seconds = Math.round((execution.elapsedMs || 0) / 1000);
                        status.textContent = "matRad " + execution.stage + ": " +
                            execution.message + " (" + seconds + "s)";
                    }
                } catch {
                    // The import request remains authoritative; progress polling is supplemental.
                }
            }, 2000);
            const importResponse = await fetch(
                "http://localhost:5000/api/matrad/dicom/sessions/" +
                encodeURIComponent(sessionId) + "/import",
                { method: "POST" }
            );
            const imported = await readApiResponse(importResponse);
            const result = imported.summary;

            summaryElement.textContent = JSON.stringify({
                dataset: result.dataset,
                ct: result.ct,
                structures: result.structures,
                notice: result.notice,
                planningEnabled: result.planningEnabled
            }, null, 2);
            summaryElement.hidden = false;
            window.medicalMathStructureRoleReview?.render(result, null, sessionId);

            importButton.textContent = "CT + RTSTRUCT imported into matRad";
            importButton.disabled = true;
            status.textContent =
                "Native matRad import complete: " +
                result.ct.sliceCount + " CT slices and " +
                result.structureCount + " structures. Planning remains disabled pending review.";
            document.dispatchEvent(new CustomEvent("medicalmath:dicom-import-complete", {
                detail: { sessionId }
            }));
        } catch (error) {
            console.error("Native matRad DICOM import failed:", error);
            status.textContent = error.message +
                (sessionId ? " Use Delete saved import to clear this session before retrying." : "");
            importButton.textContent = "Import CT + RTSTRUCT into matRad";
        } finally {
            if (progressTimer !== null) window.clearInterval(progressTimer);
            matRadImportBusy = false;
            deleteButton.disabled = !window.medicalMathMatRadDicomSessionId;
            updateMatRadImportAvailability();
        }
    });

    deleteButton.addEventListener("click", async () => {
        const sessionId = window.medicalMathMatRadDicomSessionId;
        if (!sessionId) return;

        deleteButton.disabled = true;
        status.textContent = "Deleting the saved local matRad import...";
        try {
            const response = await fetch(
                "http://localhost:5000/api/matrad/dicom/sessions/" +
                encodeURIComponent(sessionId),
                { method: "DELETE" }
            );
            await readApiResponse(response);

            window.medicalMathMatRadDicomSessionId = null;
            try {
                localStorage.removeItem("medicalMathMatRadDicomSessionId");
            } catch (storageError) {
                console.warn("Could not clear the saved DICOM session ID.", storageError);
            }
            summaryElement.textContent = "";
            summaryElement.hidden = true;
            window.medicalMathStructureRoleReview?.clear();
            deleteButton.hidden = true;
            status.textContent = "Saved matRad import deleted. You can import the current CT + RTSTRUCT again.";
            document.dispatchEvent(new CustomEvent("medicalmath:dicom-session-deleted"));
        } catch (error) {
            status.textContent = error.message;
            deleteButton.disabled = false;
        }

        updateMatRadImportAvailability();
    });

    // Restore the session identifier after a page refresh so local imported
    // data remains discoverable and can be explicitly deleted.
    try {
        const savedSessionId = localStorage.getItem("medicalMathMatRadDicomSessionId");
        if (savedSessionId && /^[0-9a-f-]{36}$/i.test(savedSessionId)) {
            window.medicalMathMatRadDicomSessionId = savedSessionId;
            deleteButton.hidden = false;
            deleteButton.disabled = false;
            status.textContent = "A saved local matRad import exists. Retrieve its summary or delete it before importing another dataset.";

            fetch(
                "http://localhost:5000/api/matrad/dicom/sessions/" +
                encodeURIComponent(savedSessionId)
            ).then(async response => {
                const payload = await readApiResponse(response);
                const result = payload.summary;
                summaryElement.textContent = JSON.stringify({
                    dataset: result.dataset,
                    ct: result.ct,
                    structures: result.structures,
                    notice: result.notice,
                    planningEnabled: result.planningEnabled
                }, null, 2);
                summaryElement.hidden = false;
                window.medicalMathStructureRoleReview?.render(
                    result,
                    payload.roleReview || null,
                    savedSessionId,
                    payload.patientPlan || null
                );
                status.textContent = "Saved matRad import restored: " +
                    result.ct.sliceCount + " CT slices and " +
                    result.structureCount + " structures. Planning remains disabled.";
            }).catch(error => {
                if (error.message.includes("not found")) {
                    window.medicalMathMatRadDicomSessionId = null;
                    localStorage.removeItem("medicalMathMatRadDicomSessionId");
                    deleteButton.hidden = true;
                    updateMatRadImportAvailability();
                    status.textContent = "The saved import session no longer exists on the backend.";
                } else {
                    status.textContent = "Saved import is recorded in this browser. Start the backend to retrieve or delete it.";
                }
            });
        }
    } catch (storageError) {
        console.warn("Could not restore the local DICOM session ID.", storageError);
    }

    updateMatRadImportAvailability();
})();


    /* =========================================
       SLICE NAVIGATION
    ========================================= */

    $("slice").addEventListener(
        "input",
        event => {

            index = Number(event.target.value);

            render();

        }
    );


    /* =========================================
    MPR SLIDER CONTROLS
    ========================================= */

    // Axial slice
    $("mprAxialSlice").addEventListener(
        "input",
        event => {
            index = Number(event.target.value);
            render();
        }
    );

    // Coronal position
    $("mprCoronalSlice").addEventListener(
        "input",
        event => {
            mprCoronalIndex = Number(event.target.value);
            renderMPR();
        }
    );

    // Sagittal position
    $("mprSagittalSlice").addEventListener(
        "input",
        event => {
            mprSagittalIndex = Number(event.target.value);
            renderMPR();
        }
    );



    $("prev").addEventListener(
        "click",
        () => {

            index = Math.max(0, index - 1);

            render();

        }
    );


    $("next").addEventListener(
        "click",
        () => {

            index = Math.min(
                slices.length - 1,
                index + 1
            );

            render();

        }
    );


    /* =========================================
       WINDOW AND LEVEL
    ========================================= */

    $("ww").addEventListener(
        "input",
        event => {

            ww = Number(event.target.value);

            render();

        }
    );


    $("wl").addEventListener(
        "input",
        event => {

            wl = Number(event.target.value);

            render();

        }
    );


    /* Window presets */

    document.querySelectorAll("[data-ww]").forEach(
        button => {

            button.addEventListener(
                "click",
                () => {

                    ww = Number(button.dataset.ww);

                    wl = Number(button.dataset.wl);

                    render();

                }
            );

        }
    );


    /* =========================================
       ZOOM
    ========================================= */

    $("zoom").addEventListener(
        "input",
        event => {

            zoom = Number(event.target.value) / 100;

            render();

        }
    );


    $("reset").addEventListener(
        "click",
        () => {

            zoom = 1;

            panX = 0;
            panY = 0;

            render();

        }
    );


    /* =========================================
       KEYBOARD SLICE NAVIGATION
    ========================================= */

    window.addEventListener(
        "keydown",
        event => {

            if (!slices.length) return;

            if (
                event.key === "ArrowUp" ||
                event.key === "ArrowRight"
            ) {

                index = Math.min(
                    slices.length - 1,
                    index + 1
                );

                render();

            } else if (
                event.key === "ArrowDown" ||
                event.key === "ArrowLeft"
            ) {

                index = Math.max(
                    0,
                    index - 1
                );

                render();

            }

        }
    );


    /* =========================================
       PAN IMAGE WITH MOUSE
    ========================================= */

    canvas.addEventListener(
        "pointerdown",
        event => {

            dragging = true;

            lastX = event.clientX;
            lastY = event.clientY;

            canvas.classList.add("dragging");

            canvas.setPointerCapture(event.pointerId);

        }
    );


    canvas.addEventListener(
        "pointermove",
        event => {

            if (!dragging) return;

            panX += event.clientX - lastX;
            panY += event.clientY - lastY;

            lastX = event.clientX;
            lastY = event.clientY;

            canvas.style.transform =
                `translate(${panX}px, ${panY}px)`;

        }
    );


    canvas.addEventListener(
        "pointerup",
        () => {

            dragging = false;

            canvas.classList.remove("dragging");

        }
    );


    canvas.addEventListener(
        "pointercancel",
        () => {

            dragging = false;

            canvas.classList.remove("dragging");

        }
    );


    /* =========================================
       MOUSE WHEEL ZOOM
    ========================================= */

    $("viewer").addEventListener(
        "wheel",
        event => {

            if (!slices.length) return;

            event.preventDefault();

            zoom = Math.max(
                0.25,
                Math.min(
                    3,
                    zoom + (event.deltaY < 0 ? 0.1 : -0.1)
                )
            );

            render();

        },
        { passive: false }
    );


    /* Re-render when window size changes */

    window.addEventListener(
        "resize",
        () => {

            if (slices.length) {
                render();
            }

        }
    );

})();

/* =========================================
   MEDICAL MATH SIDEBAR NAVIGATION
========================================= */

(() => {
    "use strict";

    const links = Array.from(
        document.querySelectorAll(".app-nav-link")
    );

    const currentLabel = document.getElementById("appCurrentSection");

    if (!links.length) return;

    function syncMedicalMathNavigation() {
        const hash = window.location.hash || "#dashboard";

        let activeLink = null;

        links.forEach(link => {
            const active = link.getAttribute("href") === hash;

            link.classList.toggle("is-active", active);

            if (active) {
                activeLink = link;
                link.setAttribute("aria-current", "page");

                const group = link.closest(".app-nav-group");
                if (group) group.open = true;

                if (currentLabel) {
                    const label = link.querySelector("span:last-child");
                    currentLabel.textContent = label
                        ? label.textContent.trim()
                        : "Research workspace";
                }
            } else {
                link.removeAttribute("aria-current");
            }
        });

        if (hash === "#dashboard" && currentLabel) {
            currentLabel.textContent = "Overview";
        }

        const nav = document.querySelector(".app-nav");
        if (nav && activeLink) {
            if (hash === "#dashboard") {
                nav.scrollTop = 0;
                nav.scrollLeft = 0;
            } else {
                // Keep the active navigation entry visible without scrolling
                // the document away from the selected section anchor.
                const navRect = nav.getBoundingClientRect();
                const linkRect = activeLink.getBoundingClientRect();

                if (linkRect.top < navRect.top) {
                    nav.scrollTop -= navRect.top - linkRect.top;
                } else if (linkRect.bottom > navRect.bottom) {
                    nav.scrollTop += linkRect.bottom - navRect.bottom;
                }

                if (linkRect.left < navRect.left) {
                    nav.scrollLeft -= navRect.left - linkRect.left;
                } else if (linkRect.right > navRect.right) {
                    nav.scrollLeft += linkRect.right - navRect.right;
                }
            }
        }
    }

    links.forEach(link => {
        link.addEventListener("click", () => {
            const group = link.closest(".app-nav-group");
            if (group) group.open = true;
        });
    });

    window.addEventListener(
        "hashchange",
        syncMedicalMathNavigation
    );

    syncMedicalMathNavigation();
})();
