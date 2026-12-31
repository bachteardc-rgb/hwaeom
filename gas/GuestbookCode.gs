/**
 * 화엄세계 서버 — 방문록 + 관리자 컨트롤 타워 + 감사 로그·방문 통계 (Google Apps Script)
 *
 * 기존 방문록 동작은 그대로 유지합니다.
 *   GET  /exec                    → { ok, entries: [{name, org, msg, date}] }
 *   POST 본문 { name, org, msg }  → 방문록 한 줄 저장
 *
 * 컨트롤 타워 확장
 *   GET  /exec?action=config      → { ok, masterHash, locks, activeQrs, revokedIds, updatedAt }
 *   POST 본문 { action: '...', ... }  (action 이 있을 때만 아래 분기)
 *     verifyAdmin      { adminHash }
 *     listQrs          { adminHash }
 *     listLogs         { adminHash }          → 감사 로그 최근 200건 + 페이지별 방문 통계
 *     saveLocks        { adminHash, locks }
 *     changeMasterCode { adminHash, newMasterHash }
 *     changeAdminCode  { adminHash, newAdminHash }
 *     createQr         { adminHash, id, name, day, passHash, items, url }
 *     deleteQr         { adminHash, id }
 *     trackView        { page }               → 공개(관리자 인증 없음) 페이지 조회 1회 기록
 *
 * 보안 원칙: 비밀번호 원문은 어디에도 저장하지 않고 SHA-256 해시(64자 hex)만 저장·비교한다.
 * admin_hash 는 공개 응답(?action=config)에 절대 넣지 않는다.
 * 감사 로그·방문 통계에는 비밀번호·해시·IP·이메일·이름 등 개인정보를 남기지 않는다.
 */

var SPREADSHEET_ID = '1zVJdJaoRoRk_oIwZWH3rWWPwSdlBuNHL3PYL-AhMe3M';
var SHEET_NAME = '시트1';
var MAX_ENTRIES = 50;

var SETTINGS_SHEET = '설정';
var QR_SHEET = '수업QR';
var LOG_SHEET = '로그';
var VIEW_SHEET = '방문통계';
var SETTINGS_HEADERS = ['key', 'value', 'updated_at'];
var QR_HEADERS = ['id', 'name', 'day', 'pass_hash', 'items', 'url', 'created_at', 'deleted_at', 'status'];
var LOG_HEADERS = ['시각', '구분', '대상', '요약', '결과'];
var VIEW_HEADERS = ['날짜', '페이지', '횟수', '수정시각'];
var VIEW_PAGE_RE = /^[a-z0-9_-]{1,40}$/;

/* 기존 공통 진입 코드의 SHA-256 해시. 관리자 비밀번호의 초기값도 같다. */
var DEFAULT_MASTER_HASH = 'bdd8a9344453fa829b30a64c89956fe9af84d811eefb309f58796c43c2e6ff6d';
var HEX64 = /^[0-9a-f]{64}$/;
var LOCK_KEYS = ['temple', 'index', 'media', 'journey', 'dalmuri', 'apps', 'guestbook', 'slides', 'manual', 'monk', 'general', 'dongguk', 'monk-training'];
var DEFAULT_LOCKS = {
  temple: false, index: false, media: false, journey: false, dalmuri: false,
  apps: true, guestbook: false,
  slides: true, manual: true, monk: true, general: true, dongguk: true,
  'monk-training': false
};

/* ───────────────────────── 방문록 (기존 동작 유지) ───────────────────────── */

