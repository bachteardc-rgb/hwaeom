/**
 * ============================================================================
 *  신도대장 — 사찰 종무행정 통합장부 (100% Google Apps Script 단독 웹 앱)
 * ----------------------------------------------------------------------------
 *  · 구글 시트 4개 탭을 그대로 데이터베이스로 쓴다.
 *        1) 가족대장    : 가족ID, 가족대표, 주소, 연락처
 *        2) 가족구성원  : 구성원ID, 가족ID, 관계, 이름, 생년월일
 *        3) 영가명단    : 영가ID, 가족ID, 망인관계, 본관, 호칭, 영가이름, 제사일
 *        4) 기도접수    : 접수ID, 가족ID, 접수년도, 기도종류, 기도접수일, 기도비
 *  · 화면(index.html)은 google.script.run.withSuccessHandler(...).api(action, payload)
 *    로 아래 api(action, payload) 한 곳만 부른다. 허용된 action만 실행한다.
 *  · 시트에 처음 연결되면 setupAll()을 한 번 실행한다.
 *      - 4개 탭이 없으면 만들고, 비어 있으면 예시 20가족을 넣는다.
 *      - 이미 자료(예: 신도대장_통합.xlsx를 올려 만든 시트)가 있으면 덮어쓰지 않는다.
 *  · expandTo200Families()를 실행하면 기존 가족은 그대로 두고 FAM-021~FAM-200을 더한다.
 *  · 신규 등록(addFamily·addMember·addSpirit·addPrayer)과 수정·삭제는
 *    LockService로 잠가 번호가 겹치지 않게 한다.
 *
 *  [시트 참조는 한 곳뿐]
 *  아래 getSS_() 안의 getActiveSpreadsheet() 호출 한 줄이 전부다.
 *  시트에서 '확장 프로그램 > Apps Script'로 연 컨테이너 바운드 프로젝트로 쓴다.
 * ============================================================================
 */

var TZ_ = 'Asia/Seoul';

var SHEET_NAMES_ = {
  families: '가족대장',
  members: '가족구성원',
  spirits: '영가명단',
  prayers: '기도접수'
};

var HEADERS_ = {
  families: ['가족ID', '가족대표', '주소', '연락처'],
  members: ['구성원ID', '가족ID', '관계', '이름', '생년월일'],
  spirits: ['영가ID', '가족ID', '망인관계', '본관', '호칭', '영가이름', '제사일'],
  prayers: ['접수ID', '가족ID', '접수년도', '기도종류', '기도접수일', '기도비']
};

var PRAYER_TYPES_ = ['백중기도', '초하루', '인등', '입춘기도', '천도재'];
var RELATIONS_ = ['본인', '배우자', '자녀', '손주', '며느리', '사위', '기타'];
var SPIRIT_RELATIONS_ = ['망부', '망모', '선고', '선비', '조부', '조모', '기타'];
var TITLES_ = ['후인', '유인'];
var DEFAULT_FEE_ = { '백중기도': 200000, '초하루': 50000, '인등': 100000, '입춘기도': 100000, '천도재': 300000 };

// 여성 망인: 호칭 '유인' / 남성 망인: 호칭 '후인'
var FEMALE_SPIRIT_RELATIONS_ = { '망모': true, '조모': true, '선비': true };
var MALE_SPIRIT_RELATIONS_ = { '망부': true, '조부': true, '선고': true };

// ---------------------------------------------------------------------------
// 시드 데이터 (20가족 · 구성원 73명 · 영가 42위 · 기도접수 60건, 백중기도 11가족)
// build_xlsx.py가 같은 데이터를 xlsx와 index.html 체험 모드에도 넣어 준다.
// ---------------------------------------------------------------------------

