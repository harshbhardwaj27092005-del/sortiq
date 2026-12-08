from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

DATA_PATH = Path(__file__).resolve().parents[1] / "data" / "city_rules.json"
DEFAULT_CITY_ID = "campus_hostel"
ALLOWED_RISKS = {"none", "low", "medium", "high"}
BIN_KEYS = ("dry", "wet", "ewaste", "landfill")


@lru_cache(maxsize=1)
def load_rules_data() -> dict[str, Any]:
    with DATA_PATH.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def list_cities() -> list[dict[str, Any]]:
    data = load_rules_data()
    return list(data["cities"].values())


def _resolve_material_spec(materials: dict[str, Any], raw_slug: str, city_id: str) -> tuple[str, dict[str, Any]]:
    slug = raw_slug if raw_slug in materials else "unknown_residual"
    base = dict(materials[slug])
    override = (base.get("city_overrides") or {}).get(city_id)
    if isinstance(override, dict):
        if "split_targets" in override:
            base["split_targets"] = dict(override["split_targets"])
        if "reason" in override:
            base["default_reason"] = override["reason"]
    return slug, base


def _compute_bin_weights(weight_g: float, split_targets: dict[str, float]) -> dict[str, float]:
    weights = {k: 0.0 for k in BIN_KEYS}
    total_ratio = sum(float(v) for k, v in split_targets.items() if k in BIN_KEYS and float(v) > 0)
    if total_ratio <= 0:
        weights["landfill"] = round(weight_g, 2)
        return weights

    running = 0.0
    valid_keys = [k for k in BIN_KEYS if float(split_targets.get(k, 0)) > 0]
    for idx, bkey in enumerate(valid_keys):
        if idx == len(valid_keys) - 1:
            part = round(weight_g - running, 2)
        else:
            part = round(weight_g * (float(split_targets[bkey]) / total_ratio), 2)
            running += part
        weights[bkey] = max(0.0, part)
    return weights


def _format_bin_label(bin_weights: dict[str, float], city_bins: dict[str, Any]) -> tuple[str, str]:
    active = [(k, w) for k, w in bin_weights.items() if w > 0]
    if not active:
        return "landfill", city_bins["landfill"]["label"]
    if len(active) == 1:
        bkey = active[0][0]
        return bkey, city_bins[bkey]["label"]
    parts = [f"{int(round((w / sum(v for _, v in active)) * 100))}% {city_bins[k]['label']}" for k, w in active]
    return "split_action", "Split: " + " | ".join(parts)


