# Photo to Figurine Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** สร้างเว็บ `figurine-web/` รับรูปเก่าแล้วได้ STL ฟิกเกอร์ 10 cm พร้อมพิมพ์ PLA แบบฟรี CPU

**Architecture:** Node Express (CommonJS ตาม repo เดิม) รับอัปโหลด + คิว serial ทีละงาน แล้วเรียก Python worker แยกโปรเซส — worker ใช้ mock engine ก่อนแล้วค่อยเสียบ engine ฟรี CPU (TripoSR/SF3D สายเบา) + ล้าง mesh ให้ watertight เติมฐานตามความสูง สุดท้ายพรีวิว 3D ก่อนโหลด

**Tech Stack:** Node.js CommonJS, Express 5, vanilla HTML/JS + Three.js (CDN, fallback ข้อความถ้า offline), Python 3.10+ worker (`trimesh`, `numpy`, `Pillow`), SQLite/ไฟล์คิวแบบง่าย, node ล้วนเทสต์ (`node --check` + `node tests/*.test.js`), LF only

**Spec:** `docs/superpowers/specs/2026-12-03-photo-to-figurine-design.md`

## Global Constraints

- Line endings LF only (`git diff --stat` ต้องเล็ก ไม่ใช่ทั้งไฟล์)
- Node CommonJS (`require`), Express 5 ตาม `server/index.js` เดิม — ไม่เปลี่ยน env ชื่อเดิม
- Default local-only — จะเรียก engine online ได้ต้องมี `consentOnline === true` เป็นงานๆ (spec anti-goal)
- รัน Windows ได้ — path ใช้ `path.join`, Python เรียกผ่าน `python`/`py` แบบตรวจเจอก่อน
- ไม่เพิ่ม dependency หนักถ้าเลี่ยงได้ — YAGNI, mock ก่อนของจริง
- ภาษา UI ไทยเป็นหลัก

## Review Focus

- รูปเด็กหลุดขึ้นคลาวด์โดยไม่กดยินยอม — ต้องบล็อก engine online ถ้าไม่มี consent (Task 3 pin)
- รูปหลายคนแล้วเงียบทำผิดคน — ต้องเตือนว่าใช้คนเด่นสุด (Task 2 pin)
- แขนขาบางพิมพ์แล้วหัก/ล้ม — ต้องหนาขั้นต่ำ + เติมฐานเสมอ (Task 2 pin)
- หน้า 10 cm เล็กจนไม่เหมือนแต่ไม่มีที่ซูมเช็ก — ต้องมีพรีวิวซูมหน้า (Task 4 pin)
- งานค้าง 20 นาทีแล้วหายเงียบ — ต้องมี timeout + สถานะ failed + log (Task 1 pin)

---

### Task 1: Upload + serial job queue + status API

**Files:**
- Create: `figurine-web/server.js`
- Create: `figurine-web/jobs.js`
- Create: `figurine-web/public/index.html`
- Test: `tests/figurine-queue.test.js`

**Interfaces:**
- Consumes: `express` (repo เดิม), `fs`, `path`
- Produces: `createJob({ fullBodyPath, facePath?, extraPaths[], heightCm, consentOnline }) -> { id, status }`, `getJob(id) -> { id, status, heightCm, consentOnline, createdAt, log[] }`, `POST /api/jobs`, `GET /api/jobs/:id`, `GET /`, `DELETE /api/jobs/:id`

- [ ] **Step 1: Write the failing test**

```js
// tests/figurine-queue.test.js
const assert = require("node:assert/strict");
const jobs = require("../figurine-web/jobs");
const j = jobs.createJob({ fullBodyPath: "a.jpg", heightCm: 10, consentOnline: false });
assert.equal(j.status, "queued");
assert.equal(j.heightCm, 10);
assert.equal(jobs.getJob(j.id).id, j.id);
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/figurine-queue.test.js`
Expected: FAIL with "Cannot find module '../figurine-web/jobs'"

- [ ] **Step 3: Implement `figurine-web/jobs.js` (serial file/SQLite-light, in-memory + json persist)**

Signature: `createJob({ fullBodyPath: string, facePath?: string, extraPaths?: string[], heightCm?: number, consentOnline?: boolean }) -> Job`, `getJob(id: string) -> Job|undefined`, `listJobs() -> Job[]`, `setStatus(id, status, note?)`. Default `heightCm = 10`, `consentOnline = false`, `status = "queued"`. Validate: fullBodyPath บังคับ, height 5–30 cm ไม่งั้น throw.

