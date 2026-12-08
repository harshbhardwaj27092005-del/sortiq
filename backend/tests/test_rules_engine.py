from __future__ import annotations

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from services.rules_engine import (  # noqa: E402
    fallback_parse_text,
    list_cities,
    load_rules_data,
    resolve_audited_items,
)


def test_city_rules_schema_and_22_slugs() -> None:
    data = load_rules_data()
    cities = list_cities()
    city_ids = {c["id"] for c in cities}
    assert city_ids == {
        "delhi_mcd",
        "bengaluru_bbmp",
        "mumbai_bmc",
        "sf_recology",
        "campus_hostel",
    }

    expected_slugs = {
        "paper_clean",
        "cardboard_clean",
        "cardboard_greasy_mixed",
        "plastic_pet",
        "plastic_hdpe",
        "plastic_mlp_film",
        "plastic_contaminated",
        "coffee_cup_lined",
        "tetra_pak",
        "glass_clean",
        "metal_aluminum",
        "metal_steel",
        "food_organic",
        "garden_green",
        "ewaste_battery",
        "ewaste_charger_cable",
        "ewaste_appliance",
        "blister_pack",
        "textile_wearable",
        "sanitary_medical",
        "styrofoam_eps",
        "unknown_residual",
    }
    materials = data["materials"]
    assert set(materials.keys()) == expected_slugs
    for slug, info in materials.items():
        assert info["default_weight_g"] > 0, f"{slug} missing weight"
        assert info["co2e_kg_per_kg"] >= 0, f"{slug} missing co2e"
        assert info["scrap_value_inr_per_kg"] >= 0, f"{slug} missing scrap value"


def test_split_action_pizza_box_diversion_math() -> None:
    res = resolve_audited_items(
        [
            {
                "name": "Half-greasy Pizza Box",
                "material_key": "cardboard_greasy_mixed",
                "contamination_risk": "high",
                "contamination_reason": "Oil soaked bottom half contaminates dry cardboard pulping.",
                "weight_g": 220,
            }
        ],
        city_id="bengaluru_bbmp",
    )
    assert res["city_id"] == "bengaluru_bbmp"
    item = res["items"][0]
    assert item["bin_key"] == "split_action"
    assert item["bin_weights"] == {"dry": 110.0, "wet": 110.0, "ewaste": 0.0, "landfill": 0.0}
    assert item["diverted_g"] == 220.0
    assert item["est_value_inr"] == 1.76
    assert res["batch_summary"]["total_weight_g"] == 220.0
    assert res["batch_summary"]["diverted_weight_g"] == 220.0
    assert res["batch_summary"]["diversion_rate_pct"] == 100
    assert res["batch_summary"]["contamination_saves"] == 1
    assert res["batch_summary"]["total_value_inr"] == 1.76
    assert res["batch_summary"]["protected_dry_g"] == 110.0


def test_sanitary_zero_diversion_vs_ewaste_full_diversion() -> None:
    res = resolve_audited_items(
        [
            {
                "name": "Used Bandage / Sanitary Pad",
                "material_key": "sanitary_medical",
                "contamination_risk": "high",
                "contamination_reason": "Biomedical / sanitary waste cannot be recycled.",
                "weight_g": 100,
            },
            {
                "name": "Swollen Lithium Power Bank",
                "material_key": "ewaste_battery",
                "contamination_risk": "high",
                "contamination_reason": "Lithium battery causes compactor truck fires.",
                "weight_g": 180,
            },
        ],
        city_id="delhi_mcd",
    )
    sanitary_item, battery_item = res["items"]
    assert sanitary_item["diverted_g"] == 0.0
    assert sanitary_item["bin_weights"] == {"dry": 0.0, "wet": 0.0, "ewaste": 0.0, "landfill": 100.0}
    assert battery_item["diverted_g"] == 180.0
    assert battery_item["bin_weights"] == {"dry": 0.0, "wet": 0.0, "ewaste": 180.0, "landfill": 0.0}
    assert res["batch_summary"]["total_weight_g"] == 280.0
    assert res["batch_summary"]["diverted_weight_g"] == 180.0


def test_unknown_material_falls_back_conservatively() -> None:
    res = resolve_audited_items(
        [
            {
                "name": "Mystery Composite Packaging",
                "material_key": "mystery_alien_foam",
                "contamination_risk": "low",
                "contamination_reason": "",
                "weight_g": 50,
            }
        ],
        city_id="nonexistent_city",
    )
    item = res["items"][0]
    assert res["city_id"] == "campus_hostel"
    assert item["material"] == "unknown_residual"
    assert item["diverted_g"] == 0.0
    assert item["bin_weights"]["landfill"] == 50.0


def test_fallback_parse_text_multi_item() -> None:
    raw = fallback_parse_text("greasy pizza box, empty glass bottle, old usb cable")
    keys = [entry["material_key"] for entry in raw]
    assert keys == ["cardboard_greasy_mixed", "glass_clean", "ewaste_charger_cable"]
