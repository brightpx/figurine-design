# Mobile Chat UI + Cloudflare Tunnel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the phone a ChatGPT-style chat front end backed by the existing local Arc generation stack, restore chat/jobs after reload, and expose it publicly through a Cloudflare Tunnel.

**Architecture:** The existing Express server keeps serving the desktop UI at `/` on desktop viewports and serves a new chat UI at `/chat` (and on narrow viewports at `/`). All generation still happens locally through the existing endpoints; the chat client assembles context, tracks jobs in `localStorage`, and polls the same status APIs. `cloudflared` on this Windows machine forwards a public hostname to `http://localhost:3000`; nothing generation-related runs on Cloudflare.

**Tech Stack:** Node/CommonJS, Express 5, static HTML/CSS/vanilla JS, existing `comfy.js`, existing multer endpoints, `localStorage`, Cloudflare Tunnel (`cloudflared`).

**Spec:** `docs/superpowers/specs/2026-12-04-mobile-chat-tunnel-design.md`

## Global Constraints

- Generation stays on the Intel Arc 130T 16GB machine; headless ComfyUI uses port `49001`; web server uses port `3000`.
- Never launch the AI Playground desktop app and never use its token.
- No paid API; no model upload to cloud; no new dependencies for the chat UI.
- Public access is open by design — no Cloudflare Access and no app-level password. README must state the risk.
- History lives in this browser's `localStorage` only; no server-side chat storage.
- Grouped picker shows only `3D`, `Image Gen`, `Image Edit`; hide Video / Audio / Chat groups.
- Qwen-Image-2.1 stays unsupported with its existing reason.
- Resolution options are exactly `512`, `768`, `1024`, `1536` px, applied to image/image-edit presets only.
- Safety Check defaults to `0`; XPU remains default; no CPU fallback.
- Uploads remain images only, max `15MB`.
- Reopen must restore chat, finish/poll running jobs, re-show done results, and offer retry for failed jobs.

## Review Focus

- **Narrow viewport opening `/`:** must land in chat without showing the desktop tab grid — pinned in Task 1 `/chat` route + redirect test.
- **Reload while a job is `running`/`queued`:** must resume polling, not show an empty chat — pinned in Task 2 `reconcileJobs` test.
- **Follow-up edit with no new attachment:** must silently reuse the last uploaded/generated image — pinned in Task 2 `buildContext` test.
- **Resolution `512` chosen on an image preset:** must reach latent/scheduler width/height, and must not mutate 3D jobs — pinned in Task 4 workflow test.
- **Public tunnel with no auth:** README must warn that anyone with the link can trigger generation — pinned in Task 6 doc test.

---

### Task 1: Chat route, page shell, and phone redirect

**Files:**
- Modify: `server.js:491-495` (add `/chat` GET before `express.static`)
- Create: `public/chat.html`
- Create: `public/chat.css`
- Modify: `public/index.html` (early redirect script)
- Test: `tests/chat-route.test.js`

**Interfaces:**
- Consumes: `express.static` already mounted on `public/`; `server.start(port)` pattern from `tests/preset-catalog.test.js`.
- Produces: `GET /chat` → 200 with `id="chatApp"`; `GET /` on viewport `<768px` → replaced with `/chat` by client script.

- [ ] **Step 1: Write the failing route test**

```js
// tests/chat-route.test.js
const assert = require("node:assert/strict");
const path = require("node:path");
process.env.DATA_DIR = path.join(require("node:os").tmpdir(), "fig-chat-route-" + process.pid);
const server = require("../server");
async function main() {
  const listener = server.start(0);
  await new Promise((r) => listener.once("listening", r));
  const base = `http://127.0.0.1:${listener.address().port}`;
  const chat = await fetch(base + "/chat");
  assert.equal(chat.status, 200);
  const html = await chat.text();
  assert.ok(html.includes('id="chatApp"') && html.includes('id="chatComposer"'));
  assert.ok(html.includes("/chat-context.js") && html.includes("/chat.js"));
  const index = await (await fetch(base + "/")).text();
  assert.ok(/matchMedia\(.*max-width:\s*767px/.test(index), "phone must redirect to chat");
  await new Promise((r) => listener.close(r));
  listener.stopRunner();
  console.log("figurine-chat-route tests PASS");
}
main().catch((e) => { console.error(e); process.exit(1); });
```

- [ ] **Step 2: Run it and verify it fails**

Run: `node tests/chat-route.test.js`
Expected: FAIL — `/chat` returns 404 / `chatApp` missing.

- [ ] **Step 3: Implement the route and shell**

In `server.js`, add `app.get("/chat", ...)` sending `public/chat.html` before `express.static`. In `public/chat.html`, create `#chatApp`, `#chatMessages`, `#chatModelPicker`, `#chatComposer` with attach input, resolution `<select>` (`512/768/1024/1536`), prompt textarea and send button; load `/chat-context.js`, `/chat.js`, `/chat.css`. In `public/index.html`, add a tiny head script that does `location.replace('/chat')` when `matchMedia('(max-width: 767px)').matches`. Create `public/chat.js` containing a single comment as a placeholder for Task 3. Keep desktop markup untouched.

