/* 화엄세계 · 임시 잠금 오버레이
 * 정리되는 동안 페이지를 진입 코드(daechi2026)로 가립니다.
 * 풀면 같은 sessionStorage('hwaeom_apps_unlocked')를 공유합니다.
 */
(function () {
  var KEY = 'hwaeom_apps_unlocked';
  var TARGET_HASH = 'bdd8a9344453fa829b30a64c89956fe9af84d811eefb309f58796c43c2e6ff6d';
  var s = document.currentScript || document.querySelector('script[src*="site-gate.js"]');
  var title = (s && s.getAttribute('data-title')) || '잠긴 수업 자료';
  var unlocked = false;
  try { unlocked = sessionStorage.getItem(KEY) === '1'; } catch (e) {}
  if (unlocked) return;

  var root = document.documentElement;
  root.classList.add('sg-locked');

  var css = document.createElement('style');
  css.textContent = [
    '.sg-locked body > *:not(#siteGate){display:none!important}',
    '.sg-locked{overflow:hidden;background:#FCF5F6}',
    '#siteGate{position:fixed;inset:0;z-index:9999;display:flex;align-items:center;justify-content:center;padding:24px;background:#FCF5F6;color:#1F1A1B;font-family:"Noto Sans KR","Apple SD Gothic Neo","Malgun Gothic",sans-serif;line-height:1.7}',
    '#siteGate .sg-card{width:min(430px,100%);background:#FFFCFD;border:1px solid rgba(31,26,27,.12);border-top:8px solid #8F4A54;padding:28px 26px 26px}',
    '#siteGate .sg-kicker{display:block;color:#8F4A54;font-weight:800;font-size:12.5px;letter-spacing:.04em;margin-bottom:8px}',
    '#siteGate h1{margin:0 0 10px;font-size:26px;font-weight:900;letter-spacing:-.02em;line-height:1.25}',
    '#siteGate p{margin:0 0 16px;color:#7C6F72;font-size:14.5px}',
    '#siteGate label{display:block;font-weight:800;font-size:13px;margin-bottom:6px}',
    '#siteGate input{width:100%;box-sizing:border-box;border:1px solid rgba(31,26,27,.22);background:#fff;padding:11px 12px;font-size:16px;font-family:inherit}',
    '#siteGate button{margin-top:10px;width:100%;border:0;background:#8F4A54;color:#fff;font-weight:800;font-size:15px;padding:12px;cursor:pointer;font-family:inherit}',
    '#siteGate .sg-err{min-height:1.2em;margin:10px 0 0;color:#B5473A;font-size:13.5px;font-weight:700}',
    'html.sg-locked body > #siteGate{display:flex!important}'
  ].join('\n');
  document.head.appendChild(css);

  function build() {
    if (document.getElementById('siteGate')) return;
    var d = document.createElement('div');
    d.id = 'siteGate';
    d.setAttribute('role', 'dialog');
    d.setAttribute('aria-modal', 'true');
    d.setAttribute('aria-labelledby', 'sgTitle');
    d.innerHTML =
      '<div class="sg-card">' +
        '<span class="sg-kicker">정리 중 · 잠금</span>' +
        '<h1 id="sgTitle">' + title + '</h1>' +
        '<p>정리되는 동안 잠금 상태입니다. 진입 코드를 입력해 주세요.</p>' +
        '<form autocomplete="off">' +
          '<label for="sgPw">진입 코드</label>' +
          '<input id="sgPw" type="password" autocomplete="off" placeholder="진입 코드">' +
          '<button type="submit">열기</button>' +
        '</form>' +
        '<p class="sg-err" role="status"></p>' +
      '</div>';
    document.body.appendChild(d);
    var form = d.querySelector('form');
    var input = d.querySelector('#sgPw');
    var err = d.querySelector('.sg-err');
    input.focus();
    input.addEventListener('input', function () { err.textContent = ''; });
    form.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var v = (input.value || '').trim();
      if (!v) { err.textContent = '진입 코드를 입력해 주세요.'; return; }
      var hex = '';
      try {
        var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v));
        hex = Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('00' + b.toString(16)).slice(-2); }).join('');
      } catch (e) { err.textContent = '잠시 후 다시 시도해 주세요.'; return; }
      var ok = false;
      try {
        if (window.HWAEOM_CLASS) ok = window.HWAEOM_CLASS.accept(hex, TARGET_HASH);
        else if (window.HWAEOM_CTRL && window.HWAEOM_CTRL.acceptCode) ok = window.HWAEOM_CTRL.acceptCode(hex);
      } catch (e) {}
      if (!ok) ok = (hex === TARGET_HASH);
      if (!ok) { err.textContent = '진입 코드가 맞지 않습니다.'; input.select(); return; }
      try { sessionStorage.setItem(KEY, '1'); } catch (e) {}
      root.classList.remove('sg-locked');
      d.remove();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build);
  else build();
})();
