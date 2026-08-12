/* ======================================================================
 * 31-command-palette.js
 * 전역 커맨드 팔레트: Ctrl+K(Mac: Cmd+K)로 어디서든 열 수 있는 통합 검색.
 * Work Board 카드 + 사내고객(requests) + 사외고객(claims)을 대상으로
 * 고객 구분/제목/내용을 한 번에 검색하고, 선택하면 해당 항목으로 바로 이동한다.
 *
 * 30-main.js(진입점, initData 호출)보다 뒤에 로드되지만 문제없다 - 이 파일은
 * 데이터를 즉시 사용하지 않고 키보드 단축키 리스너만 등록해두며, 실제로
 * tasks/requests/claims 배열을 읽는 시점은 사용자가 Ctrl+K를 눌러 팔레트를
 * 여는 그 순간(이미 initData 완료 이후)이기 때문이다.
 * ====================================================================== */

  // tasks/requests/claims를 한 번에 검색 가능한 평평한 목록으로 합친다.
  // 매번 팔레트를 열 때 새로 만든다(그 사이 데이터가 바뀌었을 수 있으므로).
  function buildCommandPaletteIndex() {
    const items = [];

    (tasks || []).forEach(t => {
      const customerLabel = t.customerType === 'internal' ? '사내고객' : t.customerType === 'external' ? '사외고객' : '';
      items.push({
        kind: 'board',
        id: t.id,
        icon: '📋',
        title: t.title || '(제목 없음)',
        sub: `Work Board · ${t.status || ''}${t.assignee ? ` · 👤${t.assignee}` : ''}${t.customerName ? ` · ${t.customerName}` : ''}${customerLabel ? ` · ${customerLabel}` : ''}`,
        haystack: [t.title, t.notes, t.type, t.assignee, t.customerName, customerLabel].filter(Boolean).join(' ').toLowerCase()
      });
    });

    (requests || []).forEach(r => {
      items.push({
        kind: 'request',
        id: r.id,
        icon: '🤝',
        title: r.salesRep || '(영업사원 미입력)',
        sub: `사내고객 · ${r.status || ''}`,
        haystack: [r.salesRep, r.content, '사내고객'].filter(Boolean).join(' ').toLowerCase()
      });
    });

    (claims || []).forEach(c => {
      items.push({
        kind: 'claim',
        id: c.id,
        icon: '📞',
        title: c.customer || '(고객명 미입력)',
        sub: `사외고객 · ${c.status || ''}`,
        haystack: [c.customer, c.content, '사외고객'].filter(Boolean).join(' ').toLowerCase()
      });
    });

    return items;
  }

  function renderCommandPaletteResults(container, items, query) {
    const q = query.trim().toLowerCase();
    // 검색어가 없으면 최근 항목 위주로 최대 30개까지만 미리 보여준다(전체를
    // 한꺼번에 그리면 카드가 많은 팀에서 팔레트가 열릴 때마다 버벅일 수 있음).
    const filtered = q ? items.filter(it => it.haystack.includes(q)) : items;
    const limited = filtered.slice(0, 30);

    if (limited.length === 0) {
      container.innerHTML = `<div class="cp-empty">검색 결과가 없습니다.</div>`;
      return;
    }

    container.innerHTML = limited.map((it, idx) => `
      <button type="button" class="cp-result-item ${idx === 0 ? 'active' : ''}" data-kind="${it.kind}" data-id="${escapeHtml(it.id)}">
        <span class="cp-result-icon">${it.icon}</span>
        <span class="cp-result-text">
          <span class="cp-result-title">${escapeHtml(it.title)}</span>
          <span class="cp-result-sub">${escapeHtml(it.sub)}</span>
        </span>
      </button>
    `).join('');
  }

  // 선택한 항목이 있는 탭으로 전환하고, 그 항목이 눈에 띄도록 이동/강조한다.
  function goToCommandPaletteItem(kind, id) {
    if (kind === 'board') {
      currentTab = 'board';
      render();
      scrollCardIntoView(id);
      // 렌더링 직후라 카드가 아직 없을 수 있으니, scrollCardIntoView와 같은
      // 프레임 타이밍으로 한 박자 미뤄서 하이라이트를 건다.
      requestAnimationFrame(() => {
        const el = document.querySelector(`.card[data-id="${id}"]`);
        if (!el) return;
        el.classList.add('cp-highlight');
        setTimeout(() => el.classList.remove('cp-highlight'), 1500);
      });
    } else if (kind === 'request') {
      currentTab = 'requests';
      render();
      if (typeof openRequestModal === 'function') openRequestModal(id);
    } else if (kind === 'claim') {
      currentTab = 'claims';
      render();
      if (typeof openClaimModal === 'function') openClaimModal(id);
    }
  }

  function openCommandPalette() {
    // 이미 다른 모달(업무 등록/수정 등)이 열려 있으면 그 위에 겹쳐 열지 않는다
    // (같은 id="modal-overlay"를 재사용하는 다른 모달과 충돌 방지).
    if (document.getElementById('modal-overlay')) return;

    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay command-palette-overlay';
    overlay.id = 'modal-overlay';
    overlay.innerHTML = `
      <div class="modal-box command-palette-box">
        <div class="cp-input-row">
          <span class="cp-input-icon">🔎</span>
          <input type="text" id="cp-input" class="cp-input" placeholder="카드 제목·내용, 사내고객/사외고객 통합 검색... (Esc로 닫기)" autocomplete="off">
        </div>
        <div class="cp-results" id="cp-results"></div>
      </div>
    `;
    document.body.appendChild(overlay);

    const items = buildCommandPaletteIndex();
    const input = overlay.querySelector('#cp-input');
    const results = overlay.querySelector('#cp-results');
    renderCommandPaletteResults(results, items, '');
    input.focus();

    input.addEventListener('input', () => renderCommandPaletteResults(results, items, input.value));

    results.addEventListener('click', (e) => {
      const btn = e.target.closest('.cp-result-item');
      if (!btn) return;
      closeModal(overlay);
      goToCommandPaletteItem(btn.dataset.kind, btn.dataset.id);
    });

    // 방향키로 결과 이동 + Enter로 선택(마우스 없이도 빠르게 쓸 수 있도록).
    input.addEventListener('keydown', (e) => {
      const allItems = Array.from(results.querySelectorAll('.cp-result-item'));
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (allItems.length === 0) return;
        const activeItem = results.querySelector('.cp-result-item.active');
        let idx = allItems.indexOf(activeItem);
        idx = e.key === 'ArrowDown' ? Math.min(idx + 1, allItems.length - 1) : Math.max(idx - 1, 0);
        allItems.forEach(el => el.classList.remove('active'));
        allItems[idx].classList.add('active');
        allItems[idx].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const target = results.querySelector('.cp-result-item.active') || allItems[0];
        if (target) {
          closeModal(overlay);
          goToCommandPaletteItem(target.dataset.kind, target.dataset.id);
        }
      }
    });

    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };
  }

  // Ctrl+K(Mac: Cmd+K) 전역 단축키. 브라우저 기본 동작(주소창 검색 등)을 막아야
  // 팔레트가 확실히 뜬다. 데이터 로딩이 끝나기 전(dataReady=false)에는 검색할
  // 대상이 없으므로 무시한다.
  document.addEventListener('keydown', (e) => {
    const isCmdK = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K');
    if (!isCmdK) return;
    e.preventDefault();
    if (typeof dataReady !== 'undefined' && !dataReady) return;
    openCommandPalette();
  });
