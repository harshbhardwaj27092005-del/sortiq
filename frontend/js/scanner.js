/**
 * SortIQ Scanner & Contamination Audit Screen (#scan)
 */
(function (global) {
  'use strict';

  function compressImageFile(file) {
    return new Promise((resolve, reject) => {
      if (typeof Image !== 'function' || typeof FileReader !== 'function') {
        reject(new Error('Image preview not supported in this browser.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1024;
          let w = img.width || 800;
          let h = img.height || 600;
          if (w > maxDim || h > maxDim) {
            const scale = maxDim / Math.max(w, h);
            w = Math.round(w * scale);
            h = Math.round(h * scale);
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', 0.78));
        };
        img.onerror = () => reject(new Error('Could not decode selected image.'));
        img.src = String(reader.result || '');
      };
      reader.onerror = () => reject(new Error('Failed to read image file.'));
      reader.readAsDataURL(file);
    });
  }

  function init() {
    const { state, api, offlineAuditor, db } = global.SortIQ;

    const dropzone = document.getElementById('scan-dropzone');
    const fileInput = document.getElementById('scan-file-input');
    const photoWrap = document.getElementById('scan-photo-wrap');
    const photoImg = document.getElementById('scan-photo-img');
    const removePhotoBtn = document.getElementById('scan-photo-remove-btn');
    const textInput = document.getElementById('scan-text-input');
    const sampleBtns = document.querySelectorAll ? document.querySelectorAll('[data-sample]') : [];
    const fallbackChipWrap = document.getElementById('scan-offline-chips');
    const feedbackEl = document.getElementById('scan-feedback');
    const feedbackTextEl = document.getElementById('scan-feedback-text');
    const retryBtn = document.getElementById('scan-retry-btn');
    const submitBtn = document.getElementById('scan-submit-btn');
    const spinnerEl = document.getElementById('scan-spinner');
    const submitLabelEl = document.getElementById('scan-submit-label');
    const clearBtn = document.getElementById('scan-clear-btn');

    const emptyStateEl = document.getElementById('scan-empty-state');
    const resultsWrap = document.getElementById('scan-results-wrap');
    const sourceBadgeEl = document.getElementById('scan-source-badge');
    const divPctEl = document.getElementById('res-diversion-pct');
    const divGEl = document.getElementById('res-diverted-g');
    const co2eEl = document.getElementById('res-co2e');
    const savesEl = document.getElementById('res-contam-saves');
    const itemsListEl = document.getElementById('scan-items-list');
    const logBtn = document.getElementById('scan-log-btn');
    const logFeedbackEl = document.getElementById('scan-log-feedback');

    if (!textInput || !itemsListEl) return null;

    let selectedImageBase64 = null;
    let currentBatch = null;
    let isSubmitting = false;

    function setFeedback(msg, kind, allowRetry) {
      if (!feedbackEl) return;
      if (!msg) {
        feedbackEl.hidden = true;
        if (feedbackTextEl) feedbackTextEl.textContent = '';
        if (retryBtn) retryBtn.hidden = true;
        return;
      }
      feedbackEl.className = `feedback-banner${kind ? ` feedback-banner--${kind}` : ''}`;
      if (feedbackTextEl) feedbackTextEl.textContent = msg;
      if (retryBtn) retryBtn.hidden = !allowRetry;
      feedbackEl.hidden = false;
    }

    function setLoading(loading) {
      isSubmitting = loading;
      if (submitBtn) submitBtn.disabled = loading;
      if (spinnerEl) spinnerEl.hidden = !loading;
      if (submitLabelEl) {
        submitLabelEl.textContent = loading ? 'Auditing Waste...' : 'Audit Contamination & Impact';
      }
    }

    function updateSummaryCards(batch) {
      const s = (batch && batch.batch_summary) || {};
      if (divPctEl) divPctEl.textContent = `${s.diversion_rate_pct || 0}%`;
      if (divGEl) divGEl.textContent = `${Math.round(s.diverted_weight_g || 0)} g`;
      if (co2eEl) co2eEl.textContent = `${Number(s.co2e_saved_kg || 0).toFixed(2)} kg`;
      if (savesEl) savesEl.textContent = String(s.contamination_saves || 0);
    }

    function renderBatch(batch) {
      currentBatch = batch;
      if (emptyStateEl) emptyStateEl.hidden = true;
      if (resultsWrap) resultsWrap.hidden = false;
      if (logFeedbackEl) logFeedbackEl.hidden = true;

      if (sourceBadgeEl) {
        const src = batch.audit_source === 'gemini' ? 'Gemini Vision AI' : batch.audit_source === 'fallback' ? 'Server Rules' : 'Offline Rules';
        sourceBadgeEl.textContent = `${src} • ${batch.city_name}`;
        sourceBadgeEl.className = `pill ${batch.audit_source === 'gemini' ? 'pill--wet' : 'pill--dry'}`;
        sourceBadgeEl.hidden = false;
      }

      updateSummaryCards(batch);
      itemsListEl.textContent = '';

      (batch.items || []).forEach((item, idx) => {
        const card = document.createElement('div');
        card.className = 'audit-item';

        const head = document.createElement('div');
        head.className = 'audit-item__head';

        const title = document.createElement('strong');
        title.textContent = item.name;

        const riskBadge = document.createElement('span');
        riskBadge.className = `risk-badge risk-badge--${item.contamination_risk || 'low'}`;
        riskBadge.textContent = `${item.contamination_risk || 'low'} risk`;

        head.appendChild(title);
        head.appendChild(riskBadge);

        const binPill = document.createElement('span');
        binPill.className = `pill pill--${item.bin_key || 'landfill'}`;
        binPill.textContent = item.bin_label;

        const reason = document.createElement('p');
        reason.className = 'text-muted no-margin';
        reason.textContent = item.contamination_reason || '';

        card.appendChild(head);
        card.appendChild(binPill);
        card.appendChild(reason);

        if (Array.isArray(item.prep_steps) && item.prep_steps.length > 0) {
          const ul = document.createElement('ul');
          ul.className = 'prep-list';
          item.prep_steps.forEach((stepText) => {
            const li = document.createElement('li');
            li.textContent = stepText;
            ul.appendChild(li);
          });
          card.appendChild(ul);
        }

        const weightRow = document.createElement('div');
        weightRow.className = 'weight-row';

        const statsSpan = document.createElement('span');
        statsSpan.textContent = `Diverted: ${Math.round(item.diverted_g || 0)}g • CO₂e: ${Number(item.co2e_saved_kg || 0).toFixed(3)}kg`;

        const weightLabel = document.createElement('label');
        weightLabel.textContent = 'Weight (g): ';

        const weightInput = document.createElement('input');
        weightInput.type = 'number';
        weightInput.min = '5';
        weightInput.max = '20000';
        weightInput.value = String(Math.round(item.weight_g || 50));
        weightInput.className = 'num-input num-input--compact';
        weightInput.setAttribute('aria-label', `Weight in grams for ${item.name}`);
        weightInput.addEventListener('change', () => {
          const parsed = Number(weightInput.value);
          const clamped = Number.isFinite(parsed) ? Math.min(20000, Math.max(5, Math.round(parsed))) : 50;
          weightInput.value = String(clamped);
          weightInput.dispatchEvent(typeof global.Event === 'function' ? new global.Event('input', { bubbles: true }) : { type: 'input' });
        });
        weightInput.addEventListener('input', () => {
          const nextG = Number(weightInput.value);
          if (!Number.isFinite(nextG) || nextG < 5) return;
          const clampedG = Math.min(20000, nextG);
          const updated = currentBatch.items.map((it, i) => (i === idx ? { ...it, weight_g: clampedG } : it));
          const recomputed = offlineAuditor.recomputeBatch(updated, currentBatch.city_id);
          recomputed.audit_source = currentBatch.audit_source;
          currentBatch = recomputed;
          const updatedItem = currentBatch.items[idx];
          statsSpan.textContent = `Diverted: ${Math.round(updatedItem.diverted_g || 0)}g • CO₂e: ${Number(updatedItem.co2e_saved_kg || 0).toFixed(3)}kg`;
          updateSummaryCards(currentBatch);
        });

        weightLabel.appendChild(weightInput);
        weightRow.appendChild(statsSpan);
        weightRow.appendChild(weightLabel);
        card.appendChild(weightRow);

        itemsListEl.appendChild(card);
      });
    }

    async function handleFileSelect(file) {
      if (!file) return;
      try {
        const compressed = await compressImageFile(file);
        selectedImageBase64 = compressed;
        if (photoImg) photoImg.src = compressed;
        if (photoWrap) photoWrap.hidden = false;
        if (dropzone) dropzone.hidden = true;
        if (fallbackChipWrap) fallbackChipWrap.hidden = true;
        setFeedback('', '', false);
      } catch (err) {
        setFeedback((err && err.message) || 'Could not load image.', 'error', false);
      }
    }

    async function runAudit() {
      if (isSubmitting) return null;
      const text = String(textInput.value || '').trim();
      const cityId = state.get('city_id') || 'campus_hostel';

      if (!text && !selectedImageBase64) {
        setFeedback('Upload a waste photo or type at least one item to audit.', 'error', false);
        return null;
      }

      if (fallbackChipWrap) fallbackChipWrap.hidden = true;
      setFeedback('', '', false);
      setLoading(true);

      try {
        const res = await api.auditBatch(
          { text, image_base64: selectedImageBase64, city_id: cityId, mode: 'concise' },
          {
            timeoutMs: 35000,
            onStageChange: (stage) => {
              if (!isSubmitting) return;
              if (stage === 'waking') setFeedback('Waking SortIQ AI server (a few seconds)...', '', false);
              else if (stage === 'slow') setFeedback('Still analyzing photo & city rules (35s timeout)...', '', false);
            }
          }
        );
        setLoading(false);
        setFeedback('', '', false);
        renderBatch(res);
        return res;
      } catch (err) {
        setLoading(false);
        if (text) {
          const offlineRes = offlineAuditor.auditOfflineText(text, cityId);
          setFeedback('AI server unreachable — used instant deterministic offline rule audit.', 'warning', true);
          renderBatch(offlineRes);
          return offlineRes;
        }
        if (fallbackChipWrap) fallbackChipWrap.hidden = false;
        setFeedback(
          (err && err.message) || 'Photo scan failed while offline. Type 2 words describing the item or tap a chip above.',
          'warning',
          true
        );
        return null;
      }
    }

    async function logCurrentBatch() {
      if (!currentBatch || !currentBatch.items || currentBatch.items.length === 0) return;
      await db.logAudit(currentBatch);
      if (logFeedbackEl) {
        logFeedbackEl.textContent = `Logged ${currentBatch.items.length} item(s) (${Math.round(currentBatch.batch_summary.diverted_weight_g)}g diverted) to Impact Ledger.`;
        logFeedbackEl.hidden = false;
      }
      if (global.SortIQ.impact && typeof global.SortIQ.impact.refresh === 'function') {
        global.SortIQ.impact.refresh();
      }
    }

    if (dropzone && fileInput) {
      dropzone.addEventListener('click', () => fileInput.click());
      dropzone.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          fileInput.click();
        }
      });
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('dropzone--active');
      });
      dropzone.addEventListener('dragleave', () => {
        dropzone.classList.remove('dropzone--active');
      });
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('dropzone--active');
        const dtFile = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
        if (dtFile) handleFileSelect(dtFile);
      });
      fileInput.addEventListener('change', () => {
        if (fileInput.files && fileInput.files[0]) handleFileSelect(fileInput.files[0]);
      });
    }

    if (removePhotoBtn) {
      removePhotoBtn.addEventListener('click', () => {
        selectedImageBase64 = null;
        if (fileInput) fileInput.value = '';
        if (photoWrap) photoWrap.hidden = true;
        if (dropzone) dropzone.hidden = false;
        if (fallbackChipWrap) fallbackChipWrap.hidden = true;
      });
    }

    sampleBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        textInput.value = btn.getAttribute('data-sample') || '';
        runAudit();
      });
    });

    if (typeof document.querySelectorAll === 'function') {
      document.querySelectorAll('[data-fallback-text]').forEach((btn) => {
        btn.addEventListener('click', () => {
          textInput.value = btn.getAttribute('data-fallback-text') || '';
          runAudit();
        });
      });
    }

    if (submitBtn) submitBtn.addEventListener('click', runAudit);
    if (retryBtn) retryBtn.addEventListener('click', runAudit);
    if (logBtn) logBtn.addEventListener('click', logCurrentBatch);

    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        currentBatch = null;
        textInput.value = '';
        selectedImageBase64 = null;
        if (fileInput) fileInput.value = '';
        if (photoWrap) photoWrap.hidden = true;
        if (dropzone) dropzone.hidden = false;
        if (fallbackChipWrap) fallbackChipWrap.hidden = true;
        setFeedback('', '', false);
        if (resultsWrap) resultsWrap.hidden = true;
        if (emptyStateEl) emptyStateEl.hidden = false;
        if (sourceBadgeEl) sourceBadgeEl.hidden = true;
      });
    }

    state.subscribe((key, val) => {
      if (key === 'city_id' && currentBatch && currentBatch.items) {
        const updated = offlineAuditor.recomputeBatch(currentBatch.items, val);
        updated.audit_source = currentBatch.audit_source;
        renderBatch(updated);
      }
    });

    return { runAudit, logCurrentBatch };
  }

  let controller = null;
  global.SortIQ = global.SortIQ || {};
  global.SortIQ.scanner = {
    init() {
      controller = init();
      return controller;
    },
    runAudit() {
      return controller ? controller.runAudit() : Promise.resolve(null);
    },
    logCurrentBatch() {
      return controller ? controller.logCurrentBatch() : Promise.resolve();
    }
  };
})(window);
