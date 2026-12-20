/**
 * ============================================================================
 *  사찰 행사 신청·관리 (범용판) — GAS 단독판 백엔드
 * ----------------------------------------------------------------------------
 *  · 화면(index.html)과 서버(Code.gs)가 Apps Script 프로젝트 하나 안에 함께 있다.
 *  · doGet(e)   : index.html을 서빙한다.
 *                 - 주소만 : 신청 페이지
 *                 - ?page=admin : 관리자 화면
 *                 - ?event=행사ID : 그 행사의 상세·신청 화면 (관리자 화면과 함께 쓸 수도 있다)
 *  · api(action, payload) : 화면이 google.script.run.withSuccessHandler(...).api(action, payload)로
 *                           직접 부르는 진입점. 화이트리스트(API_HANDLERS_)와 잠금(LockService)을 거친다.
 *  · doPost(e)  : 예전 방식의 /exec JSON 호출(POST text/plain)도 같은 라우터(apiInternal_)로 받아 준다.
 *  · 시트 6종 자동 생성: 행사목록 / 신청접수 / 세부명단 / 대기자명단 / 계정관리 / 설정 (setupAll() 실행)
 *  · 인증: 계정별 소금값 + SHA-256 해시, CacheService 세션(6시간), 직원 응답에서 주민등록번호 제외
 *  · 포스터 업로드(uploadPoster): Google Drive '사찰행사_포스터' 폴더에 저장하고 공개 주소 반환
 *
 *  [시트 참조는 한 곳뿐]
 *   아래 getSS_() 안의 SpreadsheetApp.getActiveSpreadsheet() 한 줄이 전부다.
 *   이 프로젝트는 시트에서 '확장 프로그램 > Apps Script'로 연 컨테이너 바운드 프로젝트다.
 *   (독립 프로젝트로 옮길 때는 그 한 줄만 SpreadsheetApp.openById('시트ID')로 바꾸면 된다.)
 * ============================================================================
 */

var TZ_ = 'Asia/Seoul';
var POSTER_FOLDER_NAME_ = '사찰행사_포스터';
var SESSION_TTL_ = 21600; // 6시간
var SESSION_PREFIX_ = 'teh_sess_';

// ---------------------------------------------------------------------------
// 시트 정의 (순서 = 시트의 열 순서)
// ---------------------------------------------------------------------------

var SHEET_DEFS_ = {
  events: {
    name: '행사목록',
    fields: ['id', 'title', 'type', 'schedule', 'place', 'capacity', 'feeType', 'feeAmount', 'feeNote', 'feeTiers', 'bankName', 'accountNumber', 'accountHolder', 'notice', 'detail', 'supplies', 'contact', 'boardingPlaces', 'poster', 'status', 'rrnPurgedAt', 'createdAt', 'updatedAt'],
    headers: ['행사ID', '행사명', '유형', '일시', '장소', '정원', '참가비유형', '참가비금액', '참가비안내', '차등기준', '은행명', '계좌번호', '예금주', '공지사항', '상세안내', '준비물', '문의처', '탑승장소', '포스터', '상태', '주민번호파기일시', '생성일시', '수정일시']
  },
  apps: {
    name: '신청접수',
    fields: ['appNo', 'eventId', 'eventTitle', 'type', 'applicantName', 'phone', 'depositor', 'depositDate', 'headcount', 'fee', 'paymentStatus', 'attended', 'summary', 'wish', 'data', 'createdAt', 'updatedAt', 'checkedBy', 'checkedAt', 'attendedBy', 'attendedAt'],
    headers: ['접수번호', '행사ID', '행사명', '유형', '신청자', '연락처', '입금자명', '입금일자', '인원', '참가비', '입금상태', '출석상태', '요약', '축원·요청', '상세데이터', '접수일시', '수정일시', '확인자', '확인일시', '출석처리자', '출석일시']
  },
  details: {
    name: '세부명단',
    fields: ['appNo', 'eventId', 'eventTitle', 'role', 'name', 'gender', 'birth', 'school', 'rrn', 'phone', 'extra', 'note'],
    headers: ['접수번호', '행사ID', '행사명', '구분', '성명', '성별', '생년월일·나이', '소속·학년', '주민등록번호', '연락처', '추가정보', '비고']
  },
  waitlist: {
    name: '대기자명단',
    fields: ['waitNo', 'eventId', 'eventTitle', 'name', 'phone', 'headcount', 'memo', 'status', 'createdAt', 'handledBy', 'handledAt'],
    headers: ['대기번호', '행사ID', '행사명', '신청자', '연락처', '인원', '메모', '상태', '등록일시', '처리자', '처리일시']
  },
  accounts: {
    name: '계정관리',
    fields: ['id', 'name', 'role', 'salt', 'hash', 'active', 'createdAt', 'lastLogin'],
    headers: ['아이디', '이름', '역할', '소금', '비밀번호해시', '사용', '생성일시', '최근로그인']
  },
  settings: {
    name: '설정',
    fields: ['key', 'value', 'desc'],
    headers: ['항목', '값', '설명']
  }
};

var ARCHIVE_HEADERS_ = ['보관일시', '행사ID', '행사명', '구분', '접수번호', '신청자', '연락처', '인원', '참가비', '입금상태', '출석상태', '요약', '상세JSON'];

var LOCKED_ACTIONS_ = ['submitApplication', 'submitWaitlist', 'login', 'logout', 'setPaymentStatus', 'togglePayment', 'toggleAttend', 'setWaitStatus', 'saveEvent', 'saveSettings', 'createAccount', 'updateAccount', 'resetPassword', 'toggleAccount', 'changePassword', 'archiveEvent', 'purgeRrn'];

// ---------------------------------------------------------------------------
// 시트 접근 ((참고) 시트 ID 참조는 getSS_ 한 곳뿐)
// ---------------------------------------------------------------------------

var SS_CACHE_ = null;
function getSS_() {
  // 시트 참조는 이 한 줄뿐이다. (시트에서 '확장 프로그램 > Apps Script'로 연 컨테이너 바운드 프로젝트)
  if (!SS_CACHE_) SS_CACHE_ = SpreadsheetApp.getActiveSpreadsheet();
  if (!SS_CACHE_) fail_('스프레드시트에 연결되지 않았습니다. 구글 시트에서 확장 프로그램 > Apps Script로 연 프로젝트인지 확인해 주세요.', 'NO_SS');
  return SS_CACHE_;
}

function fail_(message, code) {
  var e = new Error(message);
  e.code = code || 'ERR';
  throw e;
}

function pad2_(n) { return (n < 10 ? '0' : '') + n; }
function pad3_(n) { var s = String(n); return s.length >= 3 ? s : ('000' + s).slice(-3); }
function nowStamp_() { return Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd HH:mm'); }
function todayStr_() { return Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd'); }
function isValidDate_(str) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ''));
  if (!m) return false;
  var y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(y, mo, 0).getDate();
}
function onlyDigits_(v) { return String(v === null || v === undefined ? '' : v).replace(/\D/g, ''); }
function cleanStr_(v, max) { return String(v === null || v === undefined ? '' : v).trim().slice(0, max || 200); }
function asInt_(v) { var n = parseInt(String(v), 10); return isNaN(n) ? 0 : n; }
function isValidPhone_(v) { return /^01[016789]-\d{3,4}-\d{4}$/.test(String(v || '').trim()); }
function isValidRrn_(v) { return /^\d{6}-\d{7}$/.test(String(v || '').trim()); }
function isTrue_(v) { return v === true || String(v).toUpperCase() === 'TRUE' || v === 1 || v === '1'; }
function safeUrl_(u) {
  var s = String(u || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml);/i.test(s)) return s;
  return '';
}
function parseJson_(txt) {
  if (txt && typeof txt === 'object') return txt;
  try { return JSON.parse(String(txt || '')); } catch (e) { return null; }
}
function parseTiers_(text) {
  var map = {};
  String(text || '').split(/\n|,/).forEach(function (line) {
    var m = /^\s*([^:：]+?)\s*[:：]\s*([0-9,]+)\s*$/.exec(line);
    if (m) map[m[1].trim()] = parseInt(m[2].replace(/,/g, ''), 10) || 0;
  });
  return map;
}
function boardingList_(ev) {
  var raw = String((ev && ev.boardingPlaces) || '').trim();
  if (!raw) return ['사찰 정문', '시내 중심가'];
  return raw.split(/[\n,]/).map(function (s) { return s.trim(); }).filter(Boolean);
}

function getSheet_(key) {
  var def = SHEET_DEFS_[key];
  var sh = getSS_().getSheetByName(def.name);
  if (!sh) fail_('시트 "' + def.name + '"이(가) 없습니다. Apps Script 편집기에서 setupAll()을 먼저 실행해 주세요.', 'NOT_INIT');
  return sh;
}

function rowValues_(key, o) {
  var def = SHEET_DEFS_[key];
  return def.fields.map(function (f) {
    var v = o[f];
    if (key === 'apps' && f === 'data') return typeof v === 'string' ? v : JSON.stringify(v || {});
    if (key === 'accounts' && f === 'active') return v === true;
    return (v === undefined || v === null) ? '' : v;
  });
}

function readRows_(key) {
  var def = SHEET_DEFS_[key];
  var sh = getSS_().getSheetByName(def.name);
  if (!sh) return [];
  var lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  var values = sh.getRange(2, 1, lastRow - 1, def.headers.length).getValues();
  var out = [];
  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var empty = true;
    for (var j = 0; j < row.length; j++) { if (row[j] !== '' && row[j] !== null && row[j] !== undefined) { empty = false; break; } }
    if (empty) continue;
    var obj = {};
    for (var k = 0; k < def.fields.length; k++) obj[def.fields[k]] = row[k];
    obj.__row = i + 2;
    if (key === 'apps') { obj.headcount = Number(obj.headcount) || 0; obj.fee = Number(obj.fee) || 0; obj.data = parseJson_(obj.data) || {}; }
    else if (key === 'waitlist') { obj.headcount = Number(obj.headcount) || 0; }
    else if (key === 'events') { obj.capacity = Number(obj.capacity) || 0; obj.feeAmount = Number(obj.feeAmount) || 0; }
    else if (key === 'accounts') { obj.active = isTrue_(obj.active); }
    out.push(obj);
  }
  return out;
}

function appendRow_(key, obj) {
  var def = SHEET_DEFS_[key];
  var sh = getSheet_(key);
  sh.appendRow(rowValues_(key, obj));
}

function updateRowByNumber_(key, rowNum, obj) {
  var def = SHEET_DEFS_[key];
  var sh = getSheet_(key);
  sh.getRange(rowNum, 1, 1, def.headers.length).setValues([rowValues_(key, obj)]);
}

function writeAllRows_(key, objs) {
  var def = SHEET_DEFS_[key];
  var sh = getSheet_(key);
  var last = sh.getLastRow();
  if (last > 1) sh.getRange(2, 1, last - 1, def.headers.length).clearContent();
  if (!objs || !objs.length) return;
  var rows = objs.map(function (o) { return rowValues_(key, o); });
  sh.getRange(2, 1, rows.length, def.headers.length).setValues(rows);
}

function stripRow_(o) {
  var c = {};
  Object.keys(o || {}).forEach(function (k) { if (k !== '__row') c[k] = o[k]; });
  return c;
}

function ensureSheet_(name, headers) {
  var ss = getSS_();
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#FAF0F2');
    sh.setFrozenRows(1);
  }
  return sh;
}

