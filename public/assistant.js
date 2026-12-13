// Separate conversational LLM assistant tab. Does NOT alter generation chat.
(function (root, doc) {
  "use strict";

  // Deterministic generation commands. No magic content/language sniffing beyond
  // this documented list. English matching is case-insensitive + whole-word.
  const GEN_COMMANDS = Object.freeze({
    thai: Object.freeze(["เจน", "สร้างรูปเลย", "วาดเลย", "ทำรูป", "เอารูป"]),
    english: Object.freeze(["gen", "generate", "render"]),
    // Convenience aliases checked by matchGenCommand; all are documented in report.
    aliasesThai: Object.freeze(["เจนเลย", "สร้างรูป", "ทำรูปเลย", "เอารูปเลย", "สร้างรูปภาพเลย"]),
    aliasesEnglish: Object.freeze(["generate image", "render this", "generate this"]),
  });

  function matchGenCommand(value) {
    const raw = String(value || "").trim();
    if (!raw) return false;
    const lower = raw.toLowerCase().replace(/[!?。ๆ~]+$/g, "").trim();
    const lowerNoTrail = lower.replace(/\s+$/g, "");
    for (const word of [...GEN_COMMANDS.thai, ...GEN_COMMANDS.aliasesThai]) {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp("(^|[\\s,.!?;:])" + escaped + "($|[\\s,.!?;:])", "i");
      if (re.test(lowerNoTrail)) return true;
    }
    for (const word of [...GEN_COMMANDS.english, ...GEN_COMMANDS.aliasesEnglish]) {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
      const re = new RegExp("(^|[^a-z0-9_])" + escaped + "(?=$|[^a-z0-9_])", "i");
      if (re.test(lowerNoTrail)) return true;
    }
    return false;
  }

  function extractPromptDraft(replyText) {
    const text = String(replyText || "");
    let last = "";
    // Fenced block whose FIRST non-empty content line is `PROMPT: ...`; the
    // rest of the block continues the same prompt (joined with spaces), so
    // multi-sentence detailed prompts survive intact.
    const fenceRe = /```(?:[a-zA-Z0-9_-]+)?[ \t]*\r?\n([\s\S]*?)```/g;
    let match;
    while ((match = fenceRe.exec(text)) !== null) {
      const lines = String(match[1] || "").split(/\r?\n/);
      const firstIdx = lines.findIndex((l) => l.trim() !== "");
      if (firstIdx < 0) continue;
      const head = lines[firstIdx].match(/^PROMPT:\s*([\s\S]*)$/i);
      if (!head) continue;   // marker must lead the content, not the fence tag
      const value = [head[1]].concat(lines.slice(firstIdx + 1)).join(" ").replace(/\s+/g, " ").trim();
      if (value) last = value;
    }
    // Compatibility for ```PROMPT: one-line``` fenced blocks.
    const compactRe = /```PROMPT:\s*([^\r\n`]+)```/gi;
    while ((match = compactRe.exec(text)) !== null) {
      const value = String(match[1] || "").trim();
      if (value && match.index >= 0) last = value;
    }
    // Fallback: models often ignore the fence convention and put the revised
    // prompt inline. Take trailing English-only paragraphs (no Thai script)
    // so the prompt still lands in the draft box instead of being lost.
    // Requires enough English letters to avoid boxing casual short replies.
    if (!last) {
      const unfenced = text.replace(/```[\s\S]*?```/g, " ");
      const paras = unfenced.split(/\n\s*\n/).map((p) => String(p || "").trim()).filter(Boolean);
      const run = [];
      for (let i = paras.length - 1; i >= 0; i--) {
        if (/[ก-๛]/.test(paras[i])) break;
        run.unshift(paras[i]);
      }
      const joined = run.join(" ").replace(/\s+/g, " ").trim();
      if (joined.replace(/[^A-Za-z]/g, "").length >= 80) last = joined;
    }
    return last;
  }

  // Deterministic edit-intent verbs for image replies. A reply to a
  // generated image plus one of these routes to the edit flow without
  // needing a gen command (asking ABOUT the picture stays chat).
  const EDIT_COMMANDS = Object.freeze({
    thai: Object.freeze(["เปลี่ยน", "แก้", "ลบ", "เพิ่ม", "ใส่", "ถอด"]),
    english: Object.freeze(["change", "edit", "remove", "add", "wear"]),
  });

  function matchEditCommand(value) {
    const raw = String(value || "").trim();
    if (!raw) return false;
    const lower = raw.toLowerCase();
    for (const word of EDIT_COMMANDS.thai) {
      if (word && lower.includes(word.toLowerCase())) return true;
    }
    for (const word of EDIT_COMMANDS.english) {
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp("(^|[^a-z0-9_])" + escaped + "(?=$|[^a-z0-9_])", "i");
      if (re.test(lower)) return true;
    }
    return false;
  }

  function planSend(input) {
    const opts = input || {};
    const hasImage = !!opts.hasImage;
    const hasText = typeof opts.hasText === "boolean" ? opts.hasText : String(opts.text || "").trim().length > 0;
    const draftPrompt = String(opts.draftPrompt || "").trim();
    if (hasImage && hasText) return { mode: "image-edit-generate", createJob: true };
    if (hasImage && !hasText) return { mode: "image-describe", createJob: false };
    if (matchGenCommand(opts.text)) {
      if (draftPrompt) return { mode: "generate-draft", createJob: true };
      return { mode: "gen-no-draft", createJob: false };
    }
    return { mode: "chat", createJob: false };
  }

  function combineSentWithDraft(sent, draft) {
    const sentText = String(sent || "").trim();
    const draftText = String(draft || "").trim();
    if (!draftText) return sentText;
    if (!sentText) return draftText;
    // Deterministic merge (no LLM rewriting): sent instruction comes first and
    // wins; existing draft may only fill details not contradicted by it.
    return sentText + "\nUse the following draft as background only; fill in details not specified above, only fill details not contradicted by the instruction, do not override it:\n" + draftText;
  }

  function byId(id) { return doc && typeof doc.getElementById === "function" ? doc.getElementById(id) : null; }
  function showNotice(text) { const el = byId("assistantNotice"); if (el) el.textContent = String(text || ""); }
  function errorText(error) { return error && error.message ? String(error.message) : "เกิดข้อผิดพลาดที่ไม่ทราบสาเหตุ"; }

  async function requestJson(url, options) {
    const response = await fetch(url, options);
    let data = {};
    try { data = await response.json(); } catch (_) { /* empty */ }
    if (!response || !response.ok) throw new Error(data && data.error ? String(data.error) : "คำขอไม่สำเร็จ");
    return data;
  }

  function readStored(key) { try { return root && root.localStorage ? root.localStorage.getItem(key) || "" : ""; } catch { return ""; } }
  function writeStored(key, value) { try { if (root && root.localStorage) root.localStorage.setItem(key, value); } catch { /* ignore */ } }
  function newId() { return "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  // ---- Session system parity with /chat ---------------------------------
  // Same profile namespace, same createdAt-desc ordering, same derived-title
  // + inline-rename + per-profile active memory + claim-owner carry.
  const ASSISTANT_DEFAULT_TITLE = "Assistant";
  const ASSISTANT_OWNER_MAX = 40;
  const ASSISTANT_ACTIVE_KEY = "figurineActiveAssistantSessionByProfile";
  const ASSISTANT_PROFILE_KEY = "figurineProfile";

  function normalizeProfile(value) {
    return Array.from(String(value || "").trim()).slice(0, ASSISTANT_OWNER_MAX).join("").trim();
  }

  function titleFromMessages(list) {
    const source = Array.isArray(list) ? list : [];
    const first = source.find((m) => m && String(m.role || "").toLowerCase() === "user"
      && typeof m.text === "string" && m.text.trim());
    if (!first) return ASSISTANT_DEFAULT_TITLE;
    const collapsed = first.text.replace(/\s+/g, " ").trim();
    const title = Array.from(collapsed).slice(0, 40).join("").trim();
    return title || ASSISTANT_DEFAULT_TITLE;
  }

  function uniquifyDerivedTitle(base, selfId, sessions) {
    const title = String(base || "").trim() || ASSISTANT_DEFAULT_TITLE;
    const taken = new Set();
    for (const s of (Array.isArray(sessions) ? sessions : [])) {
      if (!s || s.id === selfId) continue;
      taken.add(String(s.title || ASSISTANT_DEFAULT_TITLE));
    }
    if (!taken.has(title)) return title;
    let n = 2;
    while (taken.has(title + " (" + n + ")")) n++;
    return title + " (" + n + ")";
  }

  function currentTitle(sessions) {
    const stored = session && typeof session.title === "string" && session.title ? session.title : "";
    if (stored && stored !== ASSISTANT_DEFAULT_TITLE) return stored;
    return uniquifyDerivedTitle(titleFromMessages(session ? session.messages : []), session ? session.id : null, sessions);
  }

  function metaText(summary) {
    const count = Number(summary && summary.messageCount != null ? summary.messageCount
      : (summary && Array.isArray(summary.messages) ? summary.messages.length : 0)) || 0;
    const base = count + " ข้อความ";
    const raw = String((summary && (summary.updatedAt || "")) || "");
    const t = Date.parse(raw);
    if (Number.isNaN(t)) {
      const dateOnly = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : "";
      return base + (dateOnly ? " · " + dateOnly : "");
    }
    const d = new Date(t);
    const pad = (n) => String(n).padStart(2, "0");
    return base + " · " + d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()) + " " + pad(d.getHours()) + ":" + pad(d.getMinutes());
  }

  function readActiveAssistantSessionMap() {
    const empty = () => Object.create(null);
    try {
      const raw = root && root.localStorage ? root.localStorage.getItem(ASSISTANT_ACTIVE_KEY) : "";
      const parsed = raw ? JSON.parse(raw) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return empty();
      const map = empty();
      for (const key of Object.keys(parsed)) {
        if (typeof parsed[key] === "string" && parsed[key]) map[key] = parsed[key];
      }
      return map;
    } catch (_) { return empty(); }
  }

  function readStoredActiveAssistantSession(profile) {
    const map = readActiveAssistantSessionMap();
    const id = map[normalizeProfile(profile)];
    return typeof id === "string" && id ? id : null;
  }

  // Remember the last active assistant session per profile (survives refresh).
  function rememberActiveAssistantSession(profile, id) {
    try {
      const sessionId = id == null ? "" : String(id);
      if (!sessionId) return;
      const map = readActiveAssistantSessionMap();
      map[normalizeProfile(profile)] = sessionId;
      if (root && root.localStorage) root.localStorage.setItem(ASSISTANT_ACTIVE_KEY, JSON.stringify(map));
    } catch (_) { /* storage disabled */ }
  }

  function clearStoredActiveAssistantSession(profile, id) {
    try {
      const key = normalizeProfile(profile);
      const map = readActiveAssistantSessionMap();
      if (!Object.prototype.hasOwnProperty.call(map, key)) return;
      if (id !== undefined && id !== null && map[key] !== String(id)) return;
      delete map[key];
      if (root && root.localStorage) root.localStorage.setItem(ASSISTANT_ACTIVE_KEY, JSON.stringify(map));
    } catch (_) { /* storage disabled */ }
  }

  function renameInputOpen() {
    if (!doc || typeof doc.querySelector !== "function") return false;
    try { return !!doc.querySelector(".assistantSessionRenameInput"); } catch (_) { return false; }
  }

  function toggleSidebar() {
    const app = byId("assistantApp");
    if (!app || !app.classList) return;
    const open = !(app.classList.contains ? app.classList.contains("sidebar-open") : false);
    try {
      if (open && typeof app.classList.add === "function") app.classList.add("sidebar-open");
      else if (!open && typeof app.classList.remove === "function") app.classList.remove("sidebar-open");
      else if (typeof app.classList.toggle === "function") app.classList.toggle("sidebar-open");
    } catch (_) { /* noop */ }
    const t = byId("assistantSidebarToggle");
    if (t && typeof t.setAttribute === "function") t.setAttribute("aria-expanded", String(open));
  }

  function closeSidebar() {
    const app = byId("assistantApp");
    if (app && app.classList && typeof app.classList.remove === "function") {
      try { app.classList.remove("sidebar-open"); } catch (_) { /* noop */ }
    }
    const t = byId("assistantSidebarToggle");
    if (t && typeof t.setAttribute === "function") t.setAttribute("aria-expanded", "false");
  }

  // Copy the visible English draft. Clipboard API first, textarea +
  // execCommand fallback; every step is feature-checked and never throws.
  // Clipboard failure only shows a manual-copy hint, never touches state.
  async function copyDraftText(text) {
    const value = String(text || "");
    try {
      if (root && root.navigator && root.navigator.clipboard
        && typeof root.navigator.clipboard.writeText === "function") {
        await root.navigator.clipboard.writeText(value);
        showNotice("คัดลอก prompt แล้ว");
        return;
      }
    } catch (_) { /* fall through to legacy path */ }
    try {
      if (doc && typeof doc.createElement === "function" && doc.body
        && typeof doc.body.appendChild === "function" && typeof doc.execCommand === "function") {
        const ta = doc.createElement("textarea");
        ta.value = value;
        doc.body.appendChild(ta);
        if (typeof ta.select === "function") ta.select();
        const ok = doc.execCommand("copy");
        if (doc.body.removeChild) doc.body.removeChild(ta);
        else if (ta && typeof ta.remove === "function") ta.remove();
        if (ok) { showNotice("คัดลอก prompt แล้ว"); return; }
      }
    } catch (_) { /* fall through to hint */ }
    showNotice("คัดลอกไม่สำเร็จ เลือกข้อความในกรอบแล้วกด Ctrl+C เองครับ");
  }

  // ---- Generation job tracking (assistant tab only) ------------------
  // After createJob appends "เริ่มสร้างภาพแล้ว", one poller per jobId polls
  // GET /api/jobs/:id every ~2.5s while its session stays active and updates
  // that message in place (queued -> ต่อคิว+position, running -> progress or
  // elapsed, done -> rendered image, failed -> error text, never deleted).
  const JOB_POLL_MS = 2500;
  const SETTLED_JOB_STATUSES = Object.freeze({ done: true, failed: true });
  const jobPollers = new Map();   // jobId -> { sessionId, timer }

  function findJobMessage(jobId) {
    const list = session && Array.isArray(session.messages) ? session.messages : [];
    return list.find((m) => m && String(m.jobId || "") === String(jobId)) || null;
  }

  function jobStatusText(message) {
    const status = String(message.jobStatus || "");
    if (status === "done") return "";
    if (status === "failed") {
      return "ผิดพลาด: " + (String(message.jobError || "").trim() || "ไม่ทราบสาเหตุ");
    }
    if (status === "queued") {
      const position = Number(message.jobPosition);
      if (Number.isFinite(position) && position >= 1) return "ต่อคิว · ลำดับที่ " + position;
      return "ต่อคิว…";
    }
    if (status === "running") {
      const progress = String(message.jobProgress || "").trim();
      if (progress) return progress;
      const start = Number(message.createdAt) || Date.now();
      return "กำลังทำ… " + Math.max(0, Math.round((Date.now() - start) / 1000)) + "วิ";
    }
    return "ส่งคำขอแล้ว…";
  }

  async function pollJobOnce(jobId) {
    // NOTE: find the message AFTER the fetch, not before: persist() replaces
    // session.messages with server copies, so a pre-fetch reference can go
    // stale and its mutation would be lost on the next render.
    let job = null;
    try {
      job = await requestJson("/api/jobs/" + encodeURIComponent(String(jobId)));
    } catch (_) { return null; }   // unknown id / transient error: leave state, stop this round
    const target = findJobMessage(jobId);
    if (!target) return null;
    const status = String((job && job.status) || "");
    if (status !== "queued" && status !== "running" && status !== "done" && status !== "failed") return null;
    target.jobStatus = status;
    if (status === "done") {
      target.imageUrl = "/api/jobs/" + encodeURIComponent(String(jobId)) + "/image";
    } else if (status === "failed") {
      const log = job && Array.isArray(job.log) ? job.log[job.log.length - 1] : job && job.log;
      target.jobError = String((job && job.error) || log || "").slice(0, 500) || "ไม่ทราบสาเหตุ";
    } else {
      const queue = (job && job.queue && typeof job.queue === "object") ? job.queue : {};
      const position = Number(queue.position);
      if (Number.isFinite(position) && position >= 1) target.jobPosition = position;
      else delete target.jobPosition;
      if (status === "running") {
        if (job && job.progressText) target.jobProgress = String(job.progressText);
        else if (job && job.progressPct != null && Number.isFinite(Number(job.progressPct))) {
          target.jobProgress = "กำลังทำ… " + Math.round(Number(job.progressPct)) + "%";
        } else target.jobProgress = "";
        // Numeric pct feeds the determinate <progress> bar (chat parity);
        // absent when the backend reports no step counter yet.
        if (job && job.progressPct != null && Number.isFinite(Number(job.progressPct))) {
          target.jobProgressPct = Math.max(0, Math.min(100, Number(job.progressPct)));
        } else delete target.jobProgressPct;
      } else { target.jobProgress = ""; delete target.jobProgressPct; }
    }
    render(session.messages);
    try { await persist(); } catch (error) { showNotice("บันทึกแชทไม่สำเร็จ: " + errorText(error)); }
    return target;
  }

  function scheduleJobPoll(record) {
    if (typeof setTimeout !== "function") return;
    try {
      record.timer = setTimeout(() => { void pollJobLoop(record).catch(() => {}); }, JOB_POLL_MS);
    } catch (_) { /* timers unavailable; the immediate poll already ran */ }
  }

  async function pollJobLoop(record) {
    jobPollers.delete(record.jobId);
    if (!session || String(session.id || "") !== String(record.sessionId)) return;   // session switched
    const target = findJobMessage(record.jobId);
    if (!target || SETTLED_JOB_STATUSES[String(target.jobStatus || "")]) return;
    try { await pollJobOnce(record.jobId); } catch (_) { /* transient; keep polling */ }
    try { await refreshAssistantProgress(target.id); } catch (_) { /* step detail is best-effort */ }
    const current = session && String(session.id || "") === String(record.sessionId)
      ? findJobMessage(record.jobId)
      : null;
    if (current && !SETTLED_JOB_STATUSES[String(current.jobStatus || "")] && !jobPollers.has(record.jobId)) {
      jobPollers.set(record.jobId, record);
      scheduleJobPoll(record);
    }
  }

  function trackJob(message) {
    const jobId = message && message.jobId ? String(message.jobId) : "";
    if (!jobId || !session || !session.id) return;
    if (jobPollers.has(jobId)) return;   // one poller per job
    if (SETTLED_JOB_STATUSES[String(message.jobStatus || "")]) return;
    const record = { jobId, sessionId: session.id, timer: 0 };
    jobPollers.set(jobId, record);
    updateAssistantQueuePill();
    void pollJobOnce(jobId).catch(() => {});   // immediate first check
    scheduleJobPoll(record);
  }

  function stopAllJobPollers() {
    for (const record of jobPollers.values()) {
      if (record && record.timer && typeof clearTimeout === "function") {
        try { clearTimeout(record.timer); } catch (_) { /* noop */ }
      }
    }
    jobPollers.clear();
    updateAssistantQueuePill();
  }

  // ---- Tunnel link bar (sidebar footer) ---------------------------------
  // Same ids as /chat. Link text/href render from window.location (never
  // hardcoded); localhost shows a Thai share hint with no link. A 30s
  // heartbeat polls GET /api/jobs/queue and mirrors the result on the
  // connection dot (`is-ok` / `is-dead`), paused while the tab is hidden —
  // the same pause/resume pattern as chat's pauseQueuePolling.
  const TUNNEL_HEARTBEAT_MS = 30000;
  let tunnelHeartbeatTimer = null;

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
    } catch (_) { /* noop */ }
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

  // Copy the share link. Clipboard API first, textarea + execCommand
  // fallback — the same feature-checked pattern as copyDraftText.
  async function copyTunnelLink(origin) {
    const value = String(origin || "");
    if (!value) return;
    try {
      if (root && root.navigator && root.navigator.clipboard
        && typeof root.navigator.clipboard.writeText === "function") {
        await root.navigator.clipboard.writeText(value);
        showNotice("คัดลอกลิงก์แล้ว");
        return;
      }
    } catch (_) { /* fall through to legacy path */ }
    try {
      if (doc && typeof doc.createElement === "function" && doc.body
        && typeof doc.body.appendChild === "function" && typeof doc.execCommand === "function") {
        const ta = doc.createElement("textarea");
        ta.value = value;
        doc.body.appendChild(ta);
        if (typeof ta.select === "function") ta.select();
        const ok = doc.execCommand("copy");
        if (doc.body.removeChild) doc.body.removeChild(ta);
        else if (ta && typeof ta.remove === "function") ta.remove();
        if (ok) { showNotice("คัดลอกลิงก์แล้ว"); return; }
      }
    } catch (_) { /* fall through to hint */ }
    showNotice("คัดลอกไม่สำเร็จ เลือกข้อความในกรอบแล้วกด Ctrl+C เองครับ");
  }

  async function pollTunnelHeartbeat() {
    let ok = false;
    try {
      const stats = await requestJson("/api/jobs/queue");
      if (stats && typeof stats === "object") ok = true;
    } catch (_) { /* transient */ }
    updateTunnelDot(ok);
    await pollComfyHealth();   // crash banner; never throws, never flips the dot
  }

  // ---- ComfyUI crash watchdog banner ------------------------------------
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
    } catch (_) { /* noop */ }
  }

  async function pollComfyHealth() {
    try {
      const health = await requestJson("/api/comfy/health");
      if (health && typeof health === "object") updateComfyHealth(health);
    } catch (_) { /* transient; banner keeps its last state */ }
  }

  function stopTunnelHeartbeat() {
    if (tunnelHeartbeatTimer !== null) {
      try { if (typeof clearInterval === "function") clearInterval(tunnelHeartbeatTimer); } catch (_) { /* noop */ }
      tunnelHeartbeatTimer = null;
    }
  }

  function startTunnelHeartbeat() {
    stopTunnelHeartbeat();
    if (doc && doc.visibilityState === "hidden") return;   // paused while hidden
    if (typeof setInterval !== "function") return;
    tunnelHeartbeatTimer = setInterval(() => {
      if (doc && doc.visibilityState === "hidden") return;
      void pollTunnelHeartbeat().catch(() => {});
    }, TUNNEL_HEARTBEAT_MS);
  }

  // Header queue pill like /chat: live count of in-flight generations.
  // Counts session messages with an unsettled job (not poller records, so a
  // settled message hides the pill even before its poller loop notices).
  function updateAssistantQueuePill() {
    const pill = byId("assistantQueuePill");
    if (!pill) return;
    let n = 0;
    try {
      const list = session && Array.isArray(session.messages) ? session.messages : [];
      for (const m of list) {
        if (m && m.jobId && !SETTLED_JOB_STATUSES[String(m.jobStatus || "")]) n++;
      }
    } catch (_) { n = 0; }
    if (n <= 0) {
      pill.hidden = true;
      try { pill.textContent = ""; } catch (_) { /* noop */ }
      return;
    }
    pill.hidden = false;
    try { pill.textContent = "กำลังทำ " + n + " งาน"; } catch (_) { /* noop */ }
  }

  function resumeUnsettledJobs() {
    if (!session || !Array.isArray(session.messages)) return;
    for (const message of session.messages) {
      if (message && message.jobId && !SETTLED_JOB_STATUSES[String(message.jobStatus || "")]) trackJob(message);
    }
  }

  function assistantElapsedSec(message) {
    const raw = (message && message.createdAt) || Date.now();
    const parsed = typeof raw === "number" ? raw : Date.parse(raw);
    const start = Number.isFinite(parsed) ? parsed : Date.now();
    return Math.max(0, Math.floor((Date.now() - start) / 1000));
  }

  // Chat-parity step progress: same /api/comfy/progress contract as /chat
  // (value/max/pct) plus the same elapsed fallbacks. Guarded by session id
  // so a switch mid-flight never patches another session's bubble.
  async function refreshAssistantProgress(messageId) {
    const sessionId = session && session.id;
    const msg = (session && Array.isArray(session.messages) ? session.messages : [])
      .find((m) => m && String(m.id || "") === String(messageId)) || null;
    if (!msg || !msg.jobId) return;
    const st = String(msg.jobStatus || "");
    // Step progress belongs to the RUNNING prompt only (same contract as
    // /chat). Queued bubbles keep their queue-order label: stamping the
    // shared /api/comfy/progress onto them makes users watch another job's
    // steps (20/25) "restart" at 1/25 when their own prompt finally starts.
    if (st !== "running") return;
    if (!session || String(session.id || "") !== String(sessionId)) return;
    let detail = "รอมาแล้ว " + assistantElapsedSec(msg) + " วิ";
    let pct = null;
    try {
      const progress = await requestJson("/api/comfy/progress");
      if (!session || String(session.id || "") !== String(sessionId)) return;
      if (progress && Number(progress.max) > 0 && progress.pct != null) {
        pct = Math.max(0, Math.min(100, Number(progress.pct) || 0));
        detail = "ขั้นที่ " + Math.round(Number(progress.value)) + "/" + progress.max + " (" + pct + "%) · " + detail;
      }
    } catch (_) { /* keep the elapsed-time display */ }
    if (!session || String(session.id || "") !== String(sessionId)) return;
    if (pct == null && assistantElapsedSec(msg) >= 10) {
      msg.jobProgress = "กำลังโหลดโมเดล... รอมาแล้ว " + assistantElapsedSec(msg) + " วิ";
      delete msg.jobProgressPct;
    } else {
      msg.jobProgress = "กำลัง gen รูปภาพ... " + detail;
      if (pct != null) msg.jobProgressPct = pct;
      else delete msg.jobProgressPct;
    }
    render(session.messages);
  }

  function shouldShowAssistantCancel(message) {
    return !!message && !!message.jobId &&
      (String(message.jobStatus || "") === "queued" || String(message.jobStatus || "") === "running");
  }

  // Chat-parity cancel: POST /api/jobs/:id/cancel, stop this job's poller,
  // surface the terminal state. Session-guarded like the poll loop.
  async function cancelAssistantJob(messageId, jobId) {
    const sessionId = session && session.id;
    const targetJobId = jobId ? String(jobId) : null;
    const message = (session && Array.isArray(session.messages) ? session.messages : [])
      .find((m) => m && String(m.id || "") === String(messageId)) || null;
    if (!message || !targetJobId || String(message.jobId || "") !== targetJobId) return false;
    if (!shouldShowAssistantCancel(message)) return false;
    let job = null;
    try {
      job = await requestJson("/api/jobs/" + encodeURIComponent(targetJobId) + "/cancel", { method: "POST" });
    } catch (error) {
      if (!session || String(session.id || "") !== String(sessionId)) return false;
      showNotice("ยกเลิกงานไม่สำเร็จ: " + errorText(error));
      return false;
    }
    if (!session || String(session.id || "") !== String(sessionId)) return false;
    const current = (session.messages || []).find((m) => m && String(m.id || "") === String(messageId)) || null;
    if (!current || String(current.jobId || "") !== targetJobId) return false;
    const record = jobPollers.get(targetJobId);
    if (record && record.timer && typeof clearTimeout === "function") {
      try { clearTimeout(record.timer); } catch (_) { /* best effort */ }
    }
    jobPollers.delete(targetJobId);
    if (job && job.status) {
      current.jobStatus = String(job.status);
      if (job.status === "failed") {
        const log = job && Array.isArray(job.log) ? job.log[job.log.length - 1] : job && job.log;
        current.jobError = String((job && job.error) || log || "").slice(0, 500) || "ยกเลิกโดยผู้ใช้";
      } else if (job.status === "done") {
        current.imageUrl = "/api/jobs/" + encodeURIComponent(targetJobId) + "/image";
      }
      delete current.jobProgressPct;
    } else {
      current.jobStatus = "failed";
      current.jobError = "ยกเลิกโดยผู้ใช้";
      delete current.jobProgressPct;
    }
    render(session.messages);
    try { await persist(); } catch (error) { showNotice("บันทึกแชทไม่สำเร็จ: " + errorText(error)); }
    await renderSessionList();
    return true;
  }

  // ---- Reply-to-message quotes (assistant tab only) ----------------------
  const REPLY_EXCERPT_LENGTH = 80;
  let replyTargetId = null;

  function excerpt(value, max) {
    const clean = String(value || "").replace(/\s+/g, " ").trim();
    const limit = Number.isInteger(max) && max > 0 ? max : REPLY_EXCERPT_LENGTH;
    if (clean.length <= limit) return clean;
    return clean.slice(0, Math.max(0, limit - 1)) + "…";
  }

  function renderQuoteBar() {
    const bar = byId("assistantQuoteBar");
    const text = byId("assistantQuoteExcerpt");
    if (!bar) return;
    let target = null;
    if (replyTargetId && session) {
      const messages = Array.isArray(session.messages) ? session.messages : [];
      target = messages.find((m) => m && String(m.id || "") === String(replyTargetId)) || null;
    }
    bar.hidden = !target;
    // The quote bar names the referenced MESSAGE (Thai text). The English
    // draft itself lives only in its code box — never repeated here.
    if (text) text.textContent = target ? excerpt(target.text, REPLY_EXCERPT_LENGTH) : "";
  }

  function setReplyTarget(messageId) {
    replyTargetId = messageId ? String(messageId) : null;
    renderQuoteBar();
  }

  function clearReplyTarget() { setReplyTarget(null); }

  // ---- Swipe-left to quote (mobile) -------------------------------------
  // A left swipe on a bubble quotes it, exactly like tapping it. No library:
  // touchstart records the anchor, touchend checks the gesture. The trailing
  // click a swipe produces is swallowed so buttons under the finger (copy,
  // gen, cancel) don't fire from the same gesture.
  const SWIPE_MIN_DX = 60;   // px left, at least this far
  const SWIPE_MAX_DY = 60;   // and this vertical at most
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

  function render(messages) {
    const host = byId("assistantMessages");
    if (!doc || !host || typeof host.replaceChildren !== "function") return;
    // A pending skeleton bubble is transient (never in messages): detach it
    // here and re-show at the end if its work is still in flight, so any
    // re-render during the wait keeps it as the last bubble.
    const keepPending = pendingReasons.size > 0;
    pendingNode = null;
    host.replaceChildren();
    const list = Array.isArray(messages) ? messages : [];
    if (!list.length) {
      const empty = doc.createElement("p");
      empty.className = "assistantMsg system";
      empty.textContent = "พิมพ์เริ่มบทสนทนาได้เลย — แนบภาพพร้อมข้อความเพื่อสร้าง, แนบภาพอย่างเดียวเพื่อให้บรรยาย";
      host.appendChild(empty);
      if (keepPending) revealPendingBubble();
      return;
    }
    for (const message of list) {
      if (!message) continue;
      const el = doc.createElement("div");
      const role = message.role === "user" ? "user" : message.role === "system" ? "system" : "assistant";
      el.className = "assistantMsg " + role;
      if (message.id) {
        el.setAttribute("data-message-id", String(message.id));
        el.addEventListener("click", () => {
          if (Date.now() < swipeSuppressUntil) return;
          setReplyTarget(message.id);
        });   // tap/click any real bubble
        if (typeof el.addEventListener === "function") {
          let swipeStart = null;
          el.addEventListener("touchstart", (event) => { swipeStart = swipeAnchor(event); });
          el.addEventListener("touchend", (event) => {
            const start = swipeStart;
            swipeStart = null;
            if (isSwipeLeft(start, swipeEnd(event))) {
              swipeSuppressUntil = Date.now() + 600;
              setReplyTarget(message.id);
            }
          });
          try {
            el.addEventListener("click", (event) => {
              if (Date.now() < swipeSuppressUntil) {
                if (event && typeof event.stopPropagation === "function") event.stopPropagation();
                if (event && typeof event.preventDefault === "function") event.preventDefault();
              }
            }, true);
          } catch (_) { /* capture unsupported: trailing click re-quotes the same id, harmless */ }
        }
      }
      // Safe text insertion; no innerHTML.
      const replyTo = message.replyTo ? String(message.replyTo) : "";
      if (replyTo) {
        const referenced = list.find((m) => m && String(m.id || "") === replyTo);
        if (referenced) {   // dangling replyTo simply renders without a quote
          const quote = doc.createElement("div");
          quote.className = "assistantQuoteReference";
          quote.textContent = excerpt(referenced.text, REPLY_EXCERPT_LENGTH);
          el.appendChild(quote);
        }
      }
      const body = doc.createElement("div");
      body.className = "assistantMsgBody";
      body.textContent = String(message.text || "");
      el.appendChild(body);
      if (message.role === "assistant" && (message.hasDraft || message.draftSnapshot)) {
        if (message.draftSnapshot) {   // English draft as stored for THIS bubble (history never rewrites)
          const block = doc.createElement("div");
          block.className = "assistantDraftBlock";
          block.textContent = String(message.draftSnapshot);
          // The prompt box itself quotes THIS draft so the next message
          // continues it (tap = reply-to this bubble, excerpt shows the draft).
          if (typeof block.setAttribute === "function") {
            try {
              block.setAttribute("role", "button");
              block.setAttribute("tabindex", "0");
              block.setAttribute("title", "แตะเพื่ออ้างอิง draft นี้ไปต่อ prompt");
              block.setAttribute("aria-label", "อ้างอิง draft นี้ไปต่อ prompt");
            } catch (_) { /* noop */ }
          }
          if (typeof block.addEventListener === "function") {
            const quoteThis = (event) => {
              if (event && typeof event.stopPropagation === "function") event.stopPropagation();
              setReplyTarget(message.id);
            };
            block.addEventListener("click", quoteThis);
            block.addEventListener("keydown", (event) => {
              if (event && (event.key === "Enter" || event.key === " ")) {
                if (typeof event.preventDefault === "function") event.preventDefault();
                quoteThis(event);
              }
            });
          }
          el.appendChild(block);
        }
        const actions = doc.createElement("div");
        actions.className = "assistantDraftActions";
        if (message.draftSnapshot) {
          const copy = doc.createElement("button");
          copy.type = "button";
          copy.className = "assistantCopyButton";
          copy.textContent = "📋 คัดลอก";
          const snapshot = String(message.draftSnapshot);
          copy.addEventListener("click", (event) => {
            if (event && typeof event.stopPropagation === "function") event.stopPropagation();
            void copyDraftText(snapshot);
          });
          actions.appendChild(copy);
        }
        if (message.hasDraft) {   // Gen button: draft available
          const gen = doc.createElement("button");
          gen.type = "button";
          gen.className = "assistantGenButton";
          gen.textContent = "🎨 สร้างภาพ";
          gen.addEventListener("click", (event) => {
            if (event && typeof event.stopPropagation === "function") event.stopPropagation();
            onGenButtonClick();
          });
          actions.appendChild(gen);
        }
        el.appendChild(actions);
      }
      if (message.jobId) {   // generation job state, live-updated by the poller
        if (message.jobStatus === "done") {
          const imageUrl = String(message.imageUrl || ("/api/jobs/" + encodeURIComponent(String(message.jobId)) + "/image"));
          const link = doc.createElement("a");
          link.href = imageUrl;
          link.target = "_blank";
          link.rel = "noopener";
          link.className = "assistantJobLink";
          const img = doc.createElement("img");
          img.src = imageUrl;
          img.alt = "";
          img.className = "assistantJobImage";
          link.appendChild(img);
          el.appendChild(link);
        } else if (String(message.jobStatus || "") === "failed") {
          const statusText = jobStatusText(message);
          if (statusText) {
            const status = doc.createElement("div");
            status.className = "assistantJobStatus";
            status.textContent = statusText;
            el.appendChild(status);
          }
        } else {
          // Unsettled jobs keep a skeleton bubble (same visual language as
          // the caption flow) so a reload mid-generation still shows work in
          // progress while the restored poller catches up.
          if (!SETTLED_JOB_STATUSES[String(message.jobStatus || "")]) {
            for (let i = 0; i < 3; i++) {
              const sk = doc.createElement("span");
              sk.className = "assistantSkeletonLine";
              el.appendChild(sk);
            }
          }
          // Chat-parity progress: determinate bar when the step % is known,
          // indeterminate while queued/booting, plus a text label.
          const wrap = doc.createElement("div");
          wrap.className = "assistantProgressWrap";
          const bar = doc.createElement("progress");
          bar.className = "assistantProgressBar";
          try { bar.max = 100; } catch (_) { /* noop */ }
          const pct = Number(message.jobProgressPct);
          if (Number.isFinite(pct)) {
            try { bar.value = Math.max(0, Math.min(100, pct)); } catch (_) { /* noop */ }
          } else if (bar && typeof bar.removeAttribute === "function") {
            try { bar.removeAttribute("value"); } catch (_) { /* noop */ }
          }
          const label = doc.createElement("span");
          label.className = "assistantProgressLabel";
          label.textContent = jobStatusText(message) || "กำลังสร้าง…";
          try {
            wrap.appendChild(bar);
            wrap.appendChild(label);
            el.appendChild(wrap);
          } catch (_) { /* fake-DOM best effort */ }
          if (shouldShowAssistantCancel(message)) {
            const cancel = doc.createElement("button");
            cancel.type = "button";
            cancel.className = "assistantCancelJob";
            cancel.textContent = "ยกเลิก";
            if (typeof cancel.addEventListener === "function") {
              cancel.addEventListener("click", (event) => {
                if (event && typeof event.stopPropagation === "function") event.stopPropagation();
                void cancelAssistantJob(message.id, message.jobId);
              });
            }
            try { el.appendChild(cancel); } catch (_) { /* noop */ }
          }
        }
      }
      host.appendChild(el);
    }
    if (keepPending) revealPendingBubble();
    renderQuoteBar();
    syncGenButtons();   // re-rendered Gen buttons respect an in-flight start
    updateAssistantQueuePill();
  }

  function renderSessions() { /* session list rendered by renderSessionList after server loads */ }

  async function requestChatReply(sessionId, messages, imageContext, quotedText, draft) {
    return requestJson("/api/chat-reply", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId, messages, imageContext, quotedText: String(quotedText || ""), draft: String(draft || "") }),
    });
  }

  async function translateToEnglish(text) {
    const source = String(text || "").trim();
    if (!source) return "";
    try {
      const result = await requestJson("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: source, from: "th", to: "en" }),
      });
      const translated = String(result && result.text ? result.text : "").trim();
      if (translated) return translated;
    } catch (_) { /* browser fallback below */ }
    try {
      if (root && root.ChatUI && typeof root.ChatUI.translateDirect === "function") {
        const direct = await root.ChatUI.translateDirect(source, "th", "en");
        if (String(direct || "").trim()) return String(direct).trim();
      }
    } catch (_) { /* fall back to original wording */ }
    return source;
  }

  // ---- Source-image thumbnails (dataURL, ~320px JPEG) --------------------
  // Shown in the pending skeleton, the user bubble and the generation job
  // bubble (during + done), so the uploaded image is always visible. Every
  // step is guarded: canvas/decode failures silently mean "no thumbnail".
  // Thumbnails are small strings, safe to persist in session messages.
  async function makeThumbDataUrl(file, maxDim) {
    try {
      if (!file) return "";
      const bitmap = (typeof createImageBitmap === "function")
        ? await createImageBitmap(file)
        : await new Promise((resolve, reject) => {
          const url = (root && root.URL && typeof root.URL.createObjectURL === "function")
            ? root.URL.createObjectURL(file) : "";
          if (!url) { reject(new Error("no object url")); return; }
          const img = new Image();
          img.onload = () => {
            try { if (root.URL.revokeObjectURL) root.URL.revokeObjectURL(url); } catch (_) {}
            resolve(img);
          };
          img.onerror = () => reject(new Error("decode failed"));
          img.src = url;
        });
      const w = bitmap.width || 0, h = bitmap.height || 0;
      if (!w || !h) { try { bitmap.close && bitmap.close(); } catch (_) {} return ""; }
      const scale = Math.min(1, (maxDim || 320) / Math.max(w, h));
      const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(h * scale));
      const canvas = doc && typeof doc.createElement === "function" ? doc.createElement("canvas") : null;
      if (!canvas || typeof canvas.getContext !== "function") return "";
      canvas.width = cw; canvas.height = ch;
      const ctx = canvas.getContext("2d");
      if (!ctx) return "";
      ctx.drawImage(bitmap, 0, 0, cw, ch);
      try { bitmap.close && bitmap.close(); } catch (_) {}
      return typeof canvas.toDataURL === "function" ? String(canvas.toDataURL("image/jpeg", 0.7) || "") : "";
    } catch (_) { return ""; }
  }

  async function sha256(file) {
    try {
      const buf = await file.arrayBuffer();
      if (root && root.crypto && root.crypto.subtle && typeof root.crypto.subtle.digest === "function") {
        const digest = await root.crypto.subtle.digest("SHA-256", buf);
        return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
      }
    } catch (_) { /* fallback key */ }
    return [file.name || "image", file.size || 0, file.lastModified || 0, String(file.type || "")].join(":");
  }

  // ---- Pending-attach survival across reloads -------------------------
  // The file input (and all in-memory caption state) is wiped by a reload.
  // To keep the skeleton honest after a refresh, the attached file is
  // stashed (dataURL, sessionStorage = per-tab, best-effort: quota failures
  // silently disable resume) and captioning restarts from it on init.
  const PENDING_IMAGE_KEY = "assistantPendingImage";
  function stashPendingImage(patch) {
    try {
      if (typeof sessionStorage === "undefined") return;
      let cur = {};
      try { cur = JSON.parse(sessionStorage.getItem(PENDING_IMAGE_KEY) || "{}") || {}; } catch (_) { cur = {}; }
      sessionStorage.setItem(PENDING_IMAGE_KEY, JSON.stringify(Object.assign({}, cur, patch || {})));
    } catch (_) { /* quota/unavailable: resume silently disabled */ }
  }
  function readPendingImageStash() {
    try {
      if (typeof sessionStorage === "undefined") return null;
      const raw = sessionStorage.getItem(PENDING_IMAGE_KEY);
      if (!raw) return null;
      const obj = JSON.parse(raw);
      return obj && typeof obj === "object" ? obj : null;
    } catch (_) { return null; }
  }
  function clearPendingImageStash() {
    try { if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(PENDING_IMAGE_KEY); } catch (_) { /* noop */ }
  }
  function stashFile(file) {
    if (!file || typeof FileReader === "undefined") return;
    try {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          stashPendingImage({
            sessionId: session && session.id ? String(session.id) : "",
            name: file.name || "assistant-image.png",
            type: file.type || "image/png",
            dataUrl: String(reader.result || ""),
          });
        } catch (_) { /* noop */ }
      };
      reader.onerror = () => {};
      reader.readAsDataURL(file);
    } catch (_) { /* noop */ }
  }
  async function fileFromStash(stash) {
    if (!stash || typeof stash.dataUrl !== "string" || stash.dataUrl.indexOf("data:") !== 0) return null;
    try {
      const res = await fetch(stash.dataUrl);
      const blob = await res.blob();
      if (typeof File === "function") {
        return new File([blob], stash.name || "assistant-image.png", { type: stash.type || blob.type || "image/png" });
      }
      const fallback = blob;
      fallback.name = stash.name || "assistant-image.png";
      return fallback;
    } catch (_) { return null; }
  }
  // Post-reload resume for the server-side batch pipeline: a persisted
  // pendingAttach means the server is still working (skeleton + poll).
  // A stale pending entry with no live task behind it falls back to a
  // one-time re-upload when we still hold the file/stash.
  async function resumeServerAttach() {
    if (!session || !session.id || attachPoll) return false;
    const pending = session.pendingAttach;
    if (!pending || !pending.attachId) {
      // No server work to follow: drop another session's leftover stash so it
      // never resumes here (matches the pre-batch foreign-session rule).
      try {
        const stash = readPendingImageStash();
        if (stash && stash.sessionId && String(stash.sessionId) !== String(session.id)) clearPendingImageStash();
      } catch (_) { /* best-effort */ }
      return false;
    }
    if ((session.messages || []).some((m) => m && String(m.attachId || "") === String(pending.attachId) && m.draftSnapshot)) return false;
    loadingPhase = pending.phase === "draft" ? "draft" : "caption";
    showPendingBubble(loadingLabel() + "…");
    showNotice(loadingPhase === "draft" ? "กำลังเตรียม prompt..." : "กำลังอ่านภาพ...");
    let file = pendingFile || null;
    if (!file) {
      const stash = readPendingImageStash();
      if (stash && String(stash.sessionId || "") === String(session.id) && String(stash.attachId || "") === String(pending.attachId)) {
        file = await fileFromStash(stash);
      } else if (stash && String(stash.sessionId || "") !== String(session.id)) {
        clearPendingImageStash();   // another session's stash never resumes here
      }
    }
    const updatedAt = Date.parse(pending.updatedAt || "") || 0;
    if (Date.now() - updatedAt > ATTACH_STALE_MS) {
      // Stuck/dead server task: re-upload once under the same attachId when
      // we still hold the file, then poll for the outcome like a fresh upload.
      if (file) {
        try { await uploadAttachFile(file, String(pending.attachId)); } catch (_) { /* poll surfaces the outcome */ }
        startAttachPoll(String(pending.attachId), file);
        attachPoll.reuploaded = true;
        return true;
      }
      showNotice("งานที่ค้างไว้หมดอายุแล้ว ลองแนบภาพอีกครั้งครับ");
      hideCaptionLoading();
      return false;
    }
    startAttachPoll(String(pending.attachId), file);
    return true;
  }

  // Self-heal for a save race that is now closed by serialized persists:
  // if a draft survived but its bubble never landed, post the visible bubble
  // once instead of leaving an invisible draft behind.
  async function healOrphanDraft() {
    if (!session || !session.id || !session.draftPrompt) return;
    if (attachPoll) return;   // an upload poll will post its own bubble
    const draft = String(session.draftPrompt);
    const has = (session.messages || []).some((m) => m && m.role === "assistant" &&
      m.draftSnapshot && String(m.draftSnapshot) === draft);
    if (has) return;
    appendMessage("assistant", "เตรียม prompt จากภาพนี้แล้ว 👇", {
      hasDraft: true, draftSnapshot: draft, source: "assistant",
    });
    try { await persist(); }
    catch (error) { showNotice("บันทึกแชทไม่สำเร็จ: " + errorText(error)); }
  }

  async function main() { /* page bootstrap below */ }

  const api = {
    GEN_COMMANDS, matchGenCommand, matchEditCommand, extractPromptDraft, planSend, combineSentWithDraft,
    render, requestChatReply, setReplyTarget, clearReplyTarget, renderQuoteBar, excerpt,
    openSession, createSession, pollJobOnce, trackJob, stopAllJobPollers,
    normalizeProfile, titleFromMessages, uniquifyDerivedTitle, metaText,
    renameSession, startSessionRename, toggleSidebar, closeSidebar,
    applyAssistantProfile, rememberActiveAssistantSession, readStoredActiveAssistantSession,
    cancelAssistantJob, refreshAssistantProgress,
    renderTunnelBar, updateTunnelDot, pollTunnelHeartbeat,
    updateComfyHealth, pollComfyHealth,
  };
  if (root) root.AssistantChat = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (!doc) return;   // Node pure tests

  let profileName = normalizeProfile(readStored("figurineProfile"));
  let session = null;
  let sessionEpoch = 0;   // bumped on session switch/clear/delete; in-flight attach work checks it
  let pendingFile = null;
  let attachFresh = false;   // true only between picking a file and its first
  // consumption: a stale pendingFile from an earlier draft must NOT turn a
  // later text-only follow-up into an image generate.
  let pendingRefFile = null;
  let attachRefFresh = false;   // same freshness rule as attachFresh, for the
  // outfit reference slot: only a freshly picked ref rides the next send/Gen.
  let presets = [];
  let creationChain = Promise.resolve();
  const imageCaptionCache = new Map();   // file sha256 -> English caption
  const captionInFlight = new Map();    // file sha256 -> Promise<English caption>

  function currentProfile() {
    const fromInput = byId("assistantProfileName") && byId("assistantProfileName").value;
    return normalizeProfile(typeof fromInput === "string" && fromInput ? fromInput : profileName);
  }
  function selectedPresetId() { const el = byId("assistantModel"); return String((el && el.value) || (session && session.presetId) || ""); }
  function selectedResolution() { const el = byId("assistantResolution"); return String((el && el.value) || (session && session.resolution) || "1024"); }

  // Serialized saves: concurrent appends must never resolve out of order
  // and wipe newer bubbles with an older server copy. Each save retries a
  // few times immediately (mobile/tunnel links drop single requests) before
  // reporting failure — a lost save plus a reload is exactly how bubbles
  // silently vanish.
  const SAVE_ATTEMPTS = 3;
  let saveChain = Promise.resolve();
  async function persist() {
    if (!session || !session.id) return;
    const run = async () => {
      const presetId = selectedPresetId();
      const resolution = selectedResolution();
      session.presetId = presetId;
      session.resolution = resolution;
      // Title parity with /chat: keep manual renames, otherwise derive the
      // title from the first user message so the sidebar stays meaningful.
      const title = currentTitle();
      session.title = title;
      const body = () => JSON.stringify({
        messages: session.messages,
        draftPrompt: session.draftPrompt || "",
        imageContext: session.imageContext || [],
        presetId,
        resolution,
        title,
      });
      let lastError = null;
      for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
        try {
          const saved = await requestJson("/api/assistant-chats/" + encodeURIComponent(session.id), {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: body(),
          });
          // A response carrying fewer messages than we now hold is stale —
          // keep local state instead of clobbering newer bubbles with it.
          if (saved && Array.isArray(saved.messages) && saved.messages.length >= session.messages.length) {
            session = saved;
          }
          return;
        } catch (error) { lastError = error; }
      }
      throw lastError;
    };
    // Serialize saves so concurrent appends can't resolve out of order and
    // wipe newer messages with an older server copy. Failures propagate to
    // the caller (which decides whether to notify).
    saveChain = saveChain.then(run, run);
    return saveChain;
  }

  async function renderSessionList() {
    const host = byId("assistantSessionList");
    if (!host || typeof host.replaceChildren !== "function") return;
    if (renameInputOpen()) return;
    const profile = currentProfile();
    let sessions = [];
    try {
      const data = await requestJson("/api/assistant-chats?profile=" + encodeURIComponent(profile));
      sessions = Array.isArray(data.sessions) ? data.sessions : [];
    } catch (_) { /* keep current session */ }
    // Newest-created first like /chat; opening a session never reshuffles.
    try {
      sessions = sessions.slice().sort((a, b) =>
        String(b.createdAt || "").localeCompare(String(a.createdAt || "")) ||
        String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    } catch (_) { /* keep server order */ }
    host.replaceChildren();
    if (!sessions.length) {
      if (doc && typeof doc.createElement === "function") {
        const empty = doc.createElement("p");
        empty.className = "assistantSidebarEmpty";
        empty.textContent = "ยังไม่มีบทสนทนา";
        try { host.appendChild(empty); } catch (_) { /* noop */ }
      }
      return;
    }
    for (const item of sessions) {
      if (!item || !item.id) continue;
      const row = doc.createElement("div");
      row.className = "assistantSessionRow" + (session && session.id === item.id ? " active" : "");
      if (typeof row.setAttribute === "function") {
        try { row.setAttribute("role", "listitem"); } catch (_) { /* noop */ }
      }
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "assistantSessionItem" + (session && session.id === item.id ? " active" : "");
      btn.textContent = item.title || ASSISTANT_DEFAULT_TITLE;
      if (typeof btn.setAttribute === "function") {
        try { btn.setAttribute("data-session-id", String(item.id)); } catch (_) { /* noop */ }
        if (session && session.id === item.id) {
          try { btn.setAttribute("aria-current", "true"); } catch (_) { /* noop */ }
        }
      }
      // Title + meta like /chat: keep btn.textContent as the plain title for
      // tests/clipboard, meta lives in a child span (textTree still sees it).
      try {
        if (typeof btn.replaceChildren === "function") {
          const titleEl = doc.createElement("span");
          titleEl.className = "assistantSessionTitle";
          titleEl.textContent = String(item.title || ASSISTANT_DEFAULT_TITLE);
          const metaEl = doc.createElement("span");
          metaEl.className = "assistantSessionMeta";
          metaEl.textContent = metaText(item);
          btn.replaceChildren(titleEl, metaEl);
          // Keep the plain title on the button itself for rowTitles() tests.
          btn.textContent = String(item.title || ASSISTANT_DEFAULT_TITLE);
          btn.appendChild(titleEl);
          btn.appendChild(metaEl);
        }
      } catch (_) { /* fake-DOM fallback: textContent already set */ }
      if (typeof btn.addEventListener === "function") {
        btn.addEventListener("click", () => {
          if (session && session.id === item.id) { closeSidebar(); return; }
          void openSession(item.id);
        });
      }
      const renameBtn = doc.createElement("button");
      renameBtn.type = "button";
      renameBtn.className = "assistantSessionRename";
      if (typeof renameBtn.setAttribute === "function") {
        try {
          renameBtn.setAttribute("aria-label", "เปลี่ยนชื่อบทสนทนา");
          renameBtn.setAttribute("title", "เปลี่ยนชื่อบทสนทนา");
        } catch (_) { /* noop */ }
      }
      renameBtn.textContent = "✎";
      if (typeof renameBtn.addEventListener === "function") {
        renameBtn.addEventListener("click", (event) => {
          if (event && typeof event.stopPropagation === "function") event.stopPropagation();
          const titleNode = (btn && btn.querySelector && typeof btn.querySelector === "function")
            ? (btn.querySelector(".assistantSessionTitle") || null)
            : null;
          void startSessionRename(item, titleNode || btn);
        });
      }
      const del = doc.createElement("button");
      del.type = "button";
      del.className = "assistantSessionDelete";
      del.textContent = (deleteArmedId === String(item.id) && Date.now() - deleteArmedAt < DELETE_ARM_MS) ? "แน่ใจ?" : "×";
      if (typeof del.setAttribute === "function") {
        try { del.setAttribute("aria-label", "ลบบทสนทนา " + (item.title || ASSISTANT_DEFAULT_TITLE)); } catch (_) { /* noop */ }
      }
      if (typeof del.addEventListener === "function") {
        del.addEventListener("click", (event) => {
          if (event && typeof event.stopPropagation === "function") event.stopPropagation();
          void confirmDeleteSession(item.id);
        });
      }
      try {
        row.appendChild(btn);
        row.appendChild(renameBtn);
        row.appendChild(del);
        host.appendChild(row);
      } catch (_) { /* fake-DOM best effort */ }
    }
  }

  function startSessionRename(item, titleEl) {
    if (!item || !item.id || !titleEl || !doc || typeof doc.createElement !== "function") return;
    const parent = titleEl.parentElement || titleEl.parentNode || null;
    if (!parent) return;
    const currentTitleText = String(item.title || ASSISTANT_DEFAULT_TITLE);
    const input = doc.createElement("input");
    input.className = "assistantSessionRenameInput";
    input.type = "text";
    input.value = currentTitleText;
    if (typeof input.setAttribute === "function") {
      try { input.setAttribute("aria-label", "เปลี่ยนชื่อบทสนทนา"); } catch (_) { /* noop */ }
    }
    try {
      if (typeof parent.insertBefore === "function") parent.insertBefore(input, titleEl);
      else if (typeof parent.appendChild === "function") parent.appendChild(input);
      if (typeof parent.removeChild === "function") parent.removeChild(titleEl);
    } catch (_) { return; }
    let done = false;
    function finish(commit) {
      if (done) return;
      done = true;
      if (commit) void renameSession(item.id, input.value);
      else void renderSessionList();
    }
    if (typeof input.addEventListener === "function") {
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
      input.addEventListener("blur", () => finish(true));
    }
    if (typeof input.focus === "function") { try { input.focus(); } catch (_) { /* noop */ } }
  }

  async function renameSession(id, rawTitle) {
    const next = String(rawTitle == null ? "" : rawTitle).trim();
    if (!next) { await renderSessionList(); return false; }
    try {
      const saved = await requestJson("/api/assistant-chats/" + encodeURIComponent(id), {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: next }),
      });
      if (!saved || !saved.id) throw new Error("เซิร์ฟเวอร์ไม่ส่งผลการเปลี่ยนชื่อกลับมา");
      if (session && session.id === id) session.title = saved.title || next;
      await renderSessionList();
      return true;
    } catch (error) {
      showNotice("บันทึกแชทไม่สำเร็จ: " + errorText(error));
      await renderSessionList();
      return false;
    }
  }

  // Two-click session delete: first click arms "แน่ใจ?" (auto-disarm after a
  // few seconds), second click deletes. After deleting the active session,
  // open the newest remaining one, or auto-create a fresh session.
  const DELETE_ARM_MS = 4000;
  let deleteArmedId = null;
  let deleteArmedAt = 0;
  let deleteArmedTimer = 0;

  function disarmDelete() {
    deleteArmedId = null;
    if (deleteArmedTimer && typeof clearTimeout === "function") {
      try { clearTimeout(deleteArmedTimer); } catch (_) { /* noop */ }
    }
    deleteArmedTimer = 0;
  }

  async function confirmDeleteSession(id) {
    const key = String(id || "");
    if (!key) return;
    if (deleteArmedId !== key) {
      disarmDelete();
      deleteArmedId = key;
      deleteArmedAt = Date.now();
      await renderSessionList();   // show the armed แน่ใจ?
      if (typeof setTimeout === "function") {
        deleteArmedTimer = setTimeout(() => { disarmDelete(); void renderSessionList(); }, DELETE_ARM_MS);
      }
      return;
    }
    disarmDelete();
    await deleteSession(key);
  }

  async function deleteSession(id) {
    let result = null;
    try {
      result = await requestJson("/api/assistant-chats/" + encodeURIComponent(String(id)), { method: "DELETE" });
    } catch (error) {
      showNotice("ลบห้องแชทไม่สำเร็จ: " + errorText(error));
      await renderSessionList();
      return;
    }
    if (!result || result.deleted !== true) {
      showNotice("ลบห้องแชทไม่สำเร็จ: ไม่ทราบสาเหตุ");
      await renderSessionList();
      return;
    }
    stopAllJobPollers();
    stopAttachPoll();
    sessionEpoch++;
    clearStoredActiveAssistantSession(currentProfile(), id);
    if (session && String(session.id || "") === String(id)) {
      await loadSessions();   // active deleted: newest remaining, or fresh when none
    } else {
      await renderSessionList();
    }
  }

  // Two-click clear of the current session's messages. Clearing also resets
  // draftPrompt + imageContext (documented choice): a wiped conversation must
  // not leak a stale draft or stale image context into what follows it.
  let clearArmed = false;
  let clearArmedTimer = 0;

  function setClearArmed(armed) {
    clearArmed = armed;
    const btn = byId("assistantClear");
    if (btn) btn.textContent = armed ? "แน่ใจ? ล้างแชทนี้" : "ล้างบทสนทนานี้";
    const top = byId("assistantClearTop");
    if (top) {
      top.textContent = armed ? "❓" : "🗑";
      top.setAttribute("aria-label", armed ? "แน่ใจ? ล้างแชทนี้" : "ล้างบทสนทนานี้");
      top.setAttribute("title", armed ? "แน่ใจ? ล้างแชทนี้" : "ล้างบทสนทนานี้");
    }
  }

  async function clearCurrentSession() {
    if (!session || !session.id) return;
    if (!clearArmed) {
      setClearArmed(true);
      if (typeof setTimeout === "function") {
        if (clearArmedTimer && typeof clearTimeout === "function") {
          try { clearTimeout(clearArmedTimer); } catch (_) { /* noop */ }
        }
        clearArmedTimer = setTimeout(() => { setClearArmed(false); }, DELETE_ARM_MS);
      }
      return;
    }
    setClearArmed(false);
    if (clearArmedTimer && typeof clearTimeout === "function") {
      try { clearTimeout(clearArmedTimer); } catch (_) { /* noop */ }
    }
    clearArmedTimer = 0;
    stopAllJobPollers();
    stopAttachPoll();
    sessionEpoch++;
    pendingFile = null;
    pendingRefFile = null;
    attachRefFresh = false;
    const refAttachClear = byId("assistantRefAttach");
    if (refAttachClear) refAttachClear.value = "";
    updateRefChip();
    clearPendingImageStash();   // cleared conversation has nothing to resume
    hideCaptionLoading();
    session.messages = [];
    session.draftPrompt = "";
    session.imageContext = [];
    render(session.messages);
    try { await persist(); showNotice("ล้างบทสนทนาแล้ว"); }
    catch (error) { showNotice("ล้างบทสนทนาไม่สำเร็จ: " + errorText(error)); }
    await renderSessionList();
  }

  async function openSession(id) {
    if (!id) return false;
    replyTargetId = null;   // session switching clears reply target
    stopAllJobPollers();   // stale pollers never follow into another session
    stopAttachPoll();
    sessionEpoch++;
    renderQuoteBar();
    closeSidebar();
    session = await requestJson("/api/assistant-chats/" + encodeURIComponent(id));
    session.messages = Array.isArray(session.messages) ? session.messages : [];
    session.imageContext = Array.isArray(session.imageContext) ? session.imageContext : [];
    session.draftPrompt = session.draftPrompt || "";
    if (session.owner && normalizeProfile(session.owner) !== normalizeProfile(currentProfile())) {
      // Defense in depth: never adopt another profile's session.
      showNotice("เปิดบทสนทนาไม่สำเร็จ: ไม่ใช่ของโปรไฟล์นี้");
      await renderSessionList();
      return false;
    }
    render(session.messages);
    updateAssistantQueuePill();
    resumeUnsettledJobs();   // restore keeps tracking unfinished generations
    rememberActiveAssistantSession(currentProfile(), session.id);
    await renderSessionList();
    return true;
  }

  async function createSession() {
    replyTargetId = null;   // new session clears reply target
    stopAllJobPollers();
    stopAttachPoll();
    sessionEpoch++;
    renderQuoteBar();
    session = await requestJson("/api/assistant-chats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profile: currentProfile(), title: ASSISTANT_DEFAULT_TITLE }),
    });
    session.messages = [];
    session.imageContext = session.imageContext || [];
    session.draftPrompt = session.draftPrompt || "";
    render(session.messages);
    updateAssistantQueuePill();
    closeSidebar();
    rememberActiveAssistantSession(currentProfile(), session.id);
    await renderSessionList();
  }

  async function loadSessions() {
    let sessions = [];
    try {
      const data = await requestJson("/api/assistant-chats?profile=" + encodeURIComponent(currentProfile()));
      sessions = Array.isArray(data.sessions) ? data.sessions : [];
    } catch (_) { sessions = []; }
    sessions = sessions.slice().sort((a, b) =>
      String(b.createdAt || "").localeCompare(String(a.createdAt || "")) ||
      String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    if (sessions.length) {
      const storedId = readStoredActiveAssistantSession(currentProfile());
      const target = storedId && sessions.some((s) => s && s.id === storedId)
        ? storedId : sessions[0].id;
      await openSession(target);
    } else await createSession();
  }

  // Profile switch like /chat: normalize, carry history via claim-owner, reload.
  async function applyAssistantProfile() {
    const input = byId("assistantProfileName");
    const requested = normalizeProfile(input ? input.value : profileName);
    if (input) input.value = requested;
    const oldProfile = normalizeProfile(profileName);
    try {
      if (root && root.localStorage) root.localStorage.setItem(ASSISTANT_PROFILE_KEY, requested);
    } catch (_) { /* storage disabled */ }
    profileName = requested;
    writeStored("figurineProfile", requested);
    // Claim history when naming an unnamed profile or moving to an empty one.
    if (requested !== oldProfile) {
      try {
        let targetList = [];
        let listOk = false;
        try {
          const data = await requestJson("/api/assistant-chats?profile=" + encodeURIComponent(requested));
          targetList = Array.isArray(data.sessions) ? data.sessions : [];
          listOk = true;
        } catch (_) { listOk = false; }
        const hasRealHistory = (s) => s && (String(s.title || "") !== ASSISTANT_DEFAULT_TITLE || Number(s.messageCount || 0) > 0 || (Array.isArray(s.messages) && s.messages.length > 0));
        let shouldClaim = false;
        if (oldProfile === "") shouldClaim = requested !== "" && listOk && !targetList.some(hasRealHistory);
        else shouldClaim = listOk && targetList.length === 0;
        if (shouldClaim) {
          try {
            const result = await requestJson("/api/assistant-chats/claim-owner", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ from: oldProfile, to: requested }),
            });
            if (result && Number(result.moved) > 0) showNotice("ย้ายประวัติบทสนทนามาแล้ว " + result.moved + " รายการ");
          } catch (_) { /* proceed with the switch anyway */ }
        }
      } catch (_) { /* never strand the switch */ }
    }
    await loadSessions();
    const latest = byId("assistantProfileName");
    if (latest) latest.value = profileName;
    return true;
  }

  function loadPresets() {
    return requestJson("/api/presets").then((data) => {
      presets = Array.isArray(data.presets) ? data.presets : [];
      const picker = byId("assistantModel");
      if (!picker || typeof picker.replaceChildren !== "function") return;
      picker.replaceChildren();
      const usable = presets.filter((p) => p && !p.unsupported && p.downloaded !== false && p.workflow && p.mediaType !== "model3d");
      for (const preset of usable) {
        const option = doc.createElement("option");
        option.value = preset.id;
        option.textContent = preset.name || preset.id;
        picker.appendChild(option);
      }
      const preferred = ["qwen-image-21-edit-bf16", "flux-kontext", "krea2-turbo", "flux2-klein-4b", "sdxl"];
      const value = (session && session.presetId) || preferred.find((id) => usable.some((p) => p.id === id)) || (usable[0] && usable[0].id) || "";
      if (value) picker.value = value;
    }).catch(() => { /* generation can still report preset errors on send */ });
  }

  function appendMessage(role, text, extra) {
    const message = Object.assign({ id: newId(), role, text: String(text || ""), createdAt: Date.now() }, extra || {});
    session.messages.push(message);
    render(session.messages);
    return message;
  }

  // Attach image caption loading indicator: spinner + elapsed seconds.
  // Stays visible through caption ("กำลังอ่านภาพ...") and background draft
  // ("กำลังเตรียม prompt...") phases. Timers are guarded so VM tests (no
  // setInterval) still toggle visibility.
  let captionTimer = null;
  let captionStart = 0;
  let pendingActive = false;   // skeleton bubble shown while work is in flight
  let pendingLabel = "";
  let pendingNode = null;   // transient skeleton bubble (never in session.messages)
  // Multiple flows can hold the bubble at once (attach batch vs chat reply):
  // each shows with its own reason and only the last release hides it.
  const pendingReasons = new Set();
  // NOTE: fake-DOM harnesses do not maintain parentElement, so liveness is
  // managed explicitly (render()/hide null it) — never inferred from parents.
  function pendingBubble() { return pendingNode; }
  let pendingThumbUrl = "";   // dataURL thumbnail of the attached file
  // Re-show without touching holds (used by render() re-renders).
  function revealPendingBubble() {
    if (pendingReasons.size === 0) return;
    pendingActive = true;
    const host = byId("assistantMessages");
    if (!doc || !host || typeof host.appendChild !== "function") return;
    let node = pendingBubble();
    if (!node) {
      node = doc.createElement("div");
      node.className = "assistantMsg assistant";
      if (typeof node.setAttribute === "function") node.setAttribute("id", "assistantPendingBubble");
      try { node.id = "assistantPendingBubble"; } catch (_) { /* noop */ }
      host.appendChild(node);
      pendingNode = node;
      for (let i = 0; i < 3; i++) {
        const line = doc.createElement("span");
        line.className = "assistantSkeletonLine";
        node.appendChild(line);
      }
      const lab = doc.createElement("div");
      lab.className = "assistantPendingLabel";
      node.appendChild(lab);
    }
    // The thumbnail is made asynchronously and usually arrives after the
    // bubble is already on screen: add it once (first child), then never again.
    if (pendingThumbUrl && !pendingNodeHasThumb(node)) {
      try {
        const thumb = doc.createElement("img");
        thumb.className = "assistantPendingThumb";
        thumb.alt = "";
        thumb.src = pendingThumbUrl;
        if (typeof node.insertBefore === "function") node.insertBefore(thumb, node.firstChild || null);
        else if (Array.isArray(node.children)) { node.children.unshift(thumb); try { thumb.parentElement = node; } catch (_) {} }
        else if (typeof node.appendChild === "function") node.appendChild(thumb);
      } catch (_) { /* thumbnail is best-effort */ }
    }
    updatePendingLabel(pendingLabel);
  }
  function showPendingBubble(label, reason) {
    pendingReasons.add(reason || "attach");
    pendingActive = true;
    pendingLabel = String(label || "");
    revealPendingBubble();
    updatePendingLabel(pendingLabel);
  }
  function pendingNodeHasThumb(node) {
    if (!node) return false;
    const kids = node.children ? Array.from(node.children) : [];
    return kids.some((c) => String(c.className || "").split(/\s+/).includes("assistantPendingThumb")) ||
      (typeof node.querySelector === "function" && !!node.querySelector(".assistantPendingThumb"));
  }
  function updatePendingLabel(label) {
    pendingLabel = String(label == null ? pendingLabel : label);
    const node = pendingBubble();
    if (!node) return;
    const kids = node.children ? Array.from(node.children) : [];
    const lab = kids.find((c) => String(c.className || "").split(/\s+/).includes("assistantPendingLabel"))
      || (typeof node.querySelector === "function" ? node.querySelector(".assistantPendingLabel") : null);
    if (lab) lab.textContent = pendingLabel;
  }
  function hidePendingBubble(reason) {
    // Reason-counted: one flow hiding must not kill another flow's bubble.
    // Called without a reason = force-hide (legacy attach paths).
    if (reason) {
      pendingReasons.delete(reason);
      if (pendingReasons.size > 0) return;
    } else {
      pendingReasons.clear();
    }
    pendingActive = false;
    pendingLabel = "";
    pendingThumbUrl = "";
    const node = pendingNode;
    pendingNode = null;
    if (node && node.parentElement && typeof node.parentElement.removeChild === "function") {
      try { node.parentElement.removeChild(node); } catch (_) { /* noop */ }
    }
  }
  let loadingPhase = "caption";
  function loadingLabel() { return loadingPhase === "draft" ? "กำลังเตรียม prompt... " : "กำลังอ่านภาพ... "; }
  function tickLoadingText() {
    if (!pendingReasons.has("attach")) return;   // chat-only wait keeps its own label
    const s = Math.max(0, Math.round((Date.now() - captionStart) / 1000));
    updatePendingLabel(loadingLabel() + s + "วิ");
  }
  function startLoadingTimer() {
    if (captionTimer !== null || typeof setInterval !== "function") return;
    captionTimer = setInterval(tickLoadingText, 1000);
  }
  function showCaptionLoading() {
    if (captionTimer !== null && typeof clearInterval === "function") {
      try { clearInterval(captionTimer); } catch (_) { /* noop */ }
    }
    captionTimer = null;
    hidePendingBubble("attach");   // reset only the attach hold, never the chat hold
    loadingPhase = "caption";
    captionStart = Date.now();
    startLoadingTimer();
    showPendingBubble("กำลังอ่านภาพ...");
  }
  function showDraftLoading() {
    loadingPhase = "draft";
    captionStart = Date.now();
    startLoadingTimer();
    showPendingBubble("กำลังเตรียม prompt...");
  }
  function hideCaptionLoading() {
    if (captionTimer !== null && typeof clearInterval === "function") {
      try { clearInterval(captionTimer); } catch (_) { /* noop */ }
    }
    captionTimer = null;
    hidePendingBubble("attach");
  }

  async function captionFile(file) {
    if (!file) return "";
    const key = await sha256(file);
    if (imageCaptionCache.has(key)) return imageCaptionCache.get(key);
    if (captionInFlight.has(key)) return captionInFlight.get(key);
    const promise = (async () => {
      const form = new FormData();
      form.append("image", file, file.name ? String(file.name) : "assistant-image.png");
      const result = await requestJson("/api/caption", { method: "POST", body: form });
      const caption = String(result && result.text ? result.text : "").trim();
      if (!caption) throw new Error("caption empty");
      imageCaptionCache.set(key, caption);   // per file hash; retries do not re-caption
      return caption;
    })();
    captionInFlight.set(key, promise);
    try { return await promise; } finally { captionInFlight.delete(key); }
  }

  function imageContextLine(caption) { return "ผู้ใช้อัปโหลดรูป: " + String(caption || "").trim(); }

  // ---- Server-side batch attach (close the page anytime) ----------------
  // The client only uploads once, then polls the session until the server
  // posts the draft message (or reports attachError). Caption + draft run
  // server-side, so reloads/closed tabs never kill the work; the poll
  // resumes from the persisted pendingAttach after a refresh.
  const ATTACH_POLL_MS = 3000;
  const ATTACH_TIMEOUT_MS = 10 * 60 * 1000;
  const ATTACH_STALE_MS = 5 * 60 * 1000;   // older pending work is treated as dead
  let attachPoll = null;   // {attachId, sessionId, startedAt, timer, file, reuploaded, ...flags}

  function stopAttachPoll() {
    if (attachPoll && attachPoll.timer && typeof clearTimeout === "function") {
      try { clearTimeout(attachPoll.timer); } catch (_) { /* noop */ }
    }
    attachPoll = null;
  }

  function scheduleAttachPoll() {
    const rec = attachPoll;
    if (!rec || typeof setTimeout !== "function") return;
    try {
      rec.timer = setTimeout(() => { void attachPollLoop().catch(() => {}); }, ATTACH_POLL_MS);
    } catch (_) { /* single poll already ran; loop simply stops */ }
  }

  // Merge the server session into local state; true when anything changed.
  function mergeServerSession(fresh) {
    if (!fresh || session && String(fresh.id || "") !== String(session.id || "")) return false;
    let changed = false;
    try {
      if (Array.isArray(fresh.messages) && JSON.stringify(fresh.messages) !== JSON.stringify(session.messages || [])) {
        session.messages = fresh.messages; changed = true;
      }
      if (typeof fresh.draftPrompt === "string" && fresh.draftPrompt !== (session.draftPrompt || "")) {
        session.draftPrompt = fresh.draftPrompt; changed = true;
      }
      if (Array.isArray(fresh.imageContext) && JSON.stringify(fresh.imageContext) !== JSON.stringify(session.imageContext || [])) {
        session.imageContext = fresh.imageContext; changed = true;
      }
    } catch (_) { /* compare failed; render anyway */ changed = true; }
    session.pendingAttach = fresh.pendingAttach || null;
    session.attachError = typeof fresh.attachError === "string" ? fresh.attachError : "";
    return changed;
  }

  async function pollAttachOnce() {
    const rec = attachPoll;
    if (!rec || !session || String(session.id || "") !== String(rec.sessionId)) return "stopped";
    let fresh = null;
    try {
      fresh = await requestJson("/api/assistant-chats/" + encodeURIComponent(String(rec.sessionId)));
    } catch (_) { return "retry"; }   // transient; keep polling until the timeout
    if (!fresh || String(fresh.id || "") !== String(rec.sessionId)) return "stopped";
    if (mergeServerSession(fresh)) render(session.messages);
    const draftMsg = (session.messages || []).find((m) => m && String(m.attachId || "") === String(rec.attachId) && m.draftSnapshot);
    if (draftMsg) {
      if (!rec.readyNoticed) { rec.readyNoticed = true; showNotice("เตรียม prompt แล้ว พิมพ์เจนเลยเพื่อสร้าง"); }
      attachFresh = false;   // file fulfilled its purpose; later text sends are chat, not re-uploads
      hideCaptionLoading();
      render(session.messages);
      return "done";
    }
    if (session.attachError && !rec.errorShown) {
      rec.errorShown = true;
      showNotice(session.attachError);
      hideCaptionLoading();
      render(session.messages);
      return "stopped";
    }
    const pending = session.pendingAttach;
    if (pending && String(pending.attachId || "") === String(rec.attachId)) rec.sawPending = true;
    if (!pending || String(pending.attachId || "") !== String(rec.attachId)) {
      // A record we previously saw vanished mid-flight: re-upload once under
      // the same id; a record never seen means nothing to recover, stop.
      if (rec.file && rec.sawPending && !rec.reuploaded) {
        rec.reuploaded = true;
        void uploadAttachFile(rec.file, rec.attachId).catch(() => {});
        return "retry";
      }
      if (!rec.lostNoticed) { rec.lostNoticed = true; showNotice("ไม่พบงานที่อัปโหลด ลองแนบภาพอีกครั้งครับ"); }
      hideCaptionLoading();
      render(session.messages);
      return "stopped";
    }
    loadingPhase = pending.phase === "draft" ? "draft" : "caption";
    // Refresh the phase label only while the skeleton is up (a send may
    // have dismissed it; the poll keeps working silently either way).
    if (pendingActive) { pendingLabel = loadingLabel() + "…"; updatePendingLabel(pendingLabel); }
    return "retry";
  }

  async function attachPollLoop() {
    const rec = attachPoll;
    if (!rec) return;
    if (!session || String(session.id || "") !== String(rec.sessionId)) { if (attachPoll === rec) stopAttachPoll(); return; }
    if (Date.now() - rec.startedAt > ATTACH_TIMEOUT_MS) {
      if (attachPoll === rec) stopAttachPoll();
      hideCaptionLoading();
      showNotice("หมดเวลารอผล ลองแนบภาพอีกครั้งครับ");
      render(session.messages);
      return;
    }
    let outcome = "retry";
    try { outcome = await pollAttachOnce(); } catch (_) { outcome = "retry"; }
    if (outcome === "retry" && attachPoll === rec && session && String(session.id || "") === String(rec.sessionId)) {
      scheduleAttachPoll();
    } else if (attachPoll === rec) {
      stopAttachPoll();
    }
  }

  function startAttachPoll(attachId, file) {
    stopAttachPoll();
    if (!session || !session.id) return;
    attachPoll = { attachId: String(attachId), sessionId: session.id, startedAt: Date.now(), timer: 0, file: file || null, reuploaded: false };
    void pollAttachOnce().catch(() => {});
    scheduleAttachPoll();
  }

  async function uploadAttachFile(file, attachId) {
    const form = new FormData();
    form.append("image", file, (file && file.name) || "assistant-image.png");
    form.append("clientAttachId", String(attachId));
    const result = await requestJson("/api/assistant-chats/" + encodeURIComponent(session.id) + "/attach", { method: "POST", body: form });
    if (!result || (!result.accepted && !result.duplicate)) throw new Error("upload rejected");
    return result;
  }

  // Outfit reference slot chip: minimal equivalent of the chat attach
  // preview — shows the picked reference file name so the second slot is
  // visibly armed. Null-guarded for VM harnesses without the element.
  function updateRefChip() {
    const chip = byId("assistantRefAttachChip");
    if (!chip) return;
    const name = pendingRefFile && pendingRefFile.name ? String(pendingRefFile.name) : "";
    try {
      chip.textContent = name ? "ชุดอ้างอิง: " + name : "";
      chip.hidden = !name;
    } catch (_) { /* noop */ }
  }

  // Shared attach entry: picker change funnels here — thumbnail + skeleton
  // immediately, one POST, then the poll loop tracks the server batch job.
  function beginAttachCaption(file) {
    if (!file || !session || !session.id) { hideCaptionLoading(); return; }
    stopAttachPoll();
    pendingFile = file;
    attachFresh = true;   // fresh user intent to use this image on send
    pendingThumbUrl = "";
    stashFile(file);   // reload survival; quota failures silently skip resume
    stashPendingImage({ attachId: "" });
    // Thumbnail first (fast, local): the skeleton shows the small image
    // immediately, then the server batch job streams the draft behind it.
    makeThumbDataUrl(file, 320).then((url) => {
      if (url && file === pendingFile) {
        pendingThumbUrl = url;
        stashPendingImage({ thumbUrl: url });
        if (pendingReasons.has("attach")) showPendingBubble(pendingLabel);
      }
    }).catch(() => {});
    loadingPhase = "caption";
    showCaptionLoading();
    showNotice("กำลังอัปโหลดภาพ...");
    const attachId = newId();
    stashPendingImage({ attachId });
    uploadAttachFile(file, attachId).then((result) => {
      if (!result || (!result.accepted && !result.duplicate)) throw new Error("upload rejected");
      showNotice("กำลังอ่านภาพ...");
      startAttachPoll(attachId, file);
    }).catch((error) => {
      const msg = String((error && error.message) || "");
      hideCaptionLoading();
      if (/busy/i.test(msg)) {
        showNotice("กำลังอ่านภาพอยู่แล้ว");
        // Another attach is in flight server-side; discover it and follow
        // its outcome instead of uploading again (no retry storm).
        void (async () => {
          try {
            const fresh = await requestJson("/api/assistant-chats/" + encodeURIComponent(session.id));
            if (fresh && fresh.pendingAttach && fresh.pendingAttach.attachId) {
              mergeServerSession(fresh);
              render(session.messages);
              startAttachPoll(String(fresh.pendingAttach.attachId), file);
            }
          } catch (_) { /* poll loop was never started; nothing to follow */ }
        })();
        return;
      }
      showNotice("แนบภาพไม่สำเร็จ: " + errorText(error));
    });
  }

  // A preset counts as pickable only when its models are actually on disk
  // (`downloaded !== false`; the flag is absent in old stubs/tests, which
  // stay usable). Otherwise a missing-models preset (e.g. ernie-image)
  // sails through to a ComfyUI 400 value_not_in_list.
  function isPresetRunnable(p) {
    return !!p && !p.unsupported && p.downloaded !== false && !!p.workflow;
  }

  function pickEditPreset() {
    const current = presets.find((p) => p && p.id === selectedPresetId());
    if (current && current.category === "edit-images" && isPresetRunnable(current)) return current;
    return presets.find((p) => p && p.category === "edit-images" && isPresetRunnable(p)) || current || null;
  }

  function pickCreatePreset() {
    const current = presets.find((p) => p && p.id === selectedPresetId());
    if (current && current.category !== "edit-images" && isPresetRunnable(current)) return current;
    return presets.find((p) => p && p.category === "create-images" && isPresetRunnable(p)) || current || null;
  }

  async function createJob(prompt, file, forceImage, replyToId, refFile = null) {
    const sessionId = session && session.id;
    const sourceMarker = { source: "assistant", sourceChannel: "assistant", assistant: true, sessionId };
    const resolution = selectedResolution();
    const imageFile = file || pendingFile;   // current image; session image-context retains prior captions
    // Outfit reference rides only with a main image (Task 2 `refImage` field).
    // Explicit parameter only: never fall back to the pendingRefFile global,
    // so a stale reference from an earlier Gen cannot ride along uninvited.
    const refImageFile = refFile || null;
    const replyExtra = replyToId ? { replyTo: String(replyToId) } : {};
    if (forceImage || file || imageFile) {
      const preset = pickEditPreset();
      if (!preset || !isPresetRunnable(preset)) throw new Error("ไม่พบโมเดลแก้ภาพที่พร้อมใช้ (ไฟล์โมเดลยังไม่ครบ)");
      const form = new FormData();
      form.append("fullBody", imageFile, (imageFile && imageFile.name) || "assistant-image.png");
      if (imageFile && refImageFile) {
        form.append("refImage", refImageFile, (refImageFile && refImageFile.name) || "assistant-ref-image.png");
      }
      form.append("presetId", preset.id);
      form.append("params", JSON.stringify(Object.assign({}, sourceMarker, { prompt, resolution })));
      const result = await requestJson("/api/generate-edit", { method: "POST", body: form });
      // The prompt itself already lives in the draft code box — the
      // start notice names nothing to avoid repeating it on every gen.
      appendMessage("assistant", "เริ่มสร้างภาพแล้ว 🎨", Object.assign({ jobId: result.id || result.jobId || "", source: "assistant" }, replyExtra));
      const createdId = String((result && (result.id || result.jobId)) || "");
      if (createdId) { const created = findJobMessage(createdId); if (created) trackJob(created); }
      return result;
    }
    const preset = pickCreatePreset();
    if (!preset || !isPresetRunnable(preset)) throw new Error("ไม่พบโมเดลสร้างภาพที่พร้อมใช้ (ไฟล์โมเดลยังไม่ครบ)");
    const result = await requestJson("/api/generate-image", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({}, sourceMarker, {
        presetId: preset.id,
        prompt,
        inputImage: null,
        resolution,
        safetyCheck: 0,
        engine: "xpu",
      })),
    });
    // The prompt itself already lives in the draft code box — the
    // start notice names nothing to avoid repeating it on every gen.
    appendMessage("assistant", "เริ่มสร้างภาพแล้ว 🎨", Object.assign({ jobId: result.id || result.jobId || "", source: "assistant" }, replyExtra));
    const createdId = String((result && (result.id || result.jobId)) || "");
    if (createdId) { const created = findJobMessage(createdId); if (created) trackJob(created); }
    return result;
  }

  // Shared generation core: typed gen commands and the Gen button funnel
  // here, so both produce the identical createJob payload shape. Failures
  // surface as a notice and resolve null; never throws into callers.
  // Retry clearing: generating after a failed job is the assistant's retry.
  // A stuck prompt can hold XPU memory, but a global interrupt would also
  // kill another running job: when the queue is busy, notify and skip the
  // clear (never murder it) and still create the job. Fresh generations
  // (no failed job) never stop anything.
  function latestJobFailed() {
    const list = session && Array.isArray(session.messages) ? session.messages : [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (m && m.jobId) return String(m.jobStatus || "") === "failed";
    }
    return false;
  }

  async function maybeClearStuckPrompt() {
    if (!latestJobFailed()) return;
    let running = 0;
    try {
      const stats = await requestJson("/api/jobs/queue");
      running = Number(stats && stats.running) || 0;
    } catch (_) { running = 0; }
    if (running > 0) {
      showNotice("มีงานอื่นกำลังรันอยู่ — ข้ามการเคลียร์แรมแล้วส่งคำขอต่อเลย");
      return;
    }
    try {
      await requestJson("/api/comfy/stop", { method: "POST" });
    } catch (_) { /* stop is best-effort */ }
  }

  // Reply-to-image as generation source: a reply to a generated image
  // carries that image into the edit route (otherwise an edit-intent reply
  // would fire a sourceless text-to-image run). Targets without retrievable
  // bytes (plain text, user uploads) resolve null, silently.
  async function resolveReplyImageFile(target) {
    try {
      const jobId = target && target.jobId ? String(target.jobId) : "";
      const url = (target && target.imageUrl)
        || (jobId ? "/api/jobs/" + encodeURIComponent(jobId) + "/image" : null);
      if (!url) return null;
      const response = await fetch(String(url));
      if (!response || response.ok === false) throw new Error("fetch failed");
      const buf = await response.arrayBuffer();
      if (!buf || !buf.byteLength) throw new Error("empty image");
      return new File([buf], "reply-image.png", { type: "image/png" });
    } catch (_) {
      showNotice("ดึงรูปที่อ้างอิงไม่สำเร็จ ส่งต่อแบบไม่มีรูปอ้างอิง");
      return null;
    }
  }

  // The reply behind the latest failed generation job, so a re-press
  // (Gen button or typed gen) reuses the same reference image without
  // needing a live quote. Only the latest terminal job decides: a success
  // or a newer reply-less failure clears the reuse.
  function failedJobReplyTarget() {
    const list = session && Array.isArray(session.messages) ? session.messages : [];
    for (let i = list.length - 1; i >= 0; i--) {
      const m = list[i];
      if (!m || !m.jobId) continue;
      const st = String(m.jobStatus || "");
      if (st !== "failed" && st !== "done") continue;
      if (st === "failed" && m.replyTo) {
        return list.find((x) => x && String(x.id || "") === String(m.replyTo)) || null;
      }
      return null;
    }
    return null;
  }

  function startGenerationJob(generatedPrompt, file, forceImage, replyToId, refFile) {
    return maybeClearStuckPrompt().then(() => createJob(generatedPrompt, file, forceImage, replyToId, refFile || null))
      .catch((error) => { showNotice("สร้างภาพไม่สำเร็จ: " + errorText(error)); return null; });
  }

  // Gen button path: run generation with the LATEST session draft (draft +
  // current attachment per planSend generate rules). No draft -> notice only.
  // Double-tap guard: the Gen button locks from the first press until the
  // generation actually starts, so one press can never queue two jobs.
  // Plain property (not per-session): any in-flight Gen start blocks another.
  let genStartInFlight = false;

  function syncGenButtons() {
    if (!doc || typeof doc.querySelectorAll !== "function") return;
    try {
      const nodes = doc.querySelectorAll(".assistantGenButton");
      const list = nodes ? Array.from(nodes) : [];
      for (const btn of list) {
        try { btn.disabled = genStartInFlight; } catch (_) { /* noop */ }
      }
    } catch (_) { /* fake-DOM best effort */ }
  }

  async function generateFromDraft(file, refFile) {
    if (!session) return;
    const draft = String(session.draftPrompt || "").trim();
    if (!draft) { showNotice("ยังไม่มี prompt สำหรับสร้างภาพ — พิมพ์อธิบายหรือแนบรูปก่อนครับ"); return; }
    showNotice("");
    attachFresh = false;   // the picked file is consumed by this explicit generation
    attachRefFresh = false;   // the picked reference is consumed alongside it
    pendingRefFile = null;   // consumed like send(): no stale ref rides the next Gen
    updateRefChip();
    showPendingBubble("กำลังประมวลผล...", "chat");
    try {
      // A Gen press while quoting a generated image edits THAT image when
      // nothing was freshly attached (an explicit attachment always wins).
      // With no live quote, the latest failed job's own reply reference is
      // reused so a re-press retries with the same image.
      let genFile = file || null;
      let genReplyTarget = null;
      if (!genFile && replyTargetId && session) {
        const list = session.messages || [];
        genReplyTarget = list.find((m) => m && String(m.id || "") === String(replyTargetId)) || null;
      }
      if (!genFile && !genReplyTarget) genReplyTarget = failedJobReplyTarget();
      // Reference without a main image is not a job: ask for the main slot.
      if (!genFile && !genReplyTarget && refFile) {
        showNotice("กรุณาแนบรูปหลักก่อน");
        return;
      }
      const genReplyId = genReplyTarget ? String(genReplyTarget.id || "") : "";
      if (!genFile && genReplyTarget) genFile = await resolveReplyImageFile(genReplyTarget);
      // The reference rides only when a main image is also present.
      const effectiveRef = genFile ? (refFile || null) : null;
      await startGenerationJob(draft, genFile, !!genFile, genReplyId, effectiveRef);
    } finally {
      hidePendingBubble("chat");
    }
    try { await persist(); } catch (error) { showNotice("บันทึกแชทไม่สำเร็จ: " + errorText(error)); }
    await renderSessionList();
  }

  function onGenButtonClick() {
    if (genStartInFlight) return;   // second tap while the first start is queued
    genStartInFlight = true;
    syncGenButtons();
    const attach = byId("assistantAttach");
    const file = pendingFile || (attach && attach.files && attach.files[0]) || null;
    const refAttach = byId("assistantRefAttach");
    const refFile = pendingRefFile || (refAttach && refAttach.files && refAttach.files[0]) || null;
    const done = () => { genStartInFlight = false; syncGenButtons(); };
    creationChain = creationChain
      .then(() => generateFromDraft(file, refFile), () => generateFromDraft(file, refFile))
      .then(done, done)
      .catch(() => {});
  }

  async function send() {
    if (!session) return;
    const input = byId("assistantPrompt");
    const attach = byId("assistantAttach");
    const text = String((input && input.value) || "").trim();
    const file = pendingFile || (attach && attach.files && attach.files[0]) || null;
    pendingFile = file;
    const refAttach = byId("assistantRefAttach");
    const refFile = pendingRefFile || (refAttach && refAttach.files && refAttach.files[0]) || null;
    pendingRefFile = refFile;
    // A stale pendingFile from an earlier draft must not turn a text-only
    // follow-up into an image generate: only a freshly attached file counts.
    // Freshness is consumed only by a real send (picks below); an empty
    // submit leaves the attachment armed for the next send.
    const hasImage = !!file && attachFresh;
    const hasText = text.length > 0;
    if (!hasImage && !hasText) return;
    attachFresh = false;
    attachRefFresh = false;
    showNotice("");
    const replyTo = replyTargetId ? String(replyTargetId) : "";
    const replyTarget = replyTo
      ? (session.messages || []).find((m) => m && String(m.id || "") === replyTo) || null
      : null;
    // Quoting a draft bubble continues THAT snapshot; otherwise the latest
    // session draft (unchanged behavior for plain quotes and no quote).
    const draftBefore = (replyTarget && replyTarget.draftSnapshot)
      ? String(replyTarget.draftSnapshot)
      : (session.draftPrompt || "");
    const plan = planSend({ text, hasImage, hasText, draftPrompt: draftBefore });
    const quotedText = replyTarget ? String(replyTarget.text || "") : "";

    // Snapshot + clear composer; reply target clears only after a real send.
    if (input) input.value = "";
    pendingFile = null;
    pendingRefFile = null;
    clearPendingImageStash();   // file consumed by this send; nothing to resume
    hideCaptionLoading();
    if (attach) attach.value = "";
    if (refAttach) refAttach.value = "";
    updateRefChip();

    // A reply to a generated image supplies the edit source when nothing was
    // freshly attached (an explicit attachment always wins). With no live
    // quote, the latest failed job's own reply reference is reused so a
    // re-press retries with the same image. Resolved here so the user bubble
    // already reflects the image going in.
    let replyImageTarget = replyTarget;
    if (!file && !replyImageTarget) replyImageTarget = failedJobReplyTarget();
    const replyImageId = replyImageTarget ? String(replyImageTarget.id || "") : "";
    let replyImageFile = null;
    if (!file && replyImageTarget) replyImageFile = await resolveReplyImageFile(replyImageTarget);
    const sendHasImage = hasImage || !!replyImageFile;

    appendMessage(
      "user",
      text,
      Object.assign(
        sendHasImage ? { type: "image", fileName: ((file || replyImageFile) || {}).name || "" } : { type: "text" },
        replyTo ? { replyTo } : {},
      ),
    );
    replyTargetId = null;
    renderQuoteBar();

    const run = async () => {
      showPendingBubble("กำลังประมวลผล...", "chat");
      try {
      let imageContextForTurn = [];
      if (file || replyImageFile) {
        try {
          const caption = await captionFile(file || replyImageFile);   // per-file cache; send-time describe path
          const line = imageContextLine(caption);
          imageContextForTurn = [line];
          if (!session.imageContext) session.imageContext = [];
          session.imageContext.push(line);
          session.imageContext = session.imageContext.slice(-50);
        } catch (error) {
          showNotice("อ่านภาพไม่สำเร็จ: " + errorText(error));
        }
      }
      const priorImageContext = (session.imageContext || []).slice(0, -imageContextForTurn.length || undefined).slice(-12);
      const allImageContext = [...priorImageContext, ...imageContextForTurn].slice(-12);
      const historyForLlm = session.messages
        .filter((m) => m && (m.role === "user" || m.role === "assistant"))
        .slice(0, -1)   // current user added; current image context passed separately
        .slice(-30)
        .map((m) => ({ role: m.role, text: String(m.text || "") }));
      historyForLlm.push({ role: "user", text });

      let chatReplyText = "";
      const chatPromise = requestChatReply(session.id, historyForLlm, allImageContext, quotedText, draftBefore)
        .then((result) => { chatReplyText = String(result && result.text ? result.text : "").trim(); return chatReplyText; })
        .catch((error) => { showNotice("LLM ไม่พร้อม: " + errorText(error)); return ""; });

      let jobPromise = null;
      let generatedPrompt = "";
      if (plan.mode === "image-edit-generate") {
        let sentEnglish = await translateToEnglish(text);
        generatedPrompt = combineSentWithDraft(sentEnglish, draftBefore);
        // Main image present by plan; the outfit reference rides only alongside it.
        jobPromise = startGenerationJob(generatedPrompt, file, true, replyTo, refFile);
      } else if (plan.mode === "generate-draft") {
        generatedPrompt = draftBefore;
        const mainImage = file || replyImageFile;
        if (refFile && !mainImage) {
          showNotice("กรุณาแนบรูปหลักก่อน");
        } else {
          jobPromise = startGenerationJob(generatedPrompt, mainImage, false, replyImageId || replyTo, mainImage ? refFile : null);
        }
      } else if (replyImageFile && matchEditCommand(text)) {
        // Reply-to-image edit intent without a gen command: same edit
        // pipeline as image-edit-generate (translate + draft combine).
        let sentEnglish = await translateToEnglish(text);
        generatedPrompt = combineSentWithDraft(sentEnglish, draftBefore);
        jobPromise = startGenerationJob(generatedPrompt, replyImageFile, true, replyImageId || replyTo, refFile);
      }
      // `image-describe`, `chat`, `gen-no-draft`, image+text LLM observation:
      // chat-reply always runs; image+text generation above does NOT wait for LLM.

      const [replyResult] = await Promise.allSettled([chatPromise, jobPromise || Promise.resolve(null)]);
      const reply = replyResult.status === "fulfilled" ? replyResult.value : chatReplyText;
      if (reply) {
        const replyMessage = appendMessage("assistant", reply, { source: "assistant" });
        const extracted = extractPromptDraft(reply);
        if (extracted) {
          session.draftPrompt = extracted;   // last PROMPT in session; latest wins
          if (replyMessage) {
            replyMessage.hasDraft = true;   // Gen button anchor
            replyMessage.draftSnapshot = extracted;   // block shows the draft as stored for THIS bubble
          }
          render(session.messages);
        }
      }
      } finally {
        hidePendingBubble("chat");
      }
      await persist().catch((error) => showNotice("บันทึกแชทไม่สำเร็จ: " + errorText(error)));
      await renderSessionList();
    };

    // Keep sends in order per session; one failure never poisons later sends.
    creationChain = creationChain.then(run, run).catch(() => {});
    await creationChain;
  }

  function bind() {
    const form = byId("assistantComposer");
    if (form) form.addEventListener("submit", (event) => { event.preventDefault(); void send(); });
    // Best-effort flush when the page hides/closes: an unsaved bubble plus
    // a reload is exactly how content silently vanishes on flaky links.
    const flushOnHide = () => { try { void persist().catch(() => {}); } catch (_) { /* noop */ } };
    if (root && typeof root.addEventListener === "function") root.addEventListener("pagehide", flushOnHide);
    if (doc && typeof doc.addEventListener === "function") {
      doc.addEventListener("visibilitychange", () => {
        try {
          if (doc.visibilityState === "hidden") {
            stopTunnelHeartbeat();   // pause heartbeat while hidden
            void persist().catch(() => {});
          } else {
            startTunnelHeartbeat();   // resume heartbeat when visible again
            void pollTunnelHeartbeat().catch(() => {});   // immediate check, no 30s grey wait
          }
        } catch (_) { /* noop */ }
      });
    }
    renderTunnelBar();
    const tunnelCopy = byId("tunnelCopy");
    if (tunnelCopy && typeof tunnelCopy.addEventListener === "function") {
      tunnelCopy.addEventListener("click", () => {
        const origin = tunnelOrigin();
        if (origin) void copyTunnelLink(origin);
      });
    }
    const quoteCancel = byId("assistantQuoteCancel");
    if (quoteCancel) quoteCancel.addEventListener("click", (event) => {
      if (event && typeof event.preventDefault === "function") event.preventDefault();
      if (event && typeof event.stopPropagation === "function") event.stopPropagation();
      clearReplyTarget();
    });
    const attachButton = byId("assistantAttachButton");
    const attach = byId("assistantAttach");
    if (attachButton && attach) attachButton.addEventListener("click", () => attach.click());
    if (attach) attach.addEventListener("change", () => {
      pendingFile = attach.files ? (Array.from(attach.files)[0] || null) : null;
      if (pendingFile) beginAttachCaption(pendingFile);
      else hideCaptionLoading();
    });
    const refAttachButton = byId("assistantRefAttachButton");
    const refAttach = byId("assistantRefAttach");
    if (refAttachButton && refAttach) refAttachButton.addEventListener("click", () => refAttach.click());
    if (refAttach) refAttach.addEventListener("change", () => {
      pendingRefFile = refAttach.files ? (Array.from(refAttach.files)[0] || null) : null;
      attachRefFresh = !!pendingRefFile;
      updateRefChip();
      if (pendingRefFile) showNotice("แนบรูปชุดอ้างอิงแล้ว");
    });
    const newSession = byId("assistantNew");
    if (newSession) newSession.addEventListener("click", () => { void createSession(); });
    const newTop = byId("assistantNewTop");
    if (newTop) newTop.addEventListener("click", () => { void createSession(); });
    const clear = byId("assistantClear");
    if (clear) clear.addEventListener("click", () => { void clearCurrentSession(); });
    const clearTop = byId("assistantClearTop");
    if (clearTop) clearTop.addEventListener("click", () => { void clearCurrentSession(); });
    const toggle = byId("assistantSidebarToggle");
    if (toggle) toggle.addEventListener("click", () => { toggleSidebar(); });
    const backdrop = byId("assistantSidebarBackdrop");
    if (backdrop) backdrop.addEventListener("click", () => { closeSidebar(); });
    const profile = byId("assistantProfileName");
    if (profile) profile.addEventListener("change", () => { void applyAssistantProfile(); });
    const picker = byId("assistantModel");
    if (picker) picker.addEventListener("change", () => { void persist(); });
    const resolution = byId("assistantResolution");
    if (resolution) resolution.addEventListener("change", () => { void persist(); });
  }

  async function init() {
    const profile = byId("assistantProfileName");
    if (profile) profile.value = profileName;
    bind();
    startTunnelHeartbeat();
    void pollTunnelHeartbeat().catch(() => {});   // immediate first check, no 30s grey wait
    await Promise.all([loadPresets(), loadSessions()]);
    render(session ? session.messages : []);
    try { await resumeServerAttach(); } catch (_) { /* resume is best-effort */ }
    try { await healOrphanDraft(); } catch (_) { /* self-heal is best-effort */ }
    void main();
  }

  void init().catch((error) => showNotice("โหลดผู้ช่วยไม่สำเร็จ: " + errorText(error)));

  // Browser + VM tests may drive the real `send` core.
  if (root) root.AssistantChatSend = send;
  api.send = send;
})(typeof window !== "undefined" ? window : null, typeof document !== "undefined" ? document : null);
