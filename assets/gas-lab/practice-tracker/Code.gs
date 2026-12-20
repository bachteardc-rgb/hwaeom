/**
 * ============================================================================
 *  불교 수행 챌린지 트래커 — Google Sheets + Apps Script 단독 웹 앱 서버
 * ----------------------------------------------------------------------------
 *  · 화면(index.html)과 서버(Code.gs)가 Apps Script 프로젝트 하나 안에 함께 있다.
 *  · doGet(e)  : index.html 을 서빙한다. (웹 앱 주소 하나로 트래커가 열린다)
 *  · doPost(e) : JSON API — 기존 단일 HTML 의 GAS Webhook(ping / record)과
 *                완전히 호환된다. (text/plain JSON 본문)
 *  · google.script.run 브리지 : saveRecord · deleteRecord · saveBowsCompletion ·
 *                getAllData · saveChallenge · deleteChallenge
 *  · setupAll(): 시트 탭 3종(수행기록 · 회향기록 · 챌린지설정) 자동 생성 +
 *                헤더 서식 + 기본 챌린지 4종 시드. 첫 실행 시 권한 승인 1회.
 *
 *  [시트 참조는 한 곳뿐]
 *   아래 getSS_() 안의 SpreadsheetApp.getActiveSpreadsheet() 한 줄이 전부다.
 * ============================================================================
 */

// 컨테이너 바운드 버전: 내 구글 시트에서 [확장 프로그램 > Apps Script]로 열어 바로 사용하세요.
var TZ_ = 'Asia/Seoul';

var SHEET_RECORDS_ = '수행기록';
var SHEET_BOWS_ = '회향기록';
var SHEET_CHALLENGES_ = '챌린지설정';

var RECORD_HEADERS_ = ['기록ID', '날짜', '챌린지ID', '챌린지', '수량', '단위', '메모', '소요(초)', '구분', '기기 시각', '저장 시각'];
var BOW_HEADERS_ = ['기록ID', '날짜', '회향 발원', '소요(초)', '소요 시간', '기기 시각', '저장 시각'];
var CHALLENGE_HEADERS_ = ['챌린지ID', '이름', '유형', '단위', '일일 목표', '누적 목표', '빠른 추가', '설명', '사용자 정의', '수정 시각'];

var RECORD_WIDTHS_ = [160, 100, 110, 150, 70, 60, 300, 80, 80, 170, 150];
var BOW_WIDTHS_ = [160, 100, 380, 80, 100, 170, 150];
var CHALLENGE_WIDTHS_ = [110, 140, 70, 60, 80, 80, 110, 240, 80, 150];

var HEADER_BG_ = '#A84232';   // 주사
var HEADER_FG_ = '#FFFFFF';

var DEFAULT_CHALLENGES_ = [
  { id: 'bows', name: '108배 정진', type: 'bows', unit: '배', dailyGoal: 108, totalGoal: 10800, quick: [], sub: '한 배씩 읽으며 참회하고 발원합니다', custom: false },
  { id: 'sutra', name: '반야심경 사경', type: 'count', unit: '편', dailyGoal: 1, totalGoal: 108, quick: [1, 2], sub: '한 글자 한 글자 마음을 적습니다', custom: false },
  { id: 'reading', name: '독경', type: 'count', unit: '독', dailyGoal: 1, totalGoal: 108, quick: [1, 3], sub: '소리 내어 경전을 펴 읽습니다', custom: false },
  { id: 'meditation', name: '좌선·명상', type: 'count', unit: '분', dailyGoal: 20, totalGoal: 1080, quick: [10, 20, 30], sub: '앉아서 호흡과 마음을 살핍니다', custom: false }
];
var BUILTIN_IDS_ = ['bows', 'sutra', 'reading', 'meditation'];

// ---------------------------------------------------------------------------
// 웹 앱 진입점
// ---------------------------------------------------------------------------

function doGet(e) {
  var out = HtmlService.createHtmlOutputFromFile('index');
  out.addMetaTag('viewport', 'width=device-width, initial-scale=1, viewport-fit=cover');
  out.setTitle('불교 수행 챌린지 트래커');
  out.setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  return out;
}