// ---------------------------------------------------------------------------
// 계정·세션
// ---------------------------------------------------------------------------

function hashPassword_(password, salt) {
  var raw = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(salt) + ':' + String(password), Utilities.Charset.UTF_8);
  var hex = '';
  for (var i = 0; i < raw.length; i++) {
    var b = raw[i] < 0 ? raw[i] + 256 : raw[i];
    hex += ('0' + b.toString(16)).slice(-2);
  }
  return hex;
}
function newSalt_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 24); }

function findAccountRow_(id) {
  var rows = readRows_('accounts');
  for (var i = 0; i < rows.length; i++) if (String(rows[i].id) === String(id)) return rows[i];
  return null;
}
function publicAccount_(a) {
  return { id: a.id, name: a.name, role: a.role, active: !!a.active, createdAt: a.createdAt, lastLogin: a.lastLogin || '' };
}
function createSession_(accountId) {
  var token = Utilities.getUuid().replace(/-/g, '') + Date.now().toString(36);
  CacheService.getScriptCache().put(SESSION_PREFIX_ + token, String(accountId), SESSION_TTL_);
  return token;
}
function authorize_(payload) {
  var token = String((payload && payload.token) || '').trim();
  if (!token) fail_('로그인이 필요합니다. 다시 로그인해 주세요.', 'AUTH');
  var accId = CacheService.getScriptCache().get(SESSION_PREFIX_ + token);
  if (!accId) fail_('로그인이 만료되었습니다. 다시 로그인해 주세요.', 'AUTH');
  var acc = findAccountRow_(accId);
  if (!acc || !acc.active) fail_('사용할 수 없는 계정입니다. 다시 로그인해 주세요.', 'AUTH');
  return acc;
}
function requireAdmin_(payload) {
  var acc = authorize_(payload);
  if (acc.role !== '관리자') fail_('관리자만 할 수 있는 기능입니다.', 'FORBIDDEN');
  return acc;
}

// ---------------------------------------------------------------------------
// 집계·계산 도우미 (화면(demo-store.js)과 같은 규칙)
// ---------------------------------------------------------------------------

function sortEvents_(events) {
  var order = { open: 0, upcoming: 1, closed: 2, archived: 3 };
  return events.slice().sort(function (a, b) {
    var d = (order[a.status] || 9) - (order[b.status] || 9);
    if (d !== 0) return d;
    return String(a.createdAt).localeCompare(String(b.createdAt));
  });
}

function eventWithCounts_(ev, apps, waits) {
  var e = stripRow_(ev);
  var active = apps.filter(function (a) { return a.eventId === ev.id && a.paymentStatus !== '취소·환불'; });
  var head = active.reduce(function (s, a) { return s + (Number(a.headcount) || 0); }, 0);
  e.capacity = Number(ev.capacity) || 0;
  e.feeAmount = Number(ev.feeAmount) || 0;
  e.appliedCount = active.length;
  e.appliedHeadcount = head;
  e.remaining = Math.max(0, e.capacity - head);
  e.isFull = e.remaining <= 0;
  e.waitCount = waits.filter(function (w) { return w.eventId === ev.id && w.status === '대기'; }).length;
  return e;
}

