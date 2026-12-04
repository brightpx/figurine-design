// tests/cloudflare-doc.test.js — README must document the Cloudflare Tunnel setup
const assert = require("node:assert/strict");
const doc = require("node:fs").readFileSync("README.md", "utf8");

for (const s of ["cloudflared tunnel create", "cloudflared tunnel run", "hostname:", "http://localhost:3000", "figurine.example.com", "ใครได้ลิงก์"]) {
  assert.ok(doc.includes(s), `README must document ${s}`);
}

console.log("cloudflare-doc tests PASS");
