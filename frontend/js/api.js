/**
 * SortIQ API Client
 * Calls FastAPI /api/rules and /api/audit with staged Render wakeup feedback & 35s timeout.
 */
(function (global) {
  'use strict';

  const DEFAULT_TIMEOUT_MS = 35000;

  function resolveApiBase() {
    if (typeof global.SORTIQ_API_BASE === 'string' && global.SORTIQ_API_BASE.trim()) {
      return global.SORTIQ_API_BASE.trim().replace(/\/+$/, '');
    }
    const host = global.location && global.location.hostname;
    if (host === 'localhost') return 'http://localhost:8000';
    if (host === '127.0.0.1' || !host) return 'http://127.0.0.1:8000';

    if (typeof document !== 'undefined' && document.querySelector) {
      const meta = document.querySelector('meta[name="sortiq-api-base"]');
      const metaBase = meta && meta.getAttribute('content');
      if (metaBase && metaBase.trim()) {
        return metaBase.trim().replace(/\/+$/, '');
      }
    }
    return '';
  }

  async function fetchJson(endpointPath, initOpts, options) {
    const opts = options || {};
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TIMEOUT_MS;
    const onStageChange = typeof opts.onStageChange === 'function' ? opts.onStageChange : null;

    const base = resolveApiBase();
    if (!base) {
      const err = new Error('Backend URL not configured yet.');
      err.code = 'NO_API_BASE';
      throw err;
    }

    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    const stageTimers = [];

    if (onStageChange) {
      onStageChange('start');
      stageTimers.push(setTimeout(() => onStageChange('waking'), 4500));
      stageTimers.push(setTimeout(() => onStageChange('slow'), 14000));
    }

    try {
      const resp = await fetch(`${base}${endpointPath}`, {
        ...initOpts,
        signal: controller ? controller.signal : undefined
      });
      let data = null;
      try {
        data = await resp.json();
      } catch (_err) {
        data = null;
      }

      if (!resp.ok) {
        const msg = (data && (data.error || data.detail)) || `Server error (${resp.status})`;
        const err = new Error(msg);
        err.status = resp.status;
        err.code = (data && data.code) || 'HTTP_ERROR';
        if (err.code === 'IMAGE_NEEDS_TEXT_OFFLINE') err.needsTextFallback = true;
        throw err;
      }
      return data;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        const timeoutErr = new Error('Request timed out (35s). Server may be waking up — tap Retry or use offline text audit.');
        timeoutErr.isTimeout = true;
        timeoutErr.code = 'TIMEOUT';
        throw timeoutErr;
      }
      throw err;
    } finally {
      if (timeoutId !== null) clearTimeout(timeoutId);
      stageTimers.forEach((t) => clearTimeout(t));
    }
  }

  function fetchRules() {
    return fetchJson('/api/rules', { method: 'GET', headers: { Accept: 'application/json' } }, { timeoutMs: 10000 });
  }

  function auditBatch(payload, options) {
    return fetchJson(
      '/api/audit',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload || {})
      },
      options
    );
  }

  global.SortIQ = global.SortIQ || {};
  global.SortIQ.api = {
    resolveApiBase,
    fetchRules,
    auditBatch
  };
})(window);
