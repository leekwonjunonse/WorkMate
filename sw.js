/* ======================================================================
 * sw.js
 * Service Worker - 앱 셸(정적 자산 + 외부 CDN 라이브러리)을 cache-first로
 * 프리캐시해서 오프라인에서도 마지막 화면이 뜨도록 한다.
 *
 * Design Ref: docs/02-design/features/pwa-offline-support.design.md §2.0/§7
 * 캐싱 전략 = cache-first + 배포 버전 연동 캐시명. 정적 자산이 자주 안
 * 바뀌고 이미 docs/deployment-log.md로 배포마다 버전을 관리하므로, 그
 * 버전을 캐시명에 그대로 반영하면 네트워크 왕복 없이 즉시 오프라인
 * 대응하면서 새 배포 시엔 activate 단계에서 구캐시가 자동 정리된다.
 *
 * ⚠️ 배포마다 CACHE_VERSION을 docs/deployment-log.md의 최신 버전과
 * 맞춰 갱신할 것 - 안 바꾸면 사용자가 계속 구버전 앱 셸을 보게 된다.
 * ====================================================================== */

const CACHE_VERSION = 'v2026.08.12-4';
const CACHE_NAME = `workmate-board-${CACHE_VERSION}`;

// local.html/server.html의 <script>/<link> 순서와 동일 목록(두 파일은
// FIXED_APP_MODE 한 줄만 다르고 나머지 자산 로딩은 동일하다) - 파일이
// 추가/삭제되면 여기도 함께 갱신해야 한다(빌드 도구가 없는 정적 앱이라
// 수동 동기화). 2026-08-09: index.html 스크립트 목록과 실제로 대조해서
// 그동안 누락돼 있던 14개(계정/동기화/로컬모드 04c~04m 11개, 02b/26f/35b)를
// 함께 보충함 - 이 목록에 없는 파일은 SW가 캐시 안 해서, 오프라인이거나
// 캐시 우선 상태에서 옛 버전이 계속 남아있는 원인이 될 수 있었음.
// 2026-08-10: 서버/로컬 메인페이지 분리로 server.html 추가.
// 2026-08-10: server.html은 manifest.json이 아니라 별도 manifest-server.json을
// 쓴다(start_url/id가 local.html과 달라야 PWA 설치가 모드별로 구분됨).
// 2026-08-10: index.html을 local.html로 개명하면서 './'(정적 서버가 기본
// 문서로 자동 서빙하던 경로) 프리캐시 항목을 없앴다 - 더 이상 이 디렉터리에
// "index.html"이라는 기본 문서가 없어서 './' 요청이 앱 셸이 아닌 디렉터리
// 목록(또는 404)으로 응답되므로, 캐시해봐야 의미가 없다. local.html/
// server.html처럼 파일명을 직접 지정해서 접속해야 한다(SETUP.md D단계 참고).
const PRECACHE_URLS = [
  './local.html',
  './server.html',
  './local-privacy.html',
  './manifest.json',
  './manifest-server.json',
  './manifest-privacy.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/header-logo-sejong.png',
  // 2026-08-11: 외부 서버/API 연동 없이도 개인정보 유출 이슈에서 자유로운
  // 설계 원칙에 따라 jsDelivr CDN 4개를 vendor/ 자체 호스팅으로 전환
  // (docs/security-review-for-security-team.md §4.3 참고).
  'vendor/pretendard/pretendard.css',
  'vendor/chartjs/chart.umd.js',
  'vendor/fullcalendar/index.global.min.js',
  'vendor/jszip/jszip.min.js',
  'vendor/qrcode-generator/qrcode.js',
  'css/01-variables.css', 'css/02-base.css', 'css/03-header.css', 'css/04-dashboard.css',
  'css/05-tabs-toolbar.css', 'css/06-buttons.css', 'css/07-board-cards.css', 'css/08-tables.css',
  'css/09-calendar.css', 'css/10-modals.css', 'css/11-misc-components.css', 'css/12-responsive.css',
  'css/13-dark-mode.css',
  'js/00-config.js', 'js/01-state.js', 'js/02-default-data.js', 'js/02b-default-ppt-samples.js', 'js/03-utils.js',
  'js/04-storage.js', 'js/04b-crypto-lock.js', 'js/04c-account-crypto.js', 'js/04d-account-api.js',
  'js/04e-account-screens.js', 'js/04f-sync-requests.js', 'js/04g-sync-claims.js', 'js/04h-sync-adhoc.js',
  'js/04i-sync-schedule.js', 'js/04j-sync-settings.js', 'js/04k-migrate-legacy-lock.js',
  'js/04l-local-mode-storage.js', 'js/04m-local-mode-screens.js',
  'js/05-modal-base.js', 'js/06-domain-logic.js',
  'js/07-chart.js', 'js/08-calendar.js', 'js/09-render-core.js', 'js/10-render-toolbars.js',
  'js/11-render-board.js', 'js/12-render-tables.js', 'js/13-events-header.js', 'js/14-events-common.js',
  'js/15-events-board.js', 'js/16-events-schedule.js', 'js/17-events-requests.js', 'js/18-events-claims.js',
  'js/18b-events-adhoc.js', 'js/19-modal-task.js', 'js/19b-modal-qr-share.js', 'js/20-modal-schedule.js', 'js/21-modal-request.js',
  'js/22-modal-claim.js', 'js/23-modal-types.js', 'js/24-modal-trend.js', 'js/25-modal-schedule-history.js',
  'js/26-modal-autobackup.js', 'js/26b-modal-reset-data.js', 'js/26c-modal-report.js', 'js/26d-modal-archive.js',
  'js/26e-modal-full-reset.js', 'js/26f-modal-phrases.js', 'js/27-io-export-import.js', 'js/27b-pii-guard.js', 'js/27c-backup-encryption.js',
  'js/28-ai-summary.js', 'js/29-email-attach.js', 'js/30-main.js', 'js/31-command-palette.js',
  'js/32-pptx-template.js', 'js/33-modal-ppt-report.js', 'js/34-modal-gcal-sync.js', 'js/35-modal-schedule-excel.js',
  'js/35b-phrase-autocomplete.js', 'js/36-pwa.js'
];

