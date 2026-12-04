"use strict";

// Engine selector — Node owns the decision, Python (worker/engines.py)
// mirrors this logic and revalidates. Default is local-only: an online
// engine needs per-job `consentOnline === true`, otherwise we throw and
// the caller must refuse with 400 / exit 2 (never leak photos to cloud).
//
// Engines:
// - "mock":     local placeholder geometry (default, no consent needed).
// - "cpu-free": local free CPU backend stub (TripoSR / Stable Fast 3D —
//               weights downloaded once, per-job timeout 20 min). Local,
//               so no consent needed.
// - "online":   paid/remote engine placeholder. Requires consent.

const ENGINES = ["mock", "cpu-free", "hunyuan-xpu", "hunyuan21-xpu", "online"];

// Free CPU backend note: weights are fetched once, each job times out.
const CPU_FREE_BACKENDS = ["TripoSR", "Stable Fast 3D (SF3D)"];
const CPU_FREE_TIMEOUT_MS = 20 * 60 * 1000;

const CONSENT_ERROR = "consent required for online engine";

function normalizeEngine(name) {
  if (name === undefined || name === null || name === "") return "mock";
  const n = String(name).trim().toLowerCase();
  if (n === "mock") return "mock";
  if (n === "cpu-free" || n === "cpufree" || n === "cpu_free" || n === "free") return "cpu-free";
  if (n === "hunyuan21-xpu" || n === "hunyuan-2.1" || n === "hy3d21-xpu") return "hunyuan21-xpu";
  if (n === "hunyuan-xpu" || n === "hunyuan" || n === "hy3d" || n === "hy3d-xpu") return "hunyuan-xpu";
  // TripoSR / Stable Fast 3D family aliases all mean the local cpu-free stub.
  if (
    n === "tripo" ||
    n === "triposr" ||
    n === "sf3d" ||
    n === "stable-fast-3d" ||
    n === "stable_fast_3d" ||
    n === "stablefast3d"
  ) {
    return "cpu-free";
  }
  if (n === "online" || n === "cloud" || n === "paid") return "online";
  return n;
}

const ONLINE_ENGINE = "online";

function isOnlineEngine(name) {
  return normalizeEngine(name) === ONLINE_ENGINE;
}

function requiresConsent(engine) {
  return isOnlineEngine(engine);
}

// hasFace / extraCount are accepted (face close-up + extra angles feed a
// future refine step) but do not change the engine today.
function select_engine(options) {
  const { hasFace = false, extraCount = 0, consentOnline = false, wantOnline = false, engine } =
    options || {};
  void hasFace;
  void extraCount;
  const wanted =
    engine !== undefined && engine !== null && engine !== ""
      ? normalizeEngine(engine)
      : wantOnline
        ? "online"
        : "mock";
  if (wanted === "online") {
    if (consentOnline !== true) {
      throw new Error(`${CONSENT_ERROR} (pass consentOnline=true per job)`);
    }
    return "online";
  }
  if (wanted === "cpu-free") return "cpu-free";
  if (wanted === "hunyuan-xpu") return "hunyuan-xpu";
  if (wanted === "hunyuan21-xpu") return "hunyuan21-xpu";
  if (wanted === "mock") return "mock";
  throw new Error(`unknown engine: ${engine}`);
}

function describeEngine(name) {
  const n = normalizeEngine(name);
  if (n === "online") return "online (remote, needs per-job consent)";
  if (n === "hunyuan-xpu") return "hunyuan-xpu (Intel Arc, local, 20-45min)";
  if (n === "hunyuan21-xpu") return "hunyuan21-xpu (Intel Arc, Hunyuan3D 2.1, local, 20-45min)";
  if (n === "cpu-free") {
    return `cpu-free (${CPU_FREE_BACKENDS.join(" / ")}, weights once, timeout 20min)`;
  }
  return "mock (local placeholder)";
}

module.exports = {
  ENGINES,
  ONLINE_ENGINE,
  CPU_FREE_BACKENDS,
  CPU_FREE_TIMEOUT_MS,
  CONSENT_ERROR,
  normalizeEngine,
  isOnlineEngine,
  requiresConsent,
  select_engine,
  describeEngine,
};
