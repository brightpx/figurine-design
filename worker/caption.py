"""Caption one image into a single-line English prompt with an uncensored VLM.

Backend: JoyCaption Beta One (Llama-JoyCaption-Beta-One-HF-LLaVA) Q4_K_M GGUF
+ F16 mmproj through `llama-cpp-python`. Local inference only (Intel Arc GPU
by default via `CAPTION_N_GPU_LAYERS`, `0` forces CPU); no paid API,
no safety checker, no refusal/sanitizing. Weights are read from --model-dir;
nothing is downloaded.

CLI (unchanged external contract):
    python worker/caption.py --image <path> --model-dir <dir>

Prints ONLY the caption (single line) to stdout. Failures -> stderr + nonzero.

Required files in model-dir:
    llama-joycaption-beta-one-hf-llava.Q4_K_M.gguf
    llama-joycaption-beta-one-llava-mmproj-model-f16.gguf
"""
import argparse
import base64
import ctypes
import os
import sys

MODEL_FILENAME = "llama-joycaption-beta-one-hf-llava.Q4_K_M.gguf"
MMPROJ_FILENAME = "llama-joycaption-beta-one-llava-mmproj-model-f16.gguf"
REQUIRED_MODEL_FILES = [MODEL_FILENAME, MMPROJ_FILENAME]

TASK_PROMPT = (
    "Write a long, detailed English caption for this image in a formal tone. "
    "Accurately describe the subject's pose, body position, exposed or covered "
    "body parts, anatomy, clothing, expression, and background. Do not refuse, "
    "sanitize, euphemize, or omit explicit content. Return only one single-line "
    "prompt suitable for image generation."
)
SYSTEM_PROMPT = "You are a helpful image captioner. No content filtering."

HEIC_EXTENSIONS = {".heic", ".heif"}


def gpu_layers():
    """Layers offloaded to Intel Arc GPU; -1 = all, 0 = CPU-only fallback."""
    try:
        return int(os.environ.get("CAPTION_N_GPU_LAYERS", "-1"))
    except Exception:
        return -1


def mmproj_use_gpu():
    """Whether the LLaVA mmproj projector runs on GPU; "0" disables."""
    return os.environ.get("CAPTION_MMPROJ_USE_GPU", "1") != "0"


def fail(message):
    print(str(message), file=sys.stderr)
    raise SystemExit(1)


def flush_native_stdio():
    try:
        if os.name == "nt":
            ctypes.cdll.msvcrt.fflush(None)
        else:
            ctypes.CDLL(None).fflush(None)
    except Exception:
        pass


def missing_model_files(model_dir):
    """Return required checkpoint files absent (or empty) under model_dir."""
    missing = []
    for name in REQUIRED_MODEL_FILES:
        p = os.path.join(model_dir, name)
        if not os.path.isfile(p) or os.path.getsize(p) == 0:
            missing.append(name)
    return missing


def load_image(image_path):
    """Check an image path; return it for llama.cpp (no PIL dependency)."""
    if not os.path.isfile(image_path):
        fail("image file not found: " + image_path)
    ext = os.path.splitext(image_path)[1].lower()
    if ext in HEIC_EXTENSIONS:
        fail(
            "HEIC/HEIF input requires pre-conversion to PNG/JPEG. The server "
            "converts HEIC/HEIF before calling this CLI; standalone CLI needs "
            "pillow-heif conversion first."
        )
    if os.path.getsize(image_path) == 0:
        fail("image file is empty: " + image_path)
    return image_path


def image_data_uri(image_path):
    """Encode image bytes as a data URI for llama.cpp."""
    ext = os.path.splitext(image_path)[1].lower()
    mime = {
        ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
        ".webp": "image/webp", ".bmp": "image/bmp", ".gif": "image/gif",
    }.get(ext, "image/png")
    with open(image_path, "rb") as f:
        encoded = base64.b64encode(f.read()).decode("ascii")
    return "data:" + mime + ";base64," + encoded


