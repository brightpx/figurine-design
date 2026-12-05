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
console.log("figurine-comfy-history-error tests PASS");
