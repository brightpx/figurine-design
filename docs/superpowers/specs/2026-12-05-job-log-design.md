# PC Job Log Page & Per-Job Error Logs — Design

## Intent / why

The user wants to debug failures on the PC. Today `job.json` keeps only short status notes, while the real ComfyUI validation errors/stack traces live in `data/comfy/comfy.log` mixed with every other run. A dedicated PC page must show **all jobs — success and failure — with the source of each error** so a failure can be explained without guessing.

## Goals

- Write a separate human-readable log file for every job: `data/<jobId>/log.txt`.
- Log both successful and failed jobs; never log only errors.
- Capture enough to diagnose: request metadata (preset, prompt, resolution, engine), lifecycle steps, ComfyUI prompt_id / validation errors / history status, worker output, exception messages and stack traces when available.
- Add a **Log** tab to the PC UI (`public/index.html`) listing all jobs regardless of status, with status/时间/preset/engine/duration/prompt summary and a short error cause.
- Clicking a row expands the full `log.txt` plus the matching lines from `data/comfy/comfy.log` (filtered by that job's prompt_id), with copy/download buttons.
- Filter by All / Done / Failed / Running and search by preset/prompt/error.
- Retain logs for **30 days**; prune older jobs/logs on server start and when the log page is opened.

## Non-goals

- No paid logging service, no cloud upload, no new npm dependency.
- No change to the mobile chat UI or its workflow.
- Do not rewrite ComfyUI's own log format; only read and filter it.
- Do not delete raw `job.json` or generated images when pruning logs.

## Anti-goals

- Logging full-resolution photo bytes or model weights into log files.
- Exposing logs through an unauthenticated public tunnel (the chat tunnel is already public; the PC log page is reached locally in daily use, but the endpoint will still be reachable through the tunnel — document this plainly).

## Constraints

- Server is CommonJS/Express; static PC UI is `public/index.html`; jobs live in `DATA_DIR/<jobId>/job.json`.
- ComfyUI headless output/log live in `data/comfy/output` and `data/comfy/comfy.log`.
- Model downloads persist in `data/model-downloads/*.json`.
- Windows paths, no new dependencies, keep existing scripts/endpoints working.

## Decisions made by the human partner

- Log **all** jobs, both success and error.
- Write a **separate log file per job**, not a single daily file.
- Keep logs for **30 days**.

## Builder calls (recorded explicitly)

- `log.txt` is plain UTF-8 text with timestamped lines; one line per event, JSON metadata on the first line.
- Log writer API: `logJob(jobId, line)`, `beginJobLog(jobId, meta)`, `endJobLog(jobId, ok)`. Implement in a small module (`job-log.js`) consumed by server/comfy/runner glue.
- ComfyUI log lines are selected by searching `data/comfy/comfy.log` for the job's `prompt_id`; if no prompt_id exists, show a note rather than the whole file.
- Pruning removes `data/<jobId>/log.txt` and the job directory only when `job.json` is older than 30 days AND status is terminal; keep the raw `job.json` record in an archive file? **No** — decision: delete the whole job folder after 30 days (images included) to actually reclaim disk; document it.
- Log page is a new tab/button in the existing PC header that fetches `/api/logs` and `/api/logs/:id`; no separate HTML file.
- Retention pruning runs on server start and on `/api/logs` GET.

## Parts of the implementation

1. **Log writer module** — create `job-log.js` with the API above; append-only, UTF-8, bounded line size, never throws into the request path.
2. **Server instrumentation** — log receives job creation, generate-image/generate-edit requests, generate outcome, model download events, 3D job outcome; capture thrown error messages/stacks.
3. **ComfyUI instrumentation** — `comfy.js` reports prompt_id, validation errors (response body), history status and timeout/interrupt into the job log via the current job context or an injected logger.
4. **Log API** — `GET /api/logs` (list + prune), `GET /api/logs/:id` (job.json + log.txt + filtered ComfyUI lines), `GET /api/logs/:id/download`.
5. **PC UI** — Log tab, table, filters/search, expandable detail panel with `textContent` rendering, copy/download buttons.
6. **Tests** — log writer RED/GREEN, retention pruning, API shape, PC UI syntax/strings, full suite.

## Left to the human partner

Nothing blocking. Confirm the 30-day prune may delete old generated images; if not, say so before implementation.

## Left to the builder

Exact CSS, header placement, and how to thread the logger through existing callbacks are builder decisions.
