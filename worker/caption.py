"""Caption one image into a single-line English prompt (microsoft/Florence-2-large).

CLI:
    python worker/caption.py --image <path> --model-dir <dir>

Prints ONLY the caption (single line) to stdout. Any failure goes to stderr
with a non-zero exit. Local CPU inference; weights are read from --model-dir;
nothing is downloaded. No refusal / content filtering.

Model directory must contain the full Florence-2 checkpoint (see
REQUIRED_MODEL_FILES); failures list what is missing.
"""
import argparse
import os
import sys

REQUIRED_MODEL_FILES = [
    "config.json",
    "configuration_florence2.py",
    "modeling_florence2.py",
    "processing_florence2.py",
    "preprocessor_config.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "vocab.json",
    "model.safetensors",
]

TASK_PROMPT = "<DETAILED_CAPTION>"

HEIC_EXTENSIONS = {".heic", ".heif"}


def fail(message):
    print(str(message), file=sys.stderr)
    raise SystemExit(1)


def missing_model_files(model_dir):
    """Return required checkpoint files absent (or empty) under model_dir."""
    missing = []
    for name in REQUIRED_MODEL_FILES:
        p = os.path.join(model_dir, name)
        if not os.path.isfile(p) or os.path.getsize(p) == 0:
            missing.append(name)
    return missing


def load_image(image_path):
    """Open + EXIF-transpose + RGB-convert; HEIC/HEIF via pillow-heif."""
    from PIL import Image, ImageOps

    ext = os.path.splitext(image_path)[1].lower()
    if ext in HEIC_EXTENSIONS:
        try:
            import pillow_heif
        except Exception as err:  # pragma: no cover - environment check
            fail(
                "HEIC/HEIF input requires pillow-heif in this Python environment: "
                + str(err)
            )
        try:
            pillow_heif.register_heif_opener()
        except Exception as err:
            fail("failed to register pillow-heif for HEIC/HEIF input: " + str(err))
    if not os.path.isfile(image_path):
        fail("image file not found: " + image_path)
    try:
        with Image.open(image_path) as im:
            return ImageOps.exif_transpose(im).convert("RGB")
    except Exception as err:
        kind = "HEIC/HEIF" if ext in HEIC_EXTENSIONS else "image"
        fail(
            "could not read %s %r (rejected/corrupt or unsupported): %s"
            % (kind, image_path, err)
        )


def caption(image_path, model_dir):
    missing = missing_model_files(model_dir)
    if missing:
        fail(
            "caption model files missing in %s: %s" % (model_dir, ", ".join(missing))
        )

    image = load_image(image_path)

    try:
        import torch
        from transformers import AutoModelForCausalLM, AutoProcessor, PretrainedConfig
        from transformers import PreTrainedTokenizerBase
    except Exception as err:
        fail("caption inference dependencies unavailable: " + str(err))

    try:
        # Transformers 5 removed legacy BOS-generation knobs; Florence-2's
        # trusted remote config still reads `forced_bos_token_id`. Default it
        # to None (off), preserving older checkpoint behavior.
        if not hasattr(PretrainedConfig, "forced_bos_token_id"):
            PretrainedConfig.forced_bos_token_id = None
        # Florence-2 remote processing still expects `additional_special_tokens`
        # (now absent on Transformers 5); it then `add_special_tokens(...)`s
        # Florence loc tasks. An empty list preserves the checkpoint contract.
        if not hasattr(PreTrainedTokenizerBase, "additional_special_tokens"):
            PreTrainedTokenizerBase.additional_special_tokens = []
        os.environ["HF_HUB_OFFLINE"] = "1"
        os.environ["TRANSFORMERS_OFFLINE"] = "1"

        processor = AutoProcessor.from_pretrained(
            model_dir, trust_remote_code=True, local_files_only=True
        )
        model = AutoModelForCausalLM.from_pretrained(
            model_dir,
            trust_remote_code=True,
            local_files_only=True,
            torch_dtype=torch.float32,
            attn_implementation="eager",
        )
        model = model.to("cpu")
        model.eval()

        # Florence-2 remote checkpoint tie-up for Transformers 5. The
        # checkpoint stores `language_model.model.shared.weight`; remote
        # `_tied_weights_keys` names legacy aliases, so re-tie after loading.
        language_model = model.language_model
        inner = language_model.model
        inner.encoder.embed_tokens = inner.shared
        inner.decoder.embed_tokens = inner.shared
        language_model.lm_head.weight = inner.shared.weight

        # Florence2Processor.__call__ in the checkpoint's remote code drops
        # `do_resize` / `do_normalize`, and CLIPImageProcessor must receive a
        # square 768 image. Build model inputs explicitly; model receives the
        # same `<DETAILED_CAPTION>` task prompt and image.
        image_processor = processor.image_processor
        image_processor.default_to_square = True
        image_processor.size = {"height": 768, "width": 768}
        image_processor.crop_size = {"height": 768, "width": 768}
        image_processor.do_center_crop = False
        pixel_values = image_processor(
            image,
            return_tensors="pt",
            do_resize=True,
            do_normalize=True,
            do_convert_rgb=True,
        )["pixel_values"]
        prompts = (
            processor._construct_prompts([TASK_PROMPT])
            if hasattr(processor, "_construct_prompts")
            else ["Describe in detail what is shown in the image."]
        )
        tokenizer = processor.tokenizer
        tokens = tokenizer(prompts, return_tensors="pt", return_token_type_ids=False)
        model_inputs = {**tokens, "pixel_values": pixel_values}

        def generate_with_attention_mask(
            input_ids,
            inputs_embeds=None,
            pixel_values=None,
            attention_mask=None,
            **kwargs,
        ):
            """Florence-2 remote generate() drops its merged attention mask."""
            if inputs_embeds is None:
                if input_ids is not None:
                    inputs_embeds = model.get_input_embeddings()(input_ids)
                if pixel_values is not None:
                    image_features = model._encode_image(pixel_values)
                    inputs_embeds, attention_mask = model._merge_input_ids_with_image_features(
                        image_features, inputs_embeds
                    )
            return language_model.generate(
                input_ids=None,
                inputs_embeds=inputs_embeds,
                attention_mask=attention_mask,
                **kwargs,
            )

        model.generate = generate_with_attention_mask
        with torch.no_grad():
            generated_ids = model.generate(
                **model_inputs,
                max_new_tokens=1024,
                num_beams=3,
                do_sample=False,
                use_cache=False,
            )
        generated_text = processor.batch_decode(
            generated_ids, skip_special_tokens=False
        )[0]
        parsed = processor.post_process_generation(
            generated_text, task=TASK_PROMPT, image_size=image.size
        )
        if isinstance(parsed, dict):
            result = parsed.get(TASK_PROMPT, "")
        else:
            result = parsed
        if not isinstance(result, str):
            result = str(result or "")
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
    print(caption(args.image, args.model_dir))


if __name__ == "__main__":
    main()