function doGet(e) {
  var action = e && e.parameter && e.parameter.action;
  if (action === 'config') {
    try {
      var c = readConfig_();
      return json_({
        ok: true,
        masterHash: c.master_hash,
        locks: c.locks,
        activeQrs: c.activeQrs,
        revokedIds: c.revokedIds,
        updatedAt: c.updated_at
      });
    } catch (err) {
      return json_({ ok: false, message: '설정을 불러오지 못했습니다.' });
    }
  }
  try {
    var sheet = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SHEET_NAME);
    var rows = sheet.getDataRange().getValues();
    var entries = [];
    for (var i = 1; i < rows.length; i++) {
      var name = String(rows[i][1] || '').trim();
      var org = String(rows[i][2] || '').trim();
      var msg = String(rows[i][3] || '').trim();
      var date = String(rows[i][4] || '').trim();
      if (name && msg) {
        entries.push({ name: name, org: org, msg: msg, date: date });
      }
    }
    if (entries.length > MAX_ENTRIES) {
      entries = entries.slice(entries.length - MAX_ENTRIES);
    }
    return json_({ ok: true, entries: entries });
  } catch (err) {
    return json_({ ok: false, message: '방문록을 불러오지 못했습니다.' });
  }
}

function doPost(e) {
  var d = null;
  try {
    d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    d = null;
  }
  /* 방문 통계는 공개·가벼운 요청이라 본 잠금(10초)을 잡지 않고 짧은 잠금으로 따로 처리한다 */
  if (d && d.action === 'trackView') {
    return handleTrackView_(d);
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return json_({ ok: false, message: '잠시 후 다시 시도해 주세요.' });
  }
  try {
    if (!d || typeof d !== 'object') {
      return json_({ ok: false, message: '저장에 실패했습니다.' });
    }
    if (d.action) {
      return handleAction_(d);
    }
    var name = clean_(d.name).slice(0, 30);
    var org = clean_(d.org).slice(0, 60);
    var msg = clean_(d.msg).slice(0, 300);
    if (!name || !msg) {
      return json_({ ok: false, message: '이름과 한 줄을 모두 적어 주세요.' });
    }
    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    var sheet = ss.getSheetByName(SHEET_NAME);
    var now = new Date();
    var stamp = Utilities.formatDate(now, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
    var dStr = Utilities.formatDate(now, 'Asia/Seoul', 'yyyy.MM.dd');
    sheet.appendRow([safeCell_(stamp), safeCell_(name), safeCell_(org), safeCell_(msg), safeCell_(dStr)]);
    appendLog_(ss, '방문록', SHEET_NAME, '새 글 등록 (본문 ' + msg.length + '자)', '성공');
    return json_({ ok: true, entry: { name: name, org: org, msg: msg, date: dStr } });
  } catch (err) {
    return json_({ ok: false, message: '저장에 실패했습니다.' });
  } finally {
    lock.releaseLock();
  }
}

/* ───────────────────────── 방문 통계 (공개) ───────────────────────── */

function handleTrackView_(d) {
  var page = String((d && d.page) || '').trim().toLowerCase();
  if (!VIEW_PAGE_RE.test(page) || page === 'control') {
    return json_({ ok: false, skipped: true });
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) {
    return json_({ ok: false, skipped: true });
  }
  try {
    var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
    var sh = ensureSheets_(ss).view;
    var today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
    var lastRow = sh.getLastRow();
    var rows = lastRow > 1 ? sh.getRange(2, 1, lastRow - 1, 4).getValues() : [];
    for (var i = 0; i < rows.length; i++) {
      if (dateText_(rows[i][0]) === today && String(rows[i][1] || '').trim() === page) {
        var n = Number(rows[i][2]) || 0;
        sh.getRange(i + 2, 3).setValue(n + 1);
        sh.getRange(i + 2, 4).setValue(stamp_());
        return json_({ ok: true });
      }
    }
    sh.appendRow([textCell_(today), safeCell_(page), 1, stamp_()]);
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, skipped: true });
  } finally {
    lock.releaseLock();
  }
}

/* ───────────────────────── 컨트롤 타워 동작 ───────────────────────── */

