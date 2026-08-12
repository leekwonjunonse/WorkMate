/* ======================================================================
 * 32-pptx-template.js
 * PPT 보고서 - PPTX 템플릿 저장(주간/월간 종류별) + {{토큰}} 추출/치환 엔진
 * Design Ref: docs/02-design/features/ppt-weekly-report-generator.design.md,
 *             docs/02-design/features/ppt-report-revamp.design.md §4
 *
 * PPTX는 실제로는 슬라이드 XML을 압축한 zip 파일이다(JSZip으로 열고 닫음).
 * python-pptx 같은 서버 라이브러리 없이, 브라우저에서 "기존 템플릿의 특정
 * 텍스트만 바꿔치기"하기 위한 유일한 방법이라 이 방식을 택했다(Plan §7 참고).
 * ====================================================================== */

  // 템플릿 파일(바이너리)은 safeStorage(문자열 위주)가 아니라 별도 IndexedDB
  // 스토어에 저장한다. 04-storage.js의 FILE_HANDLE_DB와 동일한 패턴.
  const PPTX_TEMPLATE_DB = 'billing-board-pptx-template-db';
  const PPTX_TEMPLATE_STORE = 'template';
  // ppt-report-revamp(2026-08-04) - 예전엔 단일 템플릿만 유지했으나(key='current'),
  // 이제 주간/월간 각각 독립된 템플릿을 쓸 수 있어야 해서 reportType('weekly'|
  // 'monthly')을 key로 그대로 쓴다. 레거시 'current' key는 지우지 않고 그대로
  // 둔 채(마이그레이션 실패해도 원본 보존) weekly 최초 조회 시 1회만 복사한다.
  const PPTX_TEMPLATE_LEGACY_KEY = 'current';

  function openPptxTemplateDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) { reject(new Error('IndexedDB 미지원')); return; }
      const req = indexedDB.open(PPTX_TEMPLATE_DB, 1);
      req.onupgradeneeded = () => { req.result.createObjectStore(PPTX_TEMPLATE_STORE); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function pptxTemplateGet(db, key) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(PPTX_TEMPLATE_STORE, 'readonly');
      const req = tx.objectStore(PPTX_TEMPLATE_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  function pptxTemplatePut(db, key, value) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(PPTX_TEMPLATE_STORE, 'readwrite');
      tx.objectStore(PPTX_TEMPLATE_STORE).put(value, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
  }

  async function savePptxTemplate(reportType, name, arrayBuffer) {
    const db = await openPptxTemplateDb();
    await pptxTemplatePut(db, reportType, { name, arrayBuffer, savedAt: new Date().toISOString() });
  }

  // 실패해도(IndexedDB 미지원 등) null을 반환해 "템플릿 없음" 화면으로 자연스럽게
  // 폴백하도록 한다(다른 load* 함수들과 동일한 원칙).
  // FR-05: weekly인데 아직 weekly 키가 없고 레거시 단일 템플릿(key='current')이
  // 있으면, 그 값을 읽어 weekly 키로 한 번 복사해두고 그대로 반환한다.
  async function loadPptxTemplate(reportType) {
    try {
      const db = await openPptxTemplateDb();
      const found = await pptxTemplateGet(db, reportType);
      if (found) return found;
      if (reportType === 'weekly') {
        const legacy = await pptxTemplateGet(db, PPTX_TEMPLATE_LEGACY_KEY);
        if (legacy) {
          await pptxTemplatePut(db, 'weekly', legacy); // 레거시 키는 그대로 두고 복사만 함
          return legacy;
        }
      }
      return null;
    } catch (e) {
      return null;
    }
  }

  async function clearPptxTemplate(reportType) {
    try {
      const db = await openPptxTemplateDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(PPTX_TEMPLATE_STORE, 'readwrite');
        tx.objectStore(PPTX_TEMPLATE_STORE).delete(reportType);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {}
  }

  // ── 토큰 스캔 (Design §2.3 핵심 알고리즘) ─────────────────────────────
  // PowerPoint는 서식이 조금만 달라져도(예: 자동완성 중 한 글자만 다른 색으로
  // 잠깐 표시됐다 돌아옴) 하나의 "{{토큰}}" 문자열을 여러 개의 <a:r>(런) 조각으로
  // 쪼개 저장할 수 있다. 그래서 문단(<a:p>) 전체의 런 텍스트를 이어붙여서
  // 토큰을 찾는다 - 런 하나만 보고 찾으면 쪼개진 토큰을 놓친다.
  const TOKEN_PATTERN = /\{\{[^{}]+\}\}/g;

  // 문단 하나를 스캔해서 { runs, texts, fullText, matches } 를 반환.
  // runs/texts는 순서가 1:1로 대응한다. matches는 fullText 기준 위치 정보.
  // 토큰이 없거나 <a:r>이 없는 문단이면 null.
  function scanParagraphForTokens(paragraphEl) {
    const runs = Array.from(paragraphEl.getElementsByTagName('a:r'));
    if (runs.length === 0) return null;
    const texts = runs.map(r => {
      const tEl = r.getElementsByTagName('a:t')[0];
      return tEl ? tEl.textContent : '';
    });
    const fullText = texts.join('');
    const matches = [];
    let m;
    TOKEN_PATTERN.lastIndex = 0;
    while ((m = TOKEN_PATTERN.exec(fullText)) !== null) {
      matches.push({ start: m.index, end: m.index + m[0].length, tokenName: m[0].slice(2, -2).trim() });
    }
    if (matches.length === 0) return null;
    return { runs, texts, fullText, matches };
  }

  // 슬라이드 XML 문자열의 모든 문단을 돌면서 토큰이 있는 문단마다 onParagraph를
  // 호출한다. 추출(읽기 전용)과 치환(쓰기) 양쪽이 이 순회 로직을 공유한다.
  function forEachTokenParagraph(xmlDoc, onParagraph) {
    const paragraphs = xmlDoc.getElementsByTagName('a:p');
    for (let i = 0; i < paragraphs.length; i++) {
      const scan = scanParagraphForTokens(paragraphs[i]);
      if (scan) onParagraph(scan);
    }
  }

  // Object.keys(zip.files) 순서는 zip 내부 저장 순서일 뿐 슬라이드 번호 순서를
  // 보장하지 않는다(예: slide10.xml이 slide2.xml보다 앞설 수 있음) - 슬라이드
  // 번호로 명시적으로 정렬해야 "토큰 배치 순서(슬라이드 순서)"가 실제로 맞는다
  // (SPEC_workmate_ai_report_v2.md §3 extractTokensWithOrder 반영, 2026-08-07).
  function getSlideXmlPaths(zip) {
    return Object.keys(zip.files)
      .filter(p => /^ppt\/slides\/slide\d+\.xml$/.test(p))
      .sort((a, b) => {
        const na = parseInt(a.match(/slide(\d+)\.xml/)[1], 10);
        const nb = parseInt(b.match(/slide(\d+)\.xml/)[1], 10);
        return na - nb;
      });
  }

  // SPEC §3의 extractTokensWithOrder를 이식하되, 토큰 하나가 PowerPoint 런
  // (<a:r>)에 걸쳐 쪼개지는 경우까지 정확히 잡아내는 기존 scanParagraphForTokens/
  // forEachTokenParagraph 스캐너는 그대로 재사용한다(SPEC의 원본 코드는 슬라이드
  // XML 원문에 정규식만 돌려서 쪼개진 토큰을 놓칠 수 있음 - 그대로 교체하면
  // 오히려 기존보다 후퇴). 슬라이드 순서로 정렬된 getSlideXmlPaths를 그대로
  // 쓰므로 order/slideIndex가 실제 배치 순서와 일치한다.
  async function extractTokensWithOrder(arrayBuffer) {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const paths = getSlideXmlPaths(zip);
    const tokens = [];
    const seen = new Set();
    let order = 0;
    for (let s = 0; s < paths.length; s++) {
      const slideIndex = parseInt(paths[s].match(/slide(\d+)\.xml/)[1], 10);
      const xmlText = await zip.file(paths[s]).async('text');
      const xmlDoc = new DOMParser().parseFromString(xmlText, 'application/xml');
      forEachTokenParagraph(xmlDoc, (scan) => {
        scan.matches.forEach(m => {
          if (seen.has(m.tokenName)) return;
          seen.add(m.tokenName);
          tokens.push({ name: m.tokenName, order: order++, slideIndex });
        });
      });
    }
    return tokens;
  }

  async function extractTokensFromArrayBuffer(arrayBuffer) {
    const tokens = await extractTokensWithOrder(arrayBuffer);
    return tokens.map(t => t.name);
  }

  // values: { 토큰이름: 치환할 문자열 }. 없는 키는 빈 문자열로 치환(FR-04).
  // 결과: 완성된 .pptx Blob.
  async function replaceTokensInArrayBuffer(arrayBuffer, values) {
    const zip = await JSZip.loadAsync(arrayBuffer);
    for (const path of getSlideXmlPaths(zip)) {
      const xmlText = await zip.file(path).async('text');
      const xmlDeclMatch = /^<\?xml[^>]*\?>/.exec(xmlText);
      const xmlDoc = new DOMParser().parseFromString(xmlText, 'application/xml');
      let changed = false;

      forEachTokenParagraph(xmlDoc, (scan) => {
        changed = true;
        // 문단 전체 텍스트를 새로 조립해서(여러 토큰/여러 런에 걸친 배치라도
        // 항상 정확하게) 첫 번째 런에 몰아넣고 나머지 런은 비운다.
        // 트레이드오프: 토큰이 있는 문단 "안에서" 부분적으로 다른 서식이
        // 섞여 있었다면 그 서식 차이는 사라진다(첫 런의 서식으로 통일됨).
        // 대신 토큰 배치가 어떻든(한 런 안에 여러 개, 여러 런에 걸침 등)
        // 치환 값 자체는 항상 정확하다 - Plan FR-06(치환 정확성)을 서식
        // 보존보다 우선했다. 토큰이 없는 문단은 이 콜백 자체가 호출되지
        // 않으므로 완전히 원본 그대로 보존된다.
        let newText = '';
        let cursor = 0;
        scan.matches.forEach(m => {
          newText += scan.fullText.slice(cursor, m.start);
          const val = values[m.tokenName];
          newText += (val != null ? val : '');
          cursor = m.end;
        });
        newText += scan.fullText.slice(cursor);

        scan.runs.forEach((r, idx) => {
          const tEl = r.getElementsByTagName('a:t')[0];
          if (!tEl) return;
          tEl.textContent = idx === 0 ? newText : '';
        });
      });

      if (changed) {
        let newXmlText = new XMLSerializer().serializeToString(xmlDoc);
        // 브라우저 XMLSerializer는 보통 <?xml ...?> 선언을 생략한다. 원본에
        // 선언이 있었다면 그대로 복원해서, 엄격한 오피스 프로그램에서도
        // 문제없이 열리게 한다.
        if (xmlDeclMatch && !newXmlText.startsWith('<?xml')) {
          newXmlText = xmlDeclMatch[0] + newXmlText;
        }
        zip.file(path, newXmlText);
      }
    }
    return zip.generateAsync({
      type: 'blob',
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    });
  }
