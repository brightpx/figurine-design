// public/chat-context.js — pure conversation helpers shared by the mobile chat client.
// UMD: `window.ChatContext` in the browser, `module.exports` in Node tests.
(function (root) {
  "use strict";

  const GROUP_ORDER = ["3D", "Image Gen", "Image Edit", "เปลี่ยนชุด"];
  const JOB_STATUSES = new Set(["running", "queued", "done", "failed"]);

  // Presets are indexed so buildContext(presetId, ...) can tell edit presets from
  // text-to-image presets without the caller having to pass a category.
  const presetsById = Object.create(null);

  function indexPresets(presets) {
    if (!Array.isArray(presets)) return;
    for (const preset of presets) {
      if (preset && typeof preset.id === "string") presetsById[preset.id] = preset;
    }
  }

  // Node: the shipped catalog is available locally, so seed the lookup here.
  if (typeof require === "function" && typeof module !== "undefined" && module.exports) {
    try {
      indexPresets(require("../preset-catalog.json"));
    } catch (_) {
      // The browser path registers presets via groupPresets/setPresets instead.
    }
  }
  // Browser: a host page may publish presets before this script is evaluated.
  if (root && Array.isArray(root.CHAT_PRESETS)) indexPresets(root.CHAT_PRESETS);

  function setPresets(presets) {
    indexPresets(presets);
  }

  function isEditPreset(presetId) {
    if (!presetId) return false;
    if (typeof presetId === "object") return presetId.category === "edit-images";
    const id = String(presetId);
    const preset = presetsById[id];
    if (preset) return preset.category === "edit-images";
    // Fallback for a browser that has not fetched /api/presets yet.
    return /(?:^|[-_])edit(?:[-_]|$)/i.test(id);
  }

  function hasImageUrl(message) {
    return !!(message && typeof message.imageUrl === "string" && message.imageUrl.trim());
  }

  function isImageContext(message) {
    if (!hasImageUrl(message)) return false;
    const type = String(message.type || "").toLowerCase();
    if (type === "model3d" || type === "model" || type === "glb") return false;
    if (/\.glb(?:$|\?)/i.test(message.imageUrl)) return false;
    return true;
  }

  function buildContext(messages, presetId, resolution) {
    const list = Array.isArray(messages) ? messages : [];

    const recentText = [];
    for (let i = list.length - 1; i >= 0 && recentText.length < 3; i--) {
      const message = list[i];
      if (!message) continue;
      const role = String(message.role || "").toLowerCase();
      if (role !== "user" && role !== "assistant") continue;
      if (typeof message.text !== "string" || !message.text.trim()) continue;
      recentText.push(message.text.trim());
    }
    recentText.reverse();

    // Newest-first scan naturally lets a fresh attachment override the remembered image.
    let inputImage = null;
    if (isEditPreset(presetId)) {
      for (let i = list.length - 1; i >= 0; i--) {
        if (isImageContext(list[i])) {
          inputImage = list[i].imageUrl;
          break;
        }
      }
    }

    return { prompt: recentText.join("\n"), inputImage, resolution };
  }

  function reconcileJobs(messages, jobsById) {
    const list = Array.isArray(messages) ? messages : [];
    const jobs = jobsById && typeof jobsById === "object" ? jobsById : {};
    return list.map((message) => {
      const copy = Object.assign({}, message);
      if (!message || !message.jobId) return copy;
      const job = jobs[message.jobId];
      if (job && JOB_STATUSES.has(job.status)) copy.status = job.status;
      if (job && typeof job.startedAt === "string") copy.startedAt = job.startedAt;
      else if (job && job.startedAt == null) delete copy.startedAt;
      if (job && job.queue && typeof job.queue === "object") copy.queue = job.queue;
      if (copy.status === "done" || copy.status === "failed") delete copy.queue;
      return copy;
    });
  }

  function queueLabel(messageOrJob) {
    const source = messageOrJob && typeof messageOrJob === "object" ? messageOrJob : {};
    const queue = source.queue && typeof source.queue === "object" ? source.queue : null;
    const position = queue ? Number(queue.position) : NaN;
    const remaining = queue ? Number(queue.remaining) : NaN;
    if (!Number.isFinite(position) || position < 1) return "";
    const left = Number.isFinite(remaining) && remaining >= 0 ? remaining : 0;
    return `อยู่ในคิว · ลำดับที่ ${position} (เหลือ ${left} คิว)`;
  }

  function groupPresets(presets) {
    // Cache the full list so later buildContext calls know each preset's category.
    indexPresets(presets);

    const buckets = { "3D": [], "Image Gen": [], "Image Edit": [], "เปลี่ยนชุด": [] };
    for (const preset of Array.isArray(presets) ? presets : []) {
      if (!preset || preset.unsupported) continue;
      const mediaType = preset.mediaType;
      if (mediaType === "video" || mediaType === "audio" || mediaType === "chat") continue;

      let name = null;
      // Ruling: 3D presets carry category "edit-images" — check mediaType first.
      if (mediaType === "model3d") name = "3D";
      // Dual-reference outfit presets get their own picker group; other
      // dual-image presets (e.g. two-people) stay under their category.
      else if (preset.consumesTwoImages === true && /outfit/i.test(String(preset.id || ""))) name = "เปลี่ยนชุด";
      else if (preset.category === "edit-images") name = "Image Edit";
      else if (preset.category === "create-images") name = "Image Gen";
      if (name) buckets[name].push(preset);
    }

    return GROUP_ORDER
      .filter((name) => buckets[name].length > 0)
      .map((name) => ({ name, presets: buckets[name] }));
  }

  // Standout strength of each chat model (Thai), shown under the model picker.
  // Static map keyed by preset id — the desktop catalog stays untouched.
  const MODEL_STRENGTHS = {
    "3d-image-to-model": "เด่นเรื่องเปลี่ยนภาพ 2D เป็นโมเดล 3D พร้อมพิมพ์หรือใช้กับ Blender",
    "hunyuan3d-21": "เด่นเรื่องรูปทรงโมเดล 3D เนียน คุณภาพสูง เหมาะกับงานฟิกเกอร์",
    "pixel3d-trellis": "เด่นเรื่องโมเดล 3D พร้อมเท็กซ์เจอร์ PBR จากภาพเดียว",
    "colorize": "เด่นเรื่องเติมสีให้ภาพขาวดำดูสมจริง",
    "copyface": "เด่นเรื่องเปลี่ยนใบหน้าตามภาพอ้างอิงที่เลือกเอง",
    "ernie-image": "เด่นเรื่องภาพคุณภาพสูง ตรงพรอมป์ต์ ใส่ตัวอักษรแม่น ใน 8 สเต็ป",
    "faceswaphd": "เด่นเรื่องคุมใบหน้าตัวละครด้วยภาพอ้างอิง แล้วบรรยายฉากที่ต้องการ",
    "flux": "เด่นเรื่องภาพตรงพรอมป์ต์และใส่ข้อความในภาพได้ ด้วย Flux.2-Klein",
    "flux-kontext": "เด่นเรื่องเพิ่ม ลบ แก้ หรือรวมองค์ประกอบในภาพด้วยข้อความ",
    "flux-kontext-nsfw": "เด่นเรื่องแก้ภาพแนวผู้ใหญ่จากภาพสมมติ ปรับชุดและท่าทางตามคำสั่ง",
    "flux2-klein-edit": "เด่นเรื่องแก้ภาพตามคำบรรยาย เพิ่ม/ลบ/รวมองค์ประกอบด้วย Flux.2 Klein",
    "flux2-klein-4b": "เด่นเรื่องเร็วที่สุด 4 สเต็ป แสงสวย เหมาะกับภาพสินค้า",
    "flux2-klein-4b-edit": "เด่นเรื่องแก้ภาพเดิมด้วย FLUX.2 Klein 4B แบบ 4 สเต็ปบน Intel Arc",
    "inpaint": "เด่นเรื่องสร้างใหม่เฉพาะส่วนที่มาร์กไว้บนภาพ",
    "krea2-turbo": "เด่นเรื่องภาพสมจริงแบบงาน editorial รายละเอียดผิวคม 8 สเต็ปบน Intel Arc",
    "krea2-noct": "เด่นเรื่องภาพโฟโต้สมจริงตามคำบรรยายตรงๆ 8 สเต็ปบน Intel Arc",
    "manual": "เด่นเรื่องปรับแต่งเองทุกอย่าง ทั้งโมเดล CFG และ sampler",
    "qwen-image-21": "เด่นเรื่องสร้างภาพจากข้อความ 4 สเต็ปบน Intel Arc",
    "qwen-image-21-bf16": "เด่นเรื่องสร้างภาพจากข้อความ BF16 คุณภาพสูงเทียบเท่า 40 สเต็ป ไม่มี Lightning เริ่มต้น 25 ตามเทมเพลตบน Intel Arc",
    "qwen-image-21-edit": "เด่นเรื่องแก้ภาพจากภาพต้นฉบับ 4 สเต็ปบน Intel Arc",
    "qwen-image-21-edit-25": "เด่นเรื่องแก้ภาพยึดเฟรมต้นฉบับแม่นยำ 25 สเต็ป ช้ากว่าแต่ภาพไม่เลื่อน",
    "qwen-image-21-edit-bf16": "เด่นเรื่องแก้ภาพ BF16 คุณภาพสูงเทียบเท่า 40 สเต็ป ไม่มี Lightning เริ่มต้น 25 ตามเทมเพลตบน Intel Arc",
    "qwen-image-21-outfit-edit": "เด่นเรื่องเปลี่ยนชุดจากรูปอ้างอิง 25 สเต็ป + LoRA เกาะโครงเดิม",
    "qwen-image-21-two-people": "เด่นเรื่องเอาคนจากสองรูปมาไว้ฉากเดียวกัน 25 สเต็ป",
    "qwen-image-2511-edit-nsfw": "เด่นเรื่องแก้ภาพแนวผู้ใหญ่จากภาพต้นฉบับ ปรับชุดและท่าทางตามคำสั่ง",
    "outpaint": "เด่นเรื่องขยายภาพออกนอกขอบเดิม แล้วสร้างเนื้อหาต่อให้กลมกลืน",
    "sd15": "เด่นเรื่องสร้างภาพร่างเร็วด้วย Stable Diffusion 1.5",
    "sdxl": "เด่นเรื่องภาพคุณภาพสูงความละเอียดดีด้วย SDXL",
    "sketchtophoto-hd": "เด่นเรื่องเปลี่ยนสเก็ตช์เป็นภาพถ่าย พร้อมบรรยายสถานที่และบรรยากาศ",
    "pose-control-sdxl": "เด่นเรื่องคุมท่าทางตามโครง pose ด้วย SDXL + OpenPose",
    "upscale": "เด่นเรื่องเพิ่มความละเอียดภาพสูงสุด 4 เท่า",
    "z-image": "เด่นเรื่องภาพตรงพรอมป์ต์ ใส่ข้อความได้ ด้วย Z-Image-Turbo",
  };

  function presetStrength(presetId) {
    const id = typeof presetId === "string" ? presetId : String(presetId || "");
    return MODEL_STRENGTHS[id] || "";
  }

  // Models proven most realistic in outfit-edit tests (suit-test images
  // 156/157/158); highlighted only in the chat model dropdown.
  const REALISTIC_MODEL_IDS = ["qwen-image-21-edit-25", "flux2-klein-4b-edit", "flux-kontext"];

  function isRealisticModel(id) {
    const modelId = typeof id === "string" ? id : String(id || "");
    return REALISTIC_MODEL_IDS.includes(modelId);
  }

  const api = { buildContext, reconcileJobs, queueLabel, groupPresets, setPresets, presetStrength, MODEL_STRENGTHS, REALISTIC_MODEL_IDS, isRealisticModel };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.ChatContext = api;
})(typeof window !== "undefined" ? window : null);