function handleAction_(d) {
  var action = String(d.action || '');
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var s = readSettings_(ss);

  if (action === 'verifyAdmin') {
    var okAdmin = isAdmin_(d, s);
    appendLog_(ss, '로그인', '관리자 모드', '관리자 인증 확인', okAdmin ? '성공' : '실패');
    return json_({ ok: okAdmin });
  }
  if (!isAdmin_(d, s)) {
    return json_({ ok: false, code: 'unauthorized', message: '관리자 비밀번호가 맞지 않습니다.' });
  }

  if (action === 'listLogs') {
    return handleListLogs_(ss, s);
  }

  if (action === 'listQrs') {
    return json_({ ok: true, qrs: readQrs_(ss, true), locks: s.locks, updatedAt: s.updated_at });
  }

  if (action === 'saveLocks') {
    if (!d.locks || typeof d.locks !== 'object' || Array.isArray(d.locks)) {
      appendLog_(ss, '설정변경', '탭 잠금', '잘못된 요청 형식', '실패');
      return json_({ ok: false, message: '잠금 설정 형식이 올바르지 않습니다.' });
    }
    var out = {};
    for (var i = 0; i < LOCK_KEYS.length; i++) {
      var k = LOCK_KEYS[i];
      if (typeof d.locks[k] !== 'boolean') {
        appendLog_(ss, '설정변경', '탭 잠금', '잘못된 값: ' + k, '실패');
        return json_({ ok: false, message: '잠금 설정 값이 올바르지 않습니다: ' + k });
      }
      out[k] = d.locks[k];
    }
    var changes = [];
    for (var ci = 0; ci < LOCK_KEYS.length; ci++) {
      var ck = LOCK_KEYS[ci];
      if (!!s.locks[ck] !== !!out[ck]) {
        changes.push(ck + ':' + (s.locks[ck] ? 'ON' : 'OFF') + '→' + (out[ck] ? 'ON' : 'OFF'));
      }
    }
    s.locks = out;
    writeSettings_(ensureSheets_(ss).settings, s);
    appendLog_(ss, '설정변경', '탭 잠금', changes.length ? changes.join(', ') : '변경 없음', '성공');
    return json_({ ok: true, locks: out, updatedAt: s.updated_at });
  }

  if (action === 'changeMasterCode') {
    var nm = String(d.newMasterHash || '').toLowerCase();
    if (!HEX64.test(nm)) {
      appendLog_(ss, '설정변경', '공통 진입 코드', '형식이 올바르지 않은 해시', '실패');
      return json_({ ok: false, message: '새 진입 코드 해시 형식이 올바르지 않습니다.' });
    }
    s.master_hash = nm;
    writeSettings_(ensureSheets_(ss).settings, s);
    appendLog_(ss, '설정변경', '공통 진입 코드', '공통 진입 코드 해시 변경', '성공');
    return json_({ ok: true, updatedAt: s.updated_at });
  }

  if (action === 'changeAdminCode') {
    var na = String(d.newAdminHash || '').toLowerCase();
    if (!HEX64.test(na)) {
      appendLog_(ss, '설정변경', '관리자 비밀번호', '형식이 올바르지 않은 해시', '실패');
      return json_({ ok: false, message: '새 관리자 비밀번호 해시 형식이 올바르지 않습니다.' });
    }
    s.admin_hash = na;
    writeSettings_(ensureSheets_(ss).settings, s);
    appendLog_(ss, '설정변경', '관리자 비밀번호', '관리자 비밀번호 해시 변경', '성공');
    return json_({ ok: true, updatedAt: s.updated_at });
  }

  if (action === 'createQr') {
    var id = String(d.id || '').trim().toLowerCase();
    if (!/^[a-z0-9]{6,24}$/.test(id)) {
      return json_({ ok: false, message: 'QR id 형식이 올바르지 않습니다.' });
    }
    var name = clean_(d.name).slice(0, 60);
    var day = String(d.day || '').trim();
    var passHash = String(d.passHash || '').toLowerCase();
    var items = String(d.items || '').replace(/\s+/g, '');
    var url = String(d.url || '').trim();
    var qrSummary = name + ' (' + day + ')';
    if (!name) { appendLog_(ss, 'QR', id, qrSummary, '실패'); return json_({ ok: false, message: '수업 이름을 적어 주세요.' }); }
    if (!/^\d{8}$/.test(day)) { appendLog_(ss, 'QR', id, qrSummary, '실패'); return json_({ ok: false, message: '수업 날짜 형식이 올바르지 않습니다.' }); }
    if (!HEX64.test(passHash)) { appendLog_(ss, 'QR', id, qrSummary, '실패'); return json_({ ok: false, message: '비밀번호 해시 형식이 올바르지 않습니다.' }); }
    if (!/^[0-9]{2}(,[0-9]{2}){0,10}$/.test(items)) { appendLog_(ss, 'QR', id, qrSummary, '실패'); return json_({ ok: false, message: '항목 목록 형식이 올바르지 않습니다.' }); }
    if (!/^https?:\/\/[^\s]{1,480}$/.test(url)) { appendLog_(ss, 'QR', id, qrSummary, '실패'); return json_({ ok: false, message: '링크 주소 형식이 올바르지 않습니다.' }); }

    var qr = ensureSheets_(ss).qr;
    var qrows = qr.getDataRange().getValues();
    for (var r = 1; r < qrows.length; r++) {
      if (String(qrows[r][0] || '').trim() === id) {
        appendLog_(ss, 'QR', id, qrSummary, '실패');
        return json_({ ok: false, message: '같은 id의 QR이 이미 있습니다.' });
      }
    }
    var now = stamp_();
    qr.appendRow([textCell_(id), safeCell_(name), textCell_(day), textCell_(passHash), textCell_(items), safeCell_(url), now, '', 'active']);
    appendLog_(ss, 'QR', id, qrSummary, '성공');
    return json_({
      ok: true,
      qr: { id: id, name: name, day: day, passHash: passHash, items: items, url: url, createdAt: now, deletedAt: '', status: 'active' }
    });
  }

  if (action === 'deleteQr') {
    var did = String(d.id || '').trim().toLowerCase();
    var sh = ensureSheets_(ss).qr;
    var rows = sh.getDataRange().getValues();
    for (var j = 1; j < rows.length; j++) {
      if (String(rows[j][0] || '').trim() === did) {
        if (String(rows[j][8] || '').trim() === 'deleted') {
          appendLog_(ss, 'QR', did, '이미 폐기됨', '성공');
          return json_({ ok: true, id: did, already: true });
        }
        sh.getRange(j + 1, 8, 1, 2).setValues([[stamp_(), 'deleted']]);
        appendLog_(ss, 'QR', did, 'QR 폐기', '성공');
        return json_({ ok: true, id: did });
      }
    }
    appendLog_(ss, 'QR', did, 'QR 폐기', '실패');
    return json_({ ok: false, message: '해당 QR을 찾지 못했습니다.' });
  }

  return json_({ ok: false, message: '알 수 없는 요청입니다.' });
}

