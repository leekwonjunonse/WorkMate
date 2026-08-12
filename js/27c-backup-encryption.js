/* ======================================================================
 * 27c-backup-encryption.js
 * 암호화 백업(.json.enc / .csv.enc) 내보내기·가져오기 - 기존 평문 JSON
 * 백업/CSV 내보내기(js/27-io-export-import.js, Power Automate 등 외부
 * 자동화 호환을 위해 의도적으로 평문 유지)는 그대로 두고, 그 옆에 외부
 * 반출용 암호화 옵션을 추가한다.
 *
 * Design Ref: docs/02-design/features/security-hardening.design.md §7 (FR-07/08)
 * - Web Crypto API(AES-GCM + PBKDF2)만 사용, 자체 구현 암호화 없음
 * - 여기서 쓰는 비밀번호는 마스터 잠금 비밀번호와 별개다(파일을 받는 사람이
 *   마스터 비밀번호를 알 필요가 없게 하기 위함) - deriveKeyFromPassword는
 *   js/04b-crypto-lock.js의 함수를 그대로 재사용한다.
 * - CSV는 이 앱에 다시 가져올 수 없으므로(원래 CSV import 기능 자체가 없음),
 *   .csv.enc는 "복호화 후 엑셀에서 직접 열기" 용도로만 안내한다.
 * ====================================================================== */

  // ── 평문 백업 텍스트 조립 (js/27-io-export-import.js의 exportToJson/exportToCsv를
  // 수정하지 않기 위해 여기서 동일한 필드로 독립적으로 다시 만든다) ──────
  function buildJsonBackupText() {
    const data = {
      headerTitles, tasks, archivedTasks, requests, claims,
      monthlyTasks, adhocTasks, types, completionLog,
      archivedRequests, archivedClaims, archivedAdhocTasks,
      exportedAt: new Date().toISOString()
    };
    return JSON.stringify(data, null, 2);
  }

  function buildCsvBackupText() {
    let csv = '﻿상태,업무유형,우선순위,업무명,접수일,처리일,마감일,상세내용\r\n';
    tasks.forEach(t => {
      const row = [
        t.status || '', t.type || '', t.priority || '',
        csvSafeField(t.title),
        t.receiptDate || '', t.processedDate || '', t.dueDate || '',
        csvSafeField(t.notes)
      ];
      csv += row.join(',') + '\r\n';
    });
    return csv;
  }

  // ── gzip 압축 (브라우저 내장 CompressionStream - 외부 라이브러리 불필요) ──
  // 2026-08-05 - "압축도 되어야 한다"는 요청으로 추가. JSZip으로 진짜
  // 비밀번호 보호 zip을 만드는 방법도 검토했으나, JSZip 자체는 안전한 AES
  // 암호화를 지원하지 않아(레거시 ZipCrypto는 취약함) 오히려 지금의 검증된
  // AES-256-GCM보다 약해진다. 그래서 "암호화 전에 압축"만 추가하고, 실제
  // 암호화는 기존 AES-GCM 방식을 그대로 유지한다 - 새 외부 의존성도 없다.
  // 구형 브라우저 등 CompressionStream 미지원 환경에서는 압축 없이(v:1)
  // 그대로 진행해서 암호화 자체는 항상 동작하게 한다.
  const supportsGzipStream = typeof CompressionStream !== 'undefined' && typeof DecompressionStream !== 'undefined';

  async function gzipCompress(bytes) {
    const cs = new CompressionStream('gzip');
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    return new Uint8Array(await new Response(cs.readable).arrayBuffer());
  }

  async function gzipDecompress(bytes) {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    writer.write(bytes);
    writer.close();
    return new Uint8Array(await new Response(ds.readable).arrayBuffer());
  }

  // ── AES-GCM 암복호화 (salt는 봉투 안에 포함 - 표준 관행) ────────────
  async function encryptBackupPayload(plainText, password) {
    const saltBytes = crypto.getRandomValues(new Uint8Array(16));
    const saltB64 = bytesToBase64(saltBytes);
    const key = await deriveKeyFromPassword(password, saltB64, false); // js/04b-crypto-lock.js 재사용
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plainBytes = new TextEncoder().encode(plainText);
    const payloadBytes = supportsGzipStream ? await gzipCompress(plainBytes) : plainBytes;
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, payloadBytes);
    return JSON.stringify({
      // v1 = 압축 없이 암호화(구버전 파일과의 하위 호환용), v2 = 암호화 전
      // gzip 압축 적용. supportsGzipStream이 false인 환경에서 만든 파일은
      // v1로 표시해서, 어떤 환경에서 열든 복호화 후 압축 해제 여부를
      // 정확히 판단할 수 있게 한다.
      v: supportsGzipStream ? 2 : 1,
      salt: saltB64,
      iv: bytesToBase64(iv),
      data: bytesToBase64(new Uint8Array(cipherBuf))
    });
  }

  // 복호화 실패(비밀번호 오류/파일 손상) 원인은 콘솔에만 남기고, 호출부에는
  // 일반화된 오류만 던진다(FR-08 - 내부 스택을 사용자에게 노출하지 않음).
  async function decryptBackupPayload(envelopeText, password) {
    try {
      const env = JSON.parse(envelopeText);
      const key = await deriveKeyFromPassword(password, env.salt, false);
      const plainBuf = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(env.iv) }, key, base64ToBytes(env.data)
      );
      const plainBytes = new Uint8Array(plainBuf);
      // v2(압축됨) 파일을 옛날 버전 브라우저에서 열면 DecompressionStream이
      // 없을 수 있으므로, 그 경우엔 일반화된 오류로 안내한다(파일 자체는
      // 정상이라 재시도해도 소용없지만, 원인을 사용자에게 노출하지 않는
      // FR-08 원칙과 "복호화 실패"라는 결과 자체는 사실이라 그대로 둔다).
      const finalBytes = (env.v >= 2 && supportsGzipStream) ? await gzipDecompress(plainBytes) : plainBytes;
      return new TextDecoder().decode(finalBytes);
    } catch (e) {
      console.error('백업 복호화 실패(원인은 여기 콘솔에만 남기고 사용자에게는 노출하지 않음):', e);
      throw new Error('DECRYPT_FAILED');
    }
  }

  function openBackupEncryptionModal() {
    removeExistingModal();
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml('🔒', '암호화 백업')}
        <p class="ppt-section-desc" style="margin-bottom:14px; line-height:1.6;">
          여기서 설정하는 비밀번호는 <strong>마스터 잠금 비밀번호와 별개</strong>입니다 -
          파일을 전달받는 사람은 마스터 비밀번호를 몰라도, 이 비밀번호만 알면 열 수 있습니다.
          비밀번호를 잊으면 이 파일은 영구적으로 열 수 없습니다.<br>
          파일은 <strong>압축 후 암호화</strong>되어 저장됩니다(용량 절감 + AES-256 보호).
        </p>

        <div class="field-group notes-section">
          <label class="field-label">내보내기</label>
          <input type="password" id="backup-enc-export-pw" placeholder="이 백업 파일을 열 때 쓸 비밀번호">
          <div class="field-row" style="margin-top:8px;">
            <button type="button" class="btn-secondary btn-sm" id="backup-enc-export-json-btn">🔒 JSON 암호화 백업</button>
            <button type="button" class="btn-secondary btn-sm" id="backup-enc-export-csv-btn">🔒 CSV 암호화 백업</button>
          </div>
          <p class="ppt-section-desc" style="margin-top:8px;">CSV 암호화 백업은 이 앱에 다시 가져올 수 없습니다 - 복호화 후 엑셀에서 직접 여는 용도입니다.</p>
        </div>

        <div class="field-group notes-section">
          <label class="field-label">가져오기 (JSON 암호화 백업만 가능)</label>
          <input type="file" id="backup-enc-import-file" accept=".enc">
          <input type="password" id="backup-enc-import-pw" placeholder="이 파일을 만들 때 설정한 비밀번호" style="margin-top:8px;">
          <button type="button" class="btn-primary btn-sm" id="backup-enc-import-btn" style="margin-top:8px;">가져오기</button>
        </div>

        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="backup-enc-close">닫기</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };
    overlay.querySelector('#backup-enc-close').onclick = () => closeModal(overlay);

    const getExportPw = () => overlay.querySelector('#backup-enc-export-pw').value;

    // 2026-08-05 안정화 점검 - PBKDF2(25만회) 유도가 눈에 띄게 걸리는 시간
    // (수백ms) 동안 버튼에 아무 피드백이 없어 중복 클릭될 수 있었고,
    // crypto.subtle이 실패하는 환경(예: 안전하지 않은 컨텍스트)에서 예외가
    // 잡히지 않아 조용히 실패하던 gap을 메움(가져오기 버튼은 원래도 이 패턴이었음).
    overlay.querySelector('#backup-enc-export-json-btn').onclick = async () => {
      const pw = getExportPw();
      if (!pw) { showToast('비밀번호를 먼저 입력해주세요.'); return; }
      const btn = overlay.querySelector('#backup-enc-export-json-btn');
      btn.disabled = true;
      btn.textContent = '암호화 중...';
      try {
        const envelope = await encryptBackupPayload(buildJsonBackupText(), pw);
        downloadBlob(new Blob([envelope], { type: 'application/octet-stream' }), `WorkBoard_Backup_${todayStr()}.json.enc`);
        showToast('암호화된 JSON 백업이 다운로드되었습니다.');
      } catch (e) {
        console.error('JSON 암호화 백업 실패:', e);
        showToast('암호화 백업 생성 중 오류가 발생했습니다. 다시 시도해주세요.');
      } finally {
        btn.disabled = false;
        btn.textContent = '🔒 JSON 암호화 백업';
      }
    };

    overlay.querySelector('#backup-enc-export-csv-btn').onclick = async () => {
      const pw = getExportPw();
      if (!pw) { showToast('비밀번호를 먼저 입력해주세요.'); return; }
      const btn = overlay.querySelector('#backup-enc-export-csv-btn');
      btn.disabled = true;
      btn.textContent = '암호화 중...';
      try {
        const envelope = await encryptBackupPayload(buildCsvBackupText(), pw);
        downloadBlob(new Blob([envelope], { type: 'application/octet-stream' }), `WorkBoard_Tasks_${todayStr()}.csv.enc`);
        showToast('암호화된 CSV 백업이 다운로드되었습니다.');
      } catch (e) {
        console.error('CSV 암호화 백업 실패:', e);
        showToast('암호화 백업 생성 중 오류가 발생했습니다. 다시 시도해주세요.');
      } finally {
        btn.disabled = false;
        btn.textContent = '🔒 CSV 암호화 백업';
      }
    };

    overlay.querySelector('#backup-enc-import-btn').onclick = async () => {
      const fileInput = overlay.querySelector('#backup-enc-import-file');
      const pw = overlay.querySelector('#backup-enc-import-pw').value;
      const file = fileInput.files[0];
      if (!file) { showToast('파일을 먼저 선택해주세요.'); return; }
      if (!pw) { showToast('비밀번호를 입력해주세요.'); return; }

      const btn = overlay.querySelector('#backup-enc-import-btn');
      btn.disabled = true;
      btn.textContent = '가져오는 중...';
      try {
        const envelopeText = await file.text();
        const plainText = await decryptBackupPayload(envelopeText, pw);
        const data = JSON.parse(plainText);
        if (!data.tasks && !data.monthlyTasks) throw new Error('INVALID_FORMAT');

        // 2026-08-05 안정화 점검 - truthy 체크만으로는 손상되거나 조작된 .enc
        // 파일이 배열이 아닌 값(문자열/객체 등)을 컬렉션에 그대로 주입할 수
        // 있어(예: data.tasks가 문자열이면 이후 tasks.filter()가 앱 전역에서
        // 깨짐), 배열이어야 하는 필드는 Array.isArray로 한 번 더 검증한다.
        // 형식이 맞지 않으면 그 필드만 조용히 건너뛰고 기존 값을 유지한다.
        if (data.headerTitles) headerTitles = data.headerTitles;
        if (Array.isArray(data.tasks)) tasks = data.tasks;
        if (Array.isArray(data.archivedTasks)) archivedTasks = data.archivedTasks;
        if (Array.isArray(data.requests)) requests = data.requests;
        if (Array.isArray(data.claims)) claims = data.claims;
        if (Array.isArray(data.monthlyTasks)) monthlyTasks = data.monthlyTasks;
        if (Array.isArray(data.adhocTasks)) adhocTasks = data.adhocTasks;
        if (Array.isArray(data.types)) types = data.types.filter(t => t !== '채권·마감');
        if (Array.isArray(data.completionLog)) completionLog = data.completionLog;
        if (Array.isArray(data.archivedRequests)) archivedRequests = data.archivedRequests;
        if (Array.isArray(data.archivedClaims)) archivedClaims = data.archivedClaims;
        if (Array.isArray(data.archivedAdhocTasks)) archivedAdhocTasks = data.archivedAdhocTasks;

        // js/27-io-export-import.js의 handleFileImport와 동일한 원칙 - 잠금이
        // 켜져 있으면 이 경로로 복원한 데이터도 반드시 암호화해서 저장해야
        // 다른 컬렉션들과 보호 수준이 어긋나지 않는다.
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
          safeStorage.set(ARCHIVED_ADHOC_KEY, await encryptString(JSON.stringify(archivedAdhocTasks)))
        ]);

        closeModal(overlay);
        render();
        showToast('암호화 백업에서 데이터가 복원되었습니다.');
      } catch (e) {
        // FR-08 - 원인이 무엇이든(비밀번호 오류/파일 손상/형식 오류) 사용자에게는
        // 동일하게 일반화된 메시지만 보여준다.
        showToast('파일을 열 수 없습니다. 비밀번호를 확인해주세요.');
        btn.disabled = false;
        btn.textContent = '가져오기';
      }
    };
  }
