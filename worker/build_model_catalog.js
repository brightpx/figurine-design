// Build a downloadable model catalog from AI Playground's preset requiredModels.
// Run: node worker/build_model_catalog.js
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PRESETS = path.join(ROOT, "vendor", "ai-playground", "modes", "base", "presets");
const OUT = path.join(ROOT, "model-catalog.json");

function collect(required) {
  if (!Array.isArray(required)) return [];
  return required.filter((m) => m && m.type && m.model);
}

const models = new Map();
for (const file of fs.readdirSync(PRESETS).filter((f) => f.endsWith(".json"))) {
  const preset = JSON.parse(fs.readFileSync(path.join(PRESETS, file), "utf8"));
  const entries = [...collect(preset.requiredModels)];
  for (const variant of preset.variants || []) {
    entries.push(...collect(variant.overrides && variant.overrides.requiredModels));
  }
  for (const m of entries) {
    const key = `${m.type}::${m.model}`;
    if (!models.has(key)) {
      const parts = m.model.split("/");
      models.set(key, {
        id: Buffer.from(key).toString("base64url"),
        name: m.model,
        type: m.type,
        backend: "comfyui",
        repoId: parts.slice(0, 2).join("/"),
        filename: parts.slice(2).join("/"),
        preset: preset.name,
      });
    }
  }
}

const out = [...models.values()].sort((a, b) => a.name.localeCompare(b.name));
fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(`wrote ${OUT} (${out.length} models)`);