function doPost(e) {
  try {
    var payload = {};
    if (e && e.postData && e.postData.contents) {
      payload = JSON.parse(e.postData.contents);
    }
    var action = String(payload.action || '');
    if (action === 'ping') {
      return jsonOut_({ ok: true, message: '연결되었습니다.', serverTime: new Date().toISOString() });
    }
    if (action === 'record' || action === 'saveRecord') {
      return jsonOut_(saveRecord(payload));
    }
    if (action === 'saveBowsCompletion') {
      return jsonOut_(saveBowsCompletion(payload));
    }
    if (action === 'deleteRecord') {
      return jsonOut_(deleteRecord(payload.id));
    }
    if (action === 'getAllData') {
      return jsonOut_(getAllData());
    }
    if (action === 'saveChallenge') {
      return jsonOut_(saveChallenge(payload));
    }
    if (action === 'deleteChallenge') {
      return jsonOut_(deleteChallenge(payload.id));
    }
    return jsonOut_({ ok: false, message: '알 수 없는 요청입니다: ' + action });
  } catch (err) {
    return jsonOut_({ ok: false, message: String(err) });
  }
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---------------------------------------------------------------------------
// 시트 접근 (참조는 이 한 줄뿐)
// ---------------------------------------------------------------------------

var SS_CACHE_ = null;

function getSS_() {
  if (!SS_CACHE_) SS_CACHE_ = SpreadsheetApp.getActiveSpreadsheet();
  if (!SS_CACHE_) throw new Error('스프레드시트에 연결되지 않았습니다. SPREADSHEET_ID를 확인해 주세요.');
  return SS_CACHE_;
}

function headersFor_(name) {
  if (name === SHEET_RECORDS_) return RECORD_HEADERS_;
  if (name === SHEET_BOWS_) return BOW_HEADERS_;
  if (name === SHEET_CHALLENGES_) return CHALLENGE_HEADERS_;
  return [];
}

function getSheet_(name) {
  var ss = getSS_();
  var sheet = ss.getSheetByName(name);
  if (!sheet) sheet = ss.insertSheet(name);
  var headers = headersFor_(name);
  if (headers.length) {
    var first = sheet.getLastRow() >= 1 ? String(sheet.getRange(1, 1).getValue() || '').trim() : '';
    if (first !== headers[0]) {
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      sheet.setFrozenRows(1);
    }
  }
  return sheet;
}

// ---------------------------------------------------------------------------
// 도우미
// ---------------------------------------------------------------------------

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

function todayStr_() {
  return Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd');
}

function nowStamp_() {
  return Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd HH:mm:ss');
}

function cleanStr_(v, max) {
  return String(v === null || v === undefined ? '' : v).trim().slice(0, max || 500);
}

function isValidDate_(str) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ''));
  if (!m) return false;
  var y = parseInt(m[1], 10), mo = parseInt(m[2], 10), d = parseInt(m[3], 10);
  if (mo < 1 || mo > 12 || d < 1) return false;
  return d <= new Date(y, mo, 0).getDate();
}

function dateStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ_, 'yyyy-MM-dd');
  return String(v === null || v === undefined ? '' : v).trim();
}

function tsStr_(v) {
  if (v instanceof Date) return v.toISOString();
  return String(v === null || v === undefined ? '' : v).trim();
}

function numOf_(v) {
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  var n = Number(String(v === null || v === undefined ? '' : v).replace(/,/g, '').trim());
  return isFinite(n) ? n : 0;
}

function formatDuration_(sec) {
  var s = Math.max(0, Math.floor(Number(sec) || 0));
  var m = Math.floor(s / 60);
  if (m >= 60) {
    var h = Math.floor(m / 60);
    return h + '시간 ' + (m % 60) + '분';
  }
  if (m > 0) return m + '분 ' + pad2_(s % 60) + '초';
  return s + '초';
}

