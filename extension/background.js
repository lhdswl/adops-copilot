import {
  AGENT_TOOLS,
  normalizeReasoningEffort,
  createOpenAIProvider,
  createCloudGatewayProvider,
  testProviderConnection,
  runAgentLoop,
} from './core/agent-core.js';
import {
  DEFAULT_RECIPES,
  getRecipeForHost,
  validateRecipe,
  validateReadonlyPath,
  validateReadonlyRequest,
  safeParseJson,
  compactApiPayload,
  executeRecipe,
  buildDeltaContext,
} from './core/recipe-engine.js';
import {
  platformBadgeForHost,
  upsertMemory,
  buildSystemPrompt,
} from './core/knowledge.js';
import {
  getKnowledgeStats,
  listKnowledgeCatalog,
  searchKnowledge,
  readKnowledgeSection,
} from './core/knowledge-store.js';
import {
  buildSessionContext,
  archiveSession,
  searchArchivedHistory,
  shouldAutoArchiveForNewDay,
} from './core/session-memory.js';
import {
  normalizePolicy,
  resolveAccountPatrolPolicy,
  hasAnyPatrolEnabled,
  selectDueAccounts,
  detectPatrolAnomalies,
  formatPatrolBadge,
  summarizePatrolStatus,
} from './core/patrol-policy.js';

const STORAGE_KEYS = {
  SETTINGS: 'adops_settings_v1',
  RECIPES: 'adops_recipes_v1',
  MEMORIES: 'adops_memories_v1',
  CHAT: 'adops_chat_v1',
  ARCHIVES: 'adops_archives_v1',
  SNAPSHOTS: 'adops_snapshots_v1',
  TAB_LABELS: 'adops_tab_labels_v1',
  PATROL_STATE: 'adops_patrol_state_v1',
};

const PATROL_ALARM = 'adops_patrol_alarm';
const MAX_CHAT_MESSAGES = 120;
const AUTH_SKIP_PATH_RE = /\/(login|passport|sso|verify|oauth|support\/content)\b/i;

const DEFAULT_HOSTS = [
  'localads.chengzijianzhan.cn',
  'localads.oceanengine.com',
  'qianchuan.jinritemai.com',
];

const DEFAULT_SETTINGS = {
  theme: 'light',
  providerMode: 'direct', // 'direct' | 'cloud_gateway' (reserved)
  baseUrl: '',
  apiKey: '',
  model: '',
  reasoningEffort: '',    // '' (默认) | 'none' | 'low' | 'medium' | 'high'
  patrolMinutes: 0,       // legacy fallback; per-account rules live in patrolRules
  patrolRules: {},        // { [accountKey]: { mode: 'off' | 'alert' | 'full', intervalMinutes: 5|10|15|30 } }
  notifyOnAlert: true,
  authorizedHosts: [],
};

let initialized = false;
let settings = { ...DEFAULT_SETTINGS };
let savedRecipes = {};   // { [host]: Recipe }
let memories = [];       // MemoryEntry[]
let chatMessages = [];   // { id, role, content, traces?, ts, isPatrol?, isAlert? }[]
let archivedSessions = []; // ArchivedSession[]
let snapshotCache = {};  // { [accountKey]: { prev, latest } }
let tabLabels = {};      // { [accountKey]: string }
let patrolState = { lastRunByAccount: {}, alertMemory: {}, lastSilentByAccount: {} };
let sidePanelPorts = new Set();
let tempProbeTabIds = new Set(); // Background silent-exploration tabs hidden from UI strip
let activeAbortController = null;
let isStreaming = false;
let isPatrolling = false;
let keepaliveTimer = null;

// Prevent Chrome MV3 from terminating the Service Worker at 30s while an LLM turn or patrol is running
function startSwKeepalive() {
  if (keepaliveTimer) return;
  keepaliveTimer = setInterval(() => {
    try { chrome.runtime.getPlatformInfo(() => {}); } catch {}
  }, 15000);
}

function stopSwKeepalive() {
  if (!keepaliveTimer) return;
  clearInterval(keepaliveTimer);
  keepaliveTimer = null;
}

function allAllowedHosts() {
  return new Set([...DEFAULT_HOSTS, ...(settings.authorizedHosts || [])].map(h => String(h).toLowerCase()));
}

function shortenLabel(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const cleaned = s
    .replace(/(?:服饰|科技|网络|商贸|文化|传媒|餐饮|管理)?(?:集团)?有限公司.*$/u, '')
    .replace(/\s*(?:JTH|BDT|新户|老户|主户)\s*/gi, '')
    .trim();
  return (cleaned.length >= 2 ? cleaned : s).slice(0, 14);
}

function accountKeyForTab(tab) {
  try {
    const u = new URL(tab.url);
    const idParam = u.searchParams.get('advid')
      || u.searchParams.get('aavid')
      || u.searchParams.get('advertiser_id')
      || u.searchParams.get('account_id')
      || u.searchParams.get('accountId')
      || '';
    return idParam ? `${u.hostname.toLowerCase()}:${idParam}` : `${u.hostname.toLowerCase()}:tab_${tab.id}`;
  } catch {
    return `tab:${tab.id}`;
  }
}

async function ensureInit() {
  if (initialized) return;
  initialized = true;
  const saved = await chrome.storage.local.get(Object.values(STORAGE_KEYS));

  if (saved[STORAGE_KEYS.SETTINGS] && typeof saved[STORAGE_KEYS.SETTINGS] === 'object') {
    settings = { ...DEFAULT_SETTINGS, ...saved[STORAGE_KEYS.SETTINGS] };
  }

  if (saved[STORAGE_KEYS.RECIPES] && typeof saved[STORAGE_KEYS.RECIPES] === 'object') {
    savedRecipes = saved[STORAGE_KEYS.RECIPES];
  }
  if (Array.isArray(saved[STORAGE_KEYS.MEMORIES])) {
    memories = saved[STORAGE_KEYS.MEMORIES];
  }
  if (Array.isArray(saved[STORAGE_KEYS.CHAT])) {
    // Prune orphaned empty assistant placeholders left behind if Chrome ever killed the SW mid-turn
    const rawChat = saved[STORAGE_KEYS.CHAT].slice(-MAX_CHAT_MESSAGES);
    const cleaned = [];
    for (let i = 0; i < rawChat.length; i++) {
      const cur = rawChat[i];
      const next = rawChat[i + 1];
      if (cur?.role === 'user' && cur.isPatrol && next?.role === 'assistant' && !String(next.content || '').trim()) {
        i++; // skip orphaned empty patrol pair
        continue;
      }
      if (cur?.role === 'assistant' && !String(cur.content || '').trim()) continue;
      cleaned.push(cur);
    }
    chatMessages = cleaned;
    if (cleaned.length !== rawChat.length) {
      persistKey(STORAGE_KEYS.CHAT, chatMessages).catch(() => {});
    }
  }
  if (Array.isArray(saved[STORAGE_KEYS.ARCHIVES])) {
    archivedSessions = saved[STORAGE_KEYS.ARCHIVES].slice(0, 30);
  }
  await maybeAutoArchiveNewDay();
  if (saved[STORAGE_KEYS.SNAPSHOTS] && typeof saved[STORAGE_KEYS.SNAPSHOTS] === 'object') {
    snapshotCache = saved[STORAGE_KEYS.SNAPSHOTS];
  }
  if (saved[STORAGE_KEYS.TAB_LABELS] && typeof saved[STORAGE_KEYS.TAB_LABELS] === 'object') {
    tabLabels = saved[STORAGE_KEYS.TAB_LABELS];
  }
  if (saved[STORAGE_KEYS.PATROL_STATE] && typeof saved[STORAGE_KEYS.PATROL_STATE] === 'object') {
    patrolState = {
      lastRunByAccount: saved[STORAGE_KEYS.PATROL_STATE].lastRunByAccount || {},
      alertMemory: saved[STORAGE_KEYS.PATROL_STATE].alertMemory || {},
      lastSilentByAccount: saved[STORAGE_KEYS.PATROL_STATE].lastSilentByAccount || {},
    };
  }
  if (!settings.patrolRules || typeof settings.patrolRules !== 'object') {
    settings.patrolRules = {};
  }

  await syncPatrolAlarm();

  // Warm-inject universal hook into all already-open authorized ad tabs (zero page refresh!)
  const { tabs } = await discoverTabs();
  for (const t of tabs) {
    ensureTabReady(t.tabId).catch(() => {});
  }
}

