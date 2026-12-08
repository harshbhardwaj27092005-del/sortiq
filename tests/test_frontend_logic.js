'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FRONTEND = path.join(ROOT, 'frontend');
const rulesJson = JSON.parse(fs.readFileSync(path.join(FRONTEND, 'data', 'offline_rules.json'), 'utf8'));

function loadSortIQModules(fetchImpl, optsHost) {
  const storage = new Map();
  const win = {
    SortIQ: {},
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    location: { hostname: optsHost || '127.0.0.1', protocol: 'http:' },
    fetch: fetchImpl || (async () => { throw new Error('Network disabled in unit test'); }),
    AbortController,
    setTimeout,
    clearTimeout
  };
  const doc = {
    documentElement: { setAttribute: () => {}, getAttribute: () => 'dark' },
    querySelector: (sel) => {
      if (sel === 'meta[name="sortiq-api-base"]') {
        return { getAttribute: () => 'http://127.0.0.1:8000' };
      }
      return null;
    }
  };

  for (const file of ['state.js', 'offline-auditor.js', 'db.js', 'api.js']) {
    const code = fs.readFileSync(path.join(FRONTEND, 'js', file), 'utf8');
    vm.runInNewContext(code, {
      window: win,
      document: doc,
      localStorage: win.localStorage,
      fetch: win.fetch,
      AbortController,
      setTimeout,
      clearTimeout,
      indexedDB: undefined
    });
  }
  return win.SortIQ;
}

async function runTests() {
  const SortIQ = loadSortIQModules();
  SortIQ.offlineAuditor.setRulesData(rulesJson);

  // 1. Offline multi-item audit & split ratios
  const batch = SortIQ.offlineAuditor.auditOfflineText(
    'greasy pizza box, aluminum can, cracked phone charger',
    'bengaluru_bbmp'
  );
  assert.strictEqual(batch.city_id, 'bengaluru_bbmp');
  assert.strictEqual(batch.audit_source, 'offline');
  assert.strictEqual(batch.items.length, 3);
  assert.strictEqual(batch.items[0].bin_key, 'split_action');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(batch.items[0].bin_weights)), { dry: 110, wet: 110, ewaste: 0, landfill: 0 });
  assert.strictEqual(batch.batch_summary.total_weight_g, 326);
  assert.strictEqual(batch.batch_summary.diverted_weight_g, 326);
  assert.strictEqual(batch.batch_summary.diversion_rate_pct, 100);
  assert(batch.batch_summary.total_value_inr > 10, 'Expected scrap recovery INR > 10');
  assert(batch.batch_summary.protected_dry_g > 100, 'Expected protected dry batch grams > 100');

  // 2. Weight edit recalculates totals & bin sums accurately
  const editedItems = batch.items.map((it, idx) => (idx === 0 ? { ...it, weight_g: 400 } : it));
  const recomputed = SortIQ.offlineAuditor.recomputeBatch(editedItems, 'bengaluru_bbmp');
  assert.strictEqual(recomputed.batch_summary.total_weight_g, 506);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(recomputed.items[0].bin_weights)), { dry: 200, wet: 200, ewaste: 0, landfill: 0 });
  assert(recomputed.batch_summary.total_value_inr > batch.batch_summary.total_value_inr, 'Weight increase should increase recovery value');

  // 3. CSV export formula-injection safety & escaping
  const evilAudit = {
    id: 'audit_1',
    created_at: '2026-12-07T18:00:00Z',
    city_id: 'campus_hostel',
    city_name: 'Campus / Hostel (4-Stream)',
    items: [
      {
        name: '=CMD("calc"), "Pizza"',
        material: 'cardboard_greasy_mixed',
        bin_label: 'Split: Dry | Wet',
        weight_g: 220,
        diverted_g: 220,
        co2e_saved_kg: 0.172,
        contamination_risk: 'high'
      }
    ],
    batch_summary: recomputed.batch_summary
  };
  const csv = SortIQ.db.exportLedgerCsv([evilAudit]);
  assert(csv.includes('"\'=CMD(""calc""), ""Pizza"""'), 'CSV must neutralize formula prefix and escape quotes: ' + csv);

  // 3B. Leading-whitespace CSV injection & duplicate ID dedup in localStorage fallback
  const wsEvil = { ...evilAudit, id: 'dup_1', items: [{ ...evilAudit.items[0], name: '  =HYPERLINK("x")' }] };
  const wsCsv = SortIQ.db.exportLedgerCsv([wsEvil]);
  assert(wsCsv.includes('"\'  =HYPERLINK'), 'CSV must neutralize whitespace-prefixed formulas: ' + wsCsv);
  await SortIQ.db.logAudit(wsEvil);
  await SortIQ.db.logAudit(wsEvil);
  const stored = await SortIQ.db.listAudits();
  assert.strictEqual(stored.filter((r) => r.id === 'dup_1').length, 1, 'Duplicate IDs must not accumulate in fallback store');
  const stats = SortIQ.db.computeLedgerStats(stored);
  assert(stats.km_driving_avoided > 0 && stats.phone_charges_saved > 0, 'Ledger stats must compute environmental equivalents');
  await SortIQ.db.deleteAudit('dup_1');
  const afterDelete = await SortIQ.db.listAudits();
  assert.strictEqual(afterDelete.filter((r) => r.id === 'dup_1').length, 0, 'deleteAudit must remove specific record');

  // 3C. Localhost must resolve to local :8000 even if meta tag points to Render
  const localWin = loadSortIQModules(null, 'localhost');
  assert.strictEqual(localWin.api.resolveApiBase(), 'http://localhost:8000', 'localhost must resolve locally before Render meta tag');

  // 4. Pickup / Kabadi Manifest text slip formatting
  const slip = SortIQ.db.buildPickupManifestText([evilAudit], 'Campus / Hostel (4-Stream)');
  assert(slip.includes('SortIQ Pickup Manifest'), 'Manifest title missing');
  assert(slip.includes('Dry Recycling'), 'Dry total missing from slip');

  // 5. API timeout + staged callbacks
  const slowSortIQ = loadSortIQModules((_url, opts) => {
    return new Promise((_resolve, reject) => {
      if (opts && opts.signal) {
        opts.signal.addEventListener('abort', () => {
          const err = new Error('Aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }
    });
  });

  const stages = [];
  let caughtErr = null;
  try {
    await slowSortIQ.api.auditBatch(
      { text: 'water bottle', city_id: 'delhi_mcd' },
      { timeoutMs: 80, onStageChange: (s) => stages.push(s) }
    );
  } catch (err) {
    caughtErr = err;
  }
  assert(caughtErr && caughtErr.isTimeout === true, 'API timeout must set err.isTimeout = true');
  assert(stages.includes('start'), 'API must emit start stage');

  console.log('ALL_FRONTEND_LOGIC_TESTS_PASSED');
}

runTests().catch((err) => {
  console.error('FRONTEND_LOGIC_TEST_FAILED:', err);
  process.exit(1);
});
