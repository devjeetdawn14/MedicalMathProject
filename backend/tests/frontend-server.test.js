"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const {
    createFrontendServer,
    resolveFrontendPath
} = require("../../scripts/frontend-server");

test("frontend path resolution serves index.html for the root", () => {
    assert.equal(
        resolveFrontendPath("/"),
        path.resolve(__dirname, "../../frontend/index.html")
    );
});

test("frontend path resolution rejects paths outside the frontend root", () => {
    assert.equal(resolveFrontendPath("/../backend/server.js"), null);
    assert.equal(resolveFrontendPath("/%2e%2e/backend/server.js"), null);
});

test("frontend root index exists and is a file", () => {
    const indexPath = resolveFrontendPath("/");
    assert.ok(fs.existsSync(indexPath));
    assert.ok(fs.statSync(indexPath).isFile());
});

test("frontend server serves the local index and rejects unsupported methods", async t => {
    const server = createFrontendServer();
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise(resolve => server.close(resolve)));

    const address = server.address();
    const base = "http://127.0.0.1:" + address.port;

    const response = await fetch(base + "/");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.match(response.headers.get("content-security-policy"), /default-src 'self'/);
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.ok(response.headers.get("content-security-policy").includes("connect-src 'self'"));
    assert.ok(!response.headers.get("content-security-policy").includes("localhost:5000"));
    assert.ok(response.headers.get("content-security-policy").includes("connect-src 'self'"));
    assert.ok(!response.headers.get("content-security-policy").includes("localhost:5000"));
    assert.match(await response.text(), /Medical Math/);

    const methodResponse = await fetch(base + "/", { method: "POST" });
    assert.equal(methodResponse.status, 405);
});


test("frontend server proxies same-origin API requests and strips browser Origin", async t => {
    let captured = null;
    const apiServer = http.createServer((request, response) => {
        const chunks = [];
        request.on("data", chunk => chunks.push(chunk));
        request.on("end", () => {
            captured = {
                method: request.method,
                url: request.url,
                origin: request.headers.origin,
                contentType: request.headers["content-type"],
                body: Buffer.concat(chunks).toString("utf8")
            };
            response.writeHead(200, { "Content-Type": "application/json" });
            response.end(JSON.stringify({ status: "success", received: captured.body }));
        });
    });
    await new Promise((resolve, reject) => {
        apiServer.once("error", reject);
        apiServer.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise(resolve => apiServer.close(resolve)));

    const frontend = createFrontendServer({
        apiHost: "127.0.0.1",
        apiPort: apiServer.address().port
    });
    await new Promise((resolve, reject) => {
        frontend.once("error", reject);
        frontend.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise(resolve => frontend.close(resolve)));

    const payload = JSON.stringify({ sessionId: "research-session" });
    const response = await fetch(
        "http://127.0.0.1:" + frontend.address().port + "/api/matrad/workspace/sessions",
        {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                "Origin": "https://medical-math-example.trycloudflare.com"
            },
            body: payload
        }
    );

    assert.equal(response.status, 200);
    assert.equal(captured.method, "POST");
    assert.equal(captured.url, "/api/matrad/workspace/sessions");
    assert.equal(captured.origin, undefined);
    assert.equal(captured.contentType, "application/json");
    assert.equal(captured.body, payload);
});

test("frontend API proxy preserves binary DICOM upload bodies", async t => {
    let captured = null;
    const apiServer = http.createServer((request, response) => {
        const chunks = [];
        request.on("data", chunk => chunks.push(chunk));
        request.on("end", () => {
            captured = {
                method: request.method,
                contentType: request.headers["content-type"],
                body: Buffer.concat(chunks)
            };
            response.writeHead(201, { "Content-Type": "application/json" });
            response.end(JSON.stringify({ status: "success" }));
        });
    });
    await new Promise((resolve, reject) => {
        apiServer.once("error", reject);
        apiServer.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise(resolve => apiServer.close(resolve)));

    const frontend = createFrontendServer({
        apiHost: "127.0.0.1",
        apiPort: apiServer.address().port
    });
    await new Promise((resolve, reject) => {
        frontend.once("error", reject);
        frontend.listen(0, "127.0.0.1", resolve);
    });
    t.after(() => new Promise(resolve => frontend.close(resolve)));

    const source = Buffer.from([0, 1, 2, 3, 254, 255]);
    const response = await fetch(
        "http://127.0.0.1:" + frontend.address().port + "/api/matrad/dicom/sessions/test/files/ct/0",
        {
            method: "PUT",
            headers: { "Content-Type": "application/dicom" },
            body: source
        }
    );

    assert.equal(response.status, 201);
    assert.equal(captured.method, "PUT");
    assert.equal(captured.contentType, "application/dicom");
    assert.deepEqual(captured.body, source);
});
