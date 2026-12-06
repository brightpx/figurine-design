const assert = require("node:assert/strict");
const fs = require("node:fs");
const js = fs.readFileSync("public/chat.js", "utf8");
new Function(js);
for (const needle of [
  "/api/presets/", "/api/models/download", "/api/models/", "/api/generate-edit",
  "/api/generate-image", "/api/jobs/", "ChatContext.reconcileJobs", "figurineChat",
]) assert.ok(js.includes(needle), `chat flow must use ${needle}`);
assert.ok(js.includes("restore()"), "chat must restore on load");
assert.ok(js.includes('"hunyuan-xpu"'), "3D chat jobs must default to the XPU engine");
assert.ok(js.includes('"hunyuan21-xpu"'), "Hunyuan3D 2.1 jobs must use the 2.1 XPU engine");
assert.ok(!/form\.append\("engine",\s*"mock"\)/.test(js), "chat must not submit 3D jobs with the mock engine");
assert.ok(js.includes("createThumbnail"), "uploaded images must be downscaled for local history");
assert.ok(/canvas\.toDataURL\("image\/jpeg",\s*0\.7\)/.test(js),
  "uploaded image history thumbnails must use JPEG quality 0.7");
assert.ok(/Math\.min\(1,\s*800\s*\/\s*Math\.max/.test(js),
  "uploaded image history thumbnails must be at most 800px");
assert.ok(/message\.imageUrl\s*=\s*thumbnail/.test(js),
  "the thumbnail data URL must be stored on the user message for context and retry");
const restore = js.slice(js.indexOf("async function restore()"), js.indexOf("function loadPresets()"));
assert.ok(/downloading/.test(restore) && /modelRequirements/.test(restore),
  "restore must resume download-only messages");
assert.ok(/resumeModelDownloads/.test(restore),
  "restore must poll saved model downloads and continue generation");
assert.ok(restore.indexOf("await presetsReady") >= 0 &&
  restore.indexOf("await presetsReady") < restore.indexOf("render(load())"),
  "restore must await the preset catalog before rendering saved retry actions");
assert.ok(/chatModelPicker[\s\S]*presetId/.test(restore),
  "restore must reselect the model used by the latest saved message");
assert.ok(/chatResolution[\s\S]*resolution/.test(restore),
  "restore must reselect the resolution used by the latest saved message");
assert.ok(js.includes('"/api/comfy/progress"'), "chat must poll ComfyUI step progress like the PC UI");
assert.ok(js.includes('chatSkeleton') && js.includes('chatProgressBar'),
  "running chat bubbles must show a skeleton and a progress bar");
assert.ok(/async function refreshJobProgress[\s\S]*รอมาแล้ว/.test(js),
  "chat progress must show elapsed time even when ComfyUI has no step counter");
const init = js.slice(js.indexOf("function init()"), js.indexOf("const api ="));
assert.ok(/render\(saved\)|render\(load\(\)\)/.test(init) && /initialRenderDone/.test(init),
  "init must render saved chat immediately so reload does not flicker");
assert.ok(/if \(!initialRenderDone\)[\s\S]*render\(load\(\)\)/.test(restore),
  "restore must not re-render chat that was already painted at init");
assert.ok(/batching\s*=\s*true/.test(restore) && /render\(messages\)/.test(restore),
  "restore must batch state updates into one final render to avoid flicker");
assert.ok(js.includes("/api/comfy/stop"),
  "retry must clear a stuck ComfyUI prompt and free XPU memory before resending");
assert.ok(js.includes("pollFailures") && js.includes("เชื่อมต่อใหม่"),
  "transient poll errors must retry with backoff instead of failing immediately");
const postGeneration = js.slice(js.indexOf("async function postGeneration"), js.indexOf("async function sourceBlob"));
assert.ok(!/hasActiveJob\(\)/.test(postGeneration),
  "postGeneration must not block when another job is active (server queues)");
const submitComposer = js.slice(js.indexOf("function submitComposer"), js.indexOf("function preventHorizontalScroll"));
assert.ok(!/hasActiveJob\(\)/.test(submitComposer),
  "submitComposer must not block sends when another job is active");
assert.ok(/consecutiveErrors|pollFailures|transientPoll/.test(js),
  "a single transient poll error must not mark a running job as failed");
assert.ok(!/chatModelDownload[\s\S]*disabled = active/.test(js),
  "model download must not be blocked by an active job (server queues)");
assert.ok(js.includes("queue"), "chat flow must surface queue state");
// A send while another job is running must still call the generation endpoint.
const vm = require("node:vm");
function fakeEl(tag) {
  const el = { tagName: String(tag||"").toUpperCase(), children: [], attrs: {}, classList:{add(){},remove(){},contains(){return false;}},
    style:{},
    setAttribute(k,v){this.attrs[k]=String(v);}, getAttribute(k){return Object.prototype.hasOwnProperty.call(this.attrs,k)?this.attrs[k]:null;},
    querySelector(sel){ const cls=String(sel||"").replace(/^\./,""); const walk=(el)=>{ for(const c of (el.children||[])){ if(String(c.className||"").includes(cls)) return c; const hit=walk(c); if(hit) return hit; } return null; }; return walk(this); },
    removeAttribute(k){delete this.attrs[k];},
    appendChild(c){this.children.push(c); c.parentElement=this; return c;}, removeChild(c){const i=this.children.indexOf(c); if(i>=0)this.children.splice(i,1);},
    replaceChildren(...n){this.children=[]; n.forEach(x=>this.appendChild(x));},
    addEventListener(t,fn){(this.listeners=this.listeners||{})[t]=fn;},
    value:"", textContent:"", label:"", title:"", disabled:false, files:[], parentElement:null, scrollTop:0, scrollHeight:100 };
  Object.defineProperty(el, "firstChild", { get(){ return this.children[0]||null; } });
  return el;
}
(async () => {
  const els = {};
  for (const id of ["chatApp","chatMessages","chatModelPicker","chatResolution","chatComposer","chatAttach","chatAttachButton","chatPrompt","chatSend","chatClear","chatModelStrength","chatVividness","chatActiveNotice","chatAttachPreviewWrap","chatAttachPreview","chatAttachRemove","chatTranslate","chatLightbox","chatLightboxClose","chatLightboxImage","chatLightboxCaption","chatSidebar","chatNewSession","chatSessionList","chatSidebarToggle","chatSidebarBackdrop"]) els[id]=fakeEl("div");
  els.chatResolution.value="1024"; els.chatAttach.parentElement=fakeEl("label");
  const store = new Map();
  const history = [
    { id:"u1", role:"user", type:"text", text:"first", presetId:"krea2-turbo", resolution:1024 },
    { id:"a1", role:"assistant", type:"image", status:"running", jobId:"j1", sourceMessageId:"u1" },
  ];
  store.set("figurineChat", JSON.stringify(history));
  const calls = [];
  const sandbox = { window:{ChatContext: require("../public/chat-context"), innerWidth:390, URL:{createObjectURL:()=>"",revokeObjectURL:()=>{}}}, document:{getElementById:(id)=>els[id]||null, createElement:(tag)=>fakeEl(tag), querySelector:()=>null, querySelectorAll:()=>[], body:fakeEl("body"), documentElement:{style:{}} },
    localStorage:{getItem:(k)=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:(k)=>store.delete(k)},
    fetch:(url,opts)=>{ calls.push({url:String(url),opts}); const u=String(url);
      if(u==="/api/presets") return Promise.resolve({ok:true,json:()=>Promise.resolve({presets:[{id:"krea2-turbo",name:"Krea 2 Turbo",category:"create-images",mediaType:"image",unsupported:false}]})});
      if(u.includes("/requirements")) return Promise.resolve({ok:true,json:()=>Promise.resolve({missing:[]})});
      if(u==="/api/generate-image") return Promise.resolve({ok:true,json:()=>Promise.resolve({id:"j2",status:"queued",queue:{position:1,remaining:0,queued:1,running:1}})});
      if(u.startsWith("/api/jobs/")) return Promise.resolve({ok:true,json:()=>Promise.resolve({id:"j1",status:"running",startedAt:new Date(Date.now()-90000).toISOString(),queue:{position:null,remaining:0,queued:1,running:1}})});
      return Promise.resolve({ok:true,json:()=>Promise.resolve({})});
    }, Promise, setTimeout: () => 0, clearTimeout: () => {}, console, FormData, Blob, URL:{createObjectURL:()=>"", revokeObjectURL:()=>{}} };
  vm.runInNewContext(js, sandbox);
  await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r));
  els.chatModelPicker.value = "krea2-turbo";
  els.chatPrompt.value = "second";
  els.chatComposer.listeners.submit({preventDefault(){}});
  await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r));
  assert.ok(calls.some(c=>c.url==="/api/generate-image"), "send while a job is running must still hit the generation endpoint");
  // Elapsed text must show real seconds for ISO-string startedAt, never NaN.
  const progressTexts = [];
  (function walk(node) { if (!node) return; if (String(node.className || "").includes("chatProgressLabel")) progressTexts.push(String(node.textContent || "")); (node.children || []).forEach(walk); })(els.chatMessages);
  assert.ok(progressTexts.some((t) => /รอมาแล้ว \d+ วิ/.test(t)),
    "progress text must show numeric elapsed seconds: " + progressTexts.join(" | "));
  assert.ok(!progressTexts.some((t) => t.includes("NaN")), "elapsed must never render NaN");

  // Rapid double-send: job creation must stay in bubble order even when the
  // first send's requirements scan is slow (delayed below). Without client
  // serialization the second send's POST lands first and executes first.
  const els2 = {};
  for (const id of ["chatApp","chatMessages","chatModelPicker","chatResolution","chatComposer","chatAttach","chatAttachButton","chatPrompt","chatSend","chatClear","chatModelStrength","chatVividness","chatActiveNotice","chatAttachPreviewWrap","chatAttachPreview","chatAttachRemove","chatTranslate","chatLightbox","chatLightboxClose","chatLightboxImage","chatLightboxCaption","chatSidebar","chatNewSession","chatSessionList","chatSidebarToggle","chatSidebarBackdrop"]) els2[id]=fakeEl("div");
  els2.chatResolution.value="1024"; els2.chatAttach.parentElement=fakeEl("label");
  const store2 = new Map();
  const genCalls = [];
  let releaseFirstRequirements = null;
  let requirementsSeen = 0;
  const sandbox2 = { window:{ChatContext: require("../public/chat-context"), innerWidth:390, URL:{createObjectURL:()=>"",revokeObjectURL:()=>{}}}, document:{getElementById:(id)=>els2[id]||null, createElement:(tag)=>fakeEl(tag), querySelector:()=>null, querySelectorAll:()=>[], body:fakeEl("body"), documentElement:{style:{}} },
    localStorage:{getItem:(k)=>store2.has(k)?store2.get(k):null, setItem:(k,v)=>store2.set(k,String(v)), removeItem:(k)=>store2.delete(k)},
    fetch:(url,opts)=>{ const u=String(url);
      if(u==="/api/presets") return Promise.resolve({ok:true,json:()=>Promise.resolve({presets:[{id:"krea2-turbo",name:"Krea 2 Turbo",category:"create-images",mediaType:"image",unsupported:false}]})});
      if(u.includes("/requirements")) {
        requirementsSeen++;
        if(requirementsSeen===1) return new Promise((resolve)=>{ releaseFirstRequirements=()=>resolve({ok:true,json:()=>Promise.resolve({missing:[]})}); });
        return Promise.resolve({ok:true,json:()=>Promise.resolve({missing:[]})});
      }
      if(u==="/api/generate-image") {
        const body = JSON.parse(opts.body);
        genCalls.push(body.prompt);
        return Promise.resolve({ok:true,json:()=>Promise.resolve({id:"job-"+genCalls.length,status:"queued",queue:{position:1,remaining:0,queued:1,running:1}})});
      }
      if(u.startsWith("/api/jobs/")) return Promise.resolve({ok:true,json:()=>Promise.resolve({id:"jx",status:"running",queue:{position:null,remaining:0,queued:1,running:1}})});
      if(u.includes("/api/comfy/progress")) return Promise.resolve({ok:true,json:()=>Promise.resolve({})});
      return Promise.resolve({ok:true,json:()=>Promise.resolve({})});
    }, Promise, setTimeout: () => 0, clearTimeout: () => {}, console, FormData, Blob, URL:{createObjectURL:()=>"", revokeObjectURL:()=>{}} };
  vm.runInNewContext(js, sandbox2);
  await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r));
  els2.chatModelPicker.value = "krea2-turbo";
  els2.chatPrompt.value = "first";
  els2.chatComposer.listeners.submit({preventDefault(){}});
  els2.chatPrompt.value = "second";
  els2.chatComposer.listeners.submit({preventDefault(){}});
  await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r));
  await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r));
  assert.equal(genCalls.length, 0,
    "second send must not POST before the first send's creation phase finishes");
  releaseFirstRequirements();
  await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r));
  await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r));
  await new Promise(r=>setImmediate(r)); await new Promise(r=>setImmediate(r));
  assert.equal(genCalls.length, 2, "both queued sends must eventually POST");
  assert.equal(genCalls[0], "first", "first bubble's job must be created first");
  assert.ok(genCalls[1].includes("second"), "second bubble's job must be created second");
  console.log("figurine-chat-flow tests PASS");
})().catch((e)=>{ console.error(e); process.exit(1); });
assert.ok(js.includes("data-message-id") && js.includes("function patchMessage"),
  "polling must patch the changed bubble in place instead of re-rendering the whole chat");
assert.ok(/host\.children[\s\S]*length/.test(js) && !/Array\.isArray\(host\.children\)/.test(js),
  "patch must accept the browser's HTMLCollection, not only a real Array");
assert.ok(/hasActive[\s\S]*api\/comfy\/stop/.test(js),
  "retry must not interrupt another job that is still running");
assert.ok(/assistant\.status !== "failed"/.test(js),
  "retry must ignore a second click once the message is no longer failed");