async function persistKey(key, val) {
  await chrome.storage.local.set({ [key]: val });
}

function mergedRecipes() {
  return { ...DEFAULT_RECIPES, ...savedRecipes };
}

async function syncPatrolAlarm() {
  try {
    await chrome.alarms.clear(PATROL_ALARM);
    const { tabs } = await discoverTabs().catch(() => ({ tabs: [] }));
    const unique = deduplicateTabsByAccount(tabs);
    if (hasAnyPatrolEnabled(settings, unique)) {
      // 1-minute lightweight dispatcher checks each account's own intervalMinutes & mode
      await chrome.alarms.create(PATROL_ALARM, { periodInMinutes: 1 });
    }
  } catch {}
}

async function discoverTabs() {
  const rawTabs = await chrome.tabs.query({});
  const allowed = allAllowedHosts();
  const adTabs = [];
  let activeCandidate = null;

  for (const tab of rawTabs) {
    if (!tab?.url || !tab.id || tempProbeTabIds.has(tab.id)) continue;
    let u;
    try { u = new URL(tab.url); } catch { continue; }
    const isHttpLocal = u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
    if (u.protocol !== 'https:' && !isHttpLocal) continue;
    const host = u.hostname.toLowerCase();

    if (allowed.has(host)) {
      if (AUTH_SKIP_PATH_RE.test(u.pathname)) continue;
      const acctKey = accountKeyForTab(tab);
      const savedLabel = tabLabels[acctKey] || '';
      const idSuffix = acctKey.includes(':') && !acctKey.includes(':tab_') ? acctKey.split(':')[1].slice(-4) : '';
      const fallbackLabel = savedLabel || (idSuffix ? `${platformBadgeForHost(host)} ${idSuffix}` : shortenLabel(tab.title || host));
      const rec = getRecipeForHost(host, savedRecipes);
      adTabs.push({
        tabId: tab.id,
        windowId: tab.windowId,
        host,
        badge: platformBadgeForHost(host),
        url: tab.url,
        title: tab.title || host,
        accountKey: acctKey,
        label: shortenLabel(fallbackLabel) || fallbackLabel,
        fullName: savedLabel || tab.title || host,
        active: Boolean(tab.active),
        hasRecipe: Boolean(rec),
        recipeVersion: rec?.version || 0,
        lastRunAt: snapshotCache[acctKey]?.latest?.timestamp || 0,
        patrolPolicy: resolveAccountPatrolPolicy(acctKey, settings),
        lastSilent: patrolState.lastSilentByAccount?.[acctKey] || null,
      });
    } else if (tab.active && u.protocol === 'https:') {
      activeCandidate = {
        tabId: tab.id,
        host,
        origin: u.origin,
        title: tab.title || host,
        url: tab.url,
      };
    }
  }

  // Sort active first, then by host & tabId
  adTabs.sort((a, b) => Number(b.active) - Number(a.active) || a.host.localeCompare(b.host) || a.tabId - b.tabId);
  return { tabs: adTabs, activeCandidate };
}

async function ensureTabReady(tabId) {
  try {
    const ping = await chrome.tabs.sendMessage(tabId, { type: 'PING_CONTENT' });
    if (ping?.ok && ping.contentVersion === 3) {
      // Ensure latest page-hook is installed in MAIN world even after hot-reload
      try {
        await chrome.scripting.executeScript({ target: { tabId }, files: ['page-hook.js'], world: 'MAIN' });
      } catch {}
      return true;
    }
  } catch {}
  if (!chrome.scripting?.executeScript) return false;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['page-hook.js'], world: 'MAIN' });
  } catch {}
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
    return true;
  } catch {
    return false;
  }
}

async function sendTabMsg(tabId, payload) {
  try {
    return await chrome.tabs.sendMessage(tabId, payload);
  } catch (err) {
    const msg = String(err?.message || err || '');
    if (/Receiving end does not exist|Could not establish connection/i.test(msg)) {
      const ok = await ensureTabReady(tabId);
      if (ok) return await chrome.tabs.sendMessage(tabId, payload);
    }
    throw err;
  }
}

function buildProvider() {
  if (settings.providerMode === 'cloud_gateway') {
    return createCloudGatewayProvider({
      gatewayUrl: settings.baseUrl,
      authToken: settings.apiKey,
      model: settings.model || 'auto',
    });
  }
  return createOpenAIProvider({
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    reasoningEffort: settings.reasoningEffort || '',
  });
}

async function buildUiState() {
  const { tabs, activeCandidate } = await discoverTabs();
  const accounts = deduplicateTabsByAccount(tabs);
  return {
    tabs,
    accounts,
    patrolSummary: summarizePatrolStatus(accounts, settings),
    activeCandidate,
    messages: chatMessages,
    archives: archivedSessions.map(({ id, date, title, messageCount, endedAt }) => ({ id, date, title, messageCount, endedAt })),
    recipes: mergedRecipes(),
    memories,
    knowledge: {
      stats: getKnowledgeStats(),
      catalog: listKnowledgeCatalog(),
    },
    settings: {
      theme: settings.theme,
      providerMode: settings.providerMode,
      baseUrl: settings.baseUrl,
      model: settings.model,
      reasoningEffort: settings.reasoningEffort || '',
      hasApiKey: Boolean(settings.apiKey),
      patrolMinutes: Number(settings.patrolMinutes) || 0,
      patrolRules: settings.patrolRules || {},
      notifyOnAlert: settings.notifyOnAlert !== false,
      authorizedHosts: settings.authorizedHosts || [],
    },
    runtime: {
      isStreaming,
      isPatrolling,
    },
  };
}

