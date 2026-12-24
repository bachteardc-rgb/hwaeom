/**
 * ============================================================================
 *  조별과제 역할·기여도 보드 — Google Apps Script 백엔드 (3파일 단독 구성)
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
 *        → '조정보' · '팀원'(가상 예시 4명) · '할일'(가상 예시 12건) · '회의록'(가상 예시 4건) 탭이 만들어진다.
 *   4) 배포 → 새 배포 → 웹 앱 (다음 사용자 권한으로 실행: 나 / 액세스 권한: 모든 사용자)
 *
 *  설계 원칙 (실습 대책 6가지)
 *   1. getActiveSpreadsheet() 대신 openById(SPREADSHEET_ID)
 *        → 시트에 묶이지 않은 '독립 프로젝트'에서도 똑같이 동작한다.
 *   2. 읽기는 getDataRange().getValues() 한 번, 쓰기는 setValues() 한 번.
 *        + 열 이름으로 위치를 찾는 매핑 → 열 순서를 바꿔도 코드가 안 깨진다.
 *   3. LockService.getScriptLock() → 두 사람이 동시에 저장·삭제해도 행이 겹치지 않는다.
 *   4. CacheService 60초 캐시 → 조회가 빠르고, 쓰기·삭제·수정 때 즉시 비운다.
 *   5. 입력 검증 → 정해진 값(중요도·상태)만 받고, 닉네임·역할만 받는다(실명·학번·연락처 없음).
 *        화면(index.html)은 사용자 입력을 textContent로만 표시해 스크립트 주입을 막는다.
 *   6. try/catch → 기술 메시지 대신 사용자가 읽을 수 있는 한 줄로 돌려준다.
 * ============================================================================
 */

/** ↓↓↓ 여기에 시트 ID를 넣으세요. (공개 매뉴얼 원본은 자리표시자 그대로) ↓↓↓ */
const SPREADSHEET_ID = '1uxJOSyPDKTLY8KHv344FK8C-0xlhkaAGb2v4NCK4tCA';

const TZ_ = 'Asia/Seoul';

const SHEET_INFO_ = '조정보';
const SHEET_MEMBERS_ = '팀원';
const SHEET_TASKS_ = '할일';
const SHEET_MEETINGS_ = '회의록';

/** 시트의 첫 줄(헤더) 이름 — 코드는 이 이름으로 열을 찾는다. */
const INFO_HEADERS_ = ['키', '값'];
const MEMBER_HEADERS_ = ['id', '닉네임', '역할', '추가일'];
const TASK_HEADERS_ = ['id', '제목', '담당자', '마감일', '중요도', '상태', '메모', '생성시각', '완료시각'];
const MEETING_HEADERS_ = ['id', '날짜', '참석자', '논의요약', '결정사항', '생성시각'];

/** 조정보 탭에 넣는 키 (순서 고정) */
const INFO_KEYS_ = ['조이름', '과목명', '과제주제', '마감일'];

const INFO_KEY_TO_FIELD_ = {
  '조이름': 'teamName',
  '과목명': 'course',
  '과제주제': 'topic',
  '마감일': 'deadline'
};
const INFO_FIELD_TO_KEY_ = {
  teamName: '조이름',
  course: '과목명',
  topic: '과제주제',
  deadline: '마감일'
};

/** setupAll() 이 처음 시트를 채울 때 넣는 기본 조 정보 */
const DEFAULT_INFO_ = {
  '조이름': '사회복지 조사론 3조',
  '과목명': '사회복지 조사론',
  '과제주제': '청년 1인 가구 실태',
  '마감일': ''            // 비어 있으면 setupAll 이 오늘 + 10일로 채운다
};
const DEADLINE_DAYS_ = 10;

const PRIORITIES_ = ['높음', '보통', '낮음'];
const STATUSES_ = ['할일', '진행중', '완료'];

/** 가상 예시 팀원 4명 — 실명·학번·연락처는 하나도 없다. */
const SAMPLE_MEMBERS_ = [
  { nickname: '조원A', role: '조장' },
  { nickname: '조원B', role: '자료조사' },
  { nickname: '조원C', role: '설문분석' },
  { nickname: '조원D', role: '발표제작' }
];

/**
 * 가상 예시 할 일 12건.
 *  · 완료 6건: 조원A 3 · 조원B 2 · 조원C 1 · 조원D 0
 *    → 기여도(완료 건수 비중) A 50.0% · B 33.3% · C 16.7% · D 0.0%
 *  · 진행중 3건 · 할 일 3건 → 팀 전체 진행률 50%
 *  · dueOffset: setupAll() 을 실행한 날로부터 며칠 뒤(+)/전(-)인지
 *    마감 임박(3일 이내)·기한 지남 항목이 섞이도록 잡았다.
 */
