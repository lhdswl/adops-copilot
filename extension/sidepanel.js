'use strict';
import { renderMarkdown, escapeHtml } from './core/markdown-safe.js';

const $ = id => document.getElementById(id);

const state = {
  tabs: [],
  accounts: [],
  patrolSummary: '定时巡检：关',
  activeCandidate: null,
  messages: [],
  archives: [],
  recipes: {},
  memories: [],
  knowledge: { stats: null, catalog: [] },
  settings: {
    theme: 'light',
    baseUrl: '',
    model: '',
    reasoningEffort: '',
    hasApiKey: false,
    patrolMinutes: 0,
    patrolRules: {},
    notifyOnAlert: true,
    authorizedHosts: [],
  },
  runtime: { isStreaming: false, isPatrolling: false },
  availableModels: [],
  modelsFetchedForUrl: '',
  liveToolText: '',
  liveReasoningChars: 0,
  openModal: null,
  memTab: 'notes',
  // Smart scroll & no-flicker chat tracking
  hasInitialScrolled: false,
  userPinnedBottom: true,
  hasUnreadBelow: false,
  lastRenderedChatSig: '',
  lastSeenMsgId: '',
};

let imeComposing = false;

async function rpc(msg) {
  const res = await chrome.runtime.sendMessage(msg);
  if (!res || res.ok === false) throw new Error(res?.error || '请求失败');
  return res;
}

function isNearBottom(el) {
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 56;
}

function updateScrollBottomBtn() {
  const btn = $('btn-scroll-bottom');
  const scroller = $('chat-scroll');
  if (!btn || !scroller) return;
  const hasOverflow = scroller.scrollHeight - scroller.clientHeight > 80;
  const show = state.messages.length > 0 && hasOverflow && !state.userPinnedBottom;
  btn.classList.toggle('hidden', !show);
  btn.classList.toggle('has-unread', Boolean(state.hasUnreadBelow));
  btn.textContent = state.hasUnreadBelow ? '↓ 有新消息' : '↓ 回最新';
}

function scrollChatToBottom(force = false, { smooth = false } = {}) {
  const scroller = $('chat-scroll');
  if (!scroller) return;
  if (force || state.userPinnedBottom || isNearBottom(scroller)) {
    if (smooth && typeof scroller.scrollTo === 'function') {
      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
    } else {
      scroller.scrollTop = scroller.scrollHeight;
    }
    state.userPinnedBottom = true;
    state.hasUnreadBelow = false;
    updateScrollBottomBtn();
  }
}

function formatShanghaiDayKey(ts) {
  if (!ts) return '';
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' }).format(new Date(ts));
  } catch {
    return '';
  }
}

function formatDayDividerLabel(dayKey) {
  if (!dayKey) return '';
  const todayKey = formatShanghaiDayKey(Date.now());
  const short = dayKey.slice(5);
  return dayKey === todayKey ? `今天 · ${short}` : dayKey;
}

function computeChatSig(messages, isStreaming) {
  const len = messages.length;
  if (len === 0) return 'empty';
  const first = messages[0];
  const last = messages[len - 1];
  return [
    len,
    isStreaming ? 1 : 0,
    first?.id || '',
    last?.id || '',
    (last?.content || '').length,
    (last?.traces || []).length,
    last?.isAlert ? 1 : 0,
  ].join('|');
}

function formatTime(ts) {
  if (!ts) return '';
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(ts));
}

function patrolTagText(policy) {
  if (!policy || policy.mode === 'off') return '关';
  return policy.mode === 'full' ? `全${policy.intervalMinutes || 5}m` : `异${policy.intervalMinutes || 5}m`;
}

