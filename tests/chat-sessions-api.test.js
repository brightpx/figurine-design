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
      ["createdAt", "id", "messageCount", "owner", "title", "updatedAt"]);
    assert.equal(list[0].id, s1.id);
    assert.equal(list[0].messageCount, 0);
    assert.equal(list[0].owner, "", "owner defaults to empty string when not provided");

    // POST accepts an explicit title.
    const s2 = await (await request("POST", "/api/chats", { title: "เธเธญเธเธเธฑเธ" })).json();
    assert.notEqual(s2.id, s1.id);
    assert.equal(s2.title, "เธเธญเธเธเธฑเธ");
    assert.equal(s2.owner, "");

    // POST accepts an owner (self-selected profile) and normalizes it.
    const a1 = await (await request("POST", "/api/chats", { title: "A room", owner: "  Alice  " })).json();
    assert.equal(a1.owner, "Alice", "owner must be trimmed");
    const longOwner = "x".repeat(60);
    const aLong = await (await request("POST", "/api/chats", { owner: longOwner })).json();
    assert.equal(aLong.owner.length, 40, "owner must be truncated to 40 chars");
    assert.equal(aLong.owner, "x".repeat(40));

    // GET /api/chats?owner filters strictly: a profile sees ONLY its own sessions
    // (no other profiles, no ownerless legacy leakage). s1,s2 are ownerless legacy; a1/aLong belong to Alice.
    const listA = await (await request("GET", "/api/chats?owner=Alice")).json();
    assert.ok(listA.some((s) => s.id === a1.id), "owner=A list includes Alice session");
    assert.ok(!listA.some((s) => s.id === s1.id), "owner=A must NOT include legacy unassigned");
    assert.ok(!listA.some((s) => s.id === s2.id), "owner=A must NOT include legacy unassigned (s2)");
    // Create a session for a different owner B.
    const b1 = await (await request("POST", "/api/chats", { owner: "Bob" })).json();
    assert.equal(b1.owner, "Bob");
    const listA2 = await (await request("GET", "/api/chats?owner=Alice")).json();
    assert.ok(!listA2.some((s) => s.id === b1.id), "owner=A must exclude Bob session");
    assert.ok(!listA2.some((s) => s.id === s1.id), "owner=A must NOT include legacy unassigned");
    const listB = await (await request("GET", "/api/chats?owner=Bob")).json();
    assert.ok(listB.some((s) => s.id === b1.id), "owner=B includes Bob session");
    assert.ok(!listB.some((s) => s.id === s1.id), "owner=B must NOT include legacy unassigned");
    assert.ok(!listB.some((s) => s.id === a1.id), "owner=B excludes Alice session");
    // No-param list returns everything (back-compat).
    const listAll = await (await request("GET", "/api/chats")).json();
    for (const id of [s1.id, s2.id, a1.id, aLong.id, b1.id]) {
      assert.ok(listAll.some((s) => s.id === id), "no-param list must include " + id);
    }
    // Empty owner param returns ONLY ownerless sessions.
    const listEmpty = await (await request("GET", "/api/chats?owner=")).json();
    assert.ok(listEmpty.some((s) => s.id === s1.id), "owner='' includes legacy unassigned");
    assert.ok(listEmpty.some((s) => s.id === s2.id), "owner='' includes legacy unassigned s2");
    assert.ok(!listEmpty.some((s) => s.id === a1.id), "owner='' excludes Alice session");
    assert.ok(!listEmpty.some((s) => s.id === b1.id), "owner='' excludes Bob session");

    // PUT replaces messages and keeps the existing title when omitted.
    await sleep(15);
    const messages = [
      { role: "user", text: "เธชเธงเธฑเธชเธ”เธต", jobId: null },
      { role: "assistant", text: "เธซเธงเธฑเธ”เธ”เธต", jobId: null },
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
      { messages, title: "เธเธทเนเธญเนเธซเธกเน" })).json();
    assert.equal(retitled.title, "เธเธทเนเธญเนเธซเธกเน");

    // PUT must IGNORE owner changes (owner is immutable after creation).
    const ownerBefore = (await (await request("GET", "/api/chats/" + a1.id)).json()).owner;
    assert.equal(ownerBefore, "Alice");
    const hacked = await (await request("PUT", "/api/chats/" + a1.id,
      { messages: [], title: "A room", owner: "Mallory" })).json();
    assert.equal(hacked.owner, "Alice", "PUT must not change owner");
    const ownerAfter = (await (await request("GET", "/api/chats/" + a1.id)).json()).owner;
    assert.equal(ownerAfter, "Alice", "stored owner must remain unchanged after PUT");

    // A later PUT without title must not reset it.
    const kept = await (await request("PUT", "/api/chats/" + s1.id, { messages })).json();
    assert.equal(kept.title, "เธเธทเนเธญเนเธซเธกเน");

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