const SAMPLE_TASKS_ = [
  { title: '주제 선정 회의 진행', assignee: '조원A', dueOffset: -20, priority: '높음', status: '완료', memo: '후보 3개 중 청년 1인 가구 실태로 확정' },
  { title: '조별 과제 계획서 작성', assignee: '조원A', dueOffset: -14, priority: '높음', status: '완료', memo: '역할 분담표 포함' },
  { title: '중간 점검 및 일정 조율', assignee: '조원A', dueOffset: -4, priority: '보통', status: '완료', memo: '' },
  { title: '최종 보고서 서론·결론 작성', assignee: '조원A', dueOffset: 3, priority: '높음', status: '진행중', memo: '초안 70% 작성' },
  { title: '선행연구 5편 정리', assignee: '조원B', dueOffset: -16, priority: '높음', status: '완료', memo: '2022년 이후 논문 중심' },
  { title: '정부·지자체 통계 자료 수집', assignee: '조원B', dueOffset: -8, priority: '보통', status: '완료', memo: '' },
  { title: '참고문헌 목록 정리', assignee: '조원B', dueOffset: -1, priority: '보통', status: '할일', memo: '' },
  { title: '설문 문항 초안 작성', assignee: '조원C', dueOffset: -10, priority: '높음', status: '완료', memo: '문항 12개' },
  { title: '설문 응답 20명 수집', assignee: '조원C', dueOffset: 1, priority: '높음', status: '진행중', memo: '현재 12명 응답' },
  { title: '설문 결과 표·그래프 만들기', assignee: '조원C', dueOffset: 5, priority: '보통', status: '할일', memo: '' },
  { title: '발표 슬라이드 뼈대 만들기', assignee: '조원D', dueOffset: 2, priority: '높음', status: '진행중', memo: '목차까지 구성' },
  { title: '발표 대본 작성 및 리허설', assignee: '조원D', dueOffset: 7, priority: '보통', status: '할일', memo: '' }
];

/**
 * 가상 예시 회의록 4건.
 *  · 참석 횟수: 조원A 4/4 · 조원B 3/4 · 조원C 3/4 · 조원D 2/4
 */
const SAMPLE_MEETINGS_ = [
  { daysAgo: 21, attendees: ['조원A', '조원B', '조원C'], summary: '주제 후보 3개를 놓고 각자 관심 분야를 이야기함', decisions: '주제를 청년 1인 가구 실태로 확정' },
  { daysAgo: 14, attendees: ['조원A', '조원B', '조원D'], summary: '역할 분담과 조사 방법을 논의함', decisions: '설문 20명과 인터뷰 2명으로 조사 범위 확정' },
  { daysAgo: 7, attendees: ['조원A', '조원B', '조원C'], summary: '설문 문항을 검토하고 선행연구를 공유함', decisions: '문항 12개, 5점 척도로 확정' },
  { daysAgo: 2, attendees: ['조원A', '조원C', '조원D'], summary: '설문 진행 상황과 발표 구성을 논의함', decisions: '발표 10분, 슬라이드 12장으로 정리' }
];

/** 입력 길이·개수 제한 */
const MAX_TITLE_LEN_ = 60;
const MAX_MEMO_LEN_ = 100;
const MAX_NICKNAME_LEN_ = 12;
const MAX_ROLE_LEN_ = 20;
const MAX_NAME_LEN_ = 30;      // 조 이름 · 과목명
const MAX_TOPIC_LEN_ = 60;
const MAX_SUMMARY_LEN_ = 300;
const MAX_DECISIONS_LEN_ = 200;
const MAX_TASKS_ = 2000;
const MAX_MEETINGS_ = 2000;
const MAX_MEMBERS_ = 30;

const CACHE_TTL_SEC_ = 60;
const CACHE_KEY_ = 'team_project_board_v1';
const LOCK_WAIT_MS_ = 10000;


/* ==========================================================================
 *  웹 앱 진입점
 * ========================================================================== */

/**
 * 웹 앱 주소(/exec)로 들어오면 index.html 화면을 돌려준다.
 */
function doGet() {
  return HtmlService.createTemplateFromFile('index')
    .evaluate()
    .setTitle('조별과제 역할·기여도 보드')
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

    const infoSh = ensureSheet_(ss, SHEET_INFO_, INFO_HEADERS_, created);
    const memberSh = ensureSheet_(ss, SHEET_MEMBERS_, MEMBER_HEADERS_, created);
    const taskSh = ensureSheet_(ss, SHEET_TASKS_, TASK_HEADERS_, created);
    const meetingSh = ensureSheet_(ss, SHEET_MEETINGS_, MEETING_HEADERS_, created);

    const today = new Date();
    ensureInfoRows_(infoSh, today);
    ensureSampleMembers_(memberSh, today);
    ensureSampleTasks_(taskSh, today);
    ensureSampleMeetings_(meetingSh, today);

    removeEmptyDefaultSheet_(ss);
    clearCache_();

    const info = readInfo_(infoSh);
    return '준비 완료 — "' + SHEET_INFO_ + '" ' + info.teamName
      + ' · "' + SHEET_MEMBERS_ + '" ' + countDataRows_(memberSh) + '명'
      + ' · "' + SHEET_TASKS_ + '" ' + countDataRows_(taskSh) + '건'
      + ' · "' + SHEET_MEETINGS_ + '" ' + countDataRows_(meetingSh) + '건'
      + (created.length ? ' (새로 만든 탭: ' + created.join(', ') + ')' : ' (이미 준비됨)');
  } catch (err) {
    logError_(err);
    return '준비 중 문제가 생겼습니다: ' + (err && err.message ? err.message : String(err));
  }
}

function ensureSheet_(ss, name, headers, created) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    created.push(name);
  }
  ensureHeaders_(sh, headers);
  styleSheet_(sh, headers);
  return sh;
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

function styleSheet_(sh, required) {
  const headers = headerNames_(sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0]);
  const width = Math.max(headers.length, 1);
  sh.getRange(1, 1, 1, width)
    .setFontWeight('bold')
    .setBackground('#F2D6DC')
    .setFontColor('#1F1A1B');
  sh.setFrozenRows(1);

  // 날짜 칸은 글자 형식으로 두어 '2026-12-31' 이 그대로 보이게 한다.
  const dateCols = ['마감일', '추가일', '날짜'];
  for (let i = 0; i < dateCols.length; i++) {
    const c = headers.indexOf(dateCols[i]);
    if (c >= 0) {
      const rows = Math.max(sh.getMaxRows() - 1, 1);
      sh.getRange(2, c + 1, rows, 1).setNumberFormat('@');
    }
  }
  void required;
}

