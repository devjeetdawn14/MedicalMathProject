"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { createApp, normalizeServerOptions } = require("../server");

function listen(server) {
    return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
}

function close(server) {
    return new Promise(resolve => server.close(resolve));
}

test("backend server defaults to the local workstation host and port", () => {
    assert.deepEqual(normalizeServerOptions({}), {
        host: "localhost",
        port: 5000
    });
});

test("backend server rejects invalid ports", () => {
    assert.throws(() => normalizeServerOptions({ port: 0 }), /PORT must be an integer/);
    assert.throws(() => normalizeServerOptions({ port: 65536 }), /PORT must be an integer/);
    assert.throws(() => normalizeServerOptions({ port: "not-a-port" }), /PORT must be an integer/);
});

test("backend health route is available from a created Express app", async t => {
    const server = http.createServer(createApp({ host: "127.0.0.1", port: 5000 }));
    await listen(server);
    t.after(() => close(server));

    const address = server.address();
    const response = await fetch("http://127.0.0.1:" + address.port + "/");
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.status, "success");
    assert.equal(body.host, "127.0.0.1");
});

test("backend CORS allows only the configured local frontend origins", async t => {
    const server = http.createServer(createApp({ host: "127.0.0.1", port: 5000 }));
    await listen(server);
    t.after(() => close(server));

    const base = "http://127.0.0.1:" + server.address().port;
    const allowed = await fetch(base + "/", {
        headers: { Origin: "http://localhost:8080" }
    });
    assert.equal(allowed.headers.get("access-control-allow-origin"), "http://localhost:8080");

    const blocked = await fetch(base + "/", {
        headers: { Origin: "https://untrusted.example" }
    });
    assert.notEqual(blocked.headers.get("access-control-allow-origin"), "https://untrusted.example");
});
