/* ======================================================================
 * 28-main.js
 * 앱 진입점. local.html/server.html 에서 반드시 마지막에 로드해야 함
 * ====================================================================== */

console.log(`%c${APP_NAME}%c — Created by Lee Kwon Jun`, 'font-weight:bold;', 'font-weight:normal;');

// local.html/server.html의 <title> 태그는 정적 텍스트라 js/00-config.js의 APP_NAME과 별개로
// 관리된다 - 둘이 어긋나는 걸 원천 차단하기 위해, 실행 시점에 브라우저 탭
// 제목을 APP_NAME으로 강제 동기화한다(2026-08-05, 앱 이름이 화면 곳곳에서
// 제각각 "원복된 것처럼" 보이던 문제 재발 방지 조치의 일부).
document.title = APP_NAME;

initData();
