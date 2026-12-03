# Follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** ทำให้เว็บรันงานเองได้จริง ใช้ Hunyuan3D-2 บน Arc เป็น engine หลัก ปรับหน้าให้เหมือนขึ้นด้วยรูปหน้าตรง และรองรับพื้นผิว/สีผ่าน GLB

**Architecture:** Node server มี serial runner ที่ spawn Python งานเดียวทีละงาน อัปเดตสถานะผ่าน jobs.setStatus; worker กลาง `worker/run_job.py` เลือก engine ตาม job (mock / cpu-free / hunyuan-xpu / online) แล้วเรียกสคริปต์ที่เกี่ยวข้อง ผลลัพธ์คือ `data/<jobId>/model.stl`; ก่อนเจนถ้ามีรูปหน้าตรงให้ composite หน้าลงบนรูปเต็มตัวด้วย OpenCV ก่อนส่งเข้าโมเดล

**Tech Stack:** Node CommonJS + Express 5, Python 3.10 main venv (TripoSR) + Playground ComfyUI venv (torch+xpu, Hunyuan), OpenCV Haar cascade, trimesh, three.js

**Spec:** `docs/superpowers/specs/2026-12-03-photo-to-figurine-design.md`

## Global Constraints
- LF only; Node CommonJS; Windows-safe paths; default local-only, online ต้อง consent=true ต่องาน
- งานละ 1 serial, timeout 20 นาที (Hunyuan ละเอียดสุดอนุญาต 45 นาทีผ่าน env override)
- STL ต้อง watertight + ฐาน + สูงตาม job.heightCm (default 10)
- ห้าม commit `.env` / weights / ไฟล์ใน `data/`
- `npm test` ต้องผ่านหลังทุก task

## Review Focus
- งานค้าง queued หลังกดปุ่ม → runner ต้องเริ่มอัตโนมัติ (test pin)
- runner พังต้อง mark `failed` ไม่ใช่ค้าง (test pin)
- รูปหน้าตรงไม่ potent ต้องไม่ทำให้งานพัง (test pin)
- engine ต้องไม่ส่งรูป online โดยไม่มี consent (test pin เดิม)
- ไฟล์ STL ต้องถูกเขียนก่อน mark done (test pin)

---

### Task 1: Auto serial runner + Hunyuan XPU engine

**Files:** Modify `server.js`, `jobs.js`, `worker/engines.js`, `worker/engines.py`, `public/index.html`, `package.json`; Create `worker/run_job.py`; Test `tests/runner.test.js`
**Interfaces:** `jobs.nextQueued() -> Job|undefined`, `jobs.setStatus(id,status,note)`, `run_job.py --job <job.json> --out <stl>`
- [ ] Write failing runner test (fake worker script exit 0 → job becomes done; exit 2 → failed)
- [ ] Run → FAIL
- [ ] Implement `startRunner()` in server.js (spawn sync serial on `nextQueued`, timeout, log, retry=0)
- [ ] Add `hunyuan-xpu` to engine selector (local, no consent) + UI option
- [ ] Implement `worker/run_job.py` dispatcher reading job.json (height + params), calling correct script
- [ ] Run npm test → PASS; commit

### Task 2: Face likeness refinement from front photo

**Files:** Create `worker/face_refine.py`; Modify `worker/run_job.py`; Test `tests/face-refine.test.js`
**Interfaces:** `refine_photo(body_path, face_path|None, out_path) -> bool`
- [ ] Write failing test: face photo present → output image created and differs or logs fallback
- [ ] Run → FAIL
- [ ] Implement Haar face detect + feather-blend face crop onto body head; fallback copies body unchanged
- [ ] Wire into run_job.py before engine call (uses job.facePath)
- [ ] Run npm test → PASS; commit

### Task 3: Textured preview via GLB import + docs

**Files:** Modify `worker/README.md`, `public/index.html`; Test `tests/figurine-ui.test.js`
- [ ] Add note/UI hint that colored detail comes from AI Playground GLB export → `worker/import_glb.py`
- [ ] Add test pin for hint text
- [ ] Run npm test → PASS; commit
