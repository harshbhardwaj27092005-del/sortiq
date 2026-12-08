from __future__ import annotations

import base64
import json
import sys
from pathlib import Path
from typing import Any

import httpx

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from main import app, rate_limiter  # noqa: E402
from services import auditor as auditor_mod  # noqa: E402


class SimpleResponse:
    def __init__(self, status_code: int, headers: dict[str, str], body: bytes) -> None:
        self.status_code = status_code
        self.headers = headers
        self.text = body.decode("utf-8", errors="replace")

    def json(self) -> Any:
        return json.loads(self.text)


def request(method: str, path: str, json_body: Any = None, headers: dict[str, str] | None = None) -> SimpleResponse:
    raw_headers: list[tuple[bytes, bytes]] = []
    body_bytes = b""
    if json_body is not None:
        body_bytes = json.dumps(json_body).encode("utf-8")
        raw_headers.append((b"content-type", b"application/json"))
        raw_headers.append((b"content-length", str(len(body_bytes)).encode("ascii")))
    if headers:
        for k, v in headers.items():
            raw_headers.append((k.lower().encode("latin-1"), v.encode("latin-1")))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": raw_headers,
        "client": ("127.0.0.1", 12345),
        "server": ("testserver", 80),
    }

    sent_body = False
    status_code = 500
    resp_headers: dict[str, str] = {}
    chunks: list[bytes] = []

    async def receive() -> dict[str, Any]:
        nonlocal sent_body
        if not sent_body:
            sent_body = True
            return {"type": "http.request", "body": body_bytes, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message: dict[str, Any]) -> None:
        nonlocal status_code, resp_headers
        if message["type"] == "http.response.start":
            status_code = int(message["status"])
            resp_headers = {
                k.decode("latin-1").lower(): v.decode("latin-1")
                for k, v in (message.get("headers") or [])
            }
        elif message["type"] == "http.response.body":
            chunks.append(message.get("body") or b"")

    coro = app(scope, receive, send)
    try:
        while True:
            coro.send(None)
    except StopIteration:
        pass
    return SimpleResponse(status_code, resp_headers, b"".join(chunks))


def _reset_rate_limiter() -> None:
    rate_limiter._hits.clear()


def test_health_and_rules_endpoints() -> None:
    _reset_rate_limiter()
    h = request("GET", "/api/health")
    assert h.status_code == 200
    assert h.json()["status"] == "ok"
    assert h.headers.get("x-content-type-options") == "nosniff"
    assert h.headers.get("x-frame-options") == "DENY"

    r = request("GET", "/api/rules")
    assert r.status_code == 200
    body = r.json()
    assert len(body["cities"]) == 5
    assert len(body["materials"]) == 22


def test_audit_empty_input_returns_400() -> None:
    _reset_rate_limiter()
    res = request("POST", "/api/audit", json_body={"text": "   ", "city_id": "campus_hostel"})
    assert res.status_code == 400


def test_audit_oversized_or_bad_image_returns_413_or_400() -> None:
    _reset_rate_limiter()
    bad_mime = request(
        "POST",
        "/api/audit",
        json_body={"image_base64": "data:text/html;base64,PGgxPkZha2U8L2gxPg==", "city_id": "delhi_mcd"},
    )
    assert bad_mime.status_code == 400

    huge_raw = base64.b64encode(b"A" * (4 * 1024 * 1024 + 512)).decode("ascii")
    too_big = request(
        "POST",
        "/api/audit",
        json_body={"image_base64": f"data:image/jpeg;base64,{huge_raw}", "city_id": "delhi_mcd"},
    )
    assert too_big.status_code == 413


