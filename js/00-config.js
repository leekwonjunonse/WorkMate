/* ======================================================================
 * 00-config.js
 * 전역 상수: localStorage 키, 컬럼/유형/우선순위 정의, 차트 색상
 * ====================================================================== */

  // 이 프로그램의 공식 이름은 "WorkMate Board"다(2026-08-05, 사용자 명명 변경 -
  // 이전 이름 "Work-Mate"에서 변경됨). 화면에 보이는 이름(타이틀/푸터/잠금 화면/
  // 콘솔 로그 등)은 반드시 이 상수 하나만 참조해야 한다 - 예전에 잠금 화면
  // (js/04b-crypto-lock.js)에 "워크메이트 잠금"이 이 상수를 안 쓰고 리터럴
  // 문자열로 박혀있던 탓에, 이름을 바꿔도 그 한 곳만 안 바뀌고 "원복된 것처럼"
  // 보이는 문제가 있었다 - 화면에 보이는 앱 이름을 또 바꿀 일이 생기면, 반드시
  // 이 줄만 고치고 다른 곳에 리터럴로 새로 박아넣지 말 것.
  // 코드 내부 데이터 키/파일 등에는 과거 이름인 "billing-board"/"WorkBoard"가
  // 여전히 접두사로 남아있는데, 이건 기존 사용자 브라우저에 이미 저장된
  // 데이터와의 하위 호환을 위해 의도적으로 유지한다(키를 바꾸면 기존 데이터를
  // 못 읽게 됨).
  const APP_NAME = 'WorkMate Board';

  const TASKS_KEY = 'billing-board-tasks-v2';
  // 완료 후 일정 기간이 지난 카드는 tasks(활성 카드)에서 아예 분리해 여기에
  // 따로 저장한다(04-storage.js의 archiveOldCompletedTasks 참고). 하루 50건
  // 이상 누적되는 사용 패턴에서도 메인 보드가 항상 소수의 활성 카드만 다루도록
  // 하기 위한 데이터 분리(단순히 화면에서 숨기는 것과 다름 - 실제로 tasks
  // 배열/저장 데이터에서 빠지므로 매 렌더링·저장 비용이 함께 줄어든다).
  const ARCHIVED_TASKS_KEY = 'billing-board-archived-tasks-v1';
  // 완료 처리된 지 이 일수가 지나면 자동 아카이브 대상이 된다. 하루 유입량이
  // 많은 팀은 이 값을 줄이면(예: 14) 활성 카드 수를 더 낮게 유지할 수 있다.
  const ARCHIVE_AFTER_DAYS = 30;
  const REQUESTS_KEY = 'billing-board-sales-requests-v1';
  const CLAIMS_KEY = 'billing-board-customer-requests-v1';
  const SCHEDULE_KEY = 'billing-board-monthly-schedule-v1';
  const ADHOC_TASKS_KEY = 'billing-board-adhoc-tasks-v1';
  // ARCHIVED_TASKS_KEY와 동일한 목적(완료 후 오래된 항목을 활성 배열에서 분리
  // 보관)을 사내고객/사외고객/수시업무에도 동일하게 적용(2026-08-06 - 이전엔
  // Work Board task만 아카이브 대상이라 요청/클레임/수시업무는 완료돼도 계속
  // 활성 배열에 무한히 쌓였음).
  const ARCHIVED_REQUESTS_KEY = 'billing-board-archived-requests-v1';
  const ARCHIVED_CLAIMS_KEY = 'billing-board-archived-claims-v1';
  const ARCHIVED_ADHOC_KEY = 'billing-board-archived-adhoc-v1';
  const TYPES_KEY = 'billing-board-types-v1';
  const HEADER_TITLE_KEY = 'billing-board-header-title-v1';
  // Work Board 탭 카드 표시 밀도('standard'|'compact') - 순수 UI 취향값이라
  // TYPES_KEY/HEADER_TITLE_KEY와 같은 급으로 암호화 대상(ENCRYPTED_COLLECTION_KEYS)에서 제외.
  const BOARD_CARD_VIEW_MODE_KEY = 'billing-board-card-view-mode-v1';
  // 마우스를 올렸을 때 뜨는 커스텀 툴팁(data-tooltip)을 켜고 끄는 설정. 브라우저
  // 기본 title 툴팁은 JS/CSS로 켜고 끌 수 없어서, 이 설정이 적용되는 요소는
  // title 대신 전부 data-tooltip 속성을 쓴다(css/11-misc-components.css 참고).
  const TOOLTIPS_ENABLED_KEY = 'billing-board-tooltips-enabled-v1';
  // 다크모드 On/Off - 위 TOOLTIPS_ENABLED_KEY와 같은 급의 순수 UI 취향값.
  const DARK_MODE_ENABLED_KEY = 'billing-board-dark-mode-enabled-v1';
  // local/server/privacy 세 진입점의 첫 방문 안내 화면("계속하기")을 한 번
  // 보면 이후로는 다시 안 뜨게 - 세 파일이 같은 오리진에서 열리면 localStorage를
  // 공유하므로(PWA_INSTALLED_FLAG_KEY와 같은 이유) 반드시 서로 다른 키를 써야
  // 한다. 각 키는 그 파일에서만 읽고 쓰므로(js/09-render-core.js render(),
  // js/04m-local-mode-screens.js bind*InfoEvents) FIXED_APP_MODE로 동적 조합할
  // 필요 없이 고정 문자열 3개로 충분하다(2026-08-12).
  const LOCAL_MODE_INFO_SEEN_KEY = 'billing-board-onboarding-seen-local-v1';
  const SERVER_MODE_INFO_SEEN_KEY = 'billing-board-onboarding-seen-server-v1';
  const PRIVACY_MODE_INFO_SEEN_KEY = 'billing-board-onboarding-seen-privacy-v1';
  const COMPLETION_LOG_KEY = 'billing-board-completion-log-v1';
  const AUTO_BACKUP_MANIFEST_KEY = 'billing-board-autobackup-manifest-v1';
  const AUTO_BACKUP_PREFIX = 'billing-board-autobackup-';
  // 2026-08-07: AI 연동을 Gemini(외부 API 키 필요) → Ollama 직접 호출(로컬/사내
  // 서버, 키 불필요)로 전환. 예전 GEMINI_API_KEY_KEY는 더 이상 어디서도 쓰이지
  // 않는다(기존 사용자 브라우저에 저장돼 있던 값은 그냥 안 읽히고 남을 뿐,
  // 별도 마이그레이션 없이도 안전 - 애초에 이 앱 밖으로 전송되는 값이 아니었음).
  // Ollama 서버 주소/모델명은 API 키와 달리 "비밀값"이 아니라(유출돼도 그
  // 자체로 과금/오남용될 위험 없음, 대부분 사내망 안에서만 접근 가능) 다른
  // 순수 설정값과 동일하게 암호화 대상(ENCRYPTED_COLLECTION_KEYS)에서 제외한다.
  const OLLAMA_ENDPOINT_KEY = 'billing-board-ollama-endpoint-v1';
  const OLLAMA_MODEL_KEY = 'billing-board-ollama-model-v1';
  const OLLAMA_DEFAULT_ENDPOINT = 'http://localhost:11434';
  // 특정 모델을 강제하지 않고 사용자가 "AI 설정"에서 직접 pull해둔 모델명을
  // 등록하게 한다 - 다만 아무것도 등록하지 않은 최초 상태를 위한 출발점 기본값.
  // 사용자가 `ollama pull llama3.1`로 받아둔 상태를 가정한다.
  const OLLAMA_DEFAULT_MODEL = 'llama3.1';

  // 2026-08-08: Ollama 단일 고정 대신, Gemini API를 다시 선택지로 되살려
  // 사용자가 "AI 설정"에서 둘 중 하나를 고를 수 있게 한다(로컬 서버 준비가
  // 번거롭거나 더 높은 품질이 필요할 때는 Gemini, 사내망 안에서만 처리하고
  // 싶을 때는 Ollama). GEMINI_API_KEY_KEY는 2026-08-07 이전에 쓰이던 키
  // 이름을 그대로 재사용한다 - 그 브라우저에 예전 키가 남아있었다면 별도
  // 마이그레이션 없이도 그대로 다시 읽힌다.
  // 2026-08-11: 세 번째 선택지로 'ondevice'(Chrome 내장 온디바이스 AI) 추가.
  // 원문이 이 PC 밖으로 전혀 전송되지 않는 유일한 공급자라 개인정보 유출
  // 이슈에서 가장 자유로운 방식 - 신규 설치 기본값을 이걸로 바꾼다(기존에
  // 이미 'ollama'/'gemini'를 저장해둔 사용자는 그대로 유지됨, js/04-storage.js
  // loadAiProviderConfig() 참고).
  const AI_PROVIDER_KEY = 'billing-board-ai-provider-v1'; // 'ondevice' | 'ollama' | 'gemini'
  const AI_PROVIDER_DEFAULT = 'ondevice';
  const GEMINI_API_KEY_KEY = 'billing-board-gemini-api-key-v1';
  const GEMINI_MODEL_KEY = 'billing-board-gemini-model-v1';
  // Ollama처럼 특정 모델을 강제하지 않고 사용자가 "AI 설정"에서 직접 바꿀 수
  // 있게 한다. Google이 모델을 단종하면(404) 여기 등록된 모델명만 바꿔주면 됨.
  const GEMINI_DEFAULT_MODEL = 'gemini-3.5-flash-lite';

  // ── AI 연동 전역 상태 ────────────────────────────────────────────────
  // 주의: anonymizeTerms 등 기존 전역 상태(let 선언)는 이 파일이 아니라 별도
  // 상태 선언 파일(01-state.js)에 있다. 00-config.js는 스크립트 로드 순서상
  // 항상 가장 먼저 실행되므로, 새로 필요한 전역 상태는 여기에 선언한다.
  let ollamaEndpoint = OLLAMA_DEFAULT_ENDPOINT;
  let ollamaModel = OLLAMA_DEFAULT_MODEL;
  let aiProvider = AI_PROVIDER_DEFAULT;
  let geminiApiKey = '';
  let geminiModel = GEMINI_DEFAULT_MODEL;
  const REPORT_PROMPTS_KEY = 'reportPrompts_v1';
  const ANONYMIZE_TERMS_KEY = 'billing-board-anonymize-terms-v1';
  // "문구 학습 관리"(js/26f-modal-phrases.js) - 사용자가 등록해둔 자주 쓰는 문구 목록.
  // 앱 전체 텍스트 입력창(제목/설명/메모 등)에서 타이핑 중 자동완성 드롭다운으로
  // 추천하는 데 쓰인다(js/35b-phrase-autocomplete.js). REPORT_PROMPTS_KEY/
  // ANONYMIZE_TERMS_KEY와 동일하게 사용자가 직접 적어넣는 자유 텍스트라
  // ENCRYPTED_COLLECTION_KEYS에도 포함시킨다. 기존 어떤 key와도 접두어가
  // 겹치지 않는 신규 key.
  const LEARNED_PHRASES_KEY = 'billing-board-learned-phrases-v1';

  // ── 계정/동기화(js/04c~e, docs/backend-schema.md) ────────────────────
  // 2026-08-09: 이 브라우저 로컬 전용 비밀번호 잠금(salt/verifier 직접 저장)은
  // 계정 시스템이 대체했다 - 그 전용 키(ENCRYPTION_ENABLED_KEY 등)는 삭제됨.
  // 로그인 성공 시 이 브라우저에 캐시해서, 다음 접속 때 서버를 다시 부르지
  // 않고도 비밀번호만으로 즉시 DEK를 복원할 수 있게 한다(기존 30분 세션
  // 재개/유휴 재잠금 흐름과 동일한 방식 - encryptionKey 자리에 DEK가 들어간다).
  const ACCOUNT_EMAIL_KEY = 'billing-board-account-email-v1';
  const ACCOUNT_ACCESS_TOKEN_KEY = 'billing-board-account-access-token-v1';
  const ACCOUNT_KEK_PASSWORD_SALT_KEY = 'billing-board-account-kek-password-salt-v1';
  const ACCOUNT_WRAPPED_DEK_PASSWORD_KEY = 'billing-board-account-wrapped-dek-password-v1';

  // ── 서버 없이(file://) 모드(js/04l~m, docs/serverless-mode-design.md) ──
  // "모드 A(서버)"/"모드 B(로컬)" 중 뭘 골랐는지는 safeStorage(IndexedDB 등)
  // 라우팅을 결정하는 값 자체다. 2026-08-10부터는 이 값이 localStorage
  // 선택값이 아니라 FIXED_APP_MODE(local.html/server.html 각 head 최상단
  // 인라인 스크립트, js/04-storage.js initData() 참고)로 파일 자체에 고정된다.
  // 모드 B는 사용자가 고른 폴더 안에 이 파일 하나로 인증 메타데이터(auth)와
  // 모든 컬렉션(kv, 기존 TASKS_KEY 등과 동일한 키 이름 그대로)을 함께 담는다.
  const LOCAL_MODE_STORE_FILENAME = 'workmate-local-store.json';
  // 암호화 대상 컬렉션(성명/주소/전화번호/계좌번호 등 민감정보가 자유 텍스트로
  // 섞여 들어올 수 있는 실제 업무 데이터). types·헤더타이틀 등 순수 설정값은
  // 민감도가 낮고, 잠금 화면이 뜨기 전에 앱 셸을 그리는 데 필요해서 제외한다.
  // (2026-08-07: Ollama 전환으로 GEMINI_API_KEY_KEY가 이 목록에서 빠졌다 -
  // Ollama 서버 주소/모델명은 과금·오남용으로 이어지는 비밀값이 아니므로
  // OLLAMA_ENDPOINT_KEY/OLLAMA_MODEL_KEY는 애초에 다른 순수 설정값과 동일하게
  // 이 배열에 넣지 않고 loadNonSensitiveSettings에서 평문으로 로드한다.)
  // 2026-08-04 보안 재점검: REPORT_PROMPTS_KEY(프롬프트 자유 텍스트)와
  // ANONYMIZE_TERMS_KEY(고객사/담당자 실명 목록)가 빠져 있던 gap을 메움 —
  // 두 키 모두 04-storage.js의 loadReportPrompts/saveReportPrompts,
  // loadAnonymizeTerms/saveAnonymizeTerms에서 encryptString/decryptString을
  // 통해 실제로 암호화되도록 함께 수정했다.
  const ENCRYPTED_COLLECTION_KEYS = [
    TASKS_KEY, ARCHIVED_TASKS_KEY, REQUESTS_KEY, CLAIMS_KEY,
    SCHEDULE_KEY, ADHOC_TASKS_KEY, COMPLETION_LOG_KEY,
    REPORT_PROMPTS_KEY, ANONYMIZE_TERMS_KEY,
    ARCHIVED_REQUESTS_KEY, ARCHIVED_CLAIMS_KEY, ARCHIVED_ADHOC_KEY,
    LEARNED_PHRASES_KEY,
    // 2026-08-08: Gemini API 키 복원(위 참고) - 과금/오남용으로 직결되는
    // 비밀값이므로 Ollama 서버 주소/모델명과 달리 다른 8개 민감 컬렉션과
    // 동일하게 암호화 대상에 포함한다.
    GEMINI_API_KEY_KEY
  ];
  // OWASP 권장 최소치(2023 기준 PBKDF2-SHA256 600,000회)에는 못 미치지만,
  // 브라우저 메인스레드에서 매 잠금 해제마다 도는 값이라 UX(수 초 이상 대기)와
  // 균형을 맞췄다. 무차별 대입 공격 방어가 최우선이 아니라(공격자가 이미
  // 로컬 파일에 접근했다면 오프라인으로 무제한 시도 가능 - 이건 클라이언트
  // 전용 앱의 근본적 한계), "평문으로 저장하지 않는다"는 게 이 기능의 핵심 목적이다.
  const ENCRYPTION_PBKDF2_ITERATIONS = 250000;

  // ── 보안 강화(security-hardening, 2026-08-04) ──────────────────────────
  // Design Ref: docs/02-design/features/security-hardening.design.md §1
  const PASSWORD_MIN_LENGTH = 10;                  // FR-01 (2026-08-10 안정성/보안 재점검: 8→10, 숫자 포함 규칙 추가)
  const MAX_FAILED_UNLOCK_ATTEMPTS = 5;             // FR-03
  const FAILED_ATTEMPT_LOCKOUT_MS = 30000;          // FR-03 - 개발자도구로 우회 가능한 UI 지연일 뿐, 실질적 무차별 대입 방어 아님
  const IDLE_LOCK_TIMEOUT_MS = 30 * 60 * 1000;      // FR-09
  // 아래 3개는 안전한 곳(safeStorage/IndexedDB)이 아니라 sessionStorage 전용 키다 -
  // 탭을 닫으면 브라우저가 자동으로 비운다(FR-12). encryptionSalt/verifier처럼
  // 비밀 값이 아니라 "이번 세션에서만 유효한" 파생 키 원문이 들어가므로,
  // 이름도 다른 storage 계열 키와 헷갈리지 않게 별도 접두사를 쓰지 않고 그대로 둔다.
  const SESSION_KEY_STORAGE_KEY = 'billing-board-session-key-v1';       // FR-11
  const SESSION_EXPIRES_AT_KEY = 'billing-board-session-expires-at-v1'; // FR-11/12
  // 2026-08-10: 실패 횟수/잠금 시각이 메모리 변수(failedUnlockAttempts/lockoutUntilTs,
  // 01-state.js)뿐이라 F5 새로고침 한 번으로 무차별 대입 잠금이 풀리던 문제 수정 -
  // sessionStorage에도 같이 남겨 새로고침엔 살아남게 한다(탭을 완전히 닫으면
  // 그때는 비워짐 - FR-03은 원래도 "실질적 방어"가 아니라 UI 지연일 뿐이므로
  // 그 이상의 영속성은 과함).
  const LOCKOUT_STATE_STORAGE_KEY = 'billing-board-lockout-state-v1';
  const FULL_RESET_CONFIRM_TEXT = '초기화';         // FR-04
  const BACKUP_ENCRYPTION_PBKDF2_ITERATIONS = 250000; // FR-07 - 04b-crypto-lock.js와 동일 강도

  const AUTO_BACKUP_MAX = 7;
  const GCAL_EMBED_KEY = 'billing-board-gcal-embed-url-v1';
  // "PPT 보고서 생성" 모달의 AI 구조화(js/33-modal-ppt-report.js)가 쓰는
  // 페르소나/보고서 작성 규칙. 워크메이트 사용자마다 담당 업무가 다르므로
  // 하드코딩하지 않고 사용자가 직접 입력·저장해 자기 업무에 맞게 커스터마이즈할
  // 수 있게 한다. 이 기본값은 빈 화면보다 바로 고쳐 쓸 수 있는 출발점을 주기
  // 위한 범용 문구다(2026-08-04, 다른 팀 배포용으로 특정 팀명 제거).
  const PPT_REPORT_PERSONA_KEY = 'billing-board-ppt-report-persona-v1';
  const PPT_REPORT_PERSONA_DEFAULT =
