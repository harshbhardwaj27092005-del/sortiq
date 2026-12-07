/**
 * SortIQ App Shell Bootstrap: Hash Routing, Theme Toggle, City Selector, Rules Preload & SW Registration
 */
(function (global) {
  'use strict';

  const ROUTES = ['scan', 'rules', 'impact', 'quiz'];

  function applyTheme(theme) {
    const next = theme === 'light' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    const btn = document.getElementById('theme-toggle-btn');
    if (btn) btn.textContent = next === 'light' ? 'Dark' : 'Light';
  }

  function showRoute(routeName) {
    const active = ROUTES.includes(routeName) ? routeName : 'scan';
    document.querySelectorAll('[data-view]').forEach((panel) => {
      const name = panel.getAttribute('data-view');
      panel.hidden = name !== active;
    });
    document.querySelectorAll('[data-route]').forEach((link) => {
      const name = link.getAttribute('data-route');
      if (link.classList.contains('nav-link')) {
        link.classList.toggle('nav-link--active', name === active);
      }
      if (link.classList.contains('bottom-nav__item')) {
        link.classList.toggle('bottom-nav__item--active', name === active);
      }
    });
    if (active === 'impact' && global.SortIQ.impact) {
      global.SortIQ.impact.refresh();
    }
    if (active === 'rules' && global.SortIQ.rules) {
      global.SortIQ.rules.refresh();
    }
  }

  function registerServiceWorker() {
    if (global.navigator && 'serviceWorker' in global.navigator && global.location && global.location.protocol !== 'file:') {
      const doReg = () => {
        global.navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(() => {});
      };
      if (typeof document !== 'undefined' && document.readyState === 'complete') {
        doReg();
      } else {
        global.addEventListener('load', doReg);
      }
    }
  }

  function syncLiveRulesInBackground() {
    const { offlineAuditor, api, rules } = global.SortIQ;
    if (!api || typeof api.fetchRules !== 'function') return;
    api.fetchRules().then((live) => {
      if (live && Array.isArray(live.cities) && live.materials) {
        const existing = offlineAuditor.getRulesData();
        const cityMap = {};
        live.cities.forEach((c) => { cityMap[c.id] = c; });
        offlineAuditor.setRulesData({
          ...existing,
          cities: cityMap,
          materials: live.materials
        });
        if (rules && typeof rules.refresh === 'function') rules.refresh();
      }
    }).catch(() => {});
  }

  async function loadRulesBundle() {
    const { offlineAuditor } = global.SortIQ;
    try {
      const localResp = await fetch('./data/offline_rules.json');
      if (localResp && localResp.ok) {
        const localJson = await localResp.json();
        offlineAuditor.setRulesData(localJson);
      }
    } catch (_err) {}
    syncLiveRulesInBackground();
  }

  async function initAll() {
    const { state, scanner, rules, impact, quiz } = global.SortIQ;

    registerServiceWorker();
    applyTheme(state.get('theme'));
    await loadRulesBundle();

    const citySelect = document.getElementById('global-city-select');
    if (citySelect) {
      citySelect.value = state.get('city_id') || 'campus_hostel';
      citySelect.addEventListener('change', () => {
        state.set('city_id', citySelect.value);
      });
    }

    const themeBtn = document.getElementById('theme-toggle-btn');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => {
        const next = state.get('theme') === 'light' ? 'dark' : 'light';
        state.set('theme', next);
        applyTheme(next);
      });
    }

    if (scanner) scanner.init();
    if (rules) rules.init();
    if (impact) impact.init();
    if (quiz) quiz.init();

    const syncFromHash = () => {
      const hash = String((global.location && global.location.hash) || '#scan').replace(/^#/, '');
      showRoute(hash || 'scan');
    };
    global.addEventListener('hashchange', syncFromHash);
    syncFromHash();
  }

  global.SortIQ = global.SortIQ || {};
  global.SortIQ.initAll = initAll;

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', () => {
      initAll();
    });
  }
})(window);
