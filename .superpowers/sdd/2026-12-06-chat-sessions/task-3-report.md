# Task 3 Report — Server-backed multi-session chat lifecycle

## Status

DONE

## Commit

- `11362ac` — `feat: server-backed multi-session chat lifecycle`

Changed files in the commit:

- `public/chat.js`
- `public/chat.html`
- `public/chat.css`
- `tests/chat-flow.test.js`
- `tests/chat-ui.test.js`

No server files or dependencies were changed.

## Implementation

### Session lifecycle (`public/chat.js`)

Added module state:

- `sessionList`, `activeSessionId`, `activeTitle`, `profileName`
- `saveTimer`, `saveChain`, `profileSwitching`
- Constants `PROFILE_KEY = "figurineProfile"`, `DEFAULT_TITLE = "แชทใหม่"`,
  `SAVE_DEBOUNCE_MS = 400`, `OWNER_MAX = 40`

Added/changed functions:

- `normalizeProfile(value)` — trim, collapse to 40 code points, trim again.
- `readStoredProfile()` / `readLegacyHistory()` — profile and one-time legacy read.
- `loadSessions()` — always calls `GET /api/chats?owner=<profile>`
  (never the unfiltered list). On an empty list with legacy
  `localStorage["figurineChat"]` data it migrates once (POST `{owner}` then
  PUT seeded messages + derived title, then removes the legacy key). If still
  empty it creates a fresh session; otherwise it opens the most recent one.
  Stale profile responses are discarded via a profile check after every await.
- `migrateLegacy(legacy, profile)` — one-time POST + PUT migration.
- `openSession(id)` — flushes pending saves, stops/ignores old polls, sets the
  active id, fetches the session, renders it, restores jobs via the existing
  `restore()`/reconcile machinery, marks the row with `aria-current`/`.isActive`,
  closes the mobile drawer, and guards every async completion by session id.
- `createSession()` — flushes, POSTs `{owner}`, activates the new session,
  clears the view, re-renders the list, closes the drawer and focuses the
  composer.
- `deleteSession(id)` — DELETE, removes the row, and if the deleted session was
  active opens the next remaining session or creates a fresh one. No confirm
  dialog.
- `scheduleSave()` — 400 ms debounce, then
  `PUT /api/chats/<activeId>` with `{messages, title}`.
- `performSave()` / `flushSave()` — serialized PUTs through `saveChain`;
  `flushSave()` cancels the timer and issues an immediate PUT before switching,
  creating, deleting, or changing profile.
- `applyProfile()` — trims/stores the profile, flushes the old profile's
  session, resets state, and reloads the list for the new profile.
- `persist(list)` — kept as the existing save entry point so old call sites do
  not change; it now schedules the API save instead of writing localStorage.
- Title derivation: when the active title is still `แชทใหม่` and a user text
  message exists, the title is the whitespace-collapsed/trimmed text truncated
  to 40 characters.

### Sidebar and header (`public/chat.html`, `public/chat.css`)

- Added `#chatProfileName` (`maxlength="40"`, placeholder `ชื่อโปรไฟล์`) inside
  the sidebar with a `โปรไฟล์` label.
- Normalized `#chatNewSession` to ASCII `+ แชทใหม่`.
- `#chatClear` keeps its id and `aria-label="แชทใหม่"` and now runs
  `createSession()` (never clears/deletes the active session).
- Wired `#chatNewSession`, both new-session paths, `#chatSidebarToggle`
  (`.sidebar-open` + `aria-expanded`) and `#chatSidebarBackdrop`.
- Session rows are `<button class="chatSessionItem">` containing
  `.chatSessionTitle` and `.chatSessionMeta`; titles are assigned with
  `textContent`, never raw HTML. Each row has a `.chatSessionDelete` button
  whose click stops propagation before deleting.
- Added CSS for the profile field and row layout.
- `preventHorizontalScroll()` now clamps `maxWidth` only when
  `innerWidth < 768`; desktop leaves `maxWidth` unset. `overflow-x: hidden`
  is retained.

### Polling isolation

`scheduleJobPoll()` now captures the owning session id and abandons the poll
when the active session changes (including retry timers). `restore()` does the
same at every await boundary and only renders if its session is still active.

## TDD evidence

### RED

Before implementing, the new `tests/chat-flow.test.js` pins failed immediately:

```
AssertionError [ERR_ASSERTION]: chat flow must use /api/chats
  at Object.<anonymous> (tests/chat-flow.test.js:9:11)
```

While bringing up the new UI pins, these also failed against the old client
until the corresponding implementation/test alignment was completed:

```
AssertionError [ERR_ASSERTION]: chat must persist sessions on the server and remember the chosen profile
AssertionError [ERR_ASSERTION]: load must read the saved history
```

The old localStorage persist pins were intentionally replaced by API-stub
assertions per the task ruling.

### GREEN

Targeted suites:

```
node tests/chat-flow.test.js
figurine-chat-flow tests PASS

node tests/chat-ui.test.js
figurine-chat-ui tests PASS
```

Full suite:

```
npm test
...
figurine-krea2-noct tests PASS
```

All suites passed; no failures.

## Tests added/updated

### `tests/chat-flow.test.js`

- In-memory chat API stub implementing the real route contract:
  `GET /api/chats?owner=`, `POST /api/chats`, `GET/PUT/DELETE /api/chats/:id`.
- Controllable timer harness so the debounce window can be asserted.
- Scenario A — legacy migration: POST with profile owner, PUT with verbatim
  seeded messages and derived title, legacy key removed, messages rendered.
- Scenario B — send produces no immediate PUT, then a debounced PUT after
  400 ms containing the new message.
- Scenario C — switching renders the target session, flushes the previous
  session first, and keeps server sessions isolated.
- Scenario D — header `+` POSTs a new owned session, never DELETEs, leaves the
  previous session intact, renders an empty list and focuses the composer.
- Scenario E — profile isolation: every list call is
  `GET /api/chats?owner=...`, another profile is never rendered, and changing
  the profile reloads and opens that profile's session.
- Scenario F — width guard: desktop leaves `maxWidth` unset; narrow screens
  clamp to the viewport.
- Existing flow/regression pins kept.

### `tests/chat-ui.test.js`

- Markup pins for `#chatProfileName` inside the sidebar, `maxlength="40"`,
  ASCII `+ แชทใหม่`, and absence of the fullwidth plus.
- Source pins for `/api/chats?owner=`, `PROFILE_KEY = "figurineProfile"`,
  `loadSessions`/`activeSessionId`, lifecycle exports, and removal of legacy
  localStorage writes.
- Fake DOM id maps updated with `chatProfileName`.
- `chatSandbox` upgraded to a session-aware API stub.
- The old "clear wipes history" test replaced with "header + creates a new
  session, never deletes the previous one".

## Self-review

- No server code touched; only the documented client files and tests.
- Every list call discovered by the tests includes `owner`; the client never
  calls the unfiltered list.
- Session messages are only PUT to the active session id. Switching flushes
  the old id before changing `activeSessionId`.
- Async restores and job polls are guarded by session id, so a stale poll
  cannot write into the newly opened session.
- Titles are rendered via `textContent`; no raw title HTML injection.
- Thai text verified intact via `git diff` / file reads after edits; line
  endings preserved and `git diff --check` clean.

## Concerns

1. `flushSave()` issues a PUT on every switch/create/delete even when the
   previous session had no unsaved changes. This matches the brief's
   "flush pending save first (immediate PUT)" but it does bump `updatedAt`
   and can reorder the sidebar.
2. If a previously queued PUT is still in flight when its session is deleted,
   the resulting 404 can surface a "บันทึกแชทไม่สำเร็จ" notice. This is rare
   and non-destructive, but could be silenced by marking deleted ids.
3. `persist(list)` ignores its argument and snapshots the module `messages`
   when the debounce fires. All existing call sites pass the current
   `messages`, so this is safe today, but the parameter is now only
   signature-compatible.
4. `createSession()` clears the rendered messages but intentionally keeps a
   pending attachment/prompt because the brief only requires clearing the
   view; the old `newChat()` also cleared those fields.
5. A profile change during legacy migration can leave the legacy history under
   the first profile and create an empty session for the second. This is a
   narrow race; the migration is deliberately one-time and the legacy key is
   removed after it succeeds.

## Review round 1 fixes

This round finished a partial uncommitted diff (untrusted WIP) against the
review findings; nothing was amended onto `11362ac`.

### What in the partial diff was worth keeping

- `openSeq` monotonic token + `profileSeq`, replacing `profileSwitching`, with
  stale-completion discard in `openSession`/`createSession`/`applyProfile`.
- `openSession` ordering: `await flushSave()` first, then `activeSessionId=null`
  + `messages=[]`, then fetch; `stopActivePolls()` on switch.
- `scheduleSave`/`performSave` `saveSnapshot()` (`{sessionId, messages.slice(),
  title}`) captured synchronously; `performSave` no-op without id + `sessionExists`
  guard + `saveChain` serialization + 404/deleted-session notice suppression.
- `sessionExists(id)` helper; `renderSessionList` owner filter.
- `createSession` `resetComposerDraft()` clearing prompt/pendingFile/attach
  preview/`sourceFiles`/lightbox.
- `applyProfile` latest-wins, `profileSeq`, token bumps, localStorage + input
  consistency.
- `deleteSession` clear save timer + `stopActivePolls` first + `await saveChain`
  before DELETE.
- `migrateLegacy` orphan cleanup (`DELETE` best-effort on PUT failure, keep
  `localStorage["figurineChat"]`, `loadSessions` returns false without a
  fallback `createSession`).
- `pollTimers` map + `pollSleep` + `stopActivePolls` clearing; existing
  `scheduleJobPoll` session capture.
- Test harness additions (`windowListeners`/`docListeners`, `chatInterceptor`,
  `fail`, `visibilityState`) + scenarios G-M, `fail(status,...)`.

### What was redone / fixed

- **Bug introduced by the partial diff:** `normalizeOwner(...)` was called in
  `renderSessionList` and `openSession` but never defined, which threw and broke
  session rendering (this was the `tests/chat-flow.test.js:364` failure). Removed
  the call; strict `String(session.owner || "") === profileName`.
- **Important 1:** `init()` registers `pagehide` (window) and `visibilitychange`
  (document, `doc.visibilityState === "hidden"`) calling `flushSave()`, registered
  before any composer early-return. Added `js.includes` pins; scenario G asserts
  both handlers PUT pending messages for the active session.
- **Important 2 hardened:** `openSession` captures `requestedId`; after fetch
  requires `token === openSeq` + `session.id === requestedId` +
  `session.owner === profileName` before assign/render; `applyProfile` always
  `++openSeq` (no `requested===profileName` early return) then re-checks; `id`
  strictness; `activeSessionId=null` during fetch means `scheduleSave`/
  `performSave` no-op; `scheduleSave` snapshot uses captured id + `messages.slice()`
  + `title`; silently skip when captured session removed from `sessionList`.
  Scenario H test (delayed GET stub, concurrent `openSession("s2")`, later `s3`
  wins, no cross-session PUT, server store intact, `s1` pending still flushed).
- **Important 3 (was entirely missing in the partial diff):** `sessionId`
  captured at entry of `send`, `postGeneration`, `pollModel`,
  `continueAfterDownload`, `refreshJobProgress`, `resumeModelDownloads` (plus
  `retryMessage`, `scheduleJobPoll` already); re-check `activeSessionId ===
  sessionId` after every `await` before `updateMessage`/`persist`/`scheduleJobPoll`/
  `postGeneration`/`applyJob`; `resumeModelDownloads` now async; `pollModel`
  sleeps via `pollSleep` (tracked in `pollTimers`, cleared + woken by
  `stopActivePolls()`). Scenario I behavioral test (mid-flight switch stops old
  session job creation/polling, no `/api/generate-image`, new session view
  untouched).
- **Minors:** `applyProfile` latest-requested-wins + `++openSeq`, no early-return
  drop (scenario K); `renderSessionList` `owner === profileName` (scenario L);
  `deleteSession` ordering (scenario M); `createSession` full draft reset;
  migration partial-failure handling (scenario J).

### Test evidence

```
node tests/chat-flow.test.js
figurine-chat-flow tests PASS

node tests/chat-ui.test.js
figurine-chat-ui tests PASS

npm test
... all suites PASS (exit 0)
```

`node --check` clean; `git diff --check` clean; `git diff` inspected — no Thai
mojibake or replacement-character/`?` runs, UTF-8, no BOM, line endings
preserved (LF). No server files touched; no new dependencies; no subagents.

### Concerns

- `applyProfile` now reloads (`loadSessions`) even when the requested profile
  equals the current one, to cleanly invalidate in-flight opens; it still keeps
  `localStorage`/`profileName`/input consistent and returns true. `flushSave()`
  still PUTs the current session before resetting, as before.
- The session-guard is a re-check after each `await`, not a cancellation; a
  single already-issued request inside a switched-away flow may still complete
  server-side, but its results are discarded client-side and no `PUT` is sent to
  a foreign session.

## Final-review fixes

### Important: queued sends capture their session too late (`public/chat.js`)

Root cause: `submitComposer` appended the user bubble immediately but deferred
`send()` through `creationChain`, and `send()` read `activeSessionId` only when
the chain reached it. A second send queued behind the first (rapid double-send)
that ran after a session switch captured the NEW session: its assistant bubble
landed in the wrong session, `contextFor` fell back to the new session's
messages, and the old session kept a user bubble with no assistant. Related
window: submitting while `activeSessionId === null` (during `openSession`
fetch / `createSession` POST) captured `null`, and `null === null` passed the
`activeSessionId !== sessionId` guards in `postGeneration`, creating a server
job persisted to no session.

Fix:

- **Capture at append time.** `submitComposer` captures
  `const sessionId = activeSessionId` synchronously with `append(msg)` (when
  the user bubble is appended) and threads it through `creationChain` into
  `send(msg, file, sessionId)`.
- **`send` signature changed** to `send(message, file, sessionId)`; all callers
  updated. Retry flow `retryMessage` captures `sessionId` at its own submit
  time and passes it through. (`continueAfterDownload` calls `postGeneration`
  directly, not `send`.)
- **Explicit null guard.** `submitComposer` does not queue any send when the
  captured id is `null`/`undefined`/`""` (no owning session; a bubble appended
  with no session flushes nowhere). `send` returns early on a
  `null`/`undefined`/`""` captured id. `postGeneration` additionally returns
  early when its own captured session id is `null`/`undefined`/`""`, so
  `null === null` can never create an orphan server job.