function renderTopAndTabs() {
  document.documentElement.dataset.theme = state.settings.theme === 'dark' ? 'dark' : 'light';
  $('btn-theme').textContent = state.settings.theme === 'dark' ? '浅色' : '深色';

  const accounts = state.accounts.length > 0 ? state.accounts : state.tabs;
  const busy = state.runtime.isStreaming || state.runtime.isPatrolling;
  const hasAlert = state.messages.at(-1)?.isAlert;
  $('status-dot').className = `dot ${busy ? 'busy' : hasAlert ? 'urgent' : accounts.length > 0 ? 'healthy' : 'normal'}`;
  $('btn-patrol').disabled = busy || accounts.length === 0;
  $('btn-patrol').textContent = state.runtime.isPatrolling ? '巡检中…' : '巡检';

  const strip = $('tab-strip');
  const showStrip = accounts.length > 0 || Boolean(state.activeCandidate);
  strip.classList.toggle('hidden', !showStrip);
  if (showStrip) {
    const pills = accounts.map(t => {
      const p = t.patrolPolicy || { mode: 'off', intervalMinutes: 5 };
      const tag = patrolTagText(p);
      const silentTip = t.lastSilent?.ts
        ? ` | 上次静默 ${formatTime(t.lastSilent.ts)} (${t.lastSilent.status === 'ok' ? '稳态' : '已告警'})`
        : '';
      return `
      <div class="tab-pill ${t.active ? 'active' : ''}" data-focus-tab="${t.tabId}" role="tab" title="${escapeHtml(t.fullName)} (${escapeHtml(t.host)})${escapeHtml(silentTip)}">
        <span class="plat-badge">${escapeHtml(t.badge)}</span>
        <span>${escapeHtml(t.label)}</span>
        <button class="patrol-tag mode-${escapeHtml(p.mode)}" type="button" data-open-patrol="${escapeHtml(t.accountKey)}" title="点击设置该户的定时巡检策略">${escapeHtml(tag)}</button>
      </div>
    `;
    });
    if (state.activeCandidate) {
      const c = state.activeCandidate;
      pills.push(`
        <button class="tab-pill add-host" data-add-host="${escapeHtml(c.host)}" data-add-origin="${escapeHtml(c.origin)}" data-add-tab="${c.tabId}" title="授权插件读取 ${escapeHtml(c.host)} 的接口与页面">
          + 接入 ${escapeHtml(c.host)}
        </button>
      `);
    }
    strip.innerHTML = pills.join('');
  }

  // Footer controls
  const summaryText = state.patrolSummary || '定时巡检：关';
  $('patrol-summary-text').textContent = summaryText;
  $('btn-patrol-cfg').classList.toggle('active', summaryText !== '定时巡检：关');
  const hasModel = Boolean(state.settings.baseUrl && state.settings.hasApiKey && state.settings.model);
  const quickSel = $('model-quick-select');
  if (hasModel && state.availableModels.length > 0) {
    quickSel.classList.remove('hidden');
    $('model-hint').classList.add('hidden');
    const cur = state.settings.model;
    const hasCur = state.availableModels.some(m => m.id === cur);
    const opts = hasCur ? state.availableModels : [{ id: cur, name: cur }, ...state.availableModels];
    if (document.activeElement !== quickSel) {
      quickSel.innerHTML = opts.map(m => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name || m.id)}</option>`).join('');
      quickSel.value = cur;
    }
  } else {
    quickSel.classList.add('hidden');
    $('model-hint').classList.remove('hidden');
    $('model-hint').textContent = hasModel ? state.settings.model : '未配置模型';
  }
  const effortSel = $('effort-quick-select');
  if (hasModel) {
    effortSel.classList.remove('hidden');
    if (document.activeElement !== effortSel) {
      effortSel.value = state.settings.reasoningEffort || '';
    }
  } else {
    effortSel.classList.add('hidden');
  }
  $('setup-banner').classList.toggle('hidden', hasModel);

  const sendBtn = $('btn-send');
  if (state.runtime.isStreaming) {
    sendBtn.textContent = '停止';
    sendBtn.disabled = false;
  } else {
    sendBtn.textContent = '发送';
    sendBtn.disabled = false;
  }
}

function renderTraceHtml(traces = [], isCurrentStreaming = false) {
  const parts = [];
  if (traces.length > 0) {
    const okCount = traces.filter(t => t.ok).length;
    const totalMs = traces.reduce((sum, t) => sum + (Number(t.durationMs) || 0), 0);
    const lastSummary = traces.at(-1)?.summary || '';
    const rows = traces.map(t => `
      <div class="trace-line ${t.ok ? '' : 'fail'}">
        <span><span class="trace-name">${escapeHtml(t.name)}</span> · ${escapeHtml(t.summary)}</span>
        <span>${t.durationMs}ms</span>
      </div>
    `).join('');
    parts.push(`
      <details class="trace-box">
        <summary>已调用 ${traces.length} 项工具 (${okCount}/${traces.length} · ${totalMs}ms)${lastSummary ? ` · ${escapeHtml(lastSummary)}` : ''}</summary>
        <div class="trace-items">${rows}</div>
      </details>
    `);
  }
  if (isCurrentStreaming && state.liveToolText) {
    parts.push(`<div class="trace-live"><i class="dot busy"></i><span>${escapeHtml(state.liveToolText)}</span></div>`);
  }
  return parts.join('');
}

function renderAssistantMeta(m, isCurrentStreaming) {
  if (isCurrentStreaming) return '';
  const tag = m.isPatrol ? (m.isAlert ? ' · 巡检告警' : ' · 定时巡检') : '';
  return `<div class="msg-meta"><span>${formatTime(m.ts)}${tag}</span><button class="msg-copy-btn" type="button" data-copy-msg="${escapeHtml(m.id)}" title="复制纯文本/Markdown">复制</button></div>`;
}

function renderChat({ forceFull = false } = {}) {
  const isEmpty = state.messages.length === 0;
  const sig = computeChatSig(state.messages, state.runtime.isStreaming);
  if (!forceFull && sig === state.lastRenderedChatSig) {
    // Nothing in chat changed (e.g. browser tab switched or patrol settings toggled) -> never disturb scroll/selection!
    return;
  }

  // While streaming, if only the active last row grew, update it in place without rebuilding the list
  const lastMsg = state.messages.at(-1);
  if (!forceFull && state.runtime.isStreaming && lastMsg?.role === 'assistant' && lastMsg.id === state.lastSeenMsgId) {
    const existingRow = document.querySelector(`.msg-row[data-msg-id="${CSS.escape(lastMsg.id)}"]`);
    if (existingRow) {
      state.lastRenderedChatSig = sig;
      updateStreamingMessageDom(lastMsg.id);
      return;
    }
  }

  const scroller = $('chat-scroll');
  const prevScrollTop = scroller ? scroller.scrollTop : 0;
  const wasPinned = !state.hasInitialScrolled || state.userPinnedBottom;
  const nextLastId = lastMsg?.id || '';
  const hasNewMessage = Boolean(state.hasInitialScrolled && nextLastId && nextLastId !== state.lastSeenMsgId);

  $('empty-state').classList.toggle('hidden', !isEmpty);
  const list = $('chat-list');
  list.classList.toggle('hidden', isEmpty);
  if (isEmpty) {
    list.innerHTML = '';
    state.lastRenderedChatSig = sig;
    state.lastSeenMsgId = '';
    state.hasInitialScrolled = false;
    state.userPinnedBottom = true;
    state.hasUnreadBelow = false;
    updateScrollBottomBtn();
    return;
  }

  const lastIdx = state.messages.length - 1;
  let prevDay = '';
  const htmlParts = [];
  for (let idx = 0; idx < state.messages.length; idx++) {
    const m = state.messages[idx];
    const dayKey = formatShanghaiDayKey(m.ts);
    if (dayKey && dayKey !== prevDay) {
      prevDay = dayKey;
      htmlParts.push(`<div class="date-divider"><span>${escapeHtml(formatDayDividerLabel(dayKey))}</span></div>`);
    }
    const isCurrentStreaming = state.runtime.isStreaming && idx === lastIdx && m.role === 'assistant';
    if (m.role === 'user') {
      htmlParts.push(`
        <div class="msg-row user ${m.isPatrol ? 'patrol' : ''}" data-msg-id="${escapeHtml(m.id)}">
          <div class="msg-bubble">${escapeHtml(m.content)}</div>
        </div>
      `);
    } else {
      const traceHtml = renderTraceHtml(m.traces || [], isCurrentStreaming);
      const bodyHtml = m.content
        ? renderMarkdown(m.content)
        : (isCurrentStreaming ? '<span class="muted">思考中…</span>' : '');
      const patrolClass = m.isPatrol && !m.isAlert ? 'patrol-ok' : '';
      htmlParts.push(`
        <div class="msg-row assistant ${m.isAlert ? 'alert' : ''} ${patrolClass}" data-msg-id="${escapeHtml(m.id)}">
          ${traceHtml}
          <div class="msg-body">${bodyHtml}</div>
          ${renderAssistantMeta(m, isCurrentStreaming)}
        </div>
      `);
    }
  }
  list.innerHTML = htmlParts.join('');
  state.lastRenderedChatSig = sig;
  state.lastSeenMsgId = nextLastId;

  if (wasPinned) {
    scrollChatToBottom(true);
    state.hasInitialScrolled = true;
    requestAnimationFrame(() => {
      if (state.userPinnedBottom) scrollChatToBottom(true);
    });
  } else {
    scroller.scrollTop = prevScrollTop;
    if (hasNewMessage) state.hasUnreadBelow = true;
    updateScrollBottomBtn();
  }
}

function updateStreamingMessageDom(messageId) {
  const idx = state.messages.findIndex(m => m.id === messageId);
  if (idx < 0) return renderChat({ forceFull: true });
  const row = document.querySelector(`.msg-row[data-msg-id="${CSS.escape(messageId)}"]`);
  if (!row) return renderChat({ forceFull: true });
  const m = state.messages[idx];
  const isCurrentStreaming = state.runtime.isStreaming && idx === state.messages.length - 1;
  row.classList.toggle('alert', Boolean(m.isAlert));
  row.classList.toggle('patrol-ok', Boolean(m.isPatrol && !m.isAlert));
  const traceHtml = renderTraceHtml(m.traces || [], isCurrentStreaming);
  const bodyHtml = m.content
    ? renderMarkdown(m.content)
    : (isCurrentStreaming ? '<span class="muted">思考中…</span>' : '');
  row.innerHTML = `
    ${traceHtml}
    <div class="msg-body">${bodyHtml}</div>
    ${renderAssistantMeta(m, isCurrentStreaming)}
  `;
  state.lastRenderedChatSig = computeChatSig(state.messages, state.runtime.isStreaming);
  if (state.userPinnedBottom) {
    scrollChatToBottom(true);
  } else {
    state.hasUnreadBelow = true;
    updateScrollBottomBtn();
  }
}

function openModal(name) {
  state.openModal = name;
  $('modal-backdrop').classList.remove('hidden');
  $('modal-settings').classList.toggle('hidden', name !== 'settings');
  $('modal-patrol').classList.toggle('hidden', name !== 'patrol');
  $('modal-memory').classList.toggle('hidden', name !== 'memory');
  if (name === 'settings') renderSettingsModal();
  if (name === 'patrol') renderPatrolModal();
  if (name === 'memory') renderMemoryModal();
}

function closeModal() {
  state.openModal = null;
  $('modal-backdrop').classList.add('hidden');
  $('modal-settings').classList.add('hidden');
  $('modal-patrol').classList.add('hidden');
  $('modal-memory').classList.add('hidden');
}

function renderPatrolModal() {
  const list = $('patrol-account-list');
  const accounts = state.accounts.length > 0 ? state.accounts : state.tabs;
  if (accounts.length === 0) {
    list.innerHTML = '<div class="muted small-note">当前 Chrome 还没有打开已接入的广告户标签页。打开任意后台后即可在此为每个户独立设置定时策略。</div>';
    return;
  }
  const intervals = [5, 10, 15, 30];
  list.innerHTML = accounts.map(acc => {
    const p = acc.patrolPolicy || { mode: 'off', intervalMinutes: 5 };
    const silentNote = acc.lastSilent?.ts
      ? (acc.lastSilent.status === 'ok'
        ? `上次静默 ${formatTime(acc.lastSilent.ts)} · 稳态（0 额度）`
        : `上次 ${formatTime(acc.lastSilent.ts)} 触发异常告警`)
      : '';
    return `
      <div class="item-card" data-patrol-acc="${escapeHtml(acc.accountKey)}">
        <div class="item-head">
          <span class="item-title"><span class="plat-badge">${escapeHtml(acc.badge)}</span> ${escapeHtml(acc.label)}</span>
          <button class="link-btn" type="button" data-patrol-now="${escapeHtml(acc.accountKey)}">立即巡检</button>
        </div>
        ${silentNote ? `<div class="item-sub">${escapeHtml(silentNote)}</div>` : ''}
        <div class="patrol-controls">
          <div class="mode-seg" role="group">
            <button type="button" class="${p.mode === 'off' ? 'active' : ''}" data-set-mode="off">关</button>
            <button type="button" class="${p.mode === 'alert' ? 'active' : ''}" data-set-mode="alert">仅异常</button>
            <button type="button" class="${p.mode === 'full' ? 'active' : ''}" data-set-mode="full">全分析</button>
          </div>
          <select class="interval-select" data-set-interval ${p.mode === 'off' ? 'disabled' : ''}>
            ${intervals.map(m => `<option value="${m}" ${Number(p.intervalMinutes) === m ? 'selected' : ''}>每 ${m}m</option>`).join('')}
          </select>
        </div>
      </div>
    `;
  }).join('');
}

function syncSettingsModelControls(selectedModel = '') {
  const sel = $('set-model-select');
  const inp = $('set-model');
  const cur = String(selectedModel || inp.value || state.settings.model || '').trim();
  if (state.availableModels.length > 0) {
    sel.classList.remove('hidden');
    const inList = state.availableModels.some(m => m.id === cur);
    sel.innerHTML = [
      ...state.availableModels.map(m => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.name || m.id)}</option>`),
      '<option value="__custom__">手动输入其他模型…</option>',
    ].join('');
    if (inList) {
      sel.value = cur;
      inp.value = cur;
      inp.classList.add('hidden');
    } else if (!cur) {
      const firstId = state.availableModels[0].id;
      sel.value = firstId;
      inp.value = firstId;
      inp.classList.add('hidden');
    } else {
      sel.value = '__custom__';
      inp.value = cur;
      inp.classList.remove('hidden');
    }
  } else {
    sel.classList.add('hidden');
    inp.classList.remove('hidden');
    inp.value = cur;
  }
}

