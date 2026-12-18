// public/chat.js — mobile chat renderer, grouped model picker and local history.
(function (root, doc) {
  "use strict";

  const STORAGE_KEY = "figurineChat";
  const PROFILE_KEY = "figurineProfile";
  // Remember the last active session per (normalized) profile so a page
  // refresh reopens it. JSON object: profile name -> session id string.
  const ACTIVE_SESSION_KEY = "figurineActiveSessionByProfile";
  const DEFAULT_TITLE = "แชทใหม่";
  const SAVE_DEBOUNCE_MS = 400;
  const OWNER_MAX = 40;
  const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
  const DEFAULT_NOTE = "กด + เลือก ไฟล์ส่วนตัว = แกลเลอรี · รูปไม่เกิน 15MB · ประมวลผลในเครื่อง";
  const STATUS_TEXT = {
    checking: "ตรวจสอบโมเดล",
    downloading: "กำลังดาวน์โหลด",
    queued: "อยู่ในคิว",
    running: "กำลังสร้าง",
    done: "เสร็จแล้ว",
    failed: "สร้างไม่สำเร็จ",
    error: "เกิดข้อผิดพลาด",
  };

  let messages = [];
  // Multi-image batch: up to MAX_ATTACH_FILES pending image files (ordered);
  // one Send fans out one queued unit per file. `mask` only in exactly-one case.
  const MAX_ATTACH_FILES = 10;
  let pendingFiles = [];
  // Painted inpaint mask (PNG Blob) for the current attachment, sent as `mask`.
  // Only ever set when exactly ONE file is pending.
  let pendingMask = null;
  let onSend = null;
  // Server-backed session lifecycle state.
  let sessionList = [];
  let activeSessionId = null;
  let activeTitle = DEFAULT_TITLE;
  let profileName = "";
  let saveTimer = null;
  let saveChain = Promise.resolve();
  // Save-dirty tracking: true while there are changes not yet confirmed saved.
  // scheduleSave() sets dirty and captures a monotonic generation with its
  // snapshot; a performSave clears dirty ONLY if no newer scheduleSave has
  // happened since (generation still current). Failed saves keep dirty=true
  // so a later flushSave retries. A clean session emits no PUT at all.
  let saveDirty = false;
  let saveGeneration = 0;
  // Invalidates stale session/profile completions (openSession, createSession, applyProfile).
  let openSeq = 0;
  let profileSeq = 0;
  const activeJobs = new Map();
  const pollFailures = new Map();
  const activeDownloads = new Map();
  // Timer ids for model-download polling loops, cleared when the session changes.
  const pollTimers = new Map();
  const sourceFiles = new Map();
  // Dual-reference outfit edit: user message id -> second attached File, sent
  // as `refImage` alongside `fullBody`. In-memory only, same refresh rule as
  // sourceFiles/maskBlobs (gone after a reload).
  const sourceRefFiles = new Map();
  const sourceSceneFiles = new Map();
  // source message id -> painted inpaint mask Blob (for retry / post-download).
  const maskBlobs = new Map();
  const presetsById = new Map();
  // Custom model dropdown panel state (native select remains the state holder).
  const RECENT_MODELS_KEY = "figurineRecentModels";
  const RECENT_MODELS_MAX = 5;
  const FAVORITE_MODELS_KEY = "figurineFavoriteModelsByProfile";
  const FACE_FAVORITES_KEY = "figurineFaceFavoritesByProfile";   // per-profile face-preservation marks (separate from favorites)
  const DEFAULT_MODEL_LABEL = "เลือกโมเดล";
  const RECENT_SECTION_LABEL = "ล่าสุด";
  const FAVORITES_SECTION_LABEL = "★ รายการโปรด";
  let currentFavoriteIds = new Set();           // snapshot for the current panel render
  let currentFaceFavoriteIds = new Set();       // per-profile face-preservation marks (edit+image models); separate from favorites
  let modelPickerGroups = [];                 // [{name, presets:[...]}] selectable groups
  let selectablePresetById = new Map();       // id -> preset (only panel-selectable)
  let listedPresets = [];                     // chat-listed presets (duplicate display-name scope)
  // Curated display-name overrides for generic Playground aliases, keyed by
  // preset id. Evidence per preset (workflow loaders + requiredModels):
  // flux-kontext: flux1-dev-kontext_fp8_scaled UNET + FLUX.1-Turbo-Alpha LoRA;
  // flux2-klein-edit: flux-2-klein-4b UNET; flux: flux-2-klein-4b-fp8 UNET;
  // z-image: z_image_turbo_bf16 UNET; ernie-image: ernie-image-turbo UNET;
  // manual: Juggernaut-XL_v9 checkpoint (Model setting default, LoRA None);
  // sdxl: Juggernaut-XL_v9 checkpoint; sd15: DreamShaper_8_pruned checkpoint;
  // 3d-image-to-model: Hunyuan3D-2mini dit-v2-mini-turbo loader. Display
  // names duplicated across listed presets gain a " (<preset-id>)" suffix.
  const PRESET_DISPLAY_OVERRIDES = {
    "flux-kontext": "FLUX.1 Kontext dev (Turbo LoRA)",
    "flux2-klein-edit": "FLUX.2 Klein 4B Edit",
    "flux": "FLUX.2 Klein 4B",
    "z-image": "Z-Image Turbo",
    "ernie-image": "ERNIE-Image Turbo",
    "manual": "Juggernaut-XL v9",
    "sdxl": "Juggernaut-XL v9",
    "sd15": "DreamShaper 8",
    "3d-image-to-model": "Hunyuan3D-2 Mini Turbo",
  };
  let modelPickerSections = [];               // built section records for filtering
  let modelPickerItems = [];                  // built item records for filtering/keyboard
  let activeModelIndex = -1;                  // keyboard highlight index into visible items
  let presetsReady = Promise.resolve();
  let presetsSettled = false;
  let batching = false;
  let attachObjectUrls = [];   // per pending-thumbnail object URLs; revoked on re-render/clear
  // Serializes only the job-creation phase (requirements scan + POST) in
  // bubble order, so rapid consecutive sends cannot overtake each other.
  // Generation itself still runs server-side, one job at a time.
  let creationChain = Promise.resolve();
  // Cross-session queue visibility: global queue pill + sidebar refresh.
  // Poll GET /api/jobs/queue every QUEUE_POLL_MS while the document is visible;
  // pause when hidden, resume when visible.
  const QUEUE_POLL_MS = 3000;
  let queuePollTimer = null;

  function byId(id) {
    return doc && typeof doc.getElementById === "function" ? doc.getElementById(id) : null;
  }

  function vividnessValue() {
    const el = byId("chatVividness");
    const n = Number(el && el.value !== undefined && el.value !== "" ? el.value : 1);
    return Number.isFinite(n) ? Math.max(0, Math.min(2, n)) : 1;
  }

  // NOTE: "qwen-image-21-edit-bf16" is intentionally NOT in this list.
  // isQwenEdit sends cfg 1/2.5 (cfgValue) which would override template cfg;
  // the BF16 edit preset has no server cfg forcing, so it must receive NO cfg
  // here and run the official template cfg 1. It also must not reset chatCfg.
  function isQwenEdit(presetId) {
    return presetId === "qwen-image-21-edit" || presetId === "qwen-image-21-edit-25" ||
      presetId === "qwen-image-21-edit-rapid-nvfp4" || presetId === "qwen-image-21-outfit-edit" ||
      presetId === "qwen-image-21-two-people";
  }

  function cfgValue() {
    const el = byId("chatCfg");
    return el && el.value === "2.5" ? 2.5 : 1;
  }

  // ---- User-adjustable inference steps --------------------------------------
  // Chat `Steps` control (#chatSteps), shown only when the selected preset
  // exposes a steps setting. Mirrors PC `settingKey` derivation: settingName
  // `steps`, settingName `inferenceSteps`, or label matching /inference steps/i.
  // Choice is session-scoped + reset to the preset's default on model change
  // (mirrors existing reset controls; nothing persisted to localStorage).
  const STEPS_OPTIONS = [6, 8, 10, 12, 16, 20, 25, 30];

  function presetStepsSetting(preset) {
    const list = preset && Array.isArray(preset.settings) ? preset.settings : [];
    return list.find((s) => s && typeof s === "object" && (
      s.settingName === "steps" || s.settingName === "inferenceSteps" ||
      /inference steps/i.test(String(s.label || "")) || /^steps$/i.test(String(s.label || ""))
    )) || null;
  }

  function presetStepsDefault(preset) {
    const st = presetStepsSetting(preset);
    if (!st) return null;
    const d = Number(st.defaultValue);
    if (Number.isFinite(d) && d > 0) return d;
    // workflow scheduler steps if discoverable client-side
    const wf = (preset && preset.workflow && typeof preset.workflow === "object") ? preset.workflow : {};
    for (const n of Object.values(wf)) {
      if (!n || typeof n !== "object" || !n.inputs) continue;
      if (n.class_type === "BasicScheduler" && n.inputs.steps != null) return Number(n.inputs.steps) || null;
      if (n.class_type === "KSampler" && n.inputs.steps != null) return Number(n.inputs.steps) || null;
      if (n.class_type === "Flux2Scheduler" && n.inputs.steps != null) return Number(n.inputs.steps) || null;
    }
    return null;
  }

  function currentStepsPreset() {
    const id = currentPickerId();
    return id ? (selectablePresetById.get(id) || localPreset(id)) : null;
  }

  function refreshStepsControl() {
    const el = byId("chatSteps");
    if (!el) return;
    const preset = currentStepsPreset();
    const st = presetStepsSetting(preset);
    const visible = !!st;
    el.hidden = !visible;
    el.disabled = !visible;
    const row = el.parentElement || null;
    if (row) row.hidden = !visible;
    if (!visible) return;
    // On model change reset control to that preset's default.
    const def = presetStepsDefault(preset);
    const target = (def != null && Number.isFinite(Number(def))) ? Number(def) : (Number(el.value) || STEPS_OPTIONS[0]);
    // ensure a matching <option> exists (options list covers the common set;
    // add a per-preset default not among them rather than silently dropping it)
    const children = el.children ? Array.from(el.children) : [];
    const hasOption = children.some((o) => String(o && o.value) === String(target));
    if (!hasOption && doc && typeof doc.createElement === "function") {
      const opt = doc.createElement("option");
      opt.value = String(target);
      opt.textContent = String(target);
      if (typeof el.appendChild === "function") el.appendChild(opt);
      else if (typeof el.append === "function") el.append(opt);
    }
    el.value = String(target);
  }

  function hasActiveJob() {
    return messages.some((m) => m && (m.status === "running" || m.status === "queued"));
  }

  function updateActiveNotice() {
    const active = hasActiveJob();
    const notice = byId("chatActiveNotice");
    if (notice) notice.hidden = !active;
    const send = byId("chatSend");
    if (send) send.disabled = false;
    if (doc && typeof doc.querySelectorAll === "function") {
      for (const button of doc.querySelectorAll(".chatRetry")) button.disabled = !presetsSettled;
      for (const button of doc.querySelectorAll(".chatModelDownload")) button.disabled = false;
    }
  }

  function newId() {
    return "m" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function safeUrl(value) {
    if (typeof value !== "string") return null;
    const url = value.trim();
    if (/^\/(?!\/)/.test(url)) return url;
    if (/^https?:\/\//i.test(url)) return url;
    return null;
  }

  function safeImageUrl(value) {
    const url = safeUrl(value);
    if (url) return url;
    if (typeof value !== "string") return null;
    const dataUrl = value.trim();
    return /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/i.test(dataUrl) ? dataUrl : null;
  }

  function isModelMessage(msg) {
    const type = String(msg.type || "").toLowerCase();
    return type === "model3d" || type === "model" || type === "glb" ||
      /\.glb(?:$|\?)/i.test(String(msg.imageUrl || ""));
  }

  function normalizeProfile(value) {
    return Array.from(String(value || "").trim()).slice(0, OWNER_MAX).join("").trim();
  }

  function readStoredProfile() {
    try {
      return normalizeProfile(localStorage.getItem(PROFILE_KEY));
    } catch (_) {
      return "";
    }
  }

  // ---- Last active session per profile (survives page refresh) -------------
  // Reads/writes are best effort: storage may be disabled; corrupt or
  // non-object JSON is treated as an empty map.
  function readActiveSessionMap() {
    // Null-prototype map; only string session ids are kept. Corrupt or
    // non-object JSON (and non-string values) are treated as absent.
    const empty = () => Object.create(null);
    try {
      const raw = localStorage.getItem(ACTIVE_SESSION_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty();
      const map = empty();
      for (const key of Object.keys(parsed)) {
        if (typeof parsed[key] === "string" && parsed[key]) map[key] = parsed[key];
      }
      return map;
    } catch (_) {
      return empty();
    }
  }

  function readStoredActiveSession(profile) {
    const map = readActiveSessionMap();
    const id = map[normalizeProfile(profile)];
    return typeof id === "string" && id ? id : null;
  }

  function rememberActiveSession(profile, id) {
    try {
      const sessionId = id === null || id === undefined ? "" : String(id);
      if (!sessionId) return;
      const map = readActiveSessionMap();
      map[normalizeProfile(profile)] = sessionId;
      localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(map));
    } catch (_) { /* storage disabled */ }
  }

  function clearStoredActiveSession(profile, id) {
    try {
      const key = normalizeProfile(profile);
      const map = readActiveSessionMap();
      if (!Object.prototype.hasOwnProperty.call(map, key)) return;
      // Only clear when the stored entry actually points at the removed id.
      if (id !== undefined && id !== null && map[key] !== String(id)) return;
      delete map[key];
      localStorage.setItem(ACTIVE_SESSION_KEY, JSON.stringify(map));
    } catch (_) { /* storage disabled */ }
  }

  function readLegacyHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function load() {
    return readLegacyHistory();
  }

  function jsonOptions(method, payload) {
    return {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload || {}),
    };
  }

  function titleFromMessages(list) {
    const source = Array.isArray(list) ? list : [];
    const first = source.find((message) => message && String(message.role || "").toLowerCase() === "user" &&
      typeof message.text === "string" && message.text.trim());
    if (!first) return DEFAULT_TITLE;
    const collapsed = first.text.replace(/\s+/g, " ").trim();
    const title = Array.from(collapsed).slice(0, 40).join("").trim();
    return title || DEFAULT_TITLE;
  }

  function currentTitle() {
    // Prefer the updated sessionList entry; fall back to activeTitle.
    const summary = findSummary(activeSessionId);
    const stored = summary && typeof summary.title === "string" && summary.title
      ? summary.title
      : (activeTitle || "");
    if (stored && stored !== DEFAULT_TITLE) return stored;
    // Derivation branch (stored title is default): derive from the first user
    // text, then dedupe against OTHER sessions' titles in sessionList.
    // Manual rename (renameSession) never dedupes — duplicates allowed there.
    return uniquifyDerivedTitle(titleFromMessages(messages), activeSessionId);
  }

  // If `base` equals another session's title (different id), append " (2)",
  // " (3)", ... until unique. Only called for the derived-title branch.
  function uniquifyDerivedTitle(base, selfId) {
    const title = String(base || "").trim() || DEFAULT_TITLE;
    const taken = new Set();
    for (const session of sessionList) {
      if (!session || session.id === selfId) continue;
      taken.add(String(session.title || DEFAULT_TITLE));
    }
    if (!taken.has(title)) return title;
    let n = 2;
    while (taken.has(title + " (" + n + ")")) n++;
    return title + " (" + n + ")";
  }

  function findSummary(id) {
    return sessionList.find((session) => session && session.id === id) || null;
  }

  // ---- Cross-session queue visibility ---------------------------------------
  function isDocHidden() {
    return !!(doc && doc.visibilityState === "hidden");
  }

  // Global queue pill in .chatTopRow. `กำลังรัน N · ต่อคิว M`; each part only
  // when > 0; hidden when running + queued == 0.
  function updateQueuePill(stats) {
    const pill = byId("chatQueuePill");
    if (!pill) return;
    const running = Number(stats && stats.running) || 0;
    const queued = Number(stats && stats.queued) || 0;
    if (running + queued <= 0) {
      pill.hidden = true;
      pill.textContent = "";
      return;
    }
    const parts = [];
    if (running > 0) parts.push("กำลังรัน " + running);
    if (queued > 0) parts.push("ต่อคิว " + queued);
    pill.textContent = parts.join(" · ");
    pill.hidden = false;
  }

  // ---- Tunnel link bar (sidebar footer) -------------------------------------
  // Shows the live share URL when opened through a quick tunnel (hostname
  // taken from window.location at render time, never hardcoded) or a Thai
  // hint on localhost. The connection dot mirrors the queue poller:
  // `is-ok` while polls succeed, `is-dead` once one fails — never a stuck
  // green dot while offline.
  function tunnelOrigin() {
    const loc = root && root.location ? root.location : null;
    const hostname = loc && typeof loc.hostname === "string" ? loc.hostname : "";
    if (!hostname || hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]" || hostname === "::1") return null;
    const origin = loc && typeof loc.origin === "string" ? loc.origin : "";
    if (/^https?:\/\//i.test(origin)) return origin;
    return "https://" + hostname;
  }

  function updateTunnelDot(ok) {
    const dot = byId("tunnelDot");
    if (!dot || !dot.classList) return;
    try {
      if (ok) { dot.classList.remove("is-dead"); dot.classList.add("is-ok"); }
      else { dot.classList.remove("is-ok"); dot.classList.add("is-dead"); }
    } catch (_) { /* best effort */ }
  }

  function renderTunnelBar() {
    const origin = tunnelOrigin();
    const link = byId("tunnelLink");
    if (link) {
      if (origin) {
        link.textContent = origin;
        if (typeof link.setAttribute === "function") link.setAttribute("href", origin);
        else link.href = origin;
      } else {
        link.textContent = "เปิดผ่าน tunnel เพื่อแชร์";
        if (typeof link.removeAttribute === "function") link.removeAttribute("href");
        else link.href = "";
      }
    }
    const copy = byId("tunnelCopy");
    if (copy) copy.hidden = !origin;
  }

  // ---- ComfyUI crash watchdog banner --------------------------------------
  // #comfyHealth shows while GET /api/comfy/health reports degraded
  // (3+ crashes in the last hour): `ComfyUI ล้มบ่อย (N ครั้ง/ชม.)
  // งานใหม่อาจช้าหรือล้ม`. Independent of #tunnelDot — neither touches the
  // other. All best-effort: a failed fetch never throws, the banner simply
  // keeps its last state.
  function updateComfyHealth(health) {
    const el = byId("comfyHealth");
    if (!el) return;
    const n = Number(health && health.crashesLastHour) || 0;
    const bad = !!(health && health.degraded) || n >= 3;
    try {
      if (bad) {
        el.textContent = "ComfyUI ล้มบ่อย (" + n + " ครั้ง/ชม.) งานใหม่อาจช้าหรือล้ม";
        el.hidden = false;
      } else {
        el.textContent = "";
        el.hidden = true;
      }
    } catch (_) { /* best effort */ }
  }

  async function pollComfyHealth() {
    try {
      const health = await requestJson("/api/comfy/health");
      if (health && typeof health === "object") updateComfyHealth(health);
    } catch (_) { /* transient; banner keeps its last state */ }
  }

  // Inline rename input open anywhere in the DOM -> skip the sidebar refresh.
  function renameInputOpen() {
    if (!doc || typeof doc.querySelector !== "function") return false;
    try { return !!doc.querySelector(".chatSessionRenameInput"); } catch (_) { return false; }
  }

  // On active ticks, re-fetch summaries (GET /api/chats?owner=<profile>) and
  // merge into sessionList (server order/titles/counts/activeJobs), then
  // renderSessionList(). Summaries only — active `messages` are never touched.
  async function refreshQueueSummaries() {
    if (renameInputOpen()) return;
    const requestedProfile = profileName;
    let list;
    try {
      list = await requestJson("/api/chats?owner=" + encodeURIComponent(requestedProfile));
    } catch (_) {
      return; // best effort; next tick retries
    }
    if (requestedProfile !== profileName) return;
    if (!Array.isArray(list)) return;
    if (renameInputOpen()) return; // rename opened while awaiting
    const prevById = new Map();
    for (const session of sessionList) {
      if (session && session.id) prevById.set(session.id, session);
    }
    const merged = [];
    for (const session of list) {
      if (!session || !session.id) continue;
      if ((session.owner || "") !== profileName) continue; // strict owner filter
      const id = String(session.id);
      const prev = prevById.get(id) || {};
      merged.push(Object.assign({}, prev, summaryFromRecord(session)));
    }
    sessionList = merged;
    // Final local order is always createdAt desc, regardless of merge path.
    sortSessions();
    renderSessionList();
  }

  async function pollQueueOnce() {
    let ok = false;
    try {
      let stats = null;
      try {
        stats = await requestJson("/api/jobs/queue");
      } catch (_) {
        return; // transient fetch failure; leave pill unchanged
      }
      if (!stats || typeof stats !== "object") return;
      const running = Number(stats.running) || 0;
      const queued = Number(stats.queued) || 0;
      updateQueuePill({ running, queued });
      await pollComfyHealth();   // crash banner; never throws, never flips the dot
      if (running + queued > 0) {
        await refreshQueueSummaries();
      } else if (sessionList.some((session) =>
        session && Array.isArray(session.activeJobs) && session.activeJobs.length > 0)) {
        // Drain transition: queue idle but a local summary still shows activeJobs.
        // One self-healing refresh clears stale badges; NOT a loop — if it's
        // skipped (e.g. rename input open) the condition simply retries next tick.
        await refreshQueueSummaries();
      }
      // Reachable only after every refresh above settled: a refresh failure
      // propagates (never swallowed) and leaves the dot off `is-ok`.
      ok = true;
    } finally {
      updateTunnelDot(ok);
    }
  }

  function scheduleQueuePoll(delayMs) {
    if (queuePollTimer !== null) {
      try { clearTimeout(queuePollTimer); } catch (_) { /* best effort */ }
      queuePollTimer = null;
    }
    if (isDocHidden()) return; // paused while hidden
    const delay = typeof delayMs === "number" && delayMs >= 0 ? delayMs : QUEUE_POLL_MS;
    queuePollTimer = setTimeout(() => { void queuePollTick(); }, delay);
    // Test harnesses run this file in Node with real timers: an unref'd poll
    // handle must not hold the event loop open after the last assert. Browsers
    // return a number here, so the guard is a no-op there; production Node
    // stays alive on its listen socket regardless.
    if (queuePollTimer && typeof queuePollTimer.unref === "function") {
      try { queuePollTimer.unref(); } catch (_) { /* best effort */ }
    }
  }

  async function queuePollTick() {
    queuePollTimer = null;
    if (isDocHidden()) return;
    try {
      await pollQueueOnce();
    } finally {
      scheduleQueuePoll(QUEUE_POLL_MS);
    }
  }

  function pauseQueuePolling() {
    if (queuePollTimer !== null) {
      try { clearTimeout(queuePollTimer); } catch (_) { /* best effort */ }
      queuePollTimer = null;
    }
  }

  function resumeQueuePolling() {
    if (isDocHidden()) return;
    scheduleQueuePoll(QUEUE_POLL_MS);
  }

  function startQueuePolling() {
    scheduleQueuePoll(QUEUE_POLL_MS);
  }

  function sortSessions() {
    // Stable sidebar order: newest-CREATED first (tie-break updatedAt desc).
    // Opening/flushing a session only bumps updatedAt, so it never moves.
    sessionList.sort((a, b) =>
      String(b.createdAt || "").localeCompare(String(a.createdAt || "")) ||
      String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  function summaryFromRecord(record, listOverride) {
    const count = Array.isArray(listOverride) ? listOverride.length
      : Array.isArray(record.messages) ? record.messages.length
        : Number(record.messageCount) || 0;
    const summary = {
      id: String(record.id),
      title: record.title || DEFAULT_TITLE,
      owner: record.owner || "",
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      messageCount: count,
    };
    // Cross-session queue visibility: carry server-provided activeJobs through.
    // When the record doesn't carry the field, omit it so upsertSummary keeps
    // any previously known value instead of clobbering it.
    if (Array.isArray(record.activeJobs)) summary.activeJobs = record.activeJobs;
    return summary;
  }

  function upsertSummary(record, listOverride) {
    if (!record || !record.id) return;
    const summary = summaryFromRecord(record, listOverride);
    const index = sessionList.findIndex((session) => session.id === summary.id);
    if (index >= 0) sessionList[index] = Object.assign({}, sessionList[index], summary);
    else sessionList.push(summary);
    sortSessions();
  }

  function metaText(session) {
    const count = Number(session.messageCount) || 0;
    const base = count + " ข้อความ";
    const raw = String(session.updatedAt || "");
    // Local-time `YYYY-MM-DD HH:MM` from updatedAt; guard invalid dates
    // gracefully (fall back to date-only or the current string, never NaN).
    const t = Date.parse(raw);
    if (Number.isNaN(t)) {
      const dateOnly = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : "";
      return base + (dateOnly ? " · " + dateOnly : "");
    }
    const d = new Date(t);
    const pad = (n) => String(n).padStart(2, "0");
    const date = d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate());
    const time = pad(d.getHours()) + ":" + pad(d.getMinutes());
    return base + " · " + date + " " + time;
  }

  // Sidebar queue badge for a session summary. activeJobs is sorted by job
  // createdAt ascending. Earliest queued job -> `ต่อคิว · ลำดับที่ N`
  // (fallback plain `ต่อคิว` when position is null); else if a job is running
  // -> `กำลังสร้าง`. null when no active jobs.
  function sessionQueueBadge(session) {
    const list = session && Array.isArray(session.activeJobs) ? session.activeJobs : [];
    if (!list.length) return null;
    const queued = list.filter((job) => job && job.status === "queued");
    if (queued.length) {
      const first = queued[0];
      const queue = first.queue && typeof first.queue === "object" ? first.queue : {};
      const position = Number(queue.position);
      if (Number.isFinite(position) && position >= 1) {
        return { kind: "queued", text: "ต่อคิว · ลำดับที่ " + position };
      }
      return { kind: "queued", text: "ต่อคิว" };
    }
    if (list.some((job) => job && job.status === "running")) {
      return { kind: "running", text: "กำลังสร้าง" };
    }
    return null;
  }

  function renderSessionList() {
    const host = byId("chatSessionList");
    if (!host) return;
    const nodes = [];
    for (const session of sessionList) {
      if (!session || !session.id) continue;
      // Defense in depth: never render a summary that belongs to another profile.
      if ((session.owner || "") !== profileName) continue;
      const row = doc.createElement("div");
      row.className = "chatSessionRow";
      const item = doc.createElement("button");
      item.type = "button";
      item.className = "chatSessionItem";
      item.setAttribute("data-session-id", String(session.id));
      if (session.id === activeSessionId) {
        item.classList.add("isActive");
        item.setAttribute("aria-current", "true");
      }
      const title = doc.createElement("span");
      title.className = "chatSessionTitle";
      title.textContent = String(session.title || DEFAULT_TITLE);
      const meta = doc.createElement("span");
      meta.className = "chatSessionMeta";
      meta.textContent = metaText(session);
      item.appendChild(title);
      item.appendChild(meta);
      // Cross-session queue badge; built with createElement + textContent.
      const badge = sessionQueueBadge(session);
      if (badge) {
        const badgeEl = doc.createElement("span");
        badgeEl.className = "chatSessionQueueBadge";
        badgeEl.textContent = badge.text;
        item.appendChild(badgeEl);
      }
      if (typeof item.addEventListener === "function") {
        item.addEventListener("click", () => {
          if (session.id === activeSessionId) { closeSidebar(); return; }
          void openSession(session.id);
        });
      }
      // Feature 2: rename button next to delete; built with DOM + textContent.
      const rename = doc.createElement("button");
      rename.type = "button";
      rename.className = "chatSessionRename";
      rename.setAttribute("aria-label", "เปลี่ยนชื่อแชท");
      rename.title = "เปลี่ยนชื่อแชท";
      rename.textContent = "✎";
      if (typeof rename.addEventListener === "function") {
        rename.addEventListener("click", (event) => {
          if (event && typeof event.stopPropagation === "function") event.stopPropagation();
          startSessionRename(session, title);
        });
      }
      const remove = doc.createElement("button");
      remove.type = "button";
      remove.className = "chatSessionDelete";
      remove.setAttribute("aria-label", "ลบแชท");
      remove.title = "ลบแชท";
      remove.textContent = "×";
      if (typeof remove.addEventListener === "function") {
        remove.addEventListener("click", (event) => {
          if (event && typeof event.stopPropagation === "function") event.stopPropagation();
          void deleteSession(session.id);
        });
      }
      row.appendChild(item);
      row.appendChild(rename);
      row.appendChild(remove);
      nodes.push(row);
    }
    if (!nodes.length) {
      const empty = doc.createElement("p");
      empty.className = "chatSidebarEmpty";
      empty.textContent = "ยังไม่มีแชท";
      nodes.push(empty);
    }
    if (typeof host.replaceChildren === "function") host.replaceChildren(...nodes);
    else {
      while (host.firstChild) host.removeChild(host.firstChild);
      for (const node of nodes) host.appendChild(node);
    }
  }

  // Feature 2: inline rename of a session title from the sidebar.
  function startSessionRename(session, titleEl) {
    if (!session || !session.id || !titleEl) return;
    const parent = titleEl.parentElement;
    if (!parent) return;
    const currentTitleText = String(session.title || DEFAULT_TITLE);
    const input = doc.createElement("input");
    input.className = "chatSessionRenameInput";
    input.type = "text";
    input.value = currentTitleText;
    input.setAttribute("aria-label", "เปลี่ยนชื่อแชท");
    // Insert input where the title was, then remove the title span.
    if (typeof parent.insertBefore === "function") parent.insertBefore(input, titleEl);
    else parent.appendChild(input);
    if (typeof parent.removeChild === "function") parent.removeChild(titleEl);

    let done = false;
    function finish(commit) {
      if (done) return;
      done = true;
      if (commit) void renameSession(session.id, input.value);
      else renderSessionList(); // cancel restores the old title
    }
    if (typeof input.addEventListener === "function") {
      // Keep clicks/keys inside the input from opening the session row.
      input.addEventListener("click", (event) => {
        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
      });
      input.addEventListener("keydown", (event) => {
        if (!event) return;
        if (event.key === "Enter") {
          if (typeof event.preventDefault === "function") event.preventDefault();
          if (typeof event.stopPropagation === "function") event.stopPropagation();
          finish(true);
        } else if (event.key === "Escape") {
          if (typeof event.preventDefault === "function") event.preventDefault();
          if (typeof event.stopPropagation === "function") event.stopPropagation();
          finish(false);
        }
      });
      // Enter or blur commits.
      input.addEventListener("blur", () => finish(true));
    }
    if (typeof input.focus === "function") input.focus();
  }

  // Commit a title-only rename; restore old title on failure.
  async function renameSession(id, rawTitle) {
    const session = findSummary(id);
    const oldTitle = session && typeof session.title === "string" ? session.title : DEFAULT_TITLE;
    const next = String(rawTitle == null ? "" : rawTitle).trim();
    // Empty/whitespace or unchanged value cancels without a request.
    if (!next || next === oldTitle) { renderSessionList(); return false; }
    try {
      // Race guard: if renaming the ACTIVE session, flush any pending
      // (scheduled, snapshotted) message save FIRST. flushSave clears the
      // debounce timer, sends the pre-rename snapshot when dirty (no PUT when
      // clean), and awaits saveChain either way, so the title-only PUT below
      // is ordered LAST and can't be reverted by a stale snapshot re-sending
      // the old title. Non-active sessions can't have a pending save:
      // scheduleSave snapshots only activeSessionId, and switching sessions
      // already flushes + clears saveTimer, so no scheduled timer can target
      // a non-active session when it is renamed.
      if (activeSessionId === id) await flushSave();
      const saved = await requestJson("/api/chats/" + encodeURIComponent(id),
        jsonOptions("PUT", { title: next }));
      if (!saved || !saved.id) throw new Error("เซิร์ฟเวอร์ไม่ส่งผลการเปลี่ยนชื่อกลับมา");
      // Update the sessionList entry (active highlight preserved); no message change.
      const entry = findSummary(id);
      if (entry) {
        entry.title = saved.title || entry.title;
        if (saved.updatedAt) entry.updatedAt = saved.updatedAt;
      } else {
        upsertSummary(saved);
      }
      sortSessions();
      if (activeSessionId === id) activeTitle = saved.title || oldTitle; // subsequent saves keep new title
      renderSessionList();
      return true;
    } catch (error) {
      showNotice("บันทึกแชทไม่สำเร็จ: " + errorText(error)); // existing save-failure style
      renderSessionList(); // restore old title
      return false;
    }
  }

  function closeSidebar() {
    const app = byId("chatApp");
    if (app && app.classList) app.classList.remove("sidebar-open");
    const toggle = byId("chatSidebarToggle");
    if (toggle) toggle.setAttribute("aria-expanded", "false");
  }

  function toggleSidebar() {
    const app = byId("chatApp");
    if (!app || !app.classList) return;
    const open = !app.classList.contains("sidebar-open");
    if (open) app.classList.add("sidebar-open");
    else app.classList.remove("sidebar-open");
    const toggle = byId("chatSidebarToggle");
    if (toggle) toggle.setAttribute("aria-expanded", String(open));
  }

  function stopActivePolls() {
    for (const timer of activeJobs.values()) {
      try { clearTimeout(timer); } catch (_) { /* best effort */ }
    }
    activeJobs.clear();
    pollFailures.clear();
    activeDownloads.clear();
    for (const [timer, resolve] of pollTimers) {
      try { clearTimeout(timer); } catch (_) { /* best effort */ }
      if (typeof resolve === "function") resolve();
    }
    pollTimers.clear();
    // Session switch / reopen: never show previous session's batch chips.
    batchUnits = [];
    renderBatchStrip();
  }

  function pollSleep(ms) {
    return new Promise((resolve) => {
      let id = 0;
      id = setTimeout(() => {
        pollTimers.delete(id);
        resolve();
      }, ms);
      pollTimers.set(id, resolve);
    });
  }

  function focusComposer() {
    const input = byId("chatPrompt");
    if (input && typeof input.focus === "function") input.focus();
  }

  // Existing call sites keep using persist(); it now schedules a server PUT.
  function persist(list) {
    void list;
    scheduleSave();
  }

  // Snapshot the save target synchronously: a switch that happens before the
  // debounce fires must never retarget this save to another session.
  function saveSnapshot() {
    if (!activeSessionId) return null;
    return {
      sessionId: activeSessionId,
      messages: messages.slice(),
      title: currentTitle(),
    };
  }

  function scheduleSave() {
    const snapshot = saveSnapshot();
    if (!snapshot) return;
    // Mark dirty + capture this generation with the snapshot.
    const generation = ++saveGeneration;
    saveDirty = true;
    snapshot.generation = generation;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      performSave(snapshot.sessionId, snapshot.messages, snapshot.title, snapshot.generation);
    }, SAVE_DEBOUNCE_MS);
  }

  function sessionExists(id) {
    return sessionList.some((session) => session && session.id === id);
  }

  // "Real history" for unnamed-adoption gating (refined rule): a target
  // session blocks adoption if its title is not the default title, OR it has
  // messageCount > 0. Default-titled + empty sessions (e.g. auto-created)
  // don't count. Summaries from GET /api/chats?owner= carry title+messageCount.
  function sessionHasRealHistory(session) {
    if (!session) return false;
    const title = typeof session.title === "string" && session.title ? session.title : DEFAULT_TITLE;
    return title !== DEFAULT_TITLE || (Number(session.messageCount) || 0) > 0;
  }

  function performSave(id, list, title, generation, keepalive) {
    // A deleted session has nothing left to save; stay silent.
    if (!id || !sessionExists(id)) return Promise.resolve();
    const payload = JSON.stringify({ messages: Array.isArray(list) ? list : messages.slice(), title });
    // `keepalive` (hide/unload flushes): let the browser finish the PUT after
    // page teardown. Bodies over ~60KB can't use keepalive; fall back to a
    // normal attempt (best effort) — restore-time reattach is the backstop.
    let useKeepalive = !!keepalive;
    if (useKeepalive) {
      try {
        const bytes = typeof TextEncoder !== "undefined" ? new TextEncoder().encode(payload).length : payload.length;
        if (bytes > 60000) useKeepalive = false;
      } catch (_) { useKeepalive = false; }
    }
    const run = () => {
      if (!sessionExists(id)) return undefined;
      return requestJson("/api/chats/" + encodeURIComponent(id), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: payload,
        ...(useKeepalive ? { keepalive: true } : {}),
      }).then((saved) => {
        if (!saved || !saved.id || !sessionExists(saved.id)) return;
        upsertSummary(saved);
        if (activeSessionId === saved.id) activeTitle = saved.title || activeTitle;
        renderSessionList();
        // Save succeeded: clear dirty ONLY if no newer scheduleSave happened
        // since this snapshot's generation (still N). Failures keep dirty=true.
        if (generation !== undefined && saveGeneration === generation) saveDirty = false;
      }).catch((error) => {
        // A PUT racing a delete is expected; only real failures deserve a notice.
        // Failed saves keep dirty=true so a later flushSave retries.
        if (error && error.status === 404) return;
        if (!sessionExists(id)) return;
        showNotice("บันทึกแชทไม่สำเร็จ: " + errorText(error));
      });
    };
    saveChain = saveChain.then(run, run);
    return saveChain;
  }

  async function flushSave(options) {
    // Clear any pending debounce timer.
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    // If nothing changed since the last successful save, skip the PUT entirely
    // (never emit a stale/empty snapshot) — but still drain in-flight saves
    // on the chain: renameSession relies on flush ordering.
    if (saveDirty) {
      const snapshot = saveSnapshot();
      if (snapshot) performSave(snapshot.sessionId, snapshot.messages, snapshot.title, saveGeneration, options && options.keepalive);
    }
    await saveChain;
  }

  async function loadSessions() {
    const requestedProfile = profileName;
    let list;
    try {
      const data = await requestJson("/api/chats?owner=" + encodeURIComponent(requestedProfile));
      list = Array.isArray(data) ? data : [];
    } catch (error) {
      showNotice("โหลดรายการแชทไม่สำเร็จ: " + errorText(error));
      return false;
    }
    if (requestedProfile !== profileName) return false;
    // Owner-filter at assignment: the raw list drives migration gating, empty
    // checks and target selection, not just what renderSessionList renders.
    sessionList = list
      .filter((session) => session && session.id && (session.owner || "") === profileName)
      .map((session) => {
        const summary = {
          id: String(session.id),
          title: session.title || DEFAULT_TITLE,
          owner: session.owner || "",
          createdAt: session.createdAt,
          updatedAt: session.updatedAt,
          messageCount: Number(session.messageCount) || 0,
        };
        if (Array.isArray(session.activeJobs)) summary.activeJobs = session.activeJobs;
        return summary;
      });
    // Local order is createdAt desc regardless of server/merge order; this
    // also makes the sessionList[0] fallback below the newest-CREATED
    // session (stored last-active still takes precedence above it).
    sortSessions();
    renderSessionList();
    if (!sessionList.length) {
      const legacy = readLegacyHistory();
      if (legacy.length) {
        try {
          await migrateLegacy(legacy, requestedProfile);
        } catch (error) {
          showNotice("ย้ายประวัติแชทเดิมไม่สำเร็จ: " + errorText(error));
          // Keep the legacy seed and retry on the next load; do not open a
          // fallback session that would make the list non-empty and skip it.
          return false;
        }
      }
    }
    if (requestedProfile !== profileName) return false;
    if (!sessionList.length) {
      await createSession();
    } else {
      // Target selection: in-memory activeSessionId if still listed ->
      // remembered session for requestedProfile if listed -> newest-created
      // (sessionList[0] under createdAt ordering).
      // A stored id from another profile can never match: it is keyed by
      // profile and only accepted when present in this profile's list, and
      // openSession re-checks ownership.
      const storedId = readStoredActiveSession(requestedProfile);
      const target = sessionList.some((session) => session.id === activeSessionId)
        ? activeSessionId
        : (storedId && sessionList.some((session) => session.id === storedId)
          ? storedId : sessionList[0].id);
      await openSession(target);
    }
    return true;
  }

  async function migrateLegacy(legacy, profile) {
    const created = await requestJson("/api/chats", jsonOptions("POST", { owner: profile }));
    if (!created || !created.id) throw new Error("เซิร์ฟเวอร์ไม่ส่งรหัสแชทกลับมา");
    const title = titleFromMessages(legacy);
    let saved;
    try {
      saved = await requestJson("/api/chats/" + encodeURIComponent(created.id),
        jsonOptions("PUT", { messages: legacy, title }));
      if (!saved || !saved.id) throw new Error("เซิร์ฟเวอร์ไม่ส่งผลการบันทึกกลับมา");
    } catch (error) {
      // The POST created an orphan; remove it best-effort and keep the legacy
      // key so the next load can retry the migration.
      try {
        await requestJson("/api/chats/" + encodeURIComponent(created.id), { method: "DELETE" });
      } catch (_) { /* orphan cleanup is best effort */ }
      throw error;
    }
    try { localStorage.removeItem(STORAGE_KEY); } catch (_) { /* storage disabled */ }
    upsertSummary(saved, legacy);
    renderSessionList();
  }
  async function openSession(id) {
    if (!id) return false;
    const requestedId = id;
    const token = ++openSeq;
    // Flush while messages still belong to the session that is active now.
    await flushSave();
    if (token !== openSeq) return false;
    stopActivePolls();
    // The outgoing session has been flushed; nothing carries over as dirty.
    saveDirty = false;
    // Detach before the fetch: no debounced save or poll may attribute the
    // outgoing messages to the incoming id.
    activeSessionId = null;
    messages = [];
    const summary = findSummary(requestedId);
    activeTitle = summary ? summary.title : DEFAULT_TITLE;
    renderSessionList();
    closeSidebar();
    let session;
    try {
      session = await requestJson("/api/chats/" + encodeURIComponent(requestedId));
    } catch (error) {
      if (token !== openSeq) return false;
      if (error && error.status === 404) {
        sessionList = sessionList.filter((item) => item.id !== requestedId);
        renderSessionList();
        if (sessionList.length) return openSession(sessionList[0].id);
        return createSession();
      }
      showNotice("เปิดแชทไม่สำเร็จ: " + errorText(error));
      return false;
    }
    if (token !== openSeq) return false;
    // The fetched record must be exactly what we asked for and ours.
    if (!session || session.id !== requestedId) return false;
    if (session.owner !== profileName) return false;
    activeSessionId = requestedId;
    messages = Array.isArray(session.messages) ? session.messages.slice() : [];
    activeTitle = session.title || DEFAULT_TITLE;
    upsertSummary(session, messages);
    render(messages);
    renderSessionList();
    // Remember the last active session per current profile for reloads; only
    // record when this open is still current (token rechecked after fetch;
    // no await between render and record). A reload landing during the
    // restore() window below must not lose the just-opened session.
    if (token === openSeq && activeSessionId === requestedId) {
      rememberActiveSession(profileName, requestedId);
    }
    // Freshly loaded session is clean; restore() may re-mark dirty below.
    saveDirty = false;
    await restore();
    return token === openSeq && activeSessionId === requestedId;
  }

  function resetComposerDraft() {
    const prompt = byId("chatPrompt");
    if (prompt) prompt.value = "";
    pendingFiles = [];
    pendingMask = null;
    sourceFiles.clear();
    sourceRefFiles.clear();
    sourceSceneFiles.clear();
    maskBlobs.clear();
    closeMaskEditor();
    const attach = byId("chatAttach");
    if (attach) {
      attach.value = "";
      showAttachPreview(null);
      refreshAttach(attach);
    }
    closeImageViewer();
  }

  async function createSession() {
    const token = ++openSeq;
    await flushSave();
    if (token !== openSeq) return false;
    stopActivePolls();
    // Flushed outgoing session; nothing carries over as dirty.
    saveDirty = false;
    activeSessionId = null;
    messages = [];
    let created;
    try {
      created = await requestJson("/api/chats", jsonOptions("POST", { owner: profileName }));
    } catch (error) {
      if (token !== openSeq) return false;
      showNotice("สร้างแชทใหม่ไม่สำเร็จ: " + errorText(error));
      return false;
    }
    if (token !== openSeq) return false;
    if (!created || !created.id) {
      showNotice("สร้างแชทใหม่ไม่สำเร็จ");
      return false;
    }
    activeSessionId = created.id;
    activeTitle = created.title || DEFAULT_TITLE;
    messages = [];
    // Fresh empty session is clean.
    saveDirty = false;
    resetComposerDraft();
    upsertSummary(created, messages);
    render(messages);
    renderSessionList();
    closeSidebar();
    focusComposer();
    // Remember the last active session per current profile for reloads.
    // Reached only when creation is still current (token re-checked above).
    rememberActiveSession(profileName, created.id);
    return true;
  }

  async function deleteSession(id) {
    if (!id) return false;
    const wasActive = activeSessionId === id;
    // Review fix: capture dirty state BEFORE clearing, so a non-404 DELETE
    // failure can restore it (the pending edit must not be silently dropped).
    const wasDirty = wasActive ? saveDirty : false;
    if (wasActive) {
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      stopActivePolls();
      // Stop new saves from adopting this id while the queued chain drains.
      activeSessionId = null;
    }
    // Serialize queued PUTs before DELETE so none can land afterwards.
    await saveChain;
    if (wasActive) {
      // Pending save cancelled + chain drained; deleted session is not dirty.
      saveDirty = false;
    }
    try {
      await requestJson("/api/chats/" + encodeURIComponent(id), { method: "DELETE" });
    } catch (error) {
      if (!error || error.status !== 404) {
        if (wasActive) {
          activeSessionId = id;
          // Session not deleted; restore dirty so a pending edit is not dropped.
          // Flag restore only (no re-armed scheduleSave): `saveTimer` was cleared
          // + `saveChain` already drained, so the restored `saveDirty=true` lets
          // the next `flushSave()` (hide/unload/switch) retry exactly once; we
          // avoid a second scheduled PUT that could double-fire alongside flush.
          // A re-armed `scheduleSave()` would also work since it re-snapshots +
          // clears its own timer, but flag-only minimizes double-PUT surface.
          if (wasDirty) saveDirty = true;
        }
        showNotice("ลบแชทไม่สำเร็จ: " + errorText(error));
        return false;
      }
    }
    sessionList = sessionList.filter((session) => session.id !== id);
    if (wasActive) messages = [];
    renderSessionList();
    // Clear a dangling remembered id BEFORE the fallback open/create; the
    // fallback itself records the new active session for the current profile.
    clearStoredActiveSession(profileName, id);
    if (wasActive) {
      if (sessionList.length) await openSession(sessionList[0].id);
      else await createSession();
    }
    return true;
  }

  async function applyProfile() {
    const input = byId("chatProfileName");
    const requested = normalizeProfile(input ? input.value : profileName);
    if (input) input.value = requested;
    // Capture old profile name BEFORE switching (Feature 1).
    const oldProfile = profileName;
    try { localStorage.setItem(PROFILE_KEY, requested); } catch (_) { /* storage disabled */ }
    // No early-return drop while switching; only the newest request may commit.
    const myProfile = ++profileSeq;
    // Bump the open token to invalidate any in-flight session opens.
    ++openSeq;
    await flushSave();
    if (myProfile !== profileSeq) return false;
    // Old profile's session flushed; nothing carries over as dirty.
    saveDirty = false;
    // Old session count, captured before switching and before clearing the list.
    const oldSessionCount = sessionList.filter((session) => session && (session.owner || "") === oldProfile).length;
    profileName = requested;
    // Invalidate any open that started while the old profile was being flushed.
    ++openSeq;
    activeSessionId = null;
    sessionList = [];
    messages = [];
    stopActivePolls();
    renderSessionList();
    render(messages);
    // Feature 1: carry history on profile rename. Claim trigger:
    //  - old profile UNNAMED ("" after normalization) and new profile non-empty
    //    + different: claim ONLY IF target has NO real history (see
    //    sessionHasRealHistory); default-titled + 0-message targets don't
    //    block adoption. Merges with any existing target sessions. OR
    //  - old profile NAMED: claim only when the new profile's list is
    //    COMPLETELY EMPTY (stricter than the unnamed rule).
    // Either way old count > 0 and old != new. Clearing a name back to "" is a
    // named-old rename and uses the named rule (claim only if "" list empty).
    // A superseded profile change must not claim. Re-check profileSeq after
    // every await. old==new is a no-op (requested !== oldProfile).
    if (requested !== oldProfile && oldSessionCount > 0) {
      const oldUnnamed = oldProfile === "";
      // Fetch target list once; summaries already carry title + messageCount.
      let targetList = [];
      let targetEmpty = false;
      let listOk = false;
      try {
        const data = await requestJson("/api/chats?owner=" + encodeURIComponent(requested));
        const list = Array.isArray(data) ? data : [];
        const filtered = list.filter((session) => session && session.id && (session.owner || "") === requested);
        targetList = filtered;
        targetEmpty = filtered.length === 0;
        listOk = true;
      } catch (_) { targetEmpty = false; targetList = []; listOk = false; }
      if (myProfile !== profileSeq) return false;
      let shouldClaim = false;
      if (oldUnnamed) {
        // First naming an unnamed profile: adopt only into a target with no
        // real history; new name must be non-empty (requested !== oldProfile
        // === "").
        shouldClaim = requested !== "" && listOk && !targetList.some(sessionHasRealHistory);
      } else {
        // Named old profile: claim only when the new profile's list is empty.
        shouldClaim = targetEmpty;
      }
      if (shouldClaim) {
        try {
          const result = await requestJson("/api/chats/claim-owner",
            jsonOptions("POST", { from: oldProfile, to: requested }));
          if (myProfile !== profileSeq) return false;
          if (result && Number(result.moved) > 0) {
            showNotice("ย้ายประวัติแชทมาแล้ว " + result.moved + " รายการ");
          }
        } catch (_) {
          // On claim failure proceed with the switch anyway (do not strand).
          if (myProfile !== profileSeq) return false;
        }
      }
    }
    await loadSessions();
    if (myProfile !== profileSeq) return false;
    // Favorites are per-profile: rebuild the panel so star states and the
    // Favorites section reflect the new profile immediately.
    syncModelPickerUI();
    // Keep localStorage, profileName and the input consistent.
    const latest = byId("chatProfileName");
    if (latest) latest.value = profileName;
    try { localStorage.setItem(PROFILE_KEY, profileName); } catch (_) { /* storage disabled */ }
    return true;
  }



  // A generating assistant bubble (queued/running with a server job) can be
  // cancelled from the chat; settled bubbles never show the button.
  function shouldShowCancelJob(msg) {
    return !!msg && String(msg.role || "assistant").toLowerCase() === "assistant" &&
      !!msg.jobId && (String(msg.status || "") === "queued" || String(msg.status || "") === "running");
  }

  function createCancelButton(messageId, jobId) {
    const cancel = doc.createElement("button");
    cancel.type = "button";
    cancel.className = "chatCancelJob";
    cancel.textContent = "ยกเลิก";
    if (typeof cancel.addEventListener === "function") {
      cancel.addEventListener("click", () => { void cancelJob(messageId, jobId); });
    }
    return cancel;
  }

  // Swipe-left to quote (mobile) --------------------------------------
  // A left swipe on a bubble inserts its text into the composer, so the next
  // message continues from it. Chat has no reply-target system: quoting here
  // means reusing the text — plus, for image bubbles, attaching the image
  // itself so the next send continues from it (edit flow). The trailing
  // click a swipe produces is swallowed so copy/lightbox actions under the
  // finger don't fire from the gesture.
  const SWIPE_MIN_DX = 60;   // px left, at least this far
  const SWIPE_MAX_DY = 60;   // and this vertical at most
  const SWIPE_DRAG_MAX_PX = 80;   // visual follow cap while the finger drags
  let swipeSuppressUntil = 0;

  function swipePoint(touch) {
    const x = Number(touch && touch.clientX);
    const y = Number(touch && touch.clientY);
    return { x: Number.isFinite(x) ? x : 0, y: Number.isFinite(y) ? y : 0 };
  }

  function swipeAnchor(event) {
    const touches = event && event.touches;
    if (!touches || touches.length !== 1) return null;
    return swipePoint(touches[0]);
  }

  function swipeEnd(event) {
    const changed = event && event.changedTouches;
    if (!changed || changed.length !== 1) return null;
    return swipePoint(changed[0]);
  }

  function isSwipeLeft(start, end) {
    if (!start || !end) return false;
    return (start.x - end.x) >= SWIPE_MIN_DX && Math.abs(end.y - start.y) <= SWIPE_MAX_DY;
  }

  function quoteBubbleTextToComposer(msg) {
    const text = String((msg && msg.text) || "");
    if (!text.trim()) return false;
    const box = byId("chatPrompt");
    if (!box) return false;
    try {
      const cur = String(box.value || "");
      box.value = cur ? cur + "\n" + text : text;
    } catch (_) { return false; }
    fitComposerToContent();
    if (typeof box.focus === "function") {
      try { box.focus(); } catch (_) { /* noop */ }
    }
    return true;
  }

  // Autogrow composer: the textarea expands with multiline text (CSS
  // max-height + overflow takes over past 8rem). Empty collapses fully.
  function fitComposerToContent() {
    const box = byId("chatPrompt");
    if (!box || !box.style) return;
    try {
      if (!String(box.value || "")) { box.style.height = ""; return; }
      box.style.height = "auto";
      const h = Number(box.scrollHeight);
      if (Number.isFinite(h) && h > 0) box.style.height = h + "px";
    } catch (_) { /* fake-DOM best effort */ }
  }

  // Swipe-left on an image bubble attaches that image to the composer, so
  // the next send continues from it (edit flow). Text (when present) is
  // still quoted into the composer by quoteBubbleTextToComposer.
  function bubbleImageUrl(msg) {
    if (!msg || isModelMessage(msg)) return null;   // 3D link bubble: nothing to attach
    try {
      return safeImageUrl(msg.imageUrl) || null;
    } catch (_) { return null; }
  }

  function bubbleImageFileName(msg, url) {
    const raw = String((msg && msg.fileName) || "");
    if (raw.trim()) return raw.trim();
    try {
      const tail = String(url || "").split("?")[0].split("/").filter(Boolean).pop() || "";
      if (/^[\w\-. ]+\.(png|jpg|jpeg|webp|gif|heic|heif)$/i.test(tail)) return tail;
    } catch (_) { /* fall through */ }
    return "swiped-image.png";
  }

  // Refresh-proof retry: the in-memory upload blob is gone after a reload,
  // but the staged source persists server-side (see GET /api/jobs/:id/source).
  // Returns a File or null (caller falls back to the missing-file notice).
  async function fetchJobSourceFile(jobId, fileName, unitIndex) {
    try {
      let url = "/api/jobs/" + encodeURIComponent(String(jobId || "")) + "/source";
      if (unitIndex !== undefined && unitIndex !== null && Number.isInteger(Number(unitIndex))) {
        url += "?index=" + Number(unitIndex);
      }
      const response = await fetch(url);
      if (!response || response.ok === false) return null;
      const buf = await response.arrayBuffer();
      if (!buf || !buf.byteLength) return null;
      let type = "image/png";
      try {
        const ct = response.headers && typeof response.headers.get === "function" ? response.headers.get("content-type") : "";
        if (/^image\//i.test(String(ct || ""))) type = String(ct).split(";")[0].trim();
      } catch (_) { /* keep default */ }
      const name = String(fileName || "").trim() || "retry-image.png";
      return new File([buf], name, { type });
    } catch (_) { return null; }
  }

  function canAttachBubbleImage(msg) {
    if (!bubbleImageUrl(msg)) return false;
    if (pendingFiles.length >= MAX_ATTACH_FILES) return false;
    const name = bubbleImageFileName(msg, bubbleImageUrl(msg));
    return !pendingFiles.some((f) => f && f.name === name);
  }

  async function attachBubbleImageToComposer(msg) {
    const url = bubbleImageUrl(msg);
    if (!url) return false;
    const name = bubbleImageFileName(msg, url);
    if (pendingFiles.some((f) => f && f.name === name)) return true;   // already attached
    if (pendingFiles.length >= MAX_ATTACH_FILES) {
      showNotice(`แนบได้สูงสุด ${MAX_ATTACH_FILES} ภาพต่อชุด`);
      return false;
    }
    try {
      const response = await fetch(url);
      if (!response || response.ok === false) return false;
      const buf = await response.arrayBuffer();
      if (!buf || !buf.byteLength) return false;
      let type = "image/png";
      try {
        const ct = response.headers && typeof response.headers.get === "function" ? response.headers.get("content-type") : "";
        if (/^image\//i.test(String(ct || ""))) type = String(ct).split(";")[0].trim();
      } catch (_) { /* keep default */ }
      const file = new File([buf], name, { type });
      pendingFiles.push(file);
      pendingFiles = pendingFiles.slice(0, MAX_ATTACH_FILES);
      renderAttachStrip(pendingFiles);
      refreshAttach(byId("chatAttach"));
      const box = byId("chatPrompt");
      if (box && typeof box.focus === "function") { try { box.focus(); } catch (_) { /* noop */ } }
      return true;
    } catch (_) { return false; }
  }

  function createBubble(msg) {
    const el = doc.createElement("div");
    const role = String(msg.role || "assistant").toLowerCase();
    el.className = "chatBubble " + (role === "user" ? "chatBubble--user" : "chatBubble--assistant");
    el.setAttribute("data-message-id", String(msg.id || ""));
    el.setAttribute("data-role", role);
    if (typeof el.addEventListener === "function") {
      let swipeStart = null;
      const resetSwipeVisual = () => {
        try {
          el.style.transition = "transform 0.15s ease-out";
          el.style.transform = "";
        } catch (_) { /* fake-DOM best effort */ }
      };
      el.addEventListener("touchstart", (event) => { swipeStart = swipeAnchor(event); });
      el.addEventListener("touchmove", (event) => {
        if (!swipeStart) return;
        const touches = event && event.touches;
        if (!touches || touches.length !== 1) return;
        // Follow the finger left only, clamped so the bubble never flies off.
        const dx = Math.min(0, Math.max(-SWIPE_DRAG_MAX_PX, swipePoint(touches[0]).x - swipeStart.x));
        try {
          el.style.transition = "none";
          el.style.transform = dx ? `translateX(${dx}px)` : "";
        } catch (_) { /* fake-DOM best effort */ }
      });
      el.addEventListener("touchcancel", () => { swipeStart = null; resetSwipeVisual(); });
      el.addEventListener("touchend", (event) => {
        const start = swipeStart;
        swipeStart = null;
        resetSwipeVisual();
        if (!isSwipeLeft(start, swipeEnd(event))) return;
        const quoted = quoteBubbleTextToComposer(msg);
        const willAttach = canAttachBubbleImage(msg);
        if (willAttach) void attachBubbleImageToComposer(msg);
        if (quoted || willAttach) {
          swipeSuppressUntil = Date.now() + 600;
        }
      });
      try {
        el.addEventListener("click", (event) => {
          if (Date.now() < swipeSuppressUntil) {
            if (event && typeof event.stopPropagation === "function") event.stopPropagation();
            if (event && typeof event.preventDefault === "function") event.preventDefault();
          }
        }, true);
      } catch (_) { /* capture unsupported: trailing click still copies, harmless */ }
    }
    if (msg.type) el.setAttribute("data-type", String(msg.type));
    if (msg.status) el.setAttribute("data-status", String(msg.status));

    if (typeof msg.text === "string" && msg.text.trim()) {
      const text = doc.createElement("p");
      text.className = "chatBubbleText";
      text.textContent = msg.text; // Thai text is data, never HTML.
      text.setAttribute("role", "button");
      text.setAttribute("title", "แตะเพื่อคัดลอก");
      if (typeof text.addEventListener === "function") {
        text.addEventListener("click", () => copyText(text.textContent));
      }
      el.appendChild(text);
    }

    const url = isModelMessage(msg) ? safeUrl(msg.imageUrl) : safeImageUrl(msg.imageUrl);
    if (url) {
      if (isModelMessage(msg)) {
        const link = doc.createElement("a");
        link.className = "chatBubbleLink";
        link.href = url;
        link.setAttribute("download", "");
        link.textContent = "ดาวน์โหลดโมเดล 3D";
        el.appendChild(link);
      } else {
        const img = doc.createElement("img");
        img.className = "chatBubbleImage";
        img.src = url;
        img.alt = typeof msg.alt === "string" ? msg.alt : "รูปภาพในแชท";
        img.loading = "lazy";
        if (img.style) img.style.cursor = "zoom-in";
        if (typeof img.addEventListener === "function") {
          img.addEventListener("click", () => openImageViewer(url, bubbleModelDisplayName(msg)));
        }
        el.appendChild(img);
      }
      const modelLabel = role === "assistant" ? bubbleModelDisplayName(msg) : "";
      if (role === "assistant" && modelLabel) {
        const caption = doc.createElement("span");
        caption.className = "chatBubbleModel";
        caption.textContent = "รูปนี้ Gen จาก " + String(modelLabel);
        el.appendChild(caption);
      }
      if (role === "assistant" && /^\/api\/jobs\//.test(url)) {
        const link = doc.createElement("a");
        link.className = "chatBubbleDownload";
        link.href = url;
        link.setAttribute("download", "");
        link.textContent = "ดาวน์โหลดภาพ";
        el.appendChild(link);
      }
    }

    const busy = role === "assistant" && !url &&
      ["checking", "queued", "running", "downloading"].includes(String(msg.status || ""));
    // The job does not exist server-side yet during the model check/download
    // phase: closing the page loses the send (only retry-from-thumbnail
    // recovers it, at lower resolution). Say so exactly while it is true.
    const needsBrowser = !!msg && (String(msg.status || "") === "checking" ||
      (Array.isArray(msg.modelRequirements) && msg.modelRequirements.length > 0));
    if (busy) {
      const skeleton = doc.createElement("div");
      skeleton.className = "chatSkeleton";
      for (let i = 0; i < 3; i++) {
        const line = doc.createElement("span");
        line.className = "chatSkeletonLine";
        skeleton.appendChild(line);
      }
      el.appendChild(skeleton);
      const wrap = doc.createElement("div");
      wrap.className = "chatProgressWrap";
      const bar = doc.createElement("progress");
      bar.className = "chatProgressBar";
      bar.max = 100;
      // Real progress only, never the indeterminate ping-pong: use the step
      // percent when ComfyUI reports it, otherwise the average download
      // percent during the model phase, otherwise 0.
      let pct = Number(msg.progressPct);
      if (!Number.isFinite(pct) || pct < 0) {
        const reqs = Array.isArray(msg.modelRequirements) ? msg.modelRequirements : [];
        pct = reqs.length
          ? reqs.reduce((sum, model) => sum + Math.max(0, Math.min(100, Number(model.percent) || 0)), 0) / reqs.length
          : 0;
      }
      bar.value = Math.max(0, Math.min(100, pct));
      const label = doc.createElement("span");
      label.className = "chatProgressLabel";
      label.textContent = String(msg.progressText || STATUS_TEXT[String(msg.status)] || "กำลังสร้าง");
      wrap.appendChild(bar);
      wrap.appendChild(label);
      if (needsBrowser) {
        const hold = doc.createElement("span");
        hold.className = "chatHoldHint";
        hold.textContent = "ห้ามปิดจอ";
        wrap.appendChild(hold);
      }
      el.appendChild(wrap);
    }

    if (msg.status) {
      const status = doc.createElement("span");
      status.className = "chatStatus";
      const base = STATUS_TEXT[String(msg.status)] || String(msg.status);
      const ql = root && root.ChatContext && typeof root.ChatContext.queueLabel === "function"
        ? root.ChatContext.queueLabel(msg) : "";
      status.textContent = (String(msg.status) === "queued" && ql) ? ql : base;
      el.appendChild(status);
    }
    if (shouldShowCancelJob(msg)) {
      el.appendChild(createCancelButton(msg.id, msg.jobId));
    }
    if (msg.error) {
      const error = doc.createElement("span");
      error.className = "chatError";
      error.textContent = String(msg.error);
      el.appendChild(error);
    }

    if (Array.isArray(msg.modelRequirements) && msg.modelRequirements.length) {
      const card = doc.createElement("section");
      card.className = "chatModelPopup";
      const heading = doc.createElement("strong");
      heading.textContent = "ต้องดาวน์โหลดโมเดลก่อนสร้าง";
      card.appendChild(heading);
      const hold = doc.createElement("span");
      hold.className = "chatHoldHint";
      hold.textContent = "ห้ามปิดจอระหว่างดาวน์โหลด";
      card.appendChild(hold);
      for (const model of msg.modelRequirements) {
        const row = doc.createElement("div");
        row.className = "chatModelProgressRow";
        const label = doc.createElement("span");
        label.textContent = String(model.name || model.id);
        const progress = doc.createElement("span");
        progress.className = "chatModelProgress";
        const percent = Number(model.percent);
        progress.textContent = (Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0) +
          "%" + (model.speed ? " · " + String(model.speed) : "") +
          (model.status === "done" ? " · เสร็จแล้ว" : model.status === "failed" ? " · ดาวน์โหลดไม่สำเร็จ" : "");
        row.appendChild(label);
        row.appendChild(progress);
        card.appendChild(row);
      }
      const download = doc.createElement("button");
      download.type = "button";
      download.className = "chatModelDownload";
      download.textContent = msg.downloading ? "กำลังดาวน์โหลด..." : "โหลดแล้ว gen ต่อ";
      download.disabled = !!msg.downloading && !msg.canResume;
      download.addEventListener("click", () => continueAfterDownload(msg.id));
      card.appendChild(download);
      el.appendChild(card);
    }

    if (msg.status === "failed" && msg.sourceMessageId) {
      const retry = doc.createElement("button");
      retry.type = "button";
      retry.className = "chatRetry";
      retry.textContent = "ลองอีกครั้ง";
      // Retry is per-unit safe while other jobs are active (server serializes;
      // no global comfy-stop when a job is in flight); only gate on presets.
      retry.disabled = !presetsSettled;
      retry.addEventListener("click", () => retryMessage(msg.id));
      el.appendChild(retry);
    }
    return el;
  }

  function scrollBottom(host) {
    try {
      host.scrollTop = host.scrollHeight;
    } catch (_) {
      // Non-element stubs have nothing to scroll.
    }
  }

  function render(list) {
    messages = Array.isArray(list) ? list.slice() : [];
    const host = byId("chatMessages");
    if (!host) return messages;
    const nodes = messages.map(createBubble);
    if (typeof host.replaceChildren === "function") {
      host.replaceChildren(...nodes);
    } else {
      while (host.firstChild) host.removeChild(host.firstChild);
      for (const node of nodes) host.appendChild(node);
    }
    scrollBottom(host);
    updateActiveNotice();
    return messages;
  }

  // ---- Multi-image batch status strip ---------------------------------------
  // One chip per unit; state derived from each unit's assistant bubble (fed by
  // existing `updateMessage` poll/reconcile hooks); click scrolls to bubble;
  // auto-hides when ALL units are settled (done/failed).
  let batchUnits = [];

  function beginBatchStrip(_total) {
    batchUnits = [];
    renderBatchStrip();
  }

  function trackBatchUnit(msg, assistant, file, index, total) {
    if (!assistant) return;
    let name = (file && file.name) || msg.fileName || "";
    if (!name) name = msg.text ? String(msg.text).slice(0, 24) : (msg.type === "image" ? `ภาพ ${index + 1}` : `งาน ${index + 1}`);
    batchUnits.push({
      assistantId: String(assistant.id || ""),
      sourceMessageId: String(msg.id || ""),
      name: String(name),
      isImage: !!file || msg.type === "image",
      index, total,
    });
  }

  function batchChipState(m) {
    if (!m) return "queued";
    if (m.status === "done") return "done";
    if (m.status === "failed") return "failed";
    if (m.status === "running") return "running";
    return "queued";   // checking / queued
  }

  function batchChipLabel(state) {
    return { queued: "ต่อคิว", running: "กำลังทำ", done: "เสร็จ", failed: "พลาด" }[state] || "ต่อคิว";
  }

  function renderBatchStrip() {
    const strip = byId("chatBatchStrip");
    if (!strip) return;
    if (!batchUnits.length) {
      strip.hidden = true;
      if (typeof strip.replaceChildren === "function") strip.replaceChildren();
      else while (strip.children && strip.children.length && typeof strip.removeChild === "function") strip.removeChild(strip.children[0]);
      return;
    }
    strip.hidden = false;
    const chips = batchUnits.map((u, i) => {
      const m = getMessage(u.assistantId);
      // A unit whose assistant bubble was never created (reload/switch killed
      // the fan-out before its send ran) is lost, not queued: nothing tracks
      // it. Tapping offers an immediate resend when the source bytes are
      // still in this page; otherwise it explains how to recover.
      const lost = !m;
      const state = lost ? "lost" : batchChipState(m);
      const label = lost ? "ส่งใหม่" : batchChipLabel(state);
      const chip = doc && typeof doc.createElement === "function" ? doc.createElement("button") : null;
      if (!chip) return null;
      chip.type = "button";
      chip.className = "chatBatchChip chatBatchChip--" + state;
      if (typeof chip.setAttribute === "function") { chip.setAttribute("role", "listitem"); chip.setAttribute("data-assistant-id", u.assistantId); chip.setAttribute("data-unit", String(u.index != null ? u.index : i)); }
      // thumbnail (user image) + name + state
      const srcMsg = getMessage(u.sourceMessageId);
      const thumb = doc.createElement("img");
      thumb.className = "chatBatchChipThumb";
      thumb.alt = "";
      const imgUrl = (srcMsg && (srcMsg.imageUrl || srcMsg.thumbnail)) || u.thumbnail || "";
      if (imgUrl) { const safe = safeImageUrl(imgUrl) || imgUrl; thumb.src = safe; }
      else if (thumb.classList) thumb.classList.add("isEmpty");
      chip.appendChild(thumb);
      const nameEl = doc.createElement("span"); nameEl.className = "chatBatchChipName"; nameEl.textContent = u.name;
      chip.appendChild(nameEl);
      const stateEl = doc.createElement("span"); stateEl.className = "chatBatchChipState";
      // progress %/step when available
      let prog = "";
      if (state === "running" && m) {
        if (m.progressText) prog = String(m.progressText); else if (m.progressPct != null) prog = Math.round(Number(m.progressPct) || 0) + "%";
      } else if (state === "queued" && m && m.queue) {
        const contextApi = root && root.ChatContext;
        if (contextApi && typeof contextApi.queueLabel === "function") prog = String(contextApi.queueLabel(m) || "");
      }
      stateEl.textContent = prog ? label + " · " + prog : label;
      chip.appendChild(stateEl);
      chip.addEventListener("click", (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
        if (!getMessage(u.assistantId)) { void resendBatchUnit(u.sourceMessageId); return; }
        scrollToMessage(u.assistantId);
      });
      return chip;
    }).filter(Boolean);

    // Bulk retry: ≥1 failed unit in batch → `ลองอีกครั้งทุกภาพที่พลาด (N)`;
    // retry exactly the failed units in batch order; queued/running/done untouched.
    const failedCount = batchUnits.filter((u) => { const m = getMessage(u.assistantId); return m && m.status === "failed"; }).length;
    const extras = [];
    if (failedCount > 0 && doc && typeof doc.createElement === "function") {
      const bulk = doc.createElement("button");
      bulk.type = "button";
      bulk.className = "chatBatchRetryAll";
      bulk.textContent = `ลองอีกครั้งทุกภาพที่พลาด (${failedCount})`;
      bulk.addEventListener("click", (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
        void retryAllFailedBatch();
      });
      extras.push(bulk);
    }
    // Dismiss (×): hide strip manually; clears batchUnits.
    if (doc && typeof doc.createElement === "function") {
      const dismiss = doc.createElement("button");
      dismiss.type = "button";
      dismiss.className = "chatBatchDismiss";
      dismiss.textContent = "×";
      if (typeof dismiss.setAttribute === "function") { dismiss.setAttribute("aria-label", "ซ่อนแถบคิว"); dismiss.setAttribute("title", "ซ่อนแถบคิว"); }
      dismiss.addEventListener("click", (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
        clearBatchStrip();
      });
      extras.push(dismiss);
    }
    const children = chips.concat(extras);
    if (typeof strip.replaceChildren === "function") strip.replaceChildren(...children);
    else {
      while (strip.children && strip.children.length && typeof strip.removeChild === "function") strip.removeChild(strip.children[0]);
      for (const c of children) if (typeof strip.appendChild === "function") strip.appendChild(c);
    }
  }

  function clearBatchStrip() { batchUnits = []; renderBatchStrip(); }

  // Resend a batch unit whose assistant bubble was never created (a reload or
  // session switch killed the fan-out before its send ran). Needs the source
  // bytes: still in memory on this page, or passed explicitly (re-attached).
  // Returns true when a job submission starts, false with a notice otherwise.
  // The unit's pre-generated assistant id is reused so strip linkage survives.
  function resendBatchUnit(sourceMessageId, fileOverride) {
    const msg = getMessage(sourceMessageId);
    if (!msg || msg.role !== "user" || !msg.batch) return false;
    const file = fileOverride || sourceFiles.get(sourceMessageId) || null;
    if (!file) {
      showNotice("รูปนี้หลุดคิวไปก่อนส่งสำเร็จ — แนบรูปต้นฉบับใหม่เพื่อส่งอีกครั้ง");
      return false;
    }
    const sessionId = activeSessionId;
    if (!sessionId) return false;
    const handler = typeof api.send === "function" ? api.send : onSend;
    if (typeof handler !== "function") return false;
    const run = () => handler(msg, file, sessionId, null);
    creationChain = creationChain.then(run, run).catch(() => {});
    return true;
  }

  async function retryAllFailedBatch() {
    const sessionId = activeSessionId;
    void sessionId;   // retryMessage re-captures + verifies session per unit
    // snapshot failed assistant ids in batch order
    const ids = batchUnits.filter((u) => { const m = getMessage(u.assistantId); return m && m.status === "failed"; })
      .map((u) => u.assistantId);
    let chain = Promise.resolve();
    for (const id of ids) { const unitId = id; chain = chain.then(() => retryMessage(unitId)).catch(() => {}); }
    return chain;
  }

  // Rebuild `batchUnits` from current session messages (e.g. after reload /
  // session restore): recover in-flight batches persisted per-unit `msg.batch`
  // markers + paired assistant bubbles; restore chips for groups with at least
  // one unsettled unit; all units of an included group render (done chips too)
  // until `syncBatchStrip` auto-hides when everything settles. Single (non-batch)
  // in-flight generations produce no strip. Already-settled batches omitted.
  function rebuildBatchStripFromMessages() {
    const list = Array.isArray(messages) ? messages : [];
    const unsettled = (u) => {
      const m = getMessage(u.assistantId);
      return !m || (m.status !== "done" && m.status !== "failed");   // queued/running/checking
    };
    const failed = (u) => { const m = getMessage(u.assistantId); return m && m.status === "failed"; };
    const groups = [];
    let current = null;
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!m) continue;
      if (m.role !== "user" || !m.batch) continue;
      const total = Number(m.batch.total) || 0;
      const index = Number(m.batch.index);
      if (index === 0) { current = { total, units: [] }; groups.push(current); }
      if (!current) { current = { total, units: [] }; groups.push(current); }
      // assistant pair: STRICT match only — the bubble created for THIS unit
      // (sourceMessageId, or the unit's pre-generated assistant id). Never
      // adopt a nearby bubble by position: after a reload/switch mid-fan-out,
      // later units have user messages but no assistant yet, and stealing an
      // earlier unit's bubble makes their chips vanish once it settles.
      let assistant = list.find((x) => x && x.role === "assistant" &&
        (String(x.sourceMessageId || "") === String(m.id || "") ||
          (m.assistantId && String(x.id || "") === String(m.assistantId)))) || null;
      if (!assistant) {
        // Legacy bubbles without sourceMessageId: adopt the first unclaimed
        // one after this message. Never steal a bubble owned by another unit.
        const claimed = new Set();
        for (const x of list) {
          if (x && x.role === "user" && x.batch && String(x.id || "") !== String(m.id || "") && x.assistantId) {
            claimed.add(String(x.assistantId));
          }
        }
        for (let j = i + 1; j < list.length; j++) {
          const x = list[j];
          if (!x || x.role !== "assistant" || x.sourceMessageId) continue;
          if (claimed.has(String(x.id || ""))) continue;
          assistant = x;
          break;
        }
      }
      const assistantId = String((assistant && assistant.id) || m.assistantId || "");
      if (!assistantId) continue;
      const unitIndex = Number.isInteger(index) ? index : current.units.length;
      let name = m.fileName || "";
      if (!name) name = m.text ? String(m.text).slice(0, 24) : ((m.type === "image" ? "ภาพ " : "งาน ") + (unitIndex + 1));
      current.units.push({
        assistantId, sourceMessageId: String(m.id || ""),
        name: String(name), isImage: m.type === "image" || !!m.imageUrl,
        index: unitIndex, total,
      });
    }
    // include a group iff any unit unsettled OR any unit failed (failed keeps
    // strip + bulk retry; restore after refresh parity with live auto-hide rule)
    const active = groups.filter((g) => g.units.some(unsettled) || g.units.some(failed));
    batchUnits = active.flatMap((g) => g.units);
    renderBatchStrip();
  }

  function syncBatchStrip() {
    if (!batchUnits.length) return;
    renderBatchStrip();
    // Auto-hide ONLY when every unit is `done`. A `failed` unit keeps the
    // strip (failed chips + per-unit retry + bulk `retryAllFailedBatch`);
    // `dismiss` can hide manually. Retry a failed unit → `checking`/`running`
    // → `done`; when all `done`, auto-hide resumes. Failed + done keeps.
    const allDone = batchUnits.every((u) => { const m = getMessage(u.assistantId); return m && m.status === "done"; });
    if (allDone) { batchUnits = []; renderBatchStrip(); }
  }

  function scrollToMessage(id) {
    if (!id || !doc) return;
    let el = null;
    if (typeof doc.querySelector === "function") { try { el = doc.querySelector('[data-message-id="' + id + '"]'); } catch (_) { el = null; } }
    if (!el) {
      const host = byId("chatMessages");
      const walk = (node) => { for (const c of (node.children || [])) { if (String(c.getAttribute && c.getAttribute("data-message-id")) === String(id)) return c; const hit = walk(c); if (hit) return hit; } return null; };
      if (host) { try { el = walk(host); } catch (_) { el = null; } }
    }
    if (el && typeof el.scrollIntoView === "function") { try { el.scrollIntoView({ block: "center" }); } catch (_) { try { el.scrollIntoView(); } catch (__) { /* noop */ } } }
  }

  function append(msg) {
    if (!msg || typeof msg !== "object") return msg;
    messages.push(msg);
    const host = byId("chatMessages");
    if (host) {
      host.appendChild(createBubble(msg));
      scrollBottom(host);
    }
    persist(messages);
    return msg;
  }

  function patchMessage(id, changes) {
    const host = byId("chatMessages");
    if (!host || !host.children || typeof host.children.length !== "number" ||
      typeof host.querySelector !== "function" || typeof Array.from !== "function") return false;
    const bubble = Array.from(host.children).find((el) => el && typeof el.getAttribute === "function" &&
      el.getAttribute("data-message-id") === String(id));
    if (!bubble) return false;
    if (Object.hasOwn(changes, "status") || Object.hasOwn(changes, "queue") ||
      Object.hasOwn(changes, "jobId")) {
      const status = Object.hasOwn(changes, "status")
        ? String(changes.status || "")
        : String(bubble.getAttribute("data-status") || "");
      if (Object.hasOwn(changes, "status")) bubble.setAttribute("data-status", status);
      const label = bubble.querySelector(".chatStatus");
      if (label) {
        const base = STATUS_TEXT[status] || status;
        const msg = getMessage(id);
        const merged = Object.assign({}, msg || {}, changes || {});
        const ql = root && root.ChatContext && typeof root.ChatContext.queueLabel === "function"
          ? root.ChatContext.queueLabel(merged) : "";
        label.textContent = (status === "queued" && ql) ? ql : base;
      }
      // Keep the cancel button in sync with queued/running + jobId: appears
      // when the job id lands (checking -> queued/running), disappears on
      // settle. Terminal transitions re-render structurally in updateMessage;
      // this covers the in-place status/jobId patches.
      const current = getMessage(id);
      const existingCancel = bubble.querySelector(".chatCancelJob");
      if (shouldShowCancelJob(current)) {
        if (!existingCancel) bubble.appendChild(createCancelButton(id, current.jobId));
      } else if (existingCancel && typeof bubble.removeChild === "function") {
        bubble.removeChild(existingCancel);
      }
    }
    if (Object.hasOwn(changes, "progressText")) {
      const label = bubble.querySelector(".chatProgressLabel");
      if (label) label.textContent = String(changes.progressText || "");
    }
    if (Object.hasOwn(changes, "progressPct")) {
      const bar = bubble.querySelector(".chatProgressBar");
      if (bar) {
        // Same real-progress rule as render(): no indeterminate fallback.
        const pct = Number(changes.progressPct);
        bar.value = Number.isFinite(pct) && pct >= 0 ? Math.max(0, Math.min(100, pct)) : 0;
      }
    }
    if (Object.hasOwn(changes, "error")) {
      const error = bubble.querySelector(".chatError");
      if (error) error.textContent = String(changes.error || "");
    }
    updateActiveNotice();
    return true;
  }

  function updateMessage(id, changes) {
    const index = messages.findIndex((message) => message && message.id === id);
    if (index < 0) return null;
    // Terminal transitions are structural: a settled bubble must gain its
    // error + retry affordance and lose the skeleton/progress/cancel button,
    // none of which patchMessage can create in place.
    const structural = changes && (Object.hasOwn(changes, "imageUrl") ||
      Object.hasOwn(changes, "modelRequirements") || Object.hasOwn(changes, "retry") ||
      (Object.hasOwn(changes, "status") && (changes.status === "done" || changes.status === "failed")));
    messages[index] = Object.assign({}, messages[index], changes || {});
    if (!batching && (structural || !patchMessage(id, changes || {}))) render(messages);
    persist(messages);
    syncBatchStrip();   // batch chips mirror per-unit assistant state from existing poll/reconcile
    return messages[index];
  }

  function getMessage(id) {
    return messages.find((message) => message && message.id === id) || null;
  }

  async function requestJson(url, options) {
    if (typeof fetch !== "function") throw new Error("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ในเครื่องได้");
    const response = await fetch(url, options);
    let data = {};
    try { data = await response.json(); } catch (_) { /* empty response */ }
    if (!response || !response.ok) {
      const error = new Error(data && data.error ? String(data.error) : "คำขอไม่สำเร็จ");
      error.status = response && response.status;
      throw error;
    }
    return data;
  }

  function errorText(error) {
    return error && error.message ? String(error.message) : "เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ";
  }

  function localPreset(presetId) {
    return presetsById.get(presetId) || null;
  }

  function contextFor(message) {
    const contextApi = root && root.ChatContext;
    if (!contextApi || typeof contextApi.buildContext !== "function") {
      throw new Error("ไม่พบข้อมูลบริบทของแชท");
    }
    const source = getMessage(message.id) || message;
    // Retry / post-download continuation must reuse the original request's
    // context, not the conversation tail that grew after it: cut the list at
    // the source message so later prompts and images cannot leak in.
    const index = messages.findIndex((item) => item && item.id === source.id);
    const uptoSource = index >= 0 ? messages.slice(0, index + 1) : messages;
    const context = contextApi.buildContext(uptoSource, message.presetId, message.resolution);
    // Multi-image batch: each unit is an INDEPENDENT generation of the SAME
    // prompt on ITS image; do not accumulate sibling units' prompts (nor pick
    // a sibling's attachment as `inputImage` source). `sourceBlob(file,...)`
    // receives this unit's own file; `context.inputImage` is only a fallback.
    if (message.batch) {
      context.prompt = String(message.text || "");
      context.inputImage = (source.type === "image" && source.imageUrl) ? source.imageUrl : null;
    }
    const preset = localPreset(String(message.presetId || ""));
    const needsSourceImage = outputType(String(message.presetId || "")) === "model3d" ||
      !!(preset && preset.category === "edit-images");
    if (needsSourceImage && !context.inputImage && source.type === "image" && source.imageUrl) {
      context.inputImage = source.imageUrl;
    }
    return context;
  }

  function outputType(presetId) {
    const preset = localPreset(presetId);
    if (preset && String(preset.mediaType || "").toLowerCase() === "model3d") return "model3d";
    return "image";
  }

  function workflowHasLoadImage(preset) {
    const workflow = preset && preset.workflow && typeof preset.workflow === "object" ? preset.workflow : {};
    return Object.values(workflow).some((node) => node && node.class_type === "LoadImage");
  }

  // Inpaint mask detection, mirroring server comfy.buildWorkflow: a preset
  // consumes a mask when it has a LoadImage whose _meta.title matches /mask/i.
  // The presets payload already includes `workflow`.
  function workflowConsumesMask(preset) {
    const workflow = preset && preset.workflow && typeof preset.workflow === "object" ? preset.workflow : {};
    return Object.values(workflow).some((node) =>
      node && node.class_type === "LoadImage" && /mask/i.test(String((node._meta && node._meta.title) || "")));
  }

  function selectedPreset() {
    const picker = byId("chatModelPicker");
    return localPreset(picker ? String(picker.value || "") : "");
  }

  // Canvas feature-check: 2d context + toBlob. Never crash on exotic webviews.
  function canvasMaskSupported() {
    if (!doc || typeof doc.createElement !== "function") return false;
    try {
      const canvas = doc.createElement("canvas");
      if (!canvas || typeof canvas.getContext !== "function" || typeof canvas.toBlob !== "function") return false;
      return !!canvas.getContext("2d");
    } catch (_) {
      return false;
    }
  }

  // ---- Inpaint mask painter ------------------------------------------------
  // White strokes = repaint region (ComfyUI convention); black = keep.
  // Canvas internal resolution = image natural size; CSS size = displayed size;
  // pointer coordinates are scaled by canvas.width/rect.width (and height).
  let maskEditor = null;
  // Decode-window race token: incremented on open + on close; a stale async
  // open (closed/reopened while `await loadDrawableImage`) must not wire up.
  let maskEditorGeneration = 0;

  function refreshMaskUI() {
    const btn = byId("chatMaskPaint");
    const indicator = byId("chatMaskIndicator");
    // Mask painter only in the exactly-one-file case on a mask-consuming preset.
    const hasImage = pendingFiles.length === 1;
    const canPaint = hasImage && workflowConsumesMask(selectedPreset()) && canvasMaskSupported();
    if (btn) {
      btn.hidden = !canPaint;
      btn.disabled = !canPaint;
    }
    if (indicator) indicator.hidden = !pendingMask;
  }

  function clearPendingMask() {
    pendingMask = null;
    refreshMaskUI();
  }

  function canvasPoint(canvas, event) {
    const rect = typeof canvas.getBoundingClientRect === "function"
      ? canvas.getBoundingClientRect() : null;
    const rectWidth = rect && rect.width ? rect.width : (canvas.width || 1);
    const rectHeight = rect && rect.height ? rect.height : (canvas.height || 1);
    const rectLeft = rect && rect.left ? rect.left : 0;
    const rectTop = rect && rect.top ? rect.top : 0;
    const clientX = event && event.clientX != null ? event.clientX
      : (event && event.pageX != null ? event.pageX : rectLeft);
    const clientY = event && event.clientY != null ? event.clientY
      : (event && event.pageY != null ? event.pageY : rectTop);
    return {
      x: (clientX - rectLeft) * ((canvas.width || 1) / rectWidth),
      y: (clientY - rectTop) * ((canvas.height || 1) / rectHeight),
    };
  }

  function maskStrokeColor() {
    return maskEditor && maskEditor.mode === "erase" ? "#000000" : "#ffffff";
  }

  // Brush slider is in DISPLAY pixels; effective stroke width on the
  // natural-resolution canvas = sliderValue × (canvas.width / rect.width),
  // recomputed at stroke time (rect/layout may change). rect width scaling
  // mirrors pointer-coordinate scaling.
  function maskBrushDisplayPx() {
    const v = maskEditor ? Number(maskEditor.brush) : NaN;
    return Number.isFinite(v) && v > 0 ? v : 16;
  }

  function maskBrushScale(canvas) {
    if (!canvas) return 1;
    const rect = typeof canvas.getBoundingClientRect === "function"
      ? canvas.getBoundingClientRect() : null;
    const rectWidth = rect && rect.width ? rect.width : (canvas.width || 1);
    return (canvas.width || 1) / rectWidth;
  }

  function applyMaskStrokeStyle(ctx) {
    ctx.strokeStyle = maskStrokeColor();
    ctx.lineWidth = maskBrushDisplayPx() * maskBrushScale(ctx.canvas || null);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }

  function maskStrokeDot(ctx, p) {
    applyMaskStrokeStyle(ctx);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }

  function onMaskPointerDown(event) {
    if (!maskEditor) return;
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    const canvas = maskEditor.canvas;
    const ctx = maskEditor.ctx;
    maskEditor.drawing = true;
    if (typeof canvas.setPointerCapture === "function" && event && event.pointerId !== undefined) {
      try { canvas.setPointerCapture(event.pointerId); } catch (_) { /* ignore */ }
    }
    const p = canvasPoint(canvas, event || {});
    maskEditor.last = p;
    maskStrokeDot(ctx, p); // single tap = dot
  }

  function onMaskPointerMove(event) {
    if (!maskEditor || !maskEditor.drawing) return;
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    const canvas = maskEditor.canvas;
    const ctx = maskEditor.ctx;
    const p = canvasPoint(canvas, event || {});
    const last = maskEditor.last || p;
    applyMaskStrokeStyle(ctx);
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    maskEditor.last = p;
  }

  function onMaskPointerUp(event) {
    if (!maskEditor) return;
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    maskEditor.drawing = false;
    maskEditor.last = null;
    const canvas = maskEditor.canvas;
    if (typeof canvas.releasePointerCapture === "function" && event && event.pointerId !== undefined) {
      try { canvas.releasePointerCapture(event.pointerId); } catch (_) { /* ignore */ }
    }
  }

  function clearMaskCanvas() {
    if (!maskEditor) return;
    const canvas = maskEditor.canvas;
    const ctx = maskEditor.ctx;
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, canvas.width || 1, canvas.height || 1);
  }

  function closeMaskEditor() {
    maskEditorGeneration++; // bump even when no active editor (decode-window safe)
    if (!maskEditor) return;
    const rootEl = maskEditor.root;
    if (rootEl && rootEl.parentElement && typeof rootEl.parentElement.removeChild === "function") {
      try { rootEl.parentElement.removeChild(rootEl); } catch (_) { /* ignore */ }
    } else if (rootEl && typeof rootEl.remove === "function") {
      try { rootEl.remove(); } catch (_) { /* ignore */ }
    }
    if (maskEditor.objectUrl && root && root.URL && typeof root.URL.revokeObjectURL === "function") {
      try { root.URL.revokeObjectURL(maskEditor.objectUrl); } catch (_) { /* ignore */ }
    }
    if (maskEditor.image && typeof maskEditor.image.close === "function") {
      try { maskEditor.image.close(); } catch (_) { /* ignore */ }
    }
    maskEditor = null;
  }

  function cancelMaskEditor() {
    closeMaskEditor(); // discard without touching pendingMask
  }

  function finishMaskEditor() {
    if (!maskEditor) return;
    const canvas = maskEditor.canvas;
    // toBlob feature-checked already; never crash if it still fails.
    if (typeof canvas.toBlob !== "function") { maskExportFailed(); closeMaskEditor(); return; }
    let called = false;
    const succeed = (blob) => {
      called = true;
      if (blob) { pendingMask = blob; refreshMaskUI(); }
      else maskExportFailed();
      closeMaskEditor();
    };
    try {
      canvas.toBlob(succeed, "image/png");
    } catch (_) {
      if (!called) { called = true; maskExportFailed(); closeMaskEditor(); }
    }
  }

  // toBlob returned null / threw / unavailable: clear any previous pending
  // mask and notify; sending then proceeds on the server Part-1 safe default.
  function maskExportFailed() {
    clearPendingMask();
    showNotice("สร้างมาสก์ไม่สำเร็จ ลองใหม่อีกครั้ง หรือส่งโดยไม่ใช้มาสก์");
  }

  async function loadDrawableImage(blob) {
    if (typeof createImageBitmap === "function") {
      const bmp = await createImageBitmap(blob);
      return {
        image: bmp,
        width: Number(bmp.width || bmp.naturalWidth || 0),
        height: Number(bmp.height || bmp.naturalHeight || 0),
        close() { if (bmp && typeof bmp.close === "function") bmp.close(); },
      };
    }
    // Image + object URL fallback.
    if (typeof Image === "function" && root && root.URL && typeof root.URL.createObjectURL === "function") {
      const objectUrl = root.URL.createObjectURL(blob);
      try {
        const element = await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = reject;
          img.src = objectUrl;
        });
        return {
          image: element,
          width: Number(element.naturalWidth || element.width || 0),
          height: Number(element.naturalHeight || element.height || 0),
          objectUrl,
          close() {},
        };
      } catch (err) {
        if (root.URL && typeof root.URL.revokeObjectURL === "function") {
          try { root.URL.revokeObjectURL(objectUrl); } catch (_) { /* ignore */ }
        }
        throw err;
      }
    }
    throw new Error("image decode unavailable");
  }

  async function openMaskPainter() {
    // Only when EXACTLY ONE file is pending (multi-image batches send no mask).
    const file = pendingFiles.length === 1 ? pendingFiles[0] : null;
    if (!file || !doc || !canvasMaskSupported()) return;
    closeMaskEditor();

    // Build overlay (dialog). Panel = full-width sheet on mobile, centered on desktop.
    const rootEl = doc.createElement("div");
    rootEl.id = "chatMaskEditor";
    rootEl.className = "chatMaskEditor";
    rootEl.setAttribute("role", "dialog");
    rootEl.setAttribute("aria-modal", "true");
    rootEl.setAttribute("aria-label", "วาดมาสก์");

    const panel = doc.createElement("div");
    panel.className = "chatMaskEditorPanel";

    const hint = doc.createElement("p");
    hint.className = "chatMaskEditorHint";
    hint.textContent = "ระบายทับบริเวณที่ต้องการให้ AI แก้ไข";

    const stage = doc.createElement("div");
    stage.className = "chatMaskEditorStage";

    const img = doc.createElement("img");
    img.className = "chatMaskEditorImage";
    img.alt = "ภาพที่เลือก";

    const canvas = doc.createElement("canvas");
    canvas.className = "chatMaskEditorCanvas";
    // touch-action:none equivalent (also set in CSS); pointer events drive drawing.
    if (canvas.style) canvas.style.touchAction = "none";

    stage.appendChild(img);
    stage.appendChild(canvas);

    const controls = doc.createElement("div");
    controls.className = "chatMaskEditorControls";

    // brush size slider
    const brushWrap = doc.createElement("label");
    brushWrap.className = "chatMaskBrushWrap";
    const brushLabel = doc.createElement("span");
    brushLabel.className = "chatMaskBrushLabel";
    brushLabel.textContent = "ขนาดแปรง";
    const brush = doc.createElement("input");
    brush.className = "chatMaskBrush";
    brush.type = "range";
    brush.min = "2";    // display pixels
    brush.max = "80";   // display pixels; scaled to canvas resolution per stroke
    brush.step = "1";
    brush.value = "16";
    brushWrap.appendChild(brushLabel);
    brushWrap.appendChild(brush);

    // mode toggle: วาด (white) / ลบ (black)
    const modeWrap = doc.createElement("div");
    modeWrap.className = "chatMaskModeWrap";
    const paintModeBtn = doc.createElement("button");
    paintModeBtn.className = "chatMaskPaintMode";
    paintModeBtn.type = "button";
    paintModeBtn.textContent = "วาด";
    const eraseModeBtn = doc.createElement("button");
    eraseModeBtn.className = "chatMaskEraseMode";
    eraseModeBtn.type = "button";
    eraseModeBtn.textContent = "ลบ";
    modeWrap.appendChild(paintModeBtn);
    modeWrap.appendChild(eraseModeBtn);

    // actions
    const clearBtn = doc.createElement("button");
    clearBtn.className = "chatMaskClear";
    clearBtn.type = "button";
    clearBtn.textContent = "ล้างทั้งหมด";
    const cancelBtn = doc.createElement("button");
    cancelBtn.className = "chatMaskCancel";
    cancelBtn.type = "button";
    cancelBtn.textContent = "ยกเลิก";
    const doneBtn = doc.createElement("button");
    doneBtn.className = "chatMaskDone";
    doneBtn.type = "button";
    doneBtn.textContent = "เสร็จ";

    const actions = doc.createElement("div");
    actions.className = "chatMaskEditorActions";
    actions.appendChild(clearBtn);
    actions.appendChild(cancelBtn);
    actions.appendChild(doneBtn);

    controls.appendChild(brushWrap);
    controls.appendChild(modeWrap);
    controls.appendChild(actions);

    panel.appendChild(hint);
    panel.appendChild(stage);
    panel.appendChild(controls);
    rootEl.appendChild(panel);

    if (doc.body && typeof doc.body.appendChild === "function") doc.body.appendChild(rootEl);

    // load the attached image
    // Generation token captured on open; if a close/reopen happens during the
    // await, token changes -> bail out (no wiring/appending) for this stale open.
    const gen = ++maskEditorGeneration;
    let drawable;
    try {
      drawable = await loadDrawableImage(file);
    } catch (_) {
      // maskEditor isn't set up yet; remove the overlay we just appended.
      if (rootEl.parentElement && typeof rootEl.parentElement.removeChild === "function") {
        try { rootEl.parentElement.removeChild(rootEl); } catch (_e) { /* ignore */ }
      } else if (typeof rootEl.remove === "function") {
        try { rootEl.remove(); } catch (_e) { /* ignore */ }
      }
      showNotice("เปิดภาพเพื่อวาดมาสก์ไม่สำเร็จ");
      return;
    }

    // Stale async open (closed/reopened during decode): clean up + bail.
    if (gen !== maskEditorGeneration) {
      try { drawable.close(); } catch (_) {}
      if (rootEl.parentElement && typeof rootEl.parentElement.removeChild === "function") {
        try { rootEl.parentElement.removeChild(rootEl); } catch (_e) { /* ignore */ }
      } else if (typeof rootEl.remove === "function") { try { rootEl.remove(); } catch (_e) { /* ignore */ } }
      return;
    }

    // Session may have changed / overlay closed while awaiting decode.
    if (!rootEl.parentElement) { try { drawable.close(); } catch (_) {} return; }

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      if (rootEl.parentElement && typeof rootEl.parentElement.removeChild === "function") {
        try { rootEl.parentElement.removeChild(rootEl); } catch (_e) { /* ignore */ }
      } else if (typeof rootEl.remove === "function") { try { rootEl.remove(); } catch (_e) { /* ignore */ } }
      try { drawable.close(); } catch (_) {} return;
    }

    const naturalW = Math.max(1, Math.round(drawable.width || 1));
    const naturalH = Math.max(1, Math.round(drawable.height || 1));
    canvas.width = naturalW;   // internal resolution = image natural size
    canvas.height = naturalH;  // CSS size set by stylesheet to displayed size

    // object URL for the <img> beneath
    let objectUrl = drawable.objectUrl || null;
    if (!objectUrl && root && root.URL && typeof root.URL.createObjectURL === "function") {
      try { objectUrl = root.URL.createObjectURL(file); } catch (_) { objectUrl = null; }
    }
    if (objectUrl) img.src = objectUrl;

    maskEditor = {
      root: rootEl, panel, canvas, ctx, img, stage,
      brush: 16, mode: "paint", drawing: false, last: null,
      image: drawable, objectUrl,
    };

    // start black = repaint nothing
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, naturalW, naturalH);

    // Pointer Events (mouse + touch); pointer capture keeps strokes connected.
    canvas.addEventListener("pointerdown", onMaskPointerDown);
    canvas.addEventListener("pointermove", onMaskPointerMove);
    canvas.addEventListener("pointerup", onMaskPointerUp);
    canvas.addEventListener("pointercancel", onMaskPointerUp);
    canvas.addEventListener("pointerleave", onMaskPointerUp);

    brush.addEventListener("input", () => { if (maskEditor) maskEditor.brush = Number(brush.value) || 16; });
    brush.addEventListener("change", () => { if (maskEditor) maskEditor.brush = Number(brush.value) || 16; });
    paintModeBtn.addEventListener("click", () => { if (maskEditor) maskEditor.mode = "paint"; });
    eraseModeBtn.addEventListener("click", () => { if (maskEditor) maskEditor.mode = "erase"; });
    clearBtn.addEventListener("click", () => clearMaskCanvas());
    cancelBtn.addEventListener("click", () => cancelMaskEditor());
    doneBtn.addEventListener("click", () => finishMaskEditor());
  }

  // Ruling: chat 3D jobs run the Hunyuan worker (/api/jobs). ComfyUI-only 3D
  // pipelines such as pixel3d-trellis cannot run there, so they stay out of
  // the chat picker; the desktop catalog is unchanged.
  function chatSupports3d(preset) {
    if (!preset) return false;
    if (String(preset.mediaType || "").toLowerCase() !== "model3d") return true;
    if (/hunyuan/i.test(String(preset.id || ""))) return true;
    const workflow = preset.workflow && typeof preset.workflow === "object" ? preset.workflow : null;
    if (!workflow) return true; // worker-driven preset (e.g. hunyuan3d-21)
    return Object.values(workflow).some((node) => node && /hunyuan/i.test(String(node.class_type || "")));
  }

  function bindSettingsToggle() {
    const btn = byId("chatSettingsToggle");
    const panel = byId("chatSettings");
    if (!btn || !panel) return;
    btn.addEventListener("click", () => {
      const open = panel.hidden;
      panel.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
    });
  }

  // Low-VRAM mode switch (off by default; user-pickable at runtime).
  // Reflects the server flag, posts changes, and reverts the checkbox with a
  // notice when the server refuses (busy) or the request fails.
  function bindLowVramToggle() {
    const box = byId("chatLowVram");
    if (!box) return;
    requestJson("/api/comfy/mode").then(
      (data) => { try { box.checked = !!(data && data.lowVram); } catch (_) { /* noop */ } },
      () => {},
    );
    if (typeof box.addEventListener !== "function") return;
    box.addEventListener("change", () => {
      const want = !!box.checked;
      requestJson("/api/comfy/mode", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lowVram: want }),
      }).then(
        (data) => {
          try { box.checked = !!(data && data.lowVram); } catch (_) { /* noop */ }
          showNotice("สลับโหมดประหยัดแรมแล้ว (มีผลตอน ComfyUI สตาร์ทใหม่)");
        },
        (error) => {
          try { box.checked = !want; } catch (_) { /* noop */ }
          showNotice("เปลี่ยนโหมดไม่สำเร็จ: " + errorText(error));
        },
      );
    });
  }

  function refreshModelStrength() {
    const picker = byId("chatModelPicker");
    const presetId = picker ? String(picker.value || "") : "";
    const cfgEl = byId("chatCfg");
    if (cfgEl && isQwenEdit(presetId)) {
      cfgEl.value = "1";
    }
    const el = byId("chatModelStrength");
    if (el) {
      const contextApi = root && root.ChatContext;
      el.textContent = contextApi && typeof contextApi.presetStrength === "function"
        ? String(contextApi.presetStrength(presetId) || "")
        : "";
    }
    refreshStepsControl();   // steps visibility + reset-to-default per preset
    syncModelPickerUI();
  }

  // ---- Custom screenshot-style model dropdown panel ----
  // Native <select id="chatModelPicker"> stays in the DOM as the state holder;
  // every read/change path keeps working. The custom panel is purely visual.

  function currentPickerId() {
    const picker = byId("chatModelPicker");
    return picker ? String(picker.value || "") : "";
  }

  function presetStrengthText(presetId) {
    const contextApi = root && root.ChatContext;
    return contextApi && typeof contextApi.presetStrength === "function"
      ? String(contextApi.presetStrength(presetId) || "")
      : "";
  }

  function readRecentModels() {
    try {
      if (typeof localStorage === "undefined") return [];
      const raw = localStorage.getItem(RECENT_MODELS_KEY);
      const list = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(list)) return [];
      const seen = new Set();
      const out = [];
      for (const id of list) {
        if (typeof id !== "string" || !id || !selectablePresetById.has(id)) continue; // present in catalog
        if (seen.has(id)) continue; // dedupe
        seen.add(id);
        out.push(id);
        if (out.length >= RECENT_MODELS_MAX) break; // max 5
      }
      return out;
    } catch (_) { return []; }
  }

  function writeRecentModels(list) {
    try {
      if (typeof localStorage === "undefined") return;
      localStorage.setItem(RECENT_MODELS_KEY, JSON.stringify(list.slice(0, RECENT_MODELS_MAX)));
    } catch (_) { /* storage disabled */ }
  }

  // Smart-picker default: smallest `vramGB` among downloaded presets that
  // are not known-too-big (`fitsNow !== false`; null = unknown, fail open).
  // Returns the preset id, or null when nothing qualifies — callers then keep
  // the legacy behavior (browser default / first usable) untouched.
  function smallestFittingDownloaded(groups) {
    let best = null;
    for (const group of groups || []) {
      for (const preset of (group && group.presets) || []) {
        if (!preset || preset.downloaded !== true) continue;
        if (preset.fitsNow === false) continue;
        const cost = Number(preset.vramGB);
        if (!Number.isFinite(cost)) continue;
        if (!best || cost < best.cost) best = { id: String(preset.id), cost };
      }
    }
    return best ? best.id : null;
  }

  // Single place recents are recorded: selection changes through the native change path.
  function recordRecentSelection(presetId) {
    const id = String(presetId || "");
    if (!id || !selectablePresetById.has(id)) return;
    const recents = readRecentModels().filter((existing) => existing !== id); // dedupe
    recents.unshift(id);
    writeRecentModels(recents);
  }

  // ---- Favorite models per profile -------------------------------------------
  // localStorage["figurineFavoriteModelsByProfile"]: JSON object mapping
  // normalized profile name -> preset ids (most-recently-favorited first,
  // deduped). Mirrors the active-session map helpers: null-prototype map,
  // corrupt/non-object JSON treated as {}, all access best-effort.
  function readFavoriteModelsMap() {
    const empty = () => Object.create(null);
    try {
      if (typeof localStorage === "undefined") return empty();
      const raw = localStorage.getItem(FAVORITE_MODELS_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty();
      const map = empty();
      for (const key of Object.keys(parsed)) {
        const value = parsed[key];
        if (!Array.isArray(value)) continue;
        const seen = new Set();
        const ids = [];
        for (const item of value) {
          const id = String(item || "");
          if (!id || seen.has(id)) continue;
          seen.add(id);
          ids.push(id);
        }
        map[key] = ids;
      }
      return map;
    } catch (_) { return empty(); }
  }

  function readFavoriteModels(profile) {
    const list = readFavoriteModelsMap()[normalizeProfile(profile)];
    return Array.isArray(list) ? list.slice() : [];
  }

  function writeFavoriteModels(profile, list) {
    try {
      if (typeof localStorage === "undefined") return;
      const map = readFavoriteModelsMap();
      const seen = new Set();
      const ids = [];
      for (const item of list || []) {
        const id = String(item || "");
        if (!id || seen.has(id)) continue;
        seen.add(id);
        ids.push(id);
      }
      map[normalizeProfile(profile)] = ids;
      localStorage.setItem(FAVORITE_MODELS_KEY, JSON.stringify(map));
    } catch (_) { /* storage disabled */ }
  }

  // ---- Face-preservation mark (per profile) ---------------------------------
  // localStorage["figurineFaceFavoritesByProfile"]: JSON object mapping
  // normalized profile name -> array of preset ids (deduped). SEPARATE from
  // normal favorites (figurineFavoriteModelsByProfile); independent toggle;
  // a model can be starred AND face-marked. Same try/catch both ways,
  // null-prototype map, normalizeProfile keys, string-only filtering.
  function readFaceFavoritesMap() {
    const empty = () => Object.create(null);
    try {
      if (typeof localStorage === "undefined") return empty();
      const raw = localStorage.getItem(FACE_FAVORITES_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty();
      const map = empty();
      for (const key of Object.keys(parsed)) {
        const value = parsed[key];
        if (!Array.isArray(value)) continue;
        const seen = new Set();
        const ids = [];
        for (const item of value) {
          const id = String(item || "");
          if (!id || seen.has(id)) continue;
          seen.add(id); ids.push(id);
        }
        map[key] = ids;
      }
      return map;
    } catch (_) { return empty(); }
  }

  function readFaceFavorites(profile) {
    const list = readFaceFavoritesMap()[normalizeProfile(profile)];
    return Array.isArray(list) ? list.slice() : [];
  }

  function writeFaceFavorites(profile, list) {
    try {
      if (typeof localStorage === "undefined") return;
      const map = readFaceFavoritesMap();
      const seen = new Set();
      const ids = [];
      for (const item of list || []) {
        const id = String(item || "");
        if (!id || seen.has(id)) continue;
        seen.add(id); ids.push(id);
      }
      map[normalizeProfile(profile)] = ids;
      localStorage.setItem(FACE_FAVORITES_KEY, JSON.stringify(map));
    } catch (_) { /* storage disabled */ }
  }

  // Face icon applies only to image-edit models: category edit-images + mediaType
  // image. 3D presets also carry category edit-images in this catalog but are
  // excluded; mirrors chat-context groupPresets Image Edit grouping rule.
  function isFaceEligible(preset) {
    return !!preset && preset.category === "edit-images" &&
      String(preset.mediaType || "").toLowerCase() === "image";
  }

  function toggleFaceFavoriteModel(presetId) {
    const id = String(presetId || "");
    if (!id) return;
    const marks = readFaceFavorites(profileName);
    const at = marks.indexOf(id);
    if (at >= 0) marks.splice(at, 1);
    else marks.push(id);   // append; independent of favorites ordering
    writeFaceFavorites(profileName, marks);
    renderModelList(currentPickerId());   // re-render; selection + panel open untouched
  }

  // Toggle one preset in the CURRENT profile's favorites, then rebuild the
  // panel list (star states + Favorites section) without touching selection
  // or panel open state.
  function toggleFavoriteModel(presetId) {
    const id = String(presetId || "");
    if (!id) return;
    const favorites = readFavoriteModels(profileName);
    const at = favorites.indexOf(id);
    if (at >= 0) favorites.splice(at, 1);
    else favorites.unshift(id); // most-recently-favorited first
    writeFavoriteModels(profileName, favorites);
    renderModelList(currentPickerId());
  }

  function nodeContains(rootNode, node) {
    if (!rootNode || !node) return false;
    if (typeof rootNode.contains === "function") {
      try { return rootNode.contains(node); } catch (_) { /* fall through */ }
    }
    let cur = node;
    while (cur) { if (cur === rootNode) return true; cur = cur.parentElement; }
    return false;
  }

  function modelPickerWrap() {
    const button = byId("chatModelButton");
    if (button && button.parentElement) return button.parentElement;
    const panel = byId("chatModelPanel");
    if (panel && panel.parentElement) return panel.parentElement;
    const picker = byId("chatModelPicker");
    if (picker && picker.parentElement) return picker.parentElement;
    return null;
  }

  function isModelPanelOpen() {
    const panel = byId("chatModelPanel");
    return !!panel && panel.hidden === false;
  }

  function findSelectablePreset(presetId) {
    return selectablePresetById.get(String(presetId || "")) || null;
  }

  function clearActiveModelItem() {
    for (const item of modelPickerItems) item.el.classList.remove("isActive");
    activeModelIndex = -1;
  }

  function visibleModelItems() {
    return modelPickerItems.filter((item) => !item.el.hidden);
  }

  function setActiveModelIndex(index) {
    const visible = visibleModelItems();
    for (const item of modelPickerItems) item.el.classList.remove("isActive");
    if (!visible.length) { activeModelIndex = -1; return; }
    const clamped = Math.max(0, Math.min(index, visible.length - 1)); // clamp, no wrap-around
    activeModelIndex = clamped;
    const target = visible[clamped];
    if (target) {
      target.el.classList.add("isActive");
      if (typeof target.el.scrollIntoView === "function") {
        try { target.el.scrollIntoView({ block: "nearest" }); } catch (_) { /* noop */ }
      }
    }
  }

  function presetBaseDisplayName(preset) {
    if (!preset) return "";
    const override = PRESET_DISPLAY_OVERRIDES[String(preset.id || "")];
    if (override) return override;
    return String(preset.name || preset.id || "").trim();
  }

  // Real model display name for a preset: curated override when the catalog
  // name is a generic alias, else preset.name verbatim. When the resolved
  // base name occurs more than once among the listed presets, append
  // " (<preset-id>)" to disambiguate (all occurrences).
  function presetDisplayName(preset, allPresets) {
    if (!preset) return "";
    const base = presetBaseDisplayName(preset);
    const list = Array.isArray(allPresets) && allPresets.length ? allPresets : listedPresets;
    if (base && list && list.length > 1) {
      let count = 0;
      for (const other of list) {
        if (other && presetBaseDisplayName(other) === base) count++;
      }
      if (count > 1) return base + " (" + String(preset.id || "") + ")";
    }
    return base;
  }

  function displayNameForPresetId(presetId) {
    const id = String(presetId || "");
    if (!id) return "";
    const preset = presetsById.get(id) || selectablePresetById.get(id) || null;
    if (!preset) return "";
    const list = listedPresets.length ? listedPresets : Array.from(presetsById.values());
    return presetDisplayName(preset, list);
  }

  // Model label for an assistant bubble: resolve by the message's presetId
  // (falling back to its source user message's presetId for live bubbles
  // that carry no presetId) through the same display-name resolver as the
  // dropdown. Falls back to the stored modelName snapshot when the preset
  // is absent/unknown or presets are not loaded yet (restore() re-renders
  // after presets load, so labels resolve then). Display-only: stored
  // records are never rewritten for this.
  function bubbleModelDisplayName(msg) {
    if (!msg) return "";
    let presetId = typeof msg.presetId === "string" && msg.presetId.trim() ? msg.presetId.trim() : "";
    if (!presetId && msg.sourceMessageId) {
      const origin = messages.find((item) => item && item.id === msg.sourceMessageId);
      if (origin && typeof origin.presetId === "string" && origin.presetId.trim()) {
        presetId = origin.presetId.trim();
      }
    }
    if (presetId) {
      const resolved = displayNameForPresetId(presetId);
      if (resolved) return resolved;
    }
    return typeof msg.modelName === "string" ? msg.modelName.trim() : "";
  }

  function appendModelItem(sectionEl, section, preset, selectedId) {
    if (!doc) return;
    const id = String(preset.id || "");
    const name = preset.name || id;
    const displayName = presetDisplayName(preset, listedPresets) || name;
    const strength = presetStrengthText(id);
    const item = doc.createElement("button");
    item.type = "button";
    item.className = "chatModelItem";
    item.setAttribute("type", "button");
    item.setAttribute("role", "option");
    item.setAttribute("data-preset-id", id);
    const selected = id === selectedId;
    item.setAttribute("aria-selected", selected ? "true" : "false");
    if (selected) item.classList.add("isSelected");

    const check = doc.createElement("span");
    check.className = "chatModelCheck";
    check.setAttribute("aria-hidden", "true");
    check.textContent = selected ? "✓" : ""; // checkmark only when selected
    item.appendChild(check);

    const nameEl = doc.createElement("span");
    nameEl.className = "chatModelName";
    nameEl.textContent = displayName; // Thai-safe: textContent, never HTML parsing
    item.appendChild(nameEl);

    const strengthEl = doc.createElement("span");
    strengthEl.className = "chatModelStrengthTag";
    strengthEl.textContent = strength; // muted standout strength; may be empty
    item.appendChild(strengthEl);

    // Downloaded-models icon: only when the catalog payload says this
    // preset's files are already downloaded (older payloads without the
    // field render nothing). Same render path serves Recent + groups.
    if (preset.downloaded === true) {
      const dlTag = doc.createElement("span");
      dlTag.className = "chatModelDlTag";
      dlTag.textContent = "⬇ โหลดแล้ว"; // Thai-safe: textContent, never HTML
      item.appendChild(dlTag);
    }

    const contextApi = root && root.ChatContext;
    const isRealistic = contextApi && typeof contextApi.isRealisticModel === "function"
      ? contextApi.isRealisticModel(id) : false;
    if (isRealistic) {
      item.classList.add("isRealistic");
      const realTag = doc.createElement("span");
      realTag.className = "chatModelRealTag";
      realTag.textContent = "สมจริง";
      item.appendChild(realTag);
    }

    // Favorite star (per-profile): toggles without selecting the model or
    // closing the panel. Rendered on the name line at the right (CSS order
    // 3, after the tags); filled star when favorited for the current profile.
    const favorited = currentFavoriteIds.has(id);
    const star = doc.createElement("button");
    star.type = "button";
    star.className = "chatModelStar" + (favorited ? " isFavorite" : "");
    star.setAttribute("aria-pressed", favorited ? "true" : "false");
    star.setAttribute("aria-label", "เพิ่มในรายการโปรด");
    star.textContent = favorited ? "★" : "☆"; // Thai-safe: textContent
    star.addEventListener("click", (event) => {
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      if (event && typeof event.stopPropagation === "function") event.stopPropagation();
      toggleFavoriteModel(id);
    });
    item.appendChild(star);

    // Face-preservation mark (per profile): icon toggles whether this edit
    // model does not change the face from the original. Only image-edit models.
    // Click does NOT select the model or close the panel (same contract as star).
    if (isFaceEligible(preset)) {
      const marked = currentFaceFavoriteIds.has(id);
      const faceBtn = doc.createElement("button");
      faceBtn.type = "button";
      faceBtn.className = "chatModelFace" + (marked ? " isFaceMarked" : "");
      faceBtn.setAttribute("aria-pressed", marked ? "true" : "false");
      const faceLabel = marked ? "นำออกจากรายการรักษาหน้า" : "ทำเครื่องหมายว่ารักษาหน้าเดิม";
      faceBtn.setAttribute("aria-label", faceLabel);
      if (typeof faceBtn.setAttribute === "function") faceBtn.setAttribute("title", faceLabel);
      faceBtn.textContent = marked ? "☻" : "☺"; // renderable face glyph; state also via class + aria-pressed
      faceBtn.addEventListener("click", (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
        toggleFaceFavoriteModel(id);
      });
      item.appendChild(faceBtn);
    }

    item.addEventListener("click", (event) => {
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      selectModel(id);
    });

    sectionEl.appendChild(item);
    // Search haystack covers display name + original catalog name + preset
    // id + strength, so the old alias and the real name both find the item.
    const record = {
      el: item, section, id, name: displayName, strength,
      searchText: (displayName + " " + name + " " + id + " " + strength).toLowerCase(),
    };
    section.items.push(record);
    modelPickerItems.push(record);
  }

  function appendModelSection(listEl, title, presets, selectedId, isRecent, isFavorites) {
    if (!doc || !presets.length) return; // hide sections with no visible items
    const group = doc.createElement("div");
    group.className = "chatModelGroup";
    const header = doc.createElement("div");
    header.className = "chatModelSection" + (isFavorites ? " chatModelFavoritesSection" : "");
    header.textContent = title; // Thai-safe
    const section = { header, group, items: [], isRecent: !!isRecent, isFavorites: !!isFavorites };
    group.appendChild(header);
    listEl.appendChild(group);
    for (const preset of presets) appendModelItem(group, section, preset, selectedId);
    modelPickerSections.push(section);
  }

  // Rebuild the panel list (Recent + grouped sections), then apply current search.
  function renderModelList(selectedId) {
    const list = byId("chatModelList");
    if (!list || !doc) return;
    while (list.firstChild) list.removeChild(list.firstChild);
    list.textContent = "";
    modelPickerSections = [];
    modelPickerItems = [];

    const query = modelSearchValue();
    // Favorites snapshot for this render (current profile, read at render
    // time so profile switches are reflected on the next rebuild).
    currentFavoriteIds = new Set(readFavoriteModels(profileName));
    currentFaceFavoriteIds = new Set(readFaceFavorites(profileName));   // per-profile face marks; rebuilt on render/profile switch
    // Favorites section first (above Recent), then Recent; both only when
    // they have items, and hidden entirely while searching.
    if (!query) {
      const favorites = Array.from(currentFavoriteIds)
        .map((id) => findSelectablePreset(id))
        .filter(Boolean);
      if (favorites.length) appendModelSection(list, FAVORITES_SECTION_LABEL, favorites, selectedId, false, true);
      const recents = readRecentModels()
        .map((id) => findSelectablePreset(id))
        .filter(Boolean);
      appendModelSection(list, RECENT_SECTION_LABEL, recents, selectedId, true);
    }
    for (const group of modelPickerGroups) {
      appendModelSection(list, group.name, group.presets, selectedId, false);
    }
    // Assistant entry: "แชท" group (after Favorites/Recent, before model
    // groups) linking to the separate assistant tab. Navigation row, not a
    // model — clicking leaves this page. Searchable by label keywords.
    if (doc && typeof doc.createElement === "function") {
      const navLabel = "ผู้ช่วย — คุย/อธิบายภาพ";
      const navHay = (navLabel + " assistant ผู้ช่วย คุย อธิบายภาพ สร้าง prompt จากภาพ").toLowerCase();
      if (!query || navHay.includes(query)) {
        const navGroup = doc.createElement("div");
        navGroup.className = "chatModelGroup";
        const navHeader = doc.createElement("div");
        navHeader.className = "chatModelSection";
        navHeader.textContent = "แชท";
        navGroup.appendChild(navHeader);
        list.appendChild(navGroup);
        const navSection = { header: navHeader, group: navGroup, items: [], isNav: true };
        const navItem = doc.createElement("button");
        navItem.type = "button";
        navItem.className = "chatModelItem";
        navItem.setAttribute("role", "option");
        navItem.setAttribute("data-nav", "assistant");
        const navIcon = doc.createElement("span");
        navIcon.className = "chatModelCheck";
        navIcon.setAttribute("aria-hidden", "true");
        navIcon.textContent = "💬";
        navItem.appendChild(navIcon);
        const navName = doc.createElement("span");
        navName.className = "chatModelName";
        navName.textContent = navLabel;
        navItem.appendChild(navName);
        navItem.addEventListener("click", (event) => {
          if (event && typeof event.preventDefault === "function") event.preventDefault();
          closeModelPanel();
          if (root && root.location) root.location.href = "/assistant";
          else if (typeof window !== "undefined" && window.location) window.location.href = "/assistant";
        });
        navGroup.appendChild(navItem);
        const navRecord = { el: navItem, section: navSection, id: "__assistant__", name: navLabel, strength: "", searchText: navHay };
        navSection.items.push(navRecord);
        modelPickerItems.push(navRecord);
        modelPickerSections.push(navSection);
      }
    }
    applyModelFilter(query);
  }

  function modelSearchValue() {
    const search = byId("chatModelSearch");
    return search ? String(search.value || "").trim().toLowerCase() : "";
  }

  // Filter items by lowercased name+strength; hide empty sections; hide the
  // pinned Favorites/Recent sections while searching.
  function applyModelFilter(query) {
    const q = String(query || "").trim().toLowerCase();
    for (const item of modelPickerItems) {
      const haystack = item.searchText || (item.name + " " + item.strength).toLowerCase();
      const visible = !q || haystack.includes(q);
      item.el.hidden = !visible;
      if (!visible) item.el.classList.remove("isActive");
    }
    for (const section of modelPickerSections) {
      const anyVisible = section.items.some((item) => !item.el.hidden);
      const pinnedSuppressed = (section.isRecent || section.isFavorites) && !!q;
      const visible = anyVisible && !pinnedSuppressed;
      section.header.hidden = !visible;
      if (pinnedSuppressed) for (const item of section.items) item.el.hidden = true;
    }
    clearActiveModelItem();
  }

  // Sync trigger label + selection state + rebuild panel. Called on every selection change.
  function syncModelPickerUI() {
    const button = byId("chatModelButton");
    const id = currentPickerId();
    if (button) {
      const preset = id ? (selectablePresetById.get(id) || presetsById.get(id)) : null;
      const name = preset ? (presetDisplayName(preset, listedPresets) || preset.name || preset.id) : "";
      button.textContent = name || DEFAULT_MODEL_LABEL;
    }
    renderModelList(id);
  }

  // Review fix: clamp panel horizontally within the viewport. Positioned `left`
  // is relative to the positioned `.chatModelPickerWrap`. Feature-detected +
  // zero-rect safe so VM fake-DOM (no getBoundingClientRect) falls back to CSS.
  function positionModelPanel() {
    const panel = byId("chatModelPanel");
    if (!panel || !panel.style) return;
    // Clear prior inline values so repeated open/close + rotation recompute cleanly.
    panel.style.left = "";
    panel.style.width = "";
    const wrap = modelPickerWrap();
    let innerWidth = 0;
    if (root && typeof root.innerWidth === "number") innerWidth = root.innerWidth;
    else if (doc && doc.documentElement && typeof doc.documentElement.clientWidth === "number") innerWidth = doc.documentElement.clientWidth;
    if (!innerWidth) return; // cannot measure viewport -> CSS fallback
    if (!wrap || typeof wrap.getBoundingClientRect !== "function") return; // cannot measure wrap -> CSS fallback
    let wrapRect = null;
    try { wrapRect = wrap.getBoundingClientRect(); } catch (_) { wrapRect = null; }
    if (!wrapRect || typeof wrapRect.left !== "number") return; // CSS fallback
    const width = Math.min(420, Math.max(0, innerWidth - 16)); // panel width
    panel.style.width = width + "px";
    const wrapLeft = Number(wrapRect.left) || 0;
    // viewport-left clamped within [8, innerWidth - 8 - width]; convert back relative to wrap.
    let viewportLeft = Math.max(8, Math.min(wrapLeft, innerWidth - 8 - width));
    const left = viewportLeft - wrapLeft;
    panel.style.left = left + "px";
  }

  function onModelPanelResize() {
    if (isModelPanelOpen()) positionModelPanel();
  }

  function openModelPanel() {
    const panel = byId("chatModelPanel");
    const button = byId("chatModelButton");
    const search = byId("chatModelSearch");
    if (!panel) return;
    if (search) search.value = ""; // clear search; show all
    syncModelPickerUI();
    if (search) { search.value = ""; applyModelFilter(""); }
    panel.hidden = false;
    if (button) button.setAttribute("aria-expanded", "true");
    clearActiveModelItem();
    positionModelPanel(); // horizontal fit relative to wrap; VM-safe
    if (search && typeof search.focus === "function") search.focus();
  }

  function closeModelPanel() {
    const panel = byId("chatModelPanel");
    const button = byId("chatModelButton");
    if (panel) {
      panel.hidden = true;
      if (panel.style) { panel.style.left = ""; panel.style.width = ""; } // reset inline for clean reopen
    }
    if (button) button.setAttribute("aria-expanded", "false");
    clearActiveModelItem();
  }

  function focusModelTrigger() {
    const button = byId("chatModelButton");
    if (button && typeof button.focus === "function") button.focus();
  }

  function toggleModelPanel() {
    if (isModelPanelOpen()) closeModelPanel();
    else openModelPanel();
  }

  // Select a model: set native value + dispatch bubbling change so all existing handlers run.
  function selectModel(presetId) {
    const picker = byId("chatModelPicker");
    const id = String(presetId || "");
    if (!picker || !id) return;
    picker.value = id;
    dispatchPickerChange(picker);
    closeModelPanel();
    focusModelTrigger();
  }

  function dispatchPickerChange(picker) {
    if (!picker) return;
    const ev = makeChangeEvent(picker);
    if (typeof picker.dispatchEvent === "function") {
      picker.dispatchEvent(ev);
    } else if (picker.listeners && typeof picker.listeners.change === "function") {
      // minimal fake-DOM fallback used by tests
      picker.listeners.change(ev);
    }
  }

  function makeChangeEvent(target) {
    const EventCtor = (root && root.Event) || (typeof Event !== "undefined" ? Event : null);
    if (EventCtor) {
      try { return new EventCtor("change", { bubbles: true }); } catch (_) { /* fall through */ }
    }
    return { type: "change", bubbles: true, target };
  }

  // The existing native change path; recents + panel sync live here (single place).
  function onModelPickerChange() {
    recordRecentSelection(currentPickerId()); // before render so panel sees updated recents
    refreshModelStrength();
    // Changing model away from a mask preset clears any painted mask; it is
    // simply not sent. Clearing is irreversible — switching back to a mask
    // preset does NOT restore it; retention holds only across mask→mask
    // switches (a still-set pendingMask stays while the preset consumes a mask).
    if (pendingMask && !workflowConsumesMask(selectedPreset())) clearPendingMask();
    else refreshMaskUI();
  }

  function onModelSearchInput() {
    applyModelFilter(modelSearchValue());
  }

  function onModelSearchKeydown(event) {
    if (!event) return;
    const key = event.key;
    if (key === "Escape") {
      if (typeof event.preventDefault === "function") event.preventDefault();
      closeModelPanel();
      focusModelTrigger();
      return;
    }
    if (!isModelPanelOpen()) return;
    const visible = visibleModelItems();
    if (key === "ArrowDown") {
      if (typeof event.preventDefault === "function") event.preventDefault();
      setActiveModelIndex(activeModelIndex + 1);
    } else if (key === "ArrowUp") {
      if (typeof event.preventDefault === "function") event.preventDefault();
      setActiveModelIndex(activeModelIndex - 1);
    } else if (key === "Enter") {
      if (typeof event.preventDefault === "function") event.preventDefault();
      const target = activeModelIndex >= 0 ? visible[activeModelIndex] : visible[0]; // none active -> first visible
      if (target) selectModel(target.id);
    }
  }

  function onModelPickerDocClick(event) {
    if (!isModelPanelOpen()) return;
    const target = event && event.target;
    const wrap = modelPickerWrap();
    if (wrap && nodeContains(wrap, target)) return;
    closeModelPanel();
  }

  function onModelPickerDocKeydown(event) {
    if (!event || event.key !== "Escape") return;
    if (!isModelPanelOpen()) return;
    if (typeof event.preventDefault === "function") event.preventDefault();
    closeModelPanel();
    focusModelTrigger();
  }

  function bindModelPicker() {
    const button = byId("chatModelButton");
    const panel = byId("chatModelPanel");
    const search = byId("chatModelSearch");
    if (panel) panel.hidden = true; // starts hidden
    if (button) {
      button.setAttribute("aria-expanded", "false");
      button.addEventListener("click", (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        toggleModelPanel();
      });
    }
    if (search) {
      search.addEventListener("input", onModelSearchInput);
      search.addEventListener("keydown", onModelSearchKeydown);
    }
    if (doc && typeof doc.addEventListener === "function") {
      doc.addEventListener("click", onModelPickerDocClick);
      doc.addEventListener("keydown", onModelPickerDocKeydown);
    }
    // Recompute horizontal fit on viewport/orientation change while open.
    if (root && typeof root.addEventListener === "function") {
      root.addEventListener("resize", onModelPanelResize);
    }
  }

  function assistantFor(message, presetId) {
    let assistant = messages.find((item) => item && item.sourceMessageId === message.id);
    if (assistant) return assistant;
    const preset = presetsById.get(String(presetId || ""));
    assistant = {
      id: message.assistantId || newId(),   // multi-image batch passes per-unit id
      role: "assistant",
      type: presetId ? outputType(presetId) : "image",
      status: "checking",
      sourceMessageId: message.id,
      modelName: (preset && preset.name) ? preset.name : String(presetId || ""),
      createdAt: Date.now(),
    };
    append(assistant);
    return assistant;
  }

  function applyJob(messageId, job) {
    const message = getMessage(messageId);
    if (!message || !job) return;
    const status = String(job.status || "");
    const changes = { status };
    if (status === "done") {
      changes.imageUrl = message.type === "model3d"
        ? "/api/jobs/" + encodeURIComponent(message.jobId) + "/model"
        : "/api/jobs/" + encodeURIComponent(message.jobId) + "/image";
      changes.error = "";
      activeJobs.delete(message.jobId);
    } else if (status === "failed") {
      const logs = Array.isArray(job.log) ? job.log : [];
      changes.error = String(job.error || logs[logs.length - 1] || job.hint || "งานไม่สำเร็จ");
      activeJobs.delete(message.jobId);
    } else {
      changes.error = "";
    }
    updateMessage(messageId, changes);
  }

  function elapsedText(message) {
    // startedAt/createdAt may be epoch numbers (local) or ISO strings (server).
    const raw = (message && (message.startedAt || message.createdAt)) || Date.now();
    const parsed = typeof raw === "number" ? raw : Date.parse(raw);
    const start = Number.isFinite(parsed) ? parsed : Date.now();
    return Math.max(0, Math.floor((Date.now() - start) / 1000));
  }

  async function refreshJobProgress(messageId, job) {
    // Capture the owning session; a switch mid-flight must discard this update.
    const sessionId = activeSessionId;
    const message = getMessage(messageId);
    if (!message || !job) return;
    // Step progress belongs to the RUNNING prompt only. Queued bubbles keep
    // their queue label: stamping the shared /api/comfy/progress onto them
    // makes users watch another job's steps (20/25) "restart" at 1/25 when
    // their own prompt finally starts.
    if (job.status !== "running") return;
    let detail = `รอมาแล้ว ${elapsedText(message)} วิ`;
    // 3D workers expose no step counter; elapsed time is the honest progress.
    if (message.type === "model3d") {
      if (activeSessionId !== sessionId) return;
      updateMessage(messageId, {
        progressPct: null,
        progressText: `กำลังสร้างโมเดล... ${detail}`,
      });
      return;
    }
    let pct = null;
    try {
      const progress = await requestJson("/api/comfy/progress");
      if (activeSessionId !== sessionId) return;
      if (progress && Number(progress.max) > 0 && progress.pct != null) {
        pct = Math.max(0, Math.min(100, Number(progress.pct) || 0));
        detail = `ขั้นที่ ${Math.round(Number(progress.value))}/${progress.max} (${pct}%) · ${detail}`;
      }
    } catch (_) { /* keep the elapsed-time display */ }
    // Re-check after the await; never patch a bubble in another session.
    if (activeSessionId !== sessionId) return;
    // No step progress yet (queue + ComfyUI boot + model load into XPU):
    // after 10s say we're loading the model; bar stays indeterminate.
    if (pct == null && elapsedText(message) >= 10) {
      updateMessage(messageId, {
        progressPct: null,
        progressText: `กำลังโหลดโมเดล... รอมาแล้ว ${elapsedText(message)} วิ`,
      });
      return;
    }
    updateMessage(messageId, {
      progressPct: pct,
      progressText: `กำลัง gen รูปภาพ... ${detail}`,
    });
  }

  function scheduleJobPoll(messageId, jobId) {
    if (!jobId || activeJobs.has(jobId)) return;
    // Capture the owning session: a switch must discard this poll entirely.
    const sessionId = activeSessionId;
    const timer = setTimeout(async () => {
      activeJobs.delete(jobId);
      if (activeSessionId !== sessionId) return;
      const message = getMessage(messageId);
      if (!message || message.jobId !== jobId) return;
      try {
        const job = await requestJson("/api/jobs/" + encodeURIComponent(jobId));
        if (activeSessionId !== sessionId) return;
        if (root && root.ChatContext && typeof root.ChatContext.reconcileJobs === "function") {
          messages = root.ChatContext.reconcileJobs(messages, { [jobId]: job });
          persist(messages);
        }
        applyJob(messageId, job);
        if (job.status === "running" || job.status === "queued") {
          await refreshJobProgress(messageId, job);
          if (activeSessionId !== sessionId) return;
          scheduleJobPoll(messageId, jobId);
        }
      } catch (error) {
        if (activeSessionId !== sessionId) return;
        const transient = error.status !== 404;
        const failures = transient ? (pollFailures.get(jobId) || 0) + 1 : 999;
        if (transient) pollFailures.set(jobId, failures);
        if (error.status === 404 || failures >= 2) {
          pollFailures.delete(jobId);
          updateMessage(messageId, {
            status: "failed",
            error: error.status === 404 ? "ไม่พบงานนี้บนเซิร์ฟเวอร์ สามารถลองสร้างใหม่ได้" : errorText(error),
          });
          activeJobs.delete(jobId);
        } else {
          updateMessage(messageId, {
            error: "เชื่อมต่อใหม่ (" + failures + "/2): " + errorText(error),
          });
          const retry = setTimeout(() => {
            if (activeSessionId === sessionId) scheduleJobPoll(messageId, jobId);
          }, 5000);
          activeJobs.set(jobId, retry);
        }
      }
    }, 3000);
    activeJobs.set(jobId, timer);
  }

  async function sourceBlob(file, context) {
    if (file) return file;
    if (!context.inputImage) throw new Error("โมเดลนี้ต้องใช้ภาพ กรุณาแนบภาพก่อนส่ง");
    const response = await fetch(safeUrl(context.inputImage) || context.inputImage);
    if (!response || !response.ok) throw new Error("ไม่สามารถเปิดภาพต้นทางได้ กรุณาแนบภาพอีกครั้ง");
    return response.blob();
  }

  function isHeic(file) {
    const name = String((file && file.name) || "").toLowerCase();
    const type = String((file && file.type) || "").toLowerCase();
    return /\.(heic|heif)$/.test(name) || /heic|heif/.test(type);
  }

  // Shared attach validation (single + dual-reference second slot): "type"
  // for non-images, "size" for > MAX_UPLOAD_BYTES, null when acceptable.
  function attachRejectReason(file) {
    if (!/^image\//i.test(String((file && file.type) || "")) && !isHeic(file)) return "type";
    if (Number(file && file.size) > MAX_UPLOAD_BYTES) return "size";
    return null;
  }

  async function createThumbnail(file) {
    if (!file || !doc || typeof doc.createElement !== "function") return null;
    // Most desktop browsers cannot decode HEIC; the server converts it to PNG.
    if (isHeic(file)) return null;
    let image = null;
    let objectUrl = null;
    try {
      if (typeof createImageBitmap === "function") {
        image = await createImageBitmap(file);
      } else if (typeof Image === "function" && typeof URL !== "undefined" &&
                 typeof URL.createObjectURL === "function") {
        objectUrl = URL.createObjectURL(file);
        image = await new Promise((resolve, reject) => {
          const element = new Image();
          element.onload = () => resolve(element);
          element.onerror = reject;
          element.src = objectUrl;
        });
      }
      if (!image) return null;
      const width = Number(image.width || image.naturalWidth);
      const height = Number(image.height || image.naturalHeight);
      if (!width || !height) return null;
      const scale = Math.min(1, 800 / Math.max(width, height));
      const canvas = doc.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext("2d");
      if (!context) return null;
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/jpeg", 0.7);
    } catch (_) {
      return null;
    } finally {
      if (image && typeof image.close === "function") image.close();
      if (objectUrl && typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        URL.revokeObjectURL(objectUrl);
      }
    }
  }

  function addUpload(form, blob, name, field) {
    const filename = blob && blob.name ? blob.name : name;
    form.append(field || "fullBody", blob, filename || "chat-image.png");
  }

  // The generation POST returned a jobId, but the user switched away from the
  // origin session while it was in flight. Merge the jobId into the origin
  // session's persisted bubble (GET -> patch the one assistant -> re-GET ->
  // PUT messages only, no title) so the bubble can poll/complete on reopen
  // instead of staying "running" with no jobId forever. Detached and silent:
  // failures never throw into the now-active session's flow, and the
  // restore-time orphan healing is the backstop if this repair loses a race.
  async function repairOriginJobId(originSessionId, assistant, jobId, result) {
    try {
      if (!originSessionId || !jobId || !assistant) return;
      const patchMessages = (list) => {
        if (!Array.isArray(list)) return null;
        let index = list.findIndex((m) => m && m.id === assistant.id);
        if (index < 0 && assistant.sourceMessageId) {
          index = list.findIndex((m) => m && m.sourceMessageId === assistant.sourceMessageId &&
            String(m.role || "").toLowerCase() === "assistant");
        }
        if (index < 0) return null;
        if (list[index].jobId) return null; // already linked to a job — skip
        const changes = { jobId, status: (result && result.status) || "running" };
        if (result && result.queue !== undefined) changes.queue = result.queue;
        const next = list.slice();
        next[index] = Object.assign({}, next[index], changes);
        return next;
      };
      const first = await requestJson("/api/chats/" + encodeURIComponent(originSessionId));
      if (!patchMessages(first && first.messages)) return;
      // Re-GET immediately before the PUT to narrow races; if the fetched
      // assistant already carries a jobId by now, patchMessages returns null
      // and we skip the write entirely.
      const again = await requestJson("/api/chats/" + encodeURIComponent(originSessionId));
      const merged = patchMessages(again && again.messages);
      if (!merged) return;
      await requestJson("/api/chats/" + encodeURIComponent(originSessionId),
        jsonOptions("PUT", { messages: merged }));
    } catch (_) { /* best effort — silent */ }
  }

  // Would this preset consume an attached image? Edit/3D always; create
  // presets only with a LoadImage in the workflow; unknown workflows
  // (stub/legacy payloads) count as yes so a refresh-loss never silently
  // drops bytes the user can see named on the bubble.
  function presetWouldUseImage(presetId) {
    if (outputType(String(presetId || "")) === "model3d") return true;
    const p = localPreset(String(presetId || ""));
    if (p && p.category === "edit-images") return true;
    const wf = p && p.workflow;
    if (!wf || typeof wf !== "object" || !Object.keys(wf).length) return true;
    return workflowHasLoadImage(p);
  }

  // Attached image + preset that cannot consume images: switch the message
  // to the most overlapping runnable edit preset (same files = same look,
  // no new downloads) with a Thai notice — never silently drop the file.
  // Faceswap-style create presets (LoadImage) and 3D keep their own paths.
  function pickEditFallbackPreset(current) {
    const want = new Set((((current && current.requiredModels) || []).map((r) => r && r.model)).filter(Boolean));
    let best = null;
    let bestScore = -1;
    for (const p of presetsById.values()) {
      if (!p || p.unsupported || !p.workflow || p.category !== "edit-images") continue;
      if (p.downloaded === false) continue;
      const names = ((p && p.requiredModels) || []).map((r) => r && r.model).filter(Boolean);
      const score = names.filter((n) => want.has(n)).length;
      if (score > bestScore) { best = p; bestScore = score; }
    }
    return best;
  }

  function ensureImagePreset(message, file) {
    if (!message || !file) return;
    const current = localPreset(String(message.presetId || ""));
    if (outputType(String(message.presetId || "")) === "model3d") return;
    if (current && current.category === "edit-images") return;
    // Unknown workflow (stub/legacy payloads): the server owns the real
    // workflow and refuses there — never guess from here.
    const wf = current && current.workflow;
    if (!wf || typeof wf !== "object" || !Object.keys(wf).length) return;
    if (workflowHasLoadImage(current)) return;
    const fallback = pickEditFallbackPreset(current);
    if (!fallback) throw new Error("โมเดลที่เลือกใช้รูปแนบไม่ได้ และตอนนี้ไม่มีโมเดลแก้ภาพที่พร้อมใช้เลย");
    if (fallback.id !== message.presetId) {
      const fromName = (current && (current.name || current.id)) || "ที่เลือก";
      showNotice(`โมเดล ${fromName} รับรูปแนบไม่ได้ สลับเป็น ${fallback.name || fallback.id} ให้แล้ว`);
      message.presetId = fallback.id;
    }
  }

  async function postGeneration(message, assistant, file, context, maskBlob) {
    // Capture the owning session; a switch mid-flight must discard this send.
    // User-adjustable inference steps: `message.steps`, captured at submit time,
    // sent ONLY when set; otherwise omitted so workflow/template default applies.
    const msgSteps = Number(message.steps);
    const stepsFields = (Number.isFinite(msgSteps) && msgSteps > 0) ? { steps: msgSteps } : {};
    const sessionId = activeSessionId;
    // Never create a server job persisted to no session (null === null must
    // not slip through the stale checks below).
    if (sessionId === null || sessionId === undefined || sessionId === "") return;
    // An attached image with an imageless preset switches first (Thai notice
    // inside; throws when no edit preset is runnable) — never silently drop.
    ensureImagePreset(message, file);
    const preset = localPreset(message.presetId);
    const type = outputType(message.presetId);
    const edit = !!(preset && preset.category === "edit-images");
    // Ruling: a create-images preset whose workflow consumes a source image
    // (LoadImage, e.g. faceswaphd) must upload the attachment through
    // /api/generate-edit — the JSON path would silently drop the file.
    const uploadGen = !!file && type !== "model3d" && !edit && workflowHasLoadImage(preset);
    let endpoint;
    let options;

    if (type === "model3d" || edit || uploadGen) {
      const blob = await sourceBlob(file, context);
      // Re-check after the await; never act for a session we left.
      if (activeSessionId !== sessionId) return;
      const form = new FormData();
      addUpload(form, blob, file && file.name ? file.name : "chat-image.png");
      // Dual-reference outfit edit: the second attached image rides as
      // `refImage` (same helper, different field), only on presets whose
      // catalog entry carries `consumesTwoImages: true`. Single-image sends
      // never set sourceRefFiles, so that path is unchanged.
      const refFile = sourceRefFiles.get(message.id) || null;
      if (refFile && preset && preset.consumesTwoImages === true) {
        const refBlob = await sourceBlob(refFile, context);
        // Re-check after the await; never act for a session we left.
        if (activeSessionId !== sessionId) return;
        addUpload(form, refBlob, refFile && refFile.name ? refFile.name : "chat-ref-image.png", "refImage");
      }
      // Third slot (scene) for 3-image presets; same in-memory rule.
      const sceneFile = sourceSceneFiles.get(message.id) || null;
      if (sceneFile && preset && preset.consumesTwoImages === true && Number(preset.maxImages) >= 3) {
        const sceneBlob = await sourceBlob(sceneFile, context);
        if (activeSessionId !== sessionId) return;
        addUpload(form, sceneBlob, sceneFile && sceneFile.name ? sceneFile.name : "chat-scene-image.png", "sceneImage");
      }
      if (type === "model3d") {
        endpoint = "/api/jobs";
        form.append("preset", message.presetId);
        form.append("engine", message.presetId === "hunyuan3d-21" ? "hunyuan21-xpu" : "hunyuan-xpu");
      } else {
        endpoint = "/api/generate-edit";
        form.append("presetId", message.presetId);
        // Painted inpaint mask (PNG Blob, field `mask`, filename mask.png).
        // Only for the /api/generate-edit branch; 3D never carries a mask.
        // The server falls back to its own safe no-mask default otherwise.
        if (maskBlob && workflowConsumesMask(preset)) {
          form.append("mask", maskBlob, "mask.png");
        }
      }
      form.append("params", JSON.stringify({
        prompt: context.prompt,
        resolution: context.resolution,
        sessionId,
        ...(message.presetId === "qwen-image-21-edit" ? { vividness: vividnessValue() } : {}),
        ...(isQwenEdit(message.presetId) ? { cfg: cfgValue() } : {}),
        ...stepsFields,
      }));
      options = { method: "POST", body: form };
    } else {
      endpoint = "/api/generate-image";
      options = {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          presetId: message.presetId,
          prompt: context.prompt,
          inputImage: context.inputImage,
          resolution: context.resolution,
          safetyCheck: 0,
          engine: "xpu",
          sessionId,
          ...(message.presetId === "sdxl" ? { steps: 20 } : {}),
          ...(message.presetId === "qwen-image-21-edit" ? { vividness: vividnessValue() } : {}),
          ...stepsFields,
        }),
      };
    }

    // Re-check before touching state or creating a server job.
    if (activeSessionId !== sessionId) return;
    updateMessage(assistant.id, { status: "running", error: "" });
    const result = await requestJson(endpoint, options);
    const jobId = String(result && (result.id || result.jobId) || "");
    // Re-check after the await; a switch must not update/persist/schedule
    // the now-active session. But the job WAS created server-side: never
    // throw its jobId away. Repair the origin session's bubble in the
    // background (detached, silent) so it does not stay "running" forever.
    if (activeSessionId !== sessionId) {
      if (jobId) void repairOriginJobId(sessionId, assistant, jobId, result);
      return;
    }
    if (!jobId) throw new Error("เซิร์ฟเวอร์ไม่ส่งรหัสงานกลับมา");
    updateMessage(assistant.id, { jobId, status: result.status || "running", queue: result.queue });
    if (activeSessionId !== sessionId) return;
    // Shrink refresh-loss window: persist the jobId immediately instead of
    // relying on the 400ms debounce (restore-time reattach is backstop).
    await flushSave();   // session already verified bound; jobId assigned
    if (activeSessionId !== sessionId) return;
    if (result.status === "done" || result.status === "failed") {
      applyJob(assistant.id, result);
    } else {
      scheduleJobPoll(assistant.id, jobId);
    }
  }

  async function send(message, file, sessionId, maskBlob) {
    if (!message || typeof message !== "object") return;
    // The owning session was captured at submit time; bound ALL work to it.
    // A queued send must never adopt whichever session is active when it runs,
    // and must never run with no owning session at all.
    if (sessionId === null || sessionId === undefined || sessionId === "") return;
    // Keep working with the active messages array only while it still belongs
    // to the captured session, and require the user message to still be a
    // member of that session's messages.
    const stillBound = () =>
      activeSessionId === sessionId && messages.some((m) => m && m.id === message.id);
    // Require a bound session before creating any assistant bubble.
    if (!stillBound()) return;
    const presetId = String(message.presetId || "").trim();
    const assistant = assistantFor(message, presetId);
    if (!presetId) {
      if (!stillBound()) return;
      updateMessage(assistant.id, {
        status: "failed",
        error: "กำลังโหลดรายชื่อโมเดลหรือยังไม่ได้เลือกโมเดล กรุณาเลือกโมเดลก่อนส่ง",
      });
      return;
    }
    if (file) sourceFiles.set(message.id, file);
    // Painted inpaint mask snapshot captured at submit time; kept for retry.
    const mask = maskBlob !== undefined ? maskBlob : (maskBlobs.get(message.id) || null);
    if (mask) maskBlobs.set(message.id, mask);
    try {
      if (file) {
        const thumbnail = await createThumbnail(file);
        // Re-check after the await; never persist/patch another session.
        if (!stillBound()) return;
        if (thumbnail) {
          message.imageUrl = thumbnail;
          updateMessage(message.id, { imageUrl: thumbnail });
        }
      }
      const requirements = await requestJson("/api/presets/" + encodeURIComponent(presetId) + "/requirements");
      // Re-check after the await; a switch must stop job creation entirely.
      if (!stillBound()) return;
      const missing = Array.isArray(requirements.missing) ? requirements.missing : [];
      if (missing.length) {
        updateMessage(assistant.id, {
          status: "checking",
          modelRequirements: missing.map((model) => Object.assign({}, model, {
            percent: 0,
            status: "waiting",
          })),
          downloading: false,
        });
        return;
      }
      // Re-check before calling postGeneration.
      if (!stillBound()) return;
      await postGeneration(message, assistant, file, contextFor(message), mask);
      // Re-check after the await; nothing may act for a session we left.
      if (!stillBound()) return;
    } catch (error) {
      // A failure in a session we already left must not touch this one.
      if (!stillBound()) return;
      updateMessage(assistant.id, { status: "failed", error: errorText(error), modelRequirements: null });
    }
  }

  const batchContinuing = new Set();   // batch group keys with an active download continuation

  // Single-submit multi-image batch: one POST to /api/generate-batch for all
  // units (batchTotal > 1, non-3D). Mirrors send()'s bound-session checks,
  // per-file thumbnail capture, and requirements gate; assigns one jobId +
  // unitIndex per assistant bubble and polls the single job for all units.
  async function sendBatch(msgs, files, sessionId) {
    if (!Array.isArray(msgs) || !msgs.length) return;
    if (sessionId === null || sessionId === undefined || sessionId === "") return;
    const stillBound = () =>
      activeSessionId === sessionId && msgs.every((m) => messages.some((x) => x && x.id === m.id));
    if (!stillBound()) return;
    const first = msgs[0];
    // Attached images + imageless preset: switch every unit to a runnable
    // edit preset first (Thai notice inside; throws when none is runnable).
    try {
      ensureImagePreset(first, files[0] || null);
    } catch (error) {
      if (!stillBound()) return;
      const earlyAssistants = msgs.map((m) => assistantFor(m, String(first.presetId || "").trim()));
      for (const assistant of earlyAssistants) {
        updateMessage(assistant.id, { status: "failed", error: errorText(error), modelRequirements: null });
      }
      return;
    }
    const switchedId = String(first.presetId || "").trim();
    for (const m of msgs) m.presetId = switchedId;
    const presetId = switchedId;
    const assistants = msgs.map((m) => assistantFor(m, presetId));
    if (!presetId) {
      if (!stillBound()) return;
      for (const assistant of assistants) {
        updateMessage(assistant.id, {
          status: "failed",
          error: "กำลังโหลดรายชื่อโมเดลหรือยังไม่ได้เลือกโมเดล กรุณาเลือกโมเดลก่อนส่ง",
        });
      }
      return;
    }
    try {
      for (let i = 0; i < msgs.length; i++) {
        const file = files[i] || null;
        if (file) {
          sourceFiles.set(msgs[i].id, file);
          const thumbnail = await createThumbnail(file);
          if (!stillBound()) return;
          if (thumbnail) {
            msgs[i].imageUrl = thumbnail;
            updateMessage(msgs[i].id, { imageUrl: thumbnail });
          }
        }
      }
      const requirements = await requestJson("/api/presets/" + encodeURIComponent(presetId) + "/requirements");
      if (!stillBound()) return;
      const missing = Array.isArray(requirements.missing) ? requirements.missing : [];
      if (missing.length) {
        for (const assistant of assistants) {
          updateMessage(assistant.id, {
            status: "checking",
            modelRequirements: missing.map((model) => Object.assign({}, model, {
              percent: 0,
              status: "waiting",
            })),
            downloading: false,
          });
        }
        return;
      }
      if (!stillBound()) return;
      await postBatch(msgs, assistants, files, sessionId);
      if (!stillBound()) return;
    } catch (error) {
      if (!stillBound()) return;
      for (const assistant of assistants) {
        updateMessage(assistant.id, { status: "failed", error: errorText(error), modelRequirements: null });
      }
    }
  }

  async function postBatch(msgs, assistants, files, sessionId) {
    const first = msgs[0];
    const presetId = String(first.presetId || "");
    // User-adjustable inference steps: same snapshot rule as postGeneration.
    const msgSteps = Number(first.steps);
    const stepsFields = (Number.isFinite(msgSteps) && msgSteps > 0) ? { steps: msgSteps } : {};
    if (activeSessionId !== sessionId) return;
    const form = new FormData();
    for (let i = 0; i < msgs.length; i++) {
      const file = files[i] || null;
      if (!file) throw new Error("ไม่พบภาพต้นฉบับของชุดนี้ กรุณาแนบภาพใหม่");
      form.append("images[]", file, (file && file.name) || ("batch-" + i + ".png"));
    }
    form.append("params", JSON.stringify({
      presetId,
      prompt: String(first.text || ""),
      resolution: first.resolution,
      sessionId,
      batchTotal: msgs.length,
      ...(presetId === "qwen-image-21-edit" ? { vividness: vividnessValue() } : {}),
      ...(isQwenEdit(presetId) ? { cfg: cfgValue() } : {}),
      ...stepsFields,
    }));
    for (const assistant of assistants) {
      if (activeSessionId !== sessionId) return;
      updateMessage(assistant.id, { status: "running", error: "" });
    }
    const result = await requestJson("/api/generate-batch", { method: "POST", body: form });
    const jobId = String(result && (result.id || result.jobId) || "");
    // A switch must not update the now-active session, but the job WAS created
    // server-side: repair every origin bubble (same pattern as postGeneration's
    // single repairOriginJobId, one bubble at a time).
    if (activeSessionId !== sessionId) {
      if (jobId) {
        for (const assistant of assistants) {
          void repairOriginJobId(sessionId, assistant, jobId, result);
        }
      }
      return;
    }
    if (!jobId) throw new Error("เซิร์ฟเวอร์ไม่ส่งรหัสงานกลับมา");
    for (let i = 0; i < assistants.length; i++) {
      updateMessage(assistants[i].id, {
        jobId, unitIndex: i, batchJob: true,
        status: (result && result.status) || "running",
        queue: result.queue,
      });
    }
    if (activeSessionId !== sessionId) return;
    // Shrink refresh-loss window: persist the jobIds immediately (same as postGeneration).
    await flushSave();
    if (activeSessionId !== sessionId) return;
    scheduleBatchPoll(jobId, assistants.map((a) => a.id));
  }

  // Maps one batch unit record onto its assistant bubble. A unit still queued
  // after the job settled (an earlier sibling failed and aborted the loop) is
  // resumable: the bubble shows failed with a Thai resume hint, so the
  // existing per-unit retry button routes to the retry endpoint.
  function applyBatchUnit(assistantId, job, index) {
    const message = getMessage(assistantId);
    if (!message || !job) return;
    const units = Array.isArray(job.units) ? job.units : [];
    const unit = units[index] || null;
    if (!unit) {
      applyJob(assistantId, job);
      return;
    }
    const jobDone = String(job.status || "") === "done" || String(job.status || "") === "failed";
    const status = String(unit.status || "");
    if (status === "done") {
      updateMessage(assistantId, {
        status: "done",
        imageUrl: "/api/jobs/" + encodeURIComponent(job.id) + "/image?index=" + index,
        error: "",
      });
    } else if (status === "failed") {
      updateMessage(assistantId, {
        status: "failed",
        error: String(unit.error || job.error || "งานไม่สำเร็จ"),
        modelRequirements: null,
      });
    } else if (status === "running") {
      updateMessage(assistantId, { status: "running", queue: job.queue, error: "" });
    } else if (jobDone) {
      updateMessage(assistantId, {
        status: "failed",
        error: "หยุดรอ — รูปนี้ยังไม่ได้สร้าง กดลองอีกครั้งเพื่อสร้างต่อ",
        modelRequirements: null,
      });
    } else {
      updateMessage(assistantId, { status: "queued", queue: job.queue, error: "" });
    }
  }

  // All assistant bubbles sharing one batch job (bubble order).
  function batchSiblingIds(assistant) {
    return messages
      .filter((m) => m && m.role === "assistant" && String(m.jobId || "") === String(assistant.jobId || "") && m.batchJob)
      .map((m) => m.id);
  }

  // Single poll loop for one batch job; maps units[] onto every unit bubble.
  // Keyed by jobId in activeJobs (same guard as scheduleJobPoll), so N units
  // never fan out into N loops — also on restore.
  function scheduleBatchPoll(jobId, assistantIds) {
    if (!jobId || activeJobs.has(jobId)) return;
    const sessionId = activeSessionId;
    const timer = setTimeout(async () => {
      activeJobs.delete(jobId);
      if (activeSessionId !== sessionId) return;
      const live = (assistantIds || []).map((id) => getMessage(id))
        .filter((m) => m && String(m.jobId || "") === String(jobId));
      if (!live.length) return;
      try {
        const job = await requestJson("/api/jobs/" + encodeURIComponent(jobId));
        if (activeSessionId !== sessionId) return;
        if (root && root.ChatContext && typeof root.ChatContext.reconcileJobs === "function") {
          messages = root.ChatContext.reconcileJobs(messages, { [jobId]: job });
          persist(messages);
        }
        for (const m of live) applyBatchUnit(m.id, job, Number(m.unitIndex) || 0);
        const terminal = String(job.status || "") === "done" || String(job.status || "") === "failed";
        if (terminal) {
          activeJobs.delete(jobId);
          return;
        }
        const units = Array.isArray(job.units) ? job.units : [];
        const runningUnit = live.find((m) => {
          const u = units[Number(m.unitIndex) || 0];
          return u && u.status === "running";
        });
        if (runningUnit) {
          await refreshJobProgress(runningUnit.id, job);
          if (activeSessionId !== sessionId) return;
        }
        scheduleBatchPoll(jobId, assistantIds);
      } catch (error) {
        if (activeSessionId !== sessionId) return;
        const transient = error.status !== 404;
        const failures = transient ? (pollFailures.get(jobId) || 0) + 1 : 999;
        if (transient) pollFailures.set(jobId, failures);
        if (error.status === 404 || failures >= 2) {
          pollFailures.delete(jobId);
          for (const m of live) {
            updateMessage(m.id, {
              status: "failed",
              error: error.status === 404 ? "ไม่พบงานนี้บนเซิร์ฟเวอร์ สามารถลองสร้างใหม่ได้" : errorText(error),
            });
          }
          activeJobs.delete(jobId);
        } else {
          for (const m of live) {
            updateMessage(m.id, { error: "เชื่อมต่อใหม่ (" + failures + "/2): " + errorText(error) });
          }
          const retry = setTimeout(() => {
            if (activeSessionId === sessionId) scheduleBatchPoll(jobId, assistantIds);
          }, 5000);
          activeJobs.set(jobId, retry);
        }
      }
    }, 3000);
    activeJobs.set(jobId, timer);
  }

  // Per-unit retry for batch bubbles: re-runs exactly one unit server-side
  // and patches that bubble only; the shared batch poll resumes while any
  // sibling unit is still unsettled.
  async function retryBatchUnit(assistant, sessionId) {
    updateMessage(assistant.id, { status: "checking", error: "" });
    // A failed job can leave a stuck prompt holding XPU memory, but a global
    // interrupt would also kill another job that is still running: ask the
    // global queue first like retryMessage does, and when something else runs,
    // say so and skip the clear instead of murdering it.
    let globalRunning = 0;
    try {
      const stats = await requestJson("/api/jobs/queue");
      globalRunning = Number(stats && stats.running) || 0;
    } catch (_) { globalRunning = 0; }
    if (!globalRunning) {
      try {
        await requestJson("/api/comfy/stop", { method: "POST" });
      } catch (_) { /* stop is best-effort */ }
    } else {
      showNotice("มีงานอื่นกำลังรันอยู่ — ข้ามการเคลียร์แรมแล้วส่งคำขอต่อเลย");
    }
    if (activeSessionId !== sessionId) return;
    let job;
    try {
      job = await requestJson("/api/jobs/" + encodeURIComponent(assistant.jobId) + "/retry",
        jsonOptions("POST", { index: Number(assistant.unitIndex) || 0 }));
    } catch (error) {
      if (activeSessionId !== sessionId) return;
      updateMessage(assistant.id, { status: "failed", error: errorText(error) });
      return;
    }
    if (activeSessionId !== sessionId) return;
    if (root && root.ChatContext && typeof root.ChatContext.reconcileJobs === "function") {
      messages = root.ChatContext.reconcileJobs(messages, { [assistant.jobId]: job });
      persist(messages);
    }
    applyBatchUnit(assistant.id, job, Number(assistant.unitIndex) || 0);
    if (activeSessionId !== sessionId) return;
    const terminal = String(job.status || "") === "done" || String(job.status || "") === "failed";
    const siblings = batchSiblingIds(assistant);
    if (terminal) {
      // The job settled: re-map every sibling so resumable-queued units show
      // their retry hint instead of stale queue text.
      for (const id of siblings) {
        const m = getMessage(id);
        if (m) applyBatchUnit(id, job, Number(m.unitIndex) || 0);
      }
    } else {
      // Non-terminal (a busy retry just re-queued): keep polling so the
      // queued unit resumes on screen without another tap.
      scheduleBatchPoll(assistant.jobId, siblings);
    }
  }

  async function pollModel(messageId, modelId) {
    // Capture the owning session; a switch mid-flight must stop polling.
    const sessionId = activeSessionId;
    while (true) {
      const response = await requestJson("/api/models/" + encodeURIComponent(modelId) + "/status");
      // Re-check after the await; never persist into another session.
      if (activeSessionId !== sessionId) return;
      const current = getMessage(messageId);
      if (!current) return;
      const rows = (current.modelRequirements || []).map((model) => model.id === modelId
        ? Object.assign({}, model, {
          percent: Number(response.percent) || 0,
          speed: response.speed || "",
          status: response.status || "running",
        }) : model);
      updateMessage(messageId, { modelRequirements: rows });
      if (response.status === "done") return;
      if (response.status === "failed") throw new Error("ดาวน์โหลด " + (response.name || modelId) + " ไม่สำเร็จ");
      // Tracked timer: stopActivePolls() clears it and wakes us to re-check.
      await pollSleep(1500);
      if (activeSessionId !== sessionId) return;
    }
  }

  async function continueAfterDownload(messageId, resumeOnly) {
    // Capture the owning session; a switch mid-flight must discard this flow.
    const sessionId = activeSessionId;
    if (activeDownloads.has(messageId)) return;
    const assistant = getMessage(messageId);
    if (!assistant || !Array.isArray(assistant.modelRequirements)) return;
    activeDownloads.set(messageId, true);
    updateMessage(messageId, {
      downloading: true,
      status: "downloading",
      canResume: !!resumeOnly,
    });
    try {
      const models = assistant.modelRequirements;
      await Promise.all(models.map(async (model) => {
        if (model.status !== "done") {
          if (!resumeOnly) {
            const result = await requestJson("/api/models/download", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ id: model.id }),
            });
            // Re-check after the await; never persist into another session.
            if (activeSessionId !== sessionId) return;
            if (result.status === "done") {
              const current = getMessage(messageId);
              if (current) updateMessage(messageId, {
                modelRequirements: current.modelRequirements.map((row) => row.id === model.id
                  ? Object.assign({}, row, { percent: 100, status: "done" }) : row),
              });
              return;
            }
          }
          await pollModel(messageId, model.id);
          // Re-check after polling; a switch must stop this flow.
          if (activeSessionId !== sessionId) return;
        }
        const current = getMessage(messageId);
        if (activeSessionId !== sessionId) return;
        if (current) updateMessage(messageId, {
          modelRequirements: current.modelRequirements.map((row) => row.id === model.id
            ? Object.assign({}, row, { percent: 100, status: "done" }) : row),
        });
      }));
      // Re-check before touching state or calling postGeneration.
      if (activeSessionId !== sessionId) return;
      const sourceMessage = getMessage(assistant.sourceMessageId);
      if (!sourceMessage) throw new Error("ไม่พบข้อความต้นทาง");
      // Batch continuation: one download gate serves the whole group, then the
      // single-submit path sends every unit at once. A second unit's button
      // arriving while the first continues must not send twice (group guard).
      const groupKey = sourceMessage.batch && sourceMessage.batch.group;
      if (groupKey && outputType(sourceMessage.presetId) !== "model3d") {
        if (batchContinuing.has(groupKey)) return;
        batchContinuing.add(groupKey);
        try {
          if (activeSessionId !== sessionId) return;
          const groupMsgs = messages.filter((m) => m && m.role === "user" && m.batch && m.batch.group === groupKey);
          // Drop every unit's requirements card; the batch proceeds as one.
          for (const um of groupMsgs) {
            const ua = messages.find((x) => x && x.role === "assistant" &&
              String(x.sourceMessageId || "") === String(um.id || ""));
            if (ua) updateMessage(ua.id, { modelRequirements: null, downloading: false });
          }
          if (activeSessionId !== sessionId) return;
          await sendBatch(groupMsgs, groupMsgs.map((m) => sourceFiles.get(m.id) || null), sessionId);
        } finally {
          batchContinuing.delete(groupKey);
        }
        if (activeSessionId !== sessionId) return;
        return;
      }
      const refreshedAssistant = getMessage(messageId);
      updateMessage(messageId, { modelRequirements: null, downloading: false });
      if (activeSessionId !== sessionId) return;
      await postGeneration(
        sourceMessage,
        refreshedAssistant,
        sourceFiles.get(sourceMessage.id) || null,
        contextFor(sourceMessage),
        maskBlobs.get(sourceMessage.id) || null
      );
    } catch (error) {
      // A failure in a session we already left must not touch this one.
      if (activeSessionId !== sessionId) return;
      updateMessage(messageId, {
        downloading: false,
        canResume: true,
        status: "failed",
        error: errorText(error),
      });
    } finally {
      activeDownloads.delete(messageId);
    }
  }

  async function resumeModelDownloads(messageId) {
    // Capture the owning session; a switch must discard this resume.
    const sessionId = activeSessionId;
    const message = getMessage(messageId);
    if (!message || !Array.isArray(message.modelRequirements) || !message.modelRequirements.length) return;
    // Render an enabled recovery action before reconnecting; a missing/failed download
    // status will leave it available for the user to start the download again.
    if (activeSessionId !== sessionId) return;
    updateMessage(messageId, { downloading: false, canResume: true });
    // Re-check before continuing; never start a download in another session.
    if (activeSessionId !== sessionId) return;
    await continueAfterDownload(messageId, true);
    // Re-check after the await; the session may have changed mid-flight.
    if (activeSessionId !== sessionId) return;
  }

  async function retryMessage(messageId) {
    // Capture the owning session; a switch must discard this retry.
    const sessionId = activeSessionId;
    const assistant = getMessage(messageId);
    const source = assistant && getMessage(assistant.sourceMessageId);
    if (!source || !assistant || assistant.status !== "failed") return;
    // Batch units retry in place: exactly one unit re-runs server-side and
    // only that bubble is patched (never a full resend).
    const batchIndex = Number(assistant.unitIndex);
    if (assistant.batchJob && assistant.jobId && Number.isInteger(batchIndex) && batchIndex >= 0) {
      await retryBatchUnit(assistant, sessionId);
      return;
    }
    updateMessage(assistant.id, { status: "checking", error: "" });
    // A failed job can leave a stuck prompt holding XPU memory, but a global
    // interrupt would also kill another job that is still running: when
    // something else runs, say so and skip the clear instead of murdering it.
    const hasActive = messages.some((m) => m && m.jobId &&
      (m.status === "running" || m.status === "queued"));
    if (hasActive) {
      showNotice("มีงานอื่นกำลังรันอยู่ — ข้ามการเคลียร์แรมแล้วส่งคำขอต่อเลย");
    } else {
      // Cross-session guard: `messages` covers only the active session, but
      // the queue (and ComfyUI) is shared across sessions. A running job from
      // ANOTHER session must not be killed by this session's retry — ask the
      // global queue first and skip the global stop while anything executes.
      let globalRunning = 0;
      try {
        const stats = await requestJson("/api/jobs/queue");
        globalRunning = Number(stats && stats.running) || 0;
      } catch (_) { globalRunning = 0; }
      if (!globalRunning) {
        try {
          await requestJson("/api/comfy/stop", { method: "POST" });
        } catch (_) { /* stop is best-effort */ }
      } else {
        showNotice("มีงานอื่นกำลังรันอยู่ — ข้ามการเคลียร์แรมแล้วส่งคำขอต่อเลย");
      }
    }
    // Re-check after the await; never retry into a different session.
    if (activeSessionId !== sessionId) return;
    // Post-refresh the in-memory blob can be gone while the bubble still
    // names its file: refetch the server-staged source first, so retry keeps
    // the image. Only when that also fails is the resend refused with a
    // notice (never a silent imageless run); the bubble stays failed.
    let retryFile = sourceFiles.get(source.id) || null;
    if (!retryFile && assistant.jobId && source.fileName) {
      const batchUnit = source.batch || {};
      const unitIndex = Number.isInteger(batchUnit.index) ? batchUnit.index : undefined;
      retryFile = await fetchJobSourceFile(assistant.jobId, source.fileName, unitIndex);
      if (activeSessionId !== sessionId) return;
    }
    // Last resort: the persisted bubble still carries the thumbnail data URL
    // (max 800px JPEG). Reusing it keeps retry alive after a refresh, at the
    // cost of detail — told to the user instead of silently sending nothing.
    if (!retryFile && source.imageUrl && String(source.imageUrl).startsWith("data:")) {
      try {
        const response = await fetch(source.imageUrl);
        if (response && response.ok) {
          const blob = await response.blob();
          const name = source.fileName || "chat-image.png";
          retryFile = typeof File === "function"
            ? new File([blob], name, { type: blob.type || "image/jpeg" })
            : blob;
          if (!retryFile.name) retryFile = Object.assign(blob, { name });
          showNotice("ใช้ภาพตัวอย่างความละเอียดต่ำในการลองใหม่ — แนบรูปใหม่ถ้าต้องการรายละเอียดเต็ม");
        }
      } catch (_) { retryFile = null; }
      if (activeSessionId !== sessionId) return;
    }
    if (source.fileName && !retryFile && presetWouldUseImage(source.presetId)) {
      showNotice("ไม่พบไฟล์รูปต้นฉบับ (หายหลังรีเฟรช) กรุณาแนบรูปใหม่แล้วส่งอีกครั้ง");
      updateMessage(assistant.id, { status: "failed" });
      return;
    }
    // Pass the session captured at retry time; send re-verifies it is still
    // active and that the source message is still a member of it.
    send(source, retryFile, sessionId, maskBlobs.get(source.id) || null);
  }

  async function cancelJob(messageId, jobId) {
    // Capture the owning session; a switch mid-flight discards the response
    // render-wise (same guard pattern as polling/retry).
    const sessionId = activeSessionId;
    const targetJobId = jobId ? String(jobId) : null;
    const message = getMessage(messageId);
    if (!message || !targetJobId || String(message.jobId || "") !== targetJobId) return;
    let job;
    try {
      job = await requestJson("/api/jobs/" + encodeURIComponent(targetJobId) + "/cancel", { method: "POST" });
    } catch (error) {
      if (activeSessionId !== sessionId) return;
      showNotice("ยกเลิกงานไม่สำเร็จ: " + errorText(error));
      return;
    }
    if (activeSessionId !== sessionId) return;
    const current = getMessage(messageId);
    if (!current || String(current.jobId || "") !== targetJobId) return;
    // Stop polling this job: clear the pending timer itself, not just the
    // map entry (a live timer would otherwise fire one more GET).
    const timer = activeJobs.get(targetJobId);
    if (timer !== undefined) {
      try { clearTimeout(timer); } catch (_) { /* best effort */ }
      activeJobs.delete(targetJobId);
    }
    pollFailures.delete(targetJobId);
    if (job && job.status) {
      if (root && root.ChatContext && typeof root.ChatContext.reconcileJobs === "function") {
        messages = root.ChatContext.reconcileJobs(messages, { [targetJobId]: job });
        persist(messages);
      }
      applyJob(messageId, job);
    }
    // A still-running/queued response (interrupt in flight) settles failed
    // server-side; keep polling until that terminal state lands. A settled
    // response needs no further GETs at all.
    if (job && (job.status === "running" || job.status === "queued")) {
      if (activeSessionId === sessionId) scheduleJobPoll(messageId, targetJobId);
    }
  }

  // ---- Restore-time orphan healing ----------------------------------------
  // An assistant bubble persisted as queued/running (or checking with no
  // pending download) but with no jobId can never complete: restore() only
  // polls messages WITH a jobId. This happens when a session switch lands
  // while the generation POST is in flight. Heal by matching the orphan to
  // an unreferenced server job (same preset, created within
  // [assistant.createdAt - 2min, assistant.createdAt + 30min], closest wins,
  // each job used once); when no job matches, fail the bubble honestly
  // instead of leaving it running forever.
  function parseMessageTime(value) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim()) {
      const parsed = Date.parse(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  function isOrphanAssistant(message) {
    if (!message || typeof message !== "object") return false;
    if (String(message.role || "").toLowerCase() !== "assistant") return false;
    const linked = typeof message.jobId === "string" ? message.jobId.trim() : message.jobId;
    if (linked) return false;
    const status = String(message.status || "");
    if (status === "queued" || status === "running") return true;
    if (status === "checking") {
      // "checking" with pending model downloads is the legitimate
      // download-resume flow (handled separately in restore), not an orphan.
      if (message.downloading) return false;
      if (Array.isArray(message.modelRequirements) && message.modelRequirements.length) return false;
      return true;
    }
    return false;
  }

  function orphanPresetId(message) {
    if (message && typeof message.presetId === "string" && message.presetId.trim()) {
      return message.presetId.trim();
    }
    // Assistant bubbles created by assistantFor() carry no presetId; the
    // source user message does.
    const source = message && message.sourceMessageId ? getMessage(message.sourceMessageId) : null;
    return source && typeof source.presetId === "string" ? source.presetId.trim() : "";
  }

  function orphanCreatedAt(message) {
    const own = parseMessageTime(message && message.createdAt);
    if (own !== null) return own;
    const source = message && message.sourceMessageId ? getMessage(message.sourceMessageId) : null;
    return source ? parseMessageTime(source.createdAt) : null;
  }

  function normalizeJobList(data) {
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.jobs)) return data.jobs;
    return [];
  }

  function pickOrphanJob(pool, presetId, orphanTime, usedJobIds) {
    if (!presetId) return null;
    let best = null;
    let bestDiff = null;
    let bestTime = null;
    for (const job of pool || []) {
      if (!job || typeof job !== "object" || !job.id) continue;
      if (usedJobIds.has(String(job.id))) continue;
      if (String(job.preset || "") !== presetId) continue;
      const jobTime = parseMessageTime(job.createdAt);
      if (jobTime === null) continue;
      let diff = 0;
      if (orphanTime !== null) {
        if (jobTime < orphanTime - 2 * 60 * 1000 || jobTime > orphanTime + 30 * 60 * 1000) continue;
        diff = Math.abs(jobTime - orphanTime);
      }
      if (best === null || diff < bestDiff || (diff === bestDiff && jobTime < bestTime)) {
        best = job;
        bestDiff = diff;
        bestTime = jobTime;
      }
    }
    return best;
  }

  // Retry-reattach (restore-time backstop): a failed unit whose retry job was
  // created but whose `jobId` update didn't persist (e.g. refresh inside the
  // save window + failed keepalive) still has its OLD failed `jobId`. Pair it
  // to an unclaimed NEWER job for the same preset created after the referenced
  // job. Runs after `healOrphanAssistants`, before `restore()` collects
  // `withJobs`. 
  async function reattachFailedRetries(sessionId) {
    const failed = messages.filter((m) => m && typeof m === "object" &&
      String(m.role || "").toLowerCase() === "assistant" && m.status === "failed" && m.sourceMessageId &&
      !m.batchJob);   // batch units retry in place via the retry endpoint, never by stealing a job
    if (!failed.length) return;
    let pool = [];
    let poolOk = false;
    try {
      pool = normalizeJobList(await requestJson("/api/jobs?sessionId=" + encodeURIComponent(sessionId)));
      poolOk = true;
    } catch (_) { pool = []; }
    if (!poolOk) return;   // can't confirm — next restore retries
    if (activeSessionId !== sessionId) return;
    // Jobs referenced by ANY message in this session are never stolen;
    // each unclaimed job assigned at most once.
    const usedJobIds = new Set();
    for (const message of messages) { if (message && message.jobId) usedJobIds.add(String(message.jobId)); }
    const findReferencedJob = (assistant) => {
      const id = assistant && assistant.jobId != null ? String(assistant.jobId) : "";
      return id ? (pool.find((j) => j && String(j.id) === id) || null) : null;
    };
    const failedTime = (assistant) => {
      const referenced = findReferencedJob(assistant);
      const referencedTime = referenced ? parseMessageTime(referenced.createdAt) : null;
      return referencedTime != null ? referencedTime : (orphanCreatedAt(assistant) || 0);
    };
    // failed assistants in creation order (referenced job's createdAt, then
    // assistant/source createdAt fallback); unclaimed jobs sorted by createdAt.
    const failedSorted = failed.slice().sort((a, b) => failedTime(a) - failedTime(b));
    const unclaimed = pool.filter((j) => j && typeof j === "object" && j.id && !usedJobIds.has(String(j.id)));
    unclaimed.sort((a, b) => (parseMessageTime(a.createdAt) || 0) - (parseMessageTime(b.createdAt) || 0));
    const taken = new Set();
    const assignments = new Map();
    for (const assistant of failedSorted) {
      const presetId = orphanPresetId(assistant);
      if (!presetId) continue;
      const cutoff = failedTime(assistant);   // referenced old job's createdAt (or assistant/source createdAt)
      let match = null;
      for (const job of unclaimed) {
        if (taken.has(String(job.id))) continue;
        if (String(job.preset || "") !== presetId) continue;
        const jobTime = parseMessageTime(job.createdAt);
        if (jobTime == null) continue;
        if (cutoff && jobTime <= cutoff) continue;   // only unclaimed jobs created AFTER referenced job
        match = job; break;                            // earliest (unclaimed sorted); per-preset + createdAt order
      }
      if (match) { assignments.set(assistant.id, match); taken.add(String(match.id)); }
    }
    for (const assistant of failedSorted) {
      if (activeSessionId !== sessionId) return;
      const job = assignments.get(assistant.id);
      if (!job) continue;
      const current = getMessage(assistant.id);
      if (!current || current.status !== "failed") continue;   // no-op if already re-attached
      const patch = { jobId: String(job.id), error: "" };
      if (job.status === "queued") patch.status = "queued";
      else if (job.status === "running") patch.status = "running";
      else patch.status = "checking";   // done/failed: existing restore reconcile + applyJob render truth
      updateMessage(assistant.id, patch);   // error cleared; new error surfaced from job fetch if it failed
    }
  }

  async function healOrphanAssistants(sessionId) {
    const orphans = messages
      .filter(isOrphanAssistant)
      .slice()
      .sort((a, b) => {
        const ta = orphanCreatedAt(a);
        const tb = orphanCreatedAt(b);
        if (ta === null && tb === null) return 0;
        if (ta === null) return 1;
        if (tb === null) return -1;
        return ta - tb;
      });
    if (!orphans.length) return;
    // Jobs already referenced by any message in this session are never stolen,
    // and each matched job is assigned to exactly one orphan.
    const usedJobIds = new Set();
    for (const message of messages) {
      if (message && message.jobId) usedJobIds.add(String(message.jobId));
    }
    let scoped = [];
    let scopedOk = false;
    try {
      scoped = normalizeJobList(await requestJson("/api/jobs?sessionId=" + encodeURIComponent(sessionId)));
      scopedOk = true;
    } catch (_) { scoped = []; }
    if (activeSessionId !== sessionId) return;
    const assignments = new Map();
    const unmatched = [];
    for (const orphan of orphans) {
      const job = pickOrphanJob(scoped, orphanPresetId(orphan), orphanCreatedAt(orphan), usedJobIds);
      if (job) {
        assignments.set(orphan.id, job);
        usedJobIds.add(String(job.id));
      } else {
        unmatched.push(orphan);
      }
    }
    // Fallback: recent unfiltered jobs (latest ~50) — legacy orphans predate
    // the sessionId job param, so the scoped query above cannot see their job.
    const unmatchedIds = new Set(unmatched.map((orphan) => orphan.id));
    let fallbackOk = false;
    if (unmatched.length) {
      let recent = [];
      try {
        recent = normalizeJobList(await requestJson("/api/jobs")).slice(-50);
        fallbackOk = true;
      } catch (_) { recent = []; }
      if (activeSessionId !== sessionId) return;
      for (const orphan of unmatched) {
        const job = pickOrphanJob(recent, orphanPresetId(orphan), orphanCreatedAt(orphan), usedJobIds);
        if (job) {
          assignments.set(orphan.id, job);
          usedJobIds.add(String(job.id));
          unmatchedIds.delete(orphan.id);
        }
      }
    }
    if (!scopedOk && !fallbackOk) return; // nothing confirmed — retry next restore
    for (const orphan of orphans) {
      if (activeSessionId !== sessionId) return;
      const current = getMessage(orphan.id);
      if (!current || !isOrphanAssistant(current)) continue;
      const job = assignments.get(orphan.id);
      if (job) {
        updateMessage(orphan.id, { jobId: String(job.id) });
      } else if (fallbackOk && unmatchedIds.has(orphan.id)) {
        // Both pools were consulted and nothing matched: fail honestly
        // instead of leaving the bubble running forever.
        updateMessage(orphan.id, {
          status: "failed",
          error: "ไม่พบงานนี้บนเซิร์ฟเวอร์ สามารถลองสร้างใหม่ได้",
        });
      }
    }
  }

  async function restore() {
    await presetsReady;
    const sessionId = activeSessionId;
    if (!sessionId) return messages.slice();
    presetsSettled = true;
    batching = true;
    try {
    if (activeSessionId !== sessionId) return [];
    for (const button of doc.querySelectorAll ? doc.querySelectorAll(".chatRetry") : []) {
      button.disabled = false;
    }
    const picker = byId("chatModelPicker");
    const lastPreset = [...messages].reverse().find((message) =>
      message && message.presetId && picker &&
      [...(picker.options || [])].some((option) => option.value === message.presetId && !option.disabled));
    if (lastPreset && picker) {
      picker.value = lastPreset.presetId;
      refreshModelStrength();
    }
    const resolutionSelect = byId("chatResolution");
    const savedResolution = lastPreset && String(lastPreset.resolution);
    if (resolutionSelect && ["512", "768", "1024", "1536", "1024x1536"].includes(savedResolution)) {
      resolutionSelect.value = savedResolution;
    }
    for (const message of messages) {
      if (activeSessionId !== sessionId) return [];
      if (!message || !message.jobId) continue;
      if (message.status === "done" && !message.imageUrl) {
        updateMessage(message.id, {
          imageUrl: message.batchJob && message.unitIndex !== undefined && message.unitIndex !== null
            ? "/api/jobs/" + encodeURIComponent(message.jobId) + "/image?index=" + (Number(message.unitIndex) || 0)
            : message.type === "model3d"
              ? "/api/jobs/" + encodeURIComponent(message.jobId) + "/model"
              : "/api/jobs/" + encodeURIComponent(message.jobId) + "/image",
        });
      }
    }
    // Heal orphan assistants (running/queued/checking with no jobId) before
    // polling: matched orphans gain a jobId and are picked up by withJobs
    // below; unmatched ones are marked failed instead of stuck running.
    if (activeSessionId !== sessionId) return [];
    await healOrphanAssistants(sessionId);
    if (activeSessionId !== sessionId) return [];
    // Retry-reattach: failed units whose retry job's `jobId` update didn't
    // persist can rejoin an unclaimed newer same-preset job; runs after orphan
    // healing, before batch rebuild + `withJobs`.
    await reattachFailedRetries(sessionId);
    if (activeSessionId !== sessionId) return [];
    // Rebuild batch strip chips from persisted per-unit `msg.batch` markers + healed assistants.
    rebuildBatchStripFromMessages();   // statuses/jobIds healed; sync via applyJob/updateMessage
    if (activeSessionId !== sessionId) return [];
    const withJobs = messages.filter((message) => message && message.jobId &&
      message.status !== "done" && message.status !== "failed");
    // Batch bubbles share one jobId: fetch once per job and map units[] onto
    // every unit bubble (never N single polls, never non-index imageUrls).
    const batchGroups = new Map();
    const singleJobs = [];
    for (const message of withJobs) {
      if (message.batchJob && message.jobId) {
        const key = String(message.jobId);
        if (!batchGroups.has(key)) batchGroups.set(key, []);
        batchGroups.get(key).push(message.id);
      } else {
        singleJobs.push(message);
      }
    }
    if (activeSessionId !== sessionId) return [];
    await Promise.all([...batchGroups].map(async ([jobId, assistantIds]) => {
      try {
        const job = await requestJson("/api/jobs/" + encodeURIComponent(jobId));
        if (activeSessionId !== sessionId) return;
        if (root && root.ChatContext && typeof root.ChatContext.reconcileJobs === "function") {
          const next = root.ChatContext.reconcileJobs(messages, { [jobId]: job });
          if (activeSessionId === sessionId) {
            messages = next;
            persist(messages);
          }
        }
        for (const aid of assistantIds) {
          const current = getMessage(aid);
          if (current) applyBatchUnit(aid, job, Number(current.unitIndex) || 0);
        }
        if (job.status === "running" || job.status === "queued") {
          const units = Array.isArray(job.units) ? job.units : [];
          const runningUnit = assistantIds.map(getMessage).find((m) => {
            const u = m && units[Number(m.unitIndex) || 0];
            return u && u.status === "running";
          });
          if (runningUnit) {
            await refreshJobProgress(runningUnit.id, job);
            if (activeSessionId !== sessionId) return;
          }
          scheduleBatchPoll(jobId, assistantIds);
        }
      } catch (error) {
        if (activeSessionId !== sessionId) return;
        if (error.status === 404) {
          for (const aid of assistantIds) {
            if (getMessage(aid)) {
              updateMessage(aid, {
                status: "failed",
                error: "ไม่พบงานนี้บนเซิร์ฟเวอร์ สามารถลองสร้างใหม่ได้",
              });
            }
          }
        } else {
          for (const aid of assistantIds) {
            if (getMessage(aid)) updateMessage(aid, { error: errorText(error) });
          }
          scheduleBatchPoll(jobId, assistantIds);
        }
      }
    }));
    if (activeSessionId !== sessionId) return [];
    const pendingDownloads = messages.filter((message) => message && message.downloading &&
      Array.isArray(message.modelRequirements) && message.modelRequirements.length);
    if (activeSessionId !== sessionId) return [];
    const resumedDownloads = pendingDownloads.map((message) => resumeModelDownloads(message.id));
    await Promise.all(singleJobs.map(async (message) => {
      try {
        const job = await requestJson("/api/jobs/" + encodeURIComponent(message.jobId));
        if (activeSessionId !== sessionId) return;
        if (root && root.ChatContext && typeof root.ChatContext.reconcileJobs === "function") {
          const next = root.ChatContext.reconcileJobs(messages, { [message.jobId]: job });
          if (activeSessionId === sessionId) {
            messages = next;
            persist(messages);
          }
        }
        applyJob(message.id, job);
        if (job.status === "running" || job.status === "queued") {
          await refreshJobProgress(message.id, job);
          if (activeSessionId !== sessionId) return;
          scheduleJobPoll(message.id, message.jobId);
        }
      } catch (error) {
        if (activeSessionId !== sessionId) return;
        if (error.status === 404) {
          updateMessage(message.id, {
            status: "failed",
            error: "ไม่พบงานนี้บนเซิร์ฟเวอร์ สามารถลองสร้างใหม่ได้",
          });
        } else {
          updateMessage(message.id, { error: errorText(error) });
          scheduleJobPoll(message.id, message.jobId);
        }
      }
    }));
    await Promise.all(resumedDownloads);
    if (activeSessionId !== sessionId) return [];
    return messages.slice();
    } finally {
      batching = false;
      if (activeSessionId === sessionId) render(messages);
    }
  }

  function loadPresets() {
    const picker = byId("chatModelPicker");
    if (!picker || typeof fetch !== "function") return;

    const loading = doc.createElement("option");
    loading.value = "";
    loading.textContent = "กำลังโหลดโมเดล...";
    picker.appendChild(loading);

    presetsReady = fetch("/api/presets")
      .then((res) => {
        if (!res || !res.ok) throw new Error("preset fetch failed");
        return res.json();
      })
      .then((data) => {
        const presets = Array.isArray(data) ? data : (data && Array.isArray(data.presets) ? data.presets : []);
        presetsById.clear();
        for (const preset of presets) {
          if (preset && preset.id) presetsById.set(String(preset.id), preset);
        }
        // Register categories before any buildContext call depends on them.
        if (root.ChatContext && typeof root.ChatContext.setPresets === "function") {
          root.ChatContext.setPresets(presets);
        }
        // Non-Hunyuan 3D pipelines cannot run via the chat job worker.
        const chatPresets = presets.filter(chatSupports3d);
        const groups = root.ChatContext && typeof root.ChatContext.groupPresets === "function"
          ? root.ChatContext.groupPresets(chatPresets) : [];
        // Zero supported groups still needs the unsupported rows and their reasons.
        const previous = picker.value;
        const available = new Set();
        const groupsByName = new Map();
        const order = ["3D", "Image Gen", "Image Edit", "เปลี่ยนชุด"];
        // Custom panel mirrors the same grouped, selectable catalog.
        modelPickerGroups = groups;
        listedPresets = chatPresets; // duplicate display-name scope
        const nextSelectable = new Map();
        for (const group of groups) {
          for (const preset of group.presets) nextSelectable.set(String(preset.id), preset);
        }
        selectablePresetById = nextSelectable;
        while (picker.firstChild) picker.removeChild(picker.firstChild);
        for (const group of groups) {
          const optgroup = doc.createElement("optgroup");
          optgroup.label = group.name;
          groupsByName.set(group.name, optgroup);
          for (const preset of group.presets) {
            const option = doc.createElement("option");
            option.value = preset.id;
            const strength = root.ChatContext && typeof root.ChatContext.presetStrength === "function"
              ? String(root.ChatContext.presetStrength(preset.id) || "") : "";
            option.textContent = (preset.name || preset.id) + (strength ? " — " + strength : "");
            available.add(preset.id);
            optgroup.appendChild(option);
          }
          picker.appendChild(optgroup);
        }

        // Unsupported presets stay visible as non-selectable rows carrying their reason.
        const hiddenMediaTypes = new Set(["video", "audio", "chat"]);
        for (const preset of chatPresets) {
          if (!preset || !preset.unsupported || !preset.unsupportedReason) continue;
          const mediaType = String(preset.mediaType || "").toLowerCase();
          if (hiddenMediaTypes.has(mediaType)) continue;
          let name = null;
          if (mediaType === "model3d") name = "3D";
          else if (preset.consumesTwoImages === true && /outfit/i.test(String(preset.id || ""))) name = "เปลี่ยนชุด";
          else if (preset.category === "edit-images") name = "Image Edit";
          else if (preset.category === "create-images") name = "Image Gen";
          if (!name) continue;

          let optgroup = groupsByName.get(name);
          if (!optgroup) {
            optgroup = doc.createElement("optgroup");
            optgroup.label = name;
            groupsByName.set(name, optgroup);
            const later = order.slice(order.indexOf(name) + 1)
              .map((label) => groupsByName.get(label))
              .find(Boolean);
            if (later && typeof picker.insertBefore === "function") picker.insertBefore(optgroup, later);
            else picker.appendChild(optgroup);
          }

          const option = doc.createElement("option");
          const reason = String(preset.unsupportedReason);
          option.value = preset.id;
          option.textContent = (preset.name || preset.id) + " — " + reason;
          option.disabled = true;
          option.setAttribute("disabled", "");
          option.title = reason;
          option.setAttribute("title", reason);
          optgroup.appendChild(option);
        }
        if (previous && available.has(previous)) picker.value = previous;
        else {
          // Smart-picker default: user's recent pick (previous) already won
          // above; otherwise prefer the smallest fitting downloaded preset.
          // Nothing qualifying keeps the legacy first-usable fallback as-is.
          const auto = smallestFittingDownloaded(groups);
          if (auto && available.has(auto)) picker.value = auto;
        }
        refreshModelStrength();
      })
      .catch(() => {
        // Keep the loading option; an empty preset id is ignored by the composer.
      });
  }

  function refreshAttach(input) {
    void input;
    const button = byId("chatAttachButton");
    if (button && button.classList) {
      if (pendingFiles.length) button.classList.add("hasImage");
      else button.classList.remove("hasImage");
    }
    refreshMaskUI();
  }

  function revokeAttachObjectUrls() {
    if (root && root.URL && typeof root.URL.revokeObjectURL === "function") {
      for (const url of attachObjectUrls) { try { root.URL.revokeObjectURL(url); } catch (_) { /* noop */ } }
    }
    attachObjectUrls = [];
  }

  function renderAttachStrip(list) {
    const wrap = byId("chatAttachPreviewWrap");
    if (!wrap) return;
    const strip = byId("chatAttachStrip");
    revokeAttachObjectUrls();
    const files = Array.isArray(list) ? list : (list ? [list] : []);
    wrap.hidden = files.length === 0;
    // Legacy single preview element: kept in DOM for compatibility; per-file
    // thumbs render into #chatAttachStrip. Hide legacy preview.
    const legacyImg = byId("chatAttachPreview");
    if (legacyImg) { if (typeof legacyImg.removeAttribute === "function") legacyImg.removeAttribute("src"); legacyImg.hidden = true; }
    if (!strip) {
      // Fallback: render legacy single preview for environments without strip.
      if (!files.length || !legacyImg) return;
      legacyImg.hidden = false; wrap.hidden = false;
      const file = files[0];
      if (!isHeic(file)) {
        if (root && root.URL && typeof root.URL.createObjectURL === "function") {
          const url = root.URL.createObjectURL(file); attachObjectUrls.push(url); legacyImg.src = url;
        } else if (typeof FileReader !== "undefined") {
          const reader = new FileReader(); reader.onload = () => { legacyImg.src = String(reader.result || ""); }; reader.readAsDataURL(file);
        }
      }
      return;
    }
    if (typeof strip.replaceChildren === "function") strip.replaceChildren();
    else while (strip.children && strip.children.length) { if (typeof strip.removeChild === "function") strip.removeChild(strip.children[0]); else break; }
    files.forEach((file, index) => {
      if (!doc || typeof doc.createElement !== "function") return;
      const chip = doc.createElement("span");
      chip.className = "chatAttachThumb";
      const img = doc.createElement("img");
      img.className = "chatAttachThumbImg";
      img.alt = String((file && file.name) || "ภาพ");
      if (isHeic(file)) { if (img.classList) img.classList.add("isHeicPlaceholder"); }
      else if (root && root.URL && typeof root.URL.createObjectURL === "function") {
        try { const url = root.URL.createObjectURL(file); attachObjectUrls.push(url); img.src = url; } catch (_) { /* placeholder */ }
      } else if (typeof FileReader !== "undefined") {
        const reader = new FileReader(); reader.onload = () => { img.src = String(reader.result || ""); }; reader.readAsDataURL(file);
      }
      chip.appendChild(img);
      const nameEl = doc.createElement("span");
      nameEl.className = "chatAttachThumbName";
      nameEl.textContent = String((file && file.name) || ("ภาพ " + (index + 1))); // name; no injection
      chip.appendChild(nameEl);
      const rm = doc.createElement("button");
      rm.type = "button";
      rm.className = "chatAttachThumbRemove";
      rm.textContent = "×";
      rm.setAttribute("aria-label", "ลบภาพ");
      if (typeof rm.setAttribute === "function") rm.setAttribute("title", "ลบภาพ");
      rm.addEventListener("click", (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        if (event && typeof event.stopPropagation === "function") event.stopPropagation();
        removePendingFileAt(index);
      });
      chip.appendChild(rm);
      strip.appendChild(chip);
    });
  }

  function showAttachPreview(files) {
    renderAttachStrip(files);
  }

  function removePendingFileAt(index) {
    const i = Number(index);
    if (!Number.isInteger(i) || i < 0 || i >= pendingFiles.length) return;
    pendingFiles.splice(i, 1);
    // removing/replacing any attachment clears painted mask (only exists in exactly-one case)
    clearPendingMask();   // clearPendingMask refreshes UI
    renderAttachStrip(pendingFiles);
    const attach = byId("chatAttach");
    if (attach) { attach.value = ""; }
    refreshAttach(attach);
  }

  async function copyText(value) {
    const text = String(value || "");
    if (!text) return;
    let copied = false;
    try {
      if (root && root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) {
        await root.navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (_) { /* fall through to the legacy path */ }
    if (!copied && doc && typeof doc.execCommand === "function" && doc.body) {
      try {
        const area = doc.createElement("textarea");
        area.value = text;
        area.style.position = "fixed";
        area.style.opacity = "0";
        doc.body.appendChild(area);
        area.select();
        copied = !!doc.execCommand("copy");
        doc.body.removeChild(area);
      } catch (_) { /* keep copied false */ }
    }
    showNotice(copied ? "คัดลอกข้อความแล้ว" : "คัดลอกไม่สำเร็จ");
  }

  function showNotice(text) {
    const note = doc && typeof doc.querySelector === "function" ? doc.querySelector(".chatNote") : null;
    if (!note) return;
    note.textContent = text;
    if (typeof setTimeout === "function") {
      setTimeout(() => { note.textContent = DEFAULT_NOTE; }, 3500);
    }
  }

  function openImageViewer(url, caption) {
    const box = byId("chatLightbox");
    const img = byId("chatLightboxImage");
    const label = byId("chatLightboxCaption");
    if (!box || !img) return;
    const safe = safeImageUrl(url);
    if (!safe) return;
    img.src = safe;
    img.alt = "ภาพเต็มจอ";
    if (label) label.textContent = String(caption || "ภาพในแชท");
    box.hidden = false;
  }

  function closeImageViewer() {
    const box = byId("chatLightbox");
    const img = byId("chatLightboxImage");
    if (box) box.hidden = true;
    if (img) img.removeAttribute("src");
  }

  // Browser-side translation fallback (direct MyMemory from this browser).
  // The server's egress IP can exhaust the MyMemory daily quota and is
  // blocked by Google's anti-bot page, while the viewer's own IP/quota
  // usually still works. Same 450-char chunking + warning rejection as
  // the server route; quota exhaustion surfaces truthfully in Thai.
  const TRANSLATE_DIRECT_MAX = 450;
  function decodeTranslateEntities(value) {
    return String(value || "")
      .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
      .replace(/&quot;/g, '"')
      .replace(/&(?:#39|apos);/g, "'")
      .replace(/&amp;/g, "&");
  }
  function splitTranslateChunks(value, max) {
    const chunks = [];
    let rest = String(value);
    while (rest.length > max) {
      let cut = rest.lastIndexOf("\n", max);
      if (cut <= 0) cut = rest.lastIndexOf(" ", max);
      if (cut <= 0) cut = rest.lastIndexOf(".", max);
      if (cut <= 0) cut = max;
      const code = rest.charCodeAt(cut - 1);
      if (code >= 0xd800 && code <= 0xdbff) cut--;
      chunks.push(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    if (rest) chunks.push(rest);
    return chunks;
  }
  function isTranslateWarning(value) {
    return /MYMEMORY WARNING|YOU USED ALL AVAILABLE|INVALID LANGUAGE PAIR|MAX ALLOWED QUERY|QUERY LENGTH/i
      .test(String(value || ""));
  }
  async function translateDirect(text, from, to) {
    const src = String(text || "").trim();
    if (!src) throw new Error("empty");
    const langpair = String(from || "th") + "|" + String(to || "en");
    const parts = [];
    for (const chunk of splitTranslateChunks(src, TRANSLATE_DIRECT_MAX)) {
      const url = "https://api.mymemory.translated.net/get?q=" + encodeURIComponent(chunk) +
        "&langpair=" + encodeURIComponent(langpair);
      let data = {};
      try { data = await (await fetch(url)).json(); } catch (_) { data = {}; }
      const value = data && data.responseData && data.responseData.translatedText;
      if (!value || isTranslateWarning(value)) {
        if (/YOU USED ALL AVAILABLE/i.test(String(value || ""))) {
          throw new Error("โควต้าแปลหมดวันนี้ ลองใหม่พรุ่งนี้");
        }
        throw new Error("translation unavailable");
      }
      parts.push(decodeTranslateEntities(value).trim());
    }
    const joined = parts.join("").trim();
    if (!joined) throw new Error("translation empty");
    return joined;
  }

  async function translatePrompt(input) {
    const text = String(input && input.value ? input.value : "").trim();
    if (!text) { showNotice("พิมพ์ข้อความก่อนแปล"); return; }
    const button = byId("chatTranslate");
    if (button) button.disabled = true;
    try {
      const result = await requestJson("/api/translate", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, from: "th", to: "en" }),
      });
      const translated = String(result && result.text ? result.text : "").trim();
      if (!translated) throw new Error("translation empty");
      input.value = translated;
      showNotice("แปลเป็นอังกฤษแล้ว");
    } catch (error) {
      // Server providers can both fail (quota/blocked IP); retry directly
      // from this browser before giving up.
      try {
        input.value = await translateDirect(text, "th", "en");
        showNotice("แปลเป็นอังกฤษแล้ว (ผ่านเบราว์เซอร์โดยตรง)");
      } catch (directError) {
        const msg = /โควต้า/.test(String(directError && directError.message))
          ? String(directError.message)
          : errorText(error);
        showNotice("แปลไม่สำเร็จ: " + msg);
      }
    } finally {
      if (button) button.disabled = false;
    }
  }

  // The old single-chat "clear" is now the shared new-session path.
  function newChat() {
    return createSession();
  }

  function submitComposer() {
    const input = byId("chatPrompt");
    if (!input) return;
    const text = String(input.value || "").trim();
    // Snapshot pending images at submit time (like sessionId/file); ordered; cap MAX_ATTACH_FILES.
    const files = pendingFiles.slice(0, MAX_ATTACH_FILES);
    // Snapshot the painted inpaint mask at submit time; only ever set when exactly ONE file pending.
    const mask = files.length === 1 ? pendingMask : null;
    // Prompt-less sends are valid when an image is attached (e.g. the 3D flow).
    if (!text && !files.length) return;

    // Snapshot user-adjustable inference steps at SUBMIT time (a mid-flight
    // model switch must not retarget). Sent ONLY when the selected preset
    // exposes a steps setting; otherwise omitted (workflow default applies).
    let stepsSnapshot = null;
    const pickerForSteps = byId("chatModelPicker");
    const presetIdForSteps = pickerForSteps ? String(pickerForSteps.value || "") : "";
    const presetForSteps = presetIdForSteps ? (selectablePresetById.get(presetIdForSteps) || localPreset(presetIdForSteps)) : null;
    if (presetStepsSetting(presetForSteps)) {
      const stepsEl = byId("chatSteps");
      const n = Number(stepsEl && stepsEl.value !== undefined && stepsEl.value !== "" ? stepsEl.value : NaN);
      if (Number.isFinite(n) && n > 0) stepsSnapshot = n;
      else {
        const d = presetStepsDefault(presetForSteps);
        if (d != null && Number.isFinite(Number(d)) && Number(d) > 0) stepsSnapshot = Number(d);
      }
    }

    const picker = byId("chatModelPicker");
    const resolution = byId("chatResolution");
    const resRaw = resolution ? String(resolution.value || "") : "";
    const requested = /^\d+x\d+$/.test(resRaw) ? resRaw : Number(resRaw || 1024);
    const resolutionValue = typeof requested === "string" ? requested : (Number.isFinite(requested) ? requested : 1024);
    const presetId = picker ? String(picker.value || "") : "";

    // Dual-reference edit: 2+ attached images on a preset whose catalog entry
    // carries `consumesTwoImages: true` go out as ONE user/assistant pair
    // through the single-send path (files[0] + refImage files[1] + optional
    // sceneImage files[2] when the preset allows 3), never the batch fan-out.
    // Extra files beyond the preset's cap use the first N with a Thai notice.
    // One file keeps the legacy path untouched below.
    let dualRefFile = null;
    let dualSceneFile = null;
    let sendFiles = files;
    const dualPreset = presetId ? localPreset(presetId) : null;
    if (dualPreset && dualPreset.consumesTwoImages === true && files.length >= 2) {
      const cap = Math.max(2, Math.min(16, Number(dualPreset.maxImages) || 2));
      if (files.length > cap) showNotice(`แนบได้สูงสุด ${cap} รูปสำหรับโมเดลนี้ ใช้ ${cap} รูปแรก`);
      const picked = files.slice(0, cap);
      const bad = picked.map((f) => attachRejectReason(f)).find(Boolean);
      if (bad) {
        showNotice(bad === "size" ? "ภาพมีขนาดเกิน 15MB" : "แนบได้เฉพาะภาพ");
        return;
      }
      dualRefFile = picked[1] || null;
      dualSceneFile = picked[2] || null;
      sendFiles = [picked[0]];
    }

    // Fan-out: one unit per pending image (in attachment order); zero files =>
    // one text-only unit. Same prompt text on each. N per unit = independent
    // queued generation; submitted through `creationChain` in order; per unit
    // sessionId + file + mask + steps + rest snapshotted at submit per existing
    // rules; `stillBound` checks per unit in `send`. Composer clears after fan-out.
    const unitFiles = sendFiles.length ? sendFiles : [null];
    const batchTotal = unitFiles.length;
    // Single-submit batch: >1 files with an image/edit preset goes out as ONE
    // POST to /api/generate-batch (one server job, per-unit progress).
    // model3d presets keep the exact legacy per-unit fan-out (worker engines).
    const useBatch = batchTotal > 1 && outputType(presetId) !== "model3d";
    const batchGroup = useBatch ? newId() : null;
    const batchSends = [];

    try {
      // Capture the owning session at append time (when the user bubble is
      // appended); a queued send must stay bound to the session the user
      // bubble was appended to, not to whichever session is active when the
      // chain reaches it. No owning session means no send at all (the bubble
      // simply flushes nowhere).
      const sessionId = activeSessionId;
      const handler = typeof api.send === "function" ? api.send : onSend;
      const canSend = typeof handler === "function" && sessionId !== null && sessionId !== undefined && sessionId !== "";

      // Batch status strip state (one chip per unit); synced from updateMessage.
      beginBatchStrip(batchTotal);

      for (let unitIndex = 0; unitIndex < unitFiles.length; unitIndex++) {
        const unitFile = unitFiles[unitIndex] || null;
        const msg = {
          id: newId(),
          role: "user",
          type: unitFile ? "image" : "text",
          text,
          presetId,
          resolution: resolutionValue,
          createdAt: Date.now(),
        };
        if (unitFile) msg.fileName = unitFile.name;
        if (stepsSnapshot !== null) msg.steps = stepsSnapshot;   // per unit; bound to session+send
        if (batchTotal > 1) msg.batch = { index: unitIndex, total: batchTotal };   // multi-image batch unit
        if (batchGroup) msg.batch.group = batchGroup;   // single-submit group key (strip rebuild ignores it)
        const assistantId = newId();
        msg.assistantId = assistantId;   // per-unit; `send`→`assistantFor` uses it; session checks gate append

        append(msg);
        // Register per-unit source file for retry / context per image.
        if (unitFile) sourceFiles.set(msg.id, unitFile);
        // Dual-reference second slot (same in-memory refresh rule as sourceFiles).
        if (dualRefFile && unitIndex === 0) sourceRefFiles.set(msg.id, dualRefFile);
        // Third slot (scene) for presets that allow 3 images.
        if (dualSceneFile && unitIndex === 0) sourceSceneFiles.set(msg.id, dualSceneFile);

        // Batch chip (thumbnail + name + state) linked to THIS unit's assistant bubble.
        trackBatchUnit(msg, { id: assistantId }, unitFile, unitIndex, batchTotal);
        renderBatchStrip();

        if (canSend && !useBatch) {
          // mask only in exactly-one-file case
          const unitMask = files.length === 1 ? mask : null;
          const run = () => handler(msg, unitFile, sessionId, unitMask);
          creationChain = creationChain.then(run, run).catch(() => {});
        }
        if (useBatch) batchSends.push({ msg, unitFile });
      }

      if (canSend && useBatch) {
        const units = batchSends.slice();
        const run = () => sendBatch(units.map((u) => u.msg), units.map((u) => u.unitFile), sessionId);
        creationChain = creationChain.then(run, run).catch(() => {});
      }

      // Composer clears attachments after fan-out.
      input.value = "";
      fitComposerToContent();
      pendingFiles = [];
      pendingMask = null;
      const attach = byId("chatAttach");
      if (attach) { attach.value = ""; }
      showAttachPreview(null);
      if (attach) refreshAttach(attach);
      refreshMaskUI();
    } finally {
      updateActiveNotice();
    }
  }

  function preventHorizontalScroll() {
    if (!root || typeof root.innerWidth !== "number") return;
    const app = byId("chatApp");
    if (app && typeof app.style !== "undefined") {
      // Only clamp on narrow screens; desktop must leave room for the sidebar.
      if (root.innerWidth < 768) app.style.maxWidth = Math.min(root.innerWidth, 768) + "px";
      else app.style.maxWidth = "";
      app.style.overflowX = "hidden";
    }
    if (doc && doc.documentElement && doc.documentElement.style) {
      doc.documentElement.style.overflowX = "hidden";
      doc.documentElement.style.maxWidth = "100vw";
    }
  }

  function init() {
    preventHorizontalScroll();
    // Flush any pending debounced save when the page is hidden or unloaded.
    const flushOnHide = () => { void flushSave({ keepalive: true }); };   // survive page teardown; restore reattach backstop
    if (root && typeof root.addEventListener === "function") {
      root.addEventListener("resize", preventHorizontalScroll);
      root.addEventListener("pagehide", flushOnHide);
    }
    if (doc && typeof doc.addEventListener === "function") {
      doc.addEventListener("visibilitychange", () => {
        if (doc.visibilityState === "hidden") {
          flushOnHide();
          pauseQueuePolling(); // pause queue polling while hidden
        } else {
          resumeQueuePolling(); // resume queue polling when visible again
        }
      });
    }
    startQueuePolling();
    renderTunnelBar();
    const tunnelCopy = byId("tunnelCopy");
    if (tunnelCopy && typeof tunnelCopy.addEventListener === "function") {
      tunnelCopy.addEventListener("click", () => {
        const origin = tunnelOrigin();
        if (origin) void copyText(origin);
      });
    }
    const composer = byId("chatComposer");
    const input = byId("chatPrompt");
    const attach = byId("chatAttach");
    const sendButton = byId("chatSend");
    if (!composer || !input || !attach || !sendButton) return;

    profileName = readStoredProfile();
    const profileInput = byId("chatProfileName");
    if (profileInput) {
      profileInput.value = profileName;
      if (typeof profileInput.addEventListener === "function") {
        profileInput.addEventListener("change", () => { void applyProfile(); });
        profileInput.addEventListener("keydown", (event) => {
          if (event && event.key === "Enter") {
            event.preventDefault();
            void applyProfile();
          }
        });
      }
    }
    loadPresets();
    void loadSessions().catch((error) => showNotice("โหลดรายการแชทไม่สำเร็จ: " + errorText(error)));

    const clear = byId("chatClear");
    if (clear) clear.addEventListener("click", () => { void createSession(); });
    const newSession = byId("chatNewSession");
    if (newSession) newSession.addEventListener("click", () => { void createSession(); });
    const sidebarToggle = byId("chatSidebarToggle");
    if (sidebarToggle) sidebarToggle.addEventListener("click", toggleSidebar);
    const sidebarBackdrop = byId("chatSidebarBackdrop");
    if (sidebarBackdrop) sidebarBackdrop.addEventListener("click", closeSidebar);
    const lightboxClose = byId("chatLightboxClose");
    if (lightboxClose) lightboxClose.addEventListener("click", closeImageViewer);
    const lightbox = byId("chatLightbox");
    if (lightbox) lightbox.addEventListener("click", (event) => {
      if (event.target === lightbox) closeImageViewer();
    });
    const attachRemove = byId("chatAttachRemove");
    if (attachRemove) attachRemove.addEventListener("click", () => {
      pendingFiles = [];
      attach.value = "";
      showAttachPreview(null);
      clearPendingMask();   // removing/replacing attachments clears any painted mask
      refreshAttach(attach);
    });
    // Mask painter: only shown when a mask preset + attachment + canvas support.
    const maskPaint = byId("chatMaskPaint");
    if (maskPaint && typeof maskPaint.addEventListener === "function") {
      maskPaint.addEventListener("click", (event) => {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        void openMaskPainter();
      });
    }
    const translate = byId("chatTranslate");
    if (translate) translate.addEventListener("click", () => translatePrompt(input));
    bindSettingsToggle();
    bindLowVramToggle();
    const picker = byId("chatModelPicker");
    if (picker) picker.addEventListener("change", onModelPickerChange);
    bindModelPicker();

    const attachButton = byId("chatAttachButton");
    if (attachButton && typeof attachButton.addEventListener === "function") {
      attachButton.addEventListener("click", () => attach.click());
    }
    attach.addEventListener("change", () => {
      // Multi-image batch: accumulate picked images (in order), per-file checks,
      // cap MAX_ATTACH_FILES=10 + notice; clear painted mask on any change.
      const incoming = attach.files ? Array.from(attach.files) : [];
      if (!incoming.length) return;   // cancelled picker / empty change: keep pending
      clearPendingMask();   // replacing/removing attachments clears any painted mask
      let rejectedType = 0, rejectedSize = 0;
      const accepted = [];
      for (const file of incoming) {
        const reason = attachRejectReason(file);
        if (reason === "type") { rejectedType++; continue; }
        if (reason === "size") { rejectedSize++; continue; }
        accepted.push(file);
      }
      if (rejectedType) showNotice("แนบได้เฉพาะภาพ");
      else if (rejectedSize) showNotice("ภาพมีขนาดเกิน 15MB");
      // cap batch at 10 files total; keep first MAX_ATTACH_FILES in attachment order
      const room = Math.max(0, MAX_ATTACH_FILES - pendingFiles.length);
      const willAdd = accepted.slice(0, room);
      if (accepted.length > willAdd.length) showNotice(`แนบได้สูงสุด ${MAX_ATTACH_FILES} ภาพต่อชุด — เก็บ ${MAX_ATTACH_FILES} ภาพแรก`);
      pendingFiles = pendingFiles.concat(willAdd).slice(0, MAX_ATTACH_FILES);
      attach.value = "";   // allow picking the same file again; strip keeps pending list
      renderAttachStrip(pendingFiles);
      refreshAttach(attach);
    });

    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (typeof composer.requestSubmit === "function") composer.requestSubmit();
      else submitComposer();
    });
    input.addEventListener("input", fitComposerToContent);

    composer.addEventListener("submit", (event) => {
      event.preventDefault();
      submitComposer();
    });

    refreshMaskUI(); // initial hidden state for the mask painter
  }

  const api = {
    render,
    append,
    persist,
    load,
    loadSessions,
    openSession,
    createSession,
    deleteSession,
    scheduleSave,
    send,
    restore,
    newChat,
    clearChat: newChat,
    setSendHandler(fn) { onSend = typeof fn === "function" ? fn : null; },
    getMessages() { return messages.slice(); },
    getSessionList() { return sessionList.slice(); },
    getActiveSessionId() { return activeSessionId; },
    getProfile() { return profileName; },
    getAttachment() { return pendingFiles[0] || null; },   // legacy single; first pending
    getAttachments() { return pendingFiles.slice(); },    // multi-image batch list
    getAttachmentCount() { return pendingFiles.length; },
    getPendingMask() { return pendingMask; },
    resendBatchUnit,
    translateDirect,
    pollQueueOnce,
    renderTunnelBar,
    updateTunnelDot,
    updateComfyHealth,
    pollComfyHealth,
  };
  if (root) root.ChatUI = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  init();
})(typeof window !== "undefined" ? window : null, typeof document !== "undefined" ? document : null);
