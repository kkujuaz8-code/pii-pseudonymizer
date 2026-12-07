(function () {
  'use strict';

  const { CATEGORY_LABELS, CATEGORIES, createSession, pseudonymize, restore } = window.PiiEngine;
  const { SAMPLES, buildMockAiResponse } = window.PiiSamples;

  const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2MB

  const state = {
    session: createSession(),
    customTerms: [],
    activeSampleId: null,
    lastSourceMasked: '',
    lastMaskedText: '',
    lastResult: null,
    lastRestoredText: '',
    isMaskStale: false
  };

  const els = {
    resetAllBtn: document.getElementById('reset-all-btn'),
    sampleCsvBtn: document.getElementById('sample-csv-btn'),
    sampleLogBtn: document.getElementById('sample-log-btn'),
    fileInput: document.getElementById('file-input'),
    dropZone: document.getElementById('drop-zone'),
    sourceInput: document.getElementById('source-input'),
    clearInputBtn: document.getElementById('clear-input-btn'),
    addSelectionBtn: document.getElementById('add-selection-btn'),
    selectionPreview: document.getElementById('selection-preview'),
    runMaskBtn: document.getElementById('run-mask-btn'),
    fileStatus: document.getElementById('file-status'),
    staleBadge: document.getElementById('stale-badge'),
    copyMaskedBtn: document.getElementById('copy-masked-btn'),
    detectionStats: document.getElementById('detection-stats'),
    maskedOutput: document.getElementById('masked-output'),
    maskStatus: document.getElementById('mask-status'),
    customTermForm: document.getElementById('custom-term-form'),
    customTermInput: document.getElementById('custom-term-input'),
    customTermStatus: document.getElementById('custom-term-status'),
    customTermCount: document.getElementById('custom-term-count'),
    customTermList: document.getElementById('custom-term-list'),
    customEmptyHint: document.getElementById('custom-empty-hint'),
    mappingCount: document.getElementById('mapping-count'),
    mappingEmptyHint: document.getElementById('mapping-empty-hint'),
    mappingTable: document.getElementById('mapping-table'),
    mappingTbody: document.getElementById('mapping-tbody'),
    loadMockAiBtn: document.getElementById('load-mock-ai-btn'),
    responseInput: document.getElementById('response-input'),
    clearResponseBtn: document.getElementById('clear-response-btn'),
    runRestoreBtn: document.getElementById('run-restore-btn'),
    copyRestoredBtn: document.getElementById('copy-restored-btn'),
    unmappedAlert: document.getElementById('unmapped-alert'),
    restoredOutput: document.getElementById('restored-output'),
    restoreStatus: document.getElementById('restore-status')
  };

  function setStatus(element, message, tone) {
    element.textContent = message || '';
    element.classList.remove('is-error', 'is-ok');
    if (tone === 'error') {
      element.classList.add('is-error');
    } else if (tone === 'ok') {
      element.classList.add('is-ok');
    }
  }

  function renderMaskedPlaceholder() {
    els.maskedOutput.textContent = '';
    const span = document.createElement('span');
    span.className = 'placeholder-text';
    span.textContent = '‘가명화 실행’ 또는 샘플 버튼을 누르면 치환 결과가 여기에 표시됩니다.';
    els.maskedOutput.appendChild(span);
  }

  function renderRestoredPlaceholder() {
    els.restoredOutput.textContent = '';
    const span = document.createElement('span');
    span.className = 'placeholder-text';
    span.textContent = '‘원본 복원’을 누르면 토큰이 원래 값으로 치환된 결과가 표시됩니다.';
    els.restoredOutput.appendChild(span);
  }

  function renderDetectionStats(result) {
    els.detectionStats.textContent = '';
    const totalPill = document.createElement('span');
    totalPill.className = 'stat-total';
    const total = result ? result.totalMatches : 0;
    totalPill.textContent = `탐지 ${total}건`;
    els.detectionStats.appendChild(totalPill);

    if (!result) {
      return;
    }

    for (const category of CATEGORIES) {
      const count = result.countsByCategory[category] || 0;
      if (count > 0) {
        const pill = document.createElement('span');
        pill.className = 'stat-pill';
        pill.textContent = `${CATEGORY_LABELS[category]} ${count}`;
        els.detectionStats.appendChild(pill);
      }
    }
  }

  function renderMaskedOutput(result) {
    els.maskedOutput.textContent = '';

    if (!result || (els.sourceInput.value.length === 0 && result.maskedText.length === 0)) {
      renderMaskedPlaceholder();
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const seg of result.segments) {
      if (seg.type === 'token') {
        const mark = document.createElement('mark');
        mark.className = `token-badge token-${seg.category}`;
        mark.textContent = seg.text;
        fragment.appendChild(mark);
      } else {
        fragment.appendChild(document.createTextNode(seg.text));
      }
    }
    els.maskedOutput.appendChild(fragment);
  }

  function renderRestoredOutput(result) {
    els.restoredOutput.textContent = '';

    if (!result) {
      renderRestoredPlaceholder();
      return;
    }

    const fragment = document.createDocumentFragment();
    for (const seg of result.segments) {
      if (seg.type === 'restored') {
        const mark = document.createElement('mark');
        mark.className = 'restored-highlight';
        mark.textContent = seg.text;
        mark.title = `복원됨 (${seg.token})`;
        fragment.appendChild(mark);
      } else if (seg.type === 'unmapped') {
        const mark = document.createElement('mark');
        mark.className = 'unmapped-highlight';
        mark.textContent = seg.text;
        mark.title = '현재 세션 매핑에 없는 토큰';
        fragment.appendChild(mark);
      } else {
        fragment.appendChild(document.createTextNode(seg.text));
      }
    }
    els.restoredOutput.appendChild(fragment);
  }

  function renderCustomTerms() {
    els.customTermCount.textContent = String(state.customTerms.length);
    els.customTermList.textContent = '';
    els.customEmptyHint.classList.toggle('hidden', state.customTerms.length > 0);

    const fragment = document.createDocumentFragment();
    state.customTerms.forEach((term, index) => {
      const li = document.createElement('li');
      li.className = 'term-chip';

      const label = document.createElement('span');
      label.textContent = term;

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'chip-remove';
      removeBtn.setAttribute('aria-label', `${term} 금지어 삭제`);
      removeBtn.textContent = '×';
      removeBtn.addEventListener('click', () => removeCustomTerm(index));

      li.appendChild(label);
      li.appendChild(removeBtn);
      fragment.appendChild(li);
    });
    els.customTermList.appendChild(fragment);
  }

  function renderMappingTable() {
    const entries = Array.from(state.session.tokenToValue.entries());
    els.mappingCount.textContent = String(entries.length);
    els.mappingTbody.textContent = '';

    if (entries.length === 0) {
      els.mappingEmptyHint.classList.remove('hidden');
      els.mappingTable.classList.add('hidden');
      return;
    }

    els.mappingEmptyHint.classList.add('hidden');
    els.mappingTable.classList.remove('hidden');

    const fragment = document.createDocumentFragment();
    for (const [token, originalValue] of entries) {
      const tr = document.createElement('tr');
      const category = state.session.tokenCategory.get(token) || 'CUSTOM';

      const tdToken = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `token-badge token-${category}`;
      badge.textContent = token;
      tdToken.appendChild(badge);

      const tdType = document.createElement('td');
      tdType.textContent = CATEGORY_LABELS[category] || category;

      const tdVal = document.createElement('td');
      tdVal.textContent = originalValue;

      tr.appendChild(tdToken);
      tr.appendChild(tdType);
      tr.appendChild(tdVal);
      fragment.appendChild(tr);
    }
    els.mappingTbody.appendChild(fragment);
  }

  function updateSelectionHelper() {
    const start = els.sourceInput.selectionStart;
    const end = els.sourceInput.selectionEnd;
    const raw = els.sourceInput.value.slice(start, end);
    const trimmed = raw.trim();

    if (!trimmed) {
      els.addSelectionBtn.disabled = true;
      els.selectionPreview.textContent = '원문에서 단어를 드래그해 바로 추가할 수 있습니다.';
      return;
    }

    if (trimmed.includes('\n') || trimmed.includes('\r')) {
      els.addSelectionBtn.disabled = true;
      els.selectionPreview.textContent = '줄바꿈이 없는 단일 단어 또는 구문만 선택하세요.';
      return;
    }

    els.addSelectionBtn.disabled = false;
    const display = trimmed.length > 24 ? `${trimmed.slice(0, 24)}…` : trimmed;
    els.selectionPreview.textContent = `선택됨: "${display}"`;
  }

  function runPseudonymization() {
    const text = els.sourceInput.value;
    if (!text.trim()) {
      state.lastResult = null;
      state.lastMaskedText = '';
      state.lastSourceMasked = '';
      state.isMaskStale = false;
      els.staleBadge.classList.add('hidden');
      els.copyMaskedBtn.disabled = true;
      renderDetectionStats(null);
      renderMaskedPlaceholder();
      setStatus(els.maskStatus, '원문 텍스트를 입력한 뒤 가명화를 실행해 주세요.', 'error');
      return;
    }

    const result = pseudonymize(text, {
      session: state.session,
      customTerms: state.customTerms
    });

    state.lastResult = result;
    state.lastMaskedText = result.maskedText;
    state.lastSourceMasked = text;
    state.isMaskStale = false;

    els.staleBadge.classList.add('hidden');
    els.copyMaskedBtn.disabled = result.maskedText.length === 0;

    renderDetectionStats(result);
    renderMaskedOutput(result);
    renderMappingTable();

    if (result.reservedTokens.length > 0) {
      setStatus(
        els.maskStatus,
        `가명화 완료 (원문에 포함된 토큰 형태 ${result.reservedTokens.join(', ')}와 충돌하지 않도록 번호를 조정했습니다).`,
        'ok'
      );
    } else if (result.totalMatches === 0) {
      setStatus(els.maskStatus, '자동 탐지된 민감정보나 금지어가 없습니다. 원문을 직접 검토해 주세요.', '');
    } else {
      setStatus(els.maskStatus, `총 ${result.totalMatches}건의 민감정보·금지어를 토큰으로 치환했습니다.`, 'ok');
    }
  }

  function addCustomTerm(rawTerm, sourceLabel) {
    const term = rawTerm.trim();
    if (!term) {
      setStatus(els.customTermStatus, '추가할 금지어를 입력해 주세요.', 'error');
      return false;
    }
    if (term.includes('\n') || term.includes('\r')) {
      setStatus(els.customTermStatus, '금지어에는 줄바꿈을 포함할 수 없습니다.', 'error');
      return false;
    }
    if (state.customTerms.includes(term)) {
      setStatus(els.customTermStatus, `"${term}"은(는) 이미 등록된 금지어입니다.`, 'error');
      return false;
    }

    state.customTerms.push(term);
    renderCustomTerms();
    setStatus(
      els.customTermStatus,
      sourceLabel ? `${sourceLabel}에서 "${term}" 금지어를 추가했습니다.` : `"${term}" 금지어를 추가했습니다.`,
      'ok'
    );

    if (els.sourceInput.value.trim()) {
      runPseudonymization();
    }
    return true;
  }

  function removeCustomTerm(index) {
    const removed = state.customTerms[index];
    state.customTerms.splice(index, 1);
    renderCustomTerms();
    setStatus(els.customTermStatus, `"${removed}" 금지어를 삭제했습니다.`, '');

    if (els.sourceInput.value.trim()) {
      runPseudonymization();
    }
  }

  function loadSample(sampleId) {
    const sample = SAMPLES[sampleId];
    if (!sample) return;

    state.activeSampleId = sampleId;
    els.sourceInput.value = sample.text;
    updateSelectionHelper();
    setStatus(els.fileStatus, `${sample.label}을(를) 불러왔습니다. (합성 테스트 데이터)`, 'ok');
    runPseudonymization();
  }

  function handleFileRead(file) {
    if (!file) return;

    const isSupportedExt = /\.(txt|csv)$/i.test(file.name);
    const isSupportedMime = file.type === 'text/plain' || file.type === 'text/csv';
    if (!isSupportedExt && !isSupportedMime) {
      setStatus(els.fileStatus, '.txt 또는 .csv 텍스트 파일만 불러올 수 있습니다.', 'error');
      return;
    }

    if (file.size > MAX_FILE_BYTES) {
      setStatus(els.fileStatus, '파일 크기는 2MB 이하만 지원합니다.', 'error');
      return;
    }

    const readText = typeof file.text === 'function'
      ? file.text()
      : new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.onerror = () => reject(new Error('파일 읽기 실패'));
          reader.readAsText(file, 'utf-8');
        });

    readText
      .then((content) => {
        state.activeSampleId = null;
        els.sourceInput.value = content;
        updateSelectionHelper();
        setStatus(
          els.fileStatus,
          `파일 "${file.name}" (${content.length.toLocaleString('ko-KR')}자)을 브라우저 메모리로 읽었습니다.`,
          'ok'
        );
        runPseudonymization();
      })
      .catch(() => {
        setStatus(els.fileStatus, '파일을 읽는 중 오류가 발생했습니다. UTF-8 텍스트 파일인지 확인해 주세요.', 'error');
      });
  }

  function runRestore() {
    const responseText = els.responseInput.value;
    if (!responseText.trim()) {
      state.lastRestoredText = '';
      els.copyRestoredBtn.disabled = true;
      els.unmappedAlert.classList.add('hidden');
      els.unmappedAlert.textContent = '';
      renderRestoredPlaceholder();
      setStatus(els.restoreStatus, '복원할 외부 응답 텍스트를 먼저 입력해 주세요.', 'error');
      return;
    }

    const result = restore(responseText, state.session);
    state.lastRestoredText = result.restoredText;
    els.copyRestoredBtn.disabled = result.restoredText.length === 0;
    renderRestoredOutput(result);

    if (result.unmappedCount > 0) {
      els.unmappedAlert.textContent =
        `매핑에 없는 토큰 ${result.unmappedCount}건 (${result.unmappedTokens.join(', ')})은 원래 값을 알 수 없어 그대로 유지했습니다.`;
      els.unmappedAlert.classList.remove('hidden');
    } else {
      els.unmappedAlert.textContent = '';
      els.unmappedAlert.classList.add('hidden');
    }

    if (result.restoredCount > 0) {
      setStatus(els.restoreStatus, `토큰 ${result.restoredCount}건을 원래 값으로 복원했습니다.`, 'ok');
    } else if (result.unmappedCount > 0) {
      setStatus(els.restoreStatus, '복원된 토큰이 없습니다. 미매핑 토큰 알림을 확인해 주세요.', 'error');
    } else {
      setStatus(els.restoreStatus, '응답에 복원할 토큰([EMAIL_1] 등)이 포함되어 있지 않습니다.', '');
    }
  }

  async function copyUserRequestedText(text, statusEl, label) {
    if (!text) return;

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        setStatus(statusEl, `${label}를 클립보드에 복사했습니다.`, 'ok');
        return;
      }
      throw new Error('Clipboard API unavailable');
    } catch (_) {
      try {
        const helper = document.createElement('textarea');
        helper.value = text;
        helper.setAttribute('readonly', '');
        helper.style.position = 'fixed';
        helper.style.opacity = '0';
        document.body.appendChild(helper);
        helper.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(helper);
        if (ok) {
          setStatus(statusEl, `${label}를 클립보드에 복사했습니다.`, 'ok');
          return;
        }
      } catch (_ignored) {
        // Fall through to manual copy message
      }
      setStatus(statusEl, '클립보드 권한이 없어 자동 복사에 실패했습니다. 결과 영역을 직접 선택해 복사해 주세요.', 'error');
    }
  }

  function clearInputOnly() {
    els.sourceInput.value = '';
    els.fileInput.value = '';
    state.activeSampleId = null;
    state.lastSourceMasked = '';
    state.lastMaskedText = '';
    state.lastResult = null;
    state.isMaskStale = false;

    els.staleBadge.classList.add('hidden');
    els.copyMaskedBtn.disabled = true;
    renderDetectionStats(null);
    renderMaskedPlaceholder();
    updateSelectionHelper();
    setStatus(els.fileStatus, '', '');
    setStatus(els.maskStatus, '입력창을 비웠습니다. 현재 세션 매핑과 금지어 사전은 유지됩니다.', '');
  }

  function clearResponseOnly() {
    els.responseInput.value = '';
    state.lastRestoredText = '';
    els.copyRestoredBtn.disabled = true;
    els.unmappedAlert.classList.add('hidden');
    els.unmappedAlert.textContent = '';
    renderRestoredPlaceholder();
    setStatus(els.restoreStatus, '외부 응답 입력을 비웠습니다.', '');
  }

  function resetAllSession() {
    state.session = createSession();
    state.customTerms = [];
    state.activeSampleId = null;
    state.lastSourceMasked = '';
    state.lastMaskedText = '';
    state.lastResult = null;
    state.lastRestoredText = '';
    state.isMaskStale = false;

    els.sourceInput.value = '';
    els.fileInput.value = '';
    els.customTermInput.value = '';
    els.responseInput.value = '';

    els.staleBadge.classList.add('hidden');
    els.copyMaskedBtn.disabled = true;
    els.copyRestoredBtn.disabled = true;
    els.unmappedAlert.classList.add('hidden');
    els.unmappedAlert.textContent = '';

    renderCustomTerms();
    renderMappingTable();
    renderDetectionStats(null);
    renderMaskedPlaceholder();
    renderRestoredPlaceholder();
    updateSelectionHelper();

    setStatus(els.fileStatus, '', '');
    setStatus(els.customTermStatus, '', '');
    setStatus(els.restoreStatus, '', '');
    setStatus(els.maskStatus, '세션 전체를 초기화했습니다. 모든 입력·금지어·매핑이 메모리에서 삭제되었습니다.', 'ok');
  }

  // Event bindings
  els.sampleCsvBtn.addEventListener('click', () => loadSample('customer-csv'));
  els.sampleLogBtn.addEventListener('click', () => loadSample('server-log'));

  els.fileInput.addEventListener('change', (e) => {
    const file = e.target.files && e.target.files[0];
    handleFileRead(file);
    els.fileInput.value = '';
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    els.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      els.dropZone.classList.add('is-dragover');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    els.dropZone.addEventListener(evt, (e) => {
      e.preventDefault();
      e.stopPropagation();
      els.dropZone.classList.remove('is-dragover');
    });
  });

  els.dropZone.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    handleFileRead(file);
  });

  els.sourceInput.addEventListener('input', () => {
    updateSelectionHelper();
    if (state.lastResult !== null && els.sourceInput.value !== state.lastSourceMasked) {
      state.isMaskStale = true;
      els.staleBadge.classList.remove('hidden');
    } else {
      state.isMaskStale = false;
      els.staleBadge.classList.add('hidden');
    }
  });

  ['keyup', 'mouseup', 'select'].forEach((evt) => {
    els.sourceInput.addEventListener(evt, updateSelectionHelper);
  });

  els.addSelectionBtn.addEventListener('click', () => {
    const start = els.sourceInput.selectionStart;
    const end = els.sourceInput.selectionEnd;
    const selected = els.sourceInput.value.slice(start, end);
    addCustomTerm(selected, '원문 선택 영역');
  });

  els.runMaskBtn.addEventListener('click', runPseudonymization);
  els.clearInputBtn.addEventListener('click', clearInputOnly);

  els.copyMaskedBtn.addEventListener('click', () => {
    copyUserRequestedText(state.lastMaskedText, els.maskStatus, '가명화 결과');
  });

  els.customTermForm.addEventListener('submit', (e) => {
    e.preventDefault();
    if (addCustomTerm(els.customTermInput.value, '')) {
      els.customTermInput.value = '';
    }
  });

  els.loadMockAiBtn.addEventListener('click', () => {
    if (!state.lastResult || state.lastResult.totalMatches === 0) {
      setStatus(
        els.restoreStatus,
        '먼저 영역 1에서 샘플을 불러오거나 민감정보가 포함된 원문을 가명화해 주세요.',
        'error'
      );
      return;
    }
    els.responseInput.value = buildMockAiResponse(state.activeSampleId, state.lastResult);
    setStatus(
      els.restoreStatus,
      '오프라인 가상 AI 답변을 불러왔습니다. ‘원본 복원’을 눌러 결과를 확인하세요.',
      'ok'
    );
  });

  els.clearResponseBtn.addEventListener('click', clearResponseOnly);
  els.runRestoreBtn.addEventListener('click', runRestore);
  els.copyRestoredBtn.addEventListener('click', () => {
    copyUserRequestedText(state.lastRestoredText, els.restoreStatus, '복원된 결과');
  });

  els.resetAllBtn.addEventListener('click', resetAllSession);

  // Initial render
  renderCustomTerms();
  renderMappingTable();
  renderDetectionStats(null);
  updateSelectionHelper();
})();