async function loadAvailableModels(override = null, { force = false, showFeedback = false } = {}) {
  const targetUrl = String(override?.baseUrl ?? state.settings.baseUrl ?? '').trim();
  if (!targetUrl) {
    state.availableModels = [];
    state.modelsFetchedForUrl = '';
    renderTopAndTabs();
    if (state.openModal === 'settings') syncSettingsModelControls();
    return { ok: false, error: '请先填写 API Base URL' };
  }
  if (!force && state.modelsFetchedForUrl === targetUrl && state.availableModels.length > 0) {
    if (state.openModal === 'settings') syncSettingsModelControls();
    return { ok: true, count: state.availableModels.length };
  }
  let result = { ok: false, count: 0, error: '' };
  try {
    const res = await rpc({ type: 'LIST_MODELS', override });
    state.availableModels = res.models || [];
    state.modelsFetchedForUrl = targetUrl;
    result = { ok: true, count: state.availableModels.length };
  } catch (err) {
    state.availableModels = [];
    state.modelsFetchedForUrl = '';
    result = { ok: false, count: 0, error: err?.message || '拉取模型列表失败' };
  }
  renderTopAndTabs();
  if (state.openModal === 'settings') {
    const switchedProvider = Boolean(override?.baseUrl && override.baseUrl !== state.settings.baseUrl);
    const preferred = switchedProvider && state.availableModels.length > 0 ? state.availableModels[0].id : '';
    syncSettingsModelControls(preferred);
    if (showFeedback) {
      const out = $('test-result');
      if (result.ok && result.count > 0) {
        out.className = 'healthy-text small-note';
        out.textContent = `已拉取 ${result.count} 个可用模型`;
      } else if (result.ok) {
        out.className = 'muted small-note';
        out.textContent = '接口未返回模型列表，请直接手动输入模型名';
      } else {
        out.className = 'urgent-text small-note';
        out.textContent = result.error;
      }
    }
  }
  return result;
}

