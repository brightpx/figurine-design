const assert = require("node:assert/strict");
const fs = require("node:fs");
const js = fs.readFileSync("public/chat.js", "utf8");
new Function(js);
for (const needle of [
  "/api/presets/", "/api/models/download", "/api/models/", "/api/generate-edit",
  "/api/generate-image", "/api/jobs/", "ChatContext.reconcileJobs", "figurineChat",
]) assert.ok(js.includes(needle), `chat flow must use ${needle}`);
assert.ok(js.includes("restore()"), "chat must restore on load");
assert.ok(js.includes('"hunyuan-xpu"'), "3D chat jobs must default to the XPU engine");
assert.ok(js.includes('"hunyuan21-xpu"'), "Hunyuan3D 2.1 jobs must use the 2.1 XPU engine");
assert.ok(!/form\.append\("engine",\s*"mock"\)/.test(js), "chat must not submit 3D jobs with the mock engine");
assert.ok(js.includes("createThumbnail"), "uploaded images must be downscaled for local history");
assert.ok(/canvas\.toDataURL\("image\/jpeg",\s*0\.7\)/.test(js),
  "uploaded image history thumbnails must use JPEG quality 0.7");
assert.ok(/Math\.min\(1,\s*800\s*\/\s*Math\.max/.test(js),
  "uploaded image history thumbnails must be at most 800px");
assert.ok(/message\.imageUrl\s*=\s*thumbnail/.test(js),
  "the thumbnail data URL must be stored on the user message for context and retry");
const restore = js.slice(js.indexOf("async function restore()"), js.indexOf("function loadPresets()"));
assert.ok(/downloading/.test(restore) && /modelRequirements/.test(restore),
  "restore must resume download-only messages");
assert.ok(/resumeModelDownloads/.test(restore),
  "restore must poll saved model downloads and continue generation");
assert.ok(restore.indexOf("await presetsReady") >= 0 &&
  restore.indexOf("await presetsReady") < restore.indexOf("render(load())"),
  "restore must await the preset catalog before rendering saved retry actions");
assert.ok(/chatModelPicker[\s\S]*presetId/.test(restore),
  "restore must reselect the model used by the latest saved message");
assert.ok(/chatResolution[\s\S]*resolution/.test(restore),
  "restore must reselect the resolution used by the latest saved message");
assert.ok(js.includes('"/api/comfy/progress"'), "chat must poll ComfyUI step progress like the PC UI");
assert.ok(js.includes('chatSkeleton') && js.includes('chatProgressBar'),
  "running chat bubbles must show a skeleton and a progress bar");
assert.ok(/async function refreshJobProgress[\s\S]*รอมาแล้ว/.test(js),
  "chat progress must show elapsed time even when ComfyUI has no step counter");
const init = js.slice(js.indexOf("function init()"), js.indexOf("const api ="));
assert.ok(/render\(saved\)|render\(load\(\)\)/.test(init) && /initialRenderDone/.test(init),
  "init must render saved chat immediately so reload does not flicker");
assert.ok(/if \(!initialRenderDone\)[\s\S]*render\(load\(\)\)/.test(restore),
  "restore must not re-render chat that was already painted at init");
assert.ok(/batching\s*=\s*true/.test(restore) && /render\(messages\)/.test(restore),
  "restore must batch state updates into one final render to avoid flicker");
assert.ok(js.includes("/api/comfy/stop"),
  "retry must clear a stuck ComfyUI prompt and free XPU memory before resending");
assert.ok(js.includes("pollFailures") && js.includes("เชื่อมต่อใหม่"),
  "transient poll errors must retry with backoff instead of failing immediately");
assert.ok(/hasActiveJob\(\)[\s\S]*postGeneration/.test(js),
  "generation must not start while another job is active");
assert.ok(/consecutiveErrors|pollFailures|transientPoll/.test(js),
  "a single transient poll error must not mark a running job as failed");
assert.ok(/hasActiveJob\(\)[\s\S]*chatModelDownload/.test(js) || /chatModelDownload[\s\S]*disabled = active/.test(js),
  "generation must not start while another job is active");
assert.ok(js.includes("data-message-id") && js.includes("function patchMessage"),
  "polling must patch the changed bubble in place instead of re-rendering the whole chat");
assert.ok(/host\.children[\s\S]*length/.test(js) && !/Array\.isArray\(host\.children\)/.test(js),
  "patch must accept the browser's HTMLCollection, not only a real Array");
assert.ok(/hasActive[\s\S]*api\/comfy\/stop/.test(js),
  "retry must not interrupt another job that is still running");
assert.ok(/assistant\.status !== "failed"/.test(js),
  "retry must ignore a second click once the message is no longer failed");
