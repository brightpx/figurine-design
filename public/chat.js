// public/chat.js — mobile chat renderer, grouped model picker and local history.
(function (root, doc) {
  "use strict";

  const STORAGE_KEY = "figurineChat";
  const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;
  const DEFAULT_NOTE = "แนบได้เฉพาะภาพ ขนาดไม่เกิน 15MB · ประมวลผลในเครื่อง";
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
  let pendingFile = null;
  let onSend = null;

  function byId(id) {
    return doc && typeof doc.getElementById === "function" ? doc.getElementById(id) : null;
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

  function isModelMessage(msg) {
    const type = String(msg.type || "").toLowerCase();
    return type === "model3d" || type === "model" || type === "glb" ||
      /\.glb(?:$|\?)/i.test(String(msg.imageUrl || ""));
  }

  function persist(list) {
    try {
      localStorage.setItem("figurineChat", JSON.stringify(Array.isArray(list) ? list : messages));
    } catch (_) {
      // Storage may be disabled or full; keep the in-memory conversation usable.
    }
  }

  function load() {
    try {
      const raw = localStorage.getItem("figurineChat");
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function createBubble(msg) {
    const el = doc.createElement("div");
    const role = String(msg.role || "assistant").toLowerCase();
    el.className = "chatBubble " + (role === "user" ? "chatBubble--user" : "chatBubble--assistant");
    el.setAttribute("data-role", role);
    if (msg.type) el.setAttribute("data-type", String(msg.type));
    if (msg.status) el.setAttribute("data-status", String(msg.status));

    if (typeof msg.text === "string" && msg.text.trim()) {
      const text = doc.createElement("p");
      text.className = "chatBubbleText";
      text.textContent = msg.text; // Thai text is data, never HTML.
      el.appendChild(text);
    }

    const url = safeUrl(msg.imageUrl);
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
        el.appendChild(img);
      }
    }

    if (msg.status) {
      const status = doc.createElement("span");
      status.className = "chatStatus";
      status.textContent = STATUS_TEXT[String(msg.status)] || String(msg.status);
      el.appendChild(status);
    }
    if (msg.error) {
      const error = doc.createElement("span");
      error.className = "chatError";
      error.textContent = String(msg.error);
      el.appendChild(error);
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
    return messages;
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

  function loadPresets() {
    const picker = byId("chatModelPicker");
    if (!picker || typeof fetch !== "function") return;

    const loading = doc.createElement("option");
    loading.value = "";
    loading.textContent = "กำลังโหลดโมเดล...";
    picker.appendChild(loading);

    fetch("/api/presets")
      .then((res) => {
        if (!res || !res.ok) throw new Error("preset fetch failed");
        return res.json();
      })
      .then((data) => {
        const presets = Array.isArray(data) ? data : (data && Array.isArray(data.presets) ? data.presets : []);
        // Register categories before any buildContext call depends on them.
        const groups = root.ChatContext && typeof root.ChatContext.groupPresets === "function"
          ? root.ChatContext.groupPresets(presets) : [];
        // Zero supported groups still needs the unsupported rows and their reasons.
        const previous = picker.value;
        const available = new Set();
        const groupsByName = new Map();
        const order = ["3D", "Image Gen", "Image Edit"];
        while (picker.firstChild) picker.removeChild(picker.firstChild);
        for (const group of groups) {
          const optgroup = doc.createElement("optgroup");
          optgroup.label = group.name;
          groupsByName.set(group.name, optgroup);
          for (const preset of group.presets) {
            const option = doc.createElement("option");
            option.value = preset.id;
            option.textContent = preset.name || preset.id;
            available.add(preset.id);
            optgroup.appendChild(option);
          }
          picker.appendChild(optgroup);
        }

        // Unsupported presets stay visible as non-selectable rows carrying their reason.
        const hiddenMediaTypes = new Set(["video", "audio", "chat"]);
        for (const preset of presets) {
          if (!preset || !preset.unsupported || !preset.unsupportedReason) continue;
          const mediaType = String(preset.mediaType || "").toLowerCase();
          if (hiddenMediaTypes.has(mediaType)) continue;
          let name = null;
          if (mediaType === "model3d") name = "3D";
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
      })
      .catch(() => {
        // Keep the loading option; an empty preset id is ignored by the composer.
      });
  }

  function refreshAttach(input) {
    const label = input && input.parentElement;
    if (!label || !label.classList) return;
    if (pendingFile) label.classList.add("hasImage");
    else label.classList.remove("hasImage");
  }

  function showNotice(text) {
    const note = doc && typeof doc.querySelector === "function" ? doc.querySelector(".chatNote") : null;
    if (!note) return;
    note.textContent = text;
    if (typeof setTimeout === "function") {
      setTimeout(() => { note.textContent = DEFAULT_NOTE; }, 3500);
    }
  }

  function submitComposer() {
    const input = byId("chatPrompt");
    if (!input) return;
    const text = String(input.value || "").trim();
    if (!text) return;

    const picker = byId("chatModelPicker");
    const resolution = byId("chatResolution");
    const file = pendingFile;
    const requested = Number(resolution ? resolution.value : 768);
    const msg = {
      id: newId(),
      role: "user",
      type: file ? "image" : "text",
      text,
      presetId: picker ? String(picker.value || "") : "",
      resolution: Number.isFinite(requested) ? requested : 768,
      createdAt: Date.now(),
    };
    if (file) msg.fileName = file.name;

    append(msg);
    input.value = "";
    pendingFile = null;
    const attach = byId("chatAttach");
    if (attach) {
      attach.value = "";
      refreshAttach(attach);
    }

    // Later tasks attach the generation pipeline here.
    const handler = typeof api.send === "function" ? api.send : onSend;
    if (typeof handler === "function") handler(msg, file);
  }

  function init() {
    const composer = byId("chatComposer");
    const input = byId("chatPrompt");
    const attach = byId("chatAttach");
    const sendButton = byId("chatSend");
    if (!composer || !input || !attach || !sendButton) return;

    render(load());
    loadPresets();

    attach.addEventListener("change", () => {
      const file = attach.files && attach.files[0] ? attach.files[0] : null;
      pendingFile = null;
      if (!file) {
        refreshAttach(attach);
        return;
      }
      if (!/^image\//i.test(String(file.type || ""))) {
        showNotice("แนบได้เฉพาะภาพ");
        attach.value = "";
        refreshAttach(attach);
        return;
      }
      if (Number(file.size) > MAX_UPLOAD_BYTES) {
        showNotice("ภาพมีขนาดเกิน 15MB");
        attach.value = "";
        refreshAttach(attach);
        return;
      }
      pendingFile = file;
      refreshAttach(attach);
    });

    input.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
      event.preventDefault();
      if (typeof composer.requestSubmit === "function") composer.requestSubmit();
      else submitComposer();
    });

    composer.addEventListener("submit", (event) => {
      event.preventDefault();
      submitComposer();
    });
  }

  const api = {
    render,
    append,
    persist,
    load,
    setSendHandler(fn) { onSend = typeof fn === "function" ? fn : null; },
    getMessages() { return messages.slice(); },
    getAttachment() { return pendingFile; },
  };
  if (root) root.ChatUI = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;

  init();
})(typeof window !== "undefined" ? window : null, typeof document !== "undefined" ? document : null);