function renderSettingsModal() {
  const s = state.settings;
  $('set-base-url').value = s.baseUrl || '';
  $('set-api-key').value = '';
  $('set-api-key').placeholder = s.hasApiKey ? '已保存（留空保持不变）' : 'sk-...';
  $('clear-key-wrap').classList.toggle('hidden', !s.hasApiKey);
  $('set-clear-key').checked = false;
  $('set-model').value = s.model || '';
  $('set-reasoning-effort').value = s.reasoningEffort || '';
  syncSettingsModelControls(s.model || '');
  loadAvailableModels(null, { force: false }).catch(() => {});
  $('set-patrol-min').value = String(s.patrolMinutes || 0);
  $('set-notify').checked = s.notifyOnAlert !== false;
  $('test-result').textContent = '';
  $('settings-feedback').classList.add('hidden');

  const hosts = s.authorizedHosts || [];
  $('custom-hosts-wrap').classList.toggle('hidden', hosts.length === 0);
  $('custom-hosts-list').innerHTML = hosts.map(h => `
    <span class="host-chip">
      <span>${escapeHtml(h)}</span>
      <button type="button" data-remove-host="${escapeHtml(h)}" title="移除授权">×</button>
    </span>
  `).join('');
}

function renderMemoryModal() {
  $('tab-mem-notes').classList.toggle('active', state.memTab === 'notes');
  $('tab-mem-kb').classList.toggle('active', state.memTab === 'kb');
  $('tab-mem-history').classList.toggle('active', state.memTab === 'history');
  $('tab-mem-recipes').classList.toggle('active', state.memTab === 'recipes');
  $('pane-mem-notes').classList.toggle('hidden', state.memTab !== 'notes');
  $('pane-mem-kb').classList.toggle('hidden', state.memTab !== 'kb');
  $('pane-mem-history').classList.toggle('hidden', state.memTab !== 'history');
  $('pane-mem-recipes').classList.toggle('hidden', state.memTab !== 'recipes');

  // History archive tab
  const histList = $('history-list');
  if (!state.archives.length) {
    histList.innerHTML = '<div class="muted small-note">暂无归档会话。点击顶栏「新对话」时会自动保存当前对话到这里。</div>';
  } else {
    histList.innerHTML = state.archives.map(a => `
      <div class="item-card">
        <div class="item-head">
          <span class="item-title">${escapeHtml(a.date || '')} · ${escapeHtml(a.title || '投流对话')}</span>
          <div style="display:flex;gap:4px;">
            <button class="text-btn" type="button" data-restore-arch="${escapeHtml(a.id)}">恢复</button>
            <button class="text-btn" type="button" data-del-arch="${escapeHtml(a.id)}">删除</button>
          </div>
        </div>
        <div class="item-sub">共 ${a.messageCount || 0} 条消息</div>
      </div>
    `).join('');
  }

  // Knowledge Base tab
  const kbStats = state.knowledge?.stats;
  const kbDocs = state.knowledge?.catalog || [];
  $('kb-stats').textContent = kbStats
    ? `内置 ${kbStats.totalDocs} 篇投流手册 · ${kbStats.totalSections} 个可检索章节 · ${(kbStats.totalBytes / 1024).toFixed(1)} KB（按需工具查阅，零常驻 Token 负担）`
    : '暂无内置知识库。';
  $('kb-list').innerHTML = kbDocs.map(d => `
    <details class="item-card">
      <summary class="item-head" style="cursor:pointer;list-style:none;">
        <span class="item-title">[${escapeHtml(d.platform)}] ${escapeHtml(d.title)}</span>
        <span class="muted small-note">${(d.sections || []).length}节 · ${(d.byteSize / 1024).toFixed(1)}KB</span>
      </summary>
      <div class="stack" style="margin-top:6px;">
        ${(d.sections || []).map(s => `<div class="item-ep">${escapeHtml(s.id)}: ${escapeHtml(s.heading)}</div>`).join('')}
      </div>
    </details>
  `).join('');

  // Notes list
  const memList = $('memory-list');
  if (!state.memories.length) {
    memList.innerHTML = '<div class="muted small-note">暂无自定义记忆。你可以在聊天里直接说「记住：……」，也可以在上方手动添加。</div>';
  } else {
    memList.innerHTML = [...state.memories].reverse().map(m => `
      <div class="item-card">
        <div class="item-head">
          <span class="item-title">[${escapeHtml(m.scope)}] ${escapeHtml(m.key)}</span>
          <button class="text-btn" type="button" data-del-mem="${escapeHtml(m.id)}">删除</button>
        </div>
        <div class="item-sub">${escapeHtml(m.content)}</div>
      </div>
    `).join('');
  }

  // Recipes list
  const recEntries = Object.values(state.recipes || {});
  const recList = $('recipe-list');
  if (!recEntries.length) {
    recList.innerHTML = '<div class="muted small-note">暂无取数配方。</div>';
  } else {
    recList.innerHTML = recEntries.map(r => `
      <div class="item-card">
        <div class="item-head">
          <span class="item-title">${escapeHtml(r.name)} · v${r.version} (${r.source === 'seed' ? '预置' : 'AI自进化'})</span>
          ${r.source !== 'seed' ? `<button class="text-btn" type="button" data-reset-recipe="${escapeHtml(r.domain)}">重置</button>` : ''}
        </div>
        <div class="item-sub">${escapeHtml(r.domain)}${r.notes ? ` · ${escapeHtml(r.notes)}` : ''}</div>
        ${(r.endpoints || []).map(ep => `<div class="item-ep" title="${escapeHtml(ep.path)}">${escapeHtml(ep.method || 'GET')}${ep.forEach ? '·级联' : ''} ${escapeHtml(ep.id)}: ${escapeHtml(ep.path)}</div>`).join('')}
      </div>
    `).join('');
  }
}

