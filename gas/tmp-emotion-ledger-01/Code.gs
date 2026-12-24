/**
 * ============================================================================
 *  감정 소비 가계부 — Google Apps Script 백엔드 (3파일 단독 구성)
 * ----------------------------------------------------------------------------
 *  · index.html       : 화면 (모바일 우선 · 화엄세계 연분홍 에디토리얼 톤)
 *  · Code.gs          : 이 파일 — 시트 읽기/쓰기 API
 *  · appsscript.json  : 웹 앱 설정 (ANYONE_ANONYMOUS / USER_DEPLOYING / Asia/Seoul)
 *
 *  사용 순서
 *   1) 구글 스프레드시트를 하나 만들고 주소에서 시트 ID를 복사한다.
 *        https://docs.google.com/spreadsheets/d/<시트ID>/edit
 *   2) 아래 SPREADSHEET_ID 에 그 값을 넣는다.
 *        · 이 파일을 그대로 공개 매뉴얼에 싣는 원본에서는 자리표시자를 그대로 둔다.
 *        · 실제로 배포할 때만 Apps Script 편집기 안에서 그 줄을 실제 시트 ID로 바꾼다.
 *   3) Apps Script 편집기에서 setupAll() 을 한 번 실행한다.
 *        → '소비기록' 탭(헤더 + 가상 예시 18건)과 '예산설정' 탭이 자동으로 만들어진다.
 *   4) 배포 → 새 배포 → 웹 앱 (다음 사용자 권한으로 실행: 나 / 액세스 권한: 모든 사용자)
 *
 *  설계 원칙 (실습 대책 6가지)
 *   1. getActiveSpreadsheet() 대신 openById(SPREADSHEET_ID)
 *        → 시트에 묶이지 않은 '독립 프로젝트'에서도 똑같이 동작한다.
 *   2. 읽기는 getDataRange().getValues() 한 번, 쓰기는 setValues() 한 번.
 *        + 열 이름으로 위치를 찾는 매핑 → 열 순서를 바꿔도 코드가 안 깨진다.
 *   3. LockService.getScriptLock() → 두 사람이 동시에 저장·삭제해도 행이 겹치지 않는다.
 *   4. CacheService 60초 캐시 → 조회가 빠르고, 쓰기·삭제·예산 수정 때 즉시 비운다.
 *   5. 입력 검증 → 금액은 양의 정수만, 감정·카테고리는 정해진 값만 받는다.
 *        화면(index.html)은 사용자 입력을 textContent로만 표시해 스크립트 주입을 막는다.
 *   6. try/catch → 기술 메시지 대신 사용자가 읽을 수 있는 한 줄로 돌려준다.
 * ============================================================================
 */

/** ↓↓↓ 여기에 시트 ID를 넣으세요. (공개 매뉴얼 원본은 자리표시자 그대로) ↓↓↓ */
const SPREADSHEET_ID = '여기에_시트_ID';

const TZ_ = 'Asia/Seoul';

const SHEET_RECORDS_ = '소비기록';
const SHEET_BUDGET_ = '예산설정';

/** 시트의 첫 줄(헤더) 이름 — 코드는 이 이름으로 열을 찾는다. */
const RECORD_HEADERS_ = ['id', '날짜', '금액', '항목', '카테고리', '감정태그', '충동소비', '생성시각'];
const BUDGET_HEADERS_ = ['키', '값'];

/** 헤더 이름 → 기록 객체의 키 */
const RECORD_KEYS_ = {
  'id': 'id',
  '날짜': 'date',
  '금액': 'amount',
  '항목': 'item',
  '카테고리': 'category',
  '감정태그': 'emotion',
  '충동소비': 'impulse',
  '생성시각': 'createdAt'
};

const CATEGORIES_ = ['식비', '카페', '교통', '쇼핑', '문화', '생활', '기타'];
const EMOTIONS_ = ['스트레스', '보상', '습관', '필요', '기쁨'];