// <SEED_JSON_BEGIN>
var SEED_JSON_ = '{"families":[{"id":"FAM-001","name":"김철수","address":"서울특별시 강남구 가상로 1길 10","phone":"010-****-0101"},{"id":"FAM-002","name":"이순자","address":"서울특별시 강남구 가상로 2길 14","phone":"010-****-0102"},{"id":"FAM-003","name":"박상철","address":"서울특별시 강남구 가상로 3길 8","phone":"010-****-0103"},{"id":"FAM-004","name":"최영호","address":"서울특별시 강남구 가상로 4길 21","phone":"010-****-0104"},{"id":"FAM-005","name":"정만수","address":"서울특별시 강남구 가상로 5길 3","phone":"010-****-0105"},{"id":"FAM-006","name":"강기석","address":"서울특별시 강남구 가상로 6길 17","phone":"010-****-0106"},{"id":"FAM-007","name":"조승현","address":"서울특별시 강남구 가상로 7길 6","phone":"010-****-0107"},{"id":"FAM-008","name":"임태식","address":"서울특별시 강남구 가상로 8길 12","phone":"010-****-0108"},{"id":"FAM-009","name":"한광수","address":"서울특별시 강남구 가상로 9길 24","phone":"010-****-0109"},{"id":"FAM-010","name":"서정웅","address":"서울특별시 강남구 가상로 10길 5","phone":"010-****-0110"},{"id":"FAM-011","name":"안병철","address":"서울특별시 강남구 가상로 11길 9","phone":"010-****-0111"},{"id":"FAM-012","name":"신태현","address":"서울특별시 강남구 가상로 12길 2","phone":"010-****-0112"},{"id":"FAM-013","name":"송학수","address":"서울특별시 강남구 가상로 13길 15","phone":"010-****-0113"},{"id":"FAM-014","name":"권영식","address":"서울특별시 강남구 가상로 14길 7","phone":"010-****-0114"},{"id":"FAM-015","name":"황석민","address":"서울특별시 강남구 가상로 15길 30","phone":"010-****-0115"},{"id":"FAM-016","name":"오영수","address":"서울특별시 강남구 가상로 16길 11","phone":"010-****-0116"},{"id":"FAM-017","name":"배성호","address":"서울특별시 강남구 가상로 17길 4","phone":"010-****-0117"},{"id":"FAM-018","name":"문재호","address":"서울특별시 강남구 가상로 18길 19","phone":"010-****-0118"},{"id":"FAM-019","name":"유재훈","address":"서울특별시 강남구 가상로 19길 22","phone":"010-****-0119"},{"id":"FAM-020","name":"장승우","address":"서울특별시 강남구 가상로 20길 8","phone":"010-****-0120"}],"members":[{"id":"MEM-001","familyId":"FAM-001","relation":"본인","name":"김철수","birth":"1952-03-14"},{"id":"MEM-002","familyId":"FAM-001","relation":"배우자","name":"박영자","birth":"1954-07-21"},{"id":"MEM-003","familyId":"FAM-001","relation":"자녀","name":"김성민","birth":"1979-05-03"},{"id":"MEM-004","familyId":"FAM-001","relation":"자녀","name":"김성은","birth":"1982-11-19"},{"id":"MEM-005","familyId":"FAM-002","relation":"본인","name":"이순자","birth":"1948-10-02"},{"id":"MEM-006","familyId":"FAM-002","relation":"자녀","name":"박정훈","birth":"1974-04-18"},{"id":"MEM-007","familyId":"FAM-002","relation":"며느리","name":"최은영","birth":"1976-08-30"},{"id":"MEM-008","familyId":"FAM-002","relation":"손주","name":"박시우","birth":"2005-06-22"},{"id":"MEM-009","familyId":"FAM-003","relation":"본인","name":"박상철","birth":"1961-06-25"},{"id":"MEM-010","familyId":"FAM-003","relation":"배우자","name":"정미숙","birth":"1963-02-17"},{"id":"MEM-011","familyId":"FAM-003","relation":"자녀","name":"박지훈","birth":"1988-09-12"},{"id":"MEM-012","familyId":"FAM-003","relation":"자녀","name":"박지영","birth":"1991-12-05"},{"id":"MEM-013","familyId":"FAM-004","relation":"본인","name":"최영호","birth":"1957-12-09"},{"id":"MEM-014","familyId":"FAM-004","relation":"배우자","name":"한정옥","birth":"1959-08-14"},{"id":"MEM-015","familyId":"FAM-004","relation":"자녀","name":"최성우","birth":"1983-03-30"},{"id":"MEM-016","familyId":"FAM-004","relation":"손주","name":"최예준","birth":"2012-04-02"},{"id":"MEM-017","familyId":"FAM-005","relation":"본인","name":"정만수","birth":"1945-01-30"},{"id":"MEM-018","familyId":"FAM-005","relation":"배우자","name":"오복자","birth":"1947-05-06"},{"id":"MEM-019","familyId":"FAM-005","relation":"자녀","name":"정호영","birth":"1972-07-28"},{"id":"MEM-020","familyId":"FAM-005","relation":"사위","name":"윤태수","birth":"1974-02-15"},{"id":"MEM-021","familyId":"FAM-006","relation":"본인","name":"강기석","birth":"1968-04-11"},{"id":"MEM-022","familyId":"FAM-006","relation":"배우자","name":"윤혜경","birth":"1970-09-23"},{"id":"MEM-023","familyId":"FAM-006","relation":"자녀","name":"강민준","birth":"1997-01-15"},{"id":"MEM-024","familyId":"FAM-007","relation":"본인","name":"조승현","birth":"1965-08-19"},{"id":"MEM-025","familyId":"FAM-007","relation":"배우자","name":"김영림","birth":"1967-03-02"},{"id":"MEM-026","familyId":"FAM-007","relation":"자녀","name":"조은호","birth":"1992-05-27"},{"id":"MEM-027","familyId":"FAM-007","relation":"자녀","name":"조은비","birth":"1995-10-04"},{"id":"MEM-028","familyId":"FAM-008","relation":"본인","name":"임태식","birth":"1950-11-22"},{"id":"MEM-029","familyId":"FAM-008","relation":"배우자","name":"송명자","birth":"1952-06-15"},{"id":"MEM-030","familyId":"FAM-008","relation":"자녀","name":"임재현","birth":"1976-12-01"},{"id":"MEM-031","familyId":"FAM-008","relation":"손주","name":"임채원","birth":"2006-03-17"},{"id":"MEM-032","familyId":"FAM-009","relation":"본인","name":"한광수","birth":"1963-02-08"},{"id":"MEM-033","familyId":"FAM-009","relation":"배우자","name":"신옥란","birth":"1965-07-19"},{"id":"MEM-034","familyId":"FAM-009","relation":"자녀","name":"한지민","birth":"1990-01-23"},{"id":"MEM-035","familyId":"FAM-009","relation":"자녀","name":"한도현","birth":"1993-09-05"},{"id":"MEM-036","familyId":"FAM-010","relation":"본인","name":"서정웅","birth":"1971-09-14"},{"id":"MEM-037","familyId":"FAM-010","relation":"배우자","name":"이하나","birth":"1973-12-30"},{"id":"MEM-038","familyId":"FAM-010","relation":"자녀","name":"서예린","birth":"2002-04-21"},{"id":"MEM-039","familyId":"FAM-011","relation":"본인","name":"안병철","birth":"1954-05-27"},{"id":"MEM-040","familyId":"FAM-011","relation":"배우자","name":"홍경자","birth":"1956-01-12"},{"id":"MEM-041","familyId":"FAM-011","relation":"자녀","name":"안성호","birth":"1980-08-03"},{"id":"MEM-042","familyId":"FAM-011","relation":"손주","name":"안유진","birth":"2010-05-14"},{"id":"MEM-043","familyId":"FAM-012","relation":"본인","name":"신태현","birth":"1959-10-16"},{"id":"MEM-044","familyId":"FAM-012","relation":"배우자","name":"전혜숙","birth":"1961-04-28"},{"id":"MEM-045","familyId":"FAM-012","relation":"자녀","name":"신동현","birth":"1987-07-11"},{"id":"MEM-046","familyId":"FAM-013","relation":"본인","name":"송학수","birth":"1949-07-04"},{"id":"MEM-047","familyId":"FAM-013","relation":"배우자","name":"임순희","birth":"1951-03-18"},{"id":"MEM-048","familyId":"FAM-013","relation":"자녀","name":"송민석","birth":"1975-09-09"},{"id":"MEM-049","familyId":"FAM-013","relation":"손주","name":"송하린","birth":"2004-02-11"},{"id":"MEM-050","familyId":"FAM-014","relation":"본인","name":"권영식","birth":"1966-12-01"},{"id":"MEM-051","familyId":"FAM-014","relation":"배우자","name":"박현주","birth":"1968-08-06"},{"id":"MEM-052","familyId":"FAM-014","relation":"자녀","name":"권태윤","birth":"1994-06-17"},{"id":"MEM-053","familyId":"FAM-015","relation":"본인","name":"황석민","birth":"1953-03-20"},{"id":"MEM-054","familyId":"FAM-015","relation":"배우자","name":"김춘자","birth":"1955-10-25"},{"id":"MEM-055","familyId":"FAM-015","relation":"자녀","name":"황종민","birth":"1979-01-05"},{"id":"MEM-056","familyId":"FAM-015","relation":"손주","name":"유가은","birth":"2009-07-08"},{"id":"MEM-057","familyId":"FAM-016","relation":"본인","name":"오영수","birth":"1974-02-13"},{"id":"MEM-058","familyId":"FAM-016","relation":"배우자","name":"강지수","birth":"1976-06-09"},{"id":"MEM-059","familyId":"FAM-016","relation":"자녀","name":"오하람","birth":"2003-09-02"},{"id":"MEM-060","familyId":"FAM-017","relation":"본인","name":"배성호","birth":"1956-08-28"},{"id":"MEM-061","familyId":"FAM-017","relation":"배우자","name":"조정희","birth":"1958-05-11"},{"id":"MEM-062","familyId":"FAM-017","relation":"자녀","name":"배선우","birth":"1982-02-08"},{"id":"MEM-063","familyId":"FAM-017","relation":"손주","name":"배시윤","birth":"2014-03-05"},{"id":"MEM-064","familyId":"FAM-018","relation":"본인","name":"문재호","birth":"1960-11-07"},{"id":"MEM-065","familyId":"FAM-018","relation":"배우자","name":"신경애","birth":"1962-09-27"},{"id":"MEM-066","familyId":"FAM-018","relation":"자녀","name":"문하영","birth":"1989-04-14"},{"id":"MEM-067","familyId":"FAM-019","relation":"본인","name":"유재훈","birth":"1958-06-03"},{"id":"MEM-068","familyId":"FAM-019","relation":"배우자","name":"최미란","birth":"1960-02-19"},{"id":"MEM-069","familyId":"FAM-019","relation":"자녀","name":"유성민","birth":"1985-11-15"},{"id":"MEM-070","familyId":"FAM-019","relation":"손주","name":"유지우","birth":"2015-01-21"},{"id":"MEM-071","familyId":"FAM-020","relation":"본인","name":"장승우","birth":"1982-10-09"},{"id":"MEM-072","familyId":"FAM-020","relation":"배우자","name":"이수빈","birth":"1984-07-15"},{"id":"MEM-073","familyId":"FAM-020","relation":"자녀","name":"장이안","birth":"2011-03-22"}],"spirits":[{"id":"SPR-001","familyId":"FAM-001","relation":"망부","clan":"김해","title":"후인","name":"김두식","memorialDay":"음력 2월 15일"},{"id":"SPR-002","familyId":"FAM-001","relation":"망모","clan":"경주","title":"유인","name":"이말순","memorialDay":"음력 7월 8일"},{"id":"SPR-003","familyId":"FAM-002","relation":"망부","clan":"경주","title":"후인","name":"이기환","memorialDay":"음력 10월 3일"},{"id":"SPR-004","familyId":"FAM-002","relation":"망모","clan":"밀양","title":"유인","name":"박복순","memorialDay":"음력 5월 19일"},{"id":"SPR-005","familyId":"FAM-003","relation":"선고","clan":"밀양","title":"후인","name":"박만석","memorialDay":"음력 12월 4일"},{"id":"SPR-006","familyId":"FAM-003","relation":"선비","clan":"김해","title":"유인","name":"김옥선","memorialDay":"음력 3월 22일"},{"id":"SPR-007","familyId":"FAM-004","relation":"망부","clan":"전주","title":"후인","name":"최석봉","memorialDay":"음력 1월 11일"},{"id":"SPR-008","familyId":"FAM-004","relation":"망모","clan":"광산","title":"유인","name":"김순례","memorialDay":"음력 9월 6일"},{"id":"SPR-009","familyId":"FAM-005","relation":"망부","clan":"동래","title":"후인","name":"정기택","memorialDay":"음력 2월 2일"},{"id":"SPR-010","familyId":"FAM-005","relation":"망모","clan":"안동","title":"유인","name":"권정임","memorialDay":"음력 6월 24일"},{"id":"SPR-011","familyId":"FAM-005","relation":"조모","clan":"안동","title":"유인","name":"권달임","memorialDay":"음력 8월 16일"},{"id":"SPR-012","familyId":"FAM-006","relation":"망부","clan":"진주","title":"후인","name":"강병국","memorialDay":"음력 4월 9일"},{"id":"SPR-013","familyId":"FAM-006","relation":"망모","clan":"함안","title":"유인","name":"조옥희","memorialDay":"음력 11월 18일"},{"id":"SPR-014","familyId":"FAM-007","relation":"선고","clan":"창녕","title":"후인","name":"조영달","memorialDay":"음력 7월 21일"},{"id":"SPR-015","familyId":"FAM-007","relation":"선비","clan":"파평","title":"유인","name":"윤봉순","memorialDay":"음력 2월 27일"},{"id":"SPR-016","familyId":"FAM-008","relation":"망부","clan":"나주","title":"후인","name":"임환수","memorialDay":"음력 3월 8일"},{"id":"SPR-017","familyId":"FAM-008","relation":"망모","clan":"청주","title":"유인","name":"한복순","memorialDay":"음력 10월 15일"},{"id":"SPR-018","familyId":"FAM-009","relation":"망부","clan":"청주","title":"후인","name":"한석구","memorialDay":"음력 5월 5일"},{"id":"SPR-019","familyId":"FAM-009","relation":"망모","clan":"의령","title":"유인","name":"구말자","memorialDay":"음력 12월 20일"},{"id":"SPR-020","familyId":"FAM-010","relation":"선고","clan":"달성","title":"후인","name":"서동만","memorialDay":"음력 9월 12일"},{"id":"SPR-021","familyId":"FAM-010","relation":"선비","clan":"김해","title":"유인","name":"장정순","memorialDay":"음력 4월 26일"},{"id":"SPR-022","familyId":"FAM-011","relation":"망부","clan":"순흥","title":"후인","name":"안재호","memorialDay":"음력 1월 20일"},{"id":"SPR-023","familyId":"FAM-011","relation":"망모","clan":"진주","title":"유인","name":"정순임","memorialDay":"음력 7월 14일"},{"id":"SPR-024","familyId":"FAM-012","relation":"망부","clan":"평산","title":"후인","name":"신건수","memorialDay":"음력 3월 3일"},{"id":"SPR-025","familyId":"FAM-012","relation":"망모","clan":"연안","title":"유인","name":"차복례","memorialDay":"음력 6월 10일"},{"id":"SPR-026","familyId":"FAM-012","relation":"조모","clan":"연안","title":"유인","name":"차복순","memorialDay":"음력 11월 2일"},{"id":"SPR-027","familyId":"FAM-013","relation":"망부","clan":"은진","title":"후인","name":"송영수","memorialDay":"음력 2월 19일"},{"id":"SPR-028","familyId":"FAM-013","relation":"망모","clan":"전주","title":"유인","name":"이정옥","memorialDay":"음력 8월 5일"},{"id":"SPR-029","familyId":"FAM-014","relation":"선고","clan":"안동","title":"후인","name":"권상도","memorialDay":"음력 10월 22일"},{"id":"SPR-030","familyId":"FAM-014","relation":"선비","clan":"전주","title":"유인","name":"배점례","memorialDay":"음력 5월 11일"},{"id":"SPR-031","familyId":"FAM-015","relation":"망부","clan":"장수","title":"후인","name":"황태선","memorialDay":"음력 4월 14일"},{"id":"SPR-032","familyId":"FAM-015","relation":"망모","clan":"진주","title":"유인","name":"강점순","memorialDay":"음력 11월 25일"},{"id":"SPR-033","familyId":"FAM-016","relation":"망부","clan":"함양","title":"후인","name":"오명환","memorialDay":"음력 6월 7일"},{"id":"SPR-034","familyId":"FAM-016","relation":"망모","clan":"강릉","title":"유인","name":"최말연","memorialDay":"음력 1월 29일"},{"id":"SPR-035","familyId":"FAM-017","relation":"망부","clan":"분성","title":"후인","name":"배기석","memorialDay":"음력 8월 20일"},{"id":"SPR-036","familyId":"FAM-017","relation":"망모","clan":"성주","title":"유인","name":"이복남","memorialDay":"음력 3월 16일"},{"id":"SPR-037","familyId":"FAM-018","relation":"선고","clan":"남평","title":"후인","name":"문광식","memorialDay":"음력 12월 9일"},{"id":"SPR-038","familyId":"FAM-018","relation":"선비","clan":"창녕","title":"유인","name":"성복순","memorialDay":"음력 7월 3일"},{"id":"SPR-039","familyId":"FAM-019","relation":"망부","clan":"기계","title":"후인","name":"유영달","memorialDay":"음력 2월 8일"},{"id":"SPR-040","familyId":"FAM-019","relation":"망모","clan":"경주","title":"유인","name":"김복희","memorialDay":"음력 9월 18일"},{"id":"SPR-041","familyId":"FAM-020","relation":"망부","clan":"인동","title":"후인","name":"장기태","memorialDay":"음력 5월 23일"},{"id":"SPR-042","familyId":"FAM-020","relation":"망모","clan":"김해","title":"유인","name":"박정선","memorialDay":"음력 10월 7일"}],"prayers":[{"id":"PRY-001","familyId":"FAM-008","year":2025,"type":"초하루","date":"2025-01-29","amount":50000},{"id":"PRY-002","familyId":"FAM-003","year":2025,"type":"입춘기도","date":"2025-02-03","amount":100000},{"id":"PRY-003","familyId":"FAM-005","year":2025,"type":"입춘기도","date":"2025-02-03","amount":100000},{"id":"PRY-004","familyId":"FAM-008","year":2025,"type":"입춘기도","date":"2025-02-03","amount":100000},{"id":"PRY-005","familyId":"FAM-014","year":2025,"type":"입춘기도","date":"2025-02-03","amount":100000},{"id":"PRY-006","familyId":"FAM-004","year":2025,"type":"초하루","date":"2025-03-29","amount":50000},{"id":"PRY-007","familyId":"FAM-006","year":2025,"type":"초하루","date":"2025-04-28","amount":50000},{"id":"PRY-008","familyId":"FAM-003","year":2025,"type":"인등","date":"2025-05-05","amount":100000},{"id":"PRY-009","familyId":"FAM-013","year":2025,"type":"천도재","date":"2025-06-12","amount":300000},{"id":"PRY-010","familyId":"FAM-009","year":2025,"type":"초하루","date":"2025-06-25","amount":50000},{"id":"PRY-011","familyId":"FAM-012","year":2025,"type":"인등","date":"2025-07-15","amount":100000},{"id":"PRY-012","familyId":"FAM-001","year":2025,"type":"백중기도","date":"2025-08-18","amount":200000},{"id":"PRY-013","familyId":"FAM-002","year":2025,"type":"백중기도","date":"2025-08-18","amount":200000},{"id":"PRY-014","familyId":"FAM-004","year":2025,"type":"백중기도","date":"2025-08-18","amount":200000},{"id":"PRY-015","familyId":"FAM-005","year":2025,"type":"백중기도","date":"2025-08-18","amount":200000},{"id":"PRY-016","familyId":"FAM-007","year":2025,"type":"백중기도","date":"2025-08-18","amount":200000},{"id":"PRY-017","familyId":"FAM-009","year":2025,"type":"백중기도","date":"2025-08-18","amount":200000},{"id":"PRY-018","familyId":"FAM-011","year":2025,"type":"백중기도","date":"2025-08-18","amount":200000},{"id":"PRY-019","familyId":"FAM-017","year":2025,"type":"백중기도","date":"2025-08-18","amount":200000},{"id":"PRY-020","familyId":"FAM-019","year":2025,"type":"백중기도","date":"2025-08-18","amount":200000},{"id":"PRY-021","familyId":"FAM-018","year":2025,"type":"초하루","date":"2025-08-23","amount":50000},{"id":"PRY-022","familyId":"FAM-006","year":2025,"type":"인등","date":"2025-09-09","amount":100000},{"id":"PRY-023","familyId":"FAM-016","year":2025,"type":"인등","date":"2025-10-01","amount":100000},{"id":"PRY-024","familyId":"FAM-007","year":2025,"type":"천도재","date":"2025-10-10","amount":300000},{"id":"PRY-025","familyId":"FAM-002","year":2025,"type":"천도재","date":"2025-11-02","amount":300000},{"id":"PRY-026","familyId":"FAM-001","year":2025,"type":"초하루","date":"2025-11-20","amount":50000},{"id":"PRY-027","familyId":"FAM-015","year":2025,"type":"초하루","date":"2025-11-20","amount":50000},{"id":"PRY-028","familyId":"FAM-010","year":2025,"type":"인등","date":"2025-12-01","amount":100000},{"id":"PRY-029","familyId":"FAM-001","year":2026,"type":"초하루","date":"2026-01-29","amount":50000},{"id":"PRY-030","familyId":"FAM-018","year":2026,"type":"초하루","date":"2026-01-29","amount":50000},{"id":"PRY-031","familyId":"FAM-003","year":2026,"type":"입춘기도","date":"2026-02-04","amount":100000},{"id":"PRY-032","familyId":"FAM-005","year":2026,"type":"입춘기도","date":"2026-02-04","amount":100000},{"id":"PRY-033","familyId":"FAM-010","year":2026,"type":"입춘기도","date":"2026-02-04","amount":100000},{"id":"PRY-034","familyId":"FAM-014","year":2026,"type":"입춘기도","date":"2026-02-04","amount":100000},{"id":"PRY-035","familyId":"FAM-020","year":2026,"type":"입춘기도","date":"2026-02-04","amount":100000},{"id":"PRY-036","familyId":"FAM-013","year":2026,"type":"초하루","date":"2026-02-17","amount":50000},{"id":"PRY-037","familyId":"FAM-002","year":2026,"type":"인등","date":"2026-03-01","amount":100000},{"id":"PRY-038","familyId":"FAM-016","year":2026,"type":"초하루","date":"2026-03-19","amount":50000},{"id":"PRY-039","familyId":"FAM-008","year":2026,"type":"인등","date":"2026-04-08","amount":100000},{"id":"PRY-040","familyId":"FAM-003","year":2026,"type":"초하루","date":"2026-04-17","amount":50000},{"id":"PRY-041","familyId":"FAM-011","year":2026,"type":"천도재","date":"2026-05-15","amount":300000},{"id":"PRY-042","familyId":"FAM-006","year":2026,"type":"초하루","date":"2026-05-16","amount":50000},{"id":"PRY-043","familyId":"FAM-012","year":2026,"type":"인등","date":"2026-05-20","amount":100000},{"id":"PRY-044","familyId":"FAM-014","year":2026,"type":"인등","date":"2026-06-01","amount":100000},{"id":"PRY-045","familyId":"FAM-004","year":2026,"type":"초하루","date":"2026-06-15","amount":50000},{"id":"PRY-046","familyId":"FAM-006","year":2026,"type":"초하루","date":"2026-07-14","amount":50000},{"id":"PRY-047","familyId":"FAM-001","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-048","familyId":"FAM-002","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-049","familyId":"FAM-004","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-050","familyId":"FAM-005","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-051","familyId":"FAM-007","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-052","familyId":"FAM-009","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-053","familyId":"FAM-011","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-054","familyId":"FAM-013","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-055","familyId":"FAM-015","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-056","familyId":"FAM-017","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-057","familyId":"FAM-019","year":2026,"type":"백중기도","date":"2026-08-05","amount":200000},{"id":"PRY-058","familyId":"FAM-008","year":2026,"type":"초하루","date":"2026-08-13","amount":50000},{"id":"PRY-059","familyId":"FAM-004","year":2026,"type":"천도재","date":"2026-09-20","amount":300000},{"id":"PRY-060","familyId":"FAM-010","year":2026,"type":"초하루","date":"2026-10-10","amount":50000}]}';
// <SEED_JSON_END>

