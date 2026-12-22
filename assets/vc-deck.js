/* 화엄세계 · 수업자료·매뉴얼 3종 — 전체화면 슬라이드(덱) 모드 도우미
 *
 * 대상: vibecoding-monk.html · vibecoding-general.html · gas-manual.html
 * - 잠금이 풀려 [data-apps-content] 가 보이면 body.vc-deck-on 을 붙여 덱 뷰로 진입
 * - 상단 컨트롤 바(이전/다음/전체화면) · 진행 막대 · 현재 단계 표시를 페이지의
 *   기존 스텝 탭/패널(.gl-step-tab · .gl-step-panel)에 그대로 연동한다.
 * - 기존 잠금·세션·그날 QR 로직(control.js·class-gate.js·페이지 인라인 스크립트)은
 *   건드리지 않고 그대로 둔다.
 */
(function () {
  'use strict';

  var content = document.querySelector('[data-apps-content]');
  if (!content) return;
  var body = document.body;

  var deckOn = false;
  var bound = false;
  var lastIdx = -1;
  var prevBtn = null, nextBtn = null, fsBtn = null;
  var progressBar = null, stepNumEl = null, stepSubEl = null;

  function panels() {
    return Array.prototype.slice.call(content.querySelectorAll('.gl-step-panel'));
  }
  function stepTabs() {
    return Array.prototype.slice.call(content.querySelectorAll('.gl-step-tab'));
  }
  function activeIndex() {
    var ps = panels();
    for (var i = 0; i < ps.length; i++) {
      if (!ps[i].hasAttribute('hidden')) return i;
    }
    return 0;
  }
  function tabForPanel(panel) {
    if (!panel) return null;
    var val = panel.getAttribute('data-step-panel');
    var ts = stepTabs();
    for (var i = 0; i < ts.length; i++) {
      if (ts[i].getAttribute('data-gl-step') === val) return ts[i];
    }
    return ts[activeIndex()] || null;
  }

  /* 현재 스텝에 맞춰 진행 막대·단계 표시·이전/다음 버튼 상태를 갱신 */
  function syncStep(forceScroll) {
    if (!deckOn) return;
    var ps = panels();
    var total = ps.length;
    if (!total) return;
    var idx = activeIndex();
    var panel = ps[idx];
    var tab = tabForPanel(panel);

    var numText = '';
    var titleText = '';
    if (tab) {
      var strong = tab.querySelector('strong');
      var full = (tab.textContent || '').replace(/\s+/g, ' ').trim();
      if (strong) {
        numText = (strong.textContent || '').trim();
        titleText = full.replace(numText, '').trim();
      } else {
        numText = full;
      }
    }
    if (!numText) numText = String(idx + 1);
    var totalText = /^\d+$/.test(numText) ? String(total).padStart(numText.length, '0') : String(total);

    if (stepNumEl) stepNumEl.textContent = numText + ' / ' + totalText;
    if (stepSubEl) stepSubEl.textContent = titleText ? ' · ' + titleText : '';
    if (progressBar) progressBar.style.transform = 'scaleX(' + ((idx + 1) / total) + ')';
    if (prevBtn) prevBtn.disabled = (idx === 0);
    if (nextBtn) nextBtn.disabled = (idx === total - 1);

    if (forceScroll || idx !== lastIdx) {
      try { panel.scrollTop = 0; } catch (e) {}
    }
    lastIdx = idx;

    /* 가로 스크롤 탭 줄에서 현재 탭이 보이게 */
    if (tab && tab.scrollIntoView) {
      try { tab.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) {}
    }
  }

  function goTo(idx) {
    var ps = panels();
    if (idx < 0 || idx >= ps.length) return;
    var tab = tabForPanel(ps[idx]);
    if (tab) tab.click();
    syncStep();
  }
  function go(delta) {
    goTo(activeIndex() + delta);
  }

  /* ---------- 전체화면 ---------- */
  function fsElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }
  function toggleFs() {
    var el = document.documentElement;
    try {
      if (!fsElement()) {
        var req = el.requestFullscreen || el.webkitRequestFullscreen;
        if (req) {
          var p = req.call(el);
          if (p && typeof p.catch === 'function') p.catch(function () {});
        }
      } else {
        var ex = document.exitFullscreen || document.webkitExitFullscreen;
        if (ex) {
          var p2 = ex.call(document);
          if (p2 && typeof p2.catch === 'function') p2.catch(function () {});
        }
      }
    } catch (e) {}
  }
  function syncFs() {
    if (!fsBtn) return;
    var on = !!fsElement();
    fsBtn.textContent = on ? '전체화면 종료' : '전체화면';
    fsBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    fsBtn.classList.toggle('is-on', on);
  }

  /* ---------- 키보드 ---------- */
  function isCopyControl(el) {
    if (!el || !el.closest) return false;
    return !!el.closest('[data-copy-text], [data-copy-url], #glCopyPrompt, #glCopySheet, #glCopyCode, #glCopyHtml');
  }
  function onKeydown(e) {
    if (!deckOn) return;
    if (e.defaultPrevented) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var t = e.target || {};
    var tag = (t.tagName || '').toLowerCase();
    var editable = (tag === 'input' || tag === 'textarea' || tag === 'select' || !!t.isContentEditable);
    if (content.querySelector('.gl-modal.is-open')) return;

    var k = e.key;
    if (k === 'f' || k === 'F') {
      if (editable || tag === 'button' || tag === 'a' || isCopyControl(t)) return;
      e.preventDefault();
      toggleFs();
      return;
    }
    if (k === 'ArrowRight' || k === 'PageDown') {
      if (editable || tag === 'video' || tag === 'audio' || isCopyControl(t)) return;
      e.preventDefault();
      go(1);
      return;
    }
    if (k === 'ArrowLeft' || k === 'PageUp') {
      if (editable || tag === 'video' || tag === 'audio' || isCopyControl(t)) return;
      e.preventDefault();
      go(-1);
      return;
    }
    if (k === 'Home') {
      if (editable) return;
      e.preventDefault();
      goTo(0);
      return;
    }
    if (k === 'End') {
      if (editable) return;
      e.preventDefault();
      goTo(panels().length - 1);
    }
  }

  /* ---------- 연결 ---------- */
  function bind() {
    if (bound) return;
    bound = true;
    progressBar = content.querySelector('#vcProgressBar');
    stepNumEl = content.querySelector('#vcStepNum');
    stepSubEl = content.querySelector('#vcStepSub');
    prevBtn = content.querySelector('[data-vc-nav="prev"]');
    nextBtn = content.querySelector('[data-vc-nav="next"]');
    fsBtn = content.querySelector('[data-vc-nav="fs"]');

    if (prevBtn) prevBtn.addEventListener('click', function () { go(-1); });
    if (nextBtn) nextBtn.addEventListener('click', function () { go(1); });
    if (fsBtn) fsBtn.addEventListener('click', function () { toggleFs(); });
    document.addEventListener('fullscreenchange', syncFs);
    document.addEventListener('webkitfullscreenchange', syncFs);

    var ps = panels();
    if (ps.length && window.MutationObserver) {
      var moPanels = new MutationObserver(function () { syncStep(); });
      ps.forEach(function (p) { moPanels.observe(p, { attributes: true, attributeFilter: ['hidden'] }); });
    }
    document.addEventListener('keydown', onKeydown);
  }

  function enter() {
    if (deckOn) return;
    if (content.hasAttribute('hidden')) return;
    deckOn = true;
    body.classList.add('vc-deck-on');
    bind();
    syncStep(true);
    syncFs();
    try { window.scrollTo(0, 0); } catch (e) {}
  }

  /* 잠금 해제로 콘텐츠가 드러나면 자동으로 덱 뷰 진입 */
  if (window.MutationObserver) {
    var moContent = new MutationObserver(function () {
      if (!content.hasAttribute('hidden')) enter();
    });
    moContent.observe(content, { attributes: true, attributeFilter: ['hidden'] });
  }
  if (!content.hasAttribute('hidden')) enter();

  window.VCDECK = {
    enter: enter,
    go: go,
    goTo: goTo,
    toggleFs: toggleFs,
    sync: syncStep,
    isDeckOn: function () { return deckOn; },
    activeIndex: activeIndex
  };
})();
