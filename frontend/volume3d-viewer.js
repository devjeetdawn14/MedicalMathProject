(() => {
    "use strict";

    const $ = id => document.getElementById(id);
    const canvas = $("ctVolume3DCanvas");
    const empty = $("ctVolume3DEmpty");
    const status = $("ctVolume3DStatus");
    if (!canvas) return;

    const controls = {
        width: $("ctVolume3DWidth"),
        level: $("ctVolume3DLevel"),
        opacity: $("ctVolume3DOpacity"),
        widthValue: $("ctVolume3DWidthValue"),
        levelValue: $("ctVolume3DLevelValue"),
        opacityValue: $("ctVolume3DOpacityValue"),
        reset: $("ctVolume3DReset")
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
    let textureDimensions = [0, 0, 0];
    let sourceDimensions = [0, 0, 0];
    let yaw = 0.55;
    let pitch = 0.18;
    let radius = 2.25;
    let dragging = false;
    let pointerX = 0;
    let pointerY = 0;
    let loaded = false;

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
        "uniform float uWindowWidth;",
        "uniform float uWindowLevel;",
        "uniform float uOpacity;",
        "uniform int uSteps;",
        "out vec4 outColor;",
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
        "  if (tFar <= tNear) {",
        "    outColor = vec4(0.015, 0.035, 0.055, 1.0);",
        "    return;",
        "  }",
        "  float stepLength = (tFar - tNear) / float(uSteps);",
        "  vec4 accumulated = vec4(0.0);",
        "  for (int i = 0; i < 256; i++) {",
        "    if (i >= uSteps || accumulated.a > 0.985) break;",
        "    float distanceAlongRay = tNear + (float(i) + 0.5) * stepLength;",
        "    vec3 position = uCameraPosition + rayDirection * distanceAlongRay;",
        "    vec3 texCoord = position / (2.0 * uHalfSize) + 0.5;",
        "    float encodedHu = texture(uVolume, texCoord).r;",
        "    float hu = encodedHu * 4095.0 - 1024.0;",
        "    float gray = clamp((hu - (uWindowLevel - uWindowWidth * 0.5)) / uWindowWidth, 0.0, 1.0);",
        "    float tissue = smoothstep(0.06, 0.42, gray);",
        "    float dense = smoothstep(0.58, 0.92, gray);",
        "    float alpha = (tissue * 0.007 + dense * 0.025) * uOpacity;",
        "    alpha = clamp(alpha, 0.0, 0.18);",
        "    vec3 colour = mix(vec3(0.16, 0.43, 0.61), vec3(0.94, 0.97, 1.0), gray);",
        "    accumulated.rgb += (1.0 - accumulated.a) * colour * alpha;",
        "    accumulated.a += (1.0 - accumulated.a) * alpha;",
        "  }",
        "  vec3 background = vec3(0.015, 0.035, 0.055);",
        "  outColor = vec4(mix(background, accumulated.rgb, accumulated.a), 1.0);",
        "}"
    ].join("\n");

    function setStatus(message, isError = false) {
        if (!status) return;
        status.textContent = message;
        status.classList.toggle("is-error", isError);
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
            showEmpty("This browser or graphics adapter does not support WebGL 2. The 2D CT and MPR viewers remain available.");
            setStatus("WebGL 2 is unavailable in this browser.", true);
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
                throw new Error(gl.getProgramInfoLog(program) || "Could not link the 3D viewer shader.");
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

            const uniformNames = [
                "uVolume", "uResolution", "uCameraPosition", "uCameraRight",
                "uCameraUp", "uCameraForward", "uHalfSize", "uTanHalfFov",
                "uWindowWidth", "uWindowLevel", "uOpacity", "uSteps"
            ];
            uniformNames.forEach(name => {
                uniforms[name] = gl.getUniformLocation(program, name);
            });

            gl.useProgram(program);
            gl.disable(gl.DEPTH_TEST);
            gl.disable(gl.BLEND);
            gl.clearColor(0.015, 0.035, 0.055, 1);
            return true;
        } catch (error) {
            showEmpty("The 3D renderer could not be initialized. The 2D CT and MPR viewers remain available.");
            setStatus("3D renderer initialization failed: " + error.message, true);
            return false;
        }
    }

    function showEmpty(message) {
        if (empty) {
            empty.textContent = message;
            empty.hidden = false;
        }
        canvas.hidden = true;
        loaded = false;
        Object.values(controls).forEach(control => {
            if (control && control !== controls.widthValue &&
                control !== controls.levelValue && control !== controls.opacityValue) {
                control.disabled = true;
            }
        });
    }

    function enableControls(enabled) {
        [controls.width, controls.level, controls.opacity, controls.reset]
            .forEach(control => {
                if (control) control.disabled = !enabled;
            });
    }

    function downsampleVolume(ctVolume) {
        const dimensions = ctVolume.dimensions.map(Number);
        const spacing = ctVolume.spacing.map(Number);
        const source = ctVolume.data;

        if (dimensions.length !== 3 || spacing.length !== 3 ||
            dimensions.some(value => !Number.isInteger(value) || value < 2) ||
            spacing.some(value => !Number.isFinite(value) || value <= 0) ||
            !source || source.length !== dimensions[0] * dimensions[1] * dimensions[2]) {
            throw new Error("CT volume dimensions, spacing, or voxel data are invalid.");
        }

        const stride = Math.max(1, Math.ceil(Math.max(...dimensions) / 112));
        const sampled = dimensions.map(size => Math.ceil((size - 1) / stride) + 1);
        const [sourceX, sourceY, sourceZ] = dimensions;
        const [sampleX, sampleY, sampleZ] = sampled;
        const encoded = new Uint8Array(sampleX * sampleY * sampleZ);

        let targetIndex = 0;
        for (let z = 0; z < sampleZ; z++) {
            const sourceZIndex = Math.min(z * stride, sourceZ - 1);
            for (let y = 0; y < sampleY; y++) {
                const sourceYIndex = Math.min(y * stride, sourceY - 1);
                const base = sourceZIndex * sourceX * sourceY + sourceYIndex * sourceX;
                for (let x = 0; x < sampleX; x++) {
                    const sourceXIndex = Math.min(x * stride, sourceX - 1);
                    const hu = Number(source[base + sourceXIndex]);
                    const safeHu = Number.isFinite(hu) ? hu : -1024;
                    const normalized = Math.max(0, Math.min(1, (safeHu + 1024) / 4095));
                    encoded[targetIndex++] = Math.round(normalized * 255);
                }
            }
        }

        const physicalSize = dimensions.map((size, index) => size * spacing[index]);
        const maximumExtent = Math.max(...physicalSize);
        return {
            data: encoded,
            dimensions: sampled,
            physicalSize,
            halfSize: physicalSize.map(value => 0.5 * value / maximumExtent),
            stride
        };
    }

    function uploadVolume(ctVolume) {
        if (!gl || !program) return;

        const sampled = downsampleVolume(ctVolume);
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
            sampled.dimensions[0],
            sampled.dimensions[1],
            sampled.dimensions[2],
            0,
            gl.RED,
            gl.UNSIGNED_BYTE,
            sampled.data
        );

        textureDimensions = sampled.dimensions;
        sourceDimensions = ctVolume.dimensions;
        halfSize = sampled.halfSize;

        gl.useProgram(program);
        gl.uniform1i(uniforms.uVolume, 0);

        empty.hidden = true;
        canvas.hidden = false;
        enableControls(true);
        loaded = true;

        setStatus(
            "CT volume " + sourceDimensions.join(" × ") +
            " voxels (" + ctVolume.units + ") · 3D texture " +
            textureDimensions.join(" × ") + " · downsample stride " + sampled.stride +
            " · physical proportions preserved."
        );

        resetView();
    }

    function vectorSubtract(a, b) {
        return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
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

    function resizeCanvas() {
        const rectangle = canvas.getBoundingClientRect();
        if (rectangle.width < 1 || rectangle.height < 1) return;

        const density = Math.min(window.devicePixelRatio || 1, 1.2);
        const width = Math.max(320, Math.min(960, Math.round(rectangle.width * density)));
        const height = Math.max(240, Math.min(680, Math.round(rectangle.height * density)));

        if (canvas.width !== width || canvas.height !== height) {
            canvas.width = width;
            canvas.height = height;
        }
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
        gl.uniform1f(uniforms.uTanHalfFov, Math.tan(26 * Math.PI / 180));
        gl.uniform1f(uniforms.uWindowWidth, Number(controls.width.value));
        gl.uniform1f(uniforms.uWindowLevel, Number(controls.level.value));
        gl.uniform1f(uniforms.uOpacity, Number(controls.opacity.value) / 100);
        gl.uniform1i(uniforms.uSteps, 180);

        gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    function resetView() {
        yaw = 0.55;
        pitch = 0.18;
        radius = 2.25;
        if (controls.width) controls.width.value = "400";
        if (controls.level) controls.level.value = "40";
        if (controls.opacity) controls.opacity.value = "85";
        updateControlLabels();
        draw();
    }

    function updateControlLabels() {
        controls.widthValue.textContent = controls.width.value;
        controls.levelValue.textContent = controls.level.value;
        controls.opacityValue.textContent = controls.opacity.value + "%";
    }

    if (initializeRenderer()) {
        [controls.width, controls.level, controls.opacity].forEach(control => {
            control.addEventListener("input", () => {
                updateControlLabels();
                draw();
            });
        });

        controls.reset.addEventListener("click", resetView);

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
            radius = Math.max(1.25, Math.min(4.5, radius + event.deltaY * 0.002));
            draw();
        }, { passive: false });

        window.addEventListener("resize", draw);
    }

    updateControlLabels();
    showEmpty("Load a CT DICOM series to render the volume in 3D.");

    window.medicalMathVolume3D = {
        onCTVolumeLoaded(ctVolume) {
            try {
                if (!gl || !program) return;
                uploadVolume(ctVolume);
            } catch (error) {
                showEmpty("The CT volume could not be rendered in 3D. The 2D CT and MPR viewers remain available.");
                setStatus("3D volume rendering failed: " + error.message, true);
                console.error("Medical Math 3D viewer:", error);
            }
        }
    };
})();