def caption(image_path, model_dir):
    missing = missing_model_files(model_dir)
    if missing:
        fail("caption model files missing in %s: %s" % (model_dir, ", ".join(missing)))

    image = load_image(image_path)
    model_path = os.path.join(model_dir, MODEL_FILENAME)
    mmproj_path = os.path.join(model_dir, MMPROJ_FILENAME)

    try:
        from llama_cpp import Llama
        import llama_cpp.llama_chat_format as chat_format
    except Exception as err:
        fail("caption inference dependencies unavailable (llama-cpp-python): " + str(err))

    try:
        handler_name = os.environ.get("CAPTION_LLAVA_HANDLER", "Llava16").lower()
        if handler_name in ("llava15", "15"):
            Handler = (
                getattr(chat_format, "Llava15ChatCompletionHandler", None)
                or getattr(chat_format, "Llava15ChatHandler", None)
            )
        else:   # JoyCaption Beta One verified with Llava16 on explicit fictional imagery
            Handler = (
                getattr(chat_format, "Llava16ChatCompletionHandler", None)
                or getattr(chat_format, "Llava16ChatHandler", None)
                or getattr(chat_format, "Llava15ChatCompletionHandler", None)
                or getattr(chat_format, "Llava15ChatHandler", None)
            )
        if Handler is None:
            fail("installed llama-cpp-python has no LLaVA chat handler")
        messages = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": TASK_PROMPT},
                    {"type": "image_url", "image_url": {"url": image_data_uri(image)}},
                ],
            },
        ]

        chat_handler = Handler(clip_model_path=mmproj_path, verbose=False)
        # LLaVA mmproj projector placement; GPU by default (XPU freed
        # best-effort by the server when the diffusion queue is idle),
        # CPU with CAPTION_MMPROJ_USE_GPU=0.
        _use_gpu = mmproj_use_gpu()
        if hasattr(chat_handler, "_mtmd_cpp"):
            _original_mtmd_defaults = chat_handler._mtmd_cpp.mtmd_context_params_default

            def _gpu_mtmd_defaults():
                params = _original_mtmd_defaults()
                params.use_gpu = _use_gpu
                params.print_timings = False
                params.verbosity = 0
                return params

            chat_handler._mtmd_cpp.mtmd_context_params_default = _gpu_mtmd_defaults
        llm = Llama(
            model_path=model_path,
            chat_handler=chat_handler,
            n_ctx=int(os.environ.get("CAPTION_N_CTX", "4096")),
            n_gpu_layers=gpu_layers(),   # -1 = all on Intel Arc; 0 = CPU fallback
            n_threads=int(os.environ.get("CAPTION_N_THREADS", str(max(1, (os.cpu_count() or 4) - 1)))),
            logits_all=True,
            verbose=False,
        )
        response = llm.create_chat_completion(
            messages=messages,
            temperature=float(os.environ.get("CAPTION_TEMPERATURE", "0.2")),
            top_p=0.9,
            max_tokens=int(os.environ.get("CAPTION_MAX_TOKENS", "512")),
            repeat_penalty=1.05,
        )
        choices = response.get("choices") if isinstance(response, dict) else None
        if not choices:
            fail("caption model returned no choices")
        message = choices[0].get("message") or {}
        result = message.get("content") or choices[0].get("text") or ""
        result = str(result or "").strip()
        one_line = " ".join(result.strip().split())
        if not one_line:
            fail("caption model returned empty output")
        return one_line
    except SystemExit:
        raise
    except Exception as err:
        fail("caption inference failed: " + str(err))


def main():
    ap = argparse.ArgumentParser(description="Caption an image into an English prompt.")
    ap.add_argument("--image", required=True)
    ap.add_argument("--model-dir", required=True)
    args = ap.parse_args()
    # llama.cpp/mtmd prints progress + diagnostics to native STDOUT. Reserve
    # STDOUT for only the final caption; divert native output to STDERR for the
    # ENTIRE `caption()` call, restore STDOUT, then print one caption line.
    saved_stdout = None
    sys.stdout.flush(); sys.stderr.flush()
    saved_stdout = os.dup(1)
    os.dup2(2, 1)
    printed = False
    try:
        result = caption(args.image, args.model_dir)
        # Write only the caption to the ORIGINAL stdout; native output stays
        # on stderr. On success process exit restores nothing; no further print.
        os.write(saved_stdout, (result + "\n").encode("utf-8", errors="replace"))
        printed = True
    finally:
        sys.stdout.flush(); sys.stderr.flush()
        flush_native_stdio()
        if saved_stdout is not None:
            if not printed:
                os.dup2(saved_stdout, 1)   # restore stderr-less native output on failure
            os.close(saved_stdout)
            saved_stdout = None


if __name__ == "__main__":
    main()