function boolOf_(v) {
  if (v === true || v === 1) return true;
  var s = String(v === null || v === undefined ? '' : v).trim().toUpperCase();
  return s === 'TRUE' || s === '예' || s === 'O' || s === 'Y' || s === '1';
}

function quickOf_(v) {
  if (Array.isArray(v)) {
    return v.map(Number).filter(function (n) { return isFinite(n) && n > 0; }).slice(0, 6);
  }
  return String(v === null || v === undefined ? '' : v)
    .split(/[,\s·/]+/)
    .map(Number)
    .filter(function (n) { return isFinite(n) && n > 0; })
    .slice(0, 6);
}

/** 마지막 데이터 행 번호 (헤더만 있으면 1) */
function lastDataRow_(sheet) {
  var values = sheet.getDataRange().getValues();
  for (var i = values.length - 1; i >= 1; i--) {
    var has = false;
    for (var c = 0; c < values[i].length; c++) {
      if (String(values[i][c]) !== '') { has = true; break; }
    }
    if (has) return i + 1;
  }
  return 1;
}

/** 지정한 시트에서 A열이 id인 행 번호(1부터). 없으면 0 */
function findRowById_(sheet, id) {
  var values = sheet.getDataRange().getValues();
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0] || '').trim() === id) return i + 1;
  }
  return 0;
}

function challengeNameOf_(cid) {
  cid = String(cid || '').trim();
  for (var i = 0; i < DEFAULT_CHALLENGES_.length; i++) {
    if (DEFAULT_CHALLENGES_[i].id === cid) return DEFAULT_CHALLENGES_[i].name;
  }
  try {
    var sheet = getSS_().getSheetByName(SHEET_CHALLENGES_);
    if (sheet) {
      var values = sheet.getDataRange().getValues();
      for (var r = 1; r < values.length; r++) {
        if (String(values[r][0] || '').trim() === cid) return String(values[r][1] || '').trim();
      }
    }
  } catch (e) {}
  return cid;
}

// ---------------------------------------------------------------------------
// setupAll : 탭 3종 생성 · 헤더 서식 · 기본 챌린지 시드
// ---------------------------------------------------------------------------

