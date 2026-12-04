// Build preset catalog from AI Playground presets: each model has its own settings.
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");
const PRESETS = path.join(ROOT, "vendor", "ai-playground", "modes", "base", "presets");
const OUT = path.join(ROOT, "preset-catalog.json");

const presets = [];
for (const file of fs.readdirSync(PRESETS).filter((f) => f.endsWith(".json")).sort()) {
  const raw = JSON.parse(fs.readFileSync(path.join(PRESETS, file), "utf8"));
  presets.push({
    id: path.basename(file, ".json").toLowerCase(),
    name: raw.name,
    category: raw.category || "",
    mediaType: raw.mediaType || "",
    description: raw.description || "",
    extendedDescription: raw.extendedDescription || "",
    settings: (raw.settings || []).filter((s) => s.modifiable !== false),
    variants: (raw.variants || []).map((v) => ({
      name: v.name,
      settings: (v.overrides && v.overrides.settings) || [],
    })),
    requiredModels: (() => {
      const out = [...(raw.requiredModels || [])];
      for (const v of raw.variants || []) {
        for (const m of (v.overrides && v.overrides.requiredModels) || []) out.push(m);
      }
      const seen = new Set();
      return out.filter((m) => {
        const k = `${m.type}::${m.model}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    })(),
    workflow: raw.comfyUiApiWorkflow || null,
    unsupported: raw.name === "Acer VisionArt",
    unsupportedReason: raw.name === "Acer VisionArt"
      ? "ต้องใช้ ComfyUI node AcerPartner/VisionArt ที่คุยกับบริการ AICO เฉพาะเครื่อง Acer — เครื่องนี้ไม่มีบริการนั้น จึง gen ไม่ได้"
      : null,
  });
}
fs.writeFileSync(OUT, JSON.stringify(presets, null, 2) + "\n");
console.log(`wrote ${OUT} (${presets.length} presets)`);