- [ ] **Step 4: Run the test and the existing UI test**

Run: `node tests/chat-route.test.js && node tests/figurine-ui.test.js`
Expected: both PASS.

- [ ] **Step 5: Commit**

```bash
git add server.js public/chat.html public/chat.css public/chat.js public/index.html tests/chat-route.test.js
git commit -m "feat: add chat route, shell and phone redirect"
```

> `public/chat.js` may be a minimal placeholder here; Task 3 fills it.

---

### Task 2: Conversation state, context assembly, and reload reconciliation

**Files:**
- Create: `public/chat-context.js` (UMD-style: attaches `window.ChatContext`, and `module.exports` in Node)
- Test: `tests/chat-context.test.js`

**Interfaces:**
- Consumes: message shape `{id, role, type, text, imageUrl, jobId, status, presetId, resolution}`.
- Produces:
  - `ChatContext.buildContext(messages, presetId, resolution) -> {prompt, inputImage, resolution}`
  - `ChatContext.reconcileJobs(messages, jobsById) -> messages` (statuses `running|queued|done|failed`)
  - `ChatContext.groupPresets(presets) -> [{name, presets}]` with only allowed groups.

- [ ] **Step 1: Write failing tests**

```js
const C = require("../public/chat-context");
const msgs = [
  { role: "user", type: "text", text: "a cat astronaut" },
  { role: "assistant", type: "image", imageUrl: "/api/jobs/j1/image", jobId: "j1", status: "done" },
  { role: "user", type: "text", text: "make the suit blue" },
];
let c = C.buildContext(msgs, "flux2-klein-4b-edit", 1024);
assert.equal(c.inputImage, "/api/jobs/j1/image");
assert.match(c.prompt, /make the suit blue/);
assert.equal(c.resolution, 1024);
c = C.buildContext(msgs, "krea2-turbo", 512);
assert.equal(c.inputImage, null, "text-to-image must not attach the remembered image");
assert.equal(c.resolution, 512);
const jobs = { j1: { id: "j1", status: "running", log: ["gen 40%"] } };
assert.equal(C.reconcileJobs(msgs, jobs)[1].status, "running");
assert.equal(C.reconcileJobs(msgs, { j1: { status: "done" } })[1].status, "done");
const groups = C.groupPresets([
  { id: "x", name: "Pro 2 Image", category: "create-images", mediaType: "image", unsupported: false },
  { id: "y", name: "Video", category: "create-videos", mediaType: "video", unsupported: false },
]);
assert.deepEqual(groups.map((g) => g.name), ["Image Gen"]);
```

- [ ] **Step 2: Run it and verify it fails**

Run: `node tests/chat-context.test.js`
Expected: FAIL — `ChatContext` undefined.

- [ ] **Step 3: Implement the three pure functions**

`buildContext`: keep the last `user`/`assistant` text prompts (max 3) joined with newlines; use the most recent message with an `imageUrl` as `inputImage` only for presets whose `category === "edit-images"`; honour a fresh attachment in the latest user message over the remembered one. `reconcileJobs`: copy messages, map `jobId` to `jobsById[id].status` when present, leave others untouched. `groupPresets`: whitelist `edit-images` → `Image Edit`, `create-images` → `Image Gen`, `mediaType === "model3d"` → `3D`; drop `unsupported` presets and all other categories.

- [ ] **Step 4: Run the test**

