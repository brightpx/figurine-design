// tests/run-parallel.js — run test files in parallel worker processes.
// Usage: node tests/run-parallel.js [--jobs N] [--timeout MS] <test-file...>
// Each file runs as `node <file>` with the repo root as cwd. Every suite in
// this repo binds random ports (listen(0)/start(0)) and uses a pid-scoped
// temp DATA_DIR, so files are safe to run side by side. Exit code is 0 only
// when every file passes before its timeout.
const { spawn } = require("node:child_process");
const os = require("node:os");
const path = require("node:path");

const ROOT = path.join(__dirname, "..");

function parseArgs(argv) {
  const out = { jobs: 0, timeout: 900000, files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--jobs" && i + 1 < argv.length) out.jobs = Math.max(1, Number(argv[++i]) | 0);
    else if (a === "--timeout" && i + 1 < argv.length) out.timeout = Math.max(1000, Number(argv[++i]) | 0);
    else if (a.startsWith("--")) throw new Error(`unknown flag ${a}`);
    else out.files.push(a);
  }
  if (!out.jobs) out.jobs = Math.max(1, Math.min(4, os.cpus().length));
  if (out.files.length === 0) throw new Error("no test files given");
  return out;
}

function runOne(file, timeoutMs) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(process.execPath, [file], { cwd: ROOT });
    let output = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch (_) {}
    }, timeoutMs);
    child.stdout.on("data", (d) => { output += d; });
    child.stderr.on("data", (d) => { output += d; });
    child.on("close", (code) => {
      clearTimeout(timer);
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      resolve({ file, ok: !timedOut && code === 0, code, secs, output, timedOut });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      resolve({ file, ok: false, code: -1, secs, output: output + String(err && err.stack || err), timedOut });
    });
  });
}

async function main() {
  const { jobs, timeout, files } = parseArgs(process.argv.slice(2));
  console.log(`run-parallel: ${files.length} files, ${jobs} jobs, timeout ${Math.round(timeout / 1000)}s each`);
  const results = new Array(files.length);
  let next = 0;
  async function worker() {
    while (next < files.length) {
      const idx = next++;
      const r = await runOne(files[idx], timeout);
      results[idx] = r;
      const tag = r.ok ? "PASS" : (r.timedOut ? "TIMEOUT" : `FAIL(${r.code})`);
      console.log(`### ${tag} ${r.file} (${r.secs}s)`);
      if (!r.ok) {
        const tail = r.output.trim().split(/\r?\n/).slice(-25).join("\n");
        console.log(`--- output tail: ${r.file} ---\n${tail}\n--- end ---`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(jobs, files.length) }, worker));
  const failed = results.filter((r) => !r.ok);
  console.log(`\nrun-parallel: ${results.length - failed.length}/${results.length} passed`);
  const slowest = [...results].sort((a, b) => Number(b.secs) - Number(a.secs)).slice(0, 10);
  console.log("slowest files:");
  for (const r of slowest) console.log(`  ${r.secs}s  ${r.file}`);
  if (failed.length > 0) {
    console.log("failed files:");
    for (const r of failed) console.log(`  ${r.file}`);
    process.exitCode = 1;
  }
}

try {
  main().catch((err) => { console.error(err && err.stack || err); process.exitCode = 1; });
} catch (err) {
  console.error(err && err.message || err);
  process.exit(1);
}