// 프리캐시 자산(약 90개, 자체서명 TLS라면 요청마다 핸드셰이크 비용도 있음)을
// 한꺼번에 전부 동시 요청하면 순간적으로 네트워크/브라우저 프로세스에 부하가
// 몰려 저사양 PC에서 "응답 없음"으로 보일 수 있다(2026-08-10 사용자 보고 -
// Chrome 응답없음 반복). Promise.allSettled(map(...))로 전부 동시에 쏘던 것을,
// 한 번에 CONCURRENCY개씩만 진행하는 배치 방식으로 바꿔 순간 부하를 낮춘다.
const PRECACHE_CONCURRENCY = 6;
async function precacheInBatches(cache, urls) {
  let cursor = 0;
  async function worker() {
    while (cursor < urls.length) {
      const url = urls[cursor++];
      const isCrossOrigin = url.startsWith('http');
      try {
        // addAll은 하나라도 실패하면 전체가 롤백되므로, 자산별로 개별 작업으로
        // 감싸 하나가 실패해도 나머지 프리캐시는 계속 진행되게 한다.
        // ⚠️ 외부(cross-origin) 자산은 cache.add()가 아니라 fetch()+cache.put()을
        // 직접 써야 한다 - 실제 Chrome(150)에서 cache.add(new Request(url,
        // {mode:'no-cors'}))가 opaque 응답이어도 매번
        // "Failed to execute 'add' on 'Cache': Request failed"로 실패하는 것을
        // 확인함(같은 origin 자산은 cache.add()로 정상 동작). fetch()로 직접
        // 받은 opaque Response는 cache.put()에 그대로 넣을 수 있다.
        if (isCrossOrigin) {
          const res = await fetch(url, { mode: 'no-cors' });
          await cache.put(url, res);
        } else {
          await cache.add(url);
        }
      } catch (e) {
        console.warn('[sw] 프리캐시 실패(무시하고 계속):', url, e);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(PRECACHE_CONCURRENCY, urls.length) }, worker));
}

self.addEventListener('install', (event) => {
  // 새 SW가 설치되자마자 활성화되도록 - 배포 후 사용자가 탭을 다 닫을 때까지
  // 기다리지 않고 재접속 즉시 새 캐시로 교체되게 한다(1인 사용 도구라
  // 여러 탭 동시 사용 충돌 위험이 낮음).
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => precacheInBatches(cache, PRECACHE_URLS))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // POST(Gemini API 호출 등 동적 요청)는 캐시 대상이 아니고 항상 최신
  // 네트워크 응답이어야 하므로 그대로 통과시킨다(가로채지 않음).
  if (req.method !== 'GET') return;

  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      // 프리캐시에 없는 자원(향후 추가된 파일 등) - 온라인이면 네트워크에서
      // 받아오고, 오프라인이면 그대로 실패한다(cache-first 전략의 자연스러운
      // 한계 - 오프라인 보장 범위는 PRECACHE_URLS로 명시적으로 관리한다).
      return fetch(req);
    })
  );
});
