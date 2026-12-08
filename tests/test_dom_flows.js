'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FRONTEND = path.join(ROOT, 'frontend');

function makeNode(tag, id) {
  const listeners = {};
  const attrs = {};
  const classes = new Set();
  const node = {
    tagName: String(tag || 'DIV').toUpperCase(),
    id: id || '',
    value: '',
    textContent: '',
    hidden: false,
    disabled: false,
    className: '',
    children: [],
    parentNode: null,
    style: {},
    files: [],
    dataset: {},
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, f) => (f === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : f ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c)
    },
    setAttribute(k, v) { attrs[k] = String(v); },
    getAttribute(k) { return attrs[k] !== undefined ? attrs[k] : null; },
    appendChild(ch) { ch.parentNode = node; node.children.push(ch); return ch; },
    addEventListener(type, fn) { listeners[type] = listeners[type] || []; listeners[type].push(fn); },
    dispatchEvent(evt) { (listeners[evt.type] || []).forEach((fn) => fn(evt)); },
    click() { this.dispatchEvent({ type: 'click', preventDefault() {} }); },
    querySelectorAll(sel) {
      const out = [];
      const walk = (el) => {
        for (const c of el.children || []) {
          if (sel.startsWith('.') && ((c.className || '').split(/\s+/).includes(sel.slice(1)) || c.classList.contains(sel.slice(1)))) out.push(c);
          else if (c.tagName.toLowerCase() === sel.toLowerCase()) out.push(c);
          walk(c);
        }
      };
      walk(node);
      return out;
    }
  };
  return node;
}

function collectText(el) {
  if (!el) return '';
  return `${el.textContent || ''} ${(el.children || []).map(collectText).join(' ')}`.trim();
}