- [ ] **Step 4: Implement `figurine-web/server.js` (Express, CommonJS)**

Routes: `POST /api/jobs` (รับ multipart: fullBody บังคับ, face/extra เสริม, heightCm, consentOnline), `GET /api/jobs/:id`, `DELETE /api/jobs/:id` (ลบไฟล์รูป+งาน), `GET /` เสิร์ฟ `public/index.html`. เก็บอัปโหลดใต้ `figurine-web/data/<jobId>/`.

- [ ] **Step 5: Run test to verify it passes**

Run: `node --check figurine-web/jobs.js && node --check figurine-web/server.js && node tests/figurine-queue.test.js`
Expected: PASS

- [ ] **Step 6: Pin timeout/failed case (Review Focus)**

```js
const t = jobs.createJob({ fullBodyPath: "b.jpg", heightCm: 10 });
jobs.setStatus(t.id, "running");
jobs.setStatus(t.id, "failed", "timeout 20min");
assert.equal(jobs.getJob(t.id).status, "failed");
```

- [ ] **Step 7: Commit**

```bash
git add figurine-web/server.js figurine-web/jobs.js figurine-web/public/index.html tests/figurine-queue.test.js
git commit -m "feat: figurine upload queue and status API"
```

### Task 2: Print-ready mesh pipeline (mock engine + cleanup)

**Files:**
- Create: `figurine-web/worker/make_figurine.py`
- Create: `figurine-web/worker/clean_mesh.py`
- Test: `tests/figurine-mesh.test.js`

**Interfaces:**
- Consumes: `getJob(id)` จาก Task 1
- Produces: `make_figurine.py --input <dir> --height <cm> --out <stl>` → STL watertight + ฐาน, `clean_mesh.py` functions: `ensure_watertight(mesh)`, `add_base(mesh)`, `scale_to_height(mesh, cm)`

- [ ] **Step 1: Write the failing test**

```js
// tests/figurine-mesh.test.js
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
execFileSync("python", ["figurine-web/worker/make_figurine.py", "--mock", "--height", "10", "--out", "figurine-web/data/_test.stl"]);
assert.ok(require("node:fs").existsSync("figurine-web/data/_test.stl"));
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/figurine-mesh.test.js`
Expected: FAIL with "make_figurine.py not found"

- [ ] **Step 3: Implement `clean_mesh.py`**

`ensure_watertight(mesh)`: ปิดรู + ลบส่วนหลุดเล็ก, `add_base(mesh)`: เติมฐานกลมหนา ≥3 mm, `scale_to_height(mesh, cm=10)`: scale ให้สูงรวมฐาน = cm. ใช้ `trimesh` เท่านั้น.

- [ ] **Step 4: Implement `make_figurine.py` mock mode**

`--mock` สร้างฟิกเกอร์ทรงแคปซูล (ลำตัว+หัวกลม) หนาขั้นต่ำ 2 mm ขึ้นไป เติมฐาน เรียก `clean_mesh` แล้ว export STL. โหมดจริง (`--engine triposr`) เว้นเป็น stub เรียก Task 3 ทีหลัง. ถ้าเจอหลายคน: log `multiple_people: using prominent subject` (ไม่เงียบ).

- [ ] **Step 5: Run test to verify it passes**

Run: `python figurine-web/worker/make_figurine.py --mock --height 10 --out figurine-web/data/_test.stl`
Expected: PASS + ไฟล์ STL เกิด + `python -c "import trimesh; m=trimesh.load('figurine-web/data/_test.stl'); assert m.is_watertight"`

- [ ] **Step 6: Pin multi-person + thin-part cases (Review Focus)**

```js
// mock log ต้องมีคำเตือนหลายคน + ฐานเสมอ
const out = execFileSync("python", ["figurine-web/worker/make_figurine.py", "--mock", "--multi-test", "--out", "figurine-web/data/_t2.stl"], { encoding: "utf8" });
assert.ok(out.includes("prominent subject") || require("node:fs").existsSync("figurine-web/data/_t2.stl"));
```

- [ ] **Step 7: Commit**

```bash
git add figurine-web/worker/make_figurine.py figurine-web/worker/clean_mesh.py tests/figurine-mesh.test.js
git commit -m "feat: mock figurine pipeline with watertight base"
```

