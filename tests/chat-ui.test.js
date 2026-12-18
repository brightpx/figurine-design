// tests/chat-ui.test.js — chat renderer, grouped picker, composer and local history
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const html = fs.readFileSync("public/chat.html", "utf8");
const css = fs.readFileSync("public/chat.css", "utf8");
const js = fs.readFileSync("public/chat.js", "utf8");

// Brief test, verbatim core: the client must parse and use the agreed hooks.
new Function(js); // must parse
assert.ok(html.includes("chatModelPicker") && html.includes("chatMessages"));
assert.ok(html.includes("chatTranslate"), "chat composer must expose a TH→EN translate button");
assert.ok(html.includes("chatAttachPreview") && js.includes("createObjectURL"),
  "selected gallery image must show a local thumbnail before sending");
assert.ok(html.includes("chatActiveNotice") && js.includes("updateActiveNotice"),
  "chat must warn the user while a generation job is still running");
assert.ok(!/send\.disabled\s*=\s*active/.test(js),
  "send button must not lock while a job is active — queue allows continuous sends");
assert.ok(js.includes("queueLabel"),
  "chat must render queue position via queueLabel");
assert.ok(/<button[^>]*id="chatAttachButton"/.test(html) &&
  /id="chatAttach"[^>]*type="file"[^>]*accept="image\/\*[^"]*"/.test(html),
  "bottom + must be a real button that opens the Android gallery");
// Multi-image batch upload
assert.ok(/id="chatAttach"[^>]*multiple/.test(html), "chatAttach input gains multiple");
assert.ok(html.includes('id="chatAttachStrip"'), "per-file pending strip #chatAttachStrip");
assert.ok(html.includes('id="chatBatchStrip"'), "batch status strip #chatBatchStrip");
// Retry-failed-in-batch
assert.ok(/\.chatBatchRetryAll\s*\{/.test(css), ".chatBatchRetryAll CSS");
assert.ok(/\.chatBatchDismiss\s*\{/.test(css), ".chatBatchDismiss CSS");
assert.ok(js.includes("retryAllFailedBatch") && js.includes("ลองอีกครั้งทุกภาพที่พลาด"), "bulk retry + label");
assert.ok(js.includes("attachButton.addEventListener"),
  "gallery button must explicitly call the hidden file input");
assert.ok(!/id="chatAttach"[^>]*hidden/.test(html) && css.includes("chatAttachInput"),
  "file input must be visually hidden rather than attribute-hidden for Android");
assert.ok(/chatClear[^>]*>[^<]*\+/.test(html) && /aria-label="แชทใหม่"/.test(html),
  "new-chat control must be a plus icon with an accessible label");
assert.ok(/chatTopRow[\s\S]*id="chatClear"/.test(html),
  "clear button must sit in the always-visible top row with the model picker");
assert.ok(!/\.chatClear\s*\{[^}]*position:\s*absolute/.test(css),
  "clear button must not reserve empty header space by absolute positioning");
assert.ok(js.includes("Gen จาก"), "finished images must be captioned with the generating model");
assert.ok(js.includes("chatBubbleDownload"), "finished images must have an explicit download link");
assert.ok(html.includes("chatLightbox") && js.includes("openImageViewer"),
  "tapping a chat image must open a full-screen viewer");
assert.ok(js.includes("loadSessions") && js.includes("activeSessionId"),
  "chat must load its saved sessions from the server on startup");
assert.ok(js.includes("copyText") && js.includes("คัดลอกข้อความแล้ว"),
  "tapping a chat message must copy its text");
assert.ok(/chatBubbleText[\s\S]*addEventListener\("click"[\s\S]*copyText/.test(js),
  "message text bubbles must wire the copy handler");
assert.ok(js.includes("presetStrength("), "dropdown options must append each model's standout description");
assert.ok(js.includes("/api/translate"), "chat translate button must call the translation endpoint");
assert.ok(js.includes("api.mymemory.translated.net/get") && js.includes("translateDirect"),
  "chat must fall back to browser-side MyMemory when the server providers fail");
assert.ok(js.includes('"/assistant"') && js.includes("ผู้ช่วย"),
  "chat dropdown must offer the assistant tab entry in a chat group");
assert.ok(js.includes("/api/chats?owner=") && /localStorage\.setItem\(PROFILE_KEY/.test(js) &&
  js.includes('PROFILE_KEY = "figurineProfile"'),
  "chat must persist sessions on the server and remember the chosen profile");
assert.ok(!js.includes('localStorage.setItem("figurineChat"'),
  "chat must not keep writing the legacy single-chat key");
assert.ok(js.includes("/api/presets") && js.includes("ChatContext.groupPresets"));
assert.ok(/max-width:\s*767px/.test(css));
const mobileCss = css.slice(css.indexOf("@media (max-width: 767px)"));
assert.ok(html.includes('id="chatSettingsToggle"') && html.includes('aria-expanded="false"'),
  "header settings must start collapsed behind an expand toggle");
assert.ok(html.includes('id="chatSettings"') && /id="chatSettings"[^>]*\bhidden\b/.test(html),
  "settings panel must be hidden by default");
assert.ok(html.indexOf('id="chatModelPicker"') < html.indexOf('id="chatSettings"'),
  "model picker stays outside the collapsible settings, always visible");
assert.ok(js.includes("chatSettingsToggle") && js.includes("aria-expanded"),
  "toggle must expand/collapse the settings panel");
assert.ok(/\.chatSettings\[hidden\][^}]*display:\s*none/.test(css),
  "collapsed settings panel must not take space");
assert.ok(/\.chatSettingRow[^}]*width:\s*100%/.test(mobileCss),
  "each setting must span a full row on mobile");
assert.ok(/chatModelStrength[\s\S]*text-overflow:\s*ellipsis/.test(mobileCss),
  "mobile model description must truncate instead of wrapping");
assert.ok(html.includes('<option value="1024" selected>'), "resolution must start at 1024 (SDXL native)");
const baseCss = css.slice(0, css.indexOf("@media"));
assert.ok(/html,\s*body[\s\S]*max-width:\s*100vw[\s\S]*overflow-x:\s*hidden/.test(baseCss),
  "page must never scroll horizontally");
assert.ok(/#chatApp[\s\S]*overflow-x:\s*hidden/.test(baseCss),
  "chat app shell must clip horizontal overflow");
assert.ok(js.includes("preventHorizontalScroll"),
  "chat must clamp its width on resize as a runtime guard");

// Additional pins from the brief / controller ruling.
for (const id of [
  "chatApp", "chatMessages", "chatModelPicker", "chatResolution",
  "chatComposer", "chatAttach", "chatAttachButton", "chatPrompt", "chatSend",
  "chatSettings", "chatSettingsToggle", "chatSteps",
]) {
  assert.ok(html.includes(`id="${id}"`), `chat shell must expose #${id}`);
}
assert.ok(html.includes('id="chatSteps"'), "chat must expose the Steps control");
assert.ok(/accept="image\/\*[^"]*"/.test(html), "attach must be images only");
for (const px of [512, 768, 1024, 1536]) {
  assert.ok(html.includes(`<option value="${px}"`), `resolution ${px} must be pinned`);
  assert.ok(html.includes('id="chatVividness"') && js.includes("vividness"),
    "chat must expose the vividness slider for Qwen Edit");
  assert.ok(html.includes(".heic") && js.includes("isHeic"),
    "chat must accept HEIC uploads and skip browser-side decoding of them");
  assert.ok(html.includes('id="chatCfg"') && js.includes("cfgValue"),
    "chat must expose the CFG choice for Qwen Edit");
  assert.ok(html.includes('<option value="1024x1536">'),
    "chat resolution must offer the 1024x1536 portrait option");
  assert.ok(js.includes("กำลังสร้างโมเดล"), "3D chat jobs must show truthful elapsed progress");
}
assert.ok(html.includes("15MB"), "15MB upload limit must be shown");

assert.ok(css.includes("100dvh"), "single viewport column must use 100dvh");
assert.ok(css.includes("env(safe-area-inset-bottom)"), "composer must respect the home bar");
assert.ok(css.includes("overflow-y: auto"), "message list must scroll");
assert.ok(/\.chatBubble--user[\s\S]*?margin-left:\s*auto/.test(css), "user bubbles go right");
assert.ok(/\.chatBubble--assistant[\s\S]*?margin-right:\s*auto/.test(css), "results go left");
assert.ok(/min-height:\s*(44|46)px/.test(css), "tap targets must be at least 44px");

// Multi-session sidebar: static column on desktop, off-canvas drawer on mobile.
for (const id of [
  "chatSidebar", "chatNewSession", "chatSessionList", "chatSidebarToggle", "chatSidebarBackdrop",
    "chatProfileName",
]) {
  assert.ok(html.includes(`id="${id}"`), `chat shell must expose #${id}`);
}
assert.ok(/<aside[^>]*id="chatSidebar"/.test(html), "session sidebar must be an aside landmark");
assert.ok(/<main[^>]*id="chatMessages"/.test(html), "message list must remain the main landmark");
assert.ok(html.indexOf('id="chatSidebar"') < html.indexOf('id="chatMessages"'),
  "session sidebar must precede the message list in DOM order");
assert.ok(html.indexOf('id="chatSessionList"') < html.indexOf('id="chatMessages"'),
  "session list must precede the message list in DOM order");
assert.ok(/<button[^>]*id="chatSidebarToggle"[^>]*aria-expanded="false"/.test(html),
  "sidebar toggle must start collapsed with aria-expanded=false");
assert.ok(/<button[^>]*id="chatSidebarToggle"[^>]*aria-controls="chatSidebar"/.test(html),
  "sidebar toggle must control #chatSidebar");
assert.ok(/<div[^>]*id="chatSidebarBackdrop"/.test(html),
  "sidebar drawer must have a backdrop element");
const sidebarMarkup = html.slice(html.indexOf('id="chatSidebar"'), html.indexOf("</aside>"));
assert.ok(!sidebarMarkup.includes("chatModelPicker") && !sidebarMarkup.includes("chatSettings"),
  "model picker and settings must stay in the always-visible header, not the sidebar");
assert.ok(sidebarMarkup.includes('id="chatProfileName"'),
  "the self-selected profile control must live inside the sidebar");
assert.ok(/<input[^>]*id="chatProfileName"[^>]*maxlength="40"/.test(html),
  "profile input must cap the name at 40 chars");
assert.ok(/id="chatNewSession"[^>]*>\s*\+\s*แชทใหม่/.test(html),
  "new-session button must use the ASCII plus sign");
assert.ok(!html.includes("＋ แชทใหม่"), "the fullwidth plus must be normalized away");
assert.ok(/#chatApp[^}]*flex-direction:\s*row/.test(baseCss),
  "desktop shell must lay the sidebar and chat column out as a row");
assert.ok(/\.chatSidebar[^}]*flex:\s*0 0 260px/.test(baseCss) && /\.chatSidebar[^}]*width:\s*260px/.test(baseCss),
  "desktop sidebar must be a fixed 260px column");
