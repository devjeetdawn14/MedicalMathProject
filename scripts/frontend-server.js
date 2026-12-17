/*
 * Medical Math — local development frontend server.
 * Serves the frontend and proxies same-origin API requests to the loopback backend.
 */
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");

const FRONTEND_ROOT = path.resolve(__dirname, "../frontend");
const HOST = process.env.FRONTEND_HOST || "localhost";
const PORT = Number(process.env.FRONTEND_PORT || 8080);
const API_HOST = process.env.MEDICAL_MATH_API_HOST || "localhost";
const API_PORT = Number(process.env.MEDICAL_MATH_API_PORT || 5000);

const CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".wasm": "application/wasm",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff": "font/woff",
    ".woff2": "font/woff2"
};

function resolveFrontendPath(urlPath) {
    let decoded;
    try {
        decoded = decodeURIComponent(urlPath);
    } catch (_) {
        return null;
    }

    const requested = decoded === "/" ? "/index.html" : decoded;
    const target = path.resolve(FRONTEND_ROOT, "." + requested);
    const relative = path.relative(FRONTEND_ROOT, target);

    if (relative.startsWith("..") || path.isAbsolute(relative)) {
        return null;
    }
    return target;
}

function proxyApiRequest(request, response, options = {}) {
    const apiHost = options.apiHost || API_HOST;
    const apiPort = options.apiPort == null ? API_PORT : Number(options.apiPort);

    const headers = { ...request.headers };
    delete headers.host;
    delete headers.origin;
    delete headers.referer;
    delete headers.connection;
    delete headers["keep-alive"];
    delete headers.upgrade;

    const upstream = http.request({
        hostname: apiHost,
        port: apiPort,
        method: request.method,
        path: request.url,
        headers
    }, upstreamResponse => {
        const responseHeaders = { ...upstreamResponse.headers };
        delete responseHeaders.connection;
        delete responseHeaders["keep-alive"];
        delete responseHeaders["transfer-encoding"];
        response.writeHead(upstreamResponse.statusCode || 502, responseHeaders);
        upstreamResponse.pipe(response);
    });

    upstream.on("error", () => {
        if (!response.headersSent) {
            response.writeHead(502, {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-store"
            });
        }
        response.end(JSON.stringify({
            status: "error",
            message: "The Medical Math local API is unavailable. Check that the backend is running."
        }));
    });

    request.on("aborted", () => upstream.destroy());
    response.on("close", () => {
        if (!response.writableEnded) upstream.destroy();
    });
    request.pipe(upstream);
}

function createFrontendServer(options = {}) {
    return http.createServer((request, response) => {
        let pathname;
        try {
            pathname = new URL(request.url, "http://" + HOST + ":" + PORT).pathname;
        } catch (_) {
            response.writeHead(400);
            response.end("Bad Request");
            return;
        }

        // All devices use the website origin for API traffic. The backend and
        // GNU Octave remain private to the host machine on localhost.
        if (pathname.startsWith("/api/")) {
            proxyApiRequest(request, response, options);
            return;
        }

        if (request.method !== "GET" && request.method !== "HEAD") {
            response.writeHead(405, { Allow: "GET, HEAD" });
            response.end("Method Not Allowed");
            return;
        }

        // The RTSTRUCT Vite build is published as a self-contained static
        // sub-application under frontend/rtstruct-workstation.
        const routedPath = pathname === "/rtstruct-workstation" ||
            pathname === "/rtstruct-workstation/"
            ? "/rtstruct-workstation/index.html"
            : pathname;
        const filePath = resolveFrontendPath(routedPath);
        if (!filePath) {
            response.writeHead(404);
            response.end("Not Found");
            return;
        }

        fs.stat(filePath, (statError, stat) => {
            if (statError || !stat.isFile()) {
                response.writeHead(404);
                response.end("Not Found");
                return;
            }

            const extension = path.extname(filePath).toLowerCase();
            response.writeHead(200, {
                "Content-Type": CONTENT_TYPES[extension] || "application/octet-stream",
                "Content-Length": stat.size,
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
                "Referrer-Policy": "no-referrer",
                "X-Frame-Options": "DENY",
                "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
                "Content-Security-Policy": [
                    "default-src 'self'",
                    "script-src 'self' https://unpkg.com 'unsafe-inline'",
                    "style-src 'self' 'unsafe-inline'",
                    "img-src 'self' data: blob:",
                    "font-src 'self' data:",
                    "connect-src 'self'",
                    "worker-src 'self' blob:",
                    "object-src 'none'",
                    "base-uri 'self'",
                    "frame-ancestors 'none'"
                ].join("; ")
            });

            if (request.method === "HEAD") {
                response.end();
                return;
            }

            const stream = fs.createReadStream(filePath);
            stream.on("error", () => {
                if (!response.headersSent) response.writeHead(500);
                response.end();
            });
            stream.pipe(response);
        });
    });
}

function startFrontendServer(options = {}) {
    const host = options.host || HOST;
    const port = options.port == null ? PORT : Number(options.port);

    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error("Frontend port must be an integer between 1 and 65535.");
    }

    const server = createFrontendServer(options);
    server.listen(port, host, () => {
        console.log("Medical Math frontend running at http://" + host + ":" + port);
    });
    return server;
}

if (require.main === module) {
    startFrontendServer();
}

module.exports = {
    createFrontendServer,
    resolveFrontendPath,
    startFrontendServer
};
