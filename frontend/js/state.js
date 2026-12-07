/**
 * SortIQ State Manager (Active city preset, theme, last audit result)
 */
(function (global) {
  'use strict';

  const STORAGE_KEY = 'sortiq_state_v1';
  const listeners = new Set();

  const defaults = {
    city_id: 'campus_hostel',
    theme: 'dark',
    lastAudit: null
  };

  function loadInitial() {
    const state = { ...defaults };
    try {
      if (global.localStorage) {
        const raw = global.localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            if (typeof parsed.city_id === 'string' && parsed.city_id) state.city_id = parsed.city_id;
            if (parsed.theme === 'light' || parsed.theme === 'dark') state.theme = parsed.theme;
          }
        }
      }
    } catch (_err) {
      // Ignore storage read errors in restricted contexts
    }
    return state;
  }

  const store = loadInitial();

  function persist() {
    try {
      if (global.localStorage) {
        global.localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ city_id: store.city_id, theme: store.theme })
        );
      }
    } catch (_err) {
      // Ignore quota errors
    }
  }

  function get(key) {
    return key ? store[key] : { ...store };
  }

  function set(key, value) {
    store[key] = value;
    if (key === 'city_id' || key === 'theme') {
      persist();
    }
    listeners.forEach((fn) => {
      try {
        fn(key, value, store);
      } catch (_err) {}
    });
  }

  function subscribe(fn) {
    if (typeof fn === 'function') listeners.add(fn);
    return () => listeners.delete(fn);
  }

  global.SortIQ = global.SortIQ || {};
  global.SortIQ.state = { get, set, subscribe };
})(window);