const DEFAULT_BUDGET_ = 300000;     // 처음 예산 (원)
const MAX_AMOUNT_ = 100000000;      // 한 건 금액 상한: 1억 원
const MAX_BUDGET_ = 1000000000;     // 월 예산 상한: 10억 원
const MAX_ITEM_LEN_ = 40;           // 항목/메모 글자 수
const MAX_ROWS_ = 5000;             // 시트에 쌓을 수 있는 기록 수
const CACHE_TTL_SEC_ = 60;          // 대시보드 캐시 60초
const CACHE_KEY_ = 'emotion_ledger_dashboard_v1';
const LOCK_WAIT_MS_ = 10000;        // 잠금을 기다리는 최대 시간
const BUDGET_KEY_ = '월예산';

/**
 * setupAll() 이 처음 시트를 채울 때 넣는 가상 예시 18건.
 *  · 사람 이름·연락처·카드번호 같은 개인정보는 하나도 없다.
 *  · daysAgo 는 setupAll() 을 실행한 날로부터 며칠 전인지를 뜻한다.
 *    (최근 두 달에 고르게 흩어지고, 이번 달 몫이 8건이 되도록 잡았다.)
 *  · 감정 태그 5종: 스트레스 3 · 보상 3 · 습관 4 · 필요 4 · 기쁨 4
 *  · 충동소비 5건(48,500원 몫이 이번 달에 들어가도록 배치)
 */
const SAMPLE_RECORDS_ = [
  { daysAgo: 52, amount: 12000, item: '김치찌개 점심',     category: '식비', emotion: '필요',     impulse: false },
  { daysAgo: 50, amount: 5500,  item: '아메리카노 한 잔',  category: '카페', emotion: '습관',     impulse: false },
  { daysAgo: 47, amount: 39000, item: '무선 이어폰 케이스', category: '쇼핑', emotion: '보상',     impulse: false },
  { daysAgo: 44, amount: 1250,  item: '버스 교통카드 충전', category: '교통', emotion: '필요',     impulse: false },
  { daysAgo: 41, amount: 15000, item: '주말 영화 관람',     category: '문화', emotion: '기쁨',     impulse: false },
  { daysAgo: 38, amount: 24000, item: '배달 치킨',         category: '식비', emotion: '스트레스', impulse: true  },
  { daysAgo: 36, amount: 4900,  item: '편의점 디저트',     category: '카페', emotion: '습관',     impulse: true  },
  { daysAgo: 33, amount: 8900,  item: '손수건 두 장',      category: '생활', emotion: '필요',     impulse: false },
  { daysAgo: 29, amount: 18000, item: '미술 전시 입장권',   category: '문화', emotion: '기쁨',     impulse: false },
  { daysAgo: 25, amount: 33000, item: '응원 굿즈',         category: '쇼핑', emotion: '보상',     impulse: false },
  { daysAgo: 21, amount: 11000, item: '야근 김밥과 라면',   category: '식비', emotion: '스트레스', impulse: true  },
  { daysAgo: 19, amount: 4800,  item: '카페 라떼',         category: '카페', emotion: '습관',     impulse: false },
  { daysAgo: 16, amount: 42000, item: '온라인 강의 교재',   category: '쇼핑', emotion: '보상',     impulse: false },
  { daysAgo: 13, amount: 3000,  item: '지하철 교통카드',    category: '교통', emotion: '필요',     impulse: false },
  { daysAgo: 11, amount: 20000, item: '연극 관람',         category: '문화', emotion: '기쁨',     impulse: false },
  { daysAgo: 8,  amount: 28000, item: '야식 족발',         category: '식비', emotion: '스트레스', impulse: true  },
  { daysAgo: 5,  amount: 6200,  item: '향초 하나',         category: '생활', emotion: '기쁨',     impulse: false },
  { daysAgo: 2,  amount: 9500,  item: '문구와 택배 포장재', category: '생활', emotion: '습관',     impulse: true  }
];


