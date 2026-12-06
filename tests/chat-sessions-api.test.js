"use strict";

// Chat session CRUD API: server-persisted conversations used by the chat
// sidebar. Sessions live at data/chats/<uuid>.json, like data/<jobId>/job.json.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmp = path.join(os.tmpdir(), "fig-chat-sessions-" + process.pid);
process.env.DATA_DIR = path.join(tmp, "data");
fs.rmSync(tmp, { recursive: true, force: true });

const server = require("../server");

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_TITLE = "แชทใหม่";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const listener = server.app.listen(0, "127.0.0.1");
  await new Promise((r) => listener.once("listening", r));
  const base = `http://127.0.0.1:${listener.address().port}`;
  const request = (method, url, body) => fetch(base + url, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  try {
    // Empty store.
    assert.deepEqual(await (await request("GET", "/api/chats")).json(), []);

    // POST creates a 201 session with the default title.
    const createdRes = await request("POST", "/api/chats", {});
    assert.equal(createdRes.status, 201, "POST /api/chats must answer 201");
    const s1 = await createdRes.json();
    assert.match(s1.id, UUID_RE, "session id must be a UUID");
    assert.equal(s1.title, DEFAULT_TITLE);
    assert.deepEqual(s1.messages, []);
    assert.equal(s1.createdAt, s1.updatedAt, "a fresh session has equal timestamps");

    // List summaries carry messageCount but not the messages themselves.
    let list = await (await request("GET", "/api/chats")).json();
    assert.equal(list.length, 1);
    assert.deepEqual(Object.keys(list[0]).sort(),
      ["createdAt", "id", "messageCount", "title", "updatedAt"]);
    assert.equal(list[0].id, s1.id);
    assert.equal(list[0].messageCount, 0);

    // POST accepts an explicit title.
    const s2 = await (await request("POST", "/api/chats", { title: "ของฉัน" })).json();
    assert.notEqual(s2.id, s1.id);
    assert.equal(s2.title, "ของฉัน");

    // PUT replaces messages and keeps the existing title when omitted.
    await sleep(15);
    const messages = [
      { role: "user", text: "สวัสดี", jobId: null },
      { role: "assistant", text: "หวัดดี", jobId: null },
    ];
    const putRes = await request("PUT", "/api/chats/" + s1.id, { messages });
    assert.equal(putRes.status, 200);
    const saved = await putRes.json();
    assert.deepEqual(saved.messages, messages);
    assert.equal(saved.title, DEFAULT_TITLE, "PUT without title keeps the existing title");
    assert.equal(saved.createdAt, s1.createdAt);
    assert.ok(Date.parse(saved.updatedAt) > Date.parse(s1.updatedAt),
      "PUT must bump updatedAt");

    const fetched = await (await request("GET", "/api/chats/" + s1.id)).json();
    assert.deepEqual(fetched.messages, messages, "GET returns the stored messages");

    // PUT with a title updates it.
    const retitled = await (await request("PUT", "/api/chats/" + s1.id,
      { messages, title: "ชื่อใหม่" })).json();
    assert.equal(retitled.title, "ชื่อใหม่");

    // A later PUT without title must not reset it.
    const kept = await (await request("PUT", "/api/chats/" + s1.id, { messages })).json();
    assert.equal(kept.title, "ชื่อใหม่");

    // List order follows updatedAt desc.
    await sleep(15);
    const s3 = await (await request("POST", "/api/chats", {})).json();
    await sleep(15);
    await request("PUT", "/api/chats/" + s2.id, { messages: [] });
    list = await (await request("GET", "/api/chats")).json();
    const order = list.map((s) => s.id);
    assert.equal(order[0], s2.id, "most recently updated session sorts first");
    assert.ok(order.indexOf(s3.id) < order.indexOf(s1.id),
      "older sessions keep their relative recency order");

    // Long histories (thumbnails) exceed express.json's 100kb default.
    const bigText = "x".repeat(300 * 1024);
    const bigRes = await request("PUT", "/api/chats/" + s3.id, {
      messages: [{ role: "user", text: bigText, jobId: null }],
    });
    assert.equal(bigRes.status, 200, "10mb JSON limit must accept large histories");
    const big = await (await request("GET", "/api/chats/" + s3.id)).json();
    assert.equal(big.messages[0].text.length, bigText.length);

    // Traversal-looking ids are rejected before touching the filesystem.
    for (const method of ["GET", "DELETE"]) {
      const res = await request(method, "/api/chats/..%2Fevil");
      assert.equal(res.status, 400, `${method} traversal id must be 400`);
      assert.deepEqual(await res.json(), { error: "invalid id" });
    }
    const traversalPut = await request("PUT", "/api/chats/..%2Fevil", { messages: [] });
    assert.equal(traversalPut.status, 400, "PUT traversal id must be 400");
    assert.deepEqual(await traversalPut.json(), { error: "invalid id" });

    // Unknown (but well-formed) ids are 404.
    const unknown = "123e4567-e89b-12d3-a456-426614174000";
    for (const [method, body] of [["GET"], ["PUT", { messages: [] }], ["DELETE"]]) {
      const res = await request(method, "/api/chats/" + unknown, body);
      assert.equal(res.status, 404, `${method} unknown id must be 404`);
    }

    // PUT validates the messages shape.
    const badBody = await request("PUT", "/api/chats/" + s1.id, { messages: "nope" });
    assert.equal(badBody.status, 400);
    assert.deepEqual(await badBody.json(), { error: "messages must be an array" });

    // DELETE removes the session and it disappears from list + GET.
    const delRes = await request("DELETE", "/api/chats/" + s1.id);
    assert.equal(delRes.status, 200);
    assert.deepEqual(await delRes.json(), { deleted: true, id: s1.id });
    assert.equal((await request("GET", "/api/chats/" + s1.id)).status, 404);
    assert.equal((await request("DELETE", "/api/chats/" + s1.id)).status, 404);
    list = await (await request("GET", "/api/chats")).json();
    assert.ok(!list.some((s) => s.id === s1.id));

    // Persisted as one JSON file per session, with no temp files left behind.
    const chatDir = path.join(process.env.DATA_DIR, "chats");
    const files = fs.readdirSync(chatDir);
    assert.ok(files.includes(s2.id + ".json"), "session must persist under data/chats/<id>.json");
    assert.ok(!files.some((f) => f.endsWith(".tmp")), "atomic writes must not leave temp files");
    const onDisk = JSON.parse(fs.readFileSync(path.join(chatDir, s2.id + ".json"), "utf8"));
    const s2now = await (await request("GET", "/api/chats/" + s2.id)).json();
    assert.deepEqual(onDisk, s2now, "disk record must match the API record");

    console.log("figurine-chat-sessions-api tests PASS");
  } finally {
    await new Promise((r) => listener.close(r));
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
