// TEMP: generate a sea scene locally, then run the two-people preset with
// person1 + person2 + the sea scene.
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
  // 1. Sea scene via the local text-to-image preset (Lightning, ~1 min).
  const seaForm = new FormData();
  seaForm.append("presetId", "qwen-image-21");
  seaForm.append("prompt", "A wide photorealistic tropical sea at golden hour, calm waves, sandy beach in the foreground, clear horizon, no people");
  seaForm.append("resolution", "1024");
  seaForm.append("sessionId", "verify-two-people");
  const seaRes = await fetch(base + "/api/generate-image", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      presetId: "qwen-image-21",
      prompt: "A wide photorealistic tropical sea at golden hour, calm waves, sandy beach in the foreground, clear horizon, no people",
      resolution: 1024,
      sessionId: "verify-two-people",
    }),
  });
  console.log("sea submit:", seaRes.status);
  if (seaRes.status !== 202) { console.log(await seaRes.text()); process.exit(1); }
  const sea = await seaRes.json();
  console.log("sea job:", sea.id);
  const seaJob = await waitJob(sea.id, "sea");
  if (seaJob.status !== "done") process.exit(1);

  // 2. Two people + scene.
  const seaPath = path.join("data", sea.id, "image.png");
  const form = new FormData();
  form.append("fullBody", new Blob([fs.readFileSync("data/comfy/input/edit-eb701a9b-source.png")], { type: "image/png" }), "person1.png");
  form.append("refImage", new Blob([fs.readFileSync("data/comfy/input/edit-1863c33a-refimage.png")], { type: "image/png" }), "person2.png");
  form.append("sceneImage", new Blob([fs.readFileSync(seaPath)], { type: "image/png" }), "sea.png");
  form.append("presetId", "qwen-image-21-two-people");
  form.append("params", JSON.stringify({
    prompt: "ให้สองคนนี้จับดวงอาทิตย์ ทำหน้าตาร้อนมาก",
    resolution: 1024,
    sessionId: "verify-two-people",
  }));
  const res = await fetch(base + "/api/generate-edit", { method: "POST", body: form });
  console.log("two-people submit:", res.status);
  if (res.status !== 202) { console.log(await res.text()); process.exit(1); }
  const { id } = await res.json();
  console.log("two-people job:", id);
  await waitJob(id, "two-people");
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
