#!/usr/bin/env node
'use strict';
/**
 * Real Google Chrome / Edge MV3 E2E test for AdOps Copilot Side Panel (cross-platform: macOS / Windows / Linux).
 * Starts a local mock OpenAI-compatible SSE server with Tool Calling, loads the unpacked extension
 * into an isolated browser profile, and verifies pure chat streaming, tool traces, GFM tables,
 * per-account patrol modal, memory/recipes modal, dark mode, and 0 uncaught JS exceptions.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const extDir = path.join(rootDir, 'extension');

function findChromeBinary() {
  if (process.env.CHROME_BIN && fs.existsSync(process.env.CHROME_BIN)) return process.env.CHROME_BIN;
  const candidates = process.platform === 'darwin'
    ? [
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ]
    : process.platform === 'win32'
      ? [
        path.join(process.env['PROGRAMFILES'] || 'C:\\Program Files', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env['LOCALAPPDATA'] || '', 'Google\\Chrome\\Application\\chrome.exe'),
        path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft\\Edge\\Application\\msedge.exe'),
      ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  return candidates.find(p => p && fs.existsSync(p));
}

const chromeBin = findChromeBinary();
assert.ok(chromeBin, 'Google Chrome or Microsoft Edge binary not found (set CHROME_BIN env to override)');

const sleep = ms => new Promise(r => setTimeout(r, ms));
function getFreePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

async function waitFor(fn, label, timeoutMs = 15000, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < deadline) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastErr = e;
    }
    await sleep(intervalMs);
  }
  throw new Error(`Timed out waiting for ${label}${lastErr ? `: ${lastErr.message}` : ''}`);
}

function createCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let seq = 0;
    const pending = new Map();
    const exceptions = [];
    ws.onopen = () => resolve({
      send(method, params = {}) {
        return new Promise((res, rej) => {
          const id = ++seq;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params }));
        });
      },
      async eval(expression) {
        const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r?.exceptionDetails) {
          throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'JS eval error');
        }
        return r?.result?.value;
      },
      exceptions,
      close() { try { ws.close(); } catch {} },
    });
    ws.onmessage = ev => {
      const m = JSON.parse(String(ev.data));
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        if (m.error) rej(new Error(m.error.message));
        else res(m.result);
      } else if (m.method === 'Runtime.exceptionThrown') {
        exceptions.push(m.params?.exceptionDetails?.exception?.description || m.params?.exceptionDetails?.text || 'exception');
      }
    };
    ws.onerror = reject;
  });
}

let llmCalls = 0;
const mockLlmServer = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
  if (req.method === 'GET' && (req.url || '').endsWith('/models')) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ object: 'list', data: [{ id: 'adops-mock-v1', name: 'AdOps Mock v1' }] }));
    return;
  }
  let raw = '';
  req.on('data', c => { raw += c; });
  req.on('end', () => {
    const body = JSON.parse(raw || '{}');
    if (body.max_tokens === 16) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }] }));
      return;
    }
    llmCalls++;
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
    const send = obj => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    const hasToolReply = Array.isArray(body.messages) && body.messages.some(m => m.role === 'tool');

    if (!hasToolReply) {
      send({
        choices: [{
          delta: {
            tool_calls: [
              { index: 0, id: 'call_tabs', type: 'function', function: { name: 'list_ad_tabs', arguments: '{}' } },
              { index: 1, id: 'call_mem', type: 'function', function: { name: 'save_memory', arguments: JSON.stringify({ scope: 'global', key: '晚场纪律', content: '20:00 后以盈利为主不盲目降价' }) } },
            ],
          },
          finish_reason: 'tool_calls',
        }],
      });
    } else {
      send({ choices: [{ delta: { content: '### 实时盘面速览\n\n| 户名 | 口径 | 消耗 | ROI |\n| --- | --- | ---: | ---: |\n' } }] });
      send({ choices: [{ delta: { content: '| 示例品牌户A | 直播全域 | ¥1,008 | **93.14** |\n| 示例品牌户A | 门店全域 | ¥580 | **250.98** |\n\n已记住 **晚场纪律**。' }, finish_reason: 'stop' }] });
    }
    res.write('data: [DONE]\n\n');
    res.end();
  });
});

await new Promise(r => mockLlmServer.listen(0, '127.0.0.1', r));
const mockLlmPort = mockLlmServer.address().port;

const port = await getFreePort();
const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), 'adops-ext-e2e-'));

const chrome = spawn(chromeBin, [
  `--remote-debugging-port=${port}`,
  `--user-data-dir=${tmpProfile}`,
  '--enable-unsafe-extension-debugging',
  '--no-first-run',
  '--no-default-browser-check',
  '--window-size=380,860',
  'about:blank',
], { stdio: 'ignore' });

let pageClient = null;
try {
  const ver = await waitFor(
    () => fetch(`http://127.0.0.1:${port}/json/version`).then(r => (r.ok ? r.json() : null)).catch(() => null),
    'Chrome CDP ready',
    15000
  );
  const browserClient = await createCdpClient(ver.webSocketDebuggerUrl);
  const loaded = await browserClient.send('Extensions.loadUnpacked', { path: extDir });
  browserClient.close();
  const extId = loaded?.id;
  assert.match(String(extId || ''), /^[a-z]{32}$/);

  await waitFor(async () => {
    const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json()).catch(() => []);
    return list.find(t => t.type === 'service_worker' && t.url === `chrome-extension://${extId}/background.js`);
  }, 'extension service worker ready', 15000);

  const extOrigin = `chrome-extension://${extId}`;
  const list = await fetch(`http://127.0.0.1:${port}/json/list`).then(r => r.json());
  const blankPage = list.find(t => t.type === 'page');
  pageClient = await createCdpClient(blankPage.webSocketDebuggerUrl);
  await pageClient.send('Runtime.enable');
  await pageClient.send('Page.enable');
  await pageClient.send('Page.navigate', { url: `${extOrigin}/sidepanel.html` });

  // 1. Empty state + setup banner
  await waitFor(async () => pageClient.eval(`!document.getElementById('empty-state')?.classList.contains('hidden') && !document.getElementById('setup-banner')?.classList.contains('hidden')`), 'empty state visible');

  // 2. Settings + API preset button + test connection + save
  await pageClient.eval(`document.getElementById('btn-settings').click()`);
  await waitFor(async () => pageClient.eval(`!document.getElementById('modal-settings').classList.contains('hidden')`), 'settings modal open');
  await pageClient.eval(`(() => {
    document.querySelector('[data-api-preset]')?.click();
    document.getElementById('set-base-url').value = 'http://127.0.0.1:${mockLlmPort}/v1';
    document.getElementById('set-api-key').value = 'sk-e2e-mock-key-123456';
    document.getElementById('set-model').value = 'adops-mock-v1';
    document.getElementById('set-reasoning-effort').value = 'medium';
    document.getElementById('btn-test-conn').click();
  })()`);
  await waitFor(async () => pageClient.eval(`(document.getElementById('test-result')?.textContent || '').includes('连接成功')`), 'connection test succeeded');
  await pageClient.eval(`document.getElementById('form-settings').requestSubmit()`);
  await waitFor(async () => pageClient.eval(`document.getElementById('modal-backdrop').classList.contains('hidden') && document.getElementById('effort-quick-select')?.value === 'medium'`), 'settings saved');

  // 3. Streaming chat + Tool Calling + Markdown table + Copy button
  await pageClient.eval(`(() => {
    document.getElementById('chat-input').value = '帮我看下各户实时情况并记住20点后不降价';
    document.getElementById('btn-send').click();
  })()`);
  await waitFor(async () => pageClient.eval(`(() => {
    const tbl = document.querySelector('.msg-row.assistant .md-table');
    const copy = document.querySelector('.msg-copy-btn');
    const txt = document.querySelector('.msg-row.assistant .msg-body')?.textContent || '';
    return Boolean(tbl && copy && txt.includes('93.14') && txt.includes('250.98') && document.getElementById('btn-send').textContent === '发送');
  })()`), 'streaming chat rendered');

  // 4. Memory & Recipes modal
  await pageClient.eval(`document.getElementById('btn-memory').click()`);
  await waitFor(async () => pageClient.eval(`(document.getElementById('memory-list')?.textContent || '').includes('晚场纪律')`), 'memory visible');
  await pageClient.eval(`document.getElementById('tab-mem-recipes').click()`);
  await waitFor(async () => pageClient.eval(`(document.getElementById('recipe-list')?.textContent || '').includes('localads.chengzijianzhan.cn')`), 'seed recipe visible');
  await pageClient.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await waitFor(async () => pageClient.eval(`document.getElementById('modal-backdrop').classList.contains('hidden')`), 'memory modal closed');

  // 5. Per-account Patrol modal + dark mode
  await pageClient.eval(`document.getElementById('btn-patrol-cfg').click()`);
  await waitFor(async () => pageClient.eval(`!document.getElementById('modal-patrol').classList.contains('hidden')`), 'patrol modal opens');
  await pageClient.eval(`window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
  await pageClient.eval(`document.getElementById('btn-theme').click()`);
  await waitFor(async () => pageClient.eval(`document.documentElement.dataset.theme === 'dark'`), 'dark theme enabled');

  assert.ok(llmCalls >= 2);
  assert.equal(pageClient.exceptions.length, 0, `Uncaught exceptions: ${JSON.stringify(pageClient.exceptions)}`);
  console.log(`ADOPS-COPILOT OPEN-SOURCE E2E PASSED: 5/5 flows green, ${llmCalls} SSE turns, 0 JS exceptions`);
} finally {
  pageClient?.close();
  mockLlmServer.close();
  if (chrome.exitCode === null) {
    chrome.kill('SIGTERM');
    await Promise.race([new Promise(r => chrome.once('exit', r)), sleep(2000).then(() => chrome.kill('SIGKILL'))]);
  }
  fs.rmSync(tmpProfile, { recursive: true, force: true });
}
