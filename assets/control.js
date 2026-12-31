/* 화엄세계 · 관리자 모드(control.html) 중앙 설정·잠금 가드
 *
 * 서버: GB_GAS_URL?action=config  (공개 설정: masterHash · locks · activeQrs · revokedIds)
 * 캐시: localStorage 'hwaeom_ctrl_cache_v1'
 * 폴백: 네트워크 오류 시 캐시 → 기본값(자료 5종 잠금, 상단 01~07 열림) 순.
 *
 * 잠긴 페이지(관리자 모드에서 ON):
 *   - 자료 페이지(앱과 도구·슬라이드·매뉴얼·수업자료·수업 도구·보관함): 각 페이지의 기존 잠금 화면이
 *     window.HWAEOM_CTRL.acceptCode(hex) 로 서버의 현재 masterHash·오늘의 수업 QR을 대조한다.
 *   - 상단 메뉴 페이지(01~07): 이 스크립트가 화엄세계 스타일 잠금 화면을 덮는다.
 *   - 수업 QR 링크(&q=<id>)가 삭제(폐기)된 QR이면 잠금을 유지하고 폐기 안내를 띄운다.
 *
 * 관리자 모드(1회 인증): control.html 에서 관리자 비밀번호로 들어오면 sessionStorage 'hwaeom_admin_ok'='1'.
 *   - 이 탭에서는 모든 잠긴 페이지를 비밀번호 없이 바로 연다(autoUnlocked → true, 잠금 덮개 없음).
 *   - 화면 아래 얇은 표시바(관리자 모드 · 전체 잠금 해제됨 · 관리자 설정 · 나가기)를 띄운다.
 *   - 나가기를 누르면 관리자 모드·잠금 해제 세션을 지우고 현재 페이지를 새로 고쳐 다시 잠근다.
 */