/** 조정보 탭: 빠진 키(조이름·과목명·과제주제·마감일)만 기본값으로 채운다. */
function ensureInfoRows_(sh, today) {
  const values = sh.getDataRange().getValues();
  const headers = headerNames_(values.length ? values[0] : []);
  const colMap = mapHeaders_(headers, INFO_HEADERS_);
  const existing = {};
  for (let i = 1; i < values.length; i++) {
    const k = String(values[i][colMap['키']]).trim();
    if (k) existing[k] = true;
  }

  const deadlineDefault = Utilities.formatDate(
    new Date(today.getTime() + DEADLINE_DAYS_ * 86400000), TZ_, 'yyyy-MM-dd');

  const rows = [];
  INFO_KEYS_.forEach(function (k) {
    if (existing[k]) return;
    const row = new Array(Math.max(headers.length, INFO_HEADERS_.length)).fill('');
    row[colMap['키']] = k;
    row[colMap['값']] = (k === '마감일') ? deadlineDefault : DEFAULT_INFO_[k];
    rows.push(row);
  });
  if (rows.length) {
    const start = Math.max(sh.getLastRow(), 1) + 1;
    sh.getRange(start, 1, rows.length, rows[0].length).setValues(rows);
  }
}

/** 팀원 탭이 비어 있을 때만 가상 예시 4명을 넣는다. */
function ensureSampleMembers_(sh, today) {
  if (countDataRows_(sh) > 0) return;
  const headers = headerNames_(sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0]);
  const colMap = mapHeaders_(headers, MEMBER_HEADERS_);
  if (!hasAllHeaders_(colMap, MEMBER_HEADERS_)) return;

  const addedAt = Utilities.formatDate(today, TZ_, 'yyyy-MM-dd');
  const rows = SAMPLE_MEMBERS_.map(function (m, i) {
    const row = new Array(headers.length).fill('');
    row[colMap['id']] = 'm-' + pad2_(i + 1);
    row[colMap['닉네임']] = m.nickname;
    row[colMap['역할']] = m.role;
    row[colMap['추가일']] = addedAt;
    return row;
  });
  if (rows.length) sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
}

/** 할일 탭이 비어 있을 때만 가상 예시 12건을 넣는다. */
function ensureSampleTasks_(sh, today) {
  if (countDataRows_(sh) > 0) return;
  const headers = headerNames_(sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0]);
  const colMap = mapHeaders_(headers, TASK_HEADERS_);
  if (!hasAllHeaders_(colMap, TASK_HEADERS_)) return;

  const nowStr = Utilities.formatDate(today, TZ_, 'yyyy-MM-dd HH:mm:ss');
  const rows = SAMPLE_TASKS_.map(function (t, i) {
    const due = Utilities.formatDate(
      new Date(today.getTime() + t.dueOffset * 86400000), TZ_, 'yyyy-MM-dd');
    const row = new Array(headers.length).fill('');
    row[colMap['id']] = 't-' + pad2_(i + 1);
    row[colMap['제목']] = t.title;
    row[colMap['담당자']] = t.assignee;
    row[colMap['마감일']] = due;
    row[colMap['중요도']] = t.priority;
    row[colMap['상태']] = t.status;
    row[colMap['메모']] = t.memo;
    row[colMap['생성시각']] = nowStr;
    row[colMap['완료시각']] = (t.status === '완료') ? nowStr : '';
    return row;
  });
  if (rows.length) sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
}

/** 회의록 탭이 비어 있을 때만 가상 예시 4건을 넣는다. */
function ensureSampleMeetings_(sh, today) {
  if (countDataRows_(sh) > 0) return;
  const headers = headerNames_(sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0]);
  const colMap = mapHeaders_(headers, MEETING_HEADERS_);
  if (!hasAllHeaders_(colMap, MEETING_HEADERS_)) return;

  const nowStr = Utilities.formatDate(today, TZ_, 'yyyy-MM-dd HH:mm:ss');
  const rows = SAMPLE_MEETINGS_.map(function (m, i) {
    const date = Utilities.formatDate(
      new Date(today.getTime() - m.daysAgo * 86400000), TZ_, 'yyyy-MM-dd');
    const row = new Array(headers.length).fill('');
    row[colMap['id']] = 'mt-' + pad2_(i + 1);
    row[colMap['날짜']] = date;
    row[colMap['참석자']] = m.attendees.join(', ');
    row[colMap['논의요약']] = m.summary;
    row[colMap['결정사항']] = m.decisions;
    row[colMap['생성시각']] = nowStr;
    return row;
  });
  if (rows.length) sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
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


/* ==========================================================================
 *  화면(index.html)이 google.script.run 으로 부르는 함수들 — 읽기
 * ========================================================================== */

/**
 * 현황·할일·회의록·설정 화면에 필요한 데이터를 한 번에 돌려준다. (60초 캐시)
 * @return {Object} { ok, today, info, members[], tasks[], meetings[], priorities[], statuses[], updatedAt }
 */
