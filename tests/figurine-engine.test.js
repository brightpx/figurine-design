"use strict";

// Task 3: Free CPU engine adapter + consent gate.
// Node owns the decision (worker/engines.js); Python mirrors + revalidates.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.join(__dirname, "..");
// Isolate persistence per test run via temp DATA_DIR (must be set before requiring server/jobs).
const tmpDir = path.join(ROOT, "data", "_test-engine-tmp");
process.env.DATA_DIR = tmpDir;
if (fs.existsSync(tmpDir)) {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
fs.mkdirSync(tmpDir, { recursive: true });

const { select_engine } = require("../worker/engines");

function python() {
  let r = spawnSync("python", ["--version"], { encoding: "utf8" });
  if (r.status === 0) return "python";
  r = spawnSync("py", ["--version"], { encoding: "utf8" });
  if (r.status === 0) return "py";
  throw new Error("no python found (tried `python`, `py`)");
}

async function main() {
  // 1. Default is mock (plan Step 1 pin).
  assert.equal(
    select_engine({ hasFace: true, extraCount: 0, consentOnline: false }),
    "mock",
  );
  assert.equal(select_engine({}), "mock");
  assert.equal(select_engine(), "mock");

  // 2. Explicit cpu-free stays local, no consent needed (TripoSR/SF3D stub).
  assert.equal(
    select_engine({ hasFace: true, extraCount: 0, consentOnline: false, engine: "cpu-free" }),
    "cpu-free",
  );
  assert.equal(select_engine({ engine: "hunyuan21-xpu" }), "hunyuan21-xpu",
    "Hunyuan3D 2.1 must stay local XPU");
  assert.equal(select_engine({ engine: "hunyuan-2.1" }), "hunyuan21-xpu");

  // 3. Cloud-leak pin: wantOnline without consent throws /consent required/.
  assert.throws(
    () => select_engine({ hasFace: true, extraCount: 0, consentOnline: false, wantOnline: true }),
    /consent required/,
  );
  assert.throws(
    () => select_engine({ consentOnline: false, engine: "online" }),
    /consent required/,
  );
  // Consent omitted entirely also blocks online.
  assert.throws(() => select_engine({ wantOnline: true }), /consent required/);

  // 4. Online allowed only with per-job consent.
  assert.equal(
    select_engine({ hasFace: true, extraCount: 0, consentOnline: true, wantOnline: true }),
    "online",
  );
  assert.equal(
    select_engine({ consentOnline: true, engine: "online" }),
    "online",
  );

  // 5. Python mirror parity (same decision + revalidation, no network).
  const py = python();
  const mirror = [
    "from engines import select_engine",
    "assert select_engine() == 'mock'",
    "assert select_engine(has_face=True, extra_count=0, consent_online=False) == 'mock'",
    "assert select_engine(consent_online=False, engine='cpu-free') == 'cpu-free'",
    "assert select_engine(engine='hunyuan21-xpu') == 'hunyuan21-xpu'",
    "assert select_engine(consent_online=True, want_online=True) == 'online'",
    "assert select_engine(consent_online=True, engine='online') == 'online'",
    "try:",
    "    select_engine(consent_online=False, want_online=True)",
    "    raise SystemExit('expected consent error (want_online)')",
    "except ValueError as e:",
    "    assert 'consent required' in str(e), str(e)",
    "try:",
    "    select_engine(consent_online=False, engine='online')",
    "    raise SystemExit('expected consent error (engine)')",
    "except ValueError as e:",
    "    assert 'consent required' in str(e), str(e)",
    "print('MIRROR_OK')",
  ];
  const m = spawnSync(py, ["-c", mirror.join("\n")], {
    encoding: "utf8",
    cwd: path.join(ROOT, "worker"),
  });
  assert.equal(m.status, 0, `python mirror failed: ${m.stderr}`);
  assert.ok(m.stdout.includes("MIRROR_OK"), `expected MIRROR_OK, got: ${m.stdout}`);

  // 6. Server consent gate: engine=online + consent!==true -> 400 consent required.
  const { app } = require("../server");
  const server = await new Promise((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  try {
    const port = server.address().port;
    const base = `http://127.0.0.1:${port}`;

    async function postJob({ engine, consentOnline }) {
      const form = new FormData();
      form.append(
        "fullBody",
        new Blob([Buffer.from("fake-image-bytes")], { type: "image/jpeg" }),
        "full.jpg",
      );
      if (engine !== undefined) form.append("engine", engine);
      if (consentOnline !== undefined) form.append("consentOnline", consentOnline);
      const res = await fetch(`${base}/api/jobs`, { method: "POST", body: form });
      let body = {};
      try {
        body = await res.json();
      } catch {
        body = {};
      }
      return { status: res.status, body };
    }

    // Online without consent -> blocked.
    let r = await postJob({ engine: "online" });
    assert.equal(r.status, 400, `expected 400 for online w/o consent, got ${r.status}`);
    assert.match(String(r.body.error || ""), /consent required/);

    // Online with explicit false consent -> blocked.
    r = await postJob({ engine: "online", consentOnline: "false" });
    assert.equal(r.status, 400, `expected 400 for online + false consent, got ${r.status}`);
    assert.match(String(r.body.error || ""), /consent required/);

    // Online with per-job consent -> allowed.
    r = await postJob({ engine: "online", consentOnline: "true" });
    assert.equal(r.status, 201, `expected 201 for online + consent, got ${r.status} ${JSON.stringify(r.body)}`);
    assert.equal(r.body.engine, "online");
    assert.equal(r.body.consentOnline, true);

    // Hunyuan3D 2.1 XPU stays local (no consent).
    r = await postJob({ engine: "hunyuan21-xpu" });
    assert.equal(r.status, 201, `expected 201 for hunyuan21-xpu, got ${r.status}`);
    assert.equal(r.body.engine, "hunyuan21-xpu");

    // Default (no engine) stays local mock.
    r = await postJob({});
    assert.equal(r.status, 201, `expected 201 for default engine, got ${r.status}`);
    assert.equal(r.body.engine, "mock");
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // 7. CLI respects the selector: cpu-free stub builds, online needs consent, bare run exits 2.
  const WORKER = path.join(ROOT, "worker", "make_figurine.py");
  const runWorker = (args) => spawnSync(py, [WORKER, ...args], { encoding: "utf8" });

  const cpuOut = path.join(ROOT, "data", "_test-eng-cpu.stl");
  if (fs.existsSync(cpuOut)) fs.rmSync(cpuOut, { force: true });
  let r = runWorker(["--mock", "--engine", "cpu-free", "--height", "10", "--out", cpuOut]);
  assert.equal(r.status, 0, `cpu-free mock build failed: ${r.stderr}`);
  assert.ok(fs.existsSync(cpuOut), "expected cpu-free STL to exist");

  const noConsentOut = path.join(ROOT, "data", "_test-eng-noconsent.stl");
  if (fs.existsSync(noConsentOut)) fs.rmSync(noConsentOut, { force: true });
  r = runWorker(["--mock", "--engine", "online", "--height", "10", "--out", noConsentOut]);
  assert.equal(r.status, 2, `expected exit 2 for online w/o consent, got ${r.status}`);
  assert.match(`${r.stderr || ""}`, /consent required/);
  assert.ok(!fs.existsSync(noConsentOut), "expected no STL when consent missing");

  const onlineOut = path.join(ROOT, "data", "_test-eng-online.stl");
  if (fs.existsSync(onlineOut)) fs.rmSync(onlineOut, { force: true });
  r = runWorker(["--mock", "--engine", "online", "--consent-online", "--height", "10", "--out", onlineOut]);
  assert.equal(r.status, 0, `online + consent build failed: ${r.stderr}`);
  assert.ok(fs.existsSync(onlineOut), "expected online+consent STL to exist");

  const bareOut = path.join(ROOT, "data", "_test-eng-bare.stl");
  if (fs.existsSync(bareOut)) fs.rmSync(bareOut, { force: true });
  r = runWorker(["--height", "10", "--out", bareOut]);
  assert.equal(r.status, 2, `expected exit 2 without --mock, got ${r.status}`);
  assert.match(`${r.stderr || ""}`, /no engine implemented/);
  assert.ok(!fs.existsSync(bareOut), "expected no STL without --mock");

  fs.rmSync(cpuOut, { force: true });
  fs.rmSync(noConsentOut, { force: true });
  fs.rmSync(onlineOut, { force: true });
  fs.rmSync(bareOut, { force: true });

  console.log("figurine-engine tests PASS");
}

main()
  .then(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  })
  .catch((err) => {
    console.error("figurine-engine tests FAIL", err);
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    process.exit(1);
  });