function setupAll() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var ss = getSS_();
    try { ss.setSpreadsheetTimeZone(TZ_); } catch (e) {}

    var sheets = [
      { name: SHEET_RECORDS_, headers: RECORD_HEADERS_, widths: RECORD_WIDTHS_ },
      { name: SHEET_BOWS_, headers: BOW_HEADERS_, widths: BOW_WIDTHS_ },
      { name: SHEET_CHALLENGES_, headers: CHALLENGE_HEADERS_, widths: CHALLENGE_WIDTHS_ }
    ];

    for (var i = 0; i < sheets.length; i++) {
      var spec = sheets[i];
      var sheet = ss.getSheetByName(spec.name);
      if (!sheet) sheet = ss.insertSheet(spec.name);
      var first = sheet.getLastRow() >= 1 ? String(sheet.getRange(1, 1).getValue() || '').trim() : '';
      if (first !== spec.headers[0]) {
        sheet.getRange(1, 1, 1, spec.headers.length).setValues([spec.headers]);
      }
      sheet.setFrozenRows(1);
      sheet.setRowHeight(1, 34);
      var hdr = sheet.getRange(1, 1, 1, spec.headers.length);
      hdr.setBackground(HEADER_BG_).setFontColor(HEADER_FG_).setFontWeight('bold')
        .setHorizontalAlignment('center').setVerticalAlignment('middle');
      for (var c = 0; c < spec.widths.length; c++) sheet.setColumnWidth(c + 1, spec.widths[c]);
      // 날짜 열은 yyyy-MM-dd 문자열 그대로 두도록 텍스트 서식
      if (spec.name === SHEET_RECORDS_ || spec.name === SHEET_BOWS_) {
        sheet.getRange(2, 2, Math.max(1, sheet.getMaxRows() - 1), 1).setNumberFormat('@');
      }
      if (sheet.getFilter()) sheet.getFilter().remove();
    }

    // 기본 챌린지 4종 시드 (챌린지설정 탭이 비어 있을 때만)
    var chSheet = ss.getSheetByName(SHEET_CHALLENGES_);
    var seeded = false;
    if (lastDataRow_(chSheet) === 1) {
      var stamp = nowStamp_();
      var rows = [];
      for (var k = 0; k < DEFAULT_CHALLENGES_.length; k++) {
        var d = DEFAULT_CHALLENGES_[k];
        rows.push([d.id, d.name, d.type, d.unit, d.dailyGoal, d.totalGoal, d.quick.join(', '), d.sub, 'FALSE', stamp]);
      }
      chSheet.getRange(2, 1, rows.length, CHALLENGE_HEADERS_.length).setValues(rows);
      seeded = true;
    }

    // 새 스프레드시트 기본 탭(시트1 · Sheet1)이 비어 있으면 정리
    var removedTab = '';
    var all = ss.getSheets();
    for (var s = 0; s < all.length; s++) {
      var nm = all[s].getName();
      if ((nm === '시트1' || nm === 'Sheet1') && all[s].getLastRow() === 0 && all.length > 1) {
        ss.deleteSheet(all[s]);
        removedTab = nm;
        break;
      }
    }

    var res = {
      ok: true,
      spreadsheetId: SPREADSHEET_ID,
      spreadsheetUrl: ss.getUrl(),
      seeded: seeded,
      removedTab: removedTab,
      tabs: {
        records: { name: SHEET_RECORDS_, rows: Math.max(0, lastDataRow_(ss.getSheetByName(SHEET_RECORDS_)) - 1) },
        bows: { name: SHEET_BOWS_, rows: Math.max(0, lastDataRow_(ss.getSheetByName(SHEET_BOWS_)) - 1) },
        challenges: { name: SHEET_CHALLENGES_, rows: Math.max(0, lastDataRow_(chSheet) - 1) }
      },
      message: '시트 탭 3종(수행기록 · 회향기록 · 챌린지설정)을 준비했습니다.'
    };
    Logger.log(JSON.stringify(res));
    return res;
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// google.script.run 브리지 · doPost 공용 API
// ---------------------------------------------------------------------------

function normalizeRecord_(p) {
  p = p || {};
  return {
    id: cleanStr_(p.id, 64),
    cid: cleanStr_(p.cid || p.challengeId, 64),
    challengeName: cleanStr_(p.challengeName, 80),
    date: cleanStr_(p.date, 10),
    qty: numOf_(p.qty),
    unit: cleanStr_(p.unit, 10),
    memo: cleanStr_(p.memo, 500),
    durationSec: Math.max(0, Math.round(numOf_(p.durationSec))),
    kind: cleanStr_(p.kind, 20) || 'record',
    ts: cleanStr_(p.ts, 40)
  };
}

