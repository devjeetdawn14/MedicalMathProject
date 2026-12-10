"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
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
    assert.match(await response.text(), /Medical Math/);

    const methodResponse = await fetch(base + "/", { method: "POST" });
    assert.equal(methodResponse.status, 405);
});