// ---------------------------------------------------------------------------
// 라우터 (허용 목록)
// ---------------------------------------------------------------------------

var API_WHITELIST_ = {
  bootstrap: apiBootstrap_,
  searchBelievers: apiSearchBelievers_,
  getFamilyDetail: apiGetFamilyDetail_,
  getTaxReceipt: apiGetTaxReceipt_,
  getPrayerCards: apiGetPrayerCards_,
  addFamily: apiAddFamily_,
  addMember: apiAddMember_,
  addSpirit: apiAddSpirit_,
  addPrayer: apiAddPrayer_,
  updatePrayer: apiUpdatePrayer_,
  deletePrayer: apiDeletePrayer_
};

/**
 * 화면(google.script.run)이 부르는 유일한 진입점.
 * 허용 목록에 없는 action은 거부하고, 오류는 {ok:false, error:...}로 돌려준다.
 */
function api(action, payload) {
  try {
    var name = String(action == null ? '' : action);
    if (!Object.prototype.hasOwnProperty.call(API_WHITELIST_, name)) {
      return { ok: false, error: '허용되지 않은 요청입니다: ' + name };
    }
    var res = API_WHITELIST_[name](payload || {});
    if (res && typeof res === 'object' && res.ok === undefined) res.ok = true;
    return res;
  } catch (err) {
    return { ok: false, error: (err && err.message) ? err.message : String(err) };
  }
}

// ---------------------------------------------------------------------------
// 웹 앱 진입점
// ---------------------------------------------------------------------------

function doGet(e) {
  var page = '';
  if (e && e.parameter && e.parameter.page) {
    page = String(e.parameter.page).toLowerCase().replace(/[^a-z]/g, '');
  }
  var out = HtmlService.createHtmlOutputFromFile('index');
  out.addMetaTag('viewport', 'width=device-width, initial-scale=1');
  out.setTitle('신도대장 — 사찰 종무행정 통합장부');
  if (page) {
    // GAS 웹 앱은 iframe 안에서 돌아 주소의 쿼리가 화면에 전달되지 않으므로
    // ?page=tablet 같은 값은 HTML 안에 표시해 두고 화면이 읽어 가게 한다.
    out.setContent(out.getContent().replace('__TBL_INITIAL_PAGE__', page));
  }
  out.setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  return out;
}

// ---------------------------------------------------------------------------
// 시트 연결 (이 함수 안의 한 줄이 전부)
// ---------------------------------------------------------------------------

var SS_CACHE_ = null;

