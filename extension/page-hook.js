'use strict';
/**
 * Universal MAIN-world passive JSON network ring buffer (including POST request bodies)
 * & strict read-only GET / safe-query-POST runner.
 * Zero hardcoded platform URL whitelists — works on LocalAds, Qianchuan, Xiaohongshu Juguang,
 * Tencent Ads, Douyin Laike, or any user-authorized ad platform.
 * Versioned (__adopsHookVersion = 3) so live hot-reloads seamlessly upgrade open tabs with zero refresh.
 */
(function installAdOpsPageHook() {
  if (window.__adopsHookVersion === 5) return;
  if (typeof window.__adopsPageHookCleanup === 'function') {
    try { window.__adopsPageHookCleanup(); } catch {}
  }
  window.__adopsHookVersion = 5;

  const MAX_ENTRIES = 50;
  const MAX_RAW_CHARS = 512_000;
  const MAX_REQ_BODY_CHARS = 4096;
  const MAX_POST_BODY_CHARS = 16384;
  const NOISE_RE = /(?:mon\.|mcs\.|slardar|telemetry|beacon|analytics|sentry|tea\/|\/log\/|\/collect\b|abtest|tccConfig|platformNotice|getNewNotification|\.(?:js|css|png|jpe?g|webp|svg|woff2?|gif|ico|map)(?:\?|$))/i;
  const SIGN_PARAMS = new Set(['msToken', 'a_bogus', 'X-Bogus', '_signature', 'verifyFp', 'fp']);

  const WRITE_VERBS = new Set([
    'create', 'add', 'new', 'insert', 'update', 'edit', 'modify', 'change', 'patch',
    'set', 'put', 'save', 'submit', 'delete', 'del', 'remove', 'drop', 'archive',
    'pause', 'stop', 'start', 'resume', 'enable', 'disable', 'open', 'close', 'toggle',
    'switch', 'cancel', 'revoke', 'approve', 'reject', 'publish', 'commit', 'apply',
    'exec', 'execute', 'trigger', 'send', 'charge', 'pay', 'recharge', 'refund',
    'transfer', 'bind', 'unbind', 'grant', 'copy', 'clone', 'upload', 'write',
    'mutate', 'operate', 'adjust', 'reset', 'clear', 'sync', 'boost', 'raise',
  ]);
  const QUERY_PREFIXES = new Set([
    'get', 'list', 'query', 'search', 'find', 'fetch', 'read', 'stat', 'stats',
    'count', 'check', 'describe', 'detail', 'details', 'summary', 'overview',
    'report', 'metrics', 'info', 'mget', 'lookup', 'inspect', 'load', 'pull',
    'rank', 'trend', 'funnel', 'analysis', 'board', 'liveboard', 'cockpit', 'monitor',
  ]);
  const QUERY_SUFFIXES = new Set([
    'query', 'list', 'info', 'detail', 'details', 'stats', 'stat', 'metrics',
    'overview', 'summary', 'report', 'count', 'status', 'config', 'data',
    'board', 'trend', 'log', 'logs', 'funnel', 'rank',
  ]);

  function splitSegmentWords(seg) {
    return String(seg || '')
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
  }

  function isReadonlyRequestAllowed(method, pathWithQuery) {
    const m = String(method || 'GET').toUpperCase();
    const target = String(pathWithQuery || '').trim();
    if (!target.startsWith('/') || target.startsWith('//') || /[\r\n\t\s]/.test(target.split('?')[0]) || /^\/?(?:https?:|javascript:|data:)/i.test(target) || target.length > 2000) {
      return { ok: false, error: '仅允许同源相对路径（严禁跨域或非 HTTP 协议）' };
    }
    if (m === 'GET') return { ok: true, method: 'GET', path: target };
    if (m !== 'POST') return { ok: false, error: `仅允许只读 GET 或查询类 POST，拒绝 ${m}` };

    const pathname = target.split('?')[0].replace(/\/+$/, '');
    const segs = pathname.split('/').filter(Boolean);
    if (segs.length === 0) return { ok: false, error: 'POST 查询路径无效' };
    if (segs.some(s => /^(?:action|actions|write|mutate|mutation|operate|command)$/i.test(s))) {
      return { ok: false, error: `拒绝含写操作路径段的 POST: ${pathname}` };
    }
    const lastSeg = segs[segs.length - 1];
    const words = splitSegmentWords(lastSeg);
    if (words.length === 0) return { ok: false, error: 'POST 查询路径无效' };

    const first = words[0];
    const second = words[1] || '';
    const last = words[words.length - 1];
    const prevLast = words.length >= 2 ? words[words.length - 2] : '';

    if (WRITE_VERBS.has(first)) {
      return { ok: false, error: `只读安全护栏拦截写动词 POST: ${lastSeg}` };
    }
    if (first === 'batch' && WRITE_VERBS.has(second)) {
      return { ok: false, error: `只读安全护栏拦截批量写操作 POST: ${lastSeg}` };
    }
    const hasQueryStart = QUERY_PREFIXES.has(first) || (first === 'batch' && QUERY_PREFIXES.has(second));
    const hasQueryEnd = QUERY_SUFFIXES.has(last) || (/^v\d+$/.test(last) && QUERY_SUFFIXES.has(prevLast));
    const inReadonlyAnalysisScope = segs.some(s => s === 'analysis' || s === 'insight') && !words.some(w => WRITE_VERBS.has(w));
    if (!hasQueryStart && !hasQueryEnd && !inReadonlyAnalysisScope) {
      return { ok: false, error: `POST 路径不符合只读查询命名白名单: ${lastSeg}` };
    }
    return { ok: true, method: 'POST', path: target };
  }

  let seq = 0;
  const ring = Array.isArray(window.__adopsNetRing) ? window.__adopsNetRing : [];
  window.__adopsNetRing = ring;

  function looksLikeJson(txt) {
    if (!txt || txt.length > MAX_RAW_CHARS) return false;
    const s = txt.trimStart();
    return s.startsWith('{') || s.startsWith('[');
  }

  function sanitizeReqBody(rawBody) {
    if (rawBody === null || rawBody === undefined) return '';
    let str = '';
    if (typeof rawBody === 'string') {
      str = rawBody;
    } else if (rawBody instanceof URLSearchParams) {
      str = rawBody.toString();
    } else if (typeof rawBody === 'object' && !(rawBody instanceof FormData) && !(rawBody instanceof Blob) && !(rawBody instanceof ArrayBuffer)) {
      try { str = JSON.stringify(rawBody); } catch { str = ''; }
    }
    if (!str) return '';
    const clipped = str.length > MAX_REQ_BODY_CHARS ? str.slice(0, MAX_REQ_BODY_CHARS) : str;
    return clipped.replace(/("(?:password|passwd|secret|token|cookie)"\s*:\s*)"[^"]*"/gi, '$1"[REDACTED]"');
  }

  function extractTopKeys(rawText) {
    try {
      const safe = rawText.replace(/(:\s*)(\d{16,20})(?=\s*[,}\]])/g, '$1"$2"');
      const obj = JSON.parse(safe);
      if (Array.isArray(obj)) return [`Array(${obj.length})`];
      if (obj && typeof obj === 'object') {
        const keys = Object.keys(obj).slice(0, 8);
        if (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)) {
          const dataKeys = Object.keys(obj.data).slice(0, 8);
          return [...keys, ...dataKeys.map(k => `data.${k}`)];
        }
        return keys;
      }
    } catch {}
    return [];
  }

  function recordNetwork(method, rawUrl, status, rawText, reqBody = '') {
    try {
      if (!rawUrl || !looksLikeJson(rawText)) return;
      const u = new URL(rawUrl, location.origin);
      if (u.protocol !== 'https:' && u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return;
      if (NOISE_RE.test(u.href)) return;

      const queryKeys = [...new Set([...u.searchParams.keys()].filter(k => !SIGN_PARAMS.has(k)))];
      const cleanParams = new URLSearchParams();
      for (const [k, v] of u.searchParams.entries()) {
        if (!SIGN_PARAMS.has(k)) cleanParams.append(k, v);
      }
      const cleanPath = cleanParams.toString() ? `${u.pathname}?${cleanParams.toString()}` : u.pathname;
      const cleanReqBody = sanitizeReqBody(reqBody);

      const entry = {
        entryId: `net_${++seq}`,
        method: String(method || 'GET').toUpperCase(),
        host: u.host,
        pathname: u.pathname,
        cleanPath: cleanPath.slice(0, 400),
        queryKeys,
        reqBodyPreview: cleanReqBody ? cleanReqBody.slice(0, 300) : '',
        reqBody: cleanReqBody,
        status: Number(status || 200),
        size: rawText.length,
        topKeys: extractTopKeys(rawText),
        ts: Date.now(),
        rawText,
      };
      ring.push(entry);
      if (ring.length > MAX_ENTRIES) ring.shift();
    } catch {}
  }

  // Passive tap on window.fetch (never double-wrap original)
  if (!window.__adopsOrigFetch && typeof window.fetch === 'function') {
    window.__adopsOrigFetch = window.fetch;
  }
  const origFetch = window.__adopsOrigFetch;
  if (typeof origFetch === 'function') {
    window.fetch = function adopsHookedFetch(input, init) {
      const reqUrl = typeof input === 'string' ? input : (input && typeof input.url === 'string' ? input.url : '');
      const method = (init && init.method) || (input && typeof input === 'object' && input.method) || 'GET';
      const reqBody = (init && init.body !== undefined) ? init.body : '';
      const promise = origFetch.apply(this, arguments);
      if (reqUrl && !NOISE_RE.test(reqUrl)) {
        promise.then(res => {
          try {
            if (!res || !res.ok) return;
            const ct = String(res.headers?.get?.('content-type') || '').toLowerCase();
            if (ct && !ct.includes('json') && !ct.includes('text/plain') && !ct.includes('javascript')) return;
            res.clone().text().then(txt => recordNetwork(method, res.url || reqUrl, res.status, txt, reqBody)).catch(() => {});
          } catch {}
        }).catch(() => {});
      }
      return promise;
    };
  }

  // Passive tap on XMLHttpRequest (never double-wrap originals)
  if (!window.__adopsOrigXhrOpen) {
    window.__adopsOrigXhrOpen = XMLHttpRequest.prototype.open;
    window.__adopsOrigXhrSend = XMLHttpRequest.prototype.send;
  }
  const origOpen = window.__adopsOrigXhrOpen;
  const origSend = window.__adopsOrigXhrSend;
  XMLHttpRequest.prototype.open = function adopsHookedOpen(method, url) {
    this.__adopsMethod = String(method || 'GET').toUpperCase();
    this.__adopsUrl = typeof url === 'string' ? url : String(url || '');
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function adopsHookedSend(body) {
    const url = this.__adopsUrl || '';
    const method = this.__adopsMethod || 'GET';
    const reqBody = body;
    if (url && !NOISE_RE.test(url)) {
      this.addEventListener('load', function onAdopsLoad() {
        try {
          if (this.status >= 200 && this.status < 300 && (this.responseType === '' || this.responseType === 'text')) {
            recordNetwork(method, this.responseURL || url, this.status, this.responseText, reqBody);
          }
        } catch {}
      }, { once: true });
    }
    return origSend.apply(this, arguments);
  };

  // Query recent recorded network entries (metadata + compact reqBody preview)
  function onNetListReq(ev) {
    const { reqId, keyword = '' } = ev.detail || {};
    if (!reqId) return;
    const kw = String(keyword || '').trim().toLowerCase();
    const list = ring
      .filter(e => !kw
        || e.cleanPath.toLowerCase().includes(kw)
        || (e.reqBodyPreview || '').toLowerCase().includes(kw)
        || e.topKeys.some(k => k.toLowerCase().includes(kw)))
      .slice(-30)
      .reverse()
      .map(({ rawText: _omit, reqBody: _omitBody, ...meta }) => meta);
    window.dispatchEvent(new CustomEvent('__adops_net_list_res_v3__', {
      detail: { reqId, ok: true, totalBuffered: ring.length, entries: list },
    }));
  }

  // Read one recorded network entry's raw JSON text + full request body
  function onNetReadReq(ev) {
    const { reqId, entryId } = ev.detail || {};
    if (!reqId) return;
    const found = ring.find(e => e.entryId === entryId);
    if (!found) {
      window.dispatchEvent(new CustomEvent('__adops_net_read_res_v3__', {
        detail: { reqId, ok: false, error: `未找到网络记录 ${entryId}（可能已被新请求滚出缓冲）` },
      }));
      return;
    }
    const { rawText, ...meta } = found;
    window.dispatchEvent(new CustomEvent('__adops_net_read_res_v3__', {
      detail: { reqId, ok: true, meta, rawText },
    }));
  }

  // Strictly read-only same-origin GET or safe-query POST fetch (inherits page cookies & signing pipeline)
  async function onFetchReq(ev) {
    const { reqId, method = 'GET', pathWithQuery, body = null } = ev.detail || {};
    if (!reqId) return;
    const reply = payload => {
      window.dispatchEvent(new CustomEvent('__adops_fetch_res_v3__', { detail: { reqId, ...payload } }));
    };
    try {
      const check = isReadonlyRequestAllowed(method, pathWithQuery);
      if (!check.ok) {
        reply({ ok: false, status: 0, error: check.error });
        return;
      }
      const init = {
        method: check.method,
        credentials: 'include',
        headers: { accept: 'application/json, text/plain, */*' },
      };
      if (check.method === 'POST') {
        const bodyStr = typeof body === 'string' ? body : JSON.stringify(body ?? {});
        if (bodyStr.length > MAX_POST_BODY_CHARS) {
          reply({ ok: false, status: 0, error: `POST 查询体超过 ${MAX_POST_BODY_CHARS} 字符上限` });
          return;
        }
        init.headers['content-type'] = 'application/json';
        init.body = bodyStr;
      }
      // Use hooked window.fetch so page-level ByteDance signing/msToken wrappers still run automatically
      const res = await window.fetch(check.path, init);
      const text = await res.text();
      reply({ ok: res.ok, status: res.status, text });
    } catch (err) {
      reply({ ok: false, status: 0, error: err?.message || String(err) });
    }
  }

  window.addEventListener('__adops_net_list_req_v3__', onNetListReq);
  window.addEventListener('__adops_net_read_req_v3__', onNetReadReq);
  window.addEventListener('__adops_fetch_req_v3__', onFetchReq);

  window.__adopsPageHookCleanup = () => {
    window.removeEventListener('__adops_net_list_req_v3__', onNetListReq);
    window.removeEventListener('__adops_net_read_req_v3__', onNetReadReq);
    window.removeEventListener('__adops_fetch_req_v3__', onFetchReq);
  };
})();
