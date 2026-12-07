/**
 * SortIQ City Rules Explorer (#rules)
 */
(function (global) {
  'use strict';

  function init() {
    const { state, offlineAuditor } = global.SortIQ;
    const subEl = document.getElementById('rules-city-subtitle');
    const binsGrid = document.getElementById('rules-bins-grid');
    const searchInput = document.getElementById('rules-search-input');
    const listEl = document.getElementById('rules-items-list');

    if (!listEl) return null;

    function refresh() {
      const data = offlineAuditor.getRulesData();
      const cities = data.cities || {};
      const cityId = state.get('city_id') || 'campus_hostel';
      const city = cities[cityId] || Object.values(cities)[0];
      if (!city) return;

      if (subEl) subEl.textContent = `${city.name} • ${city.region || ''}`;
      if (binsGrid) {
        binsGrid.textContent = '';
        ['dry', 'wet', 'ewaste', 'landfill'].forEach((bkey) => {
          const b = (city.bins && city.bins[bkey]) || { label: bkey };
          const card = document.createElement('div');
          card.className = 'kpi-card';
          const lbl = document.createElement('div');
          lbl.className = 'kpi-card__label';
          lbl.textContent = bkey.toUpperCase();
          const pill = document.createElement('span');
          pill.className = `pill pill--${bkey}`;
          pill.style.marginTop = '6px';
          pill.textContent = b.label;
          card.appendChild(lbl);
          card.appendChild(pill);
          binsGrid.appendChild(card);
        });
      }

      const query = String((searchInput && searchInput.value) || '').trim().toLowerCase();
      const materials = data.materials || {};
      const slugs = Object.keys(materials).filter((slug) => {
        if (!query) return true;
        const m = materials[slug];
        const hay = `${slug} ${m.label} ${m.default_reason} ${(m.prep_steps || []).join(' ')}`.toLowerCase();
        return hay.includes(query);
      });

      listEl.textContent = '';
      slugs.forEach((slug) => {
        const preview = offlineAuditor.recomputeBatch([{ material_key: slug, weight_g: materials[slug].default_weight_g }], cityId);
        const item = preview.items[0];
        if (!item) return;

        const card = document.createElement('div');
        card.className = 'card';

        const head = document.createElement('div');
        head.className = 'audit-item__head';
        const title = document.createElement('h3');
        title.className = 'no-margin';
        title.textContent = item.material_label;
        const risk = document.createElement('span');
        risk.className = `risk-badge risk-badge--${item.contamination_risk}`;
        risk.textContent = `${item.contamination_risk} risk`;
        head.appendChild(title);
        head.appendChild(risk);

        const bin = document.createElement('span');
        bin.className = `pill pill--${item.bin_key}`;
        bin.style.margin = '8px 0';
        bin.textContent = item.bin_label;

        const reason = document.createElement('p');
        reason.className = 'text-muted no-margin';
        reason.textContent = item.contamination_reason;

        const prep = document.createElement('p');
        prep.className = 'no-margin';
        prep.style.fontSize = '0.82rem';
        prep.style.marginTop = '6px';
        prep.textContent = `Prep: ${(item.prep_steps || []).join(' • ')}`;

        card.appendChild(head);
        card.appendChild(bin);
        card.appendChild(reason);
        card.appendChild(prep);
        listEl.appendChild(card);
      });
    }

    if (searchInput) {
      searchInput.addEventListener('input', refresh);
    }

    state.subscribe((k) => {
      if (k === 'city_id') refresh();
    });

    refresh();
    return { refresh };
  }

  let controller = null;
  global.SortIQ = global.SortIQ || {};
  global.SortIQ.rules = {
    init() {
      controller = init();
      return controller;
    },
    refresh() {
      if (controller) controller.refresh();
    }
  };
})(window);