function getSS_() {
  if (!SS_CACHE_) SS_CACHE_ = SpreadsheetApp.getActiveSpreadsheet();
  if (!SS_CACHE_) {
    throw new Error('스프레드시트에 연결되지 않았습니다. 구글 시트에서 확장 프로그램 > Apps Script로 연 프로젝트인지 확인해 주세요.');
  }
  return SS_CACHE_;
}

function ensureSheets_(ss) {
  var keys = ['families', 'members', 'spirits', 'prayers'];
  var sh = {};
  for (var i = 0; i < keys.length; i++) {
    var key = keys[i];
    var name = SHEET_NAMES_[key];
    var sheet = ss.getSheetByName(name);
    if (!sheet) sheet = ss.insertSheet(name);
    var head = sheet.getRange(1, 1, 1, HEADERS_[key].length).getValues()[0];
    if (String(head[0] == null ? '' : head[0]).trim() !== HEADERS_[key][0]) {
      sheet.getRange(1, 1, 1, HEADERS_[key].length).setValues([HEADERS_[key]]);
    }
    sh[key] = sheet;
  }
  return sh;
}

// ---------------------------------------------------------------------------
// 작은 도우미들
// ---------------------------------------------------------------------------

function pad2_(n) {
  n = Number(n) || 0;
  return n < 10 ? '0' + n : String(n);
}

function pad3_(n) {
  n = Number(n) || 0;
  return n < 10 ? '00' + n : (n < 100 ? '0' + n : String(n));
}

function pad4_(n) {
  var s = String(Number(n) || 0);
  while (s.length < 4) s = '0' + s;
  return s;
}

function numOfId_(id, prefix) {
  var m = new RegExp('^' + prefix + '-(\\d+)$').exec(String(id == null ? '' : id));
  return m ? Number(m[1]) : 0;
}

function maxNum_(ids, prefix) {
  var max = 0;
  for (var i = 0; i < ids.length; i++) {
    var n = numOfId_(ids[i], prefix);
    if (n > max) max = n;
  }
  return max;
}

function nextId_(prefix, ids) {
  return prefix + '-' + pad3_(maxNum_(ids, prefix) + 1);
}

function formatNumber_(n) {
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/** 350000 → '삼십오만 원' */
function numberToKoreanWon_(n) {
  n = Math.floor(Math.abs(Number(n) || 0));
  if (n === 0) return '영 원';
  var units = ['', '만', '억', '조'];
  var digits = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
  var small = ['', '십', '백', '천'];
  var groups = [];
  var temp = n;
  while (temp > 0) {
    groups.push(temp % 10000);
    temp = Math.floor(temp / 10000);
  }
  var out = [];
  for (var gi = groups.length - 1; gi >= 0; gi--) {
    var g = groups[gi];
    if (!g) continue;
    var gs = String(g);
    var s = '';
    for (var i = 0; i < gs.length; i++) {
      var d = Number(gs.charAt(i));
      var pos = gs.length - 1 - i;
      if (d === 0) continue;
      if (d === 1 && pos > 0) s += small[pos];
      else s += digits[d] + small[pos];
    }
    out.push(s + units[gi]);
  }
  return out.join(' ') + ' 원';
}

function dateToStr_(v) {
  if (v === null || v === undefined || v === '') return '';
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime())) {
    return Utilities.formatDate(v, TZ_, 'yyyy-MM-dd');
  }
  var s = String(v).trim();
  var m = /^(\d{4})[.\-\/](\d{1,2})[.\-\/](\d{1,2})/.exec(s);
  if (m) return m[1] + '-' + pad2_(m[2]) + '-' + pad2_(m[3]);
  return s;
}

function parseDateParts_(s) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s).trim());
  if (!m) return null;
  var y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (y < 1900 || y > 2100) return null;
  var dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return { y: y, m: mo, d: d };
}

function dateObjFromStr_(s) {
  var p = parseDateParts_(s);
  if (!p) return null;
  return new Date(p.y, p.m - 1, p.d);
}

function todayStr_() {
  return Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd');
}

function nowStr_() {
  return Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd HH:mm:ss');
}

function calcAge_(birthStr) {
  var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(birthStr == null ? '' : birthStr));
  if (!m) return null;
  var t = todayStr_().split('-');
  var ty = Number(t[0]), tm = Number(t[1]), td = Number(t[2]);
  var age = ty - Number(m[1]);
  if (tm < Number(m[2]) || (tm === Number(m[2]) && td < Number(m[3]))) age -= 1;
  return age >= 0 ? age : null;
}

/** 영가 축원문 한 줄: '망부 (김해) 후인 김두식 영가' */
function spiritLine_(s) {
  return String(s.relation || '') + ' ' + String(s.clan || '') + ' ' + String(s.title || '') + ' ' + String(s.name || '') + ' 영가';
}

/** 망인관계에서 호칭을 제안한다: 여성은 유인, 남성은 후인. '기타'는 빈 값. */
function inferTitle_(relation) {
  if (FEMALE_SPIRIT_RELATIONS_[relation]) return '유인';
  if (MALE_SPIRIT_RELATIONS_[relation]) return '후인';
  return '';
}

function relationOrder_(rel) {
  var order = { '본인': 1, '배우자': 2, '자녀': 3, '며느리': 4, '사위': 5, '손주': 6, '기타': 9 };
  return order[rel] || 8;
}

function spiritOrder_(rel) {
  var order = { '망부': 1, '망모': 2, '선고': 3, '선비': 4, '조부': 5, '조모': 6, '기타': 9 };
  return order[rel] || 8;
}

function isBlank_(v) {
  return v === '' || v === null || v === undefined || String(v).trim() === '';
}

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

// ---------------------------------------------------------------------------
// 시트 읽기
// ---------------------------------------------------------------------------

function readAll_() {
  var ss = getSS_();
  var sh = ensureSheets_(ss);
  var out = { families: [], members: [], spirits: [], prayers: [] };
  var v, i, r, id;

  v = sh.families.getDataRange().getValues();
  for (i = 1; i < v.length; i++) {
    r = v[i];
    id = String(r[0] == null ? '' : r[0]).trim();
    if (!id) continue;
    out.families.push({
      row: i + 1,
      id: id,
      name: String(r[1] == null ? '' : r[1]).trim(),
      address: String(r[2] == null ? '' : r[2]).trim(),
      phone: String(r[3] == null ? '' : r[3]).trim()
    });
  }

  v = sh.members.getDataRange().getValues();
  for (i = 1; i < v.length; i++) {
    r = v[i];
    id = String(r[0] == null ? '' : r[0]).trim();
    if (!id) continue;
    out.members.push({
      row: i + 1,
      id: id,
      familyId: String(r[1] == null ? '' : r[1]).trim(),
      relation: String(r[2] == null ? '' : r[2]).trim(),
      name: String(r[3] == null ? '' : r[3]).trim(),
      birth: dateToStr_(r[4])
    });
  }

  v = sh.spirits.getDataRange().getValues();
  for (i = 1; i < v.length; i++) {
    r = v[i];
    id = String(r[0] == null ? '' : r[0]).trim();
    if (!id) continue;
    out.spirits.push({
      row: i + 1,
      id: id,
      familyId: String(r[1] == null ? '' : r[1]).trim(),
      relation: String(r[2] == null ? '' : r[2]).trim(),
      clan: String(r[3] == null ? '' : r[3]).trim(),
      title: String(r[4] == null ? '' : r[4]).trim(),
      name: String(r[5] == null ? '' : r[5]).trim(),
      memorialDay: String(r[6] == null ? '' : r[6]).trim()
    });
  }

  v = sh.prayers.getDataRange().getValues();
  for (i = 1; i < v.length; i++) {
    r = v[i];
    id = String(r[0] == null ? '' : r[0]).trim();
    if (!id) continue;
    var amt = Number(String(r[5] == null ? 0 : r[5]).replace(/[^0-9.\-]/g, ''));
    out.prayers.push({
      row: i + 1,
      id: id,
      familyId: String(r[1] == null ? '' : r[1]).trim(),
      year: Number(r[2]) || 0,
      type: String(r[3] == null ? '' : r[3]).trim(),
      date: dateToStr_(r[4]),
      amount: isFinite(amt) ? Math.round(amt) : 0
    });
  }

  return out;
}

function countOfData_(data) {
  return {
    families: data.families.length,
    members: data.members.length,
    spirits: data.spirits.length,
    prayers: data.prayers.length
  };
}

function findAppendRow_(sheet, idCol) {
  var values = sheet.getDataRange().getValues();
  var lastIdx = 0;
  for (var i = values.length - 1; i >= 1; i--) {
    if (!isBlank_(values[i][idCol - 1])) { lastIdx = i; break; }
  }
  return lastIdx + 2;
}

function lastDataRow_(sheet) {
  var values = sheet.getDataRange().getValues();
  for (var i = values.length - 1; i >= 1; i--) {
    if (!isBlank_(values[i][0])) return i + 1;
  }
  return 1;
}

function countDataRows_(sheet) {
  var values = sheet.getDataRange().getValues();
  var n = 0;
  for (var i = 1; i < values.length; i++) {
    if (!isBlank_(values[i][0])) n++;
  }
  return n;
}

// ---------------------------------------------------------------------------
// setupAll : 4개 탭 준비 · 빈 시트면 예시 20가족 시딩 · 서식 적용
// ---------------------------------------------------------------------------

