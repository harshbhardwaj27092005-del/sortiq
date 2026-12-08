from __future__ import annotations

import os
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from services.auditor import AuditValidationError, run_waste_audit
from services.rate_limit import SlidingWindowRateLimiter
from services.rules_engine import DEFAULT_CITY_ID, list_cities, load_rules_data

load_dotenv()

DEFAULT_ORIGINS = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://localhost:5500",
    "http://127.0.0.1:5500",
    "http://localhost:8000",
    "http://127.0.0.1:8000",
    "https://sortiq-five.vercel.app",
    "https://sortiq-harsh-89ae.vercel.app",
    "https://sortiq.vercel.app",
]


def _allowed_origins() -> list[str]:
    env_raw = (os.environ.get("ALLOWED_ORIGINS") or "").strip()
    if not env_raw:
        return DEFAULT_ORIGINS
    return [origin.strip().rstrip("/") for origin in env_raw.split(",") if origin.strip()]


app = FastAPI(title="SortIQ API", version="1.0.0")
rate_limiter = SlidingWindowRateLimiter(max_requests=25, window_seconds=60)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Accept"],
)


class SecurityHeadersMiddleware:
    def __init__(self, asgi_app: Any) -> None:
        self.app = asgi_app

    async def __call__(self, scope: dict[str, Any], receive: Any, send: Any) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        async def send_with_headers(message: dict[str, Any]) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers") or [])
                headers.extend(
                    [
                        (b"x-content-type-options", b"nosniff"),
                        (b"x-frame-options", b"DENY"),
                        (b"referrer-policy", b"no-referrer"),
                    ]
                )
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, send_with_headers)


app.add_middleware(SecurityHeadersMiddleware)


class AuditRequest(BaseModel):
    text: str = Field(default="", max_length=4000)
    image_base64: str | None = Field(default=None)
    city_id: str = Field(default=DEFAULT_CITY_ID, max_length=64)
    mode: str = Field(default="concise", max_length=32)


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        parts = [p.strip() for p in forwarded.split(",") if p.strip()]
        if parts:
            # Rightmost entry is appended by the edge reverse proxy and cannot be spoofed by left-side headers.
            return parts[-1]
    return request.client.host if request.client else "unknown"


@app.get("/api/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "sortiq-api"}


@app.get("/api/rules")
async def get_rules() -> dict[str, Any]:
    data = load_rules_data()
    return {
        "cities": list_cities(),
        "materials": data["materials"],
    }


@app.post("/api/audit")
async def audit_waste(payload: AuditRequest, request: Request) -> JSONResponse:
    allowed, retry_after = rate_limiter.allow(_client_ip(request))
    if not allowed:
        return JSONResponse(
            status_code=429,
            content={"error": "Rate limit exceeded (25 audits/min). Wait a moment and retry.", "code": "RATE_LIMIT"},
            headers={"Retry-After": str(retry_after)},
        )

    try:
        result = await run_waste_audit(
            text=payload.text,
            image_base64=payload.image_base64,
            city_id=payload.city_id,
        )
        return JSONResponse(status_code=200, content=result)
    except AuditValidationError as exc:
        return JSONResponse(
            status_code=exc.status_code,
            content={"error": exc.message, "code": exc.code},
        )
