'use strict';
/**
 * Isolated-world universal bridge between page-hook.js (MAIN world) and background.js (Service Worker).
 * Cleanly detaches old listeners when re-injected after hot-reload (zero page refresh required).
 */
(() => {
  if (typeof window.__adopsContentCleanup === 'function') {
    try { window.__adopsContentCleanup(); } catch {}
  }

  let seq = 0;
  const inflight = new Map();

  function bridgeMainCall(reqEvent, resEvent, payload, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
      const reqId = `adops_${Date.now()}_${++seq}`;
      const timer = setTimeout(() => {
        inflight.delete(reqId);
        reject(new Error(`页面桥接超时 (${reqEvent})`));
      }, timeoutMs);
      inflight.set(reqId, { resolve, timer });
      window.dispatchEvent(new CustomEvent(reqEvent, { detail: { reqId, ...payload } }));
    });
  }

  function makeResponseHandler() {
    return ev => {
      const detail = ev.detail || {};
      const entry = inflight.get(detail.reqId);
      if (!entry) return;
      inflight.delete(detail.reqId);
      clearTimeout(entry.timer);
      entry.resolve(detail);
    };
  }

  const onFetchRes = makeResponseHandler();
  const onNetListRes = makeResponseHandler();
  const onNetReadRes = makeResponseHandler();

  window.addEventListener('__adops_fetch_res_v3__', onFetchRes);
  window.addEventListener('__adops_net_list_res_v3__', onNetListRes);
  window.addEventListener('__adops_net_read_res_v3__', onNetReadRes);

  function extractTablesMarkdown(maxTables = 4, maxRowsPerTable = 25) {
    const tables = [];
    const domTables = [...document.querySelectorAll('table')];
    for (const tbl of domTables) {
      if (tables.length >= maxTables) break;
      const rect = tbl.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      const rows = [...tbl.querySelectorAll('tr')]
        .map(tr => [...tr.querySelectorAll('th, td')].map(cell => (cell.innerText || '').replace(/\s+/g, ' ').trim()))
        .filter(cells => cells.some(Boolean));
      if (rows.length < 2) continue;
      const colCount = Math.min(12, Math.max(...rows.map(r => r.length)));
      if (colCount < 2) continue;
      const head = rows[0].slice(0, colCount).map(c => c || '-');
      const body = rows.slice(1, 1 + maxRowsPerTable).map(r => {
        const padded = [];
        for (let i = 0; i < colCount; i++) padded.push((r[i] || '').replace(/\|/g, '/'));
        return padded;
      });
      const md = [
        `| ${head.map(h => h.replace(/\|/g, '/')).join(' | ')} |`,
        `| ${head.map(() => '---').join(' | ')} |`,
        ...body.map(r => `| ${r.join(' | ')} |`),
      ].join('\n');
      tables.push(rows.length - 1 > maxRowsPerTable ? `${md}\n（该表共 ${rows.length - 1} 行，仅展示前 ${maxRowsPerTable} 行）` : md);
    }
    return tables;
  }

  function extractCleanPageContent(maxChars = 5000) {
    const cap = Math.min(12000, Math.max(800, Number(maxChars) || 5000));
    const tables = extractTablesMarkdown(4, 25);
    const rawLines = String(document.body?.innerText || '')
      .split('\n')
      .map(s => s.trim())
      .filter(Boolean);

    // Deduplicate adjacent identical lines and collapse noisy UI ticks
    const cleanLines = [];
    for (const line of rawLines) {
      if (cleanLines.length > 0 && cleanLines[cleanLines.length - 1] === line) continue;
      cleanLines.push(line);
    }
    const text = cleanLines.join('\n');
    const clippedText = text.length > cap ? `${text.slice(0, cap)}\n…（正文共 ${text.length} 字，已截取前 ${cap} 字）` : text;
    return {
      url: location.href,
      title: document.title || '',
      tables,
      text: clippedText,
    };
  }

  function onRuntimeMessage(msg, _sender, sendResponse) {
    if (!msg || typeof msg !== 'object') return false;
    if (msg.type === 'PING_CONTENT') {
      sendResponse({ ok: true, contentVersion: 3, url: location.href, title: document.title || '' });
      return false;
    }
    if (msg.type === 'INSPECT_NETWORK') {
      bridgeMainCall('__adops_net_list_req_v3__', '__adops_net_list_res_v3__', { keyword: msg.keyword || '' }, 5000)
        .then(res => sendResponse(res))
        .catch(err => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    if (msg.type === 'READ_NETWORK_ENTRY') {
      bridgeMainCall('__adops_net_read_req_v3__', '__adops_net_read_res_v3__', { entryId: msg.entryId }, 5000)
        .then(res => sendResponse(res))
        .catch(err => sendResponse({ ok: false, error: err.message }));
      return true;
    }
    if (msg.type === 'PAGE_FETCH_GET' || msg.type === 'PAGE_FETCH_READONLY') {
      bridgeMainCall(
        '__adops_fetch_req_v3__',
        '__adops_fetch_res_v3__',
        {
          method: msg.method || 'GET',
          pathWithQuery: msg.pathWithQuery,
          body: msg.body ?? null,
        },
        msg.timeoutMs || 10000
      )
        .then(res => sendResponse(res))
        .catch(err => sendResponse({ ok: false, status: 0, error: err.message }));
      return true;
    }
    if (msg.type === 'READ_PAGE') {
      try {
        sendResponse({ ok: true, ...extractCleanPageContent(msg.maxChars) });
      } catch (err) {
        sendResponse({ ok: false, error: err.message });
      }
      return false;
    }
    return false;
  }

  chrome.runtime.onMessage.addListener(onRuntimeMessage);

  window.__adopsContentCleanup = () => {
    window.removeEventListener('__adops_fetch_res_v3__', onFetchRes);
    window.removeEventListener('__adops_net_list_res_v3__', onNetListRes);
    window.removeEventListener('__adops_net_read_res_v3__', onNetReadRes);
    try { chrome.runtime.onMessage.removeListener(onRuntimeMessage); } catch {}
    for (const [, entry] of inflight) clearTimeout(entry.timer);
    inflight.clear();
  };
})();
