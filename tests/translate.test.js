// tests/translate.test.js — Thai prompt translation endpoint
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");

process.env.DATA_DIR = path.join(os.tmpdir(), "figurine-translate-test-" + process.pid);
process.env.TRANSLATE_MOCK = "astronaut";
assert.ok(require("node:fs").readFileSync(path.join(__dirname, "..", "server.js"), "utf8")
  .includes("api.mymemory.translated.net"),
  "translation must try the more accurate MyMemory service before Google");

const origFetch = global.fetch;
global.fetch = async (url, init) => {
  if (String(url).includes("translate.googleapis.com")) {
    return new Response(JSON.stringify([[[["astronaut", "นักบินอวกาศ", null, null, 3]]]], null, "th", null, null, null, []), {
      status: 200, headers: { "Content-Type": "application/json" },
    });
  }
  return origFetch(url, init);
};

const server = require("../server");

async function main() {
  const listener = server.start(0);
  await new Promise((resolve) => listener.once("listening", resolve));
  const base = `http://127.0.0.1:${listener.address().port}`;

  const bad = await fetch(base + "/api/translate", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "" }),
  });
  assert.equal(bad.status, 400, await bad.text());

  const res = await fetch(base + "/api/translate", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "นักบินอวกาศ" }),
  });
  const text = await res.text();
  assert.equal(res.status, 200, text);
  const body = JSON.parse(text);
  assert.equal(body.text, "astronaut");

  // Long text: MyMemory rejects queries over 500 chars with the literal text
  // "MAX ALLOWED QUERY : 500 CHARS". The endpoint must chunk instead of
  // returning that error string as the translation.
  process.env.TRANSLATE_MOCK = "ECHO500";
  const longText = Array.from({ length: 1200 }, (_, i) => String.fromCharCode(0x0e01 + (i % 40))).join("");
  const longRes = await fetch(base + "/api/translate", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: longText }),
  });
  const longBody = await longRes.json();
  assert.equal(longRes.status, 200, JSON.stringify(longBody).slice(0, 200));
  assert.equal(longBody.text, longText, "long text must be chunk-translated intact");
  assert.notEqual(longBody.text, "MAX ALLOWED QUERY : 500 CHARS");
  process.env.TRANSLATE_MOCK = "astronaut";

  // Server cache: identical text must not burn provider quota twice.
  process.env.TRANSLATE_MOCK = "cache-first";
  const cacheText = "ข้อความทดสอบแคชการแปล";
  const cacheReq = () => fetch(base + "/api/translate", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: cacheText }),
  }).then((r) => r.json());
  const c1 = await cacheReq();
  assert.equal(c1.text, "cache-first");
  process.env.TRANSLATE_MOCK = "cache-second";
  const c2 = await cacheReq();
  assert.equal(c2.text, "cache-first", "identical text must be served from server cache");
  process.env.TRANSLATE_MOCK = "astronaut";

  await new Promise((resolve) => listener.close(resolve));
  listener.stopRunner();
  console.log("figurine-translate tests PASS");
}

main().catch((err) => { console.error(err); process.exit(1); });
