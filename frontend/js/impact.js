/**
 * SortIQ Measurable Impact Ledger & Export Screen (#impact)
 */
(function (global) {
  'use strict';

  function init() {
    const { state, offlineAuditor, db } = global.SortIQ;

    const totalKgEl = document.getElementById('imp-total-kg');
    const divPctEl = document.getElementById('imp-diversion-pct');
    const co2eKgEl = document.getElementById('imp-co2e-kg');
    const contamEl = document.getElementById('imp-contam-count');
    const eqBannerEl = document.getElementById('imp-equivalents-banner');
    const barEl = document.getElementById('imp-stacked-bar');
    const legendEl = document.getElementById('imp-legend');
    const historyEl = document.getElementById('impact-history-list');
    const feedbackEl = document.getElementById('impact-feedback');

    const demoBtn = document.getElementById('impact-demo-btn');
    const slipBtn = document.getElementById('impact-copy-slip-btn');
    const csvBtn = document.getElementById('impact-csv-btn');
    const printBtn = document.getElementById('impact-print-btn');
    const clearBtn = document.getElementById('impact-clear-btn');

    if (!historyEl) return null;

    function showNotice(msg) {
      if (!feedbackEl) return;
      feedbackEl.textContent = msg;
      feedbackEl.hidden = false;
    }

    function renderBar(binTotals, totalG) {
      if (!barEl || !legendEl) return;
      barEl.textContent = '';
      legendEl.textContent = '';

      const streams = [
        { key: 'dry', label: 'Dry Recycling', colorVar: 'var(--bin-dry)' },
        { key: 'wet', label: 'Wet / Compost', colorVar: 'var(--bin-wet)' },
        { key: 'ewaste', label: 'E-Waste', colorVar: 'var(--bin-ewaste)' },
        { key: 'landfill', label: 'Reject / Landfill', colorVar: 'var(--bin-landfill)' }
      ];

      streams.forEach((st) => {
        const valG = Number(binTotals[st.key] || 0);
        const pct = totalG > 0 ? Math.round((valG / totalG) * 1000) / 10 : 0;

        if (pct > 0) {
          const seg = document.createElement('div');
          seg.className = `bar-seg--${st.key}`;
          seg.style.width = `${pct}%`;
          seg.title = `${st.label}: ${Math.round(valG)}g (${pct}%)`;
          barEl.appendChild(seg);
        }

        const leg = document.createElement('span');
        const dot = document.createElement('span');
        dot.className = 'legend-dot';
        dot.style.backgroundColor = st.colorVar;
        leg.appendChild(dot);
        leg.appendChild(document.createTextNode ? document.createTextNode(`${st.label}: ${(valG / 1000).toFixed(2)} kg (${pct}%)`) : (() => { const s = document.createElement('span'); s.textContent = `${st.label}: ${(valG / 1000).toFixed(2)} kg (${pct}%)`; return s; })());
        legendEl.appendChild(leg);
      });
    }

    async function refresh() {
      const audits = await db.listAudits();
      const stats = db.computeLedgerStats(audits);

      if (totalKgEl) totalKgEl.textContent = `${(stats.total_weight_g / 1000).toFixed(2)} kg`;
      if (divPctEl) divPctEl.textContent = `${stats.diversion_rate_pct}%`;
      if (co2eKgEl) co2eKgEl.textContent = `${Number(stats.co2e_saved_kg || 0).toFixed(2)} kg`;
      if (contamEl) contamEl.textContent = String(stats.contamination_saves || 0);
      if (eqBannerEl) {
        if (audits.length > 0) {
          eqBannerEl.textContent = `Est. Scrap / Compost Value: ₹${Number(stats.total_value_inr || 0).toFixed(2)} • ≈ ${Number(stats.km_driving_avoided || 0).toFixed(1)} km car travel avoided • ${stats.phone_charges_saved || 0} smartphone charges saved`;
          eqBannerEl.hidden = false;
        } else {
          eqBannerEl.hidden = true;
        }
      }

      renderBar(stats.bin_totals_g, stats.total_weight_g);

      historyEl.textContent = '';
      if (audits.length === 0) {
        const empty = document.createElement('p');
        empty.className = 'text-muted no-margin';
        empty.textContent = 'No batches logged yet. Audit an item on Scan & Audit or tap "Load 1-Week Demo Telemetry" above.';
        historyEl.appendChild(empty);
        return audits;
      }

      audits.forEach((audit) => {
        const s = audit.batch_summary || {};
        const card = document.createElement('div');
        card.className = 'audit-item';

        const head = document.createElement('div');
        head.className = 'audit-item__head';

        const title = document.createElement('strong');
        title.textContent = `${audit.city_name || audit.city_id} • ${(audit.items || []).length} items`;

        const pill = document.createElement('span');
        pill.className = 'pill pill--wet';
        pill.textContent = `${s.diversion_rate_pct || 0}% diverted (${Math.round(s.diverted_weight_g || 0)}g)`;

        head.appendChild(title);
        head.appendChild(pill);

        const itemsSummary = document.createElement('p');
        itemsSummary.className = 'text-muted no-margin';
        itemsSummary.textContent = (audit.items || []).map((i) => i.name).join(' • ');

        const metaRow = document.createElement('div');
        metaRow.className = 'weight-row';

        const meta = document.createElement('span');
        const valInr = Number(s.total_value_inr || 0).toFixed(2);
        meta.textContent = `CO₂e saved: ${Number(s.co2e_saved_kg || 0).toFixed(3)} kg • Value: ₹${valInr} • Contam. saves: ${s.contamination_saves || 0}`;

        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'btn btn--secondary btn--sm btn--ghost-danger';
        delBtn.textContent = 'Remove';
        delBtn.addEventListener('click', async () => {
          if (typeof db.deleteAudit === 'function') {
            await db.deleteAudit(audit.id);
            await refresh();
            showNotice('Removed batch from Impact Ledger.');
          }
        });

        metaRow.appendChild(meta);
        metaRow.appendChild(delBtn);

        card.appendChild(head);
        card.appendChild(itemsSummary);
        card.appendChild(metaRow);
        historyEl.appendChild(card);
      });

      return audits;
    }

    if (demoBtn) {
      demoBtn.addEventListener('click', async () => {
        const demos = db.getDemoAudits();
        for (const d of demos) {
          await db.logAudit(d);
        }
        await refresh();
        showNotice(`Loaded ${demos.length} realistic campus/household waste audit batches.`);
      });
    }

    if (slipBtn) {
      slipBtn.addEventListener('click', async () => {
        const audits = await db.listAudits();
        const cities = offlineAuditor.getRulesData().cities || {};
        const activeCity = cities[state.get('city_id')];
        const slip = db.buildPickupManifestText(audits, activeCity ? activeCity.name : '');
        if (global.navigator && global.navigator.clipboard && typeof global.navigator.clipboard.writeText === 'function') {
          try {
            await global.navigator.clipboard.writeText(slip);
            showNotice('Copied Pickup / Kabadi Manifest Slip to clipboard!');
            return;
          } catch (_err) {}
        }
        showNotice(slip);
      });
    }

    if (csvBtn) {
      csvBtn.addEventListener('click', async () => {
        const audits = await db.listAudits();
        if (audits.length === 0) {
          showNotice('Log at least one batch before downloading CSV.');
          return;
        }
        const csvText = db.exportLedgerCsv(audits);
        const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `sortiq_impact_${new Date().toISOString().slice(0, 10)}.csv`;
        if (document.body) document.body.appendChild(a);
        if (typeof a.click === 'function') a.click();
        if (document.body && a.parentNode) document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showNotice(`Exported ${audits.length} batch(es) to CSV.`);
      });
    }

    if (printBtn) {
      printBtn.addEventListener('click', () => {
        if (typeof global.print === 'function') {
          global.print();
        } else {
          showNotice('Use browser Print (Ctrl+P) to save PDF report.');
        }
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', async () => {
        await db.clearAudits();
        await refresh();
        showNotice('Impact Ledger cleared.');
      });
    }

    refresh();
    return { refresh };
  }

  let controller = null;
  global.SortIQ = global.SortIQ || {};
  global.SortIQ.impact = {
    init() {
      controller = init();
      return controller;
    },
    refresh() {
      return controller ? controller.refresh() : Promise.resolve([]);
    }
  };
})(window);