function setupAll() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var ss = getSS_();
    var sh = ensureSheets_(ss);
    var total = countDataRows_(sh.families) + countDataRows_(sh.members)
      + countDataRows_(sh.spirits) + countDataRows_(sh.prayers);
    var seeded = false;
    if (total === 0) {
      seedDemoData_(sh);
      seeded = true;
    }
    applyFormats_(ss, sh);
    var data = readAll_();
    var baek = baekjungFamilyCount_(data);
    return {
      ok: true,
      seeded: seeded,
      counts: {
        families: data.families.length,
        members: data.members.length,
        spirits: data.spirits.length,
        prayers: data.prayers.length,
        baekjungFamilies: baek
      },
      message: seeded
        ? '예시 20가족을 넣고 서식을 적용했습니다.'
        : '기존 데이터는 그대로 두고 서식만 적용했습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}

function seedDemoData_(sh) {
  var seed = JSON.parse(SEED_JSON_);
  var i;
  var fam = [];
  for (i = 0; i < seed.families.length; i++) {
    var f = seed.families[i];
    fam.push([f.id, f.name, f.address, f.phone]);
  }
  if (fam.length) sh.families.getRange(2, 1, fam.length, 4).setValues(fam);

  var mem = [];
  for (i = 0; i < seed.members.length; i++) {
    var m = seed.members[i];
    mem.push([m.id, m.familyId, m.relation, m.name, dateObjFromStr_(m.birth)]);
  }
  if (mem.length) sh.members.getRange(2, 1, mem.length, 5).setValues(mem);

  var spr = [];
  for (i = 0; i < seed.spirits.length; i++) {
    var s = seed.spirits[i];
    spr.push([s.id, s.familyId, s.relation, s.clan, s.title, s.name, s.memorialDay]);
  }
  if (spr.length) sh.spirits.getRange(2, 1, spr.length, 7).setValues(spr);

  var pry = [];
  for (i = 0; i < seed.prayers.length; i++) {
    var p = seed.prayers[i];
    pry.push([p.id, p.familyId, p.year, p.type, dateObjFromStr_(p.date), p.amount]);
  }
  if (pry.length) sh.prayers.getRange(2, 1, pry.length, 6).setValues(pry);
}

function applyFormats_(ss, sh) {
  var headerBg = '#8F4A54';
  var headerFg = '#FFFCFD';
  var specs = [
    { key: 'families', widths: [110, 120, 320, 150], cols: 4 },
    { key: 'members', widths: [110, 110, 90, 130, 130], cols: 5 },
    { key: 'spirits', widths: [90, 110, 90, 90, 70, 120, 170], cols: 7 },
    { key: 'prayers', widths: [90, 110, 90, 120, 130, 120], cols: 6 }
  ];

  for (var i = 0; i < specs.length; i++) {
    var sp = specs[i];
    var sheet = sh[sp.key];
    var last = lastDataRow_(sheet);
    var c;
    for (c = 1; c <= sp.cols; c++) sheet.setColumnWidth(c, sp.widths[c - 1]);
    sheet.setFrozenRows(1);
    sheet.setRowHeight(1, 30);
    var hdr = sheet.getRange(1, 1, 1, sp.cols);
    hdr.setBackground(headerBg).setFontColor(headerFg).setFontWeight('bold')
      .setHorizontalAlignment('center').setVerticalAlignment('middle');

    if (last >= 2) {
      if (sp.key === 'families') {
        sheet.getRange(2, 4, last - 1, 1).setNumberFormat('@');
      } else if (sp.key === 'members') {
        sheet.getRange(2, 5, last - 1, 1).setNumberFormat('yyyy-mm-dd');
      } else if (sp.key === 'prayers') {
        sheet.getRange(2, 3, last - 1, 1).setNumberFormat('0');
        sheet.getRange(2, 5, last - 1, 1).setNumberFormat('yyyy-mm-dd');
        sheet.getRange(2, 6, last - 1, 1).setNumberFormat('#,##0');
      }
    }

    if (sheet.getFilter()) sheet.getFilter().remove();
    sheet.getRange(1, 1, last, sp.cols).createFilter();
  }

  var dvRows = function (sheet, last) {
    return Math.max(1, Math.min(999, Math.max(last + 200, 200)));
  };

  var lastM = lastDataRow_(sh.members);
  var relRule = SpreadsheetApp.newDataValidation().requireValueInList(RELATIONS_, true).setAllowInvalid(true).build();
  sh.members.getRange(2, 3, dvRows(sh.members, lastM), 1).setDataValidation(relRule);

  var lastS = lastDataRow_(sh.spirits);
  var srelRule = SpreadsheetApp.newDataValidation().requireValueInList(SPIRIT_RELATIONS_, true).setAllowInvalid(true).build();
  sh.spirits.getRange(2, 3, dvRows(sh.spirits, lastS), 1).setDataValidation(srelRule);
  var titleRule = SpreadsheetApp.newDataValidation().requireValueInList(TITLES_, true).setAllowInvalid(true).build();
  sh.spirits.getRange(2, 5, dvRows(sh.spirits, lastS), 1).setDataValidation(titleRule);

  var lastP = lastDataRow_(sh.prayers);
  var ptypeRule = SpreadsheetApp.newDataValidation().requireValueInList(PRAYER_TYPES_, true).setAllowInvalid(true).build();
  sh.prayers.getRange(2, 4, dvRows(sh.prayers, lastP), 1).setDataValidation(ptypeRule);
}

// ---------------------------------------------------------------------------
// 조회 API
// ---------------------------------------------------------------------------

function baekjungFamilyCount_(data) {
  var famSet = {};
  for (var i = 0; i < data.families.length; i++) famSet[data.families[i].id] = true;
  var hit = {};
  for (i = 0; i < data.prayers.length; i++) {
    var p = data.prayers[i];
    if (p.type === '백중기도' && famSet[p.familyId]) hit[p.familyId] = true;
  }
  return Object.keys(hit).length;
}

function apiBootstrap_(payload) {
  var data = readAll_();
  var famSet = {};
  var i;
  for (i = 0; i < data.families.length; i++) famSet[data.families[i].id] = true;

  var yearsMap = {}, typesMap = {}, baekMap = {}, baekByYearMap = {};
  for (i = 0; i < data.prayers.length; i++) {
    var p = data.prayers[i];
    if (!famSet[p.familyId]) continue;
    if (p.year) {
      yearsMap[String(p.year)] = true;
      if (p.type === '백중기도') baekByYearMap[String(p.year)] = true;
    }
    if (p.type) typesMap[p.type] = true;
    if (p.type === '백중기도') baekMap[p.familyId] = true;
  }

  var years = Object.keys(yearsMap).sort();
  if (!years.length) years = [todayStr_().slice(0, 4)];

  var types = PRAYER_TYPES_.slice();
  Object.keys(typesMap).forEach(function (t) {
    if (types.indexOf(t) === -1) types.push(t);
  });

  var baekByYear = {};
  for (i = 0; i < data.prayers.length; i++) {
    var q = data.prayers[i];
    if (q.type !== '백중기도' || !famSet[q.familyId]) continue;
    var yk = String(q.year);
    if (!baekByYear[yk]) baekByYear[yk] = {};
    baekByYear[yk][q.familyId] = true;
  }
  var baekByYearCount = {};
  Object.keys(baekByYear).sort().forEach(function (y) {
    baekByYearCount[y] = Object.keys(baekByYear[y]).length;
  });

  return {
    ok: true,
    counts: {
      families: data.families.length,
      members: data.members.length,
      spirits: data.spirits.length,
      prayers: data.prayers.length,
      baekjungFamilies: Object.keys(baekMap).length
    },
    baekjungByYear: baekByYearCount,
    years: years,
    prayerTypes: types,
    nextIds: {
      family: nextId_('FAM', data.families.map(function (f) { return f.id; })),
      member: nextId_('MEM', data.members.map(function (m) { return m.id; })),
      spirit: nextId_('SPR', data.spirits.map(function (s) { return s.id; })),
      prayer: nextId_('PRY', data.prayers.map(function (p) { return p.id; }))
    },
    today: todayStr_(),
    generatedAt: nowStr_(),
    tz: TZ_
  };
}

function apiSearchBelievers_(payload) {
  payload = payload || {};
  var q = String(payload.q == null ? '' : payload.q).trim();
  var ql = q.toLowerCase();
  var qd = q.replace(/[^0-9]/g, '');
  var isPhoneQuery = /^[0-9\-\*\s]+$/.test(q) && qd.length >= 2;
  var data = readAll_();

  var memByFam = {}, sprByFam = {}, pryByFam = {};
  var i;
  for (i = 0; i < data.members.length; i++) {
    var m = data.members[i];
    if (!memByFam[m.familyId]) memByFam[m.familyId] = [];
    memByFam[m.familyId].push(m);
  }
  for (i = 0; i < data.spirits.length; i++) {
    var s = data.spirits[i];
    if (!sprByFam[s.familyId]) sprByFam[s.familyId] = [];
    sprByFam[s.familyId].push(s);
  }
  for (i = 0; i < data.prayers.length; i++) {
    var p = data.prayers[i];
    if (!pryByFam[p.familyId]) pryByFam[p.familyId] = [];
    pryByFam[p.familyId].push(p);
  }

  var results = [];
  for (i = 0; i < data.families.length; i++) {
    var f = data.families[i];
    var members = memByFam[f.id] || [];
    var spirits = sprByFam[f.id] || [];
    var prayers = pryByFam[f.id] || [];
    var matchedBy = [], matches = [], score = 0;

    if (q !== '') {
      if (f.id.toLowerCase().indexOf(ql) !== -1) {
        matchedBy.push('가족ID');
        matches.push(f.id);
        score = Math.max(score, f.id.toLowerCase() === ql ? 100 : 60);
      }
      if (f.name.indexOf(q) !== -1) {
        matchedBy.push('대표자');
        matches.push('대표자 ' + f.name);
        score = Math.max(score, 80);
      }
      if (f.address.indexOf(q) !== -1) {
        matchedBy.push('주소');
        matches.push(f.address);
        score = Math.max(score, 40);
      }
      if (f.phone.indexOf(q) !== -1 || (isPhoneQuery && f.phone.replace(/[^0-9]/g, '').indexOf(qd) !== -1)) {
        matchedBy.push('연락처');
        matches.push('연락처 ' + f.phone);
        score = Math.max(score, 50);
      }
      var j;
      for (j = 0; j < members.length; j++) {
        if (members[j].name.indexOf(q) !== -1) {
          if (matchedBy.indexOf('구성원') === -1) matchedBy.push('구성원');
          matches.push('구성원 ' + members[j].name + ' (' + members[j].relation + ')');
          score = Math.max(score, 70);
        }
      }
      for (j = 0; j < spirits.length; j++) {
        if (spirits[j].name.indexOf(q) !== -1) {
          if (matchedBy.indexOf('영가') === -1) matchedBy.push('영가');
          matches.push('영가 ' + spirits[j].name + ' (' + spirits[j].relation + ')');
          score = Math.max(score, 65);
        }
      }
      if (!matchedBy.length) continue;
    }

    var totalsByYear = {}, totalsByYearType = {}, countsByYearType = {};
    var totalAmount = 0;
    for (var k = 0; k < prayers.length; k++) {
      var prk = prayers[k];
      var yk = String(prk.year);
      var tk = yk + '|' + prk.type;
      totalsByYear[yk] = (totalsByYear[yk] || 0) + prk.amount;
      totalsByYearType[tk] = (totalsByYearType[tk] || 0) + prk.amount;
      countsByYearType[tk] = (countsByYearType[tk] || 0) + 1;
      totalAmount += prk.amount;
    }

    results.push({
      familyId: f.id,
      name: f.name,
      address: f.address,
      phone: f.phone,
      memberCount: members.length,
      spiritCount: spirits.length,
      prayerCount: prayers.length,
      totalAmount: totalAmount,
      totalsByYear: totalsByYear,
      totalsByYearType: totalsByYearType,
      countsByYearType: countsByYearType,
      matchedBy: matchedBy,
      matches: matches.slice(0, 6),
      _score: score
    });
  }

  if (q !== '') {
    results.sort(function (a, b) {
      if (b._score !== a._score) return b._score - a._score;
      return numOfId_(a.familyId, 'FAM') - numOfId_(b.familyId, 'FAM');
    });
  } else {
    results.sort(function (a, b) {
      return numOfId_(a.familyId, 'FAM') - numOfId_(b.familyId, 'FAM');
    });
  }
  for (i = 0; i < results.length; i++) delete results[i]._score;

  var total = results.length;
  var limit = Number(payload.limit);
  if (limit > 0 && results.length > limit) results = results.slice(0, limit);

  return { ok: true, q: q, total: total, results: results };
}

function apiGetFamilyDetail_(payload) {
  payload = payload || {};
  var familyId = String(payload.familyId == null ? '' : payload.familyId).trim().toUpperCase();
  var data = readAll_();
  var fam = null, i;
  for (i = 0; i < data.families.length; i++) {
    if (data.families[i].id === familyId) { fam = data.families[i]; break; }
  }
  if (!fam) return { ok: false, error: '가족을 찾을 수 없습니다: ' + familyId };

  var members = [];
  for (i = 0; i < data.members.length; i++) {
    var m = data.members[i];
    if (m.familyId === familyId) {
      members.push({ id: m.id, relation: m.relation, name: m.name, birth: m.birth, age: calcAge_(m.birth) });
    }
  }
  members.sort(function (a, b) {
    var ra = relationOrder_(a.relation), rb = relationOrder_(b.relation);
    if (ra !== rb) return ra - rb;
    if (a.birth !== b.birth) return a.birth < b.birth ? -1 : 1;
    return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
  });

  var spirits = [];
  for (i = 0; i < data.spirits.length; i++) {
    var s = data.spirits[i];
    if (s.familyId === familyId) {
      spirits.push({
        id: s.id, relation: s.relation, clan: s.clan, title: s.title,
        name: s.name, memorialDay: s.memorialDay, line: spiritLine_(s)
      });
    }
  }
  spirits.sort(function (a, b) {
    var ra = spiritOrder_(a.relation), rb = spiritOrder_(b.relation);
    if (ra !== rb) return ra - rb;
    return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
  });

  var prayers = [];
  var yearMap = {};
  for (i = 0; i < data.prayers.length; i++) {
    var p = data.prayers[i];
    if (p.familyId !== familyId) continue;
    prayers.push({ id: p.id, year: p.year, type: p.type, date: p.date, amount: p.amount });
    var yk = String(p.year);
    if (!yearMap[yk]) yearMap[yk] = { year: Number(p.year), count: 0, amount: 0 };
    yearMap[yk].count += 1;
    yearMap[yk].amount += p.amount;
  }
  prayers.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return a.id < b.id ? 1 : -1;
  });

  var totalsByYear = Object.keys(yearMap).sort().map(function (y) { return yearMap[y]; });
  var totalAmount = 0;
  for (i = 0; i < prayers.length; i++) totalAmount += prayers[i].amount;

  return {
    ok: true,
    family: { id: fam.id, name: fam.name, address: fam.address, phone: fam.phone },
    members: members,
    spirits: spirits,
    prayers: prayers,
    totalsByYear: totalsByYear,
    totalAmount: totalAmount,
    prayerCount: prayers.length,
    today: todayStr_()
  };
}

