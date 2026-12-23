// 신청 저장이 끝난 직후 호출: sendConfirm(row)
function sendConfirm(d) {
  if (!d || !d.email) return;            // 이메일이 없으면 보내지 않음
  var html = '<div style="font-family:sans-serif;line-height:1.8">'
    + '<h2 style="color:#8F4A54">' + d.name + '님, 신청이 접수되었습니다</h2>'
    + '<p>접수번호: <b>' + d.id + '</b></p>'
    + '<p>문의: 02-564-0108</p></div>';
  try {
    MailApp.sendEmail(d.email, '[우리 기관] 신청이 접수되었습니다',
      '신청이 접수되었습니다. 접수번호 ' + d.id, {
        htmlBody: html,
        name: '우리 기관',   // 예: '대치노인복지관', '봉은사'
        replyTo: 'dcsenior@dcsenior.or.kr'  // 기관 대표 메일
      });
  } catch (err) {
    console.log('메일 실패: ' + err);     // 실패해도 신청 저장은 그대로
  }
}
