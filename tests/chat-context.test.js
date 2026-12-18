// tests/chat-context.test.js โ€” pure context assembly, job reconciliation and preset grouping
const assert = require("node:assert/strict");
const C = require("../public/chat-context");

const msgs = [
  { role: "user", type: "text", text: "a cat astronaut" },
  { role: "assistant", type: "image", imageUrl: "/api/jobs/j1/image", jobId: "j1", status: "done" },
  { role: "user", type: "text", text: "make the suit blue" },
];
let c = C.buildContext(msgs, "flux2-klein-4b-edit", 1024);
assert.equal(c.inputImage, "/api/jobs/j1/image");
assert.match(c.prompt, /make the suit blue/);
assert.equal(c.resolution, 1024);
c = C.buildContext(msgs, "krea2-turbo", 512);
assert.equal(c.inputImage, null, "text-to-image must not attach the remembered image");
assert.equal(c.resolution, 512);
const jobs = { j1: { id: "j1", status: "running", log: ["gen 40%"] } };
assert.equal(C.reconcileJobs(msgs, jobs)[1].status, "running");
assert.equal(C.reconcileJobs(msgs, { j1: { status: "done" } })[1].status, "done");
const groups = C.groupPresets([
  { id: "x", name: "Pro 2 Image", category: "create-images", mediaType: "image", unsupported: false },
  { id: "y", name: "Video", category: "create-videos", mediaType: "video", unsupported: false },
]);
assert.deepEqual(groups.map((g) => g.name), ["Image Gen"]);

// Extra pins from the task brief / controller ruling.
assert.deepEqual(groups[0].presets.map((p) => p.id), ["x"]);

const remembered = C.buildContext([
  { role: "user", type: "text", text: "first" },
  { role: "user", type: "image", imageUrl: "/uploads/old.png" },
  { role: "user", type: "image", imageUrl: "/uploads/fresh.png" },
  { role: "user", type: "text", text: "latest" },
], "flux2-klein-4b-edit", 768);
assert.equal(remembered.inputImage, "/uploads/fresh.png", "fresh attachment beats remembered image");
assert.equal(remembered.resolution, 768);

const windowed = C.buildContext([
  { role: "assistant", type: "text", text: "one" },
  { role: "user", type: "text", text: "two" },
  { role: "assistant", type: "text", text: "three" },
  { role: "user", type: "text", text: "four" },
], "krea2-turbo", 1024);
assert.deepEqual(windowed.prompt.split("\n"), ["two", "three", "four"], "keep last 3 text prompts");
assert.ok(!windowed.prompt.includes("one"));

const grouped = C.groupPresets([
  { id: "g1", name: "GLB", category: "create-images", mediaType: "model3d", unsupported: false },
  { id: "g2", name: "Edit", category: "edit-images", mediaType: "image", unsupported: false },
  { id: "g3", name: "Gen", category: "create-images", mediaType: "image", unsupported: false },
  { id: "g4", name: "Bad", category: "edit-images", mediaType: "image", unsupported: true },
  { id: "g5", name: "Audio", category: "create-audios", mediaType: "audio", unsupported: false },
]);
assert.deepEqual(grouped.map((g) => g.name), ["3D", "Image Gen", "Image Edit"]);
assert.deepEqual(grouped[0].presets.map((p) => p.id), ["g1"], "model3d wins over edit-images category");
assert.deepEqual(grouped[1].presets.map((p) => p.id), ["g3"]);
assert.deepEqual(grouped[2].presets.map((p) => p.id), ["g2"]);
assert.ok(!grouped.some((g) => g.presets.some((p) => p.unsupported)));

const reconciled = C.reconcileJobs(msgs, {});
assert.notEqual(reconciled, msgs, "reconcileJobs returns a copy");
assert.deepEqual(reconciled, msgs, "missing jobs leave messages untouched");
assert.equal(C.reconcileJobs(msgs, { j1: { status: "failed" } })[1].status, "failed");