async function broadcastState() {
  if (sidePanelPorts.size === 0) return;
  const payload = await buildUiState();
  for (const port of sidePanelPorts) {
    try { port.postMessage({ type: 'STATE_UPDATE', payload }); } catch {}
  }
}

function broadcastEvent(event) {
  for (const port of sidePanelPorts) {
    try { port.postMessage({ type: 'CHAT_EVENT', event }); } catch {}
  }
}

async function resolveTargetTab(requestedTabId) {
  const { tabs } = await discoverTabs();
  if (requestedTabId !== undefined && requestedTabId !== null) {
    const match = tabs.find(t => t.tabId === Number(requestedTabId));
    if (match) return match;
    throw new Error(`未找到已接入的标签页 tabId=${requestedTabId}`);
  }
  const active = tabs.find(t => t.active) || tabs[0];
  if (!active) throw new Error('当前 Chrome 未打开任何已接入的广告后台标签页');
  return active;
}

async function silentExploreUrl({ url, tabId, keyword = '', waitMs = 5000 } = {}) {
  const raw = String(url || '').trim();
  if (!raw) throw new Error('url 不能为空');

  let fullUrl = '';
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    const baseTab = await resolveTargetTab(tabId);
    const origin = new URL(baseTab.url).origin;
    fullUrl = `${origin}${raw}`;
  } else {
    let parsed;
    try { parsed = new URL(raw); } catch { throw new Error('url 格式无效'); }
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost'))) {
      throw new Error('仅允许探索 https:// 或本机测试链接');
    }
    if (!allAllowedHosts().has(parsed.hostname.toLowerCase())) {
      throw new Error(`域名 ${parsed.hostname} 尚未授权，请先在侧栏顶部点击「+ 接入」授权后再探索`);
    }
    fullUrl = parsed.href;
  }

  const targetU = new URL(fullUrl);
  if (AUTH_SKIP_PATH_RE.test(targetU.pathname)) {
    throw new Error('禁止对登录/认证页执行后台静默探索');
  }

  const settleMs = Math.min(9000, Math.max(1500, Number(waitMs) || 5000));
  const created = await chrome.tabs.create({ url: fullUrl, active: false });
  const probeTabId = created.id;
  tempProbeTabIds.add(probeTabId);

  let onUpd = null;
  try {
    // Wait for page load complete while eagerly injecting v3 page-hook on loading & complete
    await new Promise(resolve => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (onUpd) chrome.tabs.onUpdated.removeListener(onUpd);
        resolve();
      };
      const timer = setTimeout(done, 12000);
      onUpd = (tid, info) => {
        if (tid !== probeTabId) return;
        if (info.status === 'loading') {
          ensureTabReady(probeTabId).catch(() => {});
        } else if (info.status === 'complete') {
          ensureTabReady(probeTabId).catch(() => {});
          done();
        }
      };
      chrome.tabs.onUpdated.addListener(onUpd);
    });

    await ensureTabReady(probeTabId).catch(() => {});
    // Allow async SPA dashboard widgets/APIs to fire
    await new Promise(r => setTimeout(r, settleMs));

    const [netRes, pageRes] = await Promise.all([
      sendTabMsg(probeTabId, { type: 'INSPECT_NETWORK', keyword: keyword || '' }).catch(() => null),
      sendTabMsg(probeTabId, { type: 'READ_PAGE', maxChars: 3500 }).catch(() => null),
    ]);

    const entries = Array.isArray(netRes?.entries) ? netRes.entries : [];
    // Pick up to 3 richest business API entries to pre-read (skip noisy config/whitelist calls)
    const configNoiseRe = /getTCCConfig|whiteList|abtest|Notice|Popup|Coupon|Pigeon|Clue|Solution|UserSupport|permissions|ResourceConfig|imLink|AIGC/i;
    const richCandidates = entries
      .filter(e => !configNoiseRe.test(e.cleanPath || '') && Number(e.size || 0) >= 80)
      .sort((a, b) => Number(b.size || 0) - Number(a.size || 0))
      .slice(0, 3);

    const sampledResponses = [];
    for (const cand of richCandidates) {
      try {
        const rr = await sendTabMsg(probeTabId, { type: 'READ_NETWORK_ENTRY', entryId: cand.entryId });
        if (rr?.ok) {
          const parsed = safeParseJson(rr.rawText);
          sampledResponses.push({
            method: rr.meta?.method || cand.method,
            cleanPath: rr.meta?.cleanPath || cand.cleanPath,
            reqBody: rr.meta?.reqBody || '',
            data: parsed.ok ? compactApiPayload(parsed.data) : String(rr.rawText || '').slice(0, 2000),
          });
        }
      } catch {}
    }

    return {
      ok: true,
      exploredUrl: fullUrl,
      totalNetworkCaptured: netRes?.totalBuffered || entries.length,
      networkEntries: entries.slice(0, 20),
      sampledResponses,
      pageTitle: pageRes?.title || '',
      pageTables: pageRes?.tables || [],
      pageText: pageRes?.text || '',
      summary: `后台静默探索 ${targetU.pathname}（录到 ${entries.length} 接口，预读 ${sampledResponses.length} 条）`,
    };
  } finally {
    if (onUpd) {
      try { chrome.tabs.onUpdated.removeListener(onUpd); } catch {}
    }
    try { await chrome.tabs.remove(probeTabId); } catch {}
    tempProbeTabIds.delete(probeTabId);
  }
}