function applyPayload(payload) {
  if (!payload) return;
  state.tabs = payload.tabs || [];
  state.accounts = payload.accounts || [];
  state.patrolSummary = payload.patrolSummary || '定时巡检：关';
  state.activeCandidate = payload.activeCandidate || null;
  state.messages = payload.messages || [];
  state.archives = payload.archives || [];
  state.recipes = payload.recipes || {};
  state.memories = payload.memories || [];
  state.knowledge = payload.knowledge || state.knowledge;
  state.settings = { ...state.settings, ...(payload.settings || {}) };
  state.runtime = { ...state.runtime, ...(payload.runtime || {}) };

  renderTopAndTabs();
  renderChat();
  if (state.openModal === 'memory') renderMemoryModal();
  if (state.openModal === 'patrol') renderPatrolModal();
  if (state.settings.baseUrl && state.settings.hasApiKey && state.modelsFetchedForUrl !== state.settings.baseUrl) {
    loadAvailableModels(null, { force: false }).catch(() => {});
  }
}

function handleChatEvent(ev) {
  if (!ev) return;
  if (ev.type === 'run_start') {
    state.runtime.isStreaming = true;
    state.liveToolText = '';
    state.liveReasoningChars = 0;
    const isUserSent = !ev.userMsg?.isPatrol;
    if (isUserSent) {
      state.userPinnedBottom = true;
      state.hasUnreadBelow = false;
    }
    if (!state.messages.some(m => m.id === ev.userMsg.id)) {
      state.messages.push(ev.userMsg, ev.assistantMsg);
    }
    renderTopAndTabs();
    renderChat();
    if (isUserSent) scrollChatToBottom(true);
    return;
  }
  const msg = state.messages.find(m => m.id === ev.messageId);
  if (!msg) return;
  if (ev.type === 'text_delta') {
    state.liveToolText = '';
    state.liveReasoningChars = 0;
    msg.content += ev.delta || '';
    updateStreamingMessageDom(ev.messageId);
  } else if (ev.type === 'reasoning_delta') {
    state.liveReasoningChars += String(ev.delta || '').length;
    state.liveToolText = `深度思考中（${state.liveReasoningChars} 字）…`;
    updateStreamingMessageDom(ev.messageId);
  } else if (ev.type === 'retry') {
    state.liveToolText = `接口波动，正在自动重试 (${ev.attempt}/${ev.maxRetries})…`;
    updateStreamingMessageDom(ev.messageId);
  } else if (ev.type === 'tool_start') {
    state.liveReasoningChars = 0;
    state.liveToolText = `正在执行 ${ev.name}…`;
    updateStreamingMessageDom(ev.messageId);
  } else if (ev.type === 'tool_end') {
    state.liveToolText = '';
    msg.traces = [...(msg.traces || []), ev.trace];
    updateStreamingMessageDom(ev.messageId);
  } else if (ev.type === 'done' || ev.type === 'error') {
    state.runtime.isStreaming = false;
    state.liveToolText = '';
    state.liveReasoningChars = 0;
    if (ev.text) msg.content = ev.text;
    msg.isAlert = /\[告警\]/.test(msg.content || '');
    renderTopAndTabs();
    updateStreamingMessageDom(ev.messageId);
  }
}