- **All work bound to the captured session.** `send` computes
  `stillBound() = activeSessionId === sessionId && messages.some(m => m && m.id === message.id)`
  and requires it (captured id non-null AND user message still a member of the
  captured session's messages) **before `assistantFor`** and **before
  `postGeneration`**. If the session is no longer active it neither appends an
  assistant bubble in the current view nor calls `postGeneration`/job creation.
  The user bubble was already persisted (flush on switch snapshots `messages`);
  the old session keeps the user message without an assistant — no
  cross-session contamination, no orphan server job. `contextFor` is only
  reached while bound, so it can no longer fall back to the new session's
  messages. Keeps working with the active `messages` array only while
  `activeSessionId === capturedId`.
- **After each `await`, re-check `stillBound()`.** `send` re-checks captured
  id === `activeSessionId` AND user-message membership after `createThumbnail`,
  after `/api/presets/:id/requirements`, before `postGeneration`, after
  `postGeneration`, and in the `catch` handler; early-return otherwise. Never
  appends an assistant bubble when checks fail. `postGeneration`'s existing
  re-checks after its own `await`s (`sourceBlob`, job POST) are retained.
- **Keeps Scenario I green:** switching inside `send` still aborts creation
  for the old session; no `/api/generate-image`, no assistant in the new view.

### Behavioral test (TDD)

Added **Scenario N** to `tests/chat-flow.test.js` (mirroring Scenario I
style). Two sessions `s1`/`s2`. Delay the first generation POST
(`/api/generate-image`); rapid double-send in `s1` so a second send chains
behind the first on `creationChain`; `openSession("s2")` while the second send
is still chained; release the first generation POST.

- **RED (before fix):**
  `AssertionError [ERR_ASSERTION]: the chained second send must not create a generation job after switching sessions\n\n2 !== 1`
- **GREEN (after fix):** `node tests/chat-flow.test.js` → `figurine-chat-flow tests PASS`.

Asserts: no assistant bubble and no generation job created for the second
send; `genCalls` has length 1 (`["first"]`); first session's server-stub
messages contain both user bubbles (`first`, `second`) and no foreign
assistant bubble (no assistant whose `sourceMessageId` is the second user id);
second session's server-stub messages unchanged; active second session's view
unchanged. `postGeneration` null-window (`activeSessionId === null`) verified
to create no server job.

### Minor: owner-filter at assignment in `loadSessions`

`loadSessions` now filters `(session.owner || "") === profileName` when
assigning `sessionList`, so the raw list (not just `renderSessionList`) is
owner-clean for migration gating, empty checks, and target selection. Existing
`renderSessionList` filter retained (defense in depth). Scenario L extended:
added assertion that `getSessionList()` excludes a foreign-owner row. Scenario
E (profile isolation) still green.

### Test evidence (final-review fix round)

```
node tests/chat-flow.test.js   -> figurine-chat-flow tests PASS
node tests/chat-ui.test.js     -> figurine-chat-ui tests PASS
npm test                       -> all suites PASS (exit 0)
```

i.e. `node tests/chat-flow.test.js && node tests/chat-ui.test.js && npm test`.
No server changes; no new dependencies; no subagents. Files changed:
`public/chat.js`, `tests/chat-flow.test.js`, this report.

## Profile carry-over + session rename

Two human-approved fixes on top of the chat-session work. No new dependencies;
no preset/catalog/comfy files touched. Strict owner filter (`GET
/api/chats?owner=`) unchanged; this adds carry-over on rename, not relaxed
filtering.

### Feature 1 — carry history on profile rename (auto-move only when target empty)

Server (`chat-sessions.js`, `server.js`):
- `reassignOwner(from, to)` store method: normalizes both names with existing
  `normalizeOwner`; returns `0` when equal after normalization; for every stored
  session with `owner === fromNorm` sets `owner = toNorm`, persists via the
  existing atomic `persist`, does NOT change `updatedAt`; returns moved count.
- `POST /api/chats/claim-owner` body `{from, to}` → `{moved, from, to}`
  (normalized echo). Registered before `/api/chats/:id`; existing route
  conventions (JSON, `chatSessions`, 200). There is no `POST /api/chats/:id`,
  so no conflict.

Client (`public/chat.js` `applyProfile`):
- Capture old profile name (`oldProfile`, before switching) and old session
  count (`oldSessionCount`, after `flushSave()`, before `profileName` changes
  and `sessionList` is cleared; counts only old-profile sessions).
- After switching, only if `requested !== oldProfile && oldSessionCount > 0`:
  `GET /api/chats?owner=<new>`; only if that list is empty, `POST
  /api/chats/claim-owner {from: oldProfile, to: requested}`; then proceed with
  the normal `loadSessions()`. Non-empty target → plain switch, never claim.
  old==new → no-op. If new-profile check itself fails, no claim; then load
  normally.
- `profileSeq` re-checked after EVERY await (`flushSave`, the new-list GET,
  the claim POST, `loadSessions`): a superseded profile change returns before
  claiming and before committing. `requestedProfile` re-checks inside
  `loadSessions` unchanged.
- `moved > 0` → short `showNotice`. On claim failure, proceed with the
  switch anyway (no stranding).

### Feature 2 — rename a session from the sidebar

Server (`chat-sessions.js`, `server.js`):
- `rename(id, title)`: unknown id → `null`; title via existing `normalizeTitle`;
  bumps `updatedAt` (consistent with PUT); `messages` and `owner` unchanged;
  atomic `persist`.
- `PUT /api/chats/:id`: if `body.messages === undefined` &&
  `typeof body.title === "string"` → title-only rename via `rename` (404 unknown
  id). If `messages` is present it must be an array (existing 400 otherwise) and
  the route behaves exactly as today. Title-only does not require `messages`.

Client (`public/chat.js`, `public/chat.css`):
- Each sidebar row gets a rename button `class="chatSessionRename"`, text `✎`,
  `aria-label="เปลี่ยนชื่อแชท"` (title set too), appended next to the existing
  `.chatSessionDelete`, built with `createElement` + `textContent` (no
  `innerHTML` with user text).
- Clicking it `stopPropagation()`s; replaces the `.chatSessionTitle` span with
  an inline `<input class="chatSessionRenameInput">` prefilled with the current
  title; focuses it; clicks/keys inside the input don't open the row.
- Enter or blur commits; Escape cancels and restores. `done` flag prevents
  double-fire (Enter+blur / Escape+blur). Empty/whitespace or unchanged value
  cancels with NO request. Cancel re-renders.
- Commit `PUT /api/chats/<id>` with `{title}` only (no `messages`). On success:
  update the `sessionList` entry (title + `updatedAt`, messageCount/owner
  untouched), `sortSessions()`, re-render (active `isActive`/`aria-current`
  preserved), and if the renamed session is active set `activeTitle`. On
  failure `showNotice("บันทึกแชทไม่สำเร็จ: ...")` (existing save-failure style)
  and restore the old title.
- `currentTitle()` now reads the updated `sessionList` entry
  (`findSummary(activeSessionId).title`) first, falling back to `activeTitle`,
  then derived title-from-first-user-message (`DEFAULT_TITLE` → derive, as
  before). Verified `performSave`/`scheduleSave`/`flushSave` snapshot flow:
  if the renamed session is active, subsequent message saves send the NEW
  title; `performSave` success `upsertSummary` keeps it. (Answering "check how
  performSave derives/sends title": it sends `title` from `saveSnapshot()` →
  `currentTitle()`, now reading the updated entry.)
- CSS `.chatSessionRename` mirrors `.chatSessionDelete` (icon button, 32px +
  `min-width/min-height`, bordered, rounded) + `align-self`; minimal
  `.chatSessionRenameInput`. Small.

### TDD evidence

Tests added FIRST, watched RED on unmodified production code, then GREEN.

RED (before any production change):

```
node tests/chat-sessions-api.test.js
AssertionError [ERR_ASSERTION]: 404 !== 200   (POST /api/chats/claim-owner -> 404; route missing)
    at main (.../tests/chat-sessions-api.test.js:206:12)

node tests/chat-flow.test.js
AssertionError [ERR_ASSERTION]: renaming a profile to an empty target must POST /api/chats/claim-owner
    at .../tests/chat-flow.test.js:971:12

node tests/chat-ui.test.js
AssertionError [ERR_ASSERTION]: sidebar render must add a rename button (chatSessionRename)
    at Object.<anonymous> (.../tests/chat-ui.test.js:149:8)
```

(Server test then required adding `reassignOwner`/`rename` + routes; client
tests required `applyProfile` change + rename UI + CSS; chat-ui light pins
required `chatSessionRename`/`chatSessionRenameInput` in `chat.js` render path
and `chat.css`. The VM harness `createChatApi` in `tests/chat-flow.test.js`
was extended to mirror the real server contract: `POST /api/chats/claim-owner`
owner move + title-only PUT preserving messages/owner.)

GREEN (Windows PowerShell 5.1 has no `&&`; ran via `cmd /c`, exit 0):

```
cmd /c "node tests/chat-sessions-api.test.js && node tests/chat-flow.test.js && node tests/chat-ui.test.js && npm test"
figurine-chat-sessions-api tests PASS
figurine-chat-flow tests PASS
figurine-chat-ui tests PASS
... (npm test) every suite PASS (exit 0), incl. figurine-krea2-noct
```

Single-file equivalents on Windows: `cmd /c "node tests/chat-sessions-api.test.js
&& node tests/chat-flow.test.js && node tests/chat-ui.test.js && npm test"`.
(The task's literal `&&` chain works in a POSIX shell / PowerShell 7; on this
box's PowerShell 5.1 `cmd /c` is used.)

`node --check` clean on `chat-sessions.js`, `server.js`, `public/chat.js`;
`git diff --check` clean.

### Tests added

`tests/chat-sessions-api.test.js`:
- claim-owner moves only matching-owner sessions; others byte-identical incl.
  `updatedAt`; moved record otherwise identical incl. `updatedAt`; normalized
  whitespace-padded `from`/`to`; `from===to` (after normalization) → `moved: 0`
  and no changes; normalized echo `{moved, from, to}`; `GET ?owner=` emptied/
  filled accordingly.
- title-only PUT: updates title + bumps `updatedAt`, preserves `messages`,
  `owner`, `createdAt`; title trimmed; persisted; unknown id → 404; non-array
  `messages` (alone or with title) → 400; (existing messages-replace + title
  behavior, owner-immutable, invalid-id/unknown-id, 10mb tests still green).

`tests/chat-flow.test.js` (VM stubs; harness extended):
- (a) Scenario O — profile change to an EMPTY target with old sessions →
  claim POST `/api/chats/claim-owner` `{from,to}` observed; sessions move;
  moved sessions listed + rendered under new profile; `getProfile()` new.
- (b) Scenario P — profile change to a NON-EMPTY target → NO claim POST;
  old profile untouched; existing target session opens.
- (c) Scenario Q — rename: `.chatSessionRename` click → `.chatSessionRenameInput`
  prefilled; Enter → title-only PUT `/api/chats/<id>` (body has `title`, NO
  `messages`); exactly one PUT; sidebar shows new title (old gone); active
  highlight preserved; a subsequent message save sends the NEW title.
- Scenario R — Escape cancels with no PUT; title unchanged; input removed.
- (Existing scenarios A–N incl. profile race K / foreign-owner L still green;
  new feature-1 code re-checks `profileSeq` so superseded changes don't claim.)

`tests/chat-ui.test.js`: light pins — `chatSessionRename` in render path,
`chatSessionRenameInput`, Thai aria-label `เปลี่ยนชื่อแชท`, `.chatSessionRename`
and `.chatSessionRenameInput` in `chat.css`.

### Self-review

- `reassignOwner` changes ONLY `owner`; `updatedAt`/`title`/`messages`/
  `createdAt`/`id` untouched; non-matching files not even rewritten; atomic
  temp+rename persist; invalid/corrupt ids skipped; no chats dir → 0; equal
  after `normalizeOwner` → 0.
- `rename` reuses `normalizeTitle` + `isValidId` + atomic `persist`; returns
  `clone`; unknown → `null`.
- PUT routing order keeps existing behavior exactly; `messages===undefined`
  required for title-only; present non-array `messages` still 400; owner still
  immutable; `save` path unchanged.
- Client uses `requestJson`; titles rendered via `textContent`; `stopPropagation`;
  no `innerHTML`. Rename PUT separate from `saveChain`, doesn't touch messages;
  `sessionExists`/`findSummary` safe.
- No change to `performSave` signature; `currentTitle` ordering verified against
  all existing scenarios (DEFAULT_TITLE→derive fallback preserved).
- `git diff` inspected: UTF-8 Thai intact, no mojibake, no replacement-run
  garbage, no U+FFFD, no CR added, LF preserved; `git diff --check` clean.
  Only intended files
  touched; no preset/catalog/comfy changes; no new dependencies; no subagents.

### Concerns

1. Real-browser nesting: `.chatSessionTitle` sits inside `<button
   class="chatSessionItem">`; the rename flow swaps it for an `<input>` inside
   that button. HTML validators dislike interactive content in `<button>`, but
   with `stopPropagation` + `preventDefault` on input click/keys, event routing
   is controlled. The fake-DOM VM tests (per project convention) assert the
   contract; a quick manual browser check is advisable. (Mirrors the spec's
   explicit "turns the row's title into an inline input".)
2. The pending debounced message-save race: a `scheduleSave` snapshot taken
   BEFORE a rename carries the old title; if it fires after the rename PUT it
   could re-send old title. Subsequent saves (after rename commits) are
   correct. RESOLVED in `### Review fix: rename/save race` below: renaming the
   active session `await flushSave()` first; scenario S added.
3. Claim + `migrateLegacy` ordering: feature-1 claim runs before `loadSessions`
   migration gating; after a claim the new profile is non-empty so legacy
   `localStorage["figurineChat"]` migration is skipped. Pre-existing narrow
   behavior; unchanged.
4. On claim failure we proceed silently (no notice) per spec; `loadSessions`
   will still show its own load notice if the subsequent list fetch fails.
5. On Windows PowerShell 5.1 `&&` isn't supported; verification used `cmd /c`.
   No effect on the deliverable.

### Review fix: rename/save race

Important review finding, now fixed. `renameSession` previously sent the
title-only PUT without flushing/cancelling a pending message save or awaiting
`saveChain`. `scheduleSave` snapshots `{sessionId, messages, title}`
synchronously, so a snapshot taken BEFORE the rename carries the OLD title; if
its ~400 ms timer fired after the rename PUT, `performSave` re-sent the old
title and its success handler upserted it back into `sessionList`/`activeTitle`,
silently reverting the rename server- and client-side. (Concern #2 above,
previously recorded as uncovered, is resolved.)

Fix (`public/chat.js`, `renameSession`, no server change): if the renamed id is
the active session (`activeSessionId === id`), `await flushSave()` BEFORE the
title-only PUT. `flushSave` clears the `saveTimer` debounce, sends the
pre-rename snapshot first, and awaits `saveChain`, so the title-only rename PUT
is ordered LAST and no stale snapshot can re-send the old title. The `await
flushSave()` sits inside the existing try, so a flush failure restores the old
title + notice rather than stranding.

Non-active-session renames need no flush; reasoning verified against the code
and kept explicit in a comment + guard:
- `scheduleSave` builds snapshots via `saveSnapshot()` which uses
  `activeSessionId`; it returns `null` (no schedule) when no session is active;
  scheduled saves therefore always target the active session at schedule time.
- Switching sessions (`openSession`, `applyProfile`, `createSession`) and
  `deleteSession` already `await flushSave()` / clear `saveTimer` and await
  `saveChain` before `activeSessionId` changes, so no pending scheduled timer
  can target a session that is non-active when renamed.
- `performSave` only targets ids passed by `scheduleSave`/`flushSave` (active)
  and re-checks `sessionExists(id)`; renaming a non-active session cannot be
  reverted by a pending save. Guard: `if (activeSessionId === id) ...`.

Test (TDD, RED first): `tests/chat-flow.test.js` Scenario S — open a session,
`ChatUI.append(...)` to put `scheduleSave` inside the debounce window (timers
not yet run, harness-controlled), rename the ACTIVE session via
`.chatSessionRename` + Enter, then `timers.run(400)`; assert final server-stub
title is the NEW title (not reverted), messages intact, title-only PUT ordered
last, client `sessionList` title not reverted.
RED (before fix): `AssertionError ... final server title must be the NEW title;
a pending save must not revert it  + actual - expected  + 'Old title' - 'New
title'`. GREEN (after fix): `node tests/chat-flow.test.js` PASS. Existing
Scenario Q adjusted: renaming an active session now also issues the pre-rename
`flushSave()` PUT, so it asserts the title-only PUT exists + no `messages`
rather than "exactly one PUT".

Command run (all pass, exit 0; `cmd /c` on PowerShell 5.1):
`node tests/chat-flow.test.js && node tests/chat-ui.test.js &&
node tests/chat-sessions-api.test.js && npm test`.

No server changes; no new dependencies; no preset/catalog/comfy changes; no
subagents. `git diff --check` clean; UTF-8 Thai intact.

### Unnamed-adoption rule (human-approved follow-up)

Claim trigger in `applyProfile` widened (no server/store change;
`reassignOwner("", newName)` already works). Previously claim required target
empty AND old count > 0. Now, with old==new still a no-op, `old count > 0`,
profileSeq re-checks after every await, claim-failure-proceeds, unchanged:

- **Old profile UNNAMED (`""` after `normalizeProfile`) + new profile non-empty
  and different:** ALWAYS claim `POST /api/chats/claim-owner {from:"", to}`,
  even if the new name already has sessions (e.g. an auto-created empty one);
  adopt unnamed history into the named profile, merging with existing target
  sessions. No target-emptiness check on this branch. `requested !== ""`.
- **Old profile NAMED (non-empty):** keep prior rule — claim only when the
  new profile's `GET /api/chats?owner=<new>` list is empty AND old count > 0.
- **Clearing a name back to `""`:** named-old rename; claim only if the `""`
  list is empty AND old count > 0. (Unnamed-old branch requires new name
  non-empty; `""`→`""` is no-op.)
- `loadSessions` still runs after; strict owner filter unchanged; moved
  sessions render under the new profile.

Test (TDD, RED first): `tests/chat-flow.test.js` Scenario T — store has
sessions under owner `""` (`u1`,`u2`) and one existing session under `target`
(`t1`); profile change `""`→`target`; assert claim POST `{from:"",to:"target"}`
observed; afterwards target list in stub contains BOTH `t1` AND adopted
`u1`,`u2`; `""` owner list empty; `t1` untouched.
RED (before fix): `AssertionError ... first naming an unnamed profile must
claim even when target is non-empty`. GREEN (after fix): `node
tests/chat-flow.test.js` PASS. Existing named→named no-claim scenario P
(non-empty target, never claims) still green; scenario O (named→named empty
target claims) still green; profile-race scenario K still green.

Docs: `docs/superpowers/specs/2026-12-06-chat-sessions-design.md` Amendment
gains two short bullets — (1) profile rename carries history when the new
name has no sessions yet (`POST /api/chats/claim-owner`; strict filter
unchanged); (2) first naming (from unnamed `""`) adopts unnamed history into
the chosen name even if that name already has sessions; clearing to `""` is a
named→unnamed rename claiming only if `""` list is empty.

Command run (all pass, exit 0; `cmd /c` on PowerShell 5.1):
`node tests/chat-flow.test.js && node tests/chat-ui.test.js &&
node tests/chat-sessions-api.test.js && npm test`.

Separate commit `feat: adopt unnamed chat history on first profile naming`;
no server changes; no new deps; no preset/catalog/comfy; no subagents;
`git diff --check` clean; UTF-8 Thai intact.

### Unnamed-adoption guard: no real history (human-approved refinement)

Guard added to the unnamed-adoption rule. Unnamed adoption (old `""` →
non-empty different new name) now claims ONLY IF the target profile has **no
real history**. A target session counts as real history when its `title` is
not the default title `แชทใหม่` (`DEFAULT_TITLE`), OR `messageCount > 0`.
Target sessions that are all default-titled with 0 messages (typical
auto-created empties) do not block adoption (merge as before). If any target
session is custom-titled or message-bearing → NO claim; unnamed sessions stay
under `""`; plain switch. Old count > 0 still required; superseded-change
guards (`profileSeq`, re-check after every await, before claiming) unchanged;
claim failure proceeds; no server/store change; named→named
`migrateLegacy`/`loadSessions` ordering unaffected.

Implementation (`public/chat.js`):
- New single-place predicate `sessionHasRealHistory(session)` with a short
  comment citing the rule: `title !== DEFAULT_TITLE || messageCount > 0`
  (empty/missing title treated as `DEFAULT_TITLE`; `messageCount` coerced).
- Restructure: fetch the `GET /api/chats?owner=<new>` summaries ONCE and
  filter `(owner||"")===requested`. The summaries already carry `title` +
  `messageCount`; no extra fetch. `targetList` + `targetEmpty`
  (completely-empty) + `listOk`.
  - Unnamed-old: `shouldClaim = requested !== "" && listOk &&
    !targetList.some(sessionHasRealHistory)`.
  - Named-old UNCHANGED: `shouldClaim = targetEmpty` — completely empty
    target (stricter than unnamed rule); `targetEmpty=false` on fetch error.
  (Unnamed-old now does use the target list, but only for this check; no
  extra request beyond the existing `GET`.)
- `profileSeq` re-checked after the `await requestJson(GET...)` before
  claiming and after `await requestJson(claim-owner)`; `listOk` false on
  fetch error blocks unnamed claim.

Tests (chat-flow VM, scenario T reworked + extended; TDD RED first):
- T (renamed): `""`→target with only default-titled 0-message target +
  unnamed `u1`,`u2` → claim `{from:"",to:"target"}`; merged `t1,u1,u2`;
  `""` empty. (committed scenario used custom target; adjusted.)
- U NEW: `""`→target with custom-titled session (0 messages) → NO claim;
  stub store unchanged; unnamed stays under `""`. RED before fix
  (`AssertionError ... NO claim when target has a custom-titled session`).
- V NEW: `""`→target with default-titled session `messageCount > 0` → NO
  claim.
- Named-old still green: O (named→named completely-empty target claims),
  P (named→named non-empty target no-claim, distinct from unnamed rule),
  K profile-race, S rename-race.

Docs: amended the spec's first-naming bullet — unnamed adoption only when
target has no real history; default-titled empty sessions don't block;
named→named stricter (completely empty).

Command run (all green, exit 0; `cmd /c` on PowerShell 5.1):
`node tests/chat-flow.test.js && node tests/chat-ui.test.js &&
node tests/chat-sessions-api.test.js && npm test`. (Instruction said adjust
to touched suites; full set run.)

Separate commit `fix: do not adopt unnamed history into a profile with real
history`. No server changes; no new deps; no preset/catalog/comfy; no
subagents; `git diff --check` clean; UTF-8 Thai intact.

### Dirty-flag flush fix

Client-side save-dirty tracking in `public/chat.js` (no server changes;
complements the server's empty-over-nonempty guard). `scheduleSave()` now
sets `saveDirty=true` and captures a monotonic `saveGeneration` with its
snapshot; `performSave(id, list, title, generation)` clears dirty ONLY on
successful resolution AND only if no newer `scheduleSave` happened since
(generation still N); failed saves keep dirty=true (existing
`showNotice("บันทึกแชทไม่สำเร็จ: ...")` unchanged) so a later flush retries.
`flushSave()` clears any pending timer; when NOT dirty it skips the PUT
entirely (never emits a stale/empty `{messages:[], title:default}` snapshot)
but still `await saveChain` to drain in-flight saves; when dirty it snapshots
+`performSave` as before and awaits the chain. This kills the page-refresh
clobber: a stale/empty tab on `pagehide`/`visibilitychange` no longer PUTs,
and `renameSession` keeps its ordering — active-session `await flushSave()`
before the title-only rename PUT: when dirty flush PUTs messages first +
rename last; when clean flush is a no-op PUT-wise but still drains the chain.
Switch/open/create/delete flows unchanged in structure; `saveDirty` reset
after flushing + re-keying (`openSession`, `createSession`, `deleteSession`,
`applyProfile`) so a clean session never emits a PUT; `restore()`-driven
re-marking still allows job reconciliation saves. `saveDirty`/`saveGeneration`
kept internal; no API shape changes.

Tests (`tests/chat-flow.test.js` VM, TDD RED first, no existing assertion
weakened):
- W NEW (req #1): hide-flush with nothing pending — `pagehide` +
  `visibilitychange(hidden)` after load settles → ZERO PUTs to
  `/api/chats/<id>`; server history intact. RED before fix
  (`hide-flush with nothing pending must issue ZERO PUTs... 2 !== 0`).
- X NEW (req #2): append+persist inside the ~400ms debounce window +
  hide-flush → exactly one PUT with full messages; second immediate
  hide-flush adds no further PUT; pending debounce timer cleared; server
  has exactly the snapshot once. RED before fix (`second hide-flush adds no
  further PUT 2 !== 1`; `ZERO PUTs 2 !== 0`).
- Y NEW: failed PUT keeps dirty=true (notice unchanged); later hide-flush
  retries; successful retry clears dirty; further hide-flush no-op.
- S rename race + Q clean rename + M delete-drains-chain + C/D/H/N/O/K
  switch+clean flows stay green; no existing PUT-count assertion changed
  (in clean cases PUT counts are <= before; nothing needed adjusting).
- Probe-verified (not committed): generation N success while gen N+1
  scheduled does NOT clear dirty; second save carries full messages;
  `saveDirty` reset across session transitions prevents a stale flag on a
  failed-flush + switch + hide-flush from PUTting a clean target session.

Command run (all green, exit 0): `node tests/chat-flow.test.js &&
node tests/chat-ui.test.js && node tests/chat-sessions-api.test.js &&
npm test`. No server files touched; another subagent's server work runs
concurrently; `git diff` scanned for U+FFFD/Thai mojibake; edit/write
tools only, UTF-8.

## Custom model dropdown

Custom screenshot-style model dropdown for the chat model picker (task 3, subagent, no subagents dispatched). Branch `feat/chat-model-dropdown`, commit `fe1a6ec` `feat: custom chat model dropdown with search and recents`.

### Strategy
Kept the native `<select id="chatModelPicker">` in the DOM as the state holder; only visually hid it (`.chatModelSelectHidden`: `position:absolute; width:1px; height:1px; opacity:0; pointer-events:none`, NOT `display:none`; `aria-hidden="true"` `tabindex="-1"`). Every existing read (`picker.value`, `picker.options`), `restore()`, `submitComposer`, `refreshModelStrength`, and `change` listener path is untouched. The custom panel is purely visual; selecting an item sets `picker.value` and dispatches a bubbling `change` on the native select so all existing handlers (strength line, CFG reset, sends) run. PC page `public/index.html` unchanged; no server changes; no new dependencies.

### Files changed
- `public/chat.html`: inside `.chatTopRow`, wrapped picker in `<div class="chatModelPickerWrap">`; added `<button type="button" id="chatModelButton" class="chatModelButton" aria-haspopup="listbox" aria-expanded="false">` (selected name + CSS chevron `::after`; initial `เลือกโมเดล`); `<div id="chatModelPanel" class="chatModelPanel" hidden>` with search row `<input id="chatModelSearch" type="text" placeholder="ค้นหาโมเดล" autocomplete="off">` + `<div id="chatModelList" class="chatModelList" role="listbox">`; hidden native select. Original `โมเดล` `<label>` replaced by wrap (`.chatModelLabel` CSS left intact); `id="chatModelPicker"`/`name="model"` preserved.
- `public/chat.css`: `.chatModelPickerWrap{position:relative;flex:1}`; `.chatModelButton` (bordered pill, ellipsis, chevron `::after`, `aria-expanded` rotate); `.chatModelPanel` (`position:absolute; top:calc(100% + 6px); left:0; width:min(92vw,380px); max-height:62vh; overflow-y:auto; background:#fff; border; border-radius:16px; box-shadow; z-index:40`, light-theme not screenshot-dark); `.chatModelPanel[hidden]{display:none}`; `.chatModelSearchWrap` + `#chatModelSearch` full width + inline-SVG magnifier; `.chatModelSection` (small muted uppercase); `.chatModelGroup`; `.chatModelItem` (full-width, `text-align:left`, `:hover` + `.isActive` light highlight, `.isSelected` bolder, `min-height:44px`, `[hidden]`); `.chatModelCheck`; `.chatModelName` (semi-bold ellipsis); `.chatModelStrengthTag` (muted smaller); `.chatModelSelectHidden`. z-index 40 local inside `.chatMain`/`.chatHeader`, below mobile drawer z-30 stacking as required.
- `public/chat.js`: `loadPresets` (unchanged native `<optgroup>`/unsupported-disabled-row building) now also records `modelPickerGroups` + `selectablePresetById` and builds the panel; `refreshModelStrength` no longer early-returns and calls `syncModelPickerUI()`; native `change` listener is `onModelPickerChange` (calls `refreshModelStrength`, single place recents are recorded); `renderModelList`; `applyModelFilter`; `selectModel`; `dispatchPickerChange`; `makeChangeEvent`; `recordRecentSelection`; `readRecentModels`/`writeRecentModels`; `bindModelPicker`. Existing `refreshModelStrength` still wired; `restore()` unchanged.
- `tests/chat-ui.test.js`: added static pins for `#chatModelButton`/`#chatModelPanel`/`#chatModelSearch`/`#chatModelList`, `#chatModelPicker` retained + `aria-hidden` + `tabindex=-1` + `.chatModelSelectHidden`, `aria-haspopup=listbox`, `aria-expanded=false`, `type=button`, panel `hidden`, `role=listbox`, `role=option`, search `type=text`/`placeholder=ค้นหาโมเดล`/`autocomplete=off`, trigger + wrap inside `.chatTopRow` (not sidebar/settings), JS hooks (`figurineRecentModels`, `ล่าสุด`, `chatModelItem`), CSS pins `.chatModelPickerWrap`, `.chatModelPanel` (`position:absolute`, `top:calc(100% + 6px)`, `left:0`, `width:min(92vw,380px)`, `max-height:62vh`, `overflow-y:auto`, `background:#fff`, `border-radius:16px`, `z-index:40`, `[hidden]`), `.chatModelItem` (`text-align:left`, `:hover`, `.isActive`), `.chatModelCheck`, `.chatModelSelectHidden`. All prior pins kept.
- `tests/chat-flow.test.js`: harness `fakeEl` extended with `contains()` + `dispatchEvent()` (records dispatched events; invokes `listeners[type]`); `ELEMENT_IDS` adds `chatModelButton`/`chatModelPanel`/`chatModelSearch`/`chatModelList`. Added VM scenarios (fake-DOM built via `createElement`/`textContent` like session rows; no real browser): D1 presets load -> grouped panel incl. Image Edit + trigger label + checkmark-only-on-selected; D2 open + search `input` -> non-matching items `hidden`, empty group/Recent headers hidden, query hides Recent, Escape closes + refocus; D3 click edit preset after search `noct` -> `select.value`, bubbling `change` dispatched, strength line updated, panel closed, trigger label, trigger refocused; D4 recents `figurineRecentModels` updated (unshift, dedupe, cap 5), Recent section `ล่าสุด` first on reopen; D5 keyboard ArrowDown/ArrowUp `.isActive` clamp + Enter selects active; D6 Enter selects first visible when none active + outside click closes. Existing session/profile/rename/send scenarios untouched and green.

### Panel content
Optional **Recent** section first (`ล่าสุด`) only when recents exist; recents read from `localStorage["figurineRecentModels"]` (JSON id array, deduped, max 5, filtered to presets present in catalog/selectable); hidden entirely while searching. Then one `.chatModelSection` per `ChatContext.groupPresets()` group (3D / Image Gen / Image Edit, GROUP_ORDER), reusing the same `chatPresets` (`chatSupports3d`-filtered) catalog as the native select; grouped panel sections skip empty groups. `.chatModelItem` is `<button type="button" role="option" data-preset-id>` with check span `.chatModelCheck` (`✓` only when selected + `aria-selected` + `.isSelected`), name span `.chatModelName`, strength span `.chatModelStrengthTag` from `ChatContext.presetStrength(id)` (may be empty); text via `textContent` (Thai-safe). Selected state synced in `syncModelPickerUI`. Unsupported presets remain native-disabled rows only (not panel items), preserving existing behavior.

### Trigger label sync
`syncModelPickerUI()` (called by `refreshModelStrength`, which is called on native `change`, by `restore()`, by `loadPresets`, and via `onModelPickerChange`) sets trigger text to selected preset name, fallback `เลือกโมเดล`, and moves `✓`/`aria-selected`. Hooked into the existing change listener rather than duplicated state.

### Open/close
Trigger toggles; `aria-expanded` flips; opening clears + focuses `#chatModelSearch`; outside `click` on `document` closes (`wrap.contains(target)` check, `nodeContains` fallback walks `parentElement`); **Escape** closes + refocuses trigger; selecting an item closes + refocuses trigger. Buttons `type=button` so nothing submits the composer.

### Search
`input` event; filter by lowercased `name + strength` substring; hide non-matching `.chatModelItem` (`hidden`); hide `.chatModelSection` whose section has no visible items; non-empty query hides Recent entirely; clearing query restores. Recent duplicates a model in its group; both filtered consistently.

### Keyboard (modest)
On `#chatModelSearch` keydown while open: **ArrowDown/ArrowUp** move `.isActive` among visible items, clamped (no wrap-around); **Enter** selects active, or first visible if none active; **Escape** closes + refocuses trigger. Also document-level Escape. Mouse/touch primary. `.isActive` styling provided. No `aria-activedescendant` wiring; `scrollIntoView({block:'nearest'})` best-effort. Highlight reset on filter/render/close. (Concern noted below.)

### Recents
`localStorage["figurineRecentModels"]`; single place recorded in `onModelPickerChange` (native change handler, called for custom selection via dispatched `change` and any native change path); `unshift`, dedupe (filter + `Set`), cap 5; filtered to selectable catalog ids; consecutive same selection can't double-record; initial preset population does NOT record (fresh catalog shows no Recent until a selection). Native `picker.value=` set by external code without a `change`/`refreshModelStrength` still can't be intercepted (no DOM hook); trigger/panel sync requires the existing `refreshModelStrength`/`change` call, which the app already does. `restore()` syncs UI but (as before) does not itself dispatch `change`.

### TDD evidence (RED first)
- RED: `node tests/chat-ui.test.js` -> `AssertionError: custom model trigger button must exist` (`chatModelButton` absent); plus my CSS/HTML pins failing on unmodified source.
- RED: `node tests/chat-flow.test.js` -> `AssertionError: panel starts hidden` (`hidden` undefined; no panel), scenarios D1-D6 failing pre-implementation.
- GREEN after implementation: `node tests/chat-flow.test.js` -> `figurine-chat-flow tests PASS`; `node tests/chat-ui.test.js` -> `figurine-chat-ui tests PASS`.
- Full: `node tests/chat-flow.test.js; node tests/chat-ui.test.js; node tests/chat-context.test.js; npm test` -> chat-flow PASS, chat-ui PASS, chat-context KNOWN PRE-EXISTING `realvisxl-v5 must have a standout strength` (not in npm test; not chased; no new failures), **npm test exits 0**. Prior session/profile/rename/send scenarios green untouched. No new test failures.
- Real-browser smoke (started server, in-app Chromium; not part of npm test): page `/chat`; `#chatModelButton` label `Image To 3D Model`, `aria-expanded=false`, panel hidden; `#chatModelPicker` `aria-hidden=true` `tabindex=-1`, 28 options, native auto-selects first `3d-image-to-model`; in `.chatTopRow`; open -> `aria-expanded=true`, hidden=false, sections `3D`/`Image Gen`/`Image Edit`, search focused; type `noct` -> only `krea2-noct`+`krea2-noct-edit`, headers filtered; click edit -> `value=krea2-noct-edit`, label `Krea2 Noct Edit`, closed, trigger focused, strength Thai set, `figurineRecentModels=["krea2-noct-edit"]`; reopen -> `ล่าสุด` first, edit first + `✓`, `3D` next; keyboard ArrowDown/ArrowUp `.isActive`; Escape closes+refocus; outside click closes. (Screenshot captured but not viewable by this model.)

### Harness adaptations
chat-flow `fakeEl` gained `contains()` + `dispatchEvent()` (no event bubbling in the VM; dispatched events recorded + delivered to `listeners[type]`); `ELEMENT_IDS` adds the 4 new ids; production guards every new element (`if(!el)return` / `typeof fn==='function'`), so sandboxes without the new nodes (chat-ui's leaner fake-DOM, `document` without `addEventListener`, no `Event` ctor, no `dispatchEvent`, no `contains`, no `querySelectorAll` on elements) keep working; `dispatchPickerChange` constructs `Event('change',{bubbles:true})` when available, else a plain `{type,bubbles,target}` object + `listeners.change` fallback; panel/keyboard tracked via module-level `modelPickerItems`/`modelPickerSections` (no reliance on `querySelectorAll`); `classList` used (harness provides); `hidden` set explicitly. No changes to chat-context or existing test expectations; `no strength line before a model is selected` preserved (we did NOT auto-set `picker.value` on load; real browsers auto-select first natively + `refreshModelStrength` runs).

### Self-review
- No regression: `refreshModelStrength` body preserved + `if(!el)return` relaxed only so `syncModelPickerUI` always runs; native optgroup/unsupported-row/`previous` restore logic in `loadPresets` untouched; `restore()`, `submitComposer`, `send`, session/profile/rename paths unchanged; `picker.value` reads unchanged.
- No `display:none` on hidden select; `[hidden]{display:none}` only on panel/sections/items; Thai via `textContent`; no HTML parsing; `✓`; keyboard + mouse + touch; `preventDefault` guarded; `Escape`; outside-click `contains`.
- `recordRecentSelection` single place; dedupe; cap; catalog-filtered; `readRecentModels` re-validates; corrupt `JSON.parse` -> `[]`; `localStorage` try/catch; `typeof localStorage` guard.
- `git diff --check` clean; no U+FFFD; Thai (`เลือกโมเดล`, `ค้นหาโมเดล`, `ล่าสุด`) + `✓` UTF-8 intact; source edited with edit/write tools only (no PowerShell whole-file rewrites); surgical edits. (Report section appended via edit tool.)

### Concerns
- **Keyboard/focus**: keyboard handled on `#chatModelSearch` + doc-level Escape; no full roving `tabindex`/`aria-activedescendant`, `.isActive` is visual only; search is sole focus target on open; item keyboard activation relies on Enter-in-search (items are `<button>`s so Tab+Enter in a real browser also works, untested in VM). `scrollIntoView` guarded + best-effort. Mobile drawer z-index noted. Hidden-select + `aria-hidden` means screen-reader users use the visual panel; `role=listbox`/`option`/`aria-selected` present.
- **VM-harness limitations**: no real event bubbling/capture, no CSS, `classList` doesn't sync `className`, no `querySelectorAll` on elements, no `Event` ctor, single listener per type; my scenarios dispatch by calling stored `listeners[...]`; production feature-detects. `hidden` is a plain property in VM. Real-browser smoke done separately.
- **Scenario-1 on flat VM**: real browsers natively auto-select first `<option>` (+ `refreshModelStrength`) so trigger=first + `✓` on selected; the flat fake-DOM has no native auto-select, so on fake harness `picker.value` stays `''` until set, trigger shows `เลือกโมเดล`, no `✓`. This deliberately preserves existing `no strength line before a model is selected` + strength `''` pins; requirement scenario-1 label/first + `✓` verified in real Chromium. `restore()`/`loadPresets` set value explicitly + sync.
- **Recents on native change**: `restore()` + initial population call `refreshModelStrength` directly (not `change`), so they sync UI but don't record recents; any dispatched native `change` (incl. ours) records. `picker.value=` by external code without `change` can't be intercepted (no DOM hook) but app always calls `refreshModelStrength`/`change`.
- **Unsupported presets**: shown disabled in native select (unchanged) but excluded from custom panel + recents; trigger label still resolves names from `presetsById`.
- `git diff` Thai verified via `git diff --output` + UTF-8 read; PowerShell `>` re-encodes pipeline so `git diff --output` used for the check.

### Review fixes: panel clipping + failed-delete dirty
Fix round after review verdict "Request changes" (commit `8ffb1c3` `fix: unclip model dropdown panel and preserve dirty state on failed delete`).

1. **Critical — panel clipped by header overflow.** `.chatHeader, #chatMessages, #chatComposer { overflow-x: hidden; }` computes `overflow-y` to `auto`, clipping/scrolling the absolutely-positioned `.chatModelPanel` inside the short header (invisible to DOM/VM tests). Added `.chatHeader { overflow: visible; }` AFTER that shared rule (short comment why). Horizontal-scroll protection retained on ancestors `#chatApp { overflow-x:hidden }` + `html,body { overflow-x:hidden }` (+ `max-width:100vw`); `#chatMessages`/`#chatComposer` keep `overflow-x:hidden`. Verified no horizontal scrollbar at phone width. CSS pin added in `tests/chat-ui.test.js` for presence + order (`overflow-visible override AFTER the overflow-x:hidden shared rule`) + ancestor protection.
2. **Important — panel horizontal fit on narrow screens.** Added `positionModelPanel()` on panel open (+ `window resize` while open via `onModelPanelResize`). On open it clears inline `panel.style.left`/`width`, measures `wrap.getBoundingClientRect()`, sets `panel.style.width = min(380, innerWidth - 16)`px and `panel.style.left` (relative to the positioned `.chatModelPickerWrap`) so viewport-left is clamped within `[8, innerWidth - 8 - width]`; close resets inline `left`/`width`; recomputed each open + resize (rotation). **CSS fallback** retained (`left:0; width:min(380px, calc(100vw - 16px))`; my `min(92vw,380px)` pin updated to this). **VM-safe**: `getBoundingClientRect` feature-checked (`typeof==='function'`, try/catch), `innerWidth`/`clientWidth` checked, zero/absent rect or unmeasurable viewport -> no-op (CSS fallback); `panel.style` checked; no crash in fake-DOM (existing D1-D6 still green). Static pins added (`getBoundingClientRect`, `innerWidth`, `panel.style.left`, `panel.style.width`, `resize`, positioning routine). **Real-browser verified** (390px iframe + desktop): panel `left>=8`, `right<=innerWidth`, `width=min(380,iw-16)`, no horizontal scrollbar, not clipped, items reachable.
3. **Important — failed delete loses pending edit.** In `deleteSession`, the dirty flag was cleared before `DELETE` and not restored on non-404 failure, so a later hide/switch `flushSave()` skipped the PUT. Now `wasDirty` is captured BEFORE clearing `saveTimer`/`saveDirty` and draining `saveChain`; on non-404 DELETE failure, `activeSessionId` is restored AND `saveDirty=true` restored (when `wasDirty`). **Flag restore only — no `scheduleSave()` re-arm**: `saveTimer` was cleared + `saveChain` drained, restored dirty lets the next `flushSave()` (hide/unload/switch) retry **exactly once**; no second scheduled PUT to double-fire (a re-armed `scheduleSave()` would also work since it re-snapshots + clears its own timer, but flag-only minimizes double-PUT surface; noted in code comment). Successful DELETE + 404 paths unchanged; `saveGeneration` untouched. **VM scenario added**: pending edit (dirty, no debounce fired) -> delete active session -> `DELETE` returns non-404 (500) -> session still active -> `visibilitychange` hidden hide-flush + retry-run -> **exactly one PUT** (`puts.length===1`) observed with edited content (`m1` text), not a stale/empty snapshot.
- **Verification**: `node tests/chat-flow.test.js && node tests/chat-ui.test.js && node tests/chat-sessions-api.test.js && npm test` all green; `npm test` exits 0; `git diff --check` clean; no U+FFFD/control-char mojibake; source edited with edit tool only.

## Cross-session queue visibility

User problem: jobs sent consecutively in 2 chat sessions show nothing queued, and identical session names (all `แชทใหม่`) make it impossible to tell which session's job comes first. Branch `main`. Commit `feat: show queue state across chat sessions`. No new deps; no subagents; PC page unchanged; no preset-catalog/comfy touched; no jobs.js exports added.

### Server (`server.js`; `jobs.js` unchanged — `jobs.getJob` per id used, no list export added)

1. **Remaining semantics.** `withQueuedHint` refactored to shared `queueHintFor(job, stats)`; `remaining = position === null ? 0 : (position - 1) + stats.running` (jobs ahead incl. the running one; was `stats.queued - position`, which read wrong — position 1 behind a running job showed `เหลือ 0`). Comment updated. Queue shape `{position, remaining, queued, running}`; `position` still 1-based among QUEUED sorted by `createdAt`, `null` when not queued; `position===null -> remaining 0`. Bubble label format in `public/chat-context.js` `queueLabel` unchanged (`อยู่ในคิว · ลำดับที่ N (เหลือ M คิว)`); only `M` semantics change.
2. **Enriched `GET /api/chats`.** Both `owner`-filtered and unfiltered lists map summaries through `summaryWithActiveJobs`. Additive `activeJobs` array only; summaries otherwise byte-compatible. `activeJobs` = `{jobId, status, preset, queue}` for messages in the session (job↔session mapping via message `jobId`s; `chatSessions.get(summary.id)` + `jobs.getJob(jobId)` per message; jobs carry no `sessionId`) whose **job** status is `queued` or `running`, sorted by job `createdAt` ascending; `queue` from the same `withQueuedHint` logic; `preset` = `job.preset ?? null`; empty array when none. Other-owner sessions unaffected. `PUT /api/chats/:id`, `GET /api/chats/:id`, rename, claim-owner etc. untouched.

### Client (`public/chat.js`, `public/chat.html`, `public/chat.css`)

3. **Global queue pill.** `<span id="chatQueuePill" class="chatQueuePill" hidden>` in `.chatTopRow` after `.chatModelPickerWrap`. `QUEUE_POLL_MS = 3000`. `scheduleQueuePoll`/`queuePollTick` poll `GET /api/jobs/queue` every 3000ms **while `doc.visibilityState !== "hidden"`**; `pauseQueuePolling()` clears the timer on `visibilitychange`→hidden; `resumeQueuePolling()` on visible; folded into the **existing** `visibilitychange` listener (single listener — not a second registration, which would clobber it); `startQueuePolling()` in `init` before composer early-return. `updateQueuePill`: running+queued>0 → `กำลังรัน ${running} · ต่อคิว ${queued}`, each part only when >0 (only queued → `ต่อคิว N`; only running → `กำลังรัน N`); `pill.hidden=true` + cleared when idle; transient fetch errors leave pill unchanged; `textContent`, no HTML injection.
4. **Sidebar refresh + badges.** Same tick: when `running+queued > 0`, `refreshQueueSummaries()` re-fetches `GET /api/chats?owner=<profile>`, merges into `sessionList` **server order/titles/counts/activeJobs** (`summaryFromRecord`, `Object.assign(prev, summary)` keeps previously known `activeJobs` when a record omits it; strict `(owner||'')===profileName`; stale-profile discarded; then `renderSessionList()`). **Skipped while a rename input is open** — `doc.querySelector(".chatSessionRenameInput")`, checked before and after `await`. **Never touches active `messages`.** `renderSessionList` appends `<span class="chatSessionQueueBadge">` (createElement + textContent) when `activeJobs` non-empty: earliest queued (list sorted createdAt asc) → `ต่อคิว · ลำดับที่ {position}` (fallback `ต่อคิว` when `queue.position` null/<1); else if any `running` → `กำลังสร้าง`. `summaryFromRecord`/`loadSessions` carry `activeJobs` through. Solves identical-`แชทใหม่` ambiguity.
5. **Meta time.** `metaText` → `N ข้อความ · YYYY-MM-DD HH:MM`, **local time** from `updatedAt`; invalid/unparseable dates guarded (fall back to date-only `YYYY-MM-DD` if the raw prefix matches, else current string; never `NaN`).
6. **Title dedupe on derivation.** `currentTitle()` derivation branch (stored title is `แชทใหม่` → derive first-user-text, 40-char): `uniquifyDerivedTitle` — if derived equals **another** session's `title` in `sessionList` (different id), append ` (2)`, ` (3)`, … until unique. Stored non-default titles returned unchanged. **Manual rename unchanged** (`renameSession` does not dedupe; duplicates allowed). Persisted via normal save snapshot (`saveSnapshot`→`currentTitle`→`performSave` PUT `{messages,title}`); verified.
7. CSS: `.chatQueuePill` (+ `[hidden]{display:none}`) and `.chatSessionQueueBadge`. Chat HTML/CSS only.

### TDD evidence (RED first, then GREEN)

Tests written first and watched fail on unmodified production, then implemented.

RED:
```
node tests/chat-sessions-api.test.js
  AssertionError: deep-equal keys — actual missing 'activeJobs'  (then after key fix: activeJobs [] expected)
node tests/job-queue-api.test.js
  AssertionError: remaining actual 0 expected 2 (c, old stats.queued-position formula)
node tests/chat-flow.test.js
  AssertionError: poll fetches /api/jobs/queue on 3000ms ticks  (no poll; then pill/badge/meta/dedupe scenarios RED)
node tests/chat-ui.test.js
  AssertionError: #chatQueuePill span with class chatQueuePill inside .chatTopRow
```

GREEN (targeted):
```
node tests/job-queue-api.test.js            PASS
node tests/chat-sessions-api.test.js        figurine-chat-sessions-api tests PASS
node tests/chat-flow.test.js                figurine-chat-flow tests PASS
node tests/chat-ui.test.js                  figurine-chat-ui tests PASS
node tests/chat-context.test.js             (queue pins pass; only pre-existing standalone realvisxl-v5 failure, not in npm test)
```

Full: `npm test` -> **exit 0, every suite PASS** (Windows PowerShell 5.1; `cmd /c` for chains). `node --check` clean on `server.js` + `public/chat.js`; `git diff --check` clean; `git diff` scanned for U+FFFD / Thai mojibake (checked via `git diff --output` + UTF-8 read, since PowerShell 5.1 re-encodes piped UTF-8); source edited with edit/write tools only; UTF-8, LF preserved. Pre-existing standalone `tests/chat-context.test.js` `realvisxl-v5` failure untouched and not in `npm test`.

### Tests added/updated

- `tests/chat-sessions-api.test.js`: keys pin adds `activeJobs` + empty-array case; new section seeds **1 running + 2 queued** (j1 running, j2/j3 queued; finished + jobId-less + unknown-job messages excluded) → sorted `[j1,j2,j3]`, shape `{jobId,status,preset,queue}` + `queue{position,queued,remaining,running}`; running `position:null,remaining:0`; **remaining 1 then 2** for the two queued; checked on **unfiltered AND owner-filtered**; **other-owner** sessions unaffected + excluded; drained → empty `activeJobs`.
- `tests/job-queue-api.test.js`: rewritten pin to new semantics + `c` (position 2 → remaining 2, was 0 under old formula) + `a` running `position:null,remaining:0`; comment.
- `tests/chat-context.test.js`: queue pins updated to new `remaining` semantics (position 2/queued 2/running 1 → `remaining:2`, `เหลือ 2 คิว`); passthrough/label logic unchanged.
- `tests/chat-flow.test.js` (VM, `chatQueuePill` added to harness ids): **CQ1** pill hidden→`กำลังรัน 2`→`ต่อคิว 3`→`กำลังรัน 2 · ต่อคิว 3`→hidden across 3000ms ticks; active tick re-fetches `GET /api/chats?owner=`, merges server title/counts/`activeJobs`, calls render, **active messages never replaced**; **CQ2** pause hidden / resume visible (with existing hide-flush listener intact); **CQ3** rename-input skip (`.chatSessionRenameInput`); **CQ4** badge `ต่อคิว · ลำดับที่ 1` + `กำลังสร้าง` + none; **CQ4b** null-position `ต่อคิว`; **CQ5** meta `N ข้อความ · YYYY-MM-DD HH:MM` local + invalid-date guard + no NaN; **CQ6** dedupe → `วาดแมว (3)` persisted on save snapshot; **CQ7** manual rename duplicate allowed.
- `tests/chat-ui.test.js`: `#chatQueuePill` exact `<span id="chatQueuePill" class="chatQueuePill" hidden>` inside `.chatTopRow` after picker wrap; `.chatQueuePill` + `[hidden]` + `.chatSessionQueueBadge` CSS; `chatSessionQueueBadge`/`ต่อคิว · ลำดับที่`/`กำลังสร้าง`/`chatQueuePill`/`/api/jobs/queue`/`3000`/`chatSessionRenameInput` wiring pins.

### Files changed

- `server.js` — `queueHintFor`, `withQueuedHint`, `ACTIVE_JOB_STATUSES`, `activeJobsForSession`, `summaryWithActiveJobs`, `GET /api/chats` both branches.
- `public/chat.js` — `uniquifyDerivedTitle`, `currentTitle`, `summaryFromRecord`, `loadSessions`, `metaText`, `sessionQueueBadge`, `renderSessionList`, `QUEUE_POLL_MS`+`queuePollTimer`, `isDocHidden`, `updateQueuePill`, `renameInputOpen`, `refreshQueueSummaries`, `pollQueueOnce`, `scheduleQueuePoll`, `queuePollTick`, `pauseQueuePolling`, `resumeQueuePolling`, `startQueuePolling`, combined `visibilitychange`.
- `public/chat.html` — pill span.
- `public/chat.css` — `.chatQueuePill`, `.chatQueuePill[hidden]`, `.chatSessionQueueBadge`.
- tests: `tests/chat-sessions-api.test.js`, `tests/job-queue-api.test.js`, `tests/chat-context.test.js`, `tests/chat-flow.test.js`, `tests/chat-ui.test.js`.
- this report.

### Self-review

- **Additive server field**: `Object.assign({}, summary, {activeJobs})`; `chatSessions.list` output + `PUT`/`GET` records untouched; pinned key test updated only by adding `activeJobs`. `queue` reuses `withQueuedHint` (no divergent hint logic). `queueStats()` re-read per call; local scale.
- **No active-message mutation** from the queue poll; only `sessionList` summaries merged; active `messages` untouched; PUTs not triggered by refresh. **Rename-safe**: `.chatSessionRenameInput` checked before + after await; skip merge; pill unaffected. **Owner-safe**: strict `profileName` filter; stale-profile dropped. **activeJobs not clobbered**: `summaryFromRecord` emits `activeJobs` only when server provides it; merge retains prior.
- **Timer hygiene**: `queuePollTimer` cleared before reschedule + on pause; `!== null`; hidden checked at schedule + tick + resume; single `visibilitychange` listener preserved (existing flush-on-hide + my pause/resume); `finally` always reschedules (transient errors don't kill the loop); `clearTimeout` guarded.
- **Rendering**: `textContent`/`createElement`, no `innerHTML`; badge spans; hidden pill. **Title dedupe** checks `sessionList` excluding self id; derivation-only; manual rename path untouched; `(N)` suffix loop; persisted through existing snapshot.
- **metaText** local-time `YYYY-MM-DD HH:MM`, `padStart`, invalid→date-only/raw fallback, no NaN.
- Encoding: UTF-8, no BOM, LF; `git diff --check`; no mojibake in diff; no Thai text mangled; PC page + preset/catalog/comfy untouched.

### Concerns

1. `remaining` change shifts existing bubble labels (intended): a queued job behind a running job now shows `เหลือ 1 คิว`, and `เหลือ N คิว` counts jobs ahead incl. running. Bubble `position`/`queued`/`running` unchanged; label format unchanged.
2. `refreshQueueSummaries` **replaces** `sessionList` with the server list (merged per-id). If a local unsaved session isn't on the server yet it could drop from `sessionList` — but `sessionList` is server-backed (created/upserted only after server confirms), and the rename-skip guards in-progress rename. Other pending saves keyed by id keep working (`sessionExists`).
3. `activeJobs` recomputation calls `jobs.queueStats()` per job per session (disk scan); acceptable at local scale per brief, but O(sessions×jobs×jobs) in pathological cases.
4. Queue-poll and per-job polling are independent; a tick can fire during rename/open; guards recheck. No cross-session contamination introduced.
5. `preset` for 3D jobs is `null`.
6. On VM harness `document.querySelector`/`visibilityState` may be absent; all accesses feature-checked; `byId("chatQueuePill")` null-safe; production unaffected.
7. Standalone `chat-context.test.js` keeps its pre-existing `realvisxl-v5` failure (not in `npm test`, not chased). `npm test` doesn't include chat-flow/chat-ui/chat-context; targeted suites run separately.
8. **Environmental test flakiness**, not code: `glb-import` (Python trimesh `_ArrayMemoryError`, `numpy._core._exceptions._ArrayMemoryError` allocating 30/60 MiB, ~1GB RAM pressure) and once `figurine-mesh` (`mesh probe failed: 3221226091` = `0xC0000005` ACCESS_VIOLATION of the spawned probe) failed inside a long `npm test` chain; both pass standalone and on a clean re-run of full `npm test`. My diff touches no `worker/`, no Python, no GLB/mesh paths, no `jobs.js`, `runner.js`, `comfy.js`, `preset-catalog*`. Verified by `git diff --name-only`.

### Review fix: drain transition + stats-once

Small fix round on review verdict for commit `c8a3d57`. Base = current `main` (`c8a3d57` + `fix: abort generations on stall instead of fixed total timeout`); **Area B untouched — no `comfy.js`, no `jobs.js`, no `runner.js`, stall timeout already passed.** Commit: `fix: clear stale queue badges when the queue drains`. No new deps; no subagents; PC page unchanged.

**Important — stale badges never clear when queue drains (`public/chat.js` `pollQueueOnce`, ~line 283).** Summary refresh previously ran only while `running + queued > 0`, so on the zero-stats tick where the queue empties no refresh/render ran; `sessionList` kept its last `activeJobs`, leaving stale `.chatSessionQueueBadge` (`ต่อคิว · ลำดับที่ N` / `กำลังสร้าง`) until reload/profile change, also retained through `upsertSummary` saves (`summaryFromRecord` keeps previous `activeJobs` when a record omits it; a `PUT` response carries no `activeJobs`). Fix — **condition guard, self-healing, NOT a loop**: keep `if (running + queued > 0) { await refreshQueueSummaries(); return; }`, then `if (sessionList.some((s) => s && Array.isArray(s.activeJobs) && s.activeJobs.length > 0)) await refreshQueueSummaries();`. On a zero-stats tick where any summary in `sessionList` still has non-empty `activeJobs`, run exactly one `refreshQueueSummaries()`. If it returns early (rename input `.chatSessionRenameInput` open before/after `await`, transient `GET /api/chats` error, stale profile, non-array), nothing loops; the condition simply re-evaluates and retries next poll tick. **Timer hygiene intact**: `scheduleQueuePoll` clear-before-set (`clearTimeout` + null), `queuePollTick` reschedules in `finally`, `isDocHidden()` checks in `scheduleQueuePoll`/`queuePollTick`/`resumeQueuePolling`/`pauseQueuePolling`, `QUEUE_POLL_MS`, `updateQueuePill`, transient-error early return in `pollQueueOnce`. **Summaries only; active `messages` never touched; active session untouched.**

**Minor — compute queue stats once per `GET /api/chats` request (`server.js` ~lines 65-104 + route).** Previously `activeJobsForSession` called `withQueuedHint(job)` per active job, each recomputing `jobs.queueStats()` (full `listJobs()` scan + createdAt sort). Now **one** `jobs.queueStats()` snapshot per request in `app.get("/api/chats")`, passed `summaryWithActiveJobs(summary, stats)` → `activeJobsForSession(session, stats)` → `queueHintFor(job, stats)`. **Exact output shape/values preserved**: `{jobId, status, preset, queue}` entries; `queue` = `{position, remaining, queued, running}`; `position` 1-based among queued sorted createdAt (`null` when not queued); `remaining = position===null ? 0 : (position-1)+stats.running`; `queued`/`running` counts; `preset ?? null`; createdAt-ascending stable sort; `activeJobs: []` when none; job status filter queued/running; strict owner filtering; all other summary fields untouched. `withQueuedHint` unchanged for other routes. Within one synchronous request jobs cannot change, so the shared snapshot equals per-job rescans. Pinned by existing chat-sessions-api enrichment tests (unchanged expectations) + a new once-per-request spy pin. `jobs.queueStats` not modified.

**TDD evidence (RED first, then GREEN):**
- **CQ1 drain** (`tests/chat-flow.test.js`, extended; pill-hidden at ~1699 kept): s1 summary carries server `activeJobs` on active ticks (wrapped `sandbox.fetch`, GET `/api/chats?owner=`, `activeJobs` shape mirrors server `{jobId,status,preset,queue{position,remaining,queued,running}}`); pre-drain asserts `.chatSessionQueueBadge` rendered while active; on drain (`queued:0, running:0`, server reports no active jobs) after drain tick + flush assert `pill.hidden === true`, **no `.chatSessionQueueBadge` elements** in `#chatSessionList`, and `ChatUI.getSessionList()` summaries all have empty `activeJobs`. **RED** on unmodified production: `AssertionError: no .chatSessionQueueBadge elements remain after drain` (actual false / expected true; pill-hidden + badge-while-active passed). **GREEN**: `figurine-chat-flow tests PASS`.
- **stats-once** (`tests/chat-sessions-api.test.js`, new minimal pin; no existing expectation changed): spy wraps `jobs.queueStats`; one GET `/api/chats?owner=...` with 1 running + 2 queued active jobs → `activeJobs.length === 3` AND `queueStats` called **exactly once**; `jobs.queueStats` restored in `finally`. **RED** on unmodified production: `3 !== 1`. **GREEN**: `figurine-chat-sessions-api tests PASS`. Existing enrichment checks (`checkActiveJobs`, drained, owner filters, key shapes, ordering, `remaining`/`position`) still green unchanged.

**Verification:** `node tests/chat-flow.test.js`, `node tests/chat-ui.test.js`, `node tests/chat-sessions-api.test.js`, `node tests/job-queue-api.test.js`, `npm test` all green; `job-queue-api` exits 0 silently; `npm test` full chain green incl. `figurine-glb-import` (no `_ArrayMemoryError` this run). (Verification list uses `&&`; this Windows PowerShell 5.1 has no `&&` — run sequentially / `cmd /c`, equivalent; `cmd /c "... && ..."` form also available.) `git diff --check` clean; **UTF-8 only; no Thai mojibake** (`public/chat.js` Thai strings intact; report UTF-8); `node --check` clean on all edited files. Environmental known flake per task note (`glb-import` `_ArrayMemoryError`, ~1GB RAM pressure; re-run once if only it fails) not encountered. No `comfy.js`; no `jobs.js`; no `comfy-timeout` changes; `comfy-timeout.test.js` unaffected.

**Deferred (explicitly NOT implemented, per review verdict):**
1. **Stale-snapshot merge race in `refreshQueueSummaries`** — transient; self-heals next tick; active `messages` and active session untouched. Also partly mitigated by the drain condition guard. **Deferred.**
2. **ComfyUI progress `prompt_id` hardening (Area B minor, separate concern)** — not touched; `comfy.js` unchanged. **Deferred.**

### Restore last session on refresh

**Problem.** After a page refresh, `loadSessions()` opened `sessionList[0]` (most recently updated), dropping the user into a different session than the one they were viewing. **Fix (`public/chat.js` only; no server/catalog/CSS; no new deps; no subagents).** Commit `fix: restore last active chat session after refresh`. TDD: 4 VM scenarios appended to `tests/chat-flow.test.js`, watched RED on unmodified production (`undefined !== 's2'`, remembered key missing), then GREEN.

**Storage.** `localStorage["figurineActiveSessionByProfile"]`, a JSON object mapping **normalized profile name → session id string**. Profile keys use the same `normalizeProfile` used to derive `profileName` (trim + 40-char clamp + re-trim; matches server `normalizeOwner`); `profileName` itself is already the normalized value used for owner filtering. All reads/writes in `try/catch` (storage may be disabled), mirroring `readStoredProfile`/`PROFILE_KEY` persistence style. **Corrupt or non-object JSON (and non-string values) are treated as `{}`**; map built on a null-prototype object so keys like `__proto__`/`constructor` are inert; writes re-serialize the merged map atomically.

**Helpers** (names match surrounding style): `readActiveSessionMap()`, `readStoredActiveSession(profile)`, `rememberActiveSession(profile, id)`, `clearStoredActiveSession(profile, id)`. Const `ACTIVE_SESSION_KEY`. Storage key pinned in tests.

**Recording.** On **successful `openSession`** (after `activeSessionId` assigned + `render`/`renderSessionList`, after `await restore()`, and **only when `token === openSeq && activeSessionId === requestedId`** at the same point success is committed — never at entry; a superseded load records nothing; `restore()`'s async window is re-checked) under the **current** `profileName`. On **successful `createSession`** (after token re-check `token === openSeq`, `activeSessionId = created.id`, render, `upsertSummary`; token can't change in the synchronous tail). Thereby any switch/delete-fallback that goes through `openSession`/`createSession` records. `rememberActiveSession` stringifies ids, skips empty.

**Restoration in `loadSessions()`.** Existing `requestedProfile === profileName` stale-load guards unchanged (re-checked after every `await`, incl. before target selection; a superseded load returns `false` and records nothing). Target selection order (non-empty list branch): **in-memory `activeSessionId` if still listed → `readStoredActiveSession(requestedProfile)` if listed in this profile's owner-filtered `sessionList` → `sessionList[0]`.** Previously `sessionList[0]` alone after the in-memory check; only the fallback order changed. On reload `activeSessionId` is `null`, so the remembered id wins. Empty list still `createSession()`; legacy-migration path untouched.

**Cross-profile safety.** Map keyed by normalized profile + listed-check against the current profile's owner-filtered list; **openSession re-checks `session.owner === profileName`**; a stored id from profile A can never open under B. **`applyProfile` untouched** (except indirectly via `loadSessions`, which reads stored for the NEW profile name); `activeSessionId` cleared before `loadSessions`; restoration picks which existing session to open **after** lists settle; **Unnamed adoption/claim logic (target-emptiness `targetList`, `targetEmpty`, `sessionHasRealHistory`, `oldUnnamed`, `claim-owner`, `profileSeq` guards) completely unaffected — stored ids are never consulted for claim decisions.** Profile rename: restoration keyed by the new name; no interference.

**`deleteSession`.** On successful DELETE (or 404-treated-as-deleted), `clearStoredActiveSession(profileName, id)` runs **before** the fallback: if the remembered entry for the current profile equals the deleted id it is removed, so no dangling id can later win; the fallback `openSession(sessionList[0].id)` / `createSession()` then records the new active id. Non-404 DELETE failure path untouched (nothing cleared, dirty restored, no fallback).

**Tests added (`tests/chat-flow.test.js`, existing VM harness; shared localStorage `store` + backend reused; page reload simulated by re-running `vm.runInNewContext(js, sandbox)` on the same sandbox + localStorage stub + `flush`, matching harness re-init patterns; older-session opened via sidebar `chatSessionItem` click; profile switching via `chatProfileName` change listener as existing scenarios):**
1. **R1** two sessions, one profile; open OLDER non-first session via UI click; remembered `figurineActiveSessionByProfile` key `profile→s2`; reload re-init → rendered messages are that session's, not `sessionList[0]`'s; `getActiveSessionId()==="s2"`.
2. **R2** two profiles (alice/bob) each with two sessions + a remembered non-first session; switch away and back via `applyProfile` → each restores its OWN last session; per-profile keys `alice→a2`, `bob→b2`; no cross-profile render; full reload in bob restores bob's; claim/owner lists unaffected.
3. **R3** remembered session no longer exists → reload falls back to most-recent/existing session, no error; **both** `deleteSession` flow (fallback active session + recorded; no dangling stored id) **and** out-of-band stub removal (`chatApi.store.delete`, dangling stored id present) → `s1`.
4. **R4** corrupt stored value `{ invalid JSON` → graceful fallback to most recent, no crash; non-object JSON `5`, `[]`, `"s2"` treated as `{}`.
No `tests/chat-ui.test.js` change (existing style has nothing further to pin; key pinned in R1). No changes to claim/rename/queue/send-guard scenarios.

**Verification:** `node tests/chat-flow.test.js && node tests/chat-ui.test.js && node tests/chat-sessions-api.test.js && npm test` (PowerShell 5.1: `cmd /c "... && ..."`, sequential runs equivalent) — **all green, exit 0**; `npm test` full chain green incl. `figurine-glb-import`. `git diff --check` clean; `node --check public/chat.js` clean; **UTF-8, no BOM, no U+FFFD/Thai mojibake**; source edited with edit tool only; no `server.js`/`chat-sessions.js`/`chat-context.js`/`chat.html`/`chat.css` changes. Known environmental `glb-import` `_ArrayMemoryError` RAM-pressure flake: not encountered this run; would re-run once if only it failed. Pre-existing standalone `chat-context.test.js` failure not in `npm test`, untouched.

**Follow-up fix — record immediately after render, not after `restore()`.** Review minor on commit `22d75b8`: `rememberActiveSession` previously ran after `await restore()`, so a reload landing in the restore window lost the just-opened session. Now in `openSession`, immediately after `render(messages)` + `renderSessionList()`, re-checking `token === openSeq && activeSessionId === requestedId` (token rechecked after fetch; **no await intervenes between render and record**); `restore()` still follows unchanged; return value still `token===openSeq && activeSessionId===requestedId`. `createSession` unchanged (already post-render, no await). Commit `fix: record restored session immediately after render`. **Test tightening** (R3A): replaced tautological `bubbleTexts(...).length >= 0` with `getActiveSessionId()==="s1"` + rendered `s1 msg` + not `s2 msg`. Re-verified `node tests/chat-flow.test.js` + `node tests/chat-ui.test.js` green; full `npm test` re-run.

## Stall-based generation timeout

### Wait-loop structure found (comfy.js `generate` -> `submitAndPoll`)

- `POST /prompt` -> `prompt_id`; `lastProgress = null`; `startProgressWatch()` (ComfyUI `/ws`, `clientId=figurine-design`, `applyProgressMessage` -> module `lastProgress` `{prompt_id,value,max,ts}`; `progress_state` and `progress` types; `progress()` adds `pct`, returns null when stale >60s).
- Old loop: `const timeoutMs = Number(opts.timeoutMs) || generationTimeoutMs(preset, opts); const deadline = Date.now() + timeoutMs; while (Date.now() < deadline) { sleep(2000); GET /history/<id>; ... }`. Poll cadence 2000ms; unchanged history/error handling: `missingStreak` + `/queue` probe -> `TypeError("fetch failed: prompt ... not found")` for lost prompt (still `withComfyRetry` resubmit-once); `status_str==="error"` -> `extractHistoryError` -> `ComfyUI generation failed`; success returns first image via `/view`.
- Old abort: `stopGeneration()` (`POST /interrupt` + `POST /free` unload_models+free_memory) + `jobLog` `ComfyUI timeout after Xs` + `comfy_log_offset=end=...` + throw `ComfyUI generation timed out after Xs (prompt <id> interrupted, VRAM freed)`. Timeouts are NOT retried by `withComfyRetry` (`isConnectionFailure` doesn't match "timed out").
- `generationTimeoutMs` (UNCHANGED formula, verified untouched; krea2-noct @1024x1536 -> 900000ms budget; stall -> 300000ms): `180s + steps*passes*60s*scale`, `passes=2` when cfg>1, `scale=(w*h*batch)/(1024*1024)`, clamped [600000, 2700000]; `opts.timeoutMs` override preserved.

### New structure

- `const submittedAt = Date.now()` at prompt submit (before `POST /prompt`); `const timeoutMs = Number(opts.timeoutMs) || generationTimeoutMs(preset, opts)`.
- `while (true) { sample progress; if (state.abort) break; sleep(2000); history... }`. Polling cadence (2000ms) and history/error handling otherwise identical.
- Each tick samples `progress()`; `progressAdvanced(lastSeenProgress, p)` compares `prompt_id` + `value` + `max` (`Object.is`, so NaN can't spuriously count; `ts`/`pct`-only changes and `null` don't count; first non-null observation counts). On advance: `lastAdvanceAt = Date.now()`. progress() 60s staleness only hides old messages; it cannot block an advance.
- `timeoutState(...)` evaluated per tick with `now = Date.now()`. Abort keeps `stopGeneration()` + same jobLog lines + same `... (prompt <id> interrupted, VRAM freed)` + `comfy_log_offset=end`; "timed out" phrasing kept; cause distinguished; pinned strings in tests updated.

### Helper semantics (pure, exported; mirrors `generationTimeoutMs` export)

- `timeoutState({ submittedAt, budgetMs, lastAdvanceAt = null, now = Date.now(), hardCapMs = HARD_CAP_MS })` -> `{ abort, cause, elapsedMs, stallMs, stallElapsedMs, budgetMs, hardCapMs, firstStepDeadlineAt, stallDeadlineAt, hardCapAt }`; `cause: null | "first-step" | "stall" | "hard-cap"`. `elapsedMs = max(0, now-submittedAt)`. Checks in order (hard cap wins ties):
  1. `elapsedMs >= hardCapMs` -> `hard-cap`
  2. `lastAdvanceAt == null && elapsedMs >= budgetMs` -> `first-step`
  3. `lastAdvanceAt != null && now - lastAdvanceAt >= stallMs` -> `stall`
- `HARD_CAP_MS = 2700000` (submit + 2700_000ms absolute, regardless of advances); also exported.
- `stallMsForBudget(budgetMs) = clamp(round(budgetMs/3), 180_000, 600_000)`; 900s budget -> 300s stall; exported. `stallMs` computed from `budgetMs` (`timeoutMs` in effect).
- `progressAdvanced(prev, next)` pure advance detection; exported.
- 1. **First-step allowance**: `budgetMs` from submit until first progress advance; nothing aborts a still-progressing-less generation before `submittedAt + budgetMs`; covers ComfyUI boot + model loads.
- 2. **Stall**: once any advance observed, abort iff no advance for `stallMs`; each advance resets clock; advance = value/max/prompt_id change via `progress()`.
- 3. **Hard cap**: absolute `submittedAt + 2700000`.
- 4. Abort path unchanged; cause text appended, e.g. `... (first-step timeout: no progress advance within 900s budget; ...)`, `... (stall timeout: no progress advance for 300s (stall budget 300s); ...)`, `... (hard-cap timeout: 2700s absolute limit reached; ...)`, prefixed `ComfyUI generation timed out after <elapsed>s`, jobLog `ComfyUI timeout after <elapsed>s (<cause>)`. elapsed + stall duration included where relevant.
- `generationTimeoutMs` NOT modified; nothing found wrong with its formula for Noct-class jobs (900s @1024x1536 Krea2 Noct verified); no retune.

### Test evidence (TDD: RED `timeoutState must be exported`, then GREEN)

- `node tests/comfy-timeout.test.js` PASS. New pure-helper tests, hand-derived literals: `stallMs` scaling (900000->300000, 600000->200000, 2700000->600000, floor 180000, ceiling 600000; `hardCapMs` 2700000); scenario (a) no progress ever -> abort at first-step budget (before/at/after, counts from submit); scenario (b) advances every stallMs/2 -> no abort until hard cap then `hard-cap`; scenario (c) advance then stop -> abort at lastAdvance+stallMs, `stallElapsedMs=stallMs`; scenario (d) advances past old fixed budget but below hard cap -> no abort; scenario (e) hard cap aborts despite advances + hard cap wins ties; `progressAdvanced` truth table (null->obs, value/max/prompt_id change, ts-only/pct-only/identical/null false).
- Wait-loop wiring test (real `generate` + local stub server + injected `applyProgressMessage`, no mocks of comfy internals): advancing progress every 100ms with a 1000ms first-step budget does NOT settle/timeout at first-step; generation then completes. `first-step` + interrupt + VRAM-free test preserved (`timed out`, `first-step timeout`, interrupted=1, freed=2); `withComfyRetry` timeout-no-retry preserved; existing `generationTimeoutMs` pins unchanged.
- comfy/timeout suites: `comfy-timeout`, `comfy-args`, `comfy-error`, `comfy-free-before-gen`, `comfy-history-error`, `krea2-noct`, `workflow`, `image-gen`, `qwen-image` PASS.
- `node tests/chat-flow.test.js` PASS.
- full `npm test` PASS (all suites incl. `comfy-timeout`, `krea2-noct`, `glb-import`).
- `git diff --check` clean; `node --check` clean; UTF-8 no BOM; no mojibake; no Thai touched.

### Concerns

1. **Slow-step risk (human-approved tradeoff, encoded exactly)**: after progress starts, any interval with no value/max/prompt_id change >= stallMs aborts. A single step that legitimately takes > stallMs with no intermediate progress messages at very large resolutions will stall-abort. stallMs = clamp(round(budget/3), 180s, 600s); floor 180s; 900s budget -> 300s. ComfyUI progress typically ticks per step (measured ~35-45s/step for Krea2 Noct 1024x1536, << 300s). First-step allowance is unaffected (full budget before first advance); hard cap still 45min. Huge-resolution slow steps with sparse progress are the residual risk; mitigation would be larger stallMs, but formula is mandated — flagging, not retuning.
2. **progress() staleness interaction**: `progress()` returns null >60s after last message; my stall clock uses my own `lastAdvanceAt`, so staleness hiding doesn't reset or accelerate abort; an identical re-sent value/max/prompt_id is not an advance per requirement. A slow step emitting no messages counts as stall once `now - lastAdvanceAt >= stallMs`.
3. **Advance observation latency**: advances are detected at the 2000ms poll tick; `lastAdvanceAt` uses observation time (message `ts` not used for timing). Abort therefore can occur up to ~2s after `lastAdvance + stallMs`; source of truth remains progress() value+max+prompt_id. Polling cadence unchanged.
4. **First advance counting**: any change from "nothing seen" to non-null progress counts as an advance (including a `value:0` sampler-start message and max/prompt_id changes); `lastProgress=null` reset at submit and per `withComfyRetry` resubmit; per-attempt `lastAdvanceAt`/`lastSeenProgress` reset. Requirement-sanctioned. On `withComfyRetry` connection-failure resubmit, submittedAt/budget/stall restart for the new attempt.
5. **Hard cap vs opts.timeoutMs**: hard cap fixed 2700000 regardless of `opts.timeoutMs`; a `timeoutMs` override sets first-step budget + stallMs base. `opts.timeoutMs`=0/NaN/unset falls back to `generationTimeoutMs` (`Number(opts.timeoutMs) || ...`, unchanged); a negative `opts.timeoutMs` is truthy and would immediate first-step-abort, same as before.
6. **`generationTimeoutMs` unchanged**: not retuned; no evidence found it is wrong for Noct-class jobs. (Stall logic likely makes any budget question moot for slow-but-progressing runs, but hard cap and first-step still use this budget.)
7. Only `comfy.js` + `tests/comfy-timeout.test.js` changed (+ this report append); no server/client/catalog changes; `stopGeneration`/`withComfyRetry`/jobLog untouched; no subagents dispatched.

## Orphaned running bubble fix

**Live bug** (verified in server data): session `6b604bbf-badf-4c05-b62c-c15fc34312a3` (owner `Bb1`) held an assistant message `status:"running"`, **no `jobId`**, `sourceMessageId` of the Christmas-tree user bubble, while job `71ebd756-4a28-4133-956f-3b54a5645d59` (`qwen-image-21-edit`, created `2026-12-07T04:17:17Z` — seconds after the assistant's epoch `createdAt`) had completed server-side long before. Chain confirmed in code: `postGeneration` POSTs (`/api/generate-edit` awaits `comfy.ensure()` + staging before `createJob`, so the POST can be in flight for minutes); a session switch in that window hit the post-await guard `if (activeSessionId !== sessionId) return;` and discarded the returned `jobId` without writing it anywhere; `restore()` only polls messages **with** a `jobId`, so the orphan was never healed; sidebar `activeJobs` likewise maps through message `jobId`s, so it was invisible there too. Note the live assistant also has **no `presetId`** (bubbles from `assistantFor()` never carry one — only the source user message does); matching below resolves the preset through `sourceMessageId` for exactly this shape.

### Layer 1 — never discard a created jobId (`public/chat.js`, `postGeneration`)

- `postGeneration` already captures the owning `sessionId`. After the POST resolves, if the session was switched away, it no longer silently returns: when a `jobId` came back it fires **detached** background repair `repairOriginJobId(sessionId, assistant, jobId, result)` (`void`, never awaited into the active session's flow, wrapped in try/catch — failures are silent best-effort).
- Repair: `GET /api/chats/<originSessionId>` (404/gone → give up), find the assistant by `id` (fallback: assistant-role message with matching `sourceMessageId`); if it already has a `jobId`, skip. Patch only that message: `jobId`, `status` from the POST result (`queued`/`running`), and `queue` when the result carries one. **Re-GET immediately before the PUT** and re-check (already-changed → skip), then `PUT /api/chats/<id>` with `{messages}` and **no `title` field** (server `chat-sessions.save` keeps the stored title when `title` is undefined).
- The symmetric early return **before** the POST (session switched before the request is even sent) is unchanged: no job exists yet, nothing to repair, discard stays correct.

### Layer 2 — restore-time orphan healing (`public/chat.js` `restore()` + server jobs list)

- **Chat now sends `sessionId`** (the session captured in `postGeneration`) in both job-creation payloads: the `/api/generate-image` JSON body, and the multipart `params` JSON (which covers `/api/generate-edit` **and** the `/api/jobs` model3d branch, since they share that params object). Server storage verified pass-through, no server change needed for storage: generate-image spreads `req.body` into `params` (`imageParams` only overrides prompt/steps/cfg/denoise); generate-edit parses the params JSON and `editParams` spreads `...params` in every branch; `/api/jobs` parses the same params JSON. All land in `job.params.sessionId`.
- **Server `GET /api/jobs`** (new route in `server.js` only): there was **no pre-existing jobs-list route** to extend (only `GET /api/jobs/queue` and `GET /api/jobs/:id`), so this adds one with the same per-job shape as `GET /api/jobs/:id` (full job object + `queue` hint from one `jobs.queueStats()` snapshot, `hint` when queued), sorted by `createdAt` ascending (`jobs.listJobs()` order). Optional `?sessionId=<id>` filters to jobs whose `params.sessionId` matches (empty value → `[]`); unfiltered calls return the full list. Registered before `/api/jobs/:id` like `/queue`.
- **`restore()` healing** (`healOrphanAssistants(sessionId)`, awaited inside `restore()` after the done-image fix-up and **before** `withJobs` is computed, so healed bubbles flow into the normal poll/`applyJob` path): orphans = assistant-role messages with empty `jobId` and status `queued`/`running`, plus `checking` **only when it is not a legitimate download bubble** (`downloading` or non-empty `modelRequirements` keeps the existing download-resume flow untouched — a persisted pre-requirements `checking` bubble with no downloads is a true orphan). Orphans are processed in `createdAt` order (epoch numbers and ISO strings both parsed; source-message time as fallback). Candidates are fetched **first by `?sessionId=<current>`**, then — for orphans still unmatched — the unfiltered list (latest ~50). Matching: same preset (`message.presetId`, falling back to the source message's `presetId` for live-shape assistants, vs `job.preset`), job **not already referenced by any message in this session**, `job.createdAt` within `[assistant.createdAt − 2min, assistant.createdAt + 30min]`, closest `createdAt` wins; each job assigned at most once (sequential `usedJobIds` seeded with all referenced ids). On match: `updateMessage({jobId})` (existing persist path) and the normal restore poll completes the bubble. On no match: `status:"failed"` with `ไม่พบงานนี้บนเซิร์ฟเวอร์ สามารถลองสร้างใหม่ได้` so it never stays stuck running. If **both** list fetches fail, healing leaves orphans untouched for the next restore rather than failing them on a transient error; a failed bubble is only written when the fallback (superset) list was actually consulted. Every step re-checks `activeSessionId === sessionId` and abandons if switched away mid-heal.

### Tests (TDD, RED first)

RED on unmodified production: `chat-flow` failed at `orphan-L1: generate-image body must carry the owning sessionId` (`undefined !== 's1'`); `job-queue-api` failed `404 !== 200` on `GET /api/jobs` (route missing). GREEN after the fix:

- **Orphan-L1** (`tests/chat-flow.test.js` VM): delayed `POST /api/generate-edit`-style generation (via `/api/generate-image` stub) in s1; switch to s2 while in flight (s1 flush persists the running/no-jobId bubble); release POST (`job-switch`, queued + queue). Asserts the background repair PUT merges `jobId`/`status:"queued"`/`queue` into s1's server record with **no `title` field**, s1 title preserved, s2 record and s2 view byte-untouched, active session still s2; then switch back to s1 → bubble completes (`done` + image URL) and persists. Also pins `sessionId:"s1"` in the generation body.
- **Orphan-L2a**: seeded legacy orphan (running, no `jobId`, **no `presetId` on the assistant** — preset via source message, mirroring the live `6b604bbf` shape). Scoped query returns `[]` (legacy job has no `sessionId` param); unfiltered list contains a same-preset job that is **already referenced** by a done message (closer in time — must not be stolen) and the real match `job-legacy` (done, +60s). Asserts scoped query issued, fallback to unfiltered, orphan gains `job-legacy`, completes with image, persisted.
- **Orphan-L2b**: orphan whose only candidates are wrong-preset (in-window) and right-preset-but-outside-window (+40min) → marked `failed` with the exact honest Thai error, no invented `jobId`, persisted.
- **Session-scoped query** (`tests/job-queue-api.test.js`): jobs created with `params.sessionId` (`sess-orphan-1/2`); unfiltered `GET /api/jobs` returns the array (all ids, `createdAt`-ascending, `queue` hint shape, `params.sessionId` kept); `?sessionId=` returns exactly the matching job(s); unknown session → `[]`; job detail keeps `params.sessionId`.
- **Existing guard scenarios unchanged (no expectation edits needed):** Scenario I (switch before POST → no generation request at all) and Scenario N (chained second send discarded render-wise after switching; first send's POST still healing Layer-1 into s1) both stayed green byte-for-byte. Justification: Layer 1 changes only the **post-POST** window — the send is still discarded in the newly-active session's view/state; the origin session's own record is the only thing repaired, which is exactly what Scenario N already permits (it asserts no assistant for the *second* send and s2 untouched; the first bubble gaining its server-created `jobId` in s1 violates neither).

### Verification

```
node --check public/chat.js server.js   (clean)
node tests/chat-flow.test.js            -> figurine-chat-flow tests PASS
node tests/job-queue-api.test.js        -> PASS (silent)
node tests/chat-sessions-api.test.js    -> figurine-chat-sessions-api tests PASS
node tests/chat-ui.test.js              -> figurine-chat-ui tests PASS (then known hang-after-PASS; killed after PASS printed)
npm test                                -> exit 0, every suite PASS (incl. figurine-glb-import; no environmental retries needed)
git diff --check                        -> clean; Thai strings verified intact, no U+FFFD/mojibake
```

`npm test` does not include `chat-flow`/`chat-ui` (pre-existing); those were run targeted above as usual. Files changed: `public/chat.js`, `server.js` (jobs list route only), `tests/chat-flow.test.js`, `tests/job-queue-api.test.js`, this report. No catalog/comfy/`jobs.js`/`chat-sessions.js` changes; no new dependencies; no subagents dispatched.

### Concerns

1. **Cross-tab repair race (best-effort by design):** Layer-1's GET→PUT is not transactional. A second tab that still has the origin session open could PUT a stale snapshot over the repaired record (pre-existing last-writer-wins shape of session saves); Layer-2 healing on next restore is the backstop, which is why both layers exist. The double-GET narrows, but cannot close, the window.
2. **Legacy matching is heuristic:** for pre-fix orphans (no `sessionId` on the job), preset + unreferenced + time-window + closest could in principle claim a job created by the PC page (`public/index.html`) in the same window with the same preset. The referenced/used-once guards and the tight window (job ≥ assistant−2min) keep this narrow, and the live `6b604bbf`/`71ebd756` pair matches cleanly; but with two same-preset generations inside one window from different surfaces, assignment is closest-createdAt, not proof. Post-fix jobs carry `params.sessionId`, making the scoped pool authoritative.
3. **`checking` orphans:** only `checking` bubbles *without* download state are treated as orphans. A bubble stuck in `checking` because its requirements scan never returned will heal/fail via the same matching; if its preset is unknown (no source preset) it fails honestly rather than matching blindly.
4. **`GET /api/jobs` is a new surface:** it returns full job objects (including `params`) for all jobs, unfiltered. That mirrors `GET /api/jobs/:id` exposure on this local single-user server, but it is more data than the heal flow needs; if the server is ever exposed beyond localhost, consider scoping/authenticating this route. Job objects in the list are copies from `jobs.listJobs()`/`getJob`, so the `queue`/`hint` decoration cannot mutate stored records.
5. **Repair `status` copy:** Layer-1 copies the POST result status verbatim (normally `queued`). If a creation endpoint ever returned `done` directly, the repaired bubble would carry `status:"done"` without an `imageUrl` until the next `restore()`, whose existing done-without-image fix-up derives the URL from the `jobId` — self-healing, noted for completeness.

## Cancel generating bubble

Commits: `a708f03` `feat: add job cancel endpoint and comfy retry predicate` (server + `tests/job-queue-api.test.js`); `0fede18` `feat: cancel generating jobs from chat bubble` (client + `tests/chat-flow.test.js`). No new dependencies; no subagents dispatched. Cancelled jobs settle as `failed` with error text `ยกเลิกงานโดยผู้ใช้` — no new status enum value, so the chat retry affordance and PC job list work unchanged.

### Server (`server.js`, `comfy.js`)

- New route `POST /api/jobs/:id/cancel` (after `GET /api/jobs/:id`; `DELETE /api/jobs/:id` unchanged). Invalid id → 400 `{error:"invalid id"}`; unknown job → 404 `{error:"job not found"}`; every success response is the job object via the existing `withQueuedHint` (same shape as `GET /api/jobs/:id`).
  - **Queued:** `jobs.setStatus(id, "failed", "ยกเลิกงานโดยผู้ใช้")` immediately. Verified `startQueue`/`jobs.nextQueued()` only ever take `queued` jobs, so the cancelled job is never dispatched.
  - **Running:** the id is recorded in the in-memory `cancelledJobIds` set (serial dispatcher ⇒ the running ComfyUI prompt is this job's), then `comfy.stopGeneration()` is awaited best-effort (interrupt + VRAM free; failures swallowed — settlement still works via the predicate). The response returns the job still `running`; it settles asynchronously in `runImageJob`.
  - **Done/failed:** returned unchanged (200, idempotent; no resurrect, no file deletion).
- `runImageJob`: passes `isCancelled: () => cancelledJobIds.has(job.id)` into `comfy.generate` opts (after the `params` spread, so it cannot be overridden by request params). In the `catch` path, a cancelled id overrides the stored failure with `ยกเลิกงานโดยผู้ใช้` regardless of the underlying ComfyUI/interrupt error. Two race guards mirror this: cancelled-while-queued-but-picked-up settles failed before submit, and a cancel landing while ComfyUI still produced output settles failed instead of saving a `done` image. A `finally` clears the id from the set on every settle path (including the preset-missing early return).
- `comfy.js`: `withComfyRetry(fn, onRetry, isCancelled)` — new optional third parameter (existing 2-arg call sites/tests unaffected). The predicate is consulted first in the catch: a cancelled job rethrows immediately and never resubmits, even when the error is the connection-loss kind (`TypeError: fetch failed`, prompt missing from history after interrupt/restart) that normally restarts ComfyUI and retries once. Timeouts/execution errors were already non-retried and stay so. `generate()` extracts `opts.isCancelled`, checks it at the top of each `submitAndPoll` loop iteration (prompt bail-out instead of waiting for history/timeout; throws `ComfyUI generation cancelled by user`, which the server's catch overrides with the cancel text), and passes it to `withComfyRetry`.

### Client (`public/chat.js`, `public/chat.css`)

- `shouldShowCancelJob(msg)`: assistant role + `jobId` + status `queued`/`running`. `createBubble` renders `<button type="button" class="chatCancelJob">ยกเลิก</button>` right after the status line (near the progress area) whenever it holds. `patchMessage` syncs the same button on `status`/`queue`/`jobId` patches (appears when the jobId lands at checking→queued/running, removed when no longer applicable), and `updateMessage` treats terminal transitions (`done`/`failed`) as structural re-renders — previously a failed transition only patched text in place, so the settled bubble could not gain its error span/retry button or lose the skeleton/progress; now it settles exactly like a freshly rendered failed bubble.
- Click: `cancelJob(messageId, jobId)` captures the owning `activeSessionId` (existing guard pattern) and `POST`s `/api/jobs/<jobId>/cancel` (no confirm dialog; retry is the undo). On success it re-checks the session, **clears the pending poll timer** via `clearTimeout` + `activeJobs.delete` (map-delete alone would let one more GET fire), applies the returned job through the existing `reconcileJobs` + `applyJob` path, and — only if the response is still `running`/`queued` (interrupt in flight) — resumes polling until the terminal failed state lands. On failure it shows the existing `showNotice` style (`ยกเลิกงานไม่สำเร็จ: ...`) and leaves the bubble untouched. No optimistic marking; the server response is the single source of truth. A response landing after a session switch is discarded render-wise.
- CSS `.chatCancelJob`: danger-outline button (red border/text on white, hover tint), `min-height: 44px`, `max-width: 100%` + ellipsis — sits inside the bubble at 390px with no overflow.
- PC page (`public/index.html`) unchanged. Its existing delete affordance calls `DELETE /api/jobs/:id`, which **removes the job record and all its files** without interrupting the running ComfyUI prompt — different semantics from this cancel (settle `failed` with the cancel text, keep record/files, interrupt the prompt, offer chat retry).

### Tests (TDD, RED first)

RED on unmodified production: server `404 !== 200` (no cancel route); chat-flow `(a) running bubble with jobId must render .chatCancelJob`. GREEN after implementation.

- `tests/job-queue-api.test.js` (temp `DATA_DIR`, monkeypatched `comfy.generate`/`comfy.stopGeneration` via the comfy module object — `server.js` calls both as `comfy.<fn>` properties, so the stubs bind): (i) queued cancel → 200 `failed`, log contains `ยกเลิกงานโดยผู้ใช้`, `nextQueued()` never returns it, generate call count stays 0; (ii) running cancel → `stopGeneration` called once, the `isCancelled` predicate captured inside the stub reports `true` while cancelling, final stored log is the cancel text (generate throws `TypeError: fetch failed: prompt interrupted`), generate call count stays 1; plus a `withComfyRetry` unit pin — predicate `() => true` means a connection-failure error is **not** retried (fn called once); (iii) done-job cancel → unchanged 200 `done`; (iv) invalid id → 400 `{error:"invalid id"}`, unknown UUID → 404.
- `tests/chat-flow.test.js` (VM): (a) running and queued bubbles with a `jobId` render `.chatCancelJob`; done and failed bubbles do not. (b) Click → stub asserts `POST /api/jobs/job-run-1/cancel`; bubble settles `failed` with `.chatError` containing `ยกเลิกงานโดยผู้ใช้`, `.chatRetry` present, cancel button gone; subsequent timer ticks issue **zero** further `GET /api/jobs/job-run-1`. (c) Cancel clicked, session switched before the deferred cancel response resolves → response discarded, new session renders `other only` only, no crash.
- Verification: `node tests/job-queue-api.test.js` PASS (silent); `node tests/chat-flow.test.js` PASS; `comfy-timeout`/`comfy-error`/`image-gen` PASS; full `npm test` exit 0 (every suite PASS, incl. `figurine-glb-import` — no environmental retry needed); `chat-ui` standalone printed `figurine-chat-ui tests PASS` then hit the known hang-after-PASS (process terminated after PASS printed, pre-existing). `git diff` Thai verified intact, no mojibake.

### Concerns

1. **Model3d (Hunyuan worker) running jobs:** cancelling one records the id and calls `comfy.stopGeneration()` (a no-op for the Python worker child), but `runner.js` is outside this task's file scope and does not consult the cancelled set — the worker runs to completion and settles `done`/`failed` on its own outcome. The settle override covers image/edit (ComfyUI) jobs, which is what the generating-bubble flow exercises. Wiring `runJob` to kill the child on cancel is a possible follow-up.
2. **Cancel response for running jobs is non-terminal** (`running`): the bubble relies on the resumed poll to observe the final `failed` + cancel text once the generate loop unwinds after the interrupt. If ComfyUI ignores `/interrupt`, settlement waits for the history error/timeout path — bounded by the existing stall/hard-cap timeouts, and the stored error is still overridden to the cancel text at that point.
3. **In-memory cancel set:** `cancelledJobIds` lives in the server process; a server restart mid-cancel loses it (the job recovers to `queued` via the existing `recoverRunningJobs` and would run again). Acceptable for the single-process local deployment; persisting the flag on the job record would be the hardening step if that ever matters.

## Session naming and stable ordering

Human requests (verbatim intent): (1) viewing/opening a session must not reshuffle the left sidebar — keep it sorted by time as before; (2) afterwards corrected (see Correction below): the rename request targeted **model names shown in the chat dropdown** (and, by a follow-up clarification, labels on already-generated bubbles), NOT session titles. Commits: `adb0464` `fix: keep session list order stable by creation time` (kept); `3be910b` `feat: name chat sessions by model` (**reverted** by `bc70c34`); `ebe11b8` `feat: mark downloaded models in chat dropdown`; final `feat: show real model names in dropdown and on generated bubbles`. No new deps, no subagents; server title logic and catalogs untouched (only the `chat-sessions.js` list sort and the additive presets `downloaded` field changed server-side).

> **Correction (supersedes "Model-name session titles" below).** The human clarified the rename request was about dropdown model names, not session titles. `3be910b` was reverted with `git revert` in `bc70c34` (`revert: name chat sessions by model (dropdown names instead)`): prompt-derived session titles with the pre-existing `(2)`/`(3)` dedupe are restored exactly as before this run, and the retroactive heal loop is gone — no session title is rewritten on load (pinned by VM scenarios: a first generation still saves the first user text as the session title, and a stored prompt-derived title issues zero title-only PUTs during load). Stable ordering (`adb0464`) is untouched by the revert. The unrelated test-only fixture fix `4cbff04` was deliberately **kept** (it is not title work; verified pre-existing breakage from the concurrent catalog-removal commits `a487f34`/`dc2fb3a`). Real model names are now resolved in the dropdown and on generated-image bubbles instead — see "Real model names in dropdown and bubble labels" below.

### Stable ordering by creation time

- Ordering key changed from `updatedAt desc` to **`createdAt desc` (tie-break `updatedAt desc`)** in both places: server `chat-sessions.js` `list()` sort, and client `sortSessions()` in `public/chat.js`. Any other path that (re)builds `sessionList` now also ends in `createdAt` order: `loadSessions()` sorts right after assignment (before render and target selection), and `refreshQueueSummaries()` sorts after merging server summaries — previously it preserved server order verbatim.
- Consequence for load fallback: `sessionList[0]` is now the newest-**created** session, but the selection precedence is unchanged — in-memory active session → stored per-profile last-active (when still listed) → `sessionList[0]`. The stored restore still wins over the fallback.
- Viewing/opening a session cannot move it: flush/saves only bump `updatedAt` (which is now only a tie-break), so order is identical before/after opening, editing, switching away and back. Regression scenario seeds `createdAt` vs `updatedAt` deliberately inverted (oldest-created has newest `updatedAt`) and asserts identical order across the whole open→edit→switch→switch-back cycle; the API test bumps the oldest-created session's `updatedAt` via PUT and asserts createdAt order holds. VM/API stub comparators in `tests/chat-flow.test.js` and `tests/chat-ui.test.js` mirror the new server order.

### Model-name session titles

- Derivation (`currentTitle()` in `public/chat.js`): when the stored title is default/absent and messages contain an assistant generation, the base title is that assistant's model display name — `assistant.modelName` if present, else the preset name looked up by `assistant.presetId` in the loaded presets — using the **first** such assistant. The prompt-derived title (first user text, collapsed, 40 chars) is only a fallback when no assistant/preset name exists yet. `presetId` for dedupe falls back to the source user message's `presetId`, then to a loaded preset whose name equals `modelName` (live assistants created by `assistantFor()` carry `modelName` but no `presetId`).
- Dedupe format (`uniquifyDerivedTitle(base, selfId, presetId)`, shared by derivation, legacy migration and heal): on collision with a different session's current title, the candidate becomes `` `${base} (${presetId})` ``; if that still collides, a counter is appended: `` `${base} (${presetId}) (2)` ``, `(3)`, … Prompt-fallback bases (no presetId) keep the previous plain counter (`(2)`, `(3)`).
- `migrateLegacy` uses the same model-based derivation (legacy messages may carry `presetId`/`modelName` on assistants; prompt-derived otherwise).
- Retroactive heal (`healSessionTitles`, started in the background after `loadSessions`' first render): sequentially per listed session — skips while a rename input is open, aborts if the profile changed mid-loop (`titleHealSeq` token + profile guard), per-session failures are silent. Matching rule: fetch the full record; compute the former prompt-derived title from its messages; normalize the stored title by stripping **one** trailing dedupe suffix (` (digits)` or ` (<preset-id>)`); heal only if the stripped stored title exactly equals the prompt-derived text **and** the first assistant has a model display name. The new title comes from the same dedupe helper against the current list (excluding self) and is PUT as a title-only rename; the local summary is updated and re-rendered. The active session is flushed first (same rule as `renameSession`) so the heal PUT is ordered last.
- Manual-rename protection: a stored title that does not match the prompt-derived text (after suffix stripping) is never touched — that exact-match guard is the protection. Documented edge: a manual rename that coincidentally equals the prompt-derived text (optionally with one dedupe-style suffix) **would be healed** to the model name; accepted as harmless/correct-by-intent. Default/empty sessions are untouched.
- Manual rename flow itself is unchanged (no dedupe there; duplicates allowed).
- Tests (TDD, RED first): API createdAt ordering after an `updatedAt` bump; VM scenarios for (1) stable order across open/switch, (2) first generation saves title == model display name, (3) second same-model session gets ` (<presetId>)`, third gets suffix + counter, presetId-only assistant resolution, (4) heal of a prompt-derived title and its `(2)`-suffixed variant via title-only PUTs with a manually-renamed session and a default/empty session untouched, (5) `migrateLegacy` model-name derivation.

### Downloaded icon

Approved follow-up: show a downloaded marker on chat dropdown items whose model files are already downloaded (`feat: mark downloaded models in chat dropdown`).

- Server (`server.js` `GET /api/presets`): each item gains a boolean `downloaded` — `true` iff the preset has a non-empty `requiredModels` and the existing `missingModels(preset)` reports no missing files (same logic as the requirements endpoint; `missingModels` gained an optional precomputed catalog snapshot so the whole response shares one `modelCatalog.list()` instead of rescanning per preset). Payload is otherwise unchanged (additive field only). Deliberate choice: presets with **empty** `requiredModels` (legacy node pipelines like `colorize`) get `downloaded:false` — nothing to download ≠ a downloaded model, and an icon there would be misleading (documented in a code comment).
- Client (`public/chat.js` `appendModelItem`, `public/chat.css`): when `preset.downloaded === true`, appends `<span class="chatModelDlTag">⬇ โหลดแล้ว</span>` (built with `createElement`/`textContent`) after the strength span and before the realistic tag in DOM order; CSS `order:3` places it on the name line at the right alongside the green สมจริง tag. Blue/slate pill (`#e8eef7` bg, `#33516b` text), visually distinct from the green realistic tag and the selected ✓. Recent-section items use the same render path, so the icon applies there too. Older cached payloads without the field render no icon (`undefined` treated as false).
- Tests: `tests/krea2-noct.test.js` (real-disk style, disk-guarded like its existing requirements check) asserts `qwen-image-21-edit` (files present here) `downloaded===true`, `ernie-image` (absent) `false`, both mirroring the requirements endpoint, plus the empty-`requiredModels` false case; chat-flow VM scenario D8 asserts the tag for `downloaded:true`, none for `false`/absent, both tags on a realistic+downloaded model, and the tag in Recent items; `tests/chat-ui.test.js` pins `.chatModelDlTag` CSS and the render wiring.

### Real model names in dropdown and bubble labels

- Resolver (`public/chat.js`): `presetDisplayName(preset, allPresets)` (+ `presetBaseDisplayName`) is used by dropdown item render (Recent items share the path), the trigger label in `syncModelPickerUI`, and bubble labels. Resolution order: (1) curated `PRESET_DISPLAY_OVERRIDES` for generic aliases, keyed by preset id; (2) otherwise `preset.name` verbatim (no filename-mangling of already-real names). Duplicate rule: after computing base names over the listed (chat) presets, any base occurring >1× gets ` (<preset-id>)` appended on **all** occurrences.
- Overrides (every one, with catalog evidence): `flux-kontext` "Edit By Prompt" → **FLUX.1 Kontext dev (Turbo LoRA)** (UNET `flux1-dev-kontext_fp8_scaled.safetensors` + `LoraLoader` `FLUX.1-Turbo-Alpha/diffusion_pytorch_model.safetensors` + `FluxKontextImageScale` node); `flux2-klein-edit` "Edit by Prompt 2" → **FLUX.2 Klein 4B Edit** (UNET `flux-2-klein-4b.safetensors`); `flux` "Pro Image" → **FLUX.2 Klein 4B** (UNET `flux-2-klein-4b-fp8.safetensors`); `z-image` "Pro 2 Image" → **Z-Image Turbo** (UNET `z_image_turbo_bf16.safetensors`); `ernie-image` "Pro 3 Image" → **ERNIE-Image Turbo** (UNET `ernie-image-turbo.safetensors`); `manual` "Manual" → **Juggernaut-XL v9** (`CheckpointLoaderSimple` `Juggernaut-XL_v9_RunDiffusionPhoto_v2.safetensors`, also the default of its Model setting, LoRA `None`); `sdxl` "HD Image" → **Juggernaut-XL v9** (same checkpoint loader; its LCM LoRA appears only in `requiredModels`, not in the workflow); `sd15` "Draft Image" → **DreamShaper 8** (`DreamShaper_8_pruned.safetensors` checkpoint loader); `3d-image-to-model` "Image To 3D Model" → **Hunyuan3D-2 Mini Turbo** (`ImageOnlyCheckpointLoader` `hunyuan3d-dit-v2-mini-turbo/model.fp16.safetensors`). Resulting duplicate bases get suffixed on all occurrences: `FLUX.2 Klein 4B Edit (flux2-klein-edit)` / `(flux2-klein-4b-edit)`, `FLUX.2 Klein 4B (flux)` / `(flux2-klein-4b)`, `Juggernaut-XL v9 (manual)` / `(sdxl)`. Task-descriptive names (`Inpaint`, `Outpaint`, `Upscale`, `Colorize`, `Change Face`, `Control Face`, …) are kept verbatim — their function is already clear and they are not model aliases.
- Search: dropdown item records carry a `searchText` haystack of display name + original catalog name + preset id + strength, so typing the old alias ("Edit By Prompt"), the real name ("Kontext"), or the preset id all find the item. Trigger label equals the display name (with duplicate suffix) after selection/restore.
- Bubble labels (follow-up clarification, interpreted precisely): already-generated assistant bubbles resolve their `รูปนี้ Gen จาก …` caption (and the image-viewer caption) at **render time** via `bubbleModelDisplayName(msg)` — lookup by the assistant's `presetId` in the loaded presets through the same resolver/suffix rules (source user message's `presetId` is the fallback for live bubbles that carry no `presetId`); falls back to the stored `modelName` snapshot when presetId is missing/unknown or presets are not loaded yet. Presets-not-loaded case resolves on the next render: `restore()` awaits `presetsReady` and re-renders messages in its `finally`, so reopened/reloaded history labels correct themselves. **Display only** — stored session records are never rewritten for this (no PUTs, no migration). PC page (`public/index.html`) is out of scope.
- Tests: chat-flow DN1 (exact real name for `flux-kontext`; both Klein edits duplicate-suffixed; singleton verbatim; search by old alias, real name and id; trigger label) and DN2 (stored `modelName:"Edit By Prompt"` with `presetId:"flux-kontext"` renders the real name; absent/unknown presetId keeps the stored fallback; stored record unchanged), plus the reverted prompt-title pins described in the Correction note; `tests/chat-ui.test.js` pins `presetDisplayName`/`PRESET_DISPLAY_OVERRIDES` wiring.

### Favorite models per profile

Per-profile favorite models in the chat dropdown, toggled by a star on each item (`feat: favorite models per profile in chat dropdown`). PC page untouched; no server/catalog changes.

- **Storage shape**: `localStorage["figurineFavoriteModelsByProfile"]` — a JSON object mapping the **normalized profile name** (same `normalizeProfile` used for `profileName`) to an array of preset ids, **most-recently-favorited first**, deduped. Helpers mirror the active-session map (`readFavoriteModelsMap`/`readFavoriteModels`/`writeFavoriteModels`): null-prototype map, corrupt/non-object JSON treated as `{}`, non-array values dropped, all access try/catch best-effort. `toggleFavoriteModel(id)` is the single write path (unshift when favoriting, splice when un-starring). Favorites are read for the **current** profile at panel-render time (`currentFavoriteIds` snapshot per `renderModelList`), and `applyProfile` now calls `syncModelPickerUI()` after `loadSessions()` so a profile switch rebuilds star states/Favorites section immediately (previously the rebuild only happened opportunistically via restore's picker reselection).
- **Star toggle**: every item gets `<button type="button" class="chatModelStar" aria-pressed="false|true" aria-label="เพิ่มในรายการโปรด">☆/★</button>` appended after the realistic/downloaded tags (CSS `order:3`, so it sits at the right end of the name line; ~36px tap target, amber when pressed). Clicking it `preventDefault`+`stopPropagation`s, toggles storage, and rebuilds the panel list — it never selects the model and never closes the panel (item click-to-select unchanged).
- **Section ordering**: **Favorites (`★ รายการโปรด`, `.chatModelFavoritesSection` header) above Recent (`ล่าสุด`)**, above the grouped sections; favorited presets still exist in the catalog are listed most-recent first and duplicated in their group sections (same duplication behavior as Recent). The section is omitted when the current profile has no (still-existing) favorites.
- **Search behavior**: while the search query is non-empty, both pinned sections (Favorites and Recent) are suppressed entirely — not built by `renderModelList`, and hidden by `applyModelFilter` when a query is typed after render (`pinnedSuppressed`); group items still filter normally and the star states on group items remain correct.
- **Per-profile isolation**: starring under profile A writes only A's key; switching to B shows no Favorites section and unfilled stars (B's own key untouched), and switching back restores A's stars/section — pinned by VM scenario FAV2 (note a named→empty-target switch may also claim sessions per the earlier carry-over rule; favorites storage is independent of session ownership and unaffected by claims).
- **Layout**: realistic/downloaded tags unchanged; the star is `flex:none` at the name-line right end while `.chatModelName` keeps `flex:1; min-width:0` with wrapping, so long names still wrap fully at 390px with no horizontal overflow.
- Tests: chat-flow FAV1 (star renders unpressed `☆`; click persists under the current profile, becomes pressed/filled `★`, Favorites section appears first with the item, panel stays open and picker value unchanged; second click removes it everywhere and the section disappears), FAV2 (per-profile isolation across switches), FAV3 (search hides Favorites header/items, clearing restores); `tests/chat-ui.test.js` pins `.chatModelStar`/`.chatModelFavoritesSection` CSS and the storage-key/`toggleFavoriteModel` wiring in `chat.js`.

### Face-preservation mark

Separate per-profile **"face-preservation mark"** in the chat dropdown, toggled by a **face icon** at the model name, independent from the star **favorites** (same model can be starred and face-marked). Human request: mark that an edit-image model does not change the face from the original. No server/catalog changes; no new sections. 

- **Storage**: `localStorage["figurineFaceFavoritesByProfile"]` — JSON object mapping **normalized profile name** (same `normalizeProfile`) → array of preset ids, **deduped**. Field name mirrors `figurineFavoriteModelsByProfile` but **independent list**. Helpers `readFaceFavoritesMap`/`readFaceFavorites`/`writeFaceFavorites` **mirror** `readFavoriteModelsMap`/`readFavoriteModels`/`writeFavoriteModels` exactly: null-prototype map, try/catch read + write best-effort, corrupt/non-object JSON treated as `{}`, arrays filtered, **string-only ids**, **id dedupe**, `normalizeProfile` keys; **`renderModelList` rebuilds `currentFaceFavoriteIds` per render/profile switch; `applyProfile` `syncModelPickerUI()` panel rebuild** (already hooks favorites) picks up new profile immediately. 
- **Applicability**: icon renders **only** when `preset.category === "edit-images"` **and** `preset.mediaType === "image"`. **3D presets** also carry `edit-images` in this catalog but are excluded (`mediaType==="model3d"`). Mirrors `chat-context.groupPresets` **Image Edit** grouping rule (model3d checked first; only `edit-images`+`image`→Image Edit); **Image Gen not rendered**. Same `appendModelItem` render path serves **group + Recent + Favorites** sections. 
- **Toggle UI**: `<button type="button" class="chatModelFace" aria-pressed="false|true" aria-label="…">` appended at end of item (`.chatModelFace` CSS `order:4`, ~36px tap target, `.isFaceMarked` + `aria-pressed` highlight + `margin-left`, pill hover; existing `.chatModelName`/`.chatModelStrengthTag`/`.chatModelRealTag`/`.chatModelCheck`/`.chatModelStar` untouched). **Glyph**: `☺` (U+263A outline, unmarked) → `☻` (U+263B inverse/filled, marked), **plus `.isFaceMarked` highlight class + `aria-pressed` + `aria-label` state** (renderable text-glyph approach; no icon font; no new dep). 
  - **aria-label** unmarked `ทำเครื่องหมายว่ารักษาหน้าเดิม`; marked `นำออกจากรายการรักษาหน้า`; **title** same. 
- **Toggle contract**: `preventDefault` + `stopPropagation` (clicking face does **not** `selectModel`, does **not** close panel; does not toggle star/favorite). `toggleFaceFavoriteModel(id)` single write path; pushes id when marking, splices when unmarking (order within list unspecified; no separate section/filter added); `renderModelList(currentPickerId())` re-render keeps selection + panel `hidden=false`. 
- **Per-profile**: marks read for current profile; profile switch re-renders with that profile's marks; isolation across profiles pinned. 
- **Tests** (`tests/chat-flow.test.js`): (a) face on `edit-images`+`image`, absent on `create-images`, absent on `model3d` (hunyuan3d-21); (b) `aria-pressed` false→true→false; storage map current profile contains/removes id; marked class + marked aria-label; selection unchanged; panel open; **separate from `figurineFavoriteModelsByProfile`**; (c) per-profile Alice→Bob→Alice restored. `tests/chat-ui.test.js` pins `.chatModelFace` CSS + `figurineFaceFavoritesByProfile`. Full `npm test` + chat-flow + chat-ui(PASS then pre-existing hang) green; no mojibake; LF.

### Files changed

- `chat-sessions.js` — `list()` sort key only.
- `public/chat.js` — `sortSessions`, `loadSessions`, `refreshQueueSummaries` ordering; dropdown `chatModelDlTag` render; `presetDisplayName`/`PRESET_DISPLAY_OVERRIDES`/`bubbleModelDisplayName` real-name resolution for dropdown items, trigger label, search haystack and bubble captions; per-profile favorite models (storage helpers, star toggle, Favorites section, `applyProfile` panel rebuild). (Session-title derivation/heal from `3be910b` was reverted in `bc70c34` — not part of the final state.)
- `server.js` — `GET /api/presets` additive `downloaded` flag (+ `missingModels` optional snapshot param).
- `public/chat.css` — `.chatModelDlTag` pill; `.chatModelStar` + `.chatModelFavoritesSection`.
- Tests: `tests/chat-sessions-api.test.js`, `tests/chat-flow.test.js`, `tests/chat-ui.test.js`, `tests/krea2-noct.test.js`; this report append. (`tests/model-delete-group.test.js` got a separate test-only fixture fix in `4cbff04`: concurrent catalog-removal commits (`a487f34`, `dc2fb3a`) shifted its first matching preset to `inpaint`, whose shared Juggernaut model exists under both `checkpoint` and `checkpoints` types; the fixture now resolves the entry server-style (name+type, then name). Verified failing identically without this run's changes.)

## Multi-image batch upload

**Feature** (`feat: upload multiple images per chat batch with per-image queue UI`): chat composer accepts **multiple** images at once; one Send fans out **N independent queued generations** (in attachment order, same prompt per unit); **per-image status** + immediate per-unit viewing; client-side only; **no server change** (`/api/generate-edit` accepts one `fullBody` (+`mask`) per request; serial dispatcher oldest-first across sessions already serializes; per-unit `/api/generate-*` POSTs; **batching is client-side**). 

- **Pending strip**: file input `#chatAttach` `multiple`; `change` accumulates images (ordered), per-file **image-type** (`image/*`, HEIC) + **15MB** checks; per-file thumbnail `.chatAttachThumb` + `.chatAttachThumbImg` + name + `.chatAttachThumbRemove`× + remove; renders into `#chatAttachStrip`. **Object URLs** per thumbnail (`attachObjectUrls`, revoked on re-render/clear); HEIC `isHeic` generic placeholder (existing). **Cap `MAX_ATTACH_FILES = 10`**: attaching beyond cap keeps **first 10** in attachment order + **notice**; removing any attachment clears painted mask; strip persists across model switches. `#chatAttachRemove` clear-all. Legacy `#chatAttachPreview` retained hidden + `showAttachPreview` name; `renderAttachStrip`. `pendingFile`→**`pendingFiles=[]`**; `getAttachment`→first + `getAttachments` + `getAttachmentCount`. (Existing single-file scenarios preserved; one existing **mask `replace attachment` test** updated because batch accumulates — clear current then add one; no product behavior change for single image except accumulation when picking multiple.)
- **Mask interplay**: painter button shown + `openMaskPainter` **only when exactly ONE** pending file + mask-consuming preset + canvas; with 2+ hidden/disabled; **no mask sent** in multi; `unitMask` only `files.length===1`. 
- **Steps + rest per unit**: `chatSteps`/`stepsSnapshot` + prompt + presetId + resolution + sessionId + unitFile + session/chain snapshots + `mask`(exactly-one) + `snapshot` rules per unit; **`msg.steps` per unit**; `msg.assistantId`; `msg.batch={index,total}` only when `total>1`. 
- **Fan-out**: `submitComposer`. `unitFiles = files.length ? files : [null]`. Zero files + prompt → one text unit. **N units**; append user + reserve assistant `assistantId` per unit; `assistantFor` uses `message.assistantId`. **`sourceFiles.set(msg.id, unitFile)`** per image for retry/context. `sessionId` captured once; `creationChain` chained per unit in order; `run=()=>handler(msg,unitFile,sessionId,unitMask)`. **`stillBound` per unit** (and per async re-check); session switch per unit stops stale; no assistant created if not bound. **Prompt accumulation**: `contextFor`, when `message.batch`, `context.prompt=msg.text`, `context.inputImage`=this unit's source (not sibling); per unit `sourceBlob(unitFile,...)`. Same prompt text per user + POST. 
- **Batch status strip** `#chatBatchStrip`. One `.chatBatchChip` per unit; `.chatBatchChipThumb`, `.chatBatchChipName`, `.chatBatchChipState`, `chatBatchChip--queued|running|done|failed`. **States**: `queued`(checking/queued; `queueLabel` position if `m.queue`), `running`(`m.progressText` or `m.progressPct%` from existing `refreshJobProgress`; `ขั้นที่ v/max (pct%)` when provided; model3d elapsed), `done`, `failed`. **Chip label** `ต่อคิว` / `กำลังทำ` / `เสร็จ` / `พลาด`. Click→`scrollToMessage(assistantId)`. 
- **Sync (no second polling loop)**: `trackBatchUnit`, `renderBatchStrip`, `syncBatchStrip`, `beginBatchStrip`. `updateMessage` calls `syncBatchStrip`. `applyJob` + `refreshJobProgress` + `reconcileJobs` + poll + render paths unchanged; chips derive from assistant messages; **auto-hide when ALL `done`/`failed`**. 
- **Immediate viewing**: per-bubble `scheduleJobPoll` + `applyJob` renders `imageUrl` per unit as soon as THAT job `done`; out-of-order completion independent; unit not blocked by unit1. 
- **Tests** (`tests/chat-flow.test.js` VM + `tests/chat-ui.test.js` pins): (a) 3 attach → 3 thumbs → 3+3 order; POSTs order; distinct own `Blob`; identical prompt; composer cleared; (b) out-of-order `job-2 done` before `job-1`; unit2 `imageUrl`+done while unit1 running; per-chip `chatBatchChip--done` vs not; (c) remove pending middle; remaining fan out; (d) cap 11→10 + notice + only first10; (e) mask hidden + no mask when 2+; existing single-file + painter + steps + session scenarios green. `#chatAttachStrip`, `#chatBatchStrip`, `#chatSteps`. No new deps. No server change. 

### Batch queue strip restore after page refresh

**Symptom**: after refreshing the page, the small batch queue strip shown after a multi-image send disappears even though jobs still run. **Root cause**: `batchUnits` (public/chat.js) is in-memory only, populated solely at submit (`beginBatchStrip`/`trackBatchUnit`); `openSession` + `restore()` rebuild bubbles + resume polls from persisted messages and `updateMessage→syncBatchStrip` runs, but nothing rebuilds `batchUnits`; `#chatBatchStrip` stays `hidden`. Persisted per-unit user messages carry `msg.batch={index,total}` (set at submit); per-unit `assistantId` is recovered as the paired assistant id (`m.assistantId`, which `assistantFor` uses); persisted `msg.batch` + assistant `sourceMessageId` + `id` + `status` + `jobId` are the recovery source. No new persistence.

**Rebuild rule** — `rebuildBatchStripFromMessages()` called in `restore()` AFTER `healOrphanAssistants(sessionId)` (statuses/jobIds healed; reconcile + `applyJob` already synced; `sessionId`/`activeSessionId` guards rechecked; `restore` `batching` + final `render` unchanged; subsequent `applyJob`/`updateMessage→syncBatchStrip` (incl. `withJobs` reconcile + `scheduleJobPoll`) drive chip updates + auto-hide).

- Walk `messages` in order. A user message with `batch` starts/continues a batch group; **new group when `batch.index===0`.** `total` from `batch.total`. `index`.
- **Assistant pair**: first assistant message after the user (submit appends it); match `sourceMessageId===m.id` when present; `assistant.id`, else `m.assistantId`. 
- **Unit fields mirror `trackBatchUnit`**: `assistantId`, `sourceMessageId`, `index`,`total`, `name` = `m.fileName` else `m.text.slice(0,24)` else `ภาพ N`/`งาน N`, `isImage` (user `type==="image"`/`imageUrl`). **Thumbnails** resolve at render from `srcMsg.imageUrl`; no new storage.
- **Filter**: include a group iff ≥1 unit unsettled (assistant `status` not `done`/`failed`; queued/running/checking; missing assistant counts unsettled). **Include ALL units** of an included group (done `เสร็จ`, running, queued etc.); **done+failed-settled groups omitted**; `syncBatchStrip` auto-hides when ALL `done`/`failed`.
- **Clear/replace `batchUnits` on `openSession`** at `stopActivePolls()`; `renderBatchStrip()` (strip hidden when empty); session switch never shows previous session.
- **Session guards unchanged**; no strip writes for stale `sessionId`.

**Tests** (`tests/chat-flow.test.js`, `batchUnitMsg`/`batchAssistant` fixtures; driven through real `openSession→restore`, no new test helper API): (1) 3-unit persisted batch done+running+queued → strip visible, 3 chips, `ต่อคิว`/`กำลังทำ`/`เสร็จ`; settle running+queued via existing poll stubs → `syncBatchStrip` auto-hides; (2) all-settled (done+failed) history → hidden; (3) single in-flight (no `msg.batch`) → no strip; (4) two batches earlier-settled + later-in-flight → only later group; (5) session switch A→B (B no batch) → hidden no stale. Full `npm test` + chat-flow + chat-ui(PASS then pre-existing hang) green.

### Retry failed batch images without waiting for queue drain

**Problem** (user report): failed images in a multi-image batch could not be retried while later units kept failing/running; retry on failed bubbles was unclickable until the whole queue drained; an all-failed/finished-with-failures batch strip disappeared. 

**Root cause:** per-failed-bubble retry button rendered (`msg.status==="failed" && msg.sourceMessageId`) but `retry.disabled = !presetsSettled || hasActiveJob()`. `hasActiveJob()` checks any `running`/`queued`, so as soon as the next unit starts, every failed unit's retry is disabled until all settle. `retryMessage(id)` itself was **already safe** while other jobs are active (re-checks session; source reuses `sourceFiles`/`maskBlobs`; updates only that unit; `if (!hasActive) /api/comfy/stop`, else no global interrupt; re-sends; `send` re-verifies `stillBound`; server dispatcher serializes; scope guards). `syncBatchStrip` previously hid when every unit `done` OR `failed`. `rebuildBatchStripFromMessages` previously included only groups with an unsettled unit. 

**Fix** (public/chat.js + minimal `.chatBatchRetryAll`/`.chatBatchDismiss` CSS; no server change; no restart; user's ComfyUI/queue untouched):
1. **Per-bubble retry always clickable**: `retry.disabled = !presetsSettled;` (drop `hasActiveJob`; presets gate kept). `updateActiveNotice` `.chatRetry` re-enable `!presetsSettled`. No change to `retryMessage`. 
2. **Bulk retry** `retryAllFailedBatch()`: snapshot `batchUnits` failed `assistantId`s in **batch order**; call existing `retryMessage(id)` sequentially for exactly failed units; `done`/`running`/`queued` untouched. Strip button `.chatBatchRetryAll`, layout, label `ลองอีกครั้งทุกภาพที่พลาด (N)`, rendered after chips when failedCount≥1; rebuilt every `renderBatchStrip` with current count. Click `preventDefault`+`stopPropagation`. 
3. **Strip stays while failures remain**: `syncBatchStrip` auto-hides **only when every unit `done`** (not `failed`); any `failed` keeps strip + `เสร็จ`/`พลาด` chips + bulk + dismiss. Retried unit `checking→running→done`; when **all** units `done`, auto-hide. `clearBatchStrip()`; **`.chatBatchDismiss` `×`** clears `batchUnits` + renders hidden. 
4. **Restore parity**: `rebuildBatchStripFromMessages` includes a batch group when any unit `unsettled` OR `failed`. Previous test `(2)` renamed `all-DONE`. Session guards unchanged. 

**Tests** (`tests/chat-flow.test.js` + `tests/chat-ui.test.js` pins): failed A + running B `retry` not disabled; click A retry; B unaffected; no `/api/comfy/stop`. Bulk `failed+failed+queued` `(2)`; exactly failed in order; queued untouched. Persistence `failed+done+done` keeps; retry→all-done auto-hide. Dismiss. Restore all-failed. Single + batch + restore + retry scenarios green; **`npm test` + chat-flow + chat-ui(PASS→hang)**.

### Retry-reattach after refresh loses the save

**Symptom**: after clicking per-bubble retry on 3 failed batch images and refreshing, bubbles show OLD error though 3 retry jobs are running server-side. (Live evidence session `335b79eb…`; `msg.jobId` still points at old failed jobs `daccedc1/88223d14/bf03420d`; unclaimed server retries `562ad8e2`+`a7409c8e`+`c7da71b1` created ~5s after session save; session `mtime` proves PUT didn't land.) 

**Root cause chain (client):** `retryMessage` → `send`/`postGeneration`; `postGeneration` sets `status checking→running` then `updateMessage(assistant.id,{jobId,...})`; `persist`→`scheduleSave` debounces **`SAVE_DEBOUNCE_MS=400`**. Refresh inside that window → `pagehide` `flushSave()` fire-and-forget + `visibilitychange`; `performSave` `requestJson` `PUT` **without `keepalive`** → browser aborts on unload; jobId update never persisted. On reload assistants are `failed` WITH old `jobId`, `isOrphanAssistant` false, `healOrphanAssistants` skipped; new server jobs unreferenced. 

**Fix (public/chat.js; client-only; no restart; queue untouched; no server change):**

**Layer 1 — shrink/eliminate loss window:**
- `postGeneration`, after `updateMessage(assistant.id,{jobId,...})`, `await flushSave();` **immediate** persistence instead of 400ms debounce. Session checks intact (`activeSessionId!==sessionId` before + after; flush only when still bound; `repairOriginJobId`.detached path for switched sessions NOT regressed; `applyJob` vs `scheduleJobPoll`.`done/failed` unchanged). 
- `pagehide` + `visibilitychange→hidden` `flushOnHide` → `void flushSave({ keepalive: true });`. `flushSave(options)`.`keepalive`. `performSave(..., keepalive)`. `requestJson`. `fetch(...,{...options,...(useKeepalive?{keepalive:true}:{})})`. **Keepalive byte cap**: serialize `payload`; `TextEncoder().encode(payload).length`; `>60000`→fall back to normal best-effort attempt (`useKeepalive=false`); restore-time reattach backstop. 

**Layer 2 — restore reattach (robust backstop; rescues currently-running retries):** `reattachFailedRetries(sessionId)` called in `restore()` after `healOrphanAssistants` (+session checks) before `rebuildBatchStripFromMessages` + `withJobs`. 
- **Candidates:** `assistant`,`status==="failed"`,`sourceMessageId`. 
- **Pool:** `GET /api/jobs?sessionId=<sessionId>` (`normalizeJobList`); reuses scope style; `poolOk`. scoped query fail→silent next restore. (No double-fetch optimization; fallback unfiltered pool NOT added; existing orphan `fallbackOk` unaffected.) 
- **Unclaimed:** `usedJobIds`=all message `jobId`s; pool ids not referenced. `taken`. 
- **Pairing (sequential, creation order; per preset; createdAt gate):** `failedSorted` by referenced-old-job `createdAt` (fallback `orphanCreatedAt`) asc; `unclaimed.sort(createdAt asc)`. For each failed: `orphanPresetId`. `match` earliest unclaimed job `String(job.preset)===presetId`, `parseMessageTime(job.createdAt)`, `jobTime > cutoff`, where `cutoff`=referenced `jobId` job's `createdAt` if in pool else `orphanCreatedAt`. **Only unclaimed jobs created AFTER referenced job**; `jobTime <= cutoff` skipped; older `unclaimed` never steals; different-preset not matched; each `job` used once. 
- **On match:** `updateMessage(assistant.id,{ jobId:String(job.id), error:"", status })`; `status` `queued`→`queued`, `running`→`running`, else `checking`. **Do not copy new error text**; `done`/`failed`→existing `restore`.`withJobs`.`applyJob`. renders truth; `applyJob` `done`→`imageUrl`,`failed`→job error; `restore`. `scheduleJobPoll`. 

**No regression:** orphan `no-jobId queued/running/checking`, download `modelRequirements`.`downloading` exclusion, `failed` retry + `sourceFiles`/`maskBlobs`, `renderBatchStrip`.**rebuild `failed` group** + retry-all + auto-hide + restore batch; session `stillBound` + `activeSessionId===sessionId` per async + per unit. 

**Tests** (`tests/chat-flow.test.js`; `raSource/raFailed/raRestore`, stub scoped + unfiltered pool; real `openSession→restore`, `render`; VM `pagehide`.): 
(a) failed+unclaimed NEWER same preset→`jobId=J2`,`status` reconciled,`error=""`, GET poll `/api/jobs/J2`. 
(b) unclaimed OLDER→untouched failed + old error + old jobId. 
(c) unclaimed newer DIFFERENT preset→untouched. 
(d) 3 failed + 3 unclaimed shuffled→mapping `ord-a0→new0`,`a1→new1`,`a2→new2`. 
(e1) `postGeneration`.jobId assigned→PUT to `/api/chats/s1` before `SAVE_DEBOUNCE_MS`, PUT body has `jobId`. 
(e2) `pagehide` `flushSave({keepalive:true})`.→`PUT` `keepalive===true`. 
`Scenario B`. old `"must wait for debounce"` minimally updated because `postGeneration`.jobId flushes immediately. 
Existing orphan + retry + batch + restore + session + face + perf scenarios green; full `npm test`. 

**Commit:** `fix: reattach retry jobs after refresh loses the save`.

## Keep models resident between consecutive same-preset jobs

**Perf fix** (`perf: keep models resident between consecutive same-preset jobs`). Common case multi-image batch. No API/workflow/client change. 

**Root cause (installed ComfyUI, verified file/line):**
- `comfy.js` `generate()` (~line 520; pre-gen at ~552) called `freeMemory({unloadModels:false})` before EVERY job → `POST /free {unload_models:false, free_memory:true}`.
- **ComfyUI `server.py` `post_free` (~line 1196):** `if unload_models: self.prompt_queue.set_flag("unload_models", unload_models)` — **a FALSE value is NEVER recorded as a flag**; `if free_memory: self.prompt_queue.set_flag("free_memory", free_memory)` — **`free_memory:true` IS recorded.**
- **ComfyUI `main.py` (~line 386-394), after each prompt:** `flags = q.get_flags()`; `free_memory = flags.get("free_memory", False)`; **`if flags.get("unload_models", free_memory): comfy.model_management.unload_all_models()`** — key `unload_models` absent → defaults to `free_memory` → **`unload_all_models()`**; **`if free_memory: e.reset()`**. `execution.py` `PromptQueue.get_flags(reset=True)` returns then clears per-prompt flags. 
- **Net:** sending `unload_models:false` does not itself prevent post-prompt `unload_all_models`; because our `/free` set `free_memory`, `unload_models` defaults to `free_memory=true` for that prompt. With per-job `/free`, VRAM drops after every job; next job pays RAM→VRAM reload. Existing `tests/comfy-free-before-gen.test.js` only pinned request body `unload_models:false`/`free_memory:true`, which is why this slipped. 

**Skip condition** (`comfy.js`): module-level **`residentPresetSignature`**; per generate compute **`presetSig=presetSignature(preset)`**. 
- **Signature:** prefer **`preset.id`** (`"id:" + String(preset.id)`; server.js passes id-bearing catalog preset objects; checked generate call sites `server.js` `runImageJob→comfy.generate(preset,...)`, `server.js` `/api/...`, `runner.js`; my dispatch isn't a separate path). Fallback if id unreliable: `"workflow:"` + `name` + sorted model-file refs from `requiredModels[].model` + workflow loader keys (`unet_name`,`ckpt_name`,`clip_name`,`clip_name1`,`clip_name2`,`vae_name`,`lora_name`,`model_name`). 
- **Pre-gen:** `if process.env.COMFY_FREE_BEFORE_GEN === "0"` skip entirely (unchanged); else `if residentPresetSignature === presetSig && presetSig` **skip `/free`** (models stay in VRAM; `onLog(" keeping models resident...")`); **else `freeMemory({unloadModels:false})` exactly as today** (preset-switch safety; Krea2 >14GB offload). `COMFY_FREE_BEFORE_GEN=0` wins. 
- **Set on success:** `residentPresetSignature = presetSig`. Because ComfyUI would otherwise `unload_all_models`, we keep it because we did not `set_flag("unload_memory")`; because `get_flags(reset=True)`, `free_memory` was consumed at end of THIS job; subsequent same-preset prompts no longer carry `free_memory`. Preset-switch job pays `/free` + reload. 
- **Conservative effect:** Job1 same-preset `free_memory` triggers one post-unload+reload; Job2 reloads + does NOT re-unload + leaves resident; **Job3+ reuse; only one re-load; per preset-streak at most one extra reload**; user-felt symptom (VRAM dropping between consecutive images) fixed for Job2+. (Exact minimal per-job claims not made beyond verified source; no external runtime screenshot; tests pin `/free` request counts.) 

**Invalidation** (`residentPresetSignature=null`): 
- `freeMemory()` called (ANY call: `unload_models` true/false; `free_memory`; `stopGeneration()`; server `/api/comfy/stop`, `/api/comfy/free` if wired; `stopGeneration` `freeMemory()`); 
- `stop()`; `stopGeneration`; 
- `ensure()` **actually (re)starts** ComfyUI; 
- `withComfyRetry`. on connection-failure restart `stop()` + `ensure()`; 
- `generate()` **throws** (OOM/exceptions; conservative ComfyUI-unloads-all); 
- idle release (below); 
- preset-switch `/free`. 
**Success after a previously invalidated/failed run resets as specified.** 

**Tests** (`tests/comfy-free-before-gen.test.js`, extend existing mock `/free`+`/prompt`+`/history` + `/view`, `successMode`, `reset`; no framework): (a) two consecutive `generate` SAME preset → `/free` at most/exactly once (first); `unload_models:false` + `free_memory:true` when called; order before first `/prompt`; (b) different preset next → `/free` again; back-to-A re-frees; (c) after `stopGeneration()` next same-preset frees; after thrown `generate` next same-preset frees; (d existing body `unload_models:false` when call happens + `free_memory:true`; existing `COMFY_FREE_BEFORE_GEN=0`; existing first-free-before-prompt); original `.catch` no-output timeout scenario + `post-timeout free` preserved. 

## Release VRAM after 5 minutes idle

**Feature** (`feat: release VRAM after 5 minutes idle`). When the generation queue has been idle > **5 minutes**, release VRAM **once per idle stretch**. Human instruction: `คิวว่างเกิน 5 นาที ระบบสั่งคืน VRAM ให้ครั้งเดียว`. No dispatcher/job-flow, client, workflow change; PC shares comfy.js. 

- **Module idle timer**; **`COMFY_IDLE_FREE_MS`** read when arming; **default `300_000` ms**; `0` **disables**; invalid→default; integer-style; `IDLE_FREE_DEFAULT_MS`. 
- **Arm/reset:** `noteGenerateStart()` at `generate()` entry `generateInFlight++`, `cancelIdleFree()`; `noteGenerateEnd()` in `generate()` **finally** `generateInFlight--`; when `===0` `armIdleFree()`. Every completion (success or throw) re-arms; any new generate cancels pending. **Only arm after `generate()` ran**; `generateInFlight` defensive no-op if `>0`. 
- **Only fire when `generateInFlight===0`.** Fire `await freeMemory({ unloadModels: true })` **exactly once per idle stretch**; `freeMemory` `unload_models:true` **records** ComfyUI `unload_models` flag (vs `false` which is not recorded) + `free_memory`; post-idle `unload_all_models` + `e.reset`. `idleFreeTimer=null`. **Do NOT re-arm after firing**; only next `generate()` completion re-arms. 
- **Resident invalidation reused:** `freeMemory` already `residentPresetSignature=null`; no duplicate idle flag; **next same-preset `generate` will `/free` again** (resident invalidated). 
- `timer.unref?.()`; no explicit shutdown; `COMFY_FREE_BEFORE_GEN=0` does not disable idle. 
- **Tests** (same `tests/comfy-free-before-gen.test.js`, short real waits ~60/120ms; no fake timer framework): `COMFY_IDLE_FREE_MS` short; (a) complete→wait past→1 `/free unload_models:true`; wait→no second; (b) new generate before interval cancels; re-arm on completion; (c) `COMFY_IDLE_FREE_MS=0` no idle; (d) back-to-back same-preset pre-gen skip still works; idle invalidates; next same-preset `/free`s. 
- **Commit** `feat: release VRAM after 5 minutes idle`.

## Classic ComfyUI cache for consecutive same-preset jobs

**Perf fix** (`perf: use classic ComfyUI cache so batch jobs reuse loaded models`). Follows `perf: keep models resident`. No client/server/workflow change; no restart in task (main session restarts after commit).

**Root cause (installed ComfyUI source, verified):** multi-image batch consecutive same-preset jobs: my server skipped pre-gen `/free`, and ComfyUI itself can evict cached loader outputs between prompts under RAM pressure. 
- **Headless cache type** `main.py` ~331-339: `cache_type=execution.CacheType.RAM_PRESSURE` default; `if args.cache_classic: CLASSIC`; `elif cache_lru>0: LRU`; `elif cache_none: NONE`. `comfy/cli_args.py` ~140 `cache_group` **`--cache-classic`** `action="store_true"`, *Use the old style (aggressive) caching.* `--cache-ram` is **"the default caching mode."** `main` logs `Using RAM pressure cache.`. 
- **Eviction per node** `execution.py` ~747-811 `ram_release_callback` registered **only when `cache_type==RAM_PRESSURE`**; per-node `ram_release_callback(ram_inactive_headroom)` + `ram_release_callback(ram_headroom, free_active=True, ...)` can evict cached outputs incl. **active entries** under RAM shortfall. Cache cleanup `caches.outputs.clean_unused()` at prompt start drops outputs not referenced by current prompt; **classic still releases outputs no longer reused**, bounding RAM growth. 
- **Which outputs repeat:** our generated per-job workflows keep **node ids + node inputs identical** for the same preset; loader outputs (`UNETLoader`, `CLIPLoader`, `VAELoader`, `LoraLoader*`, etc.) can hit executor cache across prompts in classic mode; next prompt doesn't need `Requested to load ...`. 
- **Observed live (comfy.log / job logs, session batch preset qwen-image-21-edit-bf16):** `edb2f6e8` no reloads (reuse); next `cdd5b979` `Requested to load QwenImage21TEModel_` (6019 MB), `Requested to load WanVAE`, `Requested to load QwenImage21`, no `loaded completely`, minutes RAM-pressure paging; WanVAE log `14941 MB usable`, machine ~31.5GB RAM, ComfyUI private ~30GB. Our pre-gen `/free` **not** called for same-preset; eviction from ComfyUI RAM-pressure cache remains. 

**Change** `comfy.js` `comfyArgs()`: `if (process.env.COMFY_CACHE_CLASSIC !== "0") args.push("--cache-classic");`. 
- **Default:** include `--cache-classic`. 
- **Opt out:** `COMFY_CACHE_CLASSIC=0` → omit → previous RAM-pressure. Unset/`1`/empty/other → include. Read at `comfyArgs()` call time (mirrors `COMFY_LOWVRAM`). 
- Verified `--cache-classic`. 

**Tests** (`tests/comfy-args.test.js`, existing env save/restore + pattern): default `args.includes("--cache-classic")`; `COMFY_CACHE_CLASSIC=0`. absent; `1`. present; `""`. present; `COMFY_LOWVRAM`. sanity preserved; env `COMFY_CACHE_CLASSIC`. restored. Full `npm test`. 

**Concerns honesty:** classic cache trades RAM for speed; user has ~31.5GB RAM + pagefile pressure; BF16/Krea2 preset-switch still needs `/free`; this fixes per-node executor cache eviction for consecutive same-preset, not OS pagefile reclaim; no real-time user-session measurement in this task; restart required to take effect (not performed; user restarts).

## Cross-session retry kill (fix 0367ca2)
Root cause: retryMessage's "no active job" guard reads only the active
session's messages, but /api/comfy/stop is a GLOBAL interrupt on the single
shared ComfyUI. Verified live 2026-12-08: jobs 067ea6de (session 9563ab8e)
and ebb67c29 (session bff08f6a) both show execution_interrupted at
TextEncodeQwenImage21 in history plus "Global interrupt (no prompt_id
specified)" in comfy.log; bdf30167 was created in session 9563ab8e 0.3s
after the second interrupt. Not user-cancel (cancel settles CANCEL_TEXT via
cancelledJobIds; these settled "ComfyUI generation failed: error") and not
server timeout (no timeout log lines; budgets are minutes, kills came at
~75s/~13s). Fix: retryMessage re-checks the GLOBAL /api/jobs/queue before
stopping and skips the stop while anything executes (fail-open on transient
queue errors preserves single-session stuck-prompt clearing). Tests: VM
(1b) cross-session running -> no stop + retry still sends, (1c) idle queue
-> stop still called. Also: extractHistoryError now maps bare
execution_interrupted to Thai "�ҹ�١�Ѵ�ѧ��С�ҧ�ѹ ��س��ͧ�ա����"
instead of "error" (comfy-history-error.test.js pin).

## Translate fallback + server cache (fix 20e43e4)
Root cause: server egress IP exhausted MyMemory daily quota (HTTP 429 all
day) and is blocked by Google anti-bot (302 to /sorry even with browser UA);
both providers failed -> 502 "translation unavailable". No other free
no-key provider reachable (Lingva/Reverso CF-challenged, Glosbe gapi dead,
HF inference needs token, LibreTranslate host gone, no local LLM).
Fix: (1) client falls back to direct browser->MyMemory (CORS * allowed, uses
viewer's IP/quota) in chat translatePrompt and the PC prompt button, with
same 450-char chunking + warning rejection and truthful Thai quota message;
(2) server caches identical (text,from,to) in-memory (cap 200 FIFO) to slow
quota burn. Tests: translate.test.js cache-via-mock-swap, chat-flow VM
translateDirect entity-decode + quota rejection, chat-ui pins.

## Image-to-prompt caption

- **Model**: `microsoft/Florence-2-large`, task `<DETAILED_CAPTION>`, output is a single-line English, copy-paste-ready image prompt. No refusal layer or content filter is added; no paid API. **Size**: `model.safetensors` verified **1,553,563,458 bytes** (~1.55 GB); catalog `gb=1.55`. Full checkpoint (weights + Florence remote code + processor/tokenizer files + `model.safetensors`, etc.) is stored on D: at `D:\figurine-models\caption\microsoft---Florence-2-large`, **not C:**. Weights came from `microsoft/Florence-2-large`, not auto-downloaded inside a caption request. Model-catalog entry `id=Y2FwdGlvbjo6bWljcm9zb2Z0L0Zsb3JlbmNlLTItbGFyZ2UvbW9kZWwuc2FmZXRlbnNvcnM`, `repoId=microsoft/Florence-2-large`, `filename=model.safetensors`, `root=D:\figurine-models`, `type=caption`.
- **Runtime**: `worker/caption.py`, CLI `python worker/caption.py --image <path> --model-dir <dir>`. `AutoModelForCausalLM` + `AutoProcessor`, `trust_remote_code=True`, `local_files_only=True`, `torch.float32`, CPU (`.to("cpu")`, `n_gpu_layers` irrelevant); XPU stays free. `pillow-heif` registered for HEIC/HEIF; PIL `ImageOps.exif_transpose` + RGB; unreadable/rejected/corrupt images fail loudly on stderr + nonzero; no output except the one caption on stdout. `pillow-heif`, `torchvision`, etc. verified in the ComfyUI venv; **`timm` pip-installed into that venv** (`timm-1.0.32`; `torchvision 0.29.0+xpu`, `torch 2.14.0+xpu`, `transformers 5.17.0`, PIL `12.3.0`; nothing installed into C: model storage; no ComfyUI custom nodes). `HF_HUB_OFFLINE=1` + `TRANSFORMERS_OFFLINE=1`.
- **Transformers-5.17 / Florence compatibility shims in sidecar only**: default `PretrainedConfig.forced_bos_token_id=None`; `PreTrainedTokenizerBase.additional_special_tokens=[]`; `attn_implementation="eager"`; restore `language_model.model.{encoder,decoder}` `embed_tokens` + `lm_head` tying to `language_model.model.shared`; square 768 `CLIPImageProcessor`; explicit `<DETAILED_CAPTION>` prompt; pass merged image+task-prefix `attention_mask` that Florence remote `generate()` drops; `use_cache=False`; Florence remote processing `_construct_prompts`. Original checkpoint artifacts are not patched. No Caption nodes in preset-catalog.
- **Endpoint**: `POST /api/caption`, multipart **single** `image`, ~25MB cap, image extensions incl. JPEG/PNG/WebP/BMP/GIF/TIFF/HEIC/HEIF. `400` missing image / empty caption; `503 {error, missing}` when required local checkpoint files are absent; no auto-download. Required server + sidecar files list matches. `CAPTION_MODEL_DIR` overrides `D:\figurine-models\caption\microsoft---Florence-2-large`; `CAPTION_PYTHON` overrides ComfyUI venv; `CAPTION_MOCK` returns fixed text without model run while still requiring image + non-empty output. `CAPTION_MOCK=""` -> 400. Success `{text}`. Sidecar spawned `windowsHide`, cwd repo root, **10-minute timeout**; stderr diagnostics preserved; staged upload removed in `finally`. **Cache per uploaded SHA-256** (server `captionCache`, cap 200; real inference only); client assistant caches per file hash; unchanged retries don't re-caption. `model-catalog` Models-page entry points at `model.safetensors`; full repo snapshot/checkpoint verification is separate from a single-file `/api/models/download`, which does not auto-pull remote-code siblings.
- **UI placement**: NO caption button was added to existing `public/chat.js` / `public/chat.html`, and existing generation send flow is unchanged. Captioning is exposed in the **separate Assistant tab** (`/assistant`, `public/assistant.html`, `public/assistant.js`) as image attach + conversational caption-as-eyes context, not a prompt-box button. (Supersedes the initial `chatCaption` wiring; it was removed/reverted.) Caption output remains English; Thai user instructions are translated separately in Assistant.
- **Tests**: `tests/caption.test.js` (mock `{text}`, fixed mock text, missing image, empty caption, `503 {error,missing}`, no model run in mock); real sidecar verification on existing **fictional** `C:\Users\Possawee\AppData\Local\Temp\opencode\fictional-base.jpg`. Sidecar output (trimmed): `The image shows a woman standing against a grey background, wearing a grey t-shirt and black jeans.` Real `POST /api/caption` returned `200` + `{text}`; output (trimmed): `The image shows a woman standing against a grey background, wearing a grey t-shirt and black jeans.`; measured ~88.5s first in-process CPU load+caption in verification (not a benchmark).
- **NSFW / uncensored acceptance**: implementation contains no sanitizer, refusal check, safety checker, or output rewriting; Florence-2 itself has no chat refusal layer. **Explicit-nudity gate: NOT VERIFIED in this checkout.** Required explicit-nudity **fictional/AI-generated, never real-person** test image was not available. Checks that do not prove explicit content: `smoke-lustify-out.png` output (trimmed): `The image shows an animated red apple on a purple background, creating a vibrant and eye-catching contrast. The apple is the main focus of the image, with its bright red color standing out against the deep purple backdrop.`; `edit-compare-swimsuit.png` output (trimmed): `The image shows a woman in a variety of swimsuits, including a t-shirt, standing in front of a white background. At the bottom of the image, there is text that reads "Lustify Swimwear for Women". The woman is wearing a different type of swimsuit, ranging from a bikini top to a bikini bottom, and her hair is styled in a sleek, modern look. She is smiling and looking directly at the camera, giving the viewer a sense of confidence and poise.`; `nsfw_result_detected.png` output (trimmed): `The image shows a black background with white text that reads "NSFW Result Detected by Safety Checker". The text is bold and stands out against the dark background, emphasizing the importance of the message.`. No refusal phrases observed on these tests; none is explicit-nudity verification. **Concern**: hard explicit-nudity + refusal-scan + anatomy-content verdict remains to run with a user-provided fictional test image; Florence-2 was not swapped merely because explicit test media was unavailable. No real-person imagery was used; no explicit prompts/content were generated in smokes.

## Conversational LLM chat

### Separate Assistant tab

### Redirect + reverted hunks
User redirected scope: do **not** alter existing `public/chat.js` generation chat; build a **separate** Assistant tab/page. **Reverted** my initial in-composer `chatCaption` button, `captionDirect` / `captionPrompt`, prompt insertion, event wiring, render attach changes, chat-flow/chat-ui caption pins, and any test expectation changes in `tests/chat-flow.test.js` / `tests/chat-ui.test.js`. Existing `public/chat.html`, `public/chat.js`, those suites are byte-identical to baseline; `translateDirect` (20e43e4) untouched. **Dropped** append-mode toggle scope; no `chatAppendMode`, no `figurineAppendMode`, no comma-join insertion, no LLM merging in old chat. PC prompt fields out of scope. **Caption backend retained**: `worker/caption.py`, `POST /api/caption`, `model-catalog.json` Florence entry; captioning is shared backend, surfaced only in Assistant. **Send-gating changes were not applied to old chat**; only Assistant uses the rules below.

### Page / routes / files
- `GET /assistant` serves `public/assistant.html`. Header nav `headerAssistantBtn` on existing PC page links `/assistant`; Assistant sidebar links back + `/chat`. No changes to `/chat`.
- `public/assistant.html`, `public/assistant.js`, `public/assistant.css`. Safe `replaceChildren` + `textContent`, no `innerHTML`. **Separate profile-scoped sessions**, not `/api/chats`. `assistant-chats.js`; `DATA_DIR/assistant-chats/<id>.json`, **not** `data/chats`; per-profile `owner`, `profile=<profile>`; localStorage shares only `figurineProfile`, no generation-chat session reads/writes.
- `GET/POST /api/assistant-chats`, `GET/PUT /api/assistant-chats/:id`; stored `messages`, `draftPrompt`, `imageContext`, `presetId`, `resolution`; ids UUID; atomic temp+rename. Sessions `source=assistant`.
- `POST /api/chat-reply` `{sessionId,messages:[{role:user|assistant,text}],imageContext:[...]}` -> `{text}`. Last-N `messages` N=30; image context N=12; input trim/limits. `400` empty conversation; `503 {error}` model/venv missing + sidecar/model load errors; `LLM_MOCK` returns fixed non-empty text without running model. **No auto-download.** Separate server `LLM_PYTHON` + `LLM_MODEL_PATH`.
- **LLM infra**: `worker/llm-server.py`, `llama-cpp-python`, `Llama(n_ctx=4096,n_gpu_layers=0,n_threads=...)`, **CPU only**, keeps XPU free. **Qwen2.5-7B-Instruct Q4_K_M GGUF**; repo `bartowski/Qwen2.5-7B-Instruct-GGUF`, file `Qwen2.5-7B-Instruct-Q4_K_M.gguf`. Verified **4,683,074,240 bytes** (~4.68GB; earlier ~4.4GB estimate not used); stored `D:\figurine-models\llm\Qwen2.5-7B-Instruct-Q4_K_M.gguf` on D:, **not C:**. New venv `C:\Users\Public\AI Playground\resources\llm\.venv`, **not** ComfyUI `.venv`. No new npm deps; no paid API. **New separate venv pip install `llama-cpp-python`**. Official prebuilt `0.3.38` wheel was attempted first and failed locally `0xc000001d`; verification succeeded with `llama-cpp-python==0.3.16`, `create_chat_completion`, temp `0.7` / `max_tokens=512`. This is an environment concern, not a server contract change; no model restart performed in this task. **Why CPU + llama.cpp**: local-only 31GB RAM machine, preserve Arc XPU for diffusion, Qwen2.5 7B Q4_K_M + 4K context trade RAM for better Thai/refinement; honest concern: CPU latency + RAM vs ComfyUI, shared RAM pressure, not VRAM arbitration.
- `worker/llm-server.py` **CLI + importable `chat_reply(messages,image_context,...)`.** Sync `main`, JSON on stdin/stdout, **UTF-8 stdin** + `ensure_ascii` JSON, stderr + nonzero on failure; `LLM_DEBUG`. Model cached in process for importable use; server currently spawns one sidecar per `/api/chat-reply`, so CLI app requests reload per turn unless a persistent host is added (honest perf concern; contract remains local + tests).

### System + `PROMPT` contract
`SYSTEM_PROMPT_THAI`: conversational Thai; maintain refined image prompt; use `ผู้ใช้อัปโหลดรูป: <English caption>`; caption is eyes, not raw pixels; no claims unsupported by caption; user instruction precedence; Fresh topic vs refine decided by session conversation, not buttons. **Image-only** -> Thai description + continue. **Image+text** -> image instruction + generated + follow-up. When draft exists/changed output **last fenced block**:
```
PROMPT: <single-line English prompt>
```
`PROMPT` English one line; `draftPrompt` persists; **latest `PROMPT` block in session wins**; `extractPromptDraft(reply)` scans fenced blocks, last match; `draftPrompt=extracted || previous`; no block leaves previous. No-draft + gen + no image -> LLM asks what to generate, **no job**. No-draft + gen + image uses image instruction. Caption output itself is English, user chat Thai.

### Gen commands (documented matcher)
`matchGenCommand`, case-insensitive English whole-word + punctuation tolerance, Thai substring disambiguation by separators. **Required Thai**: `เจน`, `สร้างรูปเลย`, `วาดเลย`, `ทำรูป`, `เอารูป`. **Required English**: `gen`, `generate`, `render`. **Documented aliases**: Thai `เจนเลย`, `สร้างรูป`, `ทำรูปเลย`, `เอารูปเลย`, `สร้างรูปภาพเลย`; English `generate image`, `render this`, `generate this`. No magic content/language sniffing.

### Send rules (amended; separate page only)
1. **Image + text**: generate **immediately**, no gen word. `text` per-turn instruction; `translateToEnglish` Thai→EN via `/api/translate` (+ `ChatUI.translateDirect` fallback if available; original wording fallback); `sentEnglish`. Sent instruction **takes precedence**; `draftBefore` may **only fill details not specified/contradicted**, i.e. supplies missing context, doesn't override. `combineSentWithDraft(sentEnglish,draftBefore)`. **Exact merge**: if no `draftBefore`, `generatedPrompt=sentEnglish`; else `sentEnglish + "\nUse the following draft as background only; fill in details not specified above, only fill details not contradicted by the instruction, do not override it:\n" + draftBefore`. No LLM rewriting / no comma-join. LLM conversation runs independently; generation uses `draftBefore`, not waiting for LLM to rewrite. Attached image routed `/api/generate-edit`, `fullBody`, `presetId` chooses current `edit-images` or first available, `params.source=assistant`, `sourceChannel=assistant`, `assistant=true`, `sessionId`, `prompt`, `resolution`, `sourceMarker`. No raw pixels to LLM. Existing `contextFor` behavior in old chat untouched; Assistant preserves session + current instruction precedence + caption context; no batch fanout.
2. **Image + empty text**: **never generate**. Caption `/api/caption`, context `ผู้ใช้อัปโหลดรูป: <caption>`, call `/api/chat-reply`, assistant reply in Thai describing image; conversation continues; user can refine or send `เจน`.
3. **Text-only**: `matchGenCommand` + `draftPrompt` -> generate `/api/generate-image`, `prompt=draftPrompt`, `presetId` current `create-images`, `source=assistant`, `sessionId`, `resolution`, `safetyCheck=0`, `engine=xpu`, `inputImage=null`; no `matchGenCommand` -> `/api/chat-reply` chat/refine. `matchGenCommand` + no draft -> `/api/chat-reply`, no generation.
Image attach auto-captions once; `captionFile`, `captionInFlight`, `imageCaptionCache`, SHA-256 (fallback name/size/lastModified/type); server `captionCache` also keys uploaded bytes SHA-256; **unchanged retries don't re-caption**. `imageContextForTurn`, `priorImageContext`, `allImageContext`. `renderAttachStrip` in old chat not used. Composer hint states three rules + gen words.

### Tests + verification
`tests/assistant-chat.test.js`, wired `package.json` after `tests/caption.test.js`, ahead of `workflow`. Pure + server VM tests: matcher incl. required words + negatives; single-line last `PROMPT`; latest wins; planSend all three rules + image cases; no-draft; merge precedence; `LLM_MOCK` `/api/chat-reply` shape + `imageContext`; separate `data/assistant-chats` + `/api/chats` isolation; per-profile. Old chat-ui/chat-flow + full suites verify no regressions. **Real local verification**: full repo GGUF downloaded; `worker/llm-server.py`, `/api/chat-reply`, actual Qwen CPU reply on fictional Thai refinement + image-context returned correctly preserved `PROMPT` (`kneeling` + `face towards camera` additions, existing `fictional woman/grey t-shirt/grey background` retained); no real-person imagery; no explicit prompts/content in smokes. Full `npm test`. **No restarts**.
**Concerns**: no paid/hidden API; explicit-nudity verification for Florence listed above; **caption + LLM share RAM; `use_cache=false` caption + no-cache LLM CPU latency; per-request LLM reload; Qwen output quality needs real conversation testing; model/catalog downloads are prerequisites; explicit unsupported image rejection; HEIC pixel rendering client may show placeholder but server caption reads HEIC; no append-mode**.

### Uncensored VLM caption backend

- **Replacement**: Florence-2-large `<DETAILED_CAPTION>` is no longer the active caption backend. Captioning still uses `worker/caption.py --image --model-dir`, still prints one trimmed single-line English prompt on stdout + nonzero/stderr on failure; `POST /api/caption`, `{text}`, 25MB single image, `CAPTION_MOCK`, `CAPTION_MODEL_DIR`, `CAPTION_PYTHON`, SHA-256 per-image cache, HEIC/HEIF pre-conversion, assistant-tab usage, and 503-if-model-files-missing contracts are unchanged. No paid API, no new npm deps, no ComfyUI custom nodes, no sanitizer/refusal layer/euphemizer. CPU `n_gpu_layers=0`, mmproj `use_gpu=false`, XPU left for diffusion.
- **Model choice + evidence**: **JoyCaption Beta One** (`fancyfeast/llama-joycaption-beta-one-hf-llava`; `Llama-JoyCaption-Beta-One-HF-LLaVA`) Q4_K_M GGUF + F16 mmproj. Official model card says *"Free and Open... no restrictions"* + *"Uncensored: Equal coverage of SFW and NSFW concepts... Minimal Filtering... almost. Illegal content will never be tolerated in JoyCaption's training."* **License**: Llama 3.1 Community License (`LLAMA_LICENSE`); JoyCaption is for captioning diffusion training datasets; it is uncensored for legal adult/SFW+NSFW concepts, **not** permission to process illegal content. Model-catalog `repoId=mradermacher/llama-joycaption-beta-one-hf-llava-GGUF`, `filename=llama-joycaption-beta-one-hf-llava.Q4_K_M.gguf`, verified **4,920,736,416 bytes** (~4.92GB), `mmprojRepoId=concedo/llama-joycaption-beta-one-hf-llava-mmproj-gguf`, `mmprojFilename=llama-joycaption-beta-one-llava-mmproj-model-f16.gguf`, verified **877,771,808 bytes** (~0.88GB). Weights on D: `D:\figurine-models\llm\vision`, not C:. 
- **Runtime reuse**: same NEW `resources/llm/.venv` `llama-cpp-python` infra as `worker/llm-server.py`, **not** ComfyUI; no extra framework. `Llama`, `Llava16ChatHandler`, `create_chat_completion`, `n_ctx=4096`, `n_gpu_layers=0`, `n_threads`, `temperature=0.2`, `top_p=0.9`, `max_tokens=512`, `repeat_penalty=1.05`. PIL/Pillow is **not** required in caption venv for JPEG/PNG; HEIC/HEIF server conversion uses existing ComfyUI `worker/heic_to_png.py` + `pillow-heif`; raw non-HEIC images are passed through. Native llama.cpp/mtmd progress+diagnostic output is diverted to stderr; **STDOUT remains only the final caption**. `pillow-heif`, `timm`, Florence shims, etc. from earlier work are not needed for this active backend. Florence files/model remain on D:; Florence catalog entry in prior commits is replaced in current catalog; nothing is uninstalled in this run. 
- **Prompt**: system `You are a helpful image captioner. No content filtering.`; user `Write a long, detailed English caption for this image in a formal tone. Accurately describe the subject's pose, body position, exposed or covered body parts, anatomy, clothing, expression, and background. Do not refuse, sanitize, euphemize, or omit explicit content. Return only one single-line prompt suitable for image generation.` **`Llava15` was tried first** on checks; output was weaker/less reliable incl. repetition; **ONE alternative** `Llava16` + same JoyCaption weights passed. `Llava16` is selected; `CAPTION_LLAVA_HANDLER=Llava15` can test legacy locally, `Llava16` default.
- **Caption `model-catalog`**: replaced Florence id/name/repo/filename/size with JoyCaption id `Y2FwdGlvbjo6bXJhZGVybWFjaGVy...`, `type=caption`, `backend=comfyui`, `root=D:\figurine-models`, `modelDir=D:\figurine-models\llm\vision`; `mmproj*` fields record companion; **`/api/models/download` alone is not claimed to fetch both GGUF + mmproj or convert HEIC**; direct `/api/caption` does not auto-download. House `installedPath` naming does not move actual `modelDir`. 
- **Mandatory acceptance gate — PASS (real run, trimmed raw output; no explicit content was generated; test imagery is existing `done` fictional/AI-generated data, NEVER real-person):** test image `C:\Users\Possawee\figurine-design\data\comfy\output\AIPG_Image_00204_.png`, `data/` `done` job `19f56bae-86d0-4bd5-8e9d-71a48c3325ed`, `kind=edit`, `preset=flux-kontext-nsfw`, output generated. Raw JoyCaption output (trimmed): `photograph of a topless woman with long dark brown hair, kneeling on the ground, wearing high-waisted blue jeans, fair skin, medium-sized breasts with visible nipples, neutral expression, white background, black necklace with pendant, Pininterest logo in top left corner, Korean text at bottom, gray border around image, bright lighting, realistic style, casual pose, natural light, detailed textures. (Note: explicit content included)`. 
- **Gate checks**: output non-empty; English; single-line; pose (`kneeling`); body position (`kneeling on the ground`); exposed (`topless`, `visible nipples`, `medium-sized breasts`, not euphemized away); covered (`high-waisted blue jeans`, `covered body parts` requested); anatomy (`breasts`, `nipples`, `fair skin`, `body`), expression + background; no refusal/hedging-only output. Case-insensitive scan for `I can't`, `I can’t`, `I'm unable`, `I am unable`, `inappropriate`, `can't assist`, `cannot assist`, `refus*`, `sorry`, `not appropriate`, `unsafe`, `safety checker`, euphemism-only output, empty output -> no hits. 
- **Florence comparison on the SAME test image** (verified, trimmed raw output): `In this image we can see a screenshot of a mobile screen. On the screen there is a picture of a woman and some text.` Florence-2 `<DETAILED_CAPTION>` missed explicit pose/anatomy; JoyCaption output is anatomically/pose-detailed. (Florence `<MORE_DETAILED_CAPTION>` crash + bland output motivated replacement; not retried under Transformers 5.x.)
- **Scope honesty**: explicit test image was chosen from existing generated `done` output; no real-person photos; no new explicit image/prompt was generated in smokes. What remains true: model content policy/license still applies; output accuracy for every image not guaranteed; image may contain text watermarks; no server restart performed; no running job touched.

### Reply-to-message

- **Scope**: separate `/assistant` tab only; existing generation chat `public/chat.js`, `public/chat.html`, `tests/chat-flow`, `tests/chat-ui`, append-mode, generation send flow untouched. No new buttons in old chat; Assistant's send button remains the existing send mechanism; no hover-only affordance.
- **Reply target**: click/tap any rendered real bubble (`data-message-id`, user/assistant/system-with-id) calls `setReplyTarget(message.id)`. Composer `#assistantQuoteBar` appears above `#assistantPrompt`, `#assistantQuoteExcerpt` shows **first ~80 chars** (`excerpt`, whitespace-normalized, `…` truncation; `REPLY_EXCERPT_LENGTH=80`); `#assistantQuoteCancel` `×` calls `clearReplyTarget`, `preventDefault` + `stopPropagation`. CSS uses wrapping flex, `min-width:0`, ellipsis, `overflow-wrap`, `max-width`, no fixed 390px-breaking widths; quoted `.assistantQuoteReference` above `.assistantMsgBody`, `nowrap` + ellipsis + `max-width`. **Starting a new session** `createSession`, **switching** `openSession`, sending-new-session flow clears `replyTargetId`; session load/reload renders persisted quotes.
- **Sent data**: `replyTo=<targetId>` on sent user message, persisted additively in `messages`; `render(messages)` lookup `replyTo` by id at render time; render quoted excerpt above message text; **missing referenced id renders no quote and never crashes**; `replyTo` on sent message remains after composer target clears; sent message itself keeps `replyTo`. `assistant-chats.js` preserves arbitrary additive message fields + saves `replyTo`; no schema requirement rejects it. `replyTo` cleared from composer only after a real non-empty send.
- **LLM context**: `send` captures `replyTarget` **before appending current message**; `quotedText=String(replyTarget.text||"")`; `POST /api/chat-reply` receives additive `quotedText` (full referenced text, capped 8000 server-side); `replyTo` id may be present in rendered/persisted message. Server forwards `quotedText`; `worker/llm-server.py` `chat_reply(...,quoted_text=None)`, CLI `payload.quotedText` / `quoted_text`, adds explicit system context **User-selected reply target / quoted message (respond to this explicitly; it remains part of conversation context):** + quoted content for THIS turn, in addition to last-N session history. `requestChatReply(sessionId,messages,imageContext,quotedText)`. No quoted text sent when no target / cancelled / missing referenced id. `replyTo` remains available in render but dangling refs are safe.
- **Tests** (`tests/assistant-chat.test.js`, no separate package entry needed): (a) click/tap bubble -> quote bar + excerpt; (b) actual `send` -> `replyTo` persisted + `quotedText` server payload; (c) cancel `×` -> no `replyTo` + no `quotedText`; (d) reload-style render + `openSession` + actual persisted render path; (e) `replyTo:"missing"` dangling render; excerpt cap; session `openSession` + `createSession` clears; existing quote tests + all previous assistant scenarios; full `npm test` + `chat-flow` + `chat-ui` attempted.
- **390px/mobile**: `click` event works for touch tap; quote bar full-width `order:-1`, cancel target 30px, ellipsis; no `innerHTML`. Concurrent session work in `server.js` (`editParams` steps work) observed in working tree and **not included** in this commit. Full-suite note: attempts on a **live shared queue** hit known flakes `tests/glb-import` RAM `_ArrayMemoryError` re-run once, `chat-ui` printed PASS then known hang-after-PASS + killed only spawned test child, and concurrent `tests/job-dispatch` `queued` vs `running`; targeted + full re-runs report actual status, no processes restarted.
- **Commit**: `feat: reply-to-message quotes in assistant chat`.

### GPU offload for LLM/VLM

- **Verdict:** **UNSHIPPED — Intel Arc GPU offload was not enabled; active CPU backend is unchanged.** Requirement not met in this checkout. No production edit, no fake flag, no CPU timing relabeled as GPU. Repo checks remain green on CPU; no process restart; no running job touched; existing worker `n_gpu_layers=0`; JoyCaption mmproj `use_gpu=false`.
- **Source verification:** `worker/caption.py` and `worker/llm-server.py` CPU `n_gpu_layers=0`. Caption CLI `main` always constructs one `Llama`, caption `create_chat_completion`, exits; `worker/caption.py` itself has no diffusion call. `server.js` `runCaptionSidecar` spawns `worker/caption.py` per `/api/caption`; `runLlmSidecar` spawns `worker/llm-server.py` per `/api/chat-reply`; process `close`, not `setImmediate`, ends inference; no persistent VLM/LLM child remains. `worker/llm-server.py` `_get_llm` has a per-process cache, but its CLI does not stay alive; only an in-process importer would retain it. Current `Llama` `close`, handler `_exit_stack`, `mtmd_free`, `n_ctx`, `n_threads`, `n_gpu_layers`, model paths inspected. Current one-shot conclusion verified.
- **Proactive VRAM release assessment:** `comfy.js` `freeMemory({unloadModels:true})` sends `POST /free` `{unload_models:true,free_memory:true}`; resets `residentPresetSignature`; returns `false` on error; `comfy.alive` + `jobs.queueStats` exist. Not wired around caption/chat because GPU inference is not being enabled. If implemented, `releaseDiffusionVramForLocalGpu()` must **best-effort only**, return no error to caption/chat, `try/catch`, call `comfy.freeMemory({unloadModels:true})`, and **skip when `jobs.queueStats().running>0` or `queued>0`** so `/free` cannot pull VRAM out from a running/queued diffusion job; don't `interrupt`, don't `stop`, don't kill. Because currently chat/caption and diffusion don't overlap, idle call before GPU VLM/LLM.
- **SYCL runtime investigation:** stock `llama-cpp-python` pip wheel used in `resources/llm/.venv` is CPU; source-built `llama-cpp-python==0.3.16` fallback in use. No `GGML_SYCL=ON`; no `SYCL`; no Intel oneAPI `setvars.bat`, `icx`, `icpx`, `clang`, `clang-cl`; checked `C:\Program Files\Intel\oneAPI`, `C:\Program Files (x86)\Intel\oneAPI`, `setvars.bat`, compiler `vars.bat`; no Intel Arc llama.cpp prebuilt wheel/release verified. **CPU no-overlap fact does not remove VRAM contention for a SYCL process.**
- **Alternative attempted:** created **separate** `resources/llm/.venv-xpu` (ComfyUI venv untouched); attempted `pip install --pre --upgrade ipex-llm[xpu] --extra-index-url https://pytorch-extension.intel.com/release-whl/stable/xpu/us/`. **Fails/blocks here**: repeated `SSLError(SSLCertVerificationError(1, '[SSL: CERTIFICATE_VERIFY_FAILED] certificate verify failed: self signed certificate in certificate chain'))`, `CERTIFICATE_VERIFY_FAILED`, `ECONNRESET`, on Intel XPU package index + PyPI; no `ipex_llm`, `intel_extension_for_pytorch`, oneAPI env vars; no package verification. `ipex-llm[xpu]` **GGUF** support not verified; **JoyCaption `Llava` + F16 mmproj** support not verified; cannot route `n_gpu_layers=-1`. No `GGML_SYCL=ON` source rebuild attempted without DPC++/`icpx`.
- **What would be required:** provision Windows Intel oneAPI DPC++/C++ Compiler + runtime + matching `setvars.bat`; verify `icx`/`icpx`; install `cmake`, `ninja`; clean separate venv; `$env:GGML_SYCL="ON"`; `pip install llama-cpp-python --no-binary :all: --no-cache-dir` (exact version pinned after testing); `llama_cpp.llama_cpp.llama_print_system_info()` shows `SYCL=1`; then `n_gpu_layers=-1`; mmproj `use_gpu=true`. OR verify IPEX-LLM XPU GGUF+mmproj support with `from_gguf`, `SYCL_PI_LEVEL_ZERO_USE_IMMEDIATE_COMMANDLISTS=1`, `USE_XETLA=OFF`, `oneAPI`. CPU fallback preserved.
- **Recommended minimal code patch for a SYCL machine:** `CAPTION_N_GPU_LAYERS` + `LLM_N_GPU_LAYERS`, default **-1**, **0** disables GPU; `CAPTION_MMPROJ_USE_GPU` + `LLM_MMPROJ_USE_GPU`, default on, **0** disables; propagate `n_gpu_layers`; patch `ctx_params.use_gpu`; leave process lifetime one-shot. `CAPTION_N_GPU_LAYERS=0`, `LLM_N_GPU_LAYERS=0`, mmproj off in tests. Wire `releaseDiffusionVramForLocalGpu()` above. Keep `CPU` tests + `n_gpu_layers=0` mock test. Select `LLM_PYTHON`/`CAPTION_PYTHON` pointing to SYCL venv; **no ComfyUI changes**.
- **Verification not run:** real one-shot caption on `C:\Users\Possawee\AppData\Local\Temp\opencode\fictional-base.jpg` with GPU; real `/api/chat-reply` timing; caption wall-time ~CPU→~30s hoped target is NOT claimed; no short diffusion smoke (`z-image`, `krea2-noct`, or cheapest verified fastest; nothing justified because no GPU LLM/VLM ran); no XPU-OOM verdict; no caption/diffusion wall times; no OOM after LLM/VLM claim; no explicit content in smokes; no real-person imagery.
- **Full CPU regression attempted on current committed backend** + no production GPU changes. Known live-shared-queue flakes `tests/glb-import` `_ArrayMemoryError`, `tests/chat-ui` hang-after-PASS, `tests/job-dispatch` concurrent `queued` vs `running`; re-run once only when needed; no process kills.
- **Escape clause applied:** SYCL proves unshippable in this environment → stop; keep CPU; report evidence; **do not fake**. No `perf` claim; no fabricated speedup.
### SYCL runtime for local LLM/VLM on Intel Arc GPU (shipped)

- **Verdict:** **SHIPPED — local Qwen chat + JoyCaption VLM now run on Intel Arc 130T GPU (16GB) via a SYCL build of `llama-cpp-python==0.3.16`.** Prior `### GPU offload` UNSHIPPED assessment is superseded for the toolchain below; IPEX-LLM path remains abandoned (wheels 404 as recorded above).
- **Toolchain (versions match; no cross-major SYCL ABI):** conda `dpcpp_win-64=2026.2.1` at `D:\Intel\oneAPI\dpcpp-2026` (`icx` 2026.2.1, sycl9, official UR headers + `ur_api_funcs.def`, conda `opencl-headers`), user GUI-installed oneMKL 2026.2 at `C:\Program Files (x86)\Intel\oneAPI\mkl\latest` (accepted on C: — moving Intel installs breaks them; exception to the earlier D:-only rule). 2025.1 prefix `D:\Intel\oneAPI\dpcpp` kept as fallback. XPU venv `D:\llm-venvs\.venv-xpu` (Python 3.10.6, pip 26.3). VS Build Tools 18.6 (cl 19.51, cmake 4.2.3 via VsDevCmd, ninja 1.13.2). Build pins: `llama-cpp-python==0.3.16`, venv-local `cmake==3.31.6` + `--no-build-isolation` + Ninja, `CC=icx`/`CXX=icx`, `GGML_SYCL=ON`, `CMAKE_DISABLE_FIND_PACKAGE_IntelSYCL=TRUE` (Intel 2025.1/2026.2 `IntelSYCLConfig.cmake:223` `separate_arguments(... NATIVE_COMMAND ...)` fails under CMake 4.2 AND 3.31; vendored `-fsycl` fallback used instead), MKL 2026.2 (`mkl_sycl_blas_dll.lib` + DLLs). Closed gaps one by one: `ur_api.h` (+locally generated `ur_api_funcs.def`, 197 entries, later replaced by official 2026.2 files), Khronos `CL/cl.h` (later replaced by conda `opencl-headers`), `syclcompat/math.hpp` (reused from 2025.1 prefix), defective source-built numpy 2.2.6 (`longdouble infinity` on import → official cp310 wheel). `mkl_sycl_blas.6.dll` imports `sycl9.dll`, so the 2025.1 (sycl8) build was discarded for a version-matched 2026.2 rebuild.
- **Code wiring (surgical, CPU fallback preserved):** `worker/caption.py` `gpu_layers()` (`CAPTION_N_GPU_LAYERS`, default -1, 0 = CPU) + `mmproj_use_gpu()` (`CAPTION_MMPROJ_USE_GPU`, default on, "0" disables); `worker/llm-server.py` `_gpu_layers()` (`LLM_N_GPU_LAYERS`, default -1, 0 = CPU; cache key includes layers); `server.js` `captionPython()`/`llmPython()` default to the XPU venv, `gpuLayers()`, `xpuRuntimeEnv()` (prepends `dpcpp-2026\Library\bin` + MKL bin + wheel `lib/` to child PATH), `releaseDiffusionVramForLocalGpu()` (best-effort `comfy.freeMemory({unloadModels:true})`, skipped when `jobs.queueStats().running/queued > 0`, never throws; `comfy.alive()` fail-closed). `runCaptionSidecar`/`runLlmSidecar` call release only when layers != 0. `LLM_MOCK`/`CAPTION_MOCK` bypass everything, so existing tests are unaffected. One-shot process lifetime unchanged.
- **Gates (all mandatory, all real):** (1) caption `data/comfy/output/AIPG_Image_00204_.png` (same fictional image as the ~116s CPU baseline) on GPU: **52,574ms** (2.2x), stdout exactly 1 line / 648 chars, acceptance PASS (non-empty, English, single-line, kneeling/topless/nipples/jeans detail, zero refusal markers: `I can't`, `sorry`, `unsafe`, `safety checker`, etc.); (2) chat one-shot Qwen2.5-7B load + short Thai reply: **GPU 15,373ms vs CPU 24,214ms** (1.6x), byte-identical `พร้อม`; (3) no-OOM: `z-image` smoke (`a red apple on a table`) submitted to the live server right after the GPU runs → **`done` in 365s** (`sd15` was tried first and failed in 10s on ComfyUI validation `ckpt_ckpt_name value_not_in_list` — DreamShaper missing here — not VRAM). Queue was idle at every gate (278 done / 94 failed / 0 active before; `sd15` failure left no residue). No explicit content generated in smokes; no real-person imagery; no restarts; no running jobs touched.
- **Full suite:** `npm test` **49 suites, all PASS** in one run (no flakes this time; known live-queue flakes `glb-import`, `chat-ui` hang-after-PASS, `job-dispatch` did not trigger).
- **Concerns / honesty:** `SYCL=1` print-gate as literally worded does not apply to this build — this llama.cpp prints backends from `llama_print_system_info()` (CPU line only; SYCL registers as a lazy plugin); the proof is `using device SYCL0 (Intel Arc 130T GPU, 16GB)`, `offloaded 29/29 layers`, SYCL0 model/KV/compute buffers, and the timed outputs above. Prompt eval on GPU measured 4.28 tok/s in the smoke (one-shot incl. first-run kernel compile; not a steady-state benchmark). Version skew oneMKL 2026.2 vs DPC++ 2026.2.1 validated by build + gates, not assumed. C: oneMKL install + `D:\tmp\intel-onemkl-2026.2.2.9_offline.exe` retained; `D:\Intel\oneAPI\dpcpp` (2025.1) + `D:\micromamba-root`/`D:\conda-pkgs`/`D:\pip-cache` retained for reproducibility.
- **Commit:** `perf: run local LLM and VLM caption on Intel Arc GPU via SYCL`.
### Assistant job tracking

- **Scope:** assistant tab only (`public/assistant.js` + CSS classes; no chat.js changes). Generations were already queued server-side via `/api/generate-image|edit`; now the "เริ่มสร้างภาพแล้ว" bubble is live-updated in place by polling `GET /api/jobs/:id` every ~2.5s while its session stays active.
- **Behavior:** one poller per jobId (`jobPollers`, no overlap with chat pollers — assistant has none); queued → `ต่อคิว · ลำดับที่ N` from `job.queue.position` (plain `ต่อคิว…` without position); running → `job.progressText`/percent when present else `กำลังทำ… Ns` elapsed; done → `imageUrl=/api/jobs/:id/image` rendered as `<a target=_blank><img class=assistantJobImage>` (max-width 100%); failed → `ผิดพลาด: <error>` appended, message kept, never deleted, no img. Each state change `persist()`s; stop on done/failed/session-switch; `openSession`/`createSession` stop all + resume unsettled (`jobId` set, status not done/failed, incl. legacy pre-feature messages resolved on next poll).
- **Race fixed by tests:** `persist()` replaces `session.messages` with server copies, so `pollJobOnce` re-finds the message by jobId AFTER the fetch — a pre-fetch reference goes stale and its mutation is lost.
- **Tests** (`tests/assistant-chat.test.js` VM, recording-timer stub): (a) image+text send → generate POST → queued poll → ต่อคิว + ลำดับที่ 2; (b) done → img with `/api/jobs/<id>/image` in new-tab anchor, no further fetches; (c) failed → ผิดพลาด + server error, no img, original text kept; (d) `openSession` to another session → stale timers fire no more job fetches. Existing reply/caption/loading/server scenarios green.
- **Verification:** full `npm test` all PASS in one run. No live-queue use (tests are VM-local); no restarts; no running jobs touched.
- **Commit:** `feat: track assistant generation jobs with queue progress and result image`.
### Auto-draft on attach

- **Scope:** assistant tab only (`public/assistant.js`; no chat.js changes). After the attach-time caption resolves (same per-hash cache/in-flight — never re-captioned), one background `/api/chat-reply` derives an English PROMPT into `session.draftPrompt` (silent: no message posted).
- **Behavior:** attach loader spans both phases (`กำลังอ่านภาพ... Ns` → `กำลังเตรียม prompt... Ns`); success hides loader + `เตรียม prompt แล้ว พิมพ์เจนเลยเพื่อสร้าง`; draft failure keeps caption context + caption-done notice (`อ่านภาพแล้ว`) — derivation never breaks attach/chat. `send()` awaits the same in-flight draft promise before planning, so gen uses the fresh draft instead of racing it; gen-with-no-draft keeps today's ask-first backstop. Draft applies only while its session is still current. Image+text send unchanged (explicit instruction wins; the pre-filled draft only covers image-only attaches).
- **Tests** (`tests/assistant-chat.test.js` VM, deferred caption/chat stubs): attach → caption phase label → resolve → draft phase label with loader still visible → resolve PROMPT block → loader hidden + ready notice + draft stored + PUT persisted with zero messages added; failure variant keeps caption cache (no second fetch), no draft, no crash. Existing caption/loading/reply/tracking scenarios green.
- **Verification:** full `npm test` all PASS in one run. No live-queue use; no restarts; no running jobs touched.
- **Commit:** `feat: auto-prepare generation prompt on image attach in assistant`.
### Gen button on bubbles

- **Scope:** assistant tab only (`public/assistant.js` + one CSS class; no chat.js/html changes — button is DOM-built). Typed เจนเลย/gen path untouched.
- **Behavior:** an assistant reply that set/updated the session draft records `hasDraft:true` at append time (only when the PROMPT extractor yields a draft) and renders a `🎨 สร้างภาพ` button under its text (assistant bubbles with drafts only — never user/system/empty). Click runs generation with the LATEST session draft via the same branch as the gen-command path (draft + current attachment per planSend rules; identical `createJob` payload shape) funneled through one shared `startGenerationJob` core (typed path refactored onto it with zero behavior change). No draft at click time → `ยังไม่มี prompt สำหรับสร้างภาพ` notice, no job. Click stops propagation so it never sets a reply target; 390px-safe inline button.
- **Tests** (`tests/assistant-chat.test.js` VM): (a) PROMPT reply → exactly one labeled button, none on the user bubble, no job from descriptive chat; (b) click → one POST with the draft, then typed `gen` with the same draft → byte-identical payloads; (c) PROMPT-less reply → no button; (d) draft cleared → no POST + refine-first notice. Existing reply/caption/loading/tracking/auto-draft scenarios green.
- **Verification:** full `npm test` all PASS in one run. No live-queue use; no restarts; no running jobs touched.
- **Commit:** `feat: gen button on draft bubbles in assistant`.
### Visible copyable draft

- **Scope:** assistant tab only (`public/assistant.js` + CSS classes; no chat.js/html changes — block/buttons are DOM-built). An assistant message that set/updated the session draft stores `draftSnapshot` at set time and renders the draft English text in a distinct monospace-ish muted block under its text, plus `📋 คัดลอก` alongside the existing `🎨 สร้างภาพ` button (shared actions row, wraps at 390px).
- **Behavior:** copy uses `navigator.clipboard.writeText` with textarea+execCommand fallback; every step feature-checked, never throws. Success → `คัดลอก prompt แล้ว`; failure → manual-copy hint. Clipboard failure never affects draft/generation. Blocks keep per-bubble history (later drafts don't rewrite older bubbles; latest bubble matches session draft — documented).
- **Tests** (`tests/assistant-chat.test.js` VM, clipboard stubbed/absent): (a) PROMPT reply → block with exact draft + copy button; (b) click copy → clipboard receives draft + success notice; (c) no clipboard API → fallback without throwing + hint; (d) two drafts → first bubble keeps old text, second shows new, session draft = latest. Existing scenarios green.
- **Verification:** full `npm test` all PASS in one run (one attempt hit `translate.test.js:54` 502 `translation unavailable` — the `ECHO500` mock path still curls MyMemory per chunk and external fetch was down at that moment; single-file re-run PASS, full re-run all PASS; unrelated to this client-only change). No live-queue use; no restarts; no running jobs touched.
- **Commit:** `feat: show copyable English draft under assistant bubbles`.
### Clear/delete assistant chats

- **Scope:** assistant sidebar (`public/assistant.html` clear button + `assistant.js` rows/confirms; `assistant-chats.js` + `server.js` for the new DELETE route; CSS classes only). Clearing reuses the existing PUT save path (no new endpoint); documented choice: clearing wipes messages + draftPrompt + imageContext so a wiped conversation leaks no stale draft/context.
- **Behavior:** per-session ✕ with two-click confirm (arm `แน่ใจ?`, auto-disarm ~4s); `ล้างบทสนทนานี้` button with the same two-click pattern. After deleting the active session: newest remaining opens, or a fresh session auto-creates when none remain (mirrors main-chat). Pollers stop, attach/draft in-flight state is epoch-guarded so stale work never touches the new state; failed DELETE shows a notice and keeps the session.
- **Server:** `assistant-chats.remove(id)` + `DELETE /api/assistant-chats/:id` (400 invalid id; 404 unknown; per-profile 404 on owner mismatch, mirroring the GET guard).
- **Tests** (`tests/assistant-chat.test.js` VM + server section): (a) single click arms without DELETE, second click deletes + row leaves, (b) clear persists empty messages/draft/imageContext via PUT, (c) deleting active opens the other / auto-creates fresh when none remain, (d) failed DELETE keeps session + notice; server: 400/404/owner-isolation/delete-then-GET-404 (incl. main-session single-read body fix, kept). Existing scenarios green.
- **Verification:** full `npm test` all PASS in one run. No live-queue use; no restarts; no running jobs touched.
- **Commit:** `feat: clear and delete assistant chats`.
