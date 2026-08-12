/* ======================================================================
 * 19b-modal-qr-share.js
 * 업무 1건을 QR 코드로 보여주는 모달 (PC → 휴대폰, 읽기 전용 공유)
 *
 * PC와 휴대폰이 서로 다른 네트워크(VLAN 분리 등)에 있어 server.html의 LAN
 * 동기화가 휴대폰까지 닿지 않는 환경을 위한 대안. 휴대폰은 이 앱과 완전히
 * 분리된 별도 정적 페이지(qr-scan/, 이 저장소 밖에 공개 배포)를 열어 카메라로
 * QR을 스캔한다 - 이 모달은 화면에 QR을 "보여주기"만 하고, 휴대폰과는 어떤
 * 네트워크 연결도 맺지 않는다(질문/응답 없이 화면→카메라 단방향 전달).
 * 휴대폰에서의 수정 내용은 PC로 반영되지 않는다(읽기 전용).
 *
 * 설정(js/00-config.js QR_SHARE_ENABLED_KEY)이 켜져 있을 때만 업무 모달에
 * "QR로 공유" 버튼이 뜬다(js/19-modal-task.js). 인코딩은 vendor/qrcode-generator/
 * qrcode.js(kazuhikoarase, MIT, self-hosted)를 사용한다.
 * ====================================================================== */

  // 업무 필드 → QR 페이로드 허용목록(allow-list). 내부 전용 필드(id,
  // fileHandleKey, mailUrl/mailFrom/mailMessageId, parentTaskId, 동기화 상태
  // 등)는 여기 없으면 자동으로 빠진다 - 나중에 task에 필드가 추가돼도 이
  // 목록에 넣지 않는 한 QR로 새지 않는다. 키를 짧게 줄인 건 QR 용량이
  // 빠듯한 케이스(체크리스트 많은 업무 등)에서 분할 장수를 조금이라도
  // 줄이기 위함.
  function buildQrTaskPayload(fields) {
    const checklist = (fields.checklist || [])
      .filter(it => it && it.text)
      .map(it => ({ t: it.text, c: !!it.completed }));
    const payload = { v: 1 };
    if (fields.title) payload.ti = fields.title;
    if (fields.type) payload.ty = fields.type;
    if (fields.priority) payload.pr = fields.priority;
    if (fields.receiptDate) payload.rd = fields.receiptDate;
    if (fields.dueDate) payload.dd = fields.dueDate;
    if (fields.processedDate) payload.pd = fields.processedDate;
    if (fields.status) payload.st = fields.status;
    if (fields.notes) payload.mm = fields.notes;
    if (checklist.length) payload.cl = checklist;
    if (fields.link) payload.lk = fields.link;
    if (fields.customerName) payload.cn = fields.customerName;
    if (fields.assignee) payload.an = fields.assignee;
    if (fields.customerType) payload.ct = fields.customerType;
    return payload;
  }

  // 문자열 하나를 QR 코드 하나로 인코딩 시도 - 용량 초과 시 라이브러리가
  // 예외를 던지므로(overflow), 그걸 "이 텍스트는 한 장에 안 들어감" 신호로
  // 활용한다(회면 표시 전 사전 계산 없이 실패 여부로 바로 판단).
  function tryMakeQr(text) {
    try {
      const qr = qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      return qr;
    } catch (e) {
      return null;
    }
  }

  // JSON 문자열 하나를 QR 프레임 배열로 변환. 한 장에 들어가면 봉투 없이
  // 그대로(가장 흔한 케이스, 오버헤드 없음), 안 들어가면 최대 4장까지
  // {f,i,n,x,d} 봉투로 나눠 순서대로 재조립 가능하게 만든다. 4장으로도
  // 부족하면 null을 돌려줘서 호출부가 페이로드를 줄여 재시도하게 한다.
  function encodeQrFrames(jsonStr) {
    const single = tryMakeQr(jsonStr);
    if (single) return [single];

    const transferId = Math.random().toString(36).slice(2, 6);
    for (let n = 2; n <= 4; n++) {
      const chunkLen = Math.ceil(jsonStr.length / n);
      const chunks = [];
      for (let i = 0; i < n; i++) chunks.push(jsonStr.slice(i * chunkLen, (i + 1) * chunkLen));
      const frames = chunks.map((chunk, i) =>
        tryMakeQr(JSON.stringify({ f: 'wmb', i: i + 1, n, x: transferId, d: chunk }))
      );
      if (frames.every(Boolean)) return frames;
    }
    return null;
  }

  function drawQrToCanvas(canvas, qr) {
    const moduleCount = qr.getModuleCount();
    const quietModules = 4; // 스캐너가 QR 경계를 놓치지 않도록 여백(quiet zone) 확보
    const totalModules = moduleCount + quietModules * 2;
    const targetSize = 280;
    const cell = Math.max(1, Math.floor(targetSize / totalModules));
    const size = cell * totalModules;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < moduleCount; r++) {
      for (let c = 0; c < moduleCount; c++) {
        if (qr.isDark(r, c)) {
          ctx.fillRect((c + quietModules) * cell, (r + quietModules) * cell, cell, cell);
        }
      }
    }
  }

  const QR_FRAME_INTERVAL_MS = 700;

  function openQrShareModal(fields) {
    // removeExistingModal()은 id="modal-overlay"(뒤에 열려있는 업무 수정
    // 모달)만 지운다 - 이 QR 모달은 그 위에 쌓이는 별도 오버레이(id="qr-share-overlay")라
    // 서로 다른 id다. 예전엔 여기서 removeExistingModal()을 불렀는데, 그러면
    // 뒤의 업무 수정 모달이 저장 없이 통째로 사라지는 의도치 않은 동작이었고,
    // 정작 이 QR 모달 자신의 중복(빠르게 두 번 클릭해 인터벌 2개가 동시에
    // 도는 경우)은 못 막았다. 이 모달 자신의 id만 targeted로 정리한다.
    const existingQrOverlay = document.getElementById('qr-share-overlay');
    if (existingQrOverlay) existingQrOverlay.remove();

    const payload = buildQrTaskPayload(fields);
    let frames = encodeQrFrames(JSON.stringify(payload));

    // 메모가 아주 길어 4장으로도 안 들어가는 드문 경우 - 메모부터 줄여서
    // 한 번만 재시도(체크리스트를 자르면 항목이 통째로 사라져 더 헷갈리므로
    // 메모를 먼저 자름).
    if (!frames && payload.mm) {
      const trimmed = Object.assign({}, payload, { mm: payload.mm.slice(0, 200) + '…(생략됨)' });
      frames = encodeQrFrames(JSON.stringify(trimmed));
    }

    if (!frames) {
      showToast('이 업무는 QR로 공유하기엔 내용이 너무 많습니다. 메모나 체크리스트를 줄여서 다시 시도해주세요.');
      return;
    }

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'qr-share-overlay';
    overlay.innerHTML = `
      <div class="modal-box qr-share-box">
        ${modalHeaderHtml('📱', 'QR로 공유')}
        <p class="modal-hint">휴대폰 카메라로 QR을 스캔하세요. 읽기 전용이며, 휴대폰에서 본 내용은 PC로 반영되지 않습니다.</p>
        <div class="qr-share-canvas-wrap">
          <canvas id="qr-share-canvas"></canvas>
        </div>
        ${frames.length > 1 ? `<p class="qr-share-frame-indicator" id="qr-share-frame-indicator">1 / ${frames.length}</p>` : ''}
        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-primary" id="qr-share-close">닫기</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    const canvas = overlay.querySelector('#qr-share-canvas');
    const indicator = overlay.querySelector('#qr-share-frame-indicator');
    let frameIndex = 0;
    const renderFrame = () => {
      drawQrToCanvas(canvas, frames[frameIndex]);
      if (indicator) indicator.textContent = `${frameIndex + 1} / ${frames.length}`;
    };
    renderFrame();

    if (frames.length > 1) {
      const timer = setInterval(() => {
        // 별도 onclose 훅이 없어(05-modal-base.js), 모달이 DOM에서 사라졌는지를
        // 매 tick마다 직접 확인해서 정리한다(X버튼/Esc/배경 클릭 등 어떤
        // 경로로 닫혀도 동일하게 처리됨).
        if (!document.body.contains(overlay)) { clearInterval(timer); return; }
        frameIndex = (frameIndex + 1) % frames.length;
        renderFrame();
      }, QR_FRAME_INTERVAL_MS);
    }

    overlay.querySelector('#qr-share-close').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };
  }
