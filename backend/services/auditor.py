from __future__ import annotations

import base64
import binascii
import json
import logging
import os
import re
from typing import Any

import httpx

from services.rules_engine import (
    DEFAULT_CITY_ID,
    fallback_parse_text,
    load_rules_data,
    resolve_audited_items,
)

logger = logging.getLogger("sortiq.auditor")

GEMINI_API_BASE = "https://generativelanguage.googleapis.com/v1beta"
VERTEX_EXPRESS_API_BASE = "https://aiplatform.googleapis.com/v1/publishers/google"
DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
FALLBACK_GEMINI_MODELS = (
    "gemini-3.5-flash-lite",
    "gemini-flash-latest",
    "gemini-3-flash-preview",
    "gemini-2.5-flash-lite",
)
MAX_IMAGE_BYTES = 4 * 1024 * 1024
ALLOWED_IMAGE_MIMES = {"image/jpeg", "image/jpg", "image/png", "image/webp"}
_CACHED_WORKING_MODEL: str | None = None


class AuditValidationError(Exception):
    def __init__(self, status_code: int, message: str, code: str = "VALIDATION_ERROR") -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.code = code


def parse_and_validate_image(image_data_uri: str | None) -> tuple[str, str] | None:
    raw = str(image_data_uri or "").strip()
    if not raw:
        return None

    m = re.match(r"^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$", raw, flags=re.IGNORECASE)
    if not m:
        raise AuditValidationError(400, "Invalid image format. Upload a JPEG, PNG, or WebP photo.", "INVALID_IMAGE_URI")

    mime = m.group(1).strip().lower()
    if mime == "image/jpg":
        mime = "image/jpeg"
    if mime not in ALLOWED_IMAGE_MIMES:
        raise AuditValidationError(400, f"Unsupported image MIME type '{mime}'. Use JPEG, PNG, or WebP.", "INVALID_IMAGE_MIME")

    b64_clean = re.sub(r"\s+", "", m.group(2))
    # Fast upper-bound byte estimate before decoding
    if (len(b64_clean) * 3) // 4 > MAX_IMAGE_BYTES + 3:
        raise AuditValidationError(413, "Image exceeds 4 MB limit after compression. Try a smaller photo.", "IMAGE_TOO_LARGE")

    try:
        decoded = base64.b64decode(b64_clean, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AuditValidationError(400, "Corrupt base64 image payload.", "INVALID_BASE64") from exc

    if len(decoded) > MAX_IMAGE_BYTES:
        raise AuditValidationError(413, "Image exceeds 4 MB limit after compression. Try a smaller photo.", "IMAGE_TOO_LARGE")
    if len(decoded) < 16:
        raise AuditValidationError(400, "Image payload is empty.", "EMPTY_IMAGE")

    return mime, b64_clean


def _strip_json_fences(raw_text: str) -> str:
    cleaned = str(raw_text or "").strip()
    fence = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, flags=re.IGNORECASE)
    if fence:
        cleaned = fence.group(1).strip()
    brace_start = cleaned.find("{")
    brace_end = cleaned.rfind("}")
    if brace_start != -1 and brace_end > brace_start:
        cleaned = cleaned[brace_start : brace_end + 1]
    return cleaned