async function runRecipeOnTab(tab) {
  const recipe = getRecipeForHost(tab.host, savedRecipes);
  if (!recipe) {
    return {
      ok: false,
      needsDiscovery: true,
      host: tab.host,
      tabId: tab.tabId,
      summary: `${tab.host} 尚无配方`,
      message: `域名 ${tab.host} 尚无取数配方。请先调用 inspect_network 和 read_page 探索真实接口，验证后调用 save_recipe 沉淀配方。`,
    };
  }
  await ensureTabReady(tab.tabId);
  const fetcher = async (pathWithQuery, opts = {}) => sendTabMsg(tab.tabId, {
    type: 'PAGE_FETCH_READONLY',
    method: opts.method || 'GET',
    pathWithQuery,
    body: opts.body ?? null,
    timeoutMs: 12000,
  });

  const run = await executeRecipe(recipe, tab.url, fetcher, Date.now());

  // Extract official account name automatically if present (e.g. LocalAds userInfo)
  const officialName = run.results?.userInfo?.data?.data?.account?.name
    || run.results?.userInfo?.data?.data?.advertiserName
    || '';
  if (typeof officialName === 'string' && officialName.trim().length >= 2) {
    tabLabels[tab.accountKey] = officialName.trim();
    persistKey(STORAGE_KEYS.TAB_LABELS, tabLabels).catch(() => {});
  }

  // Rotate snapshot cache to keep a ~10-20 minute prior reference for marginal ROI calculation
  const existing = snapshotCache[tab.accountKey] || {};
  let prevRef = existing.prev || null;
  if (!prevRef && existing.latest) {
    prevRef = existing.latest;
  } else if (existing.latest && run.timestamp - existing.latest.timestamp >= 8 * 60000) {
    prevRef = existing.latest;
  }
  const delta = buildDeltaContext(run, prevRef);

  if (run.ok) {
    snapshotCache[tab.accountKey] = { prev: prevRef, latest: run };
    persistKey(STORAGE_KEYS.SNAPSHOTS, snapshotCache).catch(() => {});
  }

  broadcastState().catch(() => {});

  const okCount = Object.values(run.results).filter(r => !r.error).length;
  const totalCount = Object.keys(run.results).length;
  return {
    ...run,
    tabId: tab.tabId,
    host: tab.host,
    accountName: tabLabels[tab.accountKey] || tab.fullName,
    delta,
    summary: run.ok
      ? `${tab.badge}配方 ${okCount}/${totalCount} (${run.elapsedMs}ms)`
      : `配方异常需自愈 (${run.failedEndpoints.length} 项失败)`,
  };
}

async function executeAgentTool(name, args = {}) {
  if (name === 'list_ad_tabs') {
    const { tabs, activeCandidate } = await discoverTabs();
    return {
      ok: true,
      tabs,
      activeUnauthorizedTab: activeCandidate,
      summary: `${tabs.length} 个广告标签页`,
    };
  }

  if (name === 'run_recipe') {
    const tab = await resolveTargetTab(args.tabId);
    return await runRecipeOnTab(tab);
  }

  if (name === 'inspect_network') {
    const tab = await resolveTargetTab(args.tabId);
    await ensureTabReady(tab.tabId);
    const res = await sendTabMsg(tab.tabId, { type: 'INSPECT_NETWORK', keyword: args.keyword || '' });
    if (!res?.ok) throw new Error(res?.error || '读取网络录制失败');
    return {
      ok: true,
      tabId: tab.tabId,
      host: tab.host,
      totalBuffered: res.totalBuffered,
      entries: res.entries,
      summary: `录制到 ${res.entries.length}/${res.totalBuffered} 条接口`,
    };
  }

  if (name === 'read_network_response') {
    const tab = await resolveTargetTab(args.tabId);
    await ensureTabReady(tab.tabId);
    const res = await sendTabMsg(tab.tabId, { type: 'READ_NETWORK_ENTRY', entryId: args.entryId });
    if (!res?.ok) throw new Error(res?.error || '读取网络响应失败');
    const parsed = safeParseJson(res.rawText);
    return {
      ok: true,
      tabId: tab.tabId,
      meta: res.meta,
      data: parsed.ok ? compactApiPayload(parsed.data) : res.rawText.slice(0, 4000),
      summary: `${res.meta?.pathname || args.entryId}`,
    };
  }

  if (name === 'read_page') {
    const tab = await resolveTargetTab(args.tabId);
    await ensureTabReady(tab.tabId);
    const res = await sendTabMsg(tab.tabId, { type: 'READ_PAGE', maxChars: args.maxChars || 5000 });
    if (!res?.ok) throw new Error(res?.error || '读取页面内容失败');
    return {
      ok: true,
      tabId: tab.tabId,
      url: res.url,
      title: res.title,
      tables: res.tables,
      text: res.text,
      summary: `读取页面 (${res.tables?.length || 0} 表, ${(res.text || '').length} 字)`,
    };
  }

  if (name === 'fetch_readonly') {
    const tab = await resolveTargetTab(args.tabId);
    const method = String(args.method || 'GET').toUpperCase();
    const check = validateReadonlyRequest(method, args.pathWithQuery, args.body ?? null);
    if (!check.ok) throw new Error(check.error);
    await ensureTabReady(tab.tabId);
    const res = await sendTabMsg(tab.tabId, {
      type: 'PAGE_FETCH_READONLY',
      method: check.method,
      pathWithQuery: check.path,
      body: args.body ?? null,
      timeoutMs: 12000,
    });
    if (!res) throw new Error(`页面未响应 ${check.method} 请求`);
    const parsed = safeParseJson(res.text);
    return {
      ok: Boolean(res.ok),
      status: res.status || 0,
      tabId: tab.tabId,
      method: check.method,
      path: check.path,
      data: parsed.ok ? compactApiPayload(parsed.data) : String(res.text || '').slice(0, 2000),
      error: res.error || (!parsed.ok ? parsed.error : undefined),
      summary: `${check.method} ${check.path.split('?')[0]} (${res.status || 0})`,
    };
  }

  if (name === 'silent_explore_url') {
    return await silentExploreUrl(args);
  }

  if (name === 'capture_tab') {
    const tab = await resolveTargetTab(args.tabId);
    if (!tab.active) {
      return {
        ok: false,
        error: `tabId=${tab.tabId} 当前不是前台活跃标签页，请优先用 inspect_network/read_page 或请用户切到该标签后再截屏`,
      };
    }
    const imageDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    return {
      ok: true,
      tabId: tab.tabId,
      url: tab.url,
      imageDataUrl,
      summary: `已截取 ${tab.label} 画面`,
    };
  }

  if (name === 'save_recipe') {
    const existing = getRecipeForHost(args.domain, savedRecipes);
    const check = validateRecipe({
      ...args,
      source: 'learned',
      version: (existing?.version || 0) + 1,
      updatedAt: Date.now(),
    });
    if (!check.ok) throw new Error(check.error);
    savedRecipes[check.recipe.domain] = check.recipe;
    await persistKey(STORAGE_KEYS.RECIPES, savedRecipes);
    await broadcastState();
    return {
      ok: true,
      recipe: check.recipe,
      summary: `已升级 ${check.recipe.domain} 配方 v${check.recipe.version}`,
    };
  }

  if (name === 'save_memory') {
    const res = upsertMemory(memories, args);
    if (!res.ok) throw new Error(res.error);
    memories = res.memories;
    await persistKey(STORAGE_KEYS.MEMORIES, memories);
    await broadcastState();
    return {
      ok: true,
      entry: res.entry,
      summary: `已记住 [${res.entry.scope}] ${res.entry.key}`,
    };
  }

  if (name === 'search_knowledge') {
    const res = searchKnowledge(args.query, { platform: args.platform || '', limit: args.limit || 5 });
    return {
      ...res,
      summary: `命中 ${res.hits.length}/${res.totalHits} 节`,
    };
  }

  if (name === 'read_knowledge') {
    const res = readKnowledgeSection(args.docId, args.sectionId || '');
    return {
      ...res,
      summary: res.ok ? (res.heading || res.title || args.docId) : (res.error || '读取失败'),
    };
  }

  if (name === 'search_history') {
    const res = searchArchivedHistory(archivedSessions, args.query || '', { limit: args.limit || 6 });
    return {
      ...res,
      summary: `翻查 ${res.totalSessions} 场归档，命中 ${res.hits.length} 条`,
    };
  }

  if (name === 'set_account_patrol') {
    const res = await applyAccountPatrolPolicy({
      accountKey: args.accountKey,
      mode: args.mode,
      intervalMinutes: args.intervalMinutes,
    });
    return {
      ok: true,
      updated: res.updated,
      summary: res.summary,
    };
  }

  throw new Error(`未知工具: ${name}`);
}