async function runDomTests() {
  const html = fs.readFileSync(path.join(FRONTEND, 'index.html'), 'utf8');
  const idMatches = [...html.matchAll(/id="([a-zA-Z0-9_-]+)"/g)].map((m) => m[1]);
  const byId = {};
  for (const id of idMatches) {
    byId[id] = makeNode('div', id);
  }

  const views = [
    Object.assign(makeNode('section', ''), { dataset: { view: 'scan' }, getAttribute: (k) => (k === 'data-view' ? 'scan' : null) }),
    Object.assign(makeNode('section', ''), { dataset: { view: 'rules' }, getAttribute: (k) => (k === 'data-view' ? 'rules' : null) }),
    Object.assign(makeNode('section', ''), { dataset: { view: 'impact' }, getAttribute: (k) => (k === 'data-view' ? 'impact' : null) }),
    Object.assign(makeNode('section', ''), { dataset: { view: 'quiz' }, getAttribute: (k) => (k === 'data-view' ? 'quiz' : null) })
  ];
  const navLinks = ['scan', 'rules', 'impact', 'quiz'].map((v) =>
    Object.assign(makeNode('a', ''), {
      getAttribute: (k) => (k === 'data-route' ? v : null)
    })
  );

  const rulesJson = JSON.parse(fs.readFileSync(path.join(FRONTEND, 'data', 'offline_rules.json'), 'utf8'));
  const storage = new Map();
  let swRegistered = false;
  const win = {
    SortIQ: {},
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    },
    location: { hash: '#scan', hostname: '127.0.0.1', protocol: 'https:' },
    navigator: {
      clipboard: { writeText: async () => {} },
      serviceWorker: {
        register: async () => { swRegistered = true; return {}; }
      }
    },
    addEventListener: () => {},
    Blob: class Blob { constructor(p) { this.parts = p; } },
    URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
    fetch: async (url) => {
      if (String(url).includes('offline_rules.json')) {
        return { ok: true, json: async () => rulesJson };
      }
      if (String(url).includes('/api/rules')) {
        return new Promise((resolve) => setTimeout(() => resolve({ ok: false }), 250));
      }
      throw new Error('Offline in DOM test');
    },
    AbortController,
    setTimeout,
    clearTimeout
  };

  const doc = {
    readyState: 'complete',
    documentElement: {
      attrs: {},
      setAttribute(k, v) { this.attrs[k] = v; },
      getAttribute(k) { return this.attrs[k] || 'dark'; }
    },
    getElementById: (id) => byId[id] || null,
    createElement: (tag) => makeNode(tag, ''),
    createElementNS: (_ns, tag) => makeNode(tag, ''),
    body: makeNode('body', ''),
    querySelector: (sel) => {
      if (sel === 'meta[name="sortiq-api-base"]') return { getAttribute: () => 'http://127.0.0.1:8000' };
      return null;
    },
    querySelectorAll: (sel) => {
      if (sel === '[data-view]') return views;
      if (sel === '[data-route]') return navLinks;
      return [];
    }
  };

  const scripts = [
    'state.js',
    'offline-auditor.js',
    'db.js',
    'api.js',
    'scanner.js',
    'rules.js',
    'impact.js',
    'quiz.js',
    'app.js'
  ];

  for (const s of scripts) {
    const code = fs.readFileSync(path.join(FRONTEND, 'js', s), 'utf8');
    vm.runInNewContext(code, {
      window: win,
      document: doc,
      localStorage: win.localStorage,
      navigator: win.navigator,
      fetch: win.fetch,
      Blob: win.Blob,
      URL: win.URL,
      AbortController,
      setTimeout,
      clearTimeout,
      indexedDB: undefined
    });
  }

  win.SortIQ.offlineAuditor.setRulesData(rulesJson);
  const t0 = Date.now();
  await win.SortIQ.initAll();
  const initMs = Date.now() - t0;
  assert(initMs < 150, `initAll must not block on slow /api/rules (${initMs}ms)`);
  assert.strictEqual(swRegistered, true, 'Service Worker must register even when document.readyState === complete');

  // Trigger audit via offline text fallback
  byId['scan-text-input'].value = 'greasy pizza box, swollen battery, coffee cup';
  await win.SortIQ.scanner.runAudit();

  assert.strictEqual(byId['scan-results-wrap'].hidden, false, 'Results wrap must be visible after audit');
  assert.strictEqual(byId['scan-items-list'].children.length, 3, 'Must render 3 audited item cards');
  assert(collectText(byId['scan-items-list']).includes('Pizza Box') || collectText(byId['scan-items-list']).includes('pizza box'));
  assert(byId['res-impact-banner'].textContent.includes('Est. Recovery:'), 'Scan impact banner must display scrap value');

  // Toggle interactive prep checkboxes on first split card -> marks verified
  const firstCard = byId['scan-items-list'].children[0];
  const checkboxes = firstCard.querySelectorAll('input');
  assert(checkboxes.length >= 2, 'Split item must render interactive prep checkboxes');
  checkboxes.forEach((cb) => {
    cb.checked = true;
    cb.dispatchEvent({ type: 'change' });
  });
  assert(firstCard.classList.contains('audit-item--verified'), 'Checking all prep steps must mark item verified');

  // Log batch to Impact Ledger
  await win.SortIQ.scanner.logCurrentBatch();
  await win.SortIQ.impact.refresh();
  const ledgerText = collectText(byId['impact-history-list']);
  assert(ledgerText.includes('3 items') || ledgerText.includes('Campus / Hostel'), 'Impact ledger must show logged batch');
  assert(byId['imp-equivalents-banner'].textContent.includes('car travel avoided'), 'Impact banner must display driving equivalent');

  // Remove logged batch via Remove button
  const removeButtons = byId['impact-history-list'].querySelectorAll('button');
  assert(removeButtons.length >= 1, 'History item must render Remove button');
  removeButtons[0].click();
  await new Promise((r) => setTimeout(r, 20));
  assert(collectText(byId['impact-history-list']).includes('No batches logged yet'), 'Remove button must delete batch cleanly');

  // Rules view renders 22 material entries
  win.SortIQ.rules.refresh();
  assert(byId['rules-items-list'].children.length >= 20, 'Rules explorer must render materials');

  // Quiz renders question & answers cleanly
  assert(collectText(byId['quiz-question']).length > 10, 'Quiz question must render');

  // Clear button must prevent city switch from resurrecting cleared results
  byId['scan-clear-btn'].click();
  assert.strictEqual(byId['scan-results-wrap'].hidden, true, 'Clear must hide results');
  win.SortIQ.state.set('city_id', 'delhi_mcd');
  assert.strictEqual(byId['scan-results-wrap'].hidden, true, 'City switch after Clear must NOT resurrect old results');

  console.log('ALL_DOM_FLOW_TESTS_PASSED');
}

runDomTests().catch((err) => {
  console.error('DOM_FLOW_TEST_FAILED:', err);
  process.exit(1);
});
