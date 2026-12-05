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
- Retain logs for **30 days**; on server start and on `/api/logs` GET, delete only `log.txt` files older than 30 days. Never delete `job.json`, images, STLs, or `model-downloads/*.json`.

## Non-goals

- No paid logging service, no cloud upload, no new npm dependency.
- No change to the mobile chat UI or its workflow.
- Do not rewrite ComfyUI's own log format; only read and filter it.
- Do not delete raw `job.json`, generated images, STLs, or model-download state when pruning logs.
- Do not prune/rotate `data/comfy/comfy.log` itself; only per-job `log.txt` is age-limited.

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
- ComfyUI log correlation ruling: the real `comfy.log` has no prompt_id/timestamps, so the primary error source is `/history/<prompt_id>` (`status.messages`, `node_errors`, `execution_error` with traceback). The detail view additionally slices `comfy.log` by byte offsets recorded at submit/completion as a best-effort panel; overlapping jobs may share lines.
- Retention pruning runs on server start and on `/api/logs` GET, and affects `log.txt` only.
- No-job events ruling: model-download events and requests rejected before `createJob` (409/503/404) must appear on the Log page as pseudo-entries with `kind: "event"`, stored in `data/logs/events.jsonl`. They use the same filter/search UI but are never pruned as job logs.

## Parts of the implementation

1. **Log writer module** — create `job-log.js` with the API above; append-only, UTF-8, bounded line size, never throws into the request path.
2. **Server instrumentation** — log receives job creation, generate-image/generate-edit requests, generate outcome, model download events, 3D job outcome; capture thrown error messages/stacks.
3. **ComfyUI instrumentation** — `comfy.js` reports prompt_id, validation errors (response body), history status and timeout/interrupt into the job log via the current job context or an injected logger.
4. **Log API** — `GET /api/logs` (list + prune), `GET /api/logs/:id` (job.json + log.txt + filtered ComfyUI lines), `GET /api/logs/:id/download`.
5. **PC UI** — Log tab, table, filters/search, expandable detail panel with `textContent` rendering, copy/download buttons.
6. **Tests** — log writer RED/GREEN, retention pruning, API shape, PC UI syntax/strings, full suite.

## Left to the human partner

Nothing blocking. All four reviewer questions are resolved above.

## Left to the builder

Exact CSS, header placement, and how to thread the logger through existing callbacks are builder decisions.
