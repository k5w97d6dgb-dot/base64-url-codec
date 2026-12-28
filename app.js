/* Base64 · URL 인코더/디코더 — 화면(DOM) 코드.
   calc.js(Base64UrlCore)의 순수 변환 로직을 불러 씁니다.
   서버 전송·외부 라이브러리·쿠키·브라우저 저장소 없음.

   안전 원칙: 사용자 입력에서 나온 모든 글자는 textContent·입력창 값·DOM 노드 생성으로만
   화면에 넣는다. HTML 마크업 문자열을 DOM 에 주입하는 API 는 쓰지 않는다. */
(function () {
  'use strict';

  var C = window.Base64UrlCore;
  var $ = function (id) { return document.getElementById(id); };

  var state = {
    mode: 'base64',
    direction: 'encode',
    variant: 'component',
    result: null,
    timer: null
  };
  var el = {};
  var toastTimer = null;

  var MODE_HINTS = {
    base64: 'Base64는 바이트를 A–Z, a–z, 0–9, +, / 64개 문자로 바꿉니다. 패딩(=)과 76자 줄바꿈(MIME)을 옵션에서 고를 수 있습니다.',
    base64url: 'Base64URL은 + → -, / → _ 로 바꾼 URL 안전 변형입니다. JWT처럼 패딩(=)을 생략하는 것이 보통입니다.',
    url: 'URL 인코딩은 주소에서 뜻이 있는 문자를 %XX로 바꿉니다. 값 하나(encodeURIComponent), 완성된 주소 전체(encodeURI), 폼 방식 중에서 고르세요.'
  };

  function make(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function clear(node) {
    if (!node) return;
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function showToast(msg, isErr) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.classList.toggle('err', !!isErr);
    el.toast.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.toast.hidden = true; }, 3200);
  }

  function fmt(n) {
    return C ? C.fmtNumber(n) : String(n);
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function dateLabel() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) +
      ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function stamp() {
    var d = new Date();
    return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' +
      pad2(d.getHours()) + pad2(d.getMinutes()) + pad2(d.getSeconds());
  }

  function currentOptions() {
    return {
      padding: !!(el.optPadding && el.optPadding.checked),
      wrap76: !!(el.optWrap76 && el.optWrap76.checked),
      urlPadding: !!(el.optUrlPadding && el.optUrlPadding.checked),
      ignoreWhitespace: !!(el.optIgnoreWs && el.optIgnoreWs.checked),
      urlVariant: state.variant,
      plusSpace: !!(el.optPlusSpace && el.optPlusSpace.checked)
    };
  }

  function setChip(btn, on) {
    if (!btn) return;
    btn.classList.toggle('is-active', !!on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function inputLabels() {
    var enc = state.direction === 'encode';
    if (state.mode === 'base64') {
      return enc
        ? { label: '1. 인코딩할 텍스트', sub: '— UTF-8 원문 → Base64 (RFC 4648 §4)', ph: '여기에 Base64로 인코딩할 텍스트를 붙여넣으세요' }
        : { label: '1. 디코딩할 Base64 문자열', sub: '— RFC 4648 §4 표준 · + / =', ph: '여기에 Base64 문자열을 붙여넣으세요 (예: 7JWI64WV7ZWY7IS47JqUIPCfmIA=)' };
    }
    if (state.mode === 'base64url') {
      return enc
        ? { label: '1. 인코딩할 텍스트', sub: '— UTF-8 원문 → Base64URL (- _ · JWT)', ph: '여기에 Base64URL로 인코딩할 텍스트를 붙여넣으세요' }
        : { label: '1. 디코딩할 Base64URL 문자열', sub: '— RFC 4648 §5 · JWT · - _', ph: '여기에 Base64URL 문자열을 붙여넣으세요 (예: eyJzdWIiOiIxMjM0NTY3ODkwIn0)' };
    }
    var v = state.variant === 'uri' ? 'encodeURI (전체 URL)'
      : (state.variant === 'form' ? 'x-www-form-urlencoded (폼)' : 'encodeURIComponent (값 하나)');
    return enc
      ? { label: '1. 인코딩할 텍스트 · URL', sub: '— ' + v, ph: '여기에 URL 인코딩할 텍스트나 주소를 붙여넣으세요' }
      : { label: '1. 디코딩할 URL 인코딩 문자열', sub: '— ' + v, ph: '여기에 %ED%95%9C%EA%B8%80 같은 URL 인코딩 문자열을 붙여넣으세요' };
  }

  function applyStateUI() {
    var m = state.mode;
    setChip(el.modeBase64Btn, m === 'base64');
    setChip(el.modeBase64UrlBtn, m === 'base64url');
    setChip(el.modeUrlBtn, m === 'url');
    setChip(el.dirEncodeBtn, state.direction === 'encode');
    setChip(el.dirDecodeBtn, state.direction === 'decode');
    setChip(el.urlCompBtn, state.variant === 'component');
    setChip(el.urlUriBtn, state.variant === 'uri');
    setChip(el.urlFormBtn, state.variant === 'form');

    if (el.optsBase64) el.optsBase64.hidden = m !== 'base64';
    if (el.optsBase64Url) el.optsBase64Url.hidden = m !== 'base64url';
    if (el.optsUrl) el.optsUrl.hidden = m !== 'url';
    if (el.optIgnoreItem) el.optIgnoreItem.hidden = m === 'url';
    if (el.plusSpaceItem) el.plusSpaceItem.hidden = !(m === 'url' && state.variant === 'form');
    if (el.modeHint) el.modeHint.textContent = MODE_HINTS[m] || '';

    var lb = inputLabels();
    if (el.inputLabelText) el.inputLabelText.textContent = lb.label;
    if (el.inputSub) el.inputSub.textContent = lb.sub;
    if (el.inputText) el.inputText.placeholder = lb.ph;
  }

  function updateInputInfo() {
    var v = el.inputText ? el.inputText.value : '';
    if (el.inputInfo) {
      el.inputInfo.textContent = fmt(v.length) + '자 · ' + fmt(C.utf8ByteLength(v)) + '바이트';
    }
  }

  function setActionsEnabled(enabled) {
    if (el.copyBtn) el.copyBtn.disabled = !enabled;
    if (el.downloadTxtBtn) el.downloadTxtBtn.disabled = !enabled;
  }

  function renderWarnings(warnings) {
    if (!el.warningList) return;
    clear(el.warningList);
    if (!warnings || !warnings.length) {
      el.warningList.hidden = true;
      return;
    }
    for (var i = 0; i < warnings.length; i++) {
      el.warningList.appendChild(make('li', 'warn-item', warnings[i].message));
    }
    el.warningList.hidden = false;
  }

  function renderHex(res, isError) {
    if (!el.hexView) return;
    var p = res.hexPreview;
    var ratioText = (!isError && res.ratioPercent != null) ? ' · 크기 변화 ' + C.formatRatio(res.ratioPercent) : '';
    if (isError) {
      if (p && p.totalBytes > 0) {
        el.byteSummary.textContent = '원본 ' + fmt(res.inputBytes || 0) + 'B → 결과 — (텍스트로 해석하는 중 오류)';
        el.hexLabel.textContent = '디코딩된 바이트 (' + fmt(p.totalBytes) + 'B' + (p.truncated ? ' 중 앞 ' + fmt(p.shownBytes) + 'B' : '') + ')';
        el.hexView.textContent = p.hex;
        el.hexNote.textContent = p.truncated
          ? '전체 ' + fmt(p.totalBytes) + '바이트 중 앞 ' + fmt(p.shownBytes) + '바이트만 표시합니다. UTF-8 규칙에 맞지 않는 바이트를 확인해 보세요.'
          : '인코딩을 풀어 얻은 바이트입니다. UTF-8 규칙에 맞지 않는 바이트가 있으면 위 오류 안내의 바이트 위치를 확인하세요.';
      } else {
        el.byteSummary.textContent = '원본 ' + fmt(res.inputBytes || 0) + 'B → 결과 —';
        el.hexLabel.textContent = '바이트 정보가 없습니다.';
        el.hexView.textContent = '';
        el.hexNote.textContent = '입력에 문제가 있어 바이트 미리보기를 만들지 못했습니다.';
      }
      return;
    }
    if (!p || p.totalBytes === 0) {
      el.byteSummary.textContent = '원본 ' + fmt(res.inputBytes) + 'B → 결과 ' + fmt(res.outputBytes) + 'B' + ratioText;
      el.hexLabel.textContent = '바이트 정보가 없습니다.';
      el.hexView.textContent = '';
      el.hexNote.textContent = '텍스트를 입력하면 UTF-8 바이트 값을 16진수로 보여 줍니다.';
      return;
    }
    el.byteSummary.textContent = '원본 ' + fmt(res.inputBytes) + 'B → 결과 ' + fmt(res.outputBytes) + 'B' + ratioText;
    el.hexLabel.textContent = (p.kind === 'decoded-bytes' || res.previewKind === 'decoded-bytes'
      ? '디코딩된 바이트' : '입력 텍스트의 UTF-8 바이트') +
      ' (' + fmt(p.totalBytes) + 'B' + (p.truncated ? ' 중 앞 ' + fmt(p.shownBytes) + 'B' : '') + ')';
    el.hexView.textContent = p.hex;
    el.hexNote.textContent = p.truncated
      ? '전체 ' + fmt(p.totalBytes) + '바이트 중 앞 ' + fmt(p.shownBytes) + '바이트만 표시합니다.'
      : (res.previewKind === 'decoded-bytes'
        ? 'Base64 · %HH를 풀어 얻은 원래 바이트입니다.'
        : '입력 텍스트를 UTF-8로 바꾼 바이트입니다.');
  }

  function metaText(res) {
    var opts = currentOptions();
    return C.describeTransform(state.mode, state.direction, opts) +
      ' · ' + fmt(res.outputChars) + '자 · 원본 ' + fmt(res.inputBytes) + 'B → 결과 ' + fmt(res.outputBytes) + 'B (' +
      C.formatRatio(res.ratioPercent) + ')';
  }

  function showError(res) {
    var e = res.error || {};
    el.errorBox.hidden = false;
    el.errorTitle.textContent = e.title || '변환 오류';
    el.errorDetail.textContent = e.message || '';
    if (e.hint) {
      el.errorHint.textContent = e.hint;
      el.errorHint.hidden = false;
    } else {
      el.errorHint.textContent = '';
      el.errorHint.hidden = true;
    }
    el.outputText.value = '';
    el.resultMeta.textContent = '변환 오류 — 결과를 만들지 못했습니다';
    setActionsEnabled(false);
    renderWarnings(res.warnings || []);
    renderHex(res, true);
  }

  function render() {
    if (!C) return;
    var input = el.inputText ? el.inputText.value : '';
    updateInputInfo();
    var res = C.transform(state.mode, state.direction, input, currentOptions());
    state.result = res;

    if (!res.ok) {
      showError(res);
      return;
    }

    el.errorBox.hidden = true;
    el.errorHint.hidden = true;
    renderWarnings(res.warnings);
    el.outputText.value = res.output;
    var empty = input === '';
    setActionsEnabled(!empty);
    el.resultMeta.textContent = empty ? '변환할 텍스트가 없습니다' : metaText(res);
    renderHex(res, false);
  }

  function scheduleRender() {
    updateInputInfo();
    if (state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(function () {
      state.timer = null;
      render();
    }, 160);
  }

  function renderNow() {
    if (state.timer) {
      clearTimeout(state.timer);
      state.timer = null;
    }
    render();
  }

  /* ── 복사·저장 ─────────────────────────────────────────────────── */

  function copyByFallback(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function doCopy() {
    var res = state.result;
    if (!res || !res.ok || el.inputText.value === '') {
      showToast('복사할 결과가 없습니다.', true);
      return;
    }
    var text = res.output;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast('결과 ' + fmt(text.length) + '자를 복사했습니다.');
      }, function () {
        if (copyByFallback(text)) showToast('결과 ' + fmt(text.length) + '자를 복사했습니다.');
        else showToast('복사에 실패했습니다. 결과 칸을 직접 선택해 복사해 주세요.', true);
      });
    } else if (copyByFallback(text)) {
      showToast('결과 ' + fmt(text.length) + '자를 복사했습니다.');
    } else {
      showToast('복사에 실패했습니다. 결과 칸을 직접 선택해 복사해 주세요.', true);
    }
  }

  function downloadText(filename, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast(filename + ' 저장을 시작했습니다.');
  }

  function doDownloadTxt() {
    var res = state.result;
    if (!res || !res.ok || el.inputText.value === '') {
      showToast('저장할 결과가 없습니다.', true);
      return;
    }
    var opts = currentOptions();
    var report = C.buildTextReport(res, {
      date: dateLabel(),
      label: C.describeTransform(state.mode, state.direction, opts),
      options: C.optionSummary(state.mode, state.direction, opts)
    });
    downloadText('base64-url-codec-' + stamp() + '.txt', report, 'text/plain;charset=utf-8');
  }

  /* ── 입력 버튼 ─────────────────────────────────────────────────── */

  function setMode(mode) {
    if (mode !== 'base64' && mode !== 'base64url' && mode !== 'url') return;
    state.mode = mode;
    applyStateUI();
    renderNow();
  }

  function setDirection(direction) {
    state.direction = direction === 'decode' ? 'decode' : 'encode';
    applyStateUI();
    renderNow();
  }

  function setVariant(variant) {
    if (variant !== 'component' && variant !== 'uri' && variant !== 'form') return;
    state.variant = variant;
    applyStateUI();
    renderNow();
  }

  function loadPreset(name, silent) {
    var p = C.getPreset(name);
    state.mode = p.mode;
    state.direction = p.direction;
    state.variant = p.variant || 'component';
    el.inputText.value = p.input;
    applyStateUI();
    renderNow();
    if (!silent) showToast(p.label + ' 예시를 불러왔습니다.');
  }

  function doSwap() {
    var res = state.result;
    if (!res || !res.ok) {
      showToast('교체할 결과가 없습니다. 먼저 오류를 해결해 주세요.', true);
      return;
    }
    if (el.inputText.value === '' && res.output === '') {
      showToast('교체할 결과가 없습니다.', true);
      return;
    }
    el.inputText.value = res.output;
    state.direction = state.direction === 'encode' ? 'decode' : 'encode';
    applyStateUI();
    renderNow();
    showToast('결과를 입력으로 옮기고 방향을 ' + (state.direction === 'encode' ? '인코딩' : '디코딩') + '으로 바꿨습니다.');
  }

  function doClear() {
    el.inputText.value = '';
    renderNow();
    if (el.inputText.focus) el.inputText.focus();
    showToast('입력과 결과를 지웠습니다.');
  }

  /* ── 초기화 ─────────────────────────────────────────────────────── */

  function syncChecked(node) {
    if (node && node.getAttribute && node.getAttribute('checked') !== null) node.checked = true;
  }

  function init() {
    el.modeBase64Btn = $('modeBase64Btn');
    el.modeBase64UrlBtn = $('modeBase64UrlBtn');
    el.modeUrlBtn = $('modeUrlBtn');
    el.dirEncodeBtn = $('dirEncodeBtn');
    el.dirDecodeBtn = $('dirDecodeBtn');
    el.modeHint = $('modeHint');
    el.optsBase64 = $('optsBase64');
    el.optsBase64Url = $('optsBase64Url');
    el.optsUrl = $('optsUrl');
    el.optPadding = $('optPadding');
    el.optWrap76 = $('optWrap76');
    el.optUrlPadding = $('optUrlPadding');
    el.optPlusSpace = $('optPlusSpace');
    el.plusSpaceItem = $('plusSpaceItem');
    el.optIgnoreItem = $('optIgnoreItem');
    el.optIgnoreWs = $('optIgnoreWs');
    el.urlCompBtn = $('urlCompBtn');
    el.urlUriBtn = $('urlUriBtn');
    el.urlFormBtn = $('urlFormBtn');
    el.inputLabelText = $('inputLabelText');
    el.inputSub = $('inputSub');
    el.inputText = $('inputText');
    el.inputInfo = $('inputInfo');
    el.presetKoreanBtn = $('presetKoreanBtn');
    el.presetUrlBtn = $('presetUrlBtn');
    el.presetJwtBtn = $('presetJwtBtn');
    el.presetDoubleBtn = $('presetDoubleBtn');
    el.swapBtn = $('swapBtn');
    el.clearBtn = $('clearBtn');
    el.errorBox = $('errorBox');
    el.errorTitle = $('errorTitle');
    el.errorDetail = $('errorDetail');
    el.errorHint = $('errorHint');
    el.warningList = $('warningList');
    el.resultMeta = $('resultMeta');
    el.copyBtn = $('copyBtn');
    el.downloadTxtBtn = $('downloadTxtBtn');
    el.outputText = $('outputText');
    el.byteSummary = $('byteSummary');
    el.hexLabel = $('hexLabel');
    el.hexView = $('hexView');
    el.hexNote = $('hexNote');
    el.themeToggle = $('themeToggle');
    el.toast = $('toast');
    el.year = $('year');

    /* HTML checked 속성을 초기 상태로 반영(가짜 DOM 테스트에서도 동일) */
    syncChecked(el.optPadding);
    syncChecked(el.optWrap76);
    syncChecked(el.optUrlPadding);
    syncChecked(el.optPlusSpace);
    syncChecked(el.optIgnoreWs);

    if (el.year) el.year.textContent = String(new Date().getFullYear());
    if (!C) {
      if (el.resultMeta) el.resultMeta.textContent = '스크립트를 불러오지 못했습니다. 페이지를 새로 고쳐 주세요.';
      return;
    }

    if (el.inputText) el.inputText.addEventListener('input', scheduleRender);

    var opts = [el.optPadding, el.optWrap76, el.optUrlPadding, el.optIgnoreWs, el.optPlusSpace];
    for (var i = 0; i < opts.length; i++) {
      if (opts[i]) opts[i].addEventListener('change', renderNow);
    }

    if (el.modeBase64Btn) el.modeBase64Btn.addEventListener('click', function () { setMode('base64'); });
    if (el.modeBase64UrlBtn) el.modeBase64UrlBtn.addEventListener('click', function () { setMode('base64url'); });
    if (el.modeUrlBtn) el.modeUrlBtn.addEventListener('click', function () { setMode('url'); });
    if (el.dirEncodeBtn) el.dirEncodeBtn.addEventListener('click', function () { setDirection('encode'); });
    if (el.dirDecodeBtn) el.dirDecodeBtn.addEventListener('click', function () { setDirection('decode'); });
    if (el.urlCompBtn) el.urlCompBtn.addEventListener('click', function () { setVariant('component'); });
    if (el.urlUriBtn) el.urlUriBtn.addEventListener('click', function () { setVariant('uri'); });
    if (el.urlFormBtn) el.urlFormBtn.addEventListener('click', function () { setVariant('form'); });
    if (el.presetKoreanBtn) el.presetKoreanBtn.addEventListener('click', function () { loadPreset('korean'); });
    if (el.presetUrlBtn) el.presetUrlBtn.addEventListener('click', function () { loadPreset('url'); });
    if (el.presetJwtBtn) el.presetJwtBtn.addEventListener('click', function () { loadPreset('jwt'); });
    if (el.presetDoubleBtn) el.presetDoubleBtn.addEventListener('click', function () { loadPreset('double'); });
    if (el.swapBtn) el.swapBtn.addEventListener('click', doSwap);
    if (el.clearBtn) el.clearBtn.addEventListener('click', doClear);
    if (el.copyBtn) el.copyBtn.addEventListener('click', doCopy);
    if (el.downloadTxtBtn) el.downloadTxtBtn.addEventListener('click', doDownloadTxt);

    if (el.themeToggle) {
      el.themeToggle.addEventListener('click', function () {
        var root = document.documentElement;
        var dark = root.getAttribute('data-theme') === 'dark';
        if (!root.getAttribute('data-theme')) {
          dark = typeof window !== 'undefined' && window.matchMedia &&
            window.matchMedia('(prefers-color-scheme: dark)').matches;
        }
        root.setAttribute('data-theme', dark ? 'light' : 'dark');
        el.themeToggle.setAttribute('aria-label', (dark ? '라이트' : '다크') + ' 테마로 전환');
      });
    }

    /* 첫 화면: 한글+이모지 예시를 불러와 바로 결과를 보여 준다. */
    state.mode = 'base64';
    state.direction = 'encode';
    state.variant = 'component';
    loadPreset('korean', true);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
