/* ======================================================================
 * 28-ai-summary.js
 * Ollama 직접 호출(로컬/사내 서버, API 키 불필요) - 모달에 입력된 내용 전체를
 * 요약해서 팝업으로 보여주는 기능
 * (2026-08-07: Gemini API 연동 → Ollama 직접 호출로 전환)
 * ====================================================================== */

  // ── Ollama 호출 공용 헬퍼 (33-modal-ppt-report.js의 AI 구조화도 이 헬퍼를
  // 그대로 재사용한다 - 재시도/타임아웃 로직이 기능마다 따로 놀면 한쪽만 고치고
  // 잊어버릴 위험이 있어 fetchOllamaWithRetry 하나로 통합했다). ──────────────
  const OLLAMA_REQUEST_TIMEOUT_MS = 1800000; // 30분. 고성능 대형 모델은 CPU 환경에서 응답 생성에 수 분~수십 분이 걸릴 수 있어(2026-08-08: 보고서 구조화 품질 향상을 위해 대형 모델로 교체하며 확장), 기존 60초로는 정상적으로 응답 중인 요청도 중간에 끊겨버렸다.
  const OLLAMA_MAX_RETRIES = 2;             // 같은 모델에 대한 재시도 횟수(지수 백오프 1s/2s) - 5xx/네트워크 오류 등 "빨리 실패하는" 케이스에만 적용(아래 TIMEOUT 분기 참고)
  // Ollama가 HTTP 자체는 정상 응답하되 본문에 { error: '...' }로 실패를 담아
  // 보내는 경우가 있어(예: 모델이 없을 때), 상태 코드만으로는 재시도 여부를
  // 판단할 수 없다 - isOllamaRetryable()이 본문까지 함께 확인한다.
  const OLLAMA_TRANSIENT_STATUS = new Set([500, 502, 503, 504]);

  function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

  // fetch 한 번을 "타임아웃 + 지수 백오프 재시도"로 감싼 버전. Ollama 서버가
  // 막 켜졌거나(모델을 메모리에 올리는 중) 다른 요청을 처리 중이라 일시적으로
  // 느리거나 실패하는 경우를 자동으로 흡수한다. 모델 자체가 없는 경우(404,
  // "model ... not found")는 재시도해도 똑같이 실패할 뿐이므로 즉시 반환한다.
  // externalSignal(모달이 닫히는 등 상위 취소)이 중단되면 진행 중인 재시도도 즉시 멈춘다.
  async function fetchOllamaWithRetry(url, bodyObj, externalSignal, onAttempt) {
    let lastErr = null;
    for (let attempt = 0; attempt <= OLLAMA_MAX_RETRIES; attempt++) {
      if (externalSignal && externalSignal.aborted) throw new Error('CANCELLED');
      if (typeof onAttempt === 'function') onAttempt(attempt + 1, OLLAMA_MAX_RETRIES + 1);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), OLLAMA_REQUEST_TIMEOUT_MS);
      const onExternalAbort = () => controller.abort();
      if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort);
      try {
        const payload = { ...bodyObj };
        if (!payload.keep_alive) payload.keep_alive = '30m';
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal
        });
        if (!res.ok && OLLAMA_TRANSIENT_STATUS.has(res.status) && attempt < OLLAMA_MAX_RETRIES) {
          lastErr = new Error(`API_ERROR_${res.status}: 일시적 장애 - 재시도 중`);
          await sleep(2 ** attempt * 1000);
          continue;
        }
        return res; // 성공(2xx) 또는 재시도 대상이 아닌/재시도가 소진된 실패 - 호출부가 res.ok로 최종 판단
      } catch (e) {
        if (externalSignal && externalSignal.aborted) throw new Error('CANCELLED');
        if (e.name === 'AbortError') {
          // 자체 타임아웃(30분)에 걸린 경우는 재시도하지 않고 바로 실패 처리한다.
          // 이미 최대 허용 대기시간을 다 썼는데 같은 만큼을 또 기다리게 하면
          // 최악의 경우 90분 넘게 사용자가 성공/실패 여부도 모른 채 붙잡히게 된다.
          throw new Error('TIMEOUT');
        }
        lastErr = e;
        if (attempt < OLLAMA_MAX_RETRIES) {
          await sleep(2 ** attempt * 1000);
          continue;
        }
        throw lastErr;
      } finally {
        clearTimeout(timeoutId);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
    throw lastErr;
  }

  async function fetchOllamaStreamWithRetry(url, bodyObj, externalSignal, onAttempt, onProgress) {
    let lastErr = null;
    for (let attempt = 0; attempt <= OLLAMA_MAX_RETRIES; attempt++) {
      if (externalSignal && externalSignal.aborted) throw new Error('CANCELLED');
      if (typeof onAttempt === 'function') onAttempt(attempt + 1, OLLAMA_MAX_RETRIES + 1);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), OLLAMA_REQUEST_TIMEOUT_MS);
      const onExternalAbort = () => controller.abort();
      if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort);
      try {
        const payload = { ...bodyObj };
        if (!payload.keep_alive) payload.keep_alive = '30m';
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal
        });
        if (!res.ok && OLLAMA_TRANSIENT_STATUS.has(res.status) && attempt < OLLAMA_MAX_RETRIES) {
          lastErr = new Error(`API_ERROR_${res.status}: 일시적 장애 - 재시도 중`);
          await sleep(2 ** attempt * 1000);
          continue;
        }
        if (!res.ok) {
          return { res, raw: null };
        }
        try {
          const raw = await readOllamaStream(res, onProgress);
          return { res, raw };
        } catch (e) {
          if (externalSignal && externalSignal.aborted) throw new Error('CANCELLED');
          if (e.name === 'AbortError') {
            throw new Error('TIMEOUT');
          }
          lastErr = e;
          if (attempt < OLLAMA_MAX_RETRIES) {
            await sleep(2 ** attempt * 1000);
            continue;
          }
          throw lastErr;
        }
      } catch (e) {
        if (externalSignal && externalSignal.aborted) throw new Error('CANCELLED');
        if (e.name === 'AbortError') {
          throw new Error('TIMEOUT');
        }
        lastErr = e;
        if (attempt < OLLAMA_MAX_RETRIES) {
          await sleep(2 ** attempt * 1000);
          continue;
        }
        throw lastErr;
      } finally {
        clearTimeout(timeoutId);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
    throw lastErr;
  }

  // ── Gemini 호출 공용 헬퍼 (2026-08-08: Ollama 단일 고정에서 Ollama/Gemini
  // 선택형으로 되돌리며 추가) ──────────────────────────────────────────────
  // Gemini는 Google이 운영하는 클라우드 API라 로컬 CPU에서 도는 Ollama보다
  // 훨씬 빠르게 응답하는 게 보통이라, Ollama와 동일한 30분짜리 타임아웃을
  // 그대로 줄 필요가 없다 - 2분 안에도 안 오면 사실상 멈춘 것으로 본다.
  const GEMINI_REQUEST_TIMEOUT_MS = 120000;
  const GEMINI_MAX_RETRIES = 2;
  const GEMINI_TRANSIENT_STATUS = new Set([429, 500, 502, 503, 504]);

  async function fetchGeminiWithRetry(url, bodyObj, externalSignal, onAttempt) {
    let lastErr = null;
    for (let attempt = 0; attempt <= GEMINI_MAX_RETRIES; attempt++) {
      if (externalSignal && externalSignal.aborted) throw new Error('CANCELLED');
      if (typeof onAttempt === 'function') onAttempt(attempt + 1, GEMINI_MAX_RETRIES + 1);
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), GEMINI_REQUEST_TIMEOUT_MS);
      const onExternalAbort = () => controller.abort();
      if (externalSignal) externalSignal.addEventListener('abort', onExternalAbort);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiApiKey },
          body: JSON.stringify(bodyObj),
          signal: controller.signal
        });
        if (!res.ok && GEMINI_TRANSIENT_STATUS.has(res.status) && attempt < GEMINI_MAX_RETRIES) {
          lastErr = new Error(`API_ERROR_${res.status}: 일시적 장애 - 재시도 중`);
          await sleep(2 ** attempt * 1000);
          continue;
        }
        return res;
      } catch (e) {
        if (externalSignal && externalSignal.aborted) throw new Error('CANCELLED');
        if (e.name === 'AbortError') throw new Error('TIMEOUT');
        lastErr = e;
        if (attempt < GEMINI_MAX_RETRIES) {
          await sleep(2 ** attempt * 1000);
          continue;
        }
        throw lastErr;
      } finally {
        clearTimeout(timeoutId);
        if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
      }
    }
    throw lastErr;
  }

  // messages(role: 'system'|'user') + options(num_predict/temperature/top_k/top_p)를
  // Gemini의 generateContent 요청 형식으로 바꿔 호출한다. 반환 형태({res, raw})는
  // fetchOllamaStreamWithRetry와 동일하게 맞춰서, 두 파일(이 파일과
  // js/33-modal-ppt-report.js)의 호출부가 공급자별로 분기하지 않고
  // callAiChatStream() 하나만 거치면 되게 한다(스트리밍은 지원하지 않고 한
  // 번에 전체 응답을 받아 onProgress를 마지막에 한 번만 호출 - 클라우드
  // API라 토큰 단위 진행 표시가 없어도 체감 대기시간이 Ollama만큼 크지 않다).
  async function fetchGeminiChat(messages, options, imagePart, externalSignal, onAttempt, onProgress, useUrlContext) {
    if (!geminiApiKey) throw new Error('NO_API_KEY');
    const systemMsg = messages.find(m => m.role === 'system');
    const userText = messages.filter(m => m.role !== 'system').map(m => m.content).join('\n\n');
    const parts = [{ text: userText }];
    if (imagePart && imagePart.base64) {
      parts.push({ inline_data: { mime_type: imagePart.mimeType || 'image/png', data: imagePart.base64 } });
    }
    const body = { contents: [{ role: 'user', parts }] };
    if (systemMsg) body.systemInstruction = { parts: [{ text: systemMsg.content }] };
    if (useUrlContext) body.tools = [{ url_context: {} }];
    const gc = {};
    if (options) {
      if (options.num_predict) gc.maxOutputTokens = options.num_predict;
      if (options.temperature !== undefined) gc.temperature = options.temperature;
      if (options.top_k !== undefined) gc.topK = options.top_k;
      if (options.top_p !== undefined) gc.topP = options.top_p;
    }
    if (Object.keys(gc).length) body.generationConfig = gc;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent`;
    const res = await fetchGeminiWithRetry(url, body, externalSignal, onAttempt);
    if (!res.ok) return { res, raw: null };
    const data = await res.json().catch(() => ({}));
    if (data && data.promptFeedback && data.promptFeedback.blockReason) {
      throw new Error(`CONTENT_BLOCKED: ${data.promptFeedback.blockReason}`);
    }
    const raw = (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts)
      ? data.candidates[0].content.parts.map(p => p.text || '').join('')
      : '';
    if (typeof onProgress === 'function' && raw) onProgress(raw);
    return { res, raw };
  }

  // ── 온디바이스(Chrome 내장 AI, Prompt API) 호출 공용 헬퍼 (2026-08-11) ──
  // "원문이 이 PC 밖으로 전혀 나가지 않는다"는 원칙에 맞춰 추가한 세 번째
  // 공급자. Ollama/Gemini와 달리 fetch()를 전혀 쓰지 않는다 - 추론이 이
  // 브라우저 프로세스 안에서 로컬로 실행되므로 네트워크 요청 자체가 없다.
  // 지원 여부(availability)는 기기/브라우저마다 다르므로 호출 전에 항상
  // 먼저 확인하고, 다운로드가 필요한 상태면 (조용히 수 분짜리 다운로드를
  // 트리거하지 않고) 명확한 에러로 안내해 "AI 설정"의 전용 버튼으로 유도한다.
  function getOnDeviceLanguageModel() {
    return (typeof LanguageModel !== 'undefined') ? LanguageModel : null;
  }

  // 'unsupported'(이 브라우저/OS는 API 자체가 없음) | 'unavailable'(하드웨어/
  // 저장공간 요구사항 미충족) | 'downloadable'(받을 수 있지만 아직 안 받음) |
  // 'downloading'(받는 중) | 'available'(바로 사용 가능)
  async function onDeviceAvailability() {
    const LM = getOnDeviceLanguageModel();
    if (!LM) return 'unsupported';
    try {
      return await LM.availability();
    } catch (e) {
      return 'unsupported';
    }
  }

  async function fetchOnDeviceChat(messages, options, externalSignal, onProgress) {
    const availability = await onDeviceAvailability();
    if (availability === 'unsupported') throw new Error('ONDEVICE_UNSUPPORTED');
    if (availability === 'unavailable') throw new Error('ONDEVICE_UNAVAILABLE');
    // downloadable/downloading을 여기서(=사용자가 요약 버튼을 누른 시점에)
    // 바로 다운로드를 시작해버리면 수 분짜리 대기가 아무 설명 없이 버튼에
    // 물려버린다 - "AI 설정"의 "지원 확인 / 모델 준비" 버튼(진행률 표시 있음)
    // 으로 먼저 준비하도록 명확히 안내하는 쪽을 택한다.
    if (availability === 'downloadable') throw new Error('ONDEVICE_DOWNLOADABLE');
    if (availability === 'downloading') throw new Error('ONDEVICE_DOWNLOADING');

    const LM = getOnDeviceLanguageModel();
    const systemMsg = messages.find(m => m.role === 'system');
    const userText = messages.filter(m => m.role !== 'system').map(m => m.content).join('\n\n');
    const createOpts = {};
    if (systemMsg) createOpts.initialPrompts = [{ role: 'system', content: systemMsg.content }];
    // temperature/top_k만 세션 생성 시점에 반영 가능(Ollama/Gemini의 num_predict,
    // top_p, num_ctx는 이 API에 대응 옵션이 없어 자연스럽게 무시된다). 이 API는
    // 둘 중 하나만 지정하면 오류이므로(반드시 둘 다 지정하거나 둘 다 생략), 둘
    // 다 있을 때만 반영한다 - 실제 호출부(callAiModel 등)는 항상 함께 넘긴다.
    if (options && options.temperature !== undefined && options.top_k !== undefined) {
      createOpts.temperature = options.temperature;
      createOpts.topK = options.top_k;
    }

    let session;
    try {
      session = await LM.create(createOpts);
    } catch (e) {
      throw new Error('ONDEVICE_CREATE_FAILED');
    }
    try {
      // 이미지(imagePart)는 의도적으로 전달하지 않는다 - Ollama에서 비전
      // 미지원 모델에 이미지를 보내면 조용히 무시되는 것과 동일하게, 온디바이스도
      // 텍스트만으로 처리한다(에러 아님, 첨부 이미지 요약만 반영 안 됨).
      let accumulated = '';
      const stream = session.promptStreaming(userText);
      for await (const chunk of stream) {
        if (externalSignal && externalSignal.aborted) throw new Error('CANCELLED');
        accumulated += chunk;
        if (typeof onProgress === 'function') onProgress(accumulated);
      }
      return { res: { ok: true, status: 200 }, raw: accumulated };
    } catch (e) {
      if (e && e.message === 'CANCELLED') throw e;
      throw new Error('ONDEVICE_PROMPT_FAILED');
    } finally {
      try { session.destroy(); } catch (_) { /* 세션을 계속 붙들고 있을 이유 없음 - 실패해도 무시 */ }
    }
  }

  // ── 공급자(온디바이스/Ollama/Gemini) 분기 지점 ──────────────────────────
  // 이 파일(AI 요약)과 js/33-modal-ppt-report.js(PPT AI 구조화)가 공통으로
  // 쓰는 단일 진입점. messages/options 모양은 Ollama의 /api/chat 스펙을
  // 기준으로 하고, Gemini/온디바이스 쪽으로 갈 때만 각 헬퍼가 내부에서 변환한다.
  async function callAiChatStream(messages, options, imagePart, signal, onAttempt, onProgress, useUrlContext) {
    if (aiProvider === 'gemini') {
      return await fetchGeminiChat(messages, options, imagePart, signal, onAttempt, onProgress, useUrlContext);
    }
    if (aiProvider === 'ondevice') {
      return await fetchOnDeviceChat(messages, options, signal, onProgress);
    }
    const url = `${ollamaEndpoint.replace(/\/+$/, '')}/api/chat`;
    return await fetchOllamaStreamWithRetry(url, {
      model: ollamaModel,
      messages,
      stream: true,
      keep_alive: '30m',
      options: options || {}
    }, signal, onAttempt, onProgress);
  }

  // 지금 선택된 공급자가 실제로 쓸 준비가 됐는지(서버 주소 또는 API 키가
  // 등록돼 있는지)만 확인한다. 실패 시 에러 메시지는 formatOllamaErrorForDisplay가
  // 공급자별로 알맞게 풀어서 보여준다.
  function assertAiProviderConfigured() {
    if (aiProvider === 'gemini') {
      if (!geminiApiKey) throw new Error('NO_API_KEY');
    } else if (aiProvider === 'ondevice') {
      // 온디바이스는 등록할 키/서버 주소가 없다 - 실제로 이 브라우저/PC가
      // 지원하는지는 호출 시점(fetchOnDeviceChat)에서만 확인 가능하므로 여기선
      // 통과시킨다.
    } else if (!ollamaEndpoint) {
      throw new Error('NO_ENDPOINT');
    }
  }

  // assertAiProviderConfigured()의 boolean 버전 - 예외를 던지지 않고 그냥
  // "지금 선택된 공급자를 쓸 준비가 됐는지"만 물어야 하는 호출부(버튼
  // 활성화 여부 판단, 백그라운드 기능의 조용한 조기 종료 등)가 각자
  // 공급자별 조건을 따로 들고 있지 않도록 단일화한다(2026-08-09,
  // js/29-email-attach.js와 통일 / 2026-08-11 온디바이스 추가).
  function isAiProviderConfigured() {
    if (aiProvider === 'gemini') return !!geminiApiKey;
    if (aiProvider === 'ondevice') return true;
    return !!ollamaEndpoint;
  }

  // ── Ollama 상태 확인 (헬스체크) ──────────────────────────────────────
  // 이 웹앱은 브라우저 JS라 로컬 PC에 설치된 Ollama 프로그램이나 모델을 대신
  // 설치/업데이트할 권한이 없다(보안 샌드박스) - 그래서 "자동 업데이트"
  // 대신, 실제로 AI 버튼을 눌러보기 전에 "지금 정상 동작하는지"만 미리
  // 확인해서 알려주는 가벼운 헬스체크를 제공한다. /api/version(서버 도달
  // 가능 여부)과 /api/tags(설정된 모델이 실제 설치돼 있는지)만 조회하고,
  // 결과는 짧게 캐시해서(OLLAMA_HEALTH_CACHE_MS) 여러 모달을 여닫아도 매번
  // 서버에 다시 묻지 않는다. 이 확인은 버튼 클릭을 막지 않는 사전 안내일
  // 뿐이다 - 헬스체크가 실패해도 버튼은 그대로 눌러볼 수 있고, 실제 에러는
  // 클릭 시 formatOllamaErrorForDisplay가 보여준다.
  const OLLAMA_HEALTH_CACHE_MS = 60000;
  let ollamaHealthCache = null; // { at, result }

  async function checkOllamaHealth(force) {
    // 온디바이스는 서버가 없으니 "도달 가능 여부" 대신 이 브라우저/PC가 실제로
    // 지원하는지(availability)를 같은 모양의 결과로 돌려준다(호출부는 공급자를
    // 몰라도 되게).
    if (aiProvider === 'ondevice') {
      const availability = await onDeviceAvailability();
      return {
        reachable: availability === 'available',
        version: null,
        modelInstalled: availability === 'available' ? true
          : (availability === 'unsupported' || availability === 'unavailable') ? false : null,
        installedModels: [],
        error: availability === 'available' ? null : `ONDEVICE_${availability.toUpperCase()}`
      };
    }
    // Gemini는 클라이언트에서 "서버 도달 가능 여부"를 확인할 대상이 없는
    // 클라우드 API다 - 요청마다 과금/쿼터가 걸린 최소 호출(generateContent)을
    // 모달을 열 때마다 조용히 쏘는 건 낭비이므로, API 키가 등록돼 있는지만
    // 확인해서 checkOllamaHealth()와 같은 모양의 결과로 돌려준다(호출부는
    // 공급자를 몰라도 되게).
    if (aiProvider === 'gemini') {
      return {
        reachable: !!geminiApiKey,
        version: null,
        modelInstalled: geminiApiKey ? true : null,
        installedModels: [],
        error: geminiApiKey ? null : 'NO_API_KEY'
      };
    }
    if (!force && ollamaHealthCache && (Date.now() - ollamaHealthCache.at) < OLLAMA_HEALTH_CACHE_MS) {
      return ollamaHealthCache.result;
    }
    const base = (ollamaEndpoint || '').replace(/\/+$/, '');
    const result = { reachable: false, version: null, modelInstalled: null, installedModels: [], error: null };
    if (!base) {
      result.error = 'NO_ENDPOINT';
      ollamaHealthCache = { at: Date.now(), result };
      return result;
    }
    try {
      const verRes = await fetch(`${base}/api/version`);
      if (verRes.ok) {
        const verData = await verRes.json().catch(() => ({}));
        result.version = verData.version || null;
        result.reachable = true;
      }
    } catch (e) {
      result.error = 'CONNECTION_FAILED';
    }
    if (result.reachable) {
      try {
        const tagsRes = await fetch(`${base}/api/tags`);
        if (tagsRes.ok) {
          const tagsData = await tagsRes.json().catch(() => ({}));
          result.installedModels = Array.isArray(tagsData.models)
            ? tagsData.models.map(m => m.name || m.model).filter(Boolean) : [];
          // Ollama 모델명은 "llama3.1:latest"처럼 태그가 붙어 반환되는 경우가
          // 많아, 사용자가 태그 없이("llama3.1") 등록했어도 같은 모델로 인식되게
          // 정확히 일치하거나 "이름:" 접두어로 시작하는 경우까지 허용한다.
          result.modelInstalled = result.installedModels.some(m => m === ollamaModel || m.startsWith(`${ollamaModel}:`));
        }
      } catch (e) {
        // 모델 목록 조회 실패는 치명적이지 않음 - reachable은 이미 true로 확정됨
      }
    }
    ollamaHealthCache = { at: Date.now(), result };
    return result;
  }

  // 헬스체크 결과를 사용자에게 보여줄 한 줄 경고 문구로 변환. 정상이면 null
  // (아무것도 표시하지 않음 - 매번 "정상입니다" 배지를 띄우면 노이즈).
  function ollamaHealthWarningText(health) {
    if (!health) return null;
    if (aiProvider === 'ondevice') {
      if (health.error === 'ONDEVICE_UNSUPPORTED') return '⚠️ 이 브라우저는 온디바이스 AI(Chrome 내장 AI)를 지원하지 않습니다 - 최신 Chrome 데스크톱 버전이 필요합니다. "관리 도구 → AI 설정"에서 다른 공급자를 선택해주세요.';
      if (health.error === 'ONDEVICE_UNAVAILABLE') return '⚠️ 이 PC는 온디바이스 AI를 실행할 수 없습니다(저장공간/하드웨어 요구사항 미충족) - "관리 도구 → AI 설정"에서 다른 공급자를 선택해주세요.';
      if (health.error === 'ONDEVICE_DOWNLOADABLE') return '⚠️ 온디바이스 AI 모델을 아직 받지 않았습니다 - "관리 도구 → AI 설정"에서 "지원 확인 / 모델 준비" 버튼을 눌러 다운로드해주세요(최초 1회).';
      if (health.error === 'ONDEVICE_DOWNLOADING') return '⏳ 온디바이스 AI 모델을 받는 중입니다 - 완료 후 다시 시도해주세요.';
      return null;
    }
    if (aiProvider === 'gemini') {
      // health.reachable은 checkOllamaHealth()에서 "API 키가 등록돼 있는지"만
      // 의미한다(실제 호출 가능 여부는 아님) - 키가 없을 때만 안내한다.
      return health.reachable ? null : '⚠️ Gemini API 키가 설정되어 있지 않습니다 - "관리 도구 → AI 설정"에서 등록해주세요.';
    }
    if (!health.reachable) {
      if (health.error === 'NO_ENDPOINT') {
        return '⚠️ Ollama 서버 주소가 설정되어 있지 않습니다 - "관리 도구 → AI 설정"에서 등록해주세요.';
      }
      return `⚠️ Ollama 서버(${ollamaEndpoint})에 연결할 수 없습니다 - 서버 실행 여부와 CORS(OLLAMA_ORIGINS) 설정을 확인해주세요.`;
    }
    if (health.modelInstalled === false) {
      return `⚠️ 설정된 모델("${ollamaModel}")이 설치되어 있지 않습니다 - 터미널에서 "ollama pull ${ollamaModel}"을 실행해주세요.`;
    }
    return null;
  }

  // 헬스체크 결과를 특정 DOM 요소 바로 아래에 경고 줄로 붙인다(정상이면 기존
  // 경고 줄만 제거). 같은 컨테이너에 여러 번 호출돼도 중복으로 쌓이지 않도록
  // 클래스명으로 기존 경고 줄을 찾아 갱신한다.
  function renderOllamaHealthWarning(container, anchorEl, health) {
    if (!container || !anchorEl) return;
    const existing = container.querySelector('.ollama-health-warning');
    const warning = ollamaHealthWarningText(health);
    if (!warning) {
      if (existing) existing.remove();
      return;
    }
    if (existing) {
      existing.textContent = warning;
      return;
    }
    const warnEl = document.createElement('div');
    warnEl.className = 'ollama-health-warning';
    warnEl.style.cssText = 'font-size:11px; color:var(--danger-color, #c62828); margin-top:4px; line-height:1.5;';
    warnEl.textContent = warning;
    anchorEl.insertAdjacentElement('afterend', warnEl);
  }

  // 요약 결과를 "핵심 요약 / 링크 요약 / 첨부파일 요약"으로 분리해서 받기 위한
  // 구분자(마커) 규칙. (2026-08-08: 기존에는 format(JSON Schema)로 Ollama에
  // 구조화 출력을 강제했으나, 이 constrained decoding이 토큰마다 문법 검사
  // 연산을 추가해 특히 소형 모델(gemma2:2b 등) + CPU 환경에서 체감 속도
  // 저하가 있었다. 그래서 자유 텍스트 + 마커 구분 방식으로 전환하고,
  // 모델 응답은 parseSummaryMarkers()에서 직접 파싱한다.)
  const SUMMARY_MARKERS = {
    summary: '[SUMMARY]',
    link: '[LINK_SUMMARY]',
    file: '[FILE_SUMMARY]'
  };

  // "관련 링크"에 들어간 값이 어떤 종류인지 구분한다.
  // (2026-08-08: 공급자에 Gemini가 되돌아오며 다시 공급자별로 분기한다. Gemini의
  // URL 열람 기능(url_context)은 Google 서버가 대신 페이지를 읽어와 주므로
  // 일반 공개 웹링크는 실제로 읽어서 요약에 반영할 수 있다(type: 'public').
  // Ollama는 로컬/사내 서버 프로세스일 뿐이라 인터넷의 임의 웹페이지를 대신
  // 열어볼 방법이 없어(브라우저에서 직접 fetch해도 대상 사이트 CORS에 막히는
  // 경우가 대부분) 여전히 "AI가 직접 읽을 수 없음"으로 취급한다.)
  // - 로컬/네트워크 공유 경로(D:\..., \\서버\...): 어느 공급자든 절대 열어볼 수 없음
  // - Outlook/사내 시스템 링크: 로그인이 필요해서 어느 공급자든 열어볼 수 없음
  // - 그 외 일반 http(s) 링크: Gemini만 실제로 읽어서 반영, Ollama는 못 읽음
  function classifyLink(link) {
    const trimmed = (link || '').trim();
    if (!trimmed) return null;
    if (/^[a-zA-Z]:\\/.test(trimmed) || trimmed.startsWith('\\\\')) {
      return { type: 'local', note: '로컬/사내 공유 파일 경로 - AI가 직접 열어볼 수 없음' };
    }
    if (/^https?:\/\//i.test(trimmed)) {
      if (/outlook\.office|outlook\.live|sharepoint\.com|login\.microsoftonline/i.test(trimmed)) {
        return { type: 'authwall', note: 'Outlook/사내 시스템 링크(로그인 필요) - AI가 직접 열어볼 수 없음' };
      }
      if (aiProvider === 'gemini') {
        return { type: 'public', note: '공개 웹페이지로 추정 - AI가 실제 내용을 읽어서 요약에 반영' };
      }
      return { type: 'authwall', note: `로컬 AI(${aiProvider === 'ondevice' ? '온디바이스' : 'Ollama'})는 인터넷 웹페이지를 대신 열어볼 수 없음` };
    }
    return { type: 'text', note: '' };
  }

  // "관련 링크" 입력칸 바로 아래에, 지금 입력된 값을 AI 요약이 실제로 읽을 수
  // 있는지 그 자리에서 바로 보여주는 안내 배지. classifyLink()의 판단 결과가
  // 눈에 안 보여서 "링크를 걸었는데 왜 요약이 안 되지?"라고 헷갈리는 문제
  // (2026-08-04 사용자 피드백)를 해결하기 위함 - local/authwall(못 읽음) 모두
  // "📎 파일 선택으로 직접 첨부하라"고 바로 안내한다. 일반 텍스트(type: 'text')는
  // 애초에 링크가 아니라 판단이 애매하므로 배지를 띄우지 않는다(모든 입력에
  // 배지가 뜨면 노이즈). (2026-08-07: Ollama 전환으로 자동 열람이 가능하던
  // 'public' 종류가 사라져 local/authwall 두 스타일만 남았다.)
  const LINK_AI_STATUS_STYLES = {
    local: { icon: '🚫', tone: 'blocked', text: 'AI가 이 로컬/공유 경로 파일은 직접 읽을 수 없습니다 — 내용을 요약에 반영하려면 아래 "📎 파일 선택"으로 직접 첨부하세요.' },
    authwall: { icon: '🔒', tone: 'blocked', text: 'AI가 이 링크를 직접 열어볼 수 없습니다 — 내용을 요약에 반영하려면 아래 "📎 파일 선택"으로 직접 첨부하세요.' },
    public: { icon: '🌐', tone: 'ok', text: 'AI 요약 시 이 페이지를 실제로 열어서 내용을 읽어옵니다(Gemini).' }
  };

  function updateLinkAiStatusBadge(inputEl) {
    const info = classifyLink(inputEl.value);
    const style = info ? LINK_AI_STATUS_STYLES[info.type] : null;
    let badge = inputEl.nextElementSibling;
    if (!badge || !badge.classList.contains('link-ai-status')) badge = null;

    if (!style) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = document.createElement('div');
      badge.className = 'link-ai-status';
      inputEl.insertAdjacentElement('afterend', badge);
    }
    badge.className = `link-ai-status link-ai-status-${style.tone}`;
    badge.textContent = `${style.icon} ${style.text}`;
  }

  // 모델이 [SUMMARY]/[LINK_SUMMARY]/[FILE_SUMMARY] 마커로 구분해 낸 자유
  // 텍스트를 {summary, linkSummary, fileSummary} 형태로 정리한다. JSON
  // 강제(format schema)가 없으므로 모델이 마커를 일부 빠뜨리거나 순서를
  // 바꿔 답할 가능성이 있다 - 마커가 하나도 인식되지 않으면 원문 전체를
  // 최소한 summary 한 줄로라도 보여줘서 결과가 완전히 사라지지 않게 한다.
  function parseSummaryMarkers(raw) {
    const text = (raw || '').trim();
    const markerRegex = /\[(SUMMARY|LINK_SUMMARY|FILE_SUMMARY)\]/g;
    const hits = [];
    let m;
    while ((m = markerRegex.exec(text)) !== null) {
      hits.push({ key: m[1], start: m.index, contentStart: m.index + m[0].length });
    }
    if (hits.length === 0) {
      return { summary: [text], linkSummary: '', fileSummary: '' };
    }
    const sections = {};
    hits.forEach((hit, i) => {
      const end = i + 1 < hits.length ? hits[i + 1].start : text.length;
      sections[hit.key] = text.slice(hit.contentStart, end).trim();
    });

    const summaryRaw = sections.SUMMARY || '';
    const summary = summaryRaw
      .split('\n')
      .map(line => line.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean);

    return {
      summary,
      linkSummary: (sections.LINK_SUMMARY || '').trim(),
      fileSummary: (sections.FILE_SUMMARY || '').trim()
    };
  }

  // Ollama의 /api/chat 스트리밍 응답(stream:true)은 NDJSON(줄바꿈으로 구분된
  // JSON 조각들)으로 온다. 조각마다 message.content에 새로 생성된 텍스트
  // 일부만 들어있으므로 이어붙여 누적하고, 매 조각마다 onProgress로 지금까지
  // 누적된 텍스트를 알려줘서 "요약 중..." 버튼에 진행 상황을 실시간 표시할
  // 수 있게 한다(실제 총 소요시간은 동일하지만 체감 대기시간이 줄어든다).
  async function readOllamaStream(res, onProgress) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let accumulated = '';
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop(); // 마지막 줄은 아직 미완성일 수 있으니 다음 루프로 넘긴다
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let chunk;
        try {
          chunk = JSON.parse(trimmed);
        } catch (e) {
          continue; // 깨진 조각은 건너뜀 - 다음 조각으로 계속 진행
        }
        if (chunk.error) throw new Error(`API_ERROR_OLLAMA: ${chunk.error}`);
        if (chunk.message && chunk.message.content) {
          accumulated += chunk.message.content;
          if (typeof onProgress === 'function') onProgress(accumulated);
        }
      }
    }
    return accumulated;
  }

  // Ollama /api/chat을 호출한다. images는 base64 문자열 배열(data URI 접두어
  // 없이 순수 base64만) - 모델이 비전(vision)을 지원해야 실제로 참고한다
  // (llama3.2-vision, qwen2.5vl, llava 등). 비전 미지원 모델에 이미지를 보내면
  // 대부분 이미지를 그냥 무시하고 텍스트만으로 답한다(에러는 아님).
  // onProgress(text): stream:true로 도착하는 조각을 누적해서 매번 넘겨준다 -
  // 호출부(버튼 텍스트 등)에서 진행 상황을 실시간으로 보여줄 때 쓴다.
  // ── 응답 캐싱 ──────────────────────────────────────────────────────────
  // 완전히 동일한 프롬프트(같은 모델)로 다시 요청하면 Ollama 호출 자체를
  // 생략하고 즉시 반환한다. "요약" 버튼 재클릭, 모달을 닫았다 다시 열어
  // 재시도하는 흔한 케이스에서 체감 속도가 사실상 0에 가까워진다.
  // 이미지가 섞인 요청(imagePart 존재)은 캐시 대상에서 제외해 로직을 단순히
  // 유지한다. 캐시 키는 "이번에 실제로 모델에 보내는 프롬프트 문자열" 그
  // 자체를 해시한 값이라, 가명 처리 태그가 매 호출마다 달라지는 경우엔
  // 자연스럽게 캐시가 안 맞아 미스로 처리되므로(안전한 폴백) 별도 예외
  // 처리가 필요 없다.
  const OLLAMA_CACHE_MAX_ENTRIES = 30;
  const OLLAMA_CACHE_TTL_MS = 10 * 60 * 1000; // 10분
  const ollamaResponseCache = new Map(); // key -> { raw, ts }

  // 캐시 키 생성용 경량 해시(FNV-1a 32bit). 암호화 목적이 아니라 캐시 키
  // 충돌만 낮추면 되므로 빠르고 의존성 없는 이 방식으로 충분하다.
  function hashString(str) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = (hash * 0x01000193) >>> 0;
    }
    return hash.toString(16);
  }

  function getCachedOllamaRaw(cacheKey) {
    const entry = ollamaResponseCache.get(cacheKey);
    if (!entry) return null;
    if (Date.now() - entry.ts > OLLAMA_CACHE_TTL_MS) {
      ollamaResponseCache.delete(cacheKey);
      return null;
    }
    return entry.raw;
  }

  function setCachedOllamaRaw(cacheKey, raw) {
    if (ollamaResponseCache.size >= OLLAMA_CACHE_MAX_ENTRIES) {
      const oldestKey = ollamaResponseCache.keys().next().value;
      ollamaResponseCache.delete(oldestKey);
    }
    ollamaResponseCache.set(cacheKey, { raw, ts: Date.now() });
  }
  // ──────────────────────────────────────────────────────────────────────

  async function callAiModel(prompt, imagePart, signal, onAttempt, onProgress, useUrlContext) {
    assertAiProviderConfigured();

    const modelId = aiProvider === 'gemini' ? geminiModel : (aiProvider === 'ondevice' ? 'ondevice' : ollamaModel);
    const cacheKey = !imagePart ? `${aiProvider}::${modelId}::${hashString(prompt)}` : null;
    if (cacheKey) {
      const cachedRaw = getCachedOllamaRaw(cacheKey);
      if (cachedRaw !== null) {
        if (typeof onProgress === 'function') onProgress(cachedRaw); // 즉시 100%로 표시
        return parseSummaryMarkers(cachedRaw);
      }
    }

    const { res, raw } = await callAiChatStream([{ role: 'user', content: prompt }], {
      // num_predict: 압축된 프롬프트 기준 "불릿 최대 3줄 + 링크/파일 요약
      // 각 1줄" 분량이면 충분하다고 보고 크게 낮췄다. 만약 요약이 중간에
      // 잘리는 현상이 보이면 180~250 사이로 다시 올려야 한다.
      num_predict: 150,
      // num_ctx: Ollama 전용(Gemini는 무시). 입력 프롬프트를 대폭 압축하고
      // 첨부 본문도 600자로 잘라 넣도록 바꿨으므로 1024면 충분하다.
      num_ctx: 1024,
      // temperature/top_k/top_p: 낮출수록 후보 토큰 탐색 폭이 줄어들어 형식
      // (마커)을 더 안정적으로 지키는 효과가 있다. 이 작업은 창의적 글쓰기가
      // 아니라 정해진 형식의 요약이므로 다양성이 필요 없어 공격적으로
      // 낮춰도 품질 손해가 거의 없다.
      temperature: 0.2,
      top_k: 20,
      top_p: 0.5
    }, imagePart, signal, onAttempt, onProgress, useUrlContext);

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      if (res.status === 404 || /not found/i.test(errBody)) {
        throw new Error(`MODEL_NOT_FOUND: ${errBody.slice(0, 300)}`);
      }
      throw new Error(`API_ERROR_${res.status}: ${errBody.slice(0, 200)}`);
    }

    if (!raw) throw new Error('EMPTY_RESPONSE');
    if (cacheKey) setCachedOllamaRaw(cacheKey, raw);
    return parseSummaryMarkers(raw);
  }

  // 선택된 공급자(Ollama/Gemini)를 호출해서 {summary, linkSummary, fileSummary}
  // 구조로 결과를 받아온다. 실패 시 에러 메시지를 던진다(호출부에서 catch).
  // useUrlContext는 Gemini에서만 의미가 있다(collectModalFieldsAsText가 공개
  // 웹링크를 발견했을 때만 true로 넘어옴) - Ollama는 애초에 웹페이지를 대신
  // 열어볼 수 없어 이 값을 무시한다.
  async function callAiSummarize(text, imagePart, onProgress, useUrlContext) {
    assertAiProviderConfigured();
    // (2026-08-08: 토큰 사용량 최소화를 위해 프롬프트를 대폭 압축했다. 원래
    // 있던 상세 설명은 모델이 형식을 처음 배울 때만 도움이 되고, 매 요청마다
    // 반복 전송되는 건 순수 낭비이므로 핵심 규칙만 남겼다. 불릿 개수도
    // 3~5개→최대 3개로 줄여 출력 토큰(num_predict) 여유를 확보했다.)
    const linkGuide = (aiProvider === 'gemini' && useUrlContext)
      ? '공개 웹페이지면 실제로 열어서 핵심 내용을 담고, 그 외엔 "직접 확인 필요"'
      : '링크 못 읽으면 "직접 확인 필요", 링크 없으면 빈 줄';
    const prompt = `가명 태그([X])는 절대 원문 그대로 유지, 변형·번역 금지.
아래 내용을 한국어로 이 형식으로만 출력(설명/인사말 없이):
[SUMMARY]
- 최대 3줄, 누가/무엇을/언제까지
[LINK_SUMMARY]
(${linkGuide})
[FILE_SUMMARY]
(첨부 요약 1줄, 없으면 빈 줄)
---
${text}
---`;

    return await callAiModel(prompt, imagePart, undefined, undefined, onProgress, aiProvider === 'gemini' && useUrlContext);
  }

  // 지금 열려 있는 모달(overlay) 안에 입력된 모든 필드를 "라벨: 값" 텍스트로
  // 모은다. 빈 칸은 건너뛴다. 업무형태 토글 버튼처럼 입력창이 아닌 것은
  // 자연스럽게 제외되고(input/select/textarea만 대상), 체크박스류도 값이
  // 없는 경우가 많아 큰 의미가 없으므로 제외한다.
  // "관련 링크" 필드(id가 -link로 끝남)는 값을 그대로 붙이지 않고, 어떤 종류의
  // 자료인지(로컬 파일/사내 시스템/일반 웹링크) 함께 표시해서 AI가 오해하지
  // 않고 정확하게 다루도록 한다(2026-08-07: Ollama는 링크를 대신 열어볼 수
  // 없으므로 hasPublicLink 개념은 제거됨 - classifyLink 참고).
  // "📂 파일 선택"으로 첨부된 파일이 있으면 종류(이메일/텍스트/이미지/미지원)에
  // 따라 함께 반영하고, 이미지는 별도의 imagePart로 반환해서 호출부가 Ollama에
  // 텍스트와 함께 이미지로 전달할 수 있게 한다.
  // 첨부 메일 본문/텍스트 파일처럼 길이가 들쭉날쭉한 입력을 프롬프트에 넣기
  // 전에 정해진 글자수로 잘라낸다. num_ctx를 작게 줄인 상태에서 긴 첨부가
  // 그대로 들어가면 컨텍스트를 넘기거나 prefill(입력 처리) 시간이 크게
  // 늘어나므로, 요약에 필요한 앞부분만 남기고 뒤는 잘라낸다.
  function truncateForPrompt(str, maxChars) {
    const s = (str || '').trim();
    if (s.length <= maxChars) return s || '(내용 없음)';
    return s.slice(0, maxChars) + `\n...(이하 생략, 총 ${s.length}자 중 ${maxChars}자만 전달됨)`;
  }

  function collectModalFieldsAsText(overlay) {
    const box = overlay.querySelector('.modal-box');
    const parts = [];
    let hasPublicLink = false;
    box.querySelectorAll('.field-group').forEach(group => {
      if (group.offsetParent === null) return; // 지금 화면에 숨겨진(hidden) 필드는 제외
      const label = group.querySelector('.field-label');
      const field = group.querySelector('input:not([type="checkbox"]):not([type="file"]), select, textarea');
      if (!label || !field) return;
      const val = (field.value || '').trim();
      if (!val) return;

      if (field.id && field.id.endsWith('-link')) {
        const info = classifyLink(val);
        if (info) {
          if (info.type === 'public') hasPublicLink = true;
          parts.push(`${label.textContent.trim()}: ${val}${info.note ? ` [${info.note}]` : ''}`);
          return;
        }
      }
      parts.push(`${label.textContent.trim()}: ${val}`);
    });

    // "📂 파일 선택"으로 첨부한 파일 내용이 있으면 종류별로 함께 포함
    let imagePart = null;
    const attached = overlay._attachedFile;
    if (attached) {
      if (attached.kind === 'email') {
        // 29-email-attach.js가 첨부 시점에 "상세 메모" 칸을 이 메일 본문으로 자동
        // 채워둔 경우(메모가 비어있었을 때만), 위 필드 수집 루프에서 이미 그
        // 본문이 "상세 메모: ..."로 한 번 포함됐다. 여기서 또 본문 전체를 그대로
        // 넣으면 같은 내용이 프롬프트에 두 번 들어가(토큰 낭비) - 메모 칸에
        // 지금도 그 본문이 남아있는지 확인해서, 남아있으면 본문은 생략한다.
        const notesEl = overlay.querySelector('.notes-section textarea');
        const bodyAlreadyInNotes = !!(attached.notesAutoFilledBody
          && notesEl && notesEl.value.includes(attached.notesAutoFilledBody));
        parts.push(
          `[첨부된 메일 원문 - 파일: ${attached.fileName}]\n` +
          `메일 제목: ${attached.subject || '(없음)'}\n` +
          `보낸 사람: ${attached.from || '(알 수 없음)'}\n` +
          `날짜: ${attached.date || '(알 수 없음)'}\n` +
          (bodyAlreadyInNotes
            ? `본문: (위 "상세 메모" 항목에 이미 포함되어 있어 생략함)`
            : `본문: ${truncateForPrompt(attached.body, 600)}`)
        );
      } else if (attached.kind === 'text') {
        parts.push(`[첨부된 파일 내용 - 파일: ${attached.fileName}]\n${truncateForPrompt(attached.body, 600)}`);
      } else if (attached.kind === 'image') {
        // 이미지는 텍스트 정규식으로 개인정보 여부를 스캔할 방법이 없으므로,
        // 사용자가 첨부 시 "개인정보 없음"을 직접 체크(piiConfirmed)한 경우에만
        // 실제 이미지 데이터를 Ollama로 보낸다. 체크하지 않았다면 이미지는
        // 전송 대상에서 제외하고, 그 사실만 텍스트로 남긴다.
        if (attached.piiConfirmed) {
          parts.push(`[첨부된 이미지 파일: ${attached.fileName} - 아래 이미지를 함께 참고해서 요약하세요]`);
          imagePart = { mimeType: attached.mimeType, base64: attached.base64 };
        } else {
          parts.push(`[첨부된 이미지 파일: ${attached.fileName} - 개인정보 포함 여부가 확인되지 않아 이미지 내용은 전송/요약에서 제외되었습니다]`);
        }
      } else if (attached.kind === 'unsupported') {
        parts.push(`[첨부 파일: ${attached.fileName} - 이 형식은 내용을 자동으로 읽지 못했습니다. 파일명만 참고하고 내용을 추측하지 마세요.]`);
      }
    }

    // 전송 직전 마지막 관문: 완성된 텍스트 전체에서 주민등록번호/카드번호/
    // 계좌번호/휴대폰번호/이메일 등 개인정보로 추정되는 부분을 마스킹한다.
    // 이 마스킹된 결과만 Ollama(로컬/사내 서버)로 전송되고, 원문은 브라우저를
    // 벗어나지 않는다. (이미지 첨부는 여기서 스캔할 수 없어 별도 처리됨 -
    // 29-email-attach.js의 이미지 확인 체크박스 참고)
    const { maskedText, detected } = maskPII(parts.join('\n'));

    // Class 1 보안: 형식 기반 개인정보 마스킹에 이어, "AI 설정"에 등록해둔
    // 고객사명/담당자명도 가명 태그로 치환한다(js/33-modal-ppt-report.js와
    // 동일한 anonymizeText 엔진 재사용 - PPT 보고서 AI 구조화에만 연결돼
    // 있고 이 "AI 요약" 기능은 빠져있던 보안 커버리지 gap을 메움, 2026-08-04).
    // mapping은 이 호출 하나의 생명주기 동안만 쓰이는 지역 상태로 반환되어,
    // 호출부가 응답을 복원한 뒤 버린다(어디에도 저장되지 않음).
    const anonState = createAnonymizeState(anonymizeTerms);
    const anonymizedText = applyAnonymize(anonState, maskedText);

    return { text: anonymizedText, imagePart, hasPublicLink, piiDetected: detected, anonMapping: anonState.forward };
  }

  // 모달 안의 "🤖 AI 요약" 버튼/안내문 HTML. 버튼과 안내문을 분리해서, "📂 파일
  // 선택" 버튼(29-email-attach.js)과 한 줄에 나란히 배치할 수 있게 함
  // (linkToolsWidgetHtml에서 조합해서 씀).
  function aiSummarizeButtonHtml() {
    return `<button type="button" class="btn-secondary btn-sm ai-summarize-btn">${featureIcon('ai-summary')} AI 요약</button>`;
  }
  function aiSummarizeHintHtml() {
    const providerLabel = aiProvider === 'gemini' ? 'Gemini(Google 서버)'
      : aiProvider === 'ondevice' ? '온디바이스 AI(이 PC 안에서 처리, 외부 전송 없음)'
      : 'Ollama(로컬/사내 서버)';
    const linkNote = aiProvider === 'gemini'
      ? '공개 웹링크는 실제로 열어서 반영 · Google 서버로 원문 일부가 전송됩니다'
      : '링크는 자동으로 열어볼 수 없어 "📎 파일 선택"으로 직접 첨부해야 반영됩니다';
    const transferNote = aiProvider === 'ondevice'
      ? '이 PC 밖으로는 전송되지 않지만, 마스킹/가명 처리는 다른 공급자와 동일하게 적용'
      : '주민번호·카드번호·계좌번호·휴대폰번호·이메일은 자동 마스킹, "AI 설정"에 등록한 고객사/담당자명은 가명 처리 후 전송';
    return `<span class="ai-summarize-hint">모달에 입력된 내용 전체를 ${providerLabel}로 핵심/링크/첨부파일 요약으로 나눠서 표시 (${linkNote} · ${transferNote} · 첨부 이미지는 확인 체크 시에만 전송)</span>`;
  }

  // 모달 렌더 후 호출: 그 모달 안의 모든 .ai-summarize-btn에 클릭 동작을 연결.
  // (여러 모달에서 재사용하므로 공용 함수로 분리)
  function attachAiSummarizeButtons(overlay) {
    overlay.querySelectorAll('.ai-summarize-btn').forEach(btn => {
      btn.onclick = async () => {
        if (!isAiProviderConfigured()) {
          const confirmMsg = aiProvider === 'gemini'
            ? 'Gemini API 키가 설정되어 있지 않습니다. 지금 설정하시겠습니까?'
            : 'Ollama 서버 주소가 설정되어 있지 않습니다. 지금 설정하시겠습니까?';
          if (confirm(confirmMsg)) {
            openAiSettingsModal();
          }
          return;
        }

        // 예전에 핸들로 연결해둔 첨부(needsHandleLoad)가 있으면, 실제 내용을
        // 아직 읽지 않은 상태이므로 여기서(=사용자 클릭 동작 안에서) 먼저
        // 읽어온다. 권한이 거부되거나 파일을 찾지 못하면 첨부 없이 진행한다.
        if (overlay._attachedFile && overlay._attachedFile.needsHandleLoad) {
          const linkId = findAttachmentLinkId(overlay);
          const resolved = linkId ? await resolveAttachedFile(overlay, linkId) : null;
          if (!resolved) delete overlay._attachedFile;
        }

        const { text, imagePart, hasPublicLink, piiDetected, anonMapping } = collectModalFieldsAsText(overlay);
        if (!text) {
          showToast('요약할 내용을 먼저 입력해주세요.');
          return;
        }

        // 개인정보/고객사·담당자명이 가려졌다면, 무엇이 얼마나 빠졌는지
        // 사용자에게 투명하게 알려준다(조용히 처리하면 오해 소지가 있음).
        const anonCount = anonMapping ? Object.keys(anonMapping).length : 0;
        const noticeParts = [];
        if (piiDetected && piiDetected.length) noticeParts.push(`개인정보(${formatPiiDetectionSummary(piiDetected)})`);
        if (anonCount > 0) noticeParts.push(`고객사/담당자명 등 ${anonCount}건`);
        if (noticeParts.length) {
          showToast(`${noticeParts.join(', ')}이(가) 가명·마스킹 처리되어 전송되었습니다.`);
        }

        const originalLabel = btn.textContent;
        btn.disabled = true;
        btn.textContent = '요약 중...';

        try {
          // 스트리밍으로 도착하는 텍스트 길이를 버튼에 실시간 반영한다.
          // 총 소요시간은 그대로지만, 화면이 멈춰있지 않고 계속 움직이는 걸
          // 보여주는 것만으로 체감 대기시간이 크게 줄어든다.
          const result = await callAiSummarize(text, imagePart, (partial) => {
            btn.textContent = `요약 생성 중... (${partial.length}자)`;
          }, hasPublicLink);
          // Class 1 보안: 응답에 남아있는 가명 태그를 방금 만든 매핑으로 즉시
          // 원본값으로 복원한다. anonMapping은 이 클릭 한 번 안에서만 쓰이고
          // 어디에도 저장되지 않는다.
          if (anonCount > 0) {
            result.summary = (result.summary || []).map(s => deanonymizeText(s, anonMapping));
            result.linkSummary = deanonymizeText(result.linkSummary, anonMapping);
            result.fileSummary = deanonymizeText(result.fileSummary, anonMapping);
          }
          showAiSummaryPopup(result);
        } catch (e) {
          showAiSummaryErrorPopup(formatOllamaErrorForDisplay(e));
          console.error('AI 요약 실패:', e);
        } finally {
          btn.disabled = false;
          btn.textContent = originalLabel;
        }
      };
    });

    // 헬스체크는 버튼 클릭을 막지 않는 비동기 사전 안내일 뿐이다 - 서버 도달
    // 불가/모델 미설치 상태를 버튼을 눌러보기도 전에 힌트 문구 바로 아래에
    // 보여준다(캐시돼 있으면 거의 즉시 반환되므로 모달을 열 때마다 눈에 띄는
    // 지연은 없다). 결과가 늦게 와도 모달이 이미 닫혔을 수 있으니 매번 확인한다.
    overlay.querySelectorAll('.ai-summarize-hint').forEach(hintEl => {
      checkOllamaHealth().then(health => {
        if (!document.body.contains(overlay)) return;
        renderOllamaHealthWarning(hintEl.parentElement, hintEl, health);
      });
    });
  }

  // 화면에 실제 원인을 보여주기 위한 에러 메시지 가공. 콘솔에만 찍고 사용자에게는
  // 뭉뚱그린 메시지만 보여주면 원인 파악이 안 되므로, 상태 코드/본문을 최대한
  // 그대로 노출한다.
  // AI 요약(28-ai-summary.js)뿐 아니라 PPT 보고서 AI 구조화(33-modal-ppt-report.js)도
  // 이 함수를 공유하므로, 아래 메시지들은 특정 기능 이름에 묶이지 않도록 일반화한다.
  // (2026-08-07: Gemini → Ollama 전환에 맞춰 API 키/모델 후보군 관련 메시지를
  // 걷어내고, Ollama 특유의 실패 상황(서버 미실행/CORS 차단/모델 미설치)에
  // 맞는 안내로 교체했다.)
  function formatOllamaErrorForDisplay(e) {
    const msg = (e && e.message) || String(e);
    const isGemini = aiProvider === 'gemini';
    const providerName = isGemini ? 'Gemini' : (aiProvider === 'ondevice' ? '온디바이스 AI' : 'Ollama');

    // 온디바이스 전용 코드 - 다른 두 공급자에서는 나올 수 없으므로 먼저 처리.
    if (msg === 'ONDEVICE_UNSUPPORTED') return '이 브라우저는 온디바이스 AI(Chrome 내장 AI)를 지원하지 않습니다.\n최신 Chrome 데스크톱 버전에서만 사용할 수 있습니다 - "관리 도구 → AI 설정"에서 다른 공급자를 선택해주세요.';
    if (msg === 'ONDEVICE_UNAVAILABLE') return '이 PC는 온디바이스 AI를 실행할 수 없습니다.\n저장공간 또는 하드웨어(GPU) 요구사항을 충족하지 못했을 수 있습니다 - "관리 도구 → AI 설정"에서 다른 공급자를 선택해주세요.';
    if (msg === 'ONDEVICE_DOWNLOADABLE') return '온디바이스 AI 모델을 아직 받지 않았습니다.\n"관리 도구 → AI 설정"에서 "지원 확인 / 모델 준비" 버튼을 눌러 먼저 다운로드해주세요(최초 1회, 수 분 소요될 수 있음).';
    if (msg === 'ONDEVICE_DOWNLOADING') return '온디바이스 AI 모델을 받는 중입니다.\n다운로드가 끝난 뒤 다시 시도해주세요.';
    if (msg === 'ONDEVICE_CREATE_FAILED') return '온디바이스 AI를 준비하는 데 실패했습니다.\n브라우저를 재시작한 뒤 다시 시도해도 반복되면 "관리 도구 → AI 설정"에서 다른 공급자를 선택해주세요.';
    if (msg === 'ONDEVICE_PROMPT_FAILED') return '온디바이스 AI 응답 생성 중 오류가 발생했습니다.\n입력 내용이 너무 길 수 있습니다 - 내용을 줄이고 다시 시도해주세요.';

    // 공급자를 가리지 않는(둘 중 하나에서만 나올 수 있는) 코드부터 처리.
    if (msg === 'NO_ENDPOINT') return 'Ollama 서버 주소가 설정되어 있지 않습니다. "관리 도구 → AI 설정"에서 등록해주세요.';
    if (msg === 'NO_API_KEY') return 'Gemini API 키가 설정되어 있지 않습니다. "관리 도구 → AI 설정"에서 등록해주세요.';
    if (msg.startsWith('MODEL_NOT_FOUND')) {
      return isGemini
        ? `설정된 모델("${geminiModel}")을 Gemini에서 찾을 수 없습니다.\nGoogle이 이 모델을 단종했을 수 있습니다 - "관리 도구 → AI 설정"에서 다른 모델명(예: gemini-flash-latest)으로 바꿔주세요.\n\n${msg}`
        : `설정된 모델("${ollamaModel}")을 Ollama 서버에서 찾을 수 없습니다.\n터미널에서 "ollama pull ${ollamaModel}"로 모델을 먼저 받아두거나, "관리 도구 → AI 설정"에서 실제로 설치된 모델명으로 바꿔주세요("연결 테스트" 버튼으로 설치된 모델 목록을 확인할 수 있습니다).\n\n${msg}`;
    }
    if (msg.startsWith('API_ERROR_')) {
      const code = parseInt(msg.slice('API_ERROR_'.length), 10);
      if (isGemini) {
        // 429/5xx는 이미 지수 백오프 재시도까지 다 써보고 나서야 도달하는
        // 최종 실패다(GEMINI_TRANSIENT_STATUS) - Google 서버 쪽 일시 과부하일
        // 가능성이 높다.
        if ([429, 500, 502, 503, 504].includes(code)) {
          return `Gemini 서버가 일시적으로 과부하 상태입니다(상태 코드: ${code}).\n이미 자동으로 여러 번 재시도했지만 지금 이 순간엔 실패했습니다 - 앱 문제가 아니라 Google 서버 쪽 일시 장애이니, 보통 몇 분 내로 정상화됩니다. 잠시 후 같은 버튼을 다시 눌러주세요.\n\n${msg}`;
        }
        if (code === 401 || code === 403) {
          return `Gemini API 키 인증에 실패했습니다(상태 코드: ${code}).\n키를 잘못 입력했거나 만료/폐기된 키일 수 있습니다. "관리 도구 → AI 설정"에서 Google AI Studio로 이동해 키를 다시 발급받아 등록해주세요.\n\n${msg}`;
        }
        return `Gemini API 오류가 발생했습니다.\n\n${msg.replace('API_ERROR_', '상태 코드: ')}`;
      }
      // 5xx는 이미 지수 백오프 재시도까지 다 써보고 나서야 도달하는 최종
      // 실패다(OLLAMA_TRANSIENT_STATUS). Ollama 서버 자체의 내부 오류(메모리
      // 부족으로 모델 로드 실패 등)일 가능성이 높다.
      if ([500, 502, 503, 504].includes(code)) {
        return `Ollama 서버에서 내부 오류가 발생했습니다(상태 코드: ${code}).\n이미 자동으로 여러 번 재시도했지만 지금 이 순간엔 실패했습니다 - 모델 크기에 비해 PC 메모리(RAM/VRAM)가 부족하지 않은지, Ollama 서버가 정상 실행 중인지 확인 후 잠시 후 다시 시도해주세요.\n\n${msg}`;
      }
      return `Ollama 서버 오류가 발생했습니다.\n\n${msg.replace('API_ERROR_', '상태 코드: ')}`;
    }
    if (msg.startsWith('CONTENT_BLOCKED')) return `AI 안전 필터에 의해 응답이 차단되었습니다.\n원문에 민감하게 분류될 수 있는 표현이 있는지 확인 후 다시 시도해주세요.\n\n${msg}`;
    if (msg.startsWith('API_ERROR_OLLAMA')) return `Ollama가 오류를 반환했습니다.\n\n${msg}`;
    if (msg === 'EMPTY_RESPONSE') return `${providerName}가 빈 응답을 반환했습니다. 잠시 후 다시 시도해주세요.`;
    if (msg === 'EMPTY_STRUCTURE_RESULT') return 'AI가 응답은 반환했지만 모든 항목이 비어있었습니다.\n원문 활동 로그와 PPT 템플릿 항목명이 서로 관련 있어 보이는지, 사용 중인 모델이 이 작업(한국어 구조화)에 적합한지 확인 후 다시 시도해주세요.';
    if (msg === 'TIMEOUT') {
      return isGemini
        ? `요청이 시간 내에 응답하지 않아 중단되었습니다(재시도를 모두 시도한 뒤에도 반복됨).\n네트워크 상태를 확인하거나 잠시 후 다시 시도해주세요.`
        : `요청이 시간 내에 응답하지 않아 중단되었습니다(재시도를 모두 시도한 뒤에도 반복됨).\n로컬 모델이 처음 응답을 생성할 때는 모델을 메모리에 올리느라 오래 걸릴 수 있습니다 - PC 사양(특히 RAM/VRAM)에 비해 모델이 너무 크지 않은지, 더 작은 모델로 바꿔볼 필요는 없는지 확인해주세요.`;
    }
    if (msg === 'TRUNCATED_RESPONSE') return 'AI 응답이 길이 제한에 걸려 중간에 잘렸습니다.\n입력한 원문(활동 로그)이 너무 길거나 항목(토큰) 수가 많은 경우 발생할 수 있습니다 - 기간을 줄이거나 원문을 조금 다듬은 뒤 다시 시도해주세요.';
    if (msg === 'INVALID_JSON_RESPONSE') return 'AI가 예상한 형식(JSON)에 맞지 않는 응답을 반환했습니다.\n사용 중인 모델이 구조화된 출력(JSON) 생성에 약할 수 있습니다. 잠시 후 다시 시도해도 반복되면 다른 모델로 바꿔보세요.';
    // js/33-modal-ppt-report.js가 마커 기반(format:schema 미사용) 구조화 응답을
    // 파싱할 때, 응답에 [CONTENT:...]류 마커가 하나도 없으면 이 코드를 던진다.
    if (msg === 'INVALID_MARKER_RESPONSE') return 'AI가 예상한 형식(마커)에 맞지 않는 응답을 반환했습니다.\n사용 중인 모델이 지시한 출력 형식을 잘 못 따를 수 있습니다. 잠시 후 다시 시도해도 반복되면 다른 모델로 바꿔보세요.';
    if (msg.includes('Failed to fetch') || msg.includes('NetworkError') || msg.includes('Load failed')) {
      return isGemini
        ? 'Gemini 서버에 연결하지 못했습니다.\n네트워크 상태 또는 방화벽/보안 프로그램의 외부 접속 차단 여부를 확인해주세요.'
        : `Ollama 서버(${ollamaEndpoint})에 연결하지 못했습니다.\n다음을 확인해주세요:\n1) PC에서 Ollama가 실행 중인지("ollama serve" 또는 Ollama 앱 실행)\n2) "AI 설정"에 입력한 서버 주소가 정확한지\n3) 브라우저의 교차 출처 요청(CORS)이 막혀 있을 수 있습니다 - Ollama를 실행하기 전에 환경변수 OLLAMA_ORIGINS=* 를 설정한 뒤 다시 시작해보세요.`;
    }
    return `AI 처리 중 오류가 발생했습니다.\n\n${msg}`;
  }

  // 요약 결과를 별도 팝업으로 보여준다. 원래 입력 중이던 모달은 뒤에 그대로
  // 남아있고(닫히지 않음), 팝업만 닫으면 계속 이어서 입력할 수 있다.
  // result = { summary: string[], linkSummary: string, fileSummary: string }
  // 링크/파일 요약은 실제로 값이 있을 때만(=관련 링크나 첨부파일이 있었을
  // 때만) 섹션이 나타나고, 없으면 그 섹션 자체가 표시되지 않는다.
  function showAiSummaryPopup(result) {
    const popup = document.createElement('div');
    popup.className = 'modal-overlay';

    const summaryHtml = (result.summary && result.summary.length)
      ? `<ul class="ai-summary-bullets">${result.summary.map(s => `<li>${escapeHtml(s)}</li>`).join('')}</ul>`
      : `<div class="ai-summary-section-body ai-summary-empty">요약할 핵심 내용이 없습니다.</div>`;

    const linkSectionHtml = result.linkSummary
      ? `<div class="ai-summary-section">
           <div class="ai-summary-section-title">🔗 링크 요약</div>
           <div class="ai-summary-section-body">${escapeHtml(result.linkSummary)}</div>
         </div>`
      : '';

    const fileSectionHtml = result.fileSummary
      ? `<div class="ai-summary-section">
           <div class="ai-summary-section-title">📎 첨부파일 요약</div>
           <div class="ai-summary-section-body">${escapeHtml(result.fileSummary)}</div>
         </div>`
      : '';

    popup.innerHTML = `
      <div class="modal-box" style="max-width:440px;">
        ${modalHeaderHtml(featureIcon('ai-summary', 20), 'AI 요약 결과')}
        <div class="ai-summary-section">
          <div class="ai-summary-section-title">📝 핵심 요약</div>
          ${summaryHtml}
        </div>
        ${linkSectionHtml}
        ${fileSectionHtml}
        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-primary" id="ai-summary-popup-close">확인</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(popup);
    popup.onclick = (e) => { if (e.target === popup) closeModal(popup); };
    popup.querySelector('#ai-summary-popup-close').onclick = () => closeModal(popup);
  }

  // API 키 미설정/네트워크 오류 등 실패 시 보여주는 단순 오류 팝업(구조화된
  // 3영역 레이아웃이 아니라 예전처럼 메시지 한 덩어리만 보여줌). title은
  // 이 팝업을 재사용하는 다른 기능(예: 33-modal-ppt-report.js의 AI 구조화)이
  // "AI 요약 결과"라는 문구가 맞지 않을 때 자기 기능 이름으로 바꿔 쓸 수 있게 함.
  function showAiSummaryErrorPopup(message, title) {
    const popup = document.createElement('div');
    popup.className = 'modal-overlay';
    popup.innerHTML = `
      <div class="modal-box" style="max-width:420px;">
        ${modalHeaderHtml(featureIcon('ai-summary', 20), title || 'AI 요약 결과')}
        <div class="ai-summary-result">${escapeHtml(message)}</div>
        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-primary" id="ai-summary-popup-close">확인</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(popup);
    popup.onclick = (e) => { if (e.target === popup) closeModal(popup); };
    popup.querySelector('#ai-summary-popup-close').onclick = () => closeModal(popup);
  }

  // Ollama 서버 주소/모델명을 등록/변경하는 설정 모달(2026-08-07: Gemini API
  // 키 등록 모달을 대체). 이 값들은 이 브라우저에만 저장되고 팀 공유 백업
  // 파일에는 절대 포함되지 않는다.
  function openAiSettingsModal() {
    removeExistingModal();
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-overlay';

    // local-privacy.html 전용(PRIVACY_LOCKED_MODE=true) - Ollama/Gemini
    // 선택지 자체를 렌더링하지 않는다. js/04-storage.js loadAiProviderConfig()가
    // aiProvider를 이미 'ondevice'로 강제해놨으므로(이 값은 여기서도 그대로
    // 유지됨), UI에서 선택지를 없애면 사용자가 되돌릴 방법도 없다 - "선택은
    // 됐는데 막혀있다"가 아니라 "선택지가 아예 없다"로 만드는 게 목적.
    const isPrivacyLocked = typeof PRIVACY_LOCKED_MODE !== 'undefined' && PRIVACY_LOCKED_MODE;

    // "가명 처리 대상" 목록 - PPT 보고서 AI 구조화(js/33-modal-ppt-report.js
    // anonymizeText)가 Ollama로 원문을 보내기 전에 여기 등록된 이름을 전부
    // [고객사A]/[담당자A] 가명 태그로 바꾼다. 실명을 소스 코드에 하드코딩하지
    // 않고 사용자가 직접 여기서 관리한다(회사/직원이 바뀌어도 코드 수정 불필요,
    // 그리고 실명이 git 이력에 남는 것 자체를 피함).
    const renderAnonymizeList = () => {
      if (!anonymizeTerms.length) {
        return '<div class="ppt-section-desc" style="padding:8px 2px;">등록된 항목이 없습니다. 고객사명/담당자명을 추가하면 PPT AI 구조화 시 자동으로 가명 처리됩니다.</div>';
      }
      return anonymizeTerms.map((t, i) => `
        <div class="type-manage-item">
          <span>${escapeHtml(t.term)} <span class="ppt-section-desc" style="display:inline;">(${t.type === 'person' ? '담당자' : '고객사'})</span></span>
          <button type="button" class="del-row-btn del-anonymize-term-btn" data-index="${i}">삭제</button>
        </div>
      `).join('');
    };

    overlay.innerHTML = `
      <div class="modal-box">
        ${modalHeaderHtml(featureIcon('ai-summary', 20), 'AI 요약/구조화 설정')}
        <div class="field-group">
          <label class="field-label">AI 공급자</label>
          ${isPrivacyLocked ? `
          <p style="font-size:11px; color:var(--text-muted); line-height:1.6; margin:2px 0 8px;">
            이 페이지(프라이버시 전용 모드)는 <strong>"내 PC(온디바이스)"</strong> 외의 공급자를
            선택할 수 없습니다 - 원문이 이 PC 밖으로 전송되는 경로 자체를 없애기 위한 설계입니다.
            Ollama/Gemini가 필요하면 일반 모드(<code>local.html</code>)를 이용하세요.
          </p>
          <div class="field-row" style="gap:8px;">
            <button type="button" class="btn-primary ai-provider-btn" data-provider="ondevice" style="flex:1; cursor:default;">🖥 내 PC(온디바이스) · 고정</button>
          </div>
          ` : `
          <p style="font-size:11px; color:var(--text-muted); line-height:1.6; margin:2px 0 8px;">
            "AI 요약"과 PPT 보고서 생성 시 어느 쪽을 호출할지 선택합니다. <strong>원문이 이 PC
            밖으로 전송되지 않는 걸 원하면 "내 PC(온디바이스)"</strong>가 개인정보 유출 위험이
            가장 낮습니다(기본값). 사내망 안에서만 처리하고 싶으면 Ollama(로컬/사내 서버, 키
            불필요), 온디바이스가 지원되지 않는 PC에서 더 높은 품질을 원하면 Gemini(Google API
            키 필요, 외부 서버로 전송됨)를 선택하세요.
          </p>
          <div class="field-row" style="gap:8px;">
            <button type="button" class="btn-secondary ai-provider-btn" data-provider="ondevice" style="flex:1;">🖥 내 PC(온디바이스)</button>
            <button type="button" class="btn-secondary ai-provider-btn" data-provider="ollama" style="flex:1;">🦙 Ollama</button>
            <button type="button" class="btn-secondary ai-provider-btn" data-provider="gemini" style="flex:1;">✨ Gemini</button>
          </div>
          `}
        </div>

        <div id="ai-provider-ondevice-section">
          <div style="margin-bottom:14px;">
            <p style="font-size:12px; color:var(--text-muted); line-height:1.6; margin:0 0 8px;">
              Chrome 브라우저에 내장된 온디바이스 AI(Gemini Nano)를 이 PC 안에서 직접 실행합니다.
              서버 주소나 API 키가 필요 없고, <strong>입력한 원문이 인터넷으로 전송되지 않습니다</strong>.
            </p>
            <ul style="font-size:12px; color:var(--text-muted); line-height:1.8; margin:0 0 8px; padding-left:18px;">
              <li>최신 Chrome 데스크톱 버전이 필요합니다(Edge 등 다른 브라우저는 지원하지 않음)</li>
              <li>PC 사양(저장공간·GPU)이 부족하면 사용할 수 없습니다 - 아래 "지원 확인"으로 먼저 확인해주세요</li>
              <li>최초 1회 모델 다운로드가 필요할 수 있습니다(수 분 소요, 이후에는 즉시 실행)</li>
              <li>첨부 이미지는 분석에 반영되지 않습니다(텍스트만 처리) - 이미지 요약이 꼭 필요하면 Gemini를 선택하세요</li>
            </ul>
          </div>
          <div class="field-group">
            <button type="button" class="btn-secondary btn-sm" id="ondevice-test-btn">지원 확인 / 모델 준비</button>
            <span id="ondevice-test-result" style="font-size:12px; margin-left:8px; color:var(--text-muted);"></span>
          </div>
        </div>

        <div id="ai-provider-ollama-section">
          <div style="margin-bottom:14px;">
            ${appMode === 'local' ? `
            <p style="font-size:11.5px; color:var(--overdue); line-height:1.6; margin:0 0 10px; padding:8px; background:var(--overdue-bg); border-radius:6px;">
              ⚠️ <strong>서버 없이(로컬) 모드에서는 주소/모델명을 맞게 넣어도 기본 설정으로는 항상 연결이
              막힙니다.</strong> 이 화면을 여는 페이지가 <code>file://</code>로 열려 있어 Ollama가 요청을
              무조건 차단하기 때문입니다(주소·모델 문제가 아닙니다). 연결하려면 Ollama를 켤 때
              <code>OLLAMA_ORIGINS=*</code> 환경변수를 반드시 지정해야 하는데, 이 값은 <strong>이 PC에서
              열리는 모든 웹사이트가 로컬 Ollama에 접근할 수 있게 허용</strong>하는 것과 같습니다(WorkMate
              Board만 골라서 허용할 수 없음). 이 트레이드오프가 부담스럽다면 아래에서 Gemini를 선택하세요.
            </p>` : ''}
            <p style="font-size:12px; color:var(--text-muted); line-height:1.6; margin:0 0 8px;">
              Ollama는 API 키 없이, PC(또는 사내 서버)에서 직접 실행 중인 로컬 모델을 호출합니다.
              아래 순서대로 준비해주세요.
            </p>
            <ol style="font-size:12px; color:var(--text-muted); line-height:1.8; margin:0 0 8px; padding-left:18px;">
              <li><a href="https://ollama.com/download" target="_blank" rel="noopener">ollama.com</a>에서 Ollama를 설치</li>
              <li>터미널(명령 프롬프트)에서 <code>ollama pull ${escapeHtml(OLLAMA_DEFAULT_MODEL)}</code> 실행(원하는 다른 모델명으로 바꿔도 됩니다)</li>
              <li>Ollama 앱을 실행해두면 서버가 자동으로 <code>http://localhost:11434</code>에서 대기합니다(직접 실행하려면 터미널에서 <code>ollama serve</code>)</li>
              <li>아래 "서버 주소"/"모델명"을 확인하고 "연결 테스트"로 정상 연결되는지 확인 후 "저장" 클릭</li>
            </ol>
            <p style="font-size:11px; color:var(--text-muted); line-height:1.6; margin:0; padding:8px; background:var(--bg-secondary, rgba(128,128,128,0.08)); border-radius:6px;">
              ⚠️ 브라우저에서 Ollama로 직접 요청을 보내려면 Ollama가 이 앱의 출처(origin)를 허용해야
              합니다("연결 테스트"가 실패하면 대부분 이 문제입니다). Ollama를 시작하기 전에 환경변수
              <code>OLLAMA_ORIGINS=*</code>를 설정한 뒤(사내 서버라면 <code>OLLAMA_HOST=0.0.0.0</code>도 함께)
              다시 시작해보세요.
            </p>
            <p style="font-size:12px; color:var(--text-muted); line-height:1.6; margin:8px 0 0;">
              입력한 서버 주소/모델명은 <strong>이 브라우저에만</strong> 저장되며, JSON 백업/팀 공유 파일에는
              절대 포함되지 않습니다.
            </p>
          </div>
          <div class="field-group">
            <label class="field-label">Ollama 서버 주소</label>
            <input type="text" id="ollama-endpoint-input" value="${escapeHtml(ollamaEndpoint)}" placeholder="${escapeHtml(OLLAMA_DEFAULT_ENDPOINT)}">
          </div>
          <div class="field-group">
            <label class="field-label">모델명</label>
            <input type="text" id="ollama-model-input" value="${escapeHtml(ollamaModel)}" placeholder="${escapeHtml(OLLAMA_DEFAULT_MODEL)}">
          </div>
          <div class="field-group">
            <button type="button" class="btn-secondary btn-sm" id="ollama-test-btn">연결 테스트</button>
            <span id="ollama-test-result" style="font-size:12px; margin-left:8px; color:var(--text-muted);"></span>
          </div>
        </div>

        <div id="ai-provider-gemini-section">
          <div style="margin-bottom:14px;">
            <p style="font-size:11.5px; color:var(--done); line-height:1.6; margin:0 0 10px; padding:8px; background:var(--done-bg); border-radius:6px;">
              ✅ <strong>보안팀 승인: 기업용 Gemini API 키 사용이 허용되었습니다(2026-08-12).</strong> 회사 명의
              유료 결제 계정으로 발급받은 키를 쓰는 경우, 바로 아래 경고에서 설명하는 개인 계정 리스크(무료
              티어의 모델 학습 활용, 담당자 퇴사 시 통제 단절 등)가 적용되지 않습니다. <strong>반드시 회사가
              발급한 기업용 키만 이 칸에 입력</strong>하고, 개인 Google 계정으로 만든 키는 사용하지 마세요.
            </p>
            <p style="font-size:11.5px; color:var(--overdue); line-height:1.6; margin:0 0 10px; padding:8px; background:var(--overdue-bg); border-radius:6px;">
              ⚠️ <strong>개인 Google 계정으로 발급받은 API 키를 고객 정보가 섞인 업무에 쓰는 것은 법적/
              컴플라이언스 리스크가 있습니다.</strong> 회사와 Google 간 별도 데이터 처리위탁 계약이 없고,
              무료 티어는 Google이 입력 내용을 모델 학습에 활용할 수 있으며, 키 발급자 개인 명의라 담당자
              퇴사 시 통제가 끊깁니다(docs/backlog.md "트롤리AI 연동 검토" 항목 참고). 마스킹/가명 처리를
              거치더라도 여전히 이 앱이 다루는 실제 고객명·연락처가 전송 대상이 될 수 있으므로, 고객 정보가
              포함된 내용에는 <strong>가급적 Ollama(사내망 전용, 외부 전송 자체가 없음)를 사용</strong>하고,
              Gemini는 고객 정보가 없는 내용에 한해 회사 명의 계정으로만 사용하는 것을 권장합니다.
            </p>
            <p style="font-size:11px; color:var(--text-muted); line-height:1.6; margin:0 0 10px; padding:8px; background:var(--bg-secondary, rgba(128,128,128,0.08)); border-radius:6px;">
              💡 <strong>아이폰(iOS 18.1+, 애플 인텔리전스 지원 기종)이라면</strong> Safari에서 이 앱을 열어
              요약하고 싶은 텍스트를 길게 눌러 선택한 뒤 "요약"을 선택해도 됩니다 — 기기 안에서만 처리되고
              어디로도 전송되지 않아 고객 정보가 섞여 있어도 이 문제에서 자유롭습니다(단, 홈 화면에 설치한
              앱 아이콘이 아니라 Safari 탭으로 열었을 때만 이 메뉴가 뜹니다). 삼성 갤럭시 AI는 삼성 자체
              앱에서만 지원되어 이 앱 안에서는 동일한 방법을 쓸 수 없습니다.
            </p>
            <p style="font-size:12px; color:var(--text-muted); line-height:1.6; margin:0 0 8px;">
              "AI 요약"과 PPT 보고서 생성에는 본인의 Gemini API 키가 필요합니다. 아래 순서대로 하면
              1분 안에 무료로 발급받을 수 있습니다.
            </p>
            <ol style="font-size:12px; color:var(--text-muted); line-height:1.8; margin:0 0 8px; padding-left:18px;">
              <li><a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio</a> 링크 클릭 (구글 계정 로그인 필요 - 위 안내대로 <strong>회사 명의 계정 사용을 권장</strong>)</li>
              <li>화면의 <strong>"Create API key"</strong>(API 키 만들기) 버튼 클릭</li>
              <li>프로젝트를 선택하라고 나오면, 새로 만들지 않고 <strong>기본으로 표시되는 프로젝트를 그대로 선택</strong>해도 됩니다</li>
              <li>생성된 키를 복사해 이 창으로 돌아와 아래 입력칸에 붙여넣고 "저장" 클릭</li>
            </ol>
            <p style="font-size:12px; color:var(--text-muted); line-height:1.6; margin:0 0 8px;">
              무료 사용량 범위 안에서는 신용카드 등록 없이 바로 사용할 수 있습니다(사용량이 아주 많아지는
              경우에만 Google이 결제를 요구합니다).<br>
              입력한 키는 <strong>이 브라우저에만</strong> 저장되며, JSON 백업/팀 공유 파일에는 절대
              포함되지 않습니다. 키는 비밀번호처럼 <strong>다른 사람과 공유하지 마세요</strong>.
            </p>
          </div>
          <div class="field-group">
            <label class="field-label">Gemini API 키</label>
            <input type="password" id="gemini-key-input" value="${escapeHtml(geminiApiKey)}" placeholder="발급받은 키를 붙여넣으세요">
          </div>
          <div class="field-group">
            <label class="field-label">모델명</label>
            <input type="text" id="gemini-model-input" value="${escapeHtml(geminiModel)}" placeholder="${escapeHtml(GEMINI_DEFAULT_MODEL)}">
            <p style="font-size:11px; color:var(--text-muted); line-height:1.6; margin:4px 0 0;">
              기본값은 ${escapeHtml(GEMINI_DEFAULT_MODEL)}입니다. Google이 이 모델을 단종하면(응답 시
              404 오류) 여기서 다른 모델명(예: gemini-flash-latest)으로 바꿔주세요.
            </p>
          </div>
        </div>

        <div class="field-group notes-section">
          <label class="field-label">가명 처리 대상 (고객사명 / 담당자명)</label>
          <p style="font-size:11px; color:var(--text-muted); line-height:1.6; margin:2px 0 8px;">
            여기 등록한 이름은 PPT 보고서를 AI로 구조화할 때 선택된 AI 공급자로 보내기 전에
            자동으로 [고객사A]/[담당자A] 같은 가명으로 바뀌고, 결과를 받으면 다시 원래 이름으로
            복원됩니다. 이 목록 자체는 이 브라우저에만 저장되고 절대 AI 공급자로 전송되지 않습니다.
          </p>
          <div class="type-manage-list" id="anonymize-term-list">
            ${renderAnonymizeList()}
          </div>
          <div class="field-row" style="margin-top:10px;">
            <input type="text" id="anonymize-term-input" placeholder="예: 세종네트웍스, 홍길동" style="flex:1;">
            <select id="anonymize-term-type" style="width:110px;">
              <option value="company">고객사</option>
              <option value="person">담당자</option>
            </select>
            <button type="button" class="btn-primary btn-sm" id="anonymize-term-add-btn">추가</button>
          </div>
        </div>

        <div class="modal-actions">
          <div></div>
          <div class="modal-actions-right">
            <button type="button" class="btn-secondary" id="ai-key-cancel">취소</button>
            <button type="button" class="btn-primary" id="ai-key-save">저장</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    overlay.onclick = (e) => { if (e.target === overlay) closeModal(overlay); };
    overlay.querySelector('#ai-key-cancel').onclick = () => closeModal(overlay);

    // 공급자 토글 - 저장 전까지는 순수 UI 상태(selectedProvider)만 바꾸고,
    // 실제 전역 aiProvider는 "저장" 클릭 시에만 반영한다(취소하면 그대로 유지).
    let selectedProvider = aiProvider;
    const providerBtns = overlay.querySelectorAll('.ai-provider-btn');
    const ondeviceSection = overlay.querySelector('#ai-provider-ondevice-section');
    const ollamaSection = overlay.querySelector('#ai-provider-ollama-section');
    const geminiSection = overlay.querySelector('#ai-provider-gemini-section');
    function applyProviderUI() {
      providerBtns.forEach(b => {
        const active = b.dataset.provider === selectedProvider;
        b.classList.toggle('btn-primary', active);
        b.classList.toggle('btn-secondary', !active);
      });
      ondeviceSection.style.display = selectedProvider === 'ondevice' ? '' : 'none';
      ollamaSection.style.display = selectedProvider === 'ollama' ? '' : 'none';
      geminiSection.style.display = selectedProvider === 'gemini' ? '' : 'none';
    }
    applyProviderUI();
    providerBtns.forEach(b => {
      b.onclick = () => { selectedProvider = b.dataset.provider; applyProviderUI(); };
    });

    // "지원 확인 / 모델 준비" - 이 브라우저/PC가 온디바이스 AI를 실제로 쓸 수
    // 있는지 확인하고, 아직 모델을 안 받았다면(downloadable) 여기서 명시적으로
    // 다운로드를 트리거해 진행률을 보여준다("AI 요약" 버튼을 눌렀을 때 설명 없이
    // 수 분간 멈춰있는 것처럼 보이는 걸 피하기 위함).
    overlay.querySelector('#ondevice-test-btn').onclick = async () => {
      const resultEl = overlay.querySelector('#ondevice-test-result');
      resultEl.style.color = 'var(--text-muted)';
      resultEl.textContent = '확인 중...';
      const availability = await onDeviceAvailability();
      if (availability === 'unsupported') {
        resultEl.style.color = 'var(--danger-color, #c62828)';
        resultEl.textContent = '✗ 이 브라우저는 온디바이스 AI를 지원하지 않습니다(최신 Chrome 데스크톱 버전 필요).';
        return;
      }
      if (availability === 'unavailable') {
        resultEl.style.color = 'var(--danger-color, #c62828)';
        resultEl.textContent = '✗ 이 PC는 온디바이스 AI를 실행할 수 없습니다(저장공간/하드웨어 요구사항 미충족).';
        return;
      }
      if (availability === 'available') {
        resultEl.style.color = 'var(--success-color, #2e7d32)';
        resultEl.textContent = '✓ 사용 준비 완료 - 바로 사용할 수 있습니다.';
        return;
      }
      // 'downloadable' | 'downloading' - 여기서 실제로 받아본다.
      resultEl.style.color = 'var(--text-muted)';
      resultEl.textContent = '모델을 받는 중... 0%';
      try {
        const LM = getOnDeviceLanguageModel();
        const session = await LM.create({
          monitor(m) {
            m.addEventListener('downloadprogress', (ev) => {
              resultEl.textContent = `모델을 받는 중... ${Math.round((ev.loaded || 0) * 100)}%`;
            });
          }
        });
        try { session.destroy(); } catch (_) { /* 확인용 세션이라 즉시 폐기해도 무방 */ }
        resultEl.style.color = 'var(--success-color, #2e7d32)';
        resultEl.textContent = '✓ 모델 다운로드 완료 - 바로 사용할 수 있습니다.';
      } catch (e) {
        resultEl.style.color = 'var(--danger-color, #c62828)';
        resultEl.textContent = `✗ 모델 준비 실패 - ${(e && e.message) || e}`;
      }
    };

    // "연결 테스트" - Ollama의 /api/tags(설치된 모델 목록 조회, 요청 본문 없음)를
    // 호출해본다. 이 호출이 성공하면 서버 주소가 맞고 CORS도 열려있다는 뜻이라
    // 사용자가 모델명을 잘못 적었을 가능성만 남는다 - 그래서 설치된 모델
    // 목록도 함께 보여주고, 지금 입력칸에 적힌 모델명이 그 목록에 실제로
    // 있는지까지 바로 대조해서 알려준다(아직 저장 전인 입력값을 그대로
    // 테스트하므로, checkOllamaHealth()의 캐시된 전역 설정과는 별도로 여기서
    // 직접 조회한다).
    overlay.querySelector('#ollama-test-btn').onclick = async () => {
      const resultEl = overlay.querySelector('#ollama-test-result');
      const endpointVal = overlay.querySelector('#ollama-endpoint-input').value.trim() || OLLAMA_DEFAULT_ENDPOINT;
      const modelVal = overlay.querySelector('#ollama-model-input').value.trim() || OLLAMA_DEFAULT_MODEL;
      resultEl.style.color = 'var(--text-muted)';
      resultEl.textContent = '연결 확인 중...';
      try {
        const res = await fetch(`${endpointVal.replace(/\/+$/, '')}/api/tags`);
        if (!res.ok) throw new Error(`상태 코드 ${res.status}`);
        const data = await res.json();
        const models = Array.isArray(data.models) ? data.models.map(m => m.name || m.model).filter(Boolean) : [];
        const modelFound = models.some(m => m === modelVal || m.startsWith(`${modelVal}:`));
        if (!models.length) {
          resultEl.style.color = 'var(--danger-color, #c62828)';
          resultEl.textContent = '✓ 연결은 됐지만 설치된 모델이 없습니다. "ollama pull <모델명>"으로 먼저 받아주세요.';
        } else if (!modelFound) {
          resultEl.style.color = 'var(--danger-color, #c62828)';
          resultEl.textContent = `⚠ 연결은 됐지만 입력한 모델("${modelVal}")은 설치되어 있지 않습니다. 설치된 모델: ${models.join(', ')}`;
        } else {
          resultEl.style.color = 'var(--success-color, #2e7d32)';
          resultEl.textContent = `✓ 연결 성공 - "${modelVal}" 모델 확인됨 (설치된 모델: ${models.join(', ')})`;
        }
      } catch (e) {
        resultEl.style.color = 'var(--danger-color, #c62828)';
        resultEl.textContent = `✗ 연결 실패 - Ollama 실행 여부, 서버 주소, OLLAMA_ORIGINS 설정을 확인해주세요. (${(e && e.message) || e})`;
      }
    };

    overlay.querySelector('#ai-key-save').onclick = async () => {
      // 프라이버시 전용 모드에서는 Ollama/Gemini 입력칸 자체가 숨겨져 있고
      // selectedProvider도 항상 'ondevice'다 - 굳이 그 hidden 칸들의 값을 읽어
      // 저장하지 않는다(어차피 빈 기본값뿐이라 해가 되진 않지만, 같은 origin을
      // 공유하는 다른 페이지의 설정을 의미 없이 덮어쓸 이유가 없다).
      if (!isPrivacyLocked) {
        const endpointVal = overlay.querySelector('#ollama-endpoint-input').value.trim();
        const modelVal = overlay.querySelector('#ollama-model-input').value.trim();
        ollamaEndpoint = endpointVal || OLLAMA_DEFAULT_ENDPOINT;
        ollamaModel = modelVal || OLLAMA_DEFAULT_MODEL;

        const geminiKeyVal = overlay.querySelector('#gemini-key-input').value.trim();
        const geminiModelVal = overlay.querySelector('#gemini-model-input').value.trim();
        geminiApiKey = geminiKeyVal;
        geminiModel = geminiModelVal || GEMINI_DEFAULT_MODEL;
      }

      aiProvider = selectedProvider;

      if (isPrivacyLocked) {
        await saveAiProviderConfig();
      } else {
        await Promise.all([saveOllamaConfig(), saveGeminiApiKey(), saveAiProviderConfig()]);
      }
      closeModal(overlay);
      showToast('AI 설정이 저장되었습니다.');
      // 설정이 바뀌었으니 다음 모달을 열자마자 최신 상태로 보이도록, 60초
      // 캐시를 기다리지 않고 즉시 강제로 다시 확인해 캐시를 갱신해둔다.
      checkOllamaHealth(true);
      render();
    };

    // 가명 처리 목록은 서버 설정과 달리 "저장" 버튼을 기다리지 않고, 추가/삭제
    // 즉시 저장한다(목록이 늘어날 텐데 "저장 안 누르고 닫아서 날아감"을 막기 위함).
    const bindAnonymizeListEvents = () => {
      overlay.querySelectorAll('.del-anonymize-term-btn').forEach(btn => {
        btn.onclick = async () => {
          const idx = parseInt(btn.dataset.index, 10);
          const removed = anonymizeTerms[idx];
          anonymizeTerms = anonymizeTerms.filter((_, i) => i !== idx);
          await saveAnonymizeTerms();
          overlay.querySelector('#anonymize-term-list').innerHTML = renderAnonymizeList();
          bindAnonymizeListEvents();
          if (removed) showToast(`"${removed.term}"이(가) 목록에서 삭제되었습니다.`);
        };
      });
    };
    bindAnonymizeListEvents();

    overlay.querySelector('#anonymize-term-add-btn').onclick = async () => {
      const input = overlay.querySelector('#anonymize-term-input');
      const typeSelect = overlay.querySelector('#anonymize-term-type');
      const term = input.value.trim();
      if (!term) return;
      if (anonymizeTerms.some(t => t.term === term)) {
        showToast('이미 등록된 이름입니다.');
        return;
      }
      anonymizeTerms.push({ term, type: typeSelect.value });
      await saveAnonymizeTerms();
      input.value = '';
      overlay.querySelector('#anonymize-term-list').innerHTML = renderAnonymizeList();
      bindAnonymizeListEvents();
      showToast(`"${term}"이(가) 가명 처리 대상으로 추가되었습니다.`);
    };
  }
