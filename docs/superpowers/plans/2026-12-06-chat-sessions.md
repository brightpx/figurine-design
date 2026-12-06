# Chat Sessions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Multiple server-persisted chat sessions with a ChatGPT-style left sidebar (new / switch / delete), without losing existing conversations.

**Architecture:** New `chat-sessions.js` store persists `data/chats/<uuid>.json`; `server.js` exposes CRUD under `/api/chats`. The chat client loads the session list, opens the most recent (migrating legacy `localStorage["figurineChat"]` on first run), debounces saves via `PUT`, and renders a sidebar (static ≥768px, drawer <768px) whose rows switch or delete sessions.

**Tech Stack:** Node/CommonJS, Express 5, vanilla JS, no new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-06-chat-sessions-design.md`

## Global Constraints

- Creating/switching/deleting one session never alters another session's messages.
- Session ids are UUIDs; validate with the existing `isValidId` — never build paths from raw client strings.
- Switching sessions stops the previous session's timers/polls before rendering the target.
- The model picker stays always visible in the header (not inside the collapsible settings panel).
- No rename or search UI (out of scope by human decision); title is auto-derived from the first user message.
- No new npm dependency; no paid API; generation behavior unchanged.

## Review Focus

- **First load with legacy localStorage history** → migrated to a server session, nothing lost — pinned in Task 3 VM test.
- **Create new session while one is open** → previous session's messages intact on disk — pinned in Task 1/3.
- **Delete the active session** → client switches to newest remaining (or fresh) — pinned in Task 3.
- **Switch while a job is running in the old session** → old timers stopped, no cross-session bubble writes — pinned in Task 3.
- **Traversal id (`../x`)** → 400, no file touched outside `data/chats/` — pinned in Task 1.

---

### Task 1: Chat session store and CRUD APIs

**Files:**
- Create: `chat-sessions.js`
- Modify: `server.js` (JSON limit + routes, near `/api/jobs`)
- Test: `tests/chat-sessions-api.test.js`

**Interfaces:**
- Consumes: `DATA_DIR` env (default `__dirname/data`), existing `isValidId` in `server.js`.
- Produces:
  - `chatSessions.list() -> [{id,title,createdAt,updatedAt,messageCount}]` sorted `updatedAt` desc
  - `chatSessions.get(id) -> session|null`, `create(title?) -> session`, `save(id, messages, title?) -> session`, `remove(id) -> boolean`
  - `GET /api/chats`, `GET /api/chats/:id`, `POST /api/chats`, `PUT /api/chats/:id`, `DELETE /api/chats/:id`
  - Session record: `{id, title, createdAt, updatedAt, messages}` in `data/chats/<id>.json`; writes are atomic-ish (write temp + rename).

- [ ] **Step 1: Write the failing test** (`tests/chat-sessions-api.test.js`) — temp `DATA_DIR`; create → list contains it; PUT messages → GET returns them; DELETE → GET 404; traversal id `..%2Fevil` → 400; unknown uuid → 404; `updatedAt` bumps on PUT and list order follows it.

- [ ] **Step 2: Run it and verify it fails**
Run: `node tests/chat-sessions-api.test.js` — Expected: FAIL (module/route missing).

- [ ] **Step 3: Implement** store module + routes; raise `express.json` limit to `10mb`.

- [ ] **Step 4: Run it and verify it passes**
Run: `node tests/chat-sessions-api.test.js && npm test` — Expected: PASS (wire the new test into `npm test`).

- [ ] **Step 5: Commit**
`git add chat-sessions.js server.js tests/chat-sessions-api.test.js package.json && git commit -m "feat: chat session store and CRUD APIs"`

---

### Task 2: Sidebar markup, styles and toggle

**Files:**
- Modify: `public/chat.html` (header/sidebar structure)
- Modify: `public/chat.css` (layout: static ≥768px, drawer <768px, rows)
- Test: pins in `tests/chat-ui.test.js`

**Interfaces:**
- Consumes: nothing from Task 1 at markup level (JS wiring is Task 3).
- Produces: `#chatSidebar` (with `#chatNewSession`, `#chatSessionList`), `#chatSidebarToggle`, `#chatSidebarBackdrop`; model picker remains in the always-visible top row.

- [ ] **Step 1: Write failing pins** in `tests/chat-ui.test.js`: ids exist; sidebar precedes the messages container in DOM order; toggle has `aria-expanded`; mobile CSS makes the sidebar a fixed drawer (`translateX(-100%)` until open); desktop CSS gives it a fixed column width.

- [ ] **Step 2: Run it and verify it fails**
Run: `node tests/chat-ui.test.js` — Expected: FAIL.

- [ ] **Step 3: Implement** markup + CSS (follow existing chat CSS patterns; keep the settings collapse from the previous change untouched).

- [ ] **Step 4: Run it and verify it passes**
Run: `node tests/chat-ui.test.js && node tests/chat-flow.test.js` — Expected: PASS (VM harnesses may need the new element ids added to their fake-DOM maps).

- [ ] **Step 5: Commit**
`git add public/chat.html public/chat.css tests/chat-ui.test.js tests/chat-flow.test.js && git commit -m "feat: add chat session sidebar layout"`

---

### Task 3: Client session lifecycle (load, migrate, save, switch, delete)

**Files:**
- Modify: `public/chat.js` (init/load, persist→debounced PUT, switch/delete handlers, sidebar wiring)
- Test: `tests/chat-flow.test.js` (VM scenarios), `tests/chat-ui.test.js` (pins)

**Interfaces:**
- Consumes: Task 1 APIs; existing `restore()` polling, `activeJobs` timers, `sourceFiles` map.
- Produces: `loadSessions()`, `openSession(id)`, `createSession()`, `deleteSession(id)`, `scheduleSave()`; state `activeSessionId`, `sessionList`.

- [ ] **Step 1: Write failing tests** — VM scenario: stub `/api/chats*`; seed legacy localStorage history → first load migrates (POST then PUT with seeded messages, localStorage key removed); send a message → debounced PUT observed; second VM scenario: two sessions in stub list → click second row → rendered messages are the second session's and first session received a final PUT.

- [ ] **Step 2: Run and verify fail**
Run: `node tests/chat-flow.test.js && node tests/chat-ui.test.js` — Expected: FAIL.

- [ ] **Step 3: Implement** in `chat.js`: replace localStorage load/persist with API-backed lifecycle; keep a `persist()`-compatible internal save entry point so existing call sites keep working; guard every async completion with the session id it belongs to (discard renders/polls for non-active sessions).

- [ ] **Step 4: Run and verify pass**
Run: `node tests/chat-flow.test.js && node tests/chat-ui.test.js && npm test` — Expected: PASS.

- [ ] **Step 5: Commit**
`git add public/chat.js tests/chat-flow.test.js tests/chat-ui.test.js && git commit -m "feat: server-backed multi-session chat lifecycle"`

---

### Task 4: Final verification

- [ ] **Step 1:** Full `npm test` exit 0.
- [ ] **Step 2:** Browser check at desktop and phone widths: create two sessions with different messages, switch back and forth (history intact), delete the active one (falls back correctly), reload (sidebar list + active session restored), migration from a pre-seeded localStorage history.
- [ ] **Step 3:** One README line describing multi-session chat storage.
- [ ] **Step 4:** Commit docs/test wiring leftovers if any.
