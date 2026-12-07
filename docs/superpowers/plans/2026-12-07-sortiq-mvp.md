# SortIQ MVP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and verify **SortIQ**, a zero-login AI waste contamination auditor, city-rule matcher, and diversion telemetry PWA for Arbiter Hacks V1 (`Theme Track: Rethinking Waste`).

**Architecture:** Python FastAPI backend (`backend/`) handles `POST /api/audit` via Gemini Multimodal (`v1beta` with `404` model auto-discovery fallback) constrained to a 22-slug material taxonomy, then resolves exact bin routing, prep steps, and EPA/IPCC CO₂e diversion math deterministically via `city_rules.json`. A zero-framework vanilla HTML/CSS/JS PWA (`frontend/`) provides client-side image compression, offline 55+ item rule lookup (`offline-auditor.js`), IndexedDB impact telemetry + SVG charts + CSV/Pickup Slip exports, and a build minifier (`scripts/build_min.js`) emitting `frontend/dist/`.

**Tech Stack:** Python 3.11+, FastAPI, httpx, pydantic, pytest, vanilla HTML5/CSS3/ES6, IndexedDB, Service Worker (`Network-First` shell), Node `scripts/build_min.js`.

**Spec:** [2026-12-07-sortiq-design.md](file:///c:/Users/harsh/Downloads/Harsh/sortiq/docs/superpowers/specs/2026-12-07-sortiq-design.md)

## Global Constraints

- Workspace root: `c:\Users\harsh\Downloads\Harsh\sortiq\`.
- Zero login walls: judges immediately run scans, switch cities, view analytics, and export CSVs without auth.
- `GEMINI_API_KEY` stays strictly server-side; frontend never holds API secrets.
- Closed canonical `22` `material_key` slugs; bin colors, `prep_steps`, `split_targets`, and `co2e_kg_per_kg` never come from LLM free-text generation.
- `sanitary_medical`, `styrofoam_eps`, and `unknown_residual` resolve to `0%` diverted; `ewaste_*` resolves to `100%` diverted; `split_action` items divide weight cleanly across `split_targets` so bin totals equal 100% of batch weight.
- `api.js` calls Render origin directly (`<meta name="sortiq-api-base">`) with `35000ms` timeout, staged loading messages (`4.5s` waking, `14s` slow), and Retry.
- Strict `.textContent` DOM rendering everywhere (zero `innerHTML` with API or user strings).
- Existing Python test environment available locally at `c:\Users\harsh\Downloads\Harsh\bugbuddy\backend\venv\Scripts\python.exe` (for running `pytest` without reinstalling).

## Review Focus

1. **Malformed AI JSON or unknown `material_key` slug:** Validator in `auditor.py` strips markdown fences, clamps `weight_g` (`5–20000`), validates `contamination_risk` enum, maps unknown slugs to `unknown_residual`, and falls back to `rules_engine.audit_text_fallback` if JSON parsing fails completely (pinned in Task 2).
2. **Invalid or oversized payloads (`> 4 MB` decoded image, non-image data URI, or empty text+image):** `POST /api/audit` validates payload cleanly and returns `400` or `413` JSON error rather than crashing with `500` (pinned in Task 2).
3. **Split-action diversion & chart bin math consistency:** `split_targets` sum across `dry` / `wet` / `ewaste` / `landfill` equals exact `item.weight_g` (`diverted_g <= weight_g`) both in `rules_engine.py` and client-side `offline-auditor.js` weight edits (pinned in Task 1 & Task 3).
4. **Image-only scan during offline / API timeout (`35s`):** Photo preview stays visible, spinner resets cleanly, user sees non-blocking quick-chip + 2-word fallback prompt plus **Retry AI** (pinned in Task 4).
5. **CSV formula injection & XSS safety:** DOM rendering uses `.textContent` only, and `exportLedgerCsv()` escapes double quotes, newlines, and leading formula chars (`=`, `+`, `-`, `@`) (pinned in Task 3 & Task 4).

---

### Task 1: City Rules Taxonomy & Deterministic Impact Engine

**Files:**
- Create: `backend/data/city_rules.json`
- Create: `backend/services/__init__.py`
- Create: `backend/services/rules_engine.py`
- Create: `backend/tests/__init__.py`
- Create: `backend/tests/test_rules_engine.py`

**Interfaces:**
- Produces in `backend/services/rules_engine.py`:
  - `load_rules_data() -> dict`
  - `list_cities() -> list[dict]`
  - `resolve_audited_items(raw_items: list[dict], city_id: str) -> dict` returning `{city_id, city_name, bins, items, batch_summary}`
  - `fallback_parse_text(text: str) -> list[dict]` returning raw candidate dicts (`name, material_key, contamination_risk, contamination_reason, weight_g`) matching the 55+ item keyword ruleset.

- [ ] **Step 1: Write the failing unit tests in `backend/tests/test_rules_engine.py`**

Tests to include:
1. `test_city_rules_schema_and_22_slugs`: asserts all 5 cities (`delhi_mcd`, `bengaluru_bbmp`, `mumbai_bmc`, `sf_recology`, `campus_hostel`) exist and all 22 canonical `material_key` slugs have `co2e_kg_per_kg`, `default_weight_g`, and routing entries.
2. `test_split_action_pizza_box_diversion_math`: asserts `cardboard_greasy_mixed` (`220g`) in `bengaluru_bbmp` routes as `split_action` with `bin_weights` (`dry: 110, wet: 110`) summing to `220g`, `diverted_g == 220`, and `diversion_rate_pct == 100`.
3. `test_sanitary_zero_diversion_vs_ewaste_full_diversion`: asserts `sanitary_medical` (`100g`) produces `diverted_g == 0` while `ewaste_battery` (`80g`) produces `diverted_g == 80`.
4. `test_unknown_material_falls_back_conservatively`: asserts `'mystery_alien_foam'` maps to `unknown_residual` with `diverted_g == 0` and never raises `KeyError`.
5. `test_fallback_parse_text_multi_item`: parses `"greasy pizza box, empty glass bottle, old usb cable"` into 3 separate raw items (`cardboard_greasy_mixed`, `glass_clean`, `ewaste_charger_cable`).

- [ ] **Step 2: Run pytest to verify failure**

Run: `c:\Users\harsh\Downloads\Harsh\bugbuddy\backend\venv\Scripts\python.exe -m pytest backend/tests/test_rules_engine.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'services'`)

- [ ] **Step 3: Create `backend/data/city_rules.json` and implement `backend/services/rules_engine.py`**

Define all `5` city presets (`delhi_mcd`, `bengaluru_bbmp`, `mumbai_bmc`, `sf_recology`, `campus_hostel`), `22` canonical material definitions with `co2e_kg_per_kg`, `default_weight_g`, `prep_steps`, `split_targets`, `default_contamination_risk`, plus `55+` keyword matching entries for deterministic offline/fallback parsing.

- [ ] **Step 4: Run pytest to verify Task 1 passes**

Run: `c:\Users\harsh\Downloads\Harsh\bugbuddy\backend\venv\Scripts\python.exe -m pytest backend/tests/test_rules_engine.py -v`
Expected: PASS (`5 passed`)

- [ ] **Step 5: Commit Task 1**

```bash
git add backend/data/city_rules.json backend/services/__init__.py backend/services/rules_engine.py backend/tests/__init__.py backend/tests/test_rules_engine.py
git commit -m "feat: add 22-slug waste taxonomy, 5 city rule packs, and diversion telemetry engine"
```

---

### Task 2: FastAPI Backend, Gemini Multimodal Auditor & Rate Limiter

**Files:**
- Create: `backend/requirements.txt`
- Create: `backend/services/rate_limit.py`
- Create: `backend/services/auditor.py`
- Create: `backend/main.py`
- Create: `backend/tests/test_audit_api.py`

**Interfaces:**
- Consumes from Task 1: `list_cities()`, `resolve_audited_items(raw_items, city_id)`, `fallback_parse_text(text)`, `load_rules_data()`
- Produces HTTP endpoints on FastAPI `app`:
  - `GET /api/health` -> `{"status": "ok", "service": "sortiq-api"}`
  - `GET /api/rules` -> `{"cities": [...], "materials": {...}}`
  - `POST /api/audit` accepting `{text?: str, image_base64?: str, city_id: str, mode?: str}` -> `{city_id, city_name, audit_source, bins, items, batch_summary}`

- [ ] **Step 1: Write failing API tests in `backend/tests/test_audit_api.py`**

Tests to include:
1. `test_health_and_rules_endpoints`: `200 OK` on `/api/health` and `/api/rules` with security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`).
2. `test_audit_empty_input_returns_400`: empty `text` and no `image_base64` -> `400`.
3. `test_audit_oversized_or_bad_image_returns_413_or_400`: `> 4 MB` base64 image -> `413`; non-image prefix (`data:text/html;base64,...`) -> `400`.
4. `test_audit_gemini_mock_with_markdown_fences_and_unknown_slug`: mocks `httpx.AsyncClient.post` returning fenced JSON with one valid item (`ewaste_battery`) and one unknown slug (`weird_slug`) -> clamps/maps cleanly (`200 OK`, `audit_source == "gemini"`).
5. `test_audit_gemini_404_triggers_model_discovery_retry`: first Gemini POST returns `404`, `models.list` returns `gemini-3.6-flash`, retry succeeds.
6. `test_audit_falls_back_gracefully_when_no_api_key`: with `GEMINI_API_KEY` unset and text provided -> `200 OK`, `audit_source == "fallback"`.
7. `test_audit_rate_limit_429`: exceeding 25 req/min returns `429`.