assert.ok(!/\.chatSidebar[^}]*position:\s*fixed/.test(baseCss),
  "desktop sidebar must stay in normal flow");
assert.ok(/\.chatSidebarToggle[^}]*display:\s*none/.test(baseCss),
  "desktop sidebar is static, so the drawer toggle stays hidden");
assert.ok(/\.chatMain[^}]*flex-direction:\s*column/.test(baseCss),
  "chat column must stack header, messages and composer");
assert.ok(/\.chatSessionItem/.test(css), "sidebar must style session rows");
// Rename (Feature 2): rename button + inline input classes in render path and CSS.
assert.ok(js.includes("chatSessionRename"), "sidebar render must add a rename button (chatSessionRename)");
assert.ok(js.includes("chatSessionRenameInput"), "rename turns the title into an inline input (chatSessionRenameInput)");
assert.ok(js.includes("เปลี่ยนชื่อแชท"), "rename button has a Thai aria-label");
assert.ok(css.includes(".chatSessionRename"), "rename button must be styled like the delete button");
assert.ok(css.includes(".chatSessionRenameInput"), "inline rename input must have minimal styling");
assert.ok(/\.chatSidebar[^}]*translateX\(-100%\)/.test(mobileCss),
  "mobile sidebar must sit off-canvas with translateX(-100%)");
assert.ok(/\.sidebar-open\s+\.chatSidebar[^}]*translateX\(0\)/.test(mobileCss),
  "opening the drawer must slide the sidebar on-screen");
assert.ok(/\.sidebar-open\s+\.chatSidebarBackdrop/.test(mobileCss),
  "opening the drawer must show the backdrop");
assert.ok(/\.chatSidebarToggle[^}]*display:\s*inline-flex/.test(mobileCss),
  "the drawer toggle must be visible on mobile");

assert.ok(js.includes("<optgroup") || js.includes('"optgroup"'), "picker must be grouped");
assert.ok(js.includes("keydown") && js.includes("Enter") && js.includes("shiftKey"),
  "Enter sends, Shift+Enter inserts a newline");
assert.ok(js.includes("textContent"), "Thai text must be rendered without HTML parsing");
assert.ok(js.includes("readLegacyHistory") && js.includes('STORAGE_KEY = "figurineChat"'),
  "load must read the legacy history once for migration");
assert.ok(js.includes("unsupportedReason"), "unsupported presets must show their reason");
assert.ok(js.includes(".disabled = true"), "unsupported preset rows must be disabled");
assert.ok(!/if\s*\(\s*!groups\.length\s*\)\s*return\s*;/.test(js),
  "unsupported rows must render even when groupPresets returns zero groups");

// Final-fix pins: clear control, model strength line, prompt-less sends.
assert.ok(html.includes('id="chatClear"'), "header must expose a clear/new-chat control");
assert.ok(html.includes('id="chatModelStrength"'), "picker must expose a model strength line");
assert.ok(!/id="chatPrompt"[^>]*\srequired/.test(html),
  "prompt must not be required — the 3D flow sends without text");
assert.ok(js.includes("if (!text && !files.length) return;"),
  "empty prompt must still send when an image is attached");
assert.ok(js.includes("presetStrength"), "chat must render the preset strength map");

// Custom screenshot-style model dropdown panel; native select stays as hidden state holder.
assert.ok(html.includes('id="chatModelButton"'), "custom model trigger button must exist");
assert.ok(html.includes('id="chatModelPanel"'), "custom model panel must exist");
assert.ok(html.includes('id="chatModelSearch"'), "model panel must expose a search input");
assert.ok(html.includes('id="chatModelList"'), "model panel must expose a list container");
assert.ok(html.includes('id="chatModelPicker"'), "native select must stay in the DOM as state holder");
assert.ok(html.includes('class="chatModelPickerWrap"'), "trigger/panel must be wrapped in .chatModelPickerWrap");
// Trigger button contract.
assert.ok(/<button[^>]*id="chatModelButton"/.test(html), "#chatModelButton must be a real button");
assert.ok(/id="chatModelButton"[^>]*type="button"|type="button"[^>]*id="chatModelButton"/.test(html),
  "model trigger must be type=button");
assert.ok(html.includes('aria-haspopup="listbox"'), "model trigger must advertise listbox popup");
assert.ok(/id="chatModelButton"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*id="chatModelButton"/.test(html),
  "model trigger must start collapsed");
