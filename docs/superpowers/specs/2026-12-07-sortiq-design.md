# SortIQ — Design Specification (Arbiter Hacks V1 · Theme Track: "Rethinking Waste")

**Date:** 2026-12-07
**Workspace:** `c:\Users\harsh\Downloads\Harsh\sortiq\`
**Target Event:** Arbiter Hacks V1 (`Theme Track: Rethinking Waste`) — Deadline Dec 20, 2026 (9:00 PM PST)

---

## 1. Intent & Problem Statement

Standard recycling/waste apps only classify an item label (*"this is cardboard"*), which still fails in the real world for three reasons:
1. **Contamination blindness:** A greasy pizza box lid vs clean lid, a wet paper coffee cup with plastic lining, or a half-full bottle ruins an entire dry-recycling batch ("wish-cycling").
2. **City & campus mismatch:** What goes in Blue/Dry vs Green/Wet vs Special E-Waste differs completely across municipalities (e.g., Delhi MCD, Bengaluru BBMP, Mumbai BMC, US EPA / San Francisco, or a College Hostel Campus).
3. **No measurable proof:** Students, households, and campuses rarely know *how many grams/kg* they diverted, *how much CO₂e* they avoided, or *how many contaminated batches* they prevented.

**SortIQ** solves all three in one zero-friction, mobile-and-desktop Progressive Web App: snap a photo or type/batch-scan items → detect contamination traps + prep steps tailored to your active City Rule Pack → log verified diversion weight, CO₂e saved, and contamination saves into an exportable impact ledger.

---

## 2. Approaches Considered

1. **Approach 1 (Selected): `SortIQ` — AI Contamination Auditor, City-Rule Matcher & Diversion Telemetry PWA**
   - *Stack:* Python FastAPI backend (Gemini Multimodal Vision + deterministic City Rule Engine + CO₂e/Diversion Telemetry) + zero-framework vanilla HTML/CSS/JS offline-first PWA (`IndexedDB` + Service Worker + custom inline SVG analytics + CSV/JSON audit export).
   - *Why chosen:* Directly maximizes all Arbiter Hacks V1 judging weights (**Technical Execution 35%**, **Innovation 25%**, **Polish 25%**, **Demo Clarity 15%**) and gives judges a live, zero-login scanner plus hard numbers answering the mandatory *"how waste is measured"* theme requirement.
2. **Approach 2: `MessLoop` — Surplus Food Rescue & Spoilage Window Router**
   - *Trade-off:* Good social narrative, but multi-party NGO dispatch feels simulated in a solo hackathon demo and has less computer-vision/rules complexity.
3. **Approach 3: `PromptShield` — General Track API Security Auditor**
   - *Trade-off:* Competes in the much larger General Track for the identical `$2,100` prize pool instead of leveraging Theme Track focus.

---

## 3. Goals, Non-Goals & Anti-Goals

### Goals
- **Zero-Login Judge Flow:** Anyone opening the live URL immediately runs live photo scans, text/multi-item scans, sample presets (e.g., *"Greasy Pizza Box + Glass Bottle + Old USB Cable"*), city rule switching, and analytics without signup walls.
- **Multi-Item & Contamination Audit (`POST /api/audit`):**
  - Accepts an uploaded/camera image (base64 JPEG/PNG/WebP up to 4 MB), a text description (up to 4,000 chars), or both, plus `city_id` (`delhi_mcd`, `bengaluru_bbmp`, `mumbai_bmc`, `sf_recology`, `campus_hostel`).
  - Uses Gemini Multimodal (`v1beta` with `models.list` `404` auto-discovery fallback like our proven pattern) to detect **multiple items per input**, identify material composition & contamination state (grease, moisture, food residue, mixed layers, battery/e-waste hazards), and return structured JSON validated strictly server-side.
  - Cross-checks AI output against a **deterministic local City Rule Engine** (`backend/data/city_rules.json` + mirrored `frontend/data/offline_rules.json`) so bin colors, local acceptance rules, prep steps, and weight/CO₂e emission factors are never hallucinated.
- **Built-in Measurability & Telemetry:**
  - Every audited batch computes:
    - `estimated_weight_g` (editable/adjustable per item on screen before logging!)
    - `diverted_weight_g` (items routed to Recycling, Compost/Wet, E-Waste, or Reuse rather than Landfill)
    - `co2e_saved_kg` (EPA WARM / material-specific IPCC emission-factor table in `backend/services/impact.py`, e.g., Aluminum `~9.1 kg CO2e/kg`, PET Plastic `~1.5 kg`, Cardboard/Paper `~0.9 kg`, E-Waste metals `~4.2 kg`, Food Compost vs landfill methane `~0.65 kg`)
    - `contamination_risk_prevented` (`high` / `medium` / `low`, counting prevented wish-cycling incidents!)
  - Stores audits locally in `IndexedDB` (`sortiq_db`) with 1-tap **CSV Audit Export**, **Campus Pickup / Kabadi Manifest Summary**, and **Visual Analytics Dashboard** (diversion rate %, bin breakdown bar chart, CO₂e trend, contamination saves).
- **Offline-First & Deterministic Fallback:**
  - If Gemini API is unavailable, rate-limited, or user is offline, a rich **50+ tricky-item deterministic audit engine** parses text queries seamlessly so the app *never* crashes or spins forever.
  - Includes a **Quick Challenge / Contamination Quiz** tab (5–8 tricky sorting scenarios) for educational engagement.

### Non-Goals
- No mandatory user accounts, OAuth, or external hosted database required (zero login wall for judges; client-owned IndexedDB + stateless FastAPI compute keeps hosting free and reliable).
- No physical IoT/Arduino hardware dependency.

### Anti-Goals
- Never expose `GEMINI_API_KEY` in frontend JS.
- Never silently fail or freeze on spinner during Render cold start (`35s` timeout + staged status + Retry + graceful deterministic fallback).
- Never render unescaped AI strings via `innerHTML` (strict `.textContent` rendering everywhere).

---

## 4. Architecture & File Structure

```text
c:\Users\harsh\Downloads\Harsh\sortiq\
├── backend/
│   ├── main.py                  # FastAPI app, CORS, pure-ASGI security headers, rate limiter
│   ├── requirements.txt
│   ├── data/
│   │   └── city_rules.json      # 5 city/campus bin systems + material CO2e & weight benchmarks
│   ├── services/
│   │   ├── auditor.py           # Gemini Multimodal + deterministic fallback + JSON schema validator
│   │   ├── rules_engine.py      # City rule resolver, contamination checks, impact calculations
│   │   └── rate_limit.py        # Sliding-window IP rate limiter (25 req/min)
│   └── tests/
│       └── test_audit.py        # pytest unit + integration suite (rules, fallback, parser, CORS, rate limit)
├── frontend/
│   ├── index.html               # 4 views: Scanner (#scan), City Guide (#rules), Impact Ledger (#impact), Waste Quiz (#quiz)
│   ├── manifest.json
│   ├── offline.html
│   ├── sw.js                    # Network-first for app shell code, cache-first for static assets
│   ├── css/
│   │   ├── variables.css        # Eco-tech high-contrast Dark + Light tokens
│   │   └── styles.css           # Mobile-first + clean desktop responsive 2-col layout
│   ├── js/
│   │   ├── state.js             # Active city preset, theme, state store
│   │   ├── db.js                # IndexedDB persistence + CSV / Pickup Manifest exporter
│   │   ├── api.js               # Fetch /api/audit with staged loading, 35s timeout, Retry
│   │   ├── offline-auditor.js   # Local 50+ item fallback + city rule lookup + impact math
│   │   ├── scanner.js           # Camera/upload preview + client compression + sample batch chips + result cards
│   │   ├── impact.js            # SVG charts, KPI telemetry cards, audit history table, CSV download
│   │   ├── rules.js             # Interactive City Rule Pack explorer + searchable item matrix
│   │   ├── quiz.js              # Interactive "Spot the Contamination Trap" mini-quiz
│   │   └── app.js               # Hash router, theme toggle, SW update handler
│   ├── data/
│   │   └── offline_rules.json   # Mirrors city rules + 50+ tricky items for offline mode
│   └── assets/                  # Clean brand SVG icon + PWA PNG icons
├── scripts/
│   └── build_min.js             # Zero-dep CSS/JS minifier emitting frontend/dist/
├── docs/superpowers/specs/
│   └── 2026-12-07-sortiq-design.md
├── vercel.json                  # Serves frontend/dist
└── README.md
```

---

## 5. Key API Contract (`POST /api/audit`) & Deterministic Contracts

### 5.1 AI-to-Rule-Engine Boundary & Image/Text Semantics
- **Closed Canonical Taxonomy (`22` slugs in `city_rules.json`):** Gemini classifies every detected item into a closed set of canonical `material_key` slugs (e.g., `paper_clean`, `cardboard_clean`, `cardboard_greasy_mixed`, `plastic_pet`, `plastic_hdpe`, `plastic_mlp_film`, `plastic_contaminated`, `coffee_cup_lined`, `tetra_pak`, `glass_clean`, `metal_aluminum`, `metal_steel`, `food_organic`, `garden_green`, `ewaste_battery`, `ewaste_charger_cable`, `ewaste_appliance`, `blister_pack`, `textile_wearable`, `sanitary_medical`, `styrofoam_eps`, `unknown_residual`) plus `contamination_risk` (`none|low|medium|high`), `reason`, and bounded `weight_g` (`5–20000`). Unknown slugs safely fall back to `unknown_residual`.
- **No Hallucinated Rules or Factors:** `rules_engine.py` (and mirrored `offline-auditor.js`) deterministically looks up `bin_key`, `bin_label`, `prep_steps`, `split_targets`, and `co2e_kg_per_kg` from `city_rules.json` — AI never invents municipal bin colors or emission numbers.
- **Image + Text Combined Semantics:** When both `image_base64` and `text` are sent, the prompt instructs Gemini to inspect the photo for visible items and treat `text` as clarification/condition notes (e.g., *"inside is greasy"*) plus any non-duplicated extra items.
- **Offline / Outage on Image-Only Scans:** Deterministic fallback parses text locally (`55+` item rules). If an image-only scan (`text` empty) fails offline or hits a timeout, `scanner.js` keeps the photo preview visible, prompts the user to type 2–3 words or tap quick fallback chips (`Pizza Box`, `Plastic Bottle`, `Coffee Cup`, `Old Cable`) for instant offline auditing, and provides **Retry AI**.

### 5.2 Exact Measurement & Telemetry Formulas
- **Split-Action Ratio (`split_targets`):** Items with multi-part sorting (e.g., `cardboard_greasy_mixed` pizza box = `0.5` Dry + `0.5` Wet; `coffee_cup_lined` = `0.15` Dry sleeve + `0.85` Reject/Landfill) divide `weight_g` cleanly across their city-resolved target bins so Impact Ledger bar charts always sum to 100% of total weight.
- **Stream Diversion Credit:** Items routed to `dry`, `wet` (when city supports composting), `ewaste`, or `reuse` count toward `diverted_weight_g`. Hazardous/sanitary/reject (`sanitary_medical`, `styrofoam_eps`, `unknown_residual`) resolve to safe disposal (`0g diverted`) so diversion % is never artificially inflated. E-waste recovery (`ewaste_*`) counts as `100%` diverted from general landfill.
- **Contamination Saves:** Counts items with `contamination_risk` in `{"medium", "high"}` (hidden contamination traps or mandatory prep catches) when the user confirms **"Log Batch to Impact Ledger"**. Users can edit item weights or adjust before logging, and telemetry recalculates live client-side.

### 5.3 Request & Validated Response (`POST /api/audit`)

**Request (`application/json`):**
```json
{
  "text": "Half-greasy pizza box, empty PET soda bottle with cap, and swollen lithium power bank",
  "image_base64": "data:image/jpeg;base64,...",
  "city_id": "bengaluru_bbmp",
  "mode": "concise"
}
```

**Validated Response (`200 OK`):**
```json
{
  "city_id": "bengaluru_bbmp",
  "city_name": "Bengaluru (BBMP 3-Bin)",
  "audit_source": "gemini | fallback",
  "batch_summary": {
    "item_count": 3,
    "divertible_count": 3,
    "diversion_rate_pct": 100,
    "total_weight_g": 410,
    "diverted_weight_g": 410,
    "co2e_saved_kg": 0.89,
    "contamination_saves": 2
  },
  "items": [
    {
      "name": "Pizza Box (Greasy Bottom + Clean Lid)",
      "material": "cardboard_contaminated",
      "bin_key": "split_action",
      "bin_label": "Split: Clean lid -> Dry Blue | Greasy base -> Wet Green",
      "contamination_risk": "high",
      "contamination_reason": "Food oil soaked into cardboard fibers ruins dry paper pulping batches.",
      "prep_steps": ["Tear off the clean lid for Dry Recycling", "Put the oil-stained bottom half into Wet/Compost"],
      "weight_g": 220,
      "diverted_g": 220,
      "co2e_saved_kg": 0.21,
      "severity": "warning"
    }
  ]
}
```

---

## 6. Builder Calls Made Upfront
- **Direct Render Origin (`35s` Timeout):** `frontend/js/api.js` reads `<meta name="sortiq-api-base">` directly (targeting Render in production and `127.0.0.1:8000`/`localhost:8000` locally) rather than proxying through Vercel serverless functions, preserving the full `35s` timeout + staged wakeup feedback for Render cold starts. `backend/main.py` configures strict `ALLOWED_ORIGINS`.
- **Client-Side Image Compression:** Uploaded/camera photos are resized on Canvas (`max 1024px`, JPEG `0.78`) before upload so mobile data & Render latency stay fast (`< 400 KB`).
- **Stateless Grouped Pickup / Kabadi Manifest Slip:** The Impact Ledger generates a stateless stream-grouped manifest from logged audits with 1-tap **Copy WhatsApp/Pickup Slip** and **Download CSV**, plus **Clear Ledger**, avoiding heavy multi-role queue state.
- **Zero-Login + Optional Demo Telemetry:** First visit starts clean with 3 instant sample scan presets on Scanner and a 1-tap **"Load 1-Week Campus Demo Telemetry"** button inside Impact Ledger so judges can verify empty state and populated telemetry immediately.
- **Responsive Design:** Dark-slate + emerald/amber/crimson bin-coded UI with full **Light/Dark theme toggle** (`max-width: 960px` responsive 2-column desktop workspace, single-column mobile PWA).

---

## 7. Verification Plan
- **Backend (`pytest`):** Test `/api/health`, `/api/rules`, `/api/audit` (valid Gemini mock, malformed JSON guard, `404` model auto-discovery retry, deterministic fallback when offline/no key, `413` oversized image rejection, `429` rate limit, CORS & security headers).
- **Frontend (`node` + headless browser where permitted):** Build `frontend/dist` via `node scripts/build_min.js`, validate `node --check`, verify offline fallback audit, city rule switching across all 5 cities, batch impact math & CSV export formatting, DOM rendering without XSS, and mobile (`375px`) + desktop (`1280px`) layouts.
