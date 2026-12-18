// TEMP: rerun two-people at 768 / cfg 2.5 with the scene-aware guard.
const fs = require("node:fs");
const path = require("node:path");
const base = "http://127.0.0.1:3000";

async function waitJob(id, label) {
  for (let i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 20000));
    const job = await (await fetch(base + "/api/jobs/" + id)).json();
    if (job.status === "done" || job.status === "failed") {
      console.log(label, "FINAL:", job.status, job.error || "");
      return job;
    }
  }
  throw new Error(label + " did not settle");
}

async function main() {
  // Reuse the sea scene generated earlier by the local text-to-image preset.
  const seaPath = path.join("data", "7c696d3f-74ed-47d0-9b0c-21a74c1ae2d8", "image.png");
  const form = new FormData();
  form.append("fullBody", new Blob([fs.readFileSync("data/comfy/input/edit-eb701a9b-source.png")], { type: "image/png" }), "person1.png");
  form.append("refImage", new Blob([fs.readFileSync("data/comfy/input/edit-1863c33a-refimage.png")], { type: "image/png" }), "person2.png");
  form.append("sceneImage", new Blob([fs.readFileSync(seaPath)], { type: "image/png" }), "sea.png");
  form.append("presetId", "qwen-image-21-two-people");
  form.append("params", JSON.stringify({
    prompt: "ให้สองคนนี้จับดวงอาทิตย์ ทำหน้าตาร้อนมาก",
    resolution: 768,
    cfg: 2.5,
    sessionId: "verify-two-people",
  }));
  const res = await fetch(base + "/api/generate-edit", { method: "POST", body: form });
  console.log("submit:", res.status);
  if (res.status !== 202) { console.log(await res.text()); process.exit(1); }
  const { id } = await res.json();
  console.log("job:", id);
  await waitJob(id, "two-people-768");
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