// Panel contract.
assert.ok(/id="chatModelPanel"[^>]*\bhidden\b/.test(html), "model panel must start hidden");
assert.ok(/id="chatModelList"[^>]*role="listbox"|role="listbox"[^>]*id="chatModelList"/.test(html),
  "model list must be role=listbox");
assert.ok(/id="chatModelSearch"[^>]*type="text"|type="text"[^>]*id="chatModelSearch"/.test(html),
  "model search must be a text input");
assert.ok(html.includes('placeholder="ค้นหาโมเดล"'), "model search placeholder must be Thai ค้นหาโมเดล");
assert.ok(/id="chatModelSearch"[^>]*autocomplete="off"|autocomplete="off"[^>]*id="chatModelSearch"/.test(html),
  "model search must disable autocomplete");
// Hidden native select contract.
assert.ok(/id="chatModelPicker"[^>]*aria-hidden="true"|aria-hidden="true"[^>]*id="chatModelPicker"/.test(html),
  "native select must be aria-hidden");
assert.ok(/id="chatModelPicker"[^>]*tabindex="-1"|tabindex="-1"[^>]*id="chatModelPicker"/.test(html),
  "native select must not be tabbable");
assert.ok(/id="chatModelPicker"[^>]*class="chatModelSelectHidden"|class="chatModelSelectHidden"[^>]*id="chatModelPicker"/.test(html),
  "native select must use .chatModelSelectHidden");
// Trigger must live inside the always-visible .chatTopRow, not sidebar/settings.
{
  const topRowStart = html.indexOf('class="chatTopRow"');
  const topRowEnd = html.indexOf('id="chatSettings"');
  const topRow = html.slice(topRowStart, topRowEnd);
  assert.ok(topRow.includes('id="chatModelButton"'), "model trigger must be inside .chatTopRow");
  assert.ok(topRow.includes('id="chatModelPicker"'), "hidden select must be inside .chatTopRow");
  assert.ok(topRow.includes('class="chatModelPickerWrap"'), "picker wrap must be inside .chatTopRow");
  const sidebar = html.slice(html.indexOf('id="chatSidebar"'), html.indexOf("</aside>"));
  assert.ok(!sidebar.includes("chatModelButton") && !sidebar.includes("chatModelPanel"),
    "custom model dropdown must not move into the sidebar");
}
// JS behavior hooks.
assert.ok(js.includes("chatModelButton"), "JS must wire the model trigger");
assert.ok(js.includes("chatModelPanel"), "JS must wire the model panel");
assert.ok(js.includes("chatModelSearch"), "JS must wire model search");
assert.ok(js.includes("chatModelList"), "JS must build the model list");
assert.ok(js.includes("figurineRecentModels"), "recents must persist under localStorage key figurineRecentModels");
assert.ok(js.includes("ล่าสุด"), "Recent section header must use Thai ล่าสุด");
assert.ok(js.includes("chatModelItem"), "panel items must use .chatModelItem");
assert.ok(js.includes('"option"'), "panel items must be role=option");
// CSS pins.
assert.ok(/\.chatModelPickerWrap\s*\{[^}]*position:\s*relative/.test(css),
  ".chatModelPickerWrap must establish positioning context");
assert.ok(/\.chatModelPanel\s*\{[^}]*position:\s*absolute/.test(css), ".chatModelPanel must be absolutely positioned");
assert.ok(/\.chatModelPanel\s*\{[^}]*top:\s*calc\(100%\s*\+\s*6px\)/.test(css),
  ".chatModelPanel must sit just below the trigger");
assert.ok(/\.chatModelPanel\s*\{[^}]*left:\s*0/.test(css), ".chatModelPanel must align left");
assert.ok(/\.chatModelPanel\s*\{[^}]*width:\s*min\(420px\s*,\s*calc\(100vw\s*-\s*16px\)\)/.test(css),
  ".chatModelPanel CSS fallback width must be min(420px, calc(100vw - 16px))");
assert.ok(/\.chatModelPanel\s*\{[^}]*max-height:\s*62vh/.test(css), ".chatModelPanel max-height must be 62vh");
assert.ok(/\.chatModelPanel\s*\{[^}]*overflow-y:\s*auto/.test(css), ".chatModelPanel must scroll");
assert.ok(/\.chatModelPanel\s*\{[^}]*background:\s*#fff/.test(css), ".chatModelPanel must be white (light theme)");
assert.ok(/\.chatModelPanel\s*\{[^}]*border-radius:\s*16px/.test(css), ".chatModelPanel radius must be 16px");
assert.ok(/\.chatModelPanel\s*\{[^}]*z-index:\s*40/.test(css), ".chatModelPanel z-index must be 40");
assert.ok(/\.chatModelPanel\[hidden\][^}]*display:\s*none/.test(css), "hidden panel must not render");
// ---- Full model names + two-line items --------------------------------------
{
  const nameRule = (css.match(/\.chatModelName\s*\{[^}]*\}/) || [""])[0];
  assert.ok(/white-space:\s*normal/.test(nameRule), ".chatModelName white-space normal (no nowrap)");
  assert.ok(!/white-space:\s*nowrap/.test(nameRule), ".chatModelName must not force single line");
  assert.ok(!/overflow:\s*hidden/.test(nameRule), ".chatModelName no hidden overflow truncation");
  assert.ok(!/text-overflow:\s*ellipsis/.test(nameRule), ".chatModelName no ellipsis truncation");
  assert.ok(/font-size:\s*0\.8125rem|font-size:\s*13px/.test(nameRule), ".chatModelName ~13px font-size");
  assert.ok(/font-weight:\s*600/.test(nameRule), ".chatModelName semibold");
  assert.ok(/\.chatModelItem[^}]*flex-wrap:\s*wrap/.test(css) || /\.chatModelItem\s*\{[^}]*flex-wrap:\s*wrap/.test(css),
    ".chatModelItem flex-wrap wrap for two-line layout");
  const strengthRule = (css.match(/\.chatModelStrengthTag\s*\{[^}]*\}/) || [""])[0];
  assert.ok(/flex-basis:\s*100%/.test(strengthRule) || /flex:\s*1\s+1\s+100%/.test(strengthRule),
    "strength on second line (flex-basis 100%)");
  assert.ok(/font-size:\s*0\.6875rem|font-size:\s*11px/.test(strengthRule), "strength ~11px");
  assert.ok(/color:\s*var\(--muted\)/.test(strengthRule), "strength muted");
  assert.ok(/text-overflow:\s*ellipsis/.test(strengthRule), "strength truncated ellipsis one line");
  assert.ok(/white-space:\s*nowrap/.test(strengthRule), "strength one line");
  // positionModelPanel width cap + CSS cap raised to 420
  assert.ok(/Math\.min\(420\s*,/.test(js), "positionModelPanel cap 420 (was 380)");
  assert.ok(/Math\.min\(420\s*,\s*Math\.max\(0,\s*innerWidth\s*-\s*16\)\)/.test(js),
    "positionModelPanel innerWidth-16 clamp + 420 cap");
}
assert.ok(/\.chatModelItem\s*\{/.test(css), ".chatModelItem must be styled");
assert.ok(/\.chatModelItem[^}]*text-align:\s*left/.test(css), ".chatModelItem rows must be full-width left");
assert.ok(/\.chatModelItem:hover/.test(css) && /\.chatModelItem\.isActive/.test(css),
  "hover and keyboard-active highlight must be styled");
