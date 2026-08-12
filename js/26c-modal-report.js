/* ======================================================================
 * 26c-modal-report.js
 * "버튼 하나로 완성되는" 주간/월간 업무 보고서 텍스트 생성기.
 * generateReportText()는 js/33-modal-ppt-report.js의 "PPT 보고서 생성"
 * 모달(3. 이번 기간 활동 로그)이 그대로 가져다 쓴다 - 예전에는 이 파일이 독립
 * 모달(openWeeklyReportModal)도 함께 제공했지만, 그 기능을 PPT 모달 쪽으로
 * 통합하면서 이 파일에는 텍스트 생성 로직만 남았다(2026-08-04).
 *
 * 데이터 출처:
 *  - 완료 실적: completionLog (Work Board·수시업무 완료 시 자동 기록되는 로그.
 *    영업요청/고객요청도 보드 카드로 연결되어 있으면 여기 함께 기록됨)
 *  - 진행 중 / 차주 계획 / 이슈: tasks(Work Board) + adhocTasks(수시업무)의
 *    현재 상태를 실시간으로 훑어서 만든다.
 *
 * 진행률(%) 같은 값은 이 앱이 애초에 추적하지 않는 데이터라 임의로 지어내지
 * 않는다. 대신 마감일 기준으로 "며칠 남았는지/지났는지"를 보여줘서, 실제
 * 데이터에 기반한 신뢰할 수 있는 보고서가 되도록 한다.
 * ====================================================================== */

  // report-actual-plan-period(2026-08-04) - 예전엔 단일 기간(start/end) 하나로
  // "완료 실적"만 필터링하고 "차주 계획"은 이 기간과 무관하게 항상 오늘+7일
  // 고정 창을 썼다(그래서 주간/월간 보고서가 사실상 동일했음). 이제 실적구간
  // (actualPeriod)과 계획구간(planPeriod)을 완전히 분리된 두 기간으로 받아서,
  // 완료 실적은 actualPeriod, 계획은 planPeriod 기준으로 각각 집계한다.
  // 진행중/검토대기는 기존처럼 날짜와 무관하게 상태 기준만(Design §1-3 확정).
  function generateReportText(actualPeriod, planPeriod, periodLabel) {
    // 1) 완료 실적: completionLog에서 실적구간에 완료된 항목만
    const doneItems = completionLog
      .filter(l => l.completedAt && l.completedAt >= actualPeriod.start && l.completedAt <= actualPeriod.end)
      .sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''));
    const doneLines = doneItems.map(l => `  - [완료] ${l.title} (완료일: ${formatMMDD(l.completedAt)})`);

    // 2) 진행 중 / 계획: Work Board + 수시업무 기준
    const activeItems = [...tasks, ...adhocTasks];

    // 진행중/검토대기는 날짜와 무관하게 "지금 상태가 이런 업무들"을 그대로 보여준다.
    const inProgressLines = activeItems
      .filter(t => t.status === '진행중' || t.status === '검토대기')
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''))
      .map(t => `  - [${t.status}] ${t.title}${t.dueDate ? ` (마감: ${formatMMDD(t.dueDate)})` : ''}`);

    // "계획"은 아직 대기 중이면서 마감일이 계획구간 범위 안에 드는 항목(기존엔
    // 오늘+7일 고정 창이었으나, 이제 사용자가 지정한 planPeriod를 그대로 쓴다).
    const upcomingLines = activeItems
      .filter(t => t.status === '대기' && t.dueDate && t.dueDate >= planPeriod.start && t.dueDate <= planPeriod.end)
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''))
      .map(t => `  - [예정] ${t.title} (마감: ${formatMMDD(t.dueDate)})`);

    // 3) 주요 이슈: 완료되지 않았는데 (a) 이미 마감을 넘겼거나 (b) 우선순위가
    // '긴급'인 항목. 진행률(%) 같은 추정치는 만들지 않고, 실제 지연 일수만 표기.
    const issueLines = activeItems
      .filter(t => t.status !== '완료' && ((t.dueDate && daysDiff(t.dueDate) < 0) || t.priority === '긴급'))
      .sort((a, b) => (a.dueDate || '').localeCompare(b.dueDate || ''))
      .map(t => {
        const overdue = t.dueDate && daysDiff(t.dueDate) < 0;
        const reason = overdue ? `마감 ${Math.abs(daysDiff(t.dueDate))}일 지연` : '긴급 우선순위';
        return `  - [이슈] ${t.title} (${reason}${overdue && t.priority === '긴급' ? ' · 긴급' : ''})`;
      });

    const section = (lines, emptyText) => (lines.length ? lines.join('\n') : `  - ${emptyText}`);

    return `📢 [${periodLabel} 업무 보고] (${formatMMDD(todayStr())} 기준)
1. 완료 실적 (Done)
${section(doneLines, '완료된 업무가 없습니다.')}
2. 진행 중 및 계획 (In Progress / Plan)
${section([...inProgressLines, ...upcomingLines], '진행 중이거나 예정된 업무가 없습니다.')}
3. 주요 이슈 및 지원 요청 (Blocked / High Priority)
${section(issueLines, '특이사항 없음')}`;
  }

  // SPEC_workmate_ai_report_v2.md §4 buildPeriodSnapshot을 이 앱의 실제 데이터
  // (Board/Stage/WorkCard.history 없음)에 맞춰 경량화한 버전(2026-08-07).
  // AI 보고서 구조화가 "근거 카드"(usedCardIds → 카드 제목, §7)를 답할 수
  // 있으려면 사람이 읽는 rawText(generateReportText, 위 함수)와는 별도로
  // id가 붙은 항목 배열이 필요하다 - 그래서 텍스트를 파싱하는 대신, 같은
  // 데이터소스(completionLog/tasks/adhocTasks)를 generateReportText와 동일한
  // 필터 기준으로 다시 훑어 병렬로 만든다. 카테고리 판정 로직을 두 함수가
  // 각자 들고 있는 대신 이렇게 나눈 이유는, generateReportText는 사람이 읽는
  // 순서(완료→진행/계획→이슈)로 텍스트 섹션을 만드는 반면 이 함수는 Gemini가
  // 근거로 인용할 평평한 카드 배열이 필요해서 반환 형태 자체가 다르기 때문.
  // 두 함수의 필터 조건은 항상 같이 맞춰서 고쳐야 한다(하나만 바뀌면 사용자가
  // 보는 활동 로그와 AI가 근거로 쓰는 카드 목록이 서로 어긋난다).
  function buildPeriodSnapshot(actualPeriod, planPeriod) {
    const cards = [];

    completionLog
      .filter(l => l.completedAt && l.completedAt >= actualPeriod.start && l.completedAt <= actualPeriod.end)
      .forEach(l => cards.push({
        id: l.id, title: l.title, category: '완료', date: l.completedAt, detail: null,
      }));

    const activeItems = [...tasks, ...adhocTasks];

    activeItems
      .filter(t => t.status === '진행중' || t.status === '검토대기')
      .forEach(t => cards.push({
        id: t.id, title: t.title, category: '진행중', date: t.dueDate || null,
        detail: t.status === '검토대기' ? '검토대기' : null,
      }));

    activeItems
      .filter(t => t.status === '대기' && t.dueDate && t.dueDate >= planPeriod.start && t.dueDate <= planPeriod.end)
      .forEach(t => cards.push({
        id: t.id, title: t.title, category: '계획', date: t.dueDate, detail: null,
      }));

    activeItems
      .filter(t => t.status !== '완료' && ((t.dueDate && daysDiff(t.dueDate) < 0) || t.priority === '긴급'))
      .forEach(t => {
        const overdue = t.dueDate && daysDiff(t.dueDate) < 0;
        cards.push({
          id: t.id, title: t.title, category: '이슈', date: t.dueDate || null,
          detail: overdue ? `마감 ${Math.abs(daysDiff(t.dueDate))}일 지연` : '긴급 우선순위',
        });
      });

    return cards;
  }

