/* 화엄세계 · 그날 수업 전용 잠금 도우미
 *
 * 수업 도구(class-kit.html)나 관리자 모드(control.html)·보관함(admin.html)이 만든 수업 링크의 꼬리표를 읽는다.
 *   ?d=YYYYMMDD   그날만 유효한 날짜 (한국 시간 기준)
 *   &k=<12자리>   그날 비밀번호의 SHA-256 해시 앞 12자리
 *   &n=<이름>     수업 이름 (안내문에 표시)
 *   &i=11,10,08   오늘 쓸 항목 번호 (앱과 도구에서 이 항목만 보이게)
 *   &q=<id>       서버(수업QR 시트)에 등록된 수업 QR id — 삭제(폐기)되면 링크가 막힌다.
 *
 * 각 페이지의 잠금 스크립트는 기본 진입 코드(TARGET_HASH) 대신
 *   window.HWAEOM_CLASS.accept(입력코드해시, TARGET_HASH)
 * 를 쓰면 "서버의 현재 공통 코드(또는 오늘의 활성 QR 비밀번호)"를 받아들인다.
 * 서버 설정은 window.HWAEOM_CTRL(assets/control.js)이 불러온다.
 */
(function () {
  'use strict';
  var KEY = 'hwaeom_class_day';
  var REVOKED_MSG = '이 수업 QR은 관리자가 삭제(폐기)했습니다.';

  function kstToday() {
    var n = new Date(Date.now() + 9 * 3600 * 1000);
    return n.toISOString().slice(0, 10).replace(/-/g, '');
  }
  function clean(s) { return (s || '').trim(); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtDay(d) {
    if (!/^\d{8}$/.test(d || '')) return '';
    return d.slice(0, 4) + '년 ' + parseInt(d.slice(4, 6), 10) + '월 ' + parseInt(d.slice(6, 8), 10) + '일';
  }

  var today = kstToday();
  var params;
  try { params = new URLSearchParams(location.search); } catch (e) { params = null; }

  var day = params ? clean(params.get('d')) : '';
  var hash = params ? clean(params.get('k')).toLowerCase() : '';
  var name = params ? clean(params.get('n')) : '';
  var items = params ? clean(params.get('i')) : '';
  var qid = params ? clean(params.get('q')).toLowerCase() : '';

  var tokenOk = /^\d{8}$/.test(day) && /^[0-9a-f]{12}$/.test(hash);
  var urlStatus = 'none';
  if (tokenOk) urlStatus = day === today ? 'today' : (day < today ? 'past' : 'future');

  var sess = null;
  try { sess = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch (e) { sess = null; }

  // 그날 링크로 열었으면 같은 탭 안의 다른 페이지에서도 그날 모드가 이어지게 세션에 기억한다.
  if (urlStatus === 'today') {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ d: day, k: hash, n: name, i: items, q: qid }));
    } catch (e) {}
  }

  var status = urlStatus;
  if (status === 'none' && sess && sess.d === today && /^[0-9a-f]{12}$/.test(sess.k || '')) {
    status = 'today';
    day = sess.d;
    hash = sess.k;
    name = sess.n || '';
    items = sess.i || '';
    if (!qid && sess.q) { qid = String(sess.q).toLowerCase(); }
  }

  function ctrl() { return window.HWAEOM_CTRL || null; }
  function isAdminMode() {
    var C = ctrl();
    if (C && C.isAdmin) return !!C.isAdmin();
    try { return sessionStorage.getItem('hwaeom_admin_ok') === '1'; } catch (e) { return false; }
  }
  function qrState() {
    if (!qid) return 'none';
    var C = ctrl();
    if (C && C.qrState) return C.qrState(qid);
    return 'pending';
  }
  /* 관리자 모드에서는 삭제된 수업 QR 링크로 열어도 막지 않는다 */
  function blocked() { return !isAdminMode() && !!qid && qrState() === 'revoked'; }

  var api = {
    today: today,
    status: status,          // none | today | past | future
    day: day,
    hash: hash,
    name: name,
    items: items,
    qid: qid,
    active: status === 'today',
    /** QR이 서버에서 삭제(폐기)됐는가 */
    blocked: blocked,
    /** 입력 코드의 해시가 그날 비밀번호의 해시인가 */
    matches: function (hex) {
      return api.active && typeof hex === 'string' && hex.slice(0, 12).toLowerCase() === hash;
    },
    /** 서버의 현재 공통 코드 · 오늘의 활성 QR 비밀번호 · (q 없는 기존 링크의) 그날 비밀번호면 통과 */
    accept: function (hex, masterHash) {
      if (typeof hex !== 'string' || !hex) return false;
      hex = hex.toLowerCase();
      if (api.blocked()) return false;
      var C = ctrl();
      if (C) {
        if (C.blockedByRevokedQr && C.blockedByRevokedQr()) return false;
        if (C.acceptCode && C.acceptCode(hex)) return true;
        if (qid) {
          /* q가 붙은 링크는 그 QR이 오늘이고 아직 활성일 때만 그날 비밀번호를 받는다 */
          var st = qrState();
          return (st === 'active' || st === 'pending') && api.matches(hex);
        }
        return api.matches(hex);
      }
      return hex === masterHash || api.matches(hex);
    },
    /** 오늘 쓸 항목 번호 목록 */
    itemList: function () {
      return items ? items.split(',').map(function (s) { return s.trim(); }).filter(Boolean) : [];
    },
    dayText: function () { return fmtDay(api.day); }
  };
  window.HWAEOM_CLASS = api;

  function applyRevokedNotice(gate) {
    var title = gate.querySelector('.gate__title');
    var desc = gate.querySelector('.gate__desc');
    var hint = gate.querySelector('.gate__hint');
    if (title) title.textContent = '삭제된 수업 QR입니다';
    if (desc) {
      desc.innerHTML = '<strong>' + esc(REVOKED_MSG) + '</strong><br>새 수업 링크를 받거나, 화엄세계 진입 코드로 들어와 주세요.';
    }
    if (hint) hint.textContent = '관리자 모드에서 삭제한 수업 QR 링크는 열리지 않습니다.';
  }

  /* 잠금 화면 안내문 손질: 폐기된 QR / 그날 수업 / 종료 / 예정 안내 */
  document.addEventListener('DOMContentLoaded', function () {
    var gate = document.querySelector('[data-apps-gate], [data-gate]');
    if (!gate) return;
    var desc = gate.querySelector('.gate__desc');
    var title = gate.querySelector('.gate__title');

    if (blocked()) {
      applyRevokedNotice(gate);
      /* 이미 열려 있던 콘텐츠가 있으면 다시 가린다 */
      var content = document.querySelector('[data-apps-content], [data-vault]');
      if (content && !content.hasAttribute('hidden')) {
        content.setAttribute('hidden', '');
        gate.removeAttribute('hidden');
      }
      var form = gate.querySelector('form');
      if (form) {
        var inp = form.querySelector('input');
        var btn = form.querySelector('button[type=submit]');
        if (inp) inp.disabled = true;
        if (btn) { btn.disabled = true; btn.textContent = '열 수 없음'; }
      }
      return;
    }

    if (status === 'today') {
      if (desc) {
        desc.innerHTML =
          '오늘의 수업' + (name ? ' — <strong>' + esc(name) + '</strong>' : '') +
          ' 자료입니다.<br>수업 시간에 안내받은 <strong>오늘의 비밀번호</strong>를 입력해 주세요.';
      }
      var hint = gate.querySelector('.gate__hint');
      if (hint) hint.textContent = '오늘의 비밀번호는 ' + fmtDay(day) + ' 수업에만 통합니다.';
    } else if (status === 'past') {
      if (title) title.textContent = '이 수업은 종료되었습니다';
      if (desc) {
        desc.innerHTML =
          (name ? '<strong>' + esc(name) + '</strong> · ' : '') + fmtDay(day) +
          ' 수업이 끝나 이 링크는 더 이상 열리지 않습니다.<br>다음 수업 QR을 찍거나, 화엄세계 진입 코드를 입력해 주세요.';
      }
    } else if (status === 'future') {
      if (title) title.textContent = '아직 열리지 않은 수업입니다';
      if (desc) {
        desc.innerHTML =
          (name ? '<strong>' + esc(name) + '</strong> · ' : '') + fmtDay(day) + '에 열립니다.';
      }
    }

    /* 그날 수업 중에는 화엄세계 잠긴 페이지로 가는 링크에도 날짜·비밀번호 해시를 붙여 준다.
       (슬라이드에서 매뉴얼처럼 새 탭으로 여는 링크도 그날 비밀번호가 통하도록) */
    if (status === 'today' && !api.blocked()) {
      var GATED = ['apps.html', 'gas-manual.html', 'vibecoding-general.html', 'vibecoding-monk.html', 'vibecoding-pickle-slides.html', 'vibecoding-slides.html', 'class-kit.html'];
      var q = '?d=' + encodeURIComponent(day) + '&k=' + encodeURIComponent(hash) +
        (name ? '&n=' + encodeURIComponent(name) : '') + (items ? '&i=' + encodeURIComponent(items) : '') +
        (qid ? '&q=' + encodeURIComponent(qid) : '');
      Array.prototype.forEach.call(document.querySelectorAll('a[href]'), function (a) {
        var href = a.getAttribute('href') || '';
        if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.charAt(0) === '#') return;
        var hashPart = '';
        var hi = href.indexOf('#');
        if (hi !== -1) { hashPart = href.slice(hi); href = href.slice(0, hi); }
        var qi = href.indexOf('?');
        var pathOnly = qi === -1 ? href : href.slice(0, qi);
        if (GATED.indexOf(pathOnly) === -1) return;
        if (/[?&](d|k)=/.test(href)) return;
        a.setAttribute('href', pathOnly + q + hashPart);
      });
    }
  });
})();
