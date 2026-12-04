// public/chat-context.js — pure conversation helpers shared by the mobile chat client.
// UMD: `window.ChatContext` in the browser, `module.exports` in Node tests.
(function (root) {
  "use strict";

  const GROUP_ORDER = ["3D", "Image Gen", "Image Edit"];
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
      return copy;
    });
  }

  function groupPresets(presets) {
    // Cache the full list so later buildContext calls know each preset's category.
    indexPresets(presets);

    const buckets = { "3D": [], "Image Gen": [], "Image Edit": [] };
    for (const preset of Array.isArray(presets) ? presets : []) {
      if (!preset || preset.unsupported) continue;
      const mediaType = preset.mediaType;
      if (mediaType === "video" || mediaType === "audio" || mediaType === "chat") continue;

      let name = null;
      // Ruling: 3D presets carry category "edit-images" — check mediaType first.
      if (mediaType === "model3d") name = "3D";
      else if (preset.category === "edit-images") name = "Image Edit";
      else if (preset.category === "create-images") name = "Image Gen";
      if (name) buckets[name].push(preset);
    }

    return GROUP_ORDER
      .filter((name) => buckets[name].length > 0)
      .map((name) => ({ name, presets: buckets[name] }));
  }

  const api = { buildContext, reconcileJobs, groupPresets, setPresets };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.ChatContext = api;
})(typeof window !== "undefined" ? window : null);
