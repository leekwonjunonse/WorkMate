/* ======================================================================
 * 06-domain-logic.js
 * 마감일 상태 판정, 통계 계산 등 화면에 독립적인 업무 로직
 * ====================================================================== */

  // dueClass/dueDdayBadge의 실제 판정 로직 - task.status가 '완료'가 아닌
  // 다른 필드/값으로 "완료"를 표현하는 곳(영업요청/고객요청의 '반영완료' 등)에서도
  // 그대로 재사용할 수 있도록 날짜와 완료 여부를 인자로 받는 형태로 분리.
  function dueRowClass(dueDate, isDone) {
    if (isDone || !dueDate) return '';
    const diff = daysDiff(dueDate);
    if (diff < 0) return 'overdue';
    if (diff <= 1) return 'soon';
    return '';
  }

  function dueClass(task) {
    return dueRowClass(task.dueDate, task.status === '완료');
  }

  function dueTextClass(task) {
    if (task.status === '완료' || !task.dueDate) return '';
    const diff = daysDiff(task.dueDate);
    if (diff < 0) return 'overdue-text';
    if (diff <= 1) return 'soon-text';
    return '';
  }

  function dueLabel(task) {
    if (!task.dueDate) return '마감일 없음';
    const diff = daysDiff(task.dueDate);
    let extra = '';
    if (task.status !== '완료') {
      if (diff < 0) extra = ` (${Math.abs(diff)}일 지남)`;
      else if (diff === 0) extra = ' (오늘)';
      else if (diff === 1) extra = ' (내일)';
    }
    return `마감 ${task.dueDate}${extra}`;
  }

  // 보드 카드의 마감일 표기를 문장형("마감 2026-08-05 (오늘)")이 아니라, 한눈에
  // 급한 정도를 알 수 있는 D-Day 칩(텍스트 + 색상 클래스)으로 변환.
  // - 지연(기한 초과): 붉은 경고(채움 배경 + 펄스 애니메이션)
  // - 오늘 마감: 빨간색
  // - 내일 마감: 주황색
  // - 그 외/완료/마감일 없음: 중립색
  // dueDdayBadge와 동일한 판정을 dueRowClass처럼 (날짜, 완료여부)만으로
  // 재사용하기 위한 버전 - 영업요청/고객요청 테이블, FullCalendar 이벤트 등
  // task 객체가 아닌 곳에서도 동일한 D-Day 칩을 그리는 데 쓴다.
  function dueDdayBadgeInfo(dueDate, isDone, doneLabel) {
    if (isDone) {
      return { text: doneLabel ? `✅ ${doneLabel}` : '✅ 완료', cls: 'dday-done' };
    }
    if (!dueDate) {
      return { text: '마감일 없음', cls: 'dday-none' };
    }
    const diff = daysDiff(dueDate);
    if (diff < 0) return { text: `⚠ D+${Math.abs(diff)} 지연`, cls: 'dday-overdue' };
    if (diff === 0) return { text: '🔴 D-DAY', cls: 'dday-today' };
    if (diff === 1) return { text: '🟠 D-1', cls: 'dday-tomorrow' };
    return { text: `D-${diff}`, cls: 'dday-upcoming' };
  }

  function dueDdayBadge(task) {
    return dueDdayBadgeInfo(task.dueDate, task.status === '완료', task.completedAt || task.processedDate || '');
  }

  // ----------------------------------------------------------------------
  // card-notes-summary(2026-08-07) - Gemini API를 호출하지 않고, 카드
  // notes(상세 내용)가 길 때 핵심 문장만 규칙 기반으로 뽑아 카드 정면에
  // 보여주기 위한 순수 로직. 28-ai-summary.js(Gemini 요약)와는 완전히
  // 별개 기능이며, 외부로 데이터를 전송하지 않는다 - 그래서 27b-pii-guard.js
  // (전송 직전 마스킹)도 여기서는 적용 대상이 아니다(화면 표시용일 뿐,
  // 애초에 이 함수의 입출력이 밖으로 나가지 않음).
  //
  // 이미 카드에는 담당자/업무유형/우선순위/마감(dueDdayBadge)이 태그로
  // 표시되고 있어서(11-render-board.js), 그 정보들을 여기서 다시 조합하지
  // 않는다 - 이 함수는 오직 notes 자유 텍스트 요약만 담당한다.
  function splitIntoSentences(text) {
    return text
      .split(/(?<=[.!?])\s+|\n+/)
      .map(s => s.trim())
      .filter(Boolean);
  }

  // 문장 하나에 점수를 매긴다. 숫자+단위(금액/건수/퍼센트), 업무상 중요
  // 키워드, 문단 내 위치(첫/마지막 문장)를 근거로 삼는다 - 이 앱이 실제로
  // 갖고 있지 않은 감정분석/의미분석은 하지 않는다(06-domain-logic.js
  // 전체의 "임의로 지어내지 않는다" 원칙과 동일).
  const CARD_SUMMARY_KEYWORDS = ['완료', '미납', '회수', '지연', '긴급', '확인 필요'];

  function scoreSentenceForSummary(sentence, idx, total) {
    let score = 0;
    if (/[0-9][0-9,]*\s*(원|%|건|만원)/.test(sentence)) score += 2;
    if (CARD_SUMMARY_KEYWORDS.some(k => sentence.includes(k))) score += 2;
    if (idx === 0) score += 1;
    if (idx === total - 1) score += 1;
    if (sentence.length < 10 || sentence.length > 100) score -= 1;
    return score;
  }

  // notes가 짧으면(80자 미만) 굳이 요약하지 않고 원문을 그대로 반환한다
  // (짧은 문장을 다시 "요약"하는 건 정보 손실만 생기고 얻는 게 없음).
  // 80자 이상이면 문장 단위로 쪼개 점수를 매기고, 상위 maxSentences개를
  // "원래 등장 순서"로 되돌려 이어붙인다(글의 흐름이 뒤섞이지 않도록).
  function summarizeCardNotes(text, maxSentences) {
    maxSentences = maxSentences || 2;
    if (!text) return '';
    const trimmed = text.trim();
    if (trimmed.length < 80) return trimmed;

    const sentences = splitIntoSentences(trimmed);
    if (sentences.length <= maxSentences) return sentences.join(' ');

    const scored = sentences.map((s, idx) => ({
      s, idx, score: scoreSentenceForSummary(s, idx, sentences.length)
    }));
    scored.sort((a, b) => b.score - a.score);
    const top = scored.slice(0, maxSentences).sort((a, b) => a.idx - b.idx);
    const result = top.map(o => o.s).join(' ');

    // 극단적인 경우(전부 동점 등)에도 항상 뭔가는 보여준다 - 빈 배지보다는
    // 안전한 fallback(앞부분 절단)이 사용자에게 더 유용하다.
    return result || (trimmed.slice(0, 80) + '…');
  }

  function computeStats() {
    const ym = currentYearMonth();
    // '이번달 완료'는 completionLog(트렌드 차트·PPT 보고서 완료 실적과 동일한
    // 소스)를 기준으로 집계한다. 예전엔 Work Board task만(status==='완료' &&
    // processedDate 월 일치) 세서, 완료된 수시업무/영업요청/고객요청이
    // 빠지고 트렌드 차트와도 숫자가 어긋날 수 있었다 - 두 화면이 같은 이력을
    // 보게 통일(2026-08-06).
    const completedThisMonthLogs = completionLog.filter(l => l.completedAt && l.completedAt.slice(0, 7) === ym);
    const byType = {};
    completedThisMonthLogs.forEach(l => { const key = l.type || '기타'; byType[key] = (byType[key] || 0) + 1; });
    const overdueCount = tasks.filter(t => t.status !== '완료' && t.dueDate && daysDiff(t.dueDate) < 0).length;
    const dueTodayCount = tasks.filter(t => t.status !== '완료' && t.dueDate === todayStr()).length;
    const activeCount = tasks.filter(t => t.status !== '완료').length;
    const pendingRequests = requests.filter(r => r.status !== '반영완료').length;
    const pendingClaims = claims.filter(c => c.status !== '반영완료').length;
    const pendingAdhoc = adhocTasks.filter(t => t.status !== '완료').length;
    return { completedThisMonth: completedThisMonthLogs.length, byType, overdueCount, dueTodayCount, activeCount, pendingRequests, pendingClaims, pendingAdhoc };
  }

  function computeMonthlyTrend(months) {
    months = months || 6;
    const result = [];
    const now = new Date();
    for (let i = months - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const count = completionLog.filter(l => l.completedAt && l.completedAt.slice(0, 7) === ym).length;
      result.push({ ym, count });
    }
    return result;
  }

  // Plan Ref: docs/01-plan/features/board-status-sync.plan.md §3.1 FR-05
  // 영업요청/고객요청에서 "보드에 추가"로 만들어진 업무 카드의 상태가 바뀌면,
  // 그 원본이 되는 영업요청/고객요청 레코드도 BOARD_STATUS_TO_SOURCE_STATUS
  // 매핑에 맞춰 자동으로 갱신한다. task.source('request'|'claim')와 원본
  // 레코드의 boardTaskId로 서로 연결되어 있음.
  // 예전엔 '완료'로 이동할 때만 동작했으나(syncSourceRecordOnComplete), 이제는
  // 모든 상태 전이(대기/진행중/완료 어느 방향이든)에서 호출해도 안전하도록
  // 확장했다 - 함수 호출부(15-events-board.js, 19-modal-task.js)도 함께 수정됨.
  async function syncSourceRecordStatus(task) {
    if (!task || !task.source || !task.id) return;
    // 수시업무(adhocTasks)는 영업요청/고객요청과 달리 보드와 상태 어휘가
    // 완전히 같다(대기/진행중/검토대기/완료 그대로) - 별도 매핑표 없이 값을
    // 그대로 복사한다(2026-08-08 Work Board↔수시업무 연동 추가).
    if (task.source === 'adhoc') {
      const item = adhocTasks.find(a => a.boardTaskId === task.id);
      if (item && item.status !== task.status) {
        const wasCompleted = item.status === '완료';
        item.status = task.status;
        if (task.status === '완료') {
          if (!item.processedDate) item.processedDate = todayStr();
          item.completedAt = todayStr();
        } else if (wasCompleted) {
          item.completedAt = '';
        }
        await saveAdhocTasks();
      }
      return;
    }
    // '검토대기'처럼 사외/사내고객 쪽에 대응 상태가 없는 경우 원본 레코드를
    // 건드리지 않고 조용히 넘어간다(Plan §6.3 예외 케이스).
    const mapped = BOARD_STATUS_TO_SOURCE_STATUS[task.status];
    if (!mapped) return;
    if (task.source === 'request') {
      const req = requests.find(r => r.boardTaskId === task.id);
      if (req && req.status !== mapped) {
        req.status = mapped;
        if (mapped === '반영완료') req.processedDate = todayStr();
        await saveRequests();
      }
    } else if (task.source === 'claim') {
      const claim = claims.find(c => c.boardTaskId === task.id);
      if (claim && claim.status !== mapped) {
        claim.status = mapped;
        if (mapped === '반영완료') claim.processedDate = todayStr();
        await saveClaims();
      }
    }
  }

  // Plan Ref: docs/01-plan/features/board-status-sync.plan.md §3.1 FR-01/FR-02/FR-04
  // syncSourceRecordStatus()의 반대 방향 - 사외/사내고객(claim/request) 상태가
  // 바뀌었을 때, boardTaskId로 연결된 워크보드 카드가 있으면
  // SOURCE_STATUS_TO_BOARD_STATUS 매핑에 맞춰 그 카드 상태도 갱신한다.
  // sourceRecord: claim 또는 request 레코드, sourceType: 'claim' | 'request'.
  // 무한 루프 방지: 이 함수도 syncSourceRecordStatus()도 매핑된 값이 이미
  // 같으면 즉시 리턴하는 가드를 갖고 있고, 서로를 호출하지 않고 필드를 직접
  // 대입만 하므로(이벤트 재발생 경로를 안 씀) 두 함수가 서로를 반복 트리거할
  // 구조적 경로 자체가 없다.
  async function syncLinkedTaskStatus(sourceRecord, sourceType) {
    if (!sourceRecord || !sourceRecord.boardTaskId) return;
    const task = tasks.find(t => t.id === sourceRecord.boardTaskId);
    if (!task) return;
    // 수시업무는 상태 어휘가 보드와 동일하므로 매핑 없이 그대로 사용(위 syncSourceRecordStatus 참고).
    const mapped = sourceType === 'adhoc' ? sourceRecord.status : SOURCE_STATUS_TO_BOARD_STATUS[sourceRecord.status];
    if (!mapped || task.status === mapped) return;

    const wasCompleted = task.status === '완료';
    task.status = mapped;
    if (mapped === '완료') {
      if (!task.processedDate) task.processedDate = todayStr();
      task.completedAt = todayStr();
      logCompletion(task);
    } else if (wasCompleted) {
      // 완료에서 되돌아간 경우 - 더 이상 유효하지 않은 완료 시점 정보를 지운다
      // (js/15-events-board.js의 move-btn 핸들러와 동일한 규칙, 2026-08-04 점검 참고).
      task.completedAt = '';
    }
    await saveTasks();
  }

  // 사내고객/사외고객/수시업무 등록 시 Work Board 대기 컬럼에도 함께 만드는
  // "연결된" 카드(js/19-modal-task.js openNewItemModal의 예전 이름과 동일한
  // 클로저 버전을 옵션 객체를 받는 형태로 일반화 - 2026-08-12, 캘린더 빠른
  // 추가에서도 재사용하기 위해 여기(공용 도메인 로직)로 옮김). 내용은 원본
  // 레코드가 유일한 진실 공급원으로 남고, 이후로는 상태만 서로 동기화된다
  // (syncSourceRecordStatus/syncLinkedTaskStatus, 바로 위 참고).
  function buildLinkedBoardTask({ title, type, receiptDate, dueDate, link, fileHandleKey, notes, assignee, checklist, source }) {
    return {
      id: uid(),
      title,
      type,
      priority: '보통',
      receiptDate,
      processedDate: '',
      dueDate,
      status: '대기',
      link,
      fileHandleKey,
      notes,
      assignee: assignee || undefined,
      checklist,
      source
    };
  }

  // Design Ref: 2026-08-12 "사내고객/사외고객/수시업무 상호 전환" - 카드가
  // 연결된 원본 레코드(requests/claims/adhocTasks)를 실제로 다른 배열로
  // 옮긴다. 예전엔 LOCKED_SOURCE_CATEGORY(js/19-modal-task.js)로 아예 못
  // 바꾸게 막아뒀었다 - "표시만 바뀌고 원본은 그대로"라는 불일치를 피하기
  // 위해서였는데, 이제 원본 자체를 옮기므로 그 문제가 생기지 않는다.
  //
  // 세 배열의 필드는 이름만 다를 뿐(category/type, requestDate/receiptDate,
  // content/notes, salesRep·customer/customerName) 실제 손실 없이 1:1
  // 대응된다 - 단 상태(status) 어휘만 다르다: 사내/사외고객은 대기/처리중/
  // 반영완료, 수시업무는 보드와 동일한 대기/진행중/검토대기/완료를 쓴다
  // (BOARD_STATUS_TO_SOURCE_STATUS/SOURCE_STATUS_TO_BOARD_STATUS,
  // 00-config.js). "검토대기"만 사내/사외고객 쪽 대응값이 없어 대기로 폴백한다.
  //
  // 호출부(js/19-modal-task.js #m-save)가 저장 시점에만 부르므로, 모달에서
  // 카테고리만 바꾸고 "취소"를 누르면 이 함수 자체가 호출되지 않아 원본
  // 배열은 전혀 건드려지지 않는다.
  async function convertTaskSourceCategory(task, newSource) {
    if (!task || !task.source || task.source === newSource) return { ok: true, unchanged: true };

    const SOURCE_ARRAYS = { request: requests, claim: claims, adhoc: adhocTasks };
    const oldArr = SOURCE_ARRAYS[task.source];
    const oldRecord = oldArr && oldArr.find(r => r.boardTaskId === task.id);
    if (!oldRecord) {
      return { ok: false, reason: 'not_found' };
    }

    // 상태 어휘 변환 - 위 주석 참고.
    let newStatus;
    if (newSource === 'adhoc') {
      newStatus = task.status; // 어휘 동일
    } else {
      newStatus = BOARD_STATUS_TO_SOURCE_STATUS[task.status] || '대기'; // 검토대기 등 대응 없으면 대기로 폴백
    }

    const shared = {
      id: uid(newSource === 'adhoc' ? 'adhoc' : (newSource === 'request' ? 'req' : 'claim')),
      title: oldRecord.title,
      dueDate: oldRecord.dueDate,
      processedDate: oldRecord.processedDate,
      link: oldRecord.link,
      fileHandleKey: oldRecord.fileHandleKey,
      checklist: oldRecord.checklist,
      assignee: oldRecord.assignee,
      status: newStatus,
      boardTaskId: task.id
    };
    // request/claim 쪽 필드: category/requestDate/content/salesRep|customer
    // adhoc 쪽 필드: type/receiptDate/notes/customerName
    const oldCategoryOrType = task.source === 'adhoc' ? oldRecord.type : oldRecord.category;
    const oldReceiptOrRequestDate = task.source === 'adhoc' ? oldRecord.receiptDate : oldRecord.requestDate;
    const oldNotesOrContent = task.source === 'adhoc' ? oldRecord.notes : oldRecord.content;
    const oldCustomerName = task.source === 'adhoc' ? oldRecord.customerName : (oldRecord.salesRep || oldRecord.customer);

    let newRecord;
    if (newSource === 'adhoc') {
      newRecord = {
        ...shared,
        type: oldCategoryOrType,
        receiptDate: oldReceiptOrRequestDate,
        notes: oldNotesOrContent,
        customerName: oldCustomerName
      };
    } else {
      newRecord = {
        ...shared,
        category: oldCategoryOrType,
        requestDate: oldReceiptOrRequestDate,
        content: oldNotesOrContent
      };
      if (newSource === 'request') newRecord.salesRep = oldCustomerName;
      else newRecord.customer = oldCustomerName;
    }

    const oldSource = task.source;
    const oldIdx = oldArr.indexOf(oldRecord);
    oldArr.splice(oldIdx, 1);
    SOURCE_ARRAYS[newSource].push(newRecord);
    task.source = newSource;

    return { ok: true, oldSource, newSource };
  }

