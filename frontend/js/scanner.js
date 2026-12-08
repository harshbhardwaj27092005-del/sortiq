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
    const cameraBtn = document.getElementById('scan-camera-btn');
    const voiceBtn = document.getElementById('scan-voice-btn');
    const cameraWrap = document.getElementById('scan-camera-wrap');
    const cameraVideo = document.getElementById('scan-camera-video');
    const captureBtn = document.getElementById('scan-capture-btn');
    const cameraCloseBtn = document.getElementById('scan-camera-close-btn');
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
    const impactBannerEl = document.getElementById('res-impact-banner');
    const itemsListEl = document.getElementById('scan-items-list');
    const logBtn = document.getElementById('scan-log-btn');
    const logFeedbackEl = document.getElementById('scan-log-feedback');

    if (!textInput || !itemsListEl) return null;

    let selectedImageBase64 = null;
    let currentBatch = null;
    let isSubmitting = false;
    let activeStream = null;
    let activeSpeech = null;

    function stopCameraStream() {
      if (activeStream && typeof activeStream.getTracks === 'function') {
        activeStream.getTracks().forEach((track) => {
          try { track.stop(); } catch (_err) {}
        });
      }
      activeStream = null;
      if (cameraVideo) cameraVideo.srcObject = null;
      if (cameraWrap) cameraWrap.hidden = true;
    }

    function formatItemStatsText(item) {
      const valInr = Number((item && item.est_value_inr) || 0).toFixed(2);
      return `Diverted: ${Math.round((item && item.diverted_g) || 0)}g • CO₂e: ${Number((item && item.co2e_saved_kg) || 0).toFixed(3)}kg • Est. ₹${valInr}`;
    }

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
      if (impactBannerEl) {
        const valInr = Number(s.total_value_inr || 0).toFixed(2);
        const protDry = Math.round(s.protected_dry_g || 0);
        const kmAvoided = (Number(s.co2e_saved_kg || 0) * 4.0).toFixed(1);
        const parts = [`Est. Recovery: ₹${valInr}`, `≈ ${kmAvoided} km car travel avoided`];
        if (protDry > 0) parts.splice(1, 0, `Dry Stream Protected: ${protDry} g`);
        impactBannerEl.textContent = parts.join(' • ');
        impactBannerEl.hidden = (batch && batch.items ? batch.items.length === 0 : true);
      }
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
          const interactivePrep = item.bin_key === 'split_action' || item.contamination_risk === 'medium' || item.contamination_risk === 'high';
          const ul = document.createElement('ul');
          ul.className = interactivePrep ? 'prep-check-list' : 'prep-list';
          const checks = [];
          item.prep_steps.forEach((stepText) => {
            const li = document.createElement('li');
            if (interactivePrep) {
              const lbl = document.createElement('label');
              lbl.className = 'prep-check-label';
              const cb = document.createElement('input');
              cb.type = 'checkbox';
              cb.className = 'prep-check';
              cb.addEventListener('change', () => {
                const allChecked = checks.length > 0 && checks.every((c) => c.checked);
                card.classList.toggle('audit-item--verified', allChecked);
              });
              checks.push(cb);
              const txt = document.createElement('span');
              txt.textContent = stepText;
              lbl.appendChild(cb);
              lbl.appendChild(txt);
              li.appendChild(lbl);
            } else {
              li.textContent = stepText;
            }
            ul.appendChild(li);
          });
          card.appendChild(ul);
        }

        const weightRow = document.createElement('div');
        weightRow.className = 'weight-row';

        const statsSpan = document.createElement('span');
        statsSpan.textContent = formatItemStatsText(item);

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
          statsSpan.textContent = formatItemStatsText(updatedItem);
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

    if (cameraBtn && cameraWrap && cameraVideo) {
      cameraBtn.addEventListener('click', async () => {
        if (!global.navigator || !global.navigator.mediaDevices || typeof global.navigator.mediaDevices.getUserMedia !== 'function') {
          setFeedback('Live camera is not supported in this browser. Upload or drop a photo above instead.', 'warning', false);
          return;
        }
        try {
          stopCameraStream();
          activeStream = await global.navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
          cameraVideo.srcObject = activeStream;
          cameraWrap.hidden = false;
          if (dropzone) dropzone.hidden = true;
          if (photoWrap) photoWrap.hidden = true;
          setFeedback('', '', false);
        } catch (_err) {
          setFeedback('Camera permission denied or unavailable. Upload a waste photo above instead.', 'warning', false);
        }
      });
    }

    if (captureBtn && cameraVideo) {
      captureBtn.addEventListener('click', () => {
        const vw = cameraVideo.videoWidth || 640;
        const vh = cameraVideo.videoHeight || 480;
        const maxDim = 1024;
        let w = vw;
        let h = vh;
        if (w > maxDim || h > maxDim) {
          const scale = maxDim / Math.max(w, h);
          w = Math.round(w * scale);
          h = Math.round(h * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(cameraVideo, 0, 0, w, h);
        selectedImageBase64 = canvas.toDataURL('image/jpeg', 0.78);
        stopCameraStream();
        if (photoImg) photoImg.src = selectedImageBase64;
        if (photoWrap) photoWrap.hidden = false;
        if (dropzone) dropzone.hidden = true;
        if (fallbackChipWrap) fallbackChipWrap.hidden = true;
      });
    }

    if (cameraCloseBtn) {
      cameraCloseBtn.addEventListener('click', () => {
        stopCameraStream();
        if (dropzone && !selectedImageBase64) dropzone.hidden = false;
      });
    }

    const SpeechRec = global.SpeechRecognition || global.webkitSpeechRecognition;
    if (voiceBtn && typeof SpeechRec === 'function') {
      voiceBtn.hidden = false;
      voiceBtn.addEventListener('click', () => {
        if (activeSpeech) {
          try { activeSpeech.stop(); } catch (_err) {}
          return;
        }
        const rec = new SpeechRec();
        rec.lang = 'en-US';
        rec.interimResults = false;
        rec.maxAlternatives = 1;
        activeSpeech = rec;
        voiceBtn.textContent = 'Listening... (Stop)';
        rec.onresult = (event) => {
          const transcript = event.results && event.results[0] && event.results[0][0] ? String(event.results[0][0].transcript || '').trim() : '';
          if (transcript) {
            const existing = String(textInput.value || '').trim();
            textInput.value = existing ? `${existing}, ${transcript}` : transcript;
          }
        };
        rec.onerror = () => {
          setFeedback('Voice capture ended without speech. Type or try again.', 'warning', false);
        };
        rec.onend = () => {
          activeSpeech = null;
          voiceBtn.textContent = 'Voice Input';
        };
        try {
          rec.start();
        } catch (_err) {
          activeSpeech = null;
          voiceBtn.textContent = 'Voice Input';
        }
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
        stopCameraStream();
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
