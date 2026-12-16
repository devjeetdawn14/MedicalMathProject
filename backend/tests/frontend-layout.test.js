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
    assert.match(script, /const navRect = nav\.getBoundingClientRect\(\);/);
    assert.match(script, /const linkRect = activeLink\.getBoundingClientRect\(\);/);
    assert.doesNotMatch(script, /activeLink\.scrollIntoView/);
    assert.match(script, /nav\.scrollTop \+= linkRect\.bottom - navRect\.bottom/);
});

test("research inventory tables keep readable columns inside horizontal scroll wrappers", () => {
    assert.ok(
        researchTools.includes('table.className = "ta-resource-table ta-resource-table-" + headers.length + "-columns";')
    );
    assert.ok(researchToolsCss.includes("overflow-x: auto; overflow-y: hidden;"));
    assert.ok(researchToolsCss.includes(".ta-resource-table-10-columns { min-width: 1120px; }"));
    assert.ok(researchToolsCss.includes(".ta-resource-table-7-columns { min-width: 820px; }"));
    assert.ok(researchToolsCss.includes(".ta-resource-table-5-columns { min-width: 640px; }"));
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

test("sidebar links follow the actual top-to-bottom website section order", () => {
    const sidebarStart = html.indexOf('<nav class="app-nav"');
    const sidebarEnd = html.indexOf("</nav>", sidebarStart);
    assert.ok(sidebarStart >= 0 && sidebarEnd > sidebarStart, "primary navigation exists");
    const nav = html.slice(sidebarStart, sidebarEnd);
    const links = Array.from(nav.matchAll(/href="#([^"]+)"/g), match => match[1]);
    assert.deepEqual(links, [
        "dashboard",
        "ct-viewer",
        "dose-workspace",
        "mpr-workspace",
        "ct-volume-3d",
        "taPlanningConfig",
        "taWorkspacePanel",
        "taPlanComparison",
        "taResearchTools",
        "taRunButton",
        "taDVHAnalysis",
        "taCustomDVHEvaluation",
        "taPlanDoseVisualization"
    ]);
    const targetPositions = links.map(id => html.indexOf('id="' + id + '"'));
    assert.ok(targetPositions.every(position => position >= 0), "all navigation destinations exist");
    assert.deepEqual(
        targetPositions,
        [...targetPositions].sort((a, b) => a - b),
        "navigation destinations follow their order in the page"
    );
    links.forEach(id => {
        assert.match(html, new RegExp('id="' + id + '"'), "navigation target exists: " + id);
    });
});

test("dashboard is simplified to five primary workspaces while preserving connection controls", () => {
    assert.match(html, /id="connectionStatus"/);
    assert.match(html, /id="connectButton"/);
    const tiles = html.match(/<a class="dashboard-module-tile"[\\s\\S]*?<\\/a>/g) || [];
    const primaryTiles = tiles.filter(tile => !tile.includes("01A · SEGMENTATION"));
    const segmentationTiles = tiles.filter(tile => tile.includes("01A · SEGMENTATION"));

    assert.equal(primaryTiles.length, 5, "the five primary workspaces remain available");
    assert.equal(segmentationTiles.length, 1, "the RTSTRUCT segmentation shortcut is present exactly once");
    assert.match(segmentationTiles[0], /href="\\/rtstruct-workstation\\/"/);
    assert.match(segmentationTiles[0], /Create RTSTRUCT/);
    assert.match(html, /id="dashboardModulesTitle"/);
    assert.doesNotMatch(html, /class="dashboard-workflow"/);
});

test("dashboard module grid and status panels have responsive layouts", () => {
    assert.match(shellCss, /\.dashboard-module-grid\s*\{[\s\S]*?grid-template-columns:\s*repeat\(3,/);
    assert.match(shellCss, /@media \(max-width: 1100px\)[\s\S]*?\.dashboard-module-grid\s*\{[\s\S]*?repeat\(2,/);
    assert.match(shellCss, /@media \(max-width: 600px\)[\s\S]*?\.dashboard-module-grid\s*\{[\s\S]*?grid-template-columns:\s*1fr/);
    assert.match(shellCss, /\.dashboard-status-strip\s*\{[\s\S]*?grid-template-columns:\s*repeat\(2,/);
});


test("navigation anchor selection does not scroll the main document back to the sidebar", () => {
    const navLogicStart = script.indexOf("const nav = document.querySelector(\".app-nav\")");
    const navLogicEnd = script.indexOf("\n    }", navLogicStart);
    assert.ok(navLogicStart >= 0 && navLogicEnd > navLogicStart);
    const navLogic = script.slice(navLogicStart, navLogicEnd);
    assert.match(navLogic, /nav\.scrollTop/);
    assert.match(navLogic, /nav\.scrollLeft/);
    assert.doesNotMatch(navLogic, /window\.scrollTo|document\.documentElement\.scrollTop|activeLink\.scrollIntoView/);
});
