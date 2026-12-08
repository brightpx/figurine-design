const assert = require("node:assert/strict");
const comfy = require("../comfy");
const err = comfy.extractHistoryError({
  status: { status_str: "error", messages: [["execution_error", {
    node_id: "45", node_type: "CLIPTextEncode",
    exception_message: "XPU out of memory", traceback: "Traceback ...",
  }]] },
});
assert.equal(err.message, "XPU out of memory");
assert.match(err.detail, /Traceback/);
const clean = comfy.extractHistoryError({ status: { status_str: "success" } });
assert.equal(clean, null);
// An interrupted prompt (global /interrupt with no exception payload) must
// surface a human-readable message instead of the raw "error" status string.
const interrupted = comfy.extractHistoryError({
  status: {
    status_str: "error", completed: false,
    messages: [
      ["execution_start", { prompt_id: "p1" }],
      ["execution_interrupted", { prompt_id: "p1", node_id: "5", node_type: "TextEncodeQwenImage21" }],
    ],
  },
});
assert.ok(interrupted && !/^\s*error\s*$/i.test(interrupted.message),
  `interrupted prompts must not report bare "error"; got ${interrupted && interrupted.message}`);
assert.match(interrupted.message, /ขัดจังหวะ/);
console.log("figurine-comfy-history-error tests PASS");