def test_audit_gemini_mock_with_markdown_fences_and_unknown_slug(monkeypatch: Any) -> None:
    _reset_rate_limiter()
    monkeypatch.setenv("GEMINI_API_KEY", "test-fake-key")
    auditor_mod._CACHED_WORKING_MODEL = None

    fake_ai_json = {
        "items": [
            {
                "name": "Swollen Power Bank",
                "material_key": "ewaste_battery",
                "contamination_risk": "high",
                "contamination_reason": "Fire hazard in compactors.",
                "weight_g": 210,
            },
            {
                "name": "Mystery Foil Thing",
                "material_key": "totally_unknown_slug",
                "contamination_risk": "weird_level",
                "contamination_reason": "Mixed material.",
                "weight_g": 999999,
            },
        ]
    }
    fenced_text = f"```json\n{json.dumps(fake_ai_json)}\n```"

    class FakeAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> FakeAsyncClient:
            return self

        async def __aexit__(self, *args: Any) -> bool:
            return False

        async def post(self, url: str, **kwargs: Any) -> httpx.Response:
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": fenced_text}]}}]},
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr(httpx, "AsyncClient", FakeAsyncClient)

    res = request(
        "POST",
        "/api/audit",
        json_body={"text": "power bank and wrapper", "city_id": "bengaluru_bbmp"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["audit_source"] == "gemini"
    assert len(data["items"]) == 2
    assert data["items"][0]["material"] == "ewaste_battery"
    assert data["items"][1]["material"] == "unknown_residual"
    assert data["items"][1]["weight_g"] == 20000.0


def test_audit_gemini_404_triggers_model_discovery_retry(monkeypatch: Any) -> None:
    _reset_rate_limiter()
    monkeypatch.setenv("GEMINI_API_KEY", "test-fake-key")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-stale-model")
    auditor_mod._CACHED_WORKING_MODEL = None
    calls: list[str] = []

    class FakeAsyncClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> FakeAsyncClient:
            return self

        async def __aexit__(self, *args: Any) -> bool:
            return False

        async def post(self, url: str, **kwargs: Any) -> httpx.Response:
            calls.append(url)
            if len(calls) == 1:
                return httpx.Response(404, json={"error": {"message": "not found"}}, request=httpx.Request("POST", url))
            payload = {"items": [{"name": "PET Bottle", "material_key": "plastic_pet", "contamination_risk": "low", "weight_g": 28}]}
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]},
                request=httpx.Request("POST", url),
            )

        async def get(self, url: str, **kwargs: Any) -> httpx.Response:
            return httpx.Response(
                200,
                json={
                    "models": [
                        {"name": "models/gemini-2.5-flash", "supportedGenerationMethods": ["generateContent"]}
                    ]
                },
                request=httpx.Request("GET", url),
            )

    monkeypatch.setattr(httpx, "AsyncClient", FakeAsyncClient)

    res = request("POST", "/api/audit", json_body={"text": "water bottle", "city_id": "delhi_mcd"})
    assert res.status_code == 200
    assert len(calls) == 2
    assert "gemini-2.5-flash" in calls[1]
    assert res.json()["audit_source"] == "gemini"


def test_audit_falls_back_gracefully_when_no_api_key(monkeypatch: Any) -> None:
    _reset_rate_limiter()
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    auditor_mod._CACHED_WORKING_MODEL = None

    res = request(
        "POST",
        "/api/audit",
        json_body={"text": "greasy pizza box, aluminum can", "city_id": "mumbai_bmc"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["audit_source"] == "fallback"
    assert [i["material"] for i in data["items"]] == ["cardboard_greasy_mixed", "metal_aluminum"]


def test_audit_rate_limit_429(monkeypatch: Any) -> None:
    _reset_rate_limiter()
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    for _ in range(25):
        ok = request("POST", "/api/audit", json_body={"text": "paper", "city_id": "campus_hostel"})
        assert ok.status_code == 200
    blocked = request("POST", "/api/audit", json_body={"text": "paper", "city_id": "campus_hostel"})
    assert blocked.status_code == 429


def test_audit_gemini_timeout_falls_back_cleanly_and_uses_header_key(monkeypatch: Any) -> None:
    _reset_rate_limiter()
    monkeypatch.setenv("GEMINI_API_KEY", "super-secret-test-key")
    auditor_mod._CACHED_WORKING_MODEL = None
    seen_urls: list[str] = []
    seen_headers: list[dict[str, str]] = []

    class TimeoutClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> TimeoutClient:
            return self

        async def __aexit__(self, *args: Any) -> bool:
            return False

        async def post(self, url: str, **kwargs: Any) -> httpx.Response:
            seen_urls.append(url)
            seen_headers.append(dict(kwargs.get("headers") or {}))
            raise httpx.ReadTimeout("simulated Gemini read timeout")

    monkeypatch.setattr(httpx, "AsyncClient", TimeoutClient)

    res = request("POST", "/api/audit", json_body={"text": "pizza box", "city_id": "delhi_mcd"})
    assert res.status_code == 200
    assert res.json()["audit_source"] == "fallback"
    assert seen_urls and "super-secret-test-key" not in seen_urls[0]
    assert seen_headers and seen_headers[0].get("x-goog-api-key") == "super-secret-test-key"


def test_rate_limiter_ignores_spoofed_left_xff_header(monkeypatch: Any) -> None:
    _reset_rate_limiter()
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    for idx in range(25):
        ok = request(
            "POST",
            "/api/audit",
            json_body={"text": "paper", "city_id": "campus_hostel"},
            headers={"X-Forwarded-For": f"10.0.0.{idx}, 203.0.113.9"},
        )
        assert ok.status_code == 200
    blocked = request(
        "POST",
        "/api/audit",
        json_body={"text": "paper", "city_id": "campus_hostel"},
        headers={"X-Forwarded-For": "10.0.0.99, 203.0.113.9"},
    )
    assert blocked.status_code == 429


def test_audit_aq_key_recovers_from_404_via_fallback_model(monkeypatch: Any) -> None:
    _reset_rate_limiter()
    monkeypatch.setenv("GEMINI_API_KEY", "AQ.FakeStudioToken123")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-2.5-flash")
    auditor_mod._CACHED_WORKING_MODEL = None
    seen_urls: list[str] = []
    seen_bodies: list[dict[str, Any]] = []

    class StudioFallbackClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> StudioFallbackClient:
            return self

        async def __aexit__(self, *args: Any) -> bool:
            return False

        async def get(self, url: str, **kwargs: Any) -> httpx.Response:
            return httpx.Response(200, json={"models": []}, request=httpx.Request("GET", url))

        async def post(self, url: str, **kwargs: Any) -> httpx.Response:
            seen_urls.append(url)
            seen_bodies.append(dict(kwargs.get("json") or {}))
            if "gemini-2.5-flash:" in url:
                return httpx.Response(404, json={"error": {"code": 404}}, request=httpx.Request("POST", url))
            payload = {"items": [{"name": "Pizza Box", "material_key": "cardboard_greasy_mixed", "contamination_risk": "high", "weight_g": 220}]}
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]},
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr(httpx, "AsyncClient", StudioFallbackClient)

    res = request("POST", "/api/audit", json_body={"text": "pizza box", "city_id": "campus_hostel"})
    assert res.status_code == 200
    assert res.json()["audit_source"] == "gemini"
    assert len(seen_urls) == 2
    assert seen_urls[1].startswith("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent")
    assert seen_bodies[0]["contents"][0]["role"] == "user"


