/* ======================================================================
 * 04c-account-crypto.js
 * 계정/동기화(backlog.md 1·2번, docs/backend-schema.md) 전용 키 위임(key-escrow)
 * 암호화 모듈. 04b-crypto-lock.js(이 브라우저만의 로컬 잠금)는 건드리지 않고,
 * 거기 이미 있는 저수준 함수(deriveKeyFromPassword/encryptWithKey/decryptWithKey/
 * bytesToBase64/base64ToBytes)만 그대로 재사용해서 새 계층을 쌓는다 - 검증된
 * PBKDF2/AES-GCM 파라미터를 중복 구현하지 않기 위함.
 *
 * 핵심 아이디어: 실제 업무 데이터는 매 계정마다 무작위로 1회 생성되는 DEK
 * (Data Encryption Key)로 암호화되고, DEK 자체는 "포장"되어 서버에 저장된다.
 * 포장 방법이 2가지라 DEK를 여는 문도 2개다.
 *   1) 로그인 비밀번호로 유도한 KEK → 평소 로그인 시 이걸로 DEK를 연다.
 *   2) 가입 시 1회 발급되는 복구 코드로 유도한 KEK → 비밀번호를 잊었을 때
 *      본인 확인(이메일/질문-답변) 통과 후 이 코드로 DEK를 그대로 복구한다.
 * 서버는 포장된 문자열만 보관/전달할 뿐 DEK 원문을 절대 알 수 없다(전부
 * 클라이언트에서만 열고 닫는다).
 * ====================================================================== */

  // ── DEK 생성/추출/복원 ───────────────────────────────────────────────
  function generateDek() {
    return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  }

  async function exportKeyToBase64(key) {
    const raw = await crypto.subtle.exportKey('raw', key);
    return bytesToBase64(new Uint8Array(raw));
  }

  function importKeyFromBase64(b64) {
    return crypto.subtle.importKey('raw', base64ToBytes(b64), { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
  }

  function generateSaltB64() {
    return bytesToBase64(crypto.getRandomValues(new Uint8Array(16)));
  }

  // ── DEK 소유 증명(챌린지-응답, security-review High 대응) ───────────
  // SHA-256(DEK raw bytes) - 서버는 이 값을 저장/비교만 할 뿐 여기서 DEK로
  // 되돌릴 방법이 없다(단방향). DEK는 계정 수명 동안 절대 바뀌지 않으므로
  // (재포장만 반복될 뿐) 가입 시 계산한 값이 계속 유효하다. 비밀번호 찾기
  // 3단계(confirm)에서 이 값을 함께 보내면, 서버가 가입 시 저장해둔 값과
  // 대조해서 "진짜 복구 코드로 DEK를 되찾았는지"를 검증할 수 있다 - 이게
  // 없으면 reset_token만으로 3단계를 건너뛰어 아무 값이나 넣고 계정을
  // 탈취하는 경로가 열려있었다(server/app/routers/auth.py password_reset_confirm).
  async function computeDekVerifier(dek) {
    const raw = await crypto.subtle.exportKey('raw', dek);
    const digest = await crypto.subtle.digest('SHA-256', raw);
    return bytesToBase64(new Uint8Array(digest));
  }

  // ── 복구 코드 생성 ───────────────────────────────────────────────────
  // Crockford Base32(혼동되는 0/O, 1/I/L, U 제외) 알파벳으로 15바이트(120비트)를
  // 인코딩해 "XXXXXX-XXXXXX-XXXXXX-XXXXXX" 형태로 만든다 - 손으로 옮겨 적어도
  // 오타가 잘 안 나고, 브루트포스에도 충분한 엔트로피.
  const RECOVERY_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  function generateRecoveryCode() {
    const bytes = crypto.getRandomValues(new Uint8Array(15));
    let bits = '';
    bytes.forEach(b => { bits += b.toString(2).padStart(8, '0'); });
    let chars = '';
    for (let i = 0; i + 5 <= bits.length; i += 5) {
      chars += RECOVERY_CODE_ALPHABET[parseInt(bits.slice(i, i + 5), 2)];
    }
    return chars.match(/.{1,6}/g).join('-');
  }

  // ── DEK 포장/해제 ────────────────────────────────────────────────────
  // wrap = DEK를 base64로 꺼내서 04b-crypto-lock.js의 encryptWithKey로 감싼 것
  // (같은 'ENC1:iv:cipher' 포맷을 그대로 재사용).
  async function wrapDek(dek, kek) {
    return encryptWithKey(kek, await exportKeyToBase64(dek));
  }
  async function unwrapDek(wrapped, kek) {
    return importKeyFromBase64(await decryptWithKey(kek, wrapped));
  }

  // ── 고수준 플로우 ────────────────────────────────────────────────────

  // 회원가입: 새 DEK를 만들고 비밀번호/복구코드 양쪽으로 포장한다.
  // recoveryCode는 이 함수를 호출한 화면이 사용자에게 "지금 한 번만" 보여주고
  // 어디에도 저장하면 안 된다(서버에도 평문으로 절대 보내지 않음).
  async function setupAccountCrypto(password) {
    const dek = await generateDek();

    const kekPasswordSalt = generateSaltB64();
    const passwordKek = await deriveKeyFromPassword(password, kekPasswordSalt, false);
    const wrappedDekPassword = await wrapDek(dek, passwordKek);

    const recoveryCode = generateRecoveryCode();
    const kekRecoverySalt = generateSaltB64();
    const recoveryKek = await deriveKeyFromPassword(recoveryCode, kekRecoverySalt, false);
    const wrappedDekRecovery = await wrapDek(dek, recoveryKek);

    return { dek, kekPasswordSalt, wrappedDekPassword, recoveryCode, kekRecoverySalt, wrappedDekRecovery };
  }

  // 로그인: 서버가 돌려준 kek_password_salt/wrapped_dek_password로 DEK를 연다.
  async function unwrapDekWithPassword(password, kekPasswordSalt, wrappedDekPassword) {
    const kek = await deriveKeyFromPassword(password, kekPasswordSalt, false);
    return unwrapDek(wrappedDekPassword, kek);
  }

  // 비밀번호 찾기 2단계: 본인 확인(이메일/질문-답변) 통과 후 서버가 돌려준
  // kek_recovery_salt/wrapped_dek_recovery + 사용자가 입력한 복구 코드로 DEK를 연다.
  // 코드가 틀리면 AES-GCM 인증 실패로 예외가 던져진다(별도 검증 로직 불필요).
  async function unwrapDekWithRecoveryCode(recoveryCode, kekRecoverySalt, wrappedDekRecovery) {
    const kek = await deriveKeyFromPassword(recoveryCode, kekRecoverySalt, false);
    return unwrapDek(wrappedDekRecovery, kek);
  }

  // 비밀번호 찾기 3단계: 복구된 DEK를 새 비밀번호로 다시 포장한다(기존
  // wrapped_dek_password/kek_password_salt를 이 반환값으로 서버에 갱신).
  async function rewrapDekForNewPassword(dek, newPassword) {
    const kekPasswordSalt = generateSaltB64();
    const passwordKek = await deriveKeyFromPassword(newPassword, kekPasswordSalt, false);
    const wrappedDekPassword = await wrapDek(dek, passwordKek);
    return { kekPasswordSalt, wrappedDekPassword };
  }