/* ==========================================================================
 *  웹 앱 진입점
 * ========================================================================== */

/**
 * 웹 앱 주소(/exec)로 들어오면 index.html 화면을 돌려준다.
 */
function doGet() {
  return HtmlService.createTemplateFromFile('index')
    .evaluate()
    .setTitle('감정 소비 가계부')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}


/* ==========================================================================
 *  준비(setupAll) — 여러 번 실행해도 안전한(멱등) 함수
 * ========================================================================== */

/**
 * 시트를 처음 준비한다. 이미 준비된 시트에 다시 실행해도
 * 탭을 중복으로 만들거나 예시 데이터를 다시 넣지 않는다.
 * @return {string} 실행 결과 한 줄 (Apps Script 실행 로그에 보인다)
 */
function setupAll() {
  try {
    const ss = openSS_();
    const created = [];

    const recSheet = ensureRecordsSheet_(ss, created);
    const budgetSheet = ensureBudgetSheet_(ss, created);
    removeEmptyDefaultSheet_(ss);

    clearCache_();

    const recordCount = countDataRows_(recSheet);
    const budget = readBudget_(budgetSheet).monthly;
    return '준비 완료 — "' + SHEET_RECORDS_ + '" ' + recordCount + '건 · "' + SHEET_BUDGET_ + '" 월예산 '
      + budget + '원' + (created.length ? ' (새로 만든 탭: ' + created.join(', ') + ')' : ' (이미 준비됨)');
  } catch (err) {
    console.error(err);
    return '준비 중 문제가 생겼습니다: ' + (err && err.message ? err.message : String(err));
  }
}

function ensureRecordsSheet_(ss, created) {
  let sh = ss.getSheetByName(SHEET_RECORDS_);
  if (!sh) {
    sh = ss.insertSheet(SHEET_RECORDS_);
    created.push(SHEET_RECORDS_);
  }

  const wasEmpty = countDataRows_(sh) === 0 && isHeaderRowEmpty_(sh);

  ensureHeaders_(sh, RECORD_HEADERS_);
  styleRecordsSheet_(sh);

  // 헤더만 있고 데이터가 없을 때만 예시 18건을 넣는다.
  // (이미 기록이 한 줄이라도 있으면 손대지 않는다 — 멱등성)
  if (wasEmpty || countDataRows_(sh) === 0) {
    const values = sh.getDataRange().getValues();
    const headers = headerNames_(values[0]);
    const colMap = mapHeaders_(headers, RECORD_HEADERS_);
    const today = new Date();
    const rows = SAMPLE_RECORDS_.map(function (s, i) {
      const d = new Date(today.getTime() - s.daysAgo * 86400000);
      const date = Utilities.formatDate(d, TZ_, 'yyyy-MM-dd');
      const rec = {
        id: 'sample-' + pad2_(i + 1),
        date: date,
        amount: s.amount,
        item: s.item,
        category: s.category,
        emotion: s.emotion,
        impulse: s.impulse,
        createdAt: date + ' ' + (10 + (i % 9)) + ':' + pad2_((i * 7) % 60) + ':00'
      };
      return buildRecordRow_(headers, colMap, rec);
    });
    if (rows.length) {
      sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
    }
  }
  return sh;
}