Run: `node tests/chat-context.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add public/chat-context.js tests/chat-context.test.js
git commit -m "feat: chat context assembly and job reconciliation"
```

---

### Task 3: Render chat, grouped picker, composer, and persistence

**Files:**
- Modify: `public/chat.js` (replace placeholder)
- Modify: `public/chat.css`
- Test: `tests/chat-ui.test.js`

**Interfaces:**
- Consumes: `window.ChatContext` from Task 2; `/api/presets` endpoint.
- Produces: `ChatUI.render(messages)`, `ChatUI.append(msg)`, `ChatUI.persist(messages)`, `ChatUI.load()`; DOM ids from Task 1.

- [ ] **Step 1: Write failing static/syntax test**

```js
const fs = require("node:fs");
const html = fs.readFileSync("public/chat.html", "utf8");
const js = fs.readFileSync("public/chat.js", "utf8");
new Function(js); // must parse
assert.ok(html.includes("chatModelPicker") && html.includes("chatMessages"));
assert.ok(js.includes('localStorage.setItem("figurineChat"'));
assert.ok(js.includes("/api/presets") && js.includes("ChatContext.groupPresets"));
assert.ok(/max-width:\s*767px/.test(fs.readFileSync("public/chat.css", "utf8")));
```

- [ ] **Step 2: Run it and verify it fails**

Run: `node tests/chat-ui.test.js`
Expected: FAIL — `localStorage.setItem("figurineChat"` missing.

- [ ] **Step 3: Implement the UI**

Render user bubbles right, assistant/result bubbles left. Model picker is a `<select>` with `<optgroup>` per `ChatContext.groupPresets`. Composer file input accepts images only, resolution select uses the four pinned values, prompt textarea supports Thai and Enter-to-send. `persist` writes `figurineChat` JSON; `load` returns parsed array or `[]`. CSS uses a single column, `100dvh`, `env(safe-area-inset-bottom)`, 44px minimum tap targets, and scrollable message list.

- [ ] **Step 4: Run test + route test**

Run: `node tests/chat-ui.test.js && node tests/chat-route.test.js`
Expected: both PASS.

- [ ] **Step 5: Commit**

```bash
git add public/chat.js public/chat.css tests/chat-ui.test.js
git commit -m "feat: render chat bubbles, grouped picker and persisted composer"
```

---

### Task 4: Resolution override in generated workflows

**Files:**
- Modify: `comfy.js` (`buildWorkflow`)
- Test: `tests/workflow.test.js`

**Interfaces:**
- Consumes: `opts.resolution` number from `ChatContext.buildContext`.
- Produces: latent/scheduler nodes carry `width`/`height` equal to that number.

- [ ] **Step 1: Add failing test**

```js
const wf = comfy.buildWorkflow(
  { workflow: { n: { class_type: "EmptyFlux2LatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } } } },
  { resolution: 512 },
);
assert.equal(wf.n.inputs.width, 512);
assert.equal(wf.n.inputs.height, 512);
```

- [ ] **Step 2: Run it and verify it fails**

Run: `node tests/workflow.test.js`
Expected: FAIL — width still 1024.

- [ ] **Step 3: Implement**

In `buildWorkflow`, when `opts.resolution` is finite, set `width`/`height` on nodes with class `EmptyLatentImage`, `EmptyFlux2LatentImage`, `EmptyHiDreamO1LatentImage`, and `Flux2Scheduler` (only where those keys exist). Do not touch any other node type or 3D worker settings.

- [ ] **Step 4: Run tests**

Run: `node tests/workflow.test.js && node tests/new-image-presets.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add comfy.js tests/workflow.test.js
git commit -m "feat: apply chat resolution to image workflows"
```

---

### Task 5: Send flow — model popup, progress, polling, and reload recovery

**Files:**
- Modify: `public/chat.js`
- Test: `tests/chat-flow.test.js`

**Interfaces:**
- Consumes: `ChatContext.buildContext`, `reconcileJobs`; endpoints `/api/presets/:id/requirements`, `/api/models/download`, `/api/models/:id/status`, `/api/generate-image`, `/api/generate-edit`, `/api/jobs/:id`.
- Produces: `ChatUI.send()` and `ChatUI.restore()`; message status transitions `checking → downloading → running → done|failed`.

