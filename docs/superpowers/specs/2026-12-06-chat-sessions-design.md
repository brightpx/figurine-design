# Chat Sessions — Multiple Conversations — Design

## Intent / why

The mobile chat (`/chat`) today keeps exactly one conversation in `localStorage["figurineChat"]`, and the "+" button erases it. The user wants several independent chat sections on one machine: create a new one without losing the old ones, switch between them from a left sidebar like ChatGPT's, and delete individual sections.

## Goals

- Multiple chat sessions persisted **on the server** (`data/chats/<id>.json`), so PC and phone (and any browser) see the same sections.
- A left sidebar managing sections: list (title + last activity), switch, "+ แชทใหม่", delete per section.
- Creating a new section never deletes or alters existing ones.
- Switching sections stops the previous section's polls and resumes the target section's jobs (existing restore logic).
- Existing single-chat history in `localStorage["figurineChat"]` migrates into the first server session on first load; nothing is lost.

## Non-goals

- Renaming sessions by hand (title is auto-derived from the first user message) and full-text search — explicitly not selected.
- Sharing/syncing accounts or multi-user ownership — one local machine, open by design as today.
- Editing/deleting individual messages inside a session.
- Changing generation, queue, or model-download behavior.

## Anti-goals

- Losing a session's messages when switching, creating, or deleting another section.
- Overlapping polls from two sections writing into the wrong bubble list.
- Breaking the existing chat when the sessions API is unreachable — generation needs the same server, so a clear error notice is acceptable; silently discarding messages is not.

## Constraints

- Existing chat is vanilla JS (`public/chat.js`, `chat-context.js`, `chat.css`); follow those patterns (fake-DOM VM tests in `tests/chat-ui.test.js` / `tests/chat-flow.test.js`).
- Jobs are server-persisted already (`data/<jobId>/job.json`); session messages reference them by `jobId` only.
- Session ids are UUIDs validated with the existing `isValidId` (path-safe by construction).
- Stored messages may include ≤800px JPEG data-URL thumbnails; body size must accommodate long histories (raise the JSON body limit).
- Public Quick tunnel has no auth by design (already documented); chat sessions are reachable by anyone with the link, same as jobs/logs.

## Decisions made by the human partner

- Sessions are stored **on the server** (`data/chats/`), not in browser localStorage.
- Sidebar scope: **new / switch / delete** (no rename, no search).

## Builder calls (recorded explicitly)

- Title: first user message text, trimmed to ~40 chars; `"แชทใหม่"` until the first user message exists.
- APIs: `GET /api/chats` (summaries sorted by `updatedAt` desc), `GET /api/chats/:id`, `POST /api/chats` (201), `PUT /api/chats/:id` (full messages replace, bumps `updatedAt`), `DELETE /api/chats/:id`. Invalid id → 400, unknown id → 404 (existing server conventions).
- Persistence: client saves the active session with a debounced `PUT` (~400 ms after changes) plus a flush on switch/hide; no localStorage fallback path — if the API fails on load, show a notice instead of rendering an empty chat.
- Sidebar layout: ≥768px a static left column (260px); <768px an off-canvas drawer toggled by a ☰ button in the header, with backdrop tap-to-close. The model picker stays in the always-visible header (previous change), outside the collapsible settings panel.
- Deleting the active session switches to the most recently updated remaining session, or creates a fresh empty one when none remain.
- Global JSON body limit raised to 10mb (local app; thumbnails accumulate).
- `localStorage["figurineChat"]` is migrated once (when the current profile's session list is empty) and then removed; the key is no longer written.

## Amendment (2026-12-06): self-selected profiles

The human partner asked how the system knows who is visiting. There is no
real identity/authentication in this app (open-by-design tunnel, decided
earlier). Instead, sessions gain a client-chosen **profile name** namespace:

- The browser stores its profile name in `localStorage["figurineProfile"]`;
  the user picks/changes it from the sidebar.
- Every session record carries `owner` (the creator's profile name, max 40
  chars, set at creation and immutable afterwards).
- `GET /api/chats?owner=<name>` returns **only** that profile's sessions
  (strict equality; the migrated legacy history is stamped with the current
  profile at migration time, so it stays visible to its owner). Without the
  parameter it returns everything (back-compatible for non-chat callers).
- This is separation by convenience, **not security**: anyone can type any
  profile name. It exists so several people sharing one machine/link do not
  trip over each other's session lists.
- Profile rename carries history when the new name has no sessions yet:
  `POST /api/chats/claim-owner {from, to}` moves every session owned by the
  old profile to the new one (owner normalized; nothing else changes; strict
  filtering above is unchanged).
- First naming (from unnamed `""`) adopts unnamed history into the chosen
  name only when the target profile has no real history: renaming an unnamed
  profile to a non-empty, different name claims the unnamed sessions (merging
  them with any target sessions) if no target session has a non-default title
  or `messageCount > 0`. Default-titled (`แชทใหม่`) empty sessions (e.g.
  auto-created ones) do not block adoption; a custom-titled or
  message-bearing target does. Old count > 0 still required. (Named→named
  renames are stricter: claim only when the target list is completely empty.)
  Clearing a name back to `""` is a named→unnamed rename and only claims if
  the `""` list is empty.

## Left to the human partner

Nothing blocking.

## Left to the builder

Exact sidebar styling, toggle glyph, and debounce interval are builder decisions following existing chat CSS patterns.