async function applyAccountPatrolPolicy({ accountKey = '', mode = 'off', intervalMinutes = 5 } = {}) {
  const { tabs } = await discoverTabs();
  const unique = deduplicateTabsByAccount(tabs);
  const nextRules = { ...(settings.patrolRules || {}) };

  // If migrating from legacy global patrolMinutes, preserve current open accounts' effective policy before clearing fallback
  if (Number(settings.patrolMinutes) > 0) {
    for (const acc of unique) {
      if (!nextRules[acc.accountKey]) {
        nextRules[acc.accountKey] = resolveAccountPatrolPolicy(acc.accountKey, settings);
      }
    }
    settings.patrolMinutes = 0;
  }

  const rawTarget = String(accountKey || '').trim();
  const targets = [];
  if (rawTarget.toLowerCase() === 'all' || rawTarget === '全部') {
    targets.push(...unique);
    // Also update any previously stored rule keys when setting 'all' to 'off'
    if (mode === 'off') {
      for (const k of Object.keys(nextRules)) {
        nextRules[k] = normalizePolicy({ mode: 'off', intervalMinutes: nextRules[k]?.intervalMinutes || 5 });
      }
    }
  } else {
    const exact = unique.find(a => a.accountKey === rawTarget);
    if (exact) {
      targets.push(exact);
    } else {
      const kw = rawTarget.toLowerCase();
      const matched = unique.filter(a =>
        (a.label || '').toLowerCase().includes(kw)
        || (a.fullName || '').toLowerCase().includes(kw)
        || (a.accountKey || '').toLowerCase().includes(kw)
      );
      if (matched.length > 0) {
        targets.push(...matched);
      } else if (rawTarget.includes(':')) {
        targets.push({ accountKey: rawTarget, label: rawTarget });
      } else {
        throw new Error(`未找到匹配的投放户「${rawTarget}」`);
      }
    }
  }

  const now = Date.now();
  const updated = [];
  for (const t of targets) {
    const prev = resolveAccountPatrolPolicy(t.accountKey, settings);
    const policy = normalizePolicy({
      mode,
      intervalMinutes: intervalMinutes || prev.intervalMinutes || 5,
    });
    nextRules[t.accountKey] = policy;
    if (policy.mode === 'off') {
      delete patrolState.lastRunByAccount[t.accountKey];
    } else if (prev.mode === 'off') {
      // Arm from now so the first scheduled run fires cleanly after 1 interval (user can always click manual patrol immediately)
      patrolState.lastRunByAccount[t.accountKey] = now;
    }
    updated.push({ accountKey: t.accountKey, label: t.label || t.accountKey, policy, badge: formatPatrolBadge(policy) });
  }

  settings.patrolRules = nextRules;
  await persistKey(STORAGE_KEYS.SETTINGS, settings);
  await persistKey(STORAGE_KEYS.PATROL_STATE, patrolState);
  await syncPatrolAlarm();
  await broadcastState();

  const summary = updated.length === 1
    ? `${updated[0].label} → ${updated[0].badge}`
    : `已更新 ${updated.length} 个户 → ${formatPatrolBadge({ mode, intervalMinutes })}`;
  return { ok: true, updated, summary };
}

async function maybeAutoArchiveNewDay(now = Date.now()) {
  if (!shouldAutoArchiveForNewDay(chatMessages, now)) return false;
  archivedSessions = archiveSession(archivedSessions, chatMessages, now);
  chatMessages = [];
  await persistKey(STORAGE_KEYS.ARCHIVES, archivedSessions);
  await persistKey(STORAGE_KEYS.CHAT, chatMessages);
  return true;
}

