/* ======================================================================
 * 13-events-header.js
 * 헤더 제목/부제목 인라인 편집, CI 로고 업로드 이벤트
 * ====================================================================== */

  function attachHeaderTitleEvents() {
    const mainDisplay = document.getElementById('mainTitleDisplay');
    const mainInput = document.getElementById('mainTitleInput');
    const saveMainBtn = document.getElementById('saveMainBtn');
    const cancelMainBtn = document.getElementById('cancelMainBtn');
    const mainActionBtns = document.getElementById('mainActionBtns');

    const subDisplay = document.getElementById('subTitleDisplay');
    const subInput = document.getElementById('subTitleInput');
    const saveSubBtn = document.getElementById('saveSubBtn');
    const cancelSubBtn = document.getElementById('cancelSubBtn');
    const subActionBtns = document.getElementById('subActionBtns');

    // 연필 아이콘 없이, 텍스트를 직접 클릭하면 바로 편집 모드로 전환되는 방식
    const toggleMainEdit = (isEditing) => {
      if (isEditing) {
        mainDisplay.classList.add('hidden');
        mainInput.classList.remove('hidden');
        mainActionBtns.classList.remove('hidden');
        mainInput.focus();
        mainInput.select();
      } else {
        mainDisplay.classList.remove('hidden');
        mainInput.classList.add('hidden');
        mainActionBtns.classList.add('hidden');
      }
    };

    const toggleSubEdit = (isEditing) => {
      if (isEditing) {
        subDisplay.classList.add('hidden');
        subInput.classList.remove('hidden');
        subActionBtns.classList.remove('hidden');
        subInput.focus();
        subInput.select();
      } else {
        subDisplay.classList.remove('hidden');
        subInput.classList.add('hidden');
        subActionBtns.classList.add('hidden');
      }
    };

    const saveMain = async () => {
      const val = mainInput.value.trim();
      if (!val) {
        showToast('제목을 입력해주세요.');
        return;
      }
      headerTitles.mainTitle = val;
      mainDisplay.textContent = val;
      toggleMainEdit(false);
      await saveHeaderTitles();
      showToast('메인 타이틀이 수정되었습니다.');
    };

    const saveSub = async () => {
      const val = subInput.value.trim();
      headerTitles.subTitle = val;
      subDisplay.textContent = val;
      toggleSubEdit(false);
      await saveHeaderTitles();
      showToast('서브 타이틀이 수정되었습니다.');
    };

    if (mainDisplay) mainDisplay.addEventListener('click', () => toggleMainEdit(true));
    if (cancelMainBtn) cancelMainBtn.addEventListener('click', () => {
      mainInput.value = headerTitles.mainTitle;
      toggleMainEdit(false);
    });
    if (saveMainBtn) saveMainBtn.addEventListener('click', saveMain);
    if (mainInput) {
      mainInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') saveMain();
        if (e.key === 'Escape') {
          mainInput.value = headerTitles.mainTitle;
          toggleMainEdit(false);
        }
      });
    }

    if (subDisplay) subDisplay.addEventListener('click', () => toggleSubEdit(true));
    if (cancelSubBtn) cancelSubBtn.addEventListener('click', () => {
      subInput.value = headerTitles.subTitle;
      toggleSubEdit(false);
    });
    if (saveSubBtn) saveSubBtn.addEventListener('click', saveSub);
    if (subInput) {
      subInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') saveSub();
        if (e.key === 'Escape') {
          subInput.value = headerTitles.subTitle;
          toggleSubEdit(false);
        }
      });
    }
  }