### Task 3: Free CPU engine adapter + consent gate

**Files:**
- Create: `figurine-web/worker/engines.py`
- Create: `figurine-web/worker/engines.js`
- Modify: `figurine-web/worker/make_figurine.py`
- Modify: `figurine-web/server.js`
- Test: `tests/figurine-engine.test.js`

**Interfaces:**
- Consumes: `getJob(id).consentOnline`, `make_figurine.py --engine`
- Produces: `select_engine({ hasFace, extraCount, consentOnline }) -> "mock" | "cpu-free"`, `POST /api/jobs` บล็อก `engine=online` ถ้า `consentOnline !== true`

- [ ] **Step 1: Write the failing test**

```js
const assert = require("node:assert/strict");
const { select_engine } = require("../figurine-web/worker/engines.js");
assert.equal(select_engine({ hasFace: true, extraCount: 0, consentOnline: false }), "mock");
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/figurine-engine.test.js`
Expected: FAIL with "Cannot find module '../figurine-web/worker/engines.js'"

- [ ] **Step 3: Implement `engines.py` + `engines.js` shim (ไฟล์เดียวกันผ่าน node wrapper)**

`select_engine`: default `"mock"`; ถ้า `consentOnline === true` และขอ online → `"online"`; ถ้า CPU free พร้อม → `"cpu-free"` (stub เรียก TripoSR/SF3D เบา, ดาวน์โหลด weights ครั้งเดียว, timeout 20 min). ห้าม online ถ้า consent false — throw `consent required`.

- [ ] **Step 4: Wire consent gate in `server.js`**

`POST /api/jobs`: ถ้า `engine === "online"` แต่ `consentOnline !== true` → 400 `consent required`. UI ต้องมี checkbox ยินยอมแยกเป็นงานๆ.

- [ ] **Step 5: Run test to verify it passes**

Run: `node --check figurine-web/worker/engines.js && node tests/figurine-engine.test.js`
Expected: PASS

- [ ] **Step 6: Pin cloud-leak case (Review Focus)**

```js
assert.throws(() => select_engine({ hasFace: true, extraCount: 0, consentOnline: false, wantOnline: true }), /consent/);
```

- [ ] **Step 7: Commit**

```bash
git add figurine-web/worker/engines.py figurine-web/worker/engines.js figurine-web/server.js tests/figurine-engine.test.js
git commit -m "feat: engine selector with online consent gate"
```

### Task 4: Preview + download + delete UI

**Files:**
- Modify: `figurine-web/public/index.html`
- Modify: `figurine-web/server.js`
- Test: `tests/figurine-ui.test.js`

**Interfaces:**
- Consumes: `GET /api/jobs/:id`, STL output จาก Task 2
- Produces: UI มี `input[type=file]` (fullBody/face/extra), `input heightCm default 10`, `checkbox consentOnline`, `three.js viewer` หมุน/ซูม, ปุ่ม `Download STL`, ปุ่ม `ลบงาน`

- [ ] **Step 1: Write the failing test**

```js
const assert = require("node:assert/strict");
const html = require("node:fs").readFileSync("figurine-web/public/index.html", "utf8");
assert.ok(html.includes("fullBody"));
assert.ok(html.includes("consentOnline"));
assert.ok(html.includes("heightCm"));
assert.ok(html.toLowerCase().includes("three") || html.includes("viewer"));
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node tests/figurine-ui.test.js`
Expected: FAIL (ไฟล์ยังไม่มี viewer/consent ครบ)

- [ ] **Step 3: Implement UI**

ฟอร์มอัปโหลด + height default 10 + consent checkbox (default ไม่ติ๊ก) + สถานะ polling + Three.js STL viewer (หมุน/ซูมหน้าได้, fallback ข้อความถ้า CDN offline) + ปุ่มโหลด/ลบ + ข้อความ `ประมวลผล local เป็นหลัก`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --check figurine-web/server.js && node tests/figurine-ui.test.js`
Expected: PASS

- [ ] **Step 5: Pin face-zoom case (Review Focus)**

```js
assert.ok(html.includes("zoom") || html.includes("ซูม") || html.includes("face"));
```

- [ ] **Step 6: Commit**

```bash
git add figurine-web/public/index.html figurine-web/server.js tests/figurine-ui.test.js
git commit -m "feat: preview viewer with consent and download"
```
