/* ======================================================================
 * 33-modal-ppt-report.js
 * PPT 보고서 생성 모달(주간/월간 통합) - 템플릿 업로드, raw text -> Ollama 구조화,
 * 토큰별 미리보기/수정, .pptx 다운로드
 * Design Ref: docs/02-design/features/ppt-weekly-report-generator.design.md §5,
 *             docs/02-design/features/ppt-report-revamp.design.md
 * (2026-08-07: Gemini API 연동 → Ollama 직접 호출로 전환. 재시도/타임아웃
 * 래퍼(fetchOllamaWithRetry)는 js/28-ai-summary.js에 이미 정의돼 있고 이
 * 파일보다 먼저 로드되므로 그대로 재사용한다 - 같은 로직을 두 파일에 따로
 * 두면 한쪽만 고치고 잊어버릴 위험이 있어 여기서는 중복 정의하지 않는다.
 * 2026-08-08 2차 패치: AI 구조화 응답 형식을 format(JSON Schema) 강제에서
 * 마커 기반 자유 텍스트로 전환했다(parseStructureMarkers, CPU 전용
 * Ollama에서 constrained decoding 비용을 없애기 위함) - 그래서 JSON 응답
 * 복구용 repairJsonText는 더 이상 이 파일에서 쓰지 않는다.)
 * ====================================================================== */

  // ── 로컬 규칙 기반 폴백 파서 (Ollama가 재시도 후에도 완전히 실패했을 때만) ──
  // AI만큼 지능적으로 요약할 수는 없지만, 완전히 빈 화면보다는 사용자가 최소한
  // 다듬어서라도 보고서를 완성할 수 있게 원문을 최대한 관련성 있게 채워 넣는다
  // (서비스 완전 중단 방지). generateReportText(26c-modal-report.js)가 만드는
  // "1. ...완료 실적(Done) / 2. ...진행 중 및 계획...(In Progress/Plan) / 3. ...이슈...
  // (Blocked)" 3단 구조를 인식해서, 각 PPT 토큰 이름에 담긴 키워드로 가장 가까운
  // 섹션을 배정한다. 사용자가 원문을 완전히 새로 써서 이 구조가 안 보이면(또는
  // 어떤 토큰도 키워드에 안 걸리면), 그 토큰엔 원문 전체를 그대로 넣어 최소한
  // 사람이 손으로라도 나눌 수 있게 한다.
  function localRuleBasedStructure(tokens, rawText) {
    const sections = { done: [], progress: [], issue: [] };
    let bucket = null;
    rawText.split('\n').forEach(line => {
      if (/완료\s*실적|\(Done\)/i.test(line)) { bucket = 'done'; return; }
      if (/진행\s*중.*계획|\(In Progress\s*\/\s*(?:To Do|Plan)\)/i.test(line)) { bucket = 'progress'; return; }
      if (/주요\s*이슈|\(Blocked/i.test(line)) { bucket = 'issue'; return; }
      if (bucket && line.trim()) sections[bucket].push(line.trim().replace(/^-\s*/, ''));
    });
    const hasSections = sections.done.length || sections.progress.length || sections.issue.length;
    const KEYWORDS = { done: /완료|실적|성과|결과/, progress: /진행|계획|예정|추진/, issue: /이슈|특이|리스크|위험|문제/ };
    const toText = (lines, label) => lines.length ? lines.map(l => `- ${l}`).join('\n') : `(${label} 없음)`;
    const fallbackNotice = '[⚠ AI 연결이 계속 실패해 자동 분류 없이 원문을 그대로 넣었습니다 - 직접 다듬어주세요]\n\n';

    const result = {};
    tokens.forEach(t => {
      if (!hasSections) { result[t] = fallbackNotice + rawText; return; }
      if (KEYWORDS.done.test(t)) result[t] = toText(sections.done, '완료 실적');
      else if (KEYWORDS.progress.test(t)) result[t] = toText(sections.progress, '진행 중 업무');
      else if (KEYWORDS.issue.test(t)) result[t] = toText(sections.issue, '이슈');
      else result[t] = fallbackNotice + toText([...sections.done, ...sections.progress, ...sections.issue], '전체 항목');
    });
    return result;
  }

  // ── Class 1 보안: 비식별화(Anonymization) / 복원(De-anonymization) ──────
  // Ollama(로컬/사내 서버)로 활동 로그 원문을 그대로 보내면 고객사명·담당자명 등
  // 사내 정보가 그 서버로 전송된다. 이를 막기 위해 전송 직전 (1) 사용자가
  // "AI 설정" 모달에서 직접 관리하는 고객사/담당자명 목록과 (2) 27b-pii-guard.js가
  // 이미 검증해둔 형식 기반 개인정보(주민번호/휴대폰/카드/계좌/이메일) + IP
  // 주소를 전부 [고객사A]/[담당자A]/[개인정보A]/[계좌A] 같은 가명 태그로 바꾼다.
  // {가명: 원본} 매핑은 이 요청 하나의 실행 동안만 존재하는 지역 변수(state)로만
  // 다루고 어디에도 저장하지 않는다 - AI 응답을 받으면 즉시 그 매핑으로
  // 원본값을 복원한 뒤 매핑 자체는 버려진다(호출부 함수가 끝나며 GC됨).
  function indexToLetters(n) {
    let s = '';
    n++;
    while (n > 0) {
      n--;
      s = String.fromCharCode(65 + (n % 26)) + s;
      n = Math.floor(n / 26);
    }
    return s;
  }

  // SPEC_workmate_ai_report_v2.md §5 isPersonaSpecialized 이식(2026-08-07).
  // 실제 콘텐츠 생성 로직에는 전혀 영향을 주지 않는 순수 UI 표시용 판정이다 -
  // callOllamaStructureReport는 이 함수와 무관하게 항상 personaPrompt 전체를
  // 시스템 인스트럭션에 그대로 넣어 AI가 직접 판단하게 한다(스펙 §5의
  // "실제 생성 로직에는 영향 없음" 설계 원칙 그대로).
  function isPersonaSpecialized(personaText) {
    if (!personaText || personaText.trim().length < 10) return false;
    const keywordGroups = ['완료', '진행', '계획', '특이사항', '이슈'];
    const covered = keywordGroups.filter(k => personaText.includes(k)).length;
    return covered >= 2;
  }

  const ANONYMIZE_TAG_LABELS = { company: '고객사', person: '담당자', contact: '개인정보', account: '계좌' };

  function createAnonymizeState(terms) {
    return {
      forward: {},   // { '[고객사A]': '세종네트웍스', ... } - 응답 복원에 사용
      reverse: {},   // { 'company:세종네트웍스': '[고객사A]', ... } - 같은 값 재등장 시 같은 태그 재사용
      counters: { company: 0, person: 0, contact: 0, account: 0 },
      terms: terms || []
    };
  }

  function getOrCreateAnonymizeTag(state, category, rawValue) {
    const key = `${category}:${rawValue}`;
    let tag = state.reverse[key];
    if (!tag) {
      tag = `[${ANONYMIZE_TAG_LABELS[category]}${indexToLetters(state.counters[category]++)}]`;
      state.reverse[key] = tag;
      state.forward[tag] = rawValue;
    }
    return tag;
  }

  // 같은 state(=같은 매핑/카운터)를 공유하면서 텍스트를 여러 번(활동 로그,
  // 페르소나 등) 통과시킬 수 있다 - 두 텍스트 모두에 "세종네트웍스"가 나오면
  // 항상 같은 [고객사A] 태그로 치환되어야 AI 응답을 복원할 때 어긋나지 않는다.
  function applyAnonymize(state, text) {
    if (!text) return '';
    let result = text;

    // 1) 사용자 관리 고객사/담당자명 - 긴 이름부터 치환해야, 짧은 이름이 긴
    //    이름의 부분 문자열일 때(예: "SK"가 "SK에코플랜트"에 포함) 잘못
    //    끊어 치환되는 걸 방지한다.
    [...state.terms].sort((a, b) => (b.term || '').length - (a.term || '').length).forEach(({ term, type }) => {
      if (!term || !term.trim() || !result.includes(term)) return;
      const category = type === 'person' ? 'person' : 'company';
      const tag = getOrCreateAnonymizeTag(state, category, term);
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      result = result.replace(new RegExp(escaped, 'g'), tag);
    });

    // 2) 이름 추정 필터(2026-08-05) - anonymizeTerms에 등록을 빠뜨린 이름까지
    //    최대한 걸러내기 위한 보조 장치. 사람 이름은 정규식만으로 100% 판별할
    //    방법이 없으므로, "이름이 올 확률이 높은 문맥"에서만 잡는다:
    //      a) "이름 + 호칭"(예: "홍길동 대리", "김철수 과장님") - 한국어에서는
    //         이름과 호칭 사이에 보통 띄어쓰기가 있으므로, 그 공백을 요구하면
    //         "생산관리팀장"처럼 띄어쓰기 없는 복합명사(부서명+직함)까지 잘못
    //         잡히는 걸 자연스럽게 피할 수 있다(같은 이유로 "고객님"/"여러분"
    //         처럼 붙여 쓰는 낱말도 걸리지 않는다).
    //      b) "라벨: 이름"(예: "담당자: 홍길동", "보낸사람: 김철수") - 29-email-attach.js
    //         가 메일 발신자를 채워 넣을 때도 이 라벨 형식을 그대로 쓴다.
    //    오탐(진짜 이름이 아닌 단어가 걸리는 경우)이 있어도, 응답을 받은 뒤
    //    항상 원래 문자열로 정확히 복원되므로(deanonymizeText) 최종 보고서
    //    내용은 절대 깨지지 않는다 - 최악의 경우 AI가 그 부분을 살짝 덜
    //    정확히 이해하는 정도의 비용만 있다. 그래서 recall을 다소 넉넉하게
    //    잡아도 안전하다. 성 한 글자만 쓰는 경우("이 대리")나 호칭 없이
    //    단독으로 나오는 이름, 영문 이름까지는 잡지 못하는 한계가 있다.
    const NAME_HONORIFIC_RE = /(^|[\s,·\-])([가-힣]{2,4})\s(님|씨|대리|사원|주임|과장|차장|부장|팀장|실장|이사|상무|전무|대표|매니저|선임|책임|수석)/g;
    result = result.replace(NAME_HONORIFIC_RE, (full, leadingSep, name, honorific) => {
      return `${leadingSep}${getOrCreateAnonymizeTag(state, 'person', name)} ${honorific}`;
    });

    const NAME_LABEL_RE = /(보낸사람|받는사람|담당자|작성자|요청자|처리자|발신|수신|영업사원)(\s*[:：]\s*)([가-힣]{2,4})/g;
    result = result.replace(NAME_LABEL_RE, (full, label, sep, name) => {
      return `${label}${sep}${getOrCreateAnonymizeTag(state, 'person', name)}`;
    });

    // 3) 형식 기반 개인정보 - 27b-pii-guard.js의 검증된 정규식(PII_PATTERNS)을
    //    그대로 재사용한다(정규식을 여기 따로 두면 두 곳이 따로 놀다 어긋날 위험).
    //    AI 요약 기능(maskPII)은 고정 문자열로 "마스킹"하고 끝이지만, 여기서는
    //    "가명 태그"로 바꾸고 나중에 복원해야 하므로 별도 치환 로직이 필요하다.
    PII_PATTERNS.forEach(p => {
      const isAccount = p.type === '계좌번호(추정)';
      const replaceRegex = new RegExp(p.regex.source, p.regex.flags);
      result = result.replace(replaceRegex, (...args) => {
        const groups = args.slice(1, -2);
        const matchedValue = p.group ? groups[p.group - 1] : args[0];
        const tag = getOrCreateAnonymizeTag(state, isAccount ? 'account' : 'contact', matchedValue);
        if (p.group) { groups[p.group - 1] = tag; return groups.join(''); }
        return tag;
      });
    });

    // IP 주소 - 27b-pii-guard.js(AI 요약용)에는 없던 카테고리라 여기서만 추가.
    // 사내 서버/장비 IP가 활동 로그 메모에 섞여 나가는 걸 막기 위함.
    result = result.replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (m) => getOrCreateAnonymizeTag(state, 'contact', m));

    return result;
  }

  // Ollama 응답(가명이 섞인 텍스트)을 매핑으로 원본값으로 즉시 복원한다.
  function deanonymizeText(text, mapping) {
    if (!text) return text;
    let result = text;
    Object.keys(mapping).forEach(tag => {
      const escapedTag = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      result = result.replace(new RegExp(escapedTag, 'g'), mapping[tag]);
    });
    return result;
  }

  // ── 성능 최적화 심화 패치 (2026-08-08 2차): 서버 동시성 한도 대응 ─────
  // 서버 기본값(OLLAMA_NUM_PARALLEL=1)에서는 클라이언트가 배치를 한꺼번에
  // 쏴도 서버가 순차 처리하므로 병렬화 이득이 없고, 대기 중인 배치가 큐에서
  // 오래 머물게 된다(2026-08-08: 타임아웃을 30분으로 늘려 재시도까지는 잘
  // 안 가지만, 그래도 불필요한 큐잉 자체는 줄이는 게 낫다). 동시 실행 개수를
  // 이 값으로 제한해 "서버가 실제로 처리 가능한 만큼만" 동시에 보낸다.
  const OLLAMA_MAX_PARALLEL_REQUESTS = 2;

  // Promise.allSettled와 결과 형태(status/value/reason)는 동일하게 유지하되,
  // 동시에 최대 limit개까지만 실행되도록 작업(thunk) 배열을 소비한다.
  async function runWithConcurrencyLimit(taskThunks, limit) {
    const results = new Array(taskThunks.length);
    let cursor = 0;
    async function worker() {
      while (cursor < taskThunks.length) {
        const myIndex = cursor++;
        try {
          const value = await taskThunks[myIndex]();
          results[myIndex] = { status: 'fulfilled', value };
        } catch (reason) {
          results[myIndex] = { status: 'rejected', reason };
        }
      }
    }
    const workerCount = Math.min(limit, taskThunks.length);
    await Promise.all(Array.from({ length: workerCount }, worker));
    return results;
  }

  // 워크카드 스냅샷의 detail은 사람이 쓴 자유 텍스트라 길이가 들쭉날쭉한데,
  // 배치가 여러 개면 같은 스냅샷 전체가 배치마다 그대로 재전송된다(28-ai-summary.js의
  // truncateForPrompt와 같은 이유) - 근거 인용에 필요한 앞부분만 남기고
  // 잘라내 배치당 prefill 비용을 줄인다.
  function truncateCardDetailForPrompt(detail, maxChars) {
    const s = (detail || '').trim();
    if (s.length <= maxChars) return s;
    return s.slice(0, maxChars) + '…';
  }

  // 모델 예열(warm-up): 사용자가 "AI 구조화" 버튼을 누르는 순간이 아니라
  // 모달이 열리는 시점에 최소 비용(num_predict:1)으로 미리 한 번 호출해
  // Ollama가 모델을 메모리에 올려두게 한다(keep_alive로 상주). 첫 실제
  // 구조화 요청이 "모델 로딩 시간"까지 같이 기다리지 않아도 되므로, 특히
  // 첫 클릭 시 발생하던 타임아웃/재시도를 줄이는 데 직접적으로 도움된다.
  // 실패해도 조용히 무시한다 - 예열은 최선 노력(best-effort)일 뿐, 실패해도
  // 실제 구조화 흐름을 막거나 에러를 보여주지 않는다.
  let ollamaWarmupDone = false;
  function warmupOllamaModel() {
    // Gemini는 클라우드에서 상시 대기 중인 API라 "모델을 메모리에 미리
    // 올려두는" 예열 개념 자체가 없다 - Ollama를 선택했을 때만 의미가 있다.
    if (aiProvider !== 'ollama' || ollamaWarmupDone || !ollamaEndpoint) return;
    ollamaWarmupDone = true;
    const url = `${ollamaEndpoint.replace(/\/+$/, '')}/api/chat`;
    fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: ollamaModel,
        messages: [{ role: 'user', content: '준비' }],
        stream: false,
        keep_alive: '30m',
        options: { num_predict: 1 }
      })
    }).catch(() => { /* 예열 실패는 무시 - 실제 요청이 재시도로 커버함 */ });
  }

  // ── 성능 최적화 패치 (2026-08-08): 토큰 배치 병렬 처리 ─────────────────
  // 기존엔 PPT 템플릿의 모든 토큰을 하나의 거대한 JSON Schema로 묶어 단일
  // 호출(format: schema, num_predict: 8192, num_ctx 미지정)로 처리했다.
  // 필드가 많을수록 constrained decoding이 검사할 스키마도 커져 토큰당
  // 문법 검사 비용이 누적되고, num_ctx 미지정으로 모델 기본 컨텍스트를
  // 그대로 써 prefill 비용도 컸다. 아래는 토큰을 범주별 배치로 나눠
  // Promise.allSettled로 병렬 호출하고, 배치 하나가 실패해도 그 배치
  // 토큰만 로컬 규칙 기반으로 대체하도록 개선한 버전이다.
  // (2026-08-08 2차 패치: CPU 전용 환경에서는 배치 병렬화만으로는 부족했다 -
  // 자세한 내용은 아래 callStructureBatch 함수 설명 참고. format(JSON
  // Schema) 자체를 제거하고 마커 기반 자유 텍스트로 전환했다.)

  // 시스템 티켓/회선 코드("[ET008860...]")는 LLM이 매번 "제외할지" 판단할
  // 필요 없이 전송 전 정규식으로 미리 지운다. 가명 태그([고객사A] 등)는
  // 이 함수 다음 단계(applyAnonymize)에서 새로 생성되므로 여기서 잘못
  // 지워질 일이 없다.
  function stripTicketCodes(text) {
    return (text || '').replace(/\[[A-Z]{1,4}\d{4,}[^\]]{0,40}\]/g, '').trim();
  }

  // 위 localRuleBasedStructure의 KEYWORDS 분류기를 재사용해, 배치를 "의미가
  // 통하는 묶음" 단위로 나눈다. 같은 대분류(완료/진행/이슈) 토큰끼리 묶어야
  // "같은 말 반복 금지" 같은 항목 간 문맥 의존 규칙이 배치를 나눠도 최대한
  // 유지된다.
  const STRUCTURE_KEYWORDS = { done: /완료|실적|성과|결과/, progress: /진행|계획|예정|추진/, issue: /이슈|특이|리스크|위험|문제/ };

  function classifyTokenCategory(token) {
    if (STRUCTURE_KEYWORDS.done.test(token)) return 'done';
    if (STRUCTURE_KEYWORDS.progress.test(token)) return 'progress';
    if (STRUCTURE_KEYWORDS.issue.test(token)) return 'issue';
    return 'other';
  }

  // 토큰을 범주별로 묶은 뒤, 범주 내에서 다시 maxBatchSize 단위로 쪼갠다.
  // 토큰이 적으면(예: 5개 이하) 배치가 1개뿐이라 기존과 동일하게 단일
  // 호출로 동작한다 - 작은 템플릿에서는 병렬화 이득이 없으므로 자연스럽게
  // 폴백됨.
  function buildTokenBatches(tokens, maxBatchSize) {
    const groups = { done: [], progress: [], issue: [], other: [] };
    tokens.forEach(t => groups[classifyTokenCategory(t)].push(t));
    const batches = [];
    Object.values(groups).forEach(groupTokens => {
      for (let i = 0; i < groupTokens.length; i += maxBatchSize) {
        batches.push(groupTokens.slice(i, i + maxBatchSize));
      }
    });
    return batches.filter(b => b.length);
  }

  // 프롬프트 길이 기준으로 num_ctx를 동적 산정. 한국어는 대략 2.5자당
  // 1토큰으로 잡고(보수적으로 여유 있게), 최소 2048/최대 8192로 클램프해
  // "기본값 그대로라 컨텍스트가 필요 이상으로 큰" 상황과 "너무 작게 잘라
  // 실제 원문이 잘리는" 상황을 둘 다 피한다.
  function estimateNumCtx(promptChars) {
    const approxTokens = Math.ceil(promptChars / 2.5) + 512; // 여유분
    const rounded = Math.ceil(approxTokens / 512) * 512;
    return Math.max(2048, Math.min(8192, rounded));
  }

  // 배치 응답을 [CONTENT:field_N]/[CARDS:field_N]/[CONF:field_N] 마커로
  // 구분해 파싱한다. field_N은 사용자 토큰 이름이 아니라 내부 인덱스 키라,
  // 토큰 이름에 괄호/공백/한글이 섞여 있어도 마커 정규식이 안정적으로
  // 매칭된다(js/28-ai-summary.js의 parseSummaryMarkers와 같은 방식). 모델이
  // 필드를 빠뜨리거나 순서를 바꿔 답해도 마커별로 개별 탐색하므로 문제없고,
  // 마커가 하나도 없으면(형식을 완전히 무시한 응답) null을 반환해 호출부가
  // INVALID_MARKER_RESPONSE로 재시도/폴백 경로를 타게 한다.
  function parseStructureMarkers(raw, fieldKeys) {
    const text = (raw || '').trim();
    const markerRegex = /\[(CONTENT|CARDS|CONF):(field_\d+)\]/g;
    const hits = [];
    let m;
    while ((m = markerRegex.exec(text)) !== null) {
      hits.push({ type: m[1], key: m[2], start: m.index, contentStart: m.index + m[0].length });
    }
    if (hits.length === 0) return null;
    const sections = {};
    fieldKeys.forEach(k => { sections[k] = { content: '', usedCardIds: [], confidence: null }; });
    hits.forEach((hit, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].start : text.length;
      const value = text.slice(hit.contentStart, end).trim();
      if (!sections[hit.key]) return; // 모델이 존재하지 않는 필드 키를 만들어낸 경우 무시
      if (hit.type === 'CONTENT') sections[hit.key].content = value;
      else if (hit.type === 'CARDS') sections[hit.key].usedCardIds = value ? value.split(',').map(s => s.trim()).filter(Boolean) : [];
      else if (hit.type === 'CONF') {
        const c = value.toLowerCase();
        sections[hit.key].confidence = ['high', 'medium', 'low'].includes(c) ? c : null;
      }
    });
    return sections;
  }

  // 배치 1개에 대한 실제 Ollama 호출.
  // (2026-08-08 2차 패치: format(JSON Schema) 강제를 제거했다. CPU 전용
  // 환경에서 constrained decoding은 생성되는 토큰마다 "지금까지 만든 문자열이
  // 스키마 문법에 맞는가"를 검사하는 연산이 추가로 붙는데, 필드마다
  // content+usedCardIds(배열)+confidence(enum)를 JSON 문법 그대로 생성해야
  // 하는 이 스키마는 그 검사 비용이 특히 컸다. 이미 js/28-ai-summary.js에서
  // 검증된 방식(자유 텍스트 + 마커 구분자)을 그대로 이식해 constrained
  // decoding 자체를 없앤다 - 모델은 문법 검사 없이 자연스러운 순서로 텍스트를
  // 생성하면 되므로 CPU에서 체감 속도가 크게 개선된다.)
  async function callStructureBatch(batchTokens, persona, anonymizedRawText, anonymizedCards, periodLabel, signal, onProgress, batchIndex, batchTotal) {
    const fieldKeys = batchTokens.map((_, i) => `field_${i}`);

    const systemInstruction = `당신은 사내 업무 생산성 플랫폼에 내장된 전문 AI 보고서 설계자입니다. 사용자가 입력한 페르소나와 원문 활동 로그를 바탕으로, PPT 보고서 템플릿에 들어갈 구조화된 보고서를 작성합니다.

[보안 규칙 - 최우선, 절대 위반 금지]
1. 입력 데이터는 보안 처리를 위해 실제 고객사명·담당자명·개인정보가 [고객사A], [담당자B], [개인정보A], [계좌A]처럼 가명 태그로 이미 치환된 상태입니다.
2. 출력 결과에서도 이 4종류 가명 태그([고객사*], [담당자*], [개인정보*], [계좌*])는 대괄호 안 문자 하나까지 원문 그대로, 단 1자의 오차도 없이 유지해야 합니다.

[절대 규칙]
1. 사용자가 지정한 페르소나·작성 규칙·포함/제외 기준을 최우선으로 따르세요.
2. 원문에 없는 내용은 절대 지어내지 마세요. 관련 정보가 없는 항목은 내용을 빈 줄로 두세요.
3. 마크다운(코드블록 \`\`\`, **볼드**, # 등)과 JSON은 절대 쓰지 마세요. 오직 아래 지정한 마커 형식의 순수 텍스트로만 답하세요.

[계층 및 들여쓰기 규칙]
1단계: ■ [대항목] (들여쓰기 없음)
2단계:   - [소항목] (공백 2칸)
3단계:     → [세부내용] (공백 4칸)

[표기 규칙]
1. 있는 그대로 나열하지 말고 지능적으로 요약하세요: 상위(-)와 하위(→) 줄에 같은 말을 반복하지 마세요.
2. "[영업요청] 홍길동 :"처럼 항목 종류·담당자 이름을 알리는 서두는 빼고 실제 내용만 남기세요(단, [담당자A] 같은 가명 태그 자체는 유지). 날짜는 업무명 뒤 같은 줄에 "(MM/DD)"로 붙이세요.
3. 항목 내용 예시:
■ 대분류명
  - 주요 내용 (08/04)
    → 세부 요약 내용 (08/04)`;

    const outputSpec = fieldKeys.map((key, i) =>
`[CONTENT:${key}]
("${batchTokens[i]}" 항목 내용 - 위 계층/표기 규칙대로, 관련 정보 없으면 빈 줄)
[CARDS:${key}]
(이 내용의 근거로 실제 사용한 워크카드 스냅샷 id를 쉼표로 구분해 나열, 근거가 없으면 빈 줄)
[CONF:${key}]
(워크카드 스냅샷에 이 항목을 뒷받침할 근거가 충분한지 high/medium/low 중 하나만)`
    ).join('\n');

    const userPrompt = `[사용자 지정 페르소나 및 작성 규칙 - 가명 처리됨]
${persona}

[PPT 보고서 템플릿 항목 - 이번 배치분]
${fieldKeys.map((key, i) => `${key} = "${batchTokens[i]}"`).join('\n')}

[원문 - ${periodLabel} 업무 활동 로그, 가명 처리됨]
${anonymizedRawText}

[워크카드 스냅샷 - 근거 인용용, 가명 처리됨, id 목록]
${JSON.stringify(anonymizedCards.map(c => ({ ...c, detail: truncateCardDetailForPrompt(c.detail, 300) })))}

아래 마커 형식 그대로, 항목당 정확히 3개 블록을 순서대로 출력하세요(설명·인사말·다른 텍스트 없이 이 형식만):
${outputSpec}`;

    // num_ctx는 이 배치의 실제 프롬프트 길이 기준으로 산정. num_predict는
    // JSON 스키마의 중괄호/따옴표/필드명 반복이 사라져 자유 텍스트가 더
    // 짧게 나오는 걸 감안해 기존(필드당 400)보다 낮췄다 - 내용이 중간에
    // 잘리는 현상이 보이면 필드당 350~400 사이로 다시 올려야 한다.
    const numCtx = estimateNumCtx(systemInstruction.length + userPrompt.length);
    const numPredict = Math.min(6144, batchTokens.length * 300 + 250);

    // callAiChatStream(js/28-ai-summary.js)이 선택된 공급자(Ollama/Gemini)로
    // 알아서 분기한다 - num_ctx는 Ollama 전용 옵션이라 Gemini에서는 무시된다.
    const { res, raw } = await callAiChatStream([
      { role: 'system', content: systemInstruction },
      { role: 'user', content: userPrompt }
    ], { num_predict: numPredict, num_ctx: numCtx, temperature: 0.2, top_k: 20, top_p: 0.5 }, null, signal, (attempt, maxAttempts) => {
      if (typeof onProgress === 'function') onProgress({ attempt, maxAttempts, batchIndex, batchTotal });
    }, null);

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      if (res.status === 404 || /not found/i.test(errBody)) throw new Error(`MODEL_NOT_FOUND: ${errBody.slice(0, 400)}`);
      throw new Error(`API_ERROR_${res.status}: ${errBody.slice(0, 400)}`);
    }
    if (!raw) throw new Error('EMPTY_RESPONSE');
    const parsed = parseStructureMarkers(raw, fieldKeys);
    if (!parsed) {
      console.error('Ollama 구조화 응답 마커 파싱 실패(배치) - 마커를 하나도 찾지 못함, 원문:', raw);
      throw new Error('INVALID_MARKER_RESPONSE');
    }
    return { batchTokens, fieldKeys, parsed };
  }

  // Plan §5, Design §4 — 기존 js/28-ai-summary.js의 callOllamaModel은 요약 전용
  // 스키마에 고정돼 있어 재사용하지 않는다(동적 토큰 스키마 필요). fetchOllamaWithRetry/
  // repairJsonText/ollamaEndpoint/ollamaModel만 공유해서 기존 AI 요약 기능과
  // 완전히 분리된 별도 호출 경로를 둔다(회귀 위험 없음).
  // (2026-08-07: Gemini의 GEMINI_MODEL_CANDIDATES 다중 모델 폴백 개념은 제거됨 -
  // Ollama는 사용자가 "AI 설정"에서 직접 등록한 로컬 모델 1개만 쓴다. 모델
  // 자체가 없으면(MODEL_NOT_FOUND) 다른 모델로 자동 전환하는 대신 즉시 명확한
  // 에러로 안내한다 - 로컬 모델은 Gemini처럼 "다른 후보가 항상 존재"한다고
  // 가정할 수 없기 때문. 일시적 장애(타임아웃/5xx)는 fetchOllamaWithRetry가
  // 같은 모델로 지수 백오프 재시도한다.)
  // (2026-08-08: 성능 최적화 - 토큰을 범주별 배치로 나눠 병렬 호출하도록
  // 리팩토링됨. 시그니처와 반환값({ values, evidence })은 기존과 동일해서
  // 호출부는 수정할 필요 없다. 실제 호출 로직은 위 callStructureBatch가
  // 담당하고, 이 함수는 가명 처리 → 배치 분할 → 병렬 호출 → 병합/부분
  // 폴백을 조립한다.)
  async function callOllamaStructureReport(tokens, rawText, personaPrompt, periodLabel, cardsSnapshot, signal, onProgress) {
    assertAiProviderConfigured();
    const personaRaw = (personaPrompt || '').trim() || '기본값: 개조식으로 간결하게 작성하고 핵심 성과 위주로 정리할 것.';

    // 하이브리드 로직: LLM에 보내기 전, 규칙만으로 판단 가능한 티켓 코드는
    // 미리 제거한다(기존엔 프롬프트로 "제외하라"고 지시만 했음).
    const preFilteredRawText = stripTicketCodes(rawText);

    // Class 1 보안: Ollama(로컬/사내 서버)로 무엇이든 보내기 전에 페르소나+원문
    // 활동 로그를 가명 처리한다. 두 텍스트가 같은 state를 공유해야, 양쪽에
    // 같은 이름이 등장해도 항상 같은 태그로 치환되고 응답 복원 시 어긋나지
    // 않는다. mapping(state.forward)은 이 함수의 지역 변수일 뿐이라 함수가
    // 끝나면(성공/실패 어느 경로든) 참조가 사라져 GC되고, 어디에도 저장되지 않는다.
    const anonState = createAnonymizeState(anonymizeTerms);
    const persona = applyAnonymize(anonState, personaRaw);
    const anonymizedRawText = applyAnonymize(anonState, preFilteredRawText);
    const anonymizedCards = (cardsSnapshot || []).map(c => ({
      id: c.id, title: applyAnonymize(anonState, c.title), category: c.category, date: c.date, detail: c.detail
    }));

    const uniqueTokens = Array.from(new Set(tokens));
    // 토큰 5개 이하면 배치 병렬화 이득보다 호출 오버헤드(같은 rawText/카드
    // 스냅샷을 배치마다 재전송하는 비용)가 더 클 수 있어 배치 크기를 5로
    // 둔다. 템플릿이 커질수록(토큰 10~20개) 배치 수가 늘어 병렬 이득이 커진다.
    const BATCH_MAX_SIZE = 5;
    const batches = buildTokenBatches(uniqueTokens, BATCH_MAX_SIZE);

    // Promise.allSettled + 동시성 세마포어: 배치 하나가 실패해도 나머지
    // 배치 결과는 살린다(기존과 동일). 여기에 더해, 서버의 실제 동시 처리
    // 슬롯(OLLAMA_NUM_PARALLEL, 기본값 1)을 넘겨 요청을 한꺼번에 쏘면 뒤에
    // 밀린 배치가 서버 큐에서 불필요하게 오래 대기하게 된다(2026-08-08:
    // OLLAMA_REQUEST_TIMEOUT_MS를 30분으로 늘려 큐잉 자체가 타임아웃으로
    // 이어지진 않지만, 체감 대기시간을 줄이려면 여전히 줄이는 게 낫다) - 그래서 클라이언트에서도 동시
    // 실행 개수를 OLLAMA_MAX_PARALLEL_REQUESTS로 제한해 서버 큐잉을 줄인다.
    // (서버가 OLLAMA_NUM_PARALLEL=2 이상으로 설정돼 있다면 아래 상수를 그에
    // 맞춰 올려도 된다 - "AI 설정"에 노출하고 싶다면 ollamaEndpoint/ollamaModel
    // 옆에 필드를 하나 추가해 이 상수 대신 쓰면 된다.)
    const settled = await runWithConcurrencyLimit(
      batches.map((batchTokens, idx) => () =>
        callStructureBatch(batchTokens, persona, anonymizedRawText, anonymizedCards, periodLabel, signal, onProgress, idx, batches.length)
      ),
      OLLAMA_MAX_PARALLEL_REQUESTS
    );

    const validCardIds = new Set(anonymizedCards.map(c => c.id));
    const result = {};
    const evidence = {};
    let anySucceeded = false;
    const failedTokens = [];

    settled.forEach((outcome, idx) => {
      if (outcome.status === 'rejected') {
        // signal이 취소(CANCELLED)된 경우는 전체를 즉시 취소 처리해야 하므로 바로 던진다.
        if (outcome.reason && outcome.reason.message === 'CANCELLED') throw outcome.reason;
        failedTokens.push(...batches[idx]);
        return;
      }
      anySucceeded = true;
      const { batchTokens, fieldKeys, parsed } = outcome.value;
      batchTokens.forEach((t, i) => {
        const field = parsed[fieldKeys[i]];
        const contentVal = field && typeof field.content === 'string' ? field.content : '';
        result[t] = deanonymizeText(contentVal, anonState.forward);
        const usedCardIds = (field && Array.isArray(field.usedCardIds) ? field.usedCardIds : [])
          .filter(id => typeof id === 'string' && validCardIds.has(id));
        const confidence = ['high', 'medium', 'low'].includes(field && field.confidence) ? field.confidence : null;
        evidence[t] = { usedCardIds, confidence };
      });
    });

    if (!anySucceeded) {
      // 모든 배치가 실패 - 기존과 동일하게 호출부의 로컬 규칙 기반 폴백으로 넘긴다.
      throw settled[0].reason;
    }
    if (failedTokens.length) {
      // 일부 배치만 실패 - 그 토큰만 로컬 규칙 기반으로 채워 화면이 비지 않게 한다.
      console.warn('일부 구조화 배치 실패, 로컬 규칙 기반으로 대체된 토큰:', failedTokens);
      const localFallback = localRuleBasedStructure(failedTokens, rawText);
      failedTokens.forEach(t => { result[t] = localFallback[t]; evidence[t] = {}; });
    }

    // 2026-08-04 버그 수정: JSON 파싱 자체는 성공했지만(예: {"field_0":"", "field_1":""})
    // 모든 필드가 빈 문자열이면, 지금까지 코드는 이걸 "정상 성공"으로 취급해
    // 그대로 반환했다 - 그 결과 "AI 구조화가 완료됐습니다" 토스트는 뜨는데
    // 미리보기 칸은 전부 공백인 채로 남는 버그가 있었다. 원문(anonymizedRawText)에
    // 실제 내용이 있는데도 결과가 통째로 비어있다면 이건 정상적인 "관련 내용
    // 없음" 응답이 아니라 사실상 실패이므로, 조용히 성공 처리하지 않고 아래
    // catch로 던져서 호출부의 로컬 규칙 기반 폴백까지 이어지게 한다.
    const hasAnyContent = uniqueTokens.some(t => (result[t] || '').trim());
    if (!hasAnyContent && anonymizedRawText.trim()) {
      console.warn('Ollama 구조화 응답이 파싱은 성공했지만 모든 필드가 비어있음. 원문(가명 처리됨):', anonymizedRawText);
      throw new Error('EMPTY_STRUCTURE_RESULT');
    }
    return { values: result, evidence };
  }

  // SPEC §6 generateExecutiveSummary 이식(2026-08-07) - 템플릿 토큰과 무관하게
  // "완료율/주요 리스크/다음 우선순위" 3줄만 보여주는 부가 카드. 구조화
  // 스키마 없이 자유 텍스트로 받는다(스펙과 동일). 실패해도 메인 구조화
  // 흐름을 막지 않도록 호출부가 항상 별도로 catch해서 카드만 조용히 숨긴다.
  async function generateExecutiveSummary(cardsSnapshot, periodLabel, signal) {
    assertAiProviderConfigured();
    const anonState = createAnonymizeState(anonymizeTerms);
    const anonymizedCards = (cardsSnapshot || []).map(c => ({
      id: c.id, title: applyAnonymize(anonState, c.title), category: c.category, date: c.date, detail: c.detail
    }));
    const prompt = `다음은 ${periodLabel} 기간 워크카드 이력 스냅샷(가명 처리됨)입니다. 이 데이터를 근거로 완료율, 주요 리스크, 다음 우선순위를 각각 한 줄씩 총 3줄로 한국어로 요약하세요. 원문에 없는 내용은 지어내지 마세요. 마크다운 없이 순수 텍스트로만, 각 줄 앞에 "· "를 붙이세요.

[보안 규칙 - 최우선] 대괄호 태그([고객사A] 등)는 문자 하나까지 원문 그대로 유지하세요.

${JSON.stringify(anonymizedCards)}`;

    const { res, raw } = await callAiChatStream(
      [{ role: 'user', content: prompt }],
      { num_predict: 512 },
      null, signal, null, null
    );
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      if (res.status === 404 || /not found/i.test(body)) throw new Error(`MODEL_NOT_FOUND: ${body.slice(0, 300)}`);
      throw new Error(`API_ERROR_${res.status}: ${body.slice(0, 300)}`);
    }
    if (!raw || !raw.trim()) throw new Error('EMPTY_RESPONSE');
    return deanonymizeText(raw.trim(), anonState.forward);
  }

  // SPEC §6 regenerateField 이식(2026-08-07) - 필드 하나만 사용자 피드백을
  // 반영해 다시 생성한다. 메인 구조화와 같은 응답 형태(content/usedCardIds/
  // confidence)를 토큰 1개짜리로 재사용해서 evidence 갱신 로직을 공유한다.
  async function regenerateField(tokenName, currentContent, feedback, cardsSnapshot, personaPrompt, signal) {
    assertAiProviderConfigured();
    const personaRaw = (personaPrompt || '').trim() || '기본값: 개조식으로 간결하게 작성하고 핵심 성과 위주로 정리할 것.';
    const anonState = createAnonymizeState(anonymizeTerms);
    const persona = applyAnonymize(anonState, personaRaw);
    const anonymizedCurrent = applyAnonymize(anonState, currentContent || '');
    const anonymizedFeedback = applyAnonymize(anonState, feedback || '');
    const anonymizedCards = (cardsSnapshot || []).map(c => ({
      id: c.id, title: applyAnonymize(anonState, c.title), category: c.category, date: c.date, detail: c.detail
    }));
    const validCardIds = new Set(anonymizedCards.map(c => c.id));

    // (2026-08-08 2차 패치) format(JSON Schema) 제거 - callStructureBatch와
    // 같은 이유(CPU에서 constrained decoding 비용 회피)로 마커 기반 자유
    // 텍스트로 전환. 필드가 1개뿐이라도 parseStructureMarkers를 그대로
    // 재사용할 수 있도록 field_0 하나짜리 fieldKeys를 넘긴다(파싱 로직 중복 방지).
    const fieldKeys = ['field_0'];

    const systemInstruction = `당신은 사내 업무 생산성 플랫폼에 내장된 전문 AI 보고서 설계자입니다.

[보안 규칙 - 최우선, 절대 위반 금지] 입력 데이터는 실제 고객사명·담당자명·개인정보가 [고객사A], [담당자B], [개인정보A], [계좌A]처럼 가명 태그로 이미 치환된 상태입니다. 출력에서도 이 태그는 대괄호 안 문자 하나까지 원문 그대로 유지하세요. 원문에 없는 내용은 절대 지어내지 마세요. 마크다운과 JSON은 쓰지 마세요. 오직 아래 지정한 마커 형식의 순수 텍스트로만 답하세요.

[사용자 지정 페르소나 및 작성 규칙 - 가명 처리됨]
${persona}`;

    const userPrompt = `현재 "${tokenName}" 항목 내용(가명 처리됨):
${anonymizedCurrent}

사용자 피드백(가명 처리됨): "${anonymizedFeedback}"

[근거로 쓸 수 있는 워크카드 스냅샷 - 가명 처리됨]
${JSON.stringify(anonymizedCards)}

위 피드백을 반영해 "${tokenName}" 항목 내용을 다시 작성하세요. 아래 마커 형식 그대로, 설명·인사말 없이 이 3개 블록만 순서대로 출력하세요:
[CONTENT:field_0]
(다시 작성한 내용)
[CARDS:field_0]
(근거로 쓴 워크카드 id, 쉼표로 구분, 없으면 빈 줄)
[CONF:field_0]
(근거가 충분한지 high/medium/low 중 하나만)`;

    // num_predict: 필드가 1개뿐이라 배치 구조화보다 여유를 더 뒀다(재작성
    // 내용 자체가 길어질 수 있음). temperature 등은 callStructureBatch와
    // 동일하게 낮춰 형식을 더 안정적으로 따르게 한다.
    const { res, raw } = await callAiChatStream([
      { role: 'system', content: systemInstruction },
      { role: 'user', content: userPrompt }
    ], { num_predict: 1536, temperature: 0.2, top_k: 20, top_p: 0.5 }, null, signal, null, null);
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      if (res.status === 404 || /not found/i.test(body)) throw new Error(`MODEL_NOT_FOUND: ${body.slice(0, 300)}`);
      throw new Error(`API_ERROR_${res.status}: ${body.slice(0, 300)}`);
    }
    if (!raw) throw new Error('EMPTY_RESPONSE');
    const parsed = parseStructureMarkers(raw, fieldKeys);
    if (!parsed) throw new Error('INVALID_MARKER_RESPONSE');
    const field = parsed.field_0;
    const content = deanonymizeText(field.content, anonState.forward);
    const usedCardIds = field.usedCardIds.filter(id => validCardIds.has(id));
    const confidence = field.confidence;
    return { content, usedCardIds, confidence };
  }

  function readFileAsArrayBuffer(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    });
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  // report-actual-plan-period(2026-08-04) - 실적구간/계획구간 날짜 계산용
  // 순수 헬퍼 모음(상태를 읽지 않음, 입력→출력만). 예전 defaultWeeklyPeriod()
  // (주간 전용 기본값 하나만 있었음)를 대체·확장한다.
  function dateToStr(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // 시작일 기준 reportType 규칙으로 종료일을 계산한다 - 주간은 +6일(7일 구간),
  // 월간은 시작일이 속한 달의 말일(Date(y, m+1, 0)은 "다음 달 0일째" = 이번 달
  // 말일을 정확히 계산해준다, 2월도 자동으로 맞음).
  function computeAutoEndDate(reportType, startDateStr) {
    const start = new Date(startDateStr + 'T00:00:00');
    if (reportType === 'weekly') {
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      return dateToStr(end);
    }
    return dateToStr(new Date(start.getFullYear(), start.getMonth() + 1, 0));
  }

  function nextDayStr(dateStr) {
    const d = new Date(dateStr + 'T00:00:00');
    d.setDate(d.getDate() + 1);
    return dateToStr(d);
  }

  // 모달 최초 오픈 시 기본 실적구간 - 주간은 이번 주(월~일), 월간은 이번 달(1일~말일).
  function defaultActualPeriod(reportType) {
    const now = new Date(todayStr() + 'T00:00:00');
    let start;
    if (reportType === 'weekly') {
      const dow = now.getDay();
      const monday = new Date(now);
      monday.setDate(now.getDate() + (dow === 0 ? -6 : 1 - dow));
      start = dateToStr(monday);
    } else {
      start = dateToStr(new Date(now.getFullYear(), now.getMonth(), 1));
    }
    return { start, end: computeAutoEndDate(reportType, start) };
  }

  // "5. 미리보기 및 편집"에 보여줄 라벨만 바꾼다(PPTX 치환에 실제로 쓰이는
  // 토큰 키(data-token)는 템플릿 파일 안의 {{...}} 문자열과 정확히 일치해야
  // 하므로 절대 건드리지 않는다 - 예전 템플릿에 이미 박혀있는 {{차주계획}}
  // 토큰은 그대로 두고, 화면 표시만 "계획"으로 보여준다).
  const PPT_TOKEN_DISPLAY_LABELS = { '차주계획': '계획' };
  function tokenDisplayLabel(t) {
    return PPT_TOKEN_DISPLAY_LABELS[t] || t;
  }

  // 사람이 읽기 쉬운 요약 - "2026.08.03 ~ 2026.08.09 (7일)"
  function formatPeriodSummary(period) {
    const dot = (s) => s ? s.replace(/-/g, '.') : '';
    if (!period.start || !period.end) return `${dot(period.start)} ~ ${dot(period.end)}`;
    const days = Math.round((new Date(period.end + 'T00:00:00') - new Date(period.start + 'T00:00:00')) / 86400000) + 1;
    return `${dot(period.start)} ~ ${dot(period.end)} (${days}일)`;
  }

  // ── 프롬프트 5슬롯 (js/00-config.js REPORT_PROMPTS_KEY, 전역 상태 reportPrompts) ──
  // 기존 "나만의 프롬프트"(자유 개수, 최대 10개)와 부서별 예시(고정 프리셋)를
  // 완전히 대체한다 - 슬롯 5개 고정. 렌더링(renderReportPromptSlots)은 이 파일
  // 어디서든 쓸 수 있게 최상위 함수로 두지만, 등록/수정/적용 로직은
  // openPptReportModal()의 로컬 상태(personaPrompt, bodyEl)에 접근해야 하므로
  // 그 함수 내부에 중첩해서 정의한다(기존 "나만의 프롬프트"와 동일 패턴).
  function formatReportPromptDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}.${m}.${day}`;
  }

  function renderReportPromptSlots() {
    return reportPrompts.map(p => {
      if (!p.content) {
        return `
          <div class="ppt-preset-item ppt-myprompt-item">
            <div class="ppt-myprompt-row-top">
              <span class="ppt-preset-name">슬롯 ${p.slot} - 비어있음</span>
            </div>
            <div class="ppt-myprompt-actions">
              <button type="button" class="edit-row-btn ppt-myprompt-edit-btn" data-slot="${p.slot}">등록</button>
            </div>
          </div>
        `;
      }
      return `
        <div class="ppt-preset-item ppt-myprompt-item">
          <div class="ppt-myprompt-row-top">
            <span class="ppt-preset-name">${escapeHtml(p.name)}</span>
            <span class="ppt-myprompt-date">${escapeHtml(formatReportPromptDate(p.updatedAt))}</span>
          </div>
          <div class="ppt-myprompt-actions">
            <button type="button" class="ppt-myprompt-apply-btn" data-slot="${p.slot}">적용하기</button>
            <button type="button" class="edit-row-btn ppt-myprompt-edit-btn" data-slot="${p.slot}">수정</button>
          </div>
        </div>
      `;
    }).join('');
  }

  // "💡 작성 가이드" 팝오버 기본 내용(안내 문구 + 기본 프리셋 + 5슬롯 목록).
  // 슬롯 등록/수정 화면에서 "취소"하거나 저장을 마치면 이 기본 화면으로
  // 되돌아간다. reportType은 "기본 프리셋 삽입" 버튼의 라벨/대상 프리셋
  // 선택에만 쓰인다(2026-08-07, workmate-ai-report-v2 이식).
  function personaGuidePanelDefaultHtml(reportType) {
    const typeLabel = reportType === 'monthly' ? '월간' : '주간';
    return `
      <div class="ppt-guide-section-title">이렇게 적어보세요</div>
      <ul>
        <li>"당신은 ○○팀의 담당자입니다"처럼 역할을 먼저 정해주세요.</li>
        <li>업무를 어떤 기준으로 묶고 싶은지 알려주세요(예: "청구 관련은 다 묶어줘").</li>
        <li>보고서에서 빼고 싶은 내용(테스트 데이터, 사담 등)을 적어주세요.</li>
      </ul>
      <div class="ppt-guide-section-title" style="margin-top:12px;">🧩 ${typeLabel}보고서 기본 프리셋</div>
      <p style="margin:4px 0 6px;">아직 아무것도 안 적었다면, 완료/진행중/계획/특이사항을 모두 짚어주는 기본 문구로 시작해보세요.</p>
      <button type="button" class="btn-secondary btn-sm" id="ppt-persona-preset-insert-btn">${typeLabel}보고서 기본 프리셋 삽입</button>
      <div class="ppt-guide-section-title" style="margin-top:12px;">⭐ 프롬프트 슬롯 (1~5)</div>
      <div class="ppt-preset-list" id="ppt-myprompt-list">
        ${renderReportPromptSlots()}
      </div>
    `;
  }

  async function openPptReportModal() {
    removeExistingModal();
    warmupOllamaModel(); // 모달을 여는 즉시(사용자가 버튼을 누르기 전) 모델을 미리 메모리에 올려둔다

    // 이 모달 안에서만 쓰는 로컬 상태 - 앱 전역 상태(01-state.js)에 넣지 않는다.
    // 템플릿 자체는 IndexedDB에 이미 저장돼 있으므로, 여기선 "지금 화면에 뭘
    // 보여줄지"만 들고 있으면 된다.
    let templateMeta = null;      // { name, arrayBuffer }
    let tokens = [];              // string[]
    let tokenValues = {};         // { 토큰이름: 값 }
    // SPEC_workmate_ai_report_v2.md §7 근거 카드/신뢰도 이식(2026-08-07).
    // tokenValues(문자열 맵)는 textarea/PPTX 치환이 그대로 기대하는 형태라
    // 건드리지 않고, 근거(usedCardIds/confidence)는 별도 맵으로 병렬 보관한다.
    let tokenEvidence = {};       // { 토큰이름: { usedCardIds: string[], confidence: 'high'|'medium'|'low'|null } }
    // 마지막 구조화 실행에 쓰인 cardsSnapshot(id 포함) - evidence chip이
    // usedCardIds -> 카드 제목으로 보여줄 때 여기서 찾는다. 원문 그대로(가명화
    // 안 됨) 보관하며 어디에도 저장하지 않고 모달 로컬 상태로만 존재한다.
    let lastCardsSnapshot = [];
    let execSummaryText = null;   // "📊 AI 종합 분석 요약" 카드 내용(없으면 카드 숨김)
    // report-actual-plan-period(2026-08-04) - 실적구간/계획구간 분리. reportConfig
    // (마지막 선택)가 있으면 복원하고, 없으면 주간+이번 주로 시작한다. 레거시
    // 스키마(periodWeekly/periodMonthly)만 저장돼 있던 경우 .actualPeriod가
    // undefined이므로 아래 `||` 가드가 자동으로 새 기본값으로 대체한다(에러 없음).
    let reportType = (reportConfig && reportConfig.reportType) || 'weekly'; // 'weekly' | 'monthly'
    let actualPeriod = (reportConfig && reportConfig.actualPeriod) || defaultActualPeriod(reportType); // { start, end }
    let planPeriod = (reportConfig && reportConfig.planPeriod) || (() => {
      const start = nextDayStr(actualPeriod.end);
      return { start, end: computeAutoEndDate(reportType, start) };
    })();
    // 마지막으로 [적용하기]를 누른 슬롯 번호(없으면 null). reportConfig에 함께
    // 저장되어(persistPersonaAndConfig) 모달을 다시 열어도 그대로 복원된다 -
    // 어떤 슬롯이 적용된 상태인지가 "변경 전까지 고정"되도록 하기 위함.
    let appliedPromptSlot = (reportConfig && reportConfig.appliedPromptSlot) || null;

    // 실적구간 종료일이 바뀔 때마다(자동계산이든 수동수정이든) 계획구간 시작일을
    // "실적 종료일 다음날"로 다시 제안하고, 그 자리에서 계획구간 종료일까지
    // 이어서 자동계산한다(Design §1-2). 계획구간을 사용자가 따로 고쳐놨어도
    // 실적 종료일을 다시 만지면 이 값으로 덮어써진다 - §1-1의 "시작일 재변경
    // 시 항상 재계산" 원칙과 같은 선상의 트레이드오프.
    function cascadeActualEndToPlan() {
      planPeriod.start = nextDayStr(actualPeriod.end);
      planPeriod.end = computeAutoEndDate(reportType, planPeriod.start);
    }

    // Ollama 프롬프트(§periodLabel)와 활동 로그 헤더 양쪽이 같은 표시 문자열을
    // 써야 하므로 한 곳으로 모은다(예전 resolveCurrentPeriod().label을 대체).
    function currentPeriodLabel() {
      return reportType === 'weekly'
        ? `${actualPeriod.start}~${actualPeriod.end}`
        : `${actualPeriod.start.slice(0, 7).replace('-', '년')}월 실적/계획`;
    }
    function regenerateRawText() {
      rawText = generateReportText(actualPeriod, planPeriod, currentPeriodLabel());
    }

    // 활동 로그는 더 이상 .txt 파일을 손으로 만들어 올릴 필요 없이, 26c-modal-report.js의
    // generateReportText()를 그대로 재사용해 보드/수시업무 실데이터로 바로 채운다
    // (수동으로 더 다듬고 싶으면 textarea에서 직접 고칠 수 있음).
    let rawText = '';
    regenerateRawText();
    // 사용자마다 담당 업무가 다르므로(청구/채권관리뿐 아니라 다른 업무일 수 있음),
    // AI 구조화에 쓰일 페르소나/보고서 작성 규칙을 직접 입력·저장해둘 수 있게 한다.
    // 저장된 값이 없으면(처음 쓰는 경우) 빈 화면보다 바로 고쳐 쓸 수 있도록
    // PPT_REPORT_PERSONA_DEFAULT를 미리 채워 보여준다.
    let personaPrompt = pptReportPersonaPrompt || PPT_REPORT_PERSONA_DEFAULT;
    // AI 구조화가 지금 실행 중인지(진행 중이면 AbortController를 들고 있음 - 취소/
    // 타임아웃/모달 강제 종료 시 이걸로 즉시 중단시킨다) + 중복 클릭 방지(디바운스)에도 사용.
    let generateAbortController = null;
    // 마지막으로 "성공적으로"(AI든 로컬 폴백이든) 구조화를 실행했을 때의 원문.
    // 지금 rawText와 다르면 미리보기가 최신 원문을 반영하지 못한 상태라는 뜻이므로
    // Dirty-check 배지를 보여준다.
    let lastStructuredRawText = null;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box ppt-report-modal-box">
        ${modalHeaderHtml(featureIcon('report', 20), 'PPT 보고서 생성')}
        <div id="ppt-report-body"></div>
      </div>
    `;
    document.body.appendChild(overlay);

    // AI 구조화가 진행 중일 때 실수로 모달을 닫으면 요청 결과를 그냥 놓치게 된다.
    // X버튼/Esc(05-modal-base.js의 requestCloseModal)와 이 모달 자신의 "닫기"
    // 버튼/배경 클릭 모두 이 함수를 거치게 해서, 진행 중일 때만 확인을 받고
    // 취소를 선택하면 실제로 요청도 즉시 중단(abort)한다.
    overlay._closeGuard = () => {
      if (!generateAbortController) return true;
      const ok = confirm('AI 보고서 구조화가 진행 중입니다. 취소하고 닫으시겠습니까?');
      if (ok) generateAbortController.abort();
      return ok;
    };
    function attemptCloseModal() {
      if (!overlay._closeGuard()) return;
      closeModal(overlay);
    }
    overlay.onclick = (e) => { if (e.target === overlay) attemptCloseModal(); };

    const bodyEl = overlay.querySelector('#ppt-report-body');

    // ── 프롬프트 슬롯 적용/등록·수정 ────────────────────────────────
    // 목록이 바뀔 때마다(등록/수정) 모달 전체를 renderBody()로 다시 그리면
    // 열려있던 "작성 가이드" 팝오버가 닫혀버려 흐름이 끊긴다. 그래서
    // openAiSettingsModal()의 "가명 처리 대상" 목록과 같은 방식으로,
    // #ppt-myprompt-list 부분만 다시 그리고 그 안의 버튼만 재바인딩한다.
    function refreshReportPromptSlotsUi() {
      const listEl = bodyEl.querySelector('#ppt-myprompt-list');
      if (listEl) listEl.innerHTML = renderReportPromptSlots();
      bindReportPromptSlotEvents();
    }

    function bindReportPromptSlotEvents() {
      bodyEl.querySelectorAll('.ppt-myprompt-apply-btn').forEach(btn => {
        btn.onclick = () => applyReportPromptSlot(parseInt(btn.dataset.slot, 10));
      });
      bodyEl.querySelectorAll('.ppt-myprompt-edit-btn').forEach(btn => {
        btn.onclick = () => editReportPromptSlot(parseInt(btn.dataset.slot, 10));
      });
    }

    // "🧩 {주간/월간}보고서 기본 프리셋 삽입" 버튼 - 사용자의 5슬롯과는 별개로,
    // 앱이 미리 준비한 출발점 문구를 바로 채워 넣는다(2026-08-07). 이미 뭔가
    // 적어둔 상태(기본값 그대로가 아닌 경우)라면 실수로 덮어쓰지 않도록 확인을
    // 받는다 - overlay._closeGuard와 같은 confirm() 패턴.
    function bindPersonaPresetInsertEvent() {
      const btn = bodyEl.querySelector('#ppt-persona-preset-insert-btn');
      if (!btn) return;
      btn.onclick = async () => {
        const preset = PPT_REPORT_PERSONA_PRESETS[reportType] || PPT_REPORT_PERSONA_PRESETS.weekly;
        const personaInputEl = bodyEl.querySelector('#ppt-persona-input');
        const current = ((personaInputEl ? personaInputEl.value : personaPrompt) || '').trim();
        if (current && current !== PPT_REPORT_PERSONA_DEFAULT.trim() && current !== preset.trim()) {
          if (!confirm('지금 작성 중인 내용을 기본 프리셋으로 덮어씁니다. 계속할까요?')) return;
        }
        personaPrompt = preset;
        appliedPromptSlot = null; // 슬롯이 아니라 기본 프리셋을 적용했으므로 슬롯 배지는 해제
        if (personaInputEl) personaInputEl.value = personaPrompt;
        const panel = bodyEl.querySelector('#ppt-persona-guide-panel');
        if (panel) panel.classList.add('hidden');
        await persistPersonaAndConfig();
        refreshAppliedSlotBadge();
        refreshSpecializationBadge();
        showToast('기본 프리셋이 적용되었습니다. 필요하면 자유롭게 고쳐 쓰세요.');
      };
    }

    // 페르소나/reportConfig를 저장하는 두 지점(구조화 실행 시점, 슬롯 적용
    // 시점)이 같은 로직을 쓰도록 공용화. appliedPromptSlot도 함께 저장해야
    // 모달을 닫았다 다시 열어도(또는 새로고침해도) "어떤 슬롯을 적용해뒀는지"가
    // 유지된다(이전엔 이 함수 자체가 없어 슬롯 적용은 모달 안에서만 유효했고,
    // 구조화를 실행하지 않고 닫으면 조용히 사라졌었다).
    async function persistPersonaAndConfig() {
      pptReportPersonaPrompt = personaPrompt;
      await savePptReportPersona();
      reportConfig = { reportType, actualPeriod, planPeriod, appliedPromptSlot };
      await saveReportConfig();
    }

    // appliedPromptSlot이 가리키는 슬롯이 실제로 존재하고 내용이 남아있을
    // 때만 이름을 반환한다 - 슬롯이 나중에 "비우기"로 지워졌거나 목록에서
    // 사라진 경우엔 배지가 조용히 사라지도록 방어적으로 처리.
    function currentAppliedSlotName() {
      if (!appliedPromptSlot) return null;
      const item = reportPrompts.find(p => p.slot === appliedPromptSlot);
      return (item && item.content) ? item.name : null;
    }

    function refreshAppliedSlotBadge() {
      const wrap = bodyEl.querySelector('#ppt-applied-slot-badge-wrap');
      if (!wrap) return;
      const name = currentAppliedSlotName();
      wrap.innerHTML = name ? `<span class="ppt-applied-slot-badge">✓ ${escapeHtml(name)} 적용됨</span>` : '';
    }

    // SPEC_workmate_ai_report_v2.md §5 UI 배지 이식(2026-08-07). appliedSlotBadge
    // (어떤 슬롯을 썼는지)와는 독립된 별개 판정 - "슬롯을 안 썼어도" 사용자가
    // 직접 쓴 문구가 완료/진행/계획 등을 충분히 짚고 있으면 특화로 인정한다.
    function specializationBadgeHtml() {
      const typeLabel = reportType === 'monthly' ? '월간' : '주간';
      return isPersonaSpecialized(personaPrompt)
        ? `<span class="ppt-specialization-badge is-specialized">✓ ${typeLabel}보고서 특화 적용됨</span>`
        : `<span class="ppt-specialization-badge is-default">기본 규칙 적용 중</span>`;
    }

    function refreshSpecializationBadge() {
      const wrap = bodyEl.querySelector('#ppt-specialization-badge-wrap');
      if (wrap) wrap.innerHTML = specializationBadgeHtml();
    }

    async function applyReportPromptSlot(slot) {
      const item = reportPrompts.find(p => p.slot === slot);
      if (!item || !item.content) return;
      personaPrompt = item.content;
      appliedPromptSlot = slot;
      const personaInputEl = bodyEl.querySelector('#ppt-persona-input');
      if (personaInputEl) personaInputEl.value = personaPrompt;
      const personaGuidePanel = bodyEl.querySelector('#ppt-persona-guide-panel');
      if (personaGuidePanel) personaGuidePanel.classList.add('hidden');
      // 다음에 "AI 구조화 실행"을 누르지 않고 그냥 모달을 닫아도 이 선택이
      // 그대로 유지되도록, 적용하는 즉시 저장한다(생성 시점까지 기다리지 않음).
      await persistPersonaAndConfig();
      refreshAppliedSlotBadge();
      refreshSpecializationBadge();
      showToast(`"${item.name}" 프롬프트가 적용되었습니다. 필요하면 자유롭게 고쳐 쓰세요.`);
    }

    // 등록/수정 화면을 팝오버 안에 인라인 폼으로 보여준다(슬롯 번호는 고정,
    // 이름/내용만 입력). 삭제는 별도 버튼이 아니라 이 화면의 "비우기"로
    // 처리한다(FR-10 - 슬롯 5개는 항상 그대로 유지, 빈 슬롯이 될 뿐).
    // 처음 등록하는 빈 슬롯은 지금 "2. AI 페르소나" 텍스트박스에 있는 내용을
    // 출발점으로 미리 채워준다(예전 "현재 내용을 나만의 프롬프트로 저장" 버튼과
    // 같은 편의를 슬롯 등록 흐름 안으로 흡수).
    function editReportPromptSlot(slot) {
      const item = reportPrompts.find(p => p.slot === slot);
      if (!item) return;
      const panel = bodyEl.querySelector('#ppt-persona-guide-panel');
      if (!panel) return;
      const personaInputEl = bodyEl.querySelector('#ppt-persona-input');
      const initialContent = item.content || (personaInputEl ? personaInputEl.value : personaPrompt) || '';
      panel.innerHTML = `
        <div class="ppt-guide-section-title">슬롯 ${slot} ${item.content ? '수정' : '등록'}</div>
        <div class="field-group">
          <label class="field-label">이름</label>
          <input type="text" id="report-prompt-slot-name" value="${escapeHtml(item.name)}" placeholder="예: 청구팀 주간보고">
        </div>
        <div class="field-group">
          <label class="field-label">내용</label>
          <textarea id="report-prompt-slot-content" class="report-output" rows="6">${escapeHtml(initialContent)}</textarea>
        </div>
        <div class="field-row" style="margin-top:8px;">
          <button type="button" class="btn-primary btn-sm" id="report-prompt-slot-save-btn">저장</button>
          ${item.content ? '<button type="button" class="btn-secondary danger-text btn-sm" id="report-prompt-slot-clear-btn">비우기</button>' : ''}
          <button type="button" class="btn-secondary btn-sm" id="report-prompt-slot-cancel-btn">취소</button>
        </div>
      `;
      panel.classList.remove('hidden');

      panel.querySelector('#report-prompt-slot-save-btn').onclick = async () => {
        const name = panel.querySelector('#report-prompt-slot-name').value.trim();
        const content = panel.querySelector('#report-prompt-slot-content').value.trim();
        if (!name || !content) { showToast('이름과 내용을 모두 입력해주세요.'); return; }
        item.name = name;
        item.content = content;
        item.updatedAt = new Date().toISOString();
        await saveReportPrompts();
        resetPersonaGuidePanel();
        // 이름을 바꿨을 수 있고, 이 슬롯이 지금 적용된 슬롯이면 배지 텍스트도
        // 새 이름으로 갱신해야 한다.
        refreshAppliedSlotBadge();
        showToast(`슬롯 ${slot}에 저장되었습니다.`);
      };
      const clearBtn = panel.querySelector('#report-prompt-slot-clear-btn');
      if (clearBtn) {
        clearBtn.onclick = async () => {
          if (!confirm(`슬롯 ${slot}("${item.name}")을 비우시겠습니까?`)) return;
          item.name = '';
          item.content = '';
          item.updatedAt = '';
          await saveReportPrompts();
          resetPersonaGuidePanel();
          // 지금 적용돼있던 슬롯을 비운 경우, currentAppliedSlotName()이 이제
          // null을 반환하므로 배지가 자동으로 사라진다(appliedPromptSlot 값
          // 자체는 남아있어도 무해 - 항상 이 함수를 통해 방어적으로 조회함).
          refreshAppliedSlotBadge();
          showToast(`슬롯 ${slot}이(가) 비워졌습니다.`);
        };
      }
      panel.querySelector('#report-prompt-slot-cancel-btn').onclick = () => resetPersonaGuidePanel();
    }

    function resetPersonaGuidePanel() {
      const panel = bodyEl.querySelector('#ppt-persona-guide-panel');
      if (!panel) return;
      panel.innerHTML = personaGuidePanelDefaultHtml(reportType);
      bindReportPromptSlotEvents();
      bindPersonaPresetInsertEvent();
    }

    // "💡 작성 가이드" 팝오버 바깥을 클릭하면 닫는다. renderBody()가 여러 번
    // 다시 그려지므로(템플릿 업로드/기간 전환/구조화 완료 시), 이 리스너는 모달을
    // 열 때 딱 한 번만 등록하고 매번 최신 DOM을 querySelector로 찾아서 판단한다.
    // 모달이 닫히면(overlay가 문서에서 사라지면) 스스로 리스너를 해제한다.
    // capture:true로 등록 - 슬롯 [등록]/[수정] 버튼의 onclick(bubble 단계)이
    // editReportPromptSlot() 안에서 panel.innerHTML을 동기적으로 갈아치우면,
    // 그 버튼(e.target) 자체가 DOM에서 분리돼 이 리스너가 나중에(bubble 단계)
    // panel.contains(e.target)를 검사할 때 항상 false가 나와 패널이 열리자마자
    // 다시 닫혀버리는 경쟁 상태가 있었다(Playwright로 실제 클릭 시나리오를
    // 돌려보다가 발견). capture 단계는 target의 onclick보다 먼저 실행되므로
    // DOM이 아직 원본 그대로일 때 판정이 끝나 이 문제가 없다.
    document.addEventListener('click', function closePersonaGuidePopover(e) {
      if (!document.body.contains(overlay)) {
        document.removeEventListener('click', closePersonaGuidePopover, true);
        return;
      }
      const panel = bodyEl.querySelector('#ppt-persona-guide-panel');
      const btn = bodyEl.querySelector('#ppt-persona-guide-btn');
      if (!panel || panel.classList.contains('hidden')) return;
      if ((btn && btn.contains(e.target)) || panel.contains(e.target)) return;
      panel.classList.add('hidden');
    }, true);

    // SPEC §7-1 renderEvidenceChip 이식 - usedCardIds를 lastCardsSnapshot에서
    // 제목으로 역매핑해 보여준다(응답에 담긴 건 id뿐이라 별도 조회가 필요).
    // confidence가 'low'면 경고색으로 눈에 띄게 한다(§7 "노란 테두리" 대신
    // 칩 자체를 경고색으로 - textarea 테두리는 ppt-token-input에서 별도 처리).
    function evidenceChipHtml(t) {
      const ev = tokenEvidence[t];
      if (!ev) return '';
      const confLabel = { high: 'HIGH', medium: 'MEDIUM', low: 'LOW' }[ev.confidence] || null;
      const titles = (ev.usedCardIds || [])
        .map(id => (lastCardsSnapshot.find(c => c.id === id) || {}).title)
        .filter(Boolean);
      if (!confLabel && !titles.length) return '';
      return `<div class="ppt-evidence-chip${ev.confidence === 'low' ? ' is-low' : ''}">
        ${confLabel ? `<span class="ppt-evidence-conf ppt-evidence-conf-${ev.confidence}">● ${confLabel}</span>` : ''}
        <span>🔗 근거 카드 ${titles.length}건</span>
        ${titles.length ? `<span class="ppt-evidence-tooltip">${titles.map(t2 => `· ${escapeHtml(t2)}`).join('<br>')}</span>` : ''}
      </div>`;
    }

    function execSummaryCardHtml() {
      if (!execSummaryText) return '';
      return `<div class="ppt-exec-summary-card">
        <div class="ppt-exec-summary-title">📊 AI 종합 분석 요약</div>
        <div class="ppt-exec-summary-body">${escapeHtml(execSummaryText)}</div>
      </div>`;
    }

    function renderBody() {
      const typeLabel = reportType === 'weekly' ? '주간' : '월간';
      const tokenListHtml = tokens.length
        ? tokens.map(t => `<span class="ppt-token-badge">{{${escapeHtml(t)}}}</span>`).join('')
        : '<span class="ppt-section-desc">감지된 토큰이 없습니다.</span>';

      // Dirty-check: 미리보기를 만든 뒤(lastStructuredRawText) 활동 로그를 더
      // 고쳤다면(rawText와 달라짐) 미리보기가 최신이 아니라는 걸 눈에 띄게 알려준다.
      const isPreviewStale = lastStructuredRawText !== null && lastStructuredRawText !== rawText;
      const staleNoticeHtml = isPreviewStale
        ? `<div class="ppt-stale-notice">⚠ 활동 로그가 이후에 수정되었습니다 - 아래 미리보기는 이전 내용입니다. [AI 보고서 구조화 실행]을 다시 눌러 최신 내용으로 갱신하세요.</div>`
        : '';

      const previewHtml = tokens.length ? `
        <div class="ppt-section-card">
          <div class="ppt-section-title" style="margin-bottom:10px;">5. 미리보기 및 편집 <span class="ppt-section-desc" style="display:inline; font-weight:400;">(다운로드 전 직접 고칠 수 있습니다)</span></div>
          ${staleNoticeHtml}
          ${execSummaryCardHtml()}
          ${tokens.map(t => `
            <div class="ppt-field-wrap" data-token="${escapeHtml(t)}">
              <label class="field-label" style="margin-top:8px;">${escapeHtml(tokenDisplayLabel(t))}</label>
              <textarea class="ppt-token-input report-output${tokenEvidence[t] && tokenEvidence[t].confidence === 'low' ? ' is-low-confidence' : ''}" data-token="${escapeHtml(t)}" rows="8" spellcheck="false">${escapeHtml(tokenValues[t] || '')}</textarea>
              ${evidenceChipHtml(t)}
              <div class="ppt-field-actions">
                <input type="text" class="ppt-field-feedback-input" placeholder="피드백을 입력하고 다시 요청 (예: 더 간결하게, 수치 위주로)">
                <button type="button" class="btn-secondary btn-sm ppt-field-regen-btn" ${tokenValues[t] ? '' : 'disabled'}>🔄 다시 요청</button>
              </div>
            </div>
          `).join('')}
        </div>
      ` : '';

      // report-actual-plan-period(2026-08-04) - 주간/월간 모두 동일하게 실적구간/
      // 계획구간 2개의 날짜 범위로 통일(월간 전용 연/월 드롭다운은 제거).
      const periodOverlapWarning = actualPeriod.end > planPeriod.start
        ? `<div class="ppt-period-warning">⚠ 실적구간 종료일이 계획구간 시작일보다 늦습니다. 순서를 확인해주세요.</div>`
        : '';
      const periodInputsHtml = `
        <div class="ppt-period-card ppt-period-actual">
          <div class="ppt-period-badge ppt-period-badge-actual">■ 실적구간</div>
          <div class="field-row">
            <div class="field-group">
              <label class="field-label">시작일</label>
              <input type="date" id="rp-actual-start" value="${escapeHtml(actualPeriod.start)}">
            </div>
            <div class="field-group">
              <label class="field-label">종료일</label>
              <input type="date" id="rp-actual-end" value="${escapeHtml(actualPeriod.end)}">
            </div>
          </div>
          <div class="ppt-period-summary">실적구간: ${formatPeriodSummary(actualPeriod)}</div>
        </div>
        <div class="ppt-period-card ppt-period-plan">
          <div class="ppt-period-badge ppt-period-badge-plan">■ 계획구간</div>
          <div class="field-row">
            <div class="field-group">
              <label class="field-label">시작일</label>
              <input type="date" id="rp-plan-start" value="${escapeHtml(planPeriod.start)}">
            </div>
            <div class="field-group">
              <label class="field-label">종료일</label>
              <input type="date" id="rp-plan-end" value="${escapeHtml(planPeriod.end)}">
            </div>
          </div>
          <div class="ppt-period-summary">계획구간: ${formatPeriodSummary(planPeriod)}</div>
          ${periodOverlapWarning}
        </div>
      `;

      bodyEl.innerHTML = `
        <div class="ppt-section-card">
          <div class="ppt-section-title">1. 보고서 종류 및 기간</div>
          <div class="report-period-toggle" id="rp-type-toggle">
            <button type="button" class="report-period-btn ${reportType === 'weekly' ? 'active' : ''}" data-type="weekly">주간</button>
            <button type="button" class="report-period-btn ${reportType === 'monthly' ? 'active' : ''}" data-type="monthly">월간</button>
          </div>
          ${periodInputsHtml}
        </div>

        <div class="ppt-section-card">
          <div class="ppt-section-header">
            <div>
              <div class="ppt-section-title">2. 보고서 템플릿</div>
              <div class="ppt-section-desc">${templateMeta ? `현재 ${typeLabel} 템플릿: <strong>${escapeHtml(templateMeta.name)}</strong>` : `등록된 ${typeLabel} 템플릿이 없습니다.`}</div>
            </div>
            <div class="ppt-template-header-actions">
              ${templateMeta ? '<button type="button" class="btn-secondary btn-sm" id="ppt-template-download-btn">템플릿 다운로드</button>' : ''}
              <button type="button" class="btn-secondary btn-sm" id="ppt-template-btn">${templateMeta ? '템플릿 교체' : '템플릿 업로드'}</button>
            </div>
          </div>
          <div>감지된 토큰: ${tokenListHtml}</div>
          <input type="file" id="ppt-template-input" accept=".pptx" class="hidden">
        </div>

        <div class="ppt-section-card">
          <div class="ppt-section-header">
            <div>
              <div class="ppt-section-title">3. AI 페르소나 및 보고서 작성 규칙</div>
              <div class="ppt-section-desc">담당 업무에 맞게 자유롭게 고쳐 쓰세요 (자동 저장)</div>
            </div>
            <div class="ppt-guide-popover">
              <span id="ppt-specialization-badge-wrap">${specializationBadgeHtml()}</span>
              <span id="ppt-applied-slot-badge-wrap">${currentAppliedSlotName() ? `<span class="ppt-applied-slot-badge">✓ ${escapeHtml(currentAppliedSlotName())} 적용됨</span>` : ''}</span>
              <button type="button" class="ppt-guide-btn" id="ppt-persona-guide-btn">💡 작성 가이드</button>
              <div class="ppt-guide-popover-panel hidden" id="ppt-persona-guide-panel">
                ${personaGuidePanelDefaultHtml(reportType)}
              </div>
            </div>
          </div>
          <textarea id="ppt-persona-input" class="report-output" rows="6" spellcheck="false">${escapeHtml(personaPrompt)}</textarea>
          <div class="ppt-section-desc" style="margin-top:6px;">계층 구조(■/-/→)와 날짜 표기 형식은 PPT 서식 때문에 항상 고정 적용되고, 여기 적은 내용은 페르소나·업무 분류 방식에만 반영됩니다.</div>
        </div>

        <div class="ppt-section-card">
          <div class="ppt-section-header">
            <div>
              <div class="ppt-section-title">4. 이번 기간 활동 로그</div>
              <div class="ppt-section-desc">워크보드 데이터에서 자동 생성 (직접 수정 가능)</div>
            </div>
          </div>
          <textarea id="ppt-activity-log" class="report-output" style="height:150px; resize:none;">${escapeHtml(rawText)}</textarea>
        </div>

        <div class="ppt-generate-cta">
          <button type="button" class="btn-ai-structure" id="ppt-generate-btn" ${(tokens.length && rawText.trim()) ? '' : 'disabled'}>⚡ AI 보고서 구조화 실행</button>
          <div id="ppt-ollama-health-anchor"></div>
        </div>

        ${previewHtml}

        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="ppt-report-close-btn">닫기</button>
            <button type="button" class="btn-primary btn-download-large" id="ppt-download-btn" ${tokens.length ? '' : 'disabled'}>📊 PPTX 다운로드</button>
          </div>
        </div>
      `;

      bindBodyEvents();
    }

    // reportType이 바뀌면 그 종류의 템플릿을 새로 불러온다(주간/월간 템플릿은
    // 서로 완전히 독립 - js/32-pptx-template.js §마이그레이션 참고).
    async function switchReportType(newType) {
      if (newType === reportType) return;
      reportType = newType;
      // report-actual-plan-period(2026-08-04) - 종료일 자동계산 규칙(주간=+6일/
      // 월간=말일)이 reportType에 따라 달라지므로, 전환 시 현재 시작일 기준으로
      // 다시 계산해준다(안 하면 이전 규칙으로 계산된 종료일이 그대로 남아 혼란).
      actualPeriod.end = computeAutoEndDate(reportType, actualPeriod.start);
      cascadeActualEndToPlan();
      regenerateRawText();
      lastStructuredRawText = null; // 종류가 바뀌면 이전 미리보기는 의미 없음
      tokenValues = {};
      bodyEl.innerHTML = '<div class="loading-msg">불러오는 중...</div>';
      try {
        const saved = await loadPptxTemplate(reportType);
        if (saved) {
          templateMeta = { name: saved.name, arrayBuffer: saved.arrayBuffer };
          tokens = await extractTokensFromArrayBuffer(saved.arrayBuffer);
        } else {
          templateMeta = null;
          tokens = [];
        }
      } catch (e) {
        console.error('템플릿 로드 실패:', e);
        templateMeta = null;
        tokens = [];
      }
      renderBody();
    }

    function bindBodyEvents() {
      bodyEl.querySelector('#ppt-report-close-btn').onclick = attemptCloseModal;

      bodyEl.querySelectorAll('#rp-type-toggle .report-period-btn').forEach(btn => {
        btn.addEventListener('click', () => switchReportType(btn.dataset.type));
      });

      // report-actual-plan-period(2026-08-04) - 실적구간/계획구간 각각 시작일
      // change 시 종료일을 항상 재계산(§1-1 확정), 실적구간 종료일이 바뀌면
      // (자동계산이든 아래 rp-actual-end 수동수정이든) 계획구간을 연쇄 재제안(§1-2).
      const actualStartEl = bodyEl.querySelector('#rp-actual-start');
      const actualEndEl = bodyEl.querySelector('#rp-actual-end');
      if (actualStartEl && actualEndEl) {
        actualStartEl.addEventListener('change', () => {
          actualPeriod.start = actualStartEl.value || actualPeriod.start;
          actualPeriod.end = computeAutoEndDate(reportType, actualPeriod.start);
          cascadeActualEndToPlan();
          regenerateRawText();
          renderBody();
        });
        actualEndEl.addEventListener('change', () => {
          actualPeriod.end = actualEndEl.value || actualPeriod.end;
          cascadeActualEndToPlan();
          regenerateRawText();
          renderBody();
        });
      }
      const planStartEl = bodyEl.querySelector('#rp-plan-start');
      const planEndEl = bodyEl.querySelector('#rp-plan-end');
      if (planStartEl && planEndEl) {
        planStartEl.addEventListener('change', () => {
          planPeriod.start = planStartEl.value || planPeriod.start;
          planPeriod.end = computeAutoEndDate(reportType, planPeriod.start);
          regenerateRawText();
          renderBody();
        });
        planEndEl.addEventListener('change', () => {
          planPeriod.end = planEndEl.value || planPeriod.end;
          regenerateRawText();
          renderBody();
        });
      }

      const templateInput = bodyEl.querySelector('#ppt-template-input');
      bodyEl.querySelector('#ppt-template-btn').onclick = () => templateInput.click();

      // 등록된 템플릿 원본(토큰 치환 전, 업로드했던 그대로)을 다시 받을 수
      // 있게 한다 - "PPTX 다운로드" 버튼(§4 아래, replaceTokensInArrayBuffer 결과)과
      // 달리 여기는 가공 없이 templateMeta.arrayBuffer를 그대로 Blob으로 감싼다.
      const templateDownloadBtn = bodyEl.querySelector('#ppt-template-download-btn');
      if (templateDownloadBtn) {
        templateDownloadBtn.onclick = () => {
          if (!templateMeta) return;
          const blob = new Blob([templateMeta.arrayBuffer], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
          downloadBlob(blob, templateMeta.name);
          showToast('템플릿 파일이 다운로드되었습니다.');
        };
      }
      templateInput.onchange = async () => {
        const file = templateInput.files[0];
        if (!file) return;
        try {
          const arrayBuffer = await readFileAsArrayBuffer(file);
          const extracted = await extractTokensFromArrayBuffer(arrayBuffer);
          if (extracted.length === 0) {
            // FR-07 — 토큰이 없으면 저장하지 않고 안내만 한다.
            showToast('이 템플릿에서 {{토큰}} 패턴을 찾지 못했습니다. 템플릿에 {{완료실적}}처럼 토큰을 넣어 다시 업로드해주세요.');
            return;
          }
          await savePptxTemplate(reportType, file.name, arrayBuffer);
          templateMeta = { name: file.name, arrayBuffer };
          tokens = extracted;
          tokenValues = {};
          showToast(`템플릿이 등록되었습니다. 토큰 ${tokens.length}개를 찾았습니다.`);
          renderBody();
        } catch (e) {
          console.error('PPTX 템플릿 처리 실패:', e);
          showToast('템플릿 파일을 읽는 중 오류가 발생했습니다. 올바른 .pptx 파일인지 확인해주세요.');
        }
      };

      const generateBtn = bodyEl.querySelector('#ppt-generate-btn');
      const activityLogEl = bodyEl.querySelector('#ppt-activity-log');

      // 헬스체크(js/28-ai-summary.js checkOllamaHealth) - 서버 도달 불가/모델
      // 미설치 상태를 "AI 보고서 구조화 실행" 버튼을 눌러보기도 전에 미리
      // 알려준다. 버튼 클릭 자체는 막지 않는 사전 안내일 뿐이다(캐시돼 있으면
      // 거의 즉시 반환됨). renderBody()가 다시 호출돼도(예: 미리보기 갱신)
      // 이 anchor는 그대로 남아있으므로 매번 다시 붙여준다.
      const ollamaHealthAnchor = bodyEl.querySelector('#ppt-ollama-health-anchor');
      if (ollamaHealthAnchor) {
        checkOllamaHealth().then(health => {
          if (!document.body.contains(overlay)) return;
          renderOllamaHealthWarning(ollamaHealthAnchor.parentElement, ollamaHealthAnchor, health);
        });
      }

      if (activityLogEl) {
        activityLogEl.addEventListener('input', () => {
          rawText = activityLogEl.value;
          if (generateBtn) generateBtn.disabled = !(tokens.length && rawText.trim());
        });
      }

      const personaInputEl = bodyEl.querySelector('#ppt-persona-input');
      if (personaInputEl) {
        personaInputEl.addEventListener('input', () => {
          personaPrompt = personaInputEl.value;
          refreshSpecializationBadge();
        });
      }

      const personaGuideBtn = bodyEl.querySelector('#ppt-persona-guide-btn');
      const personaGuidePanel = bodyEl.querySelector('#ppt-persona-guide-panel');
      if (personaGuideBtn && personaGuidePanel) {
        personaGuideBtn.onclick = (e) => {
          e.stopPropagation();
          personaGuidePanel.classList.toggle('hidden');
        };
      }

      bindReportPromptSlotEvents();
      bindPersonaPresetInsertEvent();

      if (generateBtn) {
        generateBtn.onclick = async () => {
          // 이미 실행 중이면 무시(더블클릭/연타 방지 - 버튼이 disabled라 보통
          // 도달하지 않지만, 렌더링 타이밍 등으로 겹쳐 눌릴 가능성까지 방어).
          if (generateAbortController) return;
          if (!rawText || !rawText.trim()) {
            alert('보고서화할 업무 로그 데이터가 없습니다.');
            return;
          }
          if (!isAiProviderConfigured()) {
            // FR-08 — 기존 AI 요약 기능과 동일한 안내
            showToast(aiProvider === 'gemini'
              ? 'Gemini API 키가 설정되어 있지 않습니다. "관리 도구 → AI 설정"에서 등록해주세요.'
              : 'Ollama 서버 주소가 설정되어 있지 않습니다. "관리 도구 → AI 설정"에서 등록해주세요.');
            return;
          }
          generateAbortController = new AbortController();
          generateBtn.disabled = true;
          generateBtn.innerHTML = '<span class="ppt-btn-spinner"></span>구조화 중...';
          const requestedRawText = rawText;
          // SPEC §4/§7 - 근거 카드/종합 분석 요약이 인용할 수 있도록, 지금
          // 화면에 있는 실적/계획구간 기준으로 스냅샷을 한 번만 만들어 메인
          // 구조화 호출과 종합 분석 요약 호출이 같은 스냅샷을 공유하게 한다.
          const cardsSnapshot = buildPeriodSnapshot(actualPeriod, planPeriod);
          const periodLabelForRun = currentPeriodLabel();

          // "📊 AI 종합 분석 요약"(§7 ②)은 메인 구조화와 병렬로 실행하고,
          // 완전히 독립적으로 실패 처리한다 - 부가 카드일 뿐이므로 이게
          // 실패하거나 늦게 끝나도 메인 구조화 결과에는 전혀 영향을 주지 않는다.
          execSummaryText = null;
          generateExecutiveSummary(cardsSnapshot, periodLabelForRun, generateAbortController.signal)
            .then(text => {
              if (!document.body.contains(overlay)) return;
              execSummaryText = text;
              renderBody();
            })
            .catch(() => { /* 조용히 무시 - 종합 요약은 실패해도 토스트/폴백을 띄우지 않는다 */ });

          try {
            // 다음에 모달을 열어도 그대로 쓰이도록, 구조화를 실행하는 시점에
            // 지금 입력된 페르소나와 주간/월간·기간 선택을 저장해둔다(입력할
            // 때마다 매번 저장하면 과도하므로 "실제로 쓰는 시점"에 한 번만 저장).
            await persistPersonaAndConfig();
            const structureResult = await callOllamaStructureReport(tokens, rawText, personaPrompt, periodLabelForRun, cardsSnapshot, generateAbortController.signal, (progress) => {
              // 5xx/타임아웃으로 재시도가 여러 번 걸리면 몇십 초씩 걸릴 수 있는데,
              // 버튼 텍스트가 "구조화 중..."에서 안 바뀌면 멈춘 것처럼 보인다.
              // 지금 몇 번째 시도인지 실시간으로 보여줘서 "재시도가 실제로 진행
              // 중"이라는 걸 눈으로 확인할 수 있게 한다.
              if (!document.body.contains(overlay)) return;
              const attemptLabel = progress.maxAttempts > 1 ? ` · 시도 ${progress.attempt}/${progress.maxAttempts}` : '';
              generateBtn.innerHTML = `<span class="ppt-btn-spinner"></span>구조화 중...${attemptLabel}`;
            });
            tokenValues = structureResult.values;
            tokenEvidence = structureResult.evidence;
            lastCardsSnapshot = cardsSnapshot;
            lastStructuredRawText = requestedRawText;
            showToast('AI 구조화가 완료됐습니다. 내용을 확인하고 필요하면 직접 수정해주세요.');
          } catch (e) {
            if (!document.body.contains(overlay)) return; // 모달이 이미 닫힌 뒤(취소 등)라면 더 손대지 않음
            if (e.message === 'CANCELLED') {
              showToast('AI 구조화를 취소했습니다.');
            } else {
              console.error('Ollama 구조화 실패:', e);
              // 서버 미설정/모델 미설치 문제는 사용자가 직접 고쳐야 하니 조용히
              // 폴백하지 않고 명확히 알린다. 그 외(네트워크/과부하/타임아웃 등)
              // 최종 실패는 로컬 규칙 기반 파서로 서비스가 완전히 멈추지 않도록
              // 최소한의 결과라도 채워 넣는다.
              const isConfigError = e.message === 'NO_ENDPOINT' || e.message === 'NO_API_KEY' || e.message.startsWith('MODEL_NOT_FOUND');
              if (!isConfigError) {
                tokenValues = localRuleBasedStructure(tokens, rawText);
                tokenEvidence = {}; // 로컬 폴백에는 근거 카드/신뢰도 정보가 없음
                lastCardsSnapshot = cardsSnapshot;
                lastStructuredRawText = requestedRawText;
              }
              const fallbackNote = !isConfigError
                ? '\n\n⚠ AI 연결에 계속 실패해 로컬 규칙 기반으로 임시 정리했습니다. 내용을 꼭 직접 검토/수정한 뒤 다운로드해주세요.'
                : '';
              showAiSummaryErrorPopup(formatOllamaErrorForDisplay(e) + fallbackNote, 'AI 보고서 구조화 결과');
            }
          } finally {
            generateAbortController = null;
            renderBody(); // 성공/실패/취소 모든 경로에서 버튼 상태와 미리보기를 최신 상태로 되돌림
          }
        };
      }

      // SPEC §7-1 onRegenerateField 이식 - 필드 하나만 피드백을 반영해 다시
      // 요청한다. generateAbortController를 메인 구조화와 공유해서, 서로 겹쳐
      // 실행되지 않게 막고(메인 버튼도 이 값이 있으면 무시함) 모달 닫기 확인
      // 가드(overlay._closeGuard)도 그대로 적용받는다.
      bodyEl.querySelectorAll('.ppt-field-regen-btn').forEach(btn => {
        btn.onclick = async () => {
          const wrap = btn.closest('.ppt-field-wrap');
          if (!wrap) return;
          const token = wrap.dataset.token;
          const textarea = wrap.querySelector('.ppt-token-input');
          const feedbackInput = wrap.querySelector('.ppt-field-feedback-input');
          const feedback = feedbackInput ? feedbackInput.value.trim() : '';
          if (!feedback) { showToast('반영할 피드백을 먼저 입력해주세요.'); return; }
          if (!isAiProviderConfigured()) {
            showToast(aiProvider === 'gemini'
              ? 'Gemini API 키가 설정되어 있지 않습니다. "관리 도구 → AI 설정"에서 등록해주세요.'
              : 'Ollama 서버 주소가 설정되어 있지 않습니다. "관리 도구 → AI 설정"에서 등록해주세요.');
            return;
          }
          if (generateAbortController) { showToast('다른 AI 요청이 진행 중입니다. 완료 후 다시 시도해주세요.'); return; }

          const originalBtnHtml = btn.innerHTML;
          btn.disabled = true;
          btn.innerHTML = '<span class="ppt-btn-spinner"></span>재요청 중...';
          if (generateBtn) generateBtn.disabled = true;
          generateAbortController = new AbortController();
          // 이 필드를 아직 한 번도 AI 구조화로 채운 적 없을 수도 있으므로(예:
          // 로컬 폴백 이후 곧장 재요청), lastCardsSnapshot이 비어있으면 지금
          // 기준으로 새로 만든다.
          const snapshotForRequest = lastCardsSnapshot.length ? lastCardsSnapshot : buildPeriodSnapshot(actualPeriod, planPeriod);
          try {
            const result = await regenerateField(token, textarea.value, feedback, snapshotForRequest, personaPrompt, generateAbortController.signal);
            tokenValues[token] = result.content;
            tokenEvidence[token] = { usedCardIds: result.usedCardIds, confidence: result.confidence };
            if (!lastCardsSnapshot.length) lastCardsSnapshot = snapshotForRequest;
            textarea.value = result.content;
            textarea.classList.toggle('is-low-confidence', result.confidence === 'low');
            textarea.classList.add('flash-update');
            setTimeout(() => textarea.classList.remove('flash-update'), 800);
            if (feedbackInput) feedbackInput.value = '';
            const existingChip = wrap.querySelector('.ppt-evidence-chip');
            const newChipHtml = evidenceChipHtml(token);
            if (existingChip) existingChip.outerHTML = newChipHtml || '';
            else if (newChipHtml) textarea.insertAdjacentHTML('afterend', newChipHtml);
            showToast('피드백을 반영해 다시 작성했습니다.');
          } catch (e) {
            if (e.message === 'CANCELLED') showToast('재요청을 취소했습니다.');
            else {
              console.error('필드 재생성 실패:', e);
              showToast('다시 요청 중 오류가 발생했습니다: ' + formatOllamaErrorForDisplay(e));
            }
          } finally {
            generateAbortController = null;
            btn.disabled = false;
            btn.innerHTML = originalBtnHtml;
            if (generateBtn) generateBtn.disabled = !(tokens.length && rawText.trim());
          }
        };
      });

      bodyEl.querySelectorAll('.ppt-token-input').forEach(el => {
        el.addEventListener('input', () => { tokenValues[el.dataset.token] = el.value; });
      });

      const downloadBtn = bodyEl.querySelector('#ppt-download-btn');
      if (downloadBtn) {
        const downloadBtnOriginalHtml = downloadBtn.innerHTML;
        downloadBtn.onclick = async () => {
          if (!templateMeta) return;
          // slide XML 치환 + zip 재압축(JSZip)은 슬라이드/토큰이 많을수록 수백ms
          // 걸릴 수 있어, 그동안 버튼이 아무 반응 없이 멈춘 것처럼 보이지 않도록
          // 재요청 버튼과 동일한 스피너+문구 패턴을 적용한다(요청 자체는 이미
          // async라 메인 스레드를 완전히 막지는 않지만, 진행 중임을 눈에 보이게
          // 알려줘야 중복 클릭/응답없음 오인을 막을 수 있다).
          downloadBtn.disabled = true;
          downloadBtn.innerHTML = '<span class="ppt-btn-spinner"></span>생성 중...';
          try {
            const blob = await replaceTokensInArrayBuffer(templateMeta.arrayBuffer, tokenValues);
            const typeLabel2 = reportType === 'weekly' ? '주간' : '월간';
            downloadBlob(blob, `업무보고_${typeLabel2}_${todayStr()}.pptx`);
            showToast('PPTX 파일이 다운로드되었습니다.');
          } catch (e) {
            console.error('PPTX 생성 실패:', e);
            showToast('PPTX 파일 생성 중 오류가 발생했습니다.');
          } finally {
            downloadBtn.disabled = false;
            downloadBtn.innerHTML = downloadBtnOriginalHtml;
          }
        };
      }
    }

    // 초기 로드: 저장된 템플릿이 있으면(현재 reportType 기준) 불러와서 토큰까지
    // 다시 추출한다(항상 "지금 저장된 템플릿" 기준으로 최신 토큰 목록을 보여주기
    // 위해 별도로 토큰 목록을 캐싱하지 않는다). weekly인데 아직 weekly 전용
    // 템플릿이 없고 레거시 단일 템플릿만 있으면 loadPptxTemplate 내부에서
    // 자동으로 1회 마이그레이션된다(js/32-pptx-template.js).
    bodyEl.innerHTML = '<div class="loading-msg">불러오는 중...</div>';
    try {
      const saved = await loadPptxTemplate(reportType);
      if (saved) {
        templateMeta = { name: saved.name, arrayBuffer: saved.arrayBuffer };
        tokens = await extractTokensFromArrayBuffer(saved.arrayBuffer);
      }
    } catch (e) {
      console.error('저장된 PPTX 템플릿 로드 실패:', e);
    }
    renderBody();
  }
