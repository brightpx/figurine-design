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
