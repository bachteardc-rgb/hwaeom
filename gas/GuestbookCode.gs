var SPREADSHEET_ID = '1zVJdJaoRoRk_oIwZWH3rWWPwSdlBuNHL3PYL-AhMe3M';
var SHEET_NAME = '시트1';
var MAX_ENTRIES = 50;

function doGet() {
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
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    return json_({ ok: false, message: '잠시 후 다시 시도해 주세요.' });
  }
  try {
    var d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var name = clean_(d.name).slice(0, 30);
    var org = clean_(d.org).slice(0, 60);
    var msg = clean_(d.msg).slice(0, 300);
    if (!name || !msg) {
      return json_({ ok: false, message: '이름과 한 줄을 모두 적어 주세요.' });
    }
    var sheet = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SHEET_NAME);
    var now = new Date();
    var stamp = Utilities.formatDate(now, 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
    var dStr = Utilities.formatDate(now, 'Asia/Seoul', 'yyyy.MM.dd');
    sheet.appendRow([safeCell_(stamp), safeCell_(name), safeCell_(org), safeCell_(msg), safeCell_(dStr)]);
    return json_({ ok: true, entry: { name: name, org: org, msg: msg, date: dStr } });
  } catch (err) {
    return json_({ ok: false, message: '저장에 실패했습니다.' });
  } finally {
    lock.releaseLock();
  }
}

function clean_(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
}
function safeCell_(v) {
  return /^[=+\-@]/.test(v) ? "'" + v : v;
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
