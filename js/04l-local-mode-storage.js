/* ======================================================================
 * 04l-local-mode-storage.js
 * "서버 없이(모드 B, file://)" 저장 계층. File System Access API로 사용자가
 * 고른 폴더 안의 workmate-local-store.json 파일 하나에 인증 메타데이터(auth)와
 * 모든 컬렉션(kv - 기존 TASKS_KEY 등과 동일한 키를 그대로 재사용)을 함께
 * 저장한다. safeStorage.get/set/delete(04-storage.js)가 appMode==='local'일
 * 때 이 모듈로 라우팅하므로, 기존 load*·save* 함수들은 전혀 손대지 않고도
 * 그대로 동작한다(docs/serverless-mode-design.md 8장).
 * ====================================================================== */

  const LOCAL_MODE_HANDLE_IDB_KEY = 'billing-board-local-mode-dir-handle-v1';

  // 이전 세션에 골랐던 폴더 핸들이 IndexedDB에 남아있으면(FileSystemHandle은
  // 구조적 복제로 저장 가능) 재프롬프트 없이 권한만 조용히 재확인한다. 브라우저가
  // 세션 권한을 기억 못 하면(예: 완전히 새 세션) 'prompt'로 돌아오는데, 이 경우도
  // handle 자체는 localModeRememberedHandle에 남겨둔다 - reconfirmLocalModeDirHandle()이
  // showDirectoryPicker(폴더를 처음부터 다시 찾기) 없이 같은 핸들로 권한만
  // 재확인할 수 있게 하기 위해서다(사용자가 매번 폴더를 다시 지정할 필요가 없도록).
  async function tryRestoreLocalModeDirHandle() {
    try {
      const handle = await idbGet(LOCAL_MODE_HANDLE_IDB_KEY);
      if (!handle) return false;
      localModeRememberedHandle = handle;
      const perm = await handle.queryPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return false;
      localModeDirHandle = handle;
      return true;
    } catch (e) {
      return false;
    }
  }

  // 권한이 'prompt'로 되돌아간 기존 핸들을 폴더 재탐색 없이 다시 활성화한다.
  // requestPermission도 showDirectoryPicker와 마찬가지로 사용자 제스처(클릭)
  // 처리기 안에서 호출해야 브라우저가 허용한다.
  async function reconfirmLocalModeDirHandle() {
    if (!localModeRememberedHandle) throw new Error('기억된 폴더가 없습니다. 폴더를 다시 선택해주세요.');
    const perm = await localModeRememberedHandle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') throw new Error('폴더 접근 권한이 필요합니다.');
    localModeDirHandle = localModeRememberedHandle;
    return localModeDirHandle;
  }

  // 반드시 사용자 클릭(제스처) 처리기 안에서 호출해야 한다 - showDirectoryPicker/
  // requestPermission 둘 다 그렇다.
  async function pickLocalModeFolder() {
    const handle = await window.showDirectoryPicker({ mode: 'readwrite' });
    const perm = await handle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') throw new Error('폴더 접근 권한이 필요합니다.');
    localModeDirHandle = handle;
    localModeRememberedHandle = handle;
    await idbSet(LOCAL_MODE_HANDLE_IDB_KEY, handle);
    return handle;
  }

  async function readLocalModeStoreFile() {
    let fileHandle;
    try {
      fileHandle = await localModeDirHandle.getFileHandle(LOCAL_MODE_STORE_FILENAME, { create: false });
    } catch (e) {
      // 파일이 정말 없으면(이 폴더에서 처음 시작) 빈 저장소로 시작한다. 그 외
      // 오류(권한 문제 등)는 아래에서 그대로 던진다 - 여기서 삼켜버리면 실제
      // 데이터가 있는 폴더인데도 "새로 시작" 화면이 떠서, 사용자가 새 비밀번호를
      // 설정하는 순간 기존 파일을 덮어써 데이터를 잃을 수 있다.
      if (e.name === 'NotFoundError') return { auth: null, kv: {} };
      throw e;
    }
    const file = await fileHandle.getFile();
    const text = await file.text();
    if (!text) return { auth: null, kv: {} }; // 방금 create:true로 막 만들어져 아직 아무것도 안 쓰인 빈 파일
    return JSON.parse(text);
  }

  async function writeLocalModeStoreFile(store) {
    const fileHandle = await localModeDirHandle.getFileHandle(LOCAL_MODE_STORE_FILENAME, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(JSON.stringify(store));
    await writable.close();
  }

  // Promise.all([saveTasks(), saveArchivedTasks(), ...])처럼 서로 다른 키를
  // 동시에 저장하면 예전엔 writeLocalModeStoreFile()이 겹쳐 호출되어(같은
  // 파일에 대해 createWritable()이 동시에 여러 개 열림) 일부만 저장되거나
  // 파일이 깨질 수 있었다. 모든 쓰기를 이 큐 하나로 직렬화해 항상 한 번에
  // 하나씩만 쓰게 한다. 또한 쓰기 직전 파일을 다시 읽어(readLocalModeStoreFile)
  // 그 최신 내용 위에 mutatorFn으로 "이번 변경 하나만" 반영한 뒤 저장한다 -
  // 그 사이 다른 탭/다른 기기(같은 폴더를 공유 드라이브 등으로 공유)가 바꾼
  // 다른 키를 우리가 들고 있던 stale한 localModeStore로 덮어쓰지 않기
  // 위해서다(같은 키를 동시에 바꾸는 경우는 여전히 나중 쓰기가 이기지만,
  // 그건 파일 기반 저장의 근본 한계라 이번 조치 범위 밖).
  let _localModeWriteQueue = Promise.resolve();
  function enqueueLocalModeWrite(mutatorFn) {
    const task = _localModeWriteQueue.then(async () => {
      const latest = await readLocalModeStoreFile();
      mutatorFn(latest);
      await writeLocalModeStoreFile(latest);
    });
    _localModeWriteQueue = task.catch(() => {}); // 하나 실패해도 큐 자체는 계속 이어지게
    return task;
  }

  // js/04-storage.js initData()가 폴더 확보 직후 1회 호출해 메모리 캐시를 채운다.
  async function loadLocalModeStore() {
    localModeStore = await readLocalModeStoreFile();
  }

  // ── safeStorage 라우팅 대상(04-storage.js) ──────────────────────────
  // 호출마다 파일 전체를 다시 쓴다 - 개인용 소규모 데이터라 다시 쓰는 비용이
  // 무시할 만하고, 서버 동기화(debouncedSync)와 달리 네트워크 왕복이 없어
  // 디바운스로 지연시킬 이유도 없다("즉시 저장"을 그대로 보장).
  async function localModeStorageGet(key) {
    if (!localModeStore) return null;
    const v = localModeStore.kv[key];
    return v !== undefined ? v : null;
  }
  async function localModeStorageSet(key, val) {
    if (!localModeStore) return false;
    localModeStore.kv[key] = val; // 이 탭 안에서는 즉시 반영(바로 이어지는 get()이 최신값을 보게)
    try {
      await enqueueLocalModeWrite(latest => { latest.kv[key] = val; });
      return true;
    } catch (e) {
      console.error('로컬 모드 폴더 저장 실패:', e);
      notifyStorageFailure();
      return false;
    }
  }
  async function localModeStorageDelete(key) {
    if (!localModeStore) return;
    delete localModeStore.kv[key];
    try {
      await enqueueLocalModeWrite(latest => { delete latest.kv[key]; });
    } catch (e) {
      console.error('로컬 모드 폴더 삭제 반영 실패:', e);
      notifyStorageFailure(); // set()과 동일하게 실패를 사용자에게도 알림(기존엔 콘솔에만 남기고 조용히 넘어갔음)
    }
  }

  // ── 로컬 인증(서버 계정 없이, 이 폴더의 auth 블록만) ─────────────────
  // 04c-account-crypto.js의 순수 계산 함수를 그대로 재사용한다 - 서버 호출이
  // 없다는 점만 다르다(docs/serverless-mode-design.md 3장).

  // 최초 설정: 새 DEK를 만들고 auth 블록을 폴더 파일에 저장한다.
  async function setupLocalModeAuth(password) {
    const crypto1 = await setupAccountCrypto(password);
    const dekVerifier = await computeDekVerifier(crypto1.dek);
    const authBlock = {
      kekPasswordSalt: crypto1.kekPasswordSalt,
      wrappedDekPassword: crypto1.wrappedDekPassword,
      kekRecoverySalt: crypto1.kekRecoverySalt,
      wrappedDekRecovery: crypto1.wrappedDekRecovery,
      dekVerifier,
    };
    localModeStore.auth = authBlock;
    await enqueueLocalModeWrite(latest => { latest.auth = authBlock; });
    return { dek: crypto1.dek, recoveryCode: crypto1.recoveryCode };
  }

  async function unlockLocalModeWithPassword(password) {
    const auth = localModeStore.auth;
    if (!auth) throw new Error('이 폴더에 설정된 로컬 계정이 없습니다.');
    return unwrapDekWithPassword(password, auth.kekPasswordSalt, auth.wrappedDekPassword);
  }

  async function unlockLocalModeWithRecoveryCode(recoveryCode) {
    const auth = localModeStore.auth;
    if (!auth) throw new Error('이 폴더에 설정된 로컬 계정이 없습니다.');
    return unwrapDekWithRecoveryCode(recoveryCode, auth.kekRecoverySalt, auth.wrappedDekRecovery);
  }

  // 복구 코드로 새 비밀번호 설정 - 서버의 password_reset_confirm과 같은 역할이지만
  // 서버 호출 없이 폴더 파일만 갱신한다.
  async function resetLocalModePassword(dek, newPassword) {
    const rewrapped = await rewrapDekForNewPassword(dek, newPassword);
    localModeStore.auth.kekPasswordSalt = rewrapped.kekPasswordSalt;
    localModeStore.auth.wrappedDekPassword = rewrapped.wrappedDekPassword;
    await enqueueLocalModeWrite(latest => {
      latest.auth.kekPasswordSalt = rewrapped.kekPasswordSalt;
      latest.auth.wrappedDekPassword = rewrapped.wrappedDekPassword;
    });
  }