function nextAppNo_(apps, eventId) {
  var prefix = eventId.toUpperCase();
  var max = 0;
  apps.forEach(function (a) {
    if (a.eventId !== eventId) return;
    var m = /-(\d+)$/.exec(String(a.appNo));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return prefix + '-' + pad3_(max + 1);
}

function nextWaitNo_(waits, eventId) {
  var prefix = eventId.toUpperCase();
  var max = 0;
  waits.forEach(function (w) {
    if (w.eventId !== eventId) return;
    var m = /-W(\d+)$/.exec(String(w.waitNo));
    if (m) max = Math.max(max, parseInt(m[1], 10));
  });
  return prefix + '-W' + pad2_(max + 1);
}

function clampAmount_(v) {
  var n = asInt_(v);
  if (n < 0) n = 0;
  if (n > 10000000) n = 10000000;
  return n;
}

function computeForType_(ev, p) {
  var out = { headcount: 0, fee: 0, summary: '', data: {}, details: [], wish: cleanStr_(p.wish, 500) };

  if (ev.type === 'family_kids') {
    var children = Array.isArray(p.children) ? p.children : [];
    if (children.length < 1 || children.length > 6) fail_('자녀는 1명 이상 6명까지 입력할 수 있습니다.', 'VALID');
    var clean = [];
    children.forEach(function (ch, i) {
      var nm = cleanStr_(ch && ch.name, 20);
      if (!nm) fail_('자녀 ' + (i + 1) + '의 성명을 입력해 주세요.', 'VALID');
      var g = cleanStr_(ch.gender, 2);
      if (g !== '여' && g !== '남') fail_('자녀 ' + (i + 1) + '의 성별을 골라 주세요.', 'VALID');
      var b = cleanStr_(ch.birth, 10);
      if (!isValidDate_(b)) fail_('자녀 ' + (i + 1) + '의 생년월일을 입력해 주세요.', 'VALID');
      var rrn = String(ch.rrn || '').trim();
      if (!isValidRrn_(rrn)) fail_('자녀 ' + (i + 1) + '의 주민등록번호 13자리를 입력해 주세요.', 'VALID');
      clean.push({ name: nm, gender: g, birth: b, school: cleanStr_(ch.school, 40), rrn: rrn });
    });
    out.headcount = clean.length;
    if (ev.feeType === 'fixed') out.fee = (Number(ev.feeAmount) || 0) * clean.length;
    else if (ev.feeType === 'donation') out.fee = clampAmount_(p.amount);
    out.summary = '자녀 ' + clean[0].name + (clean.length > 1 ? ' 외 ' + (clean.length - 1) + '명' : '');
    out.data = { children: clean.map(function (c) { return { name: c.name, gender: c.gender, birth: c.birth, school: c.school }; }) };
    out.details = clean.map(function (c) {
      return { role: '아동', name: c.name, gender: c.gender, birth: c.birth, school: c.school, rrn: c.rrn, phone: '', extra: '보호자 ' + cleanStr_(p.applicantName, 30), note: '' };
    });

  } else if (ev.type === 'individual') {
    var gender = cleanStr_(p.gender, 2);
    if (gender !== '여' && gender !== '남') fail_('성별을 골라 주세요.', 'VALID');
    var stay = cleanStr_(p.stayType, 20);
    if (!stay) fail_('숙박 여부를 골라 주세요.', 'VALID');
    var birth = cleanStr_(p.birth, 10);
    if (birth && !isValidDate_(birth)) fail_('생년월일을 다시 확인해 주세요.', 'VALID');
    var dharma = cleanStr_(p.dharmaName, 20);
    var hope = cleanStr_(p.hope || p.wish, 500);
    out.headcount = 1;
    if (ev.feeType === 'fixed') out.fee = Number(ev.feeAmount) || 0;
    else if (ev.feeType === 'donation') out.fee = clampAmount_(p.amount);
    out.summary = (dharma ? '법명 ' + dharma + ' · ' : '') + stay;
    out.wish = hope;
    out.data = { gender: gender, dharmaName: dharma, birth: birth, stayType: stay, hope: hope };
    out.details = [{ role: '신청자', name: cleanStr_(p.applicantName, 30), gender: gender, birth: birth, school: '', rrn: '', phone: cleanStr_(p.phone, 20), extra: (dharma ? '법명 ' + dharma + ' · ' : '') + stay, note: hope }];

  } else if (ev.type === 'prayer') {
    var entries = Array.isArray(p.entries) ? p.entries : [];
    if (entries.length < 1 || entries.length > 20) fail_('명단은 1명 이상 20명까지 입력할 수 있습니다.', 'VALID');
    var cleanE = [];
    entries.forEach(function (en, i) {
      var kind = cleanStr_(en && en.kind, 6);
      if (['동참', '영가', '가족'].indexOf(kind) === -1) fail_('명단 ' + (i + 1) + '의 구분을 골라 주세요.', 'VALID');
      var nm = cleanStr_(en.name, 30);
      if (!nm) fail_('명단 ' + (i + 1) + '의 성명을 입력해 주세요.', 'VALID');
      cleanE.push({ kind: kind, name: nm, relation: cleanStr_(en.relation, 30) });
    });
    var tiers = parseTiers_(ev.feeTiers);
    var counts = { '동참': 0, '영가': 0, '가족': 0 };
    var fee = 0;
    cleanE.forEach(function (en) { counts[en.kind] += 1; fee += Number(tiers[en.kind]) || 0; });
    out.headcount = cleanE.length;
    if (ev.feeType === 'tiered') out.fee = fee;
    else if (ev.feeType === 'fixed') out.fee = (Number(ev.feeAmount) || 0) * cleanE.length;
    else if (ev.feeType === 'donation') out.fee = clampAmount_(p.amount);
    var parts = [];
    ['동참', '영가', '가족'].forEach(function (k) { if (counts[k]) parts.push(k + ' ' + counts[k]); });
    out.summary = parts.join(' · ');
    out.data = { entries: cleanE };
    out.details = cleanE.map(function (en) {
      return { role: en.kind, name: en.name, gender: '', birth: '', school: '', rrn: '', phone: '', extra: en.relation, note: '' };
    });

  } else if (ev.type === 'bus') {
    var places = boardingList_(ev);
    var place = cleanStr_(p.boardingPlace, 40);
    if (!place) fail_('탑승 장소를 골라 주세요.', 'VALID');
    if (places.length && places.indexOf(place) === -1) fail_('탑승 장소를 목록에서 골라 주세요.', 'VALID');
    var comp = asInt_(p.companions);
    if (comp < 0) comp = 0;
    if (comp > 10) fail_('동행 인원은 0명에서 10명까지 입력할 수 있습니다.', 'VALID');
    var people = 1 + comp;
    out.headcount = people;
    if (ev.feeType === 'fixed') out.fee = (Number(ev.feeAmount) || 0) * people;
    else if (ev.feeType === 'donation') out.fee = clampAmount_(p.amount);
    out.summary = place + ' · 동행 ' + comp + '명';
    out.data = { boardingPlace: place, companions: comp, busPeople: people };
    out.details = [{ role: '신청자', name: cleanStr_(p.applicantName, 30), gender: '', birth: '', school: '', rrn: '', phone: cleanStr_(p.phone, 20), extra: '탑승지 ' + place + ' · 동행 ' + comp + '명 · 버스 인원 ' + people + '명', note: out.wish }];

  } else {
    fail_('지원하지 않는 행사 유형입니다.', 'VALID');
  }
  return out;
}

function sanitizeEvent_(events, raw, existing) {
  var ev = {};
  var isNew = !existing;
  if (isNew) {
    ev.id = cleanStr_(raw.id, 30).toLowerCase();
    if (!/^[a-z][a-z0-9_-]{1,29}$/.test(ev.id)) fail_('행사ID는 영문 소문자로 시작하는 2~30자의 영문·숫자·밑줄·붙임표로 지어 주세요.', 'VALID');
    if (events.some(function (e) { return e.id === ev.id; })) fail_('이미 쓰고 있는 행사ID입니다.', 'VALID');
  } else {
    ev.id = existing.id;
  }
  ev.title = cleanStr_(raw.title, 60);
  if (!ev.title) fail_('행사명을 입력해 주세요.', 'VALID');
  if (['family_kids', 'individual', 'prayer', 'bus'].indexOf(raw.type) === -1) fail_('행사 유형을 골라 주세요.', 'VALID');
  ev.type = raw.type;
  ev.schedule = cleanStr_(raw.schedule, 100);
  if (!ev.schedule) fail_('일시를 입력해 주세요.', 'VALID');
  ev.place = cleanStr_(raw.place, 100);
  var cap = parseInt(raw.capacity, 10);
  if (!(cap >= 1 && cap <= 10000)) fail_('정원은 1명에서 10,000명 사이로 입력해 주세요.', 'VALID');
  ev.capacity = cap;
  if (['free', 'fixed', 'tiered', 'donation'].indexOf(raw.feeType) === -1) fail_('참가비 유형을 골라 주세요.', 'VALID');
  ev.feeType = raw.feeType;
  var amt = parseInt(raw.feeAmount, 10);
  ev.feeAmount = isNaN(amt) ? 0 : Math.max(0, Math.min(100000000, amt));
  if (ev.feeType === 'fixed' && !(ev.feeAmount >= 1)) fail_('정액 참가비 금액을 입력해 주세요.', 'VALID');
  ev.feeNote = cleanStr_(raw.feeNote, 300);
  ev.feeTiers = cleanStr_(raw.feeTiers, 500);
  if (ev.feeType === 'tiered' && Object.keys(parseTiers_(ev.feeTiers)).length === 0) fail_('차등 기준을 "동참:30000" 같은 줄 형식으로 입력해 주세요.', 'VALID');
  ev.bankName = cleanStr_(raw.bankName, 40);
  ev.accountNumber = cleanStr_(raw.accountNumber, 60);
  ev.accountHolder = cleanStr_(raw.accountHolder, 40);
  ev.notice = cleanStr_(raw.notice, 1000);
  ev.detail = cleanStr_(raw.detail, 5000);
  ev.supplies = cleanStr_(raw.supplies, 500);
  ev.contact = cleanStr_(raw.contact, 100);
  ev.boardingPlaces = cleanStr_(raw.boardingPlaces, 300);
  var poster = String(raw.poster || '').trim();
  if (poster && !safeUrl_(poster)) fail_('포스터 주소는 http(s) 주소나 이미지 파일이어야 합니다.', 'VALID');
  // 시트 셀 한도(50,000자) 보호: data URI 포스터는 짧게 유지
  if (poster.length > 45000 && poster.indexOf('data:') === 0) fail_('포스터 이미지를 시트에 직접 넣기에는 너무 큽니다. 포스터 파일 업로드(uploadPoster)로 드라이브에 올려 주소를 쓰거나, 45,000자 이하로 줄여 주세요.', 'VALID');
  ev.poster = poster;
  if (['open', 'closed', 'upcoming', 'archived'].indexOf(raw.status) === -1) fail_('행사 상태를 골라 주세요.', 'VALID');
  ev.status = raw.status;
  return ev;
}

function readSettings_() {
  var rows = readRows_('settings');
  var s = { templeName: '○○사찰', defaultContact: '', listIntro: '' };
  rows.forEach(function (r) { if (r.key) s[String(r.key)] = String(r.value === null || r.value === undefined ? '' : r.value); });
  return s;
}

// ---------------------------------------------------------------------------
// 공개 API (신청 페이지)
// ---------------------------------------------------------------------------

var API_HANDLERS_ = {

  bootstrap: function () {
    var events = readRows_('events');
    var apps = readRows_('apps');
    var waits = readRows_('waitlist');
    var list = sortEvents_(events).map(function (ev) { return eventWithCounts_(ev, apps, waits); });
    return { events: list, settings: readSettings_(), initialized: true };
  },

  getEvent: function (p) {
    var events = readRows_('events');
    var ev = events.filter(function (e) { return e.id === p.eventId; })[0];
    if (!ev) fail_('행사를 찾을 수 없습니다.', 'NOT_FOUND');
    return { event: eventWithCounts_(ev, readRows_('apps'), readRows_('waitlist')) };
  },

  submitApplication: function (p) {
    var events = readRows_('events');
    var ev = events.filter(function (e) { return e.id === p.eventId; })[0];
    if (!ev) fail_('행사를 찾을 수 없습니다.', 'NOT_FOUND');
    if (ev.status === 'closed') fail_('지금은 신청을 받지 않습니다. (마감)', 'CLOSED');
    if (ev.status === 'upcoming') fail_('아직 접수 기간이 아닙니다.', 'CLOSED');
    if (ev.status === 'archived') fail_('종료된 행사입니다.', 'CLOSED');

    var name = cleanStr_(p.applicantName, 30);
    if (!name) fail_('신청자 성명을 입력해 주세요.', 'VALID');
    var phone = cleanStr_(p.phone, 20);
    if (!isValidPhone_(phone)) fail_('휴대폰 번호를 확인해 주세요.', 'VALID');
    if (p.agree1 !== true) fail_('개인정보 수집·이용에 동의해 주세요.', 'VALID');
    if (ev.type === 'family_kids' && p.agree2 !== true) fail_('법정대리인 확인에 동의해 주세요.', 'VALID');

    var calc = computeForType_(ev, { applicantName: name, phone: phone, children: p.children, gender: p.gender, dharmaName: p.dharmaName, birth: p.birth, stayType: p.stayType, hope: p.hope, entries: p.entries, wish: p.wish, boardingPlace: p.boardingPlace, companions: p.companions, amount: p.amount });

    var depositor = '', depositDate = '';
    if (ev.feeType !== 'free') {
      depositor = cleanStr_(p.depositor, 30);
      if (!depositor) fail_('입금자명을 입력해 주세요.', 'VALID');
      depositDate = cleanStr_(p.depositDate, 10);
      if (!isValidDate_(depositDate)) fail_('입금일자를 입력해 주세요.', 'VALID');
    }

    var apps = readRows_('apps');
    var cur = apps.filter(function (a) { return a.eventId === ev.id && a.paymentStatus !== '취소·환불'; })
      .reduce(function (s, a) { return s + (Number(a.headcount) || 0); }, 0);
    var cap = Number(ev.capacity) || 0;
    if (cur + calc.headcount > cap) {
      var rem = Math.max(0, cap - cur);
      fail_(rem > 0 ? ('남은 자리가 ' + rem + '명이라 이번 신청(' + calc.headcount + '명)을 받을 수 없습니다. 대기자로 등록해 주세요.') : '정원이 마감되었습니다. 대기자로 등록해 주세요.', 'FULL');
    }

    var now = nowStamp_();
    var appNo = nextAppNo_(apps, ev.id);
    var app = {
      appNo: appNo, eventId: ev.id, eventTitle: ev.title, type: ev.type,
      applicantName: name, phone: phone, depositor: depositor, depositDate: depositDate,
      headcount: calc.headcount, fee: calc.fee, paymentStatus: '미확인', attended: '미출석',
      summary: calc.summary, wish: calc.wish || '', data: calc.data,
      createdAt: now, updatedAt: now, checkedBy: '', checkedAt: '', attendedBy: '', attendedAt: ''
    };
    appendRow_('apps', app);
    (calc.details || []).forEach(function (d) {
      appendRow_('details', {
        appNo: appNo, eventId: ev.id, eventTitle: ev.title,
        role: d.role || '', name: d.name || '', gender: d.gender || '', birth: d.birth || '', school: d.school || '',
        rrn: d.rrn || '', phone: d.phone || '', extra: d.extra || '', note: d.note || ''
      });
    });
    return { appNo: appNo, eventTitle: ev.title, fee: app.fee, headcount: app.headcount, summary: app.summary, createdAt: now, paymentStatus: '미확인', phone: phone };
  },

  submitWaitlist: function (p) {
    var events = readRows_('events');
    var ev = events.filter(function (e) { return e.id === p.eventId; })[0];
    if (!ev) fail_('행사를 찾을 수 없습니다.', 'NOT_FOUND');
    if (ev.status === 'upcoming') fail_('아직 접수 기간이 아닙니다.', 'CLOSED');
    if (ev.status === 'archived') fail_('종료된 행사입니다.', 'CLOSED');
    if (ev.status === 'closed') fail_('접수가 마감되어 대기자 등록을 받지 않습니다.', 'CLOSED');
    var name = cleanStr_(p.name, 30);
    if (!name) fail_('성명을 입력해 주세요.', 'VALID');
    var phone = cleanStr_(p.phone, 20);
    if (!isValidPhone_(phone)) fail_('휴대폰 번호를 확인해 주세요.', 'VALID');
    var head = asInt_(p.headcount) || 1;
    if (head < 1 || head > 30) fail_('인원은 1명에서 30명까지 입력할 수 있습니다.', 'VALID');
    var waits = readRows_('waitlist');
    var now = nowStamp_();
    var waitNo = nextWaitNo_(waits, ev.id);
    appendRow_('waitlist', {
      waitNo: waitNo, eventId: ev.id, eventTitle: ev.title, name: name, phone: phone,
      headcount: head, memo: cleanStr_(p.memo, 200), status: '대기', createdAt: now, handledBy: '', handledAt: ''
    });
    return { waitNo: waitNo, eventTitle: ev.title, createdAt: now, headcount: head, name: name, phone: phone };
  },

  lookupApplications: function (p) {
    var name = cleanStr_(p.name, 30);
    var digits = onlyDigits_(p.phone);
    if (!name) fail_('이름을 입력해 주세요.', 'VALID');
    if (digits.length < 10) fail_('휴대폰 번호를 입력해 주세요.', 'VALID');
    var apps = readRows_('apps').filter(function (a) {
      return a.applicantName === name && onlyDigits_(a.phone) === digits;
    }).map(function (a) {
      return { appNo: a.appNo, eventId: a.eventId, eventTitle: a.eventTitle, type: a.type, headcount: a.headcount, fee: a.fee, paymentStatus: a.paymentStatus, attended: a.attended, summary: a.summary, createdAt: a.createdAt, depositDate: a.depositDate };
    }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
    var waits = readRows_('waitlist').filter(function (w) {
      return w.name === name && onlyDigits_(w.phone) === digits;
    }).map(function (w) {
      return { waitNo: w.waitNo, eventId: w.eventId, eventTitle: w.eventTitle, headcount: w.headcount, memo: w.memo, status: w.status, createdAt: w.createdAt };
    }).sort(function (a, b) { return String(b.createdAt).localeCompare(String(a.createdAt)); });
    return { applications: apps, waitlists: waits };
  },

  // ===== 로그인 =====

  login: function (p) {
    var id = cleanStr_(p.id, 30);
    var pw = String(p.password || '');
    var acc = findAccountRow_(id);
    if (!acc || !acc.active || String(acc.hash) !== hashPassword_(pw, acc.salt)) fail_('아이디 또는 비밀번호가 맞지 않습니다.', 'LOGIN');
    var token = createSession_(acc.id);
    acc.lastLogin = nowStamp_();
    updateRowByNumber_('accounts', acc.__row, acc);
    var out = { token: token, user: { id: acc.id, name: acc.name, role: acc.role } };
    if (p.includeAll) {
      var events = readRows_('events');
      var apps = readRows_('apps');
      var waits = readRows_('waitlist');
      var list = sortEvents_(events).map(function (ev) { return eventWithCounts_(ev, apps, waits); });
      var archives = [];
      getSS_().getSheets().forEach(function (sh) {
        var nm = sh.getName();
        if (nm.indexOf('보관_') !== 0) return;
        var last = sh.getLastRow();
        if (last < 2) return;
        var vals = sh.getRange(2, 1, last - 1, ARCHIVE_HEADERS_.length).getValues();
        var appCount = 0, detailCount = 0, waitCount = 0, at = '', eventId = '', eventTitle = '';
        vals.forEach(function (r) {
          if (!r[0]) return;
          if (!at || String(r[0]) > at) at = String(r[0]);
          if (!eventId) { eventId = String(r[1] || ''); eventTitle = String(r[2] || ''); }
          var gubun = String(r[3] || '');
          if (gubun === '신청') {
            appCount += 1;
            var parsed = parseJson_(r[12]);
            if (parsed && parsed.details) detailCount += parsed.details.length;
          } else if (gubun === '대기') {
            waitCount += 1;
          }
        });
        archives.push({ sheetName: nm, at: at, eventId: eventId, eventTitle: eventTitle, applications: appCount, details: detailCount, waitlist: waitCount });
      });
      out.adminData = {
        user: out.user,
        events: list,
        settings: readSettings_(),
        archives: archives,
        sheetUrl: getSS_().getUrl(),
        mode: 'live'
      };
      var wantId = cleanStr_(p.eventId, 40);
      var ev = wantId ? events.filter(function (e) { return e.id === wantId; })[0] : null;
      if (!ev) {
        var active = sortEvents_(events).filter(function (e) { return e.status !== 'archived'; })[0];
        ev = active || sortEvents_(events)[0] || null;
      }
      if (ev) {
        var isAdmin = acc.role === '관리자';
        var evApps = apps.filter(function (a) { return a.eventId === ev.id; }).map(stripRow_);
        var evDetails = readRows_('details').filter(function (d) { return d.eventId === ev.id; }).map(function (d) {
          var o = stripRow_(d);
          if (!isAdmin) delete o.rrn;
          return o;
        });
        var evWaits = waits.filter(function (w) { return w.eventId === ev.id; }).map(stripRow_);
        out.eventData = { event: eventWithCounts_(ev, apps, waits), applications: evApps, details: evDetails, waitlist: evWaits, archived: ev.status === 'archived' };
      }
    }
    return out;
  },

  logout: function (p) {
    var token = String(p.token || '').trim();
    if (token) CacheService.getScriptCache().remove(SESSION_PREFIX_ + token);
    return {};
  },

  // ===== 관리자·직원 =====

  getAdminData: function (p) {
    var acc = authorize_(p);
    var events = readRows_('events');
    var apps = readRows_('apps');
    var waits = readRows_('waitlist');
    var list = sortEvents_(events).map(function (ev) { return eventWithCounts_(ev, apps, waits); });

    var archives = [];
    var sheets = getSS_().getSheets();
    sheets.forEach(function (sh) {
      var nm = sh.getName();
      if (nm.indexOf('보관_') !== 0) return;
      var last = sh.getLastRow();
      if (last < 2) return;
      var vals = sh.getRange(2, 1, last - 1, ARCHIVE_HEADERS_.length).getValues();
      var appCount = 0, detailCount = 0, waitCount = 0, at = '', eventId = '', eventTitle = '';
      vals.forEach(function (r) {
        if (!r[0]) return;
        if (!at || String(r[0]) > at) at = String(r[0]);
        if (!eventId) { eventId = String(r[1] || ''); eventTitle = String(r[2] || ''); }
        var gubun = String(r[3] || '');
        if (gubun === '신청') {
          appCount += 1;
          var parsed = parseJson_(r[12]);
          if (parsed && parsed.details) detailCount += parsed.details.length;
        } else if (gubun === '대기') {
          waitCount += 1;
        }
      });
      archives.push({ sheetName: nm, at: at, eventId: eventId, eventTitle: eventTitle, applications: appCount, details: detailCount, waitlist: waitCount });
    });

    return {
      user: { id: acc.id, name: acc.name, role: acc.role },
      events: list,
      settings: readSettings_(),
      archives: archives,
      sheetUrl: getSS_().getUrl(),
      mode: 'live'
    };
  },

  getEventData: function (p) {
    var acc = authorize_(p);
    var isAdmin = acc.role === '관리자';
    var events = readRows_('events');
    var ev = events.filter(function (e) { return e.id === p.eventId; })[0];
    if (!ev) fail_('행사를 찾을 수 없습니다.', 'NOT_FOUND');
    var apps = readRows_('apps');
    var waits = readRows_('waitlist');
    var eventApps = apps.filter(function (a) { return a.eventId === ev.id; }).map(stripRow_);
    var eventDetails = readRows_('details').filter(function (d) { return d.eventId === ev.id; }).map(function (d) {
      var o = stripRow_(d);
      if (!isAdmin) delete o.rrn;
      return o;
    });
    var eventWaits = waits.filter(function (w) { return w.eventId === ev.id; }).map(stripRow_);
    return { event: eventWithCounts_(ev, apps, waits), applications: eventApps, details: eventDetails, waitlist: eventWaits, archived: ev.status === 'archived' };
  },

  setPaymentStatus: function (p) {
    var acc = authorize_(p);
    var st = String(p.status || '');
    if (['미확인', '입금확인', '취소·환불'].indexOf(st) === -1) fail_('바꿀 수 없는 입금 상태입니다.', 'VALID');
    var apps = readRows_('apps');
    var app = apps.filter(function (a) { return a.appNo === p.appNo && a.eventId === p.eventId; })[0];
    if (!app) fail_('신청 내역을 찾을 수 없습니다.', 'NOT_FOUND');
    var now = nowStamp_();
    app.paymentStatus = st;
    if (st === '입금확인') { app.checkedBy = acc.name; app.checkedAt = now; } else { app.checkedBy = ''; app.checkedAt = ''; }
    app.updatedAt = now;
    updateRowByNumber_('apps', app.__row, app);
    return { application: stripRow_(app) };
  },

  togglePayment: function (p) {
    authorize_(p);
    var apps = readRows_('apps');
    var app = apps.filter(function (a) { return a.appNo === p.appNo && a.eventId === p.eventId; })[0];
    if (!app) fail_('신청 내역을 찾을 수 없습니다.', 'NOT_FOUND');
    if (app.paymentStatus === '취소·환불') fail_('취소·환불된 신청입니다. 먼저 취소를 해제해 주세요.', 'VALID');
    return API_HANDLERS_.setPaymentStatus({ token: p.token, eventId: p.eventId, appNo: p.appNo, status: p.checked ? '입금확인' : '미확인' });
  },

  toggleAttend: function (p) {
    var acc = authorize_(p);
    var apps = readRows_('apps');
    var app = apps.filter(function (a) { return a.appNo === p.appNo && a.eventId === p.eventId; })[0];
    if (!app) fail_('신청 내역을 찾을 수 없습니다.', 'NOT_FOUND');
    var att = p.attended === '출석' ? '출석' : '미출석';
    var now = nowStamp_();
    app.attended = att;
    if (att === '출석') { app.attendedBy = acc.name; app.attendedAt = now; } else { app.attendedBy = ''; app.attendedAt = ''; }
    app.updatedAt = now;
    updateRowByNumber_('apps', app.__row, app);
    return { application: stripRow_(app) };
  },

  setWaitStatus: function (p) {
    var acc = authorize_(p);
    var st = String(p.status || '');
    if (['대기', '연락완료'].indexOf(st) === -1) fail_('바꿀 수 없는 대기 상태입니다.', 'VALID');
    var waits = readRows_('waitlist');
    var w = waits.filter(function (x) { return x.waitNo === p.waitNo && x.eventId === p.eventId; })[0];
    if (!w) fail_('대기자 내역을 찾을 수 없습니다.', 'NOT_FOUND');
    w.status = st;
    if (st === '연락완료') { w.handledBy = acc.name; w.handledAt = nowStamp_(); } else { w.handledBy = ''; w.handledAt = ''; }
    updateRowByNumber_('waitlist', w.__row, w);
    return { wait: stripRow_(w) };
  },

  saveEvent: function (p) {
    requireAdmin_(p);
    var events = readRows_('events');
    var raw = p.event || {};
    var existing = null;
    if (p.eventId) existing = events.filter(function (e) { return e.id === p.eventId; })[0] || null;
    if (!existing && raw.id) existing = events.filter(function (e) { return e.id === raw.id; })[0] || null;
    var ev = sanitizeEvent_(events, raw, existing);
    var now = nowStamp_();
    if (existing) {
      ev.createdAt = existing.createdAt;
      ev.rrnPurgedAt = existing.rrnPurgedAt || '';
      ev.updatedAt = now;
      updateRowByNumber_('events', existing.__row, ev);
    } else {
      ev.createdAt = now;
      ev.updatedAt = now;
      ev.rrnPurgedAt = '';
      appendRow_('events', ev);
    }
    return { event: eventWithCounts_(ev, readRows_('apps'), readRows_('waitlist')) };
  },

  saveSettings: function (p) {
    requireAdmin_(p);
    var s = p.settings || {};
    var temple = cleanStr_(s.templeName, 40);
    if (!temple) fail_('사찰명(기관명)을 입력해 주세요.', 'VALID');
    var next = {
      templeName: temple,
      defaultContact: cleanStr_(s.defaultContact, 60),
      listIntro: cleanStr_(s.listIntro, 400)
    };
    writeAllRows_('settings', [
      { key: 'templeName', value: next.templeName, desc: '사찰명(기관명)' },
      { key: 'defaultContact', value: next.defaultContact, desc: '기본 문의처' },
      { key: 'listIntro', value: next.listIntro, desc: '행사 목록 소개문' }
    ]);
    return { settings: next };
  },

  uploadPoster: function (p) {
    requireAdmin_(p);
    var du = String(p.dataUrl || '');
    var m = /^data:(image\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\s]+)$/i.exec(du);
    if (!m) fail_('이미지 파일만 올릴 수 있습니다. (PNG · JPG · GIF · WEBP · SVG)', 'VALID');
    var mime = m[1].toLowerCase();
    var bytes = Utilities.base64Decode(m[2].replace(/\s/g, ''));
    if (bytes.length > 5 * 1024 * 1024) fail_('이미지가 너무 큽니다. 5MB 이하로 줄여 주세요.', 'VALID');

    var folderName = POSTER_FOLDER_NAME_;
    var it = DriveApp.getFoldersByName(folderName);
    var folder = it.hasNext() ? it.next() : DriveApp.createFolder(folderName);
    var ext = mime === 'image/png' ? '.png' : mime === 'image/gif' ? '.gif' : mime === 'image/webp' ? '.webp' : mime === 'image/svg+xml' ? '.svg' : '.jpg';
    var base = cleanStr_(p.fileName || 'poster', 60).replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_') || 'poster';
    var fileName = base + '_' + Utilities.formatDate(new Date(), TZ_, 'yyyyMMdd_HHmmss') + ext;
    var file = folder.createFile(Utilities.newBlob(bytes, mime, fileName));
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    var id = file.getId();
    var url = 'https://drive.google.com/thumbnail?id=' + id + '&sz=1600';
    return { url: url, fileId: id, fileName: fileName, mode: 'drive' };
  },

  // ===== 계정 관리 =====

  listAccounts: function (p) {
    requireAdmin_(p);
    var order = { '관리자': 0, '직원': 1 };
    var list = readRows_('accounts').map(function (a) { return publicAccount_(a); }).sort(function (a, b) {
      var d = (order[a.role] || 9) - (order[b.role] || 9);
      if (d !== 0) return d;
      return String(a.id).localeCompare(String(b.id), 'ko');
    });
    return { accounts: list };
  },

  createAccount: function (p) {
    requireAdmin_(p);
    var id = cleanStr_(p.id, 20);
    if (!/^[A-Za-z0-9가-힣_-]{2,20}$/.test(id)) fail_('아이디는 2~20자의 영문·숫자·한글·밑줄·붙임표로 지어 주세요.', 'VALID');
    if (findAccountRow_(id)) fail_('이미 있는 아이디입니다.', 'VALID');
    var name = cleanStr_(p.name, 30);
    if (!name) fail_('이름을 입력해 주세요.', 'VALID');
    var role = p.role === '관리자' ? '관리자' : '직원';
    var pw = String(p.password || '');
    if (pw.length < 6) fail_('비밀번호는 6자 이상으로 정해 주세요.', 'VALID');
    var salt = newSalt_();
    var acc = { id: id, name: name, role: role, salt: salt, hash: hashPassword_(pw, salt), active: true, createdAt: nowStamp_(), lastLogin: '' };
    appendRow_('accounts', acc);
    return { account: publicAccount_(acc) };
  },

  updateAccount: function (p) {
    requireAdmin_(p);
    var acc = findAccountRow_(cleanStr_(p.id, 20));
    if (!acc) fail_('계정을 찾을 수 없습니다.', 'NOT_FOUND');
    var name = cleanStr_(p.name, 30);
    if (!name) fail_('이름을 입력해 주세요.', 'VALID');
    var role = p.role === '관리자' ? '관리자' : '직원';
    var activeAdmins = readRows_('accounts').filter(function (a) { return a.role === '관리자' && a.active; });
    if (acc.role === '관리자' && acc.active && role !== '관리자' && activeAdmins.length <= 1) fail_('마지막 관리자 계정은 역할을 바꿀 수 없습니다.', 'VALID');
    acc.name = name;
    acc.role = role;
    updateRowByNumber_('accounts', acc.__row, acc);
    return { account: publicAccount_(acc) };
  },

  resetPassword: function (p) {
    requireAdmin_(p);
    var acc = findAccountRow_(cleanStr_(p.id, 20));
    if (!acc) fail_('계정을 찾을 수 없습니다.', 'NOT_FOUND');
    var pw = String(p.newPassword || '');
    if (pw.length < 6) fail_('비밀번호는 6자 이상으로 정해 주세요.', 'VALID');
    acc.salt = newSalt_();
    acc.hash = hashPassword_(pw, acc.salt);
    updateRowByNumber_('accounts', acc.__row, acc);
    return {};
  },

  toggleAccount: function (p) {
    var me = requireAdmin_(p);
    var acc = findAccountRow_(cleanStr_(p.id, 20));
    if (!acc) fail_('계정을 찾을 수 없습니다.', 'NOT_FOUND');
    var active = !!p.active;
    if (acc.id === me.id && !active) fail_('본인 계정은 사용 중지할 수 없습니다.', 'VALID');
    var activeAdmins = readRows_('accounts').filter(function (a) { return a.role === '관리자' && a.active; });
    if (acc.role === '관리자' && acc.active && !active && activeAdmins.length <= 1) fail_('마지막 관리자 계정은 사용 중지할 수 없습니다.', 'VALID');
    acc.active = active;
    updateRowByNumber_('accounts', acc.__row, acc);
    return { account: publicAccount_(acc) };
  },

  changePassword: function (p) {
    var acc = authorize_(p);
    if (String(acc.hash) !== hashPassword_(String(p.currentPassword || ''), acc.salt)) fail_('현재 비밀번호가 맞지 않습니다.', 'VALID');
    var pw = String(p.newPassword || '');
    if (pw.length < 6) fail_('새 비밀번호는 6자 이상으로 정해 주세요.', 'VALID');
    acc.salt = newSalt_();
    acc.hash = hashPassword_(pw, acc.salt);
    updateRowByNumber_('accounts', acc.__row, acc);
    return {};
  },

  // ===== 개인정보·보관 (관리자) =====

  archiveEvent: function (p) {
    requireAdmin_(p);
    var events = readRows_('events');
    var ev = events.filter(function (e) { return e.id === p.eventId; })[0];
    if (!ev) fail_('행사를 찾을 수 없습니다.', 'NOT_FOUND');
    var apps = readRows_('apps');
    var details = readRows_('details');
    var waits = readRows_('waitlist');
    var myApps = apps.filter(function (a) { return a.eventId === ev.id; });
    var myDetails = details.filter(function (d) { return d.eventId === ev.id; });
    var myWaits = waits.filter(function (w) { return w.eventId === ev.id; });
    if (!myApps.length && !myDetails.length && !myWaits.length) fail_('보관할 자료가 없습니다.', 'VALID');

    var at = nowStamp_();
    var year = at.slice(0, 4);
    var sheetName = '보관_' + year;
    var sh = ensureSheet_(sheetName, ARCHIVE_HEADERS_);

    var rows = [];
    myApps.forEach(function (a) {
      var dets = myDetails.filter(function (d) { return d.appNo === a.appNo; }).map(stripRow_);
      rows.push([at, ev.id, ev.title, '신청', a.appNo, a.applicantName, a.phone, a.headcount, a.fee, a.paymentStatus, a.attended, a.summary, JSON.stringify({ application: stripRow_(a), details: dets })]);
    });
    myWaits.forEach(function (w) {
      rows.push([at, ev.id, ev.title, '대기', w.waitNo, w.name, w.phone, w.headcount, '', w.status, '', w.memo, '']);
    });
    if (rows.length) sh.getRange(sh.getLastRow() + 1, 1, rows.length, ARCHIVE_HEADERS_.length).setValues(rows);

    writeAllRows_('apps', apps.filter(function (a) { return a.eventId !== ev.id; }));
    writeAllRows_('details', details.filter(function (d) { return d.eventId !== ev.id; }));
    writeAllRows_('waitlist', waits.filter(function (w) { return w.eventId !== ev.id; }));
    ev.status = 'archived';
    ev.updatedAt = at;
    updateRowByNumber_('events', ev.__row, ev);

    return { sheetName: sheetName, year: year, applications: myApps.length, details: myDetails.length, waitlist: myWaits.length };
  },

  purgeRrn: function (p) {
    requireAdmin_(p);
    var events = readRows_('events');
    var ev = events.filter(function (e) { return e.id === p.eventId; })[0];
    if (!ev) fail_('행사를 찾을 수 없습니다.', 'NOT_FOUND');
    var details = readRows_('details');
    var cleared = 0;
    details.forEach(function (d) {
      if (d.eventId === ev.id && d.rrn) { d.rrn = ''; cleared += 1; }
    });
    if (!cleared) fail_('파기할 주민등록번호가 없습니다.', 'VALID');
    writeAllRows_('details', details);
    var at = nowStamp_();
    ev.rrnPurgedAt = at;
    ev.updatedAt = at;
    updateRowByNumber_('events', ev.__row, ev);
    return { cleared: cleared, purgedAt: at };
  }
};

// ---------------------------------------------------------------------------
// 라우터·진입점
// ---------------------------------------------------------------------------

function apiInternal_(action, payload) {
  var fn = API_HANDLERS_[action];
  if (typeof fn !== 'function') return { ok: false, code: 'ACTION', message: '알 수 없는 요청입니다. (' + action + ')' };
  var locked = LOCKED_ACTIONS_.indexOf(action) !== -1;
  var lock = null;
  try {
    if (locked) {
      lock = LockService.getScriptLock();
      lock.waitLock(20000);
    }
    var res = fn(payload || {});
    var out = { ok: true };
    if (res && typeof res === 'object') {
      Object.keys(res).forEach(function (k) { if (k !== 'ok') out[k] = res[k]; });
    }
    return out;
  } catch (err) {
    return { ok: false, code: (err && err.code) || 'ERR', message: (err && err.message) || '처리하지 못했습니다.' };
  } finally {
    if (lock) { try { lock.releaseLock(); } catch (e2) { /* 무시 */ } }
  }
}

/**
 * google.script.run 으로 화면(index.html)이 직접 부르는 진입점.
 *   google.script.run.withSuccessHandler(ok).withFailureHandler(fail).api(action, payload)
 * apiInternal_ 과 같은 화이트리스트·잠금(LockService)을 거치고,
 * 결과는 항상 { ok: true, ... } 또는 { ok: false, code, message } 모양의 순수 객체다.
 */
function api(action, payload) {
  return apiInternal_(String(action || ''), payload || {});
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * 웹 앱 첫 화면. index.html 한 파일 안에 신청 화면과 관리자 화면이 함께 들어 있다.
 *   · 주소만        → 신청 페이지
 *   · ?page=admin  → 관리자 화면
 *   · ?event=ID    → 그 행사 상세·신청 (관리자 화면에서는 그 행사를 골라서 연다)
 * Apps Script 화면은 iframe 안에서 열려 주소의 물음표 인자를 읽을 수 없으므로,
 * doGet 이 받은 값을 index.html 안의 window.TEH_BOOT 자리에 심어 보낸다.
 */
function doGet(e) {
  var params = (e && e.parameter) || {};
  var page = String(params.page || '').toLowerCase() === 'admin' ? 'admin' : '';
  var eventId = cleanStr_(params.event || '', 40);
  var execUrl = '';
  try { execUrl = ScriptApp.getService().getUrl() || ''; } catch (err) { execUrl = ''; }
  var boot = { page: page, eventId: eventId, execUrl: execUrl };

  var html = HtmlService.createHtmlOutputFromFile('index').getContent();
  html = html.replace('/*__TEH_BOOT_JSON__*/null', function () {
    return JSON.stringify(boot).replace(/</g, '\u003c');
  });
  return HtmlService.createHtmlOutput(html)
    .setTitle(page === 'admin' ? '사찰 행사 신청·관리' : '사찰 행사 신청')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** 예전 방식의 JSON 호출(POST text/plain { action:'api', args:[이름, payload] })도 그대로 받아 준다 */
function doPost(e) {
  try {
    var body = (e && e.postData && e.postData.contents) ? JSON.parse(e.postData.contents) : null;
    if (!body || body.action !== 'api' || !Array.isArray(body.args)) {
      return jsonOut_({ ok: false, code: 'BAD_REQUEST', message: '요청 형식이 올바르지 않습니다.' });
    }
    var action = String(body.args[0] || '');
    var payload = body.args[1] || {};
    return jsonOut_(apiInternal_(action, payload));
  } catch (err) {
    return jsonOut_({ ok: false, code: 'ERR', message: '요청을 읽지 못했습니다. ' + ((err && err.message) || '') });
  }
}

// ---------------------------------------------------------------------------
// 초기 설정 (편집기에서 한 번만 실행 — 다시 실행하면 입력한 자료가 모두 지워집니다)
// ---------------------------------------------------------------------------

function setupAll() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    setupAllInternal_();
    var msg = '설정 완료: 시트 6종과 예시 행사 4종, 신청 20건, 계정 11개를 만들었습니다.';
    console.log(msg);
    return msg;
  } finally {
    lock.releaseLock();
  }
}

function setupAllInternal_() {
  var ss = getSS_();

  // 1) 시트 6종 만들기(기존 내용 초기화)
  Object.keys(SHEET_DEFS_).forEach(function (key) {
    var def = SHEET_DEFS_[key];
    var sh = ss.getSheetByName(def.name);
    if (!sh) sh = ss.insertSheet(def.name);
    sh.clear();
    sh.getRange(1, 1, 1, def.headers.length).setValues([def.headers]).setFontWeight('bold').setBackground('#FAF0F2');
    sh.setFrozenRows(1);
    sh.setColumnWidth(1, 150);
  });

  // 2) 예시 자료 만들기
  var seed = buildSeed_();
  writeAllRows_('events', seed.events);
  writeAllRows_('apps', seed.applications);
  writeAllRows_('details', seed.details);
  writeAllRows_('waitlist', seed.waitlist);
  writeAllRows_('accounts', seed.accounts);
  writeAllRows_('settings', [
    { key: 'templeName', value: seed.settings.templeName, desc: '사찰명(기관명)' },
    { key: 'defaultContact', value: seed.settings.defaultContact, desc: '기본 문의처' },
    { key: 'listIntro', value: seed.settings.listIntro, desc: '행사 목록 소개문' }
  ]);
}

/** 테스트 신청 자료를 지우고 행사·계정은 그대로 둡니다. (실제 접수 전에 사용) */
function clearApplications() {
  writeAllRows_('apps', []);
  writeAllRows_('details', []);
  writeAllRows_('waitlist', []);
  var msg = '신청접수·세부명단·대기자명단을 비웠습니다. 행사목록·계정관리·설정은 그대로입니다.';
  console.log(msg);
  return msg;
}

// ---------------------------------------------------------------------------
// 예시 자료 (행사 4종 · 신청 20건 · 대기자 1건 · 계정 11개)
// ---------------------------------------------------------------------------

function posterUri_(lines) {
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(lines.join('\n'));
}

function posters_() {
  var summer = posterUri_([
    "<svg xmlns='http://www.w3.org/2000/svg' width='800' height='1000' viewBox='0 0 800 1000'>",
    "<rect width='800' height='1000' fill='#FAF0F2'/>",
    "<rect x='36' y='36' width='728' height='928' fill='none' stroke='#8F4A54' stroke-opacity='0.35' stroke-width='1.5'/>",
    "<text x='400' y='112' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='18' letter-spacing='7' fill='#8F4A54'>SUMMER DHARMA SCHOOL</text>",
    "<line x1='338' y1='140' x2='462' y2='140' stroke='#8F4A54' stroke-opacity='0.4' stroke-width='1.5'/>",
    "<text x='400' y='264' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='104' letter-spacing='-4' fill='#1F1A1B'>여름</text>",
    "<text x='400' y='372' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='104' letter-spacing='-4' fill='#1F1A1B'>불교학교</text>",
    "<circle cx='400' cy='556' r='128' fill='none' stroke='#8F4A54' stroke-opacity='0.45' stroke-width='1.5'/>",
    "<circle cx='400' cy='556' r='96' fill='none' stroke='#8F4A54' stroke-opacity='0.2' stroke-width='1.5'/>",
    "<g fill='none' stroke='#8F4A54' stroke-opacity='0.62' stroke-width='2' stroke-linejoin='round'>",
    "<path d='M400 628 C 373 598 373 544 400 508 C 427 544 427 598 400 628 Z'/>",
    "<path d='M400 628 C 354 612 327 572 327 530 C 367 539 392 580 400 628 Z'/>",
    "<path d='M400 628 C 446 612 473 572 473 530 C 433 539 408 580 400 628 Z'/>",
    "<path d='M400 630 C 362 628 323 604 303 574 C 338 571 381 592 400 630 Z'/>",
    "<path d='M400 630 C 438 628 477 604 497 574 C 462 571 419 592 400 630 Z'/>",
    "</g>",
    "<text x='400' y='752' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='40' letter-spacing='1' fill='#6E3540'>2027. 7. 24 — 7. 26</text>",
    "<text x='400' y='806' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='21' letter-spacing='2' fill='#4A4143'>○○사찰 교육관 · 대웅전</text>",
    "<line x1='290' y1='844' x2='510' y2='844' stroke='#1F1A1B' stroke-opacity='0.16' stroke-width='1'/>",
    "<text x='400' y='884' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='17' letter-spacing='3' fill='#7C6F72'>어린이 · 가족과 함께하는 이틀</text>",
    "<text x='400' y='930' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='12.5' letter-spacing='5' fill='#8F4A54'>APPLICATION OPEN</text>",
    "</svg>"
  ]);
  var temple = posterUri_([
    "<svg xmlns='http://www.w3.org/2000/svg' width='800' height='1000' viewBox='0 0 800 1000'>",
    "<rect width='800' height='1000' fill='#FCF5F6'/>",
    "<rect x='36' y='36' width='728' height='928' fill='none' stroke='#8F4A54' stroke-opacity='0.35' stroke-width='1.5'/>",
    "<text x='400' y='112' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='18' letter-spacing='7' fill='#8F4A54'>SPRING TEMPLE STAY</text>",
    "<line x1='338' y1='140' x2='462' y2='140' stroke='#8F4A54' stroke-opacity='0.4' stroke-width='1.5'/>",
    "<text x='400' y='262' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='96' letter-spacing='-3' fill='#1F1A1B'>봄, 잠시</text>",
    "<text x='400' y='368' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='96' letter-spacing='-3' fill='#1F1A1B'>머무는 마음</text>",
    "<circle cx='400' cy='562' r='126' fill='none' stroke='#8F4A54' stroke-opacity='0.45' stroke-width='1.5'/>",
    "<circle cx='400' cy='562' r='94' fill='none' stroke='#8F4A54' stroke-opacity='0.2' stroke-width='1.5'/>",
    "<g fill='none' stroke='#8F4A54' stroke-opacity='0.62' stroke-width='2' stroke-linejoin='round'>",
    "<path d='M316 636 L372 548 L414 606 L456 532 L496 636 Z'/>",
    "<circle cx='466' cy='486' r='15'/>",
    "<line x1='330' y1='648' x2='470' y2='648'/>",
    "</g>",
    "<text x='400' y='756' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='40' letter-spacing='1' fill='#6E3540'>2027. 4. 17 — 4. 18</text>",
    "<text x='400' y='808' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='21' letter-spacing='2' fill='#4A4143'>○○사찰 수련원 · 대웅전</text>",
    "<line x1='290' y1='846' x2='510' y2='846' stroke='#1F1A1B' stroke-opacity='0.16' stroke-width='1'/>",
    "<text x='400' y='886' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='17' letter-spacing='3' fill='#7C6F72'>하루의 고요, 하룻밤의 쉼</text>",
    "<text x='400' y='930' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='12.5' letter-spacing='5' fill='#8F4A54'>APPLICATION OPEN</text>",
    "</svg>"
  ]);
  var prayer = posterUri_([
    "<svg xmlns='http://www.w3.org/2000/svg' width='800' height='1000' viewBox='0 0 800 1000'>",
    "<rect width='800' height='1000' fill='#FAF0F2'/>",
    "<rect x='36' y='36' width='728' height='928' fill='none' stroke='#8F4A54' stroke-opacity='0.35' stroke-width='1.5'/>",
    "<text x='400' y='112' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='18' letter-spacing='6' fill='#8F4A54'>BAEKJUNG PRAYER · LANTERN</text>",
    "<line x1='338' y1='140' x2='462' y2='140' stroke='#8F4A54' stroke-opacity='0.4' stroke-width='1.5'/>",
    "<text x='400' y='262' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='100' letter-spacing='-3' fill='#1F1A1B'>백중 기도</text>",
    "<text x='400' y='370' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='100' letter-spacing='-3' fill='#1F1A1B'>연등 접수</text>",
    "<g fill='none' stroke='#8F4A54' stroke-width='1.6' stroke-opacity='0.62'>",
    "<line x1='236' y1='430' x2='564' y2='430' stroke-opacity='0.3'/>",
    "<line x1='400' y1='430' x2='400' y2='470'/>",
    "<rect x='356' y='470' width='88' height='118' rx='42'/>",
    "<line x1='400' y1='588' x2='400' y2='632'/>",
    "<line x1='384' y1='632' x2='416' y2='632'/>",
    "<line x1='296' y1='430' x2='296' y2='454'/>",
    "<rect x='264' y='454' width='64' height='88' rx='30'/>",
    "<line x1='296' y1='542' x2='296' y2='576'/>",
    "<line x1='504' y1='430' x2='504' y2='454'/>",
    "<rect x='472' y='454' width='64' height='88' rx='30'/>",
    "<line x1='504' y1='542' x2='504' y2='576'/>",
    "</g>",
    "<text x='400' y='752' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='40' letter-spacing='1' fill='#6E3540'>2027. 8. 1 — 8. 29</text>",
    "<text x='400' y='806' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='21' letter-spacing='2' fill='#4A4143'>○○사찰 대웅전 · 매주 일요일</text>",
    "<line x1='290' y1='844' x2='510' y2='844' stroke='#1F1A1B' stroke-opacity='0.16' stroke-width='1'/>",
    "<text x='400' y='884' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='17' letter-spacing='3' fill='#7C6F72'>동참 · 영가 · 가족 명단을 받습니다</text>",
    "<text x='400' y='930' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='12.5' letter-spacing='5' fill='#8F4A54'>APPLICATION OPEN</text>",
    "</svg>"
  ]);
  var bus = posterUri_([
    "<svg xmlns='http://www.w3.org/2000/svg' width='800' height='1000' viewBox='0 0 800 1000'>",
    "<rect width='800' height='1000' fill='#FCF5F6'/>",
    "<rect x='36' y='36' width='728' height='928' fill='none' stroke='#8F4A54' stroke-opacity='0.35' stroke-width='1.5'/>",
    "<text x='400' y='112' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='18' letter-spacing='7' fill='#8F4A54'>AUTUMN PILGRIMAGE</text>",
    "<line x1='338' y1='140' x2='462' y2='140' stroke='#8F4A54' stroke-opacity='0.4' stroke-width='1.5'/>",
    "<text x='400' y='262' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='104' letter-spacing='-4' fill='#1F1A1B'>가을</text>",
    "<text x='400' y='374' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='104' letter-spacing='-4' fill='#1F1A1B'>성지순례</text>",
    "<circle cx='400' cy='566' r='124' fill='none' stroke='#8F4A54' stroke-opacity='0.45' stroke-width='1.5'/>",
    "<circle cx='400' cy='566' r='92' fill='none' stroke='#8F4A54' stroke-opacity='0.2' stroke-width='1.5'/>",
    "<g fill='none' stroke='#8F4A54' stroke-opacity='0.62' stroke-width='2' stroke-linejoin='round'>",
    "<line x1='312' y1='624' x2='488' y2='624' stroke-dasharray='2 9'/>",
    "<circle cx='312' cy='624' r='9' fill='#8F4A54' stroke='none'/>",
    "<circle cx='488' cy='624' r='9'/>",
    "<rect x='360' y='538' width='80' height='44' rx='9'/>",
    "<line x1='360' y1='560' x2='440' y2='560'/>",
    "<circle cx='378' cy='586' r='8'/>",
    "<circle cx='422' cy='586' r='8'/>",
    "</g>",
    "<text x='400' y='756' text-anchor='middle' font-family='Noto Serif KR, Noto Serif CJK KR, serif' font-size='36' letter-spacing='0.5' fill='#6E3540'>2027. 10. 16 (토) 06:30</text>",
    "<text x='400' y='808' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='21' letter-spacing='2' fill='#4A4143'>○○사찰 출발 · 당일 순례</text>",
    "<line x1='290' y1='846' x2='510' y2='846' stroke='#1F1A1B' stroke-opacity='0.16' stroke-width='1'/>",
    "<text x='400' y='886' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='17' letter-spacing='3' fill='#7C6F72'>성지순례 · 방생 버스</text>",
    "<text x='400' y='930' text-anchor='middle' font-family='Noto Sans KR, sans-serif' font-size='12.5' letter-spacing='5' fill='#8F4A54'>APPLICATION OPEN</text>",
    "</svg>"
  ]);
  return { summer: summer, temple: temple, prayer: prayer, bus: bus };
}

function demoPhone_(seq) {
  var tail = ('000' + seq).slice(-4);
  return ['010', '0000', tail].join('-');
}
function demoRrn_(seq) {
  return '000000-' + String(1000000 + seq);
}

function buildSeed_() {
  var P = posters_();
  var seed = {
    settings: {
      templeName: '○○사찰',
      defaultContact: '사무실 02 000 0000',
      listIntro: '사찰에서 마련한 법회와 불교학교, 템플스테이, 성지순례 일정을 한곳에서 확인하고 신청하실 수 있습니다. 행사를 누르면 자세한 안내와 신청서가 열립니다.'
    },
    events: [
      {
        id: 'summer2027', title: '여름불교학교', type: 'family_kids',
        schedule: '2027. 7. 24(토) ~ 7. 26(월) · 2박 3일', place: '○○사찰 교육관 · 대웅전',
        capacity: 12, feeType: 'fixed', feeAmount: 20000, feeNote: '아동 1인당 20,000원 (보호자 동반 무료)', feeTiers: '',
        bankName: '국민은행', accountNumber: '000 0000 0000 00', accountHolder: '○○사찰',
        notice: '여름불교학교 신청을 받습니다. 정원은 12명(아동 기준)이며, 정원이 차면 대기자로 접수해 주세요. 입금 후 꼭 신청서를 제출해 주세요.',
        detail: '아이들이 부처님 이야기와 예절, 명상 놀이를 통해 마음 챙김을 배우는 2박 3일 여름불교학교입니다.\n\n- 대상: 초등학생 1~6학년\n- 일정: 2027년 7월 24일(토) 오전 9시 30분 ~ 7월 26일(월) 오후 2시\n- 장소: ○○사찰 교육관 · 대웅전\n- 준비물: 편한 복장, 여분 옷 2벌, 세면도구, 물병, 개인 상비약\n- 참가비: 아동 1인 20,000원 (보호자 동반 무료)\n\n문의는 사무실로 연락해 주세요.',
        supplies: '편한 복장, 여분 옷 2벌, 세면도구, 물병, 개인 상비약',
        contact: '사무실 02 000 0000', boardingPlaces: '', poster: P.summer, status: 'open',
        rrnPurgedAt: '', createdAt: '2026-12-10 09:00', updatedAt: '2026-12-10 09:00'
      },
      {
        id: 'temple2027', title: '봄 템플스테이', type: 'individual',
        schedule: '2027. 4. 17(토) ~ 4. 18(일) · 1박 2일', place: '○○사찰 수련원 · 대웅전',
        capacity: 20, feeType: 'donation', feeAmount: 0, feeNote: '자율보시금 (형편에 따라 보시해 주세요. 30,000원 이상 권장)', feeTiers: '',
        bankName: '국민은행', accountNumber: '000 0000 0000 00', accountHolder: '○○사찰',
        notice: '봄 템플스테이 참가자를 받습니다. 숙박은 1박 2일 또는 당일 참석 중에 고르실 수 있습니다. 당일 참석은 오전 9시 30분까지 오시면 됩니다.',
        detail: '도심을 잠시 벗어나 절에서 하루를 머무는 봄 템플스테이입니다.\n\n- 일정: 2027년 4월 17일(토) 오전 10시 ~ 4월 18일(일) 오전 11시\n- 장소: ○○사찰 수련원\n- 프로그램: 108배, 참선, 사찰 예절, 스님과의 차담\n- 준비물: 편한 복장, 세면도구\n- 참가비: 자율보시금 (정해진 금액은 없습니다. 형편에 따라 보시해 주세요.)',
        supplies: '편한 복장, 세면도구, 개인 상비약',
        contact: '사무실 02 000 0000', boardingPlaces: '', poster: P.temple, status: 'open',
        rrnPurgedAt: '', createdAt: '2026-12-10 09:10', updatedAt: '2026-12-10 09:10'
      },
      {
        id: 'prayer2027', title: '백중 기도 · 연등 접수', type: 'prayer',
        schedule: '2027. 8. 1(일) ~ 8. 29(일) · 매주 일요일', place: '○○사찰 대웅전',
        capacity: 200, feeType: 'tiered', feeAmount: 0, feeNote: '동참 1인 30,000원 · 영가 1위 50,000원 · 가족 1인 10,000원', feeTiers: '동참:30000\n영가:50000\n가족:10000',
        bankName: '국민은행', accountNumber: '000 0000 0000 00', accountHolder: '○○사찰',
        notice: '백중 기도와 연등 접수를 함께 받습니다. 명단에 올릴 이름(동참·영가·가족)을 정확히 적어 주세요. 접수 마감은 8월 29일입니다.',
        detail: '백중(음력 7월 15일)을 맞아 조상 영가를 천도하고 가족의 안녕을 비는 기도를 올립니다.\n\n- 기간: 2027년 8월 1일 ~ 8월 29일 매주 일요일 오전 10시\n- 장소: ○○사찰 대웅전\n- 참가비: 동참 1인 30,000원 / 영가 1위 50,000원 / 가족 1인 10,000원\n- 명단은 접수 후 수정이 어려우니 성함을 바르게 적어 주세요. 영가는 성함 앞에 "故"를 붙이셔도 됩니다.',
        supplies: '',
        contact: '사무실 02 000 0000', boardingPlaces: '', poster: P.prayer, status: 'open',
        rrnPurgedAt: '', createdAt: '2026-12-10 09:20', updatedAt: '2026-12-10 09:20'
      },
      {
        id: 'bus2027', title: '가을 성지순례 버스', type: 'bus',
        schedule: '2027. 10. 16(토) 06:30 출발 · 당일', place: '○○사찰 출발 · 성지 일대',
        capacity: 40, feeType: 'fixed', feeAmount: 15000, feeNote: '1인 15,000원 (차량비 · 중식 포함)', feeTiers: '',
        bankName: '국민은행', accountNumber: '000 0000 0000 00', accountHolder: '○○사찰',
        notice: '가을 성지순례 버스 탑승자를 받습니다. 탑승 장소를 꼭 골라 주세요. 출발 10분 전까지 도착해 주시기 바랍니다.',
        detail: '가을 날씨에 오래된 사찰과 성지를 하루 동안 둘러보는 버스 순례입니다.\n\n- 일정: 2027년 10월 16일(토) 오전 6시 30분 사찰 정문 출발 ~ 오후 6시경 도착\n- 탑승 장소: 사찰 정문 / 잠실역 8번 출구 / 광화문역 5번 출구\n- 참가비: 1인 15,000원 (차량비 · 중식 포함)\n- 준비물: 편한 신발, 물, 우산, 상비약',
        supplies: '편한 신발, 물, 우산, 상비약',
        contact: '사무실 02 000 0000', boardingPlaces: '사찰 정문, 잠실역 8번 출구, 광화문역 5번 출구',
        poster: P.bus, status: 'open',
        rrnPurgedAt: '', createdAt: '2026-12-10 09:30', updatedAt: '2026-12-10 09:30'
      }
    ],
    applications: [],
    details: [],
    waitlist: [],
    accounts: []
  };

  var phoneSeq = 0, rrnSeq = 0;
  function nextPhone() { phoneSeq += 1; return demoPhone_(phoneSeq); }
  function nextRrn() { rrnSeq += 1; return demoRrn_(rrnSeq); }
  function eventTitle(id) {
    for (var i = 0; i < seed.events.length; i++) if (seed.events[i].id === id) return seed.events[i].title;
    return '';
  }
  function addApp(o) { seed.applications.push(o); }
  function addDetail(appNo, eventId, o) {
    seed.details.push({
      appNo: appNo, eventId: eventId, eventTitle: eventTitle(eventId),
      role: o.role || '', name: o.name || '', gender: o.gender || '', birth: o.birth || '', school: o.school || '',
      rrn: o.rrn || '', phone: o.phone || '', extra: o.extra || '', note: o.note || ''
    });
  }

  // ----- 1. 여름불교학교 (5건) -----
  var summerSpecs = [
    { name: '김보리', children: [{ name: '김하늘', gender: '여', birth: '2018-05-03', school: '○○초등학교 3학년' }, { name: '김바다', gender: '남', birth: '2020-01-12', school: '○○초등학교 1학년' }], depositor: '김보리', depositDate: '2026-12-15', payment: '입금확인', attended: '출석', created: '2026-12-15 10:12', checkedAt: '2026-12-15 11:02', attAt: '2026-12-17 09:10' },
    { name: '박정순', children: [{ name: '박서준', gender: '남', birth: '2016-09-21', school: '△△초등학교 5학년' }, { name: '박서연', gender: '여', birth: '2019-03-08', school: '△△초등학교 2학년' }], depositor: '박정순', depositDate: '2026-12-16', payment: '입금확인', attended: '미출석', created: '2026-12-16 09:30', checkedAt: '2026-12-16 10:05', attAt: '' },
    { name: '정미경', children: [{ name: '정도윤', gender: '남', birth: '2017-11-02', school: '□□초등학교 4학년' }], depositor: '정미경', depositDate: '2026-12-17', payment: '입금확인', attended: '출석', created: '2026-12-17 13:40', checkedAt: '2026-12-17 14:20', attAt: '2026-12-17 09:15' },
    { name: '최은영', children: [{ name: '최지우', gender: '여', birth: '2015-06-15', school: '□□초등학교 6학년' }, { name: '최시우', gender: '남', birth: '2018-08-27', school: '□□초등학교 3학년' }, { name: '최하윤', gender: '여', birth: '2021-02-19', school: '□□초등학교 1학년' }], depositor: '최은영', depositDate: '2026-12-18', payment: '입금확인', attended: '미출석', created: '2026-12-18 08:55', checkedAt: '2026-12-18 09:40', attAt: '' },
    { name: '한소망', children: [{ name: '한가온', gender: '남', birth: '2019-07-07', school: '○○초등학교 2학년' }], depositor: '한소망', depositDate: '2026-12-19', payment: '미확인', attended: '미출석', created: '2026-12-19 09:10', checkedAt: '', attAt: '' }
  ];
  summerSpecs.forEach(function (sp, i) {
    var appNo = 'SUMMER2027-' + pad3_(i + 1);
    var phone = nextPhone();
    var kids = sp.children.map(function (c) { return { name: c.name, gender: c.gender, birth: c.birth, school: c.school, rrn: nextRrn() }; });
    addApp({
      appNo: appNo, eventId: 'summer2027', eventTitle: eventTitle('summer2027'), type: 'family_kids',
      applicantName: sp.name, phone: phone, depositor: sp.depositor, depositDate: sp.depositDate,
      headcount: kids.length, fee: 20000 * kids.length, paymentStatus: sp.payment, attended: sp.attended,
      summary: '자녀 ' + kids[0].name + (kids.length > 1 ? ' 외 ' + (kids.length - 1) + '명' : ''),
      wish: '', data: { children: kids.map(function (k) { return { name: k.name, gender: k.gender, birth: k.birth, school: k.school }; }) },
      createdAt: sp.created, updatedAt: sp.created,
      checkedBy: sp.checkedAt ? '관리자' : '', checkedAt: sp.checkedAt,
      attendedBy: sp.attAt ? '관리자' : '', attendedAt: sp.attAt
    });
    kids.forEach(function (k) {
      addDetail(appNo, 'summer2027', { role: '아동', name: k.name, gender: k.gender, birth: k.birth, school: k.school, rrn: k.rrn, extra: '보호자 ' + sp.name });
    });
  });

  // ----- 2. 봄 템플스테이 (5건) -----
  var templeSpecs = [
    { name: '윤서진', gender: '여', dharma: '정안', birth: '1978-04-12', stay: '1박 2일', hope: '처음 참여합니다. 차담 시간을 기대합니다.', amount: 50000, depositor: '윤서진', depositDate: '2026-12-12', payment: '입금확인', attended: '출석', created: '2026-12-12 11:20', checkedAt: '2026-12-12 13:10', attAt: '2026-12-17 09:20' },
    { name: '강도현', gender: '남', dharma: '보현', birth: '1969-11-30', stay: '당일 참석', hope: '오전 참선만 참여하고 점심 후 귀가하겠습니다.', amount: 30000, depositor: '강도현', depositDate: '2026-12-14', payment: '입금확인', attended: '미출석', created: '2026-12-14 15:02', checkedAt: '2026-12-14 16:00', attAt: '' },
    { name: '임하늘', gender: '여', dharma: '묘연', birth: '1985-08-05', stay: '1박 2일', hope: '조용한 방을 원합니다.', amount: 100000, depositor: '임하늘', depositDate: '2026-12-15', payment: '입금확인', attended: '미출석', created: '2026-12-15 10:05', checkedAt: '2026-12-15 11:30', attAt: '' },
    { name: '오승민', gender: '남', dharma: '자현', birth: '1992-02-17', stay: '1박 2일', hope: '일정이 생겨 취소합니다. 다음에 참여하겠습니다.', amount: 50000, depositor: '오승민', depositDate: '2026-12-17', payment: '취소·환불', attended: '미출석', created: '2026-12-17 10:45', checkedAt: '', attAt: '' },
    { name: '서유진', gender: '여', dharma: '혜원', birth: '1988-06-28', stay: '당일 참석', hope: '', amount: 20000, depositor: '서유진', depositDate: '2026-12-19', payment: '미확인', attended: '미출석', created: '2026-12-19 08:20', checkedAt: '', attAt: '' }
  ];
  templeSpecs.forEach(function (sp, i) {
    var appNo = 'TEMPLE2027-' + pad3_(i + 1);
    var phone = nextPhone();
    addApp({
      appNo: appNo, eventId: 'temple2027', eventTitle: eventTitle('temple2027'), type: 'individual',
      applicantName: sp.name, phone: phone, depositor: sp.depositor, depositDate: sp.depositDate,
      headcount: 1, fee: sp.amount, paymentStatus: sp.payment, attended: sp.attended,
      summary: '법명 ' + sp.dharma + ' · ' + sp.stay, wish: sp.hope,
      data: { gender: sp.gender, dharmaName: sp.dharma, birth: sp.birth, stayType: sp.stay, hope: sp.hope },
      createdAt: sp.created, updatedAt: sp.created,
      checkedBy: sp.checkedAt ? '관리자' : '', checkedAt: sp.checkedAt,
      attendedBy: sp.attAt ? '관리자' : '', attendedAt: sp.attAt
    });
    addDetail(appNo, 'temple2027', { role: '신청자', name: sp.name, gender: sp.gender, birth: sp.birth, extra: '법명 ' + sp.dharma + ' · ' + sp.stay, phone: phone, note: sp.hope });
  });

  // ----- 3. 백중 기도 · 연등 접수 (5건) -----
  var prayerSpecs = [
    { name: '이길순', entries: [{ kind: '동참', name: '이길순', relation: '본인' }, { kind: '영가', name: '故 이만복', relation: '아버지' }, { kind: '가족', name: '이수진', relation: '딸' }], wish: '선친의 극락왕생과 가족의 건강을 빕니다.', depositor: '이길순', depositDate: '2026-12-13', payment: '입금확인', attended: '출석', created: '2026-12-13 09:40', checkedAt: '2026-12-13 10:30', attAt: '2026-12-19 09:05' },
    { name: '조명자', entries: [{ kind: '영가', name: '故 조성구', relation: '남편' }], wish: '남편의 명복을 빕니다.', depositor: '조명자', depositDate: '2026-12-15', payment: '입금확인', attended: '출석', created: '2026-12-15 14:10', checkedAt: '2026-12-15 15:00', attAt: '2026-12-19 09:06' },
    { name: '신옥분', entries: [{ kind: '동참', name: '신옥분', relation: '본인' }, { kind: '동참', name: '신명희', relation: '딸' }, { kind: '영가', name: '故 신판석', relation: '아버지' }], wish: '온 가족이 두루 평안하기를 빕니다.', depositor: '신옥분', depositDate: '2026-12-16', payment: '입금확인', attended: '미출석', created: '2026-12-16 16:25', checkedAt: '2026-12-16 17:10', attAt: '' },
    { name: '권말순', entries: [{ kind: '가족', name: '권말순', relation: '본인' }, { kind: '가족', name: '권도영', relation: '아들' }, { kind: '가족', name: '권도윤', relation: '손자' }], wish: '', depositor: '권말순', depositDate: '2026-12-18', payment: '입금확인', attended: '미출석', created: '2026-12-18 10:05', checkedAt: '2026-12-18 11:00', attAt: '' },
    { name: '배정희', entries: [{ kind: '영가', name: '故 배성호', relation: '아버지' }, { kind: '영가', name: '故 김순덕', relation: '어머니' }], wish: '두 분의 극락왕생을 빕니다.', depositor: '배정희', depositDate: '2026-12-19', payment: '미확인', attended: '미출석', created: '2026-12-19 11:30', checkedAt: '', attAt: '' }
  ];
  var tierMap = { '동참': 30000, '영가': 50000, '가족': 10000 };
  prayerSpecs.forEach(function (sp, i) {
    var appNo = 'PRAYER2027-' + pad3_(i + 1);
    var phone = nextPhone();
    var counts = { '동참': 0, '영가': 0, '가족': 0 };
    var fee = 0;
    sp.entries.forEach(function (en) { counts[en.kind] += 1; fee += tierMap[en.kind] || 0; });
    var parts = [];
    ['동참', '영가', '가족'].forEach(function (k) { if (counts[k]) parts.push(k + ' ' + counts[k]); });
    addApp({
      appNo: appNo, eventId: 'prayer2027', eventTitle: eventTitle('prayer2027'), type: 'prayer',
      applicantName: sp.name, phone: phone, depositor: sp.depositor, depositDate: sp.depositDate,
      headcount: sp.entries.length, fee: fee, paymentStatus: sp.payment, attended: sp.attended,
      summary: parts.join(' · '), wish: sp.wish, data: { entries: sp.entries },
      createdAt: sp.created, updatedAt: sp.created,
      checkedBy: sp.checkedAt ? '관리자' : '', checkedAt: sp.checkedAt,
      attendedBy: sp.attAt ? '관리자' : '', attendedAt: sp.attAt
    });
    sp.entries.forEach(function (en) {
      addDetail(appNo, 'prayer2027', { role: en.kind, name: en.name, extra: en.relation });
    });
  });

  // ----- 4. 가을 성지순례 버스 (5건) -----
  var busSpecs = [
    { name: '황인수', place: '사찰 정문', comp: 1, depositor: '황인수', depositDate: '2026-12-14', payment: '입금확인', attended: '미출석', created: '2026-12-14 08:30', checkedAt: '2026-12-14 09:10', attAt: '' },
    { name: '문선영', place: '잠실역 8번 출구', comp: 0, depositor: '문선영', depositDate: '2026-12-16', payment: '입금확인', attended: '미출석', created: '2026-12-16 12:15', checkedAt: '2026-12-16 13:00', attAt: '' },
    { name: '유재호', place: '광화문역 5번 출구', comp: 2, depositor: '유재호', depositDate: '2026-12-17', payment: '입금확인', attended: '미출석', created: '2026-12-17 09:50', checkedAt: '2026-12-17 10:35', attAt: '' },
    { name: '남기순', place: '사찰 정문', comp: 1, depositor: '남기순', depositDate: '2026-12-18', payment: '미확인', attended: '미출석', created: '2026-12-18 15:20', checkedAt: '', attAt: '' },
    { name: '백미숙', place: '잠실역 8번 출구', comp: 0, depositor: '백미숙', depositDate: '2026-12-19', payment: '미확인', attended: '미출석', created: '2026-12-19 13:05', checkedAt: '', attAt: '' }
  ];
  busSpecs.forEach(function (sp, i) {
    var appNo = 'BUS2027-' + pad3_(i + 1);
    var phone = nextPhone();
    var people = 1 + sp.comp;
    addApp({
      appNo: appNo, eventId: 'bus2027', eventTitle: eventTitle('bus2027'), type: 'bus',
      applicantName: sp.name, phone: phone, depositor: sp.depositor, depositDate: sp.depositDate,
      headcount: people, fee: 15000 * people, paymentStatus: sp.payment, attended: sp.attended,
      summary: sp.place + ' · 동행 ' + sp.comp + '명', wish: '',
      data: { boardingPlace: sp.place, companions: sp.comp, busPeople: people },
      createdAt: sp.created, updatedAt: sp.created,
      checkedBy: sp.checkedAt ? '관리자' : '', checkedAt: sp.checkedAt,
      attendedBy: sp.attAt ? '관리자' : '', attendedAt: sp.attAt
    });
    addDetail(appNo, 'bus2027', { role: '신청자', name: sp.name, phone: phone, extra: '탑승지 ' + sp.place + ' · 동행 ' + sp.comp + '명 · 버스 인원 ' + people + '명' });
  });

  // ----- 대기자 1건 (여름불교학교) -----
  seed.waitlist.push({
    waitNo: 'SUMMER2027-W01', eventId: 'summer2027', eventTitle: eventTitle('summer2027'),
    name: '노유진', phone: nextPhone(), headcount: 2,
    memo: '자녀 2명(7세, 9세) · 자리가 나면 연락 부탁드립니다.', status: '대기',
    createdAt: '2026-12-18 17:20', handledBy: '', handledAt: ''
  });

  // ----- 계정 11개 (admin, 직원1~직원10 / 초기 비밀번호 temple1234, 소금값 + SHA-256 해시) -----
  function mkAccount(id, name, role) {
    var salt = newSalt_();
    return { id: id, name: name, role: role, salt: salt, hash: hashPassword_('temple1234', salt), active: true, createdAt: '2026-12-10 08:30', lastLogin: '' };
  }
  seed.accounts.push(mkAccount('admin', '관리자', '관리자'));
  for (var n = 1; n <= 10; n++) seed.accounts.push(mkAccount('직원' + n, '직원' + n, '직원'));

  return seed;
}