def test_audit_vertex_express_aq_key_falls_back_to_aiplatform_on_403(monkeypatch: Any) -> None:
    _reset_rate_limiter()
    monkeypatch.setenv("GEMINI_API_KEY", "AQ.FakeExpressToken123")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    auditor_mod._CACHED_WORKING_MODEL = None
    seen_urls: list[str] = []

    class ExpressFallbackClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> ExpressFallbackClient:
            return self

        async def __aexit__(self, *args: Any) -> bool:
            return False

        async def post(self, url: str, **kwargs: Any) -> httpx.Response:
            seen_urls.append(url)
            if url.startswith("https://generativelanguage.googleapis.com"):
                return httpx.Response(403, json={"error": {"code": 403}}, request=httpx.Request("POST", url))
            payload = {"items": [{"name": "Pizza Box", "material_key": "cardboard_greasy_mixed", "contamination_risk": "high", "weight_g": 220}]}
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]},
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr(httpx, "AsyncClient", ExpressFallbackClient)

    res = request("POST", "/api/audit", json_body={"text": "pizza box", "city_id": "campus_hostel"})
    assert res.status_code == 200
    assert res.json()["audit_source"] == "gemini"
    assert len(seen_urls) == 2
    assert seen_urls[1].startswith("https://aiplatform.googleapis.com/v1/publishers/google/models/")


def test_audit_recovers_from_503_and_invalid_json_without_caching_bad_model(monkeypatch: Any) -> None:
    _reset_rate_limiter()
    monkeypatch.setenv("GEMINI_API_KEY", "AQ.FakeStudioToken123")
    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash")
    auditor_mod._CACHED_WORKING_MODEL = None
    seen_urls: list[str] = []

    class FlakyModelClient:
        def __init__(self, *args: Any, **kwargs: Any) -> None:
            pass

        async def __aenter__(self) -> FlakyModelClient:
            return self

        async def __aexit__(self, *args: Any) -> bool:
            return False

        async def post(self, url: str, **kwargs: Any) -> httpx.Response:
            seen_urls.append(url)
            if "gemini-3.5-flash:" in url:
                return httpx.Response(
                    200,
                    json={"candidates": [{"content": {"parts": [{"text": "not valid json {["}]}}]},
                    request=httpx.Request("POST", url),
                )
            payload = {"items": [{"name": "PET Bottle", "material_key": "plastic_pet", "contamination_risk": "low", "weight_g": 28}]}
            return httpx.Response(
                200,
                json={"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]},
                request=httpx.Request("POST", url),
            )

    monkeypatch.setattr(httpx, "AsyncClient", FlakyModelClient)

    res = request("POST", "/api/audit", json_body={"text": "pet bottle", "city_id": "campus_hostel"})
    assert res.status_code == 200
    assert res.json()["audit_source"] == "gemini"
    assert auditor_mod._CACHED_WORKING_MODEL == "gemini-3.5-flash-lite"
    assert seen_urls[1].startswith("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent")