function apiGetTaxReceipt_(payload) {
  payload = payload || {};
  var familyId = String(payload.familyId == null ? '' : payload.familyId).trim().toUpperCase();
  var year = Number(payload.year || 0);
  var ptype = String(payload.prayerType == null ? '' : payload.prayerType).trim();
  if (!familyId) return { ok: false, error: '확인서를 만들 가족을 골라 주세요.' };
  if (!year) return { ok: false, error: '귀속 연도를 골라 주세요.' };

  var data = readAll_();
  var fam = null, i;
  for (i = 0; i < data.families.length; i++) {
    if (data.families[i].id === familyId) { fam = data.families[i]; break; }
  }
  if (!fam) return { ok: false, error: '가족을 찾을 수 없습니다: ' + familyId };

  var rows = [];
  for (i = 0; i < data.prayers.length; i++) {
    var p = data.prayers[i];
    if (p.familyId !== familyId) continue;
    if (Number(p.year) !== year) continue;
    if (ptype && p.type !== ptype) continue;
    rows.push(p);
  }
  rows.sort(function (a, b) {
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.id < b.id ? -1 : 1;
  });

  var entries = [];
  var totalAmount = 0;
  var byType = {};
  var typeCount = {};
  for (i = 0; i < rows.length; i++) {
    entries.push({ no: i + 1, id: rows[i].id, date: rows[i].date, type: rows[i].type, amount: rows[i].amount });
    totalAmount += rows[i].amount;
    byType[rows[i].type] = (byType[rows[i].type] || 0) + rows[i].amount;
    typeCount[rows[i].type] = (typeCount[rows[i].type] || 0) + 1;
  }

  var order = PRAYER_TYPES_.slice();
  Object.keys(byType).forEach(function (t) { if (order.indexOf(t) === -1) order.push(t); });
  var subtotalByType = [];
  for (i = 0; i < order.length; i++) {
    var t = order[i];
    if (byType[t]) subtotalByType.push({ type: t, count: typeCount[t], amount: byType[t] });
  }

  var receipt = {
    receiptNo: year + '-' + familyId,
    title: '기도비 납부내역 확인서',
    purpose: '연말정산용',
    year: year,
    period: year + '-01-01 ~ ' + year + '-12-31',
    familyId: familyId,
    familyName: fam.name,
    address: fam.address,
    phone: fam.phone,
    prayerType: ptype || '전체',
    count: entries.length,
    entries: entries,
    subtotalByType: subtotalByType,
    totalAmount: totalAmount,
    totalAmountFormatted: formatNumber_(totalAmount),
    totalKorean: totalAmount > 0 ? ('금 ' + numberToKoreanWon_(totalAmount) + '정') : '영 원',
    totalKoreanPlain: numberToKoreanWon_(totalAmount),
    issuedAt: todayStr_(),
    issuerBlank: { templeName: '', seal: '' }
  };
  return { ok: true, receipt: receipt };
}

function apiGetPrayerCards_(payload) {
  payload = payload || {};
  var year = Number(payload.year || 0);
  var ptype = String(payload.prayerType == null ? '' : payload.prayerType).trim() || '백중기도';
  var cardType = String(payload.cardType == null ? '' : payload.cardType).toLowerCase() === 'spirit' ? 'spirit' : 'live';
  var data = readAll_();
  var i;

  if (!year) {
    var ys = {};
    for (i = 0; i < data.prayers.length; i++) if (data.prayers[i].year) ys[data.prayers[i].year] = true;
    var years = Object.keys(ys).map(Number).sort(function (a, b) { return a - b; });
    year = years.length ? years[years.length - 1] : Number(todayStr_().slice(0, 4));
  }

  var famById = {};
  for (i = 0; i < data.families.length; i++) famById[data.families[i].id] = data.families[i];

  var hitFams = {}, dateByFam = {};
  for (i = 0; i < data.prayers.length; i++) {
    var p = data.prayers[i];
    if (Number(p.year) !== year || p.type !== ptype) continue;
    if (!famById[p.familyId]) continue;
    hitFams[p.familyId] = true;
    if (!dateByFam[p.familyId] || p.date > dateByFam[p.familyId]) dateByFam[p.familyId] = p.date;
  }

  var famIds = Object.keys(hitFams).sort(function (a, b) {
    return numOfId_(a, 'FAM') - numOfId_(b, 'FAM');
  });

  var memByFam = {}, sprByFam = {};
  for (i = 0; i < data.members.length; i++) {
    var m = data.members[i];
    if (!memByFam[m.familyId]) memByFam[m.familyId] = [];
    memByFam[m.familyId].push(m);
  }
  for (i = 0; i < data.spirits.length; i++) {
    var s = data.spirits[i];
    if (!sprByFam[s.familyId]) sprByFam[s.familyId] = [];
    sprByFam[s.familyId].push(s);
  }

  var cards = [];
  for (var c = 0; c < famIds.length; c++) {
    var fid = famIds[c];
    var f = famById[fid];
    var card = {
      familyId: fid,
      familyName: f.name,
      address: f.address,
      phone: f.phone,
      year: year,
      prayerType: ptype,
      prayerDate: dateByFam[fid] || ''
    };
    if (cardType === 'live') {
      var ms = (memByFam[fid] || []).slice();
      ms.sort(function (a, b) {
        var ra = relationOrder_(a.relation), rb = relationOrder_(b.relation);
        if (ra !== rb) return ra - rb;
        if (a.birth !== b.birth) return a.birth < b.birth ? -1 : 1;
        return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
      });
      card.members = [];
      card.memberLines = [];
      for (i = 0; i < ms.length; i++) {
        card.members.push({ relation: ms[i].relation, birth: ms[i].birth, name: ms[i].name, age: calcAge_(ms[i].birth) });
        card.memberLines.push(ms[i].relation + ' · ' + ms[i].birth + ' · ' + ms[i].name);
      }
    } else {
      var ss = (sprByFam[fid] || []).slice();
      ss.sort(function (a, b) {
        var ra = spiritOrder_(a.relation), rb = spiritOrder_(b.relation);
        if (ra !== rb) return ra - rb;
        return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
      });
      card.spirits = [];
      card.lines = [];
      for (i = 0; i < ss.length; i++) {
        var line = spiritLine_(ss[i]);
        card.spirits.push({
          id: ss[i].id,
          relation: ss[i].relation,
          clan: ss[i].clan,
          title: ss[i].title,
          name: ss[i].name,
          memorialDay: ss[i].memorialDay,
          line: line,
          memorialText: ss[i].memorialDay ? ('제사일 ' + ss[i].memorialDay) : ''
        });
        card.lines.push(line);
      }
    }
    cards.push(card);
  }

  return { ok: true, year: year, prayerType: ptype, cardType: cardType, count: cards.length, cards: cards };
}

