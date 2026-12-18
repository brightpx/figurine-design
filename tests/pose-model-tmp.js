// TEMP: add the OpenPose SDXL ControlNet to the model catalog.
const fs = require("node:fs");
const FILE = "model-catalog.json";
const t = fs.readFileSync(FILE, "utf8");
const name = "xinsir/controlnet-openpose-sdxl-1.0/diffusion_pytorch_model.safetensors";
if (t.includes(name)) { console.log("already present"); process.exit(0); }
const entry = {
  id: Buffer.from("controlNet::" + name).toString("base64").replace(/=+$/, ""),
  name,
  type: "controlNet",
  backend: "comfyui",
  repoId: "xinsir/controlnet-openpose-sdxl-1.0",
  filename: "diffusion_pytorch_model.safetensors",
  preset: "Pose Control",
  gb: 2.5,
};
const anchorName = "stabilityai/control-lora/control-LoRAs-rank128/control-lora-canny-rank128.safetensors";
const i = t.indexOf(anchorName);
if (i < 0) throw new Error("anchor missing");
const open = t.lastIndexOf("  {", i);
let depth = 0, k = open;
for (; k < t.length; k++) {
  if (t[k] === "{") depth++;
  else if (t[k] === "}") { depth--; if (depth === 0) break; }
}
const lines = JSON.stringify(entry, null, 2).split("\n").map((line) => "  " + line);
const next = t.slice(0, k + 1) + ",\n" + lines.join("\n") + t.slice(k + 1);
const check = JSON.parse(next).find((e) => e.name === name);
console.log("id:", check.id, "| type:", check.type);
fs.writeFileSync(FILE, next);
console.log("written");
