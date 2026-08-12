/* ======================================================================
 * 15-events-board.js
 * 칸반 보드 탭 툴바 버튼 + 카드 드래그앤드롭/체크박스/이동 버튼 이벤트
 * ====================================================================== */

  // 카드/컬럼 관련 클릭 이벤트는 모두 위임(delegation) 구조로 스크립트 로드
  // 시 딱 한 번만 등록한다. 예전에는 render()/refreshBoardColumns()가 새로
  // 그려진 카드마다 리스너를 다시 붙였는데(attachCardEvents/
  // attachColumnContentEvents), 업무가 많아질수록(카드 수 × 리스너 종류)
  // 재렌더 때마다 수백 개의 리스너를 새로 만들고 버리는 비용이 커져 체감
  // 랙(심하면 응답없음)의 원인이 됐다. 위임 구조에서는 카드가 몇 개든, 몇
  // 번을 다시 그리든 리스너 개수가 항상 고정(이벤트 종류당 1개)이다.
  // "관리 도구" 드롭다운/정렬 드롭다운을 여닫는 로직도 예전엔 별개의 문서
  // 리스너 + 각 메뉴/버튼의 stopPropagation()으로 처리했는데, 그 메뉴/버튼
  // 로직까지 전부 이 문서 리스너 하나로 위임하면서 stopPropagation 대신
  // "특정 대상이면 처리 후 return, 아니면 맨 끝의 바깥-클릭 처리로 폴백"
  // 순서로 동일한 동작을 재현한다(같은 엘리먼트에 등록된 여러 리스너는
  // stopPropagation으로 서로를 막을 수 없기 때문 - stopImmediatePropagation
  // 필요). board-tools-btn/board-tools-menu는 attachBoardEvents()에서
  // 여전히 개별 바인딩 + stopPropagation()으로 처리하므로(그 두 엘리먼트는
  // render()마다 항상 한두 개뿐이라 위임 전환의 실익이 없음) 이 리스너까지
  // 전파되지 않는다.
  document.addEventListener('click', async (e) => {
    const moveBtn = e.target.closest('.move-btn');
    if (moveBtn) {
      e.stopPropagation();
      const taskId = moveBtn.dataset.id;
      const task = tasks.find(t => t.id === taskId);
      if (!task) return;
      const currentIdx = COLUMNS.indexOf(task.status);
      const nextIdx = moveBtn.classList.contains('move-left') ? currentIdx - 1 : currentIdx + 1;
      if (nextIdx >= 0 && nextIdx < COLUMNS.length) {
        const prevCol = task.status;
        const wasCompleted = task.status === '완료';
        task.status = COLUMNS[nextIdx];
        if (task.status === '완료') {
          if (!task.processedDate) task.processedDate = todayStr();
          task.completedAt = todayStr();
          logCompletion(task);
        } else if (wasCompleted) {
          // 완료 상태에서 되돌아간 경우 - 더 이상 유효하지 않은 완료 시점 정보를
          // 지워서, 나중에 다시 완료 처리될 때 processedDate/completedAt이
          // 최초 완료일에 고정되지 않고 새로 채워지게 한다(2026-08-04 점검).
          task.completedAt = '';
        }
        animateCardsFlip([taskId], () => refreshBoardColumns([prevCol, task.status]));
        if (!wasCompleted && task.status === '완료') triggerCompletionStamp([taskId]);
        const ok = await saveTasks();
        // Plan Ref: docs/01-plan/features/board-status-sync.plan.md §3.1 FR-05
        await syncSourceRecordStatus(task);
        if (ok) showToast(`'${task.status}' 상태로 이동되었습니다.`);
      }
      return;
    }

    // 카드 우측 상단 Hover 미니 ✓ 아이콘 - 마우스를 올렸을 때만 나타나며(CSS),
    // 클릭 시 검토 단계를 건너뛰고 바로 완료 처리한다.
    const quickDoneBtn = e.target.closest('.card-quick-done-btn');
    if (quickDoneBtn) {
      e.stopPropagation();
      await completeTaskQuickly(quickDoneBtn.dataset.id);
      return;
    }

    // 체크박스 클릭 자체는 change 리스너가 선택 토글을 처리하므로 여기서는
    // 카드 본문 클릭(상세 모달 열기)으로 오인되지 않도록 그냥 무시만 한다.
    if (e.target.closest('.card-select-checkbox')) return;

    // 정렬 버튼 3개(우선순위/마감임박순/업무명)를 드롭다운 1개로 묶은 UI.
    // 토글 버튼은 열림/닫힘만 담당하고, 실제 정렬 로직은 옵션 버튼에서 처리한다.
    const sortToggle = e.target.closest('.sort-dropdown-toggle');
    if (sortToggle) {
      const col = sortToggle.dataset.col;
      const prevOpenCol = sortDropdownOpenCol;
      sortDropdownOpenCol = sortDropdownOpenCol === col ? null : col;
      const colsToRefresh = new Set([col]);
      if (prevOpenCol && prevOpenCol !== col) colsToRefresh.add(prevOpenCol);
      refreshBoardColumns([...colsToRefresh]);
      return;
    }

    const sortOptionBtn = e.target.closest('.sort-option-btn');
    if (sortOptionBtn) {
      const col = sortOptionBtn.dataset.col;
      const config = columnSortOrder[col] || { primary: 'date', dateSort: 'asc', titleSort: 'asc' };
      if (sortOptionBtn.classList.contains('priority-sort-btn')) {
        if (config.primary === 'priority') config.dateSort = config.dateSort === 'asc' ? 'desc' : 'asc';
        else config.primary = 'priority';
      } else if (sortOptionBtn.classList.contains('date-sort-btn')) {
        if (config.primary === 'date') config.dateSort = config.dateSort === 'asc' ? 'desc' : 'asc';
        else config.primary = 'date';
      } else if (sortOptionBtn.classList.contains('title-sort-btn')) {
        if (config.primary === 'title') config.titleSort = config.titleSort === 'asc' ? 'desc' : 'asc';
        else config.primary = 'title';
      }
      columnSortOrder[col] = config;
      sortDropdownOpenCol = null;
      // 정렬 순서가 바뀌는 건 그 컬럼 하나만의 일이라 부분 렌더링으로 충분하다.
      refreshBoardColumns([col]);
      return;
    }

    // 드롭다운 메뉴 안(옵션 버튼 제외 - 위에서 이미 처리하고 return됨) 클릭은
    // 옵션을 고르기 전에 메뉴가 먼저 닫혀버리지 않도록 "바깥 클릭"으로 취급하지 않는다.
    if (e.target.closest('.sort-dropdown-menu')) return;

    // 지연 렌더링 "더 보기" - 컬럼에 잘려 있던 카드를 CARD_RENDER_BATCH개씩 더 그린다.
    const loadMoreBtn = e.target.closest('.load-more-btn');
    if (loadMoreBtn) {
      const col = loadMoreBtn.dataset.col;
      columnVisibleCount[col] = (columnVisibleCount[col] || CARD_RENDER_BATCH) + CARD_RENDER_BATCH;
      refreshBoardColumns([col]);
      return;
    }

    const card = e.target.closest('.card');
    if (card) {
      if (e.target.closest('.card-select-wrap')) return;
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        toggleTaskSelection(card.dataset.id);
        return;
      }
      openTaskModal(card.dataset.id);
      return;
    }

    // 여기까지 내려왔다는 건 카드/메뉴/버튼 어디에도 해당하지 않는 "진짜
    // 바깥"을 클릭했다는 뜻이므로, 열려 있던 관리 도구 메뉴/정렬 드롭다운을
    // 닫는다. board-tools-btn/board-tools-menu 자체 클릭은 attachBoardEvents()의
    // stopPropagation()으로 이 리스너까지 전파되지 않으므로 별도 예외 처리가 필요 없다.
    if (boardToolsMenuOpen) {
      boardToolsMenuOpen = false;
      render();
    }
    if (sortDropdownOpenCol) {
      const col = sortDropdownOpenCol;
      sortDropdownOpenCol = null;
      refreshBoardColumns([col]);
    }
  });

  // 카드 선택 체크박스/컬럼 "전체 선택" 체크박스 - change 이벤트도 위임으로
  // 한 번만 등록한다.
  document.addEventListener('change', (e) => {
    const checkbox = e.target.closest('.card-select-checkbox');
    if (checkbox) {
      toggleTaskSelection(checkbox.dataset.id);
      return;
    }
    // 컬럼별 "전체 선택" - 체크하면 그 컬럼에 현재 매칭되는(필터/검색 반영된)
    // 카드를 모두 selectedTaskIds 에 담고, 실제 이동/삭제는 상단 공용 선택
    // 액션 바에서 처리한다. 지연 렌더링(Lazy rendering)으로 일부 카드만 화면에
    // 그려져 있을 수 있으므로, DOM이 아니라 렌더링 시점에 기록해둔
    // columnAllIds(11-render-board.js)를 기준으로 전체를 선택한다.
    const selectAll = e.target.closest('.col-select-all-checkbox');
    if (selectAll) {
      const col = selectAll.dataset.col;
      const idsInCol = columnAllIds[col] || [];
      if (selectAll.checked) idsInCol.forEach(id => selectedTaskIds.add(id));
      else idsInCol.forEach(id => selectedTaskIds.delete(id));
      // 선택 상태(카드 강조)는 그 컬럼 카드들에만 영향을 주지만, 상단 공용
      // 선택 액션 바(선택 건수/이동/삭제 버튼)는 툴바 영역이라 부분 렌더링
      // 대상이 아니므로 여기서는 전체 render()를 유지한다.
      render();
    }
  });

  // 드래그앤드롭도 동일하게 위임 - 컬럼(.board-col)과 카드(.card) 엘리먼트가
  // 부분/전체 렌더링으로 몇 번을 다시 그려지든 이 리스너들은 다시 등록할
  // 필요가 없다(예전엔 매 렌더마다 컬럼 수만큼, 카드 수만큼 다시 붙였음).
  document.addEventListener('dragover', (e) => {
    const col = e.target.closest('.board-col');
    if (!col) return;
    e.preventDefault();
    // 주의: 여기서는 stopPropagation()을 호출하지 않는다. document 레벨
    // 전역 dragover(29-email-attach.js)가 계속 dropEffect를 'copy'로
    // 갱신해줘야 브라우저가 드롭 가능 커서를 정상적으로 유지한다 - 여기서
    // 막아버리면 컬럼 위에서 커서가 "금지" 아이콘으로 바뀌는 부작용이 생김.
    // 실제로 이벤트가 중복 처리되면 안 되는 지점은 실제 상태 변경이 일어나는
    // 'drop' 하나뿐이라, stopPropagation은 drop 핸들러에만 둔다.
    col.classList.add('drag-over');
  });

  document.addEventListener('dragleave', (e) => {
    const col = e.target.closest('.board-col');
    if (!col) return;
    // 컬럼 안의 카드 등 자식 엘리먼트로 마우스가 옮겨갈 때도 dragleave가
    // 발생한다. relatedTarget이 여전히 이 컬럼 내부 요소라면 실제로 컬럼을
    // 벗어난 게 아니므로 하이라이트를 지우지 않는다(자식 위를 지날 때마다
    // drag-over 클래스가 반짝이며 켜졌다 꺼지던 문제 해결).
    if (e.relatedTarget && col.contains(e.relatedTarget)) return;
    col.classList.remove('drag-over');
  });

  document.addEventListener('drop', async (e) => {
    const col = e.target.closest('.board-col');
    if (!col) return;
    e.preventDefault();
    // 이 드롭은 컬럼이 전담 처리한다 - document 레벨 전역 메일 드롭
    // 핸들러(29-email-attach.js)도 document에 등록돼 있어 같은 노드의
    // 리스너라, stopPropagation()으로는 서로를 막을 수 없다(파일 상단
    // 주석 §"stopImmediatePropagation 필요" 참고) - 실제로 이 줄이
    // stopPropagation()이던 동안은 아웃룩 메일을 컬럼에 드롭하면 29의
    // 전역 핸들러도 같은 드롭을 다시 파싱해 기본 상태('대기')로 중복
    // 모달을 열려고 시도하는 버그가 있었다(2026-08-12 Gap Analysis에서
    // 발견). stopImmediatePropagation()이어야 같은 document 노드에 나중에
    // 등록된 29의 리스너까지 확실히 막는다.
    e.stopImmediatePropagation();
    col.classList.remove('drag-over');

    // 아웃룩 메일(또는 다른 외부 콘텐츠) 드롭 - 카드 이동이 아니라 메일
    // 파싱 → 새 업무 모달 흐름(29-email-attach.js)으로 넘긴다.
    if (isExternalDragEvent(e)) {
      if (!dataReady) {
        showToast('데이터를 불러오는 중입니다. 잠시 후 다시 시도해주세요.');
        return;
      }
      try {
        await handleEmailDropOnColumn(e.dataTransfer, col.dataset.col);
      } catch (err) {
        console.error('보드 컬럼 메일 드롭 처리 실패:', err);
        showToast('메일 내용을 읽는 중 오류가 발생했습니다.');
      }
      return;
    }

    let idsToMove;
    try {
      idsToMove = JSON.parse(e.dataTransfer.getData('text/plain'));
      if (!Array.isArray(idsToMove)) idsToMove = [idsToMove];
    } catch (err) {
      idsToMove = [e.dataTransfer.getData('text/plain')];
    }
    const targetCol = col.dataset.col;

    let movedCount = 0;
    const newlyCompleted = [];
    const changedTasks = [];
    // 대상 컬럼뿐 아니라, 카드가 빠져나가는 원래 컬럼도 함께 다시 그려야
    // 카드가 옛 컬럼에 남아 보이는 문제가 없다.
    const affectedCols = new Set([targetCol]);
    idsToMove.forEach(taskId => {
      const task = tasks.find(t => t.id === taskId);
      if (task && task.status !== targetCol) {
        affectedCols.add(task.status);
        const wasCompleted = task.status === '완료';
        task.status = targetCol;
        if (targetCol === '완료') {
          if (!task.processedDate) task.processedDate = todayStr();
          task.completedAt = todayStr();
          logCompletion(task);
          if (!wasCompleted) newlyCompleted.push(task);
        } else if (wasCompleted) {
          task.completedAt = '';
        }
        changedTasks.push(task);
        movedCount++;
      }
    });

    if (movedCount > 0) {
      idsToMove.forEach(id => selectedTaskIds.delete(id));
      // 전체 보드를 다시 그리지 않고, 실제로 카드가 옮겨간/옮겨온 컬럼만
      // 부분적으로 다시 그려서 드래그 앤 드롭 체감 랙을 줄인다.
      animateCardsFlip(idsToMove, () => refreshBoardColumns([...affectedCols]));
      triggerCompletionStamp(newlyCompleted.map(t => t.id));
      await saveTasks();
      // Plan Ref: docs/01-plan/features/board-status-sync.plan.md §3.1 FR-05
      for (const t of changedTasks) await syncSourceRecordStatus(t);
      showToast(movedCount > 1 ? `${movedCount}건이 '${targetCol}' 상태로 이동되었습니다.` : `'${targetCol}' 상태로 이동되었습니다.`);
    }
  });

  document.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    const id = card.dataset.id;
    // 체크(선택)된 카드가 2개 이상이고, 그 중 하나를 드래그하는 경우 -> 선택된 것 전부를 함께 이동.
    // 선택 안 된 카드를 드래그하면 원래대로 그 카드 하나만 이동.
    const isPartOfMultiSelect = selectedTaskIds.has(id) && selectedTaskIds.size > 1;
    const idsToMove = isPartOfMultiSelect ? Array.from(selectedTaskIds) : [id];
    e.dataTransfer.setData('text/plain', JSON.stringify(idsToMove));
    idsToMove.forEach(movingId => {
      const el = document.querySelector(`.card[data-id="${movingId}"]`);
      if (el) el.classList.add('dragging');
    });

    // 드래그를 시작하면, 지금 옮길 수 있는(=드롭하면 실제로 상태가 바뀌는)
    // 컬럼들을 은은하게 하이라이트해서 "여기로 놓을 수 있다"를 바로 보여준다.
    // 옮기는 카드들이 전부 같은 상태에서 왔다면 그 컬럼만 빼고, 여러 상태가
    // 섞여 있으면(다중 선택) 어차피 어느 컬럼이든 의미가 있을 수 있어 전부 표시.
    const draggedTasks = idsToMove.map(mid => tasks.find(t => t.id === mid)).filter(Boolean);
    const distinctStatuses = new Set(draggedTasks.map(t => t.status));
    const excludeStatus = distinctStatuses.size === 1 ? [...distinctStatuses][0] : null;
    document.querySelectorAll('.board-col').forEach(colEl => {
      if (colEl.dataset.col !== excludeStatus) colEl.classList.add('drop-target');
    });
  });

  document.addEventListener('dragend', (e) => {
    if (!e.target.closest('.card')) return;
    document.querySelectorAll('.card.dragging').forEach(el => el.classList.remove('dragging'));
    document.querySelectorAll('.board-col.drop-target').forEach(el => el.classList.remove('drop-target'));
  });

  // 카드가 다른 컬럼(또는 정렬 위치)으로 이동할 때, 새로고침처럼 뚝 끊기지
  // 않고 원래 있던 자리에서 새 자리까지 부드럽게 미끄러지듯 보이게 하는
  // FLIP(First-Last-Invert-Play) 애니메이션 헬퍼.
  //   1) 이동 전 카드 위치를 기록(First)
  //   2) 실제 상태 변경 + render() 실행 -> 카드가 새 위치에 다시 그려짐(Last)
  //   3) 옛 위치 - 새 위치 만큼 즉시(트랜지션 없이) 반대로 밀어놓고(Invert)
  //   4) 다음 프레임에 트랜지션을 켜고 원위치(0,0)로 되돌려서 실제로는
  //      옛 위치 -> 새 위치로 미끄러져 이동하는 것처럼 보이게 한다(Play)
  function animateCardsFlip(ids, mutateAndRender) {
    const firstRects = {};
    ids.forEach(id => {
      const el = document.querySelector(`.card[data-id="${id}"]`);
      if (el) firstRects[id] = el.getBoundingClientRect();
    });

    mutateAndRender();

    requestAnimationFrame(() => {
      ids.forEach(id => {
        const first = firstRects[id];
        const el = document.querySelector(`.card[data-id="${id}"]`);
        if (!el || !first) return;
        const last = el.getBoundingClientRect();
        const dx = first.left - last.left;
        const dy = first.top - last.top;
        if (!dx && !dy) return; // 같은 자리면 애니메이션 불필요

        el.style.transition = 'none';
        el.style.transform = `translate(${dx}px, ${dy}px)`;
        el.classList.add('card-flip-landing');

        // 강제 리플로우 후 트랜지션을 켜고 원위치로 - 다음 프레임으로 한 번
        // 더 미뤄야 브라우저가 위 transform을 "시작 상태"로 확실히 인식한다.
        requestAnimationFrame(() => {
          el.style.transition = 'transform 0.3s cubic-bezier(0.22, 1, 0.36, 1)';
          el.style.transform = '';
          el.addEventListener('transitionend', () => {
            el.style.transition = '';
            el.classList.remove('card-flip-landing');
          }, { once: true });
        });
      });
    });
  }

  // Design Ref: docs/02-design/features/completion-stamp-animation.design.md
  // 새로 '완료'로 전환된 카드(들) 위에 도장 애니메이션을 잠깐 보여준다.
  // FLIP 애니메이션(animateCardsFlip)이 카드를 완료 컬럼까지 옮기는 데 0.3초가
  // 걸리므로, 그 이후 최신 DOM에서 카드를 다시 찾아 도장을 붙인다(부분
  // 렌더링으로 카드 엘리먼트 자체가 새로 만들어지기 때문에 미리 참조를
  // 들고 있을 수 없음). 토글이 꺼져 있으면 타이머조차 걸지 않는다(FR-03).
  function triggerCompletionStamp(ids) {
    if (!completionStampEnabled || !ids || ids.length === 0) return;
    setTimeout(() => {
      ids.forEach(id => {
        const card = document.querySelector(`.card[data-id="${id}"]`);
        if (!card) return;
        const stamp = document.createElement('div');
        stamp.className = 'completion-stamp';
        stamp.innerHTML = '<span class="completion-stamp-badge">Complete</span>';
        card.appendChild(stamp);
        setTimeout(() => stamp.remove(), 1600);
      });
    }, 320);
  }

  // Quick 완료 처리 - 모달을 열지 않고 카드를 바로 '완료'로 이동시킨다. 카드 좌측
  // 상단 체크박스와, 카드에 마우스를 올렸을 때 나타나는 우측 상단 미니 ✓ 아이콘
  // 둘 다 이 함수를 공유한다(move-btn과 동일한 완료 처리 로직: 처리일/완료일 기록,
  // 완료 이력 적재, 영업요청·고객요청 원본 레코드 동기화).
  async function completeTaskQuickly(taskId) {
    const task = tasks.find(t => t.id === taskId);
    if (!task || task.status === '완료') return;
    const prevCol = task.status;
    task.status = '완료';
    if (!task.processedDate) task.processedDate = todayStr();
    task.completedAt = todayStr();
    logCompletion(task);
    animateCardsFlip([taskId], () => refreshBoardColumns([prevCol, '완료']));
    triggerCompletionStamp([taskId]);
    const ok = await saveTasks();
    await syncSourceRecordStatus(task);
    if (ok) showToast('완료 처리되었습니다.');
  }

  // 다중 선택(체크박스/카드 본문 Ctrl+클릭 공용) - 선택 목록을 토글하고, 화면
  // 밖으로 걸쳐 있던 카드가 선택되는 순간엔 자동으로 스크롤해서 온전히 보이게
  // 한다. 선택 해제할 땐 화면이 갑자기 움직이면 오히려 산만하므로 스크롤하지
  // 않는다.
  function toggleTaskSelection(id) {
    if (selectedTaskIds.has(id)) {
      selectedTaskIds.delete(id);
      render();
    } else {
      selectedTaskIds.add(id);
      render();
      scrollCardIntoView(id);
    }
  }

  // render()가 DOM을 통째로 다시 그리므로, 방금 선택한 카드는 새로 생성된
  // 엘리먼트다. 레이아웃이 실제로 반영된 다음 프레임에 스크롤 위치를 계산해야
  // 정확하므로 requestAnimationFrame으로 한 박자 미룬다(카드 착지 애니메이션과
  // 동일한 패턴). 컬럼 자체는 별도 스크롤 영역이 아니라 페이지가 함께
  // 스크롤되는 구조라, scrollIntoView가 알아서 가장 가까운 스크롤 컨테이너
  // (문서 전체)를 부드럽게 움직여준다. 카드 상/하단 여백은 CSS
  // scroll-margin(07-board-cards.css)으로 처리해서 헤더에 가려지거나 화면
  // 경계에 딱 붙지 않게 한다.
  function scrollCardIntoView(id) {
    requestAnimationFrame(() => {
      const el = document.querySelector(`.card[data-id="${id}"]`);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    });
  }

  // 드래그 앤 드롭/카드 이동/완료 처리처럼 "카드 몇 개가 특정 컬럼 사이를
  // 오가는" 작업은, 굳이 헤더·통계·툴바까지 포함한 앱 전체를 다시 그리는
  // render() 대신 실제로 바뀐 컬럼(들)의 DOM만 다시 그린다. 카드 수가 많아질수록
  // (특히 드래그 중 dragover 등 잦은 이벤트와 맞물릴 때) 체감 랙이 크게 줄어든다.
  // 대상 컬럼 엘리먼트를 하나라도 찾지 못하면(현재 탭이 board가 아니게 바뀌는
  // 등 예상치 못한 상황) 안전하게 전체 render()로 폴백한다.
  function refreshBoardColumns(colNames) {
    const uniqueCols = [...new Set(colNames)];
    const colEls = uniqueCols.map(col => document.querySelector(`.board-col[data-col="${col}"]`));
    if (colEls.some(el => !el)) {
      render();
      return;
    }
    // 카드/버튼 이벤트는 파일 상단에서 위임(delegation)으로 한 번만 등록되어
    // 있으므로, 여기서는 innerHTML만 새로 그리면 된다(예전엔 컬럼마다
    // attachColumnContentEvents(colEls[i])로 매번 다시 붙였음).
    uniqueCols.forEach((col, i) => {
      colEls[i].innerHTML = buildColumnInnerHtml(col);
    });
    refreshStatsRow();
  }

  // 부분 렌더링 시에도 상단 통계 칩(진행 중/지연됨/이번달 완료)과 완료 현황
  // 도넛 차트는 실제 최신 값으로 갱신한다 - 그 외(헤더/탭 배지/알림 배너 등)는
  // 다음 전체 render() 때 자연스럽게 갱신되며, 카드 이동만으로는 잘 안 바뀌는
  // 값들이라 매번 다시 그리지 않아도 체감상 문제되지 않는다.
  function refreshStatsRow() {
    const stats = computeStats();
    const activeEl = document.querySelector('#stat-active-chip .num');
    if (activeEl) activeEl.textContent = stats.activeCount;
    const overdueEl = document.querySelector('#stat-overdue-chip .num');
    if (overdueEl) overdueEl.textContent = stats.overdueCount;
    const completedEl = document.querySelector('#stat-completed-chip .num');
    if (completedEl) completedEl.textContent = stats.completedThisMonth;
    if (typeof initOrUpdateChart === 'function') initOrUpdateChart(stats);
  }

  function attachBoardEvents() {
    // 카드/컬럼 콘텐츠 이벤트(드래그앤드롭, 클릭, 체크박스, 정렬, 더보기 등)는
    // 파일 상단에서 위임(delegation)으로 스크립트 로드 시 한 번만 등록되므로
    // 여기서 다시 붙일 필요가 없다(예전 attachCardEvents() 호출 제거).

    const boardToolsBtn = document.getElementById('board-tools-btn');
    const boardToolsMenu = document.getElementById('board-tools-menu');
    const boardToolsCloseBtn = document.getElementById('board-tools-close-btn');
    if (boardToolsBtn) {
      boardToolsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        boardToolsMenuOpen = !boardToolsMenuOpen;
        render();
      });
    }
    if (boardToolsMenu) {
      // 메뉴 안에서 어떤 버튼을 클릭해도(모달을 여는 동작 포함) 메뉴는 계속
      // 열려 있어야 하므로, 클릭이 문서로 버블링되어 바깥쪽 클릭으로 오인되지
      // 않도록 막아주기만 한다. 닫는 것은 오직 "닫기" 버튼뿐이다.
      boardToolsMenu.addEventListener('click', (e) => e.stopPropagation());
    }
    if (boardToolsCloseBtn) {
      boardToolsCloseBtn.addEventListener('click', () => {
        boardToolsMenuOpen = false;
        render();
      });
    }
    // CSS의 max-height(85vh 등)는 뷰포트 자체 높이만 볼 뿐, 버튼이 화면 아래쪽에
    // 있어서 메뉴가 열리는 지점부터 이미 여유 공간이 얼마 없는 경우까지는 고려하지
    // 못한다. 그래서 열릴 때마다 "버튼 아래부터 화면 끝까지 남은 실제 공간"을
    // 직접 측정해 max-height를 덮어써서, 어떤 스크롤 위치에서 열어도 메뉴 전체가
    // 항상 뷰포트 안에 들어오고(화면 스크롤 없이) 넘치는 항목만 내부 스크롤되게 한다.
    if (boardToolsMenu && boardToolsMenuOpen) {
      const margin = 12;
      const availableBelow = window.innerHeight - boardToolsMenu.getBoundingClientRect().top - margin;
      boardToolsMenu.style.maxHeight = Math.max(200, availableBelow) + 'px';
    }

    const filterSelect = document.getElementById('filter-select');
    if (filterSelect) {
      filterSelect.addEventListener('change', (e) => {
        currentFilter = e.target.value;
        render();
      });
    }

    // 업무구분(카테고리) 드롭다운 - 사내고객/사외고객/수시업무/정기업무 등 출처별로
    // 선택 즉시 필터링. 같은 버튼 방식(category-filter-btn)이었던 이전 UI를
    // select 하나로 통합해서 툴바 가로 공간을 절약했다.
    const categoryFilterSelect = document.getElementById('category-filter-select');
    if (categoryFilterSelect) {
      categoryFilterSelect.addEventListener('change', (e) => {
        boardCategoryFilter = e.target.value || null;
        render();
      });
    }

    const pasteEmailBtn = document.getElementById('paste-email-btn');
    if (pasteEmailBtn) {
      pasteEmailBtn.addEventListener('click', openEmailPasteModal);
    }

    const manageTypesBtn = document.getElementById('manage-types-btn');
    if (manageTypesBtn) {
      manageTypesBtn.addEventListener('click', openTypeManageModal);
    }

    // Design Ref: board-card-view-mode. 두 버튼 다 같은 위치에서 렌더되므로
    // 이미 선택된 모드를 다시 눌러도 무해하게 그대로 유지(불필요한 저장/재렌더만 스킵).
    // board-tools-btn/menu와 마찬가지로 위임 대상이 아니다 - 카드/행처럼
    // 업무 개수에 비례해 늘어나는 반복 엘리먼트가 아니라 항상 2개뿐인
    // 고정 툴바 버튼이라, attachBoardEvents()의 다른 싱글턴 바인딩(위
    // pasteEmailBtn/manageTypesBtn)과 같은 방식(매 render() 후 재바인딩)을
    // 그대로 따른다(2026-08-12 Gap Analysis에서 "유일하게 남은 forEach"로
    // 지적됐지만, 개수가 늘지 않으므로 위임 전환의 실익이 없어 의도적으로 제외).
    document.querySelectorAll('.view-mode-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.mode;
        if (mode === boardCardViewMode) return;
        boardCardViewMode = mode;
        saveBoardCardViewMode();
        render();
      });
    });

    const aiSettingsBtn = document.getElementById('ai-settings-btn');
    if (aiSettingsBtn) {
      aiSettingsBtn.addEventListener('click', openAiSettingsModal);
    }

    const archiveBtn = document.getElementById('archive-btn');
    if (archiveBtn) {
      archiveBtn.addEventListener('click', openArchiveModal);
    }

    const trendChartBtn = document.getElementById('trend-chart-btn');
    if (trendChartBtn) {
      trendChartBtn.addEventListener('click', openTrendModal);
    }

    const phrasesManageBtn = document.getElementById('phrases-manage-btn');
    if (phrasesManageBtn) {
      phrasesManageBtn.addEventListener('click', openPhrasesManageModal);
    }

    const pptReportBtn = document.getElementById('ppt-report-btn');
    if (pptReportBtn) {
      pptReportBtn.addEventListener('click', openPptReportModal);
    }

    const localFileSyncBtn = document.getElementById('local-file-sync-btn');
    if (localFileSyncBtn) {
      localFileSyncBtn.addEventListener('click', selectLocalFile);
    }

    const exportCsvBtn = document.getElementById('export-csv-btn');
    if (exportCsvBtn) {
      exportCsvBtn.addEventListener('click', exportToCsv);
    }

    const exportBtn = document.getElementById('export-btn');
    if (exportBtn) {
      exportBtn.addEventListener('click', exportToJson);
    }

    const exportDirBtn = document.getElementById('export-dir-btn');
    if (exportDirBtn) {
      exportDirBtn.addEventListener('click', async () => {
        const ok = await pickExportDirectory();
        if (ok) render();
      });
    }

    const exportDirClearBtn = document.getElementById('export-dir-clear-btn');
    if (exportDirClearBtn) {
      exportDirClearBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        await clearExportDirectory();
        render();
      });
    }

    const resetDataBtn = document.getElementById('reset-data-btn');
    if (resetDataBtn) {
      resetDataBtn.addEventListener('click', openResetDataModal);
    }

    const fullResetBtn = document.getElementById('full-reset-btn');
    if (fullResetBtn) {
      fullResetBtn.addEventListener('click', openFullResetModal);
    }

    const backupEncryptionBtn = document.getElementById('backup-encryption-btn');
    if (backupEncryptionBtn) {
      backupEncryptionBtn.addEventListener('click', openBackupEncryptionModal);
    }

    const autobackupBtn = document.getElementById('autobackup-btn');
    if (autobackupBtn) {
      autobackupBtn.addEventListener('click', openAutoBackupModal);
    }

    const gcalSyncBtn = document.getElementById('gcal-sync-btn');
    if (gcalSyncBtn) {
      gcalSyncBtn.addEventListener('click', openGcalSyncModal);
    }

    const switchModeBtn = document.getElementById('switch-mode-btn');
    if (switchModeBtn) {
      switchModeBtn.addEventListener('click', openSwitchModeModal);
    }

    const completionStampToggle = document.getElementById('completion-stamp-toggle');
    if (completionStampToggle) {
      completionStampToggle.addEventListener('click', async () => {
        completionStampEnabled = !completionStampEnabled;
        await saveCompletionStampEnabled();
        completionStampToggle.classList.toggle('on', completionStampEnabled);
        completionStampToggle.setAttribute('aria-checked', String(completionStampEnabled));
      });
    }

    const tooltipsToggle = document.getElementById('tooltips-toggle');
    if (tooltipsToggle) {
      tooltipsToggle.addEventListener('click', async () => {
        tooltipsEnabled = !tooltipsEnabled;
        await saveTooltipsEnabled();
        document.body.classList.toggle('tooltips-off', !tooltipsEnabled);
        tooltipsToggle.classList.toggle('on', tooltipsEnabled);
        tooltipsToggle.setAttribute('aria-checked', String(tooltipsEnabled));
      });
    }

    const darkModeToggle = document.getElementById('dark-mode-toggle');
    if (darkModeToggle) {
      darkModeToggle.addEventListener('click', async () => {
        darkModeEnabled = !darkModeEnabled;
        await saveDarkModeEnabled();
        document.body.classList.toggle('dark-mode', darkModeEnabled);
        darkModeToggle.classList.toggle('on', darkModeEnabled);
        darkModeToggle.setAttribute('aria-checked', String(darkModeEnabled));
      });
    }

    const qrShareToggle = document.getElementById('qr-share-toggle');
    if (qrShareToggle) {
      qrShareToggle.addEventListener('click', async () => {
        qrShareEnabled = !qrShareEnabled;
        await saveQrShareEnabled();
        qrShareToggle.classList.toggle('on', qrShareEnabled);
        qrShareToggle.setAttribute('aria-checked', String(qrShareEnabled));
      });
    }

    const noticeBannerToggle = document.getElementById('notice-banner-toggle');
    if (noticeBannerToggle) {
      noticeBannerToggle.addEventListener('click', async () => {
        // 배너 엘리먼트 자체를 새로 만들어 넣어야 하므로(닫기 버튼과 달리
        // "다시 보이기"는 DOM 삽입이 필요함) 다른 토글들과 달리 render()로
        // 전체를 다시 그린다 - 사용자가 드물게 누르는 설정이라 비용 문제 없음.
        noticeBannerDismissed = !noticeBannerDismissed;
        await saveNoticeBannerDismissed();
        render();
      });
    }

    const importBtn = document.getElementById('import-btn');
    const importFileInput = document.getElementById('import-file-input');
    if (importBtn && importFileInput) {
      importBtn.addEventListener('click', () => importFileInput.click());
      importFileInput.addEventListener('change', handleFileImport);
    }

    const mobileImportBtn = document.getElementById('mobile-import-btn');
    const mobileImportFileInput = document.getElementById('mobile-import-file-input');
    if (mobileImportBtn && mobileImportFileInput) {
      mobileImportBtn.addEventListener('click', () => mobileImportFileInput.click());
      mobileImportFileInput.addEventListener('change', handleMobileTasksImport);
    }

    const bulkMoveBtn = document.getElementById('bulk-move-btn');
    if (bulkMoveBtn) {
      bulkMoveBtn.onclick = async () => {
        const targetCol = document.getElementById('bulk-status-select').value;
        const idsToMove = Array.from(selectedTaskIds);
        const newlyCompleted = [];
        // Plan Ref: docs/01-plan/features/board-status-sync.plan.md §3.1 FR-05
        // 완료로 이동한 카드뿐 아니라, 실제로 상태가 바뀐 카드는 전부 원본
        // 사외/사내고객 레코드에도 동기화해야 하므로 changedTasks로 별도 수집.
        const changedTasks = [];
        tasks.forEach(t => {
          if (selectedTaskIds.has(t.id) && t.status !== targetCol) {
            const wasCompleted = t.status === '완료';
            t.status = targetCol;
            if (targetCol === '완료') {
              if (!t.processedDate) t.processedDate = todayStr();
              t.completedAt = todayStr();
              logCompletion(t);
              if (!wasCompleted) newlyCompleted.push(t);
            } else if (wasCompleted) {
              t.completedAt = '';
            }
            changedTasks.push(t);
          }
        });
        selectedTaskIds.clear();
        animateCardsFlip(idsToMove, () => render());
        triggerCompletionStamp(newlyCompleted.map(t => t.id));
        await saveTasks();
        for (const t of changedTasks) await syncSourceRecordStatus(t);
        showToast('선택한 업무 상태가 변경되었습니다.');
      };
    }

    const bulkDeleteBtn = document.getElementById('bulk-delete-btn');
    if (bulkDeleteBtn) {
      bulkDeleteBtn.onclick = () => deleteSelectedTasks();
    }

    const bulkClearBtn = document.getElementById('bulk-clear-btn');
    if (bulkClearBtn) {
      bulkClearBtn.onclick = () => {
        selectedTaskIds.clear();
        render();
      };
    }

    // 키보드 Delete 키로 선택된 카드 삭제. render()가 여러 번 호출될 때마다
    // attachBoardEvents()도 다시 실행되므로, document에 리스너를 매번 새로
    // 추가하면 중복 바인딩(같은 삭제가 여러 번 실행되는 버그)이 생긴다.
    // window 플래그로 "최초 1회만" 바인딩되도록 막는다.
    if (!window._boardDeleteKeyBound) {
      window._boardDeleteKeyBound = true;
      document.addEventListener('keydown', handleBoardDeleteKeydown);
    }
  }

  // Work Board 탭에서 카드가 1개 이상 선택된 상태로 키보드 Delete 키를 누르면
  // 선택된 카드를 삭제한다. 아래 조건에서는 무시해서 오작동을 막는다:
  //  - 지금 열려있는 모달(등록/수정 폼 등)이 있을 때 -> 모달 안 입력에 영향 주지 않기 위함
  //  - 텍스트 입력창(input/textarea/select/contenteditable)에 포커스가 있을 때 -> 타이핑 중 오삭제 방지
  //  - 지금 탭이 Work Board가 아닐 때
  //  - 선택된 카드가 없을 때
  function handleBoardDeleteKeydown(e) {
    if (e.key !== 'Delete') return;
    if (currentTab !== 'board') return;
    if (!selectedTaskIds || selectedTaskIds.size === 0) return;
    if (document.querySelector('.modal-overlay')) return;

    const active = document.activeElement;
    const isEditableTarget = active && (
      active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' ||
      active.tagName === 'SELECT' || active.isContentEditable
    );
    if (isEditableTarget) return;

    deleteSelectedTasks();
  }

  // "선택 삭제" 버튼과 Delete 키 삭제가 공통으로 쓰는 실제 삭제 로직.
  async function deleteSelectedTasks() {
    if (!confirm(`선택한 ${selectedTaskIds.size}건의 업무를 삭제하시겠습니까?`)) return;
    tasks = tasks.filter(t => !selectedTaskIds.has(t.id));
    selectedTaskIds.clear();
    const ok = await saveTasks();
    render();
    if (ok) showToast('선택한 업무가 삭제되었습니다.');
  }


