/**
 * SortIQ Persistence & Telemetry Store (IndexedDB + localStorage fallback + Safe CSV / Pickup Slip Export)
 */
(function (global) {
  'use strict';

  const DB_NAME = 'sortiq_db';
  const DB_VERSION = 1;
  const STORE_NAME = 'audits';
  const FALLBACK_KEY = 'sortiq_audits_fallback_v1';

  let dbPromise = null;

  function openDb() {
    if (dbPromise) return dbPromise;
    if (!global.indexedDB) {
      dbPromise = Promise.resolve(null);
      return dbPromise;
    }
    dbPromise = new Promise((resolve) => {
      try {
        const req = global.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_err) {
        resolve(null);
      }
    });
    return dbPromise;
  }

  function readFallback() {
    try {
      const raw = global.localStorage && global.localStorage.getItem(FALLBACK_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_err) {
      return [];
    }
  }

  function writeFallback(list) {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(FALLBACK_KEY, JSON.stringify(list));
      }
    } catch (_err) {}
  }

  async function logAudit(batch) {
    const record = {
      id: batch.id || `audit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      created_at: batch.created_at || new Date().toISOString(),
      city_id: batch.city_id || 'campus_hostel',
      city_name: batch.city_name || 'Campus / Hostel (4-Stream)',
      audit_source: batch.audit_source || 'offline',
      items: Array.isArray(batch.items) ? batch.items : [],
      batch_summary: batch.batch_summary || {}
    };

    const db = await openDb();
    if (!db) {
      const list = readFallback().filter((item) => item && item.id !== record.id);
      list.unshift(record);
      writeFallback(list.slice(0, 200));
      return record;
    }

    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => {
        const list = readFallback().filter((item) => item && item.id !== record.id);
        list.unshift(record);
        writeFallback(list.slice(0, 200));
        resolve(record);
      };
    });
  }

  async function listAudits() {
    const db = await openDb();
    if (!db) {
      return readFallback();
    }
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const rows = Array.isArray(req.result) ? req.result : [];
        rows.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
        resolve(rows);
      };
      req.onerror = () => resolve(readFallback());
    });
  }

  async function clearAudits() {
    writeFallback([]);
    const db = await openDb();
    if (!db) return true;
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  }

  async function deleteAudit(id) {
    if (!id) return false;
    const filtered = readFallback().filter((item) => item && item.id !== id);
    writeFallback(filtered);
    const db = await openDb();
    if (!db) return true;
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  }

  function computeLedgerStats(audits) {
    const rows = Array.isArray(audits) ? audits : [];
    const binTotalsG = { dry: 0, wet: 0, ewaste: 0, landfill: 0 };
    let totalWeightG = 0;
    let divertedWeightG = 0;
    let totalCo2eKg = 0;
    let totalValueInr = 0;
    let contaminationSaves = 0;
    let totalItems = 0;

    rows.forEach((audit) => {
      const s = audit.batch_summary || {};
      totalWeightG += Number(s.total_weight_g || 0);
      divertedWeightG += Number(s.diverted_weight_g || 0);
      totalCo2eKg += Number(s.co2e_saved_kg || 0);
      if (s.total_value_inr !== undefined && s.total_value_inr !== null) {
        totalValueInr += Number(s.total_value_inr || 0);
      } else if (Array.isArray(audit.items)) {
        totalValueInr += audit.items.reduce((acc, it) => acc + Number((it && it.est_value_inr) || 0), 0);
      }
      contaminationSaves += Number(s.contamination_saves || 0);
      totalItems += Number(s.item_count || (audit.items ? audit.items.length : 0));

      const bt = s.bin_totals_g || {};
      ['dry', 'wet', 'ewaste', 'landfill'].forEach((bk) => {
        binTotalsG[bk] += Number(bt[bk] || 0);
      });
    });

    const diversionPct = totalWeightG > 0 ? Math.round((divertedWeightG / totalWeightG) * 100) : 0;
    const co2eRounded = Math.round(totalCo2eKg * 1000) / 1000;
    return {
      audit_count: rows.length,
      total_items: totalItems,
      total_weight_g: Math.round(totalWeightG * 100) / 100,
      diverted_weight_g: Math.round(divertedWeightG * 100) / 100,
      diversion_rate_pct: diversionPct,
      co2e_saved_kg: co2eRounded,
      total_value_inr: Math.round(totalValueInr * 100) / 100,
      km_driving_avoided: Math.round(co2eRounded * 4.0 * 10) / 10,
      phone_charges_saved: Math.round(co2eRounded * 121),
      contamination_saves: contaminationSaves,
      bin_totals_g: {
        dry: Math.round(binTotalsG.dry * 100) / 100,
        wet: Math.round(binTotalsG.wet * 100) / 100,
        ewaste: Math.round(binTotalsG.ewaste * 100) / 100,
        landfill: Math.round(binTotalsG.landfill * 100) / 100
      }
    };
  }

  function escapeCsvCell(value) {
    let text = String(value === undefined || value === null ? '' : value);
    // Guard against spreadsheet CSV formula injection (including leading whitespace)
    if (/^[\s]*[=+\-@\t\r]/.test(text)) {
      text = `'${text}`;
    }
    return `"${text.replace(/"/g, '""')}"`;
  }

  function exportLedgerCsv(audits) {
    const header = [
      'Audit ID',
      'Timestamp',
      'City Rule Pack',
      'Item Name',
      'Material Slug',
      'Bin Routing',
      'Contamination Risk',
      'Weight (g)',
      'Diverted (g)',
      'CO2e Saved (kg)',
      'Est. Value (INR)'
    ].map(escapeCsvCell).join(',');

    const lines = [header];
    (Array.isArray(audits) ? audits : []).forEach((audit) => {
      (audit.items || []).forEach((item) => {
        lines.push(
          [
            audit.id,
            audit.created_at,
            audit.city_name || audit.city_id,
            item.name,
            item.material,
            item.bin_label,
            item.contamination_risk,
            item.weight_g,
            item.diverted_g,
            item.co2e_saved_kg,
            item.est_value_inr || 0
          ]
            .map(escapeCsvCell)
            .join(',')
        );
      });
    });
    return lines.join('\n');
  }

  function buildPickupManifestText(audits, cityName) {
    const stats = computeLedgerStats(audits);
    const kg = (g) => (Number(g || 0) / 1000).toFixed(2);
    const label = cityName || (audits[0] && audits[0].city_name) || 'SortIQ Active Rule Pack';
    return [
      `SortIQ Pickup Manifest (${label})`,
      `Audited Batches: ${stats.audit_count} | Total Items: ${stats.total_items}`,
      `----------------------------------------`,
      `Dry Recycling / Kabadi Pickup: ${kg(stats.bin_totals_g.dry)} kg`,
      `Wet / Compost Stream: ${kg(stats.bin_totals_g.wet)} kg`,
      `E-Waste Drop Box: ${kg(stats.bin_totals_g.ewaste)} kg`,
      `Reject / Sanitary Disposal: ${kg(stats.bin_totals_g.landfill)} kg`,
      `----------------------------------------`,
      `Diversion Rate: ${stats.diversion_rate_pct}% (${kg(stats.diverted_weight_g)} / ${kg(stats.total_weight_g)} kg)`,
      `Estimated CO2e Avoided: ${stats.co2e_saved_kg} kg CO2e (~${stats.km_driving_avoided} km driving / ${stats.phone_charges_saved} phone charges)`,
      `Est. Kabadi / Recovery Value: INR ${stats.total_value_inr.toFixed(2)}`,
      `Contamination Traps Prevented: ${stats.contamination_saves}`
    ].join('\n');
  }

  function getDemoAudits() {
    const aud = global.SortIQ && global.SortIQ.offlineAuditor;
    if (!aud) return [];
    const now = Date.now();
    const b1 = aud.auditOfflineText('greasy pizza box, pet bottle, coffee cup', 'campus_hostel');
    const b2 = aud.auditOfflineText('swollen battery, usb cable, aluminum can, banana peel', 'campus_hostel');
    const b3 = aud.auditOfflineText('tetra pak juice carton, glass jar, chip packet', 'bengaluru_bbmp');
    return [
      { ...b1, id: 'demo_1', created_at: new Date(now - 86400000 * 3).toISOString() },
      { ...b2, id: 'demo_2', created_at: new Date(now - 86400000 * 1).toISOString() },
      { ...b3, id: 'demo_3', created_at: new Date(now - 3600000 * 4).toISOString() }
    ];
  }

  global.SortIQ = global.SortIQ || {};
  global.SortIQ.db = {
    logAudit,
    listAudits,
    clearAudits,
    deleteAudit,
    computeLedgerStats,
    exportLedgerCsv,
    buildPickupManifestText,
    getDemoAudits
  };
})(window);