// ---------------------------------------------------------------------------
// 등록 · 수정 · 삭제 API (LockService로 번호 중복 방지)
// ---------------------------------------------------------------------------

function requireText_(v, label, maxLen) {
  var s = String(v == null ? '' : v).trim();
  if (!s) throw new Error(label + '을(를) 입력해 주세요.');
  if (maxLen && s.length > maxLen) throw new Error(label + '은(는) ' + maxLen + '자 이하로 적어 주세요.');
  return s;
}

function normalizePhone_(v) {
  var s = String(v == null ? '' : v).trim();
  if (!s) return '';
  if (/^010-\*{4}-\d{4}$/.test(s)) return s;
  var d = s.replace(/[^0-9]/g, '');
  if (d.length === 11 && d.indexOf('010') === 0) return '010-' + d.slice(3, 7) + '-' + d.slice(7);
  if (d.length === 10 && d.indexOf('010') === 0) return '010-' + d.slice(2, 6) + '-' + d.slice(6);
  throw new Error('연락처는 010으로 시작하는 휴대전화 번호(예: 010-****-0000)로 적어 주세요.');
}

function requireDateStr_(v, label) {
  var s = String(v == null ? '' : v).trim();
  if (!parseDateParts_(s)) throw new Error(label + '은(는) YYYY-MM-DD 형식의 날짜로 적어 주세요.');
  return s;
}

function requireAmount_(v) {
  var s = String(v == null ? '' : v).replace(/[^0-9]/g, '');
  var n = Number(s);
  if (!s || !isFinite(n) || n <= 0) throw new Error('기도비는 1원 이상의 숫자로 적어 주세요.');
  return Math.round(n);
}

function findFamily_(data, familyId) {
  for (var i = 0; i < data.families.length; i++) {
    if (data.families[i].id === familyId) return data.families[i];
  }
  return null;
}

function apiAddFamily_(p) {
  p = p || {};
  return withLock_(function () {
    var name = requireText_(p.name != null ? p.name : p.familyName, '가족대표 이름', 30);
    var address = requireText_(p.address, '주소', 120);
    var phone = normalizePhone_(p.phone);
    var ss = getSS_();
    var sh = ensureSheets_(ss);
    var data = readAll_();
    var ids = data.families.map(function (f) { return f.id; });
    var newId = nextId_('FAM', ids);
    var row = findAppendRow_(sh.families, 1);
    sh.families.getRange(row, 1, 1, 4).setValues([[newId, name, address, phone]]);
    sh.families.getRange(row, 4).setNumberFormat('@');
    return {
      ok: true,
      id: newId,
      family: { id: newId, name: name, address: address, phone: phone },
      message: '가족을 등록했습니다: ' + newId
    };
  });
}

function apiAddMember_(p) {
  p = p || {};
  return withLock_(function () {
    var familyId = requireText_(p.familyId, '가족ID', 20).toUpperCase();
    var relation = requireText_(p.relation, '관계', 20);
    var name = requireText_(p.name, '이름', 30);
    var birth = requireDateStr_(p.birth, '생년월일');
    var ss = getSS_();
    var sh = ensureSheets_(ss);
    var data = readAll_();
    if (!findFamily_(data, familyId)) throw new Error('가족대장에 없는 가족ID입니다: ' + familyId);
    var newId = nextId_('MEM', data.members.map(function (m) { return m.id; }));
    var row = findAppendRow_(sh.members, 1);
    sh.members.getRange(row, 1, 1, 5).setValues([[newId, familyId, relation, name, dateObjFromStr_(birth)]]);
    sh.members.getRange(row, 5).setNumberFormat('yyyy-mm-dd');
    return {
      ok: true,
      id: newId,
      member: { id: newId, familyId: familyId, relation: relation, name: name, birth: birth },
      message: '구성원을 등록했습니다: ' + newId
    };
  });
}

function apiAddSpirit_(p) {
  p = p || {};
  return withLock_(function () {
    var familyId = requireText_(p.familyId, '가족ID', 20).toUpperCase();
    var relation = requireText_(p.relation, '망인관계', 20);
    var clan = requireText_(p.clan, '본관', 20);
    var name = requireText_(p.name, '영가이름', 30);
    var memorialDay = String(p.memorialDay == null ? '' : p.memorialDay).trim();
    var title = String(p.title == null ? '' : p.title).trim();
    var inferred = inferTitle_(relation);
    if (!title) title = inferred;
    if (TITLES_.indexOf(title) === -1) throw new Error('호칭은 후인(남성) 또는 유인(여성) 중에서 골라 주세요.');
    if (inferred && title !== inferred) {
      throw new Error(relation + '은(는) ' + inferred + '으로 적습니다. (남성은 후인, 여성은 유인)');
    }
    var ss = getSS_();
    var sh = ensureSheets_(ss);
    var data = readAll_();
    if (!findFamily_(data, familyId)) throw new Error('가족대장에 없는 가족ID입니다: ' + familyId);
    var newId = nextId_('SPR', data.spirits.map(function (s) { return s.id; }));
    var row = findAppendRow_(sh.spirits, 1);
    sh.spirits.getRange(row, 1, 1, 7).setValues([[newId, familyId, relation, clan, title, name, memorialDay]]);
    var line = spiritLine_({ relation: relation, clan: clan, title: title, name: name });
    return {
      ok: true,
      id: newId,
      line: line,
      spirit: { id: newId, familyId: familyId, relation: relation, clan: clan, title: title, name: name, memorialDay: memorialDay },
      message: '영가를 등록했습니다: ' + newId + ' (' + line + ')'
    };
  });
}

function apiAddPrayer_(p) {
  p = p || {};
  return withLock_(function () {
    var familyId = requireText_(p.familyId, '가족ID', 20).toUpperCase();
    var year = Number(p.year);
    if (!(year >= 2000 && year <= 2100) || Math.floor(year) !== year) throw new Error('접수년도는 4자리 연도로 적어 주세요.');
    var ptype = requireText_(p.type != null ? p.type : p.prayerType, '기도종류', 20);
    var dateStr = requireDateStr_(p.date != null ? p.date : p.prayerDate, '기도접수일');
    var amount = requireAmount_(p.amount);
    var ss = getSS_();
    var sh = ensureSheets_(ss);
    var data = readAll_();
    if (!findFamily_(data, familyId)) throw new Error('가족대장에 없는 가족ID입니다: ' + familyId);
    var newId = nextId_('PRY', data.prayers.map(function (q) { return q.id; }));
    var row = findAppendRow_(sh.prayers, 1);
    sh.prayers.getRange(row, 1, 1, 6).setValues([[newId, familyId, year, ptype, dateObjFromStr_(dateStr), amount]]);
    sh.prayers.getRange(row, 3).setNumberFormat('0');
    sh.prayers.getRange(row, 5).setNumberFormat('yyyy-mm-dd');
    sh.prayers.getRange(row, 6).setNumberFormat('#,##0');
    return {
      ok: true,
      id: newId,
      prayer: { id: newId, familyId: familyId, year: year, type: ptype, date: dateStr, amount: amount },
      message: '기도접수를 등록했습니다: ' + newId
    };
  });
}

function apiUpdatePrayer_(p) {
  p = p || {};
  return withLock_(function () {
    var id = requireText_(p.id != null ? p.id : p.prayerId, '접수ID', 20).toUpperCase();
    var ss = getSS_();
    var sh = ensureSheets_(ss);
    var data = readAll_();
    var cur = null, i;
    for (i = 0; i < data.prayers.length; i++) {
      if (data.prayers[i].id === id) { cur = data.prayers[i]; break; }
    }
    if (!cur) throw new Error('기도접수 내역을 찾을 수 없습니다: ' + id);

    var year = (p.year === undefined || p.year === null || p.year === '') ? cur.year : Number(p.year);
    if (!(year >= 2000 && year <= 2100) || Math.floor(year) !== year) throw new Error('접수년도는 4자리 연도로 적어 주세요.');
    var ptype = (p.type === undefined || p.type === null || p.type === '') ? cur.type : requireText_(p.type, '기도종류', 20);
    var dateStr = (p.date === undefined || p.date === null || p.date === '') ? cur.date : requireDateStr_(p.date, '기도접수일');
    var amount = (p.amount === undefined || p.amount === null || p.amount === '') ? cur.amount : requireAmount_(p.amount);

    sh.prayers.getRange(cur.row, 3, 1, 4).setValues([[year, ptype, dateObjFromStr_(dateStr), amount]]);
    sh.prayers.getRange(cur.row, 3).setNumberFormat('0');
    sh.prayers.getRange(cur.row, 5).setNumberFormat('yyyy-mm-dd');
    sh.prayers.getRange(cur.row, 6).setNumberFormat('#,##0');
    return {
      ok: true,
      id: id,
      prayer: { id: id, familyId: cur.familyId, year: year, type: ptype, date: dateStr, amount: amount },
      message: '기도접수 내역을 수정했습니다: ' + id
    };
  });
}

function apiDeletePrayer_(p) {
  p = p || {};
  return withLock_(function () {
    var id = requireText_(p.id != null ? p.id : p.prayerId, '접수ID', 20).toUpperCase();
    var ss = getSS_();
    var sh = ensureSheets_(ss);
    var data = readAll_();
    var cur = null, i;
    for (i = 0; i < data.prayers.length; i++) {
      if (data.prayers[i].id === id) { cur = data.prayers[i]; break; }
    }
    if (!cur) throw new Error('기도접수 내역을 찾을 수 없습니다: ' + id);
    sh.prayers.deleteRow(cur.row);
    return { ok: true, deletedId: id, message: '기도접수 내역을 삭제했습니다: ' + id };
  });
}

// ---------------------------------------------------------------------------
// expandTo200Families : 기존 가족을 유지한 채 FAM-021~FAM-200까지 확장
// ---------------------------------------------------------------------------

var GEN_SURNAMES_ = ['김', '이', '박', '최', '정', '강', '조', '윤', '장', '임', '한', '오', '서', '신', '권',
  '황', '안', '송', '전', '홍', '유', '고', '문', '양', '배', '백', '우', '남', '심', '노'];

var GEN_CLANS_ = {
  '김': '김해', '이': '전주', '박': '밀양', '최': '전주', '정': '동래', '강': '진주', '조': '창녕',
  '윤': '파평', '장': '인동', '임': '나주', '한': '청주', '오': '함양', '서': '달성', '신': '평산',
  '권': '안동', '황': '장수', '안': '순흥', '송': '은진', '전': '완산', '홍': '남양', '유': '기계',
  '고': '장흥', '문': '남평', '양': '남원', '배': '분성', '백': '수원', '우': '단양', '남': '영양',
  '심': '청송', '노': '광주'
};

