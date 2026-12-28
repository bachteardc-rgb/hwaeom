/* 화엄세계 · Google Analytics 4(GA4) 통계 로더
   - 공개 페이지 head에서 한 번만 불러온다(control.html · admin.html 제외).
   - 관리자 '내 기기 제외'(localStorage hw_exclude_pv = '1')이면 gtag.js를 아예 불러오지 않는다.
   - 자동화 브라우저(navigator.webdriver)에서도 불러오지 않는다.
   - 측정 ID는 공개 HTML에 들어가는 공개 식별자다. */
(function () {
  'use strict';
  var GA_ID = 'G-Y2GZF8Z72Y';
  try {
    if (window.localStorage && localStorage.getItem('hw_exclude_pv') === '1') {
      window['ga-disable-' + GA_ID] = true;
      return;
    }
  } catch (e) {}
  if (navigator.webdriver === true) { return; }
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://www.googletagmanager.com/gtag/js?id=' + GA_ID;
  document.head.appendChild(s);
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    window.gtag = function () { window.dataLayer.push(arguments); };
  }
  window.gtag('js', new Date());
  window.gtag('config', GA_ID);
})();
