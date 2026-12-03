# Final fix wave — review findings (feat/figurine-web)

One-wave fix for all must-fix findings from final review. Branch: `feat/figurine-web`.

## Fixed

### I2 — path traversal via `:id` (server.js + jobs.js)
- `server.js`: added `ID_RE = /^[0-9a-f-]{8,36}$/i` allowlist; `GET /api/jobs/:id`,
  `DELETE /api/jobs/:id`, `GET /api/jobs/:id/model` return **400 `{error:"invalid id"}`
  before any fs use. DELETE wraps `jobs.removeJob` in try/catch → 400 on invalid id.
- `jobs.js`: added same allowlist (`isValidId`/`assertValidId`); `jobPath` and
  `removeJob` throw `invalid id`, `getJob`/`loadFromDisk` return `undefined`
  (→ 404) for invalid ids — no fs touched.
- Negative test (`tests/figurine-ui.test.js`): raw `http.request` (bypasses fetch
  URL normalization) `DELETE /api/jobs/..` → 400, plus `%2e%2e`, `..evil`,
  `not-a-uuid!!`, `GET /api/jobs/..`, `GET /api/jobs/..evil/model` → all 400/404;
  `jobs.removeJob("..")` throws `/invalid id/`; `getJob("../etc/passwd")` is
  `undefined`; DATA_DIR root intact. Existing `does-not-exist` model assertion
  updated to accept 400/404 (malformed id), with a new valid-UUID unknown-id
  case pinning 404.

### I3 — fileFilter OR → AND (server.js)
- `fileFilter` now requires **ext in set AND mimetype `image/*`**; `.exe` with
  spoofed `image/jpeg` mimetype is rejected.
- Negative tests: `evil.exe` + `image/jpeg` → 400, `notes.txt` + `text/plain` →
  400, `evil.png` + `application/x-msdownload` → 400.

### M1 — `req.files` guard (server.js)
- `face`/`extra` access in `createJob` args and `moveIn` now uses
  `req.files && req.files.face/extra` (was bare `req.files.face` → TypeError/500
  when files missing).

### M2 — remove UMD three.min.js (public/index.html)
- Removed `<script src=".../three.min.js">` UMD tag; importmap-only. Version
  pinned once (0.160.0) in the importmap.

### M3 — poll() try/catch (public/index.html)
- `poll()` wraps `fetch` and `res.json()` in try/catch with Thai offline/retry
  messages; no more unhandled rejection when offline.

### M4 — corrupt job.json logging (jobs.js)
- `loadFromDisk` catch now `console.error`s the id + parse error; still returns
  `undefined` (404 behavior kept). Verified: fresh load of corrupt file logs
  `corrupt job.json for id <uuid>: ...` and `getJob` → `undefined`.

### I1 — scope doc: manual worker until auto-runner (no auto-runner built)
- `worker/README.md`: new "Known limitation: no auto-runner" section (EN+TH)
  with manual command
  `python worker/make_figurine.py --mock --height 10 --input data/<jobId>/ --out data/<jobId>/model.stl`.
- UI (`public/index.html`): note above form + queued-state line in `show()` in Thai:
  "อัปโหลดแล้วรัน python worker/make_figurine.py --mock เอง (ยังไม่มี auto-runner)".
- Server: `GET /api/jobs/:id` and `POST /api/jobs` attach `hint` (same Thai text)
  when `status === "queued"`. Full auto-runner deferred to P1 follow-up.

## Verification
- `npm test` → PASS (queue, mesh, engine, ui suites all PASS).
- `node --check server.js` / `node --check jobs.js` → OK.
- Manual: `POST /api/jobs {engine:online}` w/o consent → 400 `consent required
  for online engine`; `DELETE /api/jobs/..` (raw) → 400; `GET /api/jobs/..` → 400;
  POST/GET queued job carries Thai manual-step `hint`; corrupt `job.json` logs
  via `console.error` and reads as not-found; DATA_DIR root intact after
  traversal attempts.
