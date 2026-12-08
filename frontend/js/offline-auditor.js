/**
 * SortIQ Deterministic Offline Auditor & Client-Side Impact Math Engine
 * Mirrors backend/services/rules_engine.py against frontend/data/offline_rules.json.
 */
(function (global) {
  'use strict';

  const DEFAULT_CITY_ID = 'campus_hostel';
  const ALLOWED_RISKS = new Set(['none', 'low', 'medium', 'high']);
  const BIN_KEYS = ['dry', 'wet', 'ewaste', 'landfill'];

  let rulesData = { cities: {}, materials: {}, keyword_rules: [] };

  function setRulesData(data) {
    if (data && typeof data === 'object' && data.cities && data.materials) {
      rulesData = data;
    }
  }

  function getRulesData() {
    return rulesData;
  }

  function listCities() {
    return Object.values(rulesData.cities || {});
  }

  function resolveMaterialSpec(rawSlug, cityId) {
    const materials = rulesData.materials || {};
    const slug = rawSlug && materials[rawSlug] ? rawSlug : 'unknown_residual';
    const base = { ...(materials[slug] || { label: 'Unknown Residual', default_weight_g: 50, co2e_kg_per_kg: 0, default_contamination_risk: 'medium', default_reason: 'Check local sorting guide.', split_targets: { landfill: 1.0 }, prep_steps: [] }) };
    const override = base.city_overrides && base.city_overrides[cityId];
    if (override && typeof override === 'object') {
      if (override.split_targets) base.split_targets = { ...override.split_targets };
      if (override.reason) base.default_reason = override.reason;
    }
    return { slug, spec: base };
  }

  function computeBinWeights(weightG, splitTargets) {
    const weights = { dry: 0, wet: 0, ewaste: 0, landfill: 0 };
    const entries = Object.entries(splitTargets || {}).filter(([k, v]) => BIN_KEYS.includes(k) && Number(v) > 0);
    const totalRatio = entries.reduce((sum, [, v]) => sum + Number(v), 0);
    if (totalRatio <= 0) {
      weights.landfill = Math.round(weightG * 100) / 100;
      return weights;
    }
    let running = 0;
    entries.forEach(([bkey, ratio], idx) => {
      let part;
      if (idx === entries.length - 1) {
        part = Math.round((weightG - running) * 100) / 100;
      } else {
        part = Math.round(weightG * (Number(ratio) / totalRatio) * 100) / 100;
        running += part;
      }
      weights[bkey] = Math.max(0, part);
    });
    return weights;
  }

  function formatBinLabel(binWeights, cityBins) {
    const active = BIN_KEYS.filter((k) => Number(binWeights[k] || 0) > 0).map((k) => [k, Number(binWeights[k])]);
    if (active.length === 0) {
      return { bin_key: 'landfill', bin_label: (cityBins.landfill && cityBins.landfill.label) || 'Landfill' };
    }
    if (active.length === 1) {
      const k = active[0][0];
      return { bin_key: k, bin_label: (cityBins[k] && cityBins[k].label) || k };
    }
    const sumActive = active.reduce((acc, [, w]) => acc + w, 0);
    const parts = active.map(([k, w]) => `${Math.round((w / sumActive) * 100)}% ${(cityBins[k] && cityBins[k].label) || k}`);
    return { bin_key: 'split_action', bin_label: `Split: ${parts.join(' | ')}` };
  }

  function recomputeBatch(rawItems, cityId) {
    const cities = rulesData.cities || {};
    const resolvedCityId = cities[cityId] ? cityId : (cities[DEFAULT_CITY_ID] ? DEFAULT_CITY_ID : Object.keys(cities)[0] || DEFAULT_CITY_ID);
    const city = cities[resolvedCityId] || { id: resolvedCityId, name: resolvedCityId, bins: { dry: { label: 'Dry' }, wet: { label: 'Wet' }, ewaste: { label: 'E-Waste' }, landfill: { label: 'Landfill' } } };
    const cityBins = city.bins || {};

    let totalWeightG = 0;
    let divertedWeightG = 0;
    let totalCo2eKg = 0;
    let totalValueInr = 0;
    let divertibleCount = 0;
    let contaminationSaves = 0;
    const binTotalsG = { dry: 0, wet: 0, ewaste: 0, landfill: 0 };

    const items = (Array.isArray(rawItems) ? rawItems : []).map((entry) => {
      const rawSlug = String(entry.material_key || entry.material || '').trim().toLowerCase();
      const { slug, spec } = resolveMaterialSpec(rawSlug, resolvedCityId);

      let weightG = Number(entry.weight_g);
      if (entry.weight_g === null || entry.weight_g === undefined || entry.weight_g === '' || !Number.isFinite(weightG)) {
        weightG = Number(spec.default_weight_g || 50);
      }
      weightG = Math.round(Math.min(20000, Math.max(5, weightG)) * 100) / 100;

      const rawRisk = String(entry.contamination_risk || '').trim().toLowerCase();
      const risk = ALLOWED_RISKS.has(rawRisk) ? rawRisk : (spec.default_contamination_risk || 'medium');

      const binWeights = computeBinWeights(weightG, spec.split_targets || { landfill: 1.0 });
      const divertedG = Math.round((binWeights.dry + binWeights.wet + binWeights.ewaste) * 100) / 100;
      const co2eSavedKg = Math.round((divertedG / 1000) * Number(spec.co2e_kg_per_kg || 0) * 10000) / 10000;
      const estValueInr = Math.round((divertedG / 1000) * Number(spec.scrap_value_inr_per_kg || 0) * 100) / 100;
      const { bin_key, bin_label } = formatBinLabel(binWeights, cityBins);

      if (divertedG > 0) divertibleCount += 1;
      if (risk === 'medium' || risk === 'high') contaminationSaves += 1;

      totalWeightG = Math.round((totalWeightG + weightG) * 100) / 100;
      divertedWeightG = Math.round((divertedWeightG + divertedG) * 100) / 100;
      totalCo2eKg = Math.round((totalCo2eKg + co2eSavedKg) * 10000) / 10000;
      totalValueInr = Math.round((totalValueInr + estValueInr) * 100) / 100;
      BIN_KEYS.forEach((bk) => {
        binTotalsG[bk] = Math.round((binTotalsG[bk] + binWeights[bk]) * 100) / 100;
      });

      const severity = risk === 'medium' || risk === 'high' ? 'warning' : risk === 'low' ? 'caution' : 'ok';

      return {
        name: String(entry.name || '').trim().slice(0, 120) || spec.label,
        material: slug,
        material_label: spec.label,
        bin_key,
        bin_label,
        bin_weights: binWeights,
        contamination_risk: risk,
        contamination_reason: (spec.city_overrides && spec.city_overrides[resolvedCityId] && spec.city_overrides[resolvedCityId].reason) || String(entry.contamination_reason || '').trim().slice(0, 320) || spec.default_reason,
        prep_steps: Array.isArray(spec.prep_steps) ? [...spec.prep_steps] : [],
        weight_g: weightG,
        diverted_g: divertedG,
        co2e_saved_kg: co2eSavedKg,
        est_value_inr: estValueInr,
        severity
      };
    });

    const diversionRatePct = totalWeightG > 0 ? Math.round((divertedWeightG / totalWeightG) * 100) : 0;
    const protectedDryG = contaminationSaves > 0 ? Math.round(binTotalsG.dry * 100) / 100 : 0;

    return {
      city_id: resolvedCityId,
      city_name: city.name,
      bins: cityBins,
      items,
      batch_summary: {
        item_count: items.length,
        divertible_count: divertibleCount,
        diversion_rate_pct: diversionRatePct,
        total_weight_g: totalWeightG,
        diverted_weight_g: divertedWeightG,
        co2e_saved_kg: Math.round(totalCo2eKg * 1000) / 1000,
        total_value_inr: Math.round(totalValueInr * 100) / 100,
        protected_dry_g: protectedDryG,
        contamination_saves: contaminationSaves,
        bin_totals_g: binTotalsG
      }
    };
  }

  function auditOfflineText(text, cityId) {
    const cleaned = String(text || '').trim();
    if (!cleaned) {
      return { ...recomputeBatch([], cityId), audit_source: 'offline' };
    }
    const keywordRules = rulesData.keyword_rules || [];
    const materials = rulesData.materials || {};
    let chunks = cleaned
      .split(/[,;\n]+|\band\b|\bplus\b|\+/i)
      .map((s) => s.trim())
      .filter(Boolean);
    if (chunks.length === 0) chunks = [cleaned];

    const rawItems = chunks.slice(0, 12).map((chunk) => {
      const lower = chunk.toLowerCase();
      const matched = keywordRules.find((rule) =>
        (rule.patterns || []).some((pat) => lower.includes(pat))
      );
      if (matched) {
        const spec = materials[matched.material_key] || materials.unknown_residual || {};
        return {
          name: chunk.slice(0, 80),
          material_key: matched.material_key,
          contamination_risk: matched.risk || spec.default_contamination_risk,
          contamination_reason: matched.reason || spec.default_reason,
          weight_g: spec.default_weight_g
        };
      }
      const fallbackSpec = materials.unknown_residual || { default_weight_g: 50, default_contamination_risk: 'medium', default_reason: '' };
      return {
        name: chunk.slice(0, 80),
        material_key: 'unknown_residual',
        contamination_risk: fallbackSpec.default_contamination_risk,
        contamination_reason: fallbackSpec.default_reason,
        weight_g: fallbackSpec.default_weight_g
      };
    });

    return {
      ...recomputeBatch(rawItems, cityId),
      audit_source: 'offline'
    };
  }

  global.SortIQ = global.SortIQ || {};
  global.SortIQ.offlineAuditor = {
    setRulesData,
    getRulesData,
    listCities,
    recomputeBatch,
    auditOfflineText
  };
})(window);