function handleListLogs_(ss, s) {
  var logSh = ensureSheets_(ss).log;
  var lastRow = logSh.getLastRow();
  var logs = [];
  if (lastRow > 1) {
    var start = Math.max(2, lastRow - 199);
    var rows = logSh.getRange(start, 1, lastRow - start + 1, 5).getValues();
    for (var i = rows.length - 1; i >= 0; i--) {
      var r = rows[i];
      var t = stampText_(r[0]);
      var sm = String(r[3] || '').trim();
      if (!t && !sm) { continue; }
      logs.push({
        time: t,
        category: String(r[1] || '').trim(),
        target: String(r[2] || '').trim(),
        summary: sm,
        result: String(r[4] || '').trim()
      });
    }
  }

  var vSh = ensureSheets_(ss).view;
  var vLast = vSh.getLastRow();
  var viewRows = vLast > 1 ? vSh.getRange(2, 1, vLast - 1, 3).getValues() : [];
  var todayStr = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  var cutoff7 = Utilities.formatDate(new Date(Date.now() - 6 * 24 * 3600 * 1000), 'Asia/Seoul', 'yyyy-MM-dd');
  var total = 0, todayTotal = 0;
  var pageMap = {};
  var daily = [];
  for (var j = 0; j < viewRows.length; j++) {
    var date = dateText_(viewRows[j][0]);
    var page = String(viewRows[j][1] || '').trim();
    var cnt = Number(viewRows[j][2]) || 0;
    if (!date || !page || !cnt) { continue; }
    total += cnt;
    if (date === todayStr) { todayTotal += cnt; }
    if (!pageMap[page]) { pageMap[page] = { page: page, total: 0, today: 0, last7: 0 }; }
    pageMap[page].total += cnt;
    if (date === todayStr) { pageMap[page].today += cnt; }
    if (date >= cutoff7 && date <= todayStr) { pageMap[page].last7 += cnt; }
    daily.push({ date: date, page: page, count: cnt });
  }
  var byPage = [];
  for (var k in pageMap) {
    if (Object.prototype.hasOwnProperty.call(pageMap, k)) { byPage.push(pageMap[k]); }
  }
  byPage.sort(function (a, b) { return b.total - a.total || (a.page < b.page ? -1 : 1); });
  daily.sort(function (a, b) { return a.date < b.date ? 1 : (a.date > b.date ? -1 : (a.page < b.page ? -1 : 1)); });
  if (daily.length > 120) { daily = daily.slice(0, 120); }

  return json_({
    ok: true,
    logs: logs,
    views: { total: total, today: todayTotal, todayStr: todayStr, byPage: byPage, recentDaily: daily },
    updatedAt: s.updated_at
  });
}

