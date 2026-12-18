// TEMP: add the SDXL OpenPose ControlNet preset (clone of sketchtophoto-hd).
const fs = require("node:fs");
const FILE = "preset-catalog.json";
const t = fs.readFileSync(FILE, "utf8");

function blockOf(text, idValue) {
  const idStr = `"id": "${idValue}"`;
  const i = text.indexOf(idStr);
  if (i < 0) throw new Error("id not found: " + idValue);
  const open = text.lastIndexOf("  {", i);
  let depth = 0, k = open;
  for (; k < text.length; k++) {
    if (text[k] === "{") depth++;
    else if (text[k] === "}") { depth--; if (depth === 0) break; }
  }
  return { open, close: k + 1, text: text.slice(open, k + 1) };
}

const p = JSON.parse(blockOf(t, "sketchtophoto-hd").text);
const wf = p.workflow;
p.id = "pose-control-sdxl";
p.name = "Pose Control (SDXL + OpenPose)";
p.description = "Redraw a subject in an exact pose from an OpenPose skeleton image with SDXL + OpenPose ControlNet on Intel Arc XPU.";
p.extendedDescription = "Upload a pose skeleton (OpenPose render) as the control image and describe the subject in the prompt. SDXL (Juggernaut XL) follows the skeleton precisely; 20 steps, no paid API.";
p.requiredModels = [
  { type: "checkpoint", model: "RunDiffusion/Juggernaut-XL-v9/Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors" },
  { type: "controlNet", model: "xinsir/controlnet-openpose-sdxl-1.0/diffusion_pytorch_model.safetensors" },
];
// Pose image is the control input; no Canny preprocessor.
wf["15"]._meta = { title: "Load Pose Image" };
delete wf["20"];
wf["25"].inputs.image = ["30", 0];
wf["17"].inputs.control_net_name = "xinsir---controlnet-openpose-sdxl-1.0\\diffusion_pytorch_model.safetensors";
wf["16"].inputs.images = ["30", 0];
// Same no-SafetyChecker rule as the other presets we touched.
wf["9"].inputs.images = ["8", 0];
delete wf["98"];
delete wf["99"];

const lines = JSON.stringify(p, null, 2).split("\n").map((line) => "  " + line);
const anchor = blockOf(t, "sketchtophoto-hd");
const next = t.slice(0, anchor.close) + ",\n" + lines.join("\n") + t.slice(anchor.close);
const check = JSON.parse(next).find((x) => x.id === "pose-control-sdxl");
console.log("nodes:", Object.keys(check.workflow).length,
  "| controlnet:", Object.values(check.workflow).find((n) => n.class_type === "ControlNetLoader").inputs.control_net_name,
  "| models:", check.requiredModels.map((m) => m.type).join(","));
fs.writeFileSync(FILE, next);
console.log("written");
