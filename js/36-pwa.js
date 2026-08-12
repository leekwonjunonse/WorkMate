/* ======================================================================
 * 36-pwa.js
 * PWA: Service Worker 등록 + 설치 완료 감지
 * (beforeinstallprompt/isAppOffline 조기 캡처는 local.html/server.html 인라인 스크립트 참고 -
 *  다른 스크립트가 로드되기 전에도 발생할 수 있어 head 최상단에 예외적으로 둠)
 * ====================================================================== */

  // Design Ref: pwa-offline-support §11.2. window 'load' 이후에 등록해도
  // 늦지 않고(설치 시점 프리캐시가 최초 페이지 렌더를 막지 않게 하기 위함),
  // 미지원 브라우저(Safari 구버전 등)에서는 조용히 스킵한다.
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').then((reg) => {
        // 브라우저 개발자도구 없이도 콘솔 로그만으로 등록 성공을 확인할 수
        // 있게 한다 - Node/브라우저 자동화 도구가 없는 환경에서 QA할 때 유용.
        console.info('[PWA] Service Worker 등록 완료 (scope:', reg.scope + ')');
      }).catch((e) => {
        console.error('Service Worker 등록 실패(오프라인 지원 없이 기존처럼 동작):', e);
      });
    });
  }