- [ ] **Step 2: Run pytest to verify failure**

Run: `c:\Users\harsh\Downloads\Harsh\bugbuddy\backend\venv\Scripts\python.exe -m pytest backend/tests/test_audit_api.py -v`
Expected: FAIL (`ModuleNotFoundError: No module named 'main'`)

- [ ] **Step 3: Implement `rate_limit.py`, `auditor.py`, `main.py`, and `requirements.txt`**

Key implementation details:
- Sliding-window IP rate limiter (`25 req/60s`).
- `auditor.py` checks `GEMINI_API_KEY` from env; builds structured JSON multimodal prompt instructing Gemini to classify each visible/noted item into the `22` canonical slugs, treat `text` alongside image as condition note/non-duplicate extras, handles `404` model discovery via `/v1beta/models`, validates & strips markdown fences, and falls back to `fallback_parse_text` cleanly on failure when text is present (or returns friendly `503` code `"IMAGE_NEEDS_TEXT_OFFLINE"` if image-only without AI).
- Pure-ASGI security headers middleware (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`) and `ALLOWED_ORIGINS` CORS.

- [ ] **Step 4: Run full backend test suite**

Run: `c:\Users\harsh\Downloads\Harsh\bugbuddy\backend\venv\Scripts\python.exe -m pytest backend/tests -v`
Expected: PASS (`12 passed`)

- [ ] **Step 5: Commit Task 2**

```bash
git add backend/requirements.txt backend/services/rate_limit.py backend/services/auditor.py backend/main.py backend/tests/test_audit_api.py
git commit -m "feat: implement FastAPI multimodal audit API, rule validation, and rate limiting"
```

---

### Task 3: Offline Rules Mirror, Client Auditor, State, IndexedDB & API Client

**Files:**
- Create: `frontend/data/offline_rules.json` (synced directly from `backend/data/city_rules.json`)
- Create: `frontend/js/state.js`
- Create: `frontend/js/offline-auditor.js`
- Create: `frontend/js/db.js`
- Create: `frontend/js/api.js`
- Create: `tests/test_frontend_logic.js`

**Interfaces:**
- Produces on `window.SortIQ`:
  - `state`: `{ get(k), set(k, v), subscribe(fn) }` (stores `city_id`, `theme`, `lastAudit`)
  - `offlineAuditor`: `{ setRulesData(data), getRulesData(), listCities(), recomputeBatch(items, cityId), auditOfflineText(text, cityId) }`
  - `db`: `{ logAudit(batch), listAudits(), clearAudits(), computeLedgerStats(audits), buildPickupManifestText(audits, cityName), exportLedgerCsv(audits), getDemoAudits() }`
  - `api`: `{ fetchRules(), auditBatch(payload, opts) }` (`35000ms` timeout, `4500ms`/`14000ms` `onStageChange`, `isTimeout` / `needsTextFallback` error flags)

- [ ] **Step 1: Sync `frontend/data/offline_rules.json` from `backend/data/city_rules.json` and write failing Node unit tests `tests/test_frontend_logic.js`**

Tests to verify:
1. `offlineAuditor.auditOfflineText('greasy pizza box, aluminum can, cracked phone charger', 'bengaluru_bbmp')` returns 3 items matching exact backend `split_targets`, `diverted_g`, and `co2e_saved_kg`.
2. `offlineAuditor.recomputeBatch(items, cityId)` updates totals accurately when user edits an item's `weight_g`.
3. `db.exportLedgerCsv(audits)` neutralizes formula-injection prefixes (`=SUM(A1)` -> `'=SUM(A1)`), quotes commas/newlines cleanly.
4. `db.buildPickupManifestText(audits, cityName)` produces grouped Dry / Wet / E-Waste totals in kg + CO₂e saved.
5. `api.auditBatch` aborts cleanly at custom `timeoutMs` (`isTimeout === true`) and triggers `onStageChange`.

- [ ] **Step 2: Run Node test to verify failure**

Run: `node tests/test_frontend_logic.js`
Expected: FAIL (`Cannot find module` / `SortIQ.offlineAuditor` undefined)

- [ ] **Step 3: Implement `state.js`, `offline-auditor.js`, `db.js`, and `api.js`**

Write cleanly with IndexedDB (`sortiq_db`, `localStorage` fallback for headless/private tabs) and zero `innerHTML`.

- [ ] **Step 4: Run `tests/test_frontend_logic.js`**

Run: `node tests/test_frontend_logic.js`
Expected: PASS (`ALL_FRONTEND_LOGIC_TESTS_PASSED`)

- [ ] **Step 5: Commit Task 3**

```bash
git add frontend/data/offline_rules.json frontend/js/state.js frontend/js/offline-auditor.js frontend/js/db.js frontend/js/api.js tests/test_frontend_logic.js
git commit -m "feat: add offline rules auditor, client impact math, CSV safe export, and IndexedDB store"
```

---

### Task 4: PWA Frontend UI (Scanner, City Rules, Impact Telemetry & Quiz)

**Files:**
- Create: `frontend/index.html`
- Create: `frontend/css/variables.css`
- Create: `frontend/css/styles.css`
- Create: `frontend/js/scanner.js`
- Create: `frontend/js/rules.js`
- Create: `frontend/js/impact.js`
- Create: `frontend/js/quiz.js`
- Create: `frontend/js/app.js`
- Create: `frontend/manifest.json`
- Create: `frontend/offline.html`
- Create: `frontend/sw.js`
- Create: `frontend/assets/icon.svg` (+ generate PNG icons cleanly via Node/Python/PS if needed or reuse crisp SVG + PNGs)

**Interfaces:**
- Consumes Task 3 `window.SortIQ.{state, offlineAuditor, db, api}`.
- Renders 4 hash routes (`#scan`, `#rules`, `#impact`, `#quiz`) with Light/Dark theme toggle, mobile (`375px`) + desktop (`>= 860px` 2-col layout) responsiveness, zero `innerHTML` with API strings, and offline image-only prompt fallback chips.

- [ ] **Step 1: Write failing DOM flow test `tests/test_dom_flows.js`**

Uses Node `vm` + minimal DOM harness (or local verification) to verify all 4 view modules (`scanner`, `rules`, `impact`, `quiz`) initialize cleanly, sample preset populates and audits into result cards, weight edit updates batch telemetry, logging saves to `db`, and CSV/Manifest buttons generate output without throwing.

- [ ] **Step 2: Create PWA shell (`index.html`, `variables.css`, `styles.css`, `manifest.json`, `offline.html`, `sw.js`, `assets/icon.svg`)**

Design crisp eco-tech palette: deep slate `#0D1318` dark surface / `#F4F7F5` high-contrast light surface, emerald `#22C55E` (Wet/Diverted), sky blue `#38BDF8` (Dry Recycling), amber `#F59E0B` (Split/Prep Warning), violet `#A78BFA` (E-Waste), crimson `#F87171` (Reject/Hazard).

- [ ] **Step 3: Implement `scanner.js`, `rules.js`, `impact.js`, `quiz.js`, `app.js`**

- `scanner.js`: Drag/drop + camera `<input type="file" accept="image/*" capture="environment">`, Canvas JPEG compressor (`<= 1024px`), 3 one-tap demo presets (*"Mixed Campus Lunch"*, *"Hostel E-Waste Drawer"*, *"Tricky Coffee Run"*), text notes/items input, staged loading + Retry + offline image fallback chips, editable item weight (`<input type="number">`) before tapping **"Log Batch to Impact Ledger"**.
- `rules.js`: Searchable 55+ item lookup table & active city bin reference cards.
- `impact.js`: 4 KPI cards (`Total Audited kg`, `Diversion Rate %`, `CO₂e Saved kg`, `Contamination Saves`), custom inline SVG stacked bin-distribution bar chart (Dry / Wet / E-Waste / Reject), audit history list, **"Load 1-Week Demo Telemetry"**, **"Copy Pickup / Kabadi Slip"**, **"Download CSV"**, and **"Clear Ledger"**.
- `quiz.js`: 7 interactive "Contamination Trap" mini-quiz questions with explanation + score streak.
- `sw.js`: Network-first for HTML/CSS/JS/JSON (`sortiq-v1`), cache-first for `/assets/` icons.

- [ ] **Step 4: Run `tests/test_dom_flows.js` and `node --check` on all JS files**

Run: `node tests/test_dom_flows.js`
Expected: PASS

- [ ] **Step 5: Commit Task 4**

```bash
git add frontend/ tests/test_dom_flows.js
git commit -m "feat: build SortIQ responsive PWA views (Scanner, City Rules, Impact Telemetry, Quiz)"
```

---

### Task 5: Production Build Script, Deploy Configs, Docs & Full Verification

**Files:**
- Create: `scripts/build_min.js`
- Create: `vercel.json`
- Create: `render.yaml`
- Create: `README.md`
- Create: `.gitignore`

- [ ] **Step 1: Implement `scripts/build_min.js` (emitting `frontend/dist/`), `vercel.json`, `render.yaml`, `.gitignore`, `README.md`**

`vercel.json` sets `"buildCommand": "node scripts/build_min.js"`, `"outputDirectory": "frontend/dist"`, `Cache-Control: no-cache` for `/sw.js`, and security headers. `render.yaml` configures FastAPI `uvicorn main:app --host 0.0.0.0 --port $PORT`.

- [ ] **Step 2: Build `frontend/dist/` and syntax-validate every built JS file**

Run: `node scripts/build_min.js` and `node --check` on all `frontend/dist/js/*.js` and `frontend/dist/sw.js`.
Expected: `BUILD_MIN_OK` + zero syntax errors.

- [ ] **Step 3: Re-run full verification suite (`pytest` + Node unit + Node DOM checks against `frontend/dist/`)**

Run:
1. `c:\Users\harsh\Downloads\Harsh\bugbuddy\backend\venv\Scripts\python.exe -m pytest backend/tests -v`
2. `node tests/test_frontend_logic.js`
3. `node tests/test_dom_flows.js`
Expected: All suites report 100% PASS after final edit.

- [ ] **Step 4: Commit Task 5**

```bash
git add .gitignore scripts/build_min.js vercel.json render.yaml README.md
git commit -m "chore: add production build minifier, Vercel/Render deploy config, and README"
```
