"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const frontendRoot = path.join(__dirname, "..", "..", "frontend");
const html = fs.readFileSync(path.join(frontendRoot, "index.html"), "utf8");
const shellCss = fs.readFileSync(path.join(frontendRoot, "app-shell.css"), "utf8");
const script = fs.readFileSync(path.join(frontendRoot, "script.js"), "utf8");
const researchToolsCss = fs.readFileSync(path.join(frontendRoot, "research-tools.css"), "utf8");
const researchTools = fs.readFileSync(path.join(frontendRoot, "research-tools.js"), "utf8");

test("sidebar no longer renders the unwanted bottom footer", () => {
    const sidebarStart = html.indexOf('<aside class="app-sidebar"');
    const sidebarEnd = html.indexOf("</aside>", sidebarStart);
    assert.ok(sidebarStart >= 0 && sidebarEnd > sidebarStart, "sidebar markup exists");
    const sidebar = html.slice(sidebarStart, sidebarEnd);
    assert.doesNotMatch(sidebar, /app-sidebar-bottom|app-sidebar-caption|app-environment/);
    assert.doesNotMatch(sidebar, /Educational and research prototype/);
});

test("desktop sidebar keeps its navigation independently scrollable", () => {
    const desktopRule = shellCss.slice(
        shellCss.lastIndexOf("@media (min-width: 851px)")
    );
    assert.match(desktopRule, /\.app-nav\s*\{[\s\S]*?overflow-y:\s*auto/);
    assert.match(desktopRule, /\.app-sidebar\s*\{[\s\S]*?height:\s*100dvh/);
    assert.match(script, /if \(hash === "#dashboard"\)\s*\{\s*nav\.scrollTop = 0;/);
    assert.match(script, /activeLink\.scrollIntoView\(\{ block: "nearest"/);
});

test("research inventory tables keep readable columns inside horizontal scroll wrappers", () => {
    assert.match(
        researchTools,
        /table\\.className = "ta-resource-table ta-resource-table-" \\+ headers\\.length \\+ "-columns";/
    );
    assert.match(
        researchToolsCss,
        /\\.ta-resource-table-scroll\\s*\\{[^}]*overflow-x:\\s*auto/
    );
    assert.match(
        researchToolsCss,
        /\\.ta-resource-table-10-columns\\s*\\{\\s*min-width:\\s*1120px;/
    );
    assert.match(
        researchToolsCss,
        /\\.ta-resource-table-7-columns\\s*\\{\\s*min-width:\\s*820px;/
    );
  });
  
test("DVH note and graph remain inside the same chart panel", () => {
    const panelStart = html.indexOf('<section class="ta-chart-panel" id="taDVHAnalysis">');
    const panelEnd = html.indexOf("</section>", panelStart);
    assert.ok(panelStart >= 0 && panelEnd > panelStart, "DVH chart section exists");

    const panel = html.slice(panelStart, panelEnd);
    const note = panel.indexOf('id="taBiologicalDoseNote"');
    const graph = panel.indexOf('<div class="ta-chart-container">');
    const canvas = panel.indexOf('id="taDvhCanvas"');
    const axis = panel.indexOf('class="ta-axis-caption"');

    assert.ok(note >= 0, "BED/EQD2 note exists");
    assert.ok(graph > note, "graph container follows the metric note");
    assert.ok(canvas > graph, "DVH canvas is nested in the graph container");
    assert.ok(axis > canvas, "axis caption follows the graph");
    assert.doesNotMatch(
        panel.slice(note, graph),
        /<\/div>\s*$/,
        "there must not be an extra closing div between the note and graph"
    );
});
