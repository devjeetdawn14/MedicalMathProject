(() => {
    "use strict";

    const $ = id => document.getElementById(id);
    const canvas = $("planDose3DCanvas");
    const empty = $("planDose3DEmpty");
    const status = $("planDose3DStatus");
    const maximumLabel = $("planDose3DMaximum");
    if (!canvas) return;

    const controls = {
        threshold: $("planDose3DThreshold"),
        thresholdValue: $("planDose3DThresholdValue"),
        opacity: $("planDose3DOpacity"),
        opacityValue: $("planDose3DOpacityValue"),
        zoom: $("planDose3DZoom"),
        zoomValue: $("planDose3DZoomValue"),
        reset: $("planDose3DReset"),
        scale: $("taPlanDoseScale"),
        source: $("planDosePreviewSource"),
        normalizeEnabled: $("planDoseNormalizeEnabled"),
        normalizeTarget: $("planDoseNormalizeTarget"),
        normalizeReference: $("planDoseNormalizeReference")
    };

    const gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: true,
        powerPreference: "low-power"
    });

    let program = null;
    let texture = null;
    let vao = null;
    let uniforms = {};
    let halfSize = [0.5, 0.5, 0.5];
    let yaw = 0.55;
    let pitch = 0.18;
    const DEFAULT_CAMERA_RADIUS = 2.25;
    const MIN_ZOOM_PERCENT = 50;
    const MAX_ZOOM_PERCENT = 400;
    const MIN_CAMERA_RADIUS = DEFAULT_CAMERA_RADIUS * 100 / MAX_ZOOM_PERCENT;
    const MAX_CAMERA_RADIUS = DEFAULT_CAMERA_RADIUS * 100 / MIN_ZOOM_PERCENT;
    let radius = DEFAULT_CAMERA_RADIUS;
    let dragging = false;
    let pointerX = 0;
    let pointerY = 0;
    let loaded = false;
    let currentResults = null;
    let currentPreview = null;
    let dimensions = [0, 0, 0];
    let maxDosePerFraction = 0;
    let fractionCount = 1;

    const vertexSource = [
        "#version 300 es",
        "in vec2 aPosition;",
        "void main() {",
        "  gl_Position = vec4(aPosition, 0.0, 1.0);",
        "}"
    ].join("\n");

    const fragmentSource = [
        "#version 300 es",
        "precision highp float;",
        "precision highp sampler3D;",
        "uniform sampler3D uVolume;",
        "uniform vec2 uResolution;",
        "uniform vec3 uCameraPosition;",
        "uniform vec3 uCameraRight;",
        "uniform vec3 uCameraUp;",
        "uniform vec3 uCameraForward;",
        "uniform vec3 uHalfSize;",
        "uniform float uTanHalfFov;",
        "uniform float uThreshold;",
        "uniform float uOpacity;",
        "uniform int uSteps;",
        "out vec4 outColor;",
        "vec3 doseColour(float value) {",
        "  float t = clamp(value, 0.0, 1.0);",
        "  float red = clamp(1.5 - abs(4.0 * t - 3.0), 0.0, 1.0);",
        "  float green = clamp(1.5 - abs(4.0 * t - 2.0), 0.0, 1.0);",
        "  float blue = clamp(1.5 - abs(4.0 * t - 1.0), 0.0, 1.0);",
        "  return vec3(red, green, blue);",
        "}",
        "void main() {",
        "  vec2 screen = (gl_FragCoord.xy / uResolution) * 2.0 - 1.0;",
        "  screen.x *= uResolution.x / uResolution.y;",
        "  vec3 rayDirection = normalize(uCameraForward +",
        "      uCameraRight * screen.x * uTanHalfFov +",
        "      uCameraUp * screen.y * uTanHalfFov);",
        "  vec3 tA = (-uHalfSize - uCameraPosition) / rayDirection;",
        "  vec3 tB = ( uHalfSize - uCameraPosition) / rayDirection;",
        "  vec3 tMin = min(tA, tB);",
        "  vec3 tMax = max(tA, tB);",
        "  float tNear = max(max(tMin.x, tMin.y), max(tMin.z, 0.0));",
        "  float tFar = min(min(tMax.x, tMax.y), tMax.z);",
        "  vec3 background = vec3(0.015, 0.028, 0.045);",
        "  if (tFar <= tNear) {",
        "    outColor = vec4(background, 1.0);",
        "    return;",
        "  }",
        "  float stepLength = (tFar - tNear) / float(uSteps);",
        "  vec4 accumulated = vec4(0.0);",
        "  for (int i = 0; i < 256; i++) {",
        "    if (i >= uSteps || accumulated.a > 0.975) break;",
        "    float distanceAlongRay = tNear + (float(i) + 0.5) * stepLength;",
        "    vec3 position = uCameraPosition + rayDirection * distanceAlongRay;",
        "    vec3 texCoord = position / (2.0 * uHalfSize) + 0.5;",
        "    float doseIntensity = texture(uVolume, texCoord).r;",
        "    if (doseIntensity >= uThreshold && doseIntensity > 0.001) {",
        "      float alpha = clamp(pow(doseIntensity, 0.72) * 0.045 * uOpacity, 0.001, 0.075);",
        "      vec3 colour = doseColour(doseIntensity);",
        "      accumulated.rgb += (1.0 - accumulated.a) * colour * alpha;",
        "      accumulated.a += (1.0 - accumulated.a) * alpha;",
        "    }",
        "  }",
        "  outColor = vec4(mix(background, accumulated.rgb, accumulated.a), 1.0);",
        "}"
    ].join("\n");

    function setStatus(message, isError = false) {
        if (!status) return;
        status.textContent = message;
        status.classList.toggle("is-error", isError);
    }

    function showEmpty(message, isError = false) {
        if (empty) {
            empty.textContent = message;
            empty.hidden = false;
        }
        canvas.hidden = true;
        loaded = false;
        [controls.threshold, controls.opacity, controls.zoom, controls.reset].forEach(control => {
            if (control) control.disabled = true;
        });
        setStatus(message, isError);
    }

    function compileShader(type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            const message = gl.getShaderInfoLog(shader) || "Unknown shader compilation error.";
            gl.deleteShader(shader);
            throw new Error(message);
        }
        return shader;
    }

    function initializeRenderer() {
        if (!gl) {
            showEmpty("WebGL 2 is unavailable. The calculated-dose axial, coronal and sagittal views remain available.", true);
            return false;
        }

        try {
            const vertex = compileShader(gl.VERTEX_SHADER, vertexSource);
            const fragment = compileShader(gl.FRAGMENT_SHADER, fragmentSource);
            program = gl.createProgram();
            gl.attachShader(program, vertex);
            gl.attachShader(program, fragment);
            gl.linkProgram(program);
            gl.deleteShader(vertex);
            gl.deleteShader(fragment);

            if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
                throw new Error(gl.getProgramInfoLog(program) || "Could not link the 3D dose shader.");
            }

            vao = gl.createVertexArray();
            gl.bindVertexArray(vao);

            const buffer = gl.createBuffer();
            gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
            gl.bufferData(
                gl.ARRAY_BUFFER,
                new Float32Array([-1, -1, 3, -1, -1, 3]),
                gl.STATIC_DRAW
            );

            const position = gl.getAttribLocation(program, "aPosition");
            gl.enableVertexAttribArray(position);
            gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

            [
                "uVolume", "uResolution", "uCameraPosition", "uCameraRight",
                "uCameraUp", "uCameraForward", "uHalfSize", "uTanHalfFov",
                "uThreshold", "uOpacity", "uSteps"
            ].forEach(name => {
                uniforms[name] = gl.getUniformLocation(program, name);
            });

            gl.useProgram(program);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.BLEND);
            gl.clearColor(0.015, 0.028, 0.045, 1);
            return true;
        } catch (error) {
            showEmpty("The 3D dose renderer could not be initialized. The 2D calculated-dose views remain available.", true);
            setStatus("3D dose renderer initialization failed: " + error.message, true);
            return false;
        }
    }

    function getAxisExtent(axis, count) {
        if (!Array.isArray(axis) || axis.length !== count || count < 2) {
            return Math.max(1, count);
        }

        const first = Number(axis[0]);
        const last = Number(axis[axis.length - 1]);
        if (!Number.isFinite(first) || !Number.isFinite(last)) {
            return Math.max(1, count);
        }

        const spacing = Math.abs(last - first) / (count - 1);
        return Math.max(spacing, Math.abs(last - first) + spacing);
    }

    function normalizeDoseVolume(preview) {
        const raw = preview.physicalDoseGyPerFraction;
        const sampled = preview.sampledDimensionsXYZ.map(Number);
        const [nx, ny, nz] = sampled;

        if (sampled.some(value => !Number.isInteger(value) || value < 2) ||
            !Array.isArray(raw) || raw.length !== ny ||
            !Array.isArray(preview.xMm) || preview.xMm.length !== nx ||
            !Array.isArray(preview.yMm) || preview.yMm.length !== ny ||
            !Array.isArray(preview.zMm) || preview.zMm.length !== nz) {
            throw new Error("The exported dose volume has invalid dimensions or physical axes.");
        }

        let maximum = Number(preview.maxGyPerFraction);
        if (!Number.isFinite(maximum) || maximum <= 0) {
            maximum = 0;
            for (let y = 0; y < ny; y++) {
                if (!Array.isArray(raw[y]) || raw[y].length !== nx) {
                    throw new Error("The exported dose volume has an incomplete Y/X plane.");
                }
                for (let x = 0; x < nx; x++) {
                    if (!Array.isArray(raw[y][x]) || raw[y][x].length !== nz) {
                        throw new Error("The exported dose volume has an incomplete Z line.");
                    }
                    for (let z = 0; z < nz; z++) {
                        const value = Number(raw[y][x][z]);
                        if (Number.isFinite(value)) maximum = Math.max(maximum, value);
                    }
                }
            }
        }

        if (!Number.isFinite(maximum) || maximum <= 0) {
            throw new Error("The exported dose volume contains no positive finite dose values.");
        }

        const voxels = new Uint8Array(nx * ny * nz);
        let offset = 0;
        for (let z = 0; z < nz; z++) {
            for (let y = 0; y < ny; y++) {
                if (!Array.isArray(raw[y]) || raw[y].length !== nx) {
                    throw new Error("The exported dose volume has an incomplete Y/X plane.");
                }
                for (let x = 0; x < nx; x++) {
                    if (!Array.isArray(raw[y][x]) || raw[y][x].length !== nz) {
                        throw new Error("The exported dose volume has an incomplete Z line.");
                    }
                    const value = Number(raw[y][x][z]);
                    const safeValue = Number.isFinite(value) ? Math.max(0, value) : 0;
                    voxels[offset++] = Math.round(Math.min(1, safeValue / maximum) * 255);
                }
            }
        }

        const physicalSize = [
            getAxisExtent(preview.xMm, nx),
            getAxisExtent(preview.yMm, ny),
            getAxisExtent(preview.zMm, nz)
        ];
        const maximumExtent = Math.max(...physicalSize);
        const normalizedHalfSize = physicalSize.map(value => 0.5 * value / maximumExtent);

        return {
            voxels,
            dimensions: sampled,
            maximum,
            halfSize: normalizedHalfSize
        };
    }

    function uploadPreview(preview) {
        if (!gl || !program) return;

        const normalized = normalizeDoseVolume(preview);
        if (texture) gl.deleteTexture(texture);

        texture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_3D, texture);
        gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
        gl.texImage3D(
            gl.TEXTURE_3D,
            0,
            gl.R8,
            normalized.dimensions[0],
            normalized.dimensions[1],
            normalized.dimensions[2],
            0,
            gl.RED,
            gl.UNSIGNED_BYTE,
            normalized.voxels
        );

        dimensions = normalized.dimensions;
        currentPreview = preview;
        maxDosePerFraction = normalized.maximum;
        fractionCount = Math.max(
            1,
            Number(preview.fractionCount || currentResults?.plan?.numOfFractions || 1)
        );
        if (preview.isDoseQuantity === false) fractionCount = 1;
        if (controls.scale) {
            controls.scale.disabled = preview.isDoseQuantity === false;
            if (preview.isDoseQuantity === false) controls.scale.value = "per_fraction";
        }
        if (controls.normalizeEnabled) {
            controls.normalizeEnabled.disabled = controls.source?.value !== "physical";
            if (controls.source?.value !== "physical") controls.normalizeEnabled.checked = false;
        }
        halfSize = normalized.halfSize;

        gl.useProgram(program);
        gl.uniform1i(uniforms.uVolume, 0);

        if (empty) empty.hidden = true;
        canvas.hidden = false;
        loaded = true;

        [controls.threshold, controls.opacity, controls.zoom, controls.reset].forEach(control => {
            if (control) control.disabled = false;
        });

        const selectedSource = controls.source?.value || "physical";
        const sourceLabel = selectedSource === "four_d"
            ? "Synthetic 4D accumulated physical dose"
            : selectedSource.startsWith("biological:")
                ? "matRad biological quantity: " + (preview.label || selectedSource.split(":")[1]) +
                    " (" + (preview.unit || "model units") + ")"
                : "Optimized static physical dose";
        setStatus(
            sourceLabel + " · " + dimensions.join(" × ") +
            " sampled voxels · rotate with drag; zoom with the slider or mouse wheel."
        );
        updateControlLabels();
        resetView();
    }

    function getDisplayScale() {
        const isDoseQuantity = currentPreview?.isDoseQuantity !== false;
        const scale = isDoseQuantity
            ? (controls.scale?.value === "per_fraction" ? 1 : fractionCount)
            : 1;
        let normalization = 1;

        if (controls.source?.value === "physical" && controls.normalizeEnabled?.checked) {
            const targetName = String(controls.normalizeTarget?.value || "");
            const referenceDose = Number(controls.normalizeReference?.value);
            const target = (currentResults?.structures || []).find(
                structure => structure.name === targetName
            );
            const observedD95 = Number(target?.metricsTotalCourseGy?.D_95);
            if (targetName && Number.isFinite(referenceDose) && referenceDose > 0 &&
                Number.isFinite(observedD95) && observedD95 > 0) {
                normalization = referenceDose / observedD95;
            }
        }
        return scale * normalization;
    }

    function updateControlLabels() {
        if (controls.thresholdValue && controls.threshold) {
            controls.thresholdValue.textContent = controls.threshold.value + "%";
        }
        if (controls.opacityValue && controls.opacity) {
            controls.opacityValue.textContent = controls.opacity.value + "%";
        }
        if (controls.zoomValue && controls.zoom) {
            controls.zoomValue.textContent = Math.round(Number(controls.zoom.value)) + "%";
        }

        if (maximumLabel) {
            const maximum = maxDosePerFraction * getDisplayScale();
            const isDoseQuantity = currentPreview?.isDoseQuantity !== false;
            const baseUnit = currentPreview?.unit || "Gy";
            const unit = isDoseQuantity
                ? (controls.scale?.value === "per_fraction" ? baseUnit + " / fraction" : baseUnit + " total course")
                : baseUnit;
            maximumLabel.textContent = Number.isFinite(maximum)
                ? maximum.toFixed(3) + " " + unit
                : "Quantity scale unavailable";
        }
    }

    function resizeCanvas() {
        const rectangle = canvas.getBoundingClientRect();
        if (rectangle.width < 1 || rectangle.height < 1) return;

        const density = Math.min(window.devicePixelRatio || 1, 1.35);
        const width = Math.max(320, Math.min(1100, Math.round(rectangle.width * density)));
        const height = Math.max(240, Math.min(760, Math.round(rectangle.height * density)));

        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
    }

    function vectorLength(value) {
        return Math.hypot(value[0], value[1], value[2]);
    }

    function normalize(value) {
        const length = vectorLength(value) || 1;
        return value.map(component => component / length);
    }

    function cross(a, b) {
        return [
            a[1] * b[2] - a[2] * b[1],
            a[2] * b[0] - a[0] * b[2],
            a[0] * b[1] - a[1] * b[0]
        ];
    }

    function draw() {
        if (!gl || !program || !texture || !loaded) return;
        resizeCanvas();

        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_3D, texture);

        const cosPitch = Math.cos(pitch);
        const cameraPosition = [
            radius * Math.sin(yaw) * cosPitch,
            radius * Math.sin(pitch),
            radius * Math.cos(yaw) * cosPitch
        ];
        const forward = normalize(cameraPosition.map(value => -value));
        const worldUp = [0, 1, 0];
        const right = normalize(cross(forward, worldUp));
        const up = normalize(cross(right, forward));

        gl.uniform2f(uniforms.uResolution, canvas.width, canvas.height);
        gl.uniform3fv(uniforms.uCameraPosition, cameraPosition);
        gl.uniform3fv(uniforms.uCameraRight, right);
        gl.uniform3fv(uniforms.uCameraUp, up);
        gl.uniform3fv(uniforms.uCameraForward, forward);
        gl.uniform3fv(uniforms.uHalfSize, halfSize);
        gl.uniform1f(uniforms.uTanHalfFov, Math.tan(25 * Math.PI / 180));
        gl.uniform1f(
            uniforms.uThreshold,
            Math.max(0, Math.min(0.95, Number(controls.threshold?.value || 0) / 100))
        );
        gl.uniform1f(
            uniforms.uOpacity,
            Math.max(0, Math.min(1, Number(controls.opacity?.value || 70) / 100))
        );
        gl.uniform1i(uniforms.uSteps, 220);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function setZoomPercent(value) {
        const requested = Number(value);
        const zoomPercent = Number.isFinite(requested)
            ? Math.max(MIN_ZOOM_PERCENT, Math.min(MAX_ZOOM_PERCENT, requested))
            : 100;

        radius = DEFAULT_CAMERA_RADIUS * 100 / zoomPercent;
        if (controls.zoom) controls.zoom.value = String(Math.round(zoomPercent));
        updateControlLabels();
        draw();
    }

    function syncZoomSliderFromRadius() {
        const zoomPercent = DEFAULT_CAMERA_RADIUS * 100 / radius;
        if (controls.zoom) {
            controls.zoom.value = String(Math.round(
                Math.max(MIN_ZOOM_PERCENT, Math.min(MAX_ZOOM_PERCENT, zoomPercent))
            ));
        }
        updateControlLabels();
    }

    function resetView() {
        yaw = 0.55;
        pitch = 0.18;
        radius = DEFAULT_CAMERA_RADIUS;
        if (controls.threshold) controls.threshold.value = "5";
        if (controls.opacity) controls.opacity.value = "75";
        if (controls.zoom) controls.zoom.value = "100";
        updateControlLabels();
        draw();
    }

    function handleResults(event) {
        const detail = event?.detail || {};
        if (detail.results) currentResults = detail.results;
        const source = controls.source;
        if (!currentResults || !source) return;

        const fourDOption = Array.from(source.options).find(option => option.value === "four_d");
        const fourDAvailable = currentResults?.dosePreviewFourD?.available === true;
        if (fourDOption) {
            fourDOption.disabled = !fourDAvailable;
            fourDOption.hidden = !fourDAvailable;
        }

        const biological = currentResults?.dosePreviewBiological || {};
        Array.from(source.options).filter(option => option.value.startsWith("biological:")).forEach(option => {
            const key = option.value.slice("biological:".length);
            const available = biological[key]?.available === true;
            option.disabled = !available;
            option.hidden = !available;
        });

        const selected = Array.from(source.options).find(option => option.value === source.value);
        if (!selected || selected.disabled || selected.hidden) source.value = "physical";

        const preview = source.value === "four_d"
            ? currentResults.dosePreviewFourD
            : source.value.startsWith("biological:")
                ? biological[source.value.slice("biological:".length)]
                : currentResults.dosePreview;

        if (!preview || preview.available !== true) {
            showEmpty(
                preview?.reason ||
                "Run or load a calculation with the selected dose/biological quantity preview."
            );
            return;
        }

        try {
            uploadPreview(preview);
        } catch (error) {
            showEmpty("The selected volume could not be rendered in 3D: " + error.message, true);
            console.error("Medical Math 3D dose viewer:", error);
        }
    }

    if (initializeRenderer()) {
        [controls.threshold, controls.opacity].forEach(control => {
            control?.addEventListener("input", () => {
                updateControlLabels();
                draw();
            });
        });

        [controls.scale, controls.normalizeEnabled, controls.normalizeTarget, controls.normalizeReference]
            .forEach(control => {
                control?.addEventListener("input", () => {
                    updateControlLabels();
                    draw();
                });
                control?.addEventListener("change", () => {
                    updateControlLabels();
                    draw();
                });
            });

        controls.zoom?.addEventListener("input", () => {
            setZoomPercent(controls.zoom.value);
        });

        controls.reset?.addEventListener("click", resetView);

        controls.source?.addEventListener("change", () => {
            if (currentResults) handleResults({ detail: { results: currentResults } });
        });

        canvas.addEventListener("pointerdown", event => {
            if (!loaded) return;
            dragging = true;
            pointerX = event.clientX;
            pointerY = event.clientY;
            canvas.setPointerCapture(event.pointerId);
            canvas.classList.add("is-dragging");
        });

        canvas.addEventListener("pointermove", event => {
            if (!dragging) return;
            const deltaX = event.clientX - pointerX;
            const deltaY = event.clientY - pointerY;
            pointerX = event.clientX;
            pointerY = event.clientY;
            yaw -= deltaX * 0.008;
            pitch = Math.max(-1.35, Math.min(1.35, pitch + deltaY * 0.008));
            draw();
        });

        const stopDragging = () => {
            dragging = false;
            canvas.classList.remove("is-dragging");
        };
        canvas.addEventListener("pointerup", stopDragging);
        canvas.addEventListener("pointercancel", stopDragging);
        canvas.addEventListener("lostpointercapture", stopDragging);

        canvas.addEventListener("wheel", event => {
            if (!loaded) return;
            event.preventDefault();
            radius = Math.max(
                MIN_CAMERA_RADIUS,
                Math.min(MAX_CAMERA_RADIUS, radius + event.deltaY * 0.002)
            );
            syncZoomSliderFromRadius();
            draw();
        }, { passive: false });

        window.addEventListener("resize", draw);
    }

    updateControlLabels();
    showEmpty("Load or run a matRad calculation to render the calculated physical-dose volume in 3D.");
    window.addEventListener("medicalmath:results-loaded", handleResults);
})();