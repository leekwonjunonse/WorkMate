/* ======================================================================
 * 35b-phrase-autocomplete.js
 * "문구 학습 관리"(js/26f-modal-phrases.js)에 등록된 문구를 앱 전체 텍스트
 * 입력창(input[type=text|미지정], textarea)에서 타이핑 중 자동완성
 * 드롭다운으로 추천한다.
 *
 * 다른 렌더 파일(각 모달/카드 폼 등)을 하나하나 고칠 필요가 없도록,
 * 개별 입력창에 리스너를 붙이는 대신 document 레벨 이벤트 위임 하나로
 * 앱 전체를 커버한다 - 새 입력창이 나중에 추가되거나 동적으로 다시
 * 렌더링돼도 별도 배선 없이 자동으로 적용된다.
 * ====================================================================== */

  const PHRASE_SUGGEST_MAX = 6;
  const PHRASE_SUGGEST_MIN_CHARS = 1;

  let phraseSuggestBox = null;
  let phraseSuggestTarget = null;
  let phraseSuggestActiveIndex = -1;
  let phraseSuggestItems = [];

  // 자동완성을 적용하지 않을 입력창(자기 자신인 문구 등록창, 비밀번호/키 계열 입력).
  function isPhraseSuggestExcluded(el) {
    if (!el) return true;
    if (el.id === 'phrase-input') return true;
    if (el.hasAttribute('data-no-phrase-suggest')) return true;
    const id = (el.id || '').toLowerCase();
    if (id.includes('password') || id.includes('api-key') || id.includes('apikey')) return true;
    return false;
  }

  function isPhraseSuggestTarget(el) {
    if (!el || !el.tagName) return false;
    if (isPhraseSuggestExcluded(el)) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      return type === 'text' || type === 'search';
    }
    return false;
  }

  function closePhraseSuggest() {
    if (phraseSuggestBox) {
      phraseSuggestBox.remove();
      phraseSuggestBox = null;
    }
    phraseSuggestTarget = null;
    phraseSuggestActiveIndex = -1;
    phraseSuggestItems = [];
  }

  function matchPhrases(query) {
    const q = query.trim().toLowerCase();
    if (q.length < PHRASE_SUGGEST_MIN_CHARS || typeof learnedPhrases === 'undefined') return [];
    const starts = [];
    const contains = [];
    learnedPhrases.forEach(p => {
      const t = (p.text || '').toLowerCase();
      if (!t) return;
      if (t.startsWith(q)) starts.push(p);
      else if (t.includes(q)) contains.push(p);
    });
    return [...starts, ...contains].slice(0, PHRASE_SUGGEST_MAX);
  }

  function renderPhraseSuggestBox(target, items) {
    if (phraseSuggestBox) phraseSuggestBox.remove();
    const box = document.createElement('div');
    box.id = 'phrase-suggest-box';
    box.style.cssText = `
      position:absolute; z-index:9999; background:#fff; border:1px solid #cbd5e1;
      border-radius:6px; box-shadow:0 4px 14px rgba(0,0,0,0.12);
      max-height:220px; overflow-y:auto; font-size:13px; min-width:200px;
    `;
    box.innerHTML = items.map((p, i) => `
      <div class="phrase-suggest-item" data-index="${i}" style="padding:8px 10px; cursor:pointer; white-space:pre-wrap; ${i === 0 ? 'background:#f1f5f9;' : ''}">
        ${escapeHtml(p.text)}
      </div>`).join('');

    document.body.appendChild(box);
    positionPhraseSuggestBox(target, box);

    box.querySelectorAll('.phrase-suggest-item').forEach(row => {
      // mousedown(=blur보다 먼저 발생)으로 잡아야 입력창이 blur되며 드롭다운이
      // 먼저 닫혀버려 클릭이 무시되는 문제를 피할 수 있다.
      row.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const idx = Number(row.dataset.index);
        applyPhraseSuggestion(target, items[idx]);
      });
    });

    phraseSuggestBox = box;
    phraseSuggestItems = items;
    phraseSuggestActiveIndex = 0;
  }

  function positionPhraseSuggestBox(target, box) {
    const rect = target.getBoundingClientRect();
    box.style.left = `${rect.left + window.scrollX}px`;
    box.style.top = `${rect.bottom + window.scrollY + 4}px`;
    box.style.width = `${Math.max(rect.width, 200)}px`;
  }

  function applyPhraseSuggestion(target, phrase) {
    if (!phrase) return;
    target.value = phrase.text;
    target.dispatchEvent(new Event('input', { bubbles: true }));
    target.focus();
    closePhraseSuggest();
  }

  function updatePhraseSuggestActive() {
    if (!phraseSuggestBox) return;
    phraseSuggestBox.querySelectorAll('.phrase-suggest-item').forEach((row, i) => {
      row.style.background = i === phraseSuggestActiveIndex ? '#f1f5f9' : '';
    });
  }

  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!isPhraseSuggestTarget(el)) return;
    const items = matchPhrases(el.value);
    if (!items.length) { closePhraseSuggest(); return; }
    phraseSuggestTarget = el;
    renderPhraseSuggestBox(el, items);
  });

  document.addEventListener('keydown', (e) => {
    if (!phraseSuggestBox || e.target !== phraseSuggestTarget) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      phraseSuggestActiveIndex = Math.min(phraseSuggestActiveIndex + 1, phraseSuggestItems.length - 1);
      updatePhraseSuggestActive();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      phraseSuggestActiveIndex = Math.max(phraseSuggestActiveIndex - 1, 0);
      updatePhraseSuggestActive();
    } else if (e.key === 'Enter') {
      if (phraseSuggestActiveIndex >= 0 && phraseSuggestItems[phraseSuggestActiveIndex]) {
        e.preventDefault();
        applyPhraseSuggestion(phraseSuggestTarget, phraseSuggestItems[phraseSuggestActiveIndex]);
      }
    } else if (e.key === 'Escape') {
      closePhraseSuggest();
    }
  });

  // blur는 드롭다운 항목 클릭(mousedown)보다 나중에 오므로, 클릭을 놓치지
  // 않도록 짧게 지연 후 닫는다.
  document.addEventListener('blur', (e) => {
    if (e.target !== phraseSuggestTarget) return;
    setTimeout(() => {
      if (document.activeElement !== phraseSuggestTarget) closePhraseSuggest();
    }, 150);
  }, true);

  window.addEventListener('scroll', () => {
    if (phraseSuggestBox && phraseSuggestTarget) positionPhraseSuggestBox(phraseSuggestTarget, phraseSuggestBox);
  }, true);

  window.addEventListener('resize', () => {
    if (phraseSuggestBox && phraseSuggestTarget) positionPhraseSuggestBox(phraseSuggestTarget, phraseSuggestBox);
  });
