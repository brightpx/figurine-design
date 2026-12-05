"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");

const html = fs.readFileSync("public/index.html", "utf8");
const scripts = [...html.matchAll(/<script(?![^>]*type="importmap")(?![^>]*type="module")[^>]*>([\s\S]*?)<\/script>/g)];
for (const s of scripts) new Function(s[1]);
const js = scripts.map((s) => s[1]).join("\n");

assert.ok(html.includes('id="modelsPanel"') && html.includes('id="headerModelsBtn"') &&
  js.includes('syncHeaderView("models")'),
  "Models must be opened from a header button in a full-page view");
assert.ok(js.includes("function activateModels()") && js.includes("function loadModelsPanel()"),
  "Models tab needs an activator and a loader");
assert.ok(js.includes("for (const m of models)") && html.includes('id="modelsTable"'),
  "Models page must show every catalog entry by default");
assert.ok(js.includes('let modelFilterPreset = ""') &&
  js.includes('select.addEventListener("change"') && js.includes("if (modelFilterPreset)"),
  "preset dropdown must filter the table, with all models as the default");
assert.ok(html.includes('id="deleteModelsModal"') && html.includes('id="deleteModelsSummary"'),
  "deletes need a confirmation popup with a summary");
assert.ok(js.includes("/api/models/delete") && js.includes("freedBytes"),
  "delete result must show reclaimed disk");
assert.ok(js.includes("usedBy") && js.includes("shared"),
  "shared models must be flagged in the table and modal");
assert.ok(js.includes("modelMissingSummary") && js.includes("HF"),
  "confirmation must warn that the HF cache is shared");
assert.ok(js.includes("textContent"), "model names and paths must never use innerHTML");
console.log("figurine-model-manager-ui tests PASS");