/** 일반 수행 기록 저장 (수행기록 탭). 같은 ID가 있으면 수정. */
function saveRecord(payload) {
  var rec = normalizeRecord_(payload);
  if (!rec.id) return { ok: false, message: '기록 ID가 없습니다.' };
  if (!rec.cid) return { ok: false, message: '챌린지 ID가 없습니다.' };
  if (rec.kind === 'dedication') return saveBowsCompletion(payload);
  if (!isValidDate_(rec.date)) rec.date = todayStr_();
  if (!rec.ts) rec.ts = new Date().toISOString();

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = getSheet_(SHEET_RECORDS_);
    var found = findRowById_(sheet, rec.id);
    var name = rec.challengeName || challengeNameOf_(rec.cid);
    var row = [
      rec.id, rec.date, rec.cid, name, rec.qty, rec.unit, rec.memo,
      rec.durationSec, rec.kind, rec.ts, nowStamp_()
    ];
    if (found > 0) sheet.getRange(found, 1, 1, RECORD_HEADERS_.length).setValues([row]);
    else sheet.appendRow(row);
    return {
      ok: true,
      id: rec.id,
      updated: found > 0,
      message: found > 0 ? '기록을 수정했습니다.' : '기록을 저장했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

/** 108배 회향 기록 저장 (회향기록 탭). 같은 ID가 있으면 수정. */
function saveBowsCompletion(payload) {
  var rec = normalizeRecord_(payload);
  if (!rec.id) return { ok: false, message: '기록 ID가 없습니다.' };
  if (!isValidDate_(rec.date)) rec.date = todayStr_();
  if (!rec.ts) rec.ts = new Date().toISOString();
  var memo = rec.memo || '';

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = getSheet_(SHEET_BOWS_);
    var found = findRowById_(sheet, rec.id);
    var row = [
      rec.id, rec.date, memo, rec.durationSec, formatDuration_(rec.durationSec),
      rec.ts, nowStamp_()
    ];
    if (found > 0) sheet.getRange(found, 1, 1, BOW_HEADERS_.length).setValues([row]);
    else sheet.appendRow(row);
    return {
      ok: true,
      id: rec.id,
      updated: found > 0,
      message: found > 0 ? '회향 기록을 수정했습니다.' : '108배 회향을 저장했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

/** 기록 삭제 — 수행기록 · 회향기록 두 탭에서 ID로 찾아 삭제. */
function deleteRecord(id) {
  id = cleanStr_(id, 64);
  if (!id) return { ok: false, message: '기록 ID가 없습니다.' };
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var removedFrom = '';
    var s1 = getSheet_(SHEET_RECORDS_);
    var r1 = findRowById_(s1, id);
    if (r1 > 0) {
      s1.deleteRow(r1);
      removedFrom = SHEET_RECORDS_;
    } else {
      var s2 = getSheet_(SHEET_BOWS_);
      var r2 = findRowById_(s2, id);
      if (r2 > 0) {
        s2.deleteRow(r2);
        removedFrom = SHEET_BOWS_;
      }
    }
    return {
      ok: true,
      id: id,
      deleted: !!removedFrom,
      sheet: removedFrom,
      message: removedFrom ? '기록을 삭제했습니다.' : '이미 없는 기록입니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

/** 전체 데이터 — 기록 · 회향 · 챌린지설정을 한 번에 돌려준다. */
function getAllData() {
  var ss = getSS_();
  var records = readRecords_();
  var bows = readBows_();
  var challenges = readChallenges_();
  return {
    ok: true,
    records: records,
    bows: bows,
    challenges: challenges,
    serverTime: new Date().toISOString(),
    spreadsheetId: SPREADSHEET_ID,
    spreadsheetName: ss.getName(),
    spreadsheetUrl: ss.getUrl()
  };
}

function readRecords_() {
  var sheet = getSheet_(SHEET_RECORDS_);
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < values.length; i++) {
    var r = values[i];
    var id = cleanStr_(r[0], 64);
    if (!id) continue;
    var cid = cleanStr_(r[2], 64);
    out.push({
      id: id,
      cid: cid,
      challengeName: cleanStr_(r[3], 80) || challengeNameOf_(cid),
      date: dateStr_(r[1]),
      qty: numOf_(r[4]),
      unit: cleanStr_(r[5], 10),
      memo: cleanStr_(r[6], 500),
      durationSec: Math.max(0, Math.round(numOf_(r[7]))),
      kind: cleanStr_(r[8], 20) || 'record',
      ts: tsStr_(r[9])
    });
  }
  return out;
}

function readBows_() {
  var sheet = getSheet_(SHEET_BOWS_);
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < values.length; i++) {
    var r = values[i];
    var id = cleanStr_(r[0], 64);
    if (!id) continue;
    out.push({
      id: id,
      cid: 'bows',
      challengeName: '108배 정진',
      date: dateStr_(r[1]),
      qty: 108,
      unit: '배',
      memo: cleanStr_(r[2], 500),
      durationSec: Math.max(0, Math.round(numOf_(r[3]))),
      kind: 'dedication',
      ts: tsStr_(r[5])
    });
  }
  return out;
}

function readChallenges_() {
  var sheet = getSheet_(SHEET_CHALLENGES_);
  var values = sheet.getDataRange().getValues();
  var out = [];
  for (var i = 1; i < values.length; i++) {
    var r = values[i];
    var id = cleanStr_(r[0], 64);
    if (!id) continue;
    out.push({
      id: id,
      name: cleanStr_(r[1], 80) || id,
      type: String(r[2] || '').trim() === 'bows' ? 'bows' : 'count',
      unit: cleanStr_(r[3], 10) || '회',
      dailyGoal: numOf_(r[4]) > 0 ? numOf_(r[4]) : 1,
      totalGoal: numOf_(r[5]) > 0 ? numOf_(r[5]) : 1,
      quick: quickOf_(r[6]),
      sub: cleanStr_(r[7], 200),
      custom: boolOf_(r[8])
    });
  }
  return out;
}

/** 챌린지 추가·수정. challenge.deleted === true 이면 삭제로 처리. */
function saveChallenge(challenge) {
  challenge = challenge || {};
  if (challenge.deleted === true) return deleteChallenge(challenge.id);

  var id = cleanStr_(challenge.id, 64);
  var name = cleanStr_(challenge.name, 80);
  if (!id) return { ok: false, message: '챌린지 ID가 없습니다.' };
  if (!name) return { ok: false, message: '챌린지 이름이 없습니다.' };

  var isBuiltin = BUILTIN_IDS_.indexOf(id) >= 0;
  var row = [
    id,
    name,
    String(challenge.type || '').trim() === 'bows' ? 'bows' : 'count',
    cleanStr_(challenge.unit, 10) || '회',
    Math.max(1, Math.round(numOf_(challenge.dailyGoal)) || 1),
    Math.max(1, Math.round(numOf_(challenge.totalGoal)) || 1),
    quickOf_(challenge.quick).join(', '),
    cleanStr_(challenge.sub, 200),
    (challenge.custom === true && !isBuiltin) ? 'TRUE' : 'FALSE',
    nowStamp_()
  ];

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sheet = getSheet_(SHEET_CHALLENGES_);
    var found = findRowById_(sheet, id);
    if (found > 0) sheet.getRange(found, 1, 1, CHALLENGE_HEADERS_.length).setValues([row]);
    else sheet.appendRow(row);
    return {
      ok: true,
      id: id,
      updated: found > 0,
      message: found > 0 ? '챌린지를 수정했습니다.' : '챌린지를 추가했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

/** 사용자 정의 챌린지 삭제 — 챌린지설정 행 + 그 챌린지의 기록까지 정리. */
function deleteChallenge(id) {
  id = cleanStr_(id, 64);
  if (!id) return { ok: false, message: '챌린지 ID가 없습니다.' };
  if (BUILTIN_IDS_.indexOf(id) >= 0) return { ok: false, message: '기본 챌린지는 삭제할 수 없습니다.' };

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var deletedRecords = 0;
    var recSheet = getSheet_(SHEET_RECORDS_);
    var values = recSheet.getDataRange().getValues();
    for (var i = values.length - 1; i >= 1; i--) {
      if (String(values[i][2] || '').trim() === id) {
        recSheet.deleteRow(i + 1);
        deletedRecords++;
      }
    }
    var bowSheet = getSheet_(SHEET_BOWS_);
    if (id === 'bows') {
      // 108배 회향 기록도 함께 정리 (기본 챌린지라 위에서 막히지만 안전장치)
      var bv = bowSheet.getDataRange().getValues();
      for (var b = bv.length - 1; b >= 1; b--) {
        if (String(bv[b][0] || '').trim() !== '') {
          bowSheet.deleteRow(b + 1);
          deletedRecords++;
        }
      }
    }
    var chSheet = getSheet_(SHEET_CHALLENGES_);
    var row = findRowById_(chSheet, id);
    if (row > 0) chSheet.deleteRow(row);
    return {
      ok: true,
      id: id,
      deletedRecords: deletedRecords,
      message: '챌린지와 기록 ' + deletedRecords + '건을 삭제했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}