function ensureBudgetSheet_(ss, created) {
  let sh = ss.getSheetByName(SHEET_BUDGET_);
  if (!sh) {
    sh = ss.insertSheet(SHEET_BUDGET_);
    created.push(SHEET_BUDGET_);
  }
  const wasBlank = sh.getLastRow() === 0;
  ensureHeaders_(sh, BUDGET_HEADERS_);
  sh.getRange(1, 1, 1, BUDGET_HEADERS_.length)
    .setFontWeight('bold')
    .setBackground('#F2D6DC')
    .setFontColor('#1F1A1B');
  sh.setFrozenRows(1);

  // '월예산' 줄이 없을 때만 기본값을 넣는다.
  const values = sh.getDataRange().getValues();
  const colMap = mapHeaders_(headerNames_(values[0]), BUDGET_HEADERS_);
  let hasBudget = false;
  for (let i = 1; i < values.length; i++) {
    if (String(values[i][colMap['키']]).trim() === BUDGET_KEY_) { hasBudget = true; break; }
  }
  if (!hasBudget) {
    const headers = headerNames_(values[0]);
    const row = new Array(Math.max(headers.length, BUDGET_HEADERS_.length)).fill('');
    row[colMap['키']] = BUDGET_KEY_;
    row[colMap['값']] = DEFAULT_BUDGET_;
    sh.getRange(Math.max(sh.getLastRow(), 1) + 1, 1, 1, row.length).setValues([row]);
  }
  // wasBlank 는 로그용으로만 쓰므로 별도 처리하지 않는다.
  void wasBlank;
  return sh;
}

/** 기본으로 생기는 빈 '시트1'·'Sheet1' 이 비어 있으면 정리한다. */
function removeEmptyDefaultSheet_(ss) {
  const names = ['시트1', 'Sheet1'];
  for (let i = 0; i < names.length; i++) {
    const sh = ss.getSheetByName(names[i]);
    if (sh && ss.getSheets().length > 1 && sh.getLastRow() === 0) {
      ss.deleteSheet(sh);
    }
  }
}