var GEN_MALE_ = ['영수', '상훈', '종호', '승현', '태식', '광수', '재현', '동주', '만수', '병철', '기석', '정웅',
  '인호', '병선', '태호', '성민', '진우', '우진', '도현', '시윤', '하준', '예준', '지훈', '민수', '건우',
  '선우', '재훈', '태윤', '정훈', '영철', '종수', '상철', '대현', '영호', '석진', '용호', '원일', '규현',
  '종민', '현우'];

var GEN_FEMALE_ = ['순자', '영희', '정숙', '미경', '명자', '옥분', '경자', '숙희', '은주', '혜진', '수빈', '지영',
  '미자', '춘자', '영자', '정희', '순옥', '말순', '복순', '정순', '옥희', '금자', '영숙', '미영', '혜숙',
  '경숙', '선영', '다은', '서연', '지아', '수아', '하은', '윤서', '채원', '예린', '미선', '은희', '경미',
  '지숙', '화자', '정란', '명숙'];

function genRand_(n, salt) {
  var x = Math.sin((n * 97 + salt * 131) * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function genPick_(arr, n, salt) {
  var idx = Math.floor(genRand_(n, salt) * arr.length) % arr.length;
  return arr[idx];
}

function genBirth_(n, salt, minYear, maxYear) {
  var y = minYear + Math.floor(genRand_(n, salt) * (maxYear - minYear + 1));
  var m = 1 + Math.floor(genRand_(n, salt + 1) * 12);
  var d = 1 + Math.floor(genRand_(n, salt + 2) * 27);
  return y + '-' + pad2_(m) + '-' + pad2_(d);
}

/** FAM-0nn 한 가족 분량(가족 1 · 구성원 2~5 · 영가 2~3 · 기도 1~4건)을 만든다. */
function generateFamily_(n, memStart, sprStart, pryStart) {
  var fid = 'FAM-' + pad3_(n);
  var surname = genPick_(GEN_SURNAMES_, n, 1);
  var headName = surname + genPick_(GEN_MALE_, n, 2);
  var headBirth = genBirth_(n, 3, 1936, 1968);
  var address = '서울특별시 강남구 가상로 ' + n + '길 ' + (2 + Math.floor(genRand_(n, 4) * 36));
  var phone = '010-****-' + pad4_(200 + n);
  var family = { id: fid, name: headName, address: address, phone: phone };

  var members = [];
  var memNum = memStart;
  members.push({ id: 'MEM-' + pad3_(memNum++), familyId: fid, relation: '본인', name: headName, birth: headBirth });

  if (n % 5 !== 0) {
    var spSurname = genPick_(GEN_SURNAMES_, n, 5);
    var spName = spSurname + genPick_(GEN_FEMALE_, n, 6);
    var headYear = Number(headBirth.slice(0, 4));
    var spBirth = genBirth_(n, 7, headYear - 2, headYear + 4);
    members.push({ id: 'MEM-' + pad3_(memNum++), familyId: fid, relation: '배우자', name: spName, birth: spBirth });
  }

  var childCount = (n % 3 === 0) ? 2 : 1;
  for (var ci = 0; ci < childCount; ci++) {
    var cBirth = genBirth_(n, 20 + ci * 5, 1974, 1996);
    var cMale = genRand_(n, 30 + ci) < 0.5;
    var cName = surname + (cMale ? genPick_(GEN_MALE_, n, 31 + ci) : genPick_(GEN_FEMALE_, n, 32 + ci));
    members.push({ id: 'MEM-' + pad3_(memNum++), familyId: fid, relation: '자녀', name: cName, birth: cBirth });
  }

  if (n % 4 === 0) {
    var gBirth = genBirth_(n, 40, 2001, 2015);
    var gMale = genRand_(n, 41) < 0.5;
    var gName = surname + (gMale ? genPick_(GEN_MALE_, n, 42) : genPick_(GEN_FEMALE_, n, 43));
    members.push({ id: 'MEM-' + pad3_(memNum++), familyId: fid, relation: '손주', name: gName, birth: gBirth });
  }

  var spirits = [];
  var sprNum = sprStart;
  var fatherClan = GEN_CLANS_[surname] || '김해';
  spirits.push({
    id: 'SPR-' + pad3_(sprNum++), familyId: fid, relation: '망부', clan: fatherClan, title: '후인',
    name: surname + genPick_(GEN_MALE_, n, 50),
    memorialDay: '음력 ' + (1 + Math.floor(genRand_(n, 51) * 12)) + '월 ' + (1 + Math.floor(genRand_(n, 52) * 27)) + '일'
  });
  var momSurname = genPick_(GEN_SURNAMES_, n, 53);
  spirits.push({
    id: 'SPR-' + pad3_(sprNum++), familyId: fid, relation: '망모', clan: GEN_CLANS_[momSurname] || '김해', title: '유인',
    name: momSurname + genPick_(GEN_FEMALE_, n, 54),
    memorialDay: '음력 ' + (1 + Math.floor(genRand_(n, 55) * 12)) + '월 ' + (1 + Math.floor(genRand_(n, 56) * 27)) + '일'
  });
  if (n % 6 === 0) {
    spirits.push({
      id: 'SPR-' + pad3_(sprNum++), familyId: fid, relation: '조부', clan: fatherClan, title: '후인',
      name: surname + genPick_(GEN_MALE_, n, 57),
      memorialDay: '음력 ' + (1 + Math.floor(genRand_(n, 58) * 12)) + '월 ' + (1 + Math.floor(genRand_(n, 59) * 27)) + '일'
    });
  }

  var prayers = [];
  var pryNum = pryStart;
  function addP(year, type, date, amount) {
    prayers.push({ id: 'PRY-' + pad3_(pryNum++), familyId: fid, year: year, type: type, date: date, amount: amount });
  }
  if (n % 3 !== 0) addP(2026, '백중기도', '2026-08-05', 200000);
  else addP(2026, '초하루', '2026-01-29', 50000);
  if (n % 4 === 0) addP(2026, '입춘기도', '2026-02-04', 100000);
  if (n % 5 === 0) addP(2025, '백중기도', '2025-08-18', 200000);
  if (n % 7 === 0) addP(2025, '천도재', '2025-10-10', 300000);
  if (n % 8 === 0) addP(2026, '인등', '2026-03-01', 100000);

  return { family: family, members: members, spirits: spirits, prayers: prayers };
}

function writeBlock_(sheet, cols, rows) {
  if (!rows.length) return;
  var start = findAppendRow_(sheet, 1);
  sheet.getRange(start, 1, rows.length, cols).setValues(rows);
  var name = sheet.getName();
  if (name === SHEET_NAMES_.families) {
    sheet.getRange(start, 4, rows.length, 1).setNumberFormat('@');
  } else if (name === SHEET_NAMES_.members) {
    sheet.getRange(start, 5, rows.length, 1).setNumberFormat('yyyy-mm-dd');
  } else if (name === SHEET_NAMES_.prayers) {
    sheet.getRange(start, 3, rows.length, 1).setNumberFormat('0');
    sheet.getRange(start, 5, rows.length, 1).setNumberFormat('yyyy-mm-dd');
    sheet.getRange(start, 6, rows.length, 1).setNumberFormat('#,##0');
  }
}

/**
 * 기존 가족(FAM-001~020 등)은 그대로 두고, 없는 FAM-021~FAM-200을 채운다.
 * 이미 200가족이면 아무 일도 하지 않는다.
 */
function expandTo200Families() {
  var lock = LockService.getScriptLock();
  lock.waitLock(60000);
  try {
    var ss = getSS_();
    var sh = ensureSheets_(ss);
    var data = readAll_();
    var existing = {};
    var i;
    for (i = 0; i < data.families.length; i++) existing[data.families[i].id] = true;

    var missing = [];
    for (var n = 21; n <= 200; n++) {
      if (!existing['FAM-' + pad3_(n)]) missing.push(n);
    }
    if (!missing.length) {
      var sameCounts = countOfData_(data);
      sameCounts.baekjungFamilies = baekjungFamilyCount_(data);
      return {
        ok: true,
        added: 0,
        counts: sameCounts,
        message: '이미 200가족까지 채워져 있습니다. 바뀐 내용은 없습니다.'
      };
    }

    var memNum = maxNum_(data.members.map(function (m) { return m.id; }), 'MEM') + 1;
    var sprNum = maxNum_(data.spirits.map(function (s) { return s.id; }), 'SPR') + 1;
    var pryNum = maxNum_(data.prayers.map(function (p) { return p.id; }), 'PRY') + 1;

    var famRows = [], memRows = [], sprRows = [], pryRows = [];
    for (i = 0; i < missing.length; i++) {
      var g = generateFamily_(missing[i], memNum, sprNum, pryNum);
      famRows.push([g.family.id, g.family.name, g.family.address, g.family.phone]);
      var j;
      for (j = 0; j < g.members.length; j++) {
        var m = g.members[j];
        memRows.push([m.id, m.familyId, m.relation, m.name, dateObjFromStr_(m.birth)]);
      }
      for (j = 0; j < g.spirits.length; j++) {
        var s = g.spirits[j];
        sprRows.push([s.id, s.familyId, s.relation, s.clan, s.title, s.name, s.memorialDay]);
      }
      for (j = 0; j < g.prayers.length; j++) {
        var p = g.prayers[j];
        pryRows.push([p.id, p.familyId, p.year, p.type, dateObjFromStr_(p.date), p.amount]);
      }
      memNum += g.members.length;
      sprNum += g.spirits.length;
      pryNum += g.prayers.length;
    }

    writeBlock_(sh.families, 4, famRows);
    writeBlock_(sh.members, 5, memRows);
    writeBlock_(sh.spirits, 7, sprRows);
    writeBlock_(sh.prayers, 6, pryRows);
    applyFormats_(ss, sh);

    var after = readAll_();
    return {
      ok: true,
      added: missing.length,
      counts: {
        families: after.families.length,
        members: after.members.length,
        spirits: after.spirits.length,
        prayers: after.prayers.length,
        baekjungFamilies: baekjungFamilyCount_(after)
      },
      message: missing.length + '가족을 더해 모두 ' + after.families.length + '가족이 되었습니다.'
    };
  } finally {
    lock.releaseLock();
  }
}
