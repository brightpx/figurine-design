# Mobile ChatGPT-style chat UI + Cloudflare Tunnel — Design

## Intent / why

The web app currently works well on the PC but its tab grid is unusable on a phone. The user wants to open the same app from a phone anywhere, talk to it in a ChatGPT-like chat, pick a model from a grouped list, and keep generating on **the Intel Arc machine in this room**. Cloudflare is only the public entry point; no model or ComfyUI code moves to the cloud.

## Goals

- On a phone, the old tab grid disappears; only a chat interface remains.
- The chat keeps conversation context the way ChatGPT does: later prompts can refer to earlier messages, and an image-edit request automatically uses the most recent uploaded or generated image as its source unless the user attaches a new one.
- A grouped model picker (same category order as the PC UI) lets the user choose 3D / Image Gen / Image Edit / Video / Audio / Chat models.
- Resolution is chosen **before** generation and applied to the workflow.
- Uploaded images and generated images appear as chat bubbles in order, with progress bars, percentage, download speed and download buttons.
- Closing and reopening the page restores the previous chat and any in-flight jobs: `running`/`queued` jobs resume polling, `done` jobs re-show their image/STL, `failed` jobs get a retry button, and pending model downloads continue from their persisted state.
- The app is reachable from outside the house through a Cloudflare Tunnel pointing at the existing server on `127.0.0.1:3000`.
- Local-first: history lives in the browser, photos never go to a paid API, the Playground desktop app is never launched.

## Non-goals

- No moving ComfyUI, the ~60GB model tree, or generation to Cloudflare Workers/Pages/any paid cloud GPU.
- No new paid inference provider.
- No enabling Qwen-Image-2.1: the bundled ComfyUI 0.34 lacks `TextEncodeQwenImage21`. Keep showing the existing explanation.
- No real LLM. “Context” means job context (prior text + most recent image), not free-form reasoning.
- No redesign of the desktop tab UI or its existing endpoints.

## Anti-goals

- Do not upload user photos to any cloud service.
- Do not break the existing desktop tests/flows.
- Do not assume the public tunnel is private: anyone with the link can call generate/download endpoints. This risk was explicitly accepted by the user.

## Constraints

- One Express server (`server.js`, port 3000) serves `public/index.html`; headless ComfyUI runs on port 49001; the serial runner spawns Python workers.
- Model downloads use `/api/models/download`, persistent `data/model-downloads/*.json`, and the 16-chunk resumable downloader.
- Multer limits uploads to 15MB and images only.
- Arc 130T 16GB; normal VRAM is now the default because `--lowvram` caused XPU access violations.
- Cloudflare Tunnel only forwards HTTP to a machine that must stay powered on.

## Decisions made by the human partner

- Generation stays on this Intel Arc machine; Cloudflare Tunnel is only the public entry point.
- Mobile shows only chat — no old tabs, no mode switch.
- ChatGPT-style context behavior: remember earlier turns; use the last image as edit source automatically.
- Choose resolution before generation.
- Uploaded image and generated result both appear in the chat as a conversation.
- Model picker is grouped by category, but only the runnable groups **3D / Image Gen / Image Edit** are shown; Video / Audio / Chat groups are hidden for now.
- Public access is intentionally open: no Cloudflare Access and no app-level password.
- Chat history and in-flight job state live in this browser's `localStorage` only — not synced across devices.

## Builder calls (recorded explicitly)

- Serve the chat from the same origin; narrow viewports render chat instead of the tab grid. Desktop viewport keeps the current UI.
- Keep chat history in `localStorage`; no new database.
- Build the grouped picker from `preset-catalog.json` fields `category` / `mediaType`, hiding `unsupported` presets but keeping their reason visible in a disabled row.
- Resolution options: 512 / 768 / 1024 / 1536 px, written into the workflow's latent/scheduler width and height.
- Context window: recent text prompts plus the most recent **image** (uploaded or generated). Generated 3D models are shown in chat but are not auto-attached as image context. A new attachment overrides the remembered image. For text-to-image presets the remembered text is appended to the new prompt; for edit presets the remembered image is passed as `inputImage`.
- Resolution applies to image / image-edit presets only. 3D keeps its own octree/latent-resolution setting; video presets are hidden for now.
- The in-chat progress card tracks **model downloads** via `/api/models/:id/status` (percent/speed); generation jobs show their existing status note and a spinner, without inventing a new percentage field.
- A placeholder hostname `figurine.example.com` is used in the tunnel README until the real domain is supplied.
- Generation endpoints stay the existing ones: `/api/generate-image`, `/api/generate-edit`, `/api/jobs` (3D). The client assembles context before calling them.
- On load, hydrate from `localStorage`, then call `/api/jobs/:id` for every unfinished job: resume polling when still running/queued, restore the saved image/STL when done, offer retry when failed. Model-download status continues from `data/model-downloads/*.json`.
- Document `cloudflared` setup commands in `README.md` rather than adding a dependency to the Node app.

## Parts of the implementation

1. **Mobile chat UI** — new chat renderer in `public/index.html` (or a dedicated `public/chat.html` sharing the same JS modules): message list, grouped model picker, composer with attach + resolution + send, bubble cards for images/STL, in-chat download progress card.
2. **Conversation state** — message schema `{id, role, type, text, imageUrl, jobId, status, presetId, resolution}` persisted to `localStorage`; restore on reload; clear-button.
3. **Context assembly** — pure function that takes the message list and returns `{prompt, inputImage, resolution}` for the selected preset; unit-tested.
4. **Server glue** — accept a resolution override in generate requests and apply it to workflow nodes; keep the model-missing guard before any job starts.
5. **Cloudflare Tunnel** — `cloudflared` service on this machine, tunnel + DNS pointing to `http://localhost:3000`, README instructions, and (pending decision) Cloudflare Access or a shared secret.
6. **Verification** — UI syntax tests, context/resolution unit tests, grouped-picker test, existing full `npm test`, plus a manual phone-width browser check.

## Left to the human partner

Nothing blocking. The real tunnel hostname can be substituted for the placeholder at deployment time.

## Left to the builder

All implementation details not listed above, including exact CSS, message rendering, and the precise `cloudflared` commands for Windows.