assert.ok(/\.chatModelCheck/.test(css), "selected check must be styled");
// Realistic-model highlight: single source of truth in chat-context, CSS classes pinned.
{
  const realisticApi = require("../public/chat-context");
  assert.deepEqual(realisticApi.REALISTIC_MODEL_IDS,
    ["qwen-image-21-edit-25", "flux2-klein-4b-edit", "flux-kontext"],
    "REALISTIC_MODEL_IDS must be exactly the three proven ids");
  assert.equal(typeof realisticApi.isRealisticModel, "function", "isRealisticModel helper exported");
  assert.ok(realisticApi.isRealisticModel("qwen-image-21-edit-25"), "qwen-image-21-edit-25 is realistic");
  assert.ok(realisticApi.isRealisticModel("flux2-klein-4b-edit"), "flux2-klein-4b-edit is realistic");
  assert.ok(realisticApi.isRealisticModel("flux-kontext"), "flux-kontext is realistic");
  assert.ok(!realisticApi.isRealisticModel("krea2-noct"), "control model is not realistic");
  assert.ok(!realisticApi.isRealisticModel("qwen-image-21-edit-bf16"), "BF16 stays out of scope");
  assert.ok(!realisticApi.isRealisticModel(""), "empty id is not realistic");
}
assert.ok(/\.chatModelItem\.isRealistic\s*\{/.test(css), ".chatModelItem.isRealistic tint must be styled");
assert.ok(/\.chatModelRealTag\s*\{/.test(css), ".chatModelRealTag pill must be styled");
assert.ok(js.includes("isRealisticModel") && js.includes("chatModelRealTag") && js.includes("สมจริง"),
  "dropdown render must append the สมจริง tag for realistic models");
assert.ok(/\.chatModelDlTag\s*\{/.test(css), ".chatModelDlTag pill must be styled");
assert.ok(js.includes("chatModelDlTag") && js.includes("โหลดแล้ว") && js.includes("downloaded"),
  "dropdown render must append the downloaded tag for downloaded models");
assert.ok(js.includes("presetDisplayName") && js.includes("PRESET_DISPLAY_OVERRIDES") &&
  js.includes("FLUX.1 Kontext dev (Turbo LoRA)"),
  "chat.js must resolve real model display names for generic preset aliases");
assert.ok(/\.chatModelStar\s*\{/.test(css), ".chatModelStar must be styled");
assert.ok(/\.chatModelFavoritesSection\s*\{/.test(css), ".chatModelFavoritesSection must be styled");
assert.ok(js.includes("figurineFavoriteModelsByProfile") && js.includes("chatModelStar") &&
  js.includes("รายการโปรด") && js.includes("toggleFavoriteModel"),
  "chat.js must implement per-profile favorite models with a star toggle");
// Face-preservation mark (per profile)
assert.ok(/\.chatModelFace\s*\{/.test(css), ".chatModelFace CSS");
assert.ok(js.includes("figurineFaceFavoritesByProfile"), "face favorites storage key");
assert.ok(/\.chatModelSelectHidden\s*\{[^}]*opacity:\s*0/.test(css) &&
  /\.chatModelSelectHidden\s*\{[^}]*pointer-events:\s*none/.test(css),
  "native select must be visually hidden without display:none");
assert.ok(!/\.chatModelSelectHidden\s*\{[^}]*display:\s*none/.test(css),
  "hidden select keeps box for value reads; use opacity trick not display:none");

// Review fix (Critical): header overflow must not clip the absolutely-positioned panel.
{
  const headerSharedIdx = css.indexOf(".chatHeader, #chatMessages, #chatComposer");
  const overflowRuleIdx = css.indexOf(".chatHeader { overflow: visible; }");
  const hiddenRule = /\.chatHeader,\s*#chatMessages,\s*#chatComposer\s*\{[^}]*overflow-x:\s*hidden/.test(css);
  assert.ok(hiddenRule, "horizontal-scroll protection stays on shared rule");
  assert.ok(overflowRuleIdx >= 0, ".chatHeader { overflow: visible; } override must be present");
  assert.ok(overflowRuleIdx > headerSharedIdx,
    ".chatHeader overflow-visible override must come AFTER the overflow-x:hidden shared rule");
  // ancestors still clip horizontal overflow
  assert.ok(/#chatApp\s*\{[^}]*overflow-x:\s*hidden/.test(css), "#chatApp clips horizontal overflow");
  assert.ok(/html,\s*body[^}]*overflow-x:\s*hidden/.test(css), "page never scrolls horizontally");
}
// Review fix (Important): JS panel horizontal fit on open + resize, VM-safe.
assert.ok(js.includes("getBoundingClientRect"), "panel positioning measures the wrap rect");
assert.ok(js.includes("innerWidth"), "panel width clamps to viewport width");
assert.ok(/positionModelPanel|positionModelPickerPanel/.test(js), "panel has a positioning routine");
assert.ok(js.includes("panel.style.left") || js.includes(".style.left"), "panel left is set inline");
assert.ok(js.includes("panel.style.width") || js.includes(".style.width"), "panel width is set inline");
assert.ok(/resize/.test(js), "panel recomputes on window resize");

function fakeEl(tag) {
  const el = {
    tagName: String(tag || "").toUpperCase(),
    children: [],
    attrs: {},
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      contains(c) { return this.set.has(c); },
    },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null; },
    appendChild(child) { this.children.push(child); child.parentElement = this; return child; },
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      return child;
    },
    replaceChildren(...nodes) { this.children = []; nodes.forEach((n) => this.appendChild(n)); },
    addEventListener(type, fn) { (this.listeners = this.listeners || {})[type] = fn; },
    value: "", textContent: "", label: "", title: "", disabled: false,
    files: [], parentElement: null, scrollTop: 0, scrollHeight: 100,
  };
  Object.defineProperty(el, "firstChild", { get() { return this.children[0] || null; } });
  return el;
}

async function main() {
  // Legacy history is only read for one-time migration; new saves go to the API.
  const store = new Map();
  const sandbox = {
    window: {},
    document: { getElementById: () => null },
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => { store.set(key, String(value)); },
      removeItem: (key) => { store.delete(key); },
    },
    console,
    setTimeout,
    clearTimeout,
    fetch: () => Promise.reject(new Error("offline")),
  };
  vm.runInNewContext(js, sandbox);
  const ui = sandbox.window.ChatUI;
  assert.ok(ui, "browser must expose window.ChatUI");
  for (const fn of [
    "render", "append", "persist", "load", "loadSessions", "openSession",
    "createSession", "deleteSession", "scheduleSave",
  ]) {
    assert.equal(typeof ui[fn], "function", `ChatUI.${fn} must be exported`);
  }
  // JSON round-trip normalizes values created in the VM realm.
  assert.equal(JSON.stringify(ui.load()), "[]", "missing history -> empty array");
  store.set("figurineChat", "not json");
  assert.equal(JSON.stringify(ui.load()), "[]", "corrupt history -> empty array");
  const sample = [{ id: "m1", role: "user", type: "text", text: "สวัสดี" }];
  store.set("figurineChat", JSON.stringify(sample));
  assert.deepEqual(JSON.parse(JSON.stringify(ui.load())), sample,
    "legacy history stays readable for the one-time migration");
  ui.persist(sample);
  assert.equal(store.get("figurineChat"), JSON.stringify(sample),
    "persist() must no longer write the legacy localStorage key");

  // Picker: only the three allowed groups, with unsupported presets as disabled rows.
  const elements = {};
  for (const id of [
    "chatApp", "chatMessages", "chatModelPicker", "chatResolution",
    "chatComposer", "chatAttach", "chatAttachButton", "chatPrompt", "chatSend",
    "chatClear", "chatModelStrength",
    "chatSidebar", "chatNewSession", "chatSessionList", "chatSidebarToggle", "chatSidebarBackdrop",
    "chatProfileName",
  ]) {
    elements[id] = fakeEl("div");
  }
  elements.chatResolution.value = "768";
  elements.chatAttach.parentElement = fakeEl("label");
  const reason = "ComfyUI 0.34 bundled with AI Playground lacks the TextEncodeQwenImage21 node that Qwen-Image-2.1 workflows require; no local node is available.";
  const presets = [
    { id: "3d-image-to-model", name: "Image To 3D Model", category: "edit-images", mediaType: "model3d", unsupported: false },
    { id: "hunyuan3d-21", name: "Hunyuan3D 2.1", category: "edit-images", mediaType: "model3d", unsupported: false },
    { id: "pixel3d-trellis", name: "Pixel3D-Trellis", category: "edit-images", mediaType: "model3d", unsupported: false,
      workflow: { t: { class_type: "Trellis2ShapeStage", inputs: {} } } },
    { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false },
    { id: "colorize", name: "Colorize", category: "edit-images", mediaType: "image", unsupported: false },
    { id: "qwen-image-21", name: "Qwen-Image-2.1", category: "create-images", mediaType: "image", unsupported: false },
    { id: "qwen-image-21-outfit-edit", name: "Outfit Swap (Qwen 2.1 + LoRA)", category: "edit-images", mediaType: "image", unsupported: false, consumesTwoImages: true },
    { id: "qwen-image-21-two-people", name: "Two People (Qwen 2.1)", category: "edit-images", mediaType: "image", unsupported: false, consumesTwoImages: true, maxImages: 3 },
    { id: "ltx-video", name: "LTX-Video", category: "create-videos", mediaType: "video", unsupported: false },
  ];
  const pickerSandbox = {
    window: { ChatContext: require("../public/chat-context") },
    document: {
      getElementById: (id) => elements[id] || null,
      createElement: (tag) => fakeEl(tag),
      querySelector: () => null,
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ presets }) }),
    Promise, setTimeout, clearTimeout, console,
  };
  vm.runInNewContext(js, pickerSandbox);
  await new Promise((resolve) => setImmediate(resolve));

  const picker = elements.chatModelPicker;
  assert.deepEqual(picker.children.map((g) => g.label), ["3D", "Image Gen", "Image Edit", "เปลี่ยนชุด"],
    "only the allowed groups may be shown");
  const options = picker.children.flatMap((g) => g.children);
  const qwen = options.find((o) => o.value === "qwen-image-21");
  assert.ok(qwen, "Qwen-Image-2.1 must appear as a row");
  assert.equal(qwen.disabled, false, "Qwen-Image-2.1 is now selectable");
  assert.equal(qwen.getAttribute("disabled"), null, "no disabled attribute once the runtime is upgraded");
  assert.ok(options.some((o) => o.value === "krea2-turbo" && !o.disabled), "supported rows stay selectable");
  assert.ok(!options.some((o) => o.value === "ltx-video"), "video presets stay hidden");
  assert.ok(!options.some((o) => o.value === "pixel3d-trellis"),
    "non-Hunyuan 3D pipelines must stay out of the chat picker");
  assert.ok(options.some((o) => o.value === "3d-image-to-model" && !o.disabled),
    "Hunyuan worker 3D presets stay selectable");
  assert.ok(options.some((o) => o.value === "hunyuan3d-21" && !o.disabled),
    "Hunyuan3D 2.1 stays selectable");
  assert.ok(options.some((o) => o.value === "qwen-image-21-outfit-edit" && !o.disabled),
    "outfit-edit must appear as a selectable row");
  assert.ok(options.some((o) => o.value === "qwen-image-21-two-people" && !o.disabled),
    "two-people must appear as a selectable row");
  assert.equal(picker.children.find((g) => g.label === "Image Edit").children
    .map((o) => o.value).filter((v) => v === "qwen-image-21-two-people").join(","), "qwen-image-21-two-people",
    "non-outfit dual-image presets stay in Image Edit");
  assert.equal(picker.children.find((g) => g.label === "เปลี่ยนชุด").children
    .map((o) => o.value).join(","), "qwen-image-21-outfit-edit",
    "outfit presets live in the เปลี่ยนชุด group");

  // Model strength line: rendered below the picker, refreshed on selection change.
  const contextApi = require("../public/chat-context");
  const strengthEl = elements.chatModelStrength;
  assert.equal(strengthEl.textContent, "", "no strength line before a model is selected");
  assert.equal(typeof picker.listeners.change, "function", "picker change must refresh the strength line");
  picker.value = "krea2-turbo";
  picker.listeners.change();
  assert.equal(strengthEl.textContent, contextApi.presetStrength("krea2-turbo"),
    "selected model must show its standout strength");
  assert.match(strengthEl.textContent, /[\u0E00-\u0E7F]/, "strength line must be Thai");
  picker.value = "no-such-model";
  picker.listeners.change();
  assert.equal(strengthEl.textContent, "", "unknown selection clears the strength line");

  // Empty-groups case: a catalog with only unsupported presets must still show their reason.
  const emptyElements = {};
  for (const id of [
    "chatApp", "chatMessages", "chatModelPicker", "chatResolution",
    "chatComposer", "chatAttach", "chatAttachButton", "chatPrompt", "chatSend",
    "chatClear", "chatModelStrength",
    "chatSidebar", "chatNewSession", "chatSessionList", "chatSidebarToggle", "chatSidebarBackdrop",
    "chatProfileName",
  ]) {
    emptyElements[id] = fakeEl("div");
  }
  emptyElements.chatAttach.parentElement = fakeEl("label");
  const onlyUnsupported = [
    { id: "qwen-image-21", name: "Qwen-Image-2.1", category: "create-images", mediaType: "image", unsupported: true, unsupportedReason: reason },
    { id: "unsupported-video", name: "Old Video", category: "create-videos", mediaType: "video", unsupported: true, unsupportedReason: "hidden media type" },
  ];
  const emptySandbox = {
    window: { ChatContext: require("../public/chat-context") },
    document: {
      getElementById: (id) => emptyElements[id] || null,
      createElement: (tag) => fakeEl(tag),
      querySelector: () => null,
    },
    localStorage: { getItem: () => null, setItem: () => {} },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({ presets: onlyUnsupported }) }),
    Promise, setTimeout, clearTimeout, console,
  };
  vm.runInNewContext(js, emptySandbox);
  await new Promise((resolve) => setImmediate(resolve));
  const emptyPicker = emptyElements.chatModelPicker;
  assert.deepEqual(emptyPicker.children.map((g) => g.label), ["Image Gen"],
    "unsupported-only catalog still gets an allowed group");
  const emptyOptions = emptyPicker.children.flatMap((g) => g.children);
  assert.equal(emptyOptions.length, 1, "only the allowed-media unsupported row is shown");
  assert.equal(emptyOptions[0].value, "qwen-image-21");
  assert.equal(emptyOptions[0].disabled, true);
  assert.match(emptyOptions[0].textContent, /TextEncodeQwenImage21/);
  assert.ok(!emptyOptions.some((o) => o.value === "unsupported-video"),
    "video presets stay hidden even when unsupported");

  // Behavioral final-fix checks: retry context, prompt-less sends, attachment
  // routing for LoadImage gen presets, and the clear control.
  const okJson = (data) => Promise.resolve({ ok: true, json: () => Promise.resolve(data) });
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const DEFAULT_TITLE = "แชทใหม่";
  function chatSandbox({ presets, history, fetchImpl }) {
    const els = {};
    for (const id of [
      "chatApp", "chatMessages", "chatModelPicker", "chatResolution",
      "chatComposer", "chatAttach", "chatAttachButton", "chatPrompt", "chatSend",
      "chatClear", "chatModelStrength",
      "chatModelButton", "chatModelPanel", "chatModelSearch", "chatModelList",
      "chatSidebar", "chatNewSession", "chatSessionList", "chatSidebarToggle", "chatSidebarBackdrop",
      "chatProfileName",
    ]) {
      els[id] = fakeEl("div");
    }
    els.chatResolution.value = "768";
    els.chatAttach.parentElement = fakeEl("label");
    const store = new Map();
    const chatSessions = new Map();
    const now = new Date().toISOString();
    if (history) {
      chatSessions.set("history-session", {
        id: "history-session", title: DEFAULT_TITLE, owner: "",
        createdAt: now, updatedAt: now, messages: history.slice(),
      });
    }
    let chatSeq = 0;
    const summary = (record) => ({
      id: record.id, title: record.title, owner: record.owner,
      createdAt: record.createdAt, updatedAt: record.updatedAt,
      messageCount: record.messages.length,
    });
    const fail = (status, error) => Promise.resolve({ ok: false, status, json: () => Promise.resolve({ error }) });
    function chatResponse(url, options) {
      const method = String((options && options.method) || "GET").toUpperCase();
      const path = url.split("?")[0];
      const query = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
      const ownerMatch = /(?:^|&)owner=([^&]*)/.exec(query);
      if (path === "/api/chats" && method === "GET") {
        let list = [...chatSessions.values()];
        if (ownerMatch) {
          const owner = decodeURIComponent(ownerMatch[1]);
          list = list.filter((record) => record.owner === owner);
        }
        list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)) ||
          String(b.updatedAt).localeCompare(String(a.updatedAt)));
        return okJson(list.map(summary));
      }
      if (path === "/api/chats" && method === "POST") {
        const body = options && options.body ? JSON.parse(options.body) : {};
        const record = {
          id: "chat-" + (++chatSeq),
          title: body.title ? String(body.title).trim() || DEFAULT_TITLE : DEFAULT_TITLE,
          owner: body.owner ? String(body.owner).trim().slice(0, 40) : "",
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          messages: [],
        };
        chatSessions.set(record.id, record);
        return Promise.resolve({ ok: true, status: 201, json: () => Promise.resolve(record) });
      }
      const match = /^\/api\/chats\/([^/]+)$/.exec(path);
      if (!match) return null;
      const id = decodeURIComponent(match[1]);
      const record = chatSessions.get(id);
      if (method === "GET") return record ? okJson(record) : fail(404, "chat not found");
      if (method === "PUT") {
        if (!record) return fail(404, "chat not found");
        const body = options && options.body ? JSON.parse(options.body) : {};
        record.messages = Array.isArray(body.messages) ? body.messages.slice() : [];
        if (body.title !== undefined) record.title = String(body.title || "").trim() || DEFAULT_TITLE;
        record.updatedAt = new Date().toISOString();
        return okJson(record);
      }
      if (method === "DELETE") {
        if (!record) return fail(404, "chat not found");
        chatSessions.delete(id);
        return okJson({ deleted: true, id });
      }
      return null;
    }
    const calls = [];
    const sandbox = {
      window: { ChatContext: require("../public/chat-context") },
      document: {
        getElementById: (id) => els[id] || null,
        createElement: (tag) => fakeEl(tag),
        querySelector: () => null,
      },
      localStorage: {
        getItem: (key) => (store.has(key) ? store.get(key) : null),
        setItem: (key, value) => { store.set(key, String(value)); },
        removeItem: (key) => { store.delete(key); },
      },
      fetch: (url, options) => {
        const u = String(url);
        calls.push({ url: u, options, method: String((options && options.method) || "GET").toUpperCase() });
        const chat = chatResponse(u, options);
        if (chat) return chat;
        return fetchImpl(u, options);
      },
      Promise, setTimeout, clearTimeout, console, FormData, Blob,
    };
    vm.runInNewContext(js, sandbox);
    return { els, calls, store, chatSessions, ui: sandbox.window.ChatUI };
  }
  function retryButton(els) {
    const bubble = els.chatMessages.children.find((b) => b.attrs["data-status"] === "failed");
    assert.ok(bubble, "failed assistant bubble must render");
    const button = bubble.children.find((c) => c.className === "chatRetry");
    assert.ok(button, "failed assistant must offer a retry action");
    return button;
  }

  // 1. Retry must regenerate with the ORIGINAL request's prompt, not the live tail.
  const textPresets = [
    { id: "krea2-turbo", name: "Krea 2 Turbo", category: "create-images", mediaType: "image", unsupported: false },
  ];
  const retryText = chatSandbox({
    presets: textPresets,
    history: [
      { id: "mA", role: "user", type: "text", text: "prompt A", presetId: "krea2-turbo", resolution: 768 },
      { id: "mAf", role: "assistant", type: "image", status: "failed", sourceMessageId: "mA", error: "boom" },
      { id: "mB", role: "user", type: "text", text: "prompt B", presetId: "krea2-turbo", resolution: 768 },
      { id: "mC", role: "user", type: "text", text: "prompt C", presetId: "krea2-turbo", resolution: 768 },
      { id: "mD", role: "user", type: "text", text: "prompt D", presetId: "krea2-turbo", resolution: 768 },
    ],
    fetchImpl: (url) => {
      if (url === "/api/presets") return okJson({ presets: textPresets });
      if (url.includes("/requirements")) return okJson({ missing: [] });
      if (url === "/api/generate-image") return okJson({ id: "job-retry", status: "done" });
      throw new Error("unexpected fetch " + url);
    },
  });
  await flush(); await flush(); await flush();
  retryButton(retryText.els).listeners.click();
  await flush(); await flush(); await flush(); await flush();
  const retryGen = retryText.calls.find((c) => c.url === "/api/generate-image");
  assert.ok(retryGen, "retry must resubmit generation");
  const retryBody = JSON.parse(retryGen.options.body);
  assert.equal(retryBody.prompt, "prompt A",
    "retry must use the original prompt, not the conversation tail");
  assert.equal(retryBody.resolution, 768, "retry must keep the original resolution");

  // HD Image must default to Quality (20 steps) in chat as well.
  const hdPresets = [
    { id: "sdxl", name: "HD Image", category: "create-images", mediaType: "image", unsupported: false },
  ];
  const hdText = chatSandbox({
    presets: hdPresets,
    history: [
      { id: "h1", role: "user", type: "text", text: "a sunset", presetId: "sdxl", resolution: 768 },
      { id: "hf", role: "assistant", type: "image", status: "failed", sourceMessageId: "h1", error: "boom" },
    ],
    fetchImpl: (url) => {
      if (url === "/api/presets") return okJson({ presets: hdPresets });
      if (url.includes("/requirements")) return okJson({ missing: [] });
      if (url === "/api/generate-image") return okJson({ id: "hd-job", status: "done" });
      throw new Error("unexpected fetch " + url);
    },
  });
  await flush(); await flush(); await flush();
  retryButton(hdText.els).listeners.click();
  await flush(); await flush(); await flush(); await flush();
  const hdGen = hdText.calls.find((c) => c.url === "/api/generate-image");
  assert.ok(hdGen, "HD Image retry must submit generation");
  assert.equal(JSON.parse(hdGen.options.body).steps, 20,
    "HD Image must default to Quality (20 steps) in chat");

  // 2. Edit retry must use the ORIGINAL source image, not the newest attachment.
  const editPresets = [
    { id: "flux2-klein-4b-edit", name: "FLUX.2 Klein 4B Edit", category: "edit-images", mediaType: "image", unsupported: false },
  ];
  const retryEdit = chatSandbox({
    presets: editPresets,
    history: [
      { id: "eA", role: "user", type: "image", text: "edit A", imageUrl: "/uploads/a.png", presetId: "flux2-klein-4b-edit", resolution: 1024 },
      { id: "eAf", role: "assistant", type: "image", status: "failed", sourceMessageId: "eA", error: "boom" },
      { id: "eB", role: "user", type: "text", text: "edit B", presetId: "flux2-klein-4b-edit", resolution: 1024 },
      { id: "eC", role: "user", type: "image", text: "edit C", imageUrl: "/uploads/new.png", presetId: "flux2-klein-4b-edit", resolution: 1024 },
    ],
    fetchImpl: (url) => {
      if (url === "/api/presets") return okJson({ presets: editPresets });
      if (url.includes("/requirements")) return okJson({ missing: [] });
      if (url === "/uploads/a.png") {
        return Promise.resolve({ ok: true, blob: () => Promise.resolve(new Blob(["img"])) });
      }
      if (url === "/api/generate-edit") return okJson({ id: "job-edit", status: "done" });
      throw new Error("unexpected fetch " + url);
    },
  });
  await flush(); await flush(); await flush();
  retryButton(retryEdit.els).listeners.click();
  await flush(); await flush(); await flush(); await flush();
  const editGen = retryEdit.calls.find((c) => c.url === "/api/generate-edit");
  assert.ok(editGen, "edit retry must resubmit through generate-edit");
  assert.equal(editGen.options.body.get("presetId"), "flux2-klein-4b-edit");
  const editParams = JSON.parse(editGen.options.body.get("params"));
  assert.equal(editParams.prompt, "edit A", "edit retry must use the original prompt");
  assert.equal(editParams.resolution, 1024);
  assert.ok(retryEdit.calls.some((c) => c.url === "/uploads/a.png"),
    "edit retry must fetch the original source image");
  assert.ok(!retryEdit.calls.some((c) => c.url === "/uploads/new.png"),
    "edit retry must not pick up a newer attachment");

  // 3. Prompt-less send: blocked without a file, allowed with one (3D flow).
  const threeDPresets = [
    { id: "3d-image-to-model", name: "Image To 3D Model", category: "edit-images", mediaType: "model3d", unsupported: false },
  ];
  const promptless = chatSandbox({
    presets: threeDPresets,
    history: null,
    fetchImpl: (url) => {
      if (url === "/api/presets") return okJson({ presets: threeDPresets });
      if (url.includes("/requirements")) return okJson({ missing: [] });
      if (url === "/api/jobs") return okJson({ id: "job-3d", status: "done" });
      throw new Error("unexpected fetch " + url);
    },
  });
  await flush(); await flush();
  promptless.els.chatPrompt.value = "   ";
  promptless.els.chatComposer.listeners.submit({ preventDefault() {} });
  await flush();
  assert.equal(promptless.ui.getMessages().length, 0, "empty composer without a file must not send");
  const figureFile = new Blob(["img"], { type: "image/png" });
  figureFile.name = "figure.png";
  promptless.els.chatAttach.files = [figureFile];
  promptless.els.chatAttach.listeners.change();
  promptless.els.chatModelPicker.value = "3d-image-to-model";
  promptless.els.chatPrompt.value = "";
  promptless.els.chatComposer.listeners.submit({ preventDefault() {} });
  await flush(); await flush(); await flush(); await flush();
  const sent = promptless.ui.getMessages();
  assert.equal(sent.length, 2, "prompt-less attachment must create user + assistant messages");
  assert.equal(sent[0].text, "");
  assert.equal(sent[0].type, "image");
  const jobCall = promptless.calls.find((c) => c.url === "/api/jobs");
  assert.ok(jobCall, "prompt-less 3D send must create a job");
  assert.equal(jobCall.options.body.get("preset"), "3d-image-to-model");
  assert.equal(jobCall.options.body.get("engine"), "hunyuan-xpu");

  // 4. faceswaphd (create-images + LoadImage) must upload the attachment via generate-edit.
  const facePresets = [
    { id: "faceswaphd", name: "Control Face", category: "create-images", mediaType: "image", unsupported: false,
      workflow: { l: { class_type: "LoadImage", inputs: { image: "" } } } },
  ];
  const face = chatSandbox({
    presets: facePresets,
    history: null,
    fetchImpl: (url) => {
      if (url === "/api/presets") return okJson({ presets: facePresets });
      if (url.includes("/requirements")) return okJson({ missing: [] });
      if (url === "/api/generate-edit") return okJson({ id: "job-face", status: "done" });
      throw new Error("unexpected fetch " + url);
    },
  });
  await flush(); await flush();
  const faceFile = new Blob(["img"], { type: "image/png" });
  faceFile.name = "face.png";
  face.els.chatAttach.files = [faceFile];
  face.els.chatAttach.listeners.change();
  face.els.chatModelPicker.value = "faceswaphd";
  face.els.chatPrompt.value = "hero face";
  face.els.chatComposer.listeners.submit({ preventDefault() {} });
  await flush(); await flush(); await flush(); await flush();
  const faceGen = face.calls.find((c) => c.url === "/api/generate-edit");
  assert.ok(faceGen, "LoadImage gen preset with attachment must use generate-edit");
  assert.equal(faceGen.options.body.get("presetId"), "faceswaphd");
  assert.equal(JSON.parse(faceGen.options.body.get("params")).prompt, "hero face");
  assert.ok(faceGen.options.body.get("fullBody"), "the attached file must be uploaded");
  assert.ok(!face.calls.some((c) => c.url === "/api/generate-image"),
    "the JSON path must not silently drop the attachment");

  // 5. Header + creates a session; it must never wipe or delete the current one.
  const clearBox = chatSandbox({
    presets: [],
    history: [{ id: "old", role: "user", type: "text", text: "เก่า" }],
    fetchImpl: (url) => {
      if (url === "/api/presets") return okJson({ presets: [] });
      return Promise.reject(new Error("offline"));
    },
  });
  await flush(); await flush(); await flush(); await flush();
  assert.equal(clearBox.ui.getMessages().length, 1, "history must restore before creating another session");
  assert.equal(clearBox.els.chatMessages.children.length, 1);
  assert.equal(typeof clearBox.els.chatClear.listeners.click, "function", "header + must be wired");
  clearBox.els.chatClear.listeners.click();
  await flush(); await flush(); await flush(); await flush();
  const newSessionPost = clearBox.calls.find((c) => c.method === "POST" && c.url === "/api/chats");
  assert.ok(newSessionPost, "header + must POST a new session");
  assert.ok(!clearBox.calls.some((c) => c.method === "DELETE"),
    "creating a session must never delete the previous one");
  assert.equal(clearBox.chatSessions.get("history-session").messages[0].text, "เก่า",
    "the previous session's messages must remain on the server");
  assert.equal(JSON.stringify(clearBox.ui.getMessages()), "[]", "new session starts empty");
  assert.equal(clearBox.els.chatMessages.children.length, 0, "new session renders an empty list");

  // Part A: PC load-phase progress label — no comfy progress + elapsed >=10s
  // falls back to model-loading text instead of the generic elapsed line.
  const pcHtml = fs.readFileSync("public/index.html", "utf8");
  const pcRefresh = pcHtml.slice(pcHtml.indexOf("async function refreshJobProgress"), pcHtml.indexOf("function showInPanel"));
  assert.ok(pcRefresh.includes("กำลังโหลดโมเดล"), "PC refreshJobProgress must add model-loading text");
  assert.ok(pcRefresh.includes("elapsedSec(panel) >= 10"), "PC fallback requires elapsed >= 10s");
  assert.ok(pcRefresh.includes("setProgress(panel, \"working\""), "PC fallback uses setProgress working");
  assert.ok(pcRefresh.includes("null"), "PC fallback keeps the bar indeterminate");

  // --- Cross-session queue visibility ---------------------------------------
  // Global queue pill markup inside .chatTopRow, after the model picker wrap.
  {
    const topRowStart = html.indexOf('class="chatTopRow"');
    const topRowEnd = html.indexOf("</header>", topRowStart);
    const topRow = html.slice(topRowStart, topRowEnd);
    assert.ok(/<span[^>]*id="chatQueuePill"[^>]*class="chatQueuePill"[^>]*>/.test(topRow) ||
      /<span[^>]*class="chatQueuePill"[^>]*id="chatQueuePill"[^>]*>/.test(topRow),
      "#chatQueuePill span with class chatQueuePill inside .chatTopRow");
    assert.ok(/<span[^>]*id="chatQueuePill"[^>]*\bhidden\b[^>]*>/.test(topRow) ||
      /<span[^>]*\bhidden\b[^>]*id="chatQueuePill"[^>]*>/.test(topRow),
      "#chatQueuePill starts hidden");
    const pickerWrapEnd = topRow.indexOf("</div>", topRow.indexOf("chatModelPickerWrap"));
    assert.ok(topRow.indexOf('id="chatQueuePill"') > pickerWrapEnd,
      "#chatQueuePill comes after the model picker wrap");
    // exact required form
    assert.ok(topRow.includes('<span id="chatQueuePill" class="chatQueuePill" hidden>'),
      'exact <span id="chatQueuePill" class="chatQueuePill" hidden> form');
  }
  // CSS classes for pill + badge present.
  assert.ok(/\.chatQueuePill\s*\{/.test(css), ".chatQueuePill CSS class present");
  assert.ok(/\.chatQueuePill\[hidden\][^}]*display:\s*none/.test(css) || !/\.chatQueuePill\s*\{[^}]*display:\s*inline/.test(css),
    ".chatQueuePill hidden respected");
  assert.ok(/\.chatSessionQueueBadge\s*\{/.test(css), ".chatSessionQueueBadge CSS class present");
  // sidebar badge render path uses createElement + textContent (no innerHTML with job data)
  assert.ok(js.includes("chatSessionQueueBadge"), "renderSessionList renders chatSessionQueueBadge");
  assert.ok(js.includes("ต่อคิว · ลำดับที่") || js.includes("ต่อคิว"), "queued badge text");
  assert.ok(js.includes("กำลังสร้าง"), "running badge text");
  // global pill wiring
  assert.ok(js.includes("chatQueuePill"), "client wires #chatQueuePill");
  assert.ok(js.includes("/api/jobs/queue"), "client polls /api/jobs/queue");
  assert.ok(/3000/.test(js), "queue poll interval is 3000ms");
  assert.ok(js.includes("chatSessionRenameInput"), "list refresh checks for open rename input");
  assert.ok(!/innerHTML\s*=\s*[^;]*(title|text|job)/i.test(js), "no innerHTML with user/job data");

  // --- Task 6: smart picker defaults (fitsNow + VRAM cost; no visible suffix) --
  // Fake catalog with sizes: NO row shows a VRAM suffix; the auto-selected
  // default is the smallest fitting downloaded preset
  // (a cheaper NOT-downloaded preset must not win).
  const fitPresets = [
    { id: "fit-small", name: "Fit Small", category: "create-images", mediaType: "image", unsupported: false, downloaded: true, vramGB: 4.1, fitsNow: true },
    { id: "fit-mid", name: "Fit Mid", category: "create-images", mediaType: "image", unsupported: false, downloaded: true, vramGB: 6.3, fitsNow: true },
    { id: "too-big", name: "Too Big", category: "create-images", mediaType: "image", unsupported: false, downloaded: true, vramGB: 13.2, fitsNow: false },
    { id: "not-downloaded", name: "Not Downloaded", category: "create-images", mediaType: "image", unsupported: false, downloaded: false, vramGB: 2.0, fitsNow: true },
  ];
  function fitFetch(url) {
    if (url === "/api/presets") return okJson({ presets: fitPresets });
    if (url === "/api/jobs/queue") return okJson({ running: 0, queued: 0, ids: [] });
    if (url === "/api/comfy/health") return okJson({});
    if (String(url).startsWith("/api/jobs")) return okJson([]);
    throw new Error("unexpected fetch " + url);
  }
  function panelNameById(els, id) {
    for (const group of els.chatModelList.children) {
      for (const child of group.children || []) {
        if (child.className === "chatModelItem" &&
          child.attrs && child.attrs["data-preset-id"] === id) {
          const nameEl = (child.children || []).find((c) => c.className === "chatModelName");
          return nameEl ? String(nameEl.textContent || "") : "";
        }
      }
    }
    return null;
  }
  const fitBox = chatSandbox({ presets: fitPresets, history: null, fetchImpl: fitFetch });
  await flush(); await flush(); await flush(); await flush(); await flush(); await flush();
  assert.equal(fitBox.els.chatModelPicker.value, "fit-small",
    "default pick is the smallest fitting downloaded preset");
  const fitOptions = fitBox.els.chatModelPicker.children.flatMap((g) => g.children);
  const bigOption = fitOptions.find((o) => o.value === "too-big");
  assert.ok(bigOption, "too-big preset stays in the picker");
  assert.equal(bigOption.disabled, false, "too-big row stays selectable (never disabled)");
  for (const id of ["fit-small", "fit-mid", "too-big", "not-downloaded"]) {
    const name = panelNameById(fitBox.els, id);
    assert.ok(name !== null, id + " row renders in the panel");
    assert.ok(!name.includes("⚠️"), id + " row has no VRAM suffix");
  }
  // User's recent pick still wins over the smart default (unchanged behavior).
  const recentBox = chatSandbox({ presets: fitPresets, history: null, fetchImpl: fitFetch });
  recentBox.els.chatModelPicker.value = "too-big"; // recent pick lands before the catalog resolves
  await flush(); await flush(); await flush(); await flush(); await flush(); await flush();
  assert.equal(recentBox.els.chatModelPicker.value, "too-big",
    "user recent pick is kept, smart default does not override it");
  // Unpinned branches: fitsNow null (ComfyUI down / unknown stats) stays
  // eligible for the default (fail open); missing/non-numeric vramGB
  // disqualifies even a downloaded, fitting preset.
  const unknownStatsPresets = [
    { id: "no-cost", name: "No Cost", category: "create-images", mediaType: "image", unsupported: false, downloaded: true, fitsNow: true },
    { id: "nan-cost", name: "NaN Cost", category: "create-images", mediaType: "image", unsupported: false, downloaded: true, vramGB: "lots", fitsNow: true },
    { id: "unknown-pricey", name: "Unknown Pricey", category: "create-images", mediaType: "image", unsupported: false, downloaded: true, vramGB: 9.5, fitsNow: null },
    { id: "unknown-cheap", name: "Unknown Cheap", category: "create-images", mediaType: "image", unsupported: false, downloaded: true, vramGB: 3.0, fitsNow: null },
  ];
  function unknownFetch(url) {
    if (url === "/api/presets") return okJson({ presets: unknownStatsPresets });
    if (url === "/api/jobs/queue") return okJson({ running: 0, queued: 0, ids: [] });
    if (url === "/api/comfy/health") return okJson({});
    if (String(url).startsWith("/api/jobs")) return okJson([]);
    throw new Error("unexpected fetch " + url);
  }
  const unknownBox = chatSandbox({ presets: unknownStatsPresets, history: null, fetchImpl: unknownFetch });
  await flush(); await flush(); await flush(); await flush(); await flush(); await flush();
  assert.equal(unknownBox.els.chatModelPicker.value, "unknown-cheap",
    "fitsNow null stays eligible: smallest unknown-stats preset wins the default");
  assert.ok(!(panelNameById(unknownBox.els, "unknown-cheap") || "").includes("⚠️"),
    "fitsNow null shows no VRAM warning suffix");

  console.log("figurine-chat-ui tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
