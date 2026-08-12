/* ======================================================================
 * 35-modal-schedule-excel.js
 * 정기업무 엑셀 양식 다운로드 / 일괄 업로드(파싱+검증+등록) / 내역 다운로드(Export)
 *
 * SheetJS(xlsx) 라이브러리는 이미 js/29-email-attach.js가 CDN에서 지연 로드하는
 * loadXlsxLib()을 그대로 재사용한다(같은 라이브러리를 두 번 로드하지 않기 위함).
 * 스키마는 3개 기능(양식/업로드/다운로드) 공통: 일자, 구분, 업무명, 업무 상세설명,
 * 관련링크 - js/20-modal-schedule.js의 monthlyTasks 항목
 * (day/category/title/detail/link)과 1:1 대응.
 *
 * 원 요구사항은 Backend API(POST /routine-tasks/bulk 등)도 함께 명시했지만, 이
 * 앱은 서버가 없는 정적 페이지(브라우저 로컬 저장소만 사용)이므로 그 부분은
 * 적용하지 않고 Frontend 처리(SheetJS 파싱 → monthlyTasks 배열에 직접 반영 →
 * saveSchedule())만 구현한다.
 * ====================================================================== */

  const SCHEDULE_EXCEL_HEADERS = ['일자', '구분', '업무명', '업무 상세설명', '관련링크'];
  const SCHEDULE_EXCEL_COL_WIDTHS = [{ wch: 8 }, { wch: 14 }, { wch: 42 }, { wch: 42 }, { wch: 26 }];

  async function getScheduleExcelLib() {
    const mod = await loadXlsxLib();
    return (mod && mod.default && mod.default.utils) ? mod.default : mod;
  }

  function triggerXlsxDownload(arrayBuf, filename) {
    const blob = new Blob([arrayBuf], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // ── 1. 양식 다운로드 ──────────────────────────────────────────────
  async function downloadScheduleTemplate() {
    try {
      const XLSX = await getScheduleExcelLib();
      const sampleRows = [
        ['1', types[0] || '일반업무', '(예시) 월간 정기 점검', '(예시) 세부 절차나 참고사항을 적어주세요', '-'],
        ['15', types[1] || types[0] || '일반업무', '(예시) 월말 데이터 검증', '', 'https://example.com']
      ];
      const ws = XLSX.utils.aoa_to_sheet([SCHEDULE_EXCEL_HEADERS, ...sampleRows]);
      ws['!cols'] = SCHEDULE_EXCEL_COL_WIDTHS;
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '정기업무양식');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      triggerXlsxDownload(buf, `정기업무_양식_${todayStr()}.xlsx`);
      showToast('엑셀 양식이 다운로드되었습니다.');
    } catch (err) {
      showToast('양식 생성 중 오류가 발생했습니다.');
    }
  }

  // ── 2. 내역 다운로드(Export) - 선택된 항목이 있으면 선택분만, 없으면
  //    검색어로 필터된 현재 화면 목록 전체(renderScheduleContent와 동일 조건) ──
  async function exportScheduleToExcel() {
    const query = searchQuery.trim().toLowerCase();
    let items = monthlyTasks.filter(item => {
      if (!query) return true;
      return (item.title && item.title.toLowerCase().includes(query)) ||
             (item.detail && item.detail.toLowerCase().includes(query)) ||
             (item.category && item.category.toLowerCase().includes(query)) ||
             (item.link && item.link.toLowerCase().includes(query));
    });
    if (selectedScheduleIds.size > 0) {
      items = items.filter(item => selectedScheduleIds.has(item.id));
    }
    if (items.length === 0) {
      showToast('내보낼 정기업무가 없습니다.');
      return;
    }

    try {
      const XLSX = await getScheduleExcelLib();
      const rows = [SCHEDULE_EXCEL_HEADERS];
      items.forEach(item => rows.push([
        String(item.day || '').padStart(2, '0'),
        item.category || '',
        item.title || '',
        item.detail || '',
        item.link || ''
      ]));
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = SCHEDULE_EXCEL_COL_WIDTHS;
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, '정기업무목록');
      const buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
      triggerXlsxDownload(buf, `정기업무_목록_${todayStr()}.xlsx`);
      showToast(`${items.length}건의 정기업무가 엑셀로 다운로드되었습니다.`);
    } catch (err) {
      showToast('엑셀 생성 중 오류가 발생했습니다.');
    }
  }

  // ── 3. 일괄 업로드 모달 ──────────────────────────────────────────
  function openScheduleUploadModal() {
    removeExistingModal();

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box sched-upload-modal-box">
        ${modalHeaderHtml('📤', '정기업무 일괄 업로드')}
        <div class="sched-upload-dropzone" id="sched-upload-dropzone" data-modal-dropzone>
          <div class="sched-upload-dropzone-icon">📄</div>
          <div class="sched-upload-dropzone-text">엑셀 파일(.xlsx, .xls)을 여기로 끌어다 놓거나</div>
          <button type="button" class="btn-secondary btn-sm" id="sched-upload-browse-btn">파일 선택</button>
          <input type="file" id="sched-upload-file-input" accept=".xlsx,.xls" class="hidden">
          <div class="sched-upload-hint">형식을 모르신다면 먼저 [양식 재다운로드]로 표준 양식을 받아 작성해주세요.</div>
        </div>
        <div id="sched-upload-result"></div>
        <div class="modal-actions">
          <div><button type="button" class="btn-secondary" id="sched-upload-retemplate-btn">양식 재다운로드</button></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="sched-upload-cancel">취소</button>
            <button type="button" class="btn-primary" id="sched-upload-confirm-btn" disabled>일괄 등록하기</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const dropzone = overlay.querySelector('#sched-upload-dropzone');
    const fileInput = overlay.querySelector('#sched-upload-file-input');

    ['dragenter', 'dragover'].forEach(evt => {
      dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        dropzone.classList.add('drag-hover');
      });
    });
    dropzone.addEventListener('dragleave', (e) => {
      if (!dropzone.contains(e.relatedTarget)) dropzone.classList.remove('drag-hover');
    });
    // 05-modal-base.js의 attachModalDropIsolation이 실제 drop을 가로채(배경으로
    // 전파되지 않게 막고) 'modal-dropzone:drop' 커스텀 이벤트로 다시 알려준다.
    dropzone.addEventListener('modal-dropzone:drop', (e) => {
      dropzone.classList.remove('drag-hover');
      const dt = e.detail && e.detail.dataTransfer;
      const file = dt && dt.files && dt.files[0];
      if (file) handleScheduleExcelFile(overlay, file);
    });

    overlay.querySelector('#sched-upload-browse-btn').onclick = () => fileInput.click();
    fileInput.onchange = (e) => {
      const file = e.target.files[0];
      if (file) handleScheduleExcelFile(overlay, file);
      e.target.value = '';
    };

    overlay.querySelector('#sched-upload-retemplate-btn').onclick = downloadScheduleTemplate;
    overlay.querySelector('#sched-upload-cancel').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };
  }

  async function handleScheduleExcelFile(overlay, file) {
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      showToast('.xlsx 또는 .xls 파일만 업로드할 수 있습니다.');
      return;
    }
    const resultEl = overlay.querySelector('#sched-upload-result');
    resultEl.innerHTML = `<div class="sched-upload-summary">파일을 읽는 중...</div>`;

    try {
      const XLSX = await getScheduleExcelLib();
      const buf = await file.arrayBuffer();
      const workbook = XLSX.read(buf, { type: 'array' });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      // 1행(헤더)은 건너뛰고, 완전히 빈 행은 제외
      const dataRows = rawRows.slice(1).filter(r => r.some(cell => String(cell).trim() !== ''));
      const parsed = dataRows.map(r => parseScheduleExcelRow(r));
      renderScheduleUploadPreview(overlay, parsed);
    } catch (err) {
      resultEl.innerHTML = `<div class="sched-upload-summary sched-upload-summary-error">파일을 읽는 중 오류가 발생했습니다. 양식에 맞는 .xlsx/.xls 파일인지 확인해주세요.</div>`;
    }
  }

  function parseScheduleExcelRow(r) {
    const [dayRaw, categoryRaw, titleRaw, detailRaw, linkRaw] = r;
    const errors = [];

    const day = parseInt(String(dayRaw).trim(), 10);
    if (String(dayRaw).trim() === '' || isNaN(day) || day < 1 || day > 31) errors.push('일자(1~31)');

    const category = String(categoryRaw || '').trim();
    if (!category) errors.push('구분');

    const title = String(titleRaw || '').trim();
    if (!title) errors.push('업무명');

    const linkStr = String(linkRaw || '').trim();

    return {
      day: isNaN(day) ? '' : day,
      category,
      title,
      detail: String(detailRaw || '').trim(),
      link: linkStr === '-' ? '' : linkStr,
      errors
    };
  }

  function renderScheduleUploadPreview(overlay, parsed) {
    const resultEl = overlay.querySelector('#sched-upload-result');
    const confirmBtn = overlay.querySelector('#sched-upload-confirm-btn');
    const validRows = parsed.filter(r => r.errors.length === 0);
    const errorCount = parsed.length - validRows.length;

    if (parsed.length === 0) {
      resultEl.innerHTML = `<div class="empty-state">읽을 수 있는 데이터 행이 없습니다. 1행은 헤더로 취급되어 건너뜁니다.</div>`;
      confirmBtn.disabled = true;
      confirmBtn.textContent = '일괄 등록하기';
      overlay._scheduleUploadRows = [];
      return;
    }

    let html = `<div class="sched-upload-summary">
      총 ${parsed.length}건 중 <strong class="ok-count">${validRows.length}건 등록 가능</strong>${errorCount > 0 ? `, <strong class="err-count">${errorCount}건 오류(제외됨)</strong>` : ''}
    </div>`;
    html += `<div class="table-responsive sched-upload-table-wrap"><table class="history-table sched-upload-table"><thead><tr>
      <th>일자</th><th>구분</th><th>업무명</th><th>상세설명</th><th>관련링크</th><th>확인</th>
    </tr></thead><tbody>`;
    parsed.forEach(r => {
      const rowErr = r.errors.length > 0;
      html += `<tr class="${rowErr ? 'sched-upload-row-error' : ''}">
        <td>${r.day !== '' ? String(r.day).padStart(2, '0') : '-'}</td>
        <td>${escapeHtml(r.category) || '-'}</td>
        <td>${escapeHtml(r.title) || '-'}</td>
        <td>${escapeHtml(r.detail) || '-'}</td>
        <td>${escapeHtml(r.link) || '-'}</td>
        <td>${rowErr ? `<span class="sched-upload-error-badge" data-tooltip="누락: ${escapeHtml(r.errors.join(', '))}">⚠ 누락: ${escapeHtml(r.errors.join(', '))}</span>` : '✅'}</td>
      </tr>`;
    });
    html += `</tbody></table></div>`;
    resultEl.innerHTML = html;

    confirmBtn.textContent = `${validRows.length}건 일괄 등록하기`;
    confirmBtn.disabled = validRows.length === 0;
    overlay._scheduleUploadRows = validRows;

    confirmBtn.onclick = async () => {
      const rows = overlay._scheduleUploadRows || [];
      if (rows.length === 0) return;
      rows.forEach(r => {
        monthlyTasks.push({
          id: uid('m'),
          day: r.day,
          category: r.category,
          title: r.title,
          detail: r.detail,
          link: r.link,
          fileHandleKey: null
        });
      });
      monthlyTasks.sort((a, b) => a.day - b.day);
      await saveSchedule();
      closeModal(overlay);
      render();
      showToast(`${rows.length}건의 정기업무가 등록되었습니다.`);
    };
  }