function getData() {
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

    const data = buildData_();
    if (data.ok) {
      try {
        cache.put(CACHE_KEY_, JSON.stringify(data), CACHE_TTL_SEC_);
      } catch (e) {
        // 캐시 용량 초과 등은 조용히 넘어간다. (시트 조회는 그대로 동작)
      }
    }
    return data;
  } catch (err) {
    logError_(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

function buildData_() {
  const ss = openSS_();
  const infoSh = ss.getSheetByName(SHEET_INFO_);
  const memberSh = ss.getSheetByName(SHEET_MEMBERS_);
  const taskSh = ss.getSheetByName(SHEET_TASKS_);
  const meetingSh = ss.getSheetByName(SHEET_MEETINGS_);
  if (!infoSh || !memberSh || !taskSh || !meetingSh) {
    return { ok: false, message: '시트가 아직 준비되지 않았어요. 먼저 setupAll()을 실행해 주세요.' };
  }

  const now = new Date();
  const tasks = readTasks_(taskSh).sort(function (a, b) {
    if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
    if (a.id !== b.id) return a.id < b.id ? -1 : 1;
    return 0;
  });
  const meetings = readMeetings_(meetingSh).sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    if (a.id !== b.id) return a.id > b.id ? -1 : 1;
    return 0;
  });

  return {
    ok: true,
    today: Utilities.formatDate(now, TZ_, 'yyyy-MM-dd'),
    info: readInfo_(infoSh),
    members: readMembers_(memberSh),
    tasks: tasks,
    meetings: meetings,
    priorities: PRIORITIES_.slice(),
    statuses: STATUSES_.slice(),
    updatedAt: Utilities.formatDate(now, TZ_, 'HH:mm:ss')
  };
}

function readInfo_(sh) {
  const values = sh.getDataRange().getValues();
  const colMap = mapHeaders_(headerNames_(values.length ? values[0] : []), INFO_HEADERS_);
  const info = { teamName: '', course: '', topic: '', deadline: '' };
  for (let i = 1; i < values.length; i++) {
    const k = String(values[i][colMap['키']]).trim();
    const field = INFO_KEY_TO_FIELD_[k];
    if (!field) continue;
    const v = values[i][colMap['값']];
    info[field] = (field === 'deadline') ? toDateStr_(v) : String(v == null ? '' : v).trim();
  }
  return info;
}

function readMembers_(sh) {
  const values = sh.getDataRange().getValues();
  const colMap = mapHeaders_(headerNames_(values.length ? values[0] : []), MEMBER_HEADERS_);
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const id = String(row[colMap['id']]).trim();
    if (!id) continue;
    out.push({
      id: id,
      nickname: String(row[colMap['닉네임']]).trim(),
      role: String(row[colMap['역할']]).trim(),
      addedAt: toDateStr_(row[colMap['추가일']])
    });
  }
  return out;
}

function readTasks_(sh) {
  const values = sh.getDataRange().getValues();
  const colMap = mapHeaders_(headerNames_(values.length ? values[0] : []), TASK_HEADERS_);
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const id = String(row[colMap['id']]).trim();
    if (!id) continue;
    out.push({
      id: id,
      title: String(row[colMap['제목']]).trim(),
      assignee: String(row[colMap['담당자']]).trim(),
      dueDate: toDateStr_(row[colMap['마감일']]),
      priority: String(row[colMap['중요도']]).trim(),
      status: String(row[colMap['상태']]).trim(),
      memo: String(row[colMap['메모']]).trim(),
      createdAt: toDateTimeStr_(row[colMap['생성시각']]),
      doneAt: toDateTimeStr_(row[colMap['완료시각']])
    });
  }
  return out;
}

function readMeetings_(sh) {
  const values = sh.getDataRange().getValues();
  const colMap = mapHeaders_(headerNames_(values.length ? values[0] : []), MEETING_HEADERS_);
  const out = [];
  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    const id = String(row[colMap['id']]).trim();
    if (!id) continue;
    out.push({
      id: id,
      date: toDateStr_(row[colMap['날짜']]),
      attendees: String(row[colMap['참석자']]).split(',')
        .map(function (s) { return String(s).trim(); })
        .filter(function (s) { return s !== ''; }),
      summary: String(row[colMap['논의요약']]).trim(),
      decisions: String(row[colMap['결정사항']]).trim(),
      createdAt: toDateTimeStr_(row[colMap['생성시각']])
    });
  }
  return out;
}


/* ==========================================================================
 *  화면(index.html)이 google.script.run 으로 부르는 함수들 — 쓰기
 * ========================================================================== */

/**
 * 할 일 1건 추가.
 * @param {Object} input { title, assignee, dueDate, priority, status?, memo? }
 * @return {Object} { ok, id, data } 또는 { ok:false, message }
 */