- [ ] **Step 1: Write failing static test**

```js
const js = require("node:fs").readFileSync("public/chat.js", "utf8");
new Function(js);
for (const needle of [
  "/api/presets/", "/api/models/download", "/api/models/", "/api/generate-edit",
  "/api/generate-image", "/api/jobs/", "ChatContext.reconcileJobs", "figurineChat",
]) assert.ok(js.includes(needle), `chat flow must use ${needle}`);
assert.ok(js.includes("restore()"), "chat must restore on load");
```

- [ ] **Step 2: Run it and verify it fails**

Run: `node tests/chat-flow.test.js`
Expected: FAIL — missing flow strings.

- [ ] **Step 3: Implement `send()` and `restore()`**

`send()` = check requirements → if `missing.length` show an in-chat card with one progress row per model polling `/api/models/:id/status` (percent + speed) and a “โหลดแล้ว gen ต่อ” button that POSTs `/api/models/download`; after all done, call the right generate endpoint with `buildContext` output. For 3D presets post multipart to `/api/jobs`; for edit presets post multipart to `/api/generate-edit`; otherwise POST JSON to `/api/generate-image`. Store returned `jobId` on the message and poll `/api/jobs/:id` every 3s until terminal. `restore()` loads `figurineChat`, calls `/api/jobs/:id` for unfinished jobs, applies `reconcileJobs`, reconnects polling for `running|queued`, restores image URL for `done`, and shows retry for `failed`.

- [ ] **Step 4: Run flow + full suite**

Run: `node tests/chat-flow.test.js && npm test`
Expected: all PASS.

- [ ] **Step 5: Commit**

```bash
git add public/chat.js tests/chat-flow.test.js
git commit -m "feat: chat send flow with model popup, polling and reload recovery"
```

---

### Task 6: Cloudflare Tunnel setup documentation

**Files:**
- Modify: `README.md`
- Test: `tests/cloudflare-doc.test.js`

**Interfaces:**
- Consumes: web server on `http://localhost:3000`.
- Produces: reproducible `cloudflared` commands and an explicit public-access warning.

- [ ] **Step 1: Write failing doc test**

```js
const doc = require("node:fs").readFileSync("README.md", "utf8");
for (const s of ["cloudflared tunnel create", "cloudflared tunnel run", "hostname:", "http://localhost:3000", "figurine.example.com", "ใครได้ลิงก์"]) {
  assert.ok(doc.includes(s), `README must document ${s}`);
}
```

- [ ] **Step 2: Run it and verify it fails**

Run: `node tests/cloudflare-doc.test.js`
Expected: FAIL.

- [ ] **Step 3: Write the README section**

Document: install `cloudflared` on Windows; `cloudflared tunnel login`; `cloudflared tunnel create figurine`; config file with `tunnel:` UUID, `ingress` rule `hostname: figurine.example.com` → `service: http://localhost:3000`; DNS CNAME to `<tunnel-id>.cfargotunnel.com`; `cloudflared tunnel run figurine`; install as Windows service. State that the machine must stay on, that the hostname is a placeholder, and that **anyone with the link can trigger generation/downloads** because no auth was requested.

- [ ] **Step 4: Run the doc test**

Run: `node tests/cloudflare-doc.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add README.md tests/cloudflare-doc.test.js
git commit -m "docs: Cloudflare Tunnel setup for mobile chat"
```

---

### Task 7: Final verification

**Files:** none (verification only)

- [ ] **Step 1: Run the full suite**

Run: `npm test`
Expected: all suites PASS, including `chat-route`, `chat-context`, `chat-ui`, `chat-flow`, `cloudflare-doc`, and all pre-existing suites.

- [ ] **Step 2: Browser check at phone width**

Open `/chat` with viewport `390x844`, confirm: no desktop tabs, grouped picker shows only 3D/Image Gen/Image Edit, resolution select has 512/768/1024/1536, attach + prompt + send are reachable without horizontal scroll.

- [ ] **Step 3: Browser check reload recovery**

Start a generation, reload mid-run, confirm the chat reappears with the same job still polling; after done, confirm the image bubble reappears.

- [ ] **Step 4: Commit any fixes found**

```bash
git add -A && git commit -m "fix: issues found in phone chat verification"
```