def _build_gemini_prompt(text: str, city_name: str, allowed_slugs: list[str], has_image: bool) -> str:
    slug_list = ", ".join(allowed_slugs)
    context_instruction = (
        "Inspect the uploaded photo for EVERY visible waste/packaging/e-waste item. "
        "Treat the user's text note as condition clarification (e.g. 'greasy inside', 'still half full') "
        "AND include any additional items typed by the user without duplicating items visible in the photo."
        if has_image
        else "Parse all waste items described in the user's text into individual entries."
    )
    user_note = text.strip() if text.strip() else "(no extra text note)"
    return (
        "You are SortIQ, an expert municipal waste contamination auditor.\n"
        f"Active destination rule context: {city_name}.\n"
        f"{context_instruction}\n\n"
        f"MUST classify every item's `material_key` strictly from this closed slug list:\n[{slug_list}]\n\n"
        "For `contamination_risk`, use strictly one of: \"none\", \"low\", \"medium\", \"high\".\n"
        "Estimate realistic single-unit or batch `weight_g` in grams (between 5 and 20000).\n"
        "Explain any hidden contamination trap (oil/grease, moisture, lined paper cups, tangled cables, lithium fire hazard) in `contamination_reason` (1 concise sentence).\n\n"
        f"User text input: {user_note}\n\n"
        "Respond ONLY with valid JSON matching:\n"
        '{"items": [{"name": "Item name", "material_key": "slug", "contamination_risk": "low", "contamination_reason": "...", "weight_g": 120}]}'
    )


_EXCLUDED_MODEL_TOKENS = ("tts", "image", "embedding", "aqa", "robotics", "computer-use", "live")


async def _discover_gemini_model(client: httpx.AsyncClient, headers: dict[str, str]) -> str | None:
    try:
        resp = await client.get(f"{GEMINI_API_BASE}/models", headers=headers, timeout=10.0)
        if resp.status_code != 200:
            return None
        models = resp.json().get("models") or []
        candidates = [
            m.get("name", "").replace("models/", "")
            for m in models
            if "generateContent" in (m.get("supportedGenerationMethods") or [])
            and "gemini" in str(m.get("name", "")).lower()
            and not any(tok in str(m.get("name", "")).lower() for tok in _EXCLUDED_MODEL_TOKENS)
        ]
        for pref in ("3.5-flash-lite", "flash-lite", "flash-latest", "3.5-flash", "3.1-flash", "3-flash", "flash", "pro"):
            for name in candidates:
                if pref in name.lower():
                    return name
        return candidates[0] if candidates else None
    except Exception:
        return None


async def _post_generate_content(
    client: httpx.AsyncClient,
    base_url: str,
    model: str,
    headers: dict[str, str],
    body: dict[str, Any],
) -> httpx.Response:
    url = f"{base_url}/models/{model}:generateContent"
    return await client.post(url, headers=headers, json=body)


def _extract_valid_items(resp: httpx.Response, model: str) -> list[dict[str, Any]] | None:
    try:
        resp_json = resp.json()
        raw_text = (
            ((resp_json.get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}]
        )[0].get("text", "")
        parsed = json.loads(_strip_json_fences(raw_text))
        items = parsed.get("items") if isinstance(parsed, dict) else None
        if not isinstance(items, list) or len(items) == 0:
            logger.warning("SortIQ Gemini audit returned empty or non-list items for model=%s", model)
            return None
        return [item for item in items[:15] if isinstance(item, dict)]
    except (ValueError, KeyError, TypeError, IndexError) as exc:
        logger.warning("SortIQ Gemini audit parse exception for model=%s: %s", model, type(exc).__name__)
        return None