function addTask(input) {
  try {
    const inp = input || {};
    const title = cleanText_(inp.title, MAX_TITLE_LEN_, '할 일 제목');
    if (!title) throw userErr_('할 일 제목을 적어 주세요.');
    const assignee = String(inp.assignee == null ? '' : inp.assignee).trim();
    if (!assignee) throw userErr_('담당자를 골라 주세요.');
    const dueDate = requireDate_(inp.dueDate, '마감일');
    const priority = pickOne_(inp.priority, PRIORITIES_, '중요도');
    const status = (inp.status == null || String(inp.status).trim() === '')
      ? '할일' : pickOne_(inp.status, STATUSES_, '상태');
    const memo = cleanText_(inp.memo, MAX_MEMO_LEN_, '메모');

    return withLock_(function () {
      const ss = openSS_();
      const taskSh = ss.getSheetByName(SHEET_TASKS_);
      const memberSh = ss.getSheetByName(SHEET_MEMBERS_);
      if (!taskSh || !memberSh) {
        return { ok: false, message: '시트가 아직 준비되지 않았어요. 먼저 setupAll()을 실행해 주세요.' };
      }

      const names = readMembers_(memberSh).map(function (m) { return m.nickname; });
      if (names.indexOf(assignee) < 0) {
        throw userErr_('담당자는 팀원 목록에 있는 닉네임만 고를 수 있어요.');
      }
      if (countDataRows_(taskSh) >= MAX_TASKS_) {
        throw userErr_('할 일이 너무 많아 더 이상 저장할 수 없어요.');
      }

      const values = taskSh.getDataRange().getValues();
      const headers = headerNames_(values.length ? values[0] : []);
      const colMap = mapHeaders_(headers, TASK_HEADERS_);
      if (!hasAllHeaders_(colMap, TASK_HEADERS_)) {
        return { ok: false, message: '할일 시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.' };
      }

      const nowStr = Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd HH:mm:ss');
      const rec = {
        id: newId_('t'),
        title: title,
        assignee: assignee,
        dueDate: dueDate,
        priority: priority,
        status: status,
        memo: memo,
        createdAt: nowStr,
        doneAt: status === '완료' ? nowStr : ''
      };
      const row = buildRow_(headers, TASK_HEADERS_, TASK_KEY_MAP_, rec);
      const nextRow = Math.max(taskSh.getLastRow(), 1) + 1;
      taskSh.getRange(nextRow, 1, 1, row.length).setValues([row]);

      clearCache_();
      return { ok: true, id: rec.id, data: buildData_() };
    });
  } catch (err) {
    logError_(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

/**
 * 할 일 1건의 상태를 바꾼다. (할일 · 진행중 · 완료)
 * @param {string} id
 * @param {string} status
 * @return {Object} { ok, id, status, data } 또는 { ok:false, message }
 */
function setTaskStatus(id, status) {
  try {
    const targetId = String(id == null ? '' : id).trim();
    if (!targetId) throw userErr_('상태를 바꿀 할 일을 찾지 못했어요.');
    const nextStatus = pickOne_(status, STATUSES_, '상태');

    return withLock_(function () {
      const ss = openSS_();
      const sh = ss.getSheetByName(SHEET_TASKS_);
      if (!sh) return { ok: false, message: '시트가 아직 준비되지 않았어요. 먼저 setupAll()을 실행해 주세요.' };

      const values = sh.getDataRange().getValues();
      const colMap = mapHeaders_(headerNames_(values.length ? values[0] : []), TASK_HEADERS_);
      if (!hasAllHeaders_(colMap, TASK_HEADERS_)) {
        return { ok: false, message: '할일 시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.' };
      }

      let rowIndex = -1; // 시트의 1-based 행 번호
      for (let i = 1; i < values.length; i++) {
        if (String(values[i][colMap['id']]).trim() === targetId) { rowIndex = i + 1; break; }
      }
      if (rowIndex < 0) throw userErr_('이미 삭제된 할 일이에요.');

      const nowStr = Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd HH:mm:ss');
      sh.getRange(rowIndex, colMap['상태'] + 1).setValue(nextStatus);
      sh.getRange(rowIndex, colMap['완료시각'] + 1).setValue(nextStatus === '완료' ? nowStr : '');

      clearCache_();
      return { ok: true, id: targetId, status: nextStatus, data: buildData_() };
    });
  } catch (err) {
    logError_(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

/**
 * 할 일 1건 삭제 (id 로 찾는다).
 * @param {string} id
 * @return {Object} { ok, id, data } 또는 { ok:false, message }
 */
function deleteTask(id) {
  try {
    const targetId = String(id == null ? '' : id).trim();
    if (!targetId) throw userErr_('삭제할 할 일을 찾지 못했어요.');

    return withLock_(function () {
      const ss = openSS_();
      const sh = ss.getSheetByName(SHEET_TASKS_);
      if (!sh) return { ok: false, message: '시트가 아직 준비되지 않았어요.' };

      const values = sh.getDataRange().getValues();
      if (values.length < 2) throw userErr_('이미 삭제된 할 일이에요.');
      const colMap = mapHeaders_(headerNames_(values[0]), TASK_HEADERS_);
      if (!hasAllHeaders_(colMap, TASK_HEADERS_)) {
        return { ok: false, message: '할일 시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.' };
      }

      let rowIndex = -1;
      for (let i = 1; i < values.length; i++) {
        if (String(values[i][colMap['id']]).trim() === targetId) { rowIndex = i + 1; break; }
      }
      if (rowIndex < 0) throw userErr_('이미 삭제된 할 일이에요.');

      sh.deleteRow(rowIndex);
      clearCache_();
      return { ok: true, id: targetId, data: buildData_() };
    });
  } catch (err) {
    logError_(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

/**
 * 회의록 1건 추가.
 * @param {Object} input { date, attendees[], summary, decisions? }
 * @return {Object} { ok, id, data } 또는 { ok:false, message }
 */
function addMeeting(input) {
  try {
    const inp = input || {};
    const date = requireDate_(inp.date, '회의 날짜');
    const summary = cleanText_(inp.summary, MAX_SUMMARY_LEN_, '논의 요약');
    if (!summary) throw userErr_('논의 요약을 한 줄이라도 적어 주세요.');
    const decisions = cleanText_(inp.decisions, MAX_DECISIONS_LEN_, '결정 사항');
    const rawAtt = Array.isArray(inp.attendees) ? inp.attendees : [];

    return withLock_(function () {
      const ss = openSS_();
      const meetingSh = ss.getSheetByName(SHEET_MEETINGS_);
      const memberSh = ss.getSheetByName(SHEET_MEMBERS_);
      if (!meetingSh || !memberSh) {
        return { ok: false, message: '시트가 아직 준비되지 않았어요. 먼저 setupAll()을 실행해 주세요.' };
      }

      const names = readMembers_(memberSh).map(function (m) { return m.nickname; });
      const attendees = [];
      for (let i = 0; i < rawAtt.length; i++) {
        const n = String(rawAtt[i] == null ? '' : rawAtt[i]).trim();
        if (n && names.indexOf(n) >= 0 && attendees.indexOf(n) < 0) attendees.push(n);
      }
      if (!attendees.length) throw userErr_('참석자를 한 명 이상 골라 주세요.');
      if (countDataRows_(meetingSh) >= MAX_MEETINGS_) {
        throw userErr_('회의록이 너무 많아 더 이상 저장할 수 없어요.');
      }

      const values = meetingSh.getDataRange().getValues();
      const headers = headerNames_(values.length ? values[0] : []);
      const colMap = mapHeaders_(headers, MEETING_HEADERS_);
      if (!hasAllHeaders_(colMap, MEETING_HEADERS_)) {
        return { ok: false, message: '회의록 시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.' };
      }

      const rec = {
        id: newId_('mt'),
        date: date,
        attendees: attendees.join(', '),
        summary: summary,
        decisions: decisions,
        createdAt: Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd HH:mm:ss')
      };
      const row = buildRow_(headers, MEETING_HEADERS_, MEETING_KEY_MAP_, rec);
      const nextRow = Math.max(meetingSh.getLastRow(), 1) + 1;
      meetingSh.getRange(nextRow, 1, 1, row.length).setValues([row]);

      clearCache_();
      return { ok: true, id: rec.id, data: buildData_() };
    });
  } catch (err) {
    logError_(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

/**
 * 회의록 1건 삭제 (id 로 찾는다).
 * @param {string} id
 * @return {Object} { ok, id, data } 또는 { ok:false, message }
 */
function deleteMeeting(id) {
  try {
    const targetId = String(id == null ? '' : id).trim();
    if (!targetId) throw userErr_('삭제할 회의록을 찾지 못했어요.');

    return withLock_(function () {
      const ss = openSS_();
      const sh = ss.getSheetByName(SHEET_MEETINGS_);
      if (!sh) return { ok: false, message: '시트가 아직 준비되지 않았어요.' };

      const values = sh.getDataRange().getValues();
      if (values.length < 2) throw userErr_('이미 삭제된 회의록이에요.');
      const colMap = mapHeaders_(headerNames_(values[0]), MEETING_HEADERS_);
      if (!hasAllHeaders_(colMap, MEETING_HEADERS_)) {
        return { ok: false, message: '회의록 시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.' };
      }

      let rowIndex = -1;
      for (let i = 1; i < values.length; i++) {
        if (String(values[i][colMap['id']]).trim() === targetId) { rowIndex = i + 1; break; }
      }
      if (rowIndex < 0) throw userErr_('이미 삭제된 회의록이에요.');

      sh.deleteRow(rowIndex);
      clearCache_();
      return { ok: true, id: targetId, data: buildData_() };
    });
  } catch (err) {
    logError_(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

/**
 * 조 정보(조 이름·과목명·과제 주제·마감일) 저장.
 * @param {Object} input { teamName, course, topic?, deadline }
 * @return {Object} { ok, data } 또는 { ok:false, message }
 */
function updateInfo(input) {
  try {
    const inp = input || {};
    const teamName = cleanText_(inp.teamName, MAX_NAME_LEN_, '조 이름');
    if (!teamName) throw userErr_('조 이름을 적어 주세요.');
    const course = cleanText_(inp.course, MAX_NAME_LEN_, '과목명');
    if (!course) throw userErr_('과목명을 적어 주세요.');
    const topic = cleanText_(inp.topic, MAX_TOPIC_LEN_, '과제 주제');
    const deadline = requireDate_(inp.deadline, '마감일');

    const values_ = { '조이름': teamName, '과목명': course, '과제주제': topic, '마감일': deadline };

    return withLock_(function () {
      const ss = openSS_();
      const sh = ss.getSheetByName(SHEET_INFO_);
      if (!sh) return { ok: false, message: '시트가 아직 준비되지 않았어요. 먼저 setupAll()을 실행해 주세요.' };

      const values = sh.getDataRange().getValues();
      const headers = headerNames_(values.length ? values[0] : []);
      const colMap = mapHeaders_(headers, INFO_HEADERS_);
      if (!hasAllHeaders_(colMap, INFO_HEADERS_)) {
        return { ok: false, message: '조정보 시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.' };
      }

      const existing = {};
      for (let i = 1; i < values.length; i++) {
        const k = String(values[i][colMap['키']]).trim();
        if (k) existing[k] = i + 1; // 1-based 행 번호
      }

      const appendRows = [];
      INFO_KEYS_.forEach(function (k) {
        if (existing[k]) {
          sh.getRange(existing[k], colMap['값'] + 1).setValue(values_[k]);
        } else {
          const row = new Array(Math.max(headers.length, INFO_HEADERS_.length)).fill('');
          row[colMap['키']] = k;
          row[colMap['값']] = values_[k];
          appendRows.push(row);
        }
      });
      if (appendRows.length) {
        const start = Math.max(sh.getLastRow(), 1) + 1;
        sh.getRange(start, 1, appendRows.length, appendRows[0].length).setValues(appendRows);
      }

      clearCache_();
      return { ok: true, data: buildData_() };
    });
  } catch (err) {
    logError_(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

/**
 * 팀원 추가 (닉네임·역할만 받는다).
 * @param {Object} input { nickname, role }
 * @return {Object} { ok, id, data } 또는 { ok:false, message }
 */
function addMember(input) {
  try {
    const inp = input || {};
    const nickname = cleanText_(inp.nickname, MAX_NICKNAME_LEN_, '닉네임');
    if (!nickname) throw userErr_('닉네임을 적어 주세요.');
    if (nickname.indexOf(',') >= 0) throw userErr_('닉네임에는 쉼표(,)를 쓸 수 없어요.');
    const role = cleanText_(inp.role, MAX_ROLE_LEN_, '역할');
    if (!role) throw userErr_('역할을 적어 주세요.');

    return withLock_(function () {
      const ss = openSS_();
      const sh = ss.getSheetByName(SHEET_MEMBERS_);
      if (!sh) return { ok: false, message: '시트가 아직 준비되지 않았어요. 먼저 setupAll()을 실행해 주세요.' };

      const values = sh.getDataRange().getValues();
      const headers = headerNames_(values.length ? values[0] : []);
      const colMap = mapHeaders_(headers, MEMBER_HEADERS_);
      if (!hasAllHeaders_(colMap, MEMBER_HEADERS_)) {
        return { ok: false, message: '팀원 시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.' };
      }
      if (countDataRows_(sh) >= MAX_MEMBERS_) throw userErr_('팀원은 ' + MAX_MEMBERS_ + '명까지 넣을 수 있어요.');

      for (let i = 1; i < values.length; i++) {
        if (String(values[i][colMap['닉네임']]).trim() === nickname) {
          throw userErr_('이미 같은 닉네임(' + nickname + ')이 있어요.');
        }
      }

      const rec = {
        id: newId_('m'),
        nickname: nickname,
        role: role,
        addedAt: Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd')
      };
      const row = buildRow_(headers, MEMBER_HEADERS_, MEMBER_KEY_MAP_, rec);
      const nextRow = Math.max(sh.getLastRow(), 1) + 1;
      sh.getRange(nextRow, 1, 1, row.length).setValues([row]);

      clearCache_();
      return { ok: true, id: rec.id, data: buildData_() };
    });
  } catch (err) {
    logError_(err);
    return { ok: false, message: friendlyError_(err) };
  }
}

/**
 * 팀원 편집 (닉네임·역할). 닉네임을 바꾸면 할일 담당자·회의록 참석자도 함께 바꾼다.
 * @param {Object} input { id, nickname, role }
 * @return {Object} { ok, id, data } 또는 { ok:false, message }
 */
function updateMember(input) {
  try {
    const inp = input || {};
    const targetId = String(inp.id == null ? '' : inp.id).trim();
    if (!targetId) throw userErr_('편집할 팀원을 찾지 못했어요.');
    const nickname = cleanText_(inp.nickname, MAX_NICKNAME_LEN_, '닉네임');
    if (!nickname) throw userErr_('닉네임을 적어 주세요.');
    if (nickname.indexOf(',') >= 0) throw userErr_('닉네임에는 쉼표(,)를 쓸 수 없어요.');
    const role = cleanText_(inp.role, MAX_ROLE_LEN_, '역할');
    if (!role) throw userErr_('역할을 적어 주세요.');

    return withLock_(function () {
      const ss = openSS_();
      const memberSh = ss.getSheetByName(SHEET_MEMBERS_);
      const taskSh = ss.getSheetByName(SHEET_TASKS_);
      const meetingSh = ss.getSheetByName(SHEET_MEETINGS_);
      if (!memberSh || !taskSh || !meetingSh) {
        return { ok: false, message: '시트가 아직 준비되지 않았어요. 먼저 setupAll()을 실행해 주세요.' };
      }

      const mValues = memberSh.getDataRange().getValues();
      const mColMap = mapHeaders_(headerNames_(mValues.length ? mValues[0] : []), MEMBER_HEADERS_);
      if (!hasAllHeaders_(mColMap, MEMBER_HEADERS_)) {
        return { ok: false, message: '팀원 시트 헤더가 일부 비어 있어요. setupAll()을 다시 실행해 주세요.' };
      }

      let rowIndex = -1;
      let oldNickname = '';
      for (let i = 1; i < mValues.length; i++) {
        if (String(mValues[i][mColMap['id']]).trim() === targetId) {
          rowIndex = i + 1;
          oldNickname = String(mValues[i][mColMap['닉네임']]).trim();
          break;
        }
      }
      if (rowIndex < 0) throw userErr_('이미 삭제된 팀원이에요.');

      for (let i = 1; i < mValues.length; i++) {
        if (i + 1 === rowIndex) continue;
        if (String(mValues[i][mColMap['닉네임']]).trim() === nickname) {
          throw userErr_('이미 같은 닉네임(' + nickname + ')이 있어요.');
        }
      }

      memberSh.getRange(rowIndex, mColMap['닉네임'] + 1).setValue(nickname);
      memberSh.getRange(rowIndex, mColMap['역할'] + 1).setValue(role);

      if (oldNickname && oldNickname !== nickname) {
        // 할일 담당자 갱신
        const tValues = taskSh.getDataRange().getValues();
        const tColMap = mapHeaders_(headerNames_(tValues.length ? tValues[0] : []), TASK_HEADERS_);
        if (hasAllHeaders_(tColMap, TASK_HEADERS_)) {
          for (let i = 1; i < tValues.length; i++) {
            if (String(tValues[i][tColMap['담당자']]).trim() === oldNickname) {
              taskSh.getRange(i + 1, tColMap['담당자'] + 1).setValue(nickname);
            }
          }
        }
        // 회의록 참석자 갱신
        const mtValues = meetingSh.getDataRange().getValues();
        const mtColMap = mapHeaders_(headerNames_(mtValues.length ? mtValues[0] : []), MEETING_HEADERS_);
        if (hasAllHeaders_(mtColMap, MEETING_HEADERS_)) {
          for (let i = 1; i < mtValues.length; i++) {
            const list = String(mtValues[i][mtColMap['참석자']]).split(',')
              .map(function (s) { return String(s).trim(); })
              .filter(function (s) { return s !== ''; });
            let changed = false;
            for (let j = 0; j < list.length; j++) {
              if (list[j] === oldNickname) { list[j] = nickname; changed = true; }
            }
            if (changed) meetingSh.getRange(i + 1, mtColMap['참석자'] + 1).setValue(list.join(', '));
          }
        }
      }

      clearCache_();
      return { ok: true, id: targetId, data: buildData_() };
    });
  } catch (err) {
    logError_(err);
    return { ok: false, message: friendlyError_(err) };
  }
}


/* ==========================================================================
 *  공통 도우미
 * ========================================================================== */

const TASK_KEY_MAP_ = {
  'id': 'id', '제목': 'title', '담당자': 'assignee', '마감일': 'dueDate', '중요도': 'priority',
  '상태': 'status', '메모': 'memo', '생성시각': 'createdAt', '완료시각': 'doneAt'
};
const MEMBER_KEY_MAP_ = { 'id': 'id', '닉네임': 'nickname', '역할': 'role', '추가일': 'addedAt' };
const MEETING_KEY_MAP_ = {
  'id': 'id', '날짜': 'date', '참석자': 'attendees', '논의요약': 'summary',
  '결정사항': 'decisions', '생성시각': 'createdAt'
};

/** 헤더 순서대로 한 줄(row)을 만든다. 열 순서가 바뀌어도 이름으로 찾는다. */
function buildRow_(headers, required, keyMap, rec) {
  const colMap = mapHeaders_(headers, required);
  const row = new Array(headers.length).fill('');
  Object.keys(keyMap).forEach(function (header) {
    const idx = colMap[header];
    if (idx < 0) return;
    const v = rec[keyMap[header]];
    row[idx] = (v == null) ? '' : v;
  });
  return row;
}

function openSS_() {
  if (!SPREADSHEET_ID || SPREADSHEET_ID === '여기에_시트_ID') {
    throw userErr_('시트 ID가 아직 연결되지 않았어요. Code.gs의 SPREADSHEET_ID를 확인해 주세요.');
  }
  return SpreadsheetApp.openById(SPREADSHEET_ID);
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(LOCK_WAIT_MS_)) {
    throw userErr_('다른 사람이 저장 중이에요. 잠시 뒤 다시 시도해 주세요.');
  }
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function clearCache_() {
  try {
    CacheService.getScriptCache().remove(CACHE_KEY_);
  } catch (e) {
    // 캐시를 못 비워도 시트 저장은 끝났다. 다음 조회는 캐시 만료(60초) 뒤 새로 읽는다.
  }
}

function headerNames_(row) {
  const out = [];
  for (let i = 0; i < row.length; i++) out.push(String(row[i] == null ? '' : row[i]).trim());
  return out;
}

function mapHeaders_(headers, required) {
  const map = {};
  for (let i = 0; i < required.length; i++) {
    let idx = -1;
    for (let j = 0; j < headers.length; j++) {
      if (headers[j] === required[i]) { idx = j; break; }
    }
    map[required[i]] = idx;
  }
  return map;
}

function hasAllHeaders_(colMap, required) {
  for (let i = 0; i < required.length; i++) {
    if (colMap[required[i]] == null || colMap[required[i]] < 0) return false;
  }
  return true;
}

function countDataRows_(sh) {
  if (sh.getLastRow() < 2) return 0;
  const values = sh.getDataRange().getValues();
  let n = 0;
  for (let i = 1; i < values.length; i++) {
    for (let j = 0; j < values[i].length; j++) {
      if (String(values[i][j] == null ? '' : values[i][j]).trim() !== '') { n++; break; }
    }
  }
  return n;
}

function isHeaderRowEmpty_(sh) {
  const lastCol = Math.max(sh.getLastColumn(), 1);
  const row = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  for (let i = 0; i < row.length; i++) {
    if (String(row[i] == null ? '' : row[i]).trim() !== '') return false;
  }
  return true;
}

function pad2_(n) { return n < 10 ? '0' + n : String(n); }

function newId_(prefix) {
  const t = Date.now().toString(36);
  const r = Math.random().toString(36).slice(2, 6);
  return prefix + '-' + t + r;
}

function toDateStr_(v) {
  if (v instanceof Date && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, TZ_, 'yyyy-MM-dd');
  }
  const s = String(v == null ? '' : v).trim();
  if (!s) return '';
  const m = s.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
  if (m) return m[1] + '-' + pad2_(Number(m[2])) + '-' + pad2_(Number(m[3]));
  return s.slice(0, 10);
}

function toDateTimeStr_(v) {
  if (v instanceof Date && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, TZ_, 'yyyy-MM-dd HH:mm:ss');
  }
  return String(v == null ? '' : v).trim();
}

function isValidDateStr_(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const parts = s.split('-');
  const y = Number(parts[0]), m = Number(parts[1]), d = Number(parts[2]);
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function requireDate_(v, label) {
  const s = toDateStr_(v);
  if (!isValidDateStr_(s)) throw userErr_(label + '을(를) 올바른 날짜(예: 2026-12-31)로 적어 주세요.');
  return s;
}

function cleanText_(v, maxLen, label) {
  const s = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  if (s.length > maxLen) throw userErr_(label + '은(는) ' + maxLen + '자까지 적을 수 있어요.');
  return s;
}

function pickOne_(v, allowed, label) {
  const s = String(v == null ? '' : v).trim();
  if (!s) throw userErr_(label + '를 골라 주세요.');
  if (allowed.indexOf(s) < 0) throw userErr_(label + '는 ' + allowed.join('·') + ' 중 하나만 고를 수 있어요.');
  return s;
}

function userErr_(msg) {
  const e = new Error(msg);
  e.userMessage = msg;
  return e;
}

function logError_(err) {
  // 사용자가 고칠 수 있는 입력 오류(userMessage)는 기록하지 않고, 예상 밖 오류만 남긴다.
  if (err && err.userMessage) return;
  console.error(err);
}

function friendlyError_(err) {
  if (err && err.userMessage) return err.userMessage;
  return '잠시 뒤 다시 시도해 주세요. 문제가 계속되면 시트를 확인해 주세요.';
}