async function sendMessage(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return;
  if (!state.settings.baseUrl || !state.settings.hasApiKey || !state.settings.model) {
    openModal('settings');
    const fb = $('settings-feedback');
    fb.textContent = '请先填写 API Base URL、API Key 和 Model';
    fb.className = 'feedback';
    fb.classList.remove('hidden');
    return;
  }
  $('chat-input').value = '';
  autoResizeTextarea();
  try {
    await rpc({ type: 'SEND_CHAT', text: trimmed });
  } catch (err) {
    // Error is already broadcast into the chat message or surfaced here
    console.warn('SEND_CHAT failed:', err.message);
  }
}

function autoResizeTextarea() {
  const el = $('chat-input');
  el.style.height = 'auto';
  el.style.height = `${Math.min(110, Math.max(32, el.scrollHeight))}px`;
}

function bindEvents() {
  $('btn-theme').addEventListener('click', () => {
    const next = state.settings.theme === 'dark' ? 'light' : 'dark';
    rpc({ type: 'SAVE_SETTINGS', patch: { theme: next } }).catch(() => {});
  });

  $('btn-settings').addEventListener('click', () => openModal('settings'));
  $('btn-quick-settings').addEventListener('click', () => openModal('settings'));
  $('model-hint').addEventListener('click', () => openModal('settings'));
  $('btn-memory').addEventListener('click', () => openModal('memory'));
  $('btn-patrol-cfg').addEventListener('click', () => openModal('patrol'));
  $('btn-open-patrol-from-settings').addEventListener('click', () => openModal('patrol'));

  $('btn-patrol-all-off').addEventListener('click', () => {
    rpc({ type: 'SET_ALL_PATROL', mode: 'off', intervalMinutes: 5 }).catch(() => {});
  });
  $('btn-patrol-all-alert').addEventListener('click', () => {
    rpc({ type: 'SET_ALL_PATROL', mode: 'alert', intervalMinutes: 5 }).catch(() => {});
  });

  $('patrol-account-list').addEventListener('click', async ev => {
    const nowBtn = ev.target.closest('[data-patrol-now]');
    if (nowBtn) {
      closeModal();
      rpc({ type: 'RUN_PATROL', accountKey: nowBtn.dataset.patrolNow }).catch(() => {});
      return;
    }
    const modeBtn = ev.target.closest('[data-set-mode]');
    if (!modeBtn) return;
    const card = modeBtn.closest('[data-patrol-acc]');
    if (!card) return;
    const accountKey = card.dataset.patrolAcc;
    const interval = Number(card.querySelector('[data-set-interval]')?.value || 5);
    await rpc({ type: 'SET_ACCOUNT_PATROL', accountKey, mode: modeBtn.dataset.setMode, intervalMinutes: interval }).catch(() => {});
  });

  $('patrol-account-list').addEventListener('change', async ev => {
    const sel = ev.target.closest('[data-set-interval]');
    if (!sel) return;
    const card = sel.closest('[data-patrol-acc]');
    if (!card) return;
    const accountKey = card.dataset.patrolAcc;
    const activeMode = card.querySelector('[data-set-mode].active')?.dataset.setMode || 'alert';
    await rpc({ type: 'SET_ACCOUNT_PATROL', accountKey, mode: activeMode, intervalMinutes: Number(sel.value) }).catch(() => {});
  });

  $('btn-new-chat').addEventListener('click', () => {
    rpc({ type: 'CLEAR_CHAT' }).catch(() => {});
  });

  $('btn-patrol').addEventListener('click', async () => {
    if (!state.settings.baseUrl || !state.settings.hasApiKey || !state.settings.model) {
      openModal('settings');
      return;
    }
    try {
      await rpc({ type: 'RUN_PATROL' });
    } catch (err) {
      console.warn('RUN_PATROL:', err.message);
    }
  });

  $('tab-strip').addEventListener('click', async ev => {
    const patrolBtn = ev.target.closest('[data-open-patrol]');
    if (patrolBtn) {
      ev.stopPropagation();
      openModal('patrol');
      return;
    }
    const addBtn = ev.target.closest('[data-add-host]');
    if (addBtn) {
      const host = addBtn.dataset.addHost;
      const origin = addBtn.dataset.addOrigin;
      const tabId = Number(addBtn.dataset.addTab);
      try {
        const hasPerm = await chrome.permissions.contains({ origins: [`${origin}/*`] }).catch(() => false);
        const granted = hasPerm || await chrome.permissions.request({ origins: [`${origin}/*`] });
        if (granted) {
          await rpc({ type: 'AUTHORIZE_HOST', host, tabId });
        }
      } catch (err) {
        console.warn('Permission request failed:', err.message);
      }
      return;
    }
    const pill = ev.target.closest('[data-focus-tab]');
    if (pill) {
      rpc({ type: 'FOCUS_TAB', tabId: Number(pill.dataset.focusTab) }).catch(() => {});
    }
  });

  document.querySelectorAll('.prompt-chip').forEach(btn => {
    btn.addEventListener('click', () => sendMessage(btn.dataset.prompt));
  });

  const input = $('chat-input');
  input.addEventListener('compositionstart', () => { imeComposing = true; });
  input.addEventListener('compositionend', () => { imeComposing = false; });
  input.addEventListener('input', autoResizeTextarea);
  input.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && !ev.shiftKey && !imeComposing && !ev.isComposing) {
      ev.preventDefault();
      if (!state.runtime.isStreaming) sendMessage(input.value);
    }
  });

  $('btn-send').addEventListener('click', () => {
    if (state.runtime.isStreaming) {
      rpc({ type: 'STOP_CHAT' }).catch(() => {});
    } else {
      sendMessage($('chat-input').value);
    }
  });

  $('model-quick-select').addEventListener('change', ev => {
    const nextModel = ev.target.value;
    if (nextModel) {
      rpc({ type: 'SAVE_SETTINGS', patch: { model: nextModel } }).catch(() => {});
    }
  });

  $('effort-quick-select').addEventListener('change', ev => {
    rpc({ type: 'SAVE_SETTINGS', patch: { reasoningEffort: ev.target.value } }).catch(() => {});
  });

  $('set-model-select').addEventListener('change', ev => {
    const val = ev.target.value;
    const inp = $('set-model');
    if (val === '__custom__') {
      inp.classList.remove('hidden');
      inp.focus();
    } else {
      inp.value = val;
      inp.classList.add('hidden');
    }
  });

  $('btn-refresh-models').addEventListener('click', async () => {
    const btn = $('btn-refresh-models');
    btn.textContent = '拉取中…';
    btn.disabled = true;
    const baseUrl = $('set-base-url').value.trim();
    const apiKey = $('set-api-key').value.trim() || undefined;
    // Request host permission if user entered a non-https custom http endpoint
    try {
      const u = new URL(baseUrl);
      if (u.protocol === 'http:' && u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') {
        await chrome.permissions.request({ origins: [`${u.origin}/*`] }).catch(() => {});
      }
    } catch {}
    await loadAvailableModels({ baseUrl, apiKey }, { force: true, showFeedback: true });
    btn.textContent = '刷新列表';
    btn.disabled = false;
  });

  // Modals close
  document.querySelectorAll('.modal-close').forEach(btn => btn.addEventListener('click', closeModal));
  $('modal-backdrop').addEventListener('click', ev => {
    if (ev.target === $('modal-backdrop')) closeModal();
  });
  window.addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && state.openModal) closeModal();
  });

  document.querySelectorAll('[data-api-preset]').forEach(btn => {
    btn.addEventListener('click', async () => {
      const url = btn.dataset.apiPreset;
      const name = btn.dataset.presetName || url;
      const out = $('test-result');
      $('set-base-url').value = url;
      const key = $('set-api-key').value.trim();
      if (key) {
        out.className = 'muted small-note';
        out.textContent = `已填入 ${name} 地址，正在拉取可用模型…`;
        await loadAvailableModels({ baseUrl: url, apiKey: key }, { force: true, showFeedback: true });
      } else {
        out.className = 'muted small-note';
        out.textContent = `已填入 ${name} 地址，请粘贴 API Key 后点「刷新列表」`;
        $('set-api-key').focus();
      }
    });
  });

  // Settings form
  $('btn-test-conn').addEventListener('click', async () => {
    const out = $('test-result');
    out.className = 'muted small-note';
    out.textContent = '测试中…';
    try {
      const res = await rpc({
        type: 'TEST_CONNECTION',
        override: {
          baseUrl: $('set-base-url').value.trim(),
          apiKey: $('set-api-key').value.trim() || undefined,
          model: $('set-model').value.trim(),
        },
      });
      out.className = 'healthy-text small-note';
      out.textContent = `连接成功 (${res.latencyMs}ms · ${res.reply})`;
    } catch (err) {
      out.className = 'urgent-text small-note';
      out.textContent = err.message;
    }
  });

  $('form-settings').addEventListener('submit', async ev => {
    ev.preventDefault();
    const fb = $('settings-feedback');
    fb.classList.add('hidden');
    try {
      const patch = {
        baseUrl: $('set-base-url').value.trim(),
        model: $('set-model').value.trim(),
        reasoningEffort: $('set-reasoning-effort').value,
        patrolMinutes: Number($('set-patrol-min').value),
        notifyOnAlert: $('set-notify').checked,
      };
      if ($('set-clear-key').checked) patch.clearApiKey = true;
      else if ($('set-api-key').value.trim()) patch.apiKey = $('set-api-key').value.trim();

      const res = await rpc({ type: 'SAVE_SETTINGS', patch });
      applyPayload(res.payload);
      closeModal();
    } catch (err) {
      fb.textContent = err.message;
      fb.className = 'feedback';
      fb.classList.remove('hidden');
    }
  });

  $('custom-hosts-list').addEventListener('click', async ev => {
    const btn = ev.target.closest('[data-remove-host]');
    if (!btn) return;
    const res = await rpc({ type: 'REMOVE_HOST', host: btn.dataset.removeHost });
    applyPayload(res.payload);
    renderSettingsModal();
  });

  // Memory & Knowledge & History & Recipes modal
  $('tab-mem-notes').addEventListener('click', () => { state.memTab = 'notes'; renderMemoryModal(); });
  $('tab-mem-kb').addEventListener('click', () => { state.memTab = 'kb'; renderMemoryModal(); });
  $('tab-mem-history').addEventListener('click', () => { state.memTab = 'history'; renderMemoryModal(); });
  $('tab-mem-recipes').addEventListener('click', () => { state.memTab = 'recipes'; renderMemoryModal(); });

  $('history-list').addEventListener('click', async ev => {
    const restoreBtn = ev.target.closest('[data-restore-arch]');
    if (restoreBtn) {
      state.hasInitialScrolled = false;
      state.userPinnedBottom = true;
      state.lastRenderedChatSig = '';
      await rpc({ type: 'RESTORE_ARCHIVE', id: restoreBtn.dataset.restoreArch }).catch(() => {});
      closeModal();
      return;
    }
    const delBtn = ev.target.closest('[data-del-arch]');
    if (delBtn) {
      rpc({ type: 'DELETE_ARCHIVE', id: delBtn.dataset.delArch }).catch(() => {});
    }
  });

  // Smart scroll tracking & floating scroll-to-bottom pill
  const scroller = $('chat-scroll');
  scroller.addEventListener('scroll', () => {
    const near = isNearBottom(scroller);
    state.userPinnedBottom = near;
    if (near) state.hasUnreadBelow = false;
    updateScrollBottomBtn();
  }, { passive: true });

  $('btn-scroll-bottom').addEventListener('click', () => {
    scrollChatToBottom(true, { smooth: true });
  });

  // One-click copy Markdown on any assistant message
  $('chat-list').addEventListener('click', async ev => {
    const copyBtn = ev.target.closest('[data-copy-msg]');
    if (!copyBtn) return;
    const msg = state.messages.find(m => m.id === copyBtn.dataset.copyMsg);
    if (!msg || !msg.content) return;
    try {
      await navigator.clipboard.writeText(msg.content);
      copyBtn.textContent = '已复制 ✓';
      setTimeout(() => { copyBtn.textContent = '复制'; }, 1500);
    } catch {
      copyBtn.textContent = '复制失败';
      setTimeout(() => { copyBtn.textContent = '复制'; }, 1500);
    }
  });

  $('form-add-memory').addEventListener('submit', async ev => {
    ev.preventDefault();
    const scope = $('mem-scope').value.trim();
    const key = $('mem-key').value.trim();
    const content = $('mem-content').value.trim();
    if (!content) return;
    try {
      await rpc({ type: 'UPSERT_MEMORY', entry: { scope, key, content } });
      $('mem-key').value = '';
      $('mem-content').value = '';
    } catch (err) {
      alert(err.message);
    }
  });

  $('memory-list').addEventListener('click', ev => {
    const btn = ev.target.closest('[data-del-mem]');
    if (btn) rpc({ type: 'DELETE_MEMORY', id: btn.dataset.delMem }).catch(() => {});
  });

  $('recipe-list').addEventListener('click', ev => {
    const btn = ev.target.closest('[data-reset-recipe]');
    if (btn) rpc({ type: 'RESET_RECIPE', domain: btn.dataset.resetRecipe }).catch(() => {});
  });
}

function connectBackground() {
  const port = chrome.runtime.connect({ name: 'sidepanel' });
  port.onMessage.addListener(msg => {
    if (msg?.type === 'STATE_UPDATE') applyPayload(msg.payload);
    if (msg?.type === 'CHAT_EVENT') handleChatEvent(msg.event);
  });
  port.onDisconnect.addListener(() => {
    setTimeout(connectBackground, 1000);
  });
}

bindEvents();
connectBackground();
rpc({ type: 'GET_STATE' }).then(res => applyPayload(res.payload)).catch(() => {});
