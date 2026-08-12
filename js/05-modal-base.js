/* ======================================================================
 * 05-modal-base.js
 * 모든 모달(팝업)이 공용으로 사용하는 열기/닫기 헬퍼
 * ====================================================================== */

  function removeExistingModal() {
    const existing = document.getElementById('modal-overlay');
    if (existing) existing.remove();
  }

  function closeModal(overlay) {
    if (overlay && overlay.parentNode) {
      overlay.parentNode.removeChild(overlay);
    }
  }

  // X버튼/Esc처럼 사용자가 "닫기"를 직접 누르는 두 경로(아래)는 이 함수를 거친다.
  // 모달을 여는 코드가 overlay._closeGuard = () => boolean 을 달아두면(예: AI
  // 요청이 진행 중일 때 닫으면 응답을 놓치는 걸 막기 위한 확인창), 그 함수가
  // false를 반환하는 동안은 닫히지 않는다. 아무것도 달지 않은 대부분의 모달은
  // 기존과 동일하게 바로 닫힌다. 각 모달 자신의 "취소/닫기" 버튼처럼 이미 자체
  // 코드로 닫기를 처리하는 경로는 이 훅을 타지 않으므로, 그런 버튼에서 같은
  // 확인창을 원한다면 모달 코드에서 직접 overlay._closeGuard를 호출해야 한다.
  function requestCloseModal(overlay) {
    if (overlay._closeGuard && !overlay._closeGuard()) return;
    closeModal(overlay);
  }

  // 모달 상단 제목 줄(아이콘 + 제목 + 닫기 X버튼)을 공통 마크업으로 생성.
  // icon은 생략 가능(빈 문자열이면 아이콘 없이 제목만).
  function modalHeaderHtml(icon, title) {
    return `<div class="modal-header-row">
      <h3 class="modal-title">${icon ? `<span class="modal-title-icon">${icon}</span>` : ''}<span class="modal-title-text">${title}</span></h3>
      <button type="button" class="modal-close-btn" data-modal-close data-tooltip="닫기 (Esc)">✕</button>
    </div>`;
  }

  // 업무 형태 토글처럼, 열려 있는 모달 안에서 사용자가 선택을 바꿀 때 헤더의
  // 아이콘/제목을 그 자리에서 갱신하기 위한 헬퍼.
  function updateModalHeader(overlay, icon, title) {
    const iconEl = overlay.querySelector('.modal-title-icon');
    const textEl = overlay.querySelector('.modal-title-text');
    // icon은 이모지 리터럴이거나 featureIcon()이 만든 <img> 마크업인데(둘 다
    // 항상 내부에서 만든 신뢰 가능한 문자열, 사용자 입력 아님), textContent로
    // 넣으면 <img> 태그가 이스케이프돼 글자 그대로 보이므로 innerHTML을 써야
    // 실제 이미지로 렌더링된다.
    if (iconEl) iconEl.innerHTML = icon;
    if (textEl) textEl.textContent = title;
  }

  // X 버튼과 Esc 키로 모달을 닫는 동작은 모든 모달에 공통이므로, 모달마다 개별
  // 이벤트를 연결하지 않고 document 레벨에서 한 번만 위임(delegation)해서 처리.
  document.addEventListener('click', (e) => {
    const closeBtn = e.target.closest('[data-modal-close]');
    if (!closeBtn) return;
    const overlay = closeBtn.closest('.modal-overlay');
    if (overlay) requestCloseModal(overlay);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const overlays = document.querySelectorAll('.modal-overlay');
    if (overlays.length > 0) requestCloseModal(overlays[overlays.length - 1]);
  });

  // Enter로 저장 - 가장 위에 떠 있는 모달의 기본 액션 버튼(.modal-actions
  // .btn-primary, 대부분 "저장" 버튼)을 클릭한 것과 동일하게 동작. X버튼/Esc
  // 닫기와 같은 이유로 모달마다 개별 연결하지 않고 여기 한 곳에서 위임 처리한다.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.isComposing) return; // 한글 조합 중 글자 확정 Enter까지 저장으로 새는 것 방지
    const overlays = document.querySelectorAll('.modal-overlay');
    if (overlays.length === 0) return;
    const overlay = overlays[overlays.length - 1];
    if (!overlay.contains(e.target)) return; // 다른 모달/배경 쪽 포커스는 무시

    const tag = e.target.tagName;
    if (tag === 'BUTTON') return; // 포커스된 버튼은 브라우저 기본 동작(그 버튼 클릭)에 맡김
    if (tag === 'TEXTAREA' && !(e.ctrlKey || e.metaKey)) return; // 줄바꿈은 그대로 - Ctrl/Cmd+Enter로 저장
    if (e.defaultPrevented) return; // 체크리스트 항목 추가, 문구 자동완성 선택 등 이미 자체 처리된 Enter는 건너뜀

    const saveBtn = overlay.querySelector('.modal-actions .btn-primary');
    if (!saveBtn || saveBtn.disabled) return;
    e.preventDefault();
    saveBtn.click();
  });

  // "상세 메모"/"요청 내용"/"민원 내용" 같은 본문 textarea(.field-group.notes-section
  // 안의 textarea)는 기본 높이를 3줄 정도로 작게 시작하되(위 CSS), 실제 내용이
  // 그보다 길면 스크롤 없이 전체가 다 보이도록 내용에 맞춰 자동으로 늘어난다.
  //  - 등록 모달: 처음엔 비어있으니 3줄로 작게 시작 -> 입력할수록 자동으로 커짐
  //  - 수정 모달: 이미 저장된 내용이 있으면 모달이 뜨자마자 그 내용 전체가
  //    보이도록 높이가 즉시 맞춰짐(스크롤 안에 숨어있지 않게)
  function autoResizeTextarea(el) {
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
  }

  // 타이핑하는 동안에도 계속 늘어나도록, document 레벨에서 한 번만 위임 처리
  // (모달마다 개별로 리스너를 연결할 필요 없음 - 새로 만드는 모달에도 자동 적용)
  document.addEventListener('input', (e) => {
    if (e.target.tagName === 'TEXTAREA' && e.target.closest('.field-group.notes-section')) {
      autoResizeTextarea(e.target);
    }
    // "관련 링크"(id가 -link로 끝나는 input) 칸에 타이핑하는 동안, AI 요약이
    // 이 값을 실제로 읽을 수 있는지 바로 아래 배지로 보여준다(classifyLink
    // 판단을 시각화 - js/28-ai-summary.js 참고).
    if (e.target.tagName === 'INPUT' && e.target.id.endsWith('-link')) {
      updateLinkAiStatusBadge(e.target);
    }
  });

  // 모달 내부에 [data-modal-dropzone] 요소가 있는 경우(현재 등록/상세 모달에는
  // 아직 없지만, 향후 모달 안에 파일·메일 첨부 전용 드롭존을 추가할 걸 대비한
  // 공용 훅) 그 요소에서 발생하는 드래그 이벤트가 배경 보드나 전역 window
  // 리스너(29-email-attach.js의 document 드롭 핸들러, 15-events-board.js의
  // 컬럼 드롭 핸들러)로 버블링되어 충돌하지 않도록 완전히 격리한다. 실제
  // 파일/메일 처리 로직은 각 모달이 'modal-dropzone:drop' 커스텀 이벤트를
  // 구독해서 자유롭게 구현하면 된다(어떤 모달이든 이 속성 하나만 붙이면
  // 자동으로 격리 처리됨 - 모달마다 개별로 연결할 필요 없음).
  function attachModalDropIsolation(zoneEl) {
    if (zoneEl.dataset.dropIsolated) return; // 같은 모달이 재렌더링돼도 중복 바인딩 방지
    zoneEl.dataset.dropIsolated = 'true';
    ['dragenter', 'dragover', 'dragleave'].forEach(eventName => {
      zoneEl.addEventListener(eventName, (e) => {
        e.preventDefault();
        e.stopPropagation(); // 전역 window/배경 보드로의 버블링 완전 차단
      });
    });
    zoneEl.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (typeof resetEmailDropOverlay === 'function') resetEmailDropOverlay();
      zoneEl.dispatchEvent(new CustomEvent('modal-dropzone:drop', { detail: { dataTransfer: e.dataTransfer } }));
    });
  }

  // 모달이 새로 열리는 순간(수정 모드처럼 이미 값이 채워진 상태 포함)에도 바로
  // 맞는 높이로 시작하도록, DOM에 .modal-overlay가 추가되는 걸 감지해서 처리.
  // 같은 관찰자에서, 모달이 하나라도 열려 있으면 배경(워크보드) 스크롤을 완전히
  // 잠그고 전부 닫히면 다시 풀어준다. 모달을 여는 코드는 파일마다 흩어져
  // 있지만(각 openXModal), 전부 document.body에 .modal-overlay를 추가/제거하는
  // 방식은 공통이므로, 그 DOM 변화 하나만 감지하면 모든 모달에 자동 적용된다.
  // 같은 이유로, 전역 메일 드롭존(29-email-attach.js) 상태 동기화도 개별
  // openTaskModal/openXxxModal 함수마다 따로 호출을 추가하는 대신 바로 이
  // 지점 하나에서 처리한다 - 새 모달 종류가 추가돼도 수정할 곳이 늘지 않는다.
  let openModalCount = 0;
  function lockBodyScroll() {
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
  }
  function unlockBodyScroll() {
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
  }
  new MutationObserver((mutations) => {
    mutations.forEach(m => {
      m.addedNodes.forEach(node => {
        if (node.nodeType === 1 && node.classList && node.classList.contains('modal-overlay')) {
          node.querySelectorAll('.field-group.notes-section textarea').forEach(autoResizeTextarea);
          // 수정 모달처럼 "관련 링크"에 이미 값이 채워진 채로 모달이 열리는
          // 경우에도, 타이핑을 기다리지 않고 여는 즉시 상태 배지를 보여준다.
          node.querySelectorAll('input[id$="-link"]').forEach(updateLinkAiStatusBadge);
          openModalCount++;
          lockBodyScroll();
          // 모달이 뜨는 즉시 화면에 남아있을 수 있는 전역 메일 드롭존 오버레이를
          // 강제로 숨긴다(드래그 도중 모달이 열리는 극단적 타이밍 대비 잔상 제거).
          if (typeof resetEmailDropOverlay === 'function') resetEmailDropOverlay();
          // 이 모달 안에 자체 드롭존이 있다면(현재는 없음) 이벤트 격리를 붙인다.
          node.querySelectorAll('[data-modal-dropzone]').forEach(attachModalDropIsolation);
        }
      });
      m.removedNodes.forEach(node => {
        if (node.nodeType === 1 && node.classList && node.classList.contains('modal-overlay')) {
          openModalCount = Math.max(0, openModalCount - 1);
          if (openModalCount === 0) unlockBodyScroll();
          // 모달이 닫힐 때도 한 번 더 정리해서, 모달이 열려있는 동안 억눌려있던
          // 드래그 상태가 닫힌 직후 잘못 남아있지 않도록 한다.
          if (typeof resetEmailDropOverlay === 'function') resetEmailDropOverlay();
        }
      });
    });
  }).observe(document.body, { childList: true });

  // 모달 내부 스크롤이 바닥/천장에 닿았을 때, 휠 이벤트가 배경으로 새어나가지
  // 않도록 하는 보조 안전장치. 실제 "배경이 같이 스크롤되는" 현상을 막는
  // 핵심은 CSS overscroll-behavior: contain(10-modals.css)과 위 body 스크롤
  // 잠금이고, 이 리스너는 구형 브라우저 등 overscroll-behavior 미지원 환경을
  // 대비한 보강 장치다.
  document.addEventListener('wheel', (e) => {
    if (e.target.closest('.modal-overlay')) e.stopPropagation();
  }, { passive: true });

  // 마감일 퀵칩(오늘/+3일/+7일/+30일/직접입력) 공용 바인딩 - 업무수정/업무추가/
  // 사내고객/사외고객/수시업무 수정 모달이 모두 같은 마크업(due-chip-row +
  // date input)을 쓰므로 한 곳에만 둔다. idPrefix는 각 모달의 DOM id 접두사
  // (예: 'm', 'r', 'c', 'am')이고, #${idPrefix}-due / #${idPrefix}-due-chip-row가
  // 이미 마크업에 있어야 한다. 기존 마감일이 오늘/+3일/+7일/+30일 중 하나와
  // 정확히 일치하면 그 칩을, 아니면 "직접입력" 칩을 활성화한 채 날짜 피커를 보여준다.
  function bindDueChipRow(overlay, idPrefix) {
    const dueInput = overlay.querySelector(`#${idPrefix}-due`);
    const chipRow = overlay.querySelector(`#${idPrefix}-due-chip-row`);
    if (!dueInput || !chipRow) return;

    const setChipActive = (daysKey) => {
      chipRow.querySelectorAll('.due-chip').forEach(chip => {
        chip.classList.toggle('active', chip.dataset.days === String(daysKey));
      });
    };
    const daysFromToday = (dateStr) => {
      if (!dateStr) return null;
      const diffMs = new Date(dateStr) - new Date(todayStr());
      return Math.round(diffMs / 86400000);
    };

    const initialDueDays = daysFromToday(dueInput.value);
    if ([0, 3, 7, 30].includes(initialDueDays)) {
      setChipActive(initialDueDays);
      dueInput.classList.add('hidden');
    } else {
      setChipActive('custom');
      dueInput.classList.remove('hidden');
    }

    chipRow.querySelectorAll('.due-chip').forEach(chip => {
      chip.addEventListener('click', () => {
        if (chip.dataset.days === 'custom') {
          setChipActive('custom');
          dueInput.classList.remove('hidden');
          dueInput.focus();
        } else {
          setChipActive(chip.dataset.days);
          dueInput.classList.add('hidden');
          const d = new Date();
          d.setDate(d.getDate() + parseInt(chip.dataset.days, 10));
          dueInput.value = d.toISOString().slice(0, 10);
        }
      });
    });
    dueInput.addEventListener('change', () => {
      setChipActive('custom');
      dueInput.classList.remove('hidden');
    });
  }

  // 모든 모달을 상단 제목 줄(헤더)을 마우스 좌클릭으로 눌러서 좌우로 끌어 옮길 수
  // 있게 함. 개별 모달 파일마다 따로 연결할 필요 없이, document 레벨 이벤트
  // 위임 한 곳에서 처리하므로 새로 만드는 모달에도 자동으로 적용됨.
  (function setupModalDragging() {
    let draggingBox = null;
    let startClientX = 0;
    let startOffsetX = 0;

    document.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return; // 좌클릭만
      const header = e.target.closest('.modal-header-row');
      if (!header) return;
      if (e.target.closest('.modal-close-btn')) return; // X 버튼은 드래그 대상 아님
      const box = header.closest('.modal-box');
      if (!box) return;

      draggingBox = box;
      startClientX = e.clientX;
      const match = /translateX\(([-\d.]+)px\)/.exec(box.style.transform || '');
      startOffsetX = match ? parseFloat(match[1]) : 0;
      // 드래그를 시작하면 등장 애니메이션(modal-pop)을 영구적으로 꺼버린다.
      // .modal-dragging 클래스를 뗄 때 애니메이션 속성이 none -> 다시 활성 값으로
      // 바뀌면 브라우저가 애니메이션을 처음부터 재생시켜서, 마우스를 놓는 순간
      // 모달이 원래 위치로 튕겨 돌아가는 버그가 있었음. 인라인 스타일로 직접,
      // 그리고 계속 유지되도록 꺼서 해결.
      box.style.animation = 'none';
      box.classList.add('modal-dragging');
      e.preventDefault(); // 드래그 중 텍스트 선택되는 것 방지
    });

    document.addEventListener('mousemove', (e) => {
      if (!draggingBox) return;
      const dx = e.clientX - startClientX;
      draggingBox.style.transform = `translateX(${startOffsetX + dx}px)`;
    });

    document.addEventListener('mouseup', () => {
      if (draggingBox) draggingBox.classList.remove('modal-dragging');
      draggingBox = null;
    });
  })();

