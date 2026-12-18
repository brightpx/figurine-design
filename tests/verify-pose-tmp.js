// TEMP: pose-focused rerun of two-people at 768 / cfg 2.5.
const fs = require("node:fs");
const path = require("node:path");
const base = "http://127.0.0.1:3000";

async function waitJob(id) {
  for (let i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 20000));
    const job = await (await fetch(base + "/api/jobs/" + id)).json();
    if (job.status === "done" || job.status === "failed") { console.log("FINAL:", job.status, job.error || ""); return; }
  }
}

async function main() {
  const seaPath = path.join("data", "7c696d3f-74ed-47d0-9b0c-21a74c1ae2d8", "image.png");
  const form = new FormData();
  form.append("fullBody", new Blob([fs.readFileSync("data/comfy/input/edit-eb701a9b-source.png")], { type: "image/png" }), "person1.png");
  form.append("refImage", new Blob([fs.readFileSync("data/comfy/input/edit-1863c33a-refimage.png")], { type: "image/png" }), "person2.png");
  form.append("sceneImage", new Blob([fs.readFileSync(seaPath)], { type: "image/png" }), "sea.png");
  form.append("presetId", "qwen-image-21-two-people");
  form.append("params", JSON.stringify({
    // Action first and explicit: change BOTH poses, hands up to the sun, hot faces.
    prompt: "เปลี่ยนท่าทางของทั้งสองคน: ให้ทั้งคู่ยกมือสองข้างขึ้นสูงจับดวงอาทิตย์บนฟ้า ใบหน้าแดงก่ำ เหงื่อไหล ทำหน้าตาร้อนมาก",
    resolution: 768,
    cfg: 2.5,
    sessionId: "verify-two-people",
  }));
  const res = await fetch(base + "/api/generate-edit", { method: "POST", body: form });
  console.log("submit:", res.status);
  if (res.status !== 202) { console.log(await res.text()); process.exit(1); }
  const { id } = await res.json();
  console.log("job:", id);
  await waitJob(id);
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
