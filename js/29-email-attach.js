/* ======================================================================
 * 29-email-attach.js
 * "관련 링크" 옆 "📂 파일 선택" - 로컬 파일을 골라서(어떤 형식이든) 관련 링크
 * 칸에 파일명을 채우고, 내용을 읽을 수 있는 형식이면 AI 요약에도 반영한다.
 * 브라우저는 로컬 파일의 실제 경로(D:\...)를 절대 알려주지 않으므로(보안
 * 정책), 파일을 "링크"로 바꾸는 게 아니라 파일 내용을 직접 읽어서 모달에
 * 붙여두는 방식으로 구현함.
 *   - .eml/.msg: 메일 파싱(제목/보낸사람/날짜/본문 추출)
 *   - 텍스트류(.txt/.md/.csv/.json/.log 등): 그대로 텍스트 추출
 *   - .pdf: pdf.js로 텍스트 레이어 추출(스캔 이미지 PDF는 텍스트가 없어 추출 안 됨)
 *   - .docx: mammoth.js로 텍스트 추출 (구버전 .doc 바이너리 포맷은 미지원)
 *   - .xlsx/.xls: SheetJS(xlsx)로 시트를 CSV 형태 텍스트로 변환(최대 5개 시트)
 *   - 이미지(.png/.jpg 등): Ollama(비전 지원 모델일 때만)에 이미지로 함께 전달해 내용 인식
 *   - 그 외(.doc/.pptx 등 자동 추출 미지원 바이너리 문서): 파일명만 참고 정보로
 *     표시(오해 방지를 위해 "내용은 분석되지 않음"을 명시)
 * 위 pdf/docx/xlsx에서 추출된 텍스트는 이메일 본문과 마찬가지로 kind:'text'로
 * 합류되어, 27b-pii-guard.js의 개인정보 자동 마스킹이 그대로 적용된다.
 * ====================================================================== */

  // ── .eml 파싱 (자체 구현, 외부 라이브러리 불필요) ─────────────────────
  // 일반적인 형태(단일 파트 / multipart-alternative, quoted-printable·base64
  // 인코딩, MIME 인코딩된 제목)는 지원. 첨부파일이 포함된 복잡한 multipart나
  // 특수 인코딩까지 완벽하게 처리하진 못할 수 있음(그 경우에도 최대한 읽히는
  // 부분까지는 추출해서 보여줌).
  function parseHeaders(block) {
    const headers = {};
    const unfolded = block.replace(/\n[ \t]+/g, ' ');
    unfolded.split('\n').forEach(line => {
      const m = line.match(/^([\w-]+):\s*(.*)$/);
      if (m) headers[m[1].toLowerCase()] = decodeMimeWord(m[2]);
    });
    return headers;
  }

  function decodeMimeWord(str) {
    // "=?UTF-8?B?...?=" 형태로 인코딩된 제목/헤더(한글 제목 등) 디코딩
    return str.replace(/=\?([^?]+)\?([BbQq])\?([^?]*)\?=/g, (_, charset, enc, data) => {
      try {
        if (enc.toUpperCase() === 'B') {
          return decodeURIComponent(escape(atob(data)));
        }
        return decodeURIComponent(data.replace(/_/g, ' ').replace(/=([A-Fa-f0-9]{2})/g, (m, h) => '%' + h));
      } catch (e) {
        return data;
      }
    });
  }

  function decodeBody(body, cte) {
    cte = (cte || '').toLowerCase();
    if (cte.includes('base64')) {
      try { return decodeURIComponent(escape(atob(body.replace(/\s+/g, '')))); } catch (e) { return body; }
    }
    if (cte.includes('quoted-printable')) {
      // "=XX" 형태의 각 바이트를 문자로 바꾼 뒤, 그 바이트열을 UTF-8로 다시 해석해야
      // 한글 같은 멀티바이트 문자가 깨지지 않는다(예전엔 이 마지막 단계가 빠져있었음).
      const byteStr = body.replace(/=\n/g, '').replace(/=([A-Fa-f0-9]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
      try { return decodeURIComponent(escape(byteStr)); } catch (e) { return byteStr; }
    }
    return body;
  }

  function stripHtml(html) {
    return html
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // multipart 본문을 재귀적으로 훑어서 text/plain·text/html 리프 파트를 찾는다.
  // Outlook Web 등에서 저장한 .eml은 첨부파일/인라인 이미지가 하나도 없어도
  // multipart/mixed(또는 related) 안에 multipart/alternative가 한 번 더
  // 감싸인 구조로 저장되는 경우가 흔한데, 예전에는 최상위 1단계만 분리해서
  // 그런 메일은 본문 파트를 못 찾고 통째로 빈 문자열이 되는 문제가 있었음
  // (제목/발신자는 최상위 헤더라 정상 인식되고 본문만 비는 증상의 원인).
  // depth 제한은 손상된 .eml이 무한 재귀에 빠지지 않게 하기 위한 안전장치.
  function findMultipartTextParts(bodyBlock, boundary, depth) {
    let plainPart = null, htmlPart = null;
    if (depth > 5) return { plainPart, htmlPart };
    const parts = bodyBlock.split(`--${boundary}`).filter(p => p.trim() && !p.trim().startsWith('--'));
    for (const part of parts) {
      const partHeaderEnd = part.indexOf('\n\n');
      if (partHeaderEnd < 0) continue;
      const partHeaders = parseHeaders(part.slice(0, partHeaderEnd));
      const partBody = part.slice(partHeaderEnd + 2);
      const rawPartType = partHeaders['content-type'] || '';
      const partType = rawPartType.toLowerCase();

      if (partType.includes('multipart/')) {
        const nestedBoundaryMatch = rawPartType.match(/boundary="?([^";]+)"?/i);
        if (nestedBoundaryMatch) {
          const nested = findMultipartTextParts(partBody, nestedBoundaryMatch[1], depth + 1);
          if (nested.plainPart && !plainPart) plainPart = nested.plainPart;
          if (nested.htmlPart && !htmlPart) htmlPart = nested.htmlPart;
        }
        continue;
      }

      const decoded = decodeBody(partBody, partHeaders['content-transfer-encoding']);
      if (partType.includes('text/plain') && !plainPart) plainPart = decoded;
      else if (partType.includes('text/html') && !htmlPart) htmlPart = decoded;

      if (plainPart && htmlPart) break;
    }
    return { plainPart, htmlPart };
  }

  function parseEmlText(text) {
    const normalized = text.replace(/\r\n/g, '\n');
    const headerEndIdx = normalized.indexOf('\n\n');
    const headerBlock = headerEndIdx >= 0 ? normalized.slice(0, headerEndIdx) : normalized;
    const bodyBlock = headerEndIdx >= 0 ? normalized.slice(headerEndIdx + 2) : '';
    const headers = parseHeaders(headerBlock);
    const rawContentType = headers['content-type'] || '';
    const contentType = rawContentType.toLowerCase();

    let bodyText = '';
    // boundary 값은 대소문자를 구분하므로, 소문자로 바꾼 문자열이 아니라 원본
    // 대소문자 그대로인 content-type에서 추출해야 실제 본문의 "--BOUNDARY123"
    // 구분선과 정확히 일치해서 분리된다.
    const boundaryMatch = rawContentType.match(/boundary="?([^";]+)"?/i);
    if (boundaryMatch) {
      const boundary = boundaryMatch[1];
      const { plainPart, htmlPart } = findMultipartTextParts(bodyBlock, boundary, 0);
      bodyText = plainPart || (htmlPart ? stripHtml(htmlPart) : '');
    } else {
      const decoded = decodeBody(bodyBlock, headers['content-transfer-encoding']);
      bodyText = contentType.includes('text/html') ? stripHtml(decoded) : decoded;
    }

    return {
      subject: headers['subject'] || '',
      from: headers['from'] || '',
      to: headers['to'] || '',
      date: headers['date'] || '',
      // "<...>" 꺾쇠는 딥링크 조합 시 불필요해서 떼어낸다.
      messageId: (headers['message-id'] || '').replace(/^<|>$/g, ''),
      // Design Ref: docs/02-design/features/email-thread-link.design.md
      // 답장 메일은 in-reply-to에 "바로 위" 메일의 Message-ID를 담고,
      // references는 스레드 전체 이력(여러 개, 공백/개행으로 구분)을 담는다.
      inReplyTo: (headers['in-reply-to'] || '').replace(/^<|>$/g, '').trim(),
      references: (headers['references'] || '')
        .split(/\s+/)
        .map(s => s.replace(/^<|>$/g, '').trim())
        .filter(Boolean),
      body: bodyText.trim().slice(0, 6000) // 프롬프트 폭주 방지용 길이 제한
    };
  }

  // ── .msg 파싱 (자체 호스팅 라이브러리 필요) ────────────────────────
  // .msg는 Outlook 전용 이진 포맷이라 직접 구현이 비현실적. 필요할 때만
  // 불러온다(항상 로드하지 않음 - 평소엔 .eml만 쓰는 경우가 많아 불필요한
  // 로드를 피함). 2026-08-11: 외부 서버/API 연동 없이도 개인정보 유출
  // 이슈에서 자유로운 설계 원칙에 따라 jsDelivr CDN 대신 vendor/msgreader/에
  // 자체 호스팅(esm.sh 번들 결과물을 완전히 로컬화 - node 빌트인/iconv-lite
  // 등 의존성까지 전부 상대경로로 내려받음, docs/security-review-for-security-team.md
  // §4.3 참고). import()는 이 스크립트 파일(js/29-email-attach.js) 기준
  // 상대경로로 해석된다.
  let msgReaderModulePromise = null;
  function loadMsgReaderLib() {
    if (!msgReaderModulePromise) {
      msgReaderModulePromise = import('../vendor/msgreader/msgreader.bundle.mjs');
    }
    return msgReaderModulePromise;
  }

  // 번들 변환 과정에서 default export가 한 겹 더 감싸지는("default의
  // default") 경우가 실제로 있어서("MsgReader is not a constructor" 오류의
  // 원인이었음), 후보들을 순서대로 확인해서 진짜 생성자 함수(class)를 찾아낸다.
  function resolveMsgReaderCtor(mod) {
    const candidates = [
      mod && mod.default,
      mod && mod.default && mod.default.default,
      mod && mod.MsgReader,
      mod
    ];
    for (const c of candidates) {
      if (typeof c === 'function') return c;
    }
    throw new Error('MsgReader 생성자를 찾을 수 없습니다 (라이브러리 형식이 예상과 다름)');
  }

  async function parseMsgArrayBuffer(arrayBuffer) {
    const mod = await loadMsgReaderLib();
    const MsgReader = resolveMsgReaderCtor(mod);
    const reader = new MsgReader(new Uint8Array(arrayBuffer));
    const info = reader.getFileData();
    return {
      subject: info.subject || '',
      // 이름만 쓰면 뒤에서 extractEmailAddress()가 "@"를 못 찾아 사내/사외고객
      // 자동 분류(classifyCustomerType)가 항상 '사외고객'으로 떨어지는 문제가
      // 있었음(2026-08-04) - 이름과 이메일이 둘 다 있으면 표준 "이름 <이메일>"
      // 형태로 합쳐서 이메일 주소를 보존한다.
      from: (info.senderName && info.senderEmail) ? `${info.senderName} <${info.senderEmail}>` : (info.senderName || info.senderEmail || ''),
      to: (info.recipients || []).map(r => r.name || r.email).join(', '),
      date: info.creationTime || info.messageDeliveryTime || '',
      // .msg는 라이브러리/버전에 따라 인터넷 메시지 ID를 아예 안 줄 수도 있음(있으면만 사용).
      messageId: (info.internetMessageId || info.messageId || '').replace(/^<|>$/g, ''),
      // Design Ref: docs/02-design/features/email-thread-link.design.md — best-effort.
      // msgreader가 이 필드들을 안 주는 버전/메일도 많아, 있으면만 쓰고 없으면
      // 빈 값으로 조용히 폴백한다(FR-05 — 스레드 연결 실패가 등록 자체를 막지 않음).
      inReplyTo: (info.inReplyTo || info.inReplyToId || '').replace(/^<|>$/g, '').trim(),
      references: typeof info.references === 'string'
        ? info.references.split(/\s+/).map(s => s.replace(/^<|>$/g, '').trim()).filter(Boolean)
        : [],
      body: (info.body || '').trim().slice(0, 6000)
    };
  }

  // ── .pdf 텍스트 추출 (pdf.js) ──────────────────────────────────────
  // 텍스트 레이어가 있는 일반 PDF만 추출 가능. 스캔한 종이를 이미지로 저장한
  // PDF는 텍스트 레이어가 없어서 빈 결과가 나올 수 있다(OCR은 하지 않음).
  let pdfjsModulePromise = null;
  function loadPdfJs() {
    if (!pdfjsModulePromise) {
      // 2026-08-11: jsDelivr CDN 대신 vendor/pdfjs-dist/에 자체 호스팅(외부
      // 서버/API 연동 제거 원칙, docs/security-review-for-security-team.md
      // §4.3 참고). workerSrc는 pdf.js 내부에서 new URL(workerSrc,
      // window.location)로 해석되므로(=import()와 달리 "이 스크립트 파일" 기준이
      // 아니라 "현재 문서" 기준) local.html/server.html이 있는 저장소 루트
      // 기준 상대경로를 쓴다.
      pdfjsModulePromise = import('../vendor/pdfjs-dist/pdf.min.mjs').then(mod => {
        const pdfjsLib = mod && mod.default ? mod.default : mod;
        pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs-dist/pdf.worker.min.mjs';
        return pdfjsLib;
      });
    }
    return pdfjsModulePromise;
  }

  async function extractPdfText(file) {
    const pdfjsLib = await loadPdfJs();
    const buf = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
    let text = '';
    const maxPages = Math.min(pdf.numPages, 15); // 프롬프트 폭주 방지(최대 15페이지)
    for (let i = 1; i <= maxPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      text += content.items.map(it => it.str).join(' ') + '\n';
      if (text.length > 8000) break;
    }
    return text.trim().slice(0, 8000);
  }

  // ── .docx 텍스트 추출 (mammoth.js) ─────────────────────────────────
  // 구버전 바이너리 .doc(97-2003)은 mammoth가 지원하지 않아 대상에서 제외됨.
  let mammothModulePromise = null;
  function loadMammoth() {
    if (!mammothModulePromise) {
      // 2026-08-11: jsDelivr의 ESM 자동 변환 빌드 대신, mammoth가 공식
      // 배포하는 UMD 브라우저 번들(vendor/mammoth/mammoth.browser.min.js)을
      // 자체 호스팅한다(외부 서버/API 연동 제거 원칙,
      // docs/security-review-for-security-team.md §4.3 참고). 이 번들은
      // export 없이 "window.mammoth = ..." 부수효과만 있으므로, import()
      // 자체의 반환값이 아니라 로드가 끝난 뒤 window.mammoth를 읽어야 한다.
      mammothModulePromise = import('../vendor/mammoth/mammoth.browser.min.js').then(() => window.mammoth);
    }
    return mammothModulePromise;
  }

  // 만약을 대비해(향후 다른 빌드로 교체 등) default export가 한 겹 더
  // 감싸지는 경우까지 포함해서, extractRawText 함수를 가진 진짜 모듈
  // 객체를 후보들 중에서 찾아낸다.
  function resolveMammothModule(mod) {
    const candidates = [mod && mod.default, mod];
    for (const c of candidates) {
      if (c && typeof c.extractRawText === 'function') return c;
    }
    throw new Error('mammoth 모듈을 찾을 수 없습니다 (라이브러리 형식이 예상과 다름)');
  }

  async function extractDocxText(file) {
    const mod = await loadMammoth();
    const mammoth = resolveMammothModule(mod);
    const buf = await file.arrayBuffer();
    const result = await mammoth.extractRawText({ arrayBuffer: buf });
    return (result.value || '').trim().slice(0, 8000);
  }

  // ── .xlsx/.xls 텍스트 추출 (SheetJS) ───────────────────────────────
  let xlsxModulePromise = null;
  function loadXlsxLib() {
    if (!xlsxModulePromise) {
      // 2026-08-11: jsDelivr CDN 대신 vendor/xlsx/에 자체 호스팅(외부 서버/API
      // 연동 제거 원칙, docs/security-review-for-security-team.md §4.3 참고).
      xlsxModulePromise = import('../vendor/xlsx/xlsx.esm.js');
    }
    return xlsxModulePromise;
  }

  async function extractXlsxText(file) {
    const mod = await loadXlsxLib();
    const XLSX = mod && mod.default && mod.default.utils ? mod.default : mod;
    const buf = await file.arrayBuffer();
    const workbook = XLSX.read(buf, { type: 'array' });
    let text = '';
    // 시트가 너무 많으면 프롬프트가 과도하게 커지므로 최대 5개까지만 반영
    workbook.SheetNames.slice(0, 5).forEach(sheetName => {
      const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName]);
      text += `[시트: ${sheetName}]\n${csv}\n\n`;
    });
    return text.trim().slice(0, 8000);
  }

  // ── 공용 UI: "관련 링크" 옆 "📂 파일 선택" 버튼 + 상태 표시 ───────────
  // linkInputId: 같은 필드그룹 안에 있는 관련 링크 <input>의 id
  // 버튼/안내문을 분리해서, "🤖 AI 요약" 버튼(28-ai-summary.js)과 한 줄에
  // 나란히 배치할 수 있게 함(linkToolsWidgetHtml에서 조합해서 씀).
  function fileAttachButtonHtml(linkInputId) {
    return `<button type="button" class="btn-secondary btn-sm file-attach-btn" data-link-id="${linkInputId}">📂 파일 선택</button>
      <input type="file" class="file-attach-input hidden" data-link-id="${linkInputId}">`;
  }
  function fileAttachHintHtml(linkInputId) {
    return `
      <span class="file-attach-hint">메일, 문서, 이미지를 여기에 끌어다 놓고, "https://.. 또는 D:\\폴더\\파일.xlsx" 형식으로 등록하면 워크카드에 링크가 생성됩니다.</span>
      <div class="file-attach-status hidden" id="${linkInputId}-attach-status"></div>
    `;
  }

  // "📂 파일 선택" + "🤖 AI 요약" 버튼을 한 줄에 나란히 배치하고, 각 버튼의
  // 안내문은 그 아래 줄에 표시. 관련 링크 필드마다 이 하나만 호출하면 됨.
  function linkToolsWidgetHtml(linkInputId) {
    return `
      <div class="link-tools-row">
        ${fileAttachButtonHtml(linkInputId)}
        ${aiSummarizeButtonHtml()}
      </div>
      ${fileAttachHintHtml(linkInputId)}
      ${aiSummarizeHintHtml()}
    `;
  }

  // 텍스트로 바로 읽어도 되는(=이진 파싱이 필요 없는) 확장자들.
  // MIME 타입이 브라우저마다 비어있게 나올 수 있어 확장자로도 함께 판단한다.
  const TEXT_READABLE_EXT = /\.(txt|md|markdown|csv|tsv|json|log|ini|yaml|yml|xml)$/i;

  // overlay 안의 모든 "📂 파일 선택" 버튼 + 드래그앤드롭 영역에 동작을 연결.
  // 각 모달 오픈 함수에서 한 번만 호출하면 됨.
  function attachFileAttachHandlers(overlay) {
    overlay.querySelectorAll('.file-attach-btn').forEach(btn => {
      const linkId = btn.dataset.linkId;
      const fileInput = overlay.querySelector(`.file-attach-input[data-link-id="${linkId}"]`);
      if (!fileInput) return;

      // File System Access API를 지원하는 브라우저(Chrome/Edge)에서는
      // showOpenFilePicker()로 선택하면 "핸들"을 얻을 수 있어서, 나중에
      // 카드를 다시 열었을 때도 재첨부 없이 그 파일을 다시 열어볼 수 있다.
      // 미지원 브라우저(Firefox 등)에서는 기존 <input type=file> 방식으로
      // 자동 폴백한다(이 경우는 지금 이 세션 안에서만 열어볼 수 있음).
      btn.addEventListener('click', async () => {
        if (window.showOpenFilePicker) {
          try {
            const [handle] = await window.showOpenFilePicker({ multiple: false });
            await attachFileFromHandle(overlay, linkId, handle);
            return;
          } catch (e) {
            if (e && e.name === 'AbortError') return; // 사용자가 선택창을 취소함
            // 그 외 오류(권한 등)는 기존 방식으로 폴백
          }
        }
        fileInput.click();
      });
      fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        if (file) {
          const linkInput = overlay.querySelector(`#${linkId}`);
          if (linkInput) linkInput.value = file.name;
          processAttachedFile(overlay, linkId, file);
        }
      });

      // 관련 링크 입력칸 + 첨부 버튼이 있는 field-group 전체를 드롭 영역으로 사용
      const fieldGroup = btn.closest('.field-group');
      if (fieldGroup) {
        fieldGroup.addEventListener('dragover', (e) => {
          e.preventDefault();
          fieldGroup.classList.add('file-drop-hover');
        });
        fieldGroup.addEventListener('dragleave', () => fieldGroup.classList.remove('file-drop-hover'));
        fieldGroup.addEventListener('drop', async (e) => {
          e.preventDefault();
          fieldGroup.classList.remove('file-drop-hover');

          // 드래그앤드롭도 Chrome/Edge에서는 getAsFileSystemHandle()로 핸들을
          // 얻을 수 있다(지원 브라우저에 한함). 얻지 못하면 일반 File로 폴백.
          const dtItems = e.dataTransfer.items;
          if (dtItems && dtItems.length && typeof dtItems[0].getAsFileSystemHandle === 'function') {
            try {
              const handle = await dtItems[0].getAsFileSystemHandle();
              if (handle && handle.kind === 'file') {
                await attachFileFromHandle(overlay, linkId, handle);
                return;
              }
            } catch (err) { /* 폴백으로 진행 */ }
          }

          const file = e.dataTransfer.files && e.dataTransfer.files[0];
          if (!file) return;

          // 브라우저는 보안 정책상 로컬 파일의 실제 경로(D:\...)를 절대 알려주지
          // 않으므로 진짜 경로 링크는 만들 수 없다. 최소한 파일명이라도 "관련
          // 링크" 칸에 채워 넣어서 뭘 참조하는지 눈에 보이게 한다.
          const linkInput = overlay.querySelector(`#${linkId}`);
          if (linkInput) linkInput.value = file.name;
          processAttachedFile(overlay, linkId, file);
        });
      }

      // "관련 링크" 입력칸 더블클릭 -> URL이면 새 탭으로, 첨부/연결된 파일이면
      // 그 파일을 새 탭에서 열어준다(자세한 조건은 attachLinkOpenHandler 참고).
      attachLinkOpenHandler(overlay, linkId);
    });
  }

  // showOpenFilePicker/드래그앤드롭으로 얻은 FileSystemFileHandle을 첨부 처리.
  // 핸들을 IndexedDB에 저장해서 "재연결(나중에 다시 열기)"이 가능하게 한다.
  async function attachFileFromHandle(overlay, linkId, handle) {
    try {
      const perm = await handle.requestPermission({ mode: 'read' });
      if (perm !== 'granted') { showToast('파일 접근 권한이 허용되지 않았습니다.'); return; }
    } catch (e) {
      // requestPermission이 없는 구형 구현체 등 - 권한 확인 없이 진행 시도
    }
    const file = await handle.getFile();
    const linkInput = overlay.querySelector(`#${linkId}`);
    if (linkInput) linkInput.value = file.name;

    // 이 필드에 이미 연결되어 있던 핸들이 있으면 정리하고 새 키를 발급한다.
    await clearAttachmentHandle(overlay);
    const key = generateAttachHandleKey();
    await saveAttachFileHandle(key, handle);
    await processAttachedFile(overlay, linkId, file, key);
  }

  // 지금 이 필드에 연결되어 있던 핸들이 있으면 IndexedDB에서 삭제(정리).
  // 새 파일로 교체하거나 "제거" 버튼을 눌렀을 때 orphan 핸들이 남지 않도록 함.
  async function clearAttachmentHandle(overlay) {
    const prev = overlay._attachedFile;
    if (prev && prev.fileHandleKey) {
      await deleteAttachFileHandle(prev.fileHandleKey);
    }
  }

  // 저장된 업무/요청 카드에 fileHandleKey가 남아있으면(예전에 핸들 방식으로
  // 첨부한 적이 있으면), 모달을 열 때 바로 파일 내용을 다시 읽지는 않고
  // "연결되어 있다"는 상태만 표시해둔다. 실제로 파일을 다시 읽는 시점(권한
  // 재확인이 필요할 수 있는 시점)은 더블클릭하거나 AI 요약을 누르는 순간으로
  // 미룬다 - 브라우저가 사용자 동작(click) 없이 파일 접근 권한을 다시 묻는
  // 것을 허용하지 않는 경우가 많기 때문이다.
  function loadLinkedAttachmentIfAny(overlay, linkId, item) {
    if (!item || !item.fileHandleKey) return;
    overlay._attachedFile = { kind: 'linked', fileName: item.link || '', fileHandleKey: item.fileHandleKey, needsHandleLoad: true };
    renderLinkedStatus(overlay, linkId, overlay._attachedFile);
  }

  // "🔗 연결됨(아직 내용을 다시 읽지 않은 상태)" 상태줄을 그린다.
  function renderLinkedStatus(overlay, linkId, attached) {
    const statusEl = overlay.querySelector(`#${linkId}-attach-status`);
    if (!statusEl) return;
    statusEl.classList.remove('hidden', 'file-attach-error');
    statusEl.innerHTML = `🔗 <strong>${escapeHtml(attached.fileName || '')}</strong> 연결됨 (더블클릭하면 열립니다 · 최초 1회 권한 확인이 필요할 수 있습니다) <button type="button" class="file-attach-remove" data-link-id="${linkId}">연결 해제</button>`;
    const removeBtn = statusEl.querySelector('.file-attach-remove');
    if (removeBtn) {
      removeBtn.onclick = async () => {
        await clearAttachmentHandle(overlay);
        delete overlay._attachedFile;
        statusEl.classList.add('hidden');
        statusEl.innerHTML = '';
      };
    }
  }

  // "관련 링크" 칸을 더블클릭했을 때 실제로 무언가를 열어주는 함수.
  //  1) http(s):// URL -> 새 탭에서 그대로 연다.
  //  2) 지금 세션에서 방금 첨부한 파일(브라우저 메모리에 실제 데이터가 남아
  //     있음)이거나, 예전에 핸들로 연결해둔 파일(needsHandleLoad)이면 ->
  //     실제 파일을 새 탭에서 열어준다(이미지/PDF/텍스트는 미리보기, 그 외는
  //     다운로드). 핸들 연결분은 이 시점(더블클릭=사용자 동작)에 권한을
  //     재확인/재요청한다.
  //  3) 로컬 경로(D:\...)나 사내 공유 경로(\\서버\...)로 보이는 텍스트인데
  //     열 수 있는 파일/핸들이 없으면 -> 브라우저 보안 정책상 파일시스템에
  //     절대 접근할 수 없으므로, 그 이유를 안내한다.
  function attachLinkOpenHandler(overlay, linkId) {
    const linkInput = overlay.querySelector(`#${linkId}`);
    if (!linkInput) return;
    linkInput.addEventListener('dblclick', async () => {
      const value = (linkInput.value || '').trim();
      if (!value) { showToast('열어볼 관련 링크가 없습니다.'); return; }

      const info = classifyLink(value);

      if (info && info.type === 'public') {
        window.open(value, '_blank', 'noopener');
        return;
      }

      let attached = overlay._attachedFile;
      if (attached && attached.needsHandleLoad) {
        attached = await resolveAttachedFile(overlay, linkId);
      }

      if (attached && attached.rawFile && attached.fileName === value) {
        const blobUrl = URL.createObjectURL(attached.rawFile);
        window.open(blobUrl, '_blank', 'noopener');
        // 새 탭이 로드할 시간을 준 뒤 메모리에서 해제(메모리 누수 방지)
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        return;
      }

      if (info && (info.type === 'local' || info.type === 'authwall')) {
        alert(
          '브라우저 보안 정책상 이 경로의 파일을 자동으로 열 수 없습니다.\n' +
          '(웹 브라우저는 어떤 사이트에서도 로컬/공유 폴더에 직접 접근할 수 없도록 막혀 있습니다.)\n\n' +
          '"📂 파일 선택"으로 이 파일을 다시 첨부하면, Chrome/Edge에서는 나중에도 다시 열어볼 수 있도록 연결해둘 수 있습니다.'
        );
        return;
      }

      showToast('URL 또는 첨부/연결된 파일이 아니어서 자동으로 열 수 없습니다.');
    });
  }

  // needsHandleLoad 상태(핸들만 연결되어 있고 아직 실제 파일 내용을 읽지 않은
  // 상태)인 첨부를, IndexedDB에서 핸들을 꺼내와 권한을 확인한 뒤 실제로 읽어서
  // 완전한 attached 객체(kind/body/rawFile 등)로 되돌려준다. 반드시 사용자
  // 동작(더블클릭, AI 요약 버튼 클릭 등) 안에서 호출해야 한다 - 브라우저가
  // 권한 재요청 프롬프트를 그런 동작 없이는 띄워주지 않는 경우가 많다.
  async function resolveAttachedFile(overlay, linkId) {
    const attached = overlay._attachedFile;
    if (!attached || !attached.needsHandleLoad) return attached;

    const statusEl = overlay.querySelector(`#${linkId}-attach-status`);
    if (statusEl) statusEl.textContent = `⏳ ${attached.fileName} 불러오는 중...`;

    const handle = await loadAttachFileHandle(attached.fileHandleKey);
    if (!handle) {
      showToast('연결 정보를 찾을 수 없습니다. 파일을 다시 첨부해주세요.');
      if (statusEl) {
        statusEl.classList.add('file-attach-error');
        statusEl.textContent = `⚠️ ${attached.fileName} 연결 정보를 찾을 수 없습니다. 다시 첨부해주세요.`;
      }
      return null;
    }

    let perm;
    try {
      perm = await handle.queryPermission({ mode: 'read' });
      if (perm !== 'granted') perm = await handle.requestPermission({ mode: 'read' });
    } catch (e) {
      perm = 'denied';
    }
    if (perm !== 'granted') {
      showToast('파일 접근 권한이 거부되었습니다.');
      renderLinkedStatus(overlay, linkId, attached); // 상태줄을 "연결됨" 표시로 되돌림
      return null;
    }

    try {
      const file = await handle.getFile();
      const rebuilt = await buildAttachedFromFile(file);
      rebuilt.fileHandleKey = attached.fileHandleKey;
      overlay._attachedFile = rebuilt;
      renderAttachStatus(overlay, linkId, rebuilt);
      return rebuilt;
    } catch (e) {
      showToast('연결된 파일을 여는 중 오류가 발생했습니다. 파일이 이동/삭제되었을 수 있습니다.');
      return null;
    }
  }

  async function processAttachedFile(overlay, linkId, file, handleKey) {
    const statusEl = overlay.querySelector(`#${linkId}-attach-status`);
    if (statusEl) {
      statusEl.classList.remove('hidden', 'file-attach-error');
      statusEl.textContent = `⏳ ${file.name} 읽는 중...`;
    }
    try {
      const attached = await buildAttachedFromFile(file);
      attached.fileHandleKey = handleKey || null;
      overlay._attachedFile = attached;
      renderAttachStatus(overlay, linkId, attached);

      // .eml/.msg를 첨부하면(파일 선택 또는 관련 링크 칸으로 드롭), 지금까지는
      // AI 요약을 눌러야만 메일 내용이 반영되고 "상세 메모" 칸 자체는 비어있는
      // 상태로 남아있었다. 웹메일에서 직접 드래그하는 경우(handleEmailDrop)와
      // 동작을 맞춰서, 메모 칸이 비어있으면(사용자가 이미 입력해둔 내용을
      // 덮어쓰지 않도록) 메일 내용을 자동으로 채워 넣는다.
      let filledNotes = false;
      if (attached.kind === 'email') {
        const notesEl = overlay.querySelector('.notes-section textarea');
        if (notesEl && !notesEl.value.trim()) {
          notesEl.value = formatEmailContentForNotes(attached);
          autoResizeTextarea(notesEl);
          filledNotes = true;
          // AI 요약(28-ai-summary.js collectModalFieldsAsText)이 "상세 메모" 필드와
          // 첨부 메일 본문을 각각 프롬프트에 넣다 보니, 방금 메모에 채워 넣은
          // 본문과 아래에서 또 넣는 첨부 본문이 중복 전송되는 문제가 있었다. 여기서
          // 실제로 채워 넣은 본문(sanitizePlainText + summarizeEmailBodyByRules를
          // 거친 값)과 정확히 같은 문자열을 저장해야 아래 includes() 비교가 맞는다.
          // attached.body 원문(sanitizePlainText만 적용한 값)을 그대로 저장하면
          // formatEmailContentForNotes가 인사말/서명/인용문을 제거하고 20줄로
          // 잘라낸 뒤의 문자열과 달라져서, 인사말이나 서명이 있는 대부분의 메일에서
          // 중복 판정이 조용히 실패해 본문이 다시 두 번(요약본+원문) 전송된다.
          attached.notesAutoFilledBody = summarizeEmailBodyByRules(sanitizePlainText(attached.body));
        }
      }

      showToast(attached.kind === 'unsupported'
        ? `${attached.fileName} 파일명이 첨부되었습니다. 이 형식은 내용 자동 분석은 지원하지 않습니다.`
        : filledNotes
          ? `${attached.fileName} 메일 내용이 상세 메모에 반영되었습니다.`
          : `${attached.fileName} 첨부 완료 - AI 요약에 반영됩니다.`);
    } catch (e) {
      console.error('첨부 파일 읽기 실패:', e);
      const detail = (e && e.message) ? e.message : String(e);
      if (statusEl) {
        statusEl.classList.add('file-attach-error');
        statusEl.textContent = `⚠️ ${file.name} 읽기 실패: ${detail}`;
      }
      showToast('파일을 읽는 중 오류가 발생했습니다. 아래 첨부 상태에 표시된 상세 내용을 확인해주세요.');
    }
  }

  // File 객체를 읽어서 종류별로 파싱/추출한 뒤, 공통 메타정보(원본 File 참조,
  // 용량, 최종 수정일)까지 채운 attached 객체를 만들어서 반환한다. DOM을
  // 건드리지 않는 순수 처리 함수라서, 최초 첨부(processAttachedFile)와 나중에
  // 연결된 핸들을 다시 읽는 경우(resolveAttachedFile) 양쪽에서 재사용한다.
  async function buildAttachedFromFile(file) {
    const name = file.name || '';
    let attached;

    if (/\.msg$/i.test(name)) {
      const buf = await file.arrayBuffer();
      attached = { kind: 'email', fileName: name, ...(await parseMsgArrayBuffer(buf)) };
    } else if (/\.eml$/i.test(name)) {
      const text = await file.text();
      attached = { kind: 'email', fileName: name, ...parseEmlText(text) };
    } else if (/\.pdf$/i.test(name)) {
      const extracted = await extractPdfText(file);
      attached = extracted
        ? { kind: 'text', fileName: name, body: extracted }
        : { kind: 'unsupported', fileName: name, note: '텍스트 레이어가 없는 PDF로 보입니다(스캔 이미지 PDF 등). 내용을 추출하지 못했습니다.' };
    } else if (/\.docx$/i.test(name)) {
      const extracted = await extractDocxText(file);
      attached = { kind: 'text', fileName: name, body: extracted || '(추출된 텍스트가 없습니다)' };
    } else if (/\.(xlsx|xls)$/i.test(name)) {
      const extracted = await extractXlsxText(file);
      attached = { kind: 'text', fileName: name, body: extracted || '(추출된 데이터가 없습니다)' };
    } else if (file.type.startsWith('image/')) {
      const base64 = await fileToBase64(file);
      // 이미지는 텍스트 정규식(27b-pii-guard.js)으로 개인정보를 스캔할 수 없다.
      // 사용자가 아래 상태 표시줄에서 체크박스로 직접 "개인정보 없음"을
      // 확인하기 전까지는 piiConfirmed=false로 두어, AI 요약 전송에서
      // 이미지가 자동 제외되도록 한다(28-ai-summary.js 참고).
      attached = { kind: 'image', fileName: name, mimeType: file.type || 'image/png', base64, piiConfirmed: false };
    } else if (file.type.startsWith('text/') || TEXT_READABLE_EXT.test(name)) {
      const text = await file.text();
      attached = { kind: 'text', fileName: name, body: text.trim().slice(0, 6000) };
    } else {
      // pdf/docx/xlsx/pptx 등 이진 문서 형식은 자동 텍스트 추출을 지원하지
      // 않는다. 파일명만 참고 정보로 남기고, AI에게는 "내용은 분석되지
      // 않았다"는 점을 분명히 알린다(오해로 잘못된 요약을 만들지 않도록).
      attached = { kind: 'unsupported', fileName: name };
    }

    // 종류와 무관하게 공통으로 남기는 메타정보:
    //  - rawFile: 더블클릭으로 "열기"를 지원하기 위해 원본 File 객체 자체를
    //    보관(이 모달이 열려있는 동안만 브라우저 메모리에 유지됨. 저장된
    //    JSON에는 포함되지 않으므로 나중에 다시 열었을 땐 사라져 있음).
    //  - fileSize/fileModifiedAt: 실제 폴더 경로는 브라우저가 절대 알려주지
    //    않으므로(보안 정책), 그 대신 "이 파일이 맞는지" 확인할 수 있는
    //    최소한의 단서로 용량과 최종 수정일을 보여준다.
    attached.rawFile = file;
    attached.fileSize = file.size;
    attached.fileModifiedAt = file.lastModified;
    return attached;
  }

  // attached 객체를 기준으로 첨부 상태줄(statusEl)의 HTML을 다시 그린다.
  // "제거" 버튼은 연결된 핸들이 있으면 IndexedDB에서도 함께 정리한다.
  function renderAttachStatus(overlay, linkId, attached) {
    const statusEl = overlay.querySelector(`#${linkId}-attach-status`);
    if (!statusEl) return;
    statusEl.classList.remove('hidden', 'file-attach-error');

    const label = attached.kind === 'email'
      ? `${attached.subject ? escapeHtml(attached.subject) : '제목 없음'}`
      : attached.kind === 'image' ? '이미지 - 아래 확인 체크 시에만 AI 요약에 전송됨'
      : attached.kind === 'text' ? '텍스트 내용 추출됨 - AI 요약에 반영됩니다 (개인정보는 자동 마스킹)'
      : (attached.note || '내용 자동 추출 미지원 형식 (파일명만 참고됨)');
    // 이미지는 정규식으로 개인정보를 걸러낼 수 없으므로, 체크박스로 사용자의
    // 명시적 확인을 받아야만 AI 요약 전송 대상에 포함시킨다(기본값: 미확인).
    const piiCheckHtml = attached.kind === 'image'
      ? `<label class="file-attach-pii-confirm">
           <input type="checkbox" class="file-attach-pii-checkbox" data-link-id="${linkId}" ${attached.piiConfirmed ? 'checked' : ''}>
           이 이미지에 개인정보(주민번호·카드번호·계좌번호 등)가 없음을 확인했습니다
         </label>`
      : '';
    // 실제 폴더 경로는 브라우저 보안 정책상 표시가 불가능하므로, 용량/수정일과
    // "관련 링크 칸을 더블클릭하면 열립니다" 안내로 대신한다. 핸들로 연결된
    // 파일이면(Chrome/Edge) 나중에도 다시 열어볼 수 있다는 것도 함께 안내한다.
    const sizeLabel = formatFileSize(attached.fileSize);
    const modifiedLabel = attached.fileModifiedAt ? formatFileDate(attached.fileModifiedAt) : '';
    const reconnectNote = attached.fileHandleKey
      ? '이 브라우저에 연결되어 있어 저장 후 다시 열어도 더블클릭으로 열 수 있습니다'
      : '지금 세션에서만 더블클릭으로 열 수 있습니다(재접속 시에는 재첨부 필요)';
    const metaHtml = `<div class="file-attach-meta">${sizeLabel}${modifiedLabel ? ` · 수정일 ${modifiedLabel}` : ''} · ${reconnectNote} (실제 폴더 경로는 브라우저 보안 정책상 표시할 수 없습니다)</div>`;

    statusEl.innerHTML = `📎 <strong>${escapeHtml(attached.fileName)}</strong> 첨부됨 (${label}) <button type="button" class="file-attach-remove" data-link-id="${linkId}">제거</button>${piiCheckHtml}${metaHtml}`;
    const removeBtn = statusEl.querySelector('.file-attach-remove');
    if (removeBtn) {
      removeBtn.onclick = async () => {
        await clearAttachmentHandle(overlay);
        delete overlay._attachedFile;
        statusEl.classList.add('hidden');
        statusEl.innerHTML = '';
      };
    }
    const piiCheckbox = statusEl.querySelector('.file-attach-pii-checkbox');
    if (piiCheckbox) {
      piiCheckbox.onchange = () => {
        if (overlay._attachedFile) overlay._attachedFile.piiConfirmed = piiCheckbox.checked;
      };
    }
  }

  // overlay 안에 "관련 링크" 필드가 정확히 1개라는 전제(현재 모든 모달이 그러함) 하에,
  // 그 필드의 linkId를 찾아준다. attachAiSummarizeButtons처럼 linkId를 직접
  // 모르는 곳에서 resolveAttachedFile을 호출할 때 사용.
  function findAttachmentLinkId(overlay) {
    const input = overlay.querySelector('.file-attach-input');
    return input ? input.dataset.linkId : null;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(reader.error || new Error('파일을 읽지 못했습니다.'));
      reader.readAsDataURL(file);
    });
  }

  // 실제 폴더 경로 대신 보여줄 최소한의 단서(용량/수정일) 포맷팅
  function formatFileSize(bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
  }

  function formatFileDate(timestampMs) {
    if (!timestampMs) return '';
    try {
      return new Date(timestampMs).toLocaleString('ko-KR', {
        year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
      });
    } catch (e) {
      return '';
    }
  }

  /* ────────────────────────────────────────────────────────────────────
   * 메일 드래그 앤 드롭 - 아웃룩(또는 다른 메일 클라이언트/웹메일)에서 메일을
   * 화면 아무 곳에나 끌어다 놓으면, 새 Work Board 업무 등록 모달을 업무명(메일
   * 제목)과 상세 메모(보낸사람/받은일시/본문)가 채워진 상태로 즉시 연다.
   *  - 파일로 드롭되는 경우(.eml/.msg, 예: Outlook 데스크톱 앱에서 메일을 끌어다
   *    놓으면 브라우저에 임시 .msg 파일로 전달됨): 위에 이미 구현되어 있는
   *    parseEmlText/parseMsgArrayBuffer를 그대로 재사용해서 제목/발신자/일시/
   *    본문을 정확히 추출한다.
   *  - 파일이 아니라 메일 "내용"이 텍스트/HTML로 드롭되는 경우(웹메일에서 메일
   *    본문을 직접 끌어오는 경우 등): 헤더 정보가 따로 없으므로 본문만 채우고
   *    제목은 비워둔 채로 모달을 연다.
   * ──────────────────────────────────────────────────────────────────── */

  let emailDropDepth = 0;
  let emailDropOverlayEl = null;

  function getEmailDropOverlay() {
    if (emailDropOverlayEl) return emailDropOverlayEl;
    const el = document.createElement('div');
    el.id = 'email-drop-overlay';
    el.className = 'email-drop-overlay hidden';
    el.innerHTML = `<div class="email-drop-box">📧 이곳에 메일을 놓으면 새 업무 카드가 생성됩니다</div>`;
    document.body.appendChild(el);
    emailDropOverlayEl = el;
    return el;
  }

  // 우리 앱 내부의 카드 드래그(컬럼 간 이동)는 dataTransfer에 'text/plain'만
  // 담아서 쓰고 있으므로, 그와 구분하기 위해 파일이 있거나 'text/html' 타입이
  // 있을 때만 "외부(메일 등)에서 온 드래그"로 간주한다. 이렇게 하면 기존
  // 카드 드래그 앤 드롭 기능과 전혀 충돌하지 않는다.
  // dataTransfer(HTML/우리 앱의 <a href> 등)에 실제 메일 "딥링크"가 함께
  // 실려오는 경우가 있다 - 대표적으로 웹메일(Outlook Web 등)에서 메일 항목을
  // 브라우저 밖 다른 창/영역으로 끌 때, text/uri-list 또는 text/html 안의
  // <a href="..."> 로 그 메일의 실제 URL이 함께 전달된다. 있으면 우선
  // 사용하고, 없으면 아래에서 .eml Message-ID 기반 outlook: 링크로 보완한다.
  // 반드시 'drop' 이벤트 처리 동기 구간(await 이전)에서 호출해야 한다 -
  // dataTransfer는 이벤트 핸들러 실행이 끝나면(비동기 대기 이후) 브라우저가
  // 접근을 막아버릴 수 있기 때문.
  function extractMailDeepLink(dataTransfer) {
    try {
      const uriList = dataTransfer.getData('text/uri-list');
      if (uriList) {
        const firstUri = uriList.split('\n').map(s => s.trim()).find(s => s && !s.startsWith('#'));
        if (firstUri && /^https?:\/\//i.test(firstUri)) return firstUri;
      }
      const html = dataTransfer.getData('text/html');
      if (html) {
        const m = html.match(/href=["'](https?:\/\/[^"']+)["']/i);
        if (m) return m[1];
      }
    } catch (e) {
      // 구형 브라우저 등 dataTransfer 접근이 막힌 환경 - 딥링크 없이 진행
    }
    return '';
  }

  // 모달의 메일 배지를 더블클릭했을 때 실제 메일을 연다.
  //  - http(s) 링크(웹메일에서 얻은 딥링크): 새 탭으로 연다.
  //  - 그 외(예: outlook: 커스텀 프로토콜): 데스크톱 Outlook이 설치돼 있고
  //    브라우저가 그 프로토콜 핸들러를 허용한 환경에서만 동작한다(환경마다
  //    다를 수 있음 - 안 열려도 페이지가 깨지지 않도록 예외로 감싼다).
  function openMailDeepLink(url) {
    if (!url) {
      showToast('연동된 메일 링크가 없습니다.');
      return;
    }
    if (/^https?:\/\//i.test(url)) {
      window.open(url, '_blank', 'noopener');
      return;
    }
    try {
      window.location.href = url;
    } catch (e) {
      showToast('메일 앱에서 열기를 시도했지만 실패했습니다.');
    }
  }

  function isExternalDragEvent(e) {
    const types = (e.dataTransfer && e.dataTransfer.types) ? Array.from(e.dataTransfer.types) : [];
    return types.includes('Files') || types.includes('text/html');
  }

  // "RE: [청구] 8월 세금계산서 재발행 요청" -> "[청구] 8월 세금계산서 재발행 요청"
  // 처럼, 회신/전달로 반복해서 붙는 접두어를 전부 떼어내 원래 제목만 남긴다.
  function cleanEmailSubject(subject) {
    let s = (subject || '').trim();
    let prev;
    do {
      prev = s;
      s = s.replace(/^(re|fw|fwd|회신|답장|전달)\s*[:：]\s*/i, '').trim();
    } while (s !== prev);
    return s;
  }

  // 메일 제목/본문에서 상호(회사명)로 추정되는 문자열을 찾는다. 주소록도
  // 사업자 DB도 없는 상태에서 완전히 정확한 판별은 불가능하므로, "상호임을
  // 강하게 시사하는 표기"에만 반응하는 보수적인 방식을 쓴다 - 엉뚱한 단어를
  // 고객명에 잘못 채우는 오탐이, 못 찾아서 비워두는 미탐보다 더 나쁘다고
  // 판단(2026-08-06 사용자 확인, AskUserQuestion 체크포인트).
  //   - (주)OOO / OOO(주) / ㈜OOO / OOO㈜ (공백 없이 딱 붙여 쓰는 표기만 인정)
  //   - 영문: OOO Co., Ltd. / OOO Corp. / OOO Corporation / OOO Inc. / OOO LLC
  // "주식회사"/"유한회사"처럼 마커와 이름 사이에 공백이 들어가는 표기는 일부러
  // 뺐다 - 실제로 테스트해보니 "본문에 주식회사 스마트로직스에서 문의드립니다"
  // 같은 문장에서 마커 앞의 아무 단어("본문에")나 뒤의 아무 단어나 다 후보로
  // 잡혀버려(공백 하나로는 "이게 진짜 회사명인지" 구분이 안 됨) 오탐이 너무
  // 잦았음. (주)/㈜는 실무에서 이름에 공백 없이 붙여 쓰는 게 관례라 훨씬 신뢰도가
  // 높아 그대로 둔다. 제목을 본문보다 먼저 확인한다(제목에 상호가 오는 경우가
  // 더 흔하고 신뢰도도 높음).
  const COMPANY_NAME_NO_SPACE_MARKERS = [
    { src: '\\(주\\)', display: '(주)' },
    { src: '㈜', display: '㈜' }
  ];
  const COMPANY_NAME_EN_PATTERN =
    /\b[A-Z][A-Za-z0-9&.\-]{1,30}(?:\s+[A-Z][A-Za-z0-9&.\-]{1,30}){0,2}\s+(?:Co\.,?\s*Ltd\.?|Corporation|Corp\.?|Inc\.?|LLC)\b/;

  // 이름 뒤에 조사가 공백 없이 그대로 붙어 함께 잡히는 것을 떼어낸다
  // (예: "㈜대한테크에서" -> "㈜대한테크"). 미완전한 목록이지만 흔한 것만 커버.
  const TRAILING_PARTICLE_RE = /(?:에서|에게|으로서|으로|이라고|라고|입니다|이며|이고|와|과|의|은|는|이|가|을|를|도|만|까지|부터|에)$/;
  // 마커 옆에 붙어도 회사명일 가능성이 낮은 흔한 업무메일 관용구(오탐 방지용).
  const COMPANY_NAME_STOPWORDS = new Set([
    '요청', '문의', '안내', '견적서', '계산서', '세금계산서', '발행', '재발행',
    '완료', '확인', '부탁', '드립니다', '관련', '검토', '협조', '보고서', '자료',
    '입니다', '저희', '귀사', '당사', '회사'
  ]);

  function plausibleCompanyCore(raw) {
    const core = (raw || '').trim().replace(TRAILING_PARTICLE_RE, '');
    if (core.length < 2 || COMPANY_NAME_STOPWORDS.has(core)) return '';
    return core;
  }

  // marker(예: ㈜)를 기준으로 이름+마커(접미형) / 마커+이름(접두형) 양쪽을
  // 순서대로 시도해 먼저 그럴듯한 쪽을 채택한다. 공백을 전혀 허용하지 않는다.
  function findCompanyNameAroundMarker(text, markerSrc, markerDisplay) {
    const namePart = '([가-힣A-Za-z0-9&·\\-]{2,20})';
    const suffixMatch = text.match(new RegExp(namePart + markerSrc));
    const suffixCore = suffixMatch ? plausibleCompanyCore(suffixMatch[1]) : '';
    if (suffixCore) return suffixCore + markerDisplay;

    const prefixMatch = text.match(new RegExp(markerSrc + namePart));
    const prefixCore = prefixMatch ? plausibleCompanyCore(prefixMatch[1]) : '';
    if (prefixCore) return markerDisplay + prefixCore;

    return '';
  }

  function extractCompanyNameCandidate(subject, body) {
    const sources = [cleanEmailSubject(subject), (body || '').slice(0, 1500)];
    for (const text of sources) {
      if (!text) continue;
      for (const marker of COMPANY_NAME_NO_SPACE_MARKERS) {
        const found = findCompanyNameAroundMarker(text, marker.src, marker.display);
        if (found) return found.slice(0, 40);
      }
      const enMatch = text.match(COMPANY_NAME_EN_PATTERN);
      if (enMatch) return enMatch[0].replace(/\s+/g, ' ').trim().slice(0, 40);
    }
    return '';
  }

  // dataTransfer에서 메일(또는 텍스트) 데이터를 추출해 제목/보낸사람/일시/본문/
  // 딥링크/사내·사외 고객 구분까지 한 번에 파싱한다. handleEmailDrop(전역 드롭)과
  // handleEmailDropOnColumn(보드 컬럼 드롭)이 이 함수를 공유해서 쓴다.
  // 개발 가이드 요구사항: DataTransfer가 비어있거나 파싱이 실패해도 절대
  // 예외를 던지지 않고, customerType은 항상 'external' 기본값으로 안전하게 떨어진다.
  async function parseEmailFromDataTransfer(dataTransfer) {
    let subject = '', from = '', date = '', body = '', mailUrl = '';
    let messageId = '', inReplyTo = '', references = [];
    let parseFailed = false;

    try {
      // dataTransfer.getData()는 이벤트 처리 동기 구간에서만 안전하게 읽을 수
      // 있으므로, 아래 파일 파싱(await)보다 반드시 먼저 호출한다.
      mailUrl = extractMailDeepLink(dataTransfer);

      const files = dataTransfer.files ? Array.from(dataTransfer.files) : [];
      const emailFile = files.find(f => /\.(eml|msg)$/i.test(f.name || ''));

      if (emailFile) {
        const parsed = /\.msg$/i.test(emailFile.name)
          ? await parseMsgArrayBuffer(await emailFile.arrayBuffer())
          : parseEmlText(await emailFile.text());
        subject = parsed.subject || '';
        from = parsed.from || '';
        date = parsed.date || '';
        body = parsed.body || '';
        messageId = parsed.messageId || '';
        inReplyTo = parsed.inReplyTo || '';
        references = parsed.references || [];
        // 웹메일 딥링크를 못 얻었다면, .eml의 Message-ID로 outlook: 프로토콜
        // 링크를 최선을 다해 구성해본다(데스크톱 Outlook + 브라우저 설정에
        // 따라 동작 여부가 갈릴 수 있는 보완 수단).
        if (!mailUrl && parsed.messageId) mailUrl = `outlook:${parsed.messageId}`;
      } else {
        // .eml/.msg 파일이 아니라 메일 "내용"이 텍스트/HTML로 드롭된 경우(웹메일
        // 등). 헤더가 따로 없으므로 본문만 확보한다(스레드 연결 정보 없음).
        const html = dataTransfer.getData('text/html');
        const plain = dataTransfer.getData('text/plain');
        body = (plain && plain.trim()) ? plain.trim() : (html ? stripHtml(html) : '');
        body = body.slice(0, 6000);
      }
    } catch (err) {
      console.error('메일 드롭 파싱 실패:', err);
      parseFailed = true;
    }

    const senderEmail = extractEmailAddress(from);
    const customerType = classifyCustomerType(senderEmail); // 실패해도 항상 'internal'|'external' 반환
    const companyName = extractCompanyNameCandidate(subject, body);
    return { subject, from, date, body, mailUrl, senderEmail, customerType, parseFailed, messageId, inReplyTo, references, companyName };
  }

  // 이메일 기반 상세메모(규칙 기반 폴백 + AI 요약 공용)의 최대 줄 수. 2026-08-06
  // 사용자 스펙은 15줄이었으나, 2026-08-07 요청으로 표 형태 데이터 등을 담을
  // 여유를 위해 20줄로 확대.
  const EMAIL_CARD_NOTE_MAX_LINES = 20;

  // Design Ref: docs/02-design/features/email-thread-link.design.md
  // 답장/전달 메일의 In-Reply-To(우선) 또는 References의 마지막 값으로,
  // 이미 등록된 Work Board 카드 중 같은 Message-ID를 가진 "상위 업무"를 찾는다.
  // 못 찾으면 null(조용히 미연결 - FR-03).
  function findParentTaskForEmail(inReplyTo, references) {
    const candidateId = inReplyTo || (references && references.length ? references[references.length - 1] : '');
    if (!candidateId) return null;
    return tasks.find(t => t.mailMessageId && t.mailMessageId === candidateId) || null;
  }

  // ── 규칙 기반 본문 요약(2026-08-07, AI 미사용 경로용) ─────────────
  // AI 공급자(Ollama/Gemini)가 설정되지 않은 사용자, 또는 다중 메일 일괄 등록(§8 -
  // handleMultipleEmailFilesDropOnColumn/Global)은 enhanceCardWithAiSummaryIfAvailable을
  // 아예 타지 않아 AI 요약이 적용될 기회가 없다. 이 경로들도 원문을 그대로
  // 넣지 않도록, 정규식만으로 인사말/서명·명함/인용된 이전 회신을 잘라내고
  // 최대 20줄로 정리하는 것이 이 함수의 목적이다. AI 요약(summarizeEmailToCardFields)
  // 만큼 의미를 이해하진 못하지만(예: "핵심 용건 한 줄"처럼 재작성은 못 함),
  // 최소한 업무 판단에 불필요한 상투적 텍스트는 제거하고 분량을 예산 안으로
  // 맞춘다. 나중에 AI 요약이 성공하면(enhanceCardWithAiSummaryIfAvailable)
  // 이 결과를 덮어쓰므로, 여기서는 "AI가 없을 때의 최선"이면 충분하다.
  const EMAIL_GREETING_LINE_RE =
    /^(안녕하세요|안녕하십니까|반갑습니다|귀하의 무궁한|귀사의 무궁한|처음\s*인사드립니다|먼저\s*인사드립니다|늘\s*수고|항상\s*수고|수고\s*(가\s*)?많으십니다|수고하십니다|안녕하신지요)/;
  // 짧은 호칭성 한 줄("김철수 과장님," "OOO팀 담당자님께" 등) - 인용부호/콜론 없이
  // "님" 계열로 끝나는 짧은 줄만 인사말로 간주(본문 중간의 정상 문장이 우연히
  // "님"으로 끝나는 경우를 오탐하지 않도록 첫 3줄 이내에서만 적용).
  const EMAIL_SALUTATION_LINE_RE = /^[가-힣A-Za-z0-9()㈜\s]{1,24}(님|귀중)[,:：]?$/;
  const EMAIL_QUOTE_BLOCK_MARKERS = [
    /^>{1,}/,
    /^-{2,}\s*(Original Message|원본 메시지|전달된 메시지|Forwarded message)\s*-{0,}/i,
    /^_{5,}$/,
    /^(보낸\s*사람|발신)\s*[:：]/,
    /^From\s*:/i
  ];
  // "홍길동 대리 | 영업1팀"처럼 이름+직함 뒤에 구분자(|,/)나 줄바꿈으로 부서명이
  // 이어지는 흔한 서명 표기 - 줄 끝에 직함이 오지 않는 경우가 많아 시작
  // 부분(이름+직함)만으로 판별한다. 문장 중간에 "김대리는 ~"처럼 직함이
  // 우연히 섞이는 것을 오탐하지 않도록 반드시 줄 맨 앞에서 "짧은 이름 +
  // 직함"으로 시작할 때만 인정한다.
  const EMAIL_SIGNATURE_TAIL_LINE_RE = [
    /^[-_=]{3,}$/,
    /^(감사합니다|고맙습니다|이상입니다|잘\s*부탁드립니다|확인\s*부탁드립니다|회신\s*부탁드립니다|검토\s*부탁드립니다|즐거운\s*하루\s*보내세요|좋은\s*하루\s*되세요|수고하세요)\.?\s*$/,
    /(Tel|Fax|Mobile|H\.?P|E-?mail|이메일|전화|휴대폰|휴대전화|팩스)\s*[:：.]/i,
    /\d{2,4}[-.\s]\d{3,4}[-.\s]\d{4}/,
    /^[가-힣]{2,4}\s*(대표이사|이사|부장|차장|과장|대리|사원|팀장|매니저)\s*([|/].*)?$/,
    /^[A-Za-z][A-Za-z.\s]{1,20}\s*(Manager|Director|CEO)\b/i,
    /^본\s*(메일|이메일)은|CONFIDENTIAL|무단\s*전재|수신\s*거부|발신전용|이 메일은 발신전용/i
  ];

  function summarizeEmailBodyByRules(body, maxLines) {
    const limit = maxLines || EMAIL_CARD_NOTE_MAX_LINES;
    const original = (body || '').replace(/\r\n/g, '\n').split('\n');

    // 1) 인용된 이전 회신/전달 스레드는 그 지점부터 전부 잘라낸다.
    let cutIdx = original.length;
    for (let i = 0; i < original.length; i++) {
      const line = original[i].trim();
      if (line && EMAIL_QUOTE_BLOCK_MARKERS.some(re => re.test(line))) { cutIdx = i; break; }
    }
    let lines = original.slice(0, cutIdx);

    // 2) 도입부 인사말/호칭을 앞에서부터 제거(연속으로 매칭되는 동안만).
    let start = 0;
    while (start < lines.length) {
      const line = lines[start].trim();
      if (!line) { start++; continue; }
      const isGreeting = EMAIL_GREETING_LINE_RE.test(line) || (start < 3 && EMAIL_SALUTATION_LINE_RE.test(line));
      if (!isGreeting) break;
      start++;
    }
    lines = lines.slice(start);
    const beforeSignatureTrim = lines; // 5)의 안전망에서 재사용(인용문/인사말만 걷어낸 상태)

    // 3) 말미의 서명/명함 블록을 뒤에서부터 제거(연속으로 매칭되는 동안만).
    let end = lines.length;
    while (end > 0) {
      const line = lines[end - 1].trim();
      if (!line) { end--; continue; }
      if (!EMAIL_SIGNATURE_TAIL_LINE_RE.some(re => re.test(line))) break;
      end--;
    }
    lines = lines.slice(0, end);

    // 4) 연속된 빈 줄을 하나로 압축하고 앞뒤 공백 줄을 제거.
    const collapsed = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line && collapsed.length && !collapsed[collapsed.length - 1]) continue;
      collapsed.push(line);
    }
    while (collapsed.length && !collapsed[0]) collapsed.shift();
    while (collapsed.length && !collapsed[collapsed.length - 1]) collapsed.pop();

    // 5) 정리 결과가 통째로 사라지는 극단적인 경우(아주 짧은 메일 등)를 대비한
    // 안전망 - 인사말만 제거된 원문 앞부분으로 대체해 메모가 비지 않게 한다.
    const result = collapsed.length ? collapsed : beforeSignatureTrim.map(l => l.trim()).filter(Boolean);
    return result.slice(0, limit).join('\n');
  }

  // 메일 정보(from/date/body를 가진 객체 - parseEmailFromDataTransfer의 결과든
  // parseEmlText/parseMsgArrayBuffer의 결과든 필드명이 동일해서 공용으로 쓸 수
  // 있음)를 "상세 메모" 칸에 그대로 넣을 수 있는 텍스트로 조합한다. 본문은
  // 원문을 그대로 넣지 않고 summarizeEmailBodyByRules로 인사말/서명/명함/인용된
  // 이전 회신을 걷어낸 뒤 20줄 이내로 정리한다(2026-08-07) - AI 공급자(Ollama/Gemini)가
  // 설정돼 있으면 이후 enhanceCardWithAiSummaryIfAvailable이 더 나은 AI 요약으로
  // 덮어쓰지만, 공급자가 설정 안 돼 있거나 다중 메일 일괄 등록(§8)처럼 AI 경로를 타지 않는
  // 곳에서도 이 함수가 최종 결과가 되므로 여기서부터 요약돼 있어야 한다.
  function formatEmailContentForNotes(info) {
    const lines = [];
    if (info.from) lines.push(`보낸사람: ${sanitizePlainText(info.from)}`);
    if (info.date) lines.push(`받은일시: ${sanitizePlainText(info.date)}`);
    if (lines.length) lines.push('');
    const summarized = summarizeEmailBodyByRules(sanitizePlainText(info.body));
    lines.push(summarized || '(본문 내용 없음)');
    return lines.join('\n');
  }

  // 파싱된 메일 정보를 19-modal-task.js openTaskModal(null, 'board', prefill)
  // 이 그대로 받는 prefill 객체로 변환한다. status는 드롭된 컬럼(없으면 '대기').
  function buildEmailTaskPrefill(parsed, status) {
    const title = cleanEmailSubject(parsed.subject);
    const parentTask = findParentTaskForEmail(parsed.inReplyTo, parsed.references);

    return {
      title: sanitizePlainText(title),
      notes: formatEmailContentForNotes(parsed),
      status: status || '대기',
      customerType: parsed.customerType,
      mailUrl: parsed.mailUrl,
      senderEmail: parsed.senderEmail,
      mailMessageId: parsed.messageId || undefined,
      parentTaskId: parentTask ? parentTask.id : undefined,
      parentTaskTitle: parentTask ? parentTask.title : undefined,
      // 상호 감지 결과(있으면만) - 19-modal-task.js가 '고객명' 필드에 프리필한다.
      customerName: parsed.companyName ? sanitizePlainText(parsed.companyName) : undefined
    };
  }

  // "📌 [워크카드] 핵심주제 / 배경 / 이슈 / Action Item / 주요 수치·기한" 고정
  // 포맷으로 상세메모를 구성한다(2026-08-06 사용자 제공 [System]/[Format]
  // 스펙 그대로 반영, 2026-08-07 15줄→20줄로 확대 - 표 형태 데이터(품목별
  // 금액 등)가 keyFacts 한 줄에 다 담기지 않는 경우가 있어 여유를 늘림).
  // 각 구성요소를 개별 필드로 모델에게 받아 클라이언트가 직접 조립하는
  // 이유는, 자유 텍스트로 그대로 받으면 "최대 N줄 엄수" 같은 형식 규칙을
  // 모델이 지켰는지 신뢰할 수 없기 때문 - 조립 후 마지막에 slice(0, 20)로
  // 클라이언트에서도 재확인해 강제한다.
  function composeEmailCardNote(fields) {
    const lines = [`📌 [워크카드] ${fields.subject}`];
    if (fields.background) lines.push(`- 배경: ${fields.background}`);
    if (fields.issue) lines.push(`- 이슈: ${fields.issue}`);
    const actionItems = (fields.actionItems || []).filter(ai => ai && (ai.assignee || ai.task));
    if (actionItems.length) {
      lines.push('- Action Item:');
      actionItems.forEach(ai => lines.push(`  * ${ai.assignee || '담당자'}: ${ai.task || ''}`));
    }
    if (fields.keyFacts) lines.push(`- 주요 수치/기한: ${fields.keyFacts}`);
    return lines.join('\n').split('\n').slice(0, EMAIL_CARD_NOTE_MAX_LINES).join('\n');
  }

  // 메일 제목만으로는 내용을 가늠하기 어려운 경우가 많아(회신 제목, 시스템이
  // 자동 생성한 기계적인 제목 등), AI 공급자가 설정돼 있으면 제목+본문을
  // 함께 넘겨 업무카드에 채울 핵심 정보(업무명/구조화된 상세메모/마감일)를
  // 추출한다(2026-08-06 사용자 요청). js/28-ai-summary.js의 callAiChatStream/
  // assertAiProviderConfigured(공급자 Ollama/Gemini 공용 진입점)와
  // js/27b-pii-guard.js의 anonymize 엔진을 그대로 재사용 - 별도 사본을 두지
  // 않아 다른 AI 기능과 따로 놀 위험이 없다.
  // (2026-08-09: 이 함수만 Ollama 전용 + JSON Schema(format) 강제로 남아있어
  // ①"AI 설정"에서 Gemini를 선택해도 이 기능만 조용히 동작하지 않고 ②이미
  // 다른 AI 기능(js/33-modal-ppt-report.js)이 constrained decoding의 CPU
  // 비용 문제로 걷어낸 방식을 여기만 그대로 쓰고 있던 걸 발견 - callAiSummarize와
  // 동일한 마커 기반 자유 텍스트 + callAiChatStream 공용 진입점으로 통일해서
  // 두 문제를 한 번에 해결했다. 공급자가 설정 안 돼 있거나 호출이 실패하면
  // null을 반환하고, 호출부는 기존 필드 값을 그대로 쓴다(기능 저하 없이
  // 조용히 폴백 - 백그라운드 기능이라 에러 팝업은 띄우지 않음).
  const EMAIL_FIELD_MARKERS = {
    subject: '[SUBJECT]',
    background: '[BACKGROUND]',
    issue: '[ISSUE]',
    actionItems: '[ACTION_ITEMS]',
    keyFacts: '[KEY_FACTS]',
    deadline: '[DEADLINE]'
  };

  // js/28-ai-summary.js의 parseSummaryMarkers와 같은 원리(마커로 구분된 자유
  // 텍스트 파싱) - 이 함수는 필드 구성이 달라서(actionItems가 "담당자: 할 일"
  // 줄 목록) 별도로 둔다. 마커를 하나도 못 찾으면(모델이 형식을 완전히
  // 무시한 극단적 경우) null을 반환해 호출부가 조용히 폴백하게 한다.
  function parseEmailFieldMarkers(raw) {
    const text = (raw || '').trim();
    const markerRegex = /\[(SUBJECT|BACKGROUND|ISSUE|ACTION_ITEMS|KEY_FACTS|DEADLINE)\]/g;
    const hits = [];
    let m;
    while ((m = markerRegex.exec(text)) !== null) {
      hits.push({ key: m[1], start: m.index, contentStart: m.index + m[0].length });
    }
    if (hits.length === 0) return null;
    const sections = {};
    hits.forEach((hit, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].start : text.length;
      sections[hit.key] = text.slice(hit.contentStart, end).trim();
    });

    const actionItems = (sections.ACTION_ITEMS || '')
      .split('\n')
      .map(line => line.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean)
      .map(line => {
        const idx = line.indexOf(':');
        return idx === -1
          ? { assignee: '', task: line }
          : { assignee: line.slice(0, idx).trim(), task: line.slice(idx + 1).trim() };
      })
      .filter(ai => ai.task)
      .slice(0, 4);

    return {
      subject: (sections.SUBJECT || '').trim(),
      background: (sections.BACKGROUND || '').trim(),
      issue: (sections.ISSUE || '').trim(),
      actionItems,
      keyFacts: (sections.KEY_FACTS || '').trim(),
      deadline: (sections.DEADLINE || '').trim()
    };
  }

  async function summarizeEmailToCardFields(subject, body) {
    if (!isAiProviderConfigured()) return null;
    const rawText = [
      subject ? `제목: ${subject}` : '',
      body ? `본문:\n${body.slice(0, 3000)}` : ''
    ].filter(Boolean).join('\n\n');
    if (!rawText.trim()) return null;

    // Class 1 보안: 다른 AI 호출 경로(28-ai-summary.js/33-modal-ppt-report.js)와
    // 동일하게, 실제 고객사/담당자명·개인정보를 가명 태그로 치환한 뒤에만 전송한다.
    const anonState = createAnonymizeState(anonymizeTerms);
    const anonymizedText = applyAnonymize(anonState, rawText);

    const userPrompt = `당신은 사내 업무 관리 도구에 내장된 이메일-업무카드 요약기입니다. Outlook 메일에서 업무카드에 필요한 정보를 추출합니다.

[보안 규칙 - 최우선, 절대 위반 금지]
이 텍스트의 일부는 보안 처리를 위해 실제 고객사명·담당자명·개인정보가 [고객사A], [담당자B], [개인정보A], [계좌A]처럼 가명 태그로 이미 치환된 상태입니다. 어느 필드에 이 태그가 들어가더라도 대괄호 안 문자 하나까지 원문 그대로, 단 1자의 오차도 없이 유지하세요. 절대 유추·번역·삭제·변형하지 마세요 - 이후 시스템이 이 태그를 원본 값으로 자동 복원합니다.

[추출 규칙]
1. 인사말(예: "안녕하세요", "수고하십니다"), 서명, 명함 블록(직함/부서/전화·팩스·휴대폰/이메일/주소 등 연락처 정보), 이메일 하단 푸터/면책조항, 이전 회신·전달 인용문처럼 업무 판단에 불필요한 텍스트는 전부 제외하고 핵심 용건만 남기세요.
2. 원문에 없는 내용은 지어내지 마세요.
3. 마크다운, 따옴표, 이모지 없이 순수 텍스트로만, 아래 형식만 정확히 지켜서 답하세요(설명/인사말 없이):
[SUBJECT]
(무엇에 대한 요청/문제/안내인지 핵심 용건이 드러나는 한국어 한 줄 요약, 15~30자, "RE:"/"FW:" 등 접두어·발신자 이름 제외. 예: "8월 청구서 재발행 요청")
[BACKGROUND]
(핵심 안건 1~2줄)
[ISSUE]
(오류/변동/확인이 필요한 사항 2~3줄)
[ACTION_ITEMS]
(담당자와 할 일이 실제로 본문에 있을 때만, 한 줄에 하나씩 "담당자: 할 일" 형식으로 최대 4개. 담당자가 불명확하면 "담당자 미상: 할 일". 없으면 빈 줄)
[KEY_FACTS]
(금액/날짜/고객번호 등 주요 수치 한 줄. 표 형태 데이터가 있으면 "품목A 100건/품목B 50건"처럼 핵심 항목만 간결히. 없으면 빈 줄)
[DEADLINE]
(본문에 명시적인 마감일/기한이 있으면 YYYY-MM-DD, 없으면 빈 줄)

[이메일 - 가명 처리됨]
${anonymizedText}`;

    try {
      const { res, raw } = await callAiChatStream(
        [{ role: 'user', content: userPrompt }],
        { num_predict: 500, num_ctx: 2048, temperature: 0.2, top_k: 20, top_p: 0.5 },
        null
      );

      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        if (res.status === 404 || /not found/i.test(errBody)) {
          throw new Error(`MODEL_NOT_FOUND: ${errBody.slice(0, 300)}`);
        }
        throw new Error(`API_ERROR_${res.status}: ${errBody.slice(0, 200)}`);
      }
      if (!raw) throw new Error('EMPTY_RESPONSE');

      const parsed = parseEmailFieldMarkers(raw);
      if (!parsed) throw new Error('EMPTY_RESPONSE');

      const deanon = (s) => sanitizePlainText(deanonymizeText(String(s || '').trim(), anonState.forward));

      let resultSubject = deanon(parsed.subject);
      if (!resultSubject) return null;
      // 모델이 형식 규칙(15~30자)을 어기고 너무 길게 답할 수 있어, 업무명
      // 입력칸에 과도하게 긴 값이 들어가지 않도록 방어적으로 한 번 더 자른다.
      if (resultSubject.length > 60) resultSubject = resultSubject.slice(0, 60).trim();

      const resultActionItems = parsed.actionItems.map(ai => ({
        assignee: deanon(ai.assignee),
        task: deanon(ai.task)
      })).filter(ai => ai.task);

      let resultDeadline = deanon(parsed.deadline);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(resultDeadline)) resultDeadline = '';

      const noteText = composeEmailCardNote({
        subject: resultSubject,
        background: deanon(parsed.background),
        issue: deanon(parsed.issue),
        actionItems: resultActionItems,
        keyFacts: deanon(parsed.keyFacts)
      });

      return { subject: resultSubject, noteText, deadline: resultDeadline };
    } catch (e) {
      // 백그라운드(fire-and-forget) 호출이라 사용자에게 오류 팝업을 띄우지
      // 않고, 콘솔에만 사유를 남긴 뒤 null로 조용히 폴백한다(호출부가 기존
      // 필드 값을 그대로 씀 - enhanceCardWithAiSummaryIfAvailable 참고).
      console.error('AI 메일 요약 실패:', e);
      return null;
    }
  }

  // 방금 연 업무추가 모달(overlay)의 업무명/상세메모/마감일 칸을, 백그라운드에서
  // 완성된 AI 요약 결과로 갱신한다. 모달을 여는 흐름 자체를 막지 않기 위해
  // await 없이 호출되므로(fire-and-forget), 응답이 오는 동안 사용자가 이미 각
  // 필드를 직접 고쳤다면(=모달을 열 때 채워준 초기값과 달라졌다면) 그 필드는
  // 덮어쓰지 않는다(필드별 독립 판정 - 예: 업무명만 고치고 마감일은 그대로 뒀다면
  // 업무명은 보존, 마감일만 AI 값으로 채워짐). overlay는 호출 시점에 캡처한
  // 특정 DOM 노드 참조라, 그 사이 사용자가 이 모달을 닫고 다른 모달을 열었더라도
  // 엉뚱한 모달을 건드릴 위험이 없다(참조가 이미 화면에서 떨어져 나간 노드를
  // 가리킬 뿐, 아무 부작용 없이 조용히 무시됨).
  async function enhanceCardWithAiSummaryIfAvailable(overlay, prefill, parsed) {
    if (!isAiProviderConfigured()) return;
    const nameInput = overlay && overlay.querySelector('#nt-name');
    if (!nameInput) return;
    const notesInput = overlay.querySelector('#nt-content');
    const dueInput = overlay.querySelector('#nt-due');

    const originalTitle = (prefill.title || '').trim();
    const originalNotes = (prefill.notes || '').trim();
    const originalDue = dueInput ? dueInput.value : '';

    // 백그라운드 호출이라 사용자가 "이미 다 채워진 건가, 아직 기다려야 하나"
    // 헷갈릴 수 있어 진행 중임을 표시(2026-08-06 사용자 요청). 응답이
    // 오든(성공/폴백 null) 실패하든 finally에서 반드시 숨긴다.
    const loadingEl = overlay.querySelector('#nt-ai-loading');
    if (loadingEl) loadingEl.classList.remove('hidden');
    let result;
    try {
      result = await summarizeEmailToCardFields(parsed.subject, parsed.body);
    } finally {
      if (loadingEl) loadingEl.classList.add('hidden');
    }
    if (!result) return;

    if (nameInput.value.trim() === originalTitle) {
      nameInput.value = result.subject;
    }

    if (notesInput && result.noteText && notesInput.value.trim() === originalNotes) {
      // 사용자가 지정한 고정 포맷("📌 [워크카드] ... - 배경/이슈/Action Item/
      // 주요 수치" 최대 20줄)을 그대로 채운다. 발신자/받은일시는 이 포맷에
      // 포함되지 않으므로(줄 수 예산 안에서 우선순위 밀림) 여기선 넣지 않고,
      // 필요하면 메일 배지(원본 메일 열기)로 확인할 수 있다.
      notesInput.value = result.noteText;
      autoResizeTextarea(notesInput);
    }

    if (dueInput && result.deadline && dueInput.value === originalDue) {
      dueInput.value = result.deadline;
      // 2026-08-07 모달 재설계로 마감일 입력칸이 퀵칩 뒤에 기본 숨김 상태라,
      // 값만 바꾸고 그대로 두면 사용자 눈에 안 띈다. "직접입력" 칩을 활성화하고
      // 칸을 보여줘서 AI가 채운 마감일이 바로 보이게 한다.
      const dueChipRow = overlay.querySelector('#nt-due-chip-row');
      if (dueChipRow) {
        dueChipRow.querySelectorAll('.due-chip').forEach(c => c.classList.toggle('active', c.dataset.days === 'custom'));
        dueInput.classList.remove('hidden');
      }
    }
  }

  function emailClassifyToast(parsed) {
    if (parsed.parseFailed) {
      return '메일 정보를 읽는 중 문제가 발생했습니다. 내용을 확인 후 등록해주세요.';
    }
    const label = parsed.customerType === 'internal' ? '사내고객' : '사외고객';
    return `아웃룩 메일 연동 완료: [${label}]으로 분류되었습니다.`;
  }

  // customerType('internal'|'external') 분류 결과를 실제 저장 대상(업무 형태)
  // 으로 매핑한다. "사내고객"/"사외고객" 탭(19-modal-task.js FORM_TYPE_ICON 주석
  // 참고 - 내부 값은 그대로 두고 화면 라벨만 새 이름으로 표시)은 Work Board의
  // tasks가 아니라 완전히 별도인 requests/claims 배열을 그려서 보여준다
  // (js/12-render-tables.js renderRequestsContent/renderClaimsContent). Work
  // Board가 아닌 곳(handleEmailDrop 폴백 - 사내고객/사외고객 탭 등)에 드롭된
  // 경우에만 이 매핑을 써서 해당 리스트로 보낸다.
  function emailFormTypeFor(customerType) {
    return customerType === 'internal' ? '영업요청' : '고객요청';
  }

  // ── 다중 메일 드롭 일괄 등록(2026-08-07) ───────────────────────────────
  // Design Ref: SPEC_outlook_dragdrop_workcard.md §8. 메일 1통 드롭은 지금처럼
  // 모달을 띄워 사용자가 내용을 확인하고 저장하게 하지만(단일 확인 원칙),
  // .eml/.msg 파일 여러 개를 한꺼번에 드롭한 경우에만 모달을 N번 띄우는 대신
  // 확인창 한 번만 받고 바로 일괄 생성한다 - 파일 여러 개가 한 번에 온다는 건
  // 보통 "메일함에서 쭉 긁어온" 상황이라, 통마다 확인시키는 게 오히려 배로
  // 번거롭다는 판단(SPEC 문서에 명시된 "1건씩 저장하면 사용자가 지쳐 버린다").
  // 웹메일(OWA) 본문 드래그나 텍스트 드롭은 애초에 파일이 여러 개일 수 없으므로
  // (한 번에 메일 한 통의 본문만 dataTransfer에 담김) 이 경로와 무관하다.
  function extractEmailFilesFromDataTransfer(dataTransfer) {
    const files = dataTransfer.files ? Array.from(dataTransfer.files) : [];
    return files.filter(f => /\.(eml|msg)$/i.test(f.name || ''));
  }

  // parseEmailFromDataTransfer와 동일한 파싱/분류 규칙을 파일 1개 단위로 수행한다
  // (일괄 등록 루프에서 재사용 - dataTransfer가 아니라 File 객체를 직접 받는다는
  // 점만 다르고, 실패해도 예외를 던지지 않는 원칙은 동일하게 지킨다).
  async function parseOneEmailFile(file) {
    const parsed = /\.msg$/i.test(file.name)
      ? await parseMsgArrayBuffer(await file.arrayBuffer())
      : parseEmlText(await file.text());
    const from = parsed.from || '';
    const body = parsed.body || '';
    const subject = parsed.subject || '';
    const senderEmail = extractEmailAddress(from);
    const customerType = classifyCustomerType(senderEmail);
    const companyName = extractCompanyNameCandidate(subject, body);
    const mailUrl = parsed.messageId ? `outlook:${parsed.messageId}` : '';
    return {
      subject, from, date: parsed.date || '', body, mailUrl, senderEmail, customerType,
      parseFailed: false, messageId: parsed.messageId || '',
      inReplyTo: parsed.inReplyTo || '', references: parsed.references || [], companyName
    };
  }

  // 커스텀 "업무 유형" 목록이 비어있거나 예상과 달라도 항상 안전한 기본값을
  // 반환한다(23-modal-types.js에서 사용자가 자유롭게 편집 가능한 배열이라
  // 특정 값의 존재를 가정할 수 없음).
  function fallbackCategoryValue() {
    return (types.includes('기타') ? '기타' : (types[0] || '기타'));
  }

  async function handleMultipleEmailFilesDropOnColumn(emailFiles, stageId) {
    const proceed = confirm(`${emailFiles.length}개의 메일을 이 컬럼에 워크카드로 한꺼번에 등록하시겠습니까?`);
    if (!proceed) return;

    const defaultType = fallbackCategoryValue();
    let successCount = 0;
    const failedNames = [];
    for (const file of emailFiles) {
      try {
        const parsed = await parseOneEmailFile(file);
        const prefill = buildEmailTaskPrefill(parsed, stageId);
        tasks.push({
          id: uid(),
          title: prefill.title,
          type: defaultType,
          priority: '보통',
          receiptDate: todayStr(),
          processedDate: '',
          dueDate: '',
          status: stageId,
          link: '',
          fileHandleKey: null,
          notes: prefill.notes,
          checklist: [],
          customerName: prefill.customerName || undefined,
          assignee: undefined,
          customerType: prefill.customerType || undefined,
          mailUrl: prefill.mailUrl || undefined,
          mailFrom: prefill.senderEmail || undefined,
          mailMessageId: prefill.mailMessageId || undefined,
          parentTaskId: prefill.parentTaskId || undefined
        });
        successCount++;
      } catch (err) {
        console.error('일괄 메일 등록 실패:', file.name, err);
        failedNames.push(file.name);
      }
    }
    if (successCount > 0) await saveTasks();
    render();
    if (failedNames.length) {
      showToast(`${successCount}건 등록 완료 · ${failedNames.length}건은 형식을 읽지 못해 실패했습니다.`);
    } else {
      showToast(`✅ ${successCount}건의 메일이 워크보드에 일괄 등록되었습니다.`);
    }
  }

  async function handleMultipleEmailFilesDropGlobal(emailFiles) {
    const proceed = confirm(`${emailFiles.length}개의 메일을 일괄 등록하시겠습니까?`);
    if (!proceed) return;

    const defaultCategory = fallbackCategoryValue();
    let reqCount = 0, claimCount = 0;
    const failedNames = [];
    for (const file of emailFiles) {
      try {
        const parsed = await parseOneEmailFile(file);
        const prefill = buildEmailTaskPrefill(parsed, '대기');
        const record = {
          id: uid(parsed.customerType === 'internal' ? 'req' : 'claim'),
          title: prefill.title,
          category: defaultCategory,
          requestDate: todayStr(),
          processedDate: '',
          dueDate: '',
          status: '대기',
          content: prefill.notes,
          link: '',
          fileHandleKey: null,
          assignee: undefined,
          checklist: []
        };
        if (parsed.customerType === 'internal') {
          record.salesRep = parsed.companyName || '';
          requests.push(record);
          reqCount++;
        } else {
          record.customer = parsed.companyName || '';
          claims.push(record);
          claimCount++;
        }
      } catch (err) {
        console.error('일괄 메일 등록 실패:', file.name, err);
        failedNames.push(file.name);
      }
    }
    if (reqCount > 0) await saveRequests();
    if (claimCount > 0) await saveClaims();
    render();
    const parts = [];
    if (reqCount) parts.push(`영업요청 ${reqCount}건`);
    if (claimCount) parts.push(`고객요청 ${claimCount}건`);
    const failedSuffix = failedNames.length ? ` (실패 ${failedNames.length}건)` : '';
    showToast(`${parts.length ? parts.join(', ') + ' 일괄 등록됨' : '등록된 항목이 없습니다'}${failedSuffix}.`);
  }

  // 보드 컬럼(대기/진행중/검토대기/완료) 위에 메일을 직접 드롭했을 때 쓰인다
  // (15-events-board.js) - 항상 'board'(일반 Work Board 카드)로 연다. 한때
  // 분류된 고객 구분(사내고객→영업요청/사외고객→고객요청)에 맞춰 열었던 적이
  // 있는데, 그러면 openNewItemModal 저장 로직이 tasks가 아니라 requests/claims에
  // 저장하면서 사내고객/사외고객 "리스트" 탭으로 튕겨버려(2026-08-06 사용자
  // 리포트) "워크보드에 드롭했는데 카드 대신 리스트로 간다"는 문제가 됐다.
  // customerType('internal'|'external')은 formType과 무관하게 prefill로
  // 그대로 전달되어(openNewItemModal의 별도 "고객 구분" 토글) 🏢/🌐 배지는
  // formType='board'여도 그대로 유지된다 - 리스트 라우팅만 막을 뿐 분류
  // 정보 자체는 잃지 않는다.
  async function handleEmailDropOnColumn(dataTransfer, targetCol) {
    // 다중 메일 드롭(§8)은 모달 확인 없이 바로 일괄 생성 - 그 외(0개/1개 파일,
    // 또는 OWA 본문 드롭)는 기존처럼 모달로 사용자 확인을 거친다.
    const emailFiles = extractEmailFilesFromDataTransfer(dataTransfer);
    if (emailFiles.length > 1) {
      await handleMultipleEmailFilesDropOnColumn(emailFiles, targetCol);
      return;
    }

    const parsed = await parseEmailFromDataTransfer(dataTransfer);
    const prefill = buildEmailTaskPrefill(parsed, targetCol);
    openTaskModal(null, 'board', prefill);
    showToast(emailClassifyToast(parsed));
    // 모달을 여는 흐름을 막지 않도록 await 없이 백그라운드로 실행 - 완료되면
    // 방금 연 모달의 업무명/상세메모/마감일 칸을 AI 요약 결과로 조용히
    // 갱신한다(2026-08-06).
    const overlay = document.getElementById('modal-overlay');
    enhanceCardWithAiSummaryIfAvailable(overlay, prefill, parsed);
  }

  // 보드 컬럼이 아닌 화면 어딘가(사내고객/사외고객 탭 등)에 메일이 드롭된
  // 경우의 폴백 - 이땐 분류된 고객 구분에 맞는 리스트(영업요청/고객요청)로
  // 보내는 게 여전히 맞다(Work Board 드롭이 아니므로 위 핸들러와는 다른 문제).
  async function handleEmailDrop(dataTransfer) {
    const emailFiles = extractEmailFilesFromDataTransfer(dataTransfer);
    if (emailFiles.length > 1) {
      await handleMultipleEmailFilesDropGlobal(emailFiles);
      return;
    }

    const parsed = await parseEmailFromDataTransfer(dataTransfer);
    const prefill = buildEmailTaskPrefill(parsed, '대기');
    openTaskModal(null, emailFormTypeFor(parsed.customerType), prefill);
    showToast(emailClassifyToast(parsed));
    const overlay = document.getElementById('modal-overlay');
    enhanceCardWithAiSummaryIfAvailable(overlay, prefill, parsed);
  }

  // 드래그앤드롭이 안 되는 환경(원격 데스크톱, 일부 웹메일 등)을 위한 대안
  // 진입 경로 - 메일 제목/본문을 손으로 복사해 붙여넣으면, 드롭했을 때와
  // 동일한 파이프라인(buildEmailTaskPrefill → openTaskModal → 백그라운드 AI
  // 카드필드 요약)을 그대로 태운다. 헤더 정보(발신자/날짜/스레드 연결용
  // Message-ID 등)가 없으므로 그 부분만 빈 값으로 둔다(2026-08-06 사용자 요청).
  function openEmailPasteModal() {
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml('📋', '메일 붙여넣기로 카드 만들기')}
        <p class="modal-hint">드래그앤드롭이 어려운 환경일 때, 메일 제목과 본문을 복사해 아래에 붙여넣으세요.</p>
        <div class="field-group">
          <label class="field-label">메일 제목</label>
          <input type="text" id="paste-email-subject" placeholder="메일 제목을 붙여넣으세요">
        </div>
        <div class="field-group notes-section">
          <label class="field-label">메일 본문</label>
          <textarea id="paste-email-body" placeholder="메일 본문을 붙여넣으세요"></textarea>
        </div>
        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="paste-email-cancel">취소</button>
            <button type="button" class="btn-primary" id="paste-email-submit">카드 만들기</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    overlay.querySelector('#paste-email-cancel').onclick = () => closeModal(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };

    overlay.querySelector('#paste-email-submit').onclick = () => {
      const subject = overlay.querySelector('#paste-email-subject').value.trim();
      const body = overlay.querySelector('#paste-email-body').value.trim();
      if (!subject && !body) {
        showToast('메일 제목 또는 본문을 입력해주세요.');
        return;
      }
      closeModal(overlay);

      const senderEmail = '';
      const parsed = {
        subject, from: '', date: '', body,
        mailUrl: '', senderEmail,
        customerType: classifyCustomerType(senderEmail),
        parseFailed: false, messageId: '', inReplyTo: '', references: [],
        companyName: extractCompanyNameCandidate(subject, body)
      };
      const prefill = buildEmailTaskPrefill(parsed, '대기');
      openTaskModal(null, 'board', prefill);
      showToast('메일 붙여넣기로 워크카드 초안을 만들었습니다.');
      const newOverlay = document.getElementById('modal-overlay');
      enhanceCardWithAiSummaryIfAvailable(newOverlay, prefill, parsed);
    };
  }

  // 모달(등록/상세/설정 등 무엇이든)이 하나라도 열려 있는지 확인한다. 열려 있는
  // 모달 종류는 05-modal-base.js가 공통으로 document.body에 .modal-overlay를
  // 붙이는 방식으로 관리하므로, 이 클래스 존재 여부 하나만 확인하면 새로 추가되는
  // 모달에도 별도 수정 없이 자동으로 가드가 적용된다.
  function hasOpenModal() {
    return !!document.querySelector('.modal-overlay');
  }

  // depth 카운터와 오버레이 표시 상태를 강제로 동기화(항상 숨김)한다. 모달이
  // 열려 있어 오버레이를 아예 띄우지 않을 때, 드래그가 dragleave/drop 없이
  // 비정상 종료돼 잔상이 남을 수 있는 경로, 그리고 05-modal-base.js가 모달
  // 열림/닫힘마다 호출하는 상태 동기화까지 공통으로 처리한다. 아직 한 번도
  // 드래그가 발생하지 않아 오버레이 엘리먼트 자체가 생성된 적 없는 상태라면
  // (모달을 열 때마다 항상 호출되므로 이 경우가 훨씬 흔함) getEmailDropOverlay()
  // 를 호출해 불필요하게 DOM을 미리 만들지 않고 그대로 지나간다.
  function resetEmailDropOverlay() {
    emailDropDepth = 0;
    if (emailDropOverlayEl) emailDropOverlayEl.classList.add('hidden');
  }

  function setupEmailDragDrop() {
    document.addEventListener('dragenter', (e) => {
      if (!isExternalDragEvent(e)) return;
      e.preventDefault();
      // 모달이 이미 열려 있으면 전역 드롭존 안내 레이어를 아예 띄우지 않는다.
      // (배경 동작을 막기 위한 preventDefault는 계속 유지하되, 오버레이 표시와
      // depth 카운팅만 건너뛴다 - 모달 내부 필드가 자체 드롭존을 갖게 되면
      // 이 분기에서 그 필드로 스코프를 좁히면 된다.)
      if (hasOpenModal()) return;
      emailDropDepth++;
      getEmailDropOverlay().classList.remove('hidden');
    });

    document.addEventListener('dragover', (e) => {
      if (!isExternalDragEvent(e)) return;
      e.preventDefault(); // 기본 동작(파일 열기 등)을 막아야 drop 이벤트가 정상적으로 발생함
      // dragenter 이후(드래그 도중) 모달이 새로 열리는 경우까지 대비해 매
      // dragover마다 최신 상태를 다시 확인한다 - 이미 떠 있는 오버레이가 뒤늦게
      // 남아있는 것을 방지(잔상 방지).
      if (hasOpenModal()) {
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
        if (emailDropDepth !== 0 || !getEmailDropOverlay().classList.contains('hidden')) {
          resetEmailDropOverlay();
        }
        return;
      }
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });

    document.addEventListener('dragleave', (e) => {
      if (!isExternalDragEvent(e)) return;
      // 크롬/엣지 계열은 드래그가 브라우저 창 밖으로 완전히 벗어날 때
      // clientX/clientY가 (0,0)인 dragleave를 보낸다. 이 경우는 자식 요소로
      // 잠깐 옮겨가며 발생하는 일시적 dragleave와 다르므로, depth 카운터와
      // 무관하게 즉시 강제로 숨겨서 창 밖으로 드래그가 나간 뒤 오버레이가
      // 화면에 계속 남는(잔상) 문제를 막는다.
      const leftBrowserWindow = e.clientX <= 0 && e.clientY <= 0;
      if (leftBrowserWindow) {
        resetEmailDropOverlay();
        return;
      }
      emailDropDepth = Math.max(0, emailDropDepth - 1);
      if (emailDropDepth === 0) getEmailDropOverlay().classList.add('hidden');
    });

    document.addEventListener('drop', async (e) => {
      if (!isExternalDragEvent(e)) return;
      e.preventDefault();
      resetEmailDropOverlay();

      if (hasOpenModal()) {
        // 이미 모달(등록/상세 등)이 열려 있는 상태에서의 드롭 - 현재 모달에는
        // 별도의 메일 첨부 드롭존이 없으므로, 새 업무 등록 모달을 그 위에 겹쳐
        // 띄우지 않고 조용히 무시해 입력 중이던 폼을 보호한다. (추후 모달 내부에
        // 전용 첨부 드롭존을 추가한다면, 그 요소에 자체 drop 리스너 + 여기서
        // e.stopPropagation()이 되도록 분리하면 됨.)
        showToast('모달이 열려 있는 동안에는 메일을 새 업무로 등록할 수 없습니다. 모달을 닫은 뒤 다시 시도해주세요.');
        return;
      }
      if (!dataReady) {
        showToast('데이터를 불러오는 중입니다. 잠시 후 다시 시도해주세요.');
        return;
      }
      try {
        await handleEmailDrop(e.dataTransfer);
      } catch (err) {
        console.error('메일 드롭 처리 실패:', err);
        showToast('메일 내용을 읽는 중 오류가 발생했습니다.');
      }
    });

    // 드래그 도중 다른 창으로 포커스가 이동하는 등, dragleave/drop 없이 드래그가
    // 비정상 종료되는 경우의 최후 안전망. 오버레이 표시 상태를 강제로 초기화한다.
    window.addEventListener('blur', resetEmailDropOverlay);
  }

  setupEmailDragDrop();