async def _call_gemini_audit(
    text: str,
    image_info: tuple[str, str] | None,
    city_name: str,
    allowed_slugs: list[str],
) -> list[dict[str, Any]] | None:
    global _CACHED_WORKING_MODEL

    api_key = (os.environ.get("GEMINI_API_KEY") or "").strip()
    if not api_key:
        return None

    configured_model = _CACHED_WORKING_MODEL or (os.environ.get("GEMINI_MODEL") or DEFAULT_GEMINI_MODEL).strip()
    parts: list[dict[str, Any]] = [
        {"text": _build_gemini_prompt(text, city_name, allowed_slugs, has_image=bool(image_info))}
    ]
    if image_info:
        mime, b64_data = image_info
        parts.append({"inline_data": {"mime_type": mime, "data": b64_data}})

    body = {
        "contents": [{"role": "user", "parts": parts}],
        "generationConfig": {
            "temperature": 0.15,
            "maxOutputTokens": 2048,
            "responseMimeType": "application/json",
        },
    }
    req_headers = {"x-goog-api-key": api_key, "Content-Type": "application/json"}

    try:
        async with httpx.AsyncClient(timeout=25.0) as client:
            model = configured_model
            resp = await _post_generate_content(client, GEMINI_API_BASE, model, req_headers, body)
            if resp.status_code == 200:
                valid = _extract_valid_items(resp, model)
                if valid:
                    _CACHED_WORKING_MODEL = model
                    return valid
                _CACHED_WORKING_MODEL = None
                # Retry once on fallback models if primary model emitted invalid JSON.
                tried = {model}
            elif resp.status_code in (401, 403) and api_key.startswith("AQ."):
                resp = await _post_generate_content(client, VERTEX_EXPRESS_API_BASE, model, req_headers, body)
                if resp.status_code == 200:
                    valid = _extract_valid_items(resp, model)
                    if valid:
                        _CACHED_WORKING_MODEL = model
                        return valid
                logger.warning("SortIQ Gemini audit HTTP %s for model=%s", resp.status_code, model)
                return None
            else:
                tried = {model}

            if resp.status_code in (404, 429, 503):
                _CACHED_WORKING_MODEL = None

            if resp.status_code == 404:
                discovered = await _discover_gemini_model(client, req_headers)
                if discovered and discovered not in tried:
                    tried.add(discovered)
                    model = discovered
                    resp = await _post_generate_content(client, GEMINI_API_BASE, model, req_headers, body)
                    if resp.status_code == 200:
                        valid = _extract_valid_items(resp, model)
                        if valid:
                            _CACHED_WORKING_MODEL = model
                            return valid

            if resp.status_code in (200, 404, 429, 503):
                for candidate in FALLBACK_GEMINI_MODELS:
                    if candidate in tried:
                        continue
                    tried.add(candidate)
                    model = candidate
                    resp = await _post_generate_content(client, GEMINI_API_BASE, model, req_headers, body)
                    if resp.status_code == 200:
                        valid = _extract_valid_items(resp, model)
                        if valid:
                            _CACHED_WORKING_MODEL = model
                            return valid
                    elif resp.status_code not in (404, 429, 503):
                        break

            logger.warning("SortIQ Gemini audit HTTP %s for model=%s", resp.status_code, model)
            return None
    except (httpx.HTTPError, ValueError, KeyError, TypeError, IndexError) as exc:
        logger.warning("SortIQ Gemini audit exception: %s", type(exc).__name__)
        return None


async def run_waste_audit(
    *,
    text: str = "",
    image_base64: str | None = None,
    city_id: str = DEFAULT_CITY_ID,
) -> dict[str, Any]:
    clean_text = str(text or "").strip()
    image_info = parse_and_validate_image(image_base64)

    if not clean_text and not image_info:
        raise AuditValidationError(400, "Provide a waste photo or describe at least one item to audit.", "EMPTY_INPUT")

    rules_data = load_rules_data()
    cities = rules_data["cities"]
    resolved_city_id = city_id if city_id in cities else DEFAULT_CITY_ID
    city_name = cities[resolved_city_id]["name"]
    allowed_slugs = list(rules_data["materials"].keys())

    ai_items = await _call_gemini_audit(clean_text, image_info, city_name, allowed_slugs)
    if ai_items:
        result = resolve_audited_items(ai_items, resolved_city_id)
        result["audit_source"] = "gemini"
        return result

    if clean_text:
        fallback_items = fallback_parse_text(clean_text)
        result = resolve_audited_items(fallback_items, resolved_city_id)
        result["audit_source"] = "fallback"
        return result

    raise AuditValidationError(
        503,
        "Vision AI is temporarily offline for photo-only scans. Add a 2-word item description (e.g. 'pizza box') for instant offline sorting.",
        "IMAGE_NEEDS_TEXT_OFFLINE",
    )
