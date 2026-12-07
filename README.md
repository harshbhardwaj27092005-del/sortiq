# SortIQ — AI Waste Contamination Auditor & Diversion Telemetry PWA

Built for **Arbiter Hacks V1** (**Theme Track: Rethinking Waste**).

## Problem & How SortIQ Measures Waste Impact
Most recycling scanners fail because they classify generic labels without spotting **contamination traps** (grease, moisture, PE coffee-cup liners, tangled cables, lithium fire hazards), ignore **city-specific bin differences**, and give **zero proof of landfill diversion**.

**SortIQ** closes that loop:
1. **Multimodal Contamination Audit (`POST /api/audit`):** Snap a photo or list multiple waste items. Gemini Vision identifies items using a strict **22-slug closed material taxonomy** while a deterministic **City Rule Engine** (`Campus / Hostel`, `Delhi MCD`, `Bengaluru BBMP`, `Mumbai BMC`, `San Francisco / US EPA`) resolves exact bin colors, `split_action` rules (e.g. clean pizza lid -> Dry vs greasy base -> Wet), and prep steps without LLM hallucinations.
2. **Audit-Grade Measurement Math:** Computes `estimated_weight_g`, `diverted_weight_g` (sanitary/EPS = `0%` diverted, e-waste recovery = `100%` diverted, split items split cleanly across target bins), material-specific **CO₂e avoided (kg)**, and **contamination saves** — persisted in client-owned `IndexedDB` with **CSV Audit Export** (formula-injection hardened) and **Pickup / Kabadi Manifest Slips**.
3. **Offline-First PWA:** Includes 55+ keyword deterministic fallback rules, image-only offline prompt chips, and an interactive **Contamination Trap Quiz**.

## Running Locally

### Backend (FastAPI)
```bash
cd backend
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```
Set `GEMINI_API_KEY` in `backend/.env` for live photo Vision AI (text audits work automatically via deterministic fallback even without a key).

### Frontend & Production Build
```bash
node scripts/build_min.js
# Serve frontend/dist/ with any static server (e.g. npx serve frontend/dist)
```

### Tests
```bash
pytest backend/tests -v
node tests/test_frontend_logic.js
node tests/test_dom_flows.js
```
