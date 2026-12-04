const assert = require("node:assert/strict");
const path = require("node:path");
process.env.DATA_DIR = path.join(require("node:os").tmpdir(), "fig-chat-route-" + process.pid);
const server = require("../server");
async function main() {
  const listener = server.start(0);
  await new Promise((r) => listener.once("listening", r));
  const base = `http://127.0.0.1:${listener.address().port}`;
  const chat = await fetch(base + "/chat");
  assert.equal(chat.status, 200);
  const html = await chat.text();
  assert.ok(html.includes('id="chatApp"') && html.includes('id="chatComposer"'));
  assert.ok(html.includes("/chat-context.js") && html.includes("/chat.js"));
  const index = await (await fetch(base + "/")).text();
  assert.ok(/matchMedia\(.*max-width:\s*767px/.test(index), "phone must redirect to chat");
  await new Promise((r) => listener.close(r));
  listener.stopRunner();
  console.log("figurine-chat-route tests PASS");
}
main().catch((e) => { console.error(e); process.exit(1); });