(function () {
  'use strict';

  var GAS_URL = 'https://script.google.com/macros/s/AKfycbyJct-sduZ1v6F0ZBHGiq6_VEyHetQGGMOd4XFtsadV_rDQPOTia6D2_0AEsZky0mw/exec';
  var CACHE_KEY = 'hwaeom_ctrl_cache_v1';
  var ADMIN_HASH_KEY = 'hwaeom_admin_hash_v1';
  var ADMIN_OK_KEY = 'hwaeom_admin_ok';
  var VAULT_OK_KEY = 'hwaeom_vault_ok';
  var ADMIN_BAR_ID = 'hwaeomAdminBar';
  var UNLOCK_PREFIX = 'hwaeom_ctrl_unlocked_';
  var RELOAD_GUARD_KEY = 'hwaeom_ctrl_reload_guard';
  var DEFAULT_MASTER_HASH = 'bdd8a9344453fa829b30a64c89956fe9af84d811eefb309f58796c43c2e6ff6d';
  var LOCK_KEYS = ['temple', 'index', 'media', 'journey', 'dalmuri', 'apps', 'guestbook', 'slides', 'manual', 'monk', 'general', 'dongguk', 'monk-training'];
  var DEFAULT_LOCKS = {
    temple: false, index: false, media: false, journey: false, dalmuri: false,
    apps: true, guestbook: false,
    slides: true, manual: true, monk: true, general: true, dongguk: true,
    'monk-training': false
  };
  var PAGES = {
    temple: { num: '01', label: '조용한 산사', file: 'temple.html', group: 'menu' },
    index: { num: '02', label: '걸어온 길', file: 'index.html', group: 'menu' },
    media: { num: '03', label: '대치노인복지관', file: 'media.html', group: 'menu' },
    journey: { num: '04', label: 'DX 여정', file: 'journey.html', group: 'menu' },
    dalmuri: { num: '05', label: '달무리', file: 'dalmuri.html', group: 'menu' },
    apps: { num: '06', label: '앱과 도구', file: 'apps.html', group: 'menu' },
    guestbook: { num: '07', label: '방문록', file: 'guestbook.html', group: 'menu' },
    'monk-training': { num: '10', label: '승려연수교육', file: 'monk-training.html', group: 'menu' },
    admin: { num: '08', label: '보관함', file: 'admin.html', group: 'always' },
    control: { num: '09', label: '관리자 모드', file: 'control.html', group: 'always' },
    slides: { num: '자료', label: '바이브코딩 슬라이드', file: 'vibecoding-slides.html', group: 'resource' },
    manual: { num: '자료', label: '실습 매뉴얼 (바이브코딩 매뉴얼)', file: 'gas-manual.html', group: 'resource' },
    monk: { num: '자료', label: '승려연수 바이브코딩 수업자료', file: 'vibecoding-monk.html', group: 'resource' },
    general: { num: '자료', label: '범용 왕초보 바이브코딩 수업자료', file: 'vibecoding-general.html', group: 'resource' },
    dongguk: { num: '11', label: '동국대 강의', file: 'dongguk.html', group: 'resource' },
    'class-kit': { num: '도구', label: '수업 도구', file: 'class-kit.html', group: 'always' }
  };
  var REVOKED_MSG = '이 수업 QR은 관리자가 삭제(폐기)했습니다.';

  var state = {
    masterHash: DEFAULT_MASTER_HASH,
    locks: copyLocks(DEFAULT_LOCKS),
    activeQrs: [],
    revokedIds: [],
    updatedAt: '',
    source: 'default', /* default | cache | server */
    loaded: false
  };

  function copyLocks(o) {
    var out = {};
    for (var i = 0; i < LOCK_KEYS.length; i++) { out[LOCK_KEYS[i]] = !!o[LOCK_KEYS[i]]; }
    return out;
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function todayKST() {
    var n = new Date(Date.now() + 9 * 3600 * 1000);
    return n.toISOString().slice(0, 10).replace(/-/g, '');
  }
  function sha256Hex(str) {
    if (window.crypto && window.crypto.subtle) {
      return window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(str))).then(function (buf) {
        return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('00' + b.toString(16)).slice(-2); }).join('');
      });
    }
    return Promise.resolve('');
  }

  /* ───────── 설정 정리·캐시 ───────── */
  function sanitize(c) {
    c = c || {};
    var out = {
      masterHash: /^[0-9a-f]{64}$/.test(String(c.masterHash || '').toLowerCase()) ? String(c.masterHash).toLowerCase() : DEFAULT_MASTER_HASH,
      locks: {}, activeQrs: [], revokedIds: [],
      updatedAt: typeof c.updatedAt === 'string' ? c.updatedAt : ''
    };
    for (var i = 0; i < LOCK_KEYS.length; i++) {
      var k = LOCK_KEYS[i];
      out.locks[k] = (c.locks && typeof c.locks[k] === 'boolean') ? c.locks[k] : DEFAULT_LOCKS[k];
    }
    if (Array.isArray(c.activeQrs)) {
      out.activeQrs = c.activeQrs.filter(function (q) { return q && q.id; }).map(function (q) {
        return {
          id: String(q.id).toLowerCase(),
          day: String(q.day || ''),
          passHash: String(q.passHash || '').toLowerCase(),
          name: String(q.name || ''),
          items: String(q.items || '')
        };
      });
    }
    if (Array.isArray(c.revokedIds)) {
      out.revokedIds = c.revokedIds.map(function (x) { return String(x).toLowerCase(); });
    }
    return out;
  }
  function readCache() {
    try {
      var raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return null;
      return sanitize(JSON.parse(raw));
    } catch (e) { return null; }
  }
  function writeCache(s) {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify({
        masterHash: s.masterHash, locks: s.locks, activeQrs: s.activeQrs, revokedIds: s.revokedIds, updatedAt: s.updatedAt
      }));
    } catch (e) {}
  }

  var cached = readCache();
  if (cached) {
    state.masterHash = cached.masterHash;
    state.locks = cached.locks;
    state.activeQrs = cached.activeQrs;
    state.revokedIds = cached.revokedIds;
    state.updatedAt = cached.updatedAt;
    state.source = 'cache';
    state.loaded = true;
  }

  /* ───────── 페이지·QR 판정 ───────── */
  function currentPageId() {
    var b = document.body && document.body.getAttribute('data-page-id');
    if (b) return b;
    var path = (location.pathname || '').split('/').pop() || 'index.html';
    for (var id in PAGES) { if (PAGES[id].file === path) return id; }
    return '';
  }
  var PAGE_ID = currentPageId();
  var HAS_BUILTIN_GATE = !!(document.querySelector('[data-apps-gate]') || document.querySelector('[data-gate]'));

  function isPageLocked(id) {
    if (!id) return false;
    if (id === 'admin' || id === 'class-kit') return true;
    if (state.locks && typeof state.locks[id] === 'boolean') return state.locks[id];
    return !!DEFAULT_LOCKS[id];
  }
  function getQid() {
    var q = '';
    try { q = new URLSearchParams(location.search).get('q') || ''; } catch (e) {}
    q = String(q).trim().toLowerCase();
    if (q) return q;
    try {
      var s = JSON.parse(sessionStorage.getItem('hwaeom_class_day') || 'null');
      if (s && s.q) return String(s.q).trim().toLowerCase();
    } catch (e) {}
    return '';
  }
  function qrState(qid) {
    qid = String(qid || '').toLowerCase();
    if (!qid) return 'none';
    if (!state.loaded) return 'pending';
    if (state.revokedIds.indexOf(qid) !== -1) return 'revoked';
    for (var i = 0; i < state.activeQrs.length; i++) {
      if (String(state.activeQrs[i].id).toLowerCase() === qid) return 'active';
    }
    if (state.source === 'default') return 'pending';
    return 'revoked';
  }
  function isAdmin() {
    try { return sessionStorage.getItem(ADMIN_OK_KEY) === '1'; } catch (e) { return false; }
  }
  function blockedByRevokedQr() {
    /* 관리자 모드에서는 삭제된 수업 QR 링크로 열어도 바로 열어 준다 */
    if (isAdmin()) return false;
    var qid = getQid();
    if (!qid) return false;
    return qrState(qid) === 'revoked';
  }
  function acceptCode(hex) {
    if (typeof hex !== 'string' || !hex) return false;
    hex = hex.toLowerCase();
    if (blockedByRevokedQr()) return false;
    if (hex === state.masterHash) return true;
    var today = todayKST();
    for (var i = 0; i < state.activeQrs.length; i++) {
      var q = state.activeQrs[i];
      if (q.day === today && q.passHash && (hex === q.passHash || hex.slice(0, 12) === q.passHash.slice(0, 12))) return true;
    }
    return false;
  }
  function canOpenPage(id) {
    if (!id) return false;
    if (blockedByRevokedQr()) return false;
    return !isPageLocked(id);
  }

  /* ───────── 서버 통신 ───────── */
  function postAction(action, payload) {
    var body = {};
    if (payload) { for (var k in payload) { if (Object.prototype.hasOwnProperty.call(payload, k)) body[k] = payload[k]; } }
    body.action = action;
    if (!body.adminHash) { body.adminHash = CTRL.getAdminHash(); }
    return fetch(GAS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    })
      .then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, network: true, message: '서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요.' }; });
  }
  function verifyAdmin(hex) {
    hex = String(hex || '').toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hex)) return Promise.resolve(false);
    return postAction('verifyAdmin', { adminHash: hex }).then(function (res) {
      if (res && res.ok) { CTRL.setAdminHash(hex); return true; }
      if (res && res.network) {
        /* 서버에 닿지 않으면 기존 공통 코드(기본 해시)로만 허용 */
        if (hex === DEFAULT_MASTER_HASH) { CTRL.setAdminHash(hex); return true; }
        return false;
      }
      return false;
    });
  }

  var readyResolve;
  var readyPromise = new Promise(function (resolve) { readyResolve = resolve; });
  var resolved = false;

  function dispatch() {
    try {
      window.dispatchEvent(new CustomEvent('hwaeom:ctrl', { detail: publicState() }));
    } catch (e) {}
  }
  function publicState() {
    return {
      masterHash: state.masterHash, locks: state.locks, activeQrs: state.activeQrs,
      revokedIds: state.revokedIds, updatedAt: state.updatedAt, source: state.source, loaded: state.loaded
    };
  }

  var prevLocks = copyLocks(state.locks);

  function fetchConfig() {
    var prevLocksBefore = copyLocks(state.locks);
    var wasLocked = !!PAGE_ID && isPageLocked(PAGE_ID);
    var wasBlocked = blockedByRevokedQr();
    return fetch(GAS_URL + '?action=config&t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j || !j.ok) throw new Error('bad config');
        var next = sanitize({ masterHash: j.masterHash, locks: j.locks, activeQrs: j.activeQrs, revokedIds: j.revokedIds, updatedAt: j.updatedAt });
        /* 잠금이 새로 켜진 페이지의 세션 열림 표시는 지운다 */
        for (var i = 0; i < LOCK_KEYS.length; i++) {
          var k = LOCK_KEYS[i];
          if (next.locks[k] && !prevLocksBefore[k]) {
            try { sessionStorage.removeItem(UNLOCK_PREFIX + k); } catch (e) {}
          }
        }
        state.masterHash = next.masterHash;
        state.locks = next.locks;
        state.activeQrs = next.activeQrs;
        state.revokedIds = next.revokedIds;
        state.updatedAt = next.updatedAt;
        state.source = 'server';
        state.loaded = true;
        prevLocks = copyLocks(state.locks);
        writeCache(state);
        if (!resolved) { resolved = true; readyResolve(state); }
        dispatch();
        enforceAfterConfig(wasLocked, wasBlocked);
        return publicState();
      })
      .catch(function () {
        if (!state.loaded) { state.loaded = state.source === 'cache'; }
        if (!resolved) { resolved = true; readyResolve(state); }
        dispatch();
        applyOverlay();
        return publicState();
      });
  }

  /* ───────── 잠금 화면 덮개 (상단 메뉴 페이지용) ───────── */
  var LOCK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" aria-hidden="true"><rect x="5" y="10" width="14" height="10" rx="1.5"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg>';

  function ensureStyle() {
    if (document.getElementById('hwaeomCtrlStyle')) return;
    var st = document.createElement('style');
    st.id = 'hwaeomCtrlStyle';
    st.textContent =
      'html.ctrl-overlay-on body > *:not(header):not(.ctrl-lock):not(.footer):not(.t-foot):not(script):not(style):not(link) { display: none !important; }\n' +
      '.ctrl-lock[hidden] { display: none !important; }\n' +
      '.ctrl-lock { min-height: calc(100svh - var(--nav-h, 72px)); }\n';
    (document.head || document.documentElement).appendChild(st);
  }
  function removeOverlay() {
    document.documentElement.classList.remove('ctrl-overlay-on');
    var el = document.querySelector('[data-ctrl-lock]');
    if (el) el.parentNode.removeChild(el);
  }
  function showOverlay() {
    if (HAS_BUILTIN_GATE || !PAGE_ID) return;
    ensureStyle();
    var revoked = blockedByRevokedQr();
    var label = PAGES[PAGE_ID] ? PAGES[PAGE_ID].label : '이 페이지';
    var title = revoked ? '삭제된 수업 QR입니다' : label;
    var descHtml = revoked
      ? '<strong>' + esc(REVOKED_MSG) + '</strong><br>새 수업 링크를 받거나, 화엄세계 진입 코드로 들어와 주세요.'
      : '이 페이지는 관리자가 잠가 두었습니다.<br>화엄세계 진입 코드를 입력해 주세요.';
    var hint = revoked ? '관리자 모드에서 삭제한 수업 QR 링크는 열리지 않습니다.' : '관리자 모드(control.html)에서 이 페이지의 잠금을 켜고 끌 수 있습니다.';
    var eyebrow = revoked ? '폐기된 수업 QR' : '잠긴 페이지 — Locked';

    var sec = document.querySelector('[data-ctrl-lock]');
    if (!sec) {
      sec = document.createElement('section');
      sec.className = 'gate ctrl-lock';
      sec.setAttribute('data-ctrl-lock', '');
      var header = document.querySelector('header.nav') || document.querySelector('body > header');
      var anchor = header ? header.nextSibling : document.body.firstChild;
      document.body.insertBefore(sec, anchor);
    }
    sec.innerHTML =
      '<div class="gate__card">' +
        '<span class="gate__icon">' + LOCK_SVG + '</span>' +
        '<span class="eyebrow">' + esc(eyebrow) + '</span>' +
        '<h1 class="gate__title">' + esc(title) + '</h1>' +
        '<p class="gate__desc">' + descHtml + '</p>' +
        '<form class="gate__form" data-ctrl-form>' +
          '<div class="field">' +
            '<label class="field__label" for="ctrlPw">진입 코드</label>' +
            '<input id="ctrlPw" type="password" autocomplete="off" placeholder="진입 코드를 입력해 주세요">' +
          '</div>' +
          '<span class="gate__err" role="status"></span>' +
          '<button class="btn btn--block" type="submit">열기</button>' +
        '</form>' +
        '<span class="gate__hint">' + esc(hint) + '</span>' +
      '</div>';
    var form = sec.querySelector('[data-ctrl-form]');
    var input = sec.querySelector('#ctrlPw');
    var err = sec.querySelector('.gate__err');
    if (revoked) {
      input.disabled = true;
      var btn = form.querySelector('button[type=submit]');
      if (btn) { btn.disabled = true; btn.textContent = '열 수 없음'; }
    } else {
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var val = (input.value || '').trim();
        if (!val) { err.textContent = '진입 코드를 입력해 주세요.'; input.focus(); return; }
        sha256Hex(val).then(function (hex) {
          if (!hex || !acceptCode(hex)) { err.textContent = '진입 코드가 맞지 않습니다.'; input.focus(); return; }
          try { sessionStorage.setItem(UNLOCK_PREFIX + PAGE_ID, '1'); } catch (ex) {}
          removeOverlay();
          window.scrollTo(0, 0);
        });
      });
      input.addEventListener('input', function () { err.textContent = ''; });
      setTimeout(function () { try { input.focus(); } catch (e) {} }, 30);
    }
    document.documentElement.classList.add('ctrl-overlay-on');
  }
  function applyOverlay() {
    if (HAS_BUILTIN_GATE || !PAGE_ID) return;
    if (!(PAGE_ID in DEFAULT_LOCKS)) return;
    if (isAdmin()) { removeOverlay(); return; }
    if (blockedByRevokedQr()) { showOverlay(); return; }
    if (!isPageLocked(PAGE_ID)) { removeOverlay(); return; }
    var sessOk = false;
    try { sessOk = sessionStorage.getItem(UNLOCK_PREFIX + PAGE_ID) === '1'; } catch (e) {}
    if (sessOk) { removeOverlay(); return; }
    showOverlay();
  }

  /* ───────── 자료 페이지(기존 잠금 화면) 재잠금·해제 감지 ───────── */
  function builtinContent() {
    return document.querySelector('[data-apps-content], [data-vault]');
  }
  function builtinRevealed() {
    var c = builtinContent();
    return !!(c && !c.hasAttribute('hidden'));
  }
  function enforceAfterConfig(wasLocked, wasBlocked) {
    applyOverlay();
    if (isAdmin()) return;
    if (!HAS_BUILTIN_GATE) return;
    if (PAGE_ID === 'admin') return; /* 관리자 화면은 자체 흐름 */
    if (!(PAGE_ID in DEFAULT_LOCKS)) return; /* class-kit: 항상 잠금, 세션 열림 유지 */
    var locked = isPageLocked(PAGE_ID);
    var blocked = blockedByRevokedQr();
    var changed = (blocked && !wasBlocked) || (locked !== !!wasLocked);
    if (!changed) return;
    /* 설정이 이 페이지에 막 반영된 경우: 캐시를 새로 쓴 뒤 한 번만 새로 고쳐 잠금 화면·해제 상태를 정확히 맞춘다 */
    var sig = PAGE_ID + '|' + state.updatedAt + '|' + (locked ? '1' : '0') + '|' + (blocked ? '1' : '0');
    var guard = '';
    try { guard = sessionStorage.getItem(RELOAD_GUARD_KEY) || ''; } catch (e) {}
    if (guard === sig) return;
    try { sessionStorage.setItem(RELOAD_GUARD_KEY, sig); } catch (e) {}
    location.reload();
  }

  /* ───────── 관리자 모드 표시바 ───────── */
  function ensureAdminBarStyle() {
    if (document.getElementById('hwaeomAdminBarStyle')) return;
    var st = document.createElement('style');
    st.id = 'hwaeomAdminBarStyle';
    st.textContent = [
      'body .hw-adminbar{position:fixed;left:0;right:0;bottom:0;z-index:300;display:flex;align-items:center;gap:10px;height:38px;padding:0 14px;background:#1F1A1B;color:#FCF5F6;font:500 12.5px/1 "Noto Sans KR",system-ui,-apple-system,sans-serif;letter-spacing:-0.01em;box-shadow:0 -6px 18px -12px rgba(31,26,27,.5)}',
      'body .hw-adminbar__dot{flex:none;width:7px;height:7px;border-radius:50%;background:#7FC79A}',
      'body .hw-adminbar__label{flex:1 1 auto;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      'body .hw-adminbar a, body .hw-adminbar button{flex:none;white-space:nowrap;font:inherit;font-weight:700;color:#FCF5F6;text-decoration:none;border:0;background:transparent;padding:5px 8px;border-radius:6px;cursor:pointer}',
      'body .hw-adminbar a:hover, body .hw-adminbar button:hover{background:rgba(252,245,246,.14)}',
      'body .hw-adminbar__sep{flex:none;width:1px;height:14px;background:rgba(252,245,246,.28)}',
      'body.hw-admin-on{padding-bottom:38px}',
      'body.hw-admin-on.vc-deck-on [data-apps-content]{bottom:38px}',
      'body.hw-admin-on.vc-deck-on .vc-credit{bottom:42px}',
      'body.hw-admin-on.vd-deck-on .vd-deck{bottom:38px}',
      '@media(max-width:640px){body .hw-adminbar{padding:0 10px;gap:6px;font-size:11.5px}body .hw-adminbar a, body .hw-adminbar button{padding:5px 6px}}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }
  function removeAdminBar() {
    var el = document.getElementById(ADMIN_BAR_ID);
    if (el && el.parentNode) el.parentNode.removeChild(el);
    try { document.body && document.body.classList.remove('hw-admin-on'); } catch (e) {}
  }
  function renderAdminBar() {
    if (!document.body) return;
    if (!isAdmin() || PAGE_ID === 'control') { removeAdminBar(); return; }
    ensureAdminBarStyle();
    document.body.classList.add('hw-admin-on');
    var el = document.getElementById(ADMIN_BAR_ID);
    if (!el) {
      el = document.createElement('div');
      el.id = ADMIN_BAR_ID;
      el.className = 'hw-adminbar';
      el.setAttribute('role', 'status');
      el.setAttribute('data-hw-adminbar', '');
      el.innerHTML =
        '<span class="hw-adminbar__dot" aria-hidden="true"></span>' +
        '<span class="hw-adminbar__label">관리자 모드 · 전체 잠금 해제됨</span>' +
        '<a href="control.html">관리자 설정</a>' +
        '<span class="hw-adminbar__sep" aria-hidden="true"></span>' +
        '<button type="button" data-hw-admin-exit>나가기</button>';
      var btn = el.querySelector('[data-hw-admin-exit]');
      if (btn) btn.addEventListener('click', function () { CTRL.logoutAdmin(true); });
      document.body.appendChild(el);
    }
  }
  var EXCLUDE_PV_KEY = 'hw_exclude_pv';
  function isDeviceExcluded() {
    try { return localStorage.getItem(EXCLUDE_PV_KEY) === '1'; } catch (e) { return false; }
  }
  function setDeviceExcluded(on) {
    try { localStorage.setItem(EXCLUDE_PV_KEY, on ? '1' : '0'); } catch (e) {}
  }
  function grantAdmin(hex) {
    try {
      sessionStorage.setItem(ADMIN_OK_KEY, '1');
      sessionStorage.setItem('hwaeom_apps_unlocked', '1');
      if (localStorage.getItem(EXCLUDE_PV_KEY) === null) localStorage.setItem(EXCLUDE_PV_KEY, '1');
    } catch (e) {}
    if (hex) { try { sessionStorage.setItem(ADMIN_HASH_KEY, String(hex).toLowerCase()); } catch (e) {} }
    renderAdminBar();
  }
  function logoutAdmin(reload) {
    try {
      sessionStorage.removeItem(ADMIN_OK_KEY);
      sessionStorage.removeItem(ADMIN_HASH_KEY);
      sessionStorage.removeItem('hwaeom_apps_unlocked');
      sessionStorage.removeItem(RELOAD_GUARD_KEY);
      for (var i = 0; i < LOCK_KEYS.length; i++) sessionStorage.removeItem(UNLOCK_PREFIX + LOCK_KEYS[i]);
    } catch (e) {}
    removeAdminBar();
    if (reload) { try { location.reload(); } catch (e) {} }
  }

  /* ───────── 공개 API ───────── */
  var CTRL = {
    isAdmin: isAdmin,
    grantAdmin: grantAdmin,
    logoutAdmin: logoutAdmin,
    syncAdminBar: renderAdminBar,
    isDeviceExcluded: isDeviceExcluded,
    setDeviceExcluded: setDeviceExcluded,
    VAULT_OK_KEY: VAULT_OK_KEY,
    GAS_URL: GAS_URL,
    PAGES: PAGES,
    LOCK_KEYS: LOCK_KEYS,
    DEFAULT_LOCKS: DEFAULT_LOCKS,
    DEFAULT_MASTER_HASH: DEFAULT_MASTER_HASH,
    REVOKED_MSG: REVOKED_MSG,
    state: state,
    ready: readyPromise,
    refresh: fetchConfig,
    sha256Hex: sha256Hex,
    post: postAction,
    verifyAdmin: verifyAdmin,
    isPageLocked: isPageLocked,
    canOpenPage: canOpenPage,
    /* 페이지의 기존 잠금 스크립트가 처음에 바로 열지 판단할 때 쓴다:
       관리자 모드면 전부 바로 열고, 폐기된 QR 링크면 막고, 관리자 설정에서 잠금이 꺼진 페이지거나 이 탭에서 이미 코드를 넣었으면 연다. */
    autoUnlocked: function (id) {
      if (isAdmin()) return true;
      if (blockedByRevokedQr()) return false;
      var sess = false;
      try { sess = sessionStorage.getItem('hwaeom_apps_unlocked') === '1'; } catch (e) {}
      if (sess) return true;
      return canOpenPage(id);
    },
    acceptCode: acceptCode,
    todayKST: todayKST,
    qrState: qrState,
    getQid: getQid,
    blockedByRevokedQr: blockedByRevokedQr,
    getAdminHash: function () { try { return sessionStorage.getItem(ADMIN_HASH_KEY) || ''; } catch (e) { return ''; } },
    setAdminHash: function (h) { try { sessionStorage.setItem(ADMIN_HASH_KEY, h); } catch (e) {} },
    clearAdmin: function () {
      try { sessionStorage.removeItem(ADMIN_OK_KEY); sessionStorage.removeItem(ADMIN_HASH_KEY); } catch (e) {}
    },
    clearSessionUnlocks: function () {
      try {
        sessionStorage.removeItem('hwaeom_apps_unlocked');
        sessionStorage.removeItem(RELOAD_GUARD_KEY);
        for (var i = 0; i < LOCK_KEYS.length; i++) { sessionStorage.removeItem(UNLOCK_PREFIX + LOCK_KEYS[i]); }
      } catch (e) {}
    },
    applyOverlay: applyOverlay,
    currentPageId: function () { return PAGE_ID; }
  };
  window.HWAEOM_CTRL = CTRL;

  /* ───────── 방문 통계: 페이지 조회 1회 기록 (하루에 탭당 1회, 실패해도 조용히 무시) ───────── */
  function trackView() {
    try {
      if (navigator.webdriver) return;
      if (isDeviceExcluded()) return;
      if (PAGE_ID === 'control') return;
      var path = (location.pathname || '').split('/').pop() || '';
      var slug = (path.replace(/\.html$/i, '') || 'index').toLowerCase();
      if (slug === 'control') return;
      if (!/^[a-z0-9_-]{1,40}$/.test(slug)) return;
      var day = new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
      var key = 'hw_pv_' + day + '_' + slug;
      try {
        if (sessionStorage.getItem(key) === '1') return;
        sessionStorage.setItem(key, '1');
      } catch (e) {
        try {
          if (localStorage.getItem(key) === '1') return;
          localStorage.setItem(key, '1');
        } catch (e2) {}
      }
      setTimeout(function () {
        try {
          fetch(GAS_URL, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({ action: 'trackView', page: slug }),
            keepalive: true
          }).catch(function () {});
        } catch (e) {}
      }, 1500);
    } catch (e) {}
  }

  /* 초기: 캐시 기준으로 바로 잠금 화면 적용, 관리자 모드 표시바, 이어서 서버 최신 설정 확인 */
  if (document.body) {
    applyOverlay();
    renderAdminBar();
    fetchConfig();
  } else {
    document.addEventListener('DOMContentLoaded', function () { applyOverlay(); renderAdminBar(); fetchConfig(); });
  }
  trackView();
})();