def resolve_audited_items(raw_items: list[dict[str, Any]], city_id: str = DEFAULT_CITY_ID) -> dict[str, Any]:
    data = load_rules_data()
    cities = data["cities"]
    resolved_city_id = city_id if city_id in cities else DEFAULT_CITY_ID
    city = cities[resolved_city_id]
    city_bins = city["bins"]
    materials = data["materials"]

    resolved_items: list[dict[str, Any]] = []
    total_weight_g = 0.0
    diverted_weight_g = 0.0
    total_co2e_kg = 0.0
    total_value_inr = 0.0
    divertible_count = 0
    contamination_saves = 0
    bin_totals = {k: 0.0 for k in BIN_KEYS}

    for entry in raw_items:
        raw_slug = str(entry.get("material_key") or "").strip().lower()
        slug, spec = _resolve_material_spec(materials, raw_slug, resolved_city_id)

        raw_weight = entry.get("weight_g")
        try:
            weight_g = float(raw_weight) if raw_weight is not None else float(spec["default_weight_g"])
        except (TypeError, ValueError):
            weight_g = float(spec["default_weight_g"])
        weight_g = round(min(20000.0, max(5.0, weight_g)), 2)

        raw_risk = str(entry.get("contamination_risk") or "").strip().lower()
        risk = raw_risk if raw_risk in ALLOWED_RISKS else spec["default_contamination_risk"]

        bin_weights = _compute_bin_weights(weight_g, spec.get("split_targets") or {"landfill": 1.0})
        diverted_g = round(bin_weights["dry"] + bin_weights["wet"] + bin_weights["ewaste"], 2)
        co2e_saved_kg = round((diverted_g / 1000.0) * float(spec["co2e_kg_per_kg"]), 4)
        est_value_inr = round((diverted_g / 1000.0) * float(spec.get("scrap_value_inr_per_kg") or 0.0), 2)
        bin_key, bin_label = _format_bin_label(bin_weights, city_bins)

        if diverted_g > 0:
            divertible_count += 1
        if risk in {"medium", "high"}:
            contamination_saves += 1

        total_weight_g = round(total_weight_g + weight_g, 2)
        diverted_weight_g = round(diverted_weight_g + diverted_g, 2)
        total_co2e_kg = round(total_co2e_kg + co2e_saved_kg, 4)
        total_value_inr = round(total_value_inr + est_value_inr, 2)
        for bkey in BIN_KEYS:
            bin_totals[bkey] = round(bin_totals[bkey] + bin_weights[bkey], 2)

        name = str(entry.get("name") or "").strip()[:120] or spec["label"]
        reason = str(entry.get("contamination_reason") or "").strip()[:320] or spec["default_reason"]
        severity = "warning" if risk in {"medium", "high"} else ("caution" if risk == "low" else "ok")

        resolved_items.append(
            {
                "name": name,
                "material": slug,
                "material_label": spec["label"],
                "bin_key": bin_key,
                "bin_label": bin_label,
                "bin_weights": bin_weights,
                "contamination_risk": risk,
                "contamination_reason": reason,
                "prep_steps": list(spec.get("prep_steps") or []),
                "weight_g": weight_g,
                "diverted_g": diverted_g,
                "co2e_saved_kg": co2e_saved_kg,
                "est_value_inr": est_value_inr,
                "severity": severity,
            }
        )

    diversion_pct = int(round((diverted_weight_g / total_weight_g) * 100)) if total_weight_g > 0 else 0
    protected_dry_g = round(bin_totals["dry"], 2) if contamination_saves > 0 else 0.0

    return {
        "city_id": resolved_city_id,
        "city_name": city["name"],
        "bins": city_bins,
        "items": resolved_items,
        "batch_summary": {
            "item_count": len(resolved_items),
            "divertible_count": divertible_count,
            "diversion_rate_pct": diversion_pct,
            "total_weight_g": total_weight_g,
            "diverted_weight_g": diverted_weight_g,
            "co2e_saved_kg": round(total_co2e_kg, 3),
            "total_value_inr": round(total_value_inr, 2),
            "protected_dry_g": protected_dry_g,
            "contamination_saves": contamination_saves,
            "bin_totals_g": bin_totals,
        },
    }


def fallback_parse_text(text: str) -> list[dict[str, Any]]:
    cleaned = str(text or "").strip()
    if not cleaned:
        return []

    data = load_rules_data()
    keyword_rules = data.get("keyword_rules") or []
    materials = data["materials"]

    chunks = [part.strip() for part in re.split(r"[,;\n]+|\band\b|\bplus\b|\+", cleaned, flags=re.IGNORECASE) if part.strip()]
    if not chunks:
        chunks = [cleaned]

    results: list[dict[str, Any]] = []
    for chunk in chunks[:12]:
        lower = chunk.lower()
        matched_rule = None
        for rule in keyword_rules:
            if any(pat in lower for pat in rule["patterns"]):
                matched_rule = rule
                break

        if matched_rule:
            slug = matched_rule["material_key"]
            spec = materials.get(slug, materials["unknown_residual"])
            results.append(
                {
                    "name": chunk[:80],
                    "material_key": slug,
                    "contamination_risk": matched_rule.get("risk", spec["default_contamination_risk"]),
                    "contamination_reason": matched_rule.get("reason", spec["default_reason"]),
                    "weight_g": spec["default_weight_g"],
                }
            )
        else:
            spec = materials["unknown_residual"]
            results.append(
                {
                    "name": chunk[:80],
                    "material_key": "unknown_residual",
                    "contamination_risk": spec["default_contamination_risk"],
                    "contamination_reason": spec["default_reason"],
                    "weight_g": spec["default_weight_g"],
                }
            )

    return results
