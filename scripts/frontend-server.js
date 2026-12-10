/*
 * Medical Math — local development frontend server.
 * Serves only the frontend directory and binds to loopback by default.
 */
"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { URL } = require("node:url");

const FRONTEND_ROOT = path.resolve(__dirname, "../frontend");
const HOST = process.env.FRONTEND_HOST || "localhost";
const PORT = Number(process.env.FRONTEND_PORT || 8080);

const CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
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

function createFrontendServer() {
    return http.createServer((request, response) => {
        if (request.method !== "GET" && request.method !== "HEAD") {
            response.writeHead(405, { Allow: "GET, HEAD" });
            response.end("Method Not Allowed");
            return;
        }

        let pathname;
        try {
            pathname = new URL(request.url, "http://" + HOST + ":" + PORT).pathname;
        } catch (_) {
            response.writeHead(400);
            response.end("Bad Request");
            return;
        }

        const filePath = resolveFrontendPath(pathname);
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
                    "connect-src 'self' http://localhost:5000 http://127.0.0.1:5000",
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

    const server = createFrontendServer();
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
