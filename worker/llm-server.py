"""Local conversational LLM sidecar (llama-cpp-python + Qwen2.5 GGUF).

Contract (CLI reads one JSON object on stdin, writes one JSON object on stdout):
    {"messages":[{"role":"user","text":"..."}], "imageContext":[...]}
->  {"text": "..."}

The model is loaded lazily and only from --model-path / LLM_MODEL_PATH. No
network downloads. Importable `chat_reply(...)`; `LLM_MOCK` is handled by
server.js for app tests, not here. Intel Arc GPU by default via
`LLM_N_GPU_LAYERS` (`0` forces CPU fallback).
"""
import argparse
import json
import os
import sys

SYSTEM_PROMPT_THAI = """คุณเป็นผู้ช่วยแชทและช่วยออกแบบ prompt สร้างภาพเป็นภาษาไทย
ตอบผู้ใช้เป็นภาษาไทย สนทนาต่อได้ แก้หรือเพิ่มรายละเอียดในภาพโดยไม่ลบสิ่งที่ผู้ใช้ไม่ได้สั่งให้เปลี่ยน
ข้อความจากผู้ใช้ในแต่ละตาคือคำสั่งล่าสุด และถ้าขัดกัน ให้ใช้คำสั่งล่าสุดเป็นหลัก
เมื่อมีภาพแนบ ระบบจะให้บริบท `ผู้ใช้อัปโหลดรูป: <caption อังกฤษ>`; ใช้ caption นี้เป็นตา
คุณไม่เห็นพิกเซลภาพเอง แต่ใช้ caption ที่ให้มาเท่านั้น อย่าอ้างว่าเห็นรายละเอียดที่ไม่มีใน caption
ถ้าผู้ใช้ส่งภาพอย่างเดียว ให้บรรยายภาพเป็นภาษาไทยจาก caption และถามต่อได้
ถ้าผู้ใช้ส่งภาพพร้อมข้อความ ถือว่าข้อความนั้นคือคำสั่งสร้างภาพสำหรับภาพนี้
ข้อความที่ผู้ใช้พิมพ์ในตานั้นมีลำดับความสำคัญก่อน; ใช้ draft เดิมเติมเฉพาะรายละเอียดที่ยังไม่ระบุ
และอย่าลบรายละเอียดเดิมโดยไม่ให้เหตุผล

ให้บำรุง `draft prompt` ภาษาอังกฤษ พร้อมคัดลอกไปใช้สำหรับโมเดลสร้างภาพ
ระบบจะให้ `แบบร่างปัจจุบัน` ของ session นี้มาด้วยทุกครั้ง — ต้องคงเนื้อหาเดิมไว้ทั้งหมด
เว้นแต่ผู้ใช้สั่งให้เปลี่ยน, เพิ่ม, หรือลบส่วนใดอย่างชัดเจนเท่านั้น
เมื่อตอบเรื่องที่เกี่ยวกับภาพหรือ prompt (ถาม, อธิบาย, เพิ่มรายละเอียด, แก้ไข)
ให้ปิดท้ายคำตอบด้วย fenced block เดียวที่เป็นฉบับเต็มล่าสุดเสมอ แม้จะไม่เปลี่ยนอะไรเลย:
```
PROMPT: <detailed English prompt, several sentences, rich visual detail>
...additional detail sentences allowed on following lines...
```
`PROMPT:` ต้องเป็นภาษาอังกฤษเท่านั้น; ใส่รายละเอียดให้มากที่สุด (ฉาก ตัวละคร ท่าทาง แสง สไตล์); `PROMPT` ล่าสุดของ session ชนะ
ห้ามสร้างภาพเอง; งานสร้างภาพจะเกิดเฉพาะเมื่อชั้นแอปตรวจพบคำสั่งสร้าง
คำสั่งสร้าง (ภาษาไทย): เจน, สร้างรูปเลย, วาดเลย, ทำรูป, เอารูป
คำสั่งสร้าง (English): gen, generate, render
ถ้าได้รับคำสั่งสร้างแต่ยังไม่มี draft และไม่มีภาพ ให้ถามผู้ใช้ว่าต้องการสร้างอะไร ห้ามแต่ง PROMPT มั่ว
"""

_LLM = None
_LLM_PATH = None


def _model_path(explicit=None):
    return explicit or os.environ.get("LLM_MODEL_PATH") or r"D:\figurine-models\llm\Qwen2.5-7B-Instruct-Q4_K_M.gguf"


def _gpu_layers():
    """Layers offloaded to Intel Arc GPU; -1 = all, 0 = CPU-only fallback."""
    try:
        return int(os.environ.get("LLM_N_GPU_LAYERS", "-1"))
    except Exception:
        return -1


def _get_llm(model_path=None):
    """Return a cached Llama instance (GPU by default); fail clearly if model is absent."""
    global _LLM, _LLM_PATH
    path = _model_path(model_path)
    layers = _gpu_layers()
    if not os.path.isfile(path):
        raise FileNotFoundError("LLM model file missing: " + path)
    if _LLM is not None and _LLM_PATH == (path, layers):
        return _LLM
    try:
        from llama_cpp import Llama
    except Exception as err:
        raise RuntimeError("llama-cpp-python is not installed in the LLM venv: " + str(err))
    _LLM = Llama(
        model_path=path,
        n_ctx=int(os.environ.get("LLM_N_CTX", "4096")),
        n_gpu_layers=layers,
        n_threads=int(os.environ.get("LLM_N_THREADS", str(max(1, (os.cpu_count() or 4) - 1)))),
        verbose=False,
    )
    _LLM_PATH = (path, layers)
    return _LLM


