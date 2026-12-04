// tests/comfy-error.test.js — ComfyUI validation errors surface their body
const assert = require("node:assert/strict");
const http = require("node:http");

async function main() {
  const server = http.createServer((req, res) => {
    if (req.url.startsWith("/system_stats")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end('{}');
    }
    if (req.url === "/prompt") {
      res.writeHead(400, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: { type: "prompt_no_outputs", message: "Prompt has no outputs" } }));
    }
    res.writeHead(404); res.end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  process.env.COMFY_URL = `http://127.0.0.1:${server.address().port}`;
  const comfy = require("../comfy");
  let err = null;
  try {
    await comfy.generate({ workflow: { 1: { class_type: "SaveImage", inputs: { images: [] } } } },
      { prompt: "x" });
  } catch (e) { err = e; }
  await new Promise((r) => server.close(r));
  assert.ok(err, "generate must reject a 400 from ComfyUI");
  assert.match(err.message, /prompt_no_outputs/, "error must include ComfyUI's response body");
  console.log("figurine-comfy-error tests PASS");
}
main().catch((e) => { console.error(e); process.exit(1); });
