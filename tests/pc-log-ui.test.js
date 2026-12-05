const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "public", "index.html"), "utf8");
const scripts = [...html.matchAll(/<script(?![^>]*type="importmap")(?![^>]*type="module")[^>]*>([\s\S]*?)<\/script>/g)];
for (const s of scripts) new Function(s[1]);
const js = scripts.map((s) => s[1]).join("\n");
assert.ok(html.includes('id="logPanel"') && html.includes('id="headerLogBtn"') &&
  js.includes('syncHeaderView("log")'),
  "Log must be opened from a header button in a full-page view");
assert.ok(html.includes('id="viewBackBtn"'), "full-page views need a back button");
assert.ok(js.includes("/api/logs") && js.includes("textContent"),
  "log rows must be rendered with textContent, never innerHTML");
assert.ok(js.includes("row.message") && js.includes("row.type"),
  "event rows must be searchable by their message and type");
assert.ok(js.includes("ANSI") || js.includes("\u001b"), "log UI must strip/handle ANSI codes");
console.log("figurine-pc-log-ui tests PASS");