function ensureHeaders_(sh, required) {
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const firstRow = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  let headers = headerNames_(firstRow);

  if (!headers.some(function (h) { return h !== ''; })) {
    // 헤더 줄이 비어 있으면 A1부터 정해진 순서로 적는다.
    sh.getRange(1, 1, 1, required.length).setValues([required.slice()]);
    return;
  }

  // 빠진 열 이름이 있으면 빈 헤더 칸부터 채우고, 남으면 맨 끝에 덧붙인다.
  // (기존 열과 데이터는 그대로 둔다)
  let missing = required.filter(function (h) { return headers.indexOf(h) < 0; });
  if (missing.length) {
    for (let i = 0; i < headers.length && missing.length; i++) {
      if (headers[i] === '') { headers[i] = missing.shift(); }
    }
    if (missing.length) headers = headers.concat(missing);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
}

function styleRecordsSheet_(sh) {
  const headers = headerNames_(sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0]);
  sh.getRange(1, 1, 1, headers.length)
    .setFontWeight('bold')
    .setBackground('#F2D6DC')
    .setFontColor('#1F1A1B');
  sh.setFrozenRows(1);

  const dateCol = headers.indexOf('날짜');
  if (dateCol >= 0) {
    sh.getRange(2, dateCol + 1, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('@');
  }
  const amountCol = headers.indexOf('금액');
  if (amountCol >= 0) {
    sh.getRange(2, amountCol + 1, Math.max(sh.getMaxRows() - 1, 1), 1).setNumberFormat('#,##0');
  }
}


/* ==========================================================================
 *  화면(index.html)이 google.script.run 으로 부르는 함수들
 * ========================================================================== */

/**
 * 이번 달 요약과 기록 목록에 필요한 데이터를 한 번에 돌려준다. (60초 캐시)
 * @return {Object} { ok, today, records[], budget{monthly}, categories[], emotions[], updatedAt, cached? }
 */
function getDashboard() {
  try {
    const cache = CacheService.getScriptCache();
    const hit = cache.get(CACHE_KEY_);
    if (hit) {
      try {
        const parsed = JSON.parse(hit);
        parsed.cached = true;
        return parsed;
      } catch (e) {
        // 캐시가 깨졌으면 아래에서 시트로 다시 읽는다.
      }
    }

    const data = readDashboard_();
    try {
      cache.put(CACHE_KEY_, JSON.stringify(data), CACHE_TTL_SEC_);
    } catch (e) {
      // 캐시 용량 초과 등은 조용히 넘어간다. (시트 조회는 그대로 동작)
    }
    return data;
  } catch (err) {
    console.error(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

/**
 * 기록 1건 저장.
 * @param {Object} input { date, amount, item, category, emotion, impulse }
 * @return {Object} { ok, id, record } 또는 { ok:false, message }
 */
function addRecord(input) {
  try {
    const rec = validateRecord_(input || {});
    return withLock_(function () {
      const ss = openSS_();
      const sh = ss.getSheetByName(SHEET_RECORDS_);
      if (!sh) return { ok: false, message: '시트가 아직 준비되지 않았어요. 먼저 setupAll()을 실행해 주세요.' };

      const values = sh.getDataRange().getValues();
      const headerRow = values.length ? values[0] : [];
      const headers = headerNames_(headerRow);
      const colMap = mapHeaders_(headers, RECORD_HEADERS_);
      if (!hasAllHeaders_(colMap, RECORD_HEADERS_)) {
        return { ok: false, message: '시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.' };
      }
      if (countDataRows_(sh) >= MAX_ROWS_) {
        return { ok: false, message: '기록이 너무 많아 더 이상 저장할 수 없어요.' };
      }

      rec.id = newId_();
      rec.createdAt = Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd HH:mm:ss');
      const row = buildRecordRow_(headers, colMap, rec);
      const nextRow = Math.max(sh.getLastRow(), 1) + 1;
      sh.getRange(nextRow, 1, 1, row.length).setValues([row]);

      clearCache_();
      return { ok: true, id: rec.id, record: rec };
    });
  } catch (err) {
    console.error(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

/**
 * 기록 1건 삭제 (id 로 찾는다).
 * @param {string} id
 * @return {Object} { ok, id } 또는 { ok:false, message }
 */
function deleteRecord(id) {
  try {
    const targetId = String(id == null ? '' : id).trim();
    if (!targetId) return { ok: false, message: '삭제할 기록을 찾지 못했어요.' };

    return withLock_(function () {
      const ss = openSS_();
      const sh = ss.getSheetByName(SHEET_RECORDS_);
      if (!sh) return { ok: false, message: '시트가 아직 준비되지 않았어요.' };

      const values = sh.getDataRange().getValues();
      if (values.length < 2) return { ok: false, message: '이미 삭제된 기록이에요.' };

      const colMap = mapHeaders_(headerNames_(values[0]), RECORD_HEADERS_);
      const idCol = colMap['id'];
      if (idCol < 0) return { ok: false, message: '시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.' };

      let rowIndex = -1; // 시트의 1-based 행 번호
      for (let i = 1; i < values.length; i++) {
        if (String(values[i][idCol]).trim() === targetId) { rowIndex = i + 1; break; }
      }
      if (rowIndex < 0) return { ok: false, message: '이미 삭제된 기록이에요.' };

      sh.deleteRow(rowIndex);
      clearCache_();
      return { ok: true, id: targetId };
    });
  } catch (err) {
    console.error(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

/**
 * 월 예산 저장. 0원이면 '예산 없음'으로 본다.
 * @param {Object|string|number} input { amount } (숫자·문자열을 바로 넘겨도 된다)
 * @return {Object} { ok, monthly } 또는 { ok:false, message }
 */
function setBudget(input) {
  try {
    const raw = (input && typeof input === 'object') ? input.amount : input;
    const amount = parseBudget_(raw);
    if (amount === null) throw userErr_('예산은 0원 이상의 정수로 적어 주세요.');

    return withLock_(function () {
      const ss = openSS_();
      const sh = ss.getSheetByName(SHEET_BUDGET_);
      if (!sh) return { ok: false, message: '시트가 아직 준비되지 않았어요. 먼저 setupAll()을 실행해 주세요.' };

      const values = sh.getDataRange().getValues();
      const headers = headerNames_(values.length ? values[0] : []);
      const colMap = mapHeaders_(headers, BUDGET_HEADERS_);
      if (!hasAllHeaders_(colMap, BUDGET_HEADERS_)) {
        return { ok: false, message: '예산설정 시트 헤더가 비어 있어요. setupAll()을 다시 실행해 주세요.' };
      }

      let found = -1;
      for (let i = 1; i < values.length; i++) {
        if (String(values[i][colMap['키']]).trim() === BUDGET_KEY_) { found = i; break; }
      }

      if (found >= 0) {
        sh.getRange(found + 1, colMap['값'] + 1).setValue(amount);
      } else {
        const row = new Array(Math.max(headers.length, BUDGET_HEADERS_.length)).fill('');
        row[colMap['키']] = BUDGET_KEY_;
        row[colMap['값']] = amount;
        sh.getRange(Math.max(sh.getLastRow(), 1) + 1, 1, 1, row.length).setValues([row]);
      }

      clearCache_();
      return { ok: true, monthly: amount };
    });
  } catch (err) {
    console.error(err);
    return { ok: false, message: friendlyError_(err) };
  }
}


/* ==========================================================================
 *  내부 함수 — 시트 읽기
 * ========================================================================== */

function readDashboard_() {
  const ss = openSS_();
  const recSheet = ss.getSheetByName(SHEET_RECORDS_);
  if (!recSheet) throw userErr_('시트가 아직 준비되지 않았어요. 먼저 setupAll()을 실행해 주세요.');

  const values = recSheet.getDataRange().getValues();
  const headers = headerNames_(values.length ? values[0] : []);
  const colMap = mapHeaders_(headers, RECORD_HEADERS_);
  if (!hasAllHeaders_(colMap, RECORD_HEADERS_)) {
    throw userErr_('시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.');
  }

  const records = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (isBlankRow_(row)) continue;

    const id = String(row[colMap['id']] == null ? '' : row[colMap['id']]).trim();
    const amount = toAmount_(row[colMap['금액']]);
    if (!id || amount === null || amount <= 0) continue; // 깨진 줄은 건너뛴다

    const emotion = String(row[colMap['감정태그']] == null ? '' : row[colMap['감정태그']]).trim();
    const category = String(row[colMap['카테고리']] == null ? '' : row[colMap['카테고리']]).trim();

    records.push({
      id: id,
      date: toDateStr_(row[colMap['날짜']]),
      amount: amount,
      item: String(row[colMap['항목']] == null ? '' : row[colMap['항목']]).trim(),
      category: CATEGORIES_.indexOf(category) >= 0 ? category : '기타',
      emotion: EMOTIONS_.indexOf(emotion) >= 0 ? emotion : '기타',
      impulse: toBool_(row[colMap['충동소비']]),
      createdAt: toDateTimeStr_(row[colMap['생성시각']])
    });
  }

  // 최신 날짜가 위로 오게 정렬한다. (같은 날은 나중에 적은 것이 위)
  records.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
    return 0;
  });

  const budgetSheet = ss.getSheetByName(SHEET_BUDGET_);
  const budget = budgetSheet ? readBudget_(budgetSheet) : { monthly: DEFAULT_BUDGET_ };

  return {
    ok: true,
    today: Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd'),
    records: records,
    budget: budget,
    categories: CATEGORIES_.slice(),
    emotions: EMOTIONS_.slice(),
    updatedAt: Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd HH:mm:ss')
  };
}

function readBudget_(sh) {
  try {
    const values = sh.getDataRange().getValues();
    if (!values.length) return { monthly: DEFAULT_BUDGET_ };
    const colMap = mapHeaders_(headerNames_(values[0]), BUDGET_HEADERS_);
    if (colMap['키'] < 0 || colMap['값'] < 0) return { monthly: DEFAULT_BUDGET_ };
    for (let i = 1; i < values.length; i++) {
      if (String(values[i][colMap['키']]).trim() === BUDGET_KEY_) {
        const n = Number(String(values[i][colMap['값']]).replace(/[,\s원]/g, ''));
        if (isFinite(n) && n >= 0) return { monthly: Math.floor(n) };
      }
    }
  } catch (e) {
    // 예산 탭을 읽지 못하면 기본값으로 동작한다.
  }
  return { monthly: DEFAULT_BUDGET_ };
}


/* ==========================================================================
 *  내부 함수 — 검증과 변환
 * ========================================================================== */

function validateRecord_(input) {
  const clean = {};

  clean.date = normalizeDate_(input.date);
  if (!clean.date) throw userErr_('날짜를 YYYY-MM-DD 형식으로 다시 확인해 주세요.');

  clean.amount = parseAmount_(input.amount);
  if (clean.amount === null) throw userErr_('금액은 0보다 큰 정수(원)로 적어 주세요.');
  if (clean.amount > MAX_AMOUNT_) throw userErr_('한 건 금액은 1억 원 이하로 적어 주세요.');

  clean.item = cleanText_(input.item).slice(0, MAX_ITEM_LEN_);
  if (!clean.item) throw userErr_('무엇에 썼는지 한 줄로 적어 주세요.');

  const category = String(input.category == null ? '' : input.category).trim();
  clean.category = CATEGORIES_.indexOf(category) >= 0 ? category : '기타';

  const emotion = String(input.emotion == null ? '' : input.emotion).trim();
  if (EMOTIONS_.indexOf(emotion) < 0) throw userErr_('감정 태그를 하나 골라 주세요.');
  clean.emotion = emotion;

  clean.impulse = input.impulse === true || input.impulse === 'true' || input.impulse === 1
    || input.impulse === '1' || input.impulse === 'TRUE';
  return clean;
}

/** 'YYYY-MM-DD' 문자열을 검증하고 돌려준다. 비어 있으면 오늘(KST). */
function normalizeDate_(value) {
  let s = String(value == null ? '' : value).trim();
  if (!s) s = Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd');
  s = s.replace(/[./]/g, '-').replace(/^(\d{4})-(\d{1,2})-(\d{1,2}).*$/, function (m, y, mo, d) {
    return y + '-' + pad2_(Number(mo)) + '-' + pad2_(Number(d));
  });
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (y < 2000 || y > 2100) return null;
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;
  return s;
}

/** 금액: 양의 정수만 허용. 아니면 null. */
function parseAmount_(value) {
  let n;
  if (typeof value === 'number') {
    n = value;
  } else {
    const s = String(value == null ? '' : value).replace(/[,\s원]/g, '');
    if (!/^\d+$/.test(s)) return null;
    n = Number(s);
  }
  if (!isFinite(n) || Math.floor(n) !== n) return null;
  return n > 0 ? n : null;
}

/** 예산: 0 이상의 정수만 허용. 아니면 null. */
function parseBudget_(value) {
  let n;
  if (typeof value === 'number') {
    n = value;
  } else {
    const s = String(value == null ? '' : value).replace(/[,\s원]/g, '');
    if (!/^\d+$/.test(s)) return null;
    n = Number(s);
  }
  if (!isFinite(n) || Math.floor(n) !== n) return null;
  if (n < 0 || n > MAX_BUDGET_) return null;
  return n;
}

function cleanText_(value) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toAmount_(value) {
  if (typeof value === 'number') return isFinite(value) ? Math.round(value) : null;
  const s = String(value == null ? '' : value).replace(/[,\s원]/g, '');
  if (!/^\d+$/.test(s)) return null;
  return Number(s);
}

function toBool_(value) {
  if (value === true) return true;
  if (typeof value === 'string') {
    const s = value.trim().toUpperCase();
    return s === 'TRUE' || s === 'Y' || s === 'YES' || s === '1' || s === '예';
  }
  if (typeof value === 'number') return value !== 0;
  return false;
}

function toDateStr_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TZ_, 'yyyy-MM-dd');
  }
  let s = String(value == null ? '' : value).trim();
  s = s.replace(/^(\d{4})[./](\d{1,2})[./](\d{1,2}).*$/, function (m, y, mo, d) {
    return y + '-' + pad2_(Number(mo)) + '-' + pad2_(Number(d));
  });
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : '';
}

function toDateTimeStr_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, TZ_, 'yyyy-MM-dd HH:mm:ss');
  }
  return String(value == null ? '' : value).trim();
}


/* ==========================================================================
 *  내부 함수 — 시트·헤더 도우미
 * ========================================================================== */

function openSS_() {
  if (!SPREADSHEET_ID || SPREADSHEET_ID === '여기에_시트_ID') {
    throw userErr_('Code.gs 맨 위의 SPREADSHEET_ID 에 시트 ID를 먼저 넣어 주세요.');
  }
  const ss = SpreadsheetApp.openById(SPREADSHEET_ID);
  if (!ss) throw userErr_('시트를 찾지 못했어요. SPREADSHEET_ID 를 확인해 주세요.');
  return ss;
}

function headerNames_(row) {
  const out = [];
  for (let i = 0; i < row.length; i++) out.push(String(row[i] == null ? '' : row[i]).trim());
  return out;
}

/** 헤더 이름 → 0-based 열 번호. 없는 이름은 -1. */
function mapHeaders_(headers, required) {
  const map = {};
  for (let i = 0; i < headers.length; i++) {
    const name = String(headers[i] == null ? '' : headers[i]).trim();
    if (name && map[name] === undefined) map[name] = i;
  }
  for (let j = 0; j < required.length; j++) {
    if (map[required[j]] === undefined) map[required[j]] = -1;
  }
  return map;
}

function hasAllHeaders_(colMap, required) {
  for (let i = 0; i < required.length; i++) {
    if (colMap[required[i]] < 0) return false;
  }
  return true;
}

/**
 * 헤더 순서 그대로 한 줄(row 배열)을 만든다.
 * 열 순서를 바꿔도 colMap 이 위치를 알려 주므로 값이 엉뚱한 열에 들어가지 않는다.
 */
function buildRecordRow_(headers, colMap, rec) {
  const width = Math.max(headers.length, RECORD_HEADERS_.length);
  const row = new Array(width).fill('');
  for (let i = 0; i < RECORD_HEADERS_.length; i++) {
    const header = RECORD_HEADERS_[i];
    const col = colMap[header];
    if (col >= 0) row[col] = rec[RECORD_KEYS_[header]];
  }
  return row;
}

function isBlankRow_(row) {
  for (let i = 0; i < row.length; i++) {
    if (String(row[i] == null ? '' : row[i]).trim() !== '') return false;
  }
  return true;
}

function isHeaderRowEmpty_(sh) {
  if (sh.getLastColumn() === 0 && sh.getLastRow() === 0) return true;
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const first = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  return !first.some(function (v) { return String(v == null ? '' : v).trim() !== ''; });
}

function countDataRows_(sh) {
  const last = sh.getLastRow();
  return last > 1 ? last - 1 : 0;
}

function newId_() {
  return 'rec-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1679616).toString(36);
}

function pad2_(n) {
  return n < 10 ? '0' + n : String(n);
}


/* ==========================================================================
 *  내부 함수 — 잠금·캐시·오류
 * ========================================================================== */

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS_)) {
    return { ok: false, message: '지금 다른 분이 저장하고 있어요. 잠시 뒤 다시 눌러 주세요.' };
  }
  try {
    return fn();
  } catch (err) {
    console.error(err);
    return { ok: false, message: friendlyError_(err) };
  } finally {
    lock.releaseLock();
  }
}

function clearCache_() {
  try {
    CacheService.getScriptCache().remove(CACHE_KEY_);
  } catch (e) {
    // 캐시를 비우지 못해도 저장은 이미 끝났다.
  }
}

function userErr_(message) {
  const err = new Error(message);
  err.isUserError = true;
  return err;
}

function friendlyError_(err) {
  if (err && err.isUserError) return err.message;
  return '잠시 문제가 생겼어요. 새로고침 후 다시 시도해 주세요.';
}