function isAdmin_(d, s) {
  return typeof d.adminHash === 'string' &&
    HEX64.test(d.adminHash) &&
    d.adminHash === s.admin_hash;
}

/* ───────────────────────── 시트 읽기/쓰기 ───────────────────────── */

function ensureSheets_(ss) {
  var sh = ss.getSheetByName(SETTINGS_SHEET);
  if (!sh) {
    sh = ss.insertSheet(SETTINGS_SHEET);
    sh.appendRow(SETTINGS_HEADERS);
  }
  var qr = ss.getSheetByName(QR_SHEET);
  if (!qr) {
    qr = ss.insertSheet(QR_SHEET);
    qr.appendRow(QR_HEADERS);
  }
  var logSh = ss.getSheetByName(LOG_SHEET);
  if (!logSh) {
    logSh = ss.insertSheet(LOG_SHEET);
    logSh.appendRow(LOG_HEADERS);
  }
  var viewSh = ss.getSheetByName(VIEW_SHEET);
  if (!viewSh) {
    viewSh = ss.insertSheet(VIEW_SHEET);
    viewSh.appendRow(VIEW_HEADERS);
  }
  return { settings: sh, qr: qr, log: logSh, view: viewSh };
}

function readSettings_(ss) {
  var sh = ensureSheets_(ss).settings;
  var rows = sh.getDataRange().getValues();
  var map = {};
  for (var i = 1; i < rows.length; i++) {
    var k = String(rows[i][0] || '').trim();
    if (k) { map[k] = String(rows[i][1] == null ? '' : rows[i][1]).trim(); }
  }
  var dirty = false;
  var now = stamp_();
  if (!HEX64.test(map.master_hash || '')) { map.master_hash = DEFAULT_MASTER_HASH; dirty = true; }
  if (!HEX64.test(map.admin_hash || '')) { map.admin_hash = map.master_hash; dirty = true; }

  var locks = {};
  var parsed = null;
  try { parsed = JSON.parse(map.locks_json || 'null'); } catch (err) { parsed = null; }
  var parsedOk = !!parsed && typeof parsed === 'object' && !Array.isArray(parsed);
  if (!parsedOk) { dirty = true; }
  for (var j = 0; j < LOCK_KEYS.length; j++) {
    var key = LOCK_KEYS[j];
    if (parsedOk && typeof parsed[key] === 'boolean') { locks[key] = parsed[key]; }
    else { locks[key] = DEFAULT_LOCKS[key]; dirty = true; }
  }

  var s = {
    master_hash: map.master_hash,
    admin_hash: map.admin_hash,
    locks: locks,
    updated_at: map.updated_at || now
  };
  if (dirty) { writeSettings_(sh, s); }
  return s;
}