async function runChatTurn(userText, { isPatrol = false, patrolPromptOverride = '', allowTools = true } = {}) {
  if (isStreaming) throw new Error('正在生成回复，请等待或先点击停止');
  const trimmed = String(userText || '').trim();
  if (!trimmed) throw new Error('消息不能为空');

  await maybeAutoArchiveNewDay();

  // Clear any unread alert badge once user engages
  if (!isPatrol) {
    chrome.action.setBadgeText({ text: '' }).catch(() => {});
  }

  const userMsg = {
    id: `m_${Date.now()}_u`,
    role: 'user',
    content: trimmed,
    ts: Date.now(),
    isPatrol,
  };
  const assistantId = `m_${Date.now()}_a`;
  const assistantMsg = {
    id: assistantId,
    role: 'assistant',
    content: '',
    traces: [],
    ts: Date.now(),
    isPatrol,
    isAlert: false,
  };

  // Rolling context: verbatim last 16 turns + compact timestamped digest of earlier turns in this session
  const sessionCtx = buildSessionContext(chatMessages);
  const contextHistory = sessionCtx.recentMessages;

  chatMessages.push(userMsg, assistantMsg);
  if (chatMessages.length > MAX_CHAT_MESSAGES) {
    chatMessages = chatMessages.slice(-MAX_CHAT_MESSAGES);
  }
  await persistKey(STORAGE_KEYS.CHAT, chatMessages);

  isStreaming = true;
  startSwKeepalive();
  activeAbortController = new AbortController();
  broadcastEvent({ type: 'run_start', messageId: assistantId, userMsg, assistantMsg });
  await broadcastState();

  try {
    const { tabs } = await discoverTabs();
    const systemPrompt = buildSystemPrompt({
      tabs,
      recipes: mergedRecipes(),
      memories,
      rollingSummary: sessionCtx.rollingSummary,
      archivedCount: archivedSessions.length,
      modelName: settings.model || '',
      reasoningEffort: settings.reasoningEffort || '',
      mode: isPatrol ? 'patrol' : 'chat',
      now: Date.now(),
    });

    const provider = buildProvider();
    const result = await runAgentLoop({
      provider,
      systemPrompt,
      history: contextHistory,
      userMessage: patrolPromptOverride || trimmed,
      tools: allowTools ? AGENT_TOOLS : [],
      toolExecutor: executeAgentTool,
      maxSteps: 8,
      signal: activeAbortController.signal,
      onEvent: ev => {
        if (ev.type === 'text_delta') {
          assistantMsg.content += ev.delta;
        } else if (ev.type === 'tool_end') {
          assistantMsg.traces.push(ev.trace);
        }
        broadcastEvent({ ...ev, messageId: assistantId });
      },
    });

    assistantMsg.content = result.text || assistantMsg.content || '（未返回文本内容）';
    assistantMsg.traces = result.traces || assistantMsg.traces;
    assistantMsg.isAlert = /\[告警\]/.test(assistantMsg.content);

    if (isPatrol && assistantMsg.isAlert) {
      chrome.action.setBadgeText({ text: '!' }).catch(() => {});
      chrome.action.setBadgeBackgroundColor({ color: '#C93B36' }).catch(() => {});
      if (settings.notifyOnAlert && chrome.notifications?.create) {
        const preview = assistantMsg.content.replace(/\[告警\]\s*/g, '').replace(/[#*`|]/g, '').slice(0, 120);
        chrome.notifications.create(`patrol_${Date.now()}`, {
          type: 'basic',
          iconUrl: 'icons/icon-128.png',
          title: 'AdOps 投流巡检告警',
          message: preview || '检测到账户投放异常，请打开侧栏查看。',
        });
      }
    }

    await persistKey(STORAGE_KEYS.CHAT, chatMessages);
    return { ok: true, message: assistantMsg };
  } catch (err) {
    const aborted = err?.name === 'AbortError';
    const errText = aborted ? (assistantMsg.content ? `${assistantMsg.content}\n\n*（已手动停止）*` : '*（已手动停止）*') : `⚠️ ${err?.message || String(err)}`;
    assistantMsg.content = errText;
    await persistKey(STORAGE_KEYS.CHAT, chatMessages);
    broadcastEvent({ type: aborted ? 'done' : 'error', messageId: assistantId, text: errText, error: err?.message });
    return { ok: false, aborted, error: err?.message || String(err), message: assistantMsg };
  } finally {
    isStreaming = false;
    activeAbortController = null;
    if (!isPatrolling) stopSwKeepalive();
    await broadcastState();
  }
}

function deduplicateTabsByAccount(tabs = []) {
  const byKey = new Map();
  for (const t of tabs) {
    const key = t.accountKey || `tab:${t.tabId}`;
    const prev = byKey.get(key);
    const score = tab => (/promotion\/roi2/i.test(tab.url) ? 4 : 0) + (tab.active ? 2 : 0) + (tab.hasRecipe ? 1 : 0);
    if (!prev || score(t) > score(prev)) {
      byKey.set(key, t);
    }
  }
  return [...byKey.values()];
}

async function fetchSnapshotForPatrolTab(tab) {
  const rec = getRecipeForHost(tab.host, savedRecipes);
  if (rec) {
    return await runRecipeOnTab(tab);
  }
  try {
    await ensureTabReady(tab.tabId);
    const [net, page] = await Promise.all([
      sendTabMsg(tab.tabId, { type: 'INSPECT_NETWORK', keyword: '' }).catch(() => null),
      sendTabMsg(tab.tabId, { type: 'READ_PAGE', maxChars: 2400 }).catch(() => null),
    ]);
    return {
      ok: true,
      tabId: tab.tabId,
      host: tab.host,
      accountName: tab.fullName || tab.label,
      label: tab.label,
      needsDiscovery: true,
      networkSummary: net?.entries?.slice(0, 12) || [],
      pageSnippet: page?.text?.slice(0, 2000) || '',
    };
  } catch (err) {
    return { ok: false, tabId: tab.tabId, host: tab.host, accountName: tab.fullName || tab.label, error: err?.message || String(err) };
  }
}

async function runFullPatrol({ trigger = 'manual', targetAccountKey = '', forceDue = false } = {}) {
  if (isPatrolling || isStreaming) {
    return { ok: false, error: '当前正在巡检或对话中' };
  }
  const { tabs: rawTabs } = await discoverTabs();
  const uniqueTabs = deduplicateTabsByAccount(rawTabs);
  if (uniqueTabs.length === 0) {
    return { ok: false, error: '当前 Chrome 没有打开已接入的广告后台标签页' };
  }

  const now = Date.now();
  let runItems = [];

  if (trigger === 'alarm') {
    const lastMap = forceDue ? {} : (patrolState.lastRunByAccount || {});
    const { dueAccounts } = selectDueAccounts(uniqueTabs, settings, lastMap, now);
    if (dueAccounts.length === 0) {
      return { ok: true, skipped: true, reason: 'no_due_accounts' };
    }
    runItems = dueAccounts;
  } else {
    const chosen = targetAccountKey
      ? uniqueTabs.filter(t => t.accountKey === targetAccountKey)
      : uniqueTabs;
    if (chosen.length === 0) {
      return { ok: false, error: '未找到指定投放户标签页' };
    }
    runItems = chosen.map(tab => ({ tab, accountKey: tab.accountKey, mode: 'full', intervalMinutes: 0 }));
  }

  if (!settings.baseUrl || !settings.apiKey || !settings.model) {
    if (trigger === 'alarm' && runItems.every(i => i.mode === 'alert')) {
      // Allow zero-token silent data refresh even before LLM configured
    } else {
      return { ok: false, error: '尚未配置大模型 API（请先点右上角「设置」填写）' };
    }
  }

  isPatrolling = true;
  startSwKeepalive();
  await broadcastState();
  try {
    // Mark run timestamps immediately for scheduled accounts so overlapping ticks don't double-fire
    if (trigger === 'alarm') {
      for (const item of runItems) {
        patrolState.lastRunByAccount[item.accountKey] = now;
      }
      await persistKey(STORAGE_KEYS.PATROL_STATE, patrolState);
    }

    const fetched = await Promise.all(runItems.map(async item => ({
      ...item,
      snapshot: await fetchSnapshotForPatrolTab(item.tab),
    })));

    const toAnalyze = [];
    let silentOkCount = 0;

    for (const entry of fetched) {
      if (trigger === 'alarm' && entry.mode === 'alert') {
        const check = detectPatrolAnomalies(entry.snapshot, patrolState.alertMemory, now);
        patrolState.alertMemory = check.nextAlertMemory;
        patrolState.lastSilentByAccount[entry.accountKey] = {
          ts: now,
          status: check.triggered ? 'alert' : 'ok',
          anomalies: check.anomalies.map(a => a.summary).slice(0, 3),
        };
        if (check.triggered) {
          toAnalyze.push({
            ...entry,
            patrolReason: 'anomaly_alert',
            detectedAnomalies: check.freshAnomalies.map(a => a.summary),
          });
        } else {
          silentOkCount++;
        }
      } else {
        toAnalyze.push({
          ...entry,
          patrolReason: trigger === 'alarm' ? 'scheduled_full' : 'manual',
          detectedAnomalies: [],
        });
      }
    }

    if (trigger === 'alarm') {
      await persistKey(STORAGE_KEYS.PATROL_STATE, patrolState);
      await broadcastState();
    }

    // All scheduled 'alert' accounts are steady and no 'full' account was due -> 0 LLM tokens, 0 chat spam!
    if (toAnalyze.length === 0) {
      return { ok: true, silentOkCount, llmSkipped: true };
    }

    const snapshotsPayload = toAnalyze.map(x => ({
      patrolMode: x.mode,
      patrolReason: x.patrolReason,
      ...(x.detectedAnomalies.length > 0 ? { detectedAnomalies: x.detectedAnomalies } : {}),
      ...x.snapshot,
    }));

    const names = toAnalyze.map(x => x.tab.label).join('、');
    const isOnlyAlerts = trigger === 'alarm' && toAnalyze.every(x => x.patrolReason === 'anomaly_alert');
    const labelText = trigger === 'alarm'
      ? (isOnlyAlerts ? `异常触发告警（${names}）` : `定时巡检（${names}）`)
      : (targetAccountKey ? `立即巡检：${names}` : `立即巡检全部 ${toAnalyze.length} 个户`);

    const patrolPrompt = `请对以下 ${toAnalyze.length} 个投放户（${names}）做一次快速巡检诊断。
以下已经是刚刚后台并发静默拉齐的最新实盘数据（含总览增量、在投计划/预算/出价、以及在播主力直播间大屏实时在线与承接漏斗；若含 \`detectedAnomalies\` 表示该户开启了「仅异常告警」且已触发对应风险，**无需再重复调用 run_recipe**，除非某户报错需要自愈）：
\`\`\`json
${JSON.stringify(snapshotsPayload).slice(0, 60000)}
\`\`\`
要求：
1. 若发现需要立刻介入的风险（跑飞、边际跌穿、计划预算打满撞墙、直播间在线骤降卡顿等），或 \`detectedAnomalies\` 非空，第一行以 \`[告警]\` 开头；
2. 用 3–4 列以内的精简 Markdown 表格分户、分口径（直播与门店绝不混加）列出核心数字；
3. 若有在播间大屏数据或快撞预算上限的计划，用 1–2 句自然人话点出关键承接/预算问题和动作建议，直接结束。`;

    const needsTools = toAnalyze.some(x => !x.snapshot.ok || x.snapshot.needsDiscovery || x.snapshot.needsSelfHeal);
    return await runChatTurn(labelText, { isPatrol: true, patrolPromptOverride: patrolPrompt, allowTools: needsTools });
  } finally {
    isPatrolling = false;
    if (!isStreaming) stopSwKeepalive();
    await broadcastState();
  }
}

// Configure Chrome Side Panel to open on toolbar icon click
chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});
  ensureInit().catch(() => {});
});
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