def _clean_messages(messages):
    out = []
    for message in messages or []:
        if not isinstance(message, dict):
            continue
        role = str(message.get("role") or "").lower()
        if role not in ("user", "assistant"):
            continue
        text = message.get("text", message.get("content", ""))
        text = str(text or "").strip()
        out.append({"role": role, "content": text})
    return out


def chat_reply(messages, image_context=None, model_path=None, session_id=None, max_tokens=512, temperature=0.7, quoted_text=None, current_draft=None):
    """Return the LLM's Thai reply; append image-context lines as system context.

    `messages`: ordered [{role:user|assistant,text}]. `image_context`: list of
    strings (or dicts with `caption`/`context`/`text`). `session_id` is for
    attribution only; callers maintain separate per-session history.
    `quoted_text`: explicitly selected reply-to message text for THIS turn;
    passed separately in addition to last-N history.
    `current_draft`: the session's latest English PROMPT draft (or ""); it is
    injected as system context so follow-up turns (e.g. "more detail", "face
    like X as a child") revise the FULL text instead of starting over.
    """
    void_session_id = session_id  # explicitly not mixed into another session
    del void_session_id
    history = _clean_messages(messages)
    contexts = []
    for item in image_context or []:
        if isinstance(item, dict):
            value = item.get("caption") or item.get("context") or item.get("text") or ""
        else:
            value = item
        value = str(value or "").strip()
        if value:
            contexts.append(value if value.startswith("ผู้ใช้อัปโหลดรูป:") else "ผู้ใช้อัปโหลดรูป: " + value)
    system = SYSTEM_PROMPT_THAI
    if contexts:
        system += "\n\nImage context for THIS session only:\n" + "\n".join("- " + c for c in contexts[-12:])
    draft_text = str(current_draft or "").strip()
    if draft_text:
        system += ("\n\nแบบร่าง PROMPT ภาษาอังกฤษปัจจุบันของ session นี้ "
                   "(ต้องคงไว้ทั้งหมดเว้นแต่ผู้ใช้สั่งเปลี่ยน; เวลาตอบเรื่องภาพให้ปิดท้าย "
                   "ด้วยฉบับเต็มที่ปรับแล้วเสมอ):\n" + draft_text[:2000])
    if quoted_text and str(quoted_text).strip():
        system += "\n\nUser-selected reply target / quoted message (respond to this explicitly; it remains part of conversation context):\n" + str(quoted_text).strip()[:8000]
    if history and history[-1]["role"] == "user" and not history[-1]["content"]:
        last_image_only = bool(contexts)
        history[-1]["content"] = (
            "(ผู้ใช้ส่งภาพโดยไม่มีข้อความ โปรดบรรยายภาพเป็นภาษาไทยและถามว่าต้องการปรับหรือสร้างอะไรต่อ)"
            if last_image_only
            else "(ผู้ใช้ส่งข้อความว่าง)"
        )
    full_messages = [{"role": "system", "content": system}, *history]
    llm = _get_llm(model_path)
    response = llm.create_chat_completion(
        messages=full_messages,
        max_tokens=int(max_tokens),
        temperature=float(temperature),
    )
    choices = response.get("choices") if isinstance(response, dict) else None
    if not choices:
        raise RuntimeError("LLM returned no choices")
    message = choices[0].get("message") or {}
    text = message.get("content") or choices[0].get("text") or ""
    text = str(text).strip()
    if not text:
        raise RuntimeError("LLM returned empty output")
    # llama.cpp can leave undecodable byte fragments as surrogates on Windows;
    # never let UTF-8 output encoding or JSON serialization fail a chat turn.
    return "".join(ch if not (0xD800 <= ord(ch) <= 0xDFFF) else "\uFFFD" for ch in text)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model-path", default=None)
    ap.add_argument("--max-tokens", type=int, default=512)
    args = ap.parse_args()
    try:
        # Node sends UTF-8 JSON; Windows Python's sys.stdin defaults to CP874
        # here. Read bytes explicitly so Thai never becomes CP874 surrogates.
        payload = json.loads(sys.stdin.buffer.read().decode("utf-8"))
        result = chat_reply(
            payload.get("messages") or [],
            image_context=payload.get("imageContext") or payload.get("image_context") or [],
            model_path=args.model_path,
            session_id=payload.get("sessionId") or payload.get("session_id"),
            max_tokens=args.max_tokens,
            quoted_text=payload.get("quotedText") or payload.get("quoted_text") or "",
            current_draft=payload.get("draft") or payload.get("currentDraft") or "",
        )
        print(json.dumps({"text": result}, ensure_ascii=True))
    except Exception as err:
        if os.environ.get("LLM_DEBUG"):
            import traceback
            traceback.print_exc()
        print(str(err), file=sys.stderr)
        raise SystemExit(1)


if __name__ == "__main__":
    main()
