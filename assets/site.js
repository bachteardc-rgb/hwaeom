/* 화엄세계 · 복지계 DX·AX 경험 공유 — 공통 스크립트 */
(function () {
  'use strict';

  /* ---------- 스크롤 타임라인 등장 효과 (data-reveal) ---------- */
  var rvItems = Array.prototype.slice.call(document.querySelectorAll('[data-reveal]'));
  if (rvItems.length) {
    document.documentElement.classList.add('js-rv');
    window.setTimeout(function () { document.documentElement.classList.add('rv-all'); }, 3000);
    if ('IntersectionObserver' in window) {
      var rvObserver = new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          if (!en.isIntersecting) return;
          en.target.classList.add('is-in');
          rvObserver.unobserve(en.target);
        });
      }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
      rvItems.forEach(function (el) { rvObserver.observe(el); });
    } else {
      document.documentElement.classList.add('rv-all');
    }
  }

  /* ---------- 모바일 메뉴 ---------- */
  var nav = document.querySelector('.nav');
  var toggle = document.querySelector('.nav__toggle');
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      var open = nav.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.querySelectorAll('.nav__link').forEach(function (a) {
      a.addEventListener('click', function () {
        nav.classList.remove('is-open');
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  /* ---------- 선택형 칩 (단일 선택) ---------- */
  document.querySelectorAll('[data-choice-group]').forEach(function (group) {
    var chips = Array.prototype.slice.call(group.querySelectorAll('.choice'));
    chips.forEach(function (chip) {
      chip.addEventListener('click', function () {
        chips.forEach(function (c) { c.classList.remove('is-on'); c.setAttribute('aria-pressed', 'false'); });
        chip.classList.add('is-on');
        chip.setAttribute('aria-pressed', 'true');
        var bar = group.closest('.diag');
        if (bar) {
          var answered = bar.querySelectorAll('.diag__q .choice.is-on').length;
          var total = bar.querySelectorAll('.diag__q').length;
          var label = bar.querySelector('[data-count]');
          if (label) { label.textContent = answered + ' / ' + total; }
        }
      });
    });
  });

  /* ---------- 윤리 지킴이: 사전 진단 실제 판정 ---------- */
  var diagBox = document.querySelector('[data-diag]');
  if (diagBox) {
    var runBtn = diagBox.querySelector('[data-diag-run]');
    var outBox = diagBox.querySelector('[data-diag-result]');
    if (runBtn && outBox) {
      runBtn.addEventListener('click', function () {
        var vals = {};
        diagBox.querySelectorAll('.diag__q').forEach(function (q) {
          var key = q.getAttribute('data-q');
          var on = q.querySelector('.choice.is-on');
          if (key && on) { vals[key] = on.getAttribute('data-val'); }
        });
        if (!vals.info || !vals.tool || !vals.scope) {
          outBox.hidden = false;
          outBox.innerHTML = '<strong>확인 필요</strong> — 세 가지 문항을 모두 선택하면 바로 판정해 드립니다.';
          return;
        }
        var lines = [];
        if (vals.info === 'sensitive') {
          lines.push('<strong>정보 등급: [제한 S] 민감·상담 정보</strong> — 상담 내용·건강·학대·수급 정보 등은 외부 일반 AI에 원문을 넣지 않는 것이 원칙입니다.');
        } else if (vals.info === 'general') {
          lines.push('<strong>정보 등급: [주의 P] 일반 개인정보</strong> — 이름·연락처는 가명·비식별화한 뒤 최소 범위만 다루세요.');
        } else {
          lines.push('<strong>정보 등급: [안전 N] 개인정보 없음</strong> — 통계·공지·일반 자료로, 비교적 자유롭게 AI와 도구를 활용할 수 있습니다.');
        }
        if (vals.tool === 'direct' && vals.info !== 'none') {
          lines.push('<strong>주의 (외부 전송·국외이전)</strong> — 개인정보가 담긴 원문을 그대로 입력하면 개인정보 유출 및 국외이전 문제가 생길 수 있습니다. 반드시 이름·번호를 지우고 넣으세요.');
        }
        if (vals.scope === 'public') {
          lines.push('<strong>권장 구조</strong> — 불특정 다수 공개 화면은 개인정보 저장 없이 정적 웹(GitHub Pages 등)으로 두거나, 설문/방문록 수신 시 Google Apps Script + 개인정보 수집·이용 동의가 필요합니다.');
        } else if (vals.scope === 'staff') {
          lines.push('<strong>권장 구조</strong> — 직원 공유 업무 앱은 로그인 권한 분리와 조회·수정 기록(로그), 파기 기한 설정이 반드시 포함되어야 합니다.');
        } else {
          lines.push('<strong>권장 구조</strong> — 개인 참고용이라도 민감 자료를 다룰 때는 로컬 파일이나 기관 승인 계정 안에서만 보관하세요.');
        }
        outBox.hidden = false;
        outBox.innerHTML = lines.map(function (l) { return '<p style="margin:6px 0;">' + l + '</p>'; }).join('');
      });
    }
  }

  /* ---------- 윤리 지킴이: 주문 프롬프트 생성기 & 복사 ---------- */
  var pBox = document.querySelector('[data-prompt-builder]');
  if (pBox) {
    pBox.querySelectorAll('[data-prompt-rules] .choice').forEach(function (c) {
      c.addEventListener('click', function () {
        var on = c.classList.toggle('is-on');
        c.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });
    var genBtn = pBox.querySelector('[data-prompt-gen]');
    var copyBtn = pBox.querySelector('[data-prompt-copy]');
    var outEl = pBox.querySelector('[data-prompt-out]');
    var statusEl = pBox.querySelector('[data-copy-status]');

    if (genBtn && outEl) {
      genBtn.addEventListener('click', function () {
        var scene = (document.getElementById('p-scene') || {}).value || '업무 도구';
        var target = ((document.getElementById('p-target') || {}).value || '').trim() || '복지관 실무자';
        var purpose = ((document.getElementById('p-purpose') || {}).value || '').trim() || '반복 행정을 덜어내고 사람과 마주할 시간을 확보하는 것';
        var rules = [];
        var n = 1;
        pBox.querySelectorAll('[data-prompt-rules] .choice.is-on').forEach(function (c) {
          var r = c.getAttribute('data-rule');
          if (r === 'sop') {
            rules.push((n++) + ') 이 업무에서 없애거나 줄여도 되는 중복 절차가 무엇인지부터 짚고, 꼭 필요한 기능만 남긴다(소프트웨어 정의).');
          } else if (r === 'log') {
            rules.push((n++) + ') 개인정보를 다루는 기능이라면 누가 언제 조회·수정·삭제했는지 기록(로그)과 조회 사유 칸을 반드시 넣는다.');
          } else if (r === 'privacy') {
            rules.push((n++) + ') 직급·역할별로 볼 수 있는 정보 범위를 나누고, 불필요한 개인정보는 애초에 받지 않는다.');
          }
        });
        if (!rules.length) {
          rules.push('1) 개인정보 보호와 역할 분리를 우선 확인한 뒤 설계한다.');
        }
        outEl.textContent =
          '[작업 요청: ' + scene + ']\n' +
          '대상: ' + target + ' / 목적: ' + purpose + '\n\n' +
          '코드를 바로 짜지 말고 먼저 아래 사항을 나에게 확인한 뒤 설계해 줘.\n' +
          rules.join('\n') + '\n' +
          '설계안이 합의된 뒤에만 실제 코드를 작성해 줘.';
        if (statusEl) { statusEl.textContent = '새 주문 프롬프트가 만들어졌습니다.'; }
      });
    }
    if (copyBtn && outEl) {
      copyBtn.addEventListener('click', function () {
        var txt = outEl.textContent || '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt).then(function () {
            if (statusEl) { statusEl.textContent = '클립보드에 복사되었습니다.'; }
          }).catch(function () {
            if (statusEl) { statusEl.textContent = '위 상자를 길게 눌러 직접 복사해 주세요.'; }
          });
        } else {
          if (statusEl) { statusEl.textContent = '위 상자를 길게 눌러 직접 복사해 주세요.'; }
        }
      });
    }
  }

  /* ---------- 방문록: Google Sheets(Apps Script) + localStorage ---------- */
  var gbForm = document.querySelector('[data-gb-form]');
  var gbList = document.querySelector('[data-gb-list]');
  var gbCount = document.querySelector('[data-gb-count]');
  var gbStatus = document.querySelector('[data-gb-status]');
  var GB_GAS_URL = 'https://script.google.com/macros/s/AKfycbyJct-sduZ1v6F0ZBHGiq6_VEyHetQGGMOd4XFtsadV_rDQPOTia6D2_0AEsZky0mw/exec';
  if (gbForm && gbList) {
    var GB_KEY = 'sinsegye_guestbook_v1';
    function loadEntries() {
      try { return JSON.parse(localStorage.getItem(GB_KEY) || '[]'); } catch (e) { return []; }
    }
    function renderEntries(remoteList) {
      gbList.querySelectorAll('[data-gb-user]').forEach(function (el) { el.remove(); });
      var list = Array.isArray(remoteList) ? remoteList : loadEntries();
      var added = 0;
      list.slice().reverse().forEach(function (item) {
        if (item.org === '화엄세계 첫 인사' && item.name === '대치노인복지관 선주') { return; }
        added += 1;
        var art = document.createElement('article');
        art.className = 'gb-card';
        art.setAttribute('data-gb-user', '1');
        var q = document.createElement('p');
        q.className = 'gb-card__quote';
        q.textContent = '“' + item.msg + '”';
        var who = document.createElement('div');
        who.className = 'gb-card__who';
        var left = document.createElement('span');
        var nm = document.createElement('span');
        nm.className = 'gb-card__name';
        nm.textContent = item.name;
        left.appendChild(nm);
        if (item.org) {
          var org = document.createElement('span');
          org.className = 'gb-card__org';
          org.textContent = ' · ' + item.org;
          left.appendChild(org);
        }
        var dt = document.createElement('span');
        dt.className = 'gb-card__date';
        dt.textContent = item.date;
        who.appendChild(left);
        who.appendChild(dt);
        art.appendChild(q);
        art.appendChild(who);
        gbList.appendChild(art);
      });
      if (gbCount) { gbCount.textContent = (1 + added) + '편'; }
    }
    function fetchRemoteEntries() {
      if (!GB_GAS_URL) { renderEntries(); return; }
      fetch(GB_GAS_URL)
        .then(function (r) { return r.json(); })
        .then(function (res) {
          if (res && res.ok && Array.isArray(res.entries)) {
            renderEntries(res.entries);
          } else {
            renderEntries();
          }
        })
        .catch(function () { renderEntries(); });
    }
    fetchRemoteEntries();
    gbForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = (document.getElementById('g-name').value || '').trim();
      var org = (document.getElementById('g-org').value || '').trim();
      var msg = (document.getElementById('g-msg').value || '').trim();
      if (!name || !msg) {
        if (gbStatus) { gbStatus.textContent = '이름과 한 줄을 모두 적어 주세요.'; }
        return;
      }
      var now = new Date();
      var dStr = now.getFullYear() + '.' + String(now.getMonth() + 1).padStart(2, '0') + '.' + String(now.getDate()).padStart(2, '0');
      if (GB_GAS_URL) {
        if (gbStatus) { gbStatus.textContent = '방문록에 기록하고 있습니다...'; }
        fetch(GB_GAS_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ name: name, org: org, msg: msg })
        })
          .then(function (r) { return r.json(); })
          .then(function (res) {
            if (res && res.ok) {
              gbForm.reset();
              fetchRemoteEntries();
              if (gbStatus) { gbStatus.textContent = '방문록에 남겼습니다. 고맙습니다.'; }
            } else {
              if (gbStatus) { gbStatus.textContent = (res && res.message) || '저장에 실패했습니다.'; }
            }
          })
          .catch(function () {
            if (gbStatus) { gbStatus.textContent = '잠시 후 다시 시도해 주세요.'; }
          });
      } else {
        var list = loadEntries();
        list.push({ name: name, org: org, msg: msg, date: dStr });
        try { localStorage.setItem(GB_KEY, JSON.stringify(list)); } catch (err) {}
        gbForm.reset();
        renderEntries();
        if (gbStatus) { gbStatus.textContent = '방문록에 남겼습니다. 고맙습니다.'; }
      }
    });
  }

  /* ---------- 관리자 보관함: SHA-256 진입 코드 + 106건 렌더링 ---------- */
  var gate = document.querySelector('[data-gate]');
  if (gate) {
    var TARGET_HASH = 'bdd8a9344453fa829b30a64c89956fe9af84d811eefb309f58796c43c2e6ff6d';
    var input = gate.querySelector('input');
    var err = gate.querySelector('.gate__err');
    var vaultBody = document.querySelector('[data-vault-body]');
    var vaultTotal = document.querySelector('[data-vault-total]');
    var vSearch = document.querySelector('[data-vault-search]');
    var currentCat = 'all';

    function renderVault() {
      if (!vaultBody || !window.VAULT_DATA) { return; }
      var q = ((vSearch && vSearch.value) || '').trim().toLowerCase();
      var rows = window.VAULT_DATA.filter(function (it) {
        var catOk = currentCat === 'all' || it.cat === currentCat;
        var qOk = !q || it.title.toLowerCase().indexOf(q) !== -1 || it.folder.toLowerCase().indexOf(q) !== -1;
        return catOk && qOk;
      });
      vaultBody.innerHTML = '';
      rows.forEach(function (it, i) {
        var tr = document.createElement('tr');
        var tdNum = document.createElement('td'); tdNum.className = 't-num'; tdNum.textContent = String(i + 1).padStart(2, '0');
        var tdCat = document.createElement('td'); tdCat.textContent = it.cat;
        var tdTitle = document.createElement('td'); tdTitle.className = 't-title';
        tdTitle.textContent = it.title + ' ';
        var sub = document.createElement('span');
        sub.style.cssText = 'display:block;font-size:12px;color:var(--muted);font-weight:400;';
        sub.textContent = it.folder;
        tdTitle.appendChild(sub);

        var tdFmt = document.createElement('td'); tdFmt.textContent = it.fmt;
        var tdDate = document.createElement('td'); tdDate.className = 't-date'; tdDate.textContent = it.date || '-';
        var tdLink = document.createElement('td');
        if (it.url && it.url.indexOf('http') === 0) {
          var a = document.createElement('a');
          a.href = it.url; a.target = '_blank'; a.rel = 'noopener';
          a.className = 'pill-mini';
          a.textContent = it.scope === '공개' ? '열기' : '계정 열기';
          tdLink.appendChild(a);
        } else if (it.url && it.url.indexOf('media.html') === 0) {
          var am = document.createElement('a');
          am.href = it.url; am.className = 'pill-mini'; am.textContent = '재생';
          tdLink.appendChild(am);
        } else {
          var sp = document.createElement('span');
          sp.className = 'pill-mini pill-mini--rose';
          sp.textContent = it.scope;
          tdLink.appendChild(sp);
        }
        tr.appendChild(tdNum); tr.appendChild(tdCat); tr.appendChild(tdTitle);
        tr.appendChild(tdFmt); tr.appendChild(tdDate); tr.appendChild(tdLink);
        vaultBody.appendChild(tr);
      });
      if (vaultTotal) { vaultTotal.textContent = '표시 ' + rows.length + ' / 전체 ' + window.VAULT_DATA.length + '건'; }
    }

    document.querySelectorAll('[data-vault-tabs] .tab').forEach(function (tab) {
      tab.addEventListener('click', function () {
        document.querySelectorAll('[data-vault-tabs] .tab').forEach(function (t) { t.classList.remove('is-on'); });
        tab.classList.add('is-on');
        currentCat = tab.getAttribute('data-vtab') || 'all';
        renderVault();
      });
    });
    if (vSearch) { vSearch.addEventListener('input', renderVault); }

    async function sha256Hex(str) {
      if (window.crypto && window.crypto.subtle) {
        var buf = new TextEncoder().encode(str);
        var hashBuf = await window.crypto.subtle.digest('SHA-256', buf);
        return Array.prototype.map.call(new Uint8Array(hashBuf), function (b) { return ('00' + b.toString(16)).slice(-2); }).join('');
      }
      return '';
    }

    function revealAdmin() {
      gate.setAttribute('hidden', '');
      var vault = document.querySelector('[data-vault]');
      if (vault) {
        vault.removeAttribute('hidden');
        renderVault();
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
      try { window.dispatchEvent(new CustomEvent('hwaeom:adminok')); } catch (ex) {}
    }
    function vaultAlreadyOk() {
      try {
        if (sessionStorage.getItem('hwaeom_admin_ok') === '1') return true;
        if (sessionStorage.getItem('hwaeom_vault_ok') === '1') return true;
        if (sessionStorage.getItem('hwaeom_apps_unlocked') === '1') return true;
      } catch (ex) {}
      return false;
    }
    try { if (vaultAlreadyOk()) revealAdmin(); } catch (ex) {}

    gate.querySelector('form').addEventListener('submit', async function (e) {
      e.preventDefault();
      var val = (input.value || '').trim();
      if (!val) {
        err.textContent = '진입 코드를 입력해 주세요.';
        input.focus();
        return;
      }
      var hex = await sha256Hex(val);
      if (!hex) {
        err.textContent = '이 브라우저에서는 보안 해시를 쓸 수 없어요. https 주소로 열어 주세요.';
        return;
      }
      if (err) { err.textContent = '확인하고 있습니다...'; }
      var C = window.HWAEOM_CTRL;
      if (C && C.ready) {
        /* 서버 설정(공통 진입 코드 해시·잠금)을 받은 뒤 대조한다 (오래 걸리면 4초까지만 기다림) */
        try { await Promise.race([C.ready, new Promise(function (r) { setTimeout(r, 4000); })]); } catch (ex) {}
      }
      var ok = false;
      var adminCode = false;
      if (C && C.acceptCode) ok = !!C.acceptCode(hex);
      if (!ok && C && C.verifyAdmin) {
        ok = await C.verifyAdmin(hex);
        if (ok) adminCode = true;
      }
      if (!ok && !C) ok = hex === TARGET_HASH;
      if (!ok) {
        err.textContent = '진입 코드가 맞지 않습니다.';
        input.focus();
        return;
      }
      err.textContent = '';
      if (adminCode && C && C.grantAdmin) {
        /* 관리자 비밀번호로 들어오면 관리자 모드(전 페이지 잠금 해제 + 아래 표시바) */
        C.grantAdmin(hex);
      } else {
        try { sessionStorage.setItem('hwaeom_vault_ok', '1'); } catch (ex) {}
      }
      revealAdmin();
    });
    input.addEventListener('input', function () { err.textContent = ''; });
  }

  /* ---------- 조용한 산사: 3-7-8 호흡 + 타이머 + 싱잉볼 + 오늘의 구절 ---------- */
  var breath = document.querySelector('[data-breath]');
  if (breath) {
    var circle = breath.querySelector('.breath__circle');
    var phaseEl = breath.querySelector('[data-phase]');
    var countEl = breath.querySelector('[data-countdown]');
    var startBtn = breath.querySelector('[data-breath-start]');
    var stopBtn = breath.querySelector('[data-breath-stop]');
    var soundBtn = document.querySelector('[data-sound]');
    var tick = null, phase = 0, left = 3, total = 0, remainTotal = 0, soundOn = false, audioCtx = null;
    var cycle = [
      { name: '들이쉬어요', secs: 3 },
      { name: '머물러요', secs: 7 },
      { name: '내쉬어요', secs: 8 }
    ];

    function playBell(freq) {
      if (!soundOn) { return; }
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) { return; }
      if (!audioCtx) { audioCtx = new Ctx(); }
      if (audioCtx.state === 'suspended') { audioCtx.resume(); }
      var now = audioCtx.currentTime;
      var base = freq || 528;
      var partials = [
        { ratio: 1.0,   amp: 0.14,  dur: 5.2 },
        { ratio: 1.003, amp: 0.09,  dur: 5.0 },
        { ratio: 2.756, amp: 0.045, dur: 3.4 },
        { ratio: 5.404, amp: 0.018, dur: 2.0 }
      ];
      partials.forEach(function (p) {
        var osc = audioCtx.createOscillator();
        var gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(base * p.ratio, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(p.amp, now + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + p.dur);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + p.dur + 0.05);
      });
    }

    function fmt(s) {
      var m = Math.floor(s / 60), r = s % 60;
      return m + ':' + (r < 10 ? '0' + r : r);
    }
    function reset() {
      if (tick) { window.clearInterval(tick); tick = null; }
      phase = 0; left = cycle[0].secs; remainTotal = total;
      circle.className = 'breath__circle';
      phaseEl.textContent = '준비되면 시작하세요';
      countEl.textContent = total ? fmt(total) : '1:00';
      startBtn.textContent = '시작';
    }
    function step() {
      if (remainTotal > 0) {
        remainTotal -= 1;
        countEl.textContent = fmt(remainTotal);
        if (remainTotal === 0) {
          if (tick) { window.clearInterval(tick); tick = null; }
          circle.className = 'breath__circle';
          phaseEl.textContent = '고요히 마칩니다';
          startBtn.textContent = '다시 시작';
          playBell(396);
          return;
        }
      }
      left -= 1;
      if (left <= 0) {
        phase = (phase + 1) % 3;
        left = cycle[phase].secs;
        circle.className = 'breath__circle is-' + ['in', 'hold', 'out'][phase];
        if (phase === 0) { playBell(528); }
      }
      phaseEl.textContent = cycle[phase].name;
    }
    function start(seconds) {
      if (tick) { window.clearInterval(tick); }
      if (seconds) { total = seconds; }
      remainTotal = total;
      phase = 0; left = cycle[0].secs;
      circle.className = 'breath__circle is-in';
      phaseEl.textContent = cycle[0].name;
      countEl.textContent = fmt(total);
      startBtn.textContent = '다시 시작';
      playBell(528);
      tick = window.setInterval(step, 1000);
    }
    if (startBtn) { startBtn.addEventListener('click', function () { start(total || 60); }); }
    if (stopBtn) { stopBtn.addEventListener('click', function () { reset(); }); }
    document.querySelectorAll('[data-dur]').forEach(function (b) {
      b.addEventListener('click', function () {
        document.querySelectorAll('[data-dur]').forEach(function (o) { o.classList.remove('is-on'); });
        b.classList.add('is-on');
        reset();
        total = parseInt(b.getAttribute('data-dur'), 10);
        countEl.textContent = fmt(total);
      });
    });
    if (soundBtn) {
      soundBtn.addEventListener('click', function () {
        soundOn = soundBtn.getAttribute('aria-pressed') !== 'true';
        soundBtn.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
        soundBtn.querySelector('[data-sound-label]').textContent = soundOn ? '소리 켜짐' : '소리 꺼짐';
        if (soundOn) { playBell(528); }
      });
    }
    total = 60;
    reset();
    countEl.textContent = fmt(total);

    /* 대념처경 뜻글 1선 + 법구경 마음 위로 10선 순환 */
    var verses = [
      { t: '몸은 여기에 있는데,\n마음만 자꾸 어제와 내일을 떠돕니다.\n한 번 숨을 느끼는 것만으로도,\n지친 마음이 비로소 제 자리로 돌아와 쉽니다.', s: '' },
      { t: '모든 일은 마음이 앞장서고 마음에서 비롯됩니다.\n맑고 고운 마음으로 말하고 행하면 기쁨이 그 뒤를 따릅니다, 마치 그림자가 몸을 떠나지 않듯이.', s: '법구경 쌍품 2게' },
      { t: '이 세상에서 미움은 미움으로 결코 가라앉지 않습니다.\n미움을 내려놓을 때 비로소 잦아드나니, 이것이 예부터 변치 않는 이치입니다.', s: '법구경 쌍품 5게' },
      { t: '붙잡기 어렵고 가볍게 흔들리며 끌리는 대로 헤매는 마음을 다스리는 일은 복됩니다.\n길들여진 마음이 고요한 평안을 가져오기 때문입니다.', s: '법구경 마음품 35게' },
      { t: '보이지 않을 만큼 미세하고 제멋대로 흩어지는 마음을 지혜로운 이는 살뜰히 지킵니다.\n잘 지켜진 마음이 평온을 길어 올리기 때문입니다.', s: '법구경 마음품 36게' },
      { t: '마음이 번뇌에 젖지 않고 생각이 흔들리지 않으며,\n옳고 그름의 집착을 내려놓고 깨어 있는 이에게는 어떤 두려움도 깃들지 않습니다.', s: '법구경 마음품 39게' },
      { t: '뜻 없이 늘어놓은 천 마디 말보다,\n듣고 마음이 고요히 가라앉는 한 마디 말씀이 훨씬 값집니다.', s: '법구경 천품 100게' },
      { t: '싸움터에서 수만 명을 이기는 것보다,\n자기 자신의 마음을 다스려 이기는 이가 가장 큰 승리자입니다.', s: '법구경 천품 103게' },
      { t: '이기면 원망을 사고 지면 스스로 괴로워집니다.\n이기고 지는 마음을 모두 내려놓고 다툼을 멈추면 절로 편안해집니다.', s: '법구경 행복품 201게' },
      { t: '건강함이 가장 큰 얻음이요, 만족할 줄 아는 마음이 가장 큰 재산입니다.\n믿고 의지함이 가장 귀한 벗이요, 고요한 평온이 더없는 기쁨입니다.', s: '법구경 행복품 204게' },
      { t: '스스로 자신을 일깨우고, 스스로 자신을 고요히 돌아보세요.\n자신을 살뜰히 지키며 깨어 있으면 언제나 평안히 머물게 됩니다.', s: '법구경 비구품 379게' }
    ];
    var vBox = document.querySelector('[data-verse-box]');
    var vText = document.querySelector('[data-verse-text]');
    var vSrc = document.querySelector('[data-verse-src]');
    var vIdx = 0;
    if (vBox && vText && vSrc) {
      vBox.addEventListener('click', function () {
        vIdx = (vIdx + 1) % verses.length;
        var v = verses[vIdx];
        var lines = v.t.replace(/\n/g, '<br>');
        vText.innerHTML = v.s ? ('“' + lines + '”') : lines;
        vSrc.textContent = v.s ? (v.s + ' · 눌러서 다음 구절 보기') : '눌러서 다음 구절 보기';
      });
    }
  }
})();