// Scheduled full-LLM patrol alarm
chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm?.name !== PATROL_ALARM) return;
  ensureInit().then(() => runFullPatrol({ trigger: 'alarm' })).catch(() => {});
});

// Side panel live port connection
chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'sidepanel') return;
  sidePanelPorts.add(port);
  chrome.action.setBadgeText({ text: '' }).catch(() => {});
  ensureInit().then(() => broadcastState()).catch(() => {});
  port.onDisconnect.addListener(() => {
    sidePanelPorts.delete(port);
  });
});

// Track tab changes to keep top multi-account strip & hooks fresh
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tempProbeTabIds.has(tabId)) return;
  if (changeInfo.url || changeInfo.status === 'complete') {
    ensureInit().then(async () => {
      if (tab?.url) {
        try {
          const u = new URL(tab.url);
          if (allAllowedHosts().has(u.hostname.toLowerCase()) && !AUTH_SKIP_PATH_RE.test(u.pathname)) {
            ensureTabReady(tabId).catch(() => {});
          }
        } catch {}
      }
      await broadcastState();
    }).catch(() => {});
  }
});

chrome.tabs.onActivated.addListener(() => {
  ensureInit().then(() => broadcastState()).catch(() => {});
});

chrome.tabs.onRemoved.addListener(tabId => {
  if (tempProbeTabIds.has(tabId)) return;
  ensureInit().then(() => broadcastState()).catch(() => {});
});

// Dev observability hook for local debugging & E2E inspection
globalThis.__adopsDebug = {
  async getState() {
    await ensureInit();
    return await buildUiState();
  },
  async runAllRecipes() {
    await ensureInit();
    const { tabs } = await discoverTabs();
    const dedup = deduplicateTabsByAccount(tabs);
    const results = await Promise.all(dedup.map(t => runRecipeOnTab(t)));
    return { ok: true, count: dedup.length, results };
  },
  async silentExplore(args) {
    await ensureInit();
    return await silentExploreUrl(args);
  },
  async runAlarmTick({ forceDue = false } = {}) {
    await ensureInit();
    return await runFullPatrol({ trigger: 'alarm', forceDue });
  },
  async setAccountPatrol(args) {
    await ensureInit();
    return await applyAccountPatrolPolicy(args);
  },
};

