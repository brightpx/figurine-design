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
const jobs = require("../jobs");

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
      ["activeJobs", "createdAt", "id", "messageCount", "owner", "title", "updatedAt"]);
    assert.equal(list[0].id, s1.id);
    assert.equal(list[0].messageCount, 0);
    assert.equal(list[0].owner, "", "owner defaults to empty string when not provided");
    assert.deepEqual(list[0].activeJobs, [], "sessions without active jobs get an empty activeJobs array");

    // POST accepts an explicit title.
    const s2 = await (await request("POST", "/api/chats", { title: "ของฉัน" })).json();
    assert.notEqual(s2.id, s1.id);
    assert.equal(s2.title, "ของฉัน");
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
    assert.equal(kept.title, "ชื่อใหม่");

    // List order follows createdAt desc (newest-CREATED first); a PUT that
    // only bumps updatedAt must NOT reorder the list.
    await sleep(15);
    const s3 = await (await request("POST", "/api/chats", {})).json();
    await sleep(15);
    const o1 = await (await request("POST", "/api/chats", {})).json();
    await sleep(15);
    const o2 = await (await request("POST", "/api/chats", {})).json();
    await sleep(15);
    const o3 = await (await request("POST", "/api/chats", {})).json();
    await sleep(15);
    // Bump the OLDEST-created session's updatedAt to newest; order must hold.
    await request("PUT", "/api/chats/" + o1.id, { messages: [] });
    list = await (await request("GET", "/api/chats")).json();
    const order = list.map((s) => s.id);
    assert.equal(order[0], o3.id, "newest-created session sorts first");
    assert.ok(order.indexOf(o3.id) < order.indexOf(o2.id),
      "createdAt desc: o3 before o2");
    assert.ok(order.indexOf(o2.id) < order.indexOf(o1.id),
      "createdAt desc holds even after PUT bumps the oldest session's updatedAt");
    assert.ok(order.indexOf(s3.id) < order.indexOf(s1.id),
      "older sessions keep their relative creation order");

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

    // --- POST /api/chats/claim-owner: carry history on profile rename -------
    // Sessions across owners; snapshot records before claiming.
    const cOld1 = await (await request("POST", "/api/chats", { title: "Old A", owner: "Old" })).json();
    await request("PUT", "/api/chats/" + cOld1.id,
      { messages: [{ role: "user", text: "สวัสดี", jobId: null }], title: "Old A" });
    const cOld2 = await (await request("POST", "/api/chats", { title: "Old B", owner: "Old" })).json();
    const cNew = await (await request("POST", "/api/chats", { title: "New", owner: "New" })).json();
    const cOther = await (await request("POST", "/api/chats", { title: "Other", owner: "Other" })).json();
    const cOwnerless = await (await request("POST", "/api/chats", { title: "Legacy", owner: "" })).json();
    const claimIds = [cOld1.id, cOld2.id, cNew.id, cOther.id, cOwnerless.id];
    const beforeClaim = {};
    for (const id of claimIds) beforeClaim[id] = await (await request("GET", "/api/chats/" + id)).json();

    // whitespace-padded from/to are normalized; only matching-owner sessions move.
    const claimRes = await request("POST", "/api/chats/claim-owner", { from: "  Old  ", to: "  New  " });
    assert.equal(claimRes.status, 200);
    assert.deepEqual(await claimRes.json(), { moved: 2, from: "Old", to: "New" },
      "claim-owner echoes normalized from/to and the moved count");

    // matching sessions: owner moves; everything else identical incl. updatedAt.
    const afterOld1 = await (await request("GET", "/api/chats/" + cOld1.id)).json();
    assert.equal(afterOld1.owner, "New");
    assert.deepEqual(Object.assign({}, afterOld1, { owner: "Old" }), beforeClaim[cOld1.id],
      "a moved session is otherwise byte-identical incl. updatedAt");
    const afterOld2 = await (await request("GET", "/api/chats/" + cOld2.id)).json();
    assert.equal(afterOld2.owner, "New");
    assert.deepEqual(Object.assign({}, afterOld2, { owner: "Old" }), beforeClaim[cOld2.id],
      "a second moved session is otherwise identical incl. updatedAt");

    // non-matching sessions are untouched.
    for (const id of [cNew.id, cOther.id, cOwnerless.id]) {
      assert.deepEqual(await (await request("GET", "/api/chats/" + id)).json(), beforeClaim[id],
        id + " must be untouched when its owner does not match");
    }

    // old profile emptied; new profile gained exactly the moved sessions.
    assert.equal((await (await request("GET", "/api/chats?owner=Old")).json()).length, 0);
    const newList = await (await request("GET", "/api/chats?owner=New")).json();
    assert.deepEqual(newList.map((s) => s.id).sort(), [cNew.id, cOld1.id, cOld2.id].sort());

    // from===to (after normalization) moves nothing.
    const selfClaim = await request("POST", "/api/chats/claim-owner", { from: "New", to: "  New  " });
    assert.equal(selfClaim.status, 200);
    assert.deepEqual(await selfClaim.json(), { moved: 0, from: "New", to: "New" });
    assert.deepEqual(await (await request("GET", "/api/chats/" + cOld1.id)).json(), afterOld1,
      "from===to must not modify any session");

    // --- PUT title-only rename ---------------------------------------------
    const rn = await (await request("POST", "/api/chats", { title: "Before", owner: "Ren" })).json();
    await request("PUT", "/api/chats/" + rn.id,
      { messages: [{ role: "user", text: "keep me", jobId: null }] });
    const beforeRename = await (await request("GET", "/api/chats/" + rn.id)).json();
    await sleep(15);
    const titleOnly = await request("PUT", "/api/chats/" + rn.id, { title: "  After  " });
    assert.equal(titleOnly.status, 200);
    const renamed = await titleOnly.json();
    assert.equal(renamed.title, "After", "title-only PUT trims the title");
    assert.deepEqual(renamed.messages, beforeRename.messages, "title-only PUT preserves messages");
    assert.equal(renamed.owner, beforeRename.owner, "title-only PUT preserves owner");
    assert.equal(renamed.createdAt, beforeRename.createdAt, "title-only PUT preserves createdAt");
    assert.ok(Date.parse(renamed.updatedAt) > Date.parse(beforeRename.updatedAt),
      "title-only PUT bumps updatedAt");
    assert.deepEqual(await (await request("GET", "/api/chats/" + rn.id)).json(), renamed,
      "renamed record is persisted");

    // unknown id with title-only body is 404.
    const unknownRename = await request("PUT", "/api/chats/123e4567-e89b-12d3-a456-426614174000",
      { title: "nope" });
    assert.equal(unknownRename.status, 404);

    // messages, when present, must still be an array.
    const badMessages = await request("PUT", "/api/chats/" + rn.id, { messages: "nope" });
    assert.equal(badMessages.status, 400);
    assert.deepEqual(await badMessages.json(), { error: "messages must be an array" });
    const badMessagesWithTitle = await request("PUT", "/api/chats/" + rn.id,
      { title: "x", messages: { nope: true } });
    assert.equal(badMessagesWithTitle.status, 400, "a present non-array messages must be 400");

    // --- Empty-overwrite guard (stale-tab data-loss protection) -----------
    // No legitimate client flow empties a session with history (no
    // delete-messages feature); an empty full-replace PUT over non-empty
    // stored history is always a stale snapshot and must be refused.

    // 1) create session, PUT messages + custom title -> assert stored.
    const eg = await (await request("POST", "/api/chats", { title: "Guard me" })).json();
    const egMessages = [
      { role: "user", text: "สวัสดี", jobId: null },
      { role: "assistant", text: "หวัดดี", jobId: null },
    ];
    const egCustomTitle = "แชทสำคัญ";
    const egPutRes = await request("PUT", "/api/chats/" + eg.id,
      { messages: egMessages, title: egCustomTitle });
    assert.equal(egPutRes.status, 200);
    const egStored = await egPutRes.json();
    assert.deepEqual(egStored.messages, egMessages, "PUT stores messages");
    assert.equal(egStored.title, egCustomTitle, "PUT stores custom title");
    assert.deepEqual(await (await request("GET", "/api/chats/" + eg.id)).json(), egStored,
      "stored session is persisted");

    // snapshot disk record + updatedAt before the stale empty PUT.
    const egFile = path.join(process.env.DATA_DIR, "chats", eg.id + ".json");
    const egDiskBefore = fs.readFileSync(egFile, "utf8");
    const egUpdatedAt = egStored.updatedAt;

    // 2) empty full-replace over non-empty history is refused, nothing persisted.
    await sleep(15); // would bump updatedAt if the empty write were persisted
    const stale = await request("PUT", "/api/chats/" + eg.id, { messages: [], title: "แชทใหม่" });
    assert.equal(stale.status, 200, "refused empty overwrite still answers 200");
    const staleBody = await stale.json();
    assert.deepEqual(staleBody.messages, egMessages, "refused PUT returns stored messages");
    assert.equal(staleBody.title, egCustomTitle, "refused PUT returns stored title");
    assert.equal(staleBody.updatedAt, egUpdatedAt, "refused PUT does not bump updatedAt");
    const egAfter = await (await request("GET", "/api/chats/" + eg.id)).json();
    assert.deepEqual(egAfter.messages, egMessages, "GET shows original messages preserved");
    assert.equal(egAfter.title, egCustomTitle, "GET shows custom title preserved");
    assert.equal(egAfter.updatedAt, egUpdatedAt, "GET shows updatedAt unchanged");
    assert.equal(fs.readFileSync(egFile, "utf8"), egDiskBefore, "nothing persisted on refusal");

    // 3) empty full-replace over a still-empty session remains a normal save.
    const empty = await (await request("POST", "/api/chats", { title: "Empty room" })).json();
    const emptyBefore = await (await request("GET", "/api/chats/" + empty.id)).json();
    await sleep(15);
    const emptyPutRes = await request("PUT", "/api/chats/" + empty.id, { messages: [] });
    assert.equal(emptyPutRes.status, 200, "empty over empty must succeed");
    const emptySaved = await emptyPutRes.json();
    assert.deepEqual(emptySaved.messages, [], "session remains empty");
    assert.ok(Date.parse(emptySaved.updatedAt) > Date.parse(emptyBefore.updatedAt),
      "empty over empty is a normal save and bumps updatedAt");
    assert.deepEqual((await (await request("GET", "/api/chats/" + empty.id)).json()).messages, []);

    // 4) title-only PUT (rename) on a non-empty session still works, preserves messages.
    const renamedRes = await request("PUT", "/api/chats/" + eg.id, { title: "ชื่อใหม่" });
    assert.equal(renamedRes.status, 200);
    const egRenamed = await renamedRes.json();
    assert.equal(egRenamed.title, "ชื่อใหม่");
    assert.deepEqual(egRenamed.messages, egMessages, "title-only rename preserves messages");
    assert.deepEqual((await (await request("GET", "/api/chats/" + eg.id)).json()).messages, egMessages);

    // 5) normal non-empty PUT still replaces messages.
    const replacement = [{ role: "user", text: "replacement", jobId: null }];
    const replacedRes = await request("PUT", "/api/chats/" + eg.id, { messages: replacement });
    assert.equal(replacedRes.status, 200);
    assert.deepEqual((await replacedRes.json()).messages, replacement, "non-empty PUT replaces messages");
    assert.deepEqual((await (await request("GET", "/api/chats/" + eg.id)).json()).messages, replacement);

    // --- Cross-session queue visibility: activeJobs on summaries ------------
    // Jobs carry no sessionId; the mapping goes through session messages' jobIds.
    const qOwner = "QueueOwner";
    const qs = await (await request("POST", "/api/chats", { title: "Queued session", owner: qOwner })).json();
    const mkJob = (name) => jobs.createJob({ fullBodyPath: name + ".png", kind: "image", preset: "krea2-turbo" });
    const j1 = mkJob("q1");
    await sleep(5);
    const j2 = mkJob("q2");
    await sleep(5);
    const j3 = mkJob("q3");
    // finished jobs referenced by messages must NOT appear in activeJobs
    const jDone = mkJob("qdone");
    jobs.setStatus(jDone.id, "done", "finished");
    // 1 running + 2 queued
    jobs.setStatus(j1.id, "running", "start");
    const putJobs = await request("PUT", "/api/chats/" + qs.id, {
      messages: [
        { role: "assistant", text: "one", jobId: j1.id, status: "running" },
        { role: "assistant", text: "two", jobId: j2.id, status: "queued" },
        { role: "assistant", text: "three", jobId: j3.id, status: "queued" },
        { role: "assistant", text: "four", jobId: jDone.id, status: "done" },
        { role: "assistant", text: "no job", jobId: null },
        { role: "user", text: "hi" },
      ],
    });
    assert.equal(putJobs.status, 200);

    const checkActiveJobs = async (url, label) => {
      const res = await request("GET", url);
      assert.equal(res.status, 200, label + ": 200");
      const list = await res.json();
      const session = list.find((s) => s.id === qs.id);
      assert.ok(session, label + ": session listed");
      const active = session.activeJobs;
      assert.ok(Array.isArray(active), label + ": activeJobs is an array");
      assert.equal(active.length, 3, label + ": 1 running + 2 queued, finished/unknown jobs excluded");
      // sorted by job createdAt ascending
      assert.deepEqual(active.map((a) => a.jobId), [j1.id, j2.id, j3.id], label + ": sorted by job createdAt ascending");
      // entry shape
      for (const entry of active) {
        assert.deepEqual(Object.keys(entry).sort(), ["jobId", "preset", "queue", "status"], label + ": entry keys");
        assert.equal(entry.preset, "krea2-turbo", label + ": preset carried");
        assert.deepEqual(Object.keys(entry.queue).sort(), ["position", "queued", "remaining", "running"], label + ": queue keys");
      }
      const [running, q1, q2] = active;
      assert.equal(running.status, "running", label + ": running status");
      assert.equal(running.queue.position, null, label + ": running job has null position");
      assert.equal(running.queue.remaining, 0, label + ": running job remaining 0");
      assert.equal(q1.status, "queued", label + ": first queued status");
      assert.equal(q1.queue.position, 1, label + ": first queued position 1");
      // seed 1 running + 2 queued -> queued jobs' remaining = jobs ahead incl. running: 1 then 2
      assert.equal(q1.queue.remaining, 1, label + ": first queued remaining = 1 (running job ahead)");
      assert.equal(q1.queue.queued, 2, label + ": queued count");
      assert.equal(q1.queue.running, 1, label + ": running count");
      assert.equal(q2.queue.position, 2, label + ": second queued position 2");
      assert.equal(q2.queue.remaining, 2, label + ": second queued remaining = 2 (1 queued + 1 running ahead)");
      // other sessions unaffected
      for (const other of list) {
        if (other.id === qs.id) continue;
        assert.deepEqual(other.activeJobs, [], label + ": other session " + other.id + " has empty activeJobs");
      }
    };
    // unfiltered list
    await checkActiveJobs("/api/chats", "unfiltered");
    // filtered by owner
    await checkActiveJobs("/api/chats?owner=" + encodeURIComponent(qOwner), "owner-filtered");
    // other-owner filter excludes this session entirely; its own sessions stay clean
    const otherOwnerList = await (await request("GET", "/api/chats?owner=" + encodeURIComponent("Someone Else"))).json();
    assert.ok(!otherOwnerList.some((s) => s.id === qs.id), "other-owner filtered list excludes the queued session");
    for (const other of otherOwnerList) assert.deepEqual(other.activeJobs, [], "other-owner sessions unaffected");

    // stats-once: queue stats snapshot computed once per GET /api/chats request
    // (not recomputed per active job), output unchanged.
    const origQueueStats = jobs.queueStats;
    let queueStatsCalls = 0;
    jobs.queueStats = function (...args) { queueStatsCalls++; return origQueueStats.apply(this, args); };
    try {
      const spyRes = await request("GET", "/api/chats?owner=" + encodeURIComponent(qOwner));
      assert.equal(spyRes.status, 200);
      const spyList = await spyRes.json();
      assert.equal(spyList.find((s) => s.id === qs.id).activeJobs.length, 3, "spy request still enriches activeJobs");
      assert.equal(queueStatsCalls, 1, "jobs.queueStats computed once per GET /api/chats request");
    } finally {
      jobs.queueStats = origQueueStats;
    }

    // completing all jobs returns to empty activeJobs
    jobs.setStatus(j1.id, "done", "x");
    jobs.setStatus(j2.id, "done", "x");
    jobs.setStatus(j3.id, "done", "x");
    const drained = await (await request("GET", "/api/chats?owner=" + encodeURIComponent(qOwner))).json();
    assert.deepEqual(drained.find((s) => s.id === qs.id).activeJobs, [], "empty activeJobs when no queued/running jobs");

    console.log("figurine-chat-sessions-api tests PASS");
  } finally {
    await new Promise((r) => listener.close(r));
  }
}

main().catch((e) => { console.error(e); process.exitCode = 1; });