`당신은 사내 업무 관리자입니다.
- 중복/유사 항목 통합: 같은 업무가 여러 번(비슷한 표현으로) 등장하면 하나로 합쳐서 대표 항목 1개로만 정리하세요.
- 오류/미완성 데이터 제외: 의미를 알 수 없는 문자열, '테스트'라고만 적힌 항목처럼 실제 업무 내용이 아닌 것은 완전히 제외하세요.
- 업무 성격이 비슷한 항목끼리 묶은 대분류를 만드세요. 담당 업무에 맞는 대분류명을 자유롭게 정해서 쓰세요.`;
  // "작성 가이드" 팝오버의 "프리셋 삽입" 버튼(js/33-modal-ppt-report.js)이 쓰는
  // 보고서 종류별 출발점 문구(2026-08-07, workmate-ai-report-v2 이식). 사용자가
  // 직접 저장하는 "프롬프트 5슬롯"(REPORT_PROMPT_SLOTS)과는 별개로, 아무것도
  // 등록해두지 않은 신규 사용자가 한 번에 채워 넣을 수 있는 기본 제공 프리셋이다.
  // 완료/진행/계획/특이사항/이슈 5개 관점을 모두 짚어 isPersonaSpecialized()의
  // "✓ 특화 적용됨" 배지가 바로 켜지도록 작성했다.
  const PPT_REPORT_PERSONA_PRESETS = {
    weekly:
`당신은 주간 업무 보고서를 작성하는 담당자입니다.
- 완료: 이번 주에 끝낸 업무를 결과 중심으로 간결하게 정리하세요.
- 진행중: 현재 진행 상황과 다음 단계(Next step)를 함께 적으세요.
- 계획: 다음 주 예정 업무를 우선순위 순으로 정리하세요.
- 특이사항/이슈: 지연되거나 지원이 필요한 건은 원인과 대응 계획을 함께 적으세요.`,
    monthly:
`당신은 월간 업무 보고서를 작성하는 담당자입니다.
- 완료: 이번 달 주요 성과를 수치(건수, % 등)와 함께 요약하세요.
- 진행중: 이월되는 업무는 현재 상황과 다음 달 목표를 함께 적으세요.
- 계획: 다음 달 계획을 우선순위 순으로, 목표 완료일과 함께 정리하세요.
- 특이사항/이슈: 이번 달 발생한 리스크와 대응 계획을 정리하세요.`
  };
  // PPT 보고서 템플릿(주간/월간)을 최초 1회만 샘플로 채워 넣기 위한 플래그.
  // js/32-pptx-template.js의 IndexedDB는 "삭제"가 키 자체를 지우는 방식이라
  // (평문 빈 값 저장이 아님) "저장된 값 없음"과 "사용자가 일부러 지움"을
  // 구분할 수 없다 - 그래서 이 별도 플래그로 "이미 한 번 시도했는지"만
  // 기억해, 사용자가 지운 템플릿이 새로고침할 때마다 되살아나지 않게 한다.
  const PPT_SAMPLE_TEMPLATES_SEEDED_KEY = 'billing-board-ppt-sample-templates-seeded-v1';
  // ── 프롬프트 5슬롯 (ppt-report-revamp, 2026-08-04) ──────────────────
  // Design Ref: docs/02-design/features/ppt-report-revamp.design.md §3
  // 기존 "나만의 프롬프트"(최대 10개, 자유 이름)와 부서별 예시(고정 프리셋)를
  // 완전히 대체한다 - 슬롯 5개 고정, 자유 개수 아님. 기존 MY_PROMPTS_KEY와
  // 겹치지 않는 신규 key. (REPORT_PROMPTS_KEY 문자열 선언은 ENCRYPTED_COLLECTION_KEYS가
  // 참조할 수 있도록 파일 상단으로 옮겼다 — 여기서는 재사용만 한다)
  const REPORT_PROMPT_SLOTS = 5;
  // 모달 재오픈 시 마지막으로 선택했던 주간/월간·기간·템플릿 종류를 복원하기
  // 위한 신규 key. 기존 어떤 key와도 접두어가 겹치지 않는다.
  const REPORT_CONFIG_KEY = 'billing-board-report-config-v1';
  // "AI 설정" 모달(js/28-ai-summary.js)에서 사용자가 직접 관리하는 "가명 처리
  // 대상" 목록(고객사명/담당자명). PPT 보고서 AI 구조화(js/33-modal-ppt-report.js
  // anonymizeText)가 Ollama로 원문을 보내기 전에 이 목록에 있는 이름을 전부
  // [고객사A]/[담당자A] 같은 가명 태그로 바꾼다. Ollama는 로컬/사내망 서버라
  // Gemini 때보다 외부 유출 위험은 낮아졌지만, 사내 서버 로그나 다른 사용자와
  // 공유하는 Ollama 인스턴스일 가능성까지 고려해 가명 처리 자체는 그대로
  // 유지한다. 실명을 소스 코드에 하드코딩하지 않는 이유: 회사/직원이 바뀔
  // 때마다 코드를 고쳐야 하는 유지보수 문제이기도 하지만, 애초에 실명을
  // 코드(=git 이력)에 남기는 것 자체가 이 기능이 막으려는 유출 경로 중
  // 하나이기 때문이다. 이 브라우저에만 저장되고 Ollama로는 절대 원문 그대로
  // 전송되지 않는다(공유 백업/동기화 JSON에도 포함 안 함).
  // (ANONYMIZE_TERMS_KEY 문자열 선언은 ENCRYPTED_COLLECTION_KEYS가 참조할 수
  // 있도록 파일 상단으로 옮겼다 — 여기서는 재사용만 한다)
  // "관리 도구 > 캘린더 연동"(js/34-modal-gcal-sync.js)의 Google OAuth 설정값.
  // OAuth 클라이언트 ID는 비밀값이 아니라 공개 식별자라 저장/노출해도
  // 안전하지만(Gemini API 키와 달리 이 값 하나로는 아무 API도 호출할 수
  // 없음), 계정 이메일/동기화 on-off는 이 브라우저 전용 설정으로 둔다.
  const GOOGLE_OAUTH_CLIENT_ID_KEY = 'billing-board-google-oauth-client-id-v1';
  const GOOGLE_CALENDAR_ACCOUNT_KEY = 'billing-board-google-calendar-account-v1';
  const GOOGLE_CALENDAR_SYNC_ENABLED_KEY = 'billing-board-google-calendar-sync-enabled-v1';
  // Calendar 이벤트 생성/수정/삭제(및 조회)만 요청 - 메일 등 다른 구글 서비스
  // 권한은 요청하지 않는다(최소 권한 원칙).
  const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events';
  // "실시간 동기화"라고 표기하지만 실제로는 이 주기로 폴링하는 방식이다(진짜
  // 실시간 푸시는 공개 HTTPS 웹훅 서버가 필요한데 이 앱은 서버가 없는 순수
  // 정적 파일이라 불가능함 - 34-modal-gcal-sync.js 상단 주석 참고).
  const GOOGLE_CALENDAR_POLL_INTERVAL_MS = 5 * 60 * 1000;
  // 짧은 수명(보통 1시간) access token을 화면이 열려있는 동안 팝업 없이
  // 재발급받아 두는 주기. 만료보다 여유를 두고 미리 갱신한다.
  const GOOGLE_TOKEN_SILENT_REFRESH_MS = 45 * 60 * 1000;
  // Design Ref: docs/02-design/features/completion-stamp-animation.design.md
  // 완료 도장 애니메이션 On/Off 토글의 영구 저장 키. 값은 '0'일 때만 꺼짐이고,
  // 그 외(미설정 포함)는 켜짐으로 취급한다(기본값 On).
  const COMPLETION_STAMP_ENABLED_KEY = 'billing-board-completion-stamp-enabled-v1';
  // 상단 공지 배너를 닫으면('1') 새로고침 후에도 다시 뜨지 않도록 하는 영구 플래그.
  // "관리 도구 → 📢 공지 배너" 토글로 언제든 다시 켤 수 있다(09-render-core.js/15-events-board.js).
  const NOTICE_BANNER_DISMISSED_KEY = 'billing-board-notice-banner-dismissed-v1';
  // 공지 배너에 띄울 문구 - 팀에서 알릴 내용이 바뀌면 이 문자열만 고치면 된다.
  const NOTICE_BANNER_MESSAGE = `📢 ${APP_NAME}가 업데이트되었습니다. 새로운 기능은 "관리 도구"에서 확인해보세요.`;
  const DEFAULT_CI_LOGO_SRC = 'icons/header-logo-sejong.png'; // 2026-08-08: 메인 화면 좌측 상단 로고를 "SEJONG NETWORKS" 전체 워드마크로 교체(사용자 제공 파일)
  // PC와 휴대폰이 서로 다른 네트워크(VLAN 분리 등)에 있어 server.html의 LAN
  // 동기화가 닿지 않는 환경을 위한 QR 공유 기능 - 업무 1건을 QR 코드로 보여주고
  // 휴대폰 카메라로 스캔해 읽기 전용으로 보는 용도(휴대폰에서의 수정은 PC로
  // 반영되지 않음). 값이 명시적으로 '1'일 때만 켜짐 - googleCalendarSyncEnabled와
  // 동일한 "기본 Off, 명시적 opt-in" 패턴(completionStampEnabled/tooltipsEnabled와는
  // 반대 - 새 외부 노출 지점이라 기본은 꺼둔다).
  const QR_SHARE_ENABLED_KEY = 'billing-board-qr-share-enabled-v1';
  
  const COLUMNS = ['대기', '진행중', '검토대기', '완료'];
  // 2026-08-04: 다른 팀 배포용 빈 템플릿 준비하며 청구/채권관리 팀 전용 업무유형
  // (과금확정/수납에러/청구서발송/청구준비 등)을 범용 값으로 교체함. 각 팀은
  // "업무유형 관리" 모달(js/23-modal-types.js)에서 자유롭게 추가/수정/삭제 가능.
  const DEFAULT_TYPES = ['고객요청', '영업요청', '일반업무', '기타'];
  // 업무유형 태그 아이콘. 우선순위 태그(🔴/🟡/⚪)는 항상 아이콘이 붙는데 유형 태그만
  // 영업요청/고객요청 두 개만 아이콘이 있고 나머지는 없어서 일관성이 깨졌던 문제를
  // 해결하기 위한 매핑. 사용자가 새로 추가하는 커스텀 유형은 이 표에 없으므로
  // TYPE_ICON_FALLBACK을 사용한다.
  const TYPE_ICONS = {
    '고객요청': '📞',
    '영업요청': '🤝',
    '일반업무': '🧾',
    '기타': '🔖',
    // loadTypes()(js/04-storage.js)가 항상 채워 넣는 값들인데 이 표엔 빠져 있어
    // 업무수정 모달에서 골라도 폴백 아이콘(🏷️)으로만 표시되던 문제 수정.
    // 툴바 카테고리 필터(js/10-render-toolbars.js)와 같은 아이콘으로 통일.
    '사내고객': '🤝',
    '사외고객': '📞',
    '정기업무': '🔄'
  };
  const TYPE_ICON_FALLBACK = '🏷️';
  const REQ_STATUSES = ['대기', '처리중', '반영완료'];
  // Plan Ref: docs/01-plan/features/board-status-sync.plan.md §3.1 FR-03
  // 사외/사내고객(REQ_STATUSES, 3단계)과 워크보드(COLUMNS, 4단계) 상태를 서로
  // 변환하기 위한 매핑. '검토대기'는 사외/사내고객 쪽에 대응 값이 없으므로
  // BOARD_STATUS_TO_SOURCE_STATUS에서 의도적으로 뺐다(06-domain-logic.js가
  // 이 경우 원본 레코드를 건드리지 않고 조용히 넘어감).
  const BOARD_STATUS_TO_SOURCE_STATUS = { '대기': '대기', '진행중': '처리중', '완료': '반영완료' };
  const SOURCE_STATUS_TO_BOARD_STATUS = { '대기': '대기', '처리중': '진행중', '반영완료': '완료' };
  const PRIORITIES = ['긴급', '보통', '낮음'];
  const PRIORITY_RANK = { '긴급': 0, '보통': 1, '낮음': 2 };
  
  const CHART_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#8b5cf6', '#ec4899', '#6366f1', '#0284c7', '#64748b'];

  // 아웃룩 메일 드롭 시 발신자 도메인으로 사내/사외 고객을 자동 판별하기 위한
  // 사내 도메인 목록(29-email-attach.js의 classifyCustomerType에서 사용).
  // 이 프로젝트는 모듈 시스템 없이 전역 스코프를 공유하는 구조라 별도의
  // CONFIG 네임스페이스 객체 대신 다른 상수들과 동일하게 최상위 const로 둔다.
  const COMPANY_DOMAINS = ['sejongtelecom.net', 'sejongnetworks.com'];