// RPC message router from sidepanel.js
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    await ensureInit();
    if (!msg || typeof msg !== 'object') return { ok: false, error: '无效消息' };

    if (msg.type === 'GET_STATE') {
      return { ok: true, payload: await buildUiState() };
    }

    if (msg.type === 'FOCUS_TAB') {
      const tabId = Number(msg.tabId);
      if (tabId) {
        const tab = await chrome.tabs.get(tabId);
        await chrome.tabs.update(tabId, { active: true });
        if (tab?.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      await broadcastState();
      return { ok: true };
    }

    if (msg.type === 'AUTHORIZE_HOST') {
      const host = String(msg.host || '').trim().toLowerCase();
      if (!host) throw new Error('无效域名');
      if (!settings.authorizedHosts.includes(host) && !DEFAULT_HOSTS.includes(host)) {
        settings.authorizedHosts = [...settings.authorizedHosts, host];
        await persistKey(STORAGE_KEYS.SETTINGS, settings);
      }
      if (msg.tabId) {
        await ensureTabReady(Number(msg.tabId)).catch(() => {});
      }
      await broadcastState();
      return { ok: true, payload: await buildUiState() };
    }

    if (msg.type === 'REMOVE_HOST') {
      const host = String(msg.host || '').trim().toLowerCase();
      settings.authorizedHosts = (settings.authorizedHosts || []).filter(h => h !== host);
      await persistKey(STORAGE_KEYS.SETTINGS, settings);
      await broadcastState();
      return { ok: true, payload: await buildUiState() };
    }

    if (msg.type === 'SEND_CHAT') {
      return await runChatTurn(msg.text || '');
    }

    if (msg.type === 'STOP_CHAT') {
      if (activeAbortController) activeAbortController.abort();
      return { ok: true };
    }

    if (msg.type === 'CLEAR_CHAT') {
      if (activeAbortController) activeAbortController.abort();
      if (chatMessages.length > 0) {
        archivedSessions = archiveSession(archivedSessions, chatMessages, Date.now());
        await persistKey(STORAGE_KEYS.ARCHIVES, archivedSessions);
      }
      chatMessages = [];
      await persistKey(STORAGE_KEYS.CHAT, chatMessages);
      await broadcastState();
      return { ok: true };
    }

    if (msg.type === 'RESTORE_ARCHIVE') {
      if (activeAbortController) activeAbortController.abort();
      const target = archivedSessions.find(a => a.id === msg.id);
      if (!target) throw new Error('未找到该历史会话');
      if (chatMessages.length > 0) {
        archivedSessions = archiveSession(archivedSessions, chatMessages, Date.now());
      }
      archivedSessions = archivedSessions.filter(a => a.id !== target.id);
      chatMessages = (target.messages || []).slice(-MAX_CHAT_MESSAGES);
      await persistKey(STORAGE_KEYS.ARCHIVES, archivedSessions);
      await persistKey(STORAGE_KEYS.CHAT, chatMessages);
      await broadcastState();
      return { ok: true };
    }

    if (msg.type === 'DELETE_ARCHIVE') {
      archivedSessions = archivedSessions.filter(a => a.id !== msg.id);
      await persistKey(STORAGE_KEYS.ARCHIVES, archivedSessions);
      await broadcastState();
      return { ok: true };
    }

    if (msg.type === 'RUN_PATROL') {
      return await runFullPatrol({ trigger: 'manual', targetAccountKey: msg.accountKey || '' });
    }

    if (msg.type === 'SET_ACCOUNT_PATROL') {
      const res = await applyAccountPatrolPolicy({
        accountKey: msg.accountKey,
        mode: msg.mode,
        intervalMinutes: msg.intervalMinutes,
      });
      return { ...res, payload: await buildUiState() };
    }

    if (msg.type === 'SET_ALL_PATROL') {
      const res = await applyAccountPatrolPolicy({
        accountKey: 'all',
        mode: msg.mode || 'off',
        intervalMinutes: msg.intervalMinutes || 5,
      });
      return { ...res, payload: await buildUiState() };
    }

    if (msg.type === 'SAVE_SETTINGS') {
      const p = msg.patch || {};
      if ('theme' in p) settings.theme = p.theme === 'dark' ? 'dark' : 'light';
      if ('providerMode' in p) settings.providerMode = p.providerMode === 'cloud_gateway' ? 'cloud_gateway' : 'direct';
      if ('baseUrl' in p) {
        const raw = String(p.baseUrl || '').trim();
        if (raw) {
          const u = new URL(raw);
          if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) throw new Error('API Base URL 无效');
        }
        settings.baseUrl = raw;
      }
      if ('model' in p) settings.model = String(p.model || '').trim();
      if ('reasoningEffort' in p) settings.reasoningEffort = normalizeReasoningEffort(p.reasoningEffort);
      if (p.clearApiKey) settings.apiKey = '';
      else if (p.apiKey) settings.apiKey = String(p.apiKey).trim();
      if ('patrolMinutes' in p) {
        const m = Number(p.patrolMinutes);
        settings.patrolMinutes = [0, 5, 10, 15, 30].includes(m) ? m : 0;
      }
      if ('notifyOnAlert' in p) settings.notifyOnAlert = Boolean(p.notifyOnAlert);

      await persistKey(STORAGE_KEYS.SETTINGS, settings);
      await syncPatrolAlarm();
      await broadcastState();
      return { ok: true, payload: await buildUiState() };
    }

    if (msg.type === 'TEST_CONNECTION') {
      const p = msg.override || {};
      const provider = createOpenAIProvider({
        baseUrl: p.baseUrl ?? settings.baseUrl,
        apiKey: p.apiKey || settings.apiKey,
        model: p.model ?? settings.model,
      });
      return await testProviderConnection(provider);
    }

    if (msg.type === 'LIST_MODELS') {
      const p = msg.override || {};
      const base = String(p.baseUrl ?? settings.baseUrl ?? '').trim().replace(/\/+$/, '');
      const key = String(p.apiKey || settings.apiKey || '').trim();
      if (!base) return { ok: true, models: [] };
      const cleanBase = base.replace(/\/chat\/completions$/, '');
      const candidateUrls = cleanBase.endsWith('/models')
        ? [cleanBase]
        : (cleanBase.endsWith('/v1') ? [`${cleanBase}/models`] : [`${cleanBase}/models`, `${cleanBase}/v1/models`]);

      let lastErr = null;
      for (const url of candidateUrls) {
        try {
          const res = await fetch(url, {
            method: 'GET',
            headers: {
              Accept: 'application/json',
              ...(key ? { Authorization: `Bearer ${key}` } : {}),
            },
            signal: AbortSignal.timeout(12000),
          });
          if (!res.ok) {
            const errTxt = await res.text().catch(() => '');
            lastErr = new Error(`拉取模型列表失败 (${res.status})${errTxt ? `: ${errTxt.slice(0, 100)}` : ''}`);
            if (res.status === 404 && candidateUrls.length > 1) continue;
            throw lastErr;
          }
          const json = await res.json();
          const rawList = Array.isArray(json?.data)
            ? json.data
            : (Array.isArray(json?.models) ? json.models : (Array.isArray(json) ? json : []));
          const seen = new Set();
          const models = [];
          for (const m of rawList) {
            const id = String(typeof m === 'string' ? m : (m?.id || m?.name || '')).trim();
            if (!id || seen.has(id)) continue;
            seen.add(id);
            const name = String(typeof m === 'string' ? m : (m?.name || m?.id || '')).trim();
            models.push({ id, name });
            if (models.length >= 200) break;
          }
          return { ok: true, models };
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr || new Error('拉取模型列表失败');
    }

    if (msg.type === 'UPSERT_MEMORY') {
      const res = upsertMemory(memories, msg.entry);
      if (!res.ok) throw new Error(res.error);
      memories = res.memories;
      await persistKey(STORAGE_KEYS.MEMORIES, memories);
      await broadcastState();
      return { ok: true, memories };
    }

    if (msg.type === 'DELETE_MEMORY') {
      memories = memories.filter(m => m.id !== msg.id);
      await persistKey(STORAGE_KEYS.MEMORIES, memories);
      await broadcastState();
      return { ok: true, memories };
    }

    if (msg.type === 'RESET_RECIPE') {
      const domain = String(msg.domain || '').toLowerCase();
      delete savedRecipes[domain];
      await persistKey(STORAGE_KEYS.RECIPES, savedRecipes);
      await broadcastState();
      return { ok: true, recipes: mergedRecipes() };
    }

    if (msg.type === 'OPEN_URL') {
      const url = String(msg.url || 'https://agent.oceanengine.com/');
      if (!/^https:\/\/[a-z0-9.-]+/i.test(url)) throw new Error('仅支持打开 https 链接');
      await chrome.tabs.create({ url, active: true });
      return { ok: true };
    }

    return { ok: false, error: `未知消息: ${msg.type}` };
  })()
    .then(res => sendResponse(res))
    .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
  return true;
});