function writeSettings_(sh, s) {
  var now = stamp_();
  s.updated_at = now;
  var rows = [
    SETTINGS_HEADERS,
    ['master_hash', textCell_(s.master_hash), now],
    ['admin_hash', textCell_(s.admin_hash), now],
    ['locks_json', textCell_(JSON.stringify(s.locks)), now],
    ['updated_at', "'" + now, now]
  ];
  sh.clear();
  sh.getRange(1, 1, rows.length, 3).setValues(rows);
}

function readQrs_(ss, includeDeleted) {
  var qr = ensureSheets_(ss).qr;
  var rows = qr.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < rows.length; i++) {
    var id = String(rows[i][0] || '').trim();
    if (!id) { continue; }
    var status = String(rows[i][8] || '').trim() || 'active';
    if (status !== 'active' && !includeDeleted) { continue; }
    out.push({
      id: id,
      name: String(rows[i][1] || '').trim(),
      day: String(rows[i][2] || '').trim(),
      passHash: String(rows[i][3] || '').trim().toLowerCase(),
      items: String(rows[i][4] || '').trim(),
      url: String(rows[i][5] || '').trim(),
      createdAt: String(rows[i][6] || '').trim(),
      deletedAt: String(rows[i][7] || '').trim(),
      status: status === 'deleted' ? 'deleted' : 'active'
    });
  }
  return out;
}

function readConfig_() {
  var ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  var s = readSettings_(ss);
  var all = readQrs_(ss, true);
  var activeQrs = [];
  var revokedIds = [];
  for (var i = 0; i < all.length; i++) {
    if (all[i].status === 'deleted') {
      revokedIds.push(all[i].id);
    } else {
      activeQrs.push({ id: all[i].id, day: all[i].day, passHash: all[i].passHash, name: all[i].name, items: all[i].items });
    }
  }
  return {
    master_hash: s.master_hash,
    admin_hash: s.admin_hash,
    locks: s.locks,
    activeQrs: activeQrs,
    revokedIds: revokedIds,
    updated_at: s.updated_at
  };
}

/* ───────────────────────── 감사 로그 기록 (실패해도 원래 동작을 막지 않는다) ───────────────────────── */

function appendLog_(ss, category, target, summary, result) {
  try {
    var sh = ensureSheets_(ss).log;
    sh.appendRow([
      safeCell_(stamp_()),
      safeCell_(clean_(category)).slice(0, 40),
      safeCell_(clean_(target)).slice(0, 120),
      safeCell_(clean_(summary)).slice(0, 200),
      safeCell_(clean_(result)).slice(0, 20)
    ]);
  } catch (err) {}
}

/* ───────────────────────── 공통 도우미 ───────────────────────── */

function stamp_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
}
function dateText_(v) {
  if (v == null || v === '') { return ''; }
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd');
  }
  return String(v).trim();
}
function stampText_(v) {
  if (v == null || v === '') { return ''; }
  if (Object.prototype.toString.call(v) === '[object Date]') {
    return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
  }
  return String(v).trim();
}
function clean_(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
}
function safeCell_(v) {
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}
/* 숫자로만 된 값(날짜 20261222 등)이 시트에서 숫자로 바뀌지 않게 텍스트로 고정 */
function textCell_(v) {
  var s = String(v == null ? '' : v);
  return /^[0-9]+$/.test(s) ? "'" + s : safeCell_(s);
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
