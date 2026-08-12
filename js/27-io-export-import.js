/* ======================================================================
 * 27-io-export-import.js
 * JSON/CSV 내보내기, JSON 가져오기(파일 업로드)
 * ====================================================================== */

  // PPT 보고서 모달 "2. 보고서 템플릿"에 등록된 주간/월간 PPTX 파일(바이너리)을
  // JSON 백업에 실어보내기 위해 base64 문자열로 바꾼다. 템플릿은 safeStorage가
  // 아니라 별도 IndexedDB(js/32-pptx-template.js)에 있어서 다른 필드들과 달리
  // 직접 불러와야 한다. 등록 안 된 종류는 결과 객체에서 그냥 빠진다.
  async function collectPptTemplatesForBackup() {
    const result = {};
    for (const reportType of ['weekly', 'monthly']) {
      const tpl = await loadPptxTemplate(reportType);
      if (tpl && tpl.arrayBuffer) {
        result[reportType] = {
          name: tpl.name,
          savedAt: tpl.savedAt,
          dataBase64: bytesToBase64(new Uint8Array(tpl.arrayBuffer))
        };
      }
    }
    return result;
  }

  async function exportToJson() {
    const data = {
      headerTitles,
      tasks,
      archivedTasks,
      requests,
      claims,
      monthlyTasks,
      adhocTasks,
      types,
      completionLog,
      archivedRequests,
      archivedClaims,
      archivedAdhocTasks,
      // Design Ref: PPT 보고서 모달 "2. 보고서 템플릿"/"3. AI 페르소나 및
      // 보고서 작성 규칙" - 2026-08-06 사용자 요청으로 백업 범위에 추가.
      pptReportPersona: pptReportPersonaPrompt,
      pptTemplates: await collectPptTemplatesForBackup(),
      exportedAt: new Date().toISOString()
    };
    const jsonText = JSON.stringify(data, null, 2);
    const filename = `WorkBoard_Backup_${todayStr()}.json`;

    const savedToFolder = await writeFileToExportDir(filename, jsonText, 'application/json');
    if (savedToFolder) {
      showToast(`지정 폴더에 '${filename}' 파일로 저장되었습니다.`);
      return;
    }

    const blob = new Blob([jsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    showToast('JSON 백업 파일이 다운로드되었습니다.');
  }

  // CSV Injection(수식 인젝션) 방어: 셀 값이 =, +, -, @ (또는 탭/캐리지리턴)로
  // 시작하면 엑셀/구글시트가 이를 수식으로 해석해서 실행할 수 있다(OWASP CSV
  // Injection). 업무명/상세내용은 이메일 자동채움 등 외부 텍스트가 그대로
  // 들어올 수 있는 필드라 실제로 위험한 경로다. 위험한 선행 문자가 있으면
  // 작은따옴표를 하나 붙여 "이건 그냥 텍스트"라고 강제로 표시한다(엑셀에서
  // 널리 쓰이는 표준 방어법 - 따옴표 자체는 셀에 보이지 않는다).
  function csvSafeField(val) {
    let s = String(val || '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  }

  async function exportToCsv() {
    let csv = '\uFEFF상태,업무유형,우선순위,업무명,담당자,고객명,접수일,처리일,마감일,상세내용\r\n';
    tasks.forEach(t => {
      const row = [
        t.status || '',
        t.type || '',
        t.priority || '',
        csvSafeField(t.title),
        csvSafeField(t.assignee),
        csvSafeField(t.customerName),
        t.receiptDate || '',
        t.processedDate || '',
        t.dueDate || '',
        csvSafeField(t.notes)
      ];
      csv += row.join(',') + '\r\n';
    });
    const filename = `WorkBoard_Tasks_${todayStr()}.csv`;

    const savedToFolder = await writeFileToExportDir(filename, csv, 'text/csv;charset=utf-8;');
    if (savedToFolder) {
      showToast(`지정 폴더에 '${filename}' 파일로 저장되었습니다.`);
      return;
    }

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
    showToast('엑셀(CSV) 파일이 다운로드되었습니다.');
  }

  async function handleFileImport(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async function(event) {
      try {
        const text = event.target.result;
        const data = JSON.parse(text);
        if (data.tasks || data.monthlyTasks) {
          if (data.headerTitles) headerTitles = data.headerTitles;
          if (data.tasks) tasks = data.tasks;
          if (data.archivedTasks) archivedTasks = data.archivedTasks;
          if (data.requests) requests = data.requests;
          if (data.claims) claims = data.claims;
          if (data.monthlyTasks) monthlyTasks = data.monthlyTasks;
          if (data.adhocTasks) adhocTasks = data.adhocTasks;
          if (data.types) types = data.types.filter(t => t !== '채권·마감');
          if (data.completionLog) completionLog = data.completionLog;
          if (data.archivedRequests) archivedRequests = data.archivedRequests;
          if (data.archivedClaims) archivedClaims = data.archivedClaims;
          if (data.archivedAdhocTasks) archivedAdhocTasks = data.archivedAdhocTasks;
          if (data.pptReportPersona !== undefined) pptReportPersonaPrompt = data.pptReportPersona;

          // 불러오는 백업 파일 자체는 평문 JSON이 맞지만(휴대 가능한 백업의
          // 정상적인 형태), 이 브라우저에 다시 저장할 때는 잠금이 켜져 있으면
          // 반드시 암호화해야 한다 - 안 그러면 복원 직후 이 항목들만 평문으로
          // 남는 구멍이 생긴다.
          await Promise.all([
            safeStorage.set(HEADER_TITLE_KEY, JSON.stringify(headerTitles)),
            safeStorage.set(TASKS_KEY, await encryptString(JSON.stringify(tasks))),
            safeStorage.set(ARCHIVED_TASKS_KEY, await encryptString(JSON.stringify(archivedTasks))),
            safeStorage.set(REQUESTS_KEY, await encryptString(JSON.stringify(requests))),
            safeStorage.set(CLAIMS_KEY, await encryptString(JSON.stringify(claims))),
            safeStorage.set(SCHEDULE_KEY, await encryptString(JSON.stringify(monthlyTasks))),
            safeStorage.set(ADHOC_TASKS_KEY, await encryptString(JSON.stringify(adhocTasks))),
            safeStorage.set(TYPES_KEY, JSON.stringify(types)),
            safeStorage.set(COMPLETION_LOG_KEY, await encryptString(JSON.stringify(completionLog))),
            safeStorage.set(ARCHIVED_REQUESTS_KEY, await encryptString(JSON.stringify(archivedRequests))),
            safeStorage.set(ARCHIVED_CLAIMS_KEY, await encryptString(JSON.stringify(archivedClaims))),
            safeStorage.set(ARCHIVED_ADHOC_KEY, await encryptString(JSON.stringify(archivedAdhocTasks))),
            savePptReportPersona()
          ]);

          // PPT 템플릿(바이너리)은 safeStorage가 아니라 별도 IndexedDB에 저장하므로
          // 위 Promise.all과 분리해서 복원한다. 백업 파일에 없는 종류는 건드리지
          // 않는다(복원 = 있는 것만 덮어쓰기, 없는 걸 지우는 기능이 아님).
          if (data.pptTemplates) {
            for (const reportType of ['weekly', 'monthly']) {
              const tpl = data.pptTemplates[reportType];
              if (tpl && tpl.dataBase64) {
                await savePptxTemplate(reportType, tpl.name, base64ToBytes(tpl.dataBase64).buffer);
              }
            }
          }

          render();
          showToast('데이터가 성공적으로 복원되었습니다.');
        } else {
          alert('올바른 백업 파일 형식이 아닙니다.');
        }
      } catch (err) {
        alert('파일을 읽거나 파싱하는 중 오류가 발생했습니다.');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  }

  // Design Ref: 2026-08-12 "모바일 음성 업무 생성" - mobile-quick-add/(이
  // 저장소 밖에 별도 배포되는 독립 페이지)에서 만든 업무를 이 PC로 가져온다.
  // handleFileImport()와 겉보기엔 비슷하지만 성격이 완전히 다르다 -
  // handleFileImport는 "전체 백업 복원"이라 배열째 덮어쓰기가 맞지만, 이
  // 함수는 폰에서 새로 만든 몇 건만 담긴 부분 파일을 받으므로 덮어쓰면 PC의
  // 기존 데이터가 통째로 날아간다. 그래서 id 기준으로 "이미 있으면 건너뛰고
  // 없으면만 추가"하는 병합만 한다 - 같은 파일을 실수로 여러 번 가져와도
  // 안전(멱등)하다.
  async function handleMobileTasksImport(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async function(event) {
      try {
        const text = event.target.result;
        const data = JSON.parse(text);
        if (data.source !== 'workmate-mobile-voice-v1' || !Array.isArray(data.tasks)) {
          alert('올바른 모바일 내보내기 파일이 아닙니다. mobile-quick-add 페이지의 "JSON으로 내보내기"로 만든 파일을 선택해주세요.');
          e.target.value = '';
          return;
        }

        let added = 0;
        let skipped = 0;
        data.tasks.forEach(item => {
          if (adhocTasks.some(t => t.id === item.id)) {
            skipped++;
            return;
          }
          adhocTasks.push(item);
          const linkedTask = buildLinkedBoardTask({
            title: item.title,
            type: item.type,
            receiptDate: item.receiptDate,
            dueDate: item.dueDate,
            link: item.link,
            fileHandleKey: item.fileHandleKey,
            notes: item.notes,
            assignee: item.assignee,
            checklist: item.checklist || [],
            source: 'adhoc'
          });
          item.boardTaskId = linkedTask.id;
          tasks.push(linkedTask);
          added++;
        });

        if (added > 0) {
          await Promise.all([saveAdhocTasks(), saveTasks()]);
          render();
        }
        showToast(`${added}건 가져왔습니다.` + (skipped > 0 ? ` (${skipped}건은 이미 있어 건너뜀)` : ''));
      } catch (err) {
        alert('파일을 읽거나 파싱하는 중 오류가 발생했습니다.');
      }
      e.target.value = '';
    };
    reader.readAsText(file);
  }