const queued = C.reconcileJobs([{ id: "a", jobId: "j1", status: "queued" }], {
  // position 2 of queued=2 with 1 running ahead -> remaining = (2-1) + 1 = 2 (jobs ahead incl. running)
  j1: { id: "j1", status: "queued", queue: { position: 2, remaining: 2, queued: 2, running: 1 } },
});
assert.deepEqual(queued[0].queue, { position: 2, remaining: 2, queued: 2, running: 1 }, "reconcileJobs must copy queue");
assert.match(C.queueLabel(queued[0]), /ลำดับที่ 2.*เหลือ 2 คิว/);
assert.equal(C.queueLabel({ queue: { position: null, remaining: 0, queued: 0, running: 1 }, status: "running" }), "");
// restore across reload: a queued message keeps its queue; a finished job clears the label.
const restored = C.reconcileJobs(
  [{ id: "a", jobId: "j1", status: "queued", queue: { position: 2, remaining: 2, queued: 2, running: 1 } }],
  { j1: { id: "j1", status: "queued", queue: { position: 2, remaining: 2, queued: 2, running: 1 } } },
);
assert.deepEqual(restored[0].queue, { position: 2, remaining: 2, queued: 2, running: 1 }, "queued message must keep queue through reconcileJobs");
assert.match(C.queueLabel(restored[0]), /ลำดับที่ 2.*เหลือ 2 คิว/);
const finished = C.reconcileJobs(
  // position 1 + 1 running -> remaining = (1-1)+1 = 1 under new semantics; irrelevant once done.
  [{ id: "a", jobId: "j1", status: "queued", queue: { position: 1, remaining: 1, queued: 1, running: 1 } }],
  { j1: { id: "j1", status: "done" } },
);
assert.equal(finished[0].status, "done");
assert.equal(finished[0].queue, undefined, "done job must clear the queue label");
assert.equal(C.queueLabel(finished[0]), "");
// Elapsed-time truth: reconcile must carry the server's startedAt so chat
// timers measure the real run, not send time or a pre-restart start.
const timed = C.reconcileJobs(
  [{ id: "a", jobId: "j1", status: "running", createdAt: 1000 }],
  { j1: { id: "j1", status: "running", startedAt: "2026-12-06T01:39:04.000Z" } },
);
assert.equal(timed[0].startedAt, "2026-12-06T01:39:04.000Z", "reconcileJobs must copy startedAt");
const requeuedCtx = C.reconcileJobs(
  [{ id: "a", jobId: "j1", status: "running", startedAt: "2026-12-06T01:00:00.000Z" }],
  { j1: { id: "j1", status: "queued", startedAt: null } },
);
assert.equal(requeuedCtx[0].startedAt, undefined, "queued job must clear stale startedAt");
// Model strengths: every chat-selectable preset must expose a Thai standout line.
const catalog = require("../preset-catalog.json");
const selectable = catalog.filter((p) => !p.unsupported &&
  (p.category === "create-images" || p.category === "edit-images") &&
  !["video", "audio", "chat"].includes(p.mediaType));
assert.ok(selectable.length > 0);
for (const p of selectable) {
  const strength = C.presetStrength(p.id);
  assert.ok(typeof strength === "string" && strength.trim(),
    `${p.id} must have a standout strength`);
  assert.match(strength, /[\u0E00-\u0E7F]/, `${p.id} strength must be Thai`);
}
assert.equal(C.presetStrength("no-such-model"), "", "unknown presets get no strength line");
assert.equal(C.presetStrength(""), "");
assert.equal(C.presetStrength(null), "");

// Outfit-edit presets (dual reference: consumesTwoImages) get their own
// "เปลี่ยนชุด" picker group instead of the generic Image Edit bucket.
const outfitGrouped = C.groupPresets([
  { id: "plain-edit", name: "Edit", category: "edit-images", mediaType: "image", unsupported: false },
  { id: "outfit-edit", name: "Outfit Edit", category: "edit-images", mediaType: "image", unsupported: false, consumesTwoImages: true },
  { id: "two-people", name: "Two People", category: "edit-images", mediaType: "image", unsupported: false, consumesTwoImages: true },
]);
assert.deepEqual(outfitGrouped.map((g) => g.name), ["Image Edit", "เปลี่ยนชุด"]);
assert.deepEqual(outfitGrouped[1].presets.map((p) => p.id), ["outfit-edit"]);
assert.deepEqual(outfitGrouped[0].presets.map((p) => p.id), ["plain-edit", "two-people"],
  "non-outfit dual-image presets stay in Image Edit");

console.log("figurine-chat-context tests PASS");
